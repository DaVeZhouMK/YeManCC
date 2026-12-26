#pragma once
#include "rog_legacy_visibility.h"

// Config return only. Neither a VID/PID nor even a complete historical
// transaction suffices without a CURRENT internal leaf and quiet writers.
static bool inputHostLegacyAllyConfirmLocked(const ymcc::nativeRefreshWriter::Visibility& duty,bool* observedClear){
    using namespace ymcc;
    if(!nativeRefreshWriter::legacyAllyVisibility(duty) || duty.profile!=nativeAllyXVisibilityProfile() ||
       duty.paths.size()!=1 || !g_inputHostMx.ownedByCurrentThread() || g_sleepPowerDispatch.pendingSuspend() ||
       !inputHost::targetReturnRuntime::physicalWritersQuiescent())return false;
    std::vector<std::wstring> locations;
    for(const auto& path:duty.locationPaths)locations.push_back(U2W(path));
    const auto& leaf=duty.paths.front().instanceId;
    const auto& root=duty.physicalRoot;
    const auto local=[&]{
        return msi::samePhysicalLocation(locations,msiForegroundIsolationLocations(root)) &&
            inputHostTargetReturnVerifyPhysicalPath(root,leaf).proven();
    };
    if(!local() || externalPriorityUsbPortKind(root)!=0 || !inputHostTargetReturnColdAbsence({}).absent())return false;
    HidHideVisibilitySnapshot live;
    if(!msiNativeForegroundSnapshot(live) || !live.valid)return false;
    if(observedClear)*observedClear=!hidHideContainsPath(live.hidden,leaf);
    return live.cloaking &&
        hidHideInverseApplicationListState(live.inverseRaw)=="off" &&
        hidHideContainsPath(live.applications,W2U(hidHideCurrentModulePath())) &&
        hidHideContainsPath(live.hidden,leaf) && !hidHideContainsPath(live.hidden,root) &&
        local() && !g_sleepPowerDispatch.pendingSuspend();
}

