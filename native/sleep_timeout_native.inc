// Included by main.cpp after the existing sleep retry lifecycle. All state
// mutations and timers are UI-thread owned; completion facts are shared with callbacks.
#include "sleep_kernel_cycle_native.inc"
static ymcc::sleeptimeout::Window g_sgSleepTimeoutWindow;
static ymcc::sleeppower::KernelCycleIdentity g_sgSleepTimeoutButtonIdentity;
static ULONGLONG sgSleepTimeoutSuccessfulExitTime() {
    return g_sgKernelSystemWake.load(std::memory_order_acquire);
}
// Only the public final 507 handler can bind this age proof. It neither
// changes the live intent/lease nor makes a PBT receipt into a wake fact.
struct SgContinuedWake {
    ULONGLONG generation=0,sequence=0,entry=0,exit=0,origin=0;
    int reason=-1;
};
static SgContinuedWake g_sgContinuedWake;
static ULONGLONG sgContinuedWakeOrigin(const SgContinuedWake& wake) {
    const auto boundary=g_sleepPowerDispatch.latestSleepBoundary();
    if(!wake.entry||!wake.sequence||boundary.sequence!=wake.sequence||boundary.type!=PBT_APMSUSPEND ||
       g_sleepPowerDispatch.pendingSuspend()||g_sgTask.generation!=wake.generation||g_sgTask.mode!=SgSleepMode::S3||
       !g_sgRepairEligible||g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire)!=boundary.fileTime100ns||
       !boundary.fileTime100ns||g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire)>=boundary.fileTime100ns)
        return 0;
    const auto entry=g_sgKernelCycles.continuedUserEntry(wake.generation,boundary.fileTime100ns,wake.entry,
        wake.exit,wake.reason,SG_S0_ENTRY_FAILURE_WINDOW_MS);
    if(!entry.at||g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire)!=entry.at ||
       sgUserWakeCancelsSleepIntent(entry.at,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire))||
       sgSleepTimeoutSuccessfulExitTime()>=entry.at ||
       g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire)!=wake.entry||
       g_sgLastKernel507EventFileTime.load(std::memory_order_acquire)!=wake.exit||
       wake.sequence!=g_sleepPowerDispatch.observedSleepBoundarySequence()||wake.generation!=currentPowerGeneration())return 0;
    return entry.at;
}
static void sgBindContinuedWake(int reason,ULONGLONG at) {
    const auto generation=currentPowerGeneration();
    if(g_sgContinuedWake.generation==generation||!at||at>sgNowFileTime())return;
    SgContinuedWake wake{generation,g_sleepPowerDispatch.observedSleepBoundarySequence(),
        g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire),at,0,reason};
    wake.origin=sgContinuedWakeOrigin(wake);
    if(wake.origin)g_sgContinuedWake=wake;
}
static bool sgContinuedWakeAge(ULONGLONG& age) {
    age=0;
    const auto& wake=g_sgContinuedWake;
    if(!wake.origin||wake.generation!=currentPowerGeneration())return true;
    if(sgContinuedWakeOrigin(wake)!=wake.origin)return false;
    age=(wake.exit-wake.origin)/10000ULL;
    return true;
}
// UI-owned observation only. PBT is never a physical-button action permit.
// The existing timer and pool are used once; there is no standby poller.
struct SgSleepTimeoutOriginalJob {
    ymcc::sleeppower::SharedPowerV1 power;
    ymcc::sleeppower::ReverseKernelCycle history;
    ymcc::sleeppower::KernelCycleIdentity entryIdentity;
    ymcc::sleeppower::KernelCycleResult originalEvidence=ymcc::sleeppower::KernelCycleResult::Unknown;
    ULONGLONG observed=0,intent=0,closed=0,entry=0,completionDueTick=0,completedTick=0;
    DWORD error=ERROR_SUCCESS;
    std::atomic<bool> complete{false},retired{false};
    // UI only. The worker publishes its independent bounded batch via complete.
    ULONGLONG liveEntry=0;
    ymcc::sleeppower::OriginalKernelCycle admitted;
};
struct SgSleepTimeoutObservation {
    ULONGLONG generation=0,origin=0,lastGeneration=0;
    ULONGLONG latestCheck=0;
    // UI-only evidence. The same timer ID also handles source completions and
    // stale messages. A handler visit alone cannot prove a deadline or a wake.
    struct Delivery {
        ULONGLONG visits=0,firstTick=0,lastTick=0,expired506=0;
    } delivery;
    // Only for expiry vetoes. Never advance a timer or authorize dispatch.
    ULONGLONG noteCheck(ULONGLONG now) noexcept {
        latestCheck=(std::max)(latestCheck,now);
        return latestCheck;
    }
    bool waiting=false,joined=false,classificationSettled=false;
    std::shared_ptr<SgSleepTimeoutOriginalJob> job;
    void retireJob() noexcept {
        if(job)job->retired.store(true,std::memory_order_release);
        job.reset();
    }
};
static SgSleepTimeoutObservation g_sgSleepTimeoutObservation;
static ULONGLONG g_sgSleepTimeoutGeneration=0;
// Continuation ticket only; the public classifier retains its first deadline.
static ULONGLONG g_sgSleepTimeoutClassificationGeneration=0,g_sgSleepTimeoutClassificationOrigin=0;
static ymcc::sleeppower::SharedPowerV1 g_sgSleepTimeoutClassificationPower;

