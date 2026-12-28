// Fixed-source fan owner, compiled into the existing backend DLL. No threads or
// default device factory. A caller supplies its current authorization predicate
// and an exact transport; declaration lookup never opens hardware.
using System;
using System.IO;
namespace YeManFanBackend.Capabilities;

public interface IPinnedFanTransport : IDisposable
{
    string EndpointIdentity { get; }
    bool IsReady { get; }
    // The session captures this exact resource before any external open can fail.
    void Initialize() { }
    // Finish a retained transaction without dropping the terminal needed for OEM return.
    void PrepareRetirement() { }
    // A failed read must throw; zero is valid data and cannot encode failure.
    byte ReadByte(ushort register);
    // A failed/short/unknown write must throw. Return is transport evidence only.
    void WriteByte(ushort register, byte value);
}
public enum PinnedFanPhase { Reserved, Opening, Ready, Active, Retiring, Closed }
public sealed record PinnedFanWriteReceipt(string DeviceId, long Generation, byte RegisterValue,string SourceCommit)
{
    public bool PhysicalEffectVerified => false;
    public byte? InitialDutyReadback { get; init; }
    public byte? FinalDutyReadback { get; init; }
}

public sealed class PinnedSourceFanSession : IDisposable
{
    private readonly object stateGate = new();
    private readonly Func<bool> ordinaryPermit;
    private readonly Func<IPinnedFanTransport> openTransport;
    private PinnedFanPhase phase = PinnedFanPhase.Reserved;
    private IPinnedFanTransport? transport;
    private string? endpoint;
    private int inFlight;
    private bool controlAttempted, automaticObserved;
    private bool primaryDutyOwed, secondaryDutyOwed, automaticCommandsReturned;
    private string? lastFailure;
    internal PinnedSourceFanSession(PinnedFanDescriptor descriptor,long generation,string contextToken,
        Func<bool> permit,Func<IPinnedFanTransport> factory)
    { Descriptor=descriptor;Generation=generation;ContextToken=contextToken;ordinaryPermit=permit;openTransport=factory; }
    public PinnedFanDescriptor Descriptor {get;}
    public long Generation {get;}
    public string ContextToken {get;}
    public PinnedFanPhase Phase {get{lock(stateGate)return phase;}}
    public bool PendingIo {get{lock(stateGate)return inFlight!=0;}}
    public bool ControlWasAttempted {get{lock(stateGate)return controlAttempted;}}
    public bool AutomaticReturnObserved {get{lock(stateGate)return automaticObserved;}}
    public bool AutomaticCommandsReturned {get{lock(stateGate)return automaticCommandsReturned;}}
    public string? LastFailure {get{lock(stateGate)return lastFailure;}}
    public string? Endpoint {get{lock(stateGate)return endpoint;}}