namespace ymcc::rogLegacyVisibility {
namespace cold=inputHost::nativeVisibilityReturn;
namespace hosted=inputHost::targetReturnRuntime;
enum class Adoption { None, Retry, Adopted };
// Protected by the existing Host + native visibility locks. No autonomous
// timer or retries on the sampling path. A successful scan is reused across
// boot, warmup and first inventory; never reinterpret a later user action.
struct Startup {
    bool finished=false;
    unsigned tries=0;
    std::uint64_t power=0,intent=0,revision=0,suspend=0;
    std::optional<Claim> claim;
};
static Startup startup;
static void retireCandidateLocked() noexcept {
    startup.finished=true;startup.claim.reset();
}
static Adoption adoptLocked(const cold::Context& context,bool boot) noexcept {
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    return Adoption::None; // offline full TU never opens a real user's history
#else
    const auto profile=nativeAllyXVisibilityProfile();
    if(profile.empty() || startup.finished || context.persona!="disabled")return Adoption::None;
    const auto finish=[](){retireCandidateLocked();return Adoption::None;};
    const auto suspend=g_sharedPowerSuspendSerial.load();
    if(g_inputHostEpochCounter.load() || (startup.tries && (startup.power!=context.power ||
       startup.intent!=context.intent || startup.suspend!=suspend)))
        return finish();
    if(startup.tries>=4)return finish();
    const auto current=[&]{return cold::current(context,boot) && !g_realStickTest.virtualTargetEnabled &&
        !g_sleepPowerDispatch.pendingSuspend() && !g_inputHostSwitchVerificationPending &&
        !g_inputHostEpochCounter.load() && !g_wakeHoldPhysicalUnhide && sgVirtualWriterAllowedNow() &&
        !(g_nativeDesktopMouseVisibilityEpoch.load(std::memory_order_acquire)&1);};
    try {
        if(!current())return Adoption::Retry;
        ++startup.tries;startup.power=context.power;startup.intent=context.intent;startup.suspend=suspend;
        auto& owner=hosted::state;
        if(!owner.session || !owner.session->ready())return Adoption::Retry;
        const auto* target=owner.session->record();
        if(!target || !owner.session->historyBindingMatched() ||
           owner.session->openedFrom()!=targetReturn::LoadState::Valid || owner.coldHistoryPending ||
           !target->obligations.empty() || !owner.targets.empty() || !owner.physicals.empty() ||
           !owner.proven.empty() || !inputHostTargetReturnHistorySettledLocked())return finish();
        const auto& machine=target->machineBinding;
        if(!machine.starts_with("windows-machine-guid:") || machine!=inputHostTargetReturnMachineBinding() ||
           (startup.revision && startup.revision!=target->revision))return finish();
        startup.revision=target->revision;
        const auto path=nativeRefreshWriterRecordPath();
        const auto existing=nw::load(path,machine);
        if(existing.state==nw::LoadState::RetryableIo)return Adoption::Retry;
        // Any modern history (including settled/foreign/corrupt) wins.
        if(existing.state!=nw::LoadState::Missing)return finish();
        const auto cliPath=hidHideCliWriterRecordPath();
        const auto cli=hidhideCliWriter::load(cliPath,machine);
        if(cli.state==hidhideCliWriter::LoadState::RetryableIo)return Adoption::Retry;
        if(!cli.record || cli.record->machineBinding!=machine)return finish();
        if(cli.record->active){
            // Use the existing exact CLI owner to reconcile a shutdown in
            // progress. Never regard presence or PID alone as retirement.
            (void)hosted::physicalWritersQuiescent();
            return Adoption::Retry;
        }
        if(!startup.claim){
            const auto dir=fspath::path(app_data_dir());
            std::string previous,latest;bool missing=false;
            if(!cold::readLog((dir/L"native-lifecycle.log.1").wstring(),previous,missing) ||
               !cold::readLog((dir/L"native-lifecycle.log").wstring(),latest,missing))return Adoption::Retry;
            startup.claim=find({previous,latest},{std::string(profile),W2U(owner.path),W2U(cliPath),target->revision});
            if(!startup.claim)return finish();
            cold::note("legacy-ally-candidate","desktop-owned-delta-and-session-end;not-write-authority",&*startup.claim,{},true);
        }
        const auto& duty=*startup.claim;
        if(duty.profile!=profile)return finish();
        bool observedClear=false;
        if(!current() || targetReturn::process::probeRecordedOwner(duty.parent).state!=targetReturn::process::State::Dead ||
           !inputHostLegacyAllyConfirmLocked(duty,&observedClear) || !current())
            return observedClear ? finish() : Adoption::Retry;
        auto session=nw::Session::open(path,machine);
        if(!session.ready())return Adoption::Retry;
        if(session.openedFrom()!=nw::LoadState::Missing)return finish();
        if(!hosted::physicalWritersQuiescent() || !current() ||
           !session.migrateLegacyVisibility(session.record()->revision,duty))return Adoption::Retry;
        // The regular cold owner continues under the same locks. It rechecks
        // this live physical proof before a write, then reads back and settles.
        cold::pending=true;
        cold::note("legacy-ally-persisted","verified-local-mi05-only",&duty,{},true);
        finish();return Adoption::Adopted;
    }catch(...){return Adoption::Retry;}
#endif
}
static void beforeCurrentReturnLocked(){
    if(startup.finished || nativeAllyXVisibilityProfile().empty() || inputHostConfiguredPersona()!="disabled")return;
    const cold::Context context{currentPowerGeneration(),g_inputHostVirtualIntentRevision.load(),
        g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId,"disabled",g_sharedPowerSuspendSerial.load()};
    (void)adoptLocked(context,false);
}
} // namespace ymcc::rogLegacyVisibility
