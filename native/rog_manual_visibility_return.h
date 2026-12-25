#pragma once
// RC73XA 180140: an exempt reader can see XInput while Steam cannot. A
// pre-existing hide is NOT a YMCC debt. Only a separate, explicit action may
// remove it. The UI never supplies a path; a later Host invalidates the offer.
namespace ymcc::rogSourceReturn {
struct VisibilityOffer {
    Tick epoch=0,power=0;
    HidHidePhysicalIdentity pad;
    HidHideVisibilitySnapshot state;
};
static VisibilityOffer offer; // g_inputHostMx
static std::atomic<Tick> offeredEpoch{0},offeredPower{0};

static Tick visibleOffer() noexcept {
    const auto token=offeredEpoch.load(std::memory_order_acquire);
    return token && token==g_inputHostEpochCounter.load() && offeredPower.load()==currentPowerGeneration() ? token:0;
}
// RC73XA 205051: the original foreground owner took the pad back after
// OFF verification. Its existing watch is armed during foreground admission
// and cleared on return. Advisory only; the writer rechecks the real lease.
enum class OfferState { Ready, Foreground, Refresh, NoInput };
static OfferState offerState(Tick token,DWORD admittedMask) noexcept {
    if(!token)return OfferState::Ready;
    if(g_msiNativeForegroundWatchGameSources.load(std::memory_order_acquire))return OfferState::Foreground;
    if(g_msiNativeForegroundCyclePending.load(std::memory_order_acquire))return OfferState::Refresh;
    return admittedMask?OfferState::Ready:OfferState::NoInput;
}
static bool gameHidden(const HidHideVisibilitySnapshot& state,const HidHidePhysicalIdentity& pad) {
    return state.valid && state.cloaking && hidHideInverseApplicationListState(state.inverseRaw)=="off" &&
        !hidHideContainsPath(state.hidden,pad.baseContainerDeviceInstanceId) &&
        hidHideContainsPath(state.hidden,pad.deviceInstanceId);
}
static void observeReturn(const HidHideVisibilityJournal& j,const HidHideVisibilitySnapshot& state,
                          const char* reason) noexcept {
    if(!board() || !reason || (std::string_view(reason)!="virtual-target-disabled" &&
       std::string_view(reason)!="fault-stop:rog-physical-source-lost"))return;
    try {
        if(!g_inputHostEpoch || j.transactionId.empty() || j.transactionId!=g_inputHostRunId ||
           !hidHideRogUnchangedGamePath(j) || j.physicalSources.size()!=1 || !exactGame(j.physical) ||
           !hidHideRogMi05Source(j.physicalSources.front(),j.physical,hidHidePhysicalTargets(j.physical)) ||
           !gameHidden(j.before,j.physical) || !gameHidden(state,j.physical))return;
        offer={g_inputHostEpoch,currentPowerGeneration(),j.physical,state};
        offeredPower.store(offer.power);
        offeredEpoch.store(offer.epoch,std::memory_order_release);
        appendNativeLifecycleLog("input-host-rog-visibility-return",{{"stage","explicit-action-available"},
            {"epoch",offer.epoch},{"transactionId",j.transactionId},{"ownedByThisSwitch",false},
            {"hidden",true},{"driverWrite",false},{"externalVisibility","unknown"}});
    }catch(...){ /* A notice cannot block retirement. */ }
}

static json returnVisibility(Tick token,const std::function<bool()>& publicationCurrent) {
    bool sent=false,accepted=false;
    const auto done=[&](const char* result,bool ok=false)->json{
        appendNativeLifecycleLog("input-host-rog-visibility-return",{{"stage",result},{"epoch",token},
            {"explicitAction",true},{"unhideAttempted",sent},{"unhideAccepted",accepted},
            {"configurationReturned",ok},{"externalVisibility","unknown"}});
        return {{"ok",ok},{"reason",result}};
    };
    if(!token || token!=visibleOffer() || !board() || !publicationCurrent())return done("expired");
    std::unique_lock host(g_inputHostMx,std::try_to_lock);
    if(!host.owns_lock())return done("busy");
    std::unique_lock native(g_msiNativeForegroundMx,std::try_to_lock);
    if(!native.owns_lock())return done("busy");
    if(g_msiNativeForegroundCyclePending)return done("refresh-pending");
    if(g_msiNativeForegroundLease.active)return done("isolation");
    // Native isolation can publish a new edge while its actual worker is
    // waiting on these locks. A click must not outlive its original context.
    const auto isolationEdge=g_msiNativeForegroundEdge.load(std::memory_order_acquire);
    const auto intent=g_inputHostVirtualIntentRevision.load();
    const auto ticket=g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId;
    const auto current=[&]{
        const auto view=g_virtualStartProtection.view(inputHostStartProtectionNow());
        return token==visibleOffer() && token==offer.epoch && offer.power==currentPowerGeneration() &&
            publicationCurrent() && !g_inputHostVirtualIntentWriters && intent==g_inputHostVirtualIntentRevision.load() &&
            !view.locked && view.requestId==ticket && !g_inputHostSwitchVerificationPending &&
            !g_wakeHoldPhysicalUnhide && !g_sleepPowerDispatch.pendingSuspend() &&
            isolationEdge==g_msiNativeForegroundEdge.load(std::memory_order_acquire) &&
            !g_msiNativeForegroundCyclePending && inputHostConfiguredPersona()=="disabled" &&
            !verify::pausedLocked() && hardwareWriteAllowed();
    };
    const auto ready=[&]{
        if(!current() || verify::busyLocked() || !verify::disabledCleanLocked())return false;
        std::lock_guard carried(g_hidHideCarriedMx);
        return !g_hidHideCarriedResponsibility.active && g_hidHideCarriedResponsibility.ownedTargets.empty();
    };
    if(!ready())return done("busy");
    const auto& pad=offer.pad;
    // Bind the previously inventoried MI05 interface to its *present* USB
    // parent. Another gamepad or unreadable unrelated HID is not a veto.
    std::wstring parent;
    const auto present=[&]{
        return deviceInterfaceUsbInstance(U2W(pad.sourcePath).c_str(),parent) &&
            hidHideUpper(W2U(parent))==hidHideUpper(pad.baseContainerDeviceInstanceId);
    };
    if(!exactGame(pad) || !present() ||
       pad.deviceInstanceId.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789\\&_-.")!=std::string::npos ||
       externalPriorityUsbPortKind(hidHideUpper(pad.baseContainerDeviceInstanceId))!=0)return done("device-changed");
    // One strict batch snapshot each side of one device-only command. Leave
    // applications, inverse, cloak, other devices and the USB root alone.
    HidHideVisibilitySnapshot before,after;
    if(!current() || !msiNativeForegroundSnapshot(before) || !before.valid ||
       hidHideInverseApplicationListState(before.inverseRaw)!="off" ||
       hidHideContainsPath(before.hidden,pad.baseContainerDeviceInstanceId))return done("configuration-unknown");
    // Helper retirement is not device arrival. Recheck the same interface
    // after the query even for a no-op; never spend a stale offer on a new pad.
    if(!present())return done("device-changed");
    if(!ready())return done("busy");
    // A second click after a lost reply is a read-only confirmation if the
    // path has already gone. Verify the SAME delta as a first-try success.
    const auto returned=[&](const HidHideVisibilitySnapshot& snapshot){
        auto expected=offer.state;
        std::erase_if(expected.hidden,[&](const std::wstring& entry){
            return hidHideUpper(W2U(entry))==hidHideUpper(pad.deviceInstanceId);
        });
        return hidHideSnapshotEquals(expected,snapshot);
    };
    if(!hidHideContainsPath(before.hidden,pad.deviceInstanceId)){
        if(!returned(before))return done("configuration-changed");
        if(!current())return done("expired");
        offeredEpoch.store(0);return done("already-clear",true);
    }
    if(!gameHidden(before,pad) || !hidHideSnapshotEquals(before,offer.state))return done("configuration-changed");
    const auto path=U2W(pad.deviceInstanceId);
    sent=true;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.visibility)
        accepted=g_msiNativeForegroundTestIo.visibility(path,false);
    else
#endif
        accepted=hidHideRun(L"--dev-unhide \""+path+L"\"",nullptr,nullptr,0,current);
    if(!current() || !msiNativeForegroundSnapshot(after) || !after.valid ||
       hidHideInverseApplicationListState(after.inverseRaw)!="off" || !current())return done("readback-unknown");
    if(!returned(after))return done("readback-mismatch");
    if(!present() || !current())return done("readback-unknown");
    offeredEpoch.store(0);
    return done("exact-game-path-clear",true);
}
} // namespace ymcc::rogSourceReturn
