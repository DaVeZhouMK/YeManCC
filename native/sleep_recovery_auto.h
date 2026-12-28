#pragma once
#include "sleep_fact_log_record.h"
#include "sleep_steam_settle.h"
#include "sleep_steam_command_attempt.h"
#include "sleep_wake_admission.h"
#include <functional>
// Steam-only event-driven automatic owner. No InputHost/fan gates or actions.
// Protected UI is positively observed before spending a RETURN; no focus override.
// Only an explicit deduplicated wake arms it; bounded waits reuse sgWorkLoop.
namespace SleepRecoveryAuto {
using namespace ymcc::sleeprecovery;
struct State {
    unsigned long long generation=0,configEpoch=0,seenGeneration=0,seenBeforeAdmission=0;
    ULONGLONG armed=0,due=0,stageSince=0,wakeCandidateAt=0,submitRetryAt=0;
    std::optional<ULONGLONG> classicReceiptTick;
    std::uint64_t queuedInitialInspection=0;
    ymcc::sleeppower::WakeContinuation wakeContinuation;
    std::string phase="idle",reason;
    json before,last,receipt,steamStatus,inputStatus,wakeAdmission,wakeReadiness,associationHistory,secondaryRejection,timeline=json::array();
    bool listAttempted=false,inputAttempted=false;unsigned inputDispatches=0;json preflightRejections=json::array();
    // Pacing only. The original route never reserves or refunds our list slot.
    DWORD contactPeerApp=0,contactPeerPid=0;
    ULONGLONG contactPeerBirth=0;
    std::optional<ULONGLONG> contactPeerWait,contactPeerComplete;
    bool commandInFlight=false;
    bool observeOnlyAfterActionBoundary=false;
    json commandWait;
    ymcc::sleepsteam::SettleWindow settling;
    unsigned postReturnForegroundSamples=0,initialWindowReadbackSamples=0;bool postReturnForegroundWait=false,postReturnDelayedWindowObserved=false,initialWindowReadbackWait=false;
    json postReturnObservationSummary() const {return {{"foregroundDeferredSamples",postReturnForegroundSamples},
        {"waitingOriginalForeground",postReturnForegroundWait},{"delayedOriginalWindowObserved",postReturnDelayedWindowObserved},
        {"waitingInitialOriginalWindow",initialWindowReadbackWait},{"initialWindowReadbackSamples",initialWindowReadbackSamples},{"returnReplayAllowed",false},
        {"gameInputVerified",false},{"continueButtonVerified",false}};}
};
static std::mutex& mx=ymcc::sleeppower::nativeWakeFacts.mutex;
static std::mutex reportMx;
static std::timed_mutex setMx;
static State state;
// The normal Steam overview receiver coalesces two automatic reads for 5s.
// Record only a timing hint for the captured shortcut, never a command/proof.
// No worker waits for another worker, and no IO is done under the wake lock.
static void noteContactPeer(unsigned long long gen,unsigned long long epoch,DWORD appid,
    DWORD pid,ULONGLONG birth,const SleepSteamRecovery::Session& client,bool completed) {
    if(!g_sleepRecoveryAutoPending.load()||!appid||!pid||!birth||!client.account||!client.pid||!client.created)return;
    const auto capture=SleepSteamRecovery::capturedFor(gen);
    if(!capture.request||capture.configEpoch!=epoch||capture.game.pid!=pid||capture.game.created!=birth||
       capture.client.pid!=client.pid||capture.client.created!=client.created||
       capture.client.account!=client.account||capture.client.root!=client.root)return;
    std::lock_guard<std::mutex> lock(mx);
    if(!g_sleepRecoveryAutoPending.load()||state.generation!=gen||state.configEpoch!=epoch||
       state.listAttempted||state.observeOnlyAfterActionBoundary||state.contactPeerComplete)return;
    if(state.contactPeerApp&&state.contactPeerApp!=appid)return;
    state.contactPeerApp=appid;state.contactPeerPid=pid;state.contactPeerBirth=birth;
    if(completed)state.contactPeerComplete=GetTickCount64();
}
// A real intervening QAM/Home overview also starts Steam's 5s window.
// Never wait behind wake work on the key path, arm a new peer, or renew
// the wake budget. The original loss notification remains one-shot.
static void noteManualContact(unsigned long long gen,unsigned long long epoch,DWORD appid,DWORD pid,ULONGLONG birth) {
    if(!g_sleepRecoveryAutoPending.load()||!appid||!pid||!birth)return;
    std::unique_lock<std::mutex> lock(mx,std::try_to_lock);
    if(!lock.owns_lock()||!g_sleepRecoveryAutoPending.load()||state.generation!=gen||state.configEpoch!=epoch||
       state.listAttempted||state.observeOnlyAfterActionBoundary||state.commandInFlight||
       state.contactPeerApp!=appid||state.contactPeerPid!=pid||state.contactPeerBirth!=birth)return;
    const auto now=GetTickCount64();
    if(now>=state.armed&&now-state.armed<ymcc::sleepsteam::kWakeFinalizeMinimumMs)
        state.contactPeerComplete=now;
}
// Only a newly observed, still stopped original can wait. If the independent
// loss notification never comes, use our own slot after at most three existing
// polls. A real completed overview starts the JS 5s coalescing window instead.
// Do not hold an already Running card missing only its list entry, or the last
// opportunity in the original wake budget. Never change the inspection cadence.
static const char* contactPacingLocked(unsigned long long gen,unsigned long long epoch,const json& report) {
    if(!state.contactPeerApp||state.generation!=gen||state.configEpoch!=epoch||state.listAttempted)return nullptr;
    const auto& game=report.at("game");
    if(number(game,"pid")!=state.contactPeerPid||text(game,"created")!=std::to_string(state.contactPeerBirth)||
       number(report.at("tracker"),"appid")!=state.contactPeerApp)return nullptr;
    const auto now=GetTickCount64();
    if(now<state.armed)return nullptr;
    const auto elapsed=now-state.armed;
    if(elapsed>=ymcc::sleepsteam::kWakeFinalizeMinimumMs)return nullptr;
    const bool completed=state.contactPeerComplete.has_value();
    if(!completed&&!state.contactPeerWait)state.contactPeerWait=now;
    const auto start=completed?*state.contactPeerComplete:*state.contactPeerWait;
    const auto hold=completed?5000ULL:3*ymcc::sleepsteam::kWakePollMs;
    if(now<start||now-start>=hold||hold-(now-start)>ymcc::sleepsteam::kWakeFinalizeMinimumMs-elapsed)return nullptr;
    return completed?"overview-coalescing-window":"await-running-loss";
}
static std::uint64_t statusRevision=0; // guarded by mx; shared by reads, save receipts and pushes
static std::uint64_t nextInitialInspection=0; // guarded by mx; not reset with an episode
static ymcc::sleeppower::WakeProjection sharedWakeFactsLocked(){
    const auto generation=currentPowerGeneration(),epoch=g_sleepRecoveryAutoConfigEpoch.load();
    const auto original=SleepSteamRecovery::capturedFor(generation);
    auto projection=ymcc::sleeppower::nativeWakeFacts.snapshotForLocked(generation,epoch,original.powerBoundaryFileTime,original.boundaryGeneration);
    // A qualifying 506 is journaled before diagnostic IO and Native publication.
    // It may veto an older proof now, but cannot create a source or a new Ready.
    const auto veto=sgLatestKernelCancellationReadyVetoEntryFileTime();
    const auto supersedes=[veto](std::uint64_t at){return at&&at<=veto;};
    if(veto>projection.kernelSleepEntry.eventFileTime&&
       (supersedes(projection.kernelWake.eventFileTime)||supersedes(projection.completedResume.eventFileTime)||
        supersedes(projection.interactiveResume.eventFileTime))){
        projection.kernelSleepEntry={{0,0,veto},epoch};
    }
    return projection;
}
static bool followsWakeBoundary(unsigned long long observed,unsigned long long gen,unsigned long long boundaryGeneration) {
    return ymcc::sleeppower::followsWakeBoundary(observed,gen,boundaryGeneration);
}
// Diagnostic output only: tags name evaluated branches, never unvisited subconditions.
// Optional callers retain the same guards, short circuit order, clocks and result.
struct WakeOperationObservation {
    const char* rejectedGuard=nullptr;
    unsigned long long generation=0,configEpoch=0;
    ULONGLONG proofNowFileTime=0,interactiveFileTime=0,exitFileTime=0,proofLimitMs=0;
    ULONGLONG nowTick=0,armedTick=0,kernelEventFileTime=0,kernelProofNowFileTime=0;
    int sharedPhase=0;
    bool interactiveProofEvaluated=false,kernelProofEvaluated=false,sharedPhaseEvaluated=false;
};
static bool completedInteractiveResumeLocked(unsigned long long gen,unsigned long long epoch,ULONGLONG boundary,unsigned long long boundaryGeneration,WakeOperationObservation* observation=nullptr,ymcc::sleeppower::CompletedWakeResult* verdict=nullptr) {
    const auto native=sharedWakeFactsLocked();
    const auto& kernelSleepEntry=native.kernelSleepEntry;
    const auto& interactiveResume=native.interactiveResume;
    const auto& completedResume=native.completedResume;
    const auto& readyCommit=native.readyCommit;

    if(observation){observation->generation=gen;observation->configEpoch=epoch;observation->rejectedGuard="interactive-identity-ready-or-retry";}
    const auto utc=sgNowFileTime();
    const ymcc::sleeppower::CompletedWake joinedNative{gen,epoch,boundary,boundaryGeneration,
        readyCommit.generation,readyCommit.configEpoch,readyCommit.boundaryFileTime,
        interactiveResume.generation,interactiveResume.configEpoch,interactiveResume.boundaryFileTime,interactiveResume.eventFileTime,
        completedResume.generation,completedResume.configEpoch,completedResume.boundaryFileTime,completedResume.eventFileTime,
        kernelSleepEntry.configEpoch==epoch?kernelSleepEntry.eventFileTime:0,utc,ymcc::sleepsteam::kWakeObserveLimitMs,completedResume.eventId,
        sleepSteamRecoveryAllows(gen,epoch),sgSleepRetryActive(),g_powerLifecycle.load()==PowerLifecycle::Ready,
        interactiveResume.receiptTick,GetTickCount64()};
    const auto result=ymcc::sleeppower::completedWake(joinedNative);
    if(verdict)*verdict=result;
    if(observation&&result!=ymcc::sleeppower::CompletedWakeResult::Context){
        observation->interactiveProofEvaluated=true;observation->proofNowFileTime=utc;
        observation->interactiveFileTime=joinedNative.interactiveAt;observation->exitFileTime=joinedNative.completedAt;
        observation->proofLimitMs=joinedNative.limitMs;
        observation->rejectedGuard=(result==ymcc::sleeppower::CompletedWakeResult::Window||result==ymcc::sleeppower::CompletedWakeResult::Expired)?"interactive-proof-window":
            result==ymcc::sleeppower::CompletedWakeResult::Kind?"completed-exit-kind-or-window":
            result==ymcc::sleeppower::CompletedWakeResult::Gap?"interactive-exit-gap":nullptr;
    }
    return result==ymcc::sleeppower::CompletedWakeResult::Allowed;
}
static void recordInteractiveResume(unsigned long long gen,int code,ULONGLONG receiptTick) {
    // Native ordered PBT producer owns recording. This consumer only receives
    // its existing notification; it never grants another sleep interpretation.
    (void)gen;(void)code;(void)receiptTick;
}
static void recordCompletedResume(unsigned long long gen,int eventId,int reason,int targetState,ULONGLONG at) {
    (void)gen;(void)eventId;(void)reason;(void)targetState;(void)at;
}
static bool proofSupersededLocked() {
    const auto native=sharedWakeFactsLocked();
    const auto& kernelSleepEntry=native.kernelSleepEntry;
    const auto& completedResume=native.completedResume;

    if(state.wakeAdmission.value("source",std::string{})=="pbt-resume-suspend-s3"){
        // PBT has no kernel exit to compare. A later entry can already be
        // journaled while the public lifecycle still says Ready.
        std::uint64_t pbt=0;
        const auto receipt=state.wakeAdmission.find("pbtObservedFileTime");
        if(receipt==state.wakeAdmission.end()||!receipt->is_string()||
           !ymcc::sleepsteam::unsignedDecimal(receipt->get<std::string>(),pbt)||!pbt)return true;
        if(state.classicReceiptTick){
            const auto now=GetTickCount64(),utc=sgNowFileTime();
            if(now<*state.classicReceiptTick||now-*state.classicReceiptTick>=ymcc::sleepsteam::kWakeObserveLimitMs||
               utc<pbt||utc-pbt>=ymcc::sleepsteam::kWakeObserveLimitMs*10000ULL)return true;
        }
        return sgLatestKernelCancellationReadyVetoEntryFileTime()>=pbt||
            (kernelSleepEntry.configEpoch==state.configEpoch&&kernelSleepEntry.eventFileTime>=pbt);
    }
    const auto event=state.wakeAdmission.value("eventFileTime",json());std::uint64_t at=0;
    const bool timed=event.is_string()&&ymcc::sleepsteam::unsignedDecimal(event.get<std::string>(),at);
    if(timed&&flag(state.wakeAdmission,"interactiveWakeConfirmed")&&
        state.wakeAdmission.value("source",std::string{})=="interactive-resume-committed-ready"){
        std::uint64_t completed=0,boundary=0;
        const auto end=state.wakeAdmission.value("completedEventFileTime",json()),begin=state.wakeAdmission.value("boundaryFileTime",json());
        // Only the original admitted completion and its current native tuple
        // can close an entry. JSON, a fresh unrelated exit or Ready alone cannot.
        if(end.is_string()&&begin.is_string()&&ymcc::sleepsteam::unsignedDecimal(end.get<std::string>(),completed)&&
            ymcc::sleepsteam::unsignedDecimal(begin.get<std::string>(),boundary)&&completed>at&&
            completedResume.eventFileTime==completed&&completedResume.configEpoch==state.configEpoch&&
            completedResume.boundaryFileTime==boundary&&
            followsWakeBoundary(completedResume.generation,state.generation,number(state.wakeAdmission,"boundaryGeneration"))&&
            (completedResume.eventId==507||completedResume.eventId==107))at=completed;
    }
    return (flag(state.wakeAdmission,"kernelWakeConfirmed")||flag(state.wakeAdmission,"interactiveWakeConfirmed"))&&timed&&
        kernelSleepEntry.configEpoch==state.configEpoch&&kernelSleepEntry.eventFileTime&&at<=kernelSleepEntry.eventFileTime;
}

// Shared Resuming is NOT OS sleep. ROG can receive a valid final exit after
// the PBT Ready commit and be left Resuming by a duplicate shared wake. Steam
// owns no hardware writes and must not reopen that shared transaction. Allow
// its existing bounded operation only under its EXACT already-admitted final
// Kernel witness; no raw/PBT/intermediate/old proof grants this alternative.
static bool wakeOperationAllowedLocked(unsigned long long gen,unsigned long long epoch,WakeOperationObservation* observation=nullptr) {
    const auto native=sharedWakeFactsLocked();
    const auto& kernelWake=native.kernelWake;

    if(observation){*observation=WakeOperationObservation{};observation->generation=gen;observation->configEpoch=epoch;
        observation->rejectedGuard="wake-classification-consumer-or-retry";}
    if(!sharedSleepWakeClassified(gen)||!sleepSteamRecoveryAllows(gen,epoch)||sgSleepRetryActive())return false;
    // A successor proof never extends the retired proof's original UTC limit.
    if(state.wakeContinuation.retiredEvent()&&!state.wakeContinuation.operationCurrent(sgNowFileTime()))return false;
    if(state.wakeAdmission.is_object()&&state.wakeAdmission.value("source",std::string())=="interactive-resume-committed-ready"){
        std::uint64_t boundary=0;const auto value=state.wakeAdmission.value("boundaryFileTime",json());
        if(observation)observation->rejectedGuard="interactive-admission-identity-or-boundary";
        if(state.generation!=gen||state.configEpoch!=epoch||proofSupersededLocked()||!value.is_string()||
            !ymcc::sleepsteam::unsignedDecimal(value.get<std::string>(),boundary)||
            !completedInteractiveResumeLocked(gen,epoch,boundary,number(state.wakeAdmission,"boundaryGeneration"),observation))return false;
    }
    const auto phase=g_powerLifecycle.load();
    if(observation){observation->sharedPhaseEvaluated=true;observation->sharedPhase=static_cast<int>(phase);}
    if(phase==PowerLifecycle::Ready){
        // An original 506 can reach the public owner before the window leaves Ready.
        if(state.generation==gen&&state.configEpoch==epoch&&state.wakeAdmission.is_object()){
            const bool classic=state.wakeAdmission.value("source",std::string{})=="pbt-resume-suspend-s3";
            if((classic||flag(state.wakeAdmission,"kernelWakeConfirmed"))&&proofSupersededLocked()){
                if(observation)observation->rejectedGuard=classic?"ready-classic-proof-superseded":"ready-kernel-proof-superseded";
                return false;
            }
        }
        if(observation)observation->rejectedGuard=nullptr;
        return true;
    }
    if(observation)observation->rejectedGuard="resuming-admission-or-superseded";
    if(phase!=PowerLifecycle::Resuming||!g_sleepRecoveryAutoPending.load()||state.generation!=gen||state.configEpoch!=epoch||
        !flag(state.wakeAdmission,"kernelWakeConfirmed")||!flag(state.wakeAdmission,"proofFresh")||
        state.wakeAdmission.value("status",std::string())!="admitted"||proofSupersededLocked())return false;
    const auto source=state.wakeAdmission.value("source",std::string());
    if(observation)observation->rejectedGuard="kernel-source";
    if(source!="kernel-power-507-reason-1"&&source!="kernel-power-107-target-5")return false;
    std::uint64_t event=0,boundary=0;const auto at=state.wakeAdmission.value("eventFileTime",json()),sleep=state.wakeAdmission.value("boundaryFileTime",json());
    if(observation)observation->rejectedGuard="kernel-admission-boundary";
    if(!at.is_string()||!sleep.is_string()||!ymcc::sleepsteam::unsignedDecimal(at.get<std::string>(),event)||
        !ymcc::sleepsteam::unsignedDecimal(sleep.get<std::string>(),boundary)||!boundary||event<=boundary)return false;
    // Keep the native witness in the join, not only exported admission JSON.
    if(observation)observation->rejectedGuard="kernel-native-witness";
    const bool buttonSource=source=="kernel-power-507-reason-1";
    if(kernelWake.configEpoch!=epoch||kernelWake.eventFileTime!=event||!kernelWake.uiWakeRequested||kernelWake.requestGeneration!=gen||
        kernelWake.generation!=number(state.wakeAdmission,"proofObservedGeneration")||
        (kernelWake.boundaryFileTime&&kernelWake.boundaryFileTime!=boundary)||
        kernelWake.eventForAdmission(gen,buttonSource)!=(buttonSource?507:107))return false;
    const auto now=GetTickCount64(),utc=sgNowFileTime();
    if(observation){observation->kernelProofEvaluated=true;observation->nowTick=now;observation->armedTick=state.armed;
        observation->kernelProofNowFileTime=utc;observation->kernelEventFileTime=event;observation->proofLimitMs=ymcc::sleepsteam::kWakeObserveLimitMs;}
    const bool allowed=now>=state.armed&&now-state.armed<ymcc::sleepsteam::kWakeObserveLimitMs&&event<=utc&&
        utc-event<=ymcc::sleepsteam::kWakeObserveLimitMs*10000ULL;
    if(observation)observation->rejectedGuard=allowed?nullptr:"kernel-operation-or-proof-window";
    return allowed;
}
static bool wakeOperationAllows(unsigned long long gen,unsigned long long epoch) {
    std::lock_guard<std::mutex> lock(mx);return wakeOperationAllowedLocked(gen,epoch);
}
static json wakeReadinessLocked(unsigned long long gen,unsigned long long epoch) {
    WakeOperationObservation observation;
    const auto phase=g_powerLifecycle.load();const bool allowed=wakeOperationAllowedLocked(gen,epoch,&observation),sharedReady=phase==PowerLifecycle::Ready;
    return {{"operationAllowed",allowed},{"rejectedGuard",observation.rejectedGuard?json(observation.rejectedGuard):json()},
        {"consumerObservation",{{"diagnosticOnly",true},{"authority",false},
            {"generation",observation.generation},{"configEpoch",observation.configEpoch},
            {"sharedPhaseEvaluated",observation.sharedPhaseEvaluated},
            {"sharedPhase",observation.sharedPhaseEvaluated?json(observation.sharedPhase):json()},
            {"interactiveProofEvaluated",observation.interactiveProofEvaluated},{"kernelProofEvaluated",observation.kernelProofEvaluated},
            {"proofNowFileTime",observation.interactiveProofEvaluated?json(std::to_string(observation.proofNowFileTime)):observation.kernelProofEvaluated?json(std::to_string(observation.kernelProofNowFileTime)):json()},
            {"kernelProofNowFileTime",observation.kernelProofEvaluated?json(std::to_string(observation.kernelProofNowFileTime)):json()},
            {"interactiveFileTime",observation.interactiveProofEvaluated?json(std::to_string(observation.interactiveFileTime)):json()},
            {"exitFileTime",observation.interactiveProofEvaluated?json(std::to_string(observation.exitFileTime)):json()},
            {"kernelEventFileTime",observation.kernelProofEvaluated?json(std::to_string(observation.kernelEventFileTime)):json()},
            {"nowTick",observation.kernelProofEvaluated?json(observation.nowTick):json()},
            {"armedTick",observation.kernelProofEvaluated?json(observation.armedTick):json()},
            {"proofLimitMs",observation.interactiveProofEvaluated||observation.kernelProofEvaluated?json(observation.proofLimitMs):json()}}},
        {"basis",allowed?sharedReady?"shared-ready":"bound-final-kernel-wake-during-resuming":"waiting-valid-steam-wake"},
        {"sharedPowerLifecycle",sharedReady?"ready":phase==PowerLifecycle::Resuming?"resuming":phase==PowerLifecycle::Suspending?"suspending":"suspended"},
        {"sharedReady",sharedReady},{"finalKernelWakeAdmitted",flag(state.wakeAdmission,"kernelWakeConfirmed")},
        {"generation",gen},{"configEpoch",epoch},{"sharedStateModified",false},{"inputDeviceGateUsed",false},
        {"gameInputVerified",false},{"continueButtonVerified",false}};
}
static unsigned pidWindowAttempts(const json& receipt){
    if(!receipt.is_object())return 0;
    const auto input=receipt.value("inputResume",json::object());return input.is_object()&&flag(input.value("pidWindowActivation",json::object()),"attempted")?1:0;
}
static std::wstring reportPath(){return SG_DIR+L"\\wake-recovery-last.json";}
static json get(const std::function<bool()>& current = {}) {
    const auto expired = [] { return json{{"ok", false}, {"reason", "sleep-recovery-status-power-expired"}}; };
    if (current && !current()) return expired();
    std::lock_guard<std::mutex> lock(mx);
    if (current && !current()) return expired();
    const bool enabled=g_sleepRecoveryAutoEnabled.load(std::memory_order_acquire);
    // Preference revocation precedes task cleanup; a new snapshot can see both.
    const bool taskCurrent=enabled&&state.configEpoch!=0&&
        state.configEpoch==g_sleepRecoveryAutoConfigEpoch.load(std::memory_order_acquire);
    return {{"ok",true},{"statusRevision",++statusRevision},{"enabled",enabled},{"phase",taskCurrent?state.phase:enabled?"idle":"off"},
        {"generation",taskCurrent?state.generation:0ULL},{"reason",taskCurrent?state.reason:""},
        {"commandInFlight",taskCurrent&&state.commandInFlight},{"commandWait",taskCurrent?state.commandWait:json()},
        {"wakeAdmission",taskCurrent?state.wakeAdmission:json()},{"wakeReadiness",taskCurrent?state.wakeReadiness:json()},
        {"scope","steam"},{"steamRecovery",taskCurrent?state.steamStatus:json()},{"steamInputRecovery",taskCurrent?state.inputStatus:json()},
        {"healthVerified",false},{"logPath",W2U(reportPath())}};
}
static std::wstring exportCurrentSnapshot() {
    json evidence;
    bool taskCurrent=false;
    const auto& writer=ymcc::sleepfactlog::writerIdentity();
    const auto& writerBirth=ymcc::sleepfactlog::writerCreation100nsJson();
    {
        std::lock_guard<std::mutex> lock(mx);
        const bool pending=g_sleepRecoveryAutoPending.load();
        const auto powerGeneration=currentPowerGeneration();
        const auto configEpoch=g_sleepRecoveryAutoConfigEpoch.load(std::memory_order_acquire);
        const bool hasTask=pending||(state.generation!=0&&state.phase!="idle"&&state.phase!="off");
        taskCurrent=hasTask&&state.generation==powerGeneration&&state.configEpoch==configEpoch&&
            sleepSteamRecoveryAllows(state.generation,state.configEpoch);
        const bool active=pending&&taskCurrent;
        evidence={{"schema",4},{"implementation","steam-wake-round50-native-record-diagnostic"},{"scope","steam"},
            {"automatic",true},{"exportOnly",true},{"readOnly",true},{"repairTriggered",false},
            {"writerPid",writer.pid},{"writerProcessCreation100ns",writerBirth},
            {"generation",state.generation},{"currentPowerGeneration",powerGeneration},{"configEpoch",state.configEpoch},{"currentConfigEpoch",configEpoch},
            {"enabled",g_sleepRecoveryAutoEnabled.load()},{"pending",pending},{"active",active},
            {"reportState",active?"pending":hasTask&&!taskCurrent?"superseded":state.phase=="wake-proof-wait"?"waiting-confirmed-wake":(state.phase=="recorded"||state.phase=="blocked")?"terminal":"idle"},
            {"phase",state.phase},{"reason",state.reason},{"wakeAdmission",state.wakeAdmission},{"wakeReadiness",state.wakeReadiness},{"associationHistory",state.associationHistory},{"elapsedMs",state.armed&&GetTickCount64()>=state.armed?GetTickCount64()-state.armed:0},
            {"before",state.before},{"after",state.last},{"receipt",state.receipt},{"secondaryRejection",state.secondaryRejection},{"preflightRejections",state.preflightRejections},{"observations",state.timeline},
            {"steamRecovery",state.steamStatus},{"steamInputRecovery",state.inputStatus},
            {"attempts",{{"list",state.listAttempted?1:0},{"input",state.inputAttempted?1:0},{"inputDispatches",state.inputDispatches},{"pidWindow",pidWindowAttempts(state.receipt)}}},
            {"settling",state.settling.summary()},{"postReturnObservation",state.postReturnObservationSummary()},{"recordEpoch",sgNowEpoch()},{"healthVerified",false},
            {"gameInput","not-tested"},{"uploaded",false}};
    }
    for(const auto key:{"before","after"})if(evidence[key].is_object()){
        evidence[key]["inspectionToken"]=nullptr;evidence[key]["repairTicketReusable"]=false;
    }
    std::lock_guard<std::mutex> io(reportMx);
    std::error_code ec;const auto size=fspath::file_size(fspath::path(reportPath()),ec);
    json previous;
    if(!ec&&size<=512*1024){std::ifstream f{fspath::path(reportPath()),std::ios::binary};if(f)previous=json::parse(f,nullptr,false);}
    if(previous.is_object()){
        const auto previousPid=previous.value("writerPid",json());
        const auto previousBirth=previous.value("writerProcessCreation100ns",json());
        // Generation and configuration counters alone cannot bind a persisted report across process restarts.
        const bool sameWriter=writer.pid!=0&&!writerBirth.is_null()&&previousPid.is_number_integer()&&
            previousPid==writer.pid&&previousBirth==writerBirth;
        evidence["lastCompletedReport"]={{"available",true},{"generation",previous.value("generation",json())},
            {"writerPid",previousPid},{"writerProcessCreation100ns",previousBirth},
            {"phase",previous.value("phase",json())},{"reason",previous.value("reason",json())},{"recordEpoch",previous.value("recordEpoch",json())},
            {"sameGenerationAsCurrent",taskCurrent&&sameWriter&&number(previous,"generation")==number(evidence,"generation")&&previous.value("configEpoch",json())==evidence["configEpoch"]}};
    }
    else evidence["lastCompletedReport"]={{"available",false}};
    auto bytes=evidence.dump(2,' ',false,json::error_handler_t::replace);
    if(bytes.size()>512*1024){evidence.erase("observations");evidence.erase("before");evidence["truncated"]=true;bytes=evidence.dump(2,' ',false,json::error_handler_t::replace);}
    if(bytes.size()>512*1024)return {};
    const auto path=SG_DIR+L"\\wake-recovery-current.json";
    return sgEnsureMarkerDir(SG_DIR)&&sgWriteFileAtomic(path,bytes)?path:std::wstring();
}
static void notify(const std::function<void(const std::function<void()>&)>& withOwner = nullptr) {
    if(!withOwner){sgNotifyWork();postSleepRecoveryAutoStatus();return;}
    withOwner([]{});sgNotifyWork();withOwner(postSleepRecoveryAutoStatus);
}
static bool currentLocked(unsigned long long gen,unsigned long long epoch,const char* phase) {
    return sleepSteamRecoveryAllows(gen,epoch)&&state.generation==gen&&state.configEpoch==epoch&&state.phase==phase&&!proofSupersededLocked()&&wakeOperationAllowedLocked(gen,epoch)&&GetTickCount64()>=state.armed&&GetTickCount64()-state.armed<ymcc::sleepsteam::kWakeObserveLimitMs;
}
static bool current(unsigned long long gen,unsigned long long epoch,const char* phase) {
    std::lock_guard<std::mutex> lock(mx);
    return currentLocked(gen,epoch,phase);
}
static bool terminalInteractiveReadCurrentLocked(unsigned long long gen,unsigned long long epoch) {
    const auto now=GetTickCount64();
    if(!g_sleepRecoveryAutoPending.load()||state.generation!=gen||state.configEpoch!=epoch||
       !sharedSleepWakeClassified(gen)||state.wakeContinuation.retiredEvent()||
       now<state.armed||now-state.armed<ymcc::sleepsteam::kWakeFinalizeMinimumMs||
       now-state.armed>=ymcc::sleepsteam::kWakeObserveLimitMs||
       !state.wakeAdmission.is_object()||state.wakeAdmission.value("source",std::string{})!="interactive-resume-committed-ready")return false;
    const auto boundary=text(state.wakeAdmission,"boundaryFileTime");std::uint64_t at=0;
    if(!ymcc::sleepsteam::unsignedDecimal(boundary,at))return false;
    WakeOperationObservation observed;
    ymcc::sleeppower::CompletedWakeResult verdict;
    completedInteractiveResumeLocked(gen,epoch,at,number(state.wakeAdmission,"boundaryGeneration"),&observed,&verdict);
    return verdict==ymcc::sleeppower::CompletedWakeResult::Expired&&
        text(state.wakeAdmission,"eventFileTime")==std::to_string(observed.interactiveFileTime)&&
        text(state.wakeAdmission,"completedEventFileTime")==std::to_string(observed.exitFileTime);
}
// Persist only counts from this episode. The detailed report is replaced on the next wake.
static json controllerObservationCounts(const json& evidence) {
    unsigned empty=0,present=0,unknown=0,emptyOnUi=0,emptyOnGame=0;
    auto rows=evidence.find("observations");
    if(rows!=evidence.end()&&rows->is_array())for(const auto& row:*rows){
        auto controllers=row.find("inputControllers");
        if(!row.is_object()||!flag(row,"controllerListValid")||
           controllers==row.end()||!controllers->is_array()){++unknown;continue;}
        if(!controllers->empty()){++present;continue;}
        ++empty;
        auto fg=row.find("foreground");
        if(fg!=row.end()&&fg->is_object()){
            const auto role=text(*fg,"role");
            if(role=="yeman-ui")++emptyOnUi;
            if(role=="original-game")++emptyOnGame;
        }
    }
    return {{"empty",empty},{"nonempty",present},{"unknown",unknown},
            {"emptyWhileYmccForeground",emptyOnUi},{"emptyWhileGameForeground",emptyOnGame}};
}
static void finish(unsigned long long gen,unsigned long long epoch,const std::string& phase,const std::string& reason,json evidence,bool terminalRead=false,std::uint64_t entrySequence=0) {
    {
        std::lock_guard<std::mutex> lock(mx);
        if(state.generation!=gen||state.configEpoch!=epoch||!g_sleepRecoveryAutoPending.load())return;
        // A newer public entry can retire the verification while Ready still matches.
        // Leave the episode pending for the existing cancellation or continuation path.
        if(terminalRead){
            if(state.phase!="terminal-reading"||!terminalInteractiveReadCurrentLocked(gen,epoch)||
               g_sleepPowerDispatch.observedSleepBoundarySequence()!=entrySequence)return;
        }else if(phase=="recorded"&&(proofSupersededLocked()||!wakeOperationAllowedLocked(gen,epoch)))return;
        if(!evidence.contains("before")&&state.before.is_object())evidence["before"]=state.before;
        if(!evidence.contains("after")&&state.last.is_object())evidence["after"]=state.last;
        if(!evidence.contains("receipt")&&state.receipt.is_object())evidence["receipt"]=state.receipt;
        evidence["postReturnObservation"]=state.postReturnObservationSummary();evidence["commandInFlight"]=state.commandInFlight;evidence["commandWait"]=state.commandWait;
        evidence["settling"]=state.settling.summary();evidence["observations"]=state.timeline;evidence["wakeAdmission"]=state.wakeAdmission;evidence["wakeReadiness"]=state.wakeReadiness;evidence["associationHistory"]=state.associationHistory;evidence["preflightRejections"]=state.preflightRejections;evidence["secondaryRejection"]=state.secondaryRejection;
        evidence["attempts"]={{"list",state.listAttempted?1:0},{"input",state.inputAttempted?1:0},{"inputDispatches",state.inputDispatches},{"pidWindow",pidWindowAttempts(evidence.value("receipt",json::object()))}};
        state.phase=phase;state.reason=reason;
        if(evidence.contains("before"))state.before=evidence["before"];
        if(evidence.contains("after"))state.last=evidence["after"];
        if(evidence.contains("receipt"))state.receipt=evidence["receipt"];
        if(evidence.contains("after")&&evidence["after"].contains("steamRecovery"))state.steamStatus=evidence["after"]["steamRecovery"];
        else if(evidence.contains("before")&&evidence["before"].contains("steamRecovery"))state.steamStatus=evidence["before"]["steamRecovery"];
        if(evidence.contains("after"))state.inputStatus=evidence["after"].value("steamInputRecovery",json::object());
        else if(evidence.contains("before"))state.inputStatus=evidence["before"].value("steamInputRecovery",json::object());
        g_sleepRecoveryAutoPending.store(false,std::memory_order_release);
    }
    bool saved=false;
    try{
        for(const auto key:{"before","after"})if(evidence.contains(key)&&evidence[key].is_object()){
            evidence[key]["inspectionToken"]=nullptr;evidence[key]["repairTicketReusable"]=false;
        }
        evidence["schema"]=4;evidence["implementation"]="steam-wake-round50-native-record-diagnostic";evidence["scope"]="steam";evidence["automatic"]=true;evidence["generation"]=gen;evidence["configEpoch"]=epoch;
        evidence["phase"]=phase;evidence["reason"]=reason;evidence["healthVerified"]=false;evidence["uploaded"]=false;
        evidence["gameInput"]="unknown";evidence["recordEpoch"]=sgNowEpoch();
        const auto& writer=ymcc::sleepfactlog::writerIdentity();
        const auto& writerBirth=ymcc::sleepfactlog::writerCreation100nsJson();
        evidence["writerPid"]=writer.pid;evidence["writerProcessCreation100ns"]=writerBirth;
        std::lock_guard<std::mutex> io(reportMx);
        const auto reportCurrent=[gen,epoch]{return sleepSteamRecoveryAllows(gen,epoch);};
        if(reportCurrent()) {
            auto bytes=evidence.dump(2,' ',false,json::error_handler_t::replace);
            if(bytes.size()>512*1024)bytes=json{{"automatic",true},{"generation",gen},{"configEpoch",epoch},{"phase",phase},
                {"writerPid",writer.pid},{"writerProcessCreation100ns",writerBirth},
                {"reason",reason},{"truncated",true},{"healthVerified",false},{"uploaded",false}}.dump(2);
            // Recheck after staging and immediately before each replacement attempt.
            saved=sgEnsureMarkerDir(SG_DIR)&&sgWriteFileAtomicFlags(reportPath(),bytes,true,nullptr,reportCurrent);
        }
    }catch(...){/* Keep saved=false and complete the current task's notification. */}
    // Journal failure must not suppress the status or change the report result.
    try{sgRecordFact("sleep-recovery-automatic-result",{{"generation",gen},{"configEpoch",epoch},{"phase",phase},{"reason",reason},
        {"feedbackSaved",saved},{"healthVerified",false},{"uploaded",false},{"wakeReadiness",evidence["wakeReadiness"]},
        {"controllerObservationsV1",controllerObservationCounts(evidence)},
        {"attempts",{{"list",evidence["attempts"]["list"]},{"input",evidence["attempts"]["input"]},{"inputDispatches",evidence["attempts"]["inputDispatches"]}}}});}catch(...){}
    {
        std::lock_guard<std::mutex> lock(mx);
        if(state.generation!=gen||state.configEpoch!=epoch||!sleepSteamRecoveryAllows(gen,epoch))return;
        if(!saved){state.phase="blocked";state.reason="log-write-failed";}
    }
    notify();
}
static json set(const json& a, const std::function<bool(bool)>& savePreference = nullptr,
    const std::function<void(const std::function<void()>&)>& withOwner = nullptr) {
    const auto it=a.find("enabled");if(it==a.end()||!it->is_boolean())throw std::runtime_error("automatic-recovery-enabled-must-be-boolean");
    const auto admitted=[&](const std::function<void()>& action){if(withOwner)withOwner(action);else action();};
    const auto requireOwner=[&]{if(withOwner)withOwner([]{});};
    const bool enabled=it->get<bool>();requireOwner();
    std::unique_lock<std::timed_mutex> serial(setMx,std::defer_lock);
    if(!serial.try_lock_for(std::chrono::seconds(2)))throw std::runtime_error("Automatic recovery configuration is busy");
    requireOwner();
    const bool changed=enabled!=g_sleepRecoveryAutoEnabled.load();
    // The IPC supplies its original locked settings writer and provenance.
    // An explicit same-state save can update global intent without rearming.
    const bool saved=!(changed||savePreference)||(savePreference?savePreference(enabled):ymSettingsPatchSection("sleep",{{"autoWakeRecovery",enabled}}));
    requireOwner();
    if(!saved)return {{"ok",false},{"reason","automatic-recovery-preference-save-failed"}};
    if(changed) {
        // Revoke the old worker before waiting for its state lock.
        admitted([&]{
            steamOriginalRecoveryBusinessCommit(false,[&]{
                g_sleepRecoveryAutoConfigEpoch.fetch_add(1,std::memory_order_acq_rel);
                g_sleepRecoveryAutoEnabled.store(enabled,std::memory_order_release);
            });
        });
        {
            std::lock_guard<std::mutex> lock(mx);
            admitted([&]{
                state.phase=enabled?"idle":"off";state.reason.clear();state.steamStatus=json::object();state.inputStatus=json::object();
                g_sleepRecoveryAutoPending.store(false,std::memory_order_release);
            });
        }
        requireOwner();
        // The preference has committed; journal failure must not mask its receipt.
        try{sgRecordFact("sleep-recovery-automatic-preference",{{"enabled",enabled},{"trigger","future-explicit-wake-only"}});}catch(...){}
        requireOwner();notify(withOwner);requireOwner();
    }
    const auto result=get();requireOwner();return result;
}
// Kernel subscriber only records a bounded Steam-specific witness. It never
// arms a worker, touches a game/device or changes shared power classification.
static void recordKernelWake(unsigned long long gen,int eventId,int reason,int targetState,ULONGLONG eventFileTime) {
    // Public Native subscriber already recorded this original event once.
    (void)gen;(void)eventId;(void)reason;(void)targetState;(void)eventFileTime;
    sgNotifyWork();
}
// Adapter supplies original consumer ownership; shared policy owns continuation.
static ymcc::sleeppower::WakeIdentity originalWakeIdentity(const SleepSteamRecovery::Captured& original) {
    return {original.generation,original.configEpoch,original.request?original.request->serial:0,
        original.powerBoundaryFileTime,original.game.pid,original.game.created};
}
static bool zeroWakeActionsLocked() {
    return !state.commandInFlight&&!state.listAttempted&&!state.inputAttempted&&state.inputDispatches==0&&
        (state.receipt.is_null()||(state.receipt.is_object()&&state.receipt.empty()));
}
static bool zeroActionOriginalCurrentLocked(const SleepSteamRecovery::Captured& original,ULONGLONG now) {
    return (state.phase=="wake-proof-wait"||state.phase=="waiting")&&
        sleepSteamRecoveryAllows(state.generation,state.configEpoch)&&
        state.wakeContinuation.current(originalWakeIdentity(original),now,sgNowFileTime(),
            SleepSteamRecovery::originalTargetCurrent(original),zeroWakeActionsLocked());
}
static void arm(unsigned long long gen,bool relayOriginal=false) {
    if(!gen||gen!=currentPowerGeneration())return;
    const auto original=SleepSteamRecovery::capturedFor(gen);
    const auto standby=sgModernStandbyRepairCapability();
    const bool requiresWakeProof=standby!=false; // Unknown is not permission to take the classic PBT path.
    bool deferred=false,changed=false;json admission;
    unsigned long long epoch=0;
    {
        std::lock_guard<std::mutex> lock(mx);
        epoch=g_sleepRecoveryAutoConfigEpoch.load();
        if(!sleepSteamRecoveryAllows(gen,epoch))return;
        // Preserve the explicit request even if the previous cycle still owns
        // this pre-increment generation. It cannot replay that cycle, but may
        // accompany the exact prepared boundary into its next capture.
        ymcc::sleeppower::nativeWakeFacts.requestedLocked(gen,original.boundaryGeneration);
        const auto native=sharedWakeFactsLocked();
        const auto& kernelWake=native.kernelWake;const auto& kernelSleepEntry=native.kernelSleepEntry;
        const auto& completedResume=native.completedResume;const auto& interactiveResume=native.interactiveResume;
        // A parked proof owns only its power generation. A subsequent sleep
        // must qualify its own capture and wake even if the old join expired.
        const bool continuing=state.generation==gen&&state.wakeContinuation.awaiting();
        if(state.seenGeneration==gen&&!continuing)return;
        if(continuing&&(!zeroActionOriginalCurrentLocked(original,GetTickCount64())||
            !state.wakeContinuation.retiredEvent()||sgNowFileTime()<state.wakeContinuation.retiredEvent()||
            sgNowFileTime()-state.wakeContinuation.retiredEvent()>=ymcc::sleepsteam::kWakeObserveLimitMs*10000ULL))return;
        const bool sameGeneration=kernelWake.generation==gen;
        // The existing capture contract can transfer a synchronous prepared
        // boundary into ONLY its immediately following power generation.
        // A raw proof may follow that exact boundary, never an arbitrary gen+1.
        const bool transferredBoundary=kernelWake.generation!=0&&kernelWake.generation!=ULLONG_MAX&&kernelWake.generation+1==gen&&
            original.boundaryGeneration==kernelWake.generation;
        const auto proofNow=sgNowFileTime();
        const bool freshProof=kernelWake.eventFileTime&&kernelWake.eventFileTime<=proofNow&&
            proofNow-kernelWake.eventFileTime<=ymcc::sleepsteam::kWakeObserveLimitMs*10000ULL&&
            (kernelSleepEntry.configEpoch!=epoch||kernelWake.eventFileTime>kernelSleepEntry.eventFileTime);
        const bool confirmed=freshProof&&(sameGeneration||transferredBoundary)&&kernelWake.configEpoch==epoch&&
            original.generation==gen&&original.configEpoch==epoch&&original.powerBoundaryFileTime!=0&&
            (kernelWake.boundaryFileTime==0||kernelWake.boundaryFileTime==original.powerBoundaryFileTime)&&
            kernelWake.eventFileTime>original.powerBoundaryFileTime&&kernelWake.eventFileTime<=sgNowFileTime();
        const bool interactiveConfirmed=!confirmed&&completedInteractiveResumeLocked(gen,epoch,original.powerBoundaryFileTime,original.boundaryGeneration);
        if(continuing&&!state.wakeContinuation.canContinue(originalWakeIdentity(original),GetTickCount64(),sgNowFileTime(),
            SleepSteamRecovery::originalTargetCurrent(original),zeroWakeActionsLocked(),sharedSleepWakeClassified(gen),sgSleepRetryActive(),
            completedInteractiveResumeLocked(gen,epoch,original.powerBoundaryFileTime,original.boundaryGeneration),
            completedResume.eventId,completedResume.eventFileTime,confirmed?kernelWake.eventId:0,confirmed?kernelWake.eventFileTime:0))return;
        deferred=requiresWakeProof&&!confirmed&&!interactiveConfirmed;
        // Processing a delayed broadcast must not move its witness past a newer 506.
        const bool hasReceipt=interactiveResume.configEpoch==epoch&&interactiveResume.generation==gen&&
            interactiveResume.eventFileTime;
        const auto pbtObserved=hasReceipt?interactiveResume.eventFileTime:proofNow;
        if(!requiresWakeProof&&!confirmed&&!interactiveConfirmed){
            // Preserve the no-receipt compatibility path, but never renew a
            // rejected or expired broadcast at the time the worker runs.
            if(!hasReceipt&&ymcc::sleeppower::nativeWakeFacts.hasExplicitInteractiveLocked(gen))return;
            if(hasReceipt){
                const auto now=GetTickCount64();
                if(now<interactiveResume.receiptTick||now-interactiveResume.receiptTick>=ymcc::sleepsteam::kWakeObserveLimitMs||
                   pbtObserved>proofNow||proofNow-pbtObserved>=ymcc::sleepsteam::kWakeObserveLimitMs*10000ULL||
                   pbtObserved<=original.powerBoundaryFileTime)return;
            }
        }
        admission={{"admissionRevision","completed-interactive-ready-20261111"},{"status",deferred?"waiting-confirmed-kernel-wake":"admitted"},
            {"source",confirmed?(kernelWake.eventId==507?"kernel-power-507-reason-1":"kernel-power-107-target-5"):interactiveConfirmed?"interactive-resume-committed-ready":deferred?"pbt-intermediate-resume-not-proof":"pbt-resume-suspend-s3"},
            {"interactiveWakeConfirmed",interactiveConfirmed},{"readyCommitMatched",interactiveConfirmed},
            {"completedEventId",interactiveConfirmed?completedResume.eventId:0},{"completedReason",interactiveConfirmed?completedResume.reason:0},
            {"completedEventFileTime",interactiveConfirmed?json(std::to_string(completedResume.eventFileTime)):json()},
            {"standbyCapabilityKnown",standby.has_value()},{"modernStandby",standby==true},
            {"kernelWakeConfirmed",confirmed},{"boundaryFileTime",std::to_string(original.powerBoundaryFileTime)},
            {"originalBoundaryStatus",!original.powerBoundaryFileTime?"missing":
                original.generation!=gen||original.configEpoch!=epoch?"not-current":"current"},
            {"boundaryGeneration",original.boundaryGeneration},{"proofObservedGeneration",kernelWake.generation},
            {"proofOriginallyAwaitedCapture",confirmed&&kernelWake.awaitedCapture},{"proofFollowedPreparedBoundary",confirmed&&transferredBoundary},
            {"eventFileTime",confirmed?json(std::to_string(kernelWake.eventFileTime)):interactiveConfirmed?json(std::to_string(interactiveResume.eventFileTime)):json()},
            {"pbtObservedFileTime",!requiresWakeProof&&!confirmed?json(std::to_string(pbtObserved)):json()},
            {"proofFresh",freshProof||interactiveConfirmed},{"proofMaximumAgeMs",ymcc::sleepsteam::kWakeObserveLimitMs},
            {"latestEntryFileTime",kernelSleepEntry.configEpoch==epoch?json(std::to_string(kernelSleepEntry.eventFileTime)):json()},
            {"gameInputVerified",false},{"continueButtonVerified",false}};
        // S0 emits RESUMESUSPEND even while entering standby. Do not start the
        // 60s budget or consume the generation/RETURN on that intermediate PBT.
        // S3 lacks 506/507; its documented PBT path is intentionally retained.
        if(deferred){
            if(state.generation!=gen||state.configEpoch!=epoch||state.phase!="wake-proof-wait"){
                const auto seen=state.seenGeneration;state={};state.seenGeneration=seen;
                state.generation=gen;state.configEpoch=epoch;state.wakeCandidateAt=GetTickCount64();
                state.phase="wake-proof-wait";state.reason="steam-confirmed-user-wake-not-observed";state.wakeAdmission=admission;
                g_sleepRecoveryAutoPending.store(false,std::memory_order_release);changed=true;
            }
        }else{
            const auto candidateAt=state.generation==gen&&state.configEpoch==epoch?state.wakeCandidateAt:0;
            admission["deferredCandidateObserved"]=state.generation==gen&&state.configEpoch==epoch&&state.phase=="wake-proof-wait";
            admission["candidateWaitMs"]=flag(admission,"deferredCandidateObserved")&&GetTickCount64()>=candidateAt?GetTickCount64()-candidateAt:0;
            const auto previousSeen=state.seenGeneration;
            const auto firstContinuation=state.wakeContinuation;
            state={};state.seenBeforeAdmission=previousSeen;state.seenGeneration=gen;state.generation=gen;state.configEpoch=epoch;
            state.armed=continuing?firstContinuation.armed():GetTickCount64();state.stageSince=continuing?firstContinuation.stage():state.armed;state.wakeAdmission=admission;
            if(!requiresWakeProof&&!confirmed&&!interactiveConfirmed&&hasReceipt)
                state.classicReceiptTick=interactiveResume.receiptTick;
            if(continuing){state.wakeContinuation=firstContinuation;state.wakeContinuation.resumed();}
            else state.wakeContinuation.begin(originalWakeIdentity(original),state.armed,state.stageSince);
            if(interactiveConfirmed)ymcc::sleeppower::nativeWakeFacts.retainPreparedWakeLocked(
                gen,original.boundaryGeneration,original.powerBoundaryFileTime);
            state.phase="waiting";g_sleepRecoveryAutoPending.store(true,std::memory_order_release);changed=true;
        }
    }
    if(!changed)return;
    // Arm has already committed. Observation failures must not strand that work.
    try{sgRecordFact(deferred?"sleep-steam-wake-await-kernel":"sleep-recovery-automatic-armed",
        {{"generation",gen},{"configEpoch",epoch},{"trigger",admission["source"]},{"wakeAdmission",admission},
         {"observationArmed",!deferred},{"repairTriggered",false},{"healthVerified",false}});
    }catch(...){}
    sgNotifyWork();
    try{postSleepRecoveryAutoStatus();}catch(...){}
    if(relayOriginal&&!deferred)steamOriginalRecoveryWake(gen);
}
// Record RELIABLE native overview transitions, including while the original
// sleep lease or a protected UI delays RETURN. This is historical evidence,
// not a status writer, button proof or an instruction to replay an action.
static void observeAssociation(unsigned long long gen,unsigned long long epoch,const json& report) {
    if(!flag(report.value("game",json::object()),"identityMatches")||!flag(report.value("suspendCapture",json::object()),"available")||
        !flag(report.value("steamSessionState",json::object()),"ready"))return;
    const auto steam=report.value("steam",json::object());if(!flag(steam,"ok"))return;
    const auto rows=steam.find("overviews");if(rows==steam.end()||!rows->is_array())return;
    const auto appid=number(report.value("tracker",json::object()),"appid");if(!appid)return;
    json stamp;for(const auto& row:*rows)if(number(row,"appid")==appid&&flag(row,"overviewAvailable")&&
        row.contains("localDisplayStatus")&&row["localDisplayStatus"].is_number_integer()&&row.contains("inRunningList")&&row["inRunningList"].is_boolean()){
        stamp={{"appid",appid},{"localDisplayStatus",row["localDisplayStatus"]},{"selectedDisplayStatus",row.value("selectedDisplayStatus",json())},
            {"inRunningList",row["inRunningList"]},{"associationVerified",flag(report.value("steamRecovery",json::object()),"associationVerified")}};break;
    }
    if(!stamp.is_object())return;
    json transition;
    {
        std::lock_guard<std::mutex> lock(mx);
        if(!sleepSteamRecoveryAllows(gen,epoch)||state.generation!=gen||state.configEpoch!=epoch||!g_sleepRecoveryAutoPending.load())return;
        if(!state.associationHistory.is_object())state.associationHistory={{"evidence","reliable-native-overview-observations-not-button-proof"},
            {"firstCurrentAssociationElapsedMs",nullptr},{"firstLossAfterCurrentElapsedMs",nullptr},{"healthVerified",false},{"continueButtonVerified",false}};
        const auto now=GetTickCount64(),elapsed=now>=state.armed?now-state.armed:0;
        const auto previous=state.associationHistory.value("lastReliableState",json());
        if(flag(stamp,"associationVerified")&&state.associationHistory["firstCurrentAssociationElapsedMs"].is_null())state.associationHistory["firstCurrentAssociationElapsedMs"]=elapsed;
        const bool loss=previous.is_object()&&flag(previous,"associationVerified")&&!flag(stamp,"associationVerified");
        if(loss&&state.associationHistory["firstLossAfterCurrentElapsedMs"].is_null())state.associationHistory["firstLossAfterCurrentElapsedMs"]=elapsed;
        state.associationHistory["lastReliableState"]=stamp;state.associationHistory["lastReliableElapsedMs"]=elapsed;
        state.associationHistory["lastReliableRecordEpoch"]=report.value("recordEpoch",json());
        if(previous!=stamp){
            const auto inputReceipt=state.receipt.is_object()?state.receipt.value("inputResume",json::object()):json::object();
            transition={{"generation",gen},{"elapsedMs",elapsed},{"from",previous},{"to",stamp},{"lostAfterCurrent",loss},
                {"originalGame",report["game"]},{"recordEpoch",report.value("recordEpoch",json())},
                {"returnMutationPreviouslyMarked",flag(inputReceipt,"mutated")},{"healthVerified",false},{"continueButtonVerified",false}};
        }
    }
    if(transition.is_object())sgRecordFact("sleep-steam-running-association-transition",transition);
}
static void captureReady(unsigned long long gen) {
    if(!gen||gen!=currentPowerGeneration()||sgModernStandbyRepairCapability()==false)return;
    const auto original=SleepSteamRecovery::capturedFor(gen);
    bool requested=false;
    {
        std::lock_guard<std::mutex> lock(mx);
        const auto native=sharedWakeFactsLocked();
        const auto& kernelWake=native.kernelWake;

        const auto epoch=g_sleepRecoveryAutoConfigEpoch.load();
        const bool requestedCurrent=state.generation==gen;
        const bool requestedPrepared=state.generation!=0&&state.generation!=ULLONG_MAX&&state.generation+1==gen&&original.boundaryGeneration==state.generation;
        const bool witnessedRequest=kernelWake.uiWakeRequested&&kernelWake.configEpoch==epoch&&
            (kernelWake.requestGeneration==gen||(kernelWake.requestGeneration!=ULLONG_MAX&&kernelWake.requestGeneration+1==gen&&original.boundaryGeneration==kernelWake.requestGeneration));
        const bool completedInteractive=completedInteractiveResumeLocked(gen,epoch,original.powerBoundaryFileTime,original.boundaryGeneration);
        requested=sleepSteamRecoveryAllows(gen,epoch)&&original.generation==gen&&original.configEpoch==epoch&&
            ((kernelWake.eventFileTime!=0&&(witnessedRequest||(state.phase=="wake-proof-wait"&&state.configEpoch==epoch&&(requestedCurrent||requestedPrepared))))||completedInteractive);
    }
    if(requested)arm(gen,true);
}
static void powerReady(unsigned long long gen) {
    const auto epoch=g_sleepRecoveryAutoConfigEpoch.load();
    if(!sleepSteamRecoveryAllows(gen,epoch)||g_powerLifecycle.load()!=PowerLifecycle::Ready)return;
    const auto original=SleepSteamRecovery::wakeBoundaryFor(gen);
    if(!original.powerBoundaryFileTime)return;
    {std::lock_guard<std::mutex> lock(mx);
        if(!sleepSteamRecoveryAllows(gen,epoch)||g_powerLifecycle.load()!=PowerLifecycle::Ready)return;
        // The current Ready fact is published by the shared projection before this callback.
    }
    captureReady(gen); // order-independent join; no timestamp/budget reset.
}
// An acknowledged action can miss the window in its immediate postflight,
// then a NEW native inspection can already see the exact captured window.
// This is permission to keep bounded observations, not an input/action ACK,
// reservation refund, a target change or authority to replay the RETURN.
static bool sameOriginalWindowReadbackTransaction(const json& inputReceipt,const json& before,const json& after) {
    if(inputReceipt.value("accepted",json())!=json(false)||inputReceipt.value("originalWindowFocused",json())!=json(false)||
        !flag(inputReceipt,"mutated")||!flag(inputReceipt,"actionAcknowledged")||!flag(inputReceipt,"originalIdentityStable")||
        text(inputReceipt,"reason")!="steam-original-window-not-confirmed"||text(inputReceipt,"stage")!="sleep-input-resume"||
        text(inputReceipt,"nativeAdmissionReason")!="admitted")return false;
    const auto beforeGame=before.value("game",json::object()),afterGame=after.value("game",json::object());
    const auto pause=after.value("gamePause",json::object()),original=after.value("originalGameRecovery",json::object());
    const auto pid=number(inputReceipt,"originalPid");const auto created=text(inputReceipt,"originalCreated");
    return pid!=0&&!created.empty()&&number(beforeGame,"pid")==pid&&number(afterGame,"pid")==pid&&
        text(beforeGame,"created")==created&&text(afterGame,"created")==created&&flag(beforeGame,"identityMatches")&&
        flag(afterGame,"identityMatches")&&flag(afterGame,"recoveryBindingMatches")&&flag(afterGame,"powerGenerationMatches")&&
        flag(original,"jointBindingVerified")&&flag(original,"originalInstanceMatched")&&
        flag(after.value("suspendCapture",json::object()),"available")&&flag(after.value("steamSessionState",json::object()),"ready")&&
        flag(pause,"available")&&!flag(pause,"paused")&&!flag(pause,"waitForSleepRelease")&&
        SleepSteamRecovery::sameClientEvidence(before.value("steamClient",json::object()),after.value("steamClient",json::object()));
}
static bool delayedOriginalWindowReadback(const json& inputReceipt,const json& before,const json& after) {
    if(!sameOriginalWindowReadbackTransaction(inputReceipt,before,after))return false;
    const auto fg=after.value("foreground",json::object());
    return flag(after.value("originalGameRecovery",json::object()),"originalWindowFocused")&&
        text(fg,"role")=="original-game"&&number(fg,"pid")==number(inputReceipt,"originalPid")&&text(fg,"created")==text(inputReceipt,"originalCreated");
}
static bool pendingOriginalWindowReadback(const json& inputReceipt,const json& before,const json& after) {
    // Steam can return while its own window worker is still running. Preserve
    // only the remaining READS for this exact dispatched transaction. Neither
    // a result code nor a missing window can refund or replay its action.
    return sameOriginalWindowReadbackTransaction(inputReceipt,before,after)&&
        inputReceipt.value("windowReturnObserved",json())==json(false)&&
        !flag(after.value("originalGameRecovery",json::object()),"originalWindowFocused");
}

// A call owns a tentative slot while its native admission is unresolved. This
// blocks zero-action handoff. Native BEFORE-send commits the original budget;
// non-Busy early returns and exceptions conservatively keep the original charge.
struct CommandReservation {
    unsigned long long generation,epoch;
    std::uint64_t entrySequence;
    const char* expected;bool input,charged=false,settled=false,admitted=false;
    ymcc::sleepsteam::CommandAttempt command;
    CommandReservation(unsigned long long gen,unsigned long long cfg,std::uint64_t sequence,
        const char* phase,bool forInput,const json& observation)
        :generation(gen),epoch(cfg),entrySequence(sequence),expected(phase),input(forInput){
        command.admit=[this]{std::lock_guard<std::mutex> lock(mx);
            // Identity checks can outlive the wake proof. Recheck under the slot lock.
            if(!g_sleepRecoveryAutoPending.load()||!currentLocked(generation,epoch,expected)||
               g_sleepPowerDispatch.observedSleepBoundarySequence()!=entrySequence)return false;
            if(input&&!charged&&state.inputDispatches>=3)return false;
            chargeLocked();
            admitted=true;
            return true;};
        std::lock_guard<std::mutex> lock(mx);
        if(state.generation!=generation||state.configEpoch!=epoch||state.phase!=expected||state.commandInFlight)
            throw std::runtime_error("automatic-command-slot-not-current");
        // Preserve a loss observed before a repair can hide it in postflight.
        if(state.settling.ready){
            const auto now=GetTickCount64();
            const auto elapsed=now>=state.armed?now-state.armed:0;
            (void)state.settling.observe(observation,elapsed);
        }
        state.commandInFlight=true;
    }
    void chargeLocked(){if(charged)return;if(input){state.inputAttempted=true;++state.inputDispatches;}else state.listAttempted=true;charged=true;}
    ~CommandReservation(){if(settled)return;std::lock_guard<std::mutex> lock(mx);
        if(state.generation==generation&&state.configEpoch==epoch){chargeLocked();state.commandInFlight=false;}}
    bool resolve(const json& receipt,const json& before,bool earlierActionAdmitted){
        const bool busy=!charged&&command.disposition==ymcc::steamcommand::Disposition::Busy&&receipt.is_object()&&
            receipt.value("reason",json())==json("steam-command-busy")&&receipt.value("ok",json())==json(false)&&
            receipt.value("accepted",json())==json(false)&&receipt.value("mutated",json())==json(false)&&
            receipt.value("requestDispatched",json())==json(false)&&!flag(receipt,"actionAcknowledged");
        std::lock_guard<std::mutex> lock(mx);
        if(state.generation!=generation||state.configEpoch!=epoch){settled=true;return false;}
        if(!busy)chargeLocked();
        bool waiting=false;
        if(busy&&state.phase==expected&&g_sleepRecoveryAutoPending.load()&&sleepSteamRecoveryAllows(generation,epoch)){
            if(g_sleepPowerDispatch.observedSleepBoundarySequence()!=entrySequence){
                // Busy proves this command did not send. Retain the original
                // budget and let a fresh inspection use the current boundary.
                state.observeOnlyAfterActionBoundary|=earlierActionAdmitted;
                state.phase=state.observeOnlyAfterActionBoundary?"settle-wait":"command-wait";
                state.reason="steam-command-busy-crossed-suspend-boundary";
            }else{
                state.commandWait=receipt;
                if(!state.before.is_object())state.before=before;
                state.last=before;
                state.phase="command-wait";
                state.reason="steam-command-busy";
            }
            state.due=GetTickCount64()+ymcc::sleepsteam::kWakePollMs;waiting=true;
        }
        state.commandInFlight=false;settled=true;return waiting;
    }
};

// A retired verification can give its slot back without changing its deadline.
static bool restoreQueuedVerificationLocked(unsigned long long gen,unsigned long long epoch,
    const char* expected,ULONGLONG armed,ULONGLONG submitted,
    const std::string& previousPhase,ULONGLONG previousStage) {
    if(state.generation!=gen||state.configEpoch!=epoch||state.phase!=expected||
       state.armed!=armed||state.stageSince!=submitted||
       !g_sleepRecoveryAutoPending.load(std::memory_order_acquire))return false;
    state.phase=previousPhase;
    state.stageSince=previousStage;
    return true;
}
static void finishTerminalInteractiveRead(unsigned long long gen,unsigned long long epoch,
    std::uint64_t entrySequence,ULONGLONG armed,ULONGLONG submitted,
    const std::string& previousPhase,ULONGLONG previousStage,json report,bool readFailed=false) {
    bool deferred=false;
    bool stable=false;
    std::string reason;
    {
        std::lock_guard<std::mutex> lock(mx);
        const bool currentRead=state.phase=="terminal-reading"&&terminalInteractiveReadCurrentLocked(gen,epoch);
        if(g_sleepPowerDispatch.pendingSuspend()||g_sleepPowerDispatch.observedSleepBoundarySequence()!=entrySequence){
            deferred=restoreQueuedVerificationLocked(gen,epoch,"terminal-reading",armed,submitted,previousPhase,previousStage);
            if(!deferred)return;
        }else{
            if(!currentRead)return;
            if(!readFailed){
                if(number(report,"generation")!=gen)return;
                stable=state.settling.observe(report,GetTickCount64()-state.armed);
                reason=state.settling.reason;
            }
        }
    }
    if(deferred){sgNotifyWork();return;}
    if(readFailed){
        finish(gen,epoch,"blocked","automatic-check-exception",{{"terminalObservationOnly",true}},true,entrySequence);
        return;
    }
    finish(gen,epoch,stable?"recorded":"blocked",stable?"steam-original-context-stable-gameplay-unverified":
        reason.empty()?"steam-wake-stability-not-confirmed":reason,{{"after",std::move(report)},{"terminalObservationOnly",true}},true,entrySequence);
}
static void runTerminalInteractiveRead(unsigned long long gen,unsigned long long epoch,
    ULONGLONG armed,ULONGLONG submitted,const std::string& previousPhase,ULONGLONG previousStage) {
    const auto entrySequence=g_sleepPowerDispatch.observedSleepBoundarySequence();
    bool deferred=false;
    {
        std::lock_guard<std::mutex> lock(mx);
        const bool currentRead=state.phase=="terminal-reading"&&terminalInteractiveReadCurrentLocked(gen,epoch);
        if(g_sleepPowerDispatch.pendingSuspend()||g_sleepPowerDispatch.observedSleepBoundarySequence()!=entrySequence){
            deferred=restoreQueuedVerificationLocked(gen,epoch,"terminal-reading",armed,submitted,previousPhase,previousStage);
            if(!deferred)return;
        }else if(!currentRead)return;
    }
    if(deferred){sgNotifyWork();return;}
    try {
        finishTerminalInteractiveRead(gen,epoch,entrySequence,armed,submitted,previousPhase,previousStage,SleepSteamRecovery::inspect(gen,"terminal-interactive-read-only"));
    }catch(...){
        finishTerminalInteractiveRead(gen,epoch,entrySequence,armed,submitted,previousPhase,previousStage,json(),true);
    }
}
static void run(unsigned long long gen,unsigned long long epoch,bool verify,std::uint64_t initialInspection,
    bool finalObservation,ULONGLONG armed,ULONGLONG submitted,
    const std::string& previousPhase,ULONGLONG previousStage) {
    const char* expected=verify?"verifying":"inspecting";
    const auto entrySequence=g_sleepPowerDispatch.observedSleepBoundarySequence();
    if(initialInspection){
        bool deferred=false;
        {
            std::lock_guard<std::mutex> lock(mx);
            if(state.queuedInitialInspection!=initialInspection||state.phase!=expected||
               state.generation!=gen||state.configEpoch!=epoch||
               !g_sleepRecoveryAutoPending.load(std::memory_order_acquire))return;
            deferred=!currentLocked(gen,epoch,expected);
            state.queuedInitialInspection=0;
            if(deferred){
                // This callback has done no Steam IO. Let tick recheck the
                // original wake proof and deadline after ingress is settled.
                state.phase="waiting";
                state.stageSince=state.wakeContinuation.stage();
            }
        }
        if(deferred){sgNotifyWork();return;}
    }else{
        bool deferred=false;
        {
            std::lock_guard<std::mutex> lock(mx);
            const bool currentRead=currentLocked(gen,epoch,expected);
            if(g_sleepPowerDispatch.pendingSuspend()||g_sleepPowerDispatch.observedSleepBoundarySequence()!=entrySequence){
                deferred=restoreQueuedVerificationLocked(gen,epoch,expected,armed,submitted,previousPhase,previousStage);
                if(!deferred)return;
            }else if(!currentRead)return;
        }
        if(deferred){sgNotifyWork();return;}
    }
    try {
        json report;
        try {
            report=SleepSteamRecovery::inspect(gen);
        }catch(...){
            bool restored=false;
            {
                std::lock_guard<std::mutex> lock(mx);
                if(!g_sleepPowerDispatch.pendingSuspend()&&
                   g_sleepPowerDispatch.observedSleepBoundarySequence()==entrySequence)throw;
                if(state.queuedInitialInspection||(initialInspection&&!zeroWakeActionsLocked()))return;
                restored=restoreQueuedVerificationLocked(gen,epoch,expected,armed,submitted,previousPhase,
                    initialInspection?state.wakeContinuation.stage():previousStage);
            }
            if(restored)sgNotifyWork();
            return;
        }
        bool terminalRead=false;
        bool discardInspection=false;
        {
            std::lock_guard<std::mutex> lock(mx);
            const bool currentRead=currentLocked(gen,epoch,expected);
            if(g_sleepPowerDispatch.pendingSuspend()||
               g_sleepPowerDispatch.observedSleepBoundarySequence()!=entrySequence){
                // Ingress may already have settled as ignored. Its sequence
                // still retires observations that crossed the boundary.
                if(state.generation!=gen||state.configEpoch!=epoch||state.phase!=expected||
                   state.armed!=armed||state.stageSince!=submitted||state.queuedInitialInspection||
                   !g_sleepRecoveryAutoPending.load(std::memory_order_acquire)||
                   (initialInspection&&!zeroWakeActionsLocked()))return;
                state.phase=previousPhase;
                state.stageSince=initialInspection?state.wakeContinuation.stage():previousStage;
                discardInspection=true;
            }else if(number(report,"generation")!=gen)return;
            else if(!currentRead){
                if(!finalObservation||state.phase!=expected||state.armed!=armed||state.stageSince!=submitted||
                   !terminalInteractiveReadCurrentLocked(gen,epoch))return;
                // The read began under valid proof. Use its reply only for terminal observation.
                state.phase="terminal-reading";
                terminalRead=true;
            }
        }
        if(discardInspection){sgNotifyWork();return;}
        if(terminalRead){finishTerminalInteractiveRead(gen,epoch,entrySequence,armed,submitted,previousPhase,previousStage,std::move(report));return;}
        observeAssociation(gen,epoch,report);
        const auto pause=report.value("gamePause",json::object());
        if(!flag(report.value("game",json::object()),"identityMatches")||!flag(report.value("suspendCapture",json::object()),"available")) {
            const auto selected=report.value("suspendCapture",json::object()).value("targetSelection",json::object());
            const auto session=report.value("steamSessionState",json::object());
            const auto failure=text(session,"status")=="unbound"?text(session,"reason"):
                text(selected,"status")=="unbound"?text(selected,"reason"):
                flag(report.value("game",json::object()),"identityMatches")?"steam-original-target-not-captured-at-suspend":"original-game-identity-unavailable";
            finish(gen,epoch,"blocked",failure,{{"after",report}});return;
        }
        const auto clientState=report.value("steamSessionState",json::object());
        if(text(clientState,"status")=="changed"||text(clientState,"status")=="unbound"){
            finish(gen,epoch,"blocked",text(clientState,"reason"),{{"after",report}});return;
        }
        if(flag(pause,"waitForSleepRelease")){
            {
                std::lock_guard<std::mutex> lock(mx);
                if(!sleepSteamRecoveryAllows(gen,epoch)||state.generation!=gen||state.configEpoch!=epoch||state.phase!=expected)return;
                const auto now=GetTickCount64();
                const auto elapsed=now>=state.armed?now-state.armed:0;
                // A held sleep lease breaks the stability observed before the game paused.
                (void)state.settling.observe(report,elapsed);
                if(!state.before.is_object())state.before=report;state.last=report;state.phase="game-wait";state.reason="steam-original-game-sleep-lease-held";
                state.steamStatus=report.value("steamRecovery",json::object());state.inputStatus=report.value("steamInputRecovery",json::object());
                state.due=now+750;state.stageSince=now;
            }
            sgRecordFact("sleep-steam-input-wait-original-game",{{"generation",gen},{"pid",number(report["game"],"pid")},{"reason","sleep-lease-held"},{"maxWaitMs",30000},{"gameInputVerified",false}});notify();return;
        }
        if(flag(pause,"paused")){
            finish(gen,epoch,"blocked",text(report.value("steamInputRecovery",json::object()),"reason"),{{"after",report}});return;
        }
        if(!flag(clientState,"ready")){
            {
                std::lock_guard<std::mutex> lock(mx);
                if(!sleepSteamRecoveryAllows(gen,epoch)||state.generation!=gen||state.configEpoch!=epoch||state.phase!=expected)return;
                const auto now=GetTickCount64(),elapsed=now>=state.armed?now-state.armed:0;
                if(!state.before.is_object())state.before=report;state.last=report;
                state.steamStatus=report.value("steamRecovery",json::object());state.inputStatus=report.value("steamInputRecovery",json::object());
                (void)state.settling.observe(report,elapsed);state.settling.reason=text(clientState,"reason");
                state.phase="session-wait";state.reason=text(clientState,"reason");state.stageSince=now;state.due=now+ymcc::sleepsteam::kWakePollMs;
                if(state.timeline.size()<48)state.timeline.push_back({{"elapsedMs",elapsed},{"stage","session-wait"},{"session",clientState},
                    {"game",report.value("game",json::object())},{"client",report.value("steamClient",json::object())},{"gameInputVerified",false}});
            }
            notify();return;
        }
        bool listAttempted=false,inputAttempted=false,observeOnly=false;
        {
            std::lock_guard<std::mutex> lock(mx);
            listAttempted=state.listAttempted;
            inputAttempted=state.inputAttempted;
            observeOnly=state.observeOnlyAfterActionBoundary;
        }
        // Foreground is an ACTION/readiness guard, not the captured game's identity.
        // A completed RETURN may be followed by a transient Steam/other foreground;
        // keep bounded PID/session reads, but do not mutate or steal that foreground.
        const bool postReturnForegroundWait=verify&&inputAttempted&&
            text(report.value("foreground",json::object()),"role")!="original-game";
        const auto before=report;json receipt;bool inputDeferred=false;
        const auto stillCurrent=[gen,epoch,expected,entrySequence]{
            return current(gen,epoch,expected)&&g_sleepPowerDispatch.observedSleepBoundarySequence()==entrySequence;
        };
        bool actionAdmitted=false;
        const auto actionReadCurrent=[&]{
            if(stillCurrent())return true;
            if(!actionAdmitted||g_sleepPowerDispatch.observedSleepBoundarySequence()==entrySequence)return false;
            {
                std::lock_guard<std::mutex> lock(mx);
                if(state.generation!=gen||state.configEpoch!=epoch||state.phase!=expected||
                   state.armed!=armed||state.stageSince!=submitted||state.commandInFlight||
                   !g_sleepRecoveryAutoPending.load(std::memory_order_acquire))return false;
                // Keep the original action charge and let fresh reads use the
                // remainder of the original observation budget.
                state.observeOnlyAfterActionBoundary=true;
                state.phase="settle-wait";
                state.reason="steam-action-crossed-suspend-boundary";
                state.due=GetTickCount64()+ymcc::sleepsteam::kWakePollMs;
            }
            sgNotifyWork();
            return false;
        };
        const auto inspectAfterAction=[&](const char* purpose){
            try {
                report=SleepSteamRecovery::inspect(gen,purpose);
            }catch(...){
                if(actionAdmitted && g_sleepPowerDispatch.observedSleepBoundarySequence()!=entrySequence)
                    return actionReadCurrent();
                throw;
            }
            return actionReadCurrent();
        };
        const auto steamRecovery=report.value("steamRecovery",json::object());
        const auto originalGame=report.value("game",json::object());
        const bool nativeOriginalOwner=steamOriginalRecoveryOwnsRunning(static_cast<DWORD>(number(originalGame,"pid")),
            [] (const json& game){try{return std::stoull(game.value("created",std::string("0")));}catch(...){return 0ULL;}}(originalGame));
        const bool canReconcile=!observeOnly&&!nativeOriginalOwner&&!postReturnForegroundWait&&!listAttempted&&
            (flag(steamRecovery,"repairable")||flag(steamRecovery,"contactRepairable"));
        const char* contactPacing=nullptr;
        if(canReconcile&&flag(steamRecovery,"contactRepairable")&&flag(steamRecovery,"contactConnected")){
            std::lock_guard<std::mutex> lock(mx);
            contactPacing=contactPacingLocked(gen,epoch,report);
        }
        if(canReconcile&&!contactPacing){
            CommandReservation command(gen,epoch,entrySequence,expected,false,report);
            receipt=SleepSteamRecovery::reconcile(report,gen,epoch,stillCurrent,&command.command);
            if(command.resolve(receipt,before,actionAdmitted)){notify();return;}
            actionAdmitted=actionAdmitted||command.admitted;
            if(!actionReadCurrent())return;
            // Always retain a NEW post-action snapshot, including rejection.
            // The old report is the pre-action inspection, never an "after".
            if(!inspectAfterAction("reconcile-postflight"))return;
            if(!flag(receipt,"accepted")){
                const auto reason=text(receipt,"reason");
                const bool listOnly=reason=="steam-rescope-unavailable"||reason=="steam-rescope-schema-changed"||reason=="steam-rescope-not-confirmed"||reason=="steam-contact-rescope-not-confirmed";
                const bool contactOnly=reason=="steam-contact-rescope-not-confirmed";
                const auto beforeGame=before.value("game",json::object()),afterGame=report.value("game",json::object());
                const auto input=report.value("steamInputRecovery",json::object()),pause=report.value("gamePause",json::object());
                const auto beforeSteam=before.value("steamRecovery",json::object()),afterSteam=report.value("steamRecovery",json::object());
                const auto basis=text(input,"returnBasis");
                const bool contactSafe=!contactOnly||(flag(beforeSteam,"contactConnected")&&flag(afterSteam,"contactConnected")&&
                    flag(beforeSteam,"contactRepairable")&&flag(beforeSteam.value("contactProof",json::object()),"originalInstanceMatched")&&
                    flag(afterSteam.value("contactProof",json::object()),"originalInstanceMatched"));
                const bool originalSafe=listOnly&&contactSafe&&flag(afterGame,"identityMatches")&&number(beforeGame,"pid")==number(afterGame,"pid")&&
                    text(beforeGame,"created")==text(afterGame,"created")&&SleepSteamRecovery::sameClientEvidence(before.value("steamClient",json::object()),report.value("steamClient",json::object()))&&
                    flag(report.value("suspendCapture",json::object()),"available")&&flag(report.value("steamSessionState",json::object()),"ready")&&
                    flag(pause,"available")&&!flag(pause,"paused")&&basis!="none"&&
                    (basis=="current-association"||basis=="captured-original-local-running"||basis=="captured-original-tracker");
                if(!originalSafe){finish(gen,epoch,"blocked",reason,{{"before",before},{"receipt",receipt},{"after",report}});return;}
                {std::lock_guard<std::mutex> lock(mx);if(state.generation!=gen||state.configEpoch!=epoch||state.phase!=expected)return;state.secondaryRejection=receipt;}
            }
        }
        if(!observeOnly&&(flag(report.value("steamInputRecovery",json::object()),"repairable")||flag(report.value("steamInputRecovery",json::object()),"windowPreparationRepairable"))&&!inputAttempted){
            CommandReservation command(gen,epoch,entrySequence,expected,true,report);
            auto inputReceipt=SleepSteamRecovery::resumeInputContext(report,gen,epoch,stillCurrent,&command.command);
            if(command.resolve(inputReceipt,before,actionAdmitted)){notify();return;}
            actionAdmitted=actionAdmitted||command.admitted;
            if(!actionReadCurrent())return;
            receipt["inputResume"]=inputReceipt;
            if(!inspectAfterAction("input-postflight"))return;
            // A completed native RETURN + exact original OS PID/window is NOT
            // an input ACK. UI-cache-only uncertainty gets remaining bounded
            // READS, never another action or a promoted accepted=true receipt.
            const auto afterGame=report.value("game",json::object()),afterPause=report.value("gamePause",json::object());
            const bool delayedWindow=delayedOriginalWindowReadback(inputReceipt,before,report);
            const bool initialWindowPending=pendingOriginalWindowReadback(inputReceipt,before,report);
            if(initialWindowPending)receipt["nativeWindowReadbackWait"]={{"source","acknowledged-return-window-not-yet-observed"},{"readOnly",true},
                {"originalPid",number(afterGame,"pid")},{"originalCreated",text(afterGame,"created")},{"windowObservedAtReceipt",false},
                {"recordEpoch",report.value("recordEpoch",json())},{"receiptAcceptanceUnchanged",true},{"actionReplayAllowed",false},
                {"gameInputVerified",false},{"continueButtonVerified",false}};
            if(delayedWindow)receipt["nativePostReturnReadback"]={{"source","fresh-native-original-window"},{"readOnly",true},
                {"delayedOriginalWindowObserved",true},{"originalPid",number(afterGame,"pid")},{"originalCreated",text(afterGame,"created")},
                {"recordEpoch",report.value("recordEpoch",json())},{"receiptAcceptanceUnchanged",true},{"actionReplayAllowed",false},
                {"gameInputVerified",false},{"continueButtonVerified",false}};
            const bool pending=delayedWindow||initialWindowPending||(flag(inputReceipt,"verificationPending")&&flag(inputReceipt,"actionAcknowledged")&&flag(inputReceipt,"windowReturnObserved")&&
                number(inputReceipt,"originalPid")==number(afterGame,"pid")&&text(inputReceipt,"originalCreated")==text(afterGame,"created")&&
                flag(afterGame,"identityMatches")&&flag(report.value("suspendCapture",json::object()),"available")&&flag(report.value("steamSessionState",json::object()),"ready")&&
                flag(afterPause,"available")&&!flag(afterPause,"paused")&&
                SleepSteamRecovery::sameClientEvidence(before.value("steamClient",json::object()),report.value("steamClient",json::object())));
            // The delayed path independently observes the exact original OS window;
            // it preserves the earlier rejected receipt and the single action budget.
            // windowReturnObserved already certifies the native exact-PID postflight.
            // A NEW read losing foreground after that receipt only resets readiness;
            // it cannot promote acceptance or authorize a replay/PID fallback.
            if(!flag(inputReceipt,"accepted")&&!pending){
                const auto beforeGame=before.value("game",json::object());
                const bool nativeNoSend=flag(inputReceipt,"nativePreDispatchCancelled")&&
                    inputReceipt.value("nativeAdmissionReason",std::string())=="steam-input-foreground-changed"&&
                    inputReceipt.value("stage",std::string())=="native-live-pre-dispatch"&&
                    inputReceipt.value("requestDispatched",json())==json(false);
                const bool preflightOnly=flag(inputReceipt,"preflightDeferred")&&flag(inputReceipt,"preflightOnly")&&
                    inputReceipt.value("mutated",json())==json(false)&&!flag(inputReceipt,"actionAcknowledged")&&
                    number(beforeGame,"pid")==number(afterGame,"pid")&&text(beforeGame,"created")==text(afterGame,"created")&&flag(afterGame,"identityMatches")&&
                    SleepSteamRecovery::sameClientEvidence(before.value("steamClient",json::object()),report.value("steamClient",json::object()))&&
                    flag(report.value("suspendCapture",json::object()),"available")&&flag(report.value("steamSessionState",json::object()),"ready")&&
                    flag(afterPause,"available")&&!flag(afterPause,"paused")&&
                    (flag(report.value("foreground",json::object()),"allowedForOriginalGameReturn")||nativeNoSend);
                if(preflightOnly){
                    std::lock_guard<std::mutex> lock(mx);
                    if(state.generation!=gen||state.configEpoch!=epoch||state.phase!=expected)return;
                    if(state.preflightRejections.size()<3)state.preflightRejections.push_back(inputReceipt);
                    if(state.inputDispatches<3){state.inputAttempted=false;inputDeferred=true;}
                    // Three reservations remain the cap. After a proven zero-send
                    // foreground veto, keep READS until the existing wake deadline
                    // without authorizing a fourth reservation or stealing focus.
                    else if(nativeNoSend)inputDeferred=true;
                }
                if(!inputDeferred){finish(gen,epoch,"blocked",text(inputReceipt,"reason"),{{"before",before},{"receipt",receipt},{"after",report}});return;}
            }
        }
        bool complete=false,expired=false,foregroundDeferred=false,foregroundTransition=false,initialWindowPendingNow=false,initialWindowTransition=false;std::string pendingReason;
        {
            std::lock_guard<std::mutex> lock(mx);
            if(!sleepSteamRecoveryAllows(gen,epoch)||state.generation!=gen||state.configEpoch!=epoch||state.phase!=expected)return;
            if(!state.before.is_object())state.before=before;
            if(receipt.is_object()){
                if(!state.receipt.is_object())state.receipt=json::object();
                for(auto i=receipt.begin();i!=receipt.end();++i)state.receipt[i.key()]=i.value();
                if(flag(receipt.value("nativePostReturnReadback",json::object()),"delayedOriginalWindowObserved"))state.postReturnDelayedWindowObserved=true;
            }
            state.last=report;state.steamStatus=report.value("steamRecovery",json::object());state.inputStatus=report.value("steamInputRecovery",json::object());
            const auto now=GetTickCount64(),elapsed=now>=state.armed?now-state.armed:0;
            const auto priorReturn=state.receipt.is_object()?state.receipt.value("inputResume",json::object()):json::object();
            if(delayedOriginalWindowReadback(priorReturn,state.before,report)){
                state.postReturnDelayedWindowObserved=true;
                state.receipt["nativePostReturnReadback"]={{"source","fresh-native-original-window"},{"readOnly",true},
                    {"delayedOriginalWindowObserved",true},{"originalPid",number(report.value("game",json::object()),"pid")},
                    {"originalCreated",text(report.value("game",json::object()),"created")},{"recordEpoch",report.value("recordEpoch",json())},
                    {"receiptAcceptanceUnchanged",true},{"actionReplayAllowed",false},{"gameInputVerified",false},{"continueButtonVerified",false}};
            }
            initialWindowPendingNow=!state.postReturnDelayedWindowObserved&&pendingOriginalWindowReadback(priorReturn,state.before,report);
            initialWindowTransition=initialWindowPendingNow!=state.initialWindowReadbackWait;state.initialWindowReadbackWait=initialWindowPendingNow;
            if(initialWindowPendingNow)++state.initialWindowReadbackSamples;
            foregroundDeferred=flag(priorReturn,"mutated")&&flag(priorReturn,"actionAcknowledged")&&(flag(priorReturn,"windowReturnObserved")||state.postReturnDelayedWindowObserved)&&
                text(report.value("foreground",json::object()),"role")!="original-game";
            foregroundTransition=foregroundDeferred!=state.postReturnForegroundWait;state.postReturnForegroundWait=foregroundDeferred;
            if(foregroundDeferred)++state.postReturnForegroundSamples;
            const bool stable=state.settling.observe(report,elapsed);
            complete=stable&&elapsed>=ymcc::sleepsteam::kWakeFinalizeMinimumMs;expired=elapsed>=ymcc::sleepsteam::kWakeObserveLimitMs;
            pendingReason=state.settling.reason;
            if(state.timeline.size()<48){
                const json empty=json::object();
                const auto& steam=report.contains("steam")&&report.at("steam").is_object()?report.at("steam"):empty;
                const auto& context=steam.contains("inputContext")&&steam.at("inputContext").is_object()?steam.at("inputContext"):empty;
                const bool hasList=context.contains("controllers")&&context.at("controllers").is_array();
                const bool hasVerdict=context.contains("controllerListValid")&&context.at("controllerListValid").is_boolean();
                state.timeline.push_back({{"elapsedMs",elapsed},{"pid",number(report["game"],"pid")},
                {"stage",state.initialWindowReadbackWait?"post-return-window-readback-wait":foregroundDeferred?"post-return-foreground-wait":"settling"},{"wakeReadiness",state.wakeReadiness},{"postReturnForegroundWait",foregroundDeferred},
                {"game",report.value("game",json::object())},{"steamClient",report.value("steamClient",json::object())},
                {"tracker",report.value("tracker",json::object())},
                {"inputControllers",hasList?context.at("controllers"):json::array()},
                {"controllerListValid",hasList&&hasVerdict?context.at("controllerListValid"):json(nullptr)},
                {"reason",pendingReason},{"association",state.steamStatus},{"input",state.inputStatus},{"continue",report.value("continueRecovery",json::object())},
                {"overviews",steam.value("overviews",json::array())},{"inputFocus",context.value("focus",json::object())},
                {"controllerCount",hasList?context.at("controllers").size():0},
                {"interactive",context.value("interactive",json::object())},
                {"foreground",report.value("foreground",json::object())},{"originalGameRecovery",report.value("originalGameRecovery",json::object())}});
                if(contactPacing)state.timeline.back()["contactPacing"]=contactPacing;
            }
            if(!complete&&!expired){
                state.phase=inputDeferred?"interaction-wait":receipt.is_object()?"confirm-wait":"settle-wait";
                state.reason=pendingReason.empty()?(stable?"steam-wake-late-disconnect-observation":"steam-wake-stability-window"):pendingReason;
                state.stageSince=now;
                auto delay=ULONGLONG{ymcc::sleepsteam::kWakePollMs};
                // The original interactive proof can expire before the episode budget.
                if(stable&&elapsed<ymcc::sleepsteam::kWakeFinalizeMinimumMs)
                    delay=(std::min)(delay,ULONGLONG{ymcc::sleepsteam::kWakeFinalizeMinimumMs}-elapsed);
                state.due=now+delay;
            }
        }
        if(initialWindowTransition)sgRecordFact("sleep-steam-post-return-window-readback",{{"generation",gen},
            {"waitingInitialOriginalWindow",initialWindowPendingNow},{"readOnly",true},{"actionReplayAllowed",false},
            {"game",report.value("game",json::object())},{"originalWindowFocused",flag(report.value("originalGameRecovery",json::object()),"originalWindowFocused")},
            {"receiptAcceptanceUnchanged",true},{"gameInputVerified",false},{"continueButtonVerified",false}});
        if(foregroundTransition)sgRecordFact("sleep-steam-post-return-foreground-observation",{{"generation",gen},
            {"foregroundDeferred",foregroundDeferred},{"foregroundWaitReadOnly",foregroundDeferred},{"returnReplayAllowed",false},
            {"game",report.value("game",json::object())},{"steamClient",report.value("steamClient",json::object())},
            {"foreground",report.value("foreground",json::object())},{"gameInputVerified",false},{"continueButtonVerified",false}});
        if(complete){finish(gen,epoch,"recorded","steam-original-context-stable-gameplay-unverified",json::object());return;}
        if(expired){finish(gen,epoch,"blocked",pendingReason.empty()?"steam-wake-stability-not-confirmed":pendingReason,json::object());return;}
        if(receipt.is_object()){
            const bool inputPending=flag(receipt.value("inputResume",json::object()),"verificationPending")||flag(receipt.value("nativePostReturnReadback",json::object()),"readOnly")||flag(receipt.value("nativeWindowReadbackWait",json::object()),"readOnly");
            bool secondaryRejected=false;{std::lock_guard<std::mutex> lock(mx);secondaryRejected=state.secondaryRejection.is_object()&&!flag(state.secondaryRejection,"accepted");}
            sgRecordFact(inputDeferred?"sleep-recovery-automatic-preflight-wait":secondaryRejected?"sleep-recovery-automatic-partial-observing":inputPending?"sleep-recovery-automatic-observing":"sleep-recovery-automatic-accepted",
                {{"generation",gen},{"receipt",receipt},{"scope","steam"},{"observationOnly",inputPending||inputDeferred||secondaryRejected},{"secondaryReceiptRejected",secondaryRejected},{"associationObserved",flag(report.value("steamRecovery",json::object()),"associationVerified")},{"continueButtonVerified",false},{"preflightOnly",inputDeferred},{"actionReplayAllowed",false},{"healthVerified",false}});
        }
        notify();
    } catch(const std::exception& e) {
        finish(gen,epoch,"blocked","automatic-check-exception",{{"error",std::string(e.what()).substr(0,256)}});
    } catch(...) {finish(gen,epoch,"blocked","automatic-check-exception",json::object());}
}
static void runQueuedObservation(unsigned long long gen,unsigned long long epoch,bool verify,
    std::uint64_t initialInspection,bool terminalRead,bool finalObservation,ULONGLONG armed,ULONGLONG submitted,
    const std::string& previousPhase,ULONGLONG previousStage) {
    if(!terminalRead&&finalObservation){
        std::lock_guard<std::mutex> lock(mx);
        if(state.generation!=gen||state.configEpoch!=epoch||state.phase!="verifying"||
           state.armed!=armed||state.stageSince!=submitted)return;
        // The interactive proof can expire while the observation is queued.
        // The terminal reader independently checks the original observation budget.
        if(terminalInteractiveReadCurrentLocked(gen,epoch)){
            state.phase="terminal-reading";
            terminalRead=true;
        }
    }
    if(terminalRead)runTerminalInteractiveRead(gen,epoch,armed,submitted,previousPhase,previousStage);
    else run(gen,epoch,verify,initialInspection,finalObservation,armed,submitted,previousPhase,previousStage);
}
// Worker completion publishes notify(); only a real next observation or the
// unchanged watchdog deadline wakes an in-flight operation. No 50ms heartbeat.
static ULONGLONG waitMs(ULONGLONG now) {
    if(!g_sleepRecoveryAutoPending.load(std::memory_order_acquire))return ~ULONGLONG{0};
    std::lock_guard<std::mutex> lock(mx);
    if(!g_sleepRecoveryAutoPending.load(std::memory_order_acquire))return ~ULONGLONG{0};
    if(now<state.armed||now<state.stageSince)return 0;
    const auto total=now-state.armed,stage=now-state.stageSince;
    if(total>=ymcc::sleepsteam::kWakeObserveLimitMs||stage>45000)return 0;
    auto delay=(std::min)(ULONGLONG{ymcc::sleepsteam::kWakeObserveLimitMs}-total,ULONGLONG{45001}-stage);
    if(state.phase=="waiting") {
        if(total>=30000)return 0;
        if(state.submitRetryAt>now)return (std::min)(delay,(std::min)(state.submitRetryAt-now,ULONGLONG{30000}-total));
        if(wakeOperationAllowedLocked(state.generation,state.configEpoch))return 0;
        delay=(std::min)(delay,(std::min)(ULONGLONG{250},ULONGLONG{30000}-total));
    } else if(state.phase=="game-wait"||state.phase=="command-wait"||state.phase=="confirm-wait"||state.phase=="interaction-wait"||state.phase=="settle-wait"||state.phase=="session-wait") {
        if(state.phase=="game-wait") {
            if(total>=30000)return 0;
            delay=(std::min)(delay,ULONGLONG{30000}-total);
        }
        const auto due=(std::max)(state.due,state.submitRetryAt);
        if(now>=due){
            // Dispatch may still be waiting for the window to settle ingress.
            return g_sleepPowerDispatch.pendingSuspend()?(std::min)(delay,ULONGLONG{250}):0;
        }
        delay=(std::min)(delay,due-now);
    }
    return delay;
}
static void tick() {
    if(!g_sleepRecoveryAutoPending.load(std::memory_order_acquire))return;
    const auto original=SleepSteamRecovery::capturedFor(currentPowerGeneration());
    unsigned long long gen=0,epoch=0;bool verify=false,submit=false,terminalRead=false,revokedProofOnly=false,continueFromCurrentFacts=false;json readinessNotice;std::string failure;
    std::string previousPhase;
    ULONGLONG previousStage=0,submitTick=0,submitArmed=0;
    std::uint64_t initialInspection=0;
    {
        std::lock_guard<std::mutex> lock(mx);
        const auto native=sharedWakeFactsLocked();
        const auto& kernelSleepEntry=native.kernelSleepEntry;
        gen=state.generation;epoch=state.configEpoch;
        const auto now=GetTickCount64();
        const auto beginSubmit=[&](bool checking){
            previousPhase=state.phase;
            previousStage=state.stageSince;submitTick=now;submitArmed=state.armed;
            if(previousPhase=="waiting"){
                if(++nextInitialInspection==0)++nextInitialInspection;
                initialInspection=state.queuedInitialInspection=nextInitialInspection;
            }
            state.phase=checking?"verifying":"inspecting";state.stageSince=now;state.submitRetryAt=0;
            submit=true;verify=checking;
        };
        const auto readiness=wakeReadinessLocked(gen,epoch);
        // Compare decision identity, never moving proofNow/age: repeated timers stay quiet.
        if(!state.wakeReadiness.is_object()||state.wakeReadiness.value("basis",std::string())!=readiness.value("basis",std::string())||
            state.wakeReadiness.value("sharedPowerLifecycle",std::string())!=readiness.value("sharedPowerLifecycle",std::string())||
            state.wakeReadiness.value("operationAllowed",false)!=readiness.value("operationAllowed",false)||
            state.wakeReadiness.value("rejectedGuard",json())!=readiness.value("rejectedGuard",json())||
            state.wakeReadiness.value("generation",0ULL)!=gen||state.wakeReadiness.value("configEpoch",0ULL)!=epoch)
            readinessNotice=readiness;
        state.wakeReadiness=readiness;
        const bool steamWakeUsable=flag(readiness,"operationAllowed");
        const bool awaitingWakeCommit=(state.phase=="waiting"||state.phase=="command-wait")&&flag(state.wakeAdmission,"kernelWakeConfirmed");
        // A queued first inspection has not taken ownership yet. Retiring its
        // number under mx prevents it from claiming a later same-generation offer.
        const bool parkablePhase=state.phase=="waiting"||state.phase=="command-wait"||
            (state.phase=="inspecting"&&state.queuedInitialInspection!=0);
        std::uint64_t retiringEvent=0;
        const auto retiring=state.wakeAdmission.value("eventFileTime",json());
        std::uint64_t admittedCompleted=0;
        const auto completedAtAdmission=state.wakeAdmission.value("completedEventFileTime",json());
        if(parkablePhase&&flag(state.wakeAdmission,"interactiveWakeConfirmed")&&
            state.wakeAdmission.value("source",std::string{})=="interactive-resume-committed-ready"&&
            retiring.is_string()&&ymcc::sleepsteam::unsignedDecimal(retiring.get<std::string>(),retiringEvent)&&
            completedAtAdmission.is_string()&&ymcc::sleepsteam::unsignedDecimal(completedAtAdmission.get<std::string>(),admittedCompleted)&&
            kernelSleepEntry.configEpoch==epoch&&
            state.wakeContinuation.parkInteractiveEntry(originalWakeIdentity(original),now,sgNowFileTime(),
                retiringEvent,admittedCompleted,kernelSleepEntry.eventFileTime,
                SleepSteamRecovery::originalTargetCurrent(original),zeroWakeActionsLocked())){
            state.phase="wake-proof-wait";state.reason="steam-entry-awaiting-current-interactive-wake";
            state.wakeAdmission["status"]="waiting-confirmed-kernel-wake";
            state.wakeAdmission["kernelWakeConfirmed"]=false;state.wakeAdmission["interactiveWakeConfirmed"]=false;
            g_sleepRecoveryAutoPending.store(false,std::memory_order_release);revokedProofOnly=true;continueFromCurrentFacts=true;
        }else if(sgSleepRetryActive()&&parkablePhase&&flag(state.wakeAdmission,"kernelWakeConfirmed")&&
            state.wakeAdmission.value("source",std::string{})=="kernel-power-107-target-5"&&
            retiring.is_string()&&ymcc::sleepsteam::unsignedDecimal(retiring.get<std::string>(),retiringEvent)&&
            state.wakeContinuation.park(originalWakeIdentity(original),now,sgNowFileTime(),107,retiringEvent,
                SleepSteamRecovery::originalTargetCurrent(original),zeroWakeActionsLocked())){
            // Keep seen-generation and the first deadlines while retry settles.
            state.phase="wake-proof-wait";state.reason="steam-retry-awaiting-new-final-wake";
            state.wakeAdmission["status"]="waiting-confirmed-kernel-wake";
            state.wakeAdmission["kernelWakeConfirmed"]=false;state.wakeAdmission["interactiveWakeConfirmed"]=false;
            g_sleepRecoveryAutoPending.store(false,std::memory_order_release);revokedProofOnly=true;
        }else if(proofSupersededLocked()&&sleepSteamRecoveryAllows(gen,epoch)){
            // The public owner retains only this exact unused episode. Neither
            // a newer entry nor an uncertain receipt refunds its first clocks.
            if(parkablePhase&&retiring.is_string()&&
                ymcc::sleepsteam::unsignedDecimal(retiring.get<std::string>(),retiringEvent)&&
                state.wakeContinuation.parkSupersededEntry(originalWakeIdentity(original),now,sgNowFileTime(),
                    retiringEvent,kernelSleepEntry.eventFileTime,
                    SleepSteamRecovery::originalTargetCurrent(original),zeroWakeActionsLocked())){
                state.phase="wake-proof-wait";state.reason="steam-new-entry-invalidated-wake-proof";
                state.wakeAdmission["status"]="waiting-confirmed-kernel-wake";
                state.wakeAdmission["kernelWakeConfirmed"]=false;state.wakeAdmission["interactiveWakeConfirmed"]=false;
                state.wakeAdmission["supersededByEntryFileTime"]=std::to_string(kernelSleepEntry.eventFileTime);
                g_sleepRecoveryAutoPending.store(false,std::memory_order_release);revokedProofOnly=true;continueFromCurrentFacts=true;
            }else failure=state.wakeAdmission.value("source",std::string{})=="pbt-resume-suspend-s3"?
                "steam-classic-wake-superseded":"steam-new-entry-after-action-no-replay";
        }
        if(revokedProofOnly){state.queuedInitialInspection=0;}else if(!failure.empty()){}else if(!sleepSteamRecoveryAllows(gen,epoch)||sgSleepRetryActive()||(!awaitingWakeCommit&&(g_powerLifecycle.load()==PowerLifecycle::Suspending||g_powerLifecycle.load()==PowerLifecycle::Suspended)))failure="cancelled-new-sleep-or-disabled";
        else if(now<state.armed||now-state.stageSince>45000)failure=state.submitRetryAt?"automatic-worker-queue-full":"automatic-worker-timeout";
        else if(now-state.armed>=ymcc::sleepsteam::kWakeObserveLimitMs)failure=state.submitRetryAt?"automatic-worker-queue-full":state.settling.reason.empty()?"steam-wake-stability-not-confirmed":state.settling.reason;
        else if(state.phase=="waiting") {
            if(now-state.armed>=30000)failure=state.submitRetryAt?"automatic-worker-queue-full":"steam-power-not-ready";
            else if(steamWakeUsable&&now>=state.submitRetryAt)beginSubmit(false);
        } else if(state.phase=="game-wait") {
            if(now-state.armed>=30000)failure=state.submitRetryAt?"automatic-worker-queue-full":"steam-original-game-sleep-release-timeout";
            else if(now>=state.due&&now>=state.submitRetryAt&&!g_sleepPowerDispatch.pendingSuspend()){
                const auto pause=SleepSteamRecovery::capturedPauseState(gen);
                if(!flag(pause,"available")||flag(pause,"manualPauseHeld"))failure="steam-original-game-pause-state-changed";
                else if(flag(pause,"waitForSleepRelease"))state.due=now+750;
                else if(steamWakeUsable)beginSubmit(false);
                else state.due=now+250; // Short readiness wait, never an overdue busy loop.
            }
        } else if(state.phase=="settle-wait"&&now-state.armed>=ymcc::sleepsteam::kWakeObserveLimitMs) {
            failure=state.settling.reason.empty()?"steam-wake-stability-not-confirmed":state.settling.reason;
        } else if((state.phase=="command-wait"||state.phase=="confirm-wait"||state.phase=="interaction-wait"||state.phase=="settle-wait"||state.phase=="session-wait")&&now>=state.due&&now>=state.submitRetryAt&&!g_sleepPowerDispatch.pendingSuspend()) {
            if(!steamWakeUsable){
                if((state.phase=="settle-wait"||state.phase=="confirm-wait")&&terminalInteractiveReadCurrentLocked(gen,epoch)){
                    beginSubmit(true);terminalRead=true;state.phase="terminal-reading";
                }else failure="steam-power-not-ready";
            }
            else beginSubmit(true);
        }
    }
    // The decision is already committed; diagnostics must not interrupt delivery or continuation.
    if(readinessNotice.is_object()){
        try{sgRecordFact("sleep-steam-wake-readiness",{{"generation",gen},{"readiness",readinessNotice},{"repairTriggered",false},{"healthVerified",false}});}catch(...){}
    }
    if(revokedProofOnly){
        try{sgRecordFact("sleep-steam-wake-proof-revoked-before-action",{{"generation",gen},
            {"repairTriggered",false},{"actionReplayAllowed",false},{"awaitingFreshFinalWake",true},{"healthVerified",false}});}catch(...){}
        notify();if(continueFromCurrentFacts)captureReady(gen);return;
    }
    if(!failure.empty()){finish(gen,epoch,"blocked",failure,json::object());return;}
    if(submit) {
        const bool finalObservation=previousPhase=="settle-wait"||previousPhase=="confirm-wait";
        if(poolSubmit([gen,epoch,verify,terminalRead,initialInspection,finalObservation,submitArmed,submitTick,previousPhase,previousStage]{
            runQueuedObservation(gen,epoch,verify,initialInspection,terminalRead,finalObservation,submitArmed,submitTick,previousPhase,previousStage);
        })){notify();return;}
        // A false return means the pool did not take ownership. Restore only
        // this offer; the same worker can retry on its existing wait deadline.
        std::lock_guard<std::mutex> lock(mx);
        if(g_sleepRecoveryAutoPending.load(std::memory_order_acquire)&&state.generation==gen&&state.configEpoch==epoch&&
           state.armed==submitArmed&&state.stageSince==submitTick&&state.phase==(terminalRead?"terminal-reading":verify?"verifying":"inspecting")&&
           state.queuedInitialInspection==initialInspection){
            state.queuedInitialInspection=0;
            state.phase.swap(previousPhase);state.stageSince=previousStage;
            const auto now=GetTickCount64();
            state.submitRetryAt=now+(std::min)(ULLONG_MAX-now,ULONGLONG{ymcc::sleepsteam::kWakePollMs});
        }
    }
}
}
static bool sleepSteamWakeOperationAllows(unsigned long long generation,unsigned long long configEpoch){return SleepRecoveryAuto::wakeOperationAllows(generation,configEpoch);}
static void sleepRecoveryAutoCloseSuspendEpisode(){SleepSteamRecovery::closeSuspendEpisode();}
static void sleepRecoveryAutoPrepareSuspend(ULONGLONG originalBoundary=0,
    ULONGLONG originGeneration=currentPowerGeneration(),
    PowerLifecycle originLifecycle=g_powerLifecycle.load(std::memory_order_acquire)) {
    SleepSteamRecovery::prepareSuspend(originalBoundary,originGeneration,originLifecycle);
}
static void sleepRecoveryAutoCancelPreparedSuspend(){SleepSteamRecovery::cancelPreparedSuspend();}
static void sleepRecoveryAutoCommitPreparedSuspend(unsigned long long generation,ULONGLONG originalBoundary) {
    SleepSteamRecovery::captureSuspend(generation,{},originalBoundary,true);
}
static void sleepRecoveryAutoCaptureSuspend(unsigned long long generation,ULONGLONG originalBoundary=0) noexcept {
    // Steam capture may already have accepted work when it fails. Let the
    // remaining consumers and the shared Suspend queue continue without replay.
    const auto consume=[generation](const char* name,auto&& run) noexcept {
        try{run();}catch(...){try{
            sgRecordFact("sleep-suspend-consumer-failed",{{"consumer",name},{"generation",generation},
                {"businessCompletionProved",false},{"automaticReplay",false}});
        }catch(...){} }
    };
    consume("steam-original-capture",[&]{SleepSteamRecovery::captureSuspend(generation,{},originalBoundary);});
    consume("steam-wake-fact-join",[&]{SleepRecoveryAuto::captureReady(generation);});
    consume("steam-original-recovery",[&]{steamOriginalRecoverySuspend(generation);});
}
static void sleepRecoveryAutoArm(unsigned long long generation){SleepSteamRecovery::closeSuspendEpisode();SleepRecoveryAuto::arm(generation);steamOriginalRecoveryWake(generation);}
static void sleepRecoveryAutoRecordKernelWake(unsigned long long generation,int eventId,int reason,int targetState,ULONGLONG eventFileTime){SleepRecoveryAuto::recordKernelWake(generation,eventId,reason,targetState,eventFileTime);SleepRecoveryAuto::captureReady(generation);steamOriginalRecoveryPowerReady(generation);}
static void sleepRecoveryAutoInteractiveResume(unsigned long long generation,int code,ULONGLONG receiptTick){SleepRecoveryAuto::recordInteractiveResume(generation,code,receiptTick);SleepRecoveryAuto::captureReady(generation);steamOriginalRecoveryPowerReady(generation);}
static void sleepRecoveryAutoPowerReady(unsigned long long generation){SleepRecoveryAuto::powerReady(generation);steamOriginalRecoveryPowerReady(generation);}
static void sleepRecoveryAutoGameReleased(unsigned long long generation){
    std::lock_guard<std::mutex> lock(SleepRecoveryAuto::mx);
    auto& state=SleepRecoveryAuto::state;
    if(g_sleepRecoveryAutoPending.load(std::memory_order_acquire)&&state.generation==generation&&
        state.phase=="game-wait"&&sleepRecoveryAutoAllows(generation,state.configEpoch))
        state.due=GetTickCount64(); // Scheduling hint only; tick rereads the original lease.
}
static void sleepRecoveryAutoTick(){SleepRecoveryAuto::tick();}
static ULONGLONG sleepRecoveryAutoWaitMs(ULONGLONG now){return SleepRecoveryAuto::waitMs(now);}
