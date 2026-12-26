#pragma once
#include "virtual_target_return_cold_execution.h"
#include "virtual_target_return_pnp_absence.h"
#include "win5_ps_return_reclaim_claim.h"
#include "win5_ps_return_reclaim_pnp.h"
#include "elite_target_return_reclaim.h"

// Included after targetReturnRuntime's real producer/normal-return definitions.
// All writes remain on g_inputHostMx and the original R3 absolute deadline.
// The continuation lives in virtual_switch_execution_return_runtime.h.
static bool inputHostNativeVisibilityHistoryPending();
static void inputHostNativeVisibilityResumeStartupRefreshLocked(uint64_t ticket);
static bool inputHostTargetReturnHistorySettledLocked() {
    return !ymcc::inputHost::targetReturnRuntime::state.coldHistoryPending && !inputHostNativeVisibilityHistoryPending();
}
static bool inputHostTargetReturnStartupRootRefreshedLocked(const std::string& root,
        uint64_t ticket,uint64_t power,uint64_t intent) {
    const auto& receipt=g_msiNativeForegroundLease.coldReturnReceipt;
    return ticket && receipt.ticket==ticket && receipt.power==power && receipt.intent==intent &&
        receipt.spent && receipt.accepted && ascii_lower(receipt.root)==ascii_lower(root);
}
// Only the isolation worker asks for the two cached causes separately.
static void inputHostTargetReturnHistoryDiagnosticLocked(bool& targetPending,bool& visibilityPending) noexcept {
    targetPending=ymcc::inputHost::targetReturnRuntime::state.coldHistoryPending;
    visibilityPending=inputHostNativeVisibilityHistoryPending();
}
static ymcc::targetReturn::pnpAbsence::Result inputHostTargetReturnColdAbsence(
        const std::vector<std::string>& knownIds, std::string_view recordedRoot={}) {
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.coldCensus){
        using namespace ymcc::targetReturn::pnpAbsence;
        const int result=g_msiNativeForegroundTestIo.coldCensus(knownIds);
        return {result==0?State::Absent:result==1?State::Present:State::Unknown,
            result==0?Reason::CompleteAbsence:result==1?Reason::ExactIdPresent:Reason::ReaderException};
    }
