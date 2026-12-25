using System;
using System.Text;
using System.Text.Json;
using System.Threading;

namespace YeManInputHost.Diagnostics;

using System.Buffers.Binary;

// Raw diagnostics and motor state have separate pending bits. A later LED or
// audio report must not erase a valid motor stop before the next live frame ACK.
internal sealed class HostGameOutputObservation
{
    internal const int MaximumPayloadBytes = 256;
    private const int RawPending = 1, MotorPending = 2;
    private readonly object _gate = new();
    private readonly byte[] _payload = new byte[MaximumPayloadBytes];
    private Binding? _current;
    private ulong _generation;
    private ulong _observed, _coalesced, _oversized;
    private int _pending;
    // Only an accepted DualSense-source frame can arm this binding. This is
    // independent of raw logging and of the classic two-motor ACK.
    private ulong _dualSource, _dualRevision;
    private byte _dualMask;
    private readonly byte[] _dualEffects = new byte[22];

    private void ResetDualLocked(ulong source)
    {
        _dualSource = source;
        _dualRevision = 0;
        _dualMask = 0;
        Array.Clear(_dualEffects);
    }

    // HIDMaestro removes report ID 0x02. Enable byte 0 selects the two
    // independent eleven-byte effects (right 10..20, left 21..31).
    private void ObserveDualLocked(ReadOnlySpan<byte> body)
    {
        byte mask = (byte)(body[0] & 0x0C);
        if (mask == 0) return;
        if ((mask & 4) != 0) body.Slice(10, 11).CopyTo(_dualEffects);
        if ((mask & 8) != 0) body.Slice(21, 11).CopyTo(_dualEffects.AsSpan(11));
        _dualMask |= mask;
        ++_dualRevision;
    }

    internal string AppendDualEffects(string response, object controller, ulong source, int maximumMessageBytes,
        bool includeMotors = false, bool includeRaw = false)
    {
        lock (_gate)
        {
            if (_current?.Profile != HostClassicMotorProtocol.Profile.DualSenseEdgeUsb ||
                !ReferenceEquals(_current.Controller, controller))
                return TryAppend(response, controller, maximumMessageBytes, includeMotors, includeRaw);
            if (_dualSource != source)
            {
                // Motor replies carry only a Host generation, not the Sony source.
                // Retire the old pending command BEFORE draining either mailbox.
                // Keep raw diagnostics and the binding's monotonic motor revision.
                ResetDualLocked(source);
                Volatile.Write(ref _pending, _pending & ~MotorPending);
            }
            // Same lock as Observe: no SDK callback can straddle the source change.
            // Preserve the normal motor-first size limit for the current source.
            if (includeMotors || includeRaw)
                response = TryAppend(response, controller, maximumMessageBytes, includeMotors, includeRaw);
            if (source == 0 || _dualMask == 0 || response.Length == 0 || response[^1] != '}') return response;
            var fields = JsonSerializer.Serialize(new {
                sonyDualEffects = new { binding = _current.Generation, source, revision = _dualRevision,
                    mask = _dualMask, effects = Convert.ToHexString(_dualEffects) }
            });
            var candidate = AppendFields(response, fields);
            if (Encoding.UTF8.GetByteCount(candidate) > maximumMessageBytes) return response;
            _dualMask = 0;
            Array.Clear(_dualEffects);
            return candidate;
        }
    }
    private byte _source, _reportId;
    private uint _sdkSequence, _motorSdkSequence;
    private int _length;
    private ulong _motorRevision;
    private HostClassicMotorProtocol.Motors _motors;
    private ulong _nonzeroMotorUpdates, _zeroMotorUpdates, _assembledNonzeroReplies, _assembledZeroReplies;
    private ulong _malformed, _unsupportedHapticMode, _noMotorUpdate;
    private ulong _steamDeckClassicWrites, _steamDeckHapticWrites, _steamDeckPulseWrites, _steamDeckMode1MotorUpdates;
    private SteamWrite? _lastSteamWrite;
    private SteamClassicRejection? _firstSteamClassicRejection, _lastSteamClassicRejection, _lastSteamClassicRejectionWithMotorWords;
    internal bool HasPending => Volatile.Read(ref _pending) != 0;
    internal bool HasPendingFor(bool includeRaw, bool includeMotors)
    {
        int selected = (includeRaw ? RawPending : 0) | (includeMotors ? MotorPending : 0);
        return (Volatile.Read(ref _pending) & selected) != 0;
    }