// Original timeout owner only: a staged lineage is not a power scope or action.
struct SgSleepTimeoutReentry {
    ULONGLONG origin=0,from=0,to=0;
    ymcc::sleeppower::Dispatch::Receipt receipt;
    bool pending=false,adopted=false,publicationDeferred=false;
};
static SgSleepTimeoutReentry g_sgSleepTimeoutReentry;
static ULONGLONG g_sgSleepTimeoutAdoptedEntry=0;
static ULONGLONG g_sgSleepTimeoutOriginalNativeBoundary=0,g_sgSleepTimeoutEvidenceEndTick=0;
static ULONGLONG g_sgSleepTimeoutEvidenceEntry=0;
static ULONGLONG g_sgSleepTimeoutPendingExitTick=0;
static ULONGLONG g_sgSleepTimeoutPendingSuccessorExit=0;
// Original Native callback cache; window retirement cannot erase source facts.
static void sgResetKernelPowerIntervalObservations() noexcept {
    g_sgKernelCycles.reset();
    g_sgContinuedWake={};
}
static void sgSleepTimeoutClearReentry() noexcept {
    g_sgSleepTimeoutAdoptedEntry=0;
    g_sgSleepTimeoutReentry={};

}
static ymcc::sleeppower::KernelEntryAdmission sgSleepTimeoutRecordKernel(int id,int reason,ULONGLONG at,ULONGLONG generation,
                                       bool continuing=false,bool sessionEnded=false,
                                       ymcc::sleeppower::KernelCycleIdentity identity={},
                                       bool nativeSuspendBoundary=false,ymcc::sleeppower::AcSplitAccounting acSplit={}) noexcept {
    const auto observed=sgNowFileTime();
    ymcc::sleeppower::KernelCycleSample sample{at<=observed?at:0,generation,reason,0,continuing,sessionEnded,0,identity};
    // Historical replay never admits a 506 at this ingress.
    if(id==506&&reason==1)sample.noteButtonClock(GetTickCount64(),observed);
    sample.acSplit=acSplit;
    return g_sgKernelCycles.record(id,sample,nativeSuspendBoundary);
}
// Preserve the monotonic time fence for general cancellation. The window
// separately requires a generation-bound receipt to authorize recovery.
[[maybe_unused]] static void sgRecordOriginalButtonWake(ULONGLONG at,ULONGLONG generation) {
    if(generation==currentPowerGeneration()&&g_sgKernelCycles.recordOriginalButtonWake(at,generation))
        sgPublishSleepEventTime(g_sgOriginalPowerButtonWakeFileTime,at);
}
static void sgSleepTimeoutStageReentry(ULONGLONG generation,const ymcc::sleeppower::Dispatch::Receipt& receipt) {
    const auto origin=g_sgSleepTimeoutWindow.origin,from=g_sgSleepTimeoutGeneration;
    g_sgSleepTimeoutReentry={};
    if(!sgModernStandbyRepairSupported()||!g_sgSleepTimeoutWindow.waiting||g_sgSleepTimeoutWindow.requested||!origin||!from||
       from==~ULONGLONG{0}||generation!=from+1||generation!=currentPowerGeneration()||
       g_sgTask.generation!=generation||g_sgTask.mode!=SgSleepMode::S3||!g_sgRepairEligible||
       receipt.type!=PBT_APMSUSPEND||!receipt.sequence||!receipt.tick||
       !receipt.fileTime100ns||receipt.fileTime100ns<origin||
       receipt.fileTime100ns-origin>SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL||
       g_sleepPowerDispatch.latestSleepBoundary().sequence!=receipt.sequence||
       g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire)!=origin)return;
    g_sgSleepTimeoutReentry={origin,from,generation,receipt,true,false};
}
static bool sgSleepTimeoutReentryClassicVeto(const SgSleepTimeoutReentry& link) noexcept {
    return g_sgKernelCycles.unclassifiedClassicResumeAfter(link.origin,link.from)||
        g_sgKernelCycles.unclassifiedClassicResumeAfter(link.origin,link.to);
}
static bool sgSleepTimeoutReentryPending() {
    const auto& link=g_sgSleepTimeoutReentry;
    return link.pending&&sgModernStandbyRepairSupported()&&g_sgSleepTimeoutWindow.waiting&&!g_sgSleepTimeoutWindow.requested&&
        link.origin==g_sgSleepTimeoutWindow.origin&&link.from==g_sgSleepTimeoutGeneration&&
        link.to==currentPowerGeneration()&&!g_sleepPowerDispatch.pendingSuspend()&&
        g_sleepPowerDispatch.latestSleepBoundary().sequence==link.receipt.sequence&&
        g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire)==link.origin&&
        g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire)<link.origin&&
        !sgUserWakeCancelsSleepIntent(link.origin,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire))&&
        !sgSleepTimeoutReentryClassicVeto(link)&&
        !sgSleepTimeoutSuccessAfter(link.origin)&&g_guardEnabled&&g_sgRetrySleepTimeout&&
        !g_exitRequested.load(std::memory_order_acquire);
}
static bool sgButtonEntryConflicted(ULONGLONG at) {
    return g_sgKernelCycles.conflictsWithButton(at,{});
}
static bool sgKernelPowerWakePredatesLatestEntry(int,ULONGLONG at,ULONGLONG* laterEntry) {
    if(!at)return false;
    auto latest=g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire);
    const auto recorded=g_sgKernelCycles.latest().entry;
    if(recorded.generation&&recorded.at>latest)latest=recorded.at;
    if(at>=latest)return false;
    if(laterEntry)*laterEntry=latest;
    return true;
}
static bool sgSleepTimeoutDeferReentryPublication() {
    if(!sgSleepTimeoutReentryPending())return false;
    auto& link=g_sgSleepTimeoutReentry;
    const auto [entry,exit]=g_sgKernelCycles.latest();
    if((entry.generation!=link.from&&entry.generation!=link.to)||(exit.generation!=link.from&&exit.generation!=link.to)||entry.reason<0||entry.reason==1||entry.reason==3||
       exit.continuing||exit.reason==1||exit.reason==20||!exit.at||exit.at<link.origin||
       entry.at<=exit.at||entry.at<=g_sgSleepTimeoutAdoptedEntry||exit.at<g_sgSleepTimeoutAdoptedEntry||
       entry.at>link.receipt.fileTime100ns||
       g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire)>=entry.at)return false;
    link.publicationDeferred=true;return true;
}
static bool sgSleepTimeoutAdoptReentry() {
    auto& link=g_sgSleepTimeoutReentry;
    if(!link.pending||!sgModernStandbyRepairSupported()||link.origin!=g_sgSleepTimeoutWindow.origin||
       link.from!=g_sgSleepTimeoutGeneration||link.to!=currentPowerGeneration()||
       g_sleepPowerDispatch.pendingSuspend()||g_sleepPowerDispatch.latestSleepBoundary().sequence!=link.receipt.sequence||
       g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire)!=link.origin||
       g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire)>=link.origin||
       sgUserWakeCancelsSleepIntent(link.origin,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire))||
       sgSleepTimeoutReentryClassicVeto(link)||
       sgSleepTimeoutSuccessAfter(link.origin)||!g_guardEnabled||!g_sgRetrySleepTimeout||
       g_exitRequested.load(std::memory_order_acquire))return false;
    const auto [entry,exit]=g_sgKernelCycles.latest();
    // Original source order, not journal/GUI order. A bare/unclassified or
    // unrelated newer Suspend has no matching pre-receipt platform interval.
    if((entry.generation!=link.from&&entry.generation!=link.to)||(exit.generation!=link.from&&exit.generation!=link.to)||entry.reason<0||entry.reason==1||entry.reason==3||
       exit.continuing||exit.reason==1||exit.reason==20||!exit.at||exit.at<link.origin||
       entry.at<=exit.at||entry.at<=g_sgSleepTimeoutAdoptedEntry||exit.at<g_sgSleepTimeoutAdoptedEntry||
       entry.at>link.receipt.fileTime100ns||
       g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire)!=entry.at)return false;
    link.pending=false;link.adopted=true;
    g_sgSleepTimeoutAdoptedEntry=entry.at;
    g_sgSleepTimeoutGeneration=link.to;
    // No Window::arm, timer registration, action charge or game operation.
    return true;
}
static bool sgSleepTimeoutReentryCurrent() {
    const auto& link=g_sgSleepTimeoutReentry;
    return !link.adopted||(link.origin==g_sgSleepTimeoutWindow.origin&&link.to==currentPowerGeneration()&&
        g_sleepPowerDispatch.latestSleepBoundary().sequence==link.receipt.sequence&&
        !g_sleepPowerDispatch.pendingSuspend()&&
        !sgSleepTimeoutReentryClassicVeto(link)&&
        g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire)==link.origin);
}