#endif
    using namespace ymcc::targetReturn::pnpAbsence;
    if(recordedRoot.starts_with("USB\\VID_28DE&PID_1205\\") && ymcc::neptune_source::chassis()){
        ProductionReader reader;
        return verifyWithPolicy(knownIds,reader,FamilyPolicy::AllSupported,recordedRoot,[](DEVINST root){
            DEVINST hub{},bus{};
            wchar_t name[MAX_DEVICE_ID_LEN]{};
            return CM_Get_Parent(&hub,root,0)==CR_SUCCESS &&
                CM_Get_Device_IDW(hub,name,MAX_DEVICE_ID_LEN,0)==CR_SUCCESS &&
                hidHideUpper(W2U(name)).starts_with("USB\\ROOT_HUB") &&
                CM_Get_Parent(&bus,hub,0)==CR_SUCCESS &&
                CM_Get_Device_IDW(bus,name,MAX_DEVICE_ID_LEN,0)==CR_SUCCESS &&
                hidHideUpper(W2U(name)).starts_with("PCI\\");
        });
    }
    return verify(knownIds);
}
static bool inputHostTargetReturnColdHidden(std::vector<std::string>& hidden) {
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.coldHidden)return g_msiNativeForegroundTestIo.coldHidden(hidden);
#endif
    std::string raw;DWORD code=1;
    return hidHideRun(L"--dev-list",&raw,&code)&&code==ERROR_SUCCESS&&
        ymcc::targetReturn::coldExecution::parseHidden(raw,hidden);
}
static bool inputHostTargetReturnCliInstalling() {
    if(!g_gamepadDriverSetup.active())return false;
    const auto path=hidHideCliPath();
    if(GetFileAttributesW(path.c_str())!=INVALID_FILE_ATTRIBUTES)return false;
    const DWORD error=GetLastError();
    return error==ERROR_FILE_NOT_FOUND || error==ERROR_PATH_NOT_FOUND;
}
namespace ymcc::inputHost::targetReturnRuntime {
struct Win5PsReclaimWork {
    std::uint64_t ticket,power,intent,deadline;
    std::string persona,boot;
    std::wstring witnessPath,legacyFencePath;
    duty::Record ledger;
    std::vector<std::string> ids;
    duty::psReclaimPnp::Route route;
    bool liveQuarantine=false;
    std::size_t groupIndex=0;
    std::atomic<bool> pnpMayHaveIssued{false}, witnessedAbsent{false};
    std::atomic<bool> done{false};
    bool recheckAcceptedReceipt=false; // Worker publishes via done; lifecycle owner reads under g_inputHostMx.
    duty::psReclaimPnp::LiveAbsenceRecheck recheck; // g_inputHostMx after done
};
static std::shared_ptr<Win5PsReclaimWork> win5PsReclaimWork; // g_inputHostMx
struct Win5EliteReclaimWork {
    std::uint64_t ticket,power,intent,deadline;
    std::string persona,boot;
    std::wstring witnessPath;
    duty::Record ledger;
    duty::Origin origin;
    duty::eliteWitness::ReturnRoute route;
    std::atomic<bool> done{false};
};
static std::shared_ptr<Win5EliteReclaimWork> win5EliteReclaimWork; // g_inputHostMx

struct ColdEnvironment {
    std::uint64_t ticket=0,power=0;
    std::string persona;
    std::uint64_t intent=g_inputHostVirtualIntentRevision.load(std::memory_order_acquire);
    bool nativeWriterObserved=false,hostWriterObserved=false;
    duty::process::Probe nativeWriterProbe{},hostWriterProbe{};
    bool absenceObserved=false;
    ymcc::targetReturn::pnpAbsence::Result absenceResult;
    std::vector<std::string> initialHistoricalTargetIds;
    std::string initialNeptuneRoot;
    bool physicalAbsenceObserved=false;
    ymcc::targetReturn::pnpAbsence::Result physicalAbsenceResult;
    bool current() const {
        if(!g_inputHostMx.ownedByCurrentThread() || !ticket ||
            !g_virtualStartProtection.canContinueExecution(ticket,persona,inputHostStartProtectionNow()) ||
            currentPowerGeneration()!=power || inputHostConfiguredPersona()!=persona ||
            g_inputHostVirtualIntentRevision.load(std::memory_order_acquire)!=intent || !contextCurrent() ||
            inputHostExitFenceRaised() || g_exitRequested.load(std::memory_order_acquire) ||
            g_inputCaptureStop.load(std::memory_order_acquire) ||
            g_inputHostProcess || g_inputHostHello || g_inputHostPrepared || g_inputHostPrepareMayHaveReachedHost ||
            g_inputHostNeutralized || g_inputHostActive || g_hidHideVisibilityJournal.active ||
            g_inputHostReleaseQuarantined || g_msiSteamDeckReleaseDebt.required() ||
            g_psEndpointOwnership.retirementRequired() || msiForegroundIsolationBorrowBusy() ||
            g_externalPriorityVirtualSuspended.load(std::memory_order_acquire) ||
            g_shortcutRecordingActive.load(std::memory_order_acquire) ||
            g_powerLifecycle.load(std::memory_order_acquire)!=PowerLifecycle::Ready ||
            !g_inputReady.load(std::memory_order_acquire) || !sgVirtualWriterAllowedNow() ||
            g_inputHostPowerAdmissionRevoked.load(std::memory_order_acquire))return false;
        // Native foreground has an intentional physical lease of its own. A
        // cold duty must never unhide through that current user's ownership.
        std::unique_lock<std::mutex> lease(g_msiNativeForegroundMx,std::try_to_lock);
        if(!lease.owns_lock())return false;
        if(msiColdReturnLeaseMatchesLocked(ticket,power))return msiColdReturnContextCurrentLocked();
        return !g_msiNativeForegroundLease.active && !g_msiNativeForegroundLease.cycleProcess &&
            !g_msiNativeForegroundLease.nativeRefreshWriter && !g_msiNativeForegroundLease.restorePending;
    }
    const duty::Record* record()const{return state.session?state.session->record():nullptr;}
    bool nativeDead(const duty::ProcessIdentity& value){
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
        if(g_msiNativeForegroundTestIo.coldWriterDead)return g_msiNativeForegroundTestIo.coldWriterDead(value);
#endif
        nativeWriterObserved=true;nativeWriterProbe=inputHostTargetReturnProbePhysicalWriter(value);
        return nativeWriterProbe.state==duty::process::State::Dead;
    }
    bool hostDead(const duty::ProcessIdentity& value){
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
        if(g_msiNativeForegroundTestIo.coldWriterDead)return g_msiNativeForegroundTestIo.coldWriterDead(value);
#endif
        hostWriterObserved=true;hostWriterProbe=inputHostTargetReturnProbePhysicalWriter(value);
        return hostWriterProbe.state==duty::process::State::Dead;
    }
    bool writersQuiet(){
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
        if(g_msiNativeForegroundTestIo.coldWritersQuiet)return g_msiNativeForegroundTestIo.coldWritersQuiet();
#endif
        return physicalWritersQuiescent();
    }
    std::string recordedNeptuneRoot() const {
        // After a restart there is no in-memory hide journal. Only an exact
        // issued local physical path can identify the onboard composite.
        std::string localRoot;
        if(const auto* stored=record(); stored && stored->machineBinding.starts_with("windows-machine-guid:")){
            for(const auto& group:stored->obligations){
                if(group.targetMayExist || group.origin.cliWriterProtocol!=1)continue;
                const auto root=duty::detail::fold(group.origin.physicalRoot);
                if(!root.starts_with("USB\\VID_28DE&PID_1205\\"))continue;
                if(!std::any_of(group.paths.begin(),group.paths.end(),[&](const auto& path){
                    return duty::hasPathDispatchEvidence(path.stage) && duty::detail::fold(path.instanceId)==root;
                }))continue;
                if(!localRoot.empty() && localRoot!=root){localRoot.clear();break;}
                localRoot=root;
            }
        }
        return localRoot;
    }
    bool targetAbsent(const std::vector<std::string>& ids){
        if(!absenceObserved){
            initialHistoricalTargetIds=ids;
            // The first successful path commit may remove the root entry.
            // Retain its identity for this transaction only. Repeat the live
            // enumeration and PCI ancestry check before each subsequent write.
            initialNeptuneRoot=recordedNeptuneRoot();
        }
        absenceObserved=true;
        absenceResult=inputHostTargetReturnColdAbsence(ids,initialNeptuneRoot);
        return absenceResult.absent();
    }
    bool exactPinnedTargetSeen(const duty::AcceptedPsPin& pin) const {
        namespace pnp=duty::pnpAbsence;
        const auto& id=absenceResult.matchedHistoricalInstanceId;
        return absenceObserved && absenceResult.state==pnp::State::Present &&
            absenceResult.reason==pnp::Reason::ExactIdPresent && !id.empty() &&
            (duty::detail::fold(id)==duty::detail::fold(pin.sdkRootInstanceId) ||
             duty::coldExecution::containsPath(pin.hidInstanceIds,id));
    }
    duty::coldExecution::ReclaimDispatch dispatchWin5PsReclaim(const duty::Obligation& group,
                                                               const std::vector<std::string>& ids);
    duty::eliteWitness::ReturnCheck eliteReturnInfo(const duty::Obligation& group) const {
        const auto* live=record();
        if(!live)return {};
        const auto path=(fspath::path(state.path).parent_path()/L"elite-create-witness.json").wstring();
        return duty::eliteReclaim::inspect(*live,group,
            duty::load(path,live->machineBinding,duty::RecordRole::EliteWitness),bootModeStartupIdentity());
    }
    duty::coldExecution::ReclaimDispatch dispatchWin5EliteReclaim(const duty::Obligation& group,
        const duty::eliteWitness::ReturnCheck& info,bool initiallyAbsent);
    bool selectedWin5PsReturn() const {
        return ymcc::targetReturn::coldExecution::selectedWin5PsPhysicalReturn(persona,nativeForegroundIsExactWin5());
    }
    bool targetOriginMaySettle(const duty::Obligation& group) const {
        const bool elite=duty::eliteWitness::targetGroup(group);
        if(!elite && !psColdReclaimModelSupported())return true;
        const auto* live=record();
        if(!current()||!live)return false;
        if(elite){
            const auto route=eliteReturnInfo(group).route;
            return (route!=duty::eliteWitness::ReturnRoute::Blocked &&
                route!=duty::eliteWitness::ReturnRoute::VerifyAccepted) && current();
        }
        if(!group.acceptedPsPin)return true;
        if(duty::psLegacyFenceGroup(group)){
            const auto path=(fspath::path(state.path).parent_path()/L"ps-legacy-reclaim-fence.json").wstring();
            const auto saved=duty::load(path,live->machineBinding,duty::RecordRole::PsLegacyFence);
            if(!duty::psReclaimPnp::legacyFenceAllowsSettlement(*live,group,saved.state,
                    saved.record?&*saved.record:nullptr,bootModeStartupIdentity()))return false;
        }
        const auto path=(fspath::path(state.path).parent_path()/L"ps-install-witness.json").wstring();
        const auto saved=duty::load(path,live->machineBinding,duty::RecordRole::PsWitness);
        if(saved.state==duty::LoadState::Missing)return true;
        if(saved.state!=duty::LoadState::Valid||!saved.record)return false;
        if(saved.record->psReclaimBoot.empty())return true;
        return !duty::psReclaimBlocksAbsence(*live,group,*saved.record,bootModeStartupIdentity());
    }
    bool selectedPsPhysicalWriteCurrent() const {
        return selectedWin5PsReturn() && g_realStickTest.virtualTargetEnabled && hardwareWriteAllowed() &&
            !g_inputHostVirtualIntentWriters.load(std::memory_order_acquire) && !physicalReleaseWindowActive();
    }
    bool blockedPsPhysicalReturnAllowed(const std::string& root,const std::vector<std::string>& ids,
                                       bool allowConfirmedAbsence) const {
        namespace pnp=ymcc::targetReturn::pnpAbsence;
        const bool selectedPs=selectedWin5PsReturn();
        if(!current() || !nativeForegroundIsExactWin5() || !nativeForegroundRootCandidate(root) ||
            !absenceObserved || (persona!="disabled" && !selectedPs))return false;
        if(selectedPs && !selectedPsPhysicalWriteCurrent())return false;
        if(selectedPs && allowConfirmedAbsence && absenceResult.absent())return true;
        return absenceResult.state==pnp::State::Present && absenceResult.reason==pnp::Reason::ExactIdPresent &&
            !absenceResult.matchedHistoricalInstanceId.empty() &&
            ymcc::targetReturn::coldExecution::containsPath(ids,absenceResult.matchedHistoricalInstanceId);
    }
    bool linkedPhysicalPathProven(const std::string& root,const std::string& path){
        return current() && inputHostTargetReturnVerifyPhysicalPath(root,path).proven();
    }
    bool startupOff() const {
        return ticket && ticket==state.coldStartupOffTicket && power==state.coldStartupOffPower &&
            intent==state.coldStartupOffIntent && persona=="disabled" &&
            !g_realStickTest.virtualTargetEnabled && nativeForegroundProfile()==ymcc::nativeForeground::Profile::Gpd;
    }
    bool startupRecordedPathProof=false;
    // Diagnostic copy of the reads the return consumer already performs.
    // No new device query, refresh authority or condition of completion.
    bool visibilityObserved=false,lastVisibilityReadbackSucceeded=false,lastHiddenCaptured=false;
    ULONGLONG visibilityObservedTick=0;
    size_t lastHiddenCount=0;
    std::vector<std::string> lastHidden;
    bool visibility(std::vector<std::string>& hidden){
        const bool ok=inputHostTargetReturnColdHidden(hidden);
        visibilityObserved=true;lastVisibilityReadbackSucceeded=ok;
        visibilityObservedTick=GetTickCount64();
        lastHiddenCount=ok?hidden.size():0;lastHiddenCaptured=false;
        try{lastHidden.clear();if(ok){
            const auto count=(std::min)(hidden.size(),size_t{16});
            lastHidden.assign(hidden.begin(),hidden.begin()+count);lastHiddenCaptured=true;
        }}catch(...){lastHidden.clear();} // Evidence allocation cannot change return authority.
        return ok;
    }
    bool pathProven(const std::string& root,const std::string& path){
        // Only the exact issued key can bypass fresh ancestry. The cold
        // caller still checks target absence, retired writers and readback.
        if(startupOff() && nativeForegroundRootCandidate(root) && current()){
            const auto* stored=record();
            if(stored && stored->machineBinding.rfind("windows-machine-guid:",0)==0){
                const auto rootKey=duty::detail::fold(root),pathKey=duty::detail::fold(path);
                for(const auto& group:stored->obligations){
                    if(group.origin.cliWriterProtocol!=1 || duty::detail::fold(group.origin.physicalRoot)!=rootKey)continue;
                    for(const auto& debt:group.paths)
                        if(duty::hasPathDispatchEvidence(debt.stage) && duty::detail::fold(debt.instanceId)==pathKey){
                            startupRecordedPathProof=true;return true;
                        }
                }
            }
        }
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
        if(g_msiNativeForegroundTestIo.coldPathProven)return g_msiNativeForegroundTestIo.coldPathProven(root,path);
#endif
        const auto ancestry=inputHostTargetReturnVerifyPhysicalPath(root,path);
        if(ancestry.proven())return true;
        // A reboot/mode change may remove the old devnode while its exact
        // owned HidHide configuration key remains. This operation only removes
        // that recorded key; it does not cycle/remove/reconfigure a device.
        // CM failure alone is insufficient: require a COMPLETE present-device
        // census with this exact old path absent as well as all virtual targets.
        if(ancestry.reason!=duty::physicalPath::Reason::TargetLocateFailed ||
            ancestry.configurationReturn!=CR_NO_SUCH_DEVNODE)return false;
        physicalAbsenceObserved=true;
        physicalAbsenceResult=inputHostTargetReturnColdAbsence({path});
        return physicalAbsenceResult.absent();
    }
    bool unhideBlockedPsPhysicalPath(const std::string& path){
        return unhide(path,selectedWin5PsReturn());
    }
    bool startupPhysicalReturnSelected() const {
        return g_startupInputState.load(std::memory_order_acquire)==ymcc::StartupInputState::Waiting &&
            ymcc::controllerPersona::currentOutput(persona) && g_realStickTest.enabled &&
            g_realStickTest.virtualTargetEnabled;
    }
    bool physicalFallbackSelected() const {
        if(persona!="disabled")return startupPhysicalReturnSelected();
        // Both boot OFF and an explicit OFF can inherit an unresolved Elite
        // target. Return only its paired physical keys, never the target itself.
        const auto* live=record();
        if(g_realStickTest.virtualTargetEnabled || !live || live->obligations.size()!=2)return false;
        const auto& groups=live->obligations;
        const auto& target=groups.front().targetMayExist?groups.front():groups.back();
        const auto& physical=groups.front().targetMayExist?groups.back():groups.front();
        return duty::eliteWitness::targetGroup(target) &&
            duty::coldExecution::pairedTargetPhysical(target,physical);
    }
    bool startupPhysicalReturnCurrent() const {
        return physicalFallbackSelected() && hardwareWriteAllowed() &&
            !g_inputHostVirtualIntentWriters.load(std::memory_order_acquire) &&
            !physicalReleaseWindowActive() && current();
    }
    bool startupPhysicalFallbackCurrent() const {
        return absenceObserved && absenceResult.state!=duty::pnpAbsence::State::Unknown &&
            startupPhysicalReturnCurrent();
    }
    bool unhideStartupPhysicalPath(const std::string& path){return unhide(path,false,true);}
    bool unhide(const std::string& path,bool selectedPsReturn=false,bool startupPhysicalReturn=false){
        if(!current() || (selectedPsReturn && !selectedPsPhysicalWriteCurrent()) ||
           (startupPhysicalReturn && !startupPhysicalFallbackCurrent()))return false;
        // Both callers already observed this key hidden and proved exact
        // ancestry. Remember the real root-return duty BEFORE issuing unhide;
        // ordinary producer reservations are promoted only for this observed root.
        if((persona=="disabled" || selectedPsReturn || startupPhysicalReturn) &&
           nativeForegroundProfile()==ymcc::nativeForeground::Profile::Gpd){
            const auto* live=record();if(!live)return false;
            std::optional<duty::Origin> observedOrigin;
            if(live->machineBinding.rfind("windows-machine-guid:",0)==0)
                for(const auto& group:live->obligations)if(group.origin.cliWriterProtocol==1 &&
                    duty::detail::fold(group.origin.physicalRoot)==duty::detail::fold(path) &&
                    std::any_of(group.paths.begin(),group.paths.end(),[&](const auto& debt){
                        return duty::detail::fold(debt.instanceId)==duty::detail::fold(path);}))observedOrigin=group.origin;
            if(observedOrigin){
                {
                std::lock_guard lease(g_msiNativeForegroundMx);auto& owner=g_msiNativeForegroundLease;
                if(owner.active && !msiColdReturnLeaseMatchesLocked(ticket,power))return false;
                auto& receipt=owner.coldReturnReceipt;
                if(receipt.ticket==ticket){
                    // A completed same-request settings writer may refresh only the
                    // observation intent. Never rebind an active old helper.
                    if(receipt.power!=power || duty::detail::fold(receipt.root)!=duty::detail::fold(path) ||
                        (receipt.observedOrigin && !duty::sameOrigin(*receipt.observedOrigin,*observedOrigin)))return false;
                    if(receipt.intent!=intent){
                        if(owner.active || g_inputHostVirtualIntentWriters.load(std::memory_order_acquire) ||
                            g_inputHostVirtualIntentRevision.load(std::memory_order_acquire)!=intent)return false;
                        receipt.intent=intent;
                    }
                    receipt.observedRootHidden=true;
                }else receipt={ticket,power,intent,path,false,false,true};
                receipt.observedOrigin=*observedOrigin;
                }
                // Commit the existing hide-duty stage before removing its last
                // external witness. An interrupted process must not lose it.
                if(!rememberObservedColdRoot(path)){rootProofCommitFailed=true;return false;}
                if(!current())return false;
            }
        }
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
        if(g_msiNativeForegroundTestIo.coldUnhide)return g_msiNativeForegroundTestIo.coldUnhide(path);
#endif
        if((selectedPsReturn && (!current() || !selectedPsPhysicalWriteCurrent())) ||
           (startupPhysicalReturn && !startupPhysicalFallbackCurrent()))return false;
        DWORD code=1;return hidHideRun(L"--dev-unhide \""+U2W(path)+L"\"",nullptr,&code)&&code==ERROR_SUCCESS;
    }
    bool refreshWaiting=false,refreshAttempted=false,rootProofCommitFailed=false;
    const char* preDispatchReadinessWait=nullptr;
    std::string offRootAbsentBeforeRefresh;
    bool rememberObservedColdRoot(const std::string& root){
        const auto* live=record();
        if(!current() || !live || !state.session || !state.session->ready() ||
            live->machineBinding.rfind("windows-machine-guid:",0)!=0)return false;
        std::optional<duty::Origin> observedOrigin;
        {
            std::lock_guard lease(g_msiNativeForegroundMx);const auto& receipt=g_msiNativeForegroundLease.coldReturnReceipt;
            if(!receipt.observedRootHidden || duty::detail::fold(receipt.root)!=duty::detail::fold(root))return false;
            observedOrigin=receipt.observedOrigin;
        }
        if(!observedOrigin)return false;
        for(const auto& group:live->obligations)if(group.origin.cliWriterProtocol==1 &&
            duty::sameOrigin(group.origin,*observedOrigin) &&
            duty::detail::fold(group.origin.physicalRoot)==duty::detail::fold(root))
            for(const auto& debt:group.paths)if(duty::detail::fold(debt.instanceId)==duty::detail::fold(root)){
                if(debt.stage==duty::DispatchStage::MayHaveIssued)return true;
                const auto origin=group.origin;const auto revision=live->revision;
                return state.session->markMayHaveIssued(revision,origin,root);
            }
        return false;
    }
    int pollOwnColdRefresh(){
        std::lock_guard lease(g_msiNativeForegroundMx);
        auto& owner=g_msiNativeForegroundLease;
        if(!msiColdReturnLeaseMatchesLocked(ticket,power))return 0;
        refreshAttempted=owner.coldReturnReceipt.spent;
        if(!msiColdReturnContextCurrentLocked())return 2;
        if(g_msiNativeForegroundCyclePending)(void)msiNativeForegroundPollCycleLocked();
        if(g_msiNativeForegroundCyclePending || owner.cycleProcess || owner.nativeRefreshWriter){refreshWaiting=true;return 1;}
        if(msiColdReturnPreMutationRejectionProvenLocked()){
            (void)msiColdReturnCleanupLocked("cold-pre-mutation-rejection");
            if(owner.coldReturnReceipt.preMutationResumes<1){refreshWaiting=true;return 1;}
        }
        const bool accepted=owner.cycleIssued && owner.cycleAccepted && owner.helperExitCode==0;
        owner.coldReturnReceipt.accepted=accepted;
        return accepted?0:2;
    }
    bool prepareColdRoot(const duty::Origin& origin,const std::vector<std::string>* blockedPsIds=nullptr,
                         bool startupPhysicalReturn=false){
        const bool selectedPsReturn=blockedPsIds && selectedWin5PsReturn();
        if(persona!="disabled" && !selectedPsReturn && !startupPhysicalReturn)return true;
        if(rootProofCommitFailed)return false;
        const auto profile=nativeForegroundProfile();
        if(profile!=ymcc::nativeForeground::Profile::Gpd && profile!=ymcc::nativeForeground::Profile::Unsupported)return true;
        if(profile==ymcc::nativeForeground::Profile::Unsupported && g_machineIdentity.resolved &&
            g_machineIdentity.family!=YmccFamily::Gpd)return true;
        const auto* live=record();if(!live)return false;
        bool refreshUnreturned=false;
        {
            std::lock_guard lease(g_msiNativeForegroundMx);const auto& receipt=g_msiNativeForegroundLease.coldReturnReceipt;
            // Root-return duty survives a request or power generation. Only
            // resume authority below remains bound to the original period.
            refreshUnreturned=receipt.spent && !receipt.accepted &&
                duty::detail::fold(receipt.root)==duty::detail::fold(origin.physicalRoot);
        }
        // A write-ahead hide alone is not a root refresh obligation. Require
        // the exact hidden-root observation (or its legacy durable encoding).
        std::string selected;bool durableRootDuty=false;
        for(const auto& group:live->obligations)for(const auto& debt:group.paths)
            if(debt.stage==duty::DispatchStage::MayHaveIssued &&
                ymcc::nativeForeground::rootCandidate(ymcc::nativeForeground::Profile::Gpd,group.origin.physicalRoot) &&
                duty::detail::fold(debt.instanceId)==duty::detail::fold(group.origin.physicalRoot)){
                if(!selected.empty() && duty::detail::fold(selected)!=duty::detail::fold(group.origin.physicalRoot))return false;
                selected=group.origin.physicalRoot;durableRootDuty=true;
            }
        {
            std::lock_guard lease(g_msiNativeForegroundMx);
            const auto& receipt=g_msiNativeForegroundLease.coldReturnReceipt;
            if(receipt.observedRootHidden &&
                ((receipt.ticket==ticket && receipt.power==power && (receipt.intent==intent || receipt.spent)) ||
                    (receipt.spent && !receipt.accepted))){
                if(!selected.empty() && duty::detail::fold(selected)!=duty::detail::fold(receipt.root))return false;
                selected=receipt.root; // survives unhide/readback=false and another cold pass
            }
        }
        bool currentRefreshAccepted=false;
        {
            std::lock_guard lease(g_msiNativeForegroundMx);const auto& receipt=g_msiNativeForegroundLease.coldReturnReceipt;
            currentRefreshAccepted=receipt.ticket==ticket && receipt.power==power && receipt.accepted &&
                duty::detail::fold(receipt.root)==duty::detail::fold(selected);
        }
        if(!selected.empty() && !durableRootDuty && !currentRefreshAccepted){
            if(!rememberObservedColdRoot(selected)){rootProofCommitFailed=true;return false;}
            durableRootDuty=true;live=record();if(!live)return false;
        }
        refreshUnreturned=refreshUnreturned || (durableRootDuty && !currentRefreshAccepted &&
            duty::detail::fold(selected)==duty::detail::fold(origin.physicalRoot));
        if(nativeForegroundProfile()!=ymcc::nativeForeground::Profile::Gpd)return !refreshUnreturned;
        if(selected.empty())return true; // Reserved AND root never observed hidden: no device refresh
        if(duty::detail::fold(selected)!=duty::detail::fold(origin.physicalRoot))return true; // another root's batch
        // A different already-resolved selected source only opts OUT of this
        // optional refresh. It grants neither cleanup authority nor a new root.
        // Unknown cache state never counts as absence or successful refresh.
        const auto selectionDiffers=[&](){
            std::lock_guard identity(g_hidHidePhysicalIdentityMx);
            const auto& selectedNow=g_hidHidePhysicalIdentity;
            return selectedNow.resolved && !selectedNow.baseContainerDeviceInstanceId.empty() &&
                duty::detail::fold(selectedNow.baseContainerDeviceInstanceId)!=duty::detail::fold(selected);
        };
        const bool bootReturn=!blockedPsIds && startupOff();
        if(!bootReturn && selectionDiffers())return !refreshUnreturned;
        const auto groups=live->obligations;
        const bool startupTargetPresent=startupPhysicalReturn &&
            absenceResult.state==duty::pnpAbsence::State::Present;
        const auto targetStatePermitsPhysicalRefresh=[&](){
            if(startupTargetPresent)return startupPhysicalFallbackCurrent();
            if(startupPhysicalReturn && !startupPhysicalReturnCurrent())return false;
            if(!blockedPsIds)return targetAbsent(initialHistoricalTargetIds);
            (void)targetAbsent(*blockedPsIds);
            return blockedPsPhysicalReturnAllowed(selected,*blockedPsIds,selectedPsReturn);
        };
        // All same-root origins must be retired before this batch can issue IO.
        for(const auto& group:groups)if(duty::detail::fold(group.origin.physicalRoot)==duty::detail::fold(selected)){
            if(!current() || group.origin.cliWriterProtocol!=1 ||
                !nativeDead(group.origin.parent) || !hostDead(group.origin.host) || !writersQuiet() || !targetStatePermitsPhysicalRefresh())return false;
        }
        // A delayed refresh must not strand other provable configuration keys.
        const auto returnSameRootConfig=[&](std::vector<std::string>& hidden){
            if(!visibility(hidden))return false;
            for(const auto& group:groups)if(duty::detail::fold(group.origin.physicalRoot)==duty::detail::fold(selected))
                for(const auto& debt:group.paths)if(ymcc::targetReturn::coldExecution::containsPath(hidden,debt.instanceId)){
                    if(blockedPsIds || startupTargetPresent || !current() || !pathProven(selected,debt.instanceId))return false;
                    if(!current() || !targetStatePermitsPhysicalRefresh() || !writersQuiet() || !current())return false;
                    (void)unhide(debt.instanceId);
                    if(!current() || !visibility(hidden) || ymcc::targetReturn::coldExecution::containsPath(hidden,debt.instanceId))return false;
                }
            return true;
        };
        std::vector<std::string> hidden;
        if(bootReturn && !returnSameRootConfig(hidden))return false;
        if(bootReturn && selectionDiffers())return !refreshUnreturned;
        if(blockedPsIds || startupPhysicalReturn){
            // With virtual target absence unproven, require the live exact root.
            if(!linkedPhysicalPathProven(selected,selected) || !current())return false;
        }else{
            // A complete census excluding this exact root permits the old key to finish.
            const auto rootPresence=inputHostTargetReturnColdAbsence({selected});
            if(!current())return false;
            if(rootPresence.absent()){
                std::lock_guard lease(g_msiNativeForegroundMx);const auto& receipt=g_msiNativeForegroundLease.coldReturnReceipt;
                if((durableRootDuty && !currentRefreshAccepted) ||
                    (receipt.spent && !receipt.accepted && duty::detail::fold(receipt.root)==duty::detail::fold(selected))){
                    // Absence is not a return receipt, even before a helper was issued.
                    // Only that pre-dispatch Win5 OFF wait may offer a later foreground retry.
                    if(durableRootDuty && !receipt.spent){
                        if(nativeForegroundIsExactWin5())offRootAbsentBeforeRefresh=selected;
                        if(bootReturn)preDispatchReadinessWait="same-root-not-enumerated";
                    }
                    refreshAttempted=receipt.spent;refreshWaiting=durableRootDuty || (receipt.preMutationRejected && receipt.preMutationResumes<1);
                    return false;
                }
                return true; // exact absent key only, external access unknown
            }
            if(rootPresence.state!=ymcc::targetReturn::pnpAbsence::State::Present ||
                rootPresence.reason!=ymcc::targetReturn::pnpAbsence::Reason::ExactIdPresent){
                if(bootReturn && rootPresence.state==ymcc::targetReturn::pnpAbsence::State::Unknown)
                    preDispatchReadinessWait="same-root-census-not-ready";
                return false;
            }
        }
        if(!bootReturn && !returnSameRootConfig(hidden))return false;
        if(!current() || !writersQuiet() || !targetStatePermitsPhysicalRefresh() || !visibility(hidden) || ((blockedPsIds || startupPhysicalReturn) && !current()))return false;
        for(const auto& group:groups)if(duty::detail::fold(group.origin.physicalRoot)==duty::detail::fold(selected))
            for(const auto& debt:group.paths)if(ymcc::targetReturn::coldExecution::containsPath(hidden,debt.instanceId))return false;
        if(bootReturn && selectionDiffers())return false;
        // Own terminal success also covers a selected PS refresh whose target
        // disappeared while the helper was running.
        if(startupPhysicalReturn && currentRefreshAccepted)return true;
        std::lock_guard lease(g_msiNativeForegroundMx);
        const int result=msiColdReturnCycleStepLocked(ticket,power,
            intent,g_inputHostSwitchRecoveryStartDeadline,selected,selectedPsReturn,bootReturn?&preDispatchReadinessWait:nullptr,
            startupPhysicalReturn && persona!="disabled"?std::string_view(persona):std::string_view{});
        refreshWaiting=result==1;refreshAttempted=g_msiNativeForegroundLease.coldReturnReceipt.spent;
        return result==0;
    }
    bool consumePath(const duty::Origin& origin,const std::string& path){
        if(!current())return false;
        const auto* live=record();
        if(!live)return false;
        // After a restart the virtual target can be absent while the previous
        // startup's exact GPD refresh is still due. Honor its persisted stage.
        const bool resumeStartupRefresh=startupPhysicalReturnSelected() &&
            ymcc::nativeForeground::rootCandidate(ymcc::nativeForeground::Profile::Gpd,origin.physicalRoot) &&
            std::any_of(live->obligations.begin(),live->obligations.end(),[&](const auto& group){
                return duty::sameOrigin(group.origin,origin) && duty::coldExecution::rootReturnRecorded(group);
            });
        return prepareColdRoot(origin,nullptr,resumeStartupRefresh) && consumeReturnedPhysicalPath(origin,path);
    }
    bool finishBlockedPsPhysicalReturn(const duty::Origin& origin,const std::vector<std::string>& ids){
        return blockedPsPhysicalReturnAllowed(origin.physicalRoot,ids,true) && prepareColdRoot(origin,&ids);
    }
    bool finishStartupPhysicalFallback(const duty::Origin& origin){
        return startupPhysicalFallbackCurrent() && prepareColdRoot(origin,nullptr,true);
    }
    bool consumeReturnedPhysicalPath(const duty::Origin& origin,const std::string& path){
        if(!current() || !state.session || !state.session->ready())return false;
        if(!state.session->consumePath(state.session->record()->revision,origin,path))return false;
        const auto* live=record();
        const bool rootRemaining=live && std::any_of(live->obligations.begin(),live->obligations.end(),[&](const auto& group){
            return duty::detail::fold(group.origin.physicalRoot)==duty::detail::fold(origin.physicalRoot) && !group.paths.empty();});
        if(!rootRemaining){
            std::lock_guard lease(g_msiNativeForegroundMx);
            if(msiColdReturnLeaseMatchesLocked(ticket,power) &&
                duty::detail::fold(g_msiNativeForegroundLease.root)==duty::detail::fold(origin.physicalRoot))
                msiNativeForegroundClearLeaseLocked(); // terminal helper/Job already retired above
        }
        return true;
    }
    bool consumeOrigin(const duty::Origin& origin){
        if(!current()||!state.session||!state.session->ready())return false;
        const auto* live=record();if(!live)return false;
        const auto group=std::find_if(live->obligations.begin(),live->obligations.end(),[&](const auto& g){
            return duty::sameOrigin(g.origin,origin);
        });
        if(group==live->obligations.end() ||
           (duty::eliteWitness::targetGroup(*group)&&!targetOriginMaySettle(*group)))return false;
        return state.session->consumeOrigin(live->revision,origin);
    }
};

static bool win5PsReclaimRunningLocked() noexcept {
    return win5PsReclaimWork && !win5PsReclaimWork->done.load(std::memory_order_acquire);
}
static bool win5EliteReclaimRunningLocked() noexcept {
    return win5EliteReclaimWork && !win5EliteReclaimWork->done.load(std::memory_order_acquire);
}

static void runWin5EliteReclaim(const Win5EliteReclaimWork& work) {
    namespace claim=duty::psReclaimClaim;
    namespace elite=duty::eliteWitness;
    namespace reclaim=duty::eliteReclaim;
    ColdEnvironment env{work.ticket,work.power,work.persona,work.intent};
    const auto currentLocked=[&]{
        if(win5EliteReclaimWork.get()!=&work || inputHostStartProtectionNow()>=work.deadline ||
           !env.current() || !hardwareWriteAllowed() ||
           g_inputHostVirtualIntentWriters.load(std::memory_order_acquire))return false;
        const auto* live=env.record();
        if(!live || !state.session->historyBindingMatched() || live->revision!=work.ledger.revision ||
           live->machineBinding!=work.ledger.machineBinding ||
           std::none_of(live->obligations.begin(),live->obligations.end(),[&](const auto& g){
               return elite::targetGroup(g)&&duty::sameOrigin(g.origin,work.origin);
           }) || !env.nativeDead(work.origin.parent) || !env.hostDead(work.origin.host))return false;
        const auto previous=g_inputHostSwitchRecoveryStartDeadline;
        struct Restore {std::uint64_t old;~Restore(){g_inputHostSwitchRecoveryStartDeadline=old;}} restore{previous};
        g_inputHostSwitchRecoveryStartDeadline=previous?(std::min)(previous,work.deadline):work.deadline;
        return env.writersQuiet() && env.current() &&
            !g_inputHostVirtualIntentWriters.load(std::memory_order_acquire);
    };
    // PnP, SDK claims and topology reads happen outside g_inputHostMx.
    const auto lockCurrent=[&]{
        std::unique_lock<InputHostMutex> lock(g_inputHostMx,std::defer_lock);
        const auto limit=(std::min)(inputHostStartProtectionNow()+50,work.deadline);
        while(inputHostStartProtectionNow()<limit&&!g_exitRequested.load(std::memory_order_acquire)){
            if(lock.try_lock()){
                if(!currentLocked())lock.unlock();
                break;
            }
            Sleep(1);
        }
        return lock;
    };
    const auto current=[&]{return lockCurrent().owns_lock();};
    if(!current())return;
    const bool recovering=work.route==elite::ReturnRoute::RecoverRetiredOwner;
    const auto logRecovery=[&](const char* result){
        if(!recovering)return;
        try{appendNativeLifecycleLog("input-host-elite-retired-owner-witness",{
            {"requestId",work.ticket},{"powerGeneration",work.power},{"ledgerRevision",work.ledger.revision},
            {"originKey",work.origin.transactionId},{"result",result}});}catch(...){}
    };
    const auto saved=duty::load(work.witnessPath,work.ledger.machineBinding,duty::RecordRole::EliteWitness);
    claim::ProductionPort port;
    using Lease=claim::Lease<claim::ProductionPort>;
    std::unique_ptr<Lease> lease;
    std::optional<elite::CreateProof> proof;
    elite::ProductionReader reader;
    if(recovering){
        const auto group=std::find_if(work.ledger.obligations.begin(),work.ledger.obligations.end(),[&](const auto& item){
            return duty::sameOrigin(item.origin,work.origin);
        });
        if(group==work.ledger.obligations.end()||
           reclaim::inspect(work.ledger,*group,saved,work.boot).route!=work.route)return;
        FILETIME birth{},exit{},kernel{},user{};
        if(!GetProcessTimes(GetCurrentProcess(),&birth,&exit,&kernel,&user))return;
        proof=elite::captureRetired([&]{return elite::observeHostOwner(work.origin.host,true);},reader,current,
            std::stoull(work.origin.host.creationTime),duty::process::leafDetail::fileTimeValue(birth),work.boot);
        if(!proof){logRecovery("owner-or-incarnation-unproven");return;}
        lease=Lease::acquireEliteEndpoint(port,proof->fingerprint.endpoint,current);
    }else if(saved.state==duty::LoadState::Valid&&saved.record){
        const auto* exact=duty::matchingEliteWitness(work.ledger,work.origin,*saved.record);
        if(!exact)return;
        proof=*exact;
        lease=Lease::acquireElite(port,work.ledger,work.origin,*saved.record,work.boot,current);
    }
    if(!lease){logRecovery("scope-busy-or-unproven");return;}
    const auto exclusive=[&]{return current()&&lease->legacyPipeAbsent();};
    const auto confirm=[&](const elite::CreateProof& selected){
        return elite::readRetiredPair(selected,[&]{return elite::observeRetiredOwner(selected,work.origin.host);},reader,exclusive);
    };
    if(recovering&&!confirm(*proof)){logRecovery("retired-scope-unproven");return;}
    auto side=duty::Session::openEliteWitness(work.witnessPath,work.ledger.machineBinding);
    if(!side.ready()||!side.historyBindingMatched())return;
    if(recovering){
        if(!exclusive()||!side.saveEliteCreateProof(work.ledger,work.origin,*proof)){
            logRecovery("witness-not-committed");return;
        }
        logRecovery("recorded");
    }
    const auto* reopened=side.record();
    const auto* exact=reopened?duty::matchingEliteWitness(work.ledger,work.origin,*reopened):nullptr;
    const auto expected=work.route==elite::ReturnRoute::VerifyAccepted?
        duty::EliteReclaimState::AcceptedNoRestart:duty::EliteReclaimState::None;
    if(!exact||*proof!=*exact||reopened->eliteReclaim!=expected)return;
    const auto result=reclaim::run(side,work.ledger,work.origin,work.boot,exclusive,confirm,reclaim::ProductionUninstall{},[&](const elite::Fingerprint& exact){
        return duty::pnpAbsence::verify({exact.endpoint.root,exact.child}).absent();
    },[&]{
        const auto lock=lockCurrent();
        // The generic path deliberately vetoes this phase. Only this worker
        // holds the exact claims, authenticated receipt, and both readbacks.
        return lock.owns_lock()&&lease->legacyPipeAbsent()&&
            state.session->consumeOrigin(work.ledger.revision,work.origin);
    });
    try{appendNativeLifecycleLog("input-host-win5-elite-reclaim",{
        {"recoveredRetiredOwner",proof->recoveredRetiredOwner},
        {"requestId",work.ticket},{"powerGeneration",work.power},{"ledgerRevision",work.ledger.revision},
        {"originKey",work.origin.transactionId},{"verificationOnly",work.route==elite::ReturnRoute::VerifyAccepted},
        {"issued",result.uninstall.issued},{"accepted",result.uninstall.accepted},
        {"restartRequired",result.uninstall.restartRequired},{"win32Error",result.uninstall.win32},
        {"outcome",static_cast<int>(result.outcome)},{"settled",result.outcome==reclaim::Outcome::Settled},
        {"gameInputVerified",false}});}catch(...){}
}

duty::coldExecution::ReclaimDispatch ColdEnvironment::dispatchWin5EliteReclaim(const duty::Obligation& group,
        const duty::eliteWitness::ReturnCheck& info,bool initiallyAbsent){
    using Dispatch=duty::coldExecution::ReclaimDispatch;
    using Route=duty::eliteWitness::ReturnRoute;
    if(!current() || !hardwareWriteAllowed() ||
       g_inputHostVirtualIntentWriters.load(std::memory_order_acquire) ||
       !g_inputHostSwitchRecoveryStartDeadline || win5PsReclaimRunningLocked())return Dispatch::NotAdmitted;
    if(info.route!=Route::VerifyAccepted){
        namespace pnp=duty::pnpAbsence;
        if((info.route!=Route::MayRemove&&info.route!=Route::RecoverRetiredOwner)||initiallyAbsent||
           absenceResult.state!=pnp::State::Present)return Dispatch::NotAdmitted;
        // The census may report a different family before the recorded node.
        // It only wakes the worker. Exact PnP and SDK ownership gate removal.
    }
    if(win5EliteReclaimRunningLocked())return Dispatch::Pending;
    if(win5EliteReclaimWork&&win5EliteReclaimWork->ticket==ticket&&win5EliteReclaimWork->power==power)
        return Dispatch::Unconfirmed;
    const auto* live=record();
    if(!live||!state.session->historyBindingMatched()||!duty::coldExecution::eliteReclaimGroups(live->obligations,group))
        return Dispatch::NotAdmitted;
    const auto path=(fspath::path(state.path).parent_path()/L"elite-create-witness.json").wstring();
    const auto boot=bootModeStartupIdentity();
    const auto now=duty::eliteReclaim::inspect(*live,group,
        duty::load(path,live->machineBinding,duty::RecordRole::EliteWitness),boot);
    if(now.route!=info.route||now.ids!=info.ids||!current())return Dispatch::NotAdmitted;
    auto work=std::shared_ptr<Win5EliteReclaimWork>(new Win5EliteReclaimWork{
        ticket,power,intent,g_inputHostSwitchRecoveryStartDeadline,persona,boot,path,*live,group.origin,info.route});
    auto context=std::make_unique<std::shared_ptr<Win5EliteReclaimWork>>(work);
    win5EliteReclaimWork=work;
    const auto callback=[](PTP_CALLBACK_INSTANCE,void* argument){
        const std::unique_ptr<std::shared_ptr<Win5EliteReclaimWork>> value(static_cast<std::shared_ptr<Win5EliteReclaimWork>*>(argument));
        try{runWin5EliteReclaim(**value);}catch(...){}
        (*value)->done.store(true,std::memory_order_release);
    };
    auto* raw=context.release();
    if(!TrySubmitThreadpoolCallback(callback,raw,nullptr)){
        delete raw;win5EliteReclaimWork.reset();return Dispatch::Unconfirmed;
    }
    return Dispatch::Pending;
}

static bool samePsQuarantineTuple(const duty::Origin& origin,const ymcc::psEndpointOwnership::Retirement& debt) {
    return debt.required&&debt.target.valid&&origin.runId==debt.owner.runId&&origin.epoch==debt.owner.epoch&&
        origin.hostInstanceId==debt.owner.hostInstanceId&&origin.targetId==debt.owner.targetId&&origin.persona==debt.owner.persona;
}

static const duty::Obligation* win5PsCurrentQuarantineGroup(const duty::Record& ledger) {
    if(!g_inputHostMx.ownedByCurrentThread() || !g_inputHostReleaseQuarantined || !g_inputHostTransportFault ||
       g_inputHostProcess || g_inputHostPrimaryThread || g_inputHostActive || g_inputHostServerPipe ||
       !inputHostPipeRetirementProvenLocked() || !nativeForegroundIsExactWin5())return nullptr;
    const auto debt=g_psEndpointOwnership.retirement();
    if(!debt.required||!debt.target.valid||debt.owner.persona!="dualsense-edge"||debt.owner.targetId!=kInputHostTargetId||
       debt.owner.runId!=g_inputHostRunId||debt.owner.epoch!=g_inputHostEpoch||
       debt.owner.hostInstanceId!=g_inputHostHostInstanceId)return nullptr;
    const auto self=inputHostTargetReturnCaptureOwner(GetCurrentProcess());
    if(!self)return nullptr;
    const duty::AcceptedPsPin retired{debt.target.rootInstanceId,debt.target.hidInstanceIds,debt.target.generation};
    const duty::Obligation* match=nullptr;
    for(const auto& target:state.targets){
        if(!samePsQuarantineTuple(target.origin,debt))continue;
        const bool exited=inputHostTargetReturnProbePhysicalWriter(target.origin.host).state==duty::process::State::Dead;
        const auto* group=duty::psReclaimPnp::currentNativeGroup(ledger,target.origin,*self,retired,exited);
        if(!group)continue;
        if(match)return nullptr;
        match=group;
    }
    return match;
}

static bool win5PsLiveReclaimAllowed(std::uint64_t power,std::uint64_t demand) {
    return power&&demand&&currentPowerGeneration()==power&&g_inputHostRecoveryIntent.revision()==demand&&
        !g_inputHostVirtualIntentWriters.load(std::memory_order_acquire)&&
        !g_exitRequested.load(std::memory_order_acquire)&&!g_inputCaptureStop.load(std::memory_order_acquire)&&
        !g_inputHostPowerAdmissionRevoked.load(std::memory_order_acquire)&&
        !inputHostExitFenceRaised()&&g_inputReady.load(std::memory_order_acquire)&&
        hardwareWriteAllowed()&&sgVirtualWriterAllowedNow();
}

static void runWin5PsReclaim(Win5PsReclaimWork& work) {
    namespace reclaim=duty::psReclaimPnp;
    namespace claim=duty::psReclaimClaim;
    namespace legacy=duty::psLegacyHistory;
    const auto& group=work.ledger.obligations[work.groupIndex];
    const bool legacyRoute=work.route==reclaim::Route::Legacy;
    struct RestoreExecutionContext {
        std::uint64_t deadline=g_inputHostSwitchRecoveryStartDeadline,request=g_inputHostSwitchRecoveryStartRequestId,
            power=g_inputHostSwitchRecoveryStartPower;
        ~RestoreExecutionContext(){g_inputHostSwitchRecoveryStartDeadline=deadline;
            g_inputHostSwitchRecoveryStartRequestId=request;g_inputHostSwitchRecoveryStartPower=power;}
    } restore;
    g_inputHostSwitchRecoveryStartDeadline=work.deadline;
    g_inputHostSwitchRecoveryStartRequestId=work.ticket;
    g_inputHostSwitchRecoveryStartPower=work.power;
    ColdEnvironment env{work.ticket,work.power,work.persona,work.intent};
    const auto currentLocked=[&]{
        if(work.liveQuarantine){
            if(win5PsReclaimWork.get()!=&work || !win5PsLiveReclaimAllowed(work.power,work.intent) ||
               inputHostStartProtectionNow()>=work.deadline)return false;
            const auto* live=env.record();
            if(!live||live->revision!=work.ledger.revision||live->machineBinding!=work.ledger.machineBinding)return false;
            const auto* exact=win5PsCurrentQuarantineGroup(*live);
            return exact&&duty::sameOrigin(exact->origin,group.origin)&&physicalWritersQuiescent()&&
                win5PsLiveReclaimAllowed(work.power,work.intent)&&inputHostStartProtectionNow()<work.deadline;
        }
        if(win5PsReclaimWork.get()!=&work || !env.current() || !hardwareWriteAllowed() ||
           !duty::coldExecution::psColdTargetReclaimRequest(work.persona,psColdReclaimModelSupported(),
                                                             nativeForegroundIsExactWin5()) ||
           g_inputHostVirtualIntentWriters.load(std::memory_order_acquire))return false;
        const auto* live=env.record();
        if(!live || live->revision!=work.ledger.revision || live->machineBinding!=work.ledger.machineBinding ||
           live->obligations.size()!=1)return false;
        const auto& existing=live->obligations.front();
        return existing.targetMayExist && existing.paths.empty() && existing.acceptedPsPin &&
            duty::sameOrigin(existing.origin,group.origin) && duty::detail::samePin(*existing.acceptedPsPin,*group.acceptedPsPin) &&
            (!legacyRoute||(env.nativeDead(group.origin.parent)&&env.hostDead(group.origin.host))) &&
            env.writersQuiet() && env.current();
    };
    // Do not wait for a foreground transaction to finish indefinitely. No
    // InputHost lock is held during claim acquisition, PnP calls or scans.
    const auto lockCurrent=[&]{
        std::unique_lock<InputHostMutex> lock(g_inputHostMx,std::defer_lock);
        const auto now=inputHostStartProtectionNow();
        const auto waitUntil=(std::min)(now+50,work.deadline);
        while(inputHostStartProtectionNow()<waitUntil){
            if(g_exitRequested.load(std::memory_order_acquire))break;
            if(lock.try_lock()){
                if(!currentLocked())lock.unlock();
                break;
            }
            Sleep(1);
        }
        return lock;
    };
    const auto current=[&]{return lockCurrent().owns_lock();};
    if(!current())return;
    claim::ProductionPort claimPort;
    const auto lease=claim::Lease<claim::ProductionPort>::acquire(claimPort,group,current);
    if(!lease)return;
    const auto exclusive=[&]{return current() && lease->legacyPipeAbsent();};
    auto witness=duty::Session::openPsWitness(work.witnessPath,work.ledger.machineBinding);
    reclaim::ProductionPort pnp;
    const auto absent=[&]{return duty::pnpAbsence::verify(work.ids).absent();};
    reclaim::Result result;
    auto completion=reclaim::Completion::Unconfirmed;
    if(legacyRoute){
        if(!witness.ready()||!witness.historyBindingMatched()||!reclaim::noInstallWitness(witness.openedFrom(),witness.record()))return;
        auto fence=duty::Session::openPsLegacyFence(work.legacyFencePath,work.ledger.machineBinding);
        legacy::SystemLogPort history;
        legacy::FixedZoneUtc utc;
        const duty::psOwnerEvidence::Binding binding{work.ledger.revision,group.origin,*group.acceptedPsPin};
        const auto scope=duty::psOwnerEvidence::rootIdentity(binding.pin.sdkRootInstanceId);
        const auto owner=[&]{
            if(!duty::psOwnerEvidence::rootTransportMatches(binding,scope))return legacy::OwnerState::Unknown;
            return legacy::classifyOwnerObservation(binding,duty::psOwnerEvidence::observe(binding,&scope));
        };
        result=reclaim::runLegacyUninstall(pnp,history,utc,fence,work.ledger,group,work.boot,exclusive,owner);
        completion=reclaim::finishLegacyUninstall(result,fence,work.ledger,group,work.boot,exclusive,absent,[&]{
            const auto lock=lockCurrent();
            return lock.owns_lock()&&lease->legacyPipeAbsent()&&env.consumeOrigin(group.origin);
        });
    }else{
        const auto legacyFence=duty::load(work.legacyFencePath,work.ledger.machineBinding,duty::RecordRole::PsLegacyFence);
        if(!reclaim::legacyFenceAllowsSettlement(work.ledger,group,legacyFence.state,
                legacyFence.record?&*legacyFence.record:nullptr,work.boot))return;
        // Keep the quarantine fenced if the worker unwinds or the OS reply is
        // uncertain. Only a definite no-issue or two proved reads can release it.
        if(work.liveQuarantine)work.pnpMayHaveIssued.store(true,std::memory_order_release);
        result=reclaim::runWitnessedUninstall(pnp,witness,work.ledger,group,work.boot,exclusive);
        if(work.liveQuarantine&&!result.uninstall.issued&&result.outcome!=reclaim::Outcome::FenceCommitFailed)
            work.pnpMayHaveIssued.store(false,std::memory_order_release);
        completion=reclaim::finishWitnessedUninstall(result,exclusive,absent,[&]{
            const auto lock=lockCurrent();
            if(!lock.owns_lock()||!lease->legacyPipeAbsent())return false;
            if(result.retryFenceClear &&
               (!witness.setPsReclaimBoot(work.ledger,group,work.boot,false) || !currentLocked() || !lease->legacyPipeAbsent()))return false;
            if(!work.liveQuarantine)return env.consumeOrigin(group.origin);
            // The existing quarantine consumer still owns physical readback
            // and the canonical commit. This receipt grants neither new Start nor OFF.
            work.witnessedAbsent.store(true,std::memory_order_release);
            return true;
        });
        if(work.liveQuarantine)work.recheckAcceptedReceipt=reclaim::liveReceiptMayBeRechecked(result,completion);
    }
    try{appendNativeLifecycleLog("input-host-win5-ps-reclaim",{
        {"requestId",work.ticket},{"powerGeneration",work.power},{"ledgerRevision",work.ledger.revision},
        {"originKey",group.origin.transactionId},{"issued",result.uninstall.issued},
        {"accepted",result.uninstall.accepted},{"restartRequired",result.uninstall.restartRequired},
        {"win32Error",result.uninstall.win32},{"outcome",static_cast<int>(result.outcome)},
        {"completion",static_cast<int>(completion)},{"settled",!work.liveQuarantine&&reclaim::settled(completion)},
        {"sameNativeQuarantine",work.liveQuarantine},{"twoAbsenceReadsAccepted",work.witnessedAbsent.load(std::memory_order_acquire)},
        {"readOnlyRecheckAdmitted",work.recheckAcceptedReceipt},
        {"installProvenance",legacyRoute?"legacy-setupapi":"creation-witness"},
        {"fenceClearRetryAdmitted",result.retryFenceClear},
        {"gameInputVerified",false}});}catch(...){}
}

static bool submitWin5PsReclaim(std::shared_ptr<Win5PsReclaimWork> work) {
    auto context=std::make_unique<std::shared_ptr<Win5PsReclaimWork>>(work);
    const auto callback=[](PTP_CALLBACK_INSTANCE,void* argument){
        const std::unique_ptr<std::shared_ptr<Win5PsReclaimWork>> value(static_cast<std::shared_ptr<Win5PsReclaimWork>*>(argument));
        try{runWin5PsReclaim(**value);}catch(...){}
        (*value)->done.store(true,std::memory_order_release); // PnP/sidecar claims already released.
    };
    auto* raw=context.release();
    win5PsReclaimWork=work;
    if(!TrySubmitThreadpoolCallback(callback,raw,nullptr)){
        delete raw;
        if(work->liveQuarantine)work->done.store(true,std::memory_order_release);
        else win5PsReclaimWork.reset();
        return false;
    }
    return true;
}

static bool win5PsRuntimeAbsenceMaySettle(const ymcc::psEndpointOwnership::Retirement& debt) {
    const auto& work=win5PsReclaimWork;
    if(!work||!work->liveQuarantine||!samePsQuarantineTuple(work->ledger.obligations[work->groupIndex].origin,debt))return true;
    const bool done=work->done.load(std::memory_order_acquire);
    if(duty::psReclaimPnp::liveQuarantineMaySettle(done,work->pnpMayHaveIssued.load(std::memory_order_relaxed),
        work->witnessedAbsent.load(std::memory_order_relaxed)))return true;
    if(!done||!work->recheckAcceptedReceipt)return false;

    const auto power=currentPowerGeneration(),demand=g_inputHostRecoveryIntent.revision();
    const auto& original=work->ledger.obligations[work->groupIndex];
    const auto* ledger=state.session&&state.session->ready()?state.session->record():nullptr;
    const auto* group=ledger&&ledger->machineBinding==work->ledger.machineBinding?
        win5PsCurrentQuarantineGroup(*ledger):nullptr;
    const bool exact=group&&original.acceptedPsPin&&duty::sameOrigin(group->origin,original.origin)&&
        duty::detail::samePin(*group->acceptedPsPin,*original.acceptedPsPin);
    const bool complete=work->recheck.sample(power,demand,[&]{return exact&&win5PsLiveReclaimAllowed(power,demand);},[&]{
        // Only the witnessed root and child. NORMAL reads the present tree;
        // all results other than definite absence veto the fresh proof.
        for(const auto& id:work->ids){
            auto path=U2W(id);DEVINST node=0;
            if(path.empty()||CM_Locate_DevNodeW(&node,path.data(),CM_LOCATE_DEVNODE_NORMAL)!=CR_NO_SUCH_DEVNODE)return false;
        }
        return work->ids.size()==2;
    });
    if(complete){
        work->witnessedAbsent.store(true,std::memory_order_release);
        try{appendNativeLifecycleLog("input-host-win5-ps-reclaim-recheck",{
            {"powerGeneration",power},{"intentRevision",demand},{"hostEpoch",debt.owner.epoch},
            {"originKey",original.origin.transactionId},{"twoAbsenceReadsAccepted",true},{"hardwareWrites",false}});}catch(...){}
    }
    // The existing PS proof and visibility/durable commit still run on this owner.
    return complete;
}

static void offerWin5PsLiveQuarantineReclaim() {
    if(win5PsReclaimRunningLocked()||win5EliteReclaimRunningLocked()||!state.session||!state.session->ready())return;
    const auto power=currentPowerGeneration();
    const auto demand=g_inputHostRecoveryIntent.revision();
    if(!win5PsLiveReclaimAllowed(power,demand))return;
    const auto* live=state.session->record();
    if(!live||live->machineBinding.rfind("windows-machine-guid:",0)!=0)return;
    const auto* group=win5PsCurrentQuarantineGroup(*live);
    if(!group||!duty::psReclaimClaim::names(*group)||!physicalWritersQuiescent())return;
    if(win5PsReclaimWork&&win5PsReclaimWork->liveQuarantine&&
       duty::sameOrigin(win5PsReclaimWork->ledger.obligations[win5PsReclaimWork->groupIndex].origin,group->origin)&&
       ((win5PsReclaimWork->power==power&&win5PsReclaimWork->intent==demand)||
        win5PsReclaimWork->pnpMayHaveIssued.load(std::memory_order_acquire)))return;
    const auto dir=fspath::path(state.path).parent_path();
    const auto witnessPath=(dir/L"ps-install-witness.json").wstring();
    const auto fencePath=(dir/L"ps-legacy-reclaim-fence.json").wstring();
    const auto boot=bootModeStartupIdentity();
    const auto saved=duty::load(witnessPath,live->machineBinding,duty::RecordRole::PsWitness);
    const auto fence=duty::load(fencePath,live->machineBinding,duty::RecordRole::PsLegacyFence);
    if(duty::psReclaimPnp::selectRoute(*live,*group,saved,fence,boot)!=duty::psReclaimPnp::Route::Witness||
       !win5PsLiveReclaimAllowed(power,demand))return;
    auto ids=group->acceptedPsPin->hidInstanceIds;ids.push_back(group->acceptedPsPin->sdkRootInstanceId);
    constexpr std::uint64_t workerDeadlineMs=5000; // Limited admission, not a new Start budget.
    const auto index=static_cast<std::size_t>(group-live->obligations.data());
    (void)submitWin5PsReclaim(std::shared_ptr<Win5PsReclaimWork>(new Win5PsReclaimWork{
        0,power,demand,inputHostStartProtectionNow()+workerDeadlineMs,"dualsense-edge",boot,witnessPath,fencePath,
        *live,std::move(ids),duty::psReclaimPnp::Route::Witness,true,index}));
}

duty::coldExecution::ReclaimDispatch ColdEnvironment::dispatchWin5PsReclaim(const duty::Obligation& group,
                                                                              const std::vector<std::string>& ids) {
    using Dispatch=duty::coldExecution::ReclaimDispatch;
    if(!current() || !hardwareWriteAllowed() ||
       !duty::coldExecution::psColdTargetReclaimRequest(persona,psColdReclaimModelSupported(),
                                                         nativeForegroundIsExactWin5()) ||
       g_inputHostVirtualIntentWriters.load(std::memory_order_acquire) ||
       !g_inputHostSwitchRecoveryStartDeadline || !duty::psReclaimClaim::names(group))return Dispatch::NotAdmitted;
    if(win5PsReclaimRunningLocked())return Dispatch::Pending;
    if(win5PsReclaimWork && win5PsReclaimWork->ticket==ticket && win5PsReclaimWork->power==power)
        return Dispatch::Unconfirmed;
    const auto* live=record();
    if(!live || live->obligations.size()!=1 || !state.session->historyBindingMatched())return Dispatch::NotAdmitted;
    const auto path=(fspath::path(state.path).parent_path()/L"ps-install-witness.json").wstring();
    const auto saved=duty::load(path,live->machineBinding,duty::RecordRole::PsWitness);
    const auto fencePath=(fspath::path(state.path).parent_path()/L"ps-legacy-reclaim-fence.json").wstring();
    const auto fence=duty::load(fencePath,live->machineBinding,duty::RecordRole::PsLegacyFence);
    const auto boot=bootModeStartupIdentity();
    const auto route=duty::psReclaimPnp::selectRoute(*live,group,saved,fence,boot);
    if(route==duty::psReclaimPnp::Route::None || !current())return Dispatch::NotAdmitted;
    return submitWin5PsReclaim(std::shared_ptr<Win5PsReclaimWork>(new Win5PsReclaimWork{
        ticket,power,intent,g_inputHostSwitchRecoveryStartDeadline,persona,boot,path,fencePath,*live,ids,route}))
        ? Dispatch::Pending:Dispatch::Unconfirmed;
}
}
static bool inputHostColdSwitchMayRearmLocked(std::uint64_t ticket,std::uint64_t power,
                                              const std::string& persona);