    internal sealed class Binding
    {
        internal readonly object Controller;
        internal readonly ulong Generation;
        internal readonly HostClassicMotorProtocol.Profile Profile;
        internal Binding(object controller, ulong generation, string profileIdentity)
        {
            Controller = controller; Generation = generation;
            Profile = HostClassicMotorProtocol.Bind(profileIdentity);
        }
    }

    internal readonly record struct SteamWrite(byte source, byte reportId, int bodyBytes, uint sdkSequence);
    // Wire fields at the known 0xEB offsets, not an interpretation of an unsupported mode.
    internal readonly record struct SteamClassicRejection(uint sdkSequence, byte lengthByte, byte modeByte,
        ushort intensityWord, ushort leftWord, ushort rightWord, sbyte leftGainByte, sbyte rightGainByte);
    internal sealed record SteamClassicRejectionTrace(SteamClassicRejection first, SteamClassicRejection last,
        SteamClassicRejection? lastWithNonzeroMotorWords);
    internal sealed record MotorTrace(ulong bindingGeneration, int protocol, ulong observed, ulong oversized,
        ulong nonzeroMotorUpdates, ulong zeroMotorUpdates, ulong assembledNonzeroReplies, ulong assembledZeroReplies, bool motorPending,
        ulong malformed, ulong unsupportedHapticMode, ulong noMotorUpdate, ulong steamDeckClassicWrites,
        ulong steamDeckHapticWrites, ulong steamDeckPulseWrites, SteamWrite? lastSteamWrite, ulong steamDeckMode1MotorUpdates,
        [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
        SteamClassicRejectionTrace? steamDeckRejectedClassic);

    internal MotorTrace? CaptureMotorTrace(object? controller)
    {
        lock (_gate)
        {
            if (_current is null || !ReferenceEquals(_current.Controller, controller) ||
                _current.Profile == HostClassicMotorProtocol.Profile.Unsupported) return null;
            SteamClassicRejectionTrace? steamRejection =
                _firstSteamClassicRejection is { } first && _lastSteamClassicRejection is { } last
                    ? new(first, last, _lastSteamClassicRejectionWithMotorWords) : null;
            return new(_current.Generation, (int)_current.Profile, _observed, _oversized,
                _nonzeroMotorUpdates, _zeroMotorUpdates, _assembledNonzeroReplies, _assembledZeroReplies, (_pending & MotorPending) != 0,
                _malformed, _unsupportedHapticMode, _noMotorUpdate, _steamDeckClassicWrites,
                _steamDeckHapticWrites, _steamDeckPulseWrites, _lastSteamWrite, _steamDeckMode1MotorUpdates, steamRejection);
        }
    }

    internal Binding Bind(object controller, string profileIdentity = "")
    {
        lock (_gate)
        {
            ResetDualLocked(0);
            _current = new Binding(controller, ++_generation, profileIdentity);
            _observed = _coalesced = _oversized = _motorRevision = 0;
            _nonzeroMotorUpdates = _zeroMotorUpdates = _assembledNonzeroReplies = _assembledZeroReplies = 0;
            _malformed = _unsupportedHapticMode = _noMotorUpdate = 0;
            _steamDeckClassicWrites = _steamDeckHapticWrites = _steamDeckPulseWrites = _steamDeckMode1MotorUpdates = 0;
            _lastSteamWrite = null;
            _firstSteamClassicRejection = _lastSteamClassicRejection = _lastSteamClassicRejectionWithMotorWords = null;
            _motors = default;
            Volatile.Write(ref _pending, 0);
            _length = 0;
            return _current;
        }
    }

    internal void Revoke()
    {
        lock (_gate)
        {
            ResetDualLocked(0);
            _current = null;
            Volatile.Write(ref _pending, 0);
            _length = 0;
            _motors = default;
        }
    }

    internal void Observe(Binding binding, object sender, byte source, byte reportId,
        ReadOnlyMemory<byte> data, uint sdkSequence)
    {
        lock (_gate)
        {
            if (!ReferenceEquals(_current, binding) || !ReferenceEquals(binding.Controller, sender)) return;
            // Count known Deck command IDs even if transport or shape prevents decoding.
            if (binding.Profile == HostClassicMotorProtocol.Profile.SteamDeckClassicRumble &&
                (source is 0 or 1) && (reportId is 0xEB or 0xEA or 0x8F))
            {
                if (reportId == 0xEB) ++_steamDeckClassicWrites;
                else if (reportId == 0xEA) ++_steamDeckHapticWrites;
                else ++_steamDeckPulseWrites;
                _lastSteamWrite = new(source, reportId, data.Length, sdkSequence);
            }
            if (_dualSource != 0 && binding.Profile == HostClassicMotorProtocol.Profile.DualSenseEdgeUsb &&
                source == 0 && reportId == 0x02 && data.Length == 63) ObserveDualLocked(data.Span);
            if (data.Length > MaximumPayloadBytes) { ++_oversized; return; }
            if ((_pending & RawPending) != 0) ++_coalesced;
            data.Span.CopyTo(_payload);
            _length = data.Length;
            _source = source;
            _reportId = reportId;
            _sdkSequence = sdkSequence;
            ++_observed;
            int pending = _pending | RawPending;
            var decoded = HostClassicMotorProtocol.Decode(binding.Profile, source, reportId, data.Span, out var motors);
            if (decoded == HostClassicMotorProtocol.Result.Motors)
            {
                if (binding.Profile == HostClassicMotorProtocol.Profile.SteamDeckClassicRumble &&
                    data.Span[1] == HostClassicMotorProtocol.SteamDeckMode1) ++_steamDeckMode1MotorUpdates;
                _motors = motors;
                _motorSdkSequence = sdkSequence;
                ++_motorRevision;
                if (motors.IsStop) ++_zeroMotorUpdates;
                else ++_nonzeroMotorUpdates;
                pending |= MotorPending;
            }
            else if (decoded == HostClassicMotorProtocol.Result.Malformed) ++_malformed;
            else if (decoded == HostClassicMotorProtocol.Result.UnsupportedHapticMode)
            {
                ++_unsupportedHapticMode;
                // The Deck decoder already checked the transport, ID and body shape.
                if (binding.Profile == HostClassicMotorProtocol.Profile.SteamDeckClassicRumble)
                {
                    ReadOnlySpan<byte> body = data.Span;
                    var sample = new SteamClassicRejection(sdkSequence, body[0], body[1],
                        BinaryPrimitives.ReadUInt16LittleEndian(body[2..]),
                        BinaryPrimitives.ReadUInt16LittleEndian(body[4..]),
                        BinaryPrimitives.ReadUInt16LittleEndian(body[6..]),
                        unchecked((sbyte)body[8]), unchecked((sbyte)body[9]));
                    _firstSteamClassicRejection ??= sample;
                    _lastSteamClassicRejection = sample;
                    if ((sample.leftWord | sample.rightWord) != 0) _lastSteamClassicRejectionWithMotorWords = sample;
                }
            }
            else if (decoded == HostClassicMotorProtocol.Result.NoMotorUpdate) ++_noMotorUpdate;
            Volatile.Write(ref _pending, pending);
        }
    }

    private static string AppendFields(string response, string fields) =>
        string.Concat(response.AsSpan(0, response.Length - 1), response.Length == 2 ? "" : ",", fields.AsSpan(1));

    // Join both serialized objects directly into the final reply under the mailbox lock.
    private static string AppendBoth(string response, string raw, string motors)
    {
        int prefix = response.Length - 1;
        int length = prefix + (response.Length == 2 ? 0 : 1) + raw.Length - 2 + motors.Length;
        return string.Create(length, (response, raw, motors), static (dst, parts) =>
        {
            int at = parts.response.Length - 1;
            parts.response.AsSpan(0, at).CopyTo(dst);
            if (parts.response.Length != 2) dst[at++] = ',';
            parts.raw.AsSpan(1, parts.raw.Length - 2).CopyTo(dst[at..]);
            at += parts.raw.Length - 2;
            dst[at++] = ',';
            parts.motors.AsSpan(1).CopyTo(dst[at..]);
        });
    }

    internal string TryAppendBinding(string response, object controller, int maximumMessageBytes)
    {
        lock (_gate)
        {
            if (_current is null || !ReferenceEquals(_current.Controller, controller) ||
                _current.Profile == HostClassicMotorProtocol.Profile.Unsupported ||
                response.Length == 0 || response[^1] != '}') return response;
            var fields = JsonSerializer.Serialize(new
            {
                gameFeedbackBindingGeneration = _current.Generation,
                gameFeedbackProtocol = (int)_current.Profile
            });
            var candidate = AppendFields(response, fields);
            return Encoding.UTF8.GetByteCount(candidate) <= maximumMessageBytes ? candidate : response;
        }
    }

    internal string TryAppend(string response, object controller, int maximumMessageBytes, bool includeMotors = false, bool includeRaw = true)
    {
        int selected = (includeRaw ? RawPending : 0) | (includeMotors ? MotorPending : 0);
        if ((Volatile.Read(ref _pending) & selected) == 0) return response;
        lock (_gate)
        {
            if (_current is null || !ReferenceEquals(_current.Controller, controller) || (_pending & selected) == 0 ||
                response.Length == 0 || response[^1] != '}') return response;
            string? rawFields = null, motorFields = null;
            int delivered = 0;
            if (includeRaw && (_pending & RawPending) != 0)
            {
                var fields = JsonSerializer.Serialize(new
                {
                    gameOutputObservation = new
                    {
                        version = 1,
                        binding = "enclosing-validated-host-response",
                        generation = _current.Generation,
                        observed = _observed,
                        coalesced = _coalesced,
                        oversized = _oversized,
                        source = _source,
                        reportId = _reportId,
                        sdkSequence = _sdkSequence,
                        payloadBytes = _length,
                        payloadBase64 = Convert.ToBase64String(_payload, 0, _length),
                        protocolDecoded = false,
                        gameFeedbackForwardingProven = false,
                        physicalAcceptance = false
                    }
                });
                rawFields = fields;
                delivered |= RawPending;
            }
            if (includeMotors && (_pending & MotorPending) != 0)
            {
                motorFields = JsonSerializer.Serialize(new MotorReply(
                    _current.Generation, _motorRevision, _motors.Left, _motors.Right,
                    _motors.Compatibility, _motorSdkSequence), MotorReplyContext.Default.MotorReply);
                delivered |= MotorPending;
            }
            var candidate = rawFields is not null && motorFields is not null
                ? AppendBoth(response, rawFields, motorFields)
                : AppendFields(response, (rawFields ?? motorFields)!);
            if (Encoding.UTF8.GetByteCount(candidate) > maximumMessageBytes) return response;
            if ((delivered & MotorPending) != 0)
            {
                if (_motors.IsStop) ++_assembledZeroReplies;
                else ++_assembledNonzeroReplies;
            }
            Volatile.Write(ref _pending, _pending & ~delivered);
            return candidate;
        }
    }
}

internal readonly record struct MotorReply(ulong gameFeedbackGeneration, ulong gameFeedbackRevision,
    int gameFeedbackLeft, int gameFeedbackRight, int gameFeedbackCompatibility, uint gameFeedbackSdkSequence);

[System.Text.Json.Serialization.JsonSerializable(typeof(MotorReply))]
internal partial class MotorReplyContext : System.Text.Json.Serialization.JsonSerializerContext { }

// Protocol facts: locked DualSense Edge USB profile and Linux hid-playstation
// f24ba334afafc70c3149e9db9c0cf8ecc6d52a09. No upstream implementation is copied.
internal static class HostClassicMotorProtocol
{
    internal const byte SteamDeckMode1 = 1;
    internal enum Profile { Unsupported, DualSenseEdgeUsb, SteamDeckClassicRumble, XboxEliteXInputClassic }
    internal enum Result { NotApplicable, Malformed, NoMotorUpdate, UnsupportedHapticMode, Motors }
    internal readonly record struct Motors(byte Left, byte Right, byte Compatibility)
    {
        internal bool IsStop => Left == 0 && Right == 0;
    }

