using System;
using System.Text.Json;
using YeManCC.SharedSleepPower;

internal static partial class Program
{
    // Recognize just the compact UTF-8 shape produced by focusIsolationBuildTypedSubmitText.
    // Any unrecognized shape, error or extra member is left to TryParseEnvelope's general
    // parser. No host state is changed while selecting the shape.
    private ref struct CompactWireReader
    {
        private Utf8JsonReader _reader;
        public CompactWireReader(ReadOnlySpan<byte> bytes) => _reader = new Utf8JsonReader(bytes);

        private bool Next(JsonTokenType token) => _reader.Read() && _reader.TokenType == token;
        private bool Key(ReadOnlySpan<byte> key) =>
            Next(JsonTokenType.PropertyName) && !_reader.ValueIsEscaped && _reader.ValueSpan.SequenceEqual(key);
        private bool Start(ReadOnlySpan<byte> key) => Key(key) && Next(JsonTokenType.StartObject);
        private bool End() => Next(JsonTokenType.EndObject);

        private bool Integer(ReadOnlySpan<byte> key, out int value)
        {
            value = 0;
            return Key(key) && Next(JsonTokenType.Number) && _reader.TryGetInt32(out value);
        }
        private bool Positive(ReadOnlySpan<byte> key, out ulong value)
        {
            value = 0;
            return Key(key) && Next(JsonTokenType.Number) && _reader.TryGetUInt64(out value) && value != 0;
        }
        private bool Axis(ReadOnlySpan<byte> key, float lower, out float value)
        {
            value = 0;
            return Key(key) && Next(JsonTokenType.Number) && _reader.TryGetSingle(out value) &&
                float.IsFinite(value) && !(value == 0f && _reader.ValueSpan[0] == (byte)'-') &&
                value >= lower && value <= 1f;
        }
        private bool Component(ReadOnlySpan<byte> key, out double value)
        {
            value = 0;
            return Key(key) && Next(JsonTokenType.Number) && _reader.TryGetDouble(out value) && double.IsFinite(value);
        }
        private bool Text(ReadOnlySpan<byte> key, out string value, string? expected = null)
        {
            value = string.Empty;
            if (!Key(key) || !Next(JsonTokenType.String) || _reader.ValueIsEscaped ||
                _reader.ValueSpan.Length is 0 or > 160 || _reader.ValueSpan.ContainsAnyExceptInRange((byte)32, (byte)126))
                return false;
            value = expected is not null && _reader.ValueTextEquals(expected) ? expected : _reader.GetString()!;
            return true;
        }

        public bool TryRead(CommandEnvelope tuple, string binding, out CommandEnvelope? frame)
        {
            frame = null;
            if (!Next(JsonTokenType.StartObject) ||
                !Integer("backButtons"u8, out var back) || back is < 0 or > 15 ||
                !Integer("buttons"u8, out var buttons) || buttons is < 0 or > 65535 ||
                !Key("command"u8) || !Next(JsonTokenType.String) || !_reader.ValueTextEquals("SUBMIT_FRAME"u8) ||
                !Positive("compactFrameRequestVersion"u8, out var compact) || compact != 1)
                return false;

            if (!Start("imu"u8) || !Start("accelG"u8) ||
                !Component("x"u8, out var ax) || !Component("y"u8, out var ay) || !Component("z"u8, out var az) || !End() ||
                !Key("admitted"u8) || !_reader.Read() || _reader.TokenType is not (JsonTokenType.True or JsonTokenType.False))
                return false;
            bool admitted = _reader.TokenType == JsonTokenType.True;
            if (!Start("gyroDps"u8) ||
                !Component("x"u8, out var gx) || !Component("y"u8, out var gy) || !Component("z"u8, out var gz) || !End() ||
                !Start("quaternion"u8) || !Component("w"u8, out var qw) || !Component("x"u8, out var qx) ||
                !Component("y"u8, out var qy) || !Component("z"u8, out var qz) || !End() || !End())
                return false;

            if (!Axis("lt"u8, 0, out var lt) || !Axis("ltRaw"u8, 0, out var ltRaw) ||
                !Axis("lx"u8, -1, out var lx) || !Axis("ly"u8, -1, out var ly) ||
                !Positive("monotonicTick"u8, out var tick) || !Text("motionPairProofId"u8, out var proof) ||
                !Text("normalizedInputHash"u8, out var hash) || !IsSha256(hash) ||
                !Positive("protocolVersion"u8, out var version) || version != ProtocolVersion)
                return false;

            if (!Start("raw"u8) || !Integer("bLeftTrigger"u8, out var bl) || !Integer("bRightTrigger"u8, out var br) ||
                !Integer("buttons"u8, out var rawButtons) ||
                !Integer("sThumbLX"u8, out var slx) || !Integer("sThumbLY"u8, out var sly) ||
                !Integer("sThumbRX"u8, out var srx) || !Integer("sThumbRY"u8, out var sry) || !End() ||
                !Text("requestId"u8, out var requestId) ||
                !Axis("rt"u8, 0, out var rt) || !Axis("rtRaw"u8, 0, out var rtRaw))
                return false;

            var axes = this;
            if (!Axis("rx"u8, -1, out var rx) || !Axis("ry"u8, -1, out var ry))
            {
                this = axes;
                if (!Axis("ry"u8, -1, out ry) || !Axis("rx"u8, -1, out rx)) return false;
            }
            if (!Positive("sampleSequence"u8, out var sample)) return false;
            int screenButtons = 0;
            var optional = this;
            bool haveScreen = Key("screenButtons"u8);
            if (haveScreen)
            {
                if (!_reader.Read()) return false;
                using var screen = JsonDocument.ParseValue(ref _reader);
                if (!TryReadScreenButtons(screen.RootElement, tuple.Persona, out screenButtons)) return false;
            }
            else this = optional;
            if (!Positive("sequence"u8, out var sequence) || !Text("startupNonce"u8, out var nonce, tuple.StartupNonce))
                return false;

            ScreenPad left = default, right = default;
            bool havePads = false, haveBinding = false;
            string? power = null;
            // The native writer places the binding last. Older senders may add
            // optional fields after it. Admit each recognized field only once.
            while (Next(JsonTokenType.PropertyName))
            {
                if (_reader.ValueIsEscaped) return false;
                var name = _reader.ValueSpan;
                if (!haveBinding && name.SequenceEqual("frameReplyBinding"u8))
                {
                    if (!Next(JsonTokenType.String) || !_reader.ValueTextEquals(binding) || !IsSha256(binding))
                        return false;
                    haveBinding = true;
                }
                else if (power is null && name.SequenceEqual("sharedPowerBinding"u8))
                {
                    if (!Next(JsonTokenType.String) || _reader.ValueIsEscaped) return false;
                    power = _reader.GetString();
                    if (!RemotePowerOfferHeaderV1.TryParse(power, out _)) return false;
                }
                else if (!havePads && name.SequenceEqual("touchpads"u8))
                {
                    if (tuple.Persona is not ("steamdeck" or "dualsense-edge") || !_reader.Read()) return false;
                    using var pads = JsonDocument.ParseValue(ref _reader);
                    if (!TryReadScreenPads(pads.RootElement, out left, out right)) return false;
                    havePads = true;
                }
                else if (!haveScreen && name.SequenceEqual("screenButtons"u8))
                {
                    if (!_reader.Read()) return false;
                    using var screen = JsonDocument.ParseValue(ref _reader);
                    if (!TryReadScreenButtons(screen.RootElement, tuple.Persona, out screenButtons)) return false;
                    haveScreen = true;
                }
                else return false;
            }
            if (!haveBinding || _reader.TokenType != JsonTokenType.EndObject || _reader.Read() ||
                hash != CanonicalFrameHash(buttons, lx, ly, rx, ry, lt, rt))
                return false;

            frame = new CommandEnvelope("SUBMIT_FRAME", requestId, sequence, tuple.RunId, tuple.Epoch,
                tuple.PowerGeneration, tuple.TargetId, tuple.OwnerIdentity, tuple.Persona, tuple.ProfileIdentity,
                nonce, tuple.ConfigRevision, tuple.ConfigHash)
            {
                SharedPowerBinding = power, FrameReplyBinding = binding,
                ScreenButtons = screenButtons, ScreenPadsPresent = havePads, ScreenPadLeft = left, ScreenPadRight = right,
                Buttons = buttons, Lx = lx, Ly = ly, Rx = rx, Ry = ry, Lt = lt, Rt = rt,
                LtRaw = ltRaw, RtRaw = rtRaw, RawButtons = rawButtons,
                RawThumbLX = (short)Math.Clamp(slx, short.MinValue, short.MaxValue),
                RawThumbLY = (short)Math.Clamp(sly, short.MinValue, short.MaxValue),
                RawThumbRX = (short)Math.Clamp(srx, short.MinValue, short.MaxValue),
                RawThumbRY = (short)Math.Clamp(sry, short.MinValue, short.MaxValue),
                RawLeftTrigger = (byte)Math.Clamp(bl, 0, 255), RawRightTrigger = (byte)Math.Clamp(br, 0, 255),
                HasRawDomain = true, SampleSequence = sample, MonotonicTick = tick,
                NormalizedInputHash = hash, MotionPairProofId = proof,
                ImuAdmitted = admitted, ImuGyroX = gx, ImuGyroY = gy, ImuGyroZ = gz,
                ImuAccelX = ax, ImuAccelY = ay, ImuAccelZ = az,
                ImuQuatW = qw, ImuQuatX = qx, ImuQuatY = qy, ImuQuatZ = qz,
                ImuQuaternionPresent = true, BackButtons = back
            };
            return true;
        }
    }
}