// Historical HidHide state can prevent the input source needed by Elite from
// appearing. A same-machine record permits queuing the original Start owner
// before source admission. The lifecycle worker still owns every read and write.
static bool inputHostTargetReturnMayQueueColdStart() {
    std::unique_lock<InputHostMutex> host(g_inputHostMx,std::try_to_lock);
    if(!host.owns_lock() || g_inputHostStartBlocked ||
        g_inputHostSwitchExecutionReturnPending.load(std::memory_order_acquire) ||
        g_inputHostSwitchRecoveryPending.load(std::memory_order_acquire))return false;
    using namespace ymcc::inputHost::targetReturnRuntime;
    if(!state.coldHistoryPending)return false;
    const bool held=g_inputHostFaultHoldsStart.load(std::memory_order_acquire);
    if(held && !inputHostAttemptPersonaChanged())return false;
    const auto* record=state.session?state.session->record():nullptr;
    if(!record || !state.session->historyBindingMatched() || record->obligations.empty() ||
        record->machineBinding.rfind("windows-machine-guid:",0)!=0 ||
        !std::all_of(record->obligations.begin(),record->obligations.end(),
            [](const auto& item){return item.origin.cliWriterProtocol==1;}))return false;
    const auto request=g_virtualStartProtection.view(inputHostStartProtectionNow());
    if(!g_realStickTest.enabled || !g_realStickTest.virtualTargetEnabled ||
        g_inputHostVirtualIntentWriters.load(std::memory_order_acquire))return false;
    const auto persona=inputHostConfiguredPersona();
    if(!ymcc::controllerPersona::currentOutput(persona))return false;
    // Start allocates the first ticket and its original budget.
    if(!request.requestId && request.phase=="idle")
        return !held && g_startupInputState.load(std::memory_order_acquire)==ymcc::StartupInputState::Waiting;
    if(!request.requestId || !request.locked || request.phase!="pending" ||
        request.persona!=persona || !request.remainingMs)return false;
    // A pending continuation owns its three existing observations. Never turn
    // retained history into another Start cycle, ticket, fallback or deadline.
    if(held)return inputHostColdSwitchMayRearmLocked(request.requestId,currentPowerGeneration(),request.persona);
    const ColdEnvironment environment{request.requestId,currentPowerGeneration(),request.persona};
    return environment.current();
}

