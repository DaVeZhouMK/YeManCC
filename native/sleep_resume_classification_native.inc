// One UI-owned classification witness in the existing Native sleep owner.
// It grants no sleep action, new generation, device ownership or retry budget.
// Workers only read its atomic generation; timers keep their first deadlines.
struct SgResumeClassificationState {
    std::atomic<unsigned long long> generation{0},observedGeneration{0};
    std::atomic<ULONGLONG> retrySuspendBoundary{0};
    ULONGLONG origin=0,attemptTick=0,firstReceiptTick=0,deadlineTick=0,interactiveReceiptTick=0,retrySuspendSequence=0;
    ULONGLONG firstReceiptFileTime=0,interactiveReceiptFileTime=0; // Original PBT receipts; UI-owned, never refreshed by duplicates.
    std::atomic<ULONGLONG> nonUserWakeEntry{0}; // Existing classifier, observation-only entry anchor.
    bool entryObservation=false; // UI-only, original short window after resource recovery
    ULONGLONG entryExitFileTime=0;
    int entryExitReason=-1;
};
static SgResumeClassificationState g_sgResumeClassification;
static std::atomic<unsigned long long> g_sgWakeClassificationBlockedGeneration{0};
static bool sharedSleepWakeClassified(unsigned long long generation) noexcept {
    // Pure atomic observation; callable while a Steam consumer holds its mutex.
    // Resuming with a precise final witness remains governed by that consumer.
    return generation && !g_exitRequested.load(std::memory_order_acquire) &&
        generation==g_powerGeneration.load(std::memory_order_acquire) &&
        g_sgResumeClassification.generation.load(std::memory_order_acquire)!=generation &&
        g_sgWakeClassificationBlockedGeneration.load(std::memory_order_acquire)!=generation &&
        // A new suspend receipt closes eligibility before its UI delivery.
        !g_sleepPowerDispatch.pendingSuspend() &&
        generation==g_powerGeneration.load(std::memory_order_acquire);
}
static void sgBlockSharedWakeClassification(unsigned long long generation) {
    if(generation && g_sgWakeClassificationBlockedGeneration.exchange(generation,std::memory_order_acq_rel)!=generation)
        g_recoveryPowerBoundary.revoke();
}
static void sgHoldSharedWakeClassification(unsigned long long generation) {
    g_sgResumeClassification.generation.store(generation,std::memory_order_release);
    g_recoveryPowerBoundary.revoke();
}
static void sgCompleteSharedWakeClassification(unsigned long long generation) {
    if(!generation||generation!=currentPowerGeneration()||g_exitRequested.load(std::memory_order_acquire)||
       sgResumeClassificationOwned(generation))return;
    auto expected=generation;
    const bool completed=g_sgWakeClassificationBlockedGeneration.compare_exchange_strong(expected,0,std::memory_order_acq_rel);
    if(completed&&sharedSleepWakeClassified(generation))
        publishSharedPowerLifecycle("native-wake-classification-ready");
}