    // OP3 G3 Extreme only: group 4, offset EB is shared with OEM functions.
    // Never replace an unknown bit pattern or inherit another program's takeover.
    private const ushort Op3Gate=0x04EB;
    private const byte Op3Oem=0x02,Op3Host=0x66;
    private bool op3Gated,op3ModeIssued;
    public void UseOp3G3eGate()
    {
        lock(stateGate)
        {
            if(phase!=PinnedFanPhase.Reserved || inFlight!=0 ||
               Descriptor.DeviceId!="ymcc.device.OneXPlayer3" || Descriptor.Transport!=PinnedFanTransportKind.WmiBankedEc)
                throw new InvalidOperationException("OP3_GATE_PROFILE_REJECTED");
            op3Gated=true;
        }
    }
    private static void RequireGate(byte actual,byte expected)
    {
        if(actual!=expected)
            throw new IOException($"OP3_GATE_MISMATCH: expected=0x{expected:X2}, observed=0x{actual:X2}");
    }
    private void ReturnOp3Gate(IPinnedFanTransport target)
    {
        GuardTarget(target);
        var gate=target.ReadByte(Op3Gate);
        if(gate!=Op3Oem)
        {
            RequireGate(gate,Op3Host);
            GuardTarget(target);target.WriteByte(Op3Gate,Op3Oem);
            GuardTarget(target);RequireGate(target.ReadByte(Op3Gate),Op3Oem);
        }
    }
    public byte ScalePercent(double percent)
    {
        if(!double.IsFinite(percent)||percent<0||percent>100)
            throw new ArgumentOutOfRangeException(nameof(percent),"Fan percentage must be finite and within0..100");
        if(Descriptor.SecondaryDutyRegister.HasValue)
            return checked((byte)Math.Max(1,(int)(Descriptor.Maximum*((float)(int)percent/100f))));
        if(op3Gated)percent=Math.Max(5d,percent); // raw 0..8 can stall this fan
        return checked((byte)Math.Round(percent*(Descriptor.Maximum-Descriptor.Minimum)/100d+Descriptor.Minimum,
            MidpointRounding.ToEven));
    }
    private void Begin(bool opening)
    {
        if(!ordinaryPermit()) { Revoke();throw new InvalidOperationException("PINNED_FAN_CONTEXT_REVOKED"); }
        lock(stateGate)
        {
            if(!FanCapabilityCatalog.OwnsPinnedSource(this))throw new InvalidOperationException("PINNED_FAN_OWNER_STALE");
            if(inFlight!=0)throw new InvalidOperationException("PINNED_FAN_IO_PENDING");
            if(opening?phase!=PinnedFanPhase.Reserved:phase is not (PinnedFanPhase.Ready or PinnedFanPhase.Active))
                throw new InvalidOperationException("PINNED_FAN_PHASE_REJECTED");
            inFlight=1;if(opening)phase=PinnedFanPhase.Opening;
        }
    }
    private void End(bool failed)
    {
        lock(stateGate){inFlight=0;if(failed&&phase!=PinnedFanPhase.Closed)phase=PinnedFanPhase.Retiring;}
    }
    private void Guard()
    {
        if(!ordinaryPermit()) { Revoke();throw new InvalidOperationException("PINNED_FAN_CONTEXT_REVOKED"); }
        lock(stateGate)
        {
            if(phase is not (PinnedFanPhase.Opening or PinnedFanPhase.Ready or PinnedFanPhase.Active)||inFlight!=1||
                !FanCapabilityCatalog.OwnsPinnedSource(this))throw new InvalidOperationException("PINNED_FAN_OWNER_REVOKED");
        }
    }
    private void GuardTarget(IPinnedFanTransport target)
    {
        if(!FanCapabilityCatalog.OwnsPinnedSource(this)||!ReferenceEquals(target,transport)||
            !string.Equals(target.EndpointIdentity,endpoint,StringComparison.Ordinal))
            throw new InvalidOperationException("PINNED_FAN_ENDPOINT_CHANGED");
        if(!target.IsReady)throw new IOException("PINNED_FAN_TRANSPORT_NOT_READY");
    }
    private IPinnedFanTransport Target() => transport??throw new InvalidOperationException("PINNED_FAN_TRANSPORT_MISSING");
    private void Failure(Exception error){lock(stateGate)lastFailure=error.GetType().Name+": "+error.Message;}