static ymcc::targetReturn::coldExecution::Result inputHostTargetReturnColdPassLocked(
        std::uint64_t ticket,std::uint64_t power,const std::string& persona,bool finalColdObservation=false) {
    using namespace ymcc::inputHost::targetReturnRuntime;
    using namespace ymcc::targetReturn::coldExecution;
    if(!g_inputHostMx.ownedByCurrentThread())return {ymcc::targetReturn::coldExecution::State::Deferred,Reason::ContextRetired};
    if(win5PsReclaimRunningLocked() || win5EliteReclaimRunningLocked())
        return {ymcc::targetReturn::coldExecution::State::Deferred,Reason::ContextRetired};
    // Loading history is read-only with respect to the device. A clean policy
    // return/idempotent Start needs no cold work and may have no active player
    // period. Require the original R3 period only when historical duties exist.
    if(!open())return {ymcc::targetReturn::coldExecution::State::Deferred,Reason::StoreUnavailable};
    if(inputHostNativeVisibilityHistoryPending()){
        std::lock_guard leaseLock(g_msiNativeForegroundMx);
        if(!inputHostNativeVisibilityColdReturnLocked("original-cold-return-continuation",false,true))
            return {ymcc::targetReturn::coldExecution::State::Deferred,Reason::VisibilityUnproven};
    }
    if(!state.coldHistoryPending){
        if(persona=="disabled")inputHostNativeVisibilityResumeStartupRefreshLocked(ticket);
        return {ymcc::targetReturn::coldExecution::State::Clean,Reason::Complete};
    }
    const auto clock=inputHostStartProtectionNow();
    const auto view=g_virtualStartProtection.view(clock);
    const auto oldDeadline=g_inputHostSwitchRecoveryStartDeadline;
    const auto oldRequest=g_inputHostSwitchRecoveryStartRequestId,oldPower=g_inputHostSwitchRecoveryStartPower;
    struct Restore {std::uint64_t deadline,request,power;~Restore(){g_inputHostSwitchRecoveryStartDeadline=deadline;
        g_inputHostSwitchRecoveryStartRequestId=request;g_inputHostSwitchRecoveryStartPower=power;}}
        restore{oldDeadline,oldRequest,oldPower};
    if(view.requestId!=ticket||!view.locked||view.persona!=persona||!view.remainingMs||
        view.remainingMs>(std::numeric_limits<std::uint64_t>::max)()-clock)
        return {ymcc::targetReturn::coldExecution::State::Deferred,Reason::ContextRetired};
    const auto original=clock+view.remainingMs;
    g_inputHostSwitchRecoveryStartDeadline=oldDeadline&&oldDeadline<original?oldDeadline:original;
    g_inputHostSwitchRecoveryStartRequestId=ticket;g_inputHostSwitchRecoveryStartPower=power;
    ColdEnvironment environment{ticket,power,persona};
    std::vector<std::string> diagnosticOwnedRoots;
    bool diagnosticRootsComplete=true;
    try{if(const auto* record=environment.record())for(const auto& group:record->obligations){
        const auto& root=group.origin.physicalRoot;
        if(!root.empty() && std::find(diagnosticOwnedRoots.begin(),diagnosticOwnedRoots.end(),root)==diagnosticOwnedRoots.end())
            if(diagnosticOwnedRoots.size()<16)diagnosticOwnedRoots.push_back(root);else diagnosticRootsComplete=false;
    }}catch(...){diagnosticRootsComplete=false;diagnosticOwnedRoots.clear();}
    // Do not re-enter any generic unhide/readback while our one helper is live.
    const int ownRefresh=environment.pollOwnColdRefresh();
    const bool physicalFallback=finalColdObservation && environment.physicalFallbackSelected();
    // Setup can publish the CLI after the first three cold ticks. Only
    // physical duties need it. Keep the original deadline and helper priority.
    const auto* history=environment.record();
    if(!ownRefresh && history && std::any_of(history->obligations.begin(),history->obligations.end(),
        [](const auto& group){return !group.paths.empty() && group.origin.cliWriterProtocol==1;}) &&
        inputHostTargetReturnCliInstalling())
        environment.preDispatchReadinessWait="hidhide-cli-installing";
    auto result=ownRefresh||environment.preDispatchReadinessWait?
        Result{ymcc::targetReturn::coldExecution::State::Deferred,
            ownRefresh==2?Reason::PathCommitFailed:Reason::ContextRetired}:run(environment,physicalFallback);
    if(physicalFallback && !ownRefresh && !environment.refreshWaiting)
        result=returnStartupPhysicalFallback(environment,std::move(result),environment.initialHistoricalTargetIds);
    // Waiting on the same helper is not another failed cold observation.
    if(environment.refreshWaiting || environment.preDispatchReadinessWait)result.reason=Reason::ContextRetired;
    const auto boundedPaths=[](const std::vector<std::string>& paths){
        json out=json::array();for(size_t i=0;i<paths.size() && i<16;++i)out.push_back(paths[i]);return out;
    };
    if(result.clean())state.coldHistoryPending=false;
    if(result.clean() || (environment.refreshAttempted && state.coldOffAbsentRootTicket==ticket)){
        state.coldOffAbsentRootTicket=0;
        state.coldOffAbsentRoot.clear();
    }
    const bool rootAbsentBeforeRefresh=!environment.offRootAbsentBeforeRefresh.empty();
    if(rootAbsentBeforeRefresh && !result.clean() && ticket!=state.coldOffForegroundSuccessor){
        state.coldOffAbsentRoot=std::move(environment.offRootAbsentBeforeRefresh);
        state.coldOffAbsentRootTicket=ticket;
    }
    const auto writerProof=[](bool observed,const duty::process::Probe& probe)->json {
        if(!observed)return {{"observed",false}};
        return {{"observed",true},{"state",duty::process::stateName(probe.state)},
            {"reason",duty::process::reasonName(probe.reason)},{"win32Error",probe.win32Error},
            {"directWin32Error",probe.directWin32Error},{"censusAttempts",probe.censusAttempts},
            {"censusBytes",probe.censusBytes},{"censusRows",probe.censusRows},{"censusNtStatus",probe.censusNtStatus}};
    };
    try{appendNativeLifecycleLog("input-host-cold-return",{
        {"lifecycleVersion",ymcc::VirtualStartProtection::lifecycleVersion},{"requestId",ticket},
        {"powerGeneration",power},{"persona",persona},{"stage",result.clean()?"execution-complete":"execution-deferred"},
        {"reason",reasonName(result.reason)},{"originKey",result.originKey},{"pathInstanceId",result.pathInstanceId},
        {"writerIdentityPolicy","VC-COLD-HOST-IDENTITY-20261026-R1"},
        {"nativeWriterProof",writerProof(environment.nativeWriterObserved,environment.nativeWriterProbe)},
        {"hostWriterProof",writerProof(environment.hostWriterObserved,environment.hostWriterProbe)},
        {"targetAbsenceObserved",environment.absenceObserved},
        {"targetAbsenceState",environment.absenceObserved?ymcc::targetReturn::pnpAbsence::stateName(environment.absenceResult.state):"unobserved"},
        {"targetAbsenceReason",environment.absenceObserved?ymcc::targetReturn::pnpAbsence::reasonName(environment.absenceResult.reason):"unobserved"},
        {"targetAbsenceFamilyMatchV1",environment.absenceObserved&&environment.absenceResult.familyMatch?
            json(environment.absenceResult.familyMatch):json(nullptr)},
        {"targetAbsenceScannedNodes",environment.absenceResult.scannedNodes},
        {"targetAbsenceWin32Error",environment.absenceResult.win32Error},
        {"targetAbsenceConfigurationReturn",environment.absenceResult.configurationReturn},
        {"targetAbsenceMatchedHistoricalInstance",environment.absenceResult.matchedHistoricalInstanceId},
        {"targetAbsenceFailedInstance",environment.absenceResult.failedInstanceId},
        {"targetAbsenceDeviceIdChars",environment.absenceResult.deviceIdChars},
        {"targetAbsenceDeviceIdHead",environment.absenceResult.deviceIdHead},
        {"targetAbsenceDeviceIdTail",environment.absenceResult.deviceIdTail},
        {"targetAbsenceHardwareIdsBytes",environment.absenceResult.hardwareIdsBytes},
        {"targetAbsenceHardwareIdsType",environment.absenceResult.hardwareIdsType},
        {"targetAbsenceHardwareIdsHead",environment.absenceResult.hardwareIdsHead},
        {"targetAbsenceHardwareIdsTail",environment.absenceResult.hardwareIdsTail},
        {"physicalPathAbsenceObserved",environment.physicalAbsenceObserved},
        {"physicalPathAbsenceState",environment.physicalAbsenceObserved?ymcc::targetReturn::pnpAbsence::stateName(environment.physicalAbsenceResult.state):"unobserved"},
        {"physicalPathAbsenceReason",environment.physicalAbsenceObserved?ymcc::targetReturn::pnpAbsence::reasonName(environment.physicalAbsenceResult.reason):"unobserved"},
        {"unhideAttempts",result.unhideAttempts},
        {"configurationObservation",{
            {"scope","last-existing-dev-list-read;not-new-export-query-or-external-delivery-proof"},
            {"observed",environment.visibilityObserved},
            {"readbackSucceeded",environment.lastVisibilityReadbackSucceeded},
            {"observedTick",environment.visibilityObservedTick},
            {"hiddenCount",environment.lastVisibilityReadbackSucceeded?json(environment.lastHiddenCount):json(nullptr)},
            {"hiddenPaths",environment.lastHiddenCaptured?boundedPaths(environment.lastHidden):json(nullptr)},
            {"hiddenPathsTruncated",environment.lastHiddenCount>16},
            {"ownedRootsBeforeReturn",boundedPaths(diagnosticOwnedRoots)},
            {"ownedRootsCaptureComplete",diagnosticRootsComplete},
            {"deviceRefreshAttemptedByColdPass",environment.refreshAttempted},
            {"startupRecordedPathProof",environment.startupRecordedPathProof},
            {"startupPreDispatchReadiness",environment.preDispatchReadinessWait?json(environment.preDispatchReadinessWait):json(nullptr)},
            {"sameRefreshHelperPending",environment.refreshWaiting&&environment.refreshAttempted&&!rootAbsentBeforeRefresh},
            {"ownedRootAbsentBeforeRefresh",rootAbsentBeforeRefresh},{"externalControllerReopened",nullptr}}},
        {"settledPaths",result.settledPaths},{"settledOrigins",result.settledOrigins},
        {"originsRemaining",state.session&&state.session->record()?state.session->record()->obligations.size():0},
        {"gameInputVerified",false},{"fallbackAttempt",false},{"deadlineRenewed",false}});}catch(...){}
    // Old history must return before native foreground can borrow the source.
    // Replay the existing UI intent only on the clean edge and still-current
    // original OFF. This queues existing work; no new owner/timer/device IO.
    if(result.clean() && persona=="disabled"){
        if(environment.current())msiNativeForegroundUiEvent(true);
        inputHostNativeVisibilityResumeStartupRefreshLocked(ticket);
    }
    return result;
}
static bool inputHostLegacyAllyConfirmLocked(const ymcc::nativeRefreshWriter::Visibility&,bool* observedClear=nullptr);
#include "native_visibility_cold_runtime.h"

static void inputHostNativeVisibilityResumeStartupRefreshLocked(uint64_t ticket){
    if(!ymcc::inputHost::nativeVisibilityReturn::startupRefreshDeferred)return;
    std::lock_guard lease(g_msiNativeForegroundMx);
    (void)inputHostNativeVisibilityColdReturnLocked("startup-target-return-settled",false,true,ticket);
}

// Bootstrap loads provenance before the input BUS can attempt a target. It
// enqueues only; the existing lifecycle worker owns any later device operation.
static void inputHostTargetReturnQueueColdStartup() {
    using namespace ymcc::inputHost::targetReturnRuntime;
    std::lock_guard<InputHostMutex> lock(g_inputHostMx);
    (void)open();
    // The early OFF hint can be absent (old/default config), or run before
    // machine admission. The authoritative OFF load gets one local record
    // check on the existing worker even when the Hosted ledger is empty.
    if(g_inputHostBootConfigRetry || state.coldHistoryPending || nativeForegroundProfile()==ymcc::nativeForeground::Profile::Gpd ||
       (!nativeAllyXVisibilityProfile().empty() && inputHostConfiguredPersona()=="disabled"))
        inputHostQueueLifecycleWork("startup-owned-return");
}