static bool sgSleepTimeoutObservationRecoveryVeto(ULONGLONG intent,ULONGLONG generation) {
    // The original button receipt can precede both the general wake fence
    // and delivery of the user 506. It only revokes this observation.
    return (intent&&g_sgOriginalPowerButtonWakeFileTime.load(std::memory_order_acquire)>=intent)||
        (intent&&g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire)==intent&&
         sgButtonEntryConflicted(intent))||
        g_sgKernelCycles.unclassifiedClassicResumeAfter(intent,generation)||sgSleepTimeoutSuccessAfter(intent);
}
static bool sgSleepTimeoutObservationCurrent() {
    const auto& observation=g_sgSleepTimeoutObservation;
    const auto inherited=g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire);
    const bool originalTask=g_sgTask.generation==observation.generation&&
        g_sgTask.mode==SgSleepMode::S3&&g_sgRepairEligible;
    // Input/game resource completion is independent of this original deadline.
    // Only the same previously admitted observation may outlive its task.
    const bool taskHeld=originalTask || (observation.classificationSettled&&g_sgTask.generation==0);
    return observation.waiting&&observation.origin&&observation.generation==currentPowerGeneration()&&sgModernStandbyRepairSupported()&&
        taskHeld&&g_guardEnabled&&g_sgRetrySleepTimeout&&!g_exitRequested.load(std::memory_order_acquire)&&
        inherited&&inherited<=observation.origin&&observation.origin-inherited<=SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL&&
        g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire)<inherited&&
        !sgKernelPowerWakePredatesLatestEntry(0,observation.origin,nullptr)&&
        !sgUserWakeCancelsSleepIntent(inherited,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire))&&
        !sgSleepTimeoutObservationRecoveryVeto(inherited,observation.generation);
}
static bool sgSleepTimeoutObservationHeld(unsigned long long generation) {
    return generation&&generation==currentPowerGeneration()&&generation==g_sgSleepTimeoutObservation.generation&&
        (sgSleepTimeoutObservationCurrent()||
         (g_sgSleepTimeoutObservation.joined&&g_sgSleepTimeoutWindow.active()&&sgSleepTimeoutCurrent()));
}
static bool sgSleepTimeoutSettleClassification(unsigned long long generation) {
    if(!sgSleepTimeoutObservationHeld(generation))return false;
    g_sgSleepTimeoutObservation.classificationSettled=true;
    return true;
}
static bool sgSleepTimeoutJoinEntry(int reason,ULONGLONG original) {
    auto& observation=g_sgSleepTimeoutObservation;
    if(reason!=1||!original||!observation.classificationSettled||
       !sgSleepTimeoutObservationHeld(currentPowerGeneration()))return false;
    if(g_sgSleepTimeoutWindow.active())return original==g_sgSleepTimeoutWindow.origin;
    if(original>observation.origin||observation.origin-original>SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL||
       original<=g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire)||
       g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire)!=original||
       sgUserWakeCancelsSleepIntent(original,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire))||
       sgSleepTimeoutSuccessAfter(original))return false;
    const auto generation=observation.generation,observed=observation.origin;
    // A 107 between the original entry and the provisional receipt can
    // invalidate this settled observation without reopening the resource task.
    if(sgSleepTimeoutObservationRecoveryVeto(original,generation)){
        sgSleepTimeoutStop("observation-original-recovery-veto");
        return true;
    }
    g_sgLastPowerButtonSleepIntentFileTime.store(original,std::memory_order_release);
    sgSleepTimeoutArm(reason,original);
    // The arm notification can yield to another generation's observation.
    if(observation.generation==generation&&observation.origin==observed&&
       observation.waiting&&!g_sgSleepTimeoutWindow.active()&&
       !(observation.job&&observation.job->liveEntry==original&&!observation.job->admitted.entry))
        sgSleepTimeoutStop("settled-original-not-armed");
    // This exact original was consumed even if final action admission failed.
    // It must never fall through to re-open the completed public resource task.
    return true;
}
static void sgSleepTimeoutObserveSuspend() {
    const auto generation=currentPowerGeneration();
    const auto origin=g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire);
    const auto scopeCurrent=[&]{
        return generation==currentPowerGeneration()&&g_sgTask.generation==generation&&g_sgTask.mode==SgSleepMode::S3&&
            g_sgRepairEligible&&g_guardEnabled&&g_sgRetrySleepTimeout&&!g_exitRequested.load(std::memory_order_acquire)&&sgModernStandbyRepairSupported()&&
            origin>g_sgTimeoutEnabledAfter.load(std::memory_order_acquire)&&
            origin&&g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire)==origin&&
            origin>g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire)&&
            !sgKernelPowerWakePredatesLatestEntry(0,origin,nullptr)&&
            !sgUserWakeCancelsSleepIntent(origin,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire))&&
            !sgSleepTimeoutObservationRecoveryVeto(origin,generation);
    };
    // The legacy entry high-water also admits Reason3; it is not button proof.
    // Only the original reason-bearing handler or this bounded read may arm.
    auto& observation=g_sgSleepTimeoutObservation;
    const auto canReserve=[&]{
        if(observation.lastGeneration==generation||!scopeCurrent())return false;
        const auto& window=g_sgSleepTimeoutWindow;
        if(!window.active())return true;
        // A confirmed completion may arrive before the UI retires its timer.
        // Never replace an issued request or restart an ongoing reentry.
        const auto completed=sgSleepTimeoutSuccessfulExitTime();
        return window.waiting&&!window.requested&&window.origin&&g_sgSleepTimeoutGeneration&&
            g_sgSleepTimeoutGeneration<generation&&window.origin<=completed&&completed<origin;
    };
    if(!canReserve())return;
    const auto now=sgNowFileTime();
    if(!canReserve()||now<origin||origin>(std::numeric_limits<ULONGLONG>::max)()-ymcc::sleeptimeout::Window::delayMs*10000ULL)return;
    sgSleepTimeoutStop("new-observed-suspend");
    if(!canReserve())return;
    observation.generation=observation.lastGeneration=generation;
    observation.latestCheck=now;
    observation.origin=origin;observation.waiting=true;observation.joined=false;observation.classificationSettled=false;
    const auto elapsed=(now-origin)/10000ULL;
    const auto remaining=elapsed>=ymcc::sleeptimeout::Window::delayMs?1ULL:ymcc::sleeptimeout::Window::delayMs-elapsed;
    if(!g_hwnd||!SetTimer(g_hwnd,SG_SLEEP_TIMEOUT_TIMER_ID,static_cast<UINT>(remaining),nullptr)){
        sgSleepTimeoutStop("observation-timer-failed");return;
    }
    try{sgRecordFact("sleep-timeout-observation-armed",{{"generation",observation.generation},
        {"observedIntent100ns",origin},{"remainingMs",remaining},{"deadlineMs",ymcc::sleeptimeout::Window::delayMs},
        {"confirmedPhysicalButton",false},{"powerActionAuthorized",false},{"polling",false},
        {"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
}
static bool sgSleepTimeoutObservationDeadlineExpired(ULONGLONG origin,ULONGLONG now) noexcept {
    using Policy=ymcc::sleeptimeout::Window;
    // The evidence reader only accepts original 506 at or before this anchor.
    // Once even the provisional deadline has expired, a new read cannot permit repair.
    return origin&&now>=origin&&(now-origin)/Policy::unitsPerMs>=Policy::delayMs+Policy::dispatchGraceMs;
}
static bool sgSleepTimeoutWorkerCurrent(const SgSleepTimeoutOriginalJob& job) {
    return !job.retired.load(std::memory_order_acquire)&&
        sgModernStandbyRepairSupported()&&
        !sgUserWakeCancelsSleepIntent(job.intent,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire))&&
        !sgKernelPowerWakePredatesLatestEntry(0,job.observed,nullptr)&&
        !sgSleepTimeoutObservationRecoveryVeto(job.intent,job.power.generation);
}
static bool sgSleepTimeoutWorkerExpired(const SgSleepTimeoutOriginalJob& job) {
    const auto now=sgNowFileTime();
    return GetTickCount64()>=job.completionDueTick||now<job.observed||
        sgSleepTimeoutObservationDeadlineExpired(job.observed,now);
}
static void sgSleepTimeoutReadOriginal(const std::shared_ptr<SgSleepTimeoutOriginalJob>& job) {
    if(sgSleepTimeoutWorkerExpired(*job)){
        job->error=ERROR_TIMEOUT;
        return;
    }
    const auto result=sgReadOriginalKernelCycle(job->power,job->observed,job->closed,
        [&]{return sgSleepTimeoutWorkerCurrent(*job)&&!sgSleepTimeoutWorkerExpired(*job);});
    if(sgSleepTimeoutWorkerExpired(*job)){
        job->error=ERROR_TIMEOUT;
        return;
    }
    job->error=result.error;
    job->history=result.history;
    job->entry=result.fact.entry;
    job->entryIdentity=result.fact.identity;
    job->originalEvidence=result.fact.result;
}
static bool sgSleepTimeoutResolveObservation() {
    auto& observation=g_sgSleepTimeoutObservation;
    // An older timer can resume after a power read or diagnostic has yielded
    // to the next Suspend. Only retire the observation that entered this call.
    const auto generation=observation.generation,origin=observation.origin;
    auto expectedJob=observation.job;
    const auto sameObservation=[&]{return observation.generation==generation&&observation.origin==origin;};
    const auto ownsWaiting=[&]{return sameObservation()&&observation.waiting&&observation.job==expectedJob;};
    const auto current=[&]{return sgSleepTimeoutObservationCurrent()&&ownsWaiting();};
    const auto stop=[&](const char* reason){
        if(ownsWaiting())sgSleepTimeoutStop(reason);
        return false;
    };
    if(!current())return stop("observation-revoked");
    const auto now=sgNowFileTime();
    if(!current())return stop("observation-revoked");
    if(now<origin)return stop("observation-clock-rollback");
    if(sgSleepTimeoutObservationDeadlineExpired(origin,observation.noteCheck(now)))
        return stop("observation-dispatch-window-expired");
    const auto elapsed=(now-origin)/10000ULL;
    if(elapsed<ymcc::sleeptimeout::Window::delayMs){
        if(!SetTimer(g_hwnd,SG_SLEEP_TIMEOUT_TIMER_ID,static_cast<UINT>(ymcc::sleeptimeout::Window::delayMs-elapsed),nullptr))
            return stop("observation-timer-failed");
        return false;
    }
    if(!expectedJob){
        auto job=std::make_shared<SgSleepTimeoutOriginalJob>();
        if(!ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,job->power)||
           (job->power.flags&ymcc::sleeppower::kNotificationPending)||!current())
            return stop("observation-source-not-current");
        job->observed=origin;
        job->intent=g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire);
        job->closed=g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire);
        if(!job->intent||job->intent>job->observed||job->intent<=job->closed||
           job->observed-job->intent>SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL){
            return stop("observation-source-not-current");
        }
        const auto submitTick=GetTickCount64(),submitNow=sgNowFileTime();
        if(!ymcc::sleeppower::powerObservationCurrent(&readSharedSystemPower,job->power)||!current())
            return stop("observation-source-not-current");
        if(submitNow<now)return stop("observation-clock-rollback");
        if(sgSleepTimeoutObservationDeadlineExpired(job->observed,observation.noteCheck(submitNow))){
            return stop("observation-dispatch-window-expired");
        }
        using Policy=ymcc::sleeptimeout::Window;
        const auto horizon=Policy::delayMs+Policy::dispatchGraceMs-(submitNow-job->observed)/Policy::unitsPerMs;
        const auto completionMs=static_cast<UINT>((std::min)(horizon,std::uint64_t{2000}));
        job->completionDueTick=submitTick+completionMs;
        observation.job=job;
        expectedJob=job;
        const auto window=g_hwnd;
        if(!SetTimer(window,SG_SLEEP_TIMEOUT_TIMER_ID,completionMs,nullptr)||!poolTrySubmitExisting([job,window]{
            sgSleepTimeoutReadOriginal(job);job->completedTick=GetTickCount64();job->complete.store(true,std::memory_order_release);
            if(!g_exitRequested.load(std::memory_order_acquire)&&sgSleepTimeoutWorkerCurrent(*job)&&
               !sgSleepTimeoutWorkerExpired(*job))
                PostMessageW(window,WM_TIMER,SG_SLEEP_TIMEOUT_TIMER_ID,0);
        })){
            return stop("observation-source-unavailable");
        }
        try{sgRecordFact("sleep-timeout-original-source-requested",{{"generation",generation},
            {"observedIntent100ns",origin},{"maximumEvents",8},{"maximumSourceMs",1000},
            {"maximumCompletionMs",completionMs},{"oneShot",true},{"powerActionAuthorized",false},
            {"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
        return false;
    }
    const auto& job=expectedJob;
    if(!job->complete.load(std::memory_order_acquire)){
        const auto tick=GetTickCount64();
        if(tick<job->completionDueTick){
            if(!SetTimer(g_hwnd,SG_SLEEP_TIMEOUT_TIMER_ID,static_cast<UINT>(job->completionDueTick-tick),nullptr))
                return stop("observation-timer-failed");
        }else return stop("observation-source-expired");
        return false;
    }
    if(!job->completedTick||job->completedTick>=job->completionDueTick||GetTickCount64()>=job->completionDueTick){
        return stop("observation-source-expired");
    }
    const auto fact=job->liveEntry&&!job->error ?
        job->history.original(job->observed,job->closed,SG_S0_ENTRY_FAILURE_WINDOW_MS,job->liveEntry) :
        ymcc::sleeppower::OriginalKernelCycle{job->entry,job->originalEvidence,job->entryIdentity};
    if(job->error||fact.veto()||!fact.entry||
       !ymcc::sleeppower::powerObservationCurrent(&readSharedSystemPower,job->power)||!current()){
        if(!ownsWaiting())return false;
        try{sgRecordFact("sleep-timeout-original-source-rejected",{{"generation",generation},
            {"error",job->error},{"successOrManualVeto",fact.veto()},{"originalEntry100ns",fact.entry},
            {"originalEvidence",ymcc::sleeppower::kernelCycleResultLabel(fact.result)},
            {"powerActionAuthorized",false},{"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
        return stop("observation-original-unconfirmed-or-vetoed");
    }
    if(GetTickCount64()>=job->completionDueTick){
        return stop("observation-source-expired");
    }
    const auto validatedNow=sgNowFileTime();
    if(!ownsWaiting())return false;
    if(validatedNow<job->observed)return stop("observation-clock-rollback");
    if(sgSleepTimeoutObservationDeadlineExpired(job->observed,observation.noteCheck(validatedNow))){
        return stop("observation-dispatch-window-expired");
    }
    if(!ymcc::sleeppower::powerObservationCurrent(&readSharedSystemPower,job->power)||!current())
        return stop("observation-source-not-current");
    if(GetTickCount64()>=job->completionDueTick){
        return stop("observation-source-expired");
    }
    // Feed original Windows evidence through the existing native high-water
    // and refinement path. Neither observed wall time nor PBT becomes Reason1.
    if((job->liveEntry&&job->liveEntry!=fact.entry)||g_sgKernelCycles.conflictsWithButton(fact.entry,fact.identity))
        return stop("observation-button-entry-conflict");
    job->admitted=fact;
    sgRememberKernelSleepEntry(1,fact.entry);
    if(!ownsWaiting())return false;
    // A button exit can fall between the original 506 and the later PBT
    // receipt. Keep the entry witness but do not revive the ended intent.
    if(sgUserWakeCancelsSleepIntent(fact.entry,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire))||
       sgSleepTimeoutObservationRecoveryVeto(fact.entry,generation))
        return stop("observation-original-recovery-veto");
    if(observation.classificationSettled)sgSleepTimeoutJoinEntry(1,fact.entry);
    else{sgRefreshSleepTriggerOrigin();sgSleepTimeoutArm(1,fact.entry);}
    // Arm retires the read job. The timer must now belong to this exact entry.
    const auto ownsJoin=[&]{return sameObservation()&&observation.joined&&
        g_sgSleepTimeoutGeneration==generation&&g_sgSleepTimeoutWindow.origin==fact.entry;};
    if(!ownsJoin())return stop("observation-original-not-current");
    const bool joined=g_sgSleepTimeoutWindow.waiting&&sgSleepTimeoutCurrent();
    if(!ownsJoin())return false;
    // Arm preserves its standalone one-shot contract. This same timer delivery
    // consumes the overdue join immediately, so do not retain that extra tick.
    if(joined&&g_hwnd)KillTimer(g_hwnd,SG_SLEEP_TIMEOUT_TIMER_ID);
    if(!joined)sgSleepTimeoutStop("observation-original-not-current");
    return joined;
}


static void sgSleepTimeoutRetireClassification(const char* reason,unsigned long long generation) {
    // Stop clears the original entry. Resolve recovery ownership before retiring it.
    const auto origin=g_sgSleepTimeoutWindow.origin;
    const bool queued=g_sgTask.generation==generation&&sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::SleepTimeout;
    const bool deferRecovery=queued&&(sgSleepTimeoutSupersededByKernelEntry()||g_sleepPowerDispatch.pendingSuspend()||
        g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire)>g_sgTask.retryEntryFileTime||
        g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire)>g_sgTask.retryEntryFileTime||
        sgUnclassifiedKernelExitSupersedes(origin,origin));
    sgSleepTimeoutStop(reason);
    if(queued&&g_sgTask.generation==generation&&sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::SleepTimeout)
        sgCancelEntryFailureRetry(reason,SgRetryKind::SleepTimeout,deferRecovery);
}
static bool sgSleepTimeoutDeferClassification() {
    const auto generation=currentPowerGeneration();
    if(!sgResumeClassificationHeld(generation))return false;
    const auto origin=g_sgSleepTimeoutWindow.origin;
    const auto now=sgNowFileTime();
    if((g_sgSleepTimeoutWindow.requested||g_sgSleepTimeoutWindow.due(now))&&
       !g_sgSleepTimeoutWindow.canDispatchAt(now)){
        sgSleepTimeoutRetireClassification("timeout-dispatch-window-expired",generation);return true;
    }
    if(g_sgSleepTimeoutClassificationGeneration!=generation||g_sgSleepTimeoutClassificationOrigin!=origin){
        ymcc::sleeppower::SharedPowerV1 power;
        const bool powerCurrent=ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,power)&&
            power.generation==generation&&!(power.flags&ymcc::sleeppower::kNotificationPending);
        const auto ownsWindow=[generation,origin] {
            return g_sgSleepTimeoutGeneration==generation&&g_sgSleepTimeoutWindow.origin==origin;
        };
        // Kernel ingress can publish a button wake or Windows completion while the Reader runs.
        const bool intentCurrent=powerCurrent&&ownsWindow()&&sgSleepTimeoutCurrent()&&
            sgResumeClassificationHeld(generation);
        if(!ownsWindow())return true;
        if(!intentCurrent){
            sgSleepTimeoutRetireClassification("classification-source-revoked",generation);return true;
        }
        g_sgSleepTimeoutClassificationPower=power;
        g_sgSleepTimeoutClassificationGeneration=generation;
        g_sgSleepTimeoutClassificationOrigin=origin;
        try{sgRecordFact("sleep-timeout-classification-deferred",{{"generation",generation},
            {"originalHumanIntent100ns",origin},
            {"deadlineMs",ymcc::sleeptimeout::Window::delayMs},{"existingClassificationReused",true},
            {"deadlineRestarted",false},{"powerActionAuthorized",false},{"polling",false},
            {"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
    }
    return true;
}
// Duplicate resume deliveries and the original classification's Ready return
// may change phase/sequence. Only the existing Native suspend serial/generation,
// pending suspension and monotonic publication can revoke this continuation.
// This observation grants no action; the original sender captures again.
static bool sgSleepTimeoutClassificationPowerCurrent() noexcept {
    ymcc::sleeppower::SharedPowerV1 current;
    return ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,current)&&
        current.generation==g_sgSleepTimeoutClassificationPower.generation&&
        current.suspendSerial==g_sgSleepTimeoutClassificationPower.suspendSerial&&
        !(current.flags&ymcc::sleeppower::kNotificationPending)&&
        current.publicationRevision>=g_sgSleepTimeoutClassificationPower.publicationRevision;
}
static void sgSleepTimeoutClassificationComplete(unsigned long long generation) noexcept {
    if(!generation||g_sgSleepTimeoutClassificationGeneration!=generation)return;
    const auto origin=g_sgSleepTimeoutClassificationOrigin;
    g_sgSleepTimeoutClassificationGeneration=0;g_sgSleepTimeoutClassificationOrigin=0;
    const auto ownsWindow=[generation,origin] {
        return g_sgSleepTimeoutGeneration==generation&&g_sgSleepTimeoutWindow.origin==origin;
    };
    if(!ownsWindow())return;
    // Kernel callbacks can publish a button wake or Windows success while
    // reading shared power. Recheck the original intent before returning its timer.
    const bool powerCurrent=generation==currentPowerGeneration()&&sgSleepTimeoutCurrent()&&
        sgSleepTimeoutClassificationPowerCurrent();
    const auto now=sgNowFileTime();
    // The same generation can enter another suspend during clock acquisition.
    const bool intentCurrent=powerCurrent&&ownsWindow()&&sgSleepTimeoutClassificationPowerCurrent()&&
        ownsWindow()&&sgSleepTimeoutCurrent();
    if(!ownsWindow())return;
    if(!intentCurrent){
        try{sgSleepTimeoutRetireClassification("classification-return-revoked",generation);}catch(...){}
        return;
    }
    if(now<origin){
        try{sgSleepTimeoutRetireClassification("classification-return-clock-rollback",generation);}catch(...){}
        return;
    }
    if((g_sgSleepTimeoutWindow.requested||g_sgSleepTimeoutWindow.due(now))&&
       !g_sgSleepTimeoutWindow.canDispatchAt(now)){
        try{sgSleepTimeoutRetireClassification("timeout-dispatch-window-expired",generation);}catch(...){}
        return;
    }
    UINT_PTR timer=0;
    if(g_sgSleepTimeoutWindow.waiting)timer=SG_SLEEP_TIMEOUT_TIMER_ID;
    else if(g_sgSleepTimeoutWindow.requested&&sgSleepRetryActive()&&
            g_sgTask.retryKind==SgRetryKind::SleepTimeout&&g_sgRetryDueTick)timer=SG_RETRY_TIMER_ID;
    if(!timer)return;
    if(!g_hwnd||!SetTimer(g_hwnd,timer,1,nullptr)){
        try{sgSleepTimeoutRetireClassification("classification-return-timer-failed",generation);}catch(...){}
        return;
    }
    try{sgRecordFact("sleep-timeout-classification-returned",{{"generation",generation},
        {"originalHumanIntent100ns",g_sgSleepTimeoutWindow.origin},{"deadlineRestarted",false},
        {"scheduledRetryContinued",timer==SG_RETRY_TIMER_ID},{"powerActionAuthorized",false},
        {"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
}

static void sgSleepTimeoutStop(const char* reason,const char* handoffVetoAtStop) noexcept {
    g_sgSleepTimeoutOriginalNativeBoundary=g_sgSleepTimeoutEvidenceEndTick=g_sgSleepTimeoutEvidenceEntry=0;
    g_sgSleepTimeoutPendingExitTick=g_sgSleepTimeoutPendingSuccessorExit=0;
    sgSleepTimeoutClearReentry();
    sgCancelRetryAdmission(SgRetryKind::SleepTimeout);
    // Retire only this settled original, including a newer Native cycle whose
    // admitted origin is strictly later. Never close at collection/current time.
    const auto settledGeneration=g_sgSleepTimeoutObservation.generation;
    const auto currentGeneration=currentPowerGeneration();
    const auto settledOrigin=g_sgSleepTimeoutObservation.origin;
    const auto nextOrigin=g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire);
    if(g_sgSleepTimeoutObservation.classificationSettled&&settledOrigin&&settledGeneration&&
       (settledGeneration==currentGeneration ||
        (settledGeneration<currentGeneration&&nextOrigin>settledOrigin)))
        sgPublishSleepEventTime(g_sgClosedSleepIntentFileTime,settledOrigin);
    const bool active=g_sgSleepTimeoutWindow.active()||g_sgSleepTimeoutObservation.waiting;
    const auto origin=g_sgSleepTimeoutWindow.active()?g_sgSleepTimeoutWindow.origin:g_sgSleepTimeoutObservation.origin;
    const auto originGeneration=g_sgSleepTimeoutWindow.active()?g_sgSleepTimeoutGeneration:settledGeneration;
    const auto delivery=g_sgSleepTimeoutObservation.delivery;
    const auto expiryCheck=g_sgSleepTimeoutObservation.latestCheck;
    // A delayed provisional timer can expire without ever receiving a 506.
    // Keep its clock separate from an actual Windows entry and from wake proof.
    const bool expiredObservation=g_sgSleepTimeoutObservation.waiting&&!g_sgSleepTimeoutWindow.active()&&
        reason&&std::string_view(reason)=="observation-dispatch-window-expired"&&
        sgSleepTimeoutObservationDeadlineExpired(settledOrigin,expiryCheck);
    const char* phase=g_sgSleepTimeoutWindow.requested?"requested":
        g_sgSleepTimeoutWindow.waiting?"armed":"observation";
    g_sgSleepTimeoutObservation.delivery={};
    const auto buttonWake=g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire);
    const auto systemCompletion=sgSleepTimeoutSuccessfulExitTime();
    g_sgSleepTimeoutObservation.waiting=false;g_sgSleepTimeoutObservation.joined=false;g_sgSleepTimeoutObservation.classificationSettled=false;
    g_sgSleepTimeoutObservation.retireJob();g_sgSleepTimeoutGeneration=0;g_sgSleepTimeoutClassificationGeneration=0;g_sgSleepTimeoutClassificationOrigin=0;
    g_sgSleepTimeoutWindow.retire();
    g_sgSleepTimeoutButtonIdentity={};
    if(g_hwnd)KillTimer(g_hwnd,SG_SLEEP_TIMEOUT_TIMER_ID);
    if(active)try {sgRecordFact("sleep-timeout-stopped",{{"reason",reason?reason:"unknown"},
        {"originalHumanIntent100ns",origin},{"detailLogsRequired",false},{"mandatoryEvidence",true},
        {"handoffVetoAtStop",handoffVetoAtStop?json(handoffVetoAtStop):json(nullptr)},
        {"timerDeliveryV1",{
            {"phaseAtStop",phase},{"handlerVisits",delivery.visits},
            {"firstHandlerTickMs",delivery.visits?json(delivery.firstTick):json(nullptr)},
            {"lastHandlerTickMs",delivery.visits?json(delivery.lastTick):json(nullptr)},
            {"observationExpiryCheck100ns",expiredObservation?json(std::to_string(expiryCheck)):json(nullptr)},
            {"observationElapsedMs",expiredObservation?json((expiryCheck-settledOrigin)/ymcc::sleeptimeout::Window::unitsPerMs):json(nullptr)},
            {"expiredEntryFileTime100ns",delivery.expired506?json(std::to_string(delivery.expired506)):json(nullptr)},
            {"expiryCheck100ns",delivery.expired506?json(std::to_string(expiryCheck)):json(nullptr)}}},
        {"retirementEvidence",{
            {"originGeneration",originGeneration},{"currentGeneration",currentGeneration},
            {"buttonWake100ns",sgUserWakeCancelsSleepIntent(origin,buttonWake)?json(buttonWake):json(nullptr)},
            {"systemCompletion100ns",origin&&systemCompletion>=origin?json(systemCompletion):json(nullptr)}}}});}catch(...){}
}
static ULONGLONG sgSleepTimeoutOriginalIntent() {
    return g_sgSleepTimeoutWindow.active()?g_sgSleepTimeoutWindow.origin:0;
}
static ULONGLONG sgSleepTimeoutOwnedOriginalIntent() {
    return g_sgSleepTimeoutGeneration==currentPowerGeneration() ? sgSleepTimeoutOriginalIntent() : 0;
}
static bool sgSleepTimeoutOvertakenByNativeSuspend(ULONGLONG origin) {
    if(!origin||g_sgSleepTimeoutReentry.adopted||
       g_sleepPowerDispatch.observedSleepBoundarySequence()==g_sgSleepTimeoutOriginalNativeBoundary)return false;
    const auto boundary=g_sleepPowerDispatch.latestActualSuspend();
    using Policy=ymcc::sleeptimeout::Window;
    // The original 506 can precede its matching early suspend notification.
    // A new actual suspend at or after the deadline cannot become the sender's baseline.
    return boundary.type==PBT_APMSUSPEND&&boundary.sequence>g_sgSleepTimeoutOriginalNativeBoundary&&
        boundary.fileTime100ns>=origin&&
        (boundary.fileTime100ns-origin)/Policy::unitsPerMs>=Policy::delayMs;
}
static bool sgSleepTimeoutSupersededByKernelEntry() {
    // The public time can lag the journal; an adopted continuation still owns
    // its exact entry, not the time when the dispatcher began preparing.
    const auto ownedEntry=g_sgSleepTimeoutAdoptedEntry?g_sgSleepTimeoutAdoptedEntry:g_sgSleepTimeoutWindow.origin;
    return sgKernelPowerWakePredatesLatestEntry(0,ownedEntry,nullptr);
}
static bool sgSleepTimeoutCurrent() {
    if(g_sgSleepTimeoutEvidenceEndTick||!sgModernStandbyRepairSupported())return false;
    if(g_sgSleepTimeoutGeneration!=currentPowerGeneration())sgSleepTimeoutAdoptReentry();
    if(!sgSleepTimeoutReentryCurrent())return false;
    const auto origin=g_sgSleepTimeoutWindow.origin;
    const auto inherited=g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire);
    if(origin<=g_sgTimeoutEnabledAfter.load(std::memory_order_acquire))return false;
    return g_sgSleepTimeoutWindow.active()&&origin&&g_sgSleepTimeoutGeneration==currentPowerGeneration()&&g_guardEnabled&&g_sgRetrySleepTimeout&&
        !g_exitRequested.load(std::memory_order_acquire)&&
        // The independent old wake guard may retire its own marker after an
        // early automatic wake. It cannot erase this separately enabled deadline.
        (inherited==0||inherited==origin)&&
        g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire)<origin&&
        !sgSleepTimeoutOvertakenByNativeSuspend(origin)&&
        !sgSleepTimeoutSupersededByKernelEntry()&&
        !g_sgKernelCycles.conflictsWithButton(origin,g_sgSleepTimeoutButtonIdentity)&&
        // Unlike wake retry, timeout has no classified exit to compare against.
        !sgUnclassifiedKernelExitSupersedes(origin,origin)&&
        !sgUserWakeCancelsSleepIntent(origin,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire))&&
        !g_sgKernelCycles.unclassifiedClassicResumeAfter(origin,g_sgSleepTimeoutGeneration)&&
        !sgSleepTimeoutSuccessAfter(origin)&&
        (!g_sgSleepTimeoutAdoptedEntry||!sgSleepTimeoutSuccessAfter(g_sgSleepTimeoutAdoptedEntry));
}
static void sgSleepTimeoutResumeDeferredReentry() {
    auto& link=g_sgSleepTimeoutReentry;
    if(!link.publicationDeferred)return;
    const auto origin=g_sgSleepTimeoutWindow.origin;
    const auto ownsWaitingWindow=[origin] {
        return g_sgSleepTimeoutWindow.waiting&&g_sgSleepTimeoutWindow.origin==origin;
    };
    if(!ownsWaitingWindow())return;
    const bool current=sgSleepTimeoutCurrent();
    if(!ownsWaitingWindow())return;
    if(!current){
        if(sgSleepTimeoutDeferReentryPublication()||!ownsWaitingWindow())return;
        sgSleepTimeoutStop("deferred-reentry-revoked");return;
    }
    link.publicationDeferred=false;
    const bool stillAllowed=sgPowerButtonSleepMode()==SgSleepMode::S3&&ownsWaitingWindow()&&sgSleepTimeoutCurrent();
    if(!ownsWaitingWindow())return;
    if(!stillAllowed){sgSleepTimeoutStop("deferred-reentry-setting-veto");return;}
    const auto now=sgNowFileTime();
    if(!ownsWaitingWindow())return;
    const bool currentAfterClock=sgSleepTimeoutCurrent();
    if(!ownsWaitingWindow())return;
    if(!currentAfterClock){sgSleepTimeoutStop("deferred-reentry-revoked");return;}
    if(now<origin){sgSleepTimeoutStop("deferred-reentry-clock-rollback");return;}
    const auto delay=(std::max)(1ULL,static_cast<ULONGLONG>(g_sgSleepTimeoutWindow.remainingMs(now)));
    const bool armed=g_hwnd&&SetTimer(g_hwnd,SG_SLEEP_TIMEOUT_TIMER_ID,static_cast<UINT>(delay),nullptr);
    if(!armed&&ownsWaitingWindow())sgSleepTimeoutStop("deferred-reentry-timer-failed");
}
static bool sgSleepTimeoutDispatchWindowCurrent(ULONGLONG at) {
    if(g_sgSleepTimeoutWindow.origin<=g_sgTimeoutEnabledAfter.load(std::memory_order_acquire))return false;
    return g_sgSleepTimeoutWindow.requested&&g_sgSleepTimeoutWindow.canDispatchAt(at)&&
        !g_sgKernelCycles.conflictsWithButton(g_sgSleepTimeoutWindow.origin,g_sgSleepTimeoutButtonIdentity)&&
        g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire)<g_sgSleepTimeoutWindow.origin;
}
static bool sgSleepTimeoutDispatchPermitted() {
    // Keep the requested intent bound across the plan and clock reads.
    const auto origin=g_sgSleepTimeoutWindow.origin;
    const auto initialTime=sgNowFileTime();
    if(!sgSleepTimeoutDispatchWindowCurrent(initialTime)||g_sgSleepTimeoutWindow.origin!=origin||
       !sgSleepTimeoutCurrent()||sgPowerButtonSleepMode()!=SgSleepMode::S3||
       g_sgSleepTimeoutWindow.origin!=origin||!sgSleepTimeoutCurrent())return false;
    const auto finalTime=sgNowFileTime();
    // Original wake or completion can be published while acquiring the clock.
    return g_sgSleepTimeoutWindow.origin==origin&&sgSleepTimeoutCurrent()&&
        g_sgSleepTimeoutWindow.origin==origin&&sgSleepTimeoutDispatchWindowCurrent(finalTime);
}
static void sgSleepTimeoutArm(int reason,ULONGLONG original) {
    // Only original physical-button506 Reason1 can arm this independent feature.
    // Programmatic506, lid/idle, screen-off, S4 and unknown actions cannot arm it.
    if(reason!=1||!original)return;
    const auto generation=currentPowerGeneration();
    const auto originCurrent=[&]{return generation==currentPowerGeneration()&&g_guardEnabled&&g_sgRetrySleepTimeout&&
        !g_exitRequested.load(std::memory_order_acquire)&&
        original>g_sgTimeoutEnabledAfter.load(std::memory_order_acquire)&&
        g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire)==original&&
        g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire)==original&&
        g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire)<original&&sgModernStandbyRepairSupported()&&
        !sgKernelPowerWakePredatesLatestEntry(0,original,nullptr);};
    // Original entry callbacks can advance while the applicable action is read.
    if(!originCurrent()||sgPowerButtonSleepMode()!=SgSleepMode::S3||!originCurrent())return;
    const auto now=sgNowFileTime();
    if(!originCurrent()||sgUserWakeCancelsSleepIntent(original,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire))||
       sgSleepTimeoutObservationRecoveryVeto(original,generation))return;
    const bool sameObservation=g_sgSleepTimeoutObservation.generation==generation&&
        original<=g_sgSleepTimeoutObservation.origin&&g_sgSleepTimeoutObservation.origin-original<=SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL;
    const bool joinsObservation=g_sgSleepTimeoutObservation.waiting&&sameObservation;
    const auto deadlineCheck=sameObservation?g_sgSleepTimeoutObservation.noteCheck(now):now;
    if(sgSleepTimeoutObservationDeadlineExpired(original,deadlineCheck)){
        // Exact 506 evidence can disqualify the inferred timeout without
        // retiring the independent wake classifier or its original intent.
        if(joinsObservation&&!g_sgSleepTimeoutWindow.active()){
            g_sgSleepTimeoutObservation.delivery.expired506=original;
            sgSleepTimeoutStop("observed-original-dispatch-window-expired");
        }
        return;
    }
    // Once the one-shot read starts, only its timer can consume the batch.
    // Do not retire a pending or completed wake veto from the live 506 path.
    ymcc::sleeppower::KernelCycleIdentity identity;
    const auto& job=g_sgSleepTimeoutObservation.job;
    if(joinsObservation&&job){
        if(!job->admitted.entry){job->liveEntry=original;return;}
        if(job->admitted.entry!=original)return;
        identity=job->admitted.identity;
    }
    if(g_sgKernelCycles.conflictsWithButton(original,identity)||!g_sgSleepTimeoutWindow.arm(original,now))return;
    if(!joinsObservation)g_sgSleepTimeoutObservation.delivery={};
    g_sgSleepTimeoutButtonIdentity=identity;
    sgSleepTimeoutClearReentry();
    g_sgSleepTimeoutGeneration=generation;
    g_sgSleepTimeoutOriginalNativeBoundary=g_sleepPowerDispatch.observedSleepBoundarySequence();
    g_sgSleepTimeoutEvidenceEndTick=g_sgSleepTimeoutEvidenceEntry=0;
    g_sgSleepTimeoutPendingExitTick=g_sgSleepTimeoutPendingSuccessorExit=0;
    if(joinsObservation){
        g_sgSleepTimeoutObservation.waiting=false;g_sgSleepTimeoutObservation.joined=true;g_sgSleepTimeoutObservation.retireJob();
    }
    const auto wait=(std::max)(1ULL,static_cast<ULONGLONG>(g_sgSleepTimeoutWindow.remainingMs(now)));
    if(!g_hwnd||!SetTimer(g_hwnd,SG_SLEEP_TIMEOUT_TIMER_ID,static_cast<UINT>(wait),nullptr)) {
        sgSleepTimeoutStop("timer-registration-failed");return;
    }
    // REQUIRED ordinary evidence: do not move behind detailed/high-frequency logging.
    // Disk failure cannot grant, repeat or block a power action.
    try {sgRecordFact("sleep-timeout-armed",{{"originalHumanIntent100ns",original},
        {"deadlineMs",ymcc::sleeptimeout::Window::delayMs},{"remainingMs",wait},
        {"policy","user-selected-elapsed-time-fallback"},{"physicalPowerAssessment","UNKNOWN"},
        {"detailLogsRequired",false},{"mandatoryEvidence",true},{"polling",false}});}catch(...){}
}
static bool sgSleepTimeoutSuccessAfter(ULONGLONG original) {
    return original&&(sgSleepTimeoutSuccessfulExitTime()>=original||
        g_sgKernelCycles.entered(original,currentPowerGeneration(),SG_S0_ENTRY_FAILURE_WINDOW_MS));
}
static bool sgSleepTimeoutRecordSystemSuccess(ULONGLONG at, ULONGLONG observedAt=sgNowFileTime()) noexcept {
    if(!at||at>observedAt)return false;
    auto previous=g_sgKernelSystemWake.load(std::memory_order_acquire);
    while(at>previous){
        if(g_sgKernelSystemWake.compare_exchange_weak(previous,at,std::memory_order_acq_rel))return true;
    }
    return false;
}
static void sgSleepTimeoutObserveCompleted(const json& evidence,ULONGLONG at,ULONGLONG generation,int reason) noexcept {
    if(at&&at<=sgNowFileTime())g_sgKernelCycles.observeSleepExit(sgKernelSleepExit(evidence,at,generation,reason));
}
static void sgSleepTimeoutPowerBroadcast(ULONG code) {
    if(!g_sgSleepTimeoutWindow.active()&&!g_sgSleepTimeoutObservation.waiting)return;
    const auto origin=g_sgSleepTimeoutWindow.active()?g_sgSleepTimeoutWindow.origin:g_sgSleepTimeoutObservation.origin;
    // S0 interactive broadcasts precede original507 classification. Only
    // confirmed human wake or classic/S4 completion retires this independent
    // deadline; an observation window never refunds or recreates it.
    if(code==PBT_APMRESUMECRITICAL || (code==PBT_APMRESUMESUSPEND &&
       (!sgModernStandbyRepairSupported()||sgAutomaticClassicSleepPending()||
        sgUserWakeCancelsSleepIntent(origin,
            g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire)))))
        sgSleepTimeoutStop("interactive-or-critical-resume");
    else if(code==PBT_APMSUSPEND&&(g_sgSleepTimeoutWindow.requested||!sgModernStandbyRepairSupported()))
        sgSleepTimeoutStop("windows-suspend-confirmed");
}
static const char* sgSleepTimeoutEvidenceVeto() {
    const auto origin=g_sgSleepTimeoutWindow.origin;
    if(!g_guardEnabled||!g_sgRetrySleepTimeout||g_exitRequested.load(std::memory_order_acquire))return "settings-or-exit";
    if(!sgModernStandbyRepairSupported())return "s0-capability-unconfirmed";
    if(g_sgSleepTimeoutGeneration!=currentPowerGeneration()||g_sleepPowerDispatch.pendingSuspend()||
       g_sleepPowerDispatch.observedSleepBoundarySequence()!=g_sgSleepTimeoutOriginalNativeBoundary)return "new-native-suspend";
    if(sgUserWakeCancelsSleepIntent(origin,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire)))return "manual-wake";
    if(sgSleepTimeoutSuccessfulExitTime()>=origin)return "windows-classic-resume-or-hibernate";
    if(g_sgKernelCycles.unclassifiedClassicResumeAfter(origin,g_sgSleepTimeoutGeneration))return "unclassified-classic-resume";
    if(sgUnclassifiedKernelExitSupersedes(origin,origin))return "unclassified-kernel-exit";
    const auto inherited=g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire);
    if((inherited&&inherited!=origin)||g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire)!=origin||
       g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire)>=origin)return "new-or-closed-human-intent";
    const auto latest=g_sgKernelCycles.latest().exit;
    if(latest.at>=origin&&!latest.continuing)return "final-kernel-exit";
    return nullptr;
}
static bool sgSleepTimeoutWaitForContinuationEvidence(ULONGLONG now) {
    auto& window=g_sgSleepTimeoutWindow;
    const auto origin=window.origin;
    if(!window.due(now)||!window.canDispatchAt(now)||g_sgSleepTimeoutAdoptedEntry||
       sgSleepTimeoutEvidenceVeto()||sgPowerButtonSleepMode()!=SgSleepMode::S3||sgSleepTimeoutEvidenceVeto())return false;
    const auto entry=g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire);
    const auto generation=g_sgSleepTimeoutGeneration;
    using State=ymcc::sleeppower::KernelCycleObservations::BriefContinuationState;
    const auto pair=g_sgKernelCycles.briefContinuationState(window.origin,generation,entry);
    if(pair.state==State::Rejected||
       entry!=g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire)||sgSleepTimeoutEvidenceVeto())return false;
    // The plan read and pair validation can outlast the original grace.
    const auto tick=GetTickCount64();
    now=sgNowFileTime();
    if(window.origin!=origin||generation!=g_sgSleepTimeoutGeneration||!window.due(now)||!window.canDispatchAt(now)||
       entry!=g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire)||sgSleepTimeoutEvidenceVeto())return false;
    using Policy=ymcc::sleeptimeout::Window;
    const auto remaining=Policy::delayMs+Policy::dispatchGraceMs-(now-origin)/Policy::unitsPerMs;
    // Retain only observation until the original grace expires. This mode can never become a sender.
    const auto pending=pair.state==State::AwaitingExit||pair.state==State::AwaitingEntry;
    constexpr ULONGLONG pairRecheckMs=1000;
    const auto interval=pending?(std::min)(static_cast<ULONGLONG>(remaining),pairRecheckMs):remaining;
    if(!g_hwnd||!SetTimer(g_hwnd,SG_SLEEP_TIMEOUT_TIMER_ID,static_cast<UINT>(interval),nullptr))return false;
    g_sgSleepTimeoutEvidenceEndTick=tick+remaining;
    g_sgSleepTimeoutPendingExitTick=pending?tick+interval:0;
    g_sgSleepTimeoutPendingSuccessorExit=pair.state==State::AwaitingEntry?pair.tailExit:0;
    g_sgSleepTimeoutEvidenceEntry=entry;
    try {sgRecordFact(pending?"sleep-timeout-continuation-pair-pending":"sleep-timeout-continuation-evidence-wait",{{"originalHumanIntent100ns",window.origin},
        {"originalDeadlineMs",Policy::delayMs},{"expiresAfterMs",remaining},{"latestEntry100ns",entry},
         {"pairRecheckMs",pending?interval:0},{"pendingExit100ns",g_sgSleepTimeoutPendingSuccessorExit},
        {"deadlineRestarted",false},{"powerActionAuthorized",false},{"mandatoryEvidence",true}});}catch(...){}
    return true;
}
static void sgSleepTimeoutTick() {
    if(g_sgSleepTimeoutObservation.waiting||g_sgSleepTimeoutWindow.active()){
        auto& delivery=g_sgSleepTimeoutObservation.delivery;
        delivery.lastTick=GetTickCount64();
        if(!delivery.visits)delivery.firstTick=delivery.lastTick;
        ++delivery.visits;
    }
    if(g_sgSleepTimeoutEvidenceEndTick){
        const auto origin=g_sgSleepTimeoutWindow.origin;
        const auto generation=g_sgSleepTimeoutGeneration;
        const auto endTick=g_sgSleepTimeoutEvidenceEndTick;
        const auto retiredAfterClock=[=]{
            if(origin!=g_sgSleepTimeoutWindow.origin||generation!=g_sgSleepTimeoutGeneration||
               endTick!=g_sgSleepTimeoutEvidenceEndTick)return true;
            if(const auto reason=sgSleepTimeoutEvidenceVeto()){sgSleepTimeoutStop(reason);return true;}
            return false;
        };
        const auto entry=g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire);
        const auto veto=sgSleepTimeoutEvidenceVeto();
        if(veto)sgSleepTimeoutStop(veto);
        else if(g_sgSleepTimeoutPendingExitTick){
            const auto tick=GetTickCount64(),now=sgNowFileTime();
            if(retiredAfterClock())return;
            const auto pendingExit=g_sgSleepTimeoutPendingSuccessorExit;
            if(!pendingExit&&entry!=g_sgSleepTimeoutEvidenceEntry)sgSleepTimeoutStop("continuation-entry-unattributed");
            else if(now<origin)sgSleepTimeoutStop("clock-rollback");
            else if(tick>=g_sgSleepTimeoutEvidenceEndTick||!g_sgSleepTimeoutWindow.canDispatchAt(now))
                sgSleepTimeoutStop("continuation-evidence-window-expired");
            else if(tick>=g_sgSleepTimeoutPendingExitTick){
                using State=ymcc::sleeppower::KernelCycleObservations::BriefContinuationState;
                const auto pair=g_sgKernelCycles.briefContinuationState(origin,g_sgSleepTimeoutGeneration,entry);
                if(pair.state!=State::Paired||(pendingExit&&pair.tailExit!=pendingExit)||
                   entry!=g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire)||sgSleepTimeoutEvidenceVeto())
                    sgSleepTimeoutStop("continuation-pair-unconfirmed");
                else {
                    const auto recheckedTick=GetTickCount64(),recheckedNow=sgNowFileTime();
                    if(retiredAfterClock())return;
                    if(entry!=g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire)){
                        sgSleepTimeoutStop("continuation-entry-unattributed");return;
                    }
                    if(recheckedTick>=g_sgSleepTimeoutEvidenceEndTick||
                       !g_sgSleepTimeoutWindow.canDispatchAt(recheckedNow)){
                        sgSleepTimeoutStop(recheckedNow<origin?"clock-rollback":"continuation-evidence-window-expired");
                        return;
                    }
                    using Policy=ymcc::sleeptimeout::Window;
                    const auto remaining=(std::min)(g_sgSleepTimeoutEvidenceEndTick-recheckedTick,static_cast<ULONGLONG>(
                        Policy::delayMs+Policy::dispatchGraceMs-(recheckedNow-origin)/Policy::unitsPerMs));
                    if(!g_hwnd||!SetTimer(g_hwnd,SG_SLEEP_TIMEOUT_TIMER_ID,static_cast<UINT>(remaining),nullptr))
                        sgSleepTimeoutStop("continuation-evidence-timer-failed");
                    else {
                        g_sgSleepTimeoutPendingExitTick=g_sgSleepTimeoutPendingSuccessorExit=0;
                        g_sgSleepTimeoutEvidenceEntry=entry;
                        try {sgRecordFact("sleep-timeout-continuation-evidence-wait",{{"originalHumanIntent100ns",origin},
                            {"originalDeadlineMs",Policy::delayMs},{"expiresAfterMs",remaining},{"latestEntry100ns",entry},
                            {"pairedAfterDeadline",true},{"pendingExit100ns",pendingExit},{"deadlineRestarted",false},{"powerActionAuthorized",false},
                            {"mandatoryEvidence",true}});}catch(...){}
                    }
                }
            }
        }
        else if(entry!=g_sgSleepTimeoutEvidenceEntry&&
                !g_sgKernelCycles.briefContinuationsFrom(g_sgSleepTimeoutWindow.origin,g_sgSleepTimeoutGeneration,entry))
            sgSleepTimeoutStop("continuation-entry-unattributed");
        else {
            const auto now=sgNowFileTime();
            if(retiredAfterClock())return;
            if(now<origin)sgSleepTimeoutStop("clock-rollback");
            else if(GetTickCount64()>=endTick||!g_sgSleepTimeoutWindow.canDispatchAt(now))
                sgSleepTimeoutStop("continuation-evidence-window-expired");
            else g_sgSleepTimeoutEvidenceEntry=entry;
        }
        return;
    }
    if(g_hwnd)KillTimer(g_hwnd,SG_SLEEP_TIMEOUT_TIMER_ID);
    if(g_sgSleepTimeoutObservation.waiting&&!sgSleepTimeoutResolveObservation())return;
    if(!g_sgSleepTimeoutWindow.waiting)return;
    const auto deadlineOrigin=g_sgSleepTimeoutWindow.origin;
    const auto ownsWaitingWindow=[deadlineOrigin]{
        return g_sgSleepTimeoutWindow.waiting&&g_sgSleepTimeoutWindow.origin==deadlineOrigin;
    };
    const bool checkedButtonAction=sgSleepTimeoutCurrent();
    if(!ownsWaitingWindow())return;
    const auto waitForDeadline=[&](ULONGLONG now){
        // Clock acquisition can overlap a button wake or a classic/S4 completion.
        if(!ownsWaitingWindow())return;
        const bool current=sgSleepTimeoutCurrent();
        if(!ownsWaitingWindow())return;
        if(!current){
            if(!sgSleepTimeoutDeferReentryPublication())sgSleepTimeoutStop("early-timer-intent-veto");
            return;
        }
        const auto wait=(std::max)(1ULL,static_cast<ULONGLONG>(g_sgSleepTimeoutWindow.remainingMs(now)));
        if(!g_hwnd||!SetTimer(g_hwnd,SG_SLEEP_TIMEOUT_TIMER_ID,static_cast<UINT>(wait),nullptr))
            sgSleepTimeoutStop("timer-registration-failed");
    };
    if(checkedButtonAction){
        const auto now=sgNowFileTime();
        if(!ownsWaitingWindow())return;
        if(now<deadlineOrigin){sgSleepTimeoutStop("clock-rollback");return;}
        // A queued timer can belong to an older arm of the same timer ID.
        if(!g_sgSleepTimeoutWindow.due(now)){waitForDeadline(now);return;}
    }
    const auto buttonMode=checkedButtonAction?sgPowerButtonSleepMode():SgSleepMode::Unknown;
    if(!ownsWaitingWindow())return;
    const bool currentAtDeadline=checkedButtonAction&&buttonMode==SgSleepMode::S3&&sgSleepTimeoutCurrent();
    if(!ownsWaitingWindow())return;
    if(!currentAtDeadline) {
        if(sgSleepTimeoutDeferReentryPublication()||!ownsWaitingWindow())return;
        const auto observed=sgNowFileTime();
        if(!ownsWaitingWindow()||sgSleepTimeoutWaitForContinuationEvidence(observed)||!ownsWaitingWindow())return;
        const auto origin=deadlineOrigin;
        const auto receiptTime=sgNowFileTime();
        if(!ownsWaitingWindow())return;
        try {const auto veto=sgSleepTimeoutEvidenceVeto();sgRecordFact("sleep-timeout-deadline-blocked",{
            {"originalHumanIntent100ns",origin},{"observedAt100ns",receiptTime},
            {"elapsedMs",receiptTime>=origin?json((receiptTime-origin)/ymcc::sleeptimeout::Window::unitsPerMs):json(nullptr)},
            {"newerOriginalEntry",sgSleepTimeoutSupersededByKernelEntry()},
            {"originalEntryHadSleep",g_sgKernelCycles.entered(origin,currentPowerGeneration(),SG_S0_ENTRY_FAILURE_WINDOW_MS)},
            {"systemWakeAfterIntent",sgSleepTimeoutSuccessfulExitTime()>=origin},
            {"buttonActionAtDeadline",!checkedButtonAction?json(nullptr):json(
                buttonMode==SgSleepMode::S3?"sleep":buttonMode==SgSleepMode::S4?"hibernate":
                buttonMode==SgSleepMode::ButtonPolicyUnconfirmed?"button-policy-unconfirmed":
                buttonMode==SgSleepMode::ButtonActionNotSleep?"button-action-not-sleep":"unknown")},
            {"hardVeto",veto?json(veto):json(nullptr)},{"powerActionAuthorized",false},{"mandatoryEvidence",true}});}catch(...){}
        if(ownsWaitingWindow())sgSleepTimeoutStop("intent-setting-wake-or-success-veto");
        return;
    }
    const auto now=sgNowFileTime();
    if(!ownsWaitingWindow())return;
    if(now<deadlineOrigin){sgSleepTimeoutStop("clock-rollback");return;}
    if(!g_sgSleepTimeoutWindow.due(now)) {
        waitForDeadline(now);return;
    }
    // An overdue timer can arrive with resume broadcasts. Preserve their
    // existing classification instead of racing a delayed human507.
    if(sgSleepTimeoutDeferClassification())return;
    if(!ownsWaitingWindow())return;
    if(!g_sgSleepTimeoutWindow.canDispatchAt(now)){
        sgSleepTimeoutStop("timeout-dispatch-window-expired");return;
    }
    const auto sleepBoundary=g_sleepPowerDispatch.observedSleepBoundarySequence();
    // The deadline can join an unissued first request. If another retry owns
    // the send, retire this deadline without changing that request.
    // The display-only retry spends a slot without incrementing retryAttempt.
    // An initial hint can also precede the failed 507. Its pending repair
    // cannot be converted into a system sleep by a late timeout message.
    // Its overdue observation timer is not an unissued sleep request.
    const auto retryCannotJoin=[deadlineOrigin] {
        return sgSleepRetryActive() && (g_sgTask.retryAttempt!=0 || !g_sgRetryDueTick ||
                                        (g_sgTask.retryKind==SgRetryKind::EntryFailure && deadlineOrigin &&
                                         (sgDisplaySent==deadlineOrigin ||
                                          g_sgDisplayRetryOrigin.load(std::memory_order_acquire)==deadlineOrigin)) ||
                                        g_sgTask.generation!=currentPowerGeneration());
    };
    if(retryCannotJoin()) {
        const auto deadlineGeneration=g_sgSleepTimeoutGeneration;
        sgObserveUnattributedSleepRetryFailure("sleep-timeout-240s");
        if(ownsWaitingWindow()&&g_sgSleepTimeoutGeneration==deadlineGeneration)
            sgSleepTimeoutStop("retry-already-issued-before-timeout-handoff");
        return;
    }
    if(!g_sgSleepTimeoutWindow.request(now))return;
    const auto deadlineGeneration=g_sgSleepTimeoutGeneration;
    const auto ownsRequestedWindow=[&] {
        return g_sgSleepTimeoutWindow.requested&&g_sgSleepTimeoutWindow.origin==deadlineOrigin&&
            g_sgSleepTimeoutGeneration==deadlineGeneration;
    };
    try {sgRecordFact("sleep-timeout-due",{{"originalHumanIntent100ns",deadlineOrigin},
        {"generation",deadlineGeneration},{"observedAt100ns",now},
        {"elapsedMs",(now-deadlineOrigin)/10000},
        {"api","SetSuspendState"},{"arguments",json::array({false,false,false})},
        {"physicalPowerAssessment","UNKNOWN"},{"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
    if(!ownsRequestedWindow())return;
    const bool dispatchPermitted=sgSleepTimeoutDispatchPermitted();
    if(!ownsRequestedWindow())return;
    if(!dispatchPermitted){
        const auto veto=sgSleepTimeoutEvidenceVeto();
        if(ownsRequestedWindow())sgSleepTimeoutStop("final-deadline-veto",veto);
        return;
    }
    if(retryCannotJoin()) {
        sgSleepTimeoutStop("retry-already-issued-before-timeout-handoff");
        return;
    }
    // Do not change an existing retry's owner ahead of a newer public Suspend.
    if(g_sleepPowerDispatch.pendingSuspend()||g_sleepPowerDispatch.observedSleepBoundarySequence()!=sleepBoundary){
        sgSleepTimeoutStop("public-sleep-boundary-before-timeout-handoff");return;
    }
    if(sgSleepRetryActive()) {
        g_sgTask.retryKind=SgRetryKind::SleepTimeout;
        return;
    }
    sgStartSleepRetry(SgRetryKind::SleepTimeout,"sleep-timeout-240s");
    if (!ownsRequestedWindow()) return;
    if (sgSleepRetryActive() && g_sgTask.retryKind == SgRetryKind::SleepTimeout &&
        g_sgTask.generation == deadlineGeneration) return;
    // Admission rechecks the plan and may instead defer to the existing worker.
    if (sgRetryAdmissionHeld(SgRetryKind::SleepTimeout, deadlineGeneration, deadlineOrigin)) return;
    if (ownsRequestedWindow()) sgSleepTimeoutStop("timeout-retry-admission-retired");
}
