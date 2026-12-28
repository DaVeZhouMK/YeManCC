using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using YeManFanBackend.Capabilities;
namespace YeManFanHost;

internal sealed partial class RealHcBackend
{
    private const bool SourceHostOuterLifecycleIntegrated = true;
    private bool sourceConsumerForSelfTest;
    private Func<IPinnedFanTransport>? sourceTerminalForSelfTest;
    private PinnedSourceFanSession? sourceFanSession;
    private long maximumReceiptGeneration=-1;
    private long sourceFanAdmissionEpoch,sourceFanControlCycle;
    private bool sourceFanOpening;
    private static readonly FanRoute SourceFanRoute = new(FanRouteKind.GenericDuty,
        "Source-bound fan owner", false, false, FanRestoreStrategy.PinnedSourceAutomatic,
        FanEvidenceMode.SourceTransport, FanRoutePrecondition.SourceTransportOwned);
    private bool SourceControlConnected => pinnedFanSource is not null &&
        (SourceHostOuterLifecycleIntegrated || sourceConsumerForSelfTest);
    private FanRoute? PinnedSourceRoute=>SourceControlConnected?SourceFanRoute:null;
    internal bool SourceControlMode=>SourceControlConnected;
    internal bool SourceOwnerEntered=>sourceFanSession is not null;
    internal bool SourceIoPending=>sourceFanSession?.PendingIo==true;
    internal long? SourceGeneration=>sourceFanSession?.Generation;
    internal string? CurrentControlOpenOperationId=>SourceControlMode&&sourceFanSession is not null
        ? $"source-open:{backendHostInstanceId}:{sourceFanSession.Generation}:{sourceFanAdmissionEpoch}:{sourceFanControlCycle}"
        : LastCompatEntryOperationIdObserved;
    private bool TryObserveSourceReopenReceipt(FanHostEngine.ReopenBinding? binding,string host,string? cycle,
        long sessionGeneration,out string detail)
    {
        if(binding is null){detail="source-reopen:no-binding";return false;}
        if(sessionGeneration!=SourceGeneration||!SourceSessionReady(out detail))
        {detail="source-reopen:owner-not-current";return false;}
        var reason=FanHostEngine.ReopenBindingRejection(binding.HostInstanceId,host,binding.CycleId,cycle,
            binding.SessionGeneration,sessionGeneration,binding.BaselineOperationId,CurrentControlOpenOperationId);
        detail=reason??"source-reopen:exact-new-catalog-generation-current-session";
        return reason is null;
    }
    internal bool SourceTransportCloseConfirmed=>sourceFanSession is {Phase:PinnedFanPhase.Closed,PendingIo:false};
    internal bool SourceAutomaticReturnObserved=>sourceFanSession?.AutomaticReturnObserved==true;
    internal bool SourceReturnActionCompleted=>SourceAutomaticReturnObserved||sourceFanSession?.AutomaticCommandsReturned==true;
    internal bool SourceWritesObserved=>sourceFanSession?.ControlWasAttempted==true;
    internal bool SourceCloseIsOwed=>sourceFanSession is not null&&!SourceTransportCloseConfirmed;
    internal bool SourceControlCloseComplete=>!IsOpen && (sourceFanSession is null ? !sourceFanOpening : SourceTransportCloseConfirmed);
    private bool SourcePermit(long epoch)
    {
        if(!SourceControlConnected||Volatile.Read(ref closeWriteBlocked)!=0||
            Volatile.Read(ref suspendGateEpoch)!=epoch||Volatile.Read(ref hcFactoryDisposed)!=0)
            return false;
        // Keep public cancellation outside the legacy authorization catch:
        // Session.Open retains returned transport debt before its next Guard.
        RequireCurrentPublicPower();
        try{return CanWrite&&(sourceFanOpening||IsOpen);}catch{return false;}
    }
    private void OpenPinnedSourceCore()
    {
        EnsureRealWriteAuthorization();
        if(SourceCloseIsOwed)throw new FanApiException(409,"SOURCE_FAN_RETURN_PENDING","Previous source owner has not retired");
        var source=pinnedFanSource!;sourceFanAdmissionEpoch=Volatile.Read(ref suspendGateEpoch);
        sourceFanControlCycle=ControlCycleId;
        bankedNextCheck=0;bankedFloorRepairs=0;
        if(Volatile.Read(ref closeWriteBlocked)!=0)throw new FanApiException(409,"SOURCE_FAN_CLOSED","Source Host is closed");
        sourceFanOpening=true;openAttempted=true;closed=false;
        oemRestoreVerified=false;oemRestoreEvidence="none";oemReleaseActionKind="not-attempted";
        oemReleaseActionEvidence="none";oemOwnershipStatus="source-owner-opening";
        try
        {
            var context=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
                backendHostInstanceId+"|"+ControlCycleId+"|"+sourceFanAdmissionEpoch+"|"+options.SessionToken)));
            sourceFanSession=FanCapabilityCatalog.AcquirePinnedFanSource(source,context,
                ()=>SourcePermit(sourceFanAdmissionEpoch),()=>sourceConsumerForSelfTest
                    ? (sourceTerminalForSelfTest?.Invoke()??throw new InvalidOperationException("SOURCE_FIXTURE_TERMINAL_MISSING"))
                    : PinnedSourceFanTransports.Open(assembly!,source));
            if(op3G3eFanGate)sourceFanSession.UseOp3G3eGate();
            sourceFanSession.Open();
            if(!SourcePermit(sourceFanAdmissionEpoch))throw new InvalidOperationException("SOURCE_FAN_OPEN_SUPERSEDED");
            IsOpen=true;oemBaselineCaptured=true;baselineRestoreRoute=source.ModelClass;
            baselineStrategy=FanRestoreStrategy.PinnedSourceAutomatic;
            sessionRouteMarker=SourceSessionMarker(sourceFanSession);
            oemOwnershipStatus="source-mode-observed-no-control-write";
        }
        catch
        {
            sourceFanSession?.Revoke();
            if(sourceFanSession?.TryStop()!=false){IsOpen=false;openAttempted=false;closed=true;sessionRouteMarker=null;}
            throw;
        }
        finally{sourceFanOpening=false;}
    }
    private string SourceSessionMarker(PinnedSourceFanSession owner)=>
        $"source:{owner.Descriptor.DeviceId}:{owner.Generation}:{sourceFanAdmissionEpoch}:{sourceFanControlCycle}";
    private bool SourceSessionReady(out string reason)
    {
        var owner=sourceFanSession;
        if(!IsOpen||owner is null||!ReferenceEquals(owner.Descriptor,pinnedFanSource)||
            owner.Phase is not (PinnedFanPhase.Ready or PinnedFanPhase.Active)||
            !oemBaselineCaptured||baselineRestoreRoute!=SourceModelClass||
            Volatile.Read(ref suspendGateEpoch)!=sourceFanAdmissionEpoch||sourceFanControlCycle!=ControlCycleId||
            baselineStrategy!=FanRestoreStrategy.PinnedSourceAutomatic||
            !string.Equals(sessionRouteMarker,SourceSessionMarker(owner),StringComparison.Ordinal))
        {reason="source-owner-or-generation-not-ready";return false;}
        reason="source-owner-ready";return true;
    }
    private bool ApplyPinnedSourceCurveCore(IReadOnlyList<FanNode> nodes,long admittedEpoch)
    {
        EnsureRealWriteSession();ValidateCurve(nodes);
        if(admittedEpoch!=sourceFanAdmissionEpoch||!SourcePermit(admittedEpoch))
            throw new FanApiException(409,"SOURCE_FAN_SUPERSEDED","Curve admission is stale");
        var duties=Enumerable.Range(0,11).Select(i=>Interpolate(nodes,i*10)).ToArray();
        var curve=activeFanProfile is PinnedSourceFanCurve previous
            ? previous.WithCurve(duties) : new PinnedSourceFanCurve(pinnedFanSource!,duties);
        activeCurveDuties=duties;activeFanProfile=curve;lastDispatchedTemperature=null;
        lastDispatchedFanProfile=null;lastTemperatureC=null;lastDutyPercent=null;
        lastControlWriteEvidence="source-curve-armed-awaiting-valid-temperature";
        if(TrySubmitMaximumFanDuty(duties,admittedEpoch))return true;
        // One existing shared-memory sensor owner. The test seam creates only
        // its dormant object and stamps the real freshness field before callback.
        if(sourceConsumerForSelfTest)cpuTemperatureMonitor??=new HWiNFOTemperatureMonitor();
        else EnsureCpuTemperatureLoop();
        return true;
    }
    private void WritePinnedSourceDuty(double duty,long? admittedEpoch=null)
    {
        RequireCurrentPublicPower();
        var owner=sourceFanSession??throw new InvalidOperationException("SOURCE_FAN_OWNER_MISSING");
        var operation=CaptureFanDispatchOwner(admittedEpoch);
        PinnedFanWriteReceipt receipt;
        try
        {
            receipt=owner.ApplyPercent(duty,()=>RequireCurrentPublicPower()&&SourcePermit(sourceFanAdmissionEpoch)&&
                IsFanDispatchOwnerCurrent(operation)&&!operationTimedOut&&
                (admittedEpoch==sourceFanAdmissionEpoch||!AreTemperatureWritesBlocked()));
        }
        catch(Exception error) when(owner.Descriptor.Transport==PinnedFanTransportKind.WmiBankedEc && duty==100d)
        {
            lastControlWriteEvidence="banked-maximum-not-confirmed";
            Diagnostic?.Invoke("source.banked-maximum.failed",new { owner.Descriptor.DeviceId,owner.Generation,
                expected=owner.Descriptor.Maximum,error=error.Message,physicalEffectVerified=false });
            throw;
        }
        lastControlWriteEvidence="source-transport-returned-physical-effect-not-observed";
        if(op3G3eFanGate && op3GateLoggedGeneration!=receipt.Generation)
        {
            op3GateLoggedGeneration=receipt.Generation;
            Diagnostic?.Invoke("source.op3-gate.observed",new { receipt.DeviceId,receipt.Generation,
                receipt.RegisterValue,physicalEffectVerified=false });
        }
        if(receipt.FinalDutyReadback.HasValue && maximumReceiptGeneration!=receipt.Generation)
        {
            maximumReceiptGeneration=receipt.Generation;
            Diagnostic?.Invoke("source.banked-maximum.observed",receipt);
        }
        Diagnostic?.Invoke("source.fan-duty.returned",new { receipt.DeviceId,receipt.Generation,
            receipt.RegisterValue,receipt.SourceCommit,receipt.PhysicalEffectVerified });
    }
    private long op3GateLoggedGeneration=-1;
    private long bankedNextCheck,bankedObservedGeneration=-1,bankedFloorRepairs;
    private void VerifyHeldBankedTarget(long epoch)
    {
        var owner=sourceFanSession;
        if(owner is not {Phase:PinnedFanPhase.Active,Descriptor.Transport:PinnedFanTransportKind.WmiBankedEc} ||
            Environment.TickCount64<bankedNextCheck || currentVerificationDeadline==long.MaxValue)return;
        if(AreTemperatureWritesBlocked())return;
        var request=SharedPowerContext.Borrowed;
        using var control=EnterControlPublicPower();
        var target=MonitorTargetForRead();
        if(target is null)return;
        bool Current()
        {
            if(Environment.TickCount64>=currentVerificationDeadline || HeartbeatCrossedSuspend(epoch) ||
                !ReferenceEquals(owner,sourceFanSession) || !ReferenceEquals(target,MonitorTargetForRead()) ||
                (request is not null && !request.IsCurrent))return false;
            if(target.TemperatureIndependent)return IsMaximumFanCurve(activeCurveDuties);
            return !temperatureStaleSignaled && cpuTemperatureMonitor is { } monitor &&
                monitor.SampleBoundary==lastDispatchedSampleBoundary && monitor.SampleBoundaryCurrent &&
                Environment.TickCount64-lastTemperatureTick<=TemperatureStaleTimeoutMs;
        }
        if(!Current())return;
        bankedNextCheck=Environment.TickCount64+3000;
        try
        {
            var result=owner.VerifyBankedTarget(target.Percent,Current,pacedLease:true);
            if(result is not { } observation)return;
            var repaired=observation.Before!=observation.Expected;
            // Keep sustained refresh diagnostics bounded: first, second, fourth, ...
            var floorRepair=repaired && owner.Descriptor.DeviceId=="ymcc.device.OneXPlayer3" &&
                observation.Before==owner.ScalePercent(20);
            if(floorRepair)bankedFloorRepairs++;
            if(floorRepair && (bankedFloorRepairs & (bankedFloorRepairs-1))!=0)return;
            if(repaired || bankedObservedGeneration!=owner.Generation)
            {
                bankedObservedGeneration=owner.Generation;
                Diagnostic?.Invoke(repaired?"source.banked-hold.repaired":"source.banked-hold.observed",
                    new { owner.Descriptor.DeviceId,owner.Generation,observation.Expected,observation.Before,
                        observation.After,target.TemperatureIndependent,op3G3eFanGate,bankedFloorRepairs,physicalEffectVerified=false });
            }
        }
        catch(Exception error)
        {
            Volatile.Write(ref monitorTarget,null);
            lastControlWriteEvidence="banked-hold-not-confirmed";
            Diagnostic?.Invoke("source.banked-hold.failed",new { owner.Descriptor.DeviceId,owner.Generation,
                target.Percent,error=error.Message,physicalEffectVerified=false });
            throw;
        }
    }
    private void RetirePinnedSourceCore()
    {
        var owner=sourceFanSession;owner?.Revoke();StopCpuTemperatureMonitor();
        activeCurveDuties=null;
        if(owner is not null&&!owner.TryStop())
        {
            oemReleaseActionKind=FanHostEngine.ReleaseActionKindName(OemReleaseAction.Unknown);
            oemReleaseActionEvidence="source-return-or-terminal-close-pending";
            throw new FanApiException(409,"SOURCE_FAN_RETURN_PENDING",owner.LastFailure??"Issued source operation pending");
        }
        var written=owner?.ControlWasAttempted==true;
        if(written&&!SourceReturnActionCompleted)
            throw new FanApiException(409,"SOURCE_FAN_RETURN_UNPROVEN","Automatic return action was not completed");
        var dualDutyCommands=owner?.AutomaticCommandsReturned==true;
        oemReleaseActionKind=written ? (dualDutyCommands ? "proven-by-source-duty-zero-commands-and-terminal-close" : "proven-by-source-auto-register-and-terminal-close") :
            FanHostEngine.ReleaseActionKindName(OemReleaseAction.NotApplicable);
        oemReleaseActionEvidence=written?(dualDutyCommands ? "source-issued-duty-channels-zero-write-returned-terminal-closed" :
            "source-auto-register-and-exact-terminal-close-observed"):"source-no-control-write-terminal-closed";
        oemRestoreEvidence=oemReleaseActionEvidence;oemOwnershipStatus="source-resources-retired-physical-effect-not-observed";
        // Explicit source evidence must never masquerade as an HC callback,
        // virtual Close or ManagerFactory lifecycle receipt.
        oemRestoreVerified=false;hcOemReleaseCallbackCompleted=false;
        IsOpen=false;openAttempted=false;oemBaselineCaptured=false;closed=true;
        sessionRouteMarker=null;retiredControlCycleId=ControlCycleId;
    }
    internal void InstallPinnedSourceConsumerForSelfTest(string manufacturer,string product,Func<IPinnedFanTransport> factory,
        string? systemModel=null,string? processor=null)
    {
        if(device is not null||assembly is not null||IsOpen)throw new InvalidOperationException("Fixture requires dormant Host");
        if(!SelectPinnedSourceFanIdentity(manufacturer,product))throw new InvalidOperationException("Fixture source identity missing");
        SelectOp3FanProfile(systemModel,processor);
        sourceTerminalForSelfTest=factory;sourceConsumerForSelfTest=true;
        Volatile.Write(ref hcCoreInitialized,true);
    }
    internal Action<float?> CapturePinnedSourceTemperatureForSelfTest()
    {
        if(!sourceConsumerForSelfTest||cpuTemperatureMonitor is null)throw new InvalidOperationException("Source monitor missing");
        var captured=cpuTemperatureMonitor;
        return value=>
        {
            var field=typeof(HWiNFOTemperatureMonitor).GetField("sampleReadTick",System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic)!;
            field.SetValue(captured,Environment.TickCount64);OnHcCpuTemperatureChanged(captured,value);
        };
    }
    internal void DeliverPinnedSourceTemperatureForSelfTest(float? value,bool foreignMonitor=false,long? sampledTick=null)
    {
        if(!sourceConsumerForSelfTest)throw new InvalidOperationException("Source fixture seam unavailable");
        var monitor=foreignMonitor?new HWiNFOTemperatureMonitor():cpuTemperatureMonitor??
            throw new InvalidOperationException("Source monitor is not armed");
        var field=typeof(HWiNFOTemperatureMonitor).GetField("sampleReadTick",System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic)
            ??throw new InvalidOperationException("Original monitor freshness field changed");
        // Fresh fixture samples capture the same boundary as Poll. Captured
        // callbacks and explicitly dated samples retain their original boundary.
        if(!sampledTick.HasValue)
        {
            const System.Reflection.BindingFlags flags=System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic;
            var type=typeof(HWiNFOTemperatureMonitor);
            type.GetField("sampleBoundary",flags)!.SetValue(monitor,type.GetField("deliveryBoundary",flags)!.GetValue(monitor));
        }
        field.SetValue(monitor,sampledTick??Environment.TickCount64);
        OnHcCpuTemperatureChanged(monitor,value);
        if(foreignMonitor)monitor.Dispose();
    }
}