    public void Open()
    {
        Begin(true);bool failed=true;
        try
        {
            var opened=openTransport()??throw new IOException("PINNED_FAN_TRANSPORT_MISSING");
            // Capture the returned exact transport even if stop arrived while
            // the factory was pending. Its cleanup debt must never disappear.
            lock(stateGate){transport=opened;endpoint=opened.EndpointIdentity;}
            if(string.IsNullOrEmpty(endpoint))throw new IOException("PINNED_FAN_ENDPOINT_MISSING");
            Guard();opened.Initialize();Guard();GuardTarget(opened);
            // A manual bit is firmware state, not an exclusive owner receipt.
            // Known automatic/manual modes are read-only admission; catalog ownership and the
            // first issued control write/readback still establish this session.
            if(!Descriptor.SecondaryDutyRegister.HasValue)
            {
                var mode=opened.ReadByte(Descriptor.ControlRegister);Guard();
                if(mode!=Descriptor.ControlOff&&mode!=Descriptor.ControlOn)
                    throw new InvalidOperationException($"PINNED_FAN_INVALID_CONTROL_MODE: 0x{mode:X2}");
            }
            lock(stateGate){if(phase!=PinnedFanPhase.Opening)throw new InvalidOperationException("PINNED_FAN_OWNER_REVOKED");phase=PinnedFanPhase.Ready;}
            failed=false;
        }
        catch(Exception error){Failure(error);throw;}
        finally{End(failed);}
    }
    public PinnedFanWriteReceipt ApplyPercent(double percent,Func<bool>? currentOperation=null)
    {
        var value=ScalePercent(percent);Begin(false);bool failed=true;
        void StepGuard()
        {
            Guard();
            if(currentOperation is not null&&!currentOperation())
            {Revoke();throw new InvalidOperationException("PINNED_FAN_OPERATION_SUPERSEDED");}
        }
        try
        {
            var target=Target();StepGuard();GuardTarget(target);
            if(Descriptor.SecondaryDutyRegister is ushort secondary)
            {
                void WriteDuty(ushort register,bool firstChannel)
                {
                    StepGuard();GuardTarget(target);
                    // An issued write may change firmware even when the transport throws.
                    lock(stateGate)
                    {
                        controlAttempted=true;automaticObserved=false;
                        if(firstChannel)primaryDutyOwed=true;else secondaryDutyOwed=true;
                    }
                    target.WriteByte(register,value);StepGuard();
                }
                WriteDuty(Descriptor.DutyRegister,true);
                WriteDuty(secondary,false);
                lock(stateGate){if(phase is not (PinnedFanPhase.Ready or PinnedFanPhase.Active))throw new InvalidOperationException("PINNED_FAN_OWNER_REVOKED");phase=PinnedFanPhase.Active;}
                failed=false;
                return new PinnedFanWriteReceipt(Descriptor.DeviceId,Generation,value,Descriptor.SourceCommit);
            }
            var mode=target.ReadByte(Descriptor.ControlRegister);StepGuard();
            // A transient zero must not trigger either a takeover or immediate lockout.
            if(Descriptor.Transport==PinnedFanTransportKind.WmiBankedEc && controlAttempted && mode==Descriptor.ControlOff)
            {
                GuardTarget(target);mode=target.ReadByte(Descriptor.ControlRegister);StepGuard();
            }
            bool first;lock(stateGate)first=!controlAttempted;
            void CheckGate()
            {
                if(!op3Gated)return;
                StepGuard();GuardTarget(target);
                var gate=target.ReadByte(Op3Gate);StepGuard();
                RequireGate(gate,Op3Host);
            }
            if(op3Gated && first)
            {
                if(mode!=Descriptor.ControlOff)throw new IOException("OP3_MANUAL_MODE_BUSY");
                GuardTarget(target);
                var prior=target.ReadByte(Op3Gate);StepGuard();
                RequireGate(prior,Op3Oem);
                GuardTarget(target);
                // The provider may change firmware and then throw. Return debt
                // starts before dispatch, even if PWM enable is never reached.
                lock(stateGate){controlAttempted=true;automaticObserved=false;}
                target.WriteByte(Op3Gate,Op3Host);StepGuard();
            }
            CheckGate();
            if(first)
            {
                if(mode!=Descriptor.ControlOff&&mode!=Descriptor.ControlOn)
                    throw new InvalidOperationException($"PINNED_FAN_INVALID_CONTROL_MODE: 0x{mode:X2}");
                StepGuard();GuardTarget(target);
                // Only the imminent call incurs return debt. A prior guard refusal
                // must not clear a manual mode this session never wrote.
                lock(stateGate){controlAttempted=true;automaticObserved=false;}
                if(op3Gated)op3ModeIssued=true;
                target.WriteByte(Descriptor.ControlRegister,Descriptor.ControlOn);StepGuard();
                if(target.ReadByte(Descriptor.ControlRegister)!=Descriptor.ControlOn)
                    throw new IOException("PINNED_FAN_CONTROL_NOT_OBSERVED");
                StepGuard();CheckGate();
            }
            else if(mode!=Descriptor.ControlOn)throw new InvalidOperationException($"PINNED_FAN_OWNERSHIP_LOST: register=0x{Descriptor.ControlRegister:X4}, observed=0x{mode:X2}, expected=0x{Descriptor.ControlOn:X2}");
            StepGuard();GuardTarget(target);target.WriteByte(Descriptor.DutyRegister,value);StepGuard();
            byte? initialDuty=null,finalDuty=null;
            // A constant maximum curve has no temperature edge to resend a dropped
            // command. Verify the banked setpoint, not RPM. Never reclaim manual mode.
            if(Descriptor.Transport==PinnedFanTransportKind.WmiBankedEc && percent==100d)
            {
                byte ReadCurrent(ushort register)
                {
                    StepGuard();GuardTarget(target);
                    var observed=target.ReadByte(register);StepGuard();return observed;
                }
                initialDuty=finalDuty=ReadCurrent(Descriptor.DutyRegister);
                if(initialDuty<value)
                {
                    var currentMode=ReadCurrent(Descriptor.ControlRegister);
                    if(currentMode==Descriptor.ControlOff)currentMode=ReadCurrent(Descriptor.ControlRegister);
                    if(currentMode!=Descriptor.ControlOn)
                        throw new InvalidOperationException($"PINNED_FAN_OWNERSHIP_LOST: register=0x{Descriptor.ControlRegister:X4}, observed=0x{currentMode:X2}, expected=0x{Descriptor.ControlOn:X2}");
                    StepGuard();GuardTarget(target);
                    CheckGate();
                    target.WriteByte(Descriptor.DutyRegister,value);StepGuard();
                    finalDuty=ReadCurrent(Descriptor.DutyRegister);
                }
                if(finalDuty!=value)
                    throw new IOException($"PINNED_FAN_DUTY_MISMATCH: register=0x{Descriptor.DutyRegister:X4}, expected={value}, first={initialDuty}, final={finalDuty}");
            }
            lock(stateGate){if(phase is not (PinnedFanPhase.Ready or PinnedFanPhase.Active))throw new InvalidOperationException("PINNED_FAN_OWNER_REVOKED");phase=PinnedFanPhase.Active;}
            failed=false;
            return new PinnedFanWriteReceipt(Descriptor.DeviceId,Generation,value,Descriptor.SourceCommit)
                { InitialDutyReadback=initialDuty,FinalDutyReadback=finalDuty };
        }
        catch(Exception error){Failure(error);throw;}
        finally{End(failed);}
    }
    // Called only from a live, leased verification. Never issue control-on here.
    // Normally one repair per drift episode. Only a paced OP3 lease may
    // refresh the recurrent 20% readback observed on December 23.
    private bool bankedRepairPending;
    private byte lastRepairedFrom;
    public (byte Expected,byte Before,byte After)? VerifyBankedTarget(double percent,Func<bool> current,
        bool pacedLease=false)
    {
        if(Descriptor.Transport!=PinnedFanTransportKind.WmiBankedEc || Phase!=PinnedFanPhase.Active)
            throw new InvalidOperationException("PINNED_FAN_NOT_ACTIVE_BANKED");
        var expected=ScalePercent(percent);
        Begin(false);bool failed=true;
        try
        {
            var target=Target();
            bool Ready(){Guard();GuardTarget(target);return current();}
            bool ManualStillHeld()
            {
                if(!Ready())return false;
                var mode=target.ReadByte(Descriptor.ControlRegister);
                if(!Ready())return false;
                if(mode==Descriptor.ControlOff)
                {
                    mode=target.ReadByte(Descriptor.ControlRegister);
                    if(!Ready())return false;
                }
                if(mode!=Descriptor.ControlOn)
                    throw new IOException($"PINNED_FAN_OWNERSHIP_LOST: register=0x{Descriptor.ControlRegister:X4}, observed=0x{mode:X2}, expected=0x{Descriptor.ControlOn:X2}");
                if(op3Gated)
                {
                    var gate=target.ReadByte(Op3Gate);
                    if(!Ready())return false;
                    RequireGate(gate,Op3Host);
                }
                return true;
            }
            if(!ManualStillHeld()){failed=false;return null;}
            var before=target.ReadByte(Descriptor.DutyRegister);
            if(!Ready()){failed=false;return null;}
            if(before==expected){bankedRepairPending=false;failed=false;return (expected,before,before);}
            // Do not fight a higher cooling request or an external writer.
            var op3Floor=pacedLease && Descriptor.DeviceId=="ymcc.device.OneXPlayer3" &&
                before==ScalePercent(20) && before<expected;
            if(before>expected || (bankedRepairPending && !(op3Floor && lastRepairedFrom==before)))
                throw new IOException($"PINNED_FAN_DUTY_DRIFT: expected={expected}, observed={before}, priorRepair={bankedRepairPending}");
            if(!(op3Gated && op3Floor) && !ManualStillHeld()){failed=false;return null;}
            if(op3Floor)
            {
                // Do not overwrite an intervening cooling request. A fresh
                // manual observation is mandatory; never write the mode here.
                var confirmed=target.ReadByte(Descriptor.DutyRegister);
                if(!Ready()){failed=false;return null;}
                if(confirmed==expected){bankedRepairPending=false;failed=false;return (expected,expected,expected);}
                if(confirmed!=before)
                    throw new IOException($"PINNED_FAN_DUTY_UNSTABLE: expected={expected}, before={before}, confirmed={confirmed}");
                if(!ManualStillHeld()){failed=false;return null;}
            }
            bankedRepairPending=true;
            lastRepairedFrom=before;
            target.WriteByte(Descriptor.DutyRegister,expected);
            if(!Ready()){failed=false;return null;}
            var after=target.ReadByte(Descriptor.DutyRegister);
            if(!Ready()){failed=false;return null;}
            if(after!=expected)
                throw new IOException($"PINNED_FAN_DUTY_MISMATCH: expected={expected}, first={before}, final={after}");
            failed=false;return (expected,before,after);
        }
        catch(Exception error){Failure(error);throw;}
        finally{End(failed);}
    }
    public byte? ReadDutyRegister()
    {
        Begin(false);bool failed=true;
        try{var target=Target();Guard();GuardTarget(target);var value=target.ReadByte(Descriptor.DutyRegister);Guard();failed=false;return value;}
        catch(Exception error){Failure(error);throw;}
        finally{End(failed);}
    }
    public float? ReadTemperature()
    {
        if(Descriptor.TemperatureRegister is not ushort register)return null;
        Begin(false);bool failed=true;
        try{var target=Target();Guard();GuardTarget(target);var value=target.ReadByte(register);Guard();failed=false;return value is >0 and <=110?value:null;}
        catch(Exception error){Failure(error);throw;}
        finally{End(failed);}
    }
    // Non-blocking announcement. It never waits on a driver/COM call and
    // prevents every subsequent ordinary step. The issued call retains debt.
    public void Revoke(){lock(stateGate){if(phase!=PinnedFanPhase.Closed)phase=PinnedFanPhase.Retiring;}}
    public bool TryStop()
    {
        lock(stateGate)
        {
            if(phase==PinnedFanPhase.Closed)return true;
            phase=PinnedFanPhase.Retiring;
            if(inFlight!=0)return false;
            if(!FanCapabilityCatalog.OwnsPinnedSource(this))return false;
            inFlight=1;
        }
        try
        {
            var target=transport;
            if(target is not null)
            {
                target.PrepareRetirement();
                if(controlAttempted&&!automaticObserved&&!automaticCommandsReturned)
                {
                    if(Descriptor.SecondaryDutyRegister is ushort secondary)
                    {
                        ReturnDualDuty(target,secondary);
                        lock(stateGate)automaticCommandsReturned=true;
                    }
                    else
                    {
                        if(op3Gated)ReturnOp3Gate(target);
                        GuardTarget(target);var mode=target.ReadByte(Descriptor.ControlRegister);
                        if(mode!=Descriptor.ControlOff)
                        {
                            if(mode!=Descriptor.ControlOn)throw new InvalidOperationException($"PINNED_FAN_FOREIGN_RETURN_MODE: register=0x{Descriptor.ControlRegister:X4}, observed=0x{mode:X2}, manual=0x{Descriptor.ControlOn:X2}, automatic=0x{Descriptor.ControlOff:X2}");
                            if(op3Gated)
                            {
                                if(!op3ModeIssued)throw new IOException("OP3_FOREIGN_MANUAL_MODE");
                                GuardTarget(target);RequireGate(target.ReadByte(Op3Gate),Op3Oem);
                            }
                            GuardTarget(target);target.WriteByte(Descriptor.ControlRegister,Descriptor.ControlOff);
                            GuardTarget(target);mode=target.ReadByte(Descriptor.ControlRegister);
                        }
                        if(mode!=Descriptor.ControlOff)throw new IOException("PINNED_FAN_OEM_RETURN_NOT_OBSERVED");
                        if(op3Gated){GuardTarget(target);RequireGate(target.ReadByte(Op3Gate),Op3Oem);}
                        lock(stateGate)automaticObserved=true;
                    }
                }
                // An exact retained transport remains owned if Dispose throws
                // or still reports an open handle. No new lease may pass it.
                if(!ReferenceEquals(target,transport)||target.EndpointIdentity!=endpoint)
                    throw new InvalidOperationException("PINNED_FAN_ENDPOINT_CHANGED");
                target.Dispose();
                if(target.IsReady)throw new IOException("PINNED_FAN_TRANSPORT_CLOSE_NOT_OBSERVED");
            }
            lock(stateGate)transport=null;
            FanCapabilityCatalog.ReleasePinnedSource(this);
            lock(stateGate)phase=PinnedFanPhase.Closed;
            return true;
        }
        catch(Exception error){Failure(error);return false;}
        finally{lock(stateGate)inFlight=0;}
    }
    private void ReturnDualDuty(IPinnedFanTransport target,ushort secondary)
    {
        Exception? failure=null;
        void ReturnChannel(ushort register,ref bool owed)
        {
            if(!owed)return;
            try
            {
                target.PrepareRetirement();GuardTarget(target);
                target.WriteByte(register,0);
                // GPDTool issues zero without reading these duty registers. A
                // checked write retires the command debt, not physical ownership.
                owed=false;
            }
            catch(Exception error){failure=failure is null?error:new AggregateException(failure,error);}
        }
        ReturnChannel(Descriptor.DutyRegister,ref primaryDutyOwed);
        ReturnChannel(secondary,ref secondaryDutyOwed);
        if(failure is not null)throw failure;
    }
    public void Dispose()
    {if(!TryStop())throw new InvalidOperationException("PINNED_FAN_RETURN_PENDING: "+LastFailure);}
}
