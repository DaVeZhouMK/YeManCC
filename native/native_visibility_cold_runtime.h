#pragma once
#include "legacy_native_visibility_parser.h"

// VC-GPD-NATIVE-VISIBILITY-20261111. Included after the shared target-return
// runtime. Caller owns host AND native-lease mutexes on the existing lifecycle
// worker. No new thread, global cloak or broad unhide. A verified startup
// return may pass its exact physical root to the existing refresh owner.
namespace ymcc::inputHost::nativeVisibilityReturn {
using namespace ymcc::nativeRefreshWriter;
static bool legacyExamined=false; // schema1 migration is a single bounded scan
static std::optional<Visibility> legacyCandidate;
static bool legacyRejected=false;
static bool pending=false; // original g_inputHostMx; not a device/admission claim
static bool startupRefreshDeferred=false; // scheduling hint only; authority stays on disk
static void note(const char* phase,const char* reason,const Visibility* v=nullptr,
        const std::string& path={},bool migrated=false) noexcept {
    const auto allyProfile=nativeAllyXVisibilityProfile();
    const char* policy=allyProfile.empty()?"VC-GPD-NATIVE-VISIBILITY-20261111":
        allyProfile==kXboxAllyXVisibility?"RC73XA-MI05-20261225":"RC72LA-MI05-20261225";
    try{appendNativeLifecycleLog("native-foreground-isolation",{
        {"phase",phase},{"reason",reason},{"policy",policy},
        {"family",allyProfile.empty()?"gpd":"rog"},{"sourceRoot",v?v->physicalRoot:std::string{}},
        {"transactionId",v?v->transactionId:std::string{}},{"pathInstanceId",path},
        {"legacyMigration",migrated},{"configurationOnly",true},{"physicalInputObserved",false},
        {"externalAccess","unverified"}});}catch(...){}
}
struct Context {
    std::uint64_t power=0,intent=0,request=0;
    std::string persona;
    std::optional<std::uint64_t> suspend;
};
static std::optional<Context> startupContext;
static std::uint64_t startupUntil=0;
static bool startupCurrent(const Context& context){
    return startupContext && startupContext->persona=="disabled" && context.persona=="disabled" &&
        startupContext->power==context.power && startupContext->intent==context.intent &&
        inputHostStartProtectionNow()<startupUntil;
}
static bool current(const Context& context,bool configurationOnly=false,bool verifyLoanOnly=false){
    const auto view=g_virtualStartProtection.view(inputHostStartProtectionNow());
    return g_inputHostMx.ownedByCurrentThread() && !g_inputHostVirtualIntentWriters.load(std::memory_order_acquire) &&
        g_inputHostVirtualIntentRevision.load(std::memory_order_acquire)==context.intent &&
        inputHostConfiguredPersona()==context.persona && view.requestId==context.request &&
        (!g_inputHostSwitchRecoveryStartDeadline || inputHostStartProtectionNow()<g_inputHostSwitchRecoveryStartDeadline) &&
        currentPowerGeneration()==context.power && g_powerLifecycle.load(std::memory_order_acquire)==PowerLifecycle::Ready &&
        (!context.suspend || g_sharedPowerSuspendSerial.load(std::memory_order_acquire)==*context.suspend) &&
        (!g_externalPriorityVirtualSuspended.load(std::memory_order_acquire) ||
         (verifyLoanOnly && !configurationOnly && context.persona=="disabled")) &&
        !g_shortcutRecordingActive.load(std::memory_order_acquire) &&
        (configurationOnly || g_inputReady.load(std::memory_order_acquire)) && !g_msiNativeForegroundPowerHold.load(std::memory_order_acquire) &&
        !inputHostExitFenceRaised() && !g_exitRequested.load(std::memory_order_acquire) &&
        !g_inputCaptureStop.load(std::memory_order_acquire) && !g_inputHostPowerAdmissionRevoked.load(std::memory_order_acquire) &&
        !g_inputHostProcess && !g_inputHostHello && !g_inputHostPrepared && !g_inputHostPrepareMayHaveReachedHost &&
        !g_inputHostActive && !g_inputHostNeutralized && !g_hidHideVisibilityJournal.active &&
        !g_inputHostReleaseQuarantined && !g_msiSteamDeckReleaseDebt.required() &&
        !g_psEndpointOwnership.retirementRequired() && !msiForegroundIsolationBorrowBusy() &&
        !g_msiNativeForegroundLease.active && !g_msiNativeForegroundLease.restorePending &&
        !g_msiNativeForegroundLease.cycleProcess && !g_msiNativeForegroundLease.nativeVisibilitySession &&
        !g_msiNativeForegroundCyclePending.load(std::memory_order_acquire) && !g_postHideCycleOwned.load(std::memory_order_acquire);
}
static bool readLog(const std::wstring& path,std::string& out,bool& missing){
    missing=false;using ymcc::targetReturn::fileDetail::Handle;
    Handle file(CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,
        OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
    if(!file.valid()){missing=GetLastError()==ERROR_FILE_NOT_FOUND;return missing;}
    BY_HANDLE_FILE_INFORMATION before{},after{};DWORD error=0;
    if(!ymcc::targetReturn::fileDetail::info(file.value,before,error) || before.nFileSizeHigh ||
        before.nFileSizeLow>ymcc::legacyNativeVisibility::maxBytes)return false;
    out.assign(before.nFileSizeLow,'\0');DWORD read=0;
    if(!ReadFile(file.value,out.data(),before.nFileSizeLow,&read,nullptr)||read!=before.nFileSizeLow ||
        !ymcc::targetReturn::fileDetail::info(file.value,after,error) ||
        !ymcc::targetReturn::fileDetail::sameInfo(before,after))return false;
    return true;
}
static bool prepareLegacy(const HidHideVisibilitySnapshot& snapshot){
    if(legacyExamined)return !legacyRejected;
    // No hidden matching root requires no historical parsing or permanent gate.
    std::vector<std::string> roots;
    for(const auto& path:snapshot.hidden){const auto id=W2U(path);
        if(detail::visibilityInstance(id,true))hidHideAppendTarget(roots,id);
    }
    if(roots.empty()){legacyExamined=true;return true;}
    // Multiple current exact roots cannot be disambiguated by log filenames.
    if(roots.size()!=1){legacyExamined=true;note("legacy-not-adopted","legacy-root-ambiguous");return true;}
    std::vector<std::string> locations;
    for(const auto& value:msiForegroundIsolationLocations(roots.front()))locations.push_back(W2U(value));
    if(locations.empty()){note("legacy-not-adopted","legacy-current-location-unavailable");return true;}
    const auto dir=fspath::path(app_data_dir());std::string oldBytes,currentBytes;bool oldMissing=false,currentMissing=false;
    if(!readLog((dir/L"native-lifecycle.log.1").wstring(),oldBytes,oldMissing) ||
       !readLog((dir/L"native-lifecycle.log").wstring(),currentBytes,currentMissing)){
        note("legacy-not-adopted","legacy-log-read-unstable");return true;
    }
    std::vector<std::string_view> views;
    if(!oldMissing&&!oldBytes.empty())views.push_back(oldBytes);
    if(!currentMissing&&!currentBytes.empty())views.push_back(currentBytes);
    if(views.empty()){legacyExamined=true;return true;} // unknown foreign hiding remains untouched
    const auto result=ymcc::legacyNativeVisibility::extract(views,roots.front(),locations);
    legacyExamined=true;
    if(result.status==ymcc::legacyNativeVisibility::Status::Rejected){
        // Bad historical logs grant no cleanup authority. They also cannot
        // turn arbitrary inherited rules into a permanent global Start gate.
        note("legacy-not-adopted",result.reason.c_str());return true;
    }
    if(result.status==ymcc::legacyNativeVisibility::Status::Candidate)legacyCandidate=result.visibility;
    return true;
}
static bool returnColdLocked(const char* reason,bool allowStartupRefresh,bool continueStartup,
        uint64_t settledStartupOffTicket,const Context* bootContext,bool verifyLoanOnly=false){
    if(verifyLoanOnly && (allowStartupRefresh || continueStartup || settledStartupOffTicket || bootContext ||
        pending || legacyCandidate || legacyRejected))return false;
    // External priority may have interrupted the one startup-resume call.
    // Its scheduling hint cannot stand in for outstanding target history.
    if(verifyLoanOnly && startupRefreshDeferred && !inputHostTargetReturnHistorySettledLocked())return false;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    // Original offline coordinator uses explicit inert leaves; it must never
    // accidentally open the user's store or device configuration in a test.
    if(g_msiNativeForegroundTestIo.coldReturn)return g_msiNativeForegroundTestIo.coldReturn(reason);
    if(!g_msiNativeForegroundTestIo.nativeVisibilityPersistence)return true;
#endif
    using namespace ymcc::inputHost::nativeVisibilityReturn;
    using ymcc::targetReturn::process::State;
    const auto profile=nativeForegroundProfile();
    const auto allyProfile=nativeAllyXVisibilityProfile();
    const bool ally=profile==ymcc::nativeForeground::Profile::Rog && !allyProfile.empty();
    if(!ally && profile!=ymcc::nativeForeground::Profile::Gpd)return true;
    if(ally){
        // No record means no new gate or driver read. A borrowed pre-hide,
        // another profile or an old text log can never authorize this path.
        // Re-read under the exclusive Session before consuming anything.
        const auto hint=load(nativeRefreshWriterRecordPath(),inputHostTargetReturnMachineBinding());
        if(!hint.record){
            // A sharing violation during early boot is not "no record".
            // Preserve the original warmup/lifecycle retry, never invent a duty
            // or charge an ordinary Start for a missing/foreign file.
            if(bootContext && hint.state==LoadState::RetryableIo){
                note("cold-return-deferred",hint.reason.c_str());return false;
            }
            return !pending;
        }
        if(!hint.record->nativeVisibility){pending=false;return true;}
        if(hint.record->nativeVisibility->profile!=allyProfile)return !pending;
        // Schedule from a strong local record even when admission or the
        // exclusive writer is briefly busy. Only the locked reread below
        // authorizes any change; a live native lease is not cold history.
        if(!verifyLoanOnly && !g_msiNativeForegroundLease.active && !g_inputHostProcess &&
           !g_hidHideVisibilityJournal.active)pending=true;
    }
    const Context context=bootContext?*bootContext:Context{currentPowerGeneration(),g_inputHostVirtualIntentRevision.load(std::memory_order_acquire),
        g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId,inputHostConfiguredPersona()};
    const bool bootConfigOnly=bootContext!=nullptr;
    if(allowStartupRefresh && !startupContext){
        startupContext=context;startupUntil=inputHostStartProtectionNow()+4000;
    }
    const bool startupOff=bootConfigOnly || ((allowStartupRefresh||continueStartup)&&startupCurrent(context));
    const auto currentScope=[&](bool configurationOnly){return current(context,configurationOnly,verifyLoanOnly) &&
        (!bootConfigOnly || sgVirtualWriterAllowedNow());};
    if(!currentScope(startupOff))return false;
    const auto machine=inputHostTargetReturnMachineBinding();
    // Cleanup authority requires the strong local-machine binding, never model
    // name, current PID alone or the weak optional discovery fallback.
    auto session=std::shared_ptr<Session>(new Session(Session::open(nativeRefreshWriterRecordPath(),machine)));
    if(!session->ready()){note("cold-return-deferred",session->error().reason.c_str());return false;}
    // A live ordinary Host or an unavailable observation is not evidence of
    // historical visibility duty. Preserve known debt; only the actual record
    // or authenticated legacy delta below can establish new pending duty.
    const auto& stored=session->record()->nativeVisibility;
    if(ally && !stored){pending=false;return true;}
    if(stored && stored->profile!=(ally?allyProfile:"gpd"))return !pending;
    if(stored)pending=!startupRefreshOnly(*session->record());
    DWORD writerError=0;std::string writerReason;
    if(!LaunchScope::reconcilePrevious(*session,writerError,writerReason)){
        note("cold-return-deferred",writerReason.c_str());return false;
    }
    // The pre-warmup pass trusts write-ahead records only. Do not inspect
    // HidHide or infer ownership from legacy logs on a boot without a record.
    if(bootConfigOnly && !session->record()->nativeVisibility)return true;
    if(bootConfigOnly && session->record()->nativeVisibility->transactionId.rfind("nv-",0)!=0)return true;
    HidHideVisibilitySnapshot snapshot;
    if(session->record()->schemaVersion==kVisibilitySchemaVersion || session->openedFrom()!=LoadState::Valid)legacyExamined=true;
    if(!ally && !session->record()->nativeVisibility && !legacyExamined){
        if(!msiNativeForegroundSnapshot(snapshot)||!snapshot.valid)return false;
        if(!prepareLegacy(snapshot))return false;
    }
    const bool migration=!session->record()->nativeVisibility && legacyCandidate.has_value();
    const auto candidate=session->record()->nativeVisibility?session->record()->nativeVisibility:legacyCandidate;
    const bool refreshOnly=!migration && startupRefreshOnly(*session->record());
    // A retired startup refresh can leave a marked, fully returned record.
    // Like ordinary isolation, let the next durable reservation supersede it.
    // Loan verification itself must not migrate, unhide, refresh or clear it.
    if(verifyLoanOnly)return (!candidate || refreshOnly) && !legacyRejected && currentScope(false);
    if(!candidate){pending=false;startupRefreshDeferred=false;return true;}
    pending=!refreshOnly; // refresh-only evidence owes no configuration
    if(machine.rfind("windows-machine-guid:",0)!=0){note("cold-return-deferred","strong-machine-binding-unavailable");return false;}
    auto duty=*candidate;
    // A real write-ahead transaction (nv-), not a reconstructed legacy log,
    // owns exact configuration keys even when enumeration has not caught up.
    const bool recordedStartup=startupOff && !migration && duty.transactionId.rfind("nv-",0)==0;
    const auto completeConfig=[&](bool emptyTail){
        const auto& persisted=*session->record()->nativeVisibility;
        const bool refreshOnly=startupRefreshOnly(*session->record());
        if(bootConfigOnly && persisted.startupRootObservedHidden){
            pending=!refreshOnly;
            note("cold-config-returned","boot-config-before-warmup;durable-root-refresh-pending",&persisted);
            return true;
        }
        bool coveredByTargetReturn=false;
        if(recordedStartup && persisted.startupRootObservedHidden && startupCurrent(context) && current(context,true)){
            pending=false;
            if(!inputHostTargetReturnHistorySettledLocked()){
                // The target helper can need this same store and native lease.
                // Leave the marked empty tail on disk, not in a lease.
                if(!startupRefreshDeferred)
                    note("cold-config-returned","startup-root-refresh-waits-for-target-return",&persisted);
                startupRefreshDeferred=true;
                return true;
            }
            const auto returnedOffTicket=startupRefreshDeferred && settledStartupOffTicket==context.request?
                settledStartupOffTicket:0;
            coveredByTargetReturn=inputHostTargetReturnStartupRootRefreshedLocked(
                persisted.physicalRoot,returnedOffTicket,context.power,context.intent);
            if(!coveredByTargetReturn){
                note("cold-config-returned","startup-root-refresh-handoff",&persisted);
                if(msiNativeForegroundAdoptStartupReturnLocked(persisted,session,context.power,context.intent,returnedOffTicket)){
                    startupRefreshDeferred=false;
                    return true;
                }
            }
            pending=!refreshOnly;
        }
        if(refreshOnly && !coveredByTargetReturn){
            // Keep evidence for a future startup without blocking OFF or a
            // subsequent explicit isolation after all paths were returned.
            pending=false;
            startupRefreshDeferred=false;
            return true;
        }
        if(!session->completeVisibility(session->record()->revision,duty.transactionId)){
            note("cold-return-deferred",session->error().reason.c_str(),&duty);return false;
        }
        pending=false;
        startupRefreshDeferred=false;
        note(emptyTail?"cold-empty-record-completed":"cold-config-returned",
            coveredByTargetReturn?"startup-root-refresh-completed-by-target-return":
            emptyTail?"empty-owned-path-set;no-device-action":reason,&duty,{},migration);
        return true;
    };
    // Refresh-only evidence is not a configuration gate. A startup refresh
    // still requires the old owner and current writer fences below.
    if(refreshOnly && (!recordedStartup || (!bootConfigOnly && !startupCurrent(context))))return completeConfig(true);
    if(!migration && duty.paths.empty()){
        if(ymcc::targetReturn::process::probeRecordedOwner(duty.parent).state!=State::Dead){
            note("cold-return-deferred","empty-native-owner-live-or-unknown",&duty);return refreshOnly;
        }
        if(!currentScope(recordedStartup) || !ymcc::inputHost::targetReturnRuntime::physicalWritersQuiescent()){
            note("cold-return-deferred","empty-native-context-or-writer-not-retired",&duty);return refreshOnly;
        }
        return completeConfig(true);
    }
    const auto validScope=[&](){
        if(recordedStartup)return currentScope(true);
        std::vector<std::wstring> locations;for(const auto& p:duty.locationPaths)locations.push_back(U2W(p));
        return current(context) && ymcc::msi::samePhysicalLocation(locations,msiForegroundIsolationLocations(duty.physicalRoot));
    };
    if(!validScope() || ymcc::targetReturn::process::probeRecordedOwner(duty.parent).state!=State::Dead){
        note("cold-return-deferred","native-owner-live-unknown-or-location-changed",&duty);return false;
    }
    if(!ymcc::inputHost::targetReturnRuntime::physicalWritersQuiescent()){
        note("cold-return-deferred","shared-physical-writer-not-retired",&duty);return false;
    }
    const auto pathProven=[&](const VisibilityPath& path){
        const auto proof=inputHostTargetReturnVerifyPhysicalPath(duty.physicalRoot,path.instanceId);
        const bool missing=proof.reason==ymcc::targetReturn::physicalPath::Reason::TargetLocateFailed &&
            proof.configurationReturn==CR_NO_SUCH_DEVNODE && inputHostTargetReturnColdAbsence({path.instanceId}).absent();
        return (proof.proven()||missing) && validScope();
    };
    if(!recordedStartup){
        if(!inputHostTargetReturnColdAbsence({}).absent() || !validScope()){
            note("cold-return-deferred","virtual-target-absence-unproven",&duty);return false;
        }
        // Legacy authority still requires exact current ancestry before adoption.
        for(const auto& path:duty.paths)if(!pathProven(path)){
            note("cold-return-deferred","exact-current-physical-path-unproven",&duty,path.instanceId);return false;
        }
    }else{
        note("cold-config-authority",legacyAllyVisibility(duty)?"migrated-ally-live-proof-required":
            "local-write-ahead-exact-keys;no-device-reset-authority",&duty,{},legacyAllyVisibility(duty));
        const auto root=ymcc::targetReturn::detail::fold(duty.physicalRoot);
        std::stable_partition(duty.paths.begin(),duty.paths.end(),[&](const auto& path){
            return ymcc::targetReturn::detail::fold(path.instanceId)==root;
        });
    }
    if(migration){
        // One atomic commit records the WHOLE already-issued legacy set. A
        // partial reserve/mark migration must never lose the still-hidden tail.
        if(!session->migrateLegacyVisibility(session->record()->revision,duty))return false;
        legacyCandidate.reset();note("legacy-responsibility-persisted","owned-before-after-snapshot-delta;hide-api-receipt-unavailable",&duty,{},true);
    }
    // Exact boot configuration return needs only the strict device list.
    // Application, cloak and inverse state remain part of later refresh proof.
    std::vector<std::string> bootHidden;
    bool bootListKnown=false;
    const auto readHidden=[&]{
        if(!bootConfigOnly)return msiNativeForegroundSnapshot(snapshot) && snapshot.valid;
        bootListKnown=inputHostTargetReturnColdHidden(bootHidden);
        return bootListKnown;
    };
    const auto stillHidden=[&](const std::string& key){
        return bootConfigOnly?ymcc::targetReturn::coldExecution::containsPath(bootHidden,key):hidHideContainsPath(snapshot.hidden,key);
    };
    for(const auto& path:duty.paths){
        if(!validScope() || !ymcc::inputHost::targetReturnRuntime::physicalWritersQuiescent())return false;
        if(path.phase==VisibilityPathPhase::MayHaveIssued){
            if(!bootListKnown && !readHidden())return false;
            if(!validScope())return false;
            const bool wasHidden=stillHidden(path.instanceId);
            if(wasHidden){
                // A migrated ROG entry never gains the pre-enumeration trust
                // of a native write-ahead key, even on restart after a lost ACK.
                if(legacyAllyVisibility(duty) && !inputHostLegacyAllyConfirmLocked(duty)){
                    note("cold-return-deferred","legacy-ally-live-proof-unavailable",&duty,path.instanceId,true);return false;
                }
                if((!recordedStartup && !pathProven(path)) || !validScope())return false;
                if(recordedStartup && !duty.startupRootObservedHidden &&
                    ymcc::targetReturn::detail::fold(path.instanceId)==ymcc::targetReturn::detail::fold(duty.physicalRoot)){
                    if(session->markStartupRootObservedHidden(session->record()->revision,duty.transactionId))
                        note("cold-startup-root-observed","exact-issued-root-hidden;persisted-before-unhide",&duty,path.instanceId);
                    else {
                        note("cold-startup-root-observation-not-persisted",session->error().reason.c_str(),&duty,path.instanceId);
                        if(bootConfigOnly)return false; // the normal owner can retry; do not lose the observed root
                    }
                }
                if(!validScope() || !ymcc::inputHost::targetReturnRuntime::physicalWritersQuiescent())return false;
                // A lost CLI ACK is handled by the actual readback, never by
                // repeating a device cycle or asserting external visibility.
                (void)msiNativeForegroundVisibility(U2W(path.instanceId),false);
            }
            if(!validScope() || !ymcc::inputHost::targetReturnRuntime::physicalWritersQuiescent() ||
                ((!bootConfigOnly || wasHidden) && !readHidden()) || stillHidden(path.instanceId)){
                note("cold-return-deferred","owned-path-readback-not-returned",&duty,path.instanceId,migration);return false;
            }
        }
        if(!validScope() || !ymcc::inputHost::targetReturnRuntime::physicalWritersQuiescent() ||
            !session->settleVisibilityPath(session->record()->revision,duty.transactionId,path.instanceId))return false;
        note("cold-path-returned",reason,&duty,path.instanceId,migration);
    }
    return completeConfig(false);
}
}
static bool inputHostNativeVisibilityColdReturnLocked(const char* reason,bool allowStartupRefresh,bool continueStartup,
        uint64_t settledStartupOffTicket){
    return ymcc::inputHost::nativeVisibilityReturn::returnColdLocked(reason,allowStartupRefresh,continueStartup,
        settledStartupOffTicket,nullptr);
}
static bool inputHostNativeVisibilityHistoryPending(){
    return ymcc::inputHost::nativeVisibilityReturn::pending;
}

struct InputHostBootConfigAttempt {
    std::uint64_t intent,power,suspend,until;
    bool warmupTried=false;
};
#include "rog_legacy_visibility_runtime.h"
// Both passes belong to the same capture lifecycle worker.
static thread_local std::optional<InputHostBootConfigAttempt> g_inputHostBootConfigRetry;

// A null result means there is no work eligible for another configuration-only pass.
static const char* inputHostTryReturnBootConfiguration(const InputHostBootConfigAttempt& attempt,const char* phase){
    namespace visibility=ymcc::inputHost::nativeVisibilityReturn;
    using namespace ymcc::inputHost::targetReturnRuntime;
    const auto sameBootScope=[&]{return currentPowerGeneration()==attempt.power &&
        g_sharedPowerSuspendSerial.load(std::memory_order_acquire)==attempt.suspend &&
        g_inputHostVirtualIntentRevision.load(std::memory_order_acquire)==attempt.intent &&
        inputHostStartProtectionNow()<attempt.until;};
    if(!sameBootScope())return nullptr;
    std::unique_lock<InputHostMutex> host(g_inputHostMx,std::try_to_lock);
    if(!host.owns_lock())return "host-owner-busy";
    std::unique_lock lease(g_msiNativeForegroundMx,std::try_to_lock);
    if(!lease.owns_lock())return "native-owner-busy";
    const visibility::Context context{attempt.power,attempt.intent,
        g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId,"disabled",attempt.suspend};
    const auto current=[&]{return sameBootScope() && !g_realStickTest.virtualTargetEnabled &&
        visibility::current(context,true) && sgVirtualWriterAllowedNow();};
    if(!current())return nullptr;
    auto& deadline=g_inputHostSwitchRecoveryStartDeadline;
    if(deadline)return "another-return-deadline"; // never replace it
    struct ResetDeadline { std::uint64_t& value; ~ResetDeadline(){value=0;} } reset{deadline};
    deadline=(std::min)(inputHostStartProtectionNow()+1500,attempt.until);
    if(!visibility::returnColdLocked(phase,false,false,0,&context))return "native-config-not-verified";
    if(!current())return "configuration-scope-deferred";
    if(!open())return "hosted-record-unavailable";
    const auto* loaded=state.session->record();
    if(!loaded || loaded->machineBinding.rfind("windows-machine-guid:",0)!=0)return nullptr;
    if(loaded->obligations.empty() && !nativeAllyXVisibilityProfile().empty()){
        const auto legacy=ymcc::rogLegacyVisibility::adoptLocked(context,true);
        if(legacy==ymcc::rogLegacyVisibility::Adoption::Retry)return "legacy-ally-proof-pending";
        if(legacy==ymcc::rogLegacyVisibility::Adoption::Adopted &&
           (!current() || !visibility::returnColdLocked(phase,false,false,0,&context)))return "legacy-ally-return-pending";
        return nullptr;
    }
    const auto obligations=loaded->obligations; // marking an observed root replaces the Session record
    ColdEnvironment evidence{};
    for(const auto& group:obligations){
        if(group.origin.cliWriterProtocol!=1 || group.targetMayExist || group.origin.physicalRoot.empty())continue;
        if(std::none_of(group.paths.begin(),group.paths.end(),[](const auto& path){
            return path.stage==duty::DispatchStage::HideMayHaveIssued;
        }))continue;
        const auto writerCurrent=[&]{return current() && evidence.writersQuiet() && current();};
        if(!writerCurrent())return "physical-writer-busy";
        if(!evidence.nativeDead(group.origin.parent) || !evidence.hostDead(group.origin.host))continue;
        std::vector<std::string> hidden;
        if(!writerCurrent() || !inputHostTargetReturnColdHidden(hidden))return "visibility-read-deferred";
        for(const auto& path:group.paths){
            if(path.stage!=duty::DispatchStage::HideMayHaveIssued || !duty::coldExecution::containsPath(hidden,path.instanceId))continue;
            if(!writerCurrent())return "physical-writer-busy";
            if(nativeForegroundRootCandidate(group.origin.physicalRoot) &&
                duty::detail::fold(path.instanceId)==duty::detail::fold(group.origin.physicalRoot) &&
                !state.session->markMayHaveIssued(state.session->record()->revision,group.origin,path.instanceId)){
                visibility::note("cold-startup-root-observation-not-persisted",state.session->error().reason.c_str(),nullptr,path.instanceId);
                continue;
            }
            if(!writerCurrent())return "physical-writer-busy";
            (void)msiNativeForegroundVisibility(U2W(path.instanceId),false);
            const bool readback=current() && inputHostTargetReturnColdHidden(hidden);
            const bool returned=readback&&!duty::coldExecution::containsPath(hidden,path.instanceId);
            try{appendNativeLifecycleLog("input-host-boot-config-return",{
                {"transactionId",group.origin.transactionId},{"sourceRoot",group.origin.physicalRoot},
                {"pathInstanceId",path.instanceId},{"authority","local-write-ahead-hide"},{"phase",phase},
                {"readbackSucceeded",readback},{"ownedKeyReturned",returned},{"powerGeneration",attempt.power},
                {"configurationOnly",true},{"externalInputVerified",false}});}catch(...){}
            if(!returned)return "owned-key-return-unverified";
        }
    }
    return nullptr;
}

static void inputHostReturnBootConfiguration(std::uint64_t savedIntent){
    g_inputHostBootConfigRetry.reset();
    const InputHostBootConfigAttempt attempt{savedIntent,currentPowerGeneration(),
        g_sharedPowerSuspendSerial.load(std::memory_order_acquire),inputHostStartProtectionNow()+8000};
    const auto* deferred=inputHostTryReturnBootConfiguration(attempt,"boot-config-before-warmup");
    if(!deferred)return;
    g_inputHostBootConfigRetry=attempt;
    try{appendNativeLifecycleLog("input-host-boot-config-return",{{"phase","boot-config-deferred"},
        {"reason",deferred},{"powerGeneration",attempt.power},{"configurationOnly",true},
        {"externalInputVerified",false}});}catch(...){}
}

static bool inputHostBootConfigurationRetryPending(){
    return g_inputHostBootConfigRetry && !g_inputHostBootConfigRetry->warmupTried;
}
static void inputHostRetryBootConfiguration(bool duringWarmup){
    if(duringWarmup && !inputHostBootConfigurationRetryPending())return;
    auto attempt=g_inputHostBootConfigRetry;
    g_inputHostBootConfigRetry.reset();
    if(!attempt)return;
    const auto* phase=duringWarmup?"boot-config-warmup-retry":"boot-config-lifecycle-retry";
    const auto* deferred=inputHostTryReturnBootConfiguration(*attempt,phase);
    if(!deferred)return;
    if(duringWarmup && inputHostStartProtectionNow()<attempt->until){
        attempt->warmupTried=true;
        g_inputHostBootConfigRetry=*attempt; // existing startup work gets the last try
    }
    try{appendNativeLifecycleLog("input-host-boot-config-return",{{"phase",phase},{"reason",deferred},
        {"retryPending",g_inputHostBootConfigRetry.has_value()},{"powerGeneration",attempt->power},
        {"configurationOnly",true},{"externalInputVerified",false}});}catch(...){}
}
