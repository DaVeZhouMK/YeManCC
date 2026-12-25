#pragma once
// RC73XA 160318. Lifecycle worker only; no I/O in the sample or verification
// consumers. A successful enable is NOT a read, a new slot, or an ACK.
namespace ymcc::rogSourceReturn {
namespace verify = ymcc::inputHost::switchVerificationRuntime;
using Tick=std::uint64_t;
struct Episode {
    Tick host=0,power=0,on=0,request=0,intent=0,first=0,sequence=0,attempt=0;
    Tick nextCheck=0,lateEdge=0,barVersion=0;
    unsigned topology=0,identity=0;
    std::string root,gameIdentity;
    bool stopped=false,validationRetried=false;
};
static Episode episode;
// The BUS already detects a real connected -> lost transition. Publish only
// that edge. No new timer, discovery, or per-button read on a healthy Host.
static std::atomic<Tick> dropEdge{0},dropHost{0},dropAt{0};
static Tick handledEdge=0,watchEdge=0,watchUntil=0,watchNext=0; // lifecycle worker only
static bool latePending() {
    return dropEdge.load(std::memory_order_acquire)!=handledEdge;
}
static bool redirected() {
    return g_gamebarTraceVisible.load()==1 || g_gamebarTraceInputRedirected.load()==1 ||
        physicalReleaseWindowActive() || g_physicalReleaseWindowDutyActive.load();
}
enum class Enable { Denied, Revalidate, Failed, Accepted };
static Enable enableFace(const std::string& root,const std::function<bool()>& current);

static bool board() {
    return g_machineIdentity.resolved && g_machineIdentity.family==YmccFamily::AsusRogAllyX &&
        g_machineIdentity.deviceClass=="HandheldCompanion.Devices.XboxROGAllyX" &&
        g_machineIdentity.product=="RC73XA";
}

static bool exactGame(const HidHidePhysicalIdentity& p) {
    using namespace ymcc::rogSingleSdVisibility;
    return p.resolved && p.vendorId==0x0b05 && p.productId==0x1b4c && p.usagePage==1 && p.usage==5 &&
        instancePath(p.deviceInstanceId,"HID\\VID_0B05&PID_1B4C&MI_05&IG_00\\") &&
        instancePath(p.baseContainerDeviceInstanceId,"USB\\VID_0B05&PID_1B4C\\") &&
        interfaceMatchesInstance(p.sourcePath,p.deviceInstanceId) &&
        !hidHideIsVirtualIdentity(p.deviceInstanceId,p.baseContainerDeviceInstanceId);
}

static void dropped() noexcept {
    const auto host=g_inputHostEpochMirror.load();
    if(host && !g_inputHostSwitchVerificationPending.load() && board()){
        dropHost.store(host,std::memory_order_relaxed);
        dropAt.store(GetTickCount64(),std::memory_order_relaxed);
        dropEdge.fetch_add(1,std::memory_order_release);
    }
}

// Requires an actual accepted physical XInput report and its original hide
// journal. An arbitrary empty slot, neutral frame or pre-existing hide cannot arm.
static bool owner(const Episode& e,const ymcc::VirtualStartProtection::View& v,bool off,Tick edge) {
    const auto pending=g_inputHostSwitchVerificationPending.load();
    // Runtime recovery does not extend, reserve or finish a switch. The last
    // successful ticket is identity evidence only, never authority for new work.
    if(edge){
        if(off || pending || v.locked || v.phase!="success" || edge!=dropEdge.load() ||
           !g_inputHostActive || g_inputHostEpoch!=dropHost.load() ||
           GetTickCount64()>=watchUntil)return false;
    }else if(!v.locked || !v.remainingMs || v.requestId!=pending)return false;
    if(!v.requestId || v.persona!=inputHostConfiguredPersona() || g_inputHostVirtualIntentWriters.load() ||
       g_inputHostReleaseQuarantined || g_inputHostPowerAdmissionRevoked || g_wakeHoldPhysicalUnhide ||
       g_msiNativeForegroundCyclePending || g_sleepPowerDispatch.pendingSuspend() ||
       g_externalPriorityVirtualSuspended || g_inputCaptureStop || g_exitRequested || inputHostExitFenceRaised() ||
       g_powerLifecycle.load()!=PowerLifecycle::Ready || !g_inputReady || !board())return false;
    if(off){
        const auto& baseline=verify::rogOffSignal.baseline;
        return !g_realStickTest.virtualTargetEnabled && v.phase=="pending" && e.host && !e.root.empty() &&
            e.host==g_inputHostEpochCounter.load() && e.power==currentPowerGeneration() &&
            verify::rogOffSuccessReceipt.requestId==v.requestId && verify::rogOffSignal.requestId==v.requestId &&
            baseline.returnPending && baseline.host==e.host && baseline.power==e.power && baseline.requestId==e.on &&
            verify::disabledCleanLocked();
    }
    const auto& a=verify::acceptedSource;
    return (edge || v.phase=="verifying") && g_realStickTest.enabled && g_realStickTest.virtualTargetEnabled &&
        g_inputHostHello && g_inputHostProcess && g_inputHostPrepared && g_inputHostNeutralized &&
        !g_inputHostTransportFault && !g_inputHostPipeRetired && !g_inputHostStartBlocked && !g_inputHostFaultHoldsStart &&
        g_inputHostBoundPowerGeneration==currentPowerGeneration() && g_inputHostRequestedPersonaMatchesBound &&
        v.persona==inputHostBoundPersonaValue() && g_hidHideVisibilityJournal.active &&
        g_hidHideVisibilityJournal.transactionId==g_inputHostRunId &&
        g_hidHideVisibilityJournal.physicalSources.size()==1 && a.requestId==v.requestId && a.context.host &&
        a.context.host==g_inputHostEpoch && a.context.power==currentPowerGeneration() &&
        a.context.intent==g_inputHostVirtualIntentRevision.load() && a.source.sequence && a.source.completed &&
        a.source.route==ymcc::input::recoveryHealth::Route::XInput;
}

// A real release of the selected slot is recorded by BUS, not inferred from
// the absence of button changes. Read only the existing canonical window.
static bool missing(const Episode& e,bool off,Tick now,ymcc::VirtualOutputSourceWindow& w) {
    std::unique_lock sample(g_gamepadReadMx,std::try_to_lock);
    if(!sample.owns_lock())return false;
    const auto& read=g_inputHostFallbackXinputRead;
    w=read.window;
    if(read.physicalMask || g_xinputSlotUnknownMask || (g_xinputConnectedMask & ~g_xinputVirtualEndpointMask) ||
       read.identity!=g_xinputSlotIdentityEpoch.load() ||
       !ymcc::virtualOutputSourceCurrent(w,now,e.power,g_xinputTopologyEpoch.load()))return false;
    if(off)return !g_xinputConnectedMask && w.readStartedTick>=verify::rogOffSignal.after;
    const auto pending=g_xinputSourceReconfirmMask.load();
    if(!pending || (pending&(pending-1)) || pending!=g_xinputPreTargetSlots || g_xinputPhysicalSourceMask ||
       !g_xinputPhysicalSourceLocked || w.readStartedTick<verify::acceptedSource.source.completed)return false;
    std::unique_lock raw(g_hidHidePhysicalIdentityMx,std::try_to_lock);
    return raw.owns_lock() && g_xinputReconfirmPhysicalRoot==e.root &&
        !e.gameIdentity.empty() && g_xinputReconfirmIdentity==e.gameIdentity &&
        e.gameIdentity==ascii_lower(g_hidHideVisibilityJournal.physical.physicalIdentity);
}

static void note(const Episode& e,const char* stage,Enable result) noexcept {
    try {appendNativeLifecycleLog("input-host-rog-source-return",{{"stage",stage},{"requestId",e.request},
        {"sourceRequestId",e.on},{"epoch",e.host},{"powerGeneration",e.power},{"topology",e.topology},
        {"firstAbsentRead",e.sequence},{"enableAccepted",result==Enable::Accepted},
        {"writeIssued",result==Enable::Accepted || result==Enable::Failed},
        {"validationDeferred",result==Enable::Revalidate},{"physicalReturnVerified",false},
        {"budgetRenewed",false},{"runtimeDrop",e.lateEdge},
        {"policy",e.lateEdge?"RC73XA-one-enable-per-confirmed-loss":"RC73XA-exact-game-loss-one-enable-per-switch"}});}catch(...){}
}

// One bounded follow-up per real post-verification loss. Do not compete with
// Game Bar while input is redirected. Even a stuck redirect expires quietly.
// The original switch deadline is never renewed. Only enable runs outside HostMx.
static void maintain() {
    if(g_machineIdentity.family!=YmccFamily::AsusRogAllyX)return;
    auto& e=episode;
    const auto now=GetTickCount64();
    const auto serial=dropEdge.load();
    const auto pending=g_inputHostSwitchVerificationPending.load();
    const Tick edge=pending?0:serial;
    if(pending)handledEdge=serial;
    else {
        if(serial==handledEdge)return;
        if(watchEdge!=edge){
            // The event, not the first worker dispatch, starts the budget.
            watchEdge=edge;watchUntil=dropAt.load(std::memory_order_acquire)+180000;watchNext=0;
            try {appendNativeLifecycleLog("input-host-rog-source-return",{
                {"stage","runtime-loss-observed"},{"epoch",dropHost.load()},{"runtimeDrop",edge},
                {"gameBarRedirected",g_gamebarTraceInputRedirected.load()},
                {"physicalReturnVerified",false},{"writeIssued",false}});}catch(...){}
        }
        if(!g_xinputSourceReconfirmMask.load() || !g_inputHostEpochMirror.load() || now>=watchUntil){
            handledEdge=edge;return;
        }
        if(now<watchNext)return;
        watchNext=now+200;
        if(redirected()){e.first=0;return;}
    }
    std::unique_lock lock(g_inputHostMx,std::try_to_lock);
    if(!lock.owns_lock() || pending!=g_inputHostSwitchVerificationPending.load())return;
    if(pending && pending==e.on && e.host==g_inputHostEpoch && !g_xinputSourceReconfirmMask.load()){
        e.first=0;return;
    }
    const auto view=g_virtualStartProtection.view(inputHostStartProtectionNow());
    const bool off=view.persona=="disabled";
    if(off && (!e.on || (pending==e.request && e.attempt)))return;
    if(edge==e.lateEdge && view.requestId==e.request && now<e.nextCheck)return;
    if(!owner(e,view,off,edge)){
        if(edge)handledEdge=edge;
        return;
    }
    if(!off && (e.on!=view.requestId || e.host!=g_inputHostEpoch)){
        const auto& p=g_hidHideVisibilityJournal.physical;
        if(!exactGame(p))return;
        e={};e.host=g_inputHostEpoch;e.on=view.requestId;e.power=currentPowerGeneration();
        e.root=ascii_lower(p.baseContainerDeviceInstanceId);
        e.gameIdentity=ascii_lower(p.physicalIdentity);
    }
    if(e.request!=view.requestId || e.lateEdge!=edge){
        e.lateEdge=edge;
        e.request=view.requestId;e.intent=g_inputHostVirtualIntentRevision.load();
        e.first=e.sequence=e.attempt=0;e.stopped=e.validationRetried=false;
    }
    if(e.stopped || e.intent!=g_inputHostVirtualIntentRevision.load() ||
       (!off && (e.power!=currentPowerGeneration() || !g_xinputSourceReconfirmMask.load()))){
        e.first=0;return;
    }
    // Existing worker may tick every few ms. Only inspect the pending
    // episode at a low cadence; never issue queries in the sampler.
    e.nextCheck=now+200;
    // A redirect can start AND end between worker ticks or while the OEM
    // session is rebound. Never combine absent reads across that boundary.
    // Reset only the observation span, not the ticket, budget or write count.
    const Tick barVersion=g_gamebarTraceVersion.load(std::memory_order_acquire);
    if(redirected()){e.first=0;return;}
    if(e.barVersion!=barVersion){e.first=0;e.barVersion=barVersion;}
    ymcc::VirtualOutputSourceWindow w;
    if(!missing(e,off,now,w)){e.first=0;return;}
    const auto identity=g_xinputSlotIdentityEpoch.load();
    if(!e.first || e.identity!=identity || e.topology!=w.readTopologyGeneration || w.readAttemptSequence<e.sequence){
        e.first=w.readCompletedTick;e.sequence=w.readAttemptSequence;e.topology=w.readTopologyGeneration;
        e.identity=identity;return;
    }
    // Require separate current reads spanning normal port re-enumeration.
    if(w.readAttemptSequence==e.sequence || w.readStartedTick<e.first+2000 ||
       (e.attempt && w.readStartedTick<e.attempt+4000))return;
    auto power=ymcc::inputHost::sharedPower::Scope::create(&readSharedSystemPower,g_sharedPowerRevocations,
        sgShouldKeepInputDuringStandby(),ymcc::inputHost::sharedPower::Use::Lifecycle);
    const auto currentLocked=[&](){
        const auto v=g_virtualStartProtection.view(inputHostStartProtectionNow());
        ymcc::VirtualOutputSourceWindow latest;
        return power && power->current() && v.requestId==e.request && v.persona==view.persona &&
            e.intent==g_inputHostVirtualIntentRevision.load() && e.power==currentPowerGeneration() &&
            (off || (e.host==g_inputHostEpoch && inputHostProcessAliveLocked())) && owner(e,v,off,edge) &&
            !verify::busyLocked() && !verify::pausedLocked() && hardwareWriteAllowed() &&
            missing(e,off,GetTickCount64(),latest) && latest.readTopologyGeneration==e.topology &&
            latest.readAttemptSequence>=w.readAttemptSequence && e.identity==g_xinputSlotIdentityEpoch.load() &&
            !redirected() && g_gamebarTraceVersion.load(std::memory_order_acquire)==barVersion;
    };
    if(!currentLocked())return;
    if(e.attempt){
        // Still no physical input after the one attempt. Drop only this exact
        // target; normal Stop retains every unproven cleanup responsibility.
        e.stopped=true;
        if(edge)handledEdge=edge;
        InputHostRequestPowerScope scope(power);
        g_inputHostFaultHoldsStart.store(true,std::memory_order_release);
        note(e,"retiring-orphaned-target",Enable::Denied);
        inputHostStopLocked("fault-stop:rog-physical-source-lost");
        if(!edge)inputHostStartProtectionFinish(e.request,"failure","rog-physical-source-lost");
        return;
    }
    e.attempt=now;
    lock.unlock();
    const auto current=[&]{
        std::unique_lock ownerLock(g_inputHostMx,std::try_to_lock);
        return ownerLock.owns_lock() && currentLocked();
    };
    const auto result=enableFace(e.root,current);
    // 17:55:22: session rebound, no face-write receipt. A busy boundary
    // or lost try-lock is not an attempted write. Re-validate at most once
    // on another worker tick; never retry an issued or refused write.
    if(result==Enable::Revalidate && !e.validationRetried){
        e.validationRetried=true;e.attempt=0;e.nextCheck=GetTickCount64()+500;
        note(e,"validation-deferred",result);
    }else note(e,off?"off-enable":edge?"runtime-enable":"on-enable",result);
}
} // namespace ymcc::rogSourceReturn