static bool sgResumeClassificationOwned(unsigned long long generation) {
    return generation && generation==currentPowerGeneration() &&
        g_sgResumeClassification.generation.load(std::memory_order_acquire)==generation;
}
static bool sgResumeClassificationObserved(unsigned long long generation) {
    return generation && g_sgResumeClassification.observedGeneration.load(std::memory_order_acquire)==generation;
}
// Consumer eligibility only. Reuse the original coordinator window, not a
// second timer or a fallback SleepTrigger/PBT timestamp as button evidence.
static bool sgClassifyAgedNonUserWake(ULONGLONG origin, ULONGLONG entry, ULONGLONG now) {
    if(!sgNonUserWakeGuardEnabled() || !origin || entry<origin || now<entry ||
       (now-entry)/10000ULL<SG_USER_STANDBY_DEVICE_DELAY_MS ||
       g_sgLastKernel506EventFileTime.load(std::memory_order_acquire)!=entry ||
       g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire)>entry)return false;
    if(g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire)==entry)return true;
    // A confirmed internal 506 can remain associated with the existing
    // human origin without ever publishing itself as a fresh button entry.
    return sgConfirmedUnexpectedRetryEntry(origin,now,GetTickCount64()).value_or(0)==entry;
}
static bool sgResumeClassificationHeld(unsigned long long generation) {
    if(!sgResumeClassificationOwned(generation)||g_exitRequested.load(std::memory_order_acquire)||
       !g_guardEnabled||g_sgTask.generation!=generation||!g_sgRepairEligible)return false;
    const auto origin=g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire);
    const auto nonUserEntry=g_sgResumeClassification.nonUserWakeEntry.load(std::memory_order_acquire);
    if(nonUserEntry
           ? !sgClassifyAgedNonUserWake(origin,nonUserEntry,sgNowFileTime())
           : (!g_sgRetryEntryFailure&&!g_sgRetrySleepTimeout))return false;
    return origin && origin>g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire) &&
        !sgUserWakeCancelsSleepIntent(origin,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire)) &&
        !sgSleepTimeoutSuccessAfter((std::max)(origin,g_sgResumeClassification.retrySuspendBoundary.load(std::memory_order_acquire)));
}
// A completed two-second classification returns resources immediately. Its
// original confirmed entry may still receive display/507 evidence in the same
// thirty-second window. This ticket cannot extend that window or authorize IO.
// A deferred UI operation, not a power state or an additional retry budget.
// Its immutable original/native source is rechecked after the old op returns.
struct SgRetryAdmissionHandoff {
    SgRetryKind kind=SgRetryKind::None;
    unsigned long long generation=0;
    ULONGLONG origin=0,latestEntry=0,entryCutoff=0;
    ymcc::sleeprequest::CompletionWitness success;
    ymcc::sleeppower::SharedPowerV1 power;
};
static SgRetryAdmissionHandoff g_sgRetryAdmissionHandoff; // protected by g_sgWorkMx
static void sgCancelRetryAdmission(SgRetryKind only) {
    std::lock_guard<std::mutex> deliveryLock(g_sgWorkMx);
    if(only==SgRetryKind::None || g_sgRetryAdmissionHandoff.kind==only)
        g_sgRetryAdmissionHandoff={};
}
static bool sgRetryAdmissionHeld(SgRetryKind kind,unsigned long long generation,ULONGLONG origin) {
    std::lock_guard<std::mutex> deliveryLock(g_sgWorkMx);
    const auto& pending=g_sgRetryAdmissionHandoff;
    return kind!=SgRetryKind::None && pending.kind==kind && pending.generation==generation &&
        pending.origin==origin &&
        g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire)<=pending.latestEntry &&
        !sgKernelPowerWakePredatesLatestEntry(0,pending.entryCutoff,nullptr) &&
        !pending.success.superseded(sgSleepTimeoutSuccessfulExitTime(),sgSleepTimeoutSuccessAfter(origin));
}
static void sgDeferRetryAdmission(SgRetryKind kind,ULONGLONG origin,ymcc::sleeprequest::CompletionWitness success,
    ULONGLONG latestEntry,ULONGLONG entryCutoff) {
    const auto generation=currentPowerGeneration();
    ymcc::sleeppower::SharedPowerV1 power;
    if(!origin || !generation || g_exitRequested.load(std::memory_order_acquire) ||
       !ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,power) ||
       power.generation!=generation || (power.flags&ymcc::sleeppower::kNotificationPending) ||
       g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire)>latestEntry ||
       sgKernelPowerWakePredatesLatestEntry(0,entryCutoff,nullptr) ||
       success.superseded(sgSleepTimeoutSuccessfulExitTime(),sgSleepTimeoutSuccessAfter(origin)))return;
    bool first=false;
    {
        std::lock_guard<std::mutex> deliveryLock(g_sgWorkMx);
        const auto& previous=g_sgRetryAdmissionHandoff;
        if(previous.kind!=SgRetryKind::None){
            // First request for this episode retains its first source witness.
            if(previous.generation>generation ||
               (previous.generation==generation && previous.origin>=origin))return;
        }
        g_sgRetryAdmissionHandoff={kind,generation,origin,latestEntry,entryCutoff,success,power};
        first=true;
    }
    sgRequestEntryObservationHandoff();
    if(first)try {sgRecordFact("sleep-retry-admission-deferred",{{"kind",sgRetryKindName(kind)},
        {"generation",generation},{"originalHumanIntent100ns",origin},{"polling",false},
        {"budgetReset",false},{"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
}
static void sgResumeRetryAdmission() {
    SgRetryAdmissionHandoff pending;
    {
        std::lock_guard<std::mutex> deliveryLock(g_sgWorkMx);
        pending=g_sgRetryAdmissionHandoff;
        g_sgRetryAdmissionHandoff={};
    }
    if(pending.kind==SgRetryKind::None)return;
    ULONGLONG observedEntry=0;
    const auto veto=[&]() -> const char* {
        observedEntry=g_sgLatestSleepEntryFileTime.load(std::memory_order_acquire);
        if(g_exitRequested.load(std::memory_order_acquire))return "application-exit";
        if(pending.generation!=currentPowerGeneration())return "generation-replaced";
        const auto origin=pending.kind==SgRetryKind::SleepTimeout ? sgSleepTimeoutOriginalIntent() :
            g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire);
        if(origin!=pending.origin || pending.origin<=g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire))
            return "original-intent-retired";
        if(sgUserWakeCancelsSleepIntent(origin,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire)))
            return "physical-wake-veto";
        // Keep the existing published-entry snapshot check, then check the
        // journal against the first cutoff. A late original 506 from before
        // that cutoff is not a successor just because publication was delayed.
        if(observedEntry>pending.latestEntry ||
           sgKernelPowerWakePredatesLatestEntry(0,pending.entryCutoff,&observedEntry))
            return "newer-original-entry";
        if(pending.success.superseded(sgSleepTimeoutSuccessfulExitTime(),sgSleepTimeoutSuccessAfter(origin)))
            return "newer-windows-success";
        return nullptr;
    };
    const auto reportVeto=[&](const char* stage,const char* why) noexcept {
        try{sgRecordFact("sleep-retry-admission-veto",{{"kind",sgRetryKindName(pending.kind)},
            {"generation",pending.generation},{"originalHumanIntent100ns",pending.origin},
            {"previousEntry100ns",pending.latestEntry},{"observedEntry100ns",observedEntry},
            {"stage",stage},{"reason",why},{"powerActionDispatched",false},
            {"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
    };
    if(const auto why=veto()){reportVeto("before-power-read",why);return;}
    ymcc::sleeppower::SharedPowerV1 current;
    if(!ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,current)){
        reportVeto("power-read","power-observation-unavailable");return;
    }
    // A callback may publish newer original evidence during the existing read.
    // Revalidate the original ticket before handing it to retry admission.
    if(const auto why=veto()){reportVeto("after-power-read",why);return;}
    if(current.generation!=pending.power.generation || current.suspendSerial!=pending.power.suspendSerial ||
       current.observedNotificationSequence!=pending.power.observedNotificationSequence ||
       current.publicationRevision<pending.power.publicationRevision ||
       (current.flags&ymcc::sleeppower::kNotificationPending)){
        reportVeto("after-power-read","power-boundary-changed");return;
    }
    // Ready projection/publication alone does not replace the original source.
    sgStartSleepRetry(pending.kind,"operation-completed-original-retry",&pending.success,pending.latestEntry,pending.entryCutoff);
}

static bool sgResumeEntryObservationPresent(unsigned long long generation) {
    if(!g_sgResumeClassification.entryObservation || !generation ||
       generation!=currentPowerGeneration() || !sgResumeClassificationObserved(generation) ||
       sgResumeClassificationOwned(generation) || !g_guardEnabled || !g_sgRetryEntryFailure ||
       g_exitRequested.load(std::memory_order_acquire) || g_sleepPowerDispatch.pendingSuspend())return false;
    const auto origin=g_sgResumeClassification.origin;
    const auto current=g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire);
    const auto now=sgNowFileTime();
    const auto phase=g_powerLifecycle.load(std::memory_order_acquire);
    // Resource cleanup may concurrently retire the old task. Observation
    // does not borrow those mutable fields; the actual claim checks the
    // task together under the operation mutex below.
    return !sgSleepRetryActive() &&
        (phase==PowerLifecycle::Ready||phase==PowerLifecycle::Resuming) &&
        g_sgResumeClassification.attemptTick && origin && current==origin &&
        origin>g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire) &&
        now>=origin && now-origin<=SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL &&
        !sgUserWakeCancelsSleepIntent(origin,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire)) &&
        !sgSleepTimeoutSuccessAfter(origin);
}
static bool sgResumeEntryObservationHeld(unsigned long long generation) {
    const auto origin=g_sgResumeClassification.origin;
    return sgResumeEntryObservationPresent(generation) &&
        g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire)==origin &&
        g_sgLastKernel506EventFileTime.load(std::memory_order_acquire)==origin;
}
static void sgResumeEntryObservationRememberExit(int reason,ULONGLONG at) {
    if(!sgResumeEntryObservationPresent(currentPowerGeneration()) || reason<0 || reason==1 || reason==20 ||
       !at || at<g_sgResumeClassification.origin || at>sgNowFileTime())return;
    if(at>g_sgResumeClassification.entryExitFileTime){
        g_sgResumeClassification.entryExitFileTime=at;
        g_sgResumeClassification.entryExitReason=reason;
    }
}
static void sgResumeEntryObservationInterrupt(int reason,ULONGLONG at,ULONGLONG attempt) {
    if(!sgSleepRetryActive() || g_sgRetryDueTick==0){
        g_entryFailureInterruptedAt=at;
        g_entryFailureExpanded=reason!=7 && reason!=8;
        g_entryFailureQuickDeadline=g_entryFailureExpanded && attempt
            ? attempt+SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL : 0;
    }
}
static void sgRevokeResumeEntryObservation() {
    {
        std::lock_guard<std::mutex> deliveryLock(g_sgWorkMx);
        if(g_sgRetryAdmissionHandoff.kind==SgRetryKind::None){
            g_sgEntryHandoffPending.store(false,std::memory_order_release);
            g_sgEntryHandoffReady.store(false,std::memory_order_release);
        }
    }
    g_sgResumeClassification.entryObservation=false;
    g_sgResumeClassification.entryExitFileTime=0;
    g_sgResumeClassification.entryExitReason=-1;
}
static bool sgJoinResumeEntryObservation() {
    const auto generation=currentPowerGeneration();
    std::unique_lock<std::mutex> opLock(g_sgOpMtx,std::try_to_lock);
    if(!opLock.owns_lock()) {
        sgRequestEntryObservationHandoff();
        return false;
    }
    if(!sgResumeEntryObservationHeld(generation))return false;
    const bool taskAbsent=g_sgTask.generation==0 && g_sgTask.mode==SgSleepMode::Unknown;
    const bool originalTask=g_sgTask.generation==generation && g_sgTask.mode==SgSleepMode::S3 &&
        g_sgRepairEligible && g_sgSleepTriggerTick==g_sgResumeClassification.attemptTick;
    if(!taskAbsent&&!originalTask)return false;
    const auto origin=g_sgResumeClassification.origin;
    sgRevokeResumeEntryObservation();
    g_sgTask.generation=generation;
    g_sgTask.mode=SgSleepMode::S3;
    g_sgSleepTriggerTick=g_sgResumeClassification.attemptTick;
    g_sgRepairEligible=true;
    // The task and the original retry claim become visible in one critical section.
    g_sgTask.retryKind=SgRetryKind::EntryFailure;
    g_sgTask.retryAttempt=0;
    g_sgRetryInProgress=true;
    sgBlockSharedWakeClassification(generation);
    opLock.unlock();
    try { sgRecordFact("entry-failure-rejoined-after-classification",{{"generation",generation},
        {"originalHumanIntent100ns",origin},
        {"originalDeadline100ns",origin+SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL},
        {"budgetReset",false},{"detailLogsRequired",false},{"mandatoryEvidence",true}}); } catch (...) {}
    return true;
}
static void sgResumeEntryObservationHandoffTick() {
    sgResumeRetryAdmission();
    const auto generation=currentPowerGeneration();
    if(!sgResumeEntryObservationHeld(generation))return;
    const auto origin=g_sgResumeClassification.origin;
    const auto at=g_sgResumeClassification.entryExitFileTime;
    const auto reason=g_sgResumeClassification.entryExitReason;
    if(at && at>=origin && at<=sgNowFileTime() &&
       sgS0EntryFailureEligible(reason,GetTickCount64())) {
        g_sgLastS0WakeReason=reason;
        sgResumeEntryObservationInterrupt(reason,at,origin);
        sgHandleModernStandbyWake(false,at);
        return;
    }
    // These fields were written only after the original display confirmation.
    // Ordinary worker cleanup preserves them; actual cancellation still clears them.
    const auto on=g_entryFailureDisplayOnFileTime;
    const auto now=sgNowFileTime();
    if(g_entryFailureExpanded && on && g_entryFailureInterruptedAt==on &&
       g_entryFailureDisplayOn && g_entryFailureDisplayOffFileTime>=origin &&
       now>=on && now-on>=SG_MONITOR_ENTRY_FAILURE_WINDOW_MS*10000ULL &&
       g_entryFailureQuickDeadline==origin+SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL &&
       g_entryFailureNewOffFileTime<=on && sgEntryFailureWindowEligible(GetTickCount64()))
        sgStartSleepRetry(SgRetryKind::EntryFailure,"display-relit-during-entry");
}
static void sgConsumeEntryObservationHandoffReady(UINT message) {
    if(!g_sgEntryHandoffReady.load(std::memory_order_acquire))return;
    // Power and shutdown facts are processed before any deferred action.
    if(message==WM_POWERBROADCAST || message==kSleepPowerForwardMessage ||
       message==kSharedPowerStateMessage || message==WM_CLOSE || message==WM_DESTROY ||
       message==WM_NCDESTROY || message==WM_QUERYENDSESSION || message==WM_ENDSESSION)return;
    {
        std::lock_guard<std::mutex> deliveryLock(g_sgWorkMx);
        if(!g_sgEntryHandoffReady.exchange(false,std::memory_order_acq_rel))return;
    }
    // Do not hold the queue lock across the nonblocking operation-lock claim.
    sgResumeEntryObservationHandoffTick();
}
static bool sgEntryFailureLifecycleAllowed() {
    const auto phase=g_powerLifecycle.load(std::memory_order_acquire);
    return phase==PowerLifecycle::Suspending||phase==PowerLifecycle::Suspended||
        ((phase==PowerLifecycle::Ready||phase==PowerLifecycle::Resuming)&&
         (sgResumeClassificationHeld(currentPowerGeneration())||
          sgResumeEntryObservationHeld(currentPowerGeneration())));
}
static void sgStopResumeClassificationWait(const char* reason) {
    sgRevokeResumeEntryObservation();
    const auto generation=g_sgResumeClassification.generation.exchange(0,std::memory_order_acq_rel);
    if(g_hwnd)KillTimer(g_hwnd,SG_RESUME_CLASSIFY_TIMER_ID);
    sgSleepTimeoutClassificationComplete(generation);
    if(generation)try{sgRecordFact("resume-classification-stopped",{{"generation",generation},
        {"reason",reason?reason:"unknown"},{"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
}
// Session-display edges are UI-thread observations, not another wake authority.
// A second generation change requires a continuing kernel session and a final exit.
static struct SgSleepDisplayEvidence {
    ULONGLONG off=0,on=0,offGeneration=0,onGeneration=0,reportedIntent=0;
    bool reportedExit=false;
} g_sgSleepDisplayEvidence;

static void sgReportSleepDisplayRelight() noexcept;

static void sgObserveSleepSessionDisplay(int previous,DWORD state) noexcept {
    if(state>2 || previous==static_cast<int>(state) || !sgModernStandbyRepairSupported() ||
       g_exitRequested.load(std::memory_order_acquire))return;
    auto& display=g_sgSleepDisplayEvidence;
    const auto generation=currentPowerGeneration();
    // A completed relight can still be waiting for its original 507. Keep its
    // timestamp through dim/bright transitions until a fresh off edge.
    if (display.on && display.onGeneration == generation &&
        (state == 2 || (state == 1 && previous == 2))) return;
    const auto now=sgNowFileTime();
    if(state==0){
        display={};
        if(previous>=0){display.off=now;display.offGeneration=generation;}
    }else if(state==1 && previous==0 && display.off && display.off<now && display.offGeneration &&
             display.offGeneration<=generation && generation-display.offGeneration<=2){
        display.on=now;
        display.onGeneration=generation;
        sgReportSleepDisplayRelight();
    }else display={};
}

// A revoking 506 can be recorded while the original PBT is already held
// but before the window admits the new entry. Never let the old timer open
// the shared wake gate in that gap. Display-idle 506s do not revoke control.
static bool sgRetireResumeClassificationBeforeKernelEntry(unsigned long long generation) {
    const auto receipt=g_sgResumeClassification.firstReceiptFileTime;
    const auto entry=sgLatestKernelControlSuspendEntryFileTime();
    if(!receipt||entry<=receipt)return false;
    sgBlockSharedWakeClassification(generation);
    sgStopResumeClassificationWait("classification-receipt-before-kernel-entry");
    try{sgRecordFact("resume-classification-superseded",{{"generation",generation},
        {"receiptFileTime100ns",receipt},{"laterKernelEntryFileTime100ns",entry},
        {"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
    return true;
}
static void sgFinishResumeClassification(const char* reason,ULONGLONG acceptedButtonWake) {
    const auto generation=g_sgResumeClassification.generation.load(std::memory_order_acquire);
    if(!generation){sgRevokeResumeEntryObservation();return;}
    // An already-admitted original button wake has its own kernel boundary.
    // It may recover even if the old PBT no longer supplies Steam evidence.
    const bool acceptedButtonMessage=reason && strcmp(reason,"power-button-wake")==0;
    if(!acceptedButtonMessage&&generation==currentPowerGeneration()&&
       sgRetireResumeClassificationBeforeKernelEntry(generation))return;
    const auto firstReceipt=g_sgResumeClassification.firstReceiptFileTime;
    const auto interactive=g_sgResumeClassification.interactiveReceiptTick;
    const auto origin=g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire);
    const auto buttonWake=g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire);
    const bool manual=sgUserWakeCancelsSleepIntent(origin,buttonWake);
    // A manual veto keeps its recovery behavior without an original time.
    // Refilling the shared budget requires an original button witness.
    const auto receiptOrigin=g_sgResumeClassification.origin;
    const auto originalButtonWake=g_sgOriginalPowerButtonWakeFileTime.load(std::memory_order_acquire);
    // Use the same generation-bound receipt as the window admission. The
    // monotonic timestamp alone is only a veto for subsequent requests.
    const auto receiptWake=acceptedButtonMessage
        ? (g_sgKernelCycles.originalButtonWakeCurrent(acceptedButtonWake,generation) ? acceptedButtonWake : 0)
        : (manual && originalButtonWake==buttonWake ? originalButtonWake : 0);
    const bool confirmedUserWake=receiptWake && receiptWake<=sgNowFileTime() &&
        (!origin || manual) && sgUserWakeCancelsSleepIntent(receiptOrigin,receiptWake);
    // A validated 507 can finish a newer wake, but it cannot rejuvenate the
    // old interactive PBT. An untimed veto grants no new recovery boundary.
    const auto completionReceipt=acceptedButtonMessage&&confirmedUserWake?receiptWake:firstReceipt;
    const auto interactiveAt=g_sgResumeClassification.interactiveReceiptFileTime;
    const auto qualifiedEntry=sgLatestKernelControlSuspendEntryFileTime();
    const auto nativeSuspend=g_sleepPowerDispatch.latestSleepBoundary();
    // Win5 can issue even RESUMESUSPEND during the entry edge. A timer or
    // delayed delivery does not make that receipt a game wake. Reuse the
    // classifier's existing ambiguity interval, measured from original entry
    // (or the newer Native Suspend), never from processing/Ready time.
    const auto gameEntry=(std::max)(qualifiedEntry,nativeSuspend?nativeSuspend.fileTime100ns:0ULL);
    const bool interactiveBeyondEntry=interactive&&interactiveAt&&interactiveAt>=firstReceipt&&
        interactiveAt>gameEntry&&interactiveAt<=sgNowFileTime()&&
        interactiveAt-gameEntry>=SG_NON_USER_WAKE_CLASSIFY_MS*10000ULL;
    const bool gameReadyOnly=receiptOrigin&&qualifiedEntry==receiptOrigin&&
        !confirmedUserWake&&!interactiveBeyondEntry;
    const auto completionCurrent=[&](const char* stage) {
        if(generation!=currentPowerGeneration()||g_exitRequested.load(std::memory_order_acquire))return false;
        const auto entry=sgLatestKernelControlSuspendEntryFileTime();
        // Native can observe the next real Suspend before its window delivery or Windows 506.
        const auto suspend=g_sleepPowerDispatch.latestActualSuspend();
        const auto suspendAt=suspend?suspend.fileTime100ns:0;
        if(!completionReceipt||(entry<=completionReceipt&&suspendAt<=completionReceipt))return true;
        sgBlockSharedWakeClassification(generation);
        sgRevokeResumeEntryObservation();
        try{sgRecordFact("resume-classification-consumer-superseded",{{"generation",generation},
            {"stage",stage},{"receiptFileTime100ns",completionReceipt},{"laterKernelEntryFileTime100ns",entry},
            {"nativeSuspendFileTime100ns",suspendAt},{"nativeSuspendSequence",suspend.sequence},
            {"automaticReplay",false},{"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
        return false;
    };
    sgStopResumeClassificationWait(reason);
    if(!completionCurrent("after-classification-stop"))return;
    if(sgSleepRetryActive()){
        if(manual)sgAbortSleepIntent(reason, receiptWake);
        return;
    }
    if(manual){
        if(confirmedUserWake)g_sgAutomaticSleepBudget.confirmedOriginalUserWake(receiptWake);
        sgSleepTimeoutStop("classified-user-wake");
    }
    else if(sgSleepTimeoutSuccessAfter(origin))sgSleepTimeoutStop("classified-windows-success");
    g_sgModernStandbyActive=false;
    g_sgModernWakeClassified=true;
    g_sgModernWakeClassifiedTick=GetTickCount64();
    sgClearInternalSleepRequest(reason);
    const bool timeoutRetained=!manual&&!sgSleepTimeoutSuccessAfter(origin)&&sgSleepTimeoutSettleClassification(generation);
    if(!manual && reason && strcmp(reason,"no-entry-failure-evidence")==0) {
        g_sgResumeClassification.entryObservation=true;
        if(!sgResumeEntryObservationPresent(generation))sgRevokeResumeEntryObservation();
    }
    const bool entryRetained=sgResumeEntryObservationPresent(generation);
    // A successful original sleep can precede an unexpected wake. Only newer
    // evidence can supersede the separately admitted re-sleep.
    const bool retryAdmissionRetained=!manual &&
        sgNonUserWakeGuardEnabled() && sgRetryAdmissionHeld(SgRetryKind::UnexpectedWake,generation,origin);
    if(!retryAdmissionRetained)sgClearUnexpectedWake(reason,!timeoutRetained&&!entryRetained,
        acceptedButtonMessage ? acceptedButtonWake : 0);
    // Classification already retired its timer. An observer cannot strand the
    // original game lease at this point, and an uncertain call is not replayed.
    const auto observe=[&](const char* consumer,auto&& call) noexcept {
        try{call();}catch(...){try{sgRecordFact("resume-classification-consumer-failed",{
            {"generation",generation},{"consumer",consumer},{"automaticReplay",false}});}catch(...){} }
    };
    if(!completionCurrent("before-steam-close"))return;
    observe("steam-close",[]{sleepRecoveryAutoCloseSuspendEpisode();});
    if(!completionCurrent("after-steam-close"))return;
    // Reuse the actual interactive receipt, if present; even a current
    // button completion cannot forward an interactive PBT from before entry.
    if(interactive&&(!firstReceipt||sgLatestKernelControlSuspendEntryFileTime()<=firstReceipt))
        observe("steam-interactive",[&]{sleepRecoveryAutoInteractiveResume(generation,PBT_APMRESUMESUSPEND,interactive);});
    if(!completionCurrent("after-steam-interactive"))return;
    observe("completion-journal",[&]{sgRecordFact("resume-classification-complete",{{"generation",generation},{"reason",reason?reason:"unknown"},
        {"confirmedUserWake",confirmedUserWake},{"gameReadyOnly",gameReadyOnly},
        {"interactiveReceiptFileTime100ns",interactiveAt},{"originalHumanIntent100ns",receiptOrigin},
        {"powerButtonWake100ns",receiptWake},{"observedPowerButtonWake100ns",buttonWake},
        {"timeoutObservationRetained",timeoutRetained},
        {"entryObservationRetained",entryRetained},{"retryAdmissionRetained",retryAdmissionRetained},{"powerActionDispatched",false},
        {"detailLogsRequired",false},{"mandatoryEvidence",true}});});
    // Final resource recovery uses the original common owner and exact lease.
    if(!completionCurrent("before-common-recovery"))return;
    handlePowerResumeNotification(SgWork::WakeSuspend,reason,nullptr,gameReadyOnly,completionReceipt);
    // Input Ready may already have been de-duplicated. Notify the existing
    // deferred software consumer in this same generation, without a new budget.
    if(completionCurrent("before-shared-publication")&&sharedSleepWakeClassified(generation))
        publishSharedPowerLifecycle("native-wake-classification-complete");
}
static bool sgDeferModernResume(const ymcc::sleeppower::Dispatch::Receipt& receipt) {
    const auto type=receipt.type;
    const auto receiptTick=receipt.tick;
    if(type!=PBT_APMRESUMEAUTOMATIC&&type!=PBT_APMRESUMESUSPEND)return false;
    if(!sgModernStandbyRepairSupported()||sgAutomaticClassicSleepPending()||
       !g_guardEnabled||g_exitRequested.load(std::memory_order_acquire))return false;
    // Original506 may already be observed by its callback while GUI delivery
    // is queued. Refine the fallback before comparing the human veto.
    sgRefreshSleepTriggerOrigin();
    const auto generation=currentPowerGeneration();
    const auto original=g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire);
    // The first resume can trail an unissued timeout scheduler. It still
    // owns the original classification grace; accepted requests keep old handling.
    const bool unissuedTimeout=sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::SleepTimeout&&
        g_sgTask.retryAttempt==0&&g_sgRetryDueTick!=0;
    if(sgSleepRetryActive()&&!unissuedTimeout&&original&&
       !sgUserWakeCancelsSleepIntent(original,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire))&&
       !sgSleepTimeoutSuccessAfter(original))return true; // the accepted retry owns classification
    if(sgResumeClassificationOwned(generation)){
        if(!sgResumeClassificationHeld(generation)){sgStopResumeClassificationWait("known-veto-or-retired");return false;}
        if(type==PBT_APMRESUMESUSPEND&&receiptTick&&!g_sgResumeClassification.interactiveReceiptTick){
            g_sgResumeClassification.interactiveReceiptTick=receiptTick;
            g_sgResumeClassification.interactiveReceiptFileTime=receipt.fileTime100ns;
        }
        return true;
    }
    if((sgSleepRetryActive()&&!unissuedTimeout)||
       g_sgTask.generation!=generation||
       g_sgTask.mode!=SgSleepMode::S3||!g_sgRepairEligible||!g_sgSleepTriggerTick)return false;
    const auto origin=g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire);
    const auto now=sgNowFileTime();
    // A confirmed entry-failure retry can wake much later than the original
    // button window. A completion from before its Suspend cannot classify it.
    const auto suspend=g_sleepPowerDispatch.latestSleepBoundary();
    const auto& request=g_sgInternalSleepRequest;
    const auto retrySuspendBoundary=!sgSleepRetryActive() &&
        request.kind==SgRetryKind::EntryFailure && request.dispatchFileTime>origin &&
        request.dispatchTick && suspend && suspend.type==PBT_APMSUSPEND &&
        suspend.tick>=request.dispatchTick && suspend.tick<=receiptTick &&
        suspend.fileTime100ns>=request.wakeFloor() && suspend.fileTime100ns<=now
        ? suspend.fileTime100ns : 0;
    const bool entryClassification=(g_sgRetryEntryFailure||g_sgRetrySleepTimeout) && origin && now>=origin &&
        (now-origin<=SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL||retrySuspendBoundary||sgSleepTimeoutObservationHeld(generation));
    // An accepted UnexpectedWake can continue the same original chain. A newer
    // confirmed suspend and request-correlated 506 are not a new user intent.
    const auto unexpectedRetryEntry=sgConfirmedUnexpectedRetryEntry(origin,now,receiptTick);
    const auto nonUserEntry=unexpectedRetryEntry.value_or(origin);
    const bool nonUserWakeOnly=!entryClassification&&sgClassifyAgedNonUserWake(origin,nonUserEntry,now);
    const bool alreadyObserved=sgResumeClassificationObserved(generation)&&
        g_sgResumeClassification.attemptTick==g_sgSleepTriggerTick;
    const bool newerConfirmedRetry=nonUserWakeOnly&&unexpectedRetryEntry.value_or(0)&&
        suspend.tick>g_sgResumeClassification.firstReceiptTick;
    if((alreadyObserved&&!newerConfirmedRetry)||(!entryClassification&&!nonUserWakeOnly)||
       origin<=g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire)||
       sgUserWakeCancelsSleepIntent(origin,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire))||
       sgSleepTimeoutSuccessAfter((std::max)(origin,retrySuspendBoundary)))return false;
    if(!receiptTick)return false; // Unknown ingress time cannot be rejuvenated.
    const auto first=receiptTick;
    g_sgResumeClassification.origin=origin;
    g_sgResumeClassification.nonUserWakeEntry.store(nonUserWakeOnly?nonUserEntry:0,std::memory_order_release);
    g_sgResumeClassification.attemptTick=g_sgSleepTriggerTick;
    g_sgResumeClassification.firstReceiptTick=first;
    g_sgResumeClassification.firstReceiptFileTime=receipt.fileTime100ns;
    g_sgResumeClassification.deadlineTick=first+SG_NON_USER_WAKE_CLASSIFY_MS;
    g_sgResumeClassification.interactiveReceiptTick=type==PBT_APMRESUMESUSPEND?receiptTick:0;
    g_sgResumeClassification.interactiveReceiptFileTime=type==PBT_APMRESUMESUSPEND?receipt.fileTime100ns:0;
    g_sgResumeClassification.retrySuspendBoundary.store(retrySuspendBoundary,std::memory_order_release);
    g_sgResumeClassification.retrySuspendSequence=retrySuspendBoundary?suspend.sequence:0;
    g_sgResumeClassification.observedGeneration.store(generation,std::memory_order_release);
    sgHoldSharedWakeClassification(generation);
    const auto tick=GetTickCount64();
    const auto delay=tick<g_sgResumeClassification.deadlineTick?g_sgResumeClassification.deadlineTick-tick:1ULL;
    if(!g_hwnd||!SetTimer(g_hwnd,SG_RESUME_CLASSIFY_TIMER_ID,static_cast<UINT>(delay),nullptr)){
        sgStopResumeClassificationWait("timer-registration-failed");return false;
    }
    // A diagnostics failure must not unwind an already-registered classification.
    try{sgRecordFact("resume-classification-pending",{{"generation",generation},{"code",type},
        {"originalHumanIntent100ns",origin},{"firstReceiptTickMs",first},
        {"deadlineTickMs",g_sgResumeClassification.deadlineTick},{"observationOnly",true},
        {"awaitingUnexpectedWakeEvidence",nonUserWakeOnly},
        {"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
    return true;
}
// Refine only this already-admitted original receipt. A late506 cannot
// allocate a generation, replay game pause or refund an action/deadline.
static bool sgJoinResumeEntryObservationOriginal(int reason,ULONGLONG original) {
    const auto generation=currentPowerGeneration();
    if(reason!=1 || !original)return false;
    const auto observed=g_sgResumeClassification.origin;
    if(!sgResumeEntryObservationPresent(generation)){
        // Retired/disabled/expired observations cannot turn their own delayed
        // original506 into a new power cycle. The independent timeout keeps
        // its existing late-original join; a newer genuine entry still passes.
        if(sgResumeClassificationObserved(generation) && !sgResumeClassificationOwned(generation) &&
           !sgSleepRetryActive() && observed && original<=observed &&
           observed-original<=SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL &&
           !sgSleepTimeoutObservationHeld(generation)){
            try{sgRecordFact("s0-intent-ignored",{{"reason","retired-entry-observation-original"},
                {"generation",generation},{"eventFileTime100ns",original},
                {"observedOrigin100ns",observed},{"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
            return true;
        }
        return false;
    }
    const auto now=sgNowFileTime();
    if(original>observed || observed-original>SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL ||
       now<original || now-original>SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL ||
       original<=g_sgClosedSleepIntentFileTime.load(std::memory_order_acquire) ||
       g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire)!=original ||
       g_sgLastKernel506EventFileTime.load(std::memory_order_acquire)!=original ||
       sgUserWakeCancelsSleepIntent(original,g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire)) ||
       sgSleepTimeoutSuccessAfter(original))return false;
    (void)sgSleepTimeoutJoinEntry(reason,original);
    g_sgResumeClassification.origin=original;
    g_sgLastPowerButtonSleepIntentFileTime.store(original,std::memory_order_release);
    sgSleepTimeoutArm(reason,original);
    try {sgRecordFact("entry-failure-observation-origin-refined",{{"generation",generation},
        {"originalHumanIntent100ns",original},{"originalDeadline100ns",original+SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL},
        {"entryReason",reason},{"budgetReset",false},{"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
    sgArmMonitorEntryFailureTimer("late-original-entry-after-classification");
    const auto at=g_sgResumeClassification.entryExitFileTime;
    const int exitReason=g_sgResumeClassification.entryExitReason;
    if(at && at>=original && at<=now && sgS0EntryFailureEligible(exitReason,GetTickCount64())){
        g_sgLastS0WakeReason=exitReason;
        sgStopMonitorEntryFailureTimer("joined-original-failed-exit");
        sgResumeEntryObservationInterrupt(exitReason,at,original);
        sgHandleModernStandbyWake(false,at);
    }
    return true;
}
static bool sgJoinPendingResumeEntry(int reason,ULONGLONG original) {
    const auto generation=currentPowerGeneration();
    const bool waiting=sgResumeClassificationOwned(generation);
    const bool classifiedRetry=sgResumeClassificationObserved(generation)&&sgSleepRetryActive()&&
        g_sgTask.generation==generation;
    if(reason!=1||!original||(!waiting&&!classifiedRetry))return false;
    if(original>g_sgResumeClassification.origin){
        sgStopResumeClassificationWait("newer-user-entry");
        g_sgModernStandbyActive=false;return false;
    }
    g_sgLastPowerButtonSleepIntentFileTime.store(original,std::memory_order_release);
    g_sgResumeClassification.origin=original;
    if(classifiedRetry){
        // Original506 GUI may trail its own failed507 and the admitted retry.
        // Join its original identity without replacing kind/attempt or deadline.
        sgSleepTimeoutArm(reason,original);
        try{sgRecordFact("s0-intent-joined-classified-retry",{{"generation",generation},
            {"originalHumanIntent100ns",original},{"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
        return true;
    }
    // Refinement is the same window, so retain its first display deadline.
    if(g_monitorEntryFailureTimerArmed&&g_monitorEntryFailureGeneration==generation)
        g_monitorEntryFailureIntent=original;
    g_sgModernStandbyActive=true;
    g_sgModernStandbyGeneration=generation;
    try{sgMarkUserStandby("kernel-power-506-pending-resume",reason,original);}catch(...){}
    sgSleepTimeoutArm(reason,original);
    sgArmMonitorEntryFailureTimer("pending-resume-entry-refined");
    try{sgRecordFact("s0-intent-joined-pending-resume",{{"generation",generation},
        {"originalHumanIntent100ns",original},{"deadlineTickMs",g_sgResumeClassification.deadlineTick},
        {"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
    return true;
}
static void sgResumeClassificationTick() {
    if(g_hwnd)KillTimer(g_hwnd,SG_RESUME_CLASSIFY_TIMER_ID);
    const auto generation=g_sgResumeClassification.generation.load(std::memory_order_acquire);
    if(!generation)return;
    if(generation!=currentPowerGeneration()||g_exitRequested.load(std::memory_order_acquire)){
        sgStopResumeClassificationWait("retired-generation-or-exit");return;
    }
    if(sgRetireResumeClassificationBeforeKernelEntry(generation))return;
    if(!sgResumeClassificationHeld(generation)){
        sgFinishResumeClassification("classification-veto-or-disabled");return;
    }
    const auto tick=GetTickCount64();
    if(tick<g_sgResumeClassification.deadlineTick){
        if(!SetTimer(g_hwnd,SG_RESUME_CLASSIFY_TIMER_ID,
            static_cast<UINT>(g_sgResumeClassification.deadlineTick-tick),nullptr))
            sgFinishResumeClassification("classification-timer-failed");
        return;
    }
    if(g_sgResumeClassification.nonUserWakeEntry.load(std::memory_order_acquire)){
        // A classification deadline is not wake evidence. Do not hand this
        // aged intent to the short-entry display/observation continuation.
        sgFinishResumeClassification("no-original-non-user-wake-evidence");
        return;
    }
    // A real OFF->ON window already owns five seconds of continuous display
    // evidence. Join its remaining time, never restart or shorten that window.
    sgArmMonitorEntryFailureTimer("resume-classification-display-handoff");
    const auto now=sgNowFileTime();
    if(g_monitorEntryFailureTimerArmed&&g_monitorEntryFailureGeneration==generation&&
       g_monitorEntryFailureIntent==g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire)){
        if(now>=g_monitorEntryFailureDeadline){sgMonitorEntryFailureTick();}
        else {
            const auto remaining=(g_monitorEntryFailureDeadline-now+9999ULL)/10000ULL;
            if(SetTimer(g_hwnd,SG_RESUME_CLASSIFY_TIMER_ID,static_cast<UINT>(remaining),nullptr))return;
        }
    }
    if(sgSleepRetryActive()){sgStopResumeClassificationWait("classified-entry-retry");return;}
    sgFinishResumeClassification("no-entry-failure-evidence");
}

static bool sgIgnorePowerReturnBeforeCurrentIntent(const ymcc::sleeppower::Dispatch::Receipt& receipt) {
    const bool queryRejected=receipt.type==PBT_APMQUERYSUSPENDFAILED||receipt.type==PBT_APMQUERYSTANDBYFAILED;
    const bool finalResume=receipt.type==PBT_APMRESUMECRITICAL||receipt.type==PBT_APMRESUMESUSPEND;
    if(!queryRejected&&!finalResume&&receipt.type!=PBT_APMRESUMEAUTOMATIC)return false;
    const auto origin=g_sgLastPowerButtonSleepIntentFileTime.load(std::memory_order_acquire);
    const bool taskCurrent=g_sgTask.generation==currentPowerGeneration();
    const bool protectsOriginal=taskCurrent&&origin&&g_sgRepairEligible;
    const auto entry=g_sgLatestUserSleepEntryFileTime.load(std::memory_order_acquire);
    // A callback predating a newer ORIGINAL entry is stale. UI processing time
    // is not the sleep origin: a real wake can precede delayed suspend handling.
    const bool beforeOriginal=protectsOriginal&&entry==origin&&receipt.fileTime100ns&&receipt.fileTime100ns<entry;
    // The independent timeout keeps its original intent even after the wake guard retires its marker.
    // A query failure can also stop this timer through the window handler.
    const auto timeoutOrigin=sgSleepTimeoutOwnedOriginalIntent();
    const bool beforeTimeout=timeoutOrigin&&receipt.fileTime100ns&&receipt.fileTime100ns<timeoutOrigin;
    // The timeout sender can still own an attempt after the original guard
    // retires its marker. Reuse the sender's ingress watermark to identify
    // notifications already observed by the coordinator, even in the same tick.
    const auto& request=g_sgInternalSleepRequest;
    const bool ownsAttempt=taskCurrent&&sgSleepRetryActive()&&
        request.kind==g_sgTask.retryKind&&request.dispatchTick;
    const bool observedBeforeAttempt=ownsAttempt&&receipt.sequence&&
        receipt.sequence<=request.notificationSequenceAtDispatch;
    const bool beforeAttempt=observedBeforeAttempt||
        (ownsAttempt&&receipt.tick&&receipt.tick<request.dispatchTick)||
        (ownsAttempt&&receipt.fileTime100ns&&receipt.fileTime100ns<request.callFileTime);
    // The dispatched attempt can outlive both the original guard and the timeout.
    const bool missingForwardTime=receipt.callback&&
        ((protectsOriginal&&(!receipt.tick||(queryRejected&&!receipt.fileTime100ns)))||
         ((timeoutOrigin||ownsAttempt)&&(!receipt.tick||!receipt.fileTime100ns)));
    // A 506 can already own the original timeline without having updated the
    // window's task, generation or power-button cache. A resume predating it
    // cannot enter the common recovery path or touch the successor's lease.
    ULONGLONG laterKernelEntry=0;
    const bool beforeKernelEntry=!queryRejected &&
        sgKernelPowerWakePredatesLatestEntry(0,receipt.fileTime100ns,&laterKernelEntry);
    if(!beforeOriginal&&!beforeTimeout&&!beforeAttempt&&!missingForwardTime&&!beforeKernelEntry)return false;
    try{sgRecordFact(queryRejected?"sleep-query-rejection-ignored":"power-resume-ignored",{{"reason",
        beforeTimeout?"receipt-before-current-timeout-intent":beforeOriginal?"receipt-before-current-original-entry":beforeAttempt?"receipt-before-current-attempt":
        beforeKernelEntry?"receipt-before-kernel-entry":"forwarded-receipt-time-unknown"},
        {"generation",currentPowerGeneration()},{"receiptSequence",receipt.sequence},
        {"receiptFileTime100ns",receipt.fileTime100ns},{"originalHumanIntent100ns",beforeTimeout?timeoutOrigin:origin},
        {"laterKernelEntryFileTime100ns",laterKernelEntry},
        {"retryDispatchNotificationSequence",ownsAttempt?request.notificationSequenceAtDispatch:0},
        {"detailLogsRequired",false},{"mandatoryEvidence",true}});}catch(...){}
    return true;
}