    internal static Profile Bind(string profileIdentity) => global::YeManCC.Capabilities.HcControllerGameFeedbackCapabilityCatalog.ResolveToken(profileIdentity) switch
    {
        1 => Profile.DualSenseEdgeUsb,
        2 => Profile.SteamDeckClassicRumble,
        3 => Profile.XboxEliteXInputClassic,
        _ => Profile.Unsupported
    };

    internal static Result Decode(Profile profile, byte source, byte reportId,
        ReadOnlySpan<byte> data, out Motors motors)
    {
        motors = default;
        if (profile == Profile.XboxEliteXInputClassic)
        {
            if (source != 2 || reportId != 0) return Result.NotApplicable;
            // The locked companion forwards XUSB IOCTL input unchanged.
            // Four bytes are raw XINPUT_VIBRATION WORDs, little-endian.
            if (data.Length == 4)
            {
                motors = new(data[1], data[3], 4);
                return Result.Motors;
            }
            // Packed InSetState: virtual index, LED, left8, right8, flags.
            // Its virtual index never chooses the physical source slot.
            if (data.Length != 5) return Result.Malformed;
            byte flags = data[4];
            if ((flags & ~0x03) != 0) return Result.Malformed;
            if ((flags & 0x02) == 0) return Result.NoMotorUpdate;
            motors = new(data[2], data[3], 4);
            return Result.Motors;
        }
        if (profile == Profile.SteamDeckClassicRumble)
        {
            // The no-report-ID Valve command's first byte is in ReportId.
            // USBIP HidFeature Data starts with length, then packed rumble fields.
            if (source != 1 || reportId != 0xEB) return Result.NotApplicable;
            if (data.Length != 63 || (data[0] != 0 && data[0] != 9)) return Result.Malformed;
            // HHD's virtual Deck includes paired 09 01 wire examples for both
            // nonzero 16-bit motors and explicit 0/0. Mode 1 requires length 9.
            if (data[1] != 0 && (data[1] != SteamDeckMode1 || data[0] != 9))
                return Result.UnsupportedHapticMode;
            // Preserve frozen HC's speed/256 adapter. Intensity/gain are not
            // extra amplitudes. Both normalized zeros explicitly settle game rumble.
            motors = new(data[5], data[7], 3);
            return Result.Motors;
        }
        if (profile != Profile.DualSenseEdgeUsb || source != 0 || reportId != 0x02)
            return Result.NotApplicable;
        // HMOutputPacket.ReportId is separate. The locked full report is 64 bytes.
        if (data.Length != 63) return Result.Malformed;
        byte flags0 = data[0];
        bool compatibility1 = (flags0 & 0x01) != 0;
        bool compatibility2 = (data[38] & 0x04) != 0;
        if (!compatibility1 && !compatibility2) return Result.NoMotorUpdate;
        if ((flags0 & 0x02) == 0) return Result.UnsupportedHapticMode;
        // The SDK profile uses full-report byte4 left and byte3 right. Preserve
        // separate amplitudes; zero/zero is an explicit motor stop update.
        motors = new(data[3], data[2], compatibility2 ? (byte)2 : (byte)1);
        return Result.Motors;
    }
}
