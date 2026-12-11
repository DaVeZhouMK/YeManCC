void joinArmOriginalField(){
 baseCycle(true,false);joinInjectSuspendOnDispatch=false;const auto origin=nowFile;
 at(13000);originalEntry(origin);resumeAutomatic();resumeInteractive();drainActualWake();handle506(1,origin);
 at(14000);const auto exit=origin+3675033ULL*10ULL;g_sgLastKernel507EventFileTime=exit;handle507Native(32,exit);
 check(sgSleepRetryActive()&&timerDue&&frozen&&!requestCount,"joined original field failed to arm one original retry");
}
void joinPendingDuringActualSender(){
 joinArmOriginalField();const auto originalGeneration=generation;
 joinInjectSuspendOnDispatch=true;dispatch();
 check(requestCount==0,"new PBT during actual sender still reached system sleep terminal");
 check(g_sleepPowerDispatch.pendingSuspend()&&g_sensorSuspendCallbackActive,"actual callback did not retain Native pending and sensor pause");
 check(frozen&&generation==originalGeneration,"pending Windows suspend must retain exact paused lease");
 check(!sgSleepRetryActive(),"canceled sender retained a scheduled retry");
 passed("joined-field-new-pbt-inside-actual-sender");
}
void joinPendingBeforeOldTimer(){
 joinArmOriginalField();const auto old=generation;
 suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);dispatch();
 check(requestCount==0&&frozen,"old scheduled timer crossed pending Native suspend or returned paused lease");
 const auto pending=g_sleepPowerDispatch.pendingReplay();check(bool(pending),"new suspend has no original delivery receipt");
 const auto claim=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,nowTick);
 check(bool(claim),"new suspend receipt cannot be claimed");handleSuspendAdmission(PBT_APMSUSPEND,&claim);g_sleepPowerDispatch.complete(claim,nowTick);
 check(!g_sleepPowerDispatch.pendingSuspend(),"current suspend receipt completion stranded pending state");
 at(nowTick+60000);g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;
 handle507Native(1,nowFile);resumeAutomatic();resumeInteractive();drainActualWake();
 check(!requestCount&&!frozen&&!classificationTimerDue,"new Windows cycle could not complete normal exact-lease return");
 check(generation>=old&&resumeCount==1,"normal successor duplicated or missed one exact lease return");
 passed("joined-old-timer-new-suspend-full-return");
}
void joinLongReason1Control(){
 baseCycle(true,false);joinInjectSuspendOnDispatch=false;const auto original=nowFile;
 at(10000+1348983);originalEntry(original);
 const auto exit=original+1348983184ULL*10ULL;
 g_sgLastPowerButtonWakeEventFileTime=exit;g_sgOriginalPowerButtonWakeFileTime=exit;
 resumeAutomatic();resumeInteractive();drainActualWake();handle506(1,original);
 g_sgLastKernel507EventFileTime=exit;handle507Native(1,exit);drainActualWake();
 check(!requestCount&&!sgSleepRetryActive()&&!classificationTimerDue,"long Reason1 entered automatic resleep or quick observation");
 check(!frozen&&resumeCount==1,"long manual wake lost exact lease return");
 // ROG002519: the real Reason1 handler retires intent before classification
 // completion. Its ordinary receipt must retain the exact accepted witness.
 baseCycle(true,false);const auto fieldOrigin=nowFile,fieldGeneration=generation;
 originalEntry(fieldOrigin);handle506(1,fieldOrigin);
 at(nowTick+27174);resumeAutomatic();resumeInteractive();drainActualWake();
 check(classificationTimerDue&&g_sgResumeClassification.origin==fieldOrigin,
       "manual receipt: original classification witness was not established");
 check(g_sgAutomaticSleepBudget.consume()&&g_sgAutomaticSleepBudget.consume(),
       "manual receipt: pre-existing request account could not be charged");
 const auto fieldWake=nowFile;g_sgLastPowerButtonWakeEventFileTime=fieldWake;
 g_sgOriginalPowerButtonWakeFileTime=fieldWake;g_sgLastKernel507EventFileTime=fieldWake;
 handle507Native(1,fieldWake);drainActualWake();
 const auto receipt=[&]() -> const json& {
  const json* value=nullptr;unsigned count=0;
  for(const auto& fact:facts)if(fact.first=="resume-classification-complete"){value=&fact.second;++count;}
  check(count==1&&value,"manual receipt: expected one original completion record");return *value;
 };
 const auto& human=receipt();
 check(g_sgLastPowerButtonSleepIntentFileTime.load()==0&&human.value("confirmedUserWake",false),
       "manual receipt: retired original intent mislabeled confirmed power-button wake");
 check(human.at("originalHumanIntent100ns")==fieldOrigin&&human.at("powerButtonWake100ns")==fieldWake,
       "manual receipt: completion lost original intent or exact wake evidence");
 check(!requestCount&&!sgSleepRetryActive()&&!classificationTimerDue&&!timeoutTimerDue&&!timerDue&&
       !frozen&&resumeCount==1&&generation==fieldGeneration&&g_sgAutomaticSleepBudget.requests()==0,
       "manual receipt: diagnostic correction changed cancellation, owner return or request account");
 // The parsed message time is zero when missing even when the callback
 // published a nonzero collection-time fallback. Keep that absence explicit.
 for(const std::string mode:{"missing-original","later-callback","future-original","matching-original"}){
  baseCycle(false,false);const auto original=nowFile;originalEntry(original);handle506(1,original);
  at(nowTick+2000);resumeAutomatic();drainActualWake();
  check(classificationTimerDue,"manual receipt: parsed-message control did not establish classifier");
  const auto eventTime=mode=="missing-original"?0ULL:mode=="future-original"?nowFile+10000:nowFile-10000;
  const auto witness=mode=="matching-original"?eventTime:0ULL;
  g_sgLastPowerButtonWakeEventFileTime=mode=="matching-original"?eventTime:nowFile;
  g_sgOriginalPowerButtonWakeFileTime=mode=="later-callback"?nowFile:witness;
  check(g_sgAutomaticSleepBudget.consume(),"manual receipt: initial request charge failed");
  const auto beforeReturn=resumeCount;
  handle507Native(1,eventTime);drainActualWake();
  if(mode=="missing-original"||mode=="future-original"){
   unsigned vetoes=0;
   for(const auto& [name,detail]:facts){
    check(name!="s0-user-wake-accepted"&&name!="resume-classification-complete",
          "manual receipt: unqualified event completed recovery");
    if(name=="s0-user-wake-ignored"&&detail.value("manualVetoOnly",false)&&
       !detail.value("actionPermitted",true)&&detail.at("eventFileTime100ns")==eventTime)++vetoes;
   }
   check(vetoes==1&&classificationTimerDue&&g_sgResumeClassification.origin==original&&
         g_sgLastPowerButtonSleepIntentFileTime.load()==original&&resumeCount==beforeReturn,
         "manual receipt: veto-only event must preserve the exact pending recovery owner");
   check(!requestCount&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==1,
         "manual receipt: rejected recovery must not send or refill a request");
   const auto originalWake=nowFile;
   g_sgLastPowerButtonWakeEventFileTime=originalWake;
   g_sgOriginalPowerButtonWakeFileTime=originalWake;g_sgLastKernel507EventFileTime=originalWake;
   handle507Native(1,originalWake);drainActualWake();
   const auto& confirmed=receipt();
   check(confirmed.value("confirmedUserWake",false)&&confirmed.at("powerButtonWake100ns")==originalWake&&
         !classificationTimerDue&&g_sgAutomaticSleepBudget.requests()==0&&!requestCount,
         "manual receipt: a subsequent valid original can still finish the same classification");
   continue;
  }
  const auto& exact=receipt();
  check(exact.value("confirmedUserWake",false)==(witness!=0),
        "manual receipt: missing/future original or later callback replaced this message witness");
  check(exact.at("powerButtonWake100ns")==witness,
        "manual receipt: original GUI message time was replaced with callback collection time");
  unsigned accepted=0;
  for(const auto& [name,detail]:facts)if(name=="s0-user-wake-accepted"){
   ++accepted;
   check(detail.at("eventFileTime100ns")==witness,
         "manual acceptance: unusable original time was exported as a pairing witness");
  }
  check(accepted==1,"manual acceptance: missing or repeated acceptance receipt");
  check(g_sgAutomaticSleepBudget.requests()==(witness?0:1),"manual acceptance: request budget requires the matching original wake");
  check(!requestCount&&!sgSleepRetryActive()&&!classificationTimerDue,
        "manual receipt: missing original diagnostic changed accepted human cancellation");
 }
 // Reason text alone, missing/old evidence, or a different current intent
 // cannot manufacture a confirmed human wake or refund the request account.
 for(const std::string mode:{"missing","old","unknown-reason","new-intent"}){
  baseCycle(false,false);const auto original=nowFile;originalEntry(original);handle506(1,original);
  at(nowTick+2000);resumeAutomatic();drainActualWake();
  check(classificationTimerDue&&g_sgResumeClassification.origin==original,
        "manual receipt: negative control lost original classifier");
  sgClearUnexpectedWake("fixture-retired-original",true);
  const auto observed=mode=="missing"?0ULL:mode=="old"?original-1:nowFile;
  g_sgLastPowerButtonWakeEventFileTime=observed;g_sgOriginalPowerButtonWakeFileTime=observed;
  if(mode=="new-intent"){g_sgLastPowerButtonSleepIntentFileTime=nowFile+1;originalEntry(nowFile+1);}
  check(g_sgAutomaticSleepBudget.consume(),"manual receipt: negative request charge failed");
  sgFinishResumeClassification(mode=="unknown-reason"?"no-entry-failure-evidence":"power-button-wake");
  const auto& rejected=receipt();
  check(!rejected.value("confirmedUserWake",true),"manual receipt: reason/missing/older/foreign intent fabricated human proof");
  check(rejected.at("originalHumanIntent100ns")==original&&rejected.at("powerButtonWake100ns")==0&&rejected.at("observedPowerButtonWake100ns")==observed,
        "manual receipt: negative evidence values were replaced");
  check(!requestCount&&g_sgAutomaticSleepBudget.requests()==1,
        "manual receipt: diagnostic-only branch dispatched or refunded a request");
 }
 passed("joined-original-long-residency-reason1");
}
void joinConsumedSuspendBeforeOldTimer(){
 joinArmOriginalField();const auto old=generation,due=timerDue;const auto spent=g_sgAutomaticSleepBudget.requests();
 suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
 const auto pending=g_sleepPowerDispatch.pendingReplay();check(bool(pending),"consumed suspend lost original receipt");
 const auto claim=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,nowTick);check(bool(claim),"consumed suspend cannot claim original receipt");
 handleSuspendAdmission(PBT_APMSUSPEND,&claim);g_sleepPowerDispatch.complete(claim,nowTick);
 check(!g_sleepPowerDispatch.pendingSuspend()&&!sgSleepRetryActive()&&!timerDue,"completed new suspend retained old scheduled attempt");
 check(frozen&&generation==old&&!requestCount,"consumed suspend lost exact paused lease or sent another sleep");
 at(due);sgDispatchSameModeRetry();
 check(!requestCount&&g_sgAutomaticSleepBudget.requests()==spent,"already-queued old timer dispatched or spent after consumed suspend");
 at(nowTick+60000);g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;
 handle507Native(1,nowFile);resumeAutomatic();resumeInteractive();drainActualWake();
 check(!frozen&&resumeCount==1&&!classificationTimerDue&&!sgSleepRetryActive(),"consumed suspend successor failed exact lease return");
 sgDispatchSameModeRetry();check(!requestCount,"retired old timer dispatched after normal successor return");
 passed("joined-consumed-suspend-before-old-timer-full-return");
}
void joinDuplicateResumeBeforeRetry(){
 joinArmOriginalField();const auto old=generation,due=timerDue,origin=g_sgLastPowerButtonSleepIntentFileTime.load();
 const auto spent=g_sgAutomaticSleepBudget.requests(),attempt=g_sgTask.retryAttempt;
 resumeAutomatic();resumeInteractive();drainActualWake();
 check(sgSleepRetryActive()&&timerDue==due&&g_sgTask.retryAttempt==attempt,"duplicate resume replaced original scheduled attempt or deadline");
 check(generation==old&&g_sgTask.generation==old&&g_sgLastPowerButtonSleepIntentFileTime.load()==origin&&frozen,"duplicate resume replaced original intent or lease");
 check(!requestCount&&g_sgAutomaticSleepBudget.requests()==spent,"duplicate resume sent sleep or changed original action account");
 dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==spent+1,"current original retry did not send and charge exactly once");
 sgDispatchSameModeRetry();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==spent+1,"late duplicate timer replayed accepted request");
 passed("joined-duplicate-resume-before-retry-keeps-original-attempt");
}

// Same joined consumer, ROG 193736: resources return before the late evidence.
// Windows SleepEntered=false is field provenance, not a second model/predicate.
ULONGLONG joinLateEntryAfterClassification(){
 baseCycle(true,false);joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
 const auto origin=nowFile,start=nowTick,gen=generation,attempt=g_sgSleepTriggerTick;
 originalEntry(origin);handle506(1,origin);
 check(generation==gen&&g_sgTask.generation==gen&&frozen,"ROG193736: early original506 changed original sleep owner");
 at(start+1375);resumeAutomatic();resumeInteractive();drainActualWake();
 check(classificationTimerDue==start+3375&&frozen&&!requestCount,"ROG193736: first receipt did not own original two-second classification");
 at(classificationTimerDue);sgResumeClassificationTick();drainActualWake();
 check(!classificationTimerDue&&!sgSleepRetryActive()&&!timerDue&&!monitorTimerDue&&!requestCount,
  "ROG193736: classification expiry dispatched or retained active work before evidence");
 check(!frozen&&resumeCount==1&&g_sgTask.generation==0&&g_sgTask.mode==SgSleepMode::Unknown,
  "ROG193736: normal classification did not return the exact game lease and task");
 check(generation==gen&&g_powerLifecycle==PowerLifecycle::Ready&&sharedSleepWakeClassified(gen),
  "ROG193736: observation blocked ordinary software/input Ready or changed power generation");
 check(attempt==start&&g_sgLastPowerButtonSleepIntentFileTime.load()==origin,
  "ROG193736: original entry identity was replaced before delayed evidence");
 return origin;
}
void joinLateEntryDeliver507(ULONGLONG origin){
 const auto stamp=origin+4398478ULL*10ULL;
 g_sgLastKernel507EventFileTime=stamp;handle507Native(32,static_cast<LPARAM>(stamp));
}
void joinLateEntryCheckScheduled(ULONGLONG origin,const char* failure){
 check(sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::EntryFailure&&timerDue,failure);
 check(g_sgTask.generation==generation&&g_sgTask.mode==SgSleepMode::S3&&g_sgTask.retryAttempt==0,
  "ROG193736: late evidence did not join the original unissued EntryFailure attempt");
 check(g_sgSleepTriggerTick==(origin-epoch)/10000ULL&&
  g_entryFailureQuickDeadline==origin+SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL,
  "ROG193736: late evidence restarted the original trigger or thirty-second deadline");
 check(timerDue==nowTick+SG_NON_USER_WAKE_CLASSIFY_MS&&g_sgRetryDueTick==timerDue&&!requestCount,
  "ROG193736: late evidence bypassed/refunded original expanded-exit scheduler grace");
 check(!frozen&&resumeCount==1&&!classificationTimerDue,
  "ROG193736: late admission re-froze or returned the already recovered game lease");
}
void joinLateEntryField(){
 const auto origin=joinLateEntryAfterClassification(),gen=generation,start=(origin-epoch)/10000ULL;
 at(start+4414);sgObserveEntryFailureDisplay(1,"rog193736-session-on");
 at(start+5415);joinLateEntryDeliver507(origin);
 joinLateEntryCheckScheduled(origin,"ROG193736: late507 after completed classifier did not rejoin original EntryFailure");
 check(g_sgAutomaticSleepBudget.requests()==0&&generation==gen,"ROG193736: evidence consumed a request or changed generation");
 dispatch();drainActualWake();
 // joinSuspend executes the actual sender and rejects any non-FALSE argument.
 check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1&&generation==gen,
  "ROG193736: original actual tripleFALSE sender did not send and charge exactly once");
 sgDispatchSameModeRetry();check(requestCount==1,"ROG193736: queued timer replayed accepted sleep");
 passed("joined-rog193736-classifier-complete-late507-original-retry");
}
static void joinMonitorSleepIngress(bool duringJournal){
 const auto origin=joinLateEntryAfterClassification(),start=(origin-epoch)/10000ULL,gen=generation;
 at(start+4414);sgObserveEntryFailureDisplay(1,"monitor-original-on");
 const auto due=monitorTimerDue;
 check(due==start+9414&&g_monitorEntryFailureTimerArmed,"monitor ingress: original deadline missing");
 at(due);
 const auto publish=[] {suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);};
 if(duringJournal){
  joinCleanupFactEvent="monitor-entry-failure-timeout";joinCleanupFactSource.clear();
  joinCleanupFactFired=false;joinCleanupFactHook=publish;
 }else publish();
 const auto active=g_sgModernStandbyActive,classified=g_sgModernWakeClassified;
 const auto classifiedTick=g_sgModernWakeClassifiedTick,interrupted=g_entryFailureInterruptedAt;
 const auto expanded=g_entryFailureExpanded;
 const auto deadline=g_entryFailureQuickDeadline;
 const auto spent=g_sgAutomaticSleepBudget.requests();
 sgMonitorEntryFailureTick();
 check((!duringJournal||joinCleanupFactFired)&&g_sleepPowerDispatch.pendingSuspend()&&generation==gen,
  "monitor ingress: real Suspend callback did not precede window delivery");
 check(!g_monitorEntryFailureTimerArmed&&!monitorTimerDue&&!timerDue&&!requestCount&&!sgSleepRetryActive()&&
  g_sgAutomaticSleepBudget.requests()==spent,"monitor ingress: stale timer scheduled or charged retry");
 check(g_sgModernStandbyActive==active&&g_sgModernWakeClassified==classified&&
  g_sgModernWakeClassifiedTick==classifiedTick&&g_entryFailureInterruptedAt==interrupted&&
  g_entryFailureQuickDeadline==deadline&&g_entryFailureExpanded==expanded,
  "monitor ingress: stale timeout published classification after newer Suspend");
 check(!frozen&&resumeCount==1,"monitor ingress: old timeout touched returned lease");
}
static void joinMonitorJournalEntry(unsigned stage){
 const auto origin=joinLateEntryAfterClassification(),start=(origin-epoch)/10000ULL,gen=generation;
 at(start+4414);sgObserveEntryFailureDisplay(1,"monitor-journal-original-on");
 const auto due=monitorTimerDue;
 check(due==start+9414&&g_monitorEntryFailureTimerArmed,"monitor journal: original deadline missing");
 at(stage==2?due-1:due);
 const auto published=g_sgLatestSleepEntryFileTime.load();
 const auto observed=g_sleepPowerDispatch.observedSequence();
 const auto active=g_sgModernStandbyActive,classified=g_sgModernWakeClassified,expanded=g_entryFailureExpanded;
 const auto classifiedTick=g_sgModernWakeClassifiedTick,interrupted=g_entryFailureInterruptedAt;
 const auto deadline=g_entryFailureQuickDeadline;
 const auto spent=g_sgAutomaticSleepBudget.requests();
 const bool superseded=stage!=3;
 const auto stamp=superseded?nowFile:origin;
 if(stage==1){
  joinCleanupFactEvent="monitor-entry-failure-timeout";joinCleanupFactSource.clear();
  joinCleanupFactFired=false;
  joinCleanupFactHook=[]{sgSleepTimeoutRecordKernel(506,1,nowFile,currentPowerGeneration());};
 }else sgSleepTimeoutRecordKernel(506,1,stamp,gen);
 sgMonitorEntryFailureTick();
 check((stage!=1||joinCleanupFactFired)&&g_sgKernelCycles.latest().entry.at==stamp&&
  g_sgLatestSleepEntryFileTime.load()==published&&g_sleepPowerDispatch.observedSequence()==observed&&
  !g_sleepPowerDispatch.pendingSuspend()&&generation==gen,"monitor journal: 506 was not journal-only");
 check(!frozen&&resumeCount==1&&!requestCount&&g_sgAutomaticSleepBudget.requests()==spent,
  "monitor journal: touched original game lease, power sender or budget");
 std::cout<<"MONITOR_JOURNAL_506 "<<json{{"stage",stage},{"retryActive",sgSleepRetryActive()},
  {"monitorTimer",monitorTimerDue!=0},{"classificationChanged",g_sgModernWakeClassifiedTick!=classifiedTick}}.dump()<<std::endl;
 if(superseded){
  check(!g_monitorEntryFailureTimerArmed&&!monitorTimerDue&&!timerDue&&!sgSleepRetryActive(),
   "monitor journal: old monitor kept or scheduled retry work");
  check(g_sgModernStandbyActive==active&&g_sgModernWakeClassified==classified&&
   g_sgModernWakeClassifiedTick==classifiedTick&&g_entryFailureInterruptedAt==interrupted&&
   g_entryFailureQuickDeadline==deadline&&g_entryFailureExpanded==expanded,
   "monitor journal: old display timer modified the successor classification");
 }else joinLateEntryCheckScheduled(origin,"monitor journal: same 506 suppressed valid retry");
}
static void joinMonitorUnclassifiedResume(unsigned stage){
 const auto origin=joinLateEntryAfterClassification(),start=(origin-epoch)/10000ULL;
 const auto publish=[] {g_sgKernelCycles.recordUnclassifiedClassicResume({nowFile,currentPowerGeneration()});};
 const auto active=g_sgModernStandbyActive,classified=g_sgModernWakeClassified,expanded=g_entryFailureExpanded;
 const auto classifiedTick=g_sgModernWakeClassifiedTick,interrupted=g_entryFailureInterruptedAt;
 const auto deadline=g_entryFailureQuickDeadline;
 at(start+4414);
 if(stage==0)publish();
 else if(stage==3)g_sgKernelCycles.recordUnclassifiedClassicResume({origin-1,currentPowerGeneration()});
 sgObserveEntryFailureDisplay(1,"monitor-unclassified-resume");
 if(stage!=0){
  check(monitorTimerDue==start+9414&&g_monitorEntryFailureTimerArmed,"monitor classic evidence: original timer missing");
  at(monitorTimerDue);
  if(stage==1)publish();
  if(stage==2){
   joinCleanupFactEvent="monitor-entry-failure-timeout";joinCleanupFactSource.clear();
   joinCleanupFactFired=false;joinCleanupFactHook=publish;
  }
  sgMonitorEntryFailureTick();
  check(stage!=2||joinCleanupFactFired,"monitor classic evidence: timeout log interleave missing");
 }
 if(stage==3){joinLateEntryCheckScheduled(origin,"older unclassified 107 blocked the monitor control");return;}
 check(!g_monitorEntryFailureTimerArmed&&!monitorTimerDue&&!timerDue&&!requestCount&&!sgSleepRetryActive()&&
       !g_sgAutomaticSleepBudget.requests(),"unclassified 107 left the old display confirmation armed");
 check(g_sgModernStandbyActive==active&&g_sgModernWakeClassified==classified&&g_entryFailureExpanded==expanded&&
       g_sgModernWakeClassifiedTick==classifiedTick&&g_entryFailureInterruptedAt==interrupted&&
       g_entryFailureQuickDeadline==deadline,"unclassified 107 must not let a display timer publish a classified wake");
}
void joinLateEntryDisplay(){
 const auto origin=joinLateEntryAfterClassification(),start=(origin-epoch)/10000ULL,gen=generation;
 at(start+4414);sgObserveEntryFailureDisplay(1,"rog193736-display-only-on");
 const auto due=monitorTimerDue;
 check(due==start+9414&&g_monitorEntryFailureTimerArmed,
  "ROG193736: late display after completed classifier did not arm original five-second monitor");
 check(!frozen&&resumeCount==1&&g_sgTask.generation==0&&!requestCount&&!timerDue&&!classificationTimerDue,
  "ROG193736: display observation rebuilt a task or held game resources before confirmation");
 at(due-1);sgMonitorEntryFailureTick();
 check(monitorTimerDue==due&&!sgSleepRetryActive()&&!requestCount,
  "ROG193736: pure display shortened/refunded original five-second confirmation");
 at(due);sgMonitorEntryFailureTick();
 joinLateEntryCheckScheduled(origin,"ROG193736: original display confirmation did not rejoin EntryFailure");
 check(generation==gen&&g_sgAutomaticSleepBudget.requests()==0,"ROG193736: display confirmation spent or replaced original account");
 dispatch();drainActualWake();
 check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1&&generation==gen,
  "ROG193736: pure display did not reach actual tripleFALSE sender exactly once");
 joinMonitorSleepIngress(false);joinMonitorSleepIngress(true);
 for(const auto stage:{0U,1U,2U,3U})joinMonitorJournalEntry(stage);
 for(const auto stage:{0U,1U,2U,3U})joinMonitorUnclassifiedResume(stage);
 passed("joined-late-display-after-classifier-original-five-second-confirmation");
}
void joinLateEntryVeto(const std::string& kind){
 // Two real OFF paths deliberately share one parameter selection. Neither
 // fixture path clears/recreates the new bool ticket or restores a task.
 const unsigned branches=kind=="settings-off-on"?2U:1U;
 for(unsigned branch=0;branch<branches;++branch){
  const auto origin=joinLateEntryAfterClassification(),start=(origin-epoch)/10000ULL,gen=generation;
  const auto spent=g_sgAutomaticSleepBudget.requests();ULONGLONG oldMonitor=0;
  at(start+4000);
  if(kind=="manual-before-gui"){
   g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;
  }else if(kind=="success")sgSleepTimeoutRecordSystemSuccess(nowFile);
  else if(kind=="settings-off-on"){
   if(branch==0){
    g_sgRetryEntryFailure=false;sgCancelEntryFailureRetry("entry-failure-setting-disabled");g_sgRetryEntryFailure=true;
   }else{
    g_guardEnabled=false;sgFinishResumeClassification("guard-disabled");g_guardEnabled=true;
   }
  }else if(kind=="new-suspend"){
   suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
   check(g_sleepPowerDispatch.pendingSuspend(),"ROG193736: new-suspend control lacks real Native pending receipt");
  }else if(kind=="new506"){
   at(start+5000);originalEntry(nowFile);handle506(1,nowFile);
   check(generation>gen&&g_sgLastPowerButtonSleepIntentFileTime.load()>origin,
    "ROG193736: newer original506 did not establish its independent current owner");
  }else if(kind=="expired")at(start+SG_S0_ENTRY_FAILURE_WINDOW_MS+1);
  else if(kind!="display-off-on")throw std::runtime_error("unknown-late-entry-veto-parameter");
  at((std::max)(nowTick,start+4414));sgObserveEntryFailureDisplay(1,"rog193736-veto-session-on");
  if(kind=="display-off-on"){
   oldMonitor=monitorTimerDue;check(oldMonitor==start+9414,"ROG193736: display OFF control never owned original monitor");
   at(start+4500);sgObserveEntryFailureDisplay(0,"rog193736-real-late-off");
   at(start+4600);sgObserveEntryFailureDisplay(1,"rog193736-after-real-late-off");
  }
  check(!monitorTimerDue&&!g_monitorEntryFailureTimerArmed&&!timerDue&&!sgSleepRetryActive(),
   "ROG193736: veto/disable/new-boundary/expiry retained or revived late display permission");
  at((std::max)(nowTick,start+5415));joinLateEntryDeliver507(origin);drainActualWake();
  sgResumeClassificationTick();sgMonitorEntryFailureTick();sgDispatchSameModeRetry();drainActualWake();
  if(oldMonitor){at(oldMonitor);sgMonitorEntryFailureTick();sgDispatchSameModeRetry();}
  check(!requestCount&&!sgSleepRetryActive()&&!timerDue&&!monitorTimerDue&&g_sgAutomaticSleepBudget.requests()==spent,
   "ROG193736: late507/queued timer crossed original veto or changed cumulative budget");
  if(kind!="new506")check(generation==gen,"ROG193736: veto allocated a replacement sleep generation");
  if(kind!="new-suspend"&&kind!="new506")check(!frozen&&resumeCount==1,
   "ROG193736: veto touched the already returned exact game lease");
  if(kind=="manual-before-gui"){
   // Deliver the human GUI event only after the adverse evidence was rejected.
   handle507Native(1,static_cast<LPARAM>(g_sgOriginalPowerButtonWakeFileTime.load()));drainActualWake();
   check(!requestCount&&!sgSleepRetryActive()&&!timerDue&&!frozen&&resumeCount==1,
    "ROG193736: delayed human GUI wake caused autonomous sleep or duplicate resource recovery");
  }
 }
 passed("joined-late-entry-veto/"+kind);
}
void joinLateEntryDuplicates(){
 const auto origin=joinLateEntryAfterClassification(),start=(origin-epoch)/10000ULL,gen=generation;
 check(g_sgAutomaticSleepBudget.consume()&&g_sgAutomaticSleepBudget.consume(),"ROG193736: duplicate control cannot retain two prior spent slots");
 at(start+4414);sgObserveEntryFailureDisplay(1,"rog193736-duplicate-on");
 const auto monitor=monitorTimerDue;
 check(monitor==start+9414,"ROG193736: duplicate control lacks original display deadline");
 at(start+4415);sgObserveEntryFailureDisplay(1,"rog193736-duplicate-on");
 check(monitorTimerDue==monitor&&g_sgAutomaticSleepBudget.requests()==2,
  "ROG193736: duplicate ON extended confirmation or refunded previous requests");
 at(start+5415);joinLateEntryDeliver507(origin);
 joinLateEntryCheckScheduled(origin,"ROG193736: duplicate control did not admit one original late retry");
 const auto due=timerDue,deadline=g_entryFailureQuickDeadline,attempt=g_sgSleepTriggerTick;
 for(unsigned i=0;i<3;++i){
  at(start+5416+i);resumeAutomatic();resumeInteractive();drainActualWake();
  handle506(1,origin);joinLateEntryDeliver507(origin);sgObserveEntryFailureDisplay(1,"rog193736-duplicate-evidence");
  sgDispatchSameModeRetry();
  check(timerDue==due&&g_sgRetryDueTick==due&&g_sgTask.retryAttempt==0&&g_entryFailureQuickDeadline==deadline,
   "ROG193736: duplicate receipt/506/507/display extended scheduled retry or advanced its attempt");
  check(generation==gen&&g_sgSleepTriggerTick==attempt&&g_sgLastPowerButtonSleepIntentFileTime.load()==origin&&
   !requestCount&&g_sgAutomaticSleepBudget.requests()==2,
   "ROG193736: duplicate late evidence replaced original identity or refunded/spent a request");
 }
 dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,"ROG193736: retained final third slot did not send exactly once");
 const auto acceptedStamp=g_sgInternalSleepRequest.dispatchFileTime;const auto acceptedAttempt=g_sgTask.retryAttempt;const auto acceptedTrigger=g_sgSleepTriggerTick;
 for(unsigned i=0;i<3;++i){
  at(nowTick+1);joinLateEntryDeliver507(origin);resumeAutomatic();resumeInteractive();drainActualWake();
  sgObserveEntryFailureDisplay(1,"rog193736-after-accepted-send");sgResumeClassificationTick();sgMonitorEntryFailureTick();sgDispatchSameModeRetry();
  check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3&&g_sgRetryDueTick==0&&
   g_sgTask.retryAttempt==acceptedAttempt&&g_sgInternalSleepRequest.dispatchFileTime==acceptedStamp,
   "ROG193736: late old event advanced/replayed accepted retry or refunded exhausted account");
  check(generation==gen&&g_sgSleepTriggerTick==acceptedTrigger&&g_entryFailureQuickDeadline==deadline&&
   g_sgLastPowerButtonSleepIntentFileTime.load()==origin&&!timerDue,
   "ROG193736: post-send duplicate extended original window or replaced current action");
 }
 passed("joined-late-entry-duplicates-preserve-origin-deadlines-last-third-slot");
}


// Controlled terminal interleavings in the same actual joined consumer.
// These values are expected observations/injection inputs, never power facts.
struct JoinRepairContext {
 ULONGLONG origin=0,start=0,generation=0,due=0,deadline=0,trigger=0;
 unsigned hookCalls=0;std::string veto;
} joinRepair;
struct JoinRepairHooksScope {
 ~JoinRepairHooksScope(){joinRecoveryHook=joinPrivilegeHook=joinDispatchHook=nullptr;}
};
ULONGLONG joinRepairSettle(bool timeout,bool nonUser,bool callbackKnown,bool guiKnown,bool drainFinal=true){
 joinRecoveryHook=joinPrivilegeHook=joinDispatchHook=nullptr;
 baseCycle(true,nonUser);joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
 const auto origin=nowFile,start=nowTick,gen=generation;
 if(!timeout){g_sgRetrySleepTimeout=false;sgSleepTimeoutStop("fixture-timeout-off-before-classification");}
 if(callbackKnown)originalEntry(origin);
 if(guiKnown)handle506(1,origin);
 at(start+1375);resumeAutomatic();resumeInteractive();drainActualWake();
 check(classificationTimerDue==start+3375&&frozen&&!requestCount,
  "repair: original two-second classifier/lease missing before settlement");
 at(classificationTimerDue);sgResumeClassificationTick();
 if(drainFinal)drainActualWake();
 check(generation==gen&&!classificationTimerDue&&!sgSleepRetryActive()&&!timerDue&&!requestCount,
  "repair: settling observation advanced generation or dispatched active work");
 if(drainFinal)check(!frozen&&resumeCount==1&&g_sgTask.generation==0&&g_sgTask.mode==SgSleepMode::Unknown,
  "repair: ordinary settlement failed exact resource return and task retirement");
 else check(frozen&&!actualWakeQueue.empty(),"repair: old resource worker was not queued for controlled terminal interleaving");
 check(g_sgLastPowerButtonSleepIntentFileTime.load()==origin&&g_sgClosedSleepIntentFileTime.load()<origin,
  "repair: timeout-OFF/raw entry observation lost original receipt or closed its lifetime");
 if(!timeout)check(!timeoutTimerDue&&!g_sgRetrySleepTimeout,
  "repair: independent entry observation borrowed the disabled240-second feature");
 return origin;
}
void joinRepairSchedule(ULONGLONG origin){
 const auto start=(origin-epoch)/10000ULL;
 at(start+4414);sgObserveEntryFailureDisplay(1,"repair-late-entry-on");
 at(start+5415);joinLateEntryDeliver507(origin);
 joinLateEntryCheckScheduled(origin,"repair: late evidence failed original EntryFailure admission");
}
void joinRepairRecoveryInterleave(){
 ++joinRepair.hookCalls;
 check(!frozen&&resumeCount==1&&!requestCount,"repair: recovery hook did not follow exact original PID terminal");
 joinRepairSchedule(joinRepair.origin);
 joinRepair.due=timerDue;joinRepair.deadline=g_entryFailureQuickDeadline;joinRepair.trigger=g_sgSleepTriggerTick;
 check(g_sgRetryInProgress&&g_sgTask.retryKind==SgRetryKind::EntryFailure,
  "repair: terminal interleave did not publish exclusive retry ownership before old cleanup");
}
void joinRepairOldWorker(){
 JoinRepairHooksScope hooks;
 const auto origin=joinRepairSettle(true,false,true,true,false);
 joinRepair={};joinRepair.origin=origin;joinRepair.generation=generation;
 check(g_sgAutomaticSleepBudget.consume()&&g_sgAutomaticSleepBudget.consume(),"repair: old-worker control lacks prior spent budget");
 joinRecoveryHook=joinRepairRecoveryInterleave;
 drainActualWake();
 check(joinRepair.hookCalls==1&&!joinRecoveryHook,"repair: original resume_suspend worker missed controlled recovery terminal");
 check(sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::EntryFailure&&g_sgRetryInProgress&&
  g_sgTask.generation==joinRepair.generation&&g_sgTask.retryAttempt==0,
  "repair: old resume_suspend cleanup erased late-entry retry admitted inside recovery terminal");
 check(timerDue==joinRepair.due&&g_sgRetryDueTick==joinRepair.due&&
  g_entryFailureQuickDeadline==joinRepair.deadline&&g_sgSleepTriggerTick==joinRepair.trigger&&
  g_sgLastPowerButtonSleepIntentFileTime.load()==origin&&g_sgAutomaticSleepBudget.requests()==2,
  "repair: old cleanup replaced original deadline, trigger, human anchor or cumulative request account");
 check(!frozen&&resumeCount==1,"repair: old worker re-froze or double-returned its resource lease");
 dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
  "repair: surviving late retry did not send once using the final third original slot");
 passed("joined-repair-old-resume-suspend-terminal-interleave-preserves-new-retry");
}
void joinRepairTimeoutOffDuplicate(){
 JoinRepairHooksScope hooks;const auto origin=joinRepairSettle(false,true,true,true),start=(origin-epoch)/10000ULL,gen=generation;
 at(start+3500);resumeAutomatic();resumeInteractive();drainActualWake();
 check(generation==gen&&!frozen&&resumeCount==1&&g_sgTask.generation==0&&!requestCount&&!classificationTimerDue,
  "repair: late duplicate PBT held resources or restarted completed classification");
 check(g_sgLastPowerButtonSleepIntentFileTime.load()==origin&&g_sgClosedSleepIntentFileTime.load()<origin,
  "repair: non-user-ON duplicate PBT erased independent timeout-OFF entry observation");
 joinRepairSchedule(origin);const auto due=timerDue,deadline=g_entryFailureQuickDeadline;
 at(nowTick+1);resumeAutomatic();resumeInteractive();drainActualWake();
 check(timerDue==due&&g_entryFailureQuickDeadline==deadline&&g_sgAutomaticSleepBudget.requests()==0,
  "repair: duplicate PBT extended admitted original late retry or consumed/refunded budget");
 dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1&&generation==gen,
  "repair: independent timeout-OFF late evidence failed actual original sender");
 passed("joined-repair-timeout-off-non-user-on-duplicate-PBT-retains-entry-observation");
}
void joinRepairApplyVeto(){
 ++joinRepair.hookCalls;at(nowTick+1);
 if(joinRepair.veto=="guard-off-on"){
  g_guardEnabled=false;sgCancelEntryFailureRetry("guard-disabled");sgFinishResumeClassification("guard-disabled");g_guardEnabled=true;
 }else if(joinRepair.veto=="entry-off-on"){
  g_sgRetryEntryFailure=false;sgCancelEntryFailureRetry("entry-failure-setting-disabled");g_sgRetryEntryFailure=true;
 }else if(joinRepair.veto=="manual-callback"){
  g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;
 }else if(joinRepair.veto=="windows-success")sgSleepTimeoutRecordSystemSuccess(nowFile);
 else if(joinRepair.veto=="new-off")sgObserveEntryFailureDisplay(0,"repair-new-real-display-off");
 else if(joinRepair.veto=="new506"){originalEntry(nowFile);handle506(1,nowFile);}
 else throw std::runtime_error("unknown-repair-veto-parameter");
 check(!requestCount,"repair: veto endpoint was reached only after the system sleep terminal");
}
void joinFinalReadManualKinds();
void joinNewEntryRequestBoundaries();
void joinNonButtonEntryBoundaries();
void joinPartialEntryPublication();
void joinFailedReturnEntryBoundaries();
void joinCleanupEntryBoundaries();
void joinCleanupSignalBoundaries();
void joinManualWakePublication();
void joinRepairVetoStages(const std::string& kind){
 if(kind=="new506")joinCleanupEntryBoundaries();
 if(kind=="new506")joinCleanupSignalBoundaries();
 if(kind=="new506")joinFailedReturnEntryBoundaries();
 for(unsigned stage=0;stage<(kind=="manual-callback"?4U:3U);++stage){
  JoinRepairHooksScope hooks;
  const auto origin=joinRepairSettle(true,false,true,true);joinRepairSchedule(origin);
  joinRepair={};joinRepair.origin=origin;joinRepair.veto=kind;const auto due=timerDue;
  const auto spent=g_sgAutomaticSleepBudget.requests();
  if(stage==0){joinRepairApplyVeto();at(due);sgDispatchSameModeRetry();}
  else{
   if(stage==3)joinDispatchHook=[]{joinPowerReadHook=joinRepairApplyVeto;};
   else if(stage==1)joinPrivilegeHook=joinRepairApplyVeto;else joinDispatchHook=joinRepairApplyVeto;
   at(due);sgDispatchSameModeRetry();
  }
  drainActualWake();
  const auto expected=spent+(stage==0?0U:1U);
  check(joinRepair.hookCalls==1&&!joinPrivilegeHook&&!joinDispatchHook&&!joinPowerReadHook,
   "repair: selected queued/privilege/dispatch terminal interleave was not consumed once");
  check(!requestCount&&!sgSleepRetryActive()&&!timerDue&&g_sgAutomaticSleepBudget.requests()==expected,
   "repair: veto during queue/actual sender preparation reached sleep or refunded charged request");
  // Adverse late events retain their original timestamps. These never call
  // any new ticket API or manually repair task fields.
  at(nowTick+1);sgObserveEntryFailureDisplay(1,"repair-veto-late-old-on");joinLateEntryDeliver507(origin);
  if(kind!="new506"){resumeAutomatic();resumeInteractive();drainActualWake();}
  if(classificationTimerDue){at((std::max)(nowTick,classificationTimerDue));sgResumeClassificationTick();drainActualWake();}
  if(monitorTimerDue){at((std::max)(nowTick,monitorTimerDue));sgMonitorEntryFailureTick();}
  sgDispatchSameModeRetry();
  check(!requestCount&&!sgSleepRetryActive()&&!timerDue&&g_sgAutomaticSleepBudget.requests()==expected,
   "repair: OFF-ON/manual/success/new-boundary veto revived via duplicate PBT/507/display/timer");
  check(!frozen&&resumeCount==1,"repair: preparation veto duplicated or stranded already-returned resource lease");
 }
 if(kind=="manual-callback"){joinFinalReadManualKinds();joinManualWakePublication();}
 if(kind=="new506")joinNewEntryRequestBoundaries();
 if(kind=="new506")joinNonButtonEntryBoundaries();
 if(kind=="new506")joinPartialEntryPublication();
 passed("joined-repair-veto-three-stages/"+kind);
}
void joinRepairLate506ThenExit(){
 for(const bool callbackKnown:{false,true}){
  JoinRepairHooksScope hooks;
  const auto origin=joinRepairSettle(false,true,callbackKnown,false),start=(origin-epoch)/10000ULL,gen=generation;
  at(start+4000);originalEntry(origin);handle506(1,origin);
  check(generation==gen&&!frozen&&resumeCount==1&&g_sgTask.generation==0&&!sgSleepRetryActive(),
   "repair: late original506 rebuilt generation/task or replayed pause before failure evidence");
  check(g_sgLastPowerButtonSleepIntentFileTime.load()==origin&&!timeoutTimerDue&&g_sgAutomaticSleepBudget.requests()==0,
   "repair: late original506 changed original identity, disabled timeout or existing account");
  joinRepairSchedule(origin);dispatch();
  check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1&&generation==gen&&resumeCount==1,
   "repair: callback-only/unknown original506 GUI arriving after settlement lost its late507 retry");
 }
 passed("joined-repair-timeout-off-original506-after-settlement-then507");
}
void joinRepairEvidenceBefore506(){
 // Exit cache path and display-only path share the same original source
 // entry; the first ON starts the unchanged five-second deadline in both.
 for(const bool exitFirst:{false,true}){
  JoinRepairHooksScope hooks;
  const auto origin=joinRepairSettle(false,true,false,false),start=(origin-epoch)/10000ULL,gen=generation;
  at(start+4414);sgObserveEntryFailureDisplay(1,"repair-first-on-before506");
  if(exitFirst){at(start+5415);joinLateEntryDeliver507(origin);}
  check(!requestCount&&!sgSleepRetryActive()&&!frozen&&g_sgAutomaticSleepBudget.requests()==0,
   "repair: raw observation without original506 authorized a sleep action");
  at(start+6000);originalEntry(origin);handle506(1,origin);
  check(generation==gen&&!frozen&&resumeCount==1&&g_sgAutomaticSleepBudget.requests()==0,
   "repair: late confirmed original506 replayed resource work or allocated/refunded an owner");
  if(exitFirst){
   joinLateEntryCheckScheduled(origin,"repair: cached actual507 did not join after late original506");
  }else{
   const auto firstOnDue=start+9414;
   check(monitorTimerDue==firstOnDue&&g_monitorEntryFailureDeadline==origin+9414ULL*10000ULL,
    "repair: original506 refinement restarted first ON five-second confirmation deadline");
   at(firstOnDue-1);sgMonitorEntryFailureTick();
   check(monitorTimerDue==firstOnDue&&!sgSleepRetryActive()&&!requestCount,
    "repair: late original506 shortened or extended original continuous display confirmation");
   at(firstOnDue);sgMonitorEntryFailureTick();
   joinLateEntryCheckScheduled(origin,"repair: display evidence before late original506 failed original retry");
  }
  dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1&&generation==gen,
   "repair: cached507/firstON plus late original506 did not reach exactly one tripleFALSE send");
 }
 passed("joined-repair-timeout-off507-or-firstON-before-original506");
}
void joinRepairUnknownOrNonButton506(){
 for(const int reason:{-1,0}){
  JoinRepairHooksScope hooks;
  const auto origin=joinRepairSettle(false,true,false,false),start=(origin-epoch)/10000ULL;
  at(start+4000);
  if(reason>=0){
   sgRememberKernelSleepEntry(reason,origin);g_sgLastKernel506Reason=reason;g_sgLastKernel506EventFileTime=origin;
   handle506(static_cast<WPARAM>(reason),static_cast<LPARAM>(origin));
  }
  at(start+4414);sgObserveEntryFailureDisplay(1,"repair-unconfirmed-on");
  at(start+5415);joinLateEntryDeliver507(origin);
  at(start+9414);sgMonitorEntryFailureTick();sgResumeClassificationTick();sgDispatchSameModeRetry();drainActualWake();
  check(!requestCount&&!sgSleepRetryActive()&&!timerDue&&!frozen&&resumeCount==1&&g_sgAutomaticSleepBudget.requests()==0,
   "repair: unknown/non-button506 lent power permission to raw observation, display or cached507");
 }
 passed("joined-repair-timeout-off-unknown-or-non-button506-cannot-authorize");
}


void joinRepairRetiredOrInvalidOriginal506(){
 for(const std::string kind:{"expired","entry-off-on","guard-off-on","missing","future","older-than-latest"}){
  JoinRepairHooksScope hooks;
  const bool hasOriginal=kind!="missing"&&kind!="future";
  const auto origin=joinRepairSettle(false,true,hasOriginal,hasOriginal),start=(origin-epoch)/10000ULL;
  if(!hasOriginal)check(!g_sgLatestUserSleepEntryFileTime.load(),
   "repair: invalid 506 control already had a confirmed original entry");
  ULONGLONG incoming=origin;
  if(kind=="expired")at(start+SG_S0_ENTRY_FAILURE_WINDOW_MS+1);
  else if(kind=="entry-off-on"){
   g_sgRetryEntryFailure=false;sgCancelEntryFailureRetry("entry-failure-setting-disabled");g_sgRetryEntryFailure=true;
  }else if(kind=="guard-off-on"){
   g_guardEnabled=false;sgFinishResumeClassification("guard-disabled");g_guardEnabled=true;
  }else if(kind=="missing")incoming=0;
  else if(kind=="future")incoming=nowFile+10000ULL;
  else{
   at(start+6000);originalEntry(nowFile);handle506(1,nowFile);
   check(g_sgLatestUserSleepEntryFileTime.load()>origin,"repair: older506 control lacks a real newer confirmed user entry");
  }
  const auto gen=generation,anchor=g_sgLastPowerButtonSleepIntentFileTime.load();
  const auto task=g_sgTask.generation,trigger=g_sgSleepTriggerTick;
  const auto pauses=suspendQueued;const auto spent=g_sgAutomaticSleepBudget.requests();
  handle506(1,static_cast<LPARAM>(incoming));
  check(generation==gen&&suspendQueued==pauses&&g_sgTask.generation==task&&g_sgSleepTriggerTick==trigger,
   "repair: retired/missing/future/older original506 rebuilt generation, task, trigger or pause work");
  check(g_sgLastPowerButtonSleepIntentFileTime.load()==anchor&&!requestCount&&!sgSleepRetryActive()&&
   !timerDue&&!timeoutTimerDue&&g_sgAutomaticSleepBudget.requests()==spent,
   "repair: invalid or retired original506 revived an intent, request or disabled timeout");
  if(kind!="older-than-latest"){
   at((std::max)(nowTick+1,start+4414));sgObserveEntryFailureDisplay(1,"repair-invalid506-old-on");
   at((std::max)(nowTick,start+5415));joinLateEntryDeliver507(origin);
   if(monitorTimerDue){at(monitorTimerDue);sgMonitorEntryFailureTick();}
   sgDispatchSameModeRetry();
   check(!requestCount&&!sgSleepRetryActive()&&!timerDue&&g_sgAutomaticSleepBudget.requests()==spent,
    ("repair: rejected original506 revived through subsequent old ON/507/timer: "+kind).c_str());
  }
 }
 passed("joined-repair-retired-or-invalid-original506-six-lifecycle-boundaries");
}
#ifdef YMCC_FIXTURE_ENTRY_HANDOFF_READY_ENABLE
// A real other thread owns the production operation mutex. Its wait is only
// the bounded fixture barrier; no sleep/game worker or external process starts.
class JoinRepairOtherMutexOwner {
 std::mutex barrier;std::condition_variable condition;bool held=false,released=false;std::thread owner;
 public:
 JoinRepairOtherMutexOwner():owner([this]{
  std::unique_lock<std::mutex> operation(g_sgOpMtx);
  std::unique_lock<std::mutex> gate(barrier);held=true;condition.notify_all();
  condition.wait(gate,[this]{return released;});
 }){}
 bool ready(){std::unique_lock<std::mutex> gate(barrier);return condition.wait_for(gate,std::chrono::seconds(2),[this]{return held;});}
 void stop(){
  {std::lock_guard<std::mutex> gate(barrier);released=true;}
  condition.notify_all();if(owner.joinable())owner.join();
 }
 ~JoinRepairOtherMutexOwner(){stop();}
};
void joinRepairBusyMutexHandoff(){
 JoinRepairHooksScope hooks;
 const auto origin=joinRepairSettle(false,false,true,true),start=(origin-epoch)/10000ULL,gen=generation;
 check(g_sgAutomaticSleepBudget.consume()&&g_sgAutomaticSleepBudget.consume(),"repair: mutex handoff control lacks two original spent requests");
 const auto notices=fixtureEntryHandoffNotifies,posts=fixtureEntryHandoffPostAttempts;
 const auto deliveries=fixtureEntryHandoffDeliveries.size();
 JoinRepairOtherMutexOwner owner;check(owner.ready(),"repair: other real thread failed to acquire actual operation mutex");
 at(start+4414);sgObserveEntryFailureDisplay(1,"repair-mutex-busy-on");
 at(start+5415);const auto before=std::chrono::steady_clock::now();joinLateEntryDeliver507(origin);
 check(std::chrono::steady_clock::now()-before<std::chrono::milliseconds(250),"repair: UI-side join blocked on worker operation mutex");
 check(!sgSleepRetryActive()&&!timerDue&&!monitorTimerDue&&!classificationTimerDue&&!timeoutTimerDue&&!requestCount&&
  g_sgTask.generation==0&&g_sgAutomaticSleepBudget.requests()==2&&g_sgEntryHandoffPending.load(),
  "repair: busy operation mutex granted action, rebuilt task, spent budget or created retry polling");
 check(fixtureEntryHandoffNotifies==notices+1&&fixtureEntryHandoffPostAttempts==posts&&fixtureEntryHandoffDeliveries.size()==deliveries,
  "repair: UI busy join did not issue exactly one original worker notice without a timer/post");
 sgResumeEntryObservationHandoffTick();
 check(fixtureEntryHandoffNotifies==notices+1&&!requestCount&&!timerDue&&g_sgEntryHandoffPending.load(),
  "repair: repeated busy UI service duplicated notification, timer or action");
 owner.stop();
 check(sgServiceEntryObservationHandoff(),"repair: actual worker handoff service did not consume original pending request");
 check(!g_sgEntryHandoffPending.load()&&fixtureEntryHandoffPostAttempts==posts+1&&
  fixtureEntryHandoffDeliveries.size()==deliveries+1&&!timerDue&&!requestCount,
  "repair: actual worker service failed one original WM_TIMER post or started a retry timer/API itself");
 check(!sgServiceEntryObservationHandoff()&&fixtureEntryHandoffPostAttempts==posts+1,
  "repair: consumed pending handoff replayed its WM_TIMER delivery");
 const auto delivery=fixtureEntryHandoffDeliveries.back();fixtureEntryHandoffDeliveries.pop_back();
 check(delivery.window==g_hwnd&&delivery.message==WM_TIMER&&delivery.timer==SG_RETRY_TIMER_ID&&delivery.payload==0,
  "repair: actual service posted a different UI route or changed payload");
 // These are the original two operations in the actual retry timer arm.
 sgConsumeEntryObservationHandoffReady(WM_TIMER);sgDispatchSameModeRetry();
 joinLateEntryCheckScheduled(origin,"repair: original Ready entry failed late-entry retry admission after mutex return");
 check(generation==gen&&g_sgAutomaticSleepBudget.requests()==2&&g_entryFailureQuickDeadline==origin+30000ULL*10000ULL,
  "repair: worker handoff replaced original owner, deadline or cumulative account");
 dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
  "repair: actual handoff continuation did not send once using original final third slot");
 passed("joined-repair-real-other-thread-mutex-busy-original-worker-handoff");
}
#endif


void joinRepairWakeRecoveryHeaderPrefix(){
 JoinRepairHooksScope hooks;
 reset(false);joinHeaderAdmissionCount=0;
 joinActualWakeRecoveryAdmissionPrefix(currentPowerGeneration());
 check(joinHeaderAdmissionCount==1,"repair: actual header admission prefix rejected healthy recovery");
 const auto origin=joinRepairSettle(true,false,true,true);joinRepairSchedule(origin);
 joinHeaderAdmissionCount=0;joinActualWakeRecoveryAdmissionPrefix(currentPowerGeneration());
 check(joinHeaderAdmissionCount==0,"repair: actual header admission prefix admitted recovery across active entry retry");
 joinRepairSettle(true,false,true,true);suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
 joinHeaderAdmissionCount=0;joinActualWakeRecoveryAdmissionPrefix(currentPowerGeneration());
 check(joinHeaderAdmissionCount==0,"repair: actual header admission prefix admitted recovery across Native pending suspend");
 const auto manualOrigin=joinRepairSettle(true,false,true,true);joinRepairSchedule(manualOrigin);
 g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;
 handle507Native(1,static_cast<LPARAM>(nowFile));drainActualWake();
 check(!sgSleepRetryActive(),"repair: manual header control did not cancel actual retry");
 joinHeaderAdmissionCount=0;joinActualWakeRecoveryAdmissionPrefix(currentPowerGeneration());
 check(joinHeaderAdmissionCount==1&&!requestCount,"repair: actual header prefix blocked normally canceled manual recovery");
 passed("joined-repair-actual-wake-game-recovery-header-prefix-four-admissions");
}
#ifdef YMCC_FIXTURE_ENTRY_HANDOFF_READY_ENABLE
struct JoinRepairReadyPostScope {
 ~JoinRepairReadyPostScope(){fixtureEntryHandoffPostAccepted=true;fixtureEntryHandoffProbeLocks=false;}
};
ULONGLONG joinRepairReadyPending(){
 const auto origin=joinRepairSettle(false,false,true,true),start=(origin-epoch)/10000ULL;
 JoinRepairOtherMutexOwner owner;check(owner.ready(),"repair: Ready delivery control did not acquire actual op mutex on another thread");
 at(start+4414);sgObserveEntryFailureDisplay(1,"repair-ready-pending-on");
 at(start+5415);joinLateEntryDeliver507(origin);
 check(g_sgEntryHandoffPending.load()&&!sgSleepRetryActive()&&!requestCount&&!timerDue,
  "repair: actual busy UI join missed pending handoff or dispatched/polled before operation ownership returned");
 owner.stop();return origin;
}
void joinRepairReadyDeliveryModes(){
 for(const std::string kind:{"post-success","post-failure","cancel-late","cleanup-preserves","duplicate-delivery"}){
  JoinRepairHooksScope hooks;JoinRepairReadyPostScope ports;
  const auto origin=joinRepairReadyPending();const auto gen=generation;
  const auto posts=fixtureEntryHandoffPostAttempts,probes=fixtureEntryHandoffLockProbes;
  const auto deliveries=fixtureEntryHandoffDeliveries.size();
  fixtureEntryHandoffPostAccepted=kind!="post-failure";fixtureEntryHandoffProbeLocks=true;
  check(sgServiceEntryObservationHandoff(),"repair: actual Ready service did not consume pending handoff");
  check(!g_sgEntryHandoffPending.load()&&g_sgEntryHandoffReady.load()&&
   fixtureEntryHandoffPostAttempts==posts+1&&fixtureEntryHandoffLockProbes==probes+1&&
   fixtureEntryHandoffOpAvailable&&fixtureEntryHandoffWorkUnavailable,
   "repair: actual service lost Ready on Post failure or held op mutex while queue delivery lock was held");
  check(!timerDue&&!monitorTimerDue&&!classificationTimerDue&&!timeoutTimerDue&&!requestCount&&
   g_sgAutomaticSleepBudget.requests()==0&&!sgSleepRetryActive(),
   "repair: worker Ready/Post service created a timer, polled, spent budget or called sleep");
  const auto expectedDeliveries=deliveries+(kind=="post-failure"?0U:1U);
  check(fixtureEntryHandoffDeliveries.size()==expectedDeliveries,
   "repair: Post result did not match counted original WM_TIMER delivery");
  check(!sgServiceEntryObservationHandoff()&&fixtureEntryHandoffPostAttempts==posts+1,
   "repair: idle service reposted or reacquired a consumed pending handoff");
  for(const UINT message:{UINT(WM_POWERBROADCAST),UINT(kSleepPowerForwardMessage),UINT(kSharedPowerStateMessage),UINT(WM_CLOSE),UINT(WM_DESTROY),UINT(WM_NCDESTROY),UINT(WM_QUERYENDSESSION),UINT(WM_ENDSESSION)}){
   sgConsumeEntryObservationHandoffReady(message);
   check(g_sgEntryHandoffReady.load()&&!requestCount&&!sgSleepRetryActive()&&!timerDue&&g_sgAutomaticSleepBudget.requests()==0,
    "repair: priority power/close message consumed Ready or initiated autonomous sleep before its own handling");
  }
  if(kind=="cancel-late"){
   sgRevokeResumeEntryObservation();
   check(!g_sgEntryHandoffPending.load()&&!g_sgEntryHandoffReady.load(),
    "repair: actual revocation did not clear both pending and Ready in its delivery section");
  }else if(kind=="cleanup-preserves"){
   sgStopSleepRetry(true);
   check(g_sgEntryHandoffReady.load()&&!timerDue&&!requestCount,
    "repair: normal preserve cleanup swallowed unissued Ready or manufactured fallback timer");
  }
  // Actual WndProc-entry consumer: failed Post is not retried or converted
  // to worker SetTimer. A later ordinary entry consumes the same Ready once.
  sgConsumeEntryObservationHandoffReady(WM_NULL);sgDispatchSameModeRetry();
  if(fixtureEntryHandoffDeliveries.size()>deliveries){
   const auto delivery=fixtureEntryHandoffDeliveries.back();fixtureEntryHandoffDeliveries.pop_back();
   check(delivery.window==g_hwnd&&delivery.message==WM_TIMER&&delivery.timer==SG_RETRY_TIMER_ID&&delivery.payload==0,
    "repair: Ready service changed the original WM_TIMER route");
  }
  check(!g_sgEntryHandoffReady.load(),"repair: actual entry consumer did not exchange Ready once");
  if(kind=="cancel-late"){
   sgConsumeEntryObservationHandoffReady(WM_NULL);sgDispatchSameModeRetry();
   check(!requestCount&&!sgSleepRetryActive()&&!timerDue&&g_sgAutomaticSleepBudget.requests()==0,
    "repair: canceled Ready revived on late original WM_TIMER/entry");
  }else{
   joinLateEntryCheckScheduled(origin,"repair: original Ready consumer failed original late-entry retry admission");
   const auto due=timerDue,deadline=g_entryFailureQuickDeadline;
   sgConsumeEntryObservationHandoffReady(WM_NULL);sgDispatchSameModeRetry();
   check(timerDue==due&&g_entryFailureQuickDeadline==deadline&&!requestCount&&g_sgAutomaticSleepBudget.requests()==0,
    "repair: duplicate Ready/WM_TIMER prolonged original deadline or spent/refunded budget");
   dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1&&generation==gen,
    "repair: Ready/Post result did not continue one original tripleFALSE request");
  }
 }
 passed("joined-repair-final-ready-delivery-five-original-post-cancel-cleanup-modes");
}
#endif

// Same canonical consumer. Actual recovery final cleanup versus UI admission.
struct JoinAdmissionGate;
static JoinAdmissionGate* joinAdmissionGate=nullptr;
struct JoinAdmissionGate {
 std::mutex mutex;std::condition_variable condition;bool reached=false,released=false,timedOut=false;
 std::exception_ptr error;std::thread worker;
 void pause(){std::unique_lock<std::mutex> lock(mutex);reached=true;condition.notify_all();
  timedOut=!condition.wait_for(lock,std::chrono::seconds(2),[this]{return released;});}
 bool ready(){std::unique_lock<std::mutex> lock(mutex);return condition.wait_for(lock,std::chrono::seconds(2),[this]{return reached;});}
 void release(){ {std::lock_guard<std::mutex> lock(mutex);released=true;}condition.notify_all();if(worker.joinable())worker.join(); }
 ~JoinAdmissionGate(){release();joinAdmissionGate=nullptr;joinCleanupHook=nullptr;joinRecoveryHook=nullptr;}
};
void joinAdmissionArmFinalCleanup(){joinCleanupHook=[]{joinAdmissionGate->pause();};}
ULONGLONG joinAdmissionPrepare(bool unexpected,unsigned initialSpent=2){
 baseCycle(true,unexpected);joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
 const auto origin=nowFile;originalEntry(origin);handle506(1,origin);
 g_powerLifecycle=PowerLifecycle::Resuming;
 at(nowTick+240000);g_sgNonUserWakeObserved=unexpected;
 for(unsigned prior=0;prior<initialSpent;++prior)check(g_sgAutomaticSleepBudget.consume(),"admission: original requests not charged");
 check(g_sgTask.generation==generation&&!sgSleepRetryActive(),"admission: initial original task is not current");
 return origin;
}
void joinAdmissionStart(bool unexpected){if(unexpected)sgEvaluateExternalDeviceWake();else sgSleepTimeoutTick();}
void joinAdmissionReach(JoinAdmissionGate& gate){
 joinAdmissionGate=&gate;joinRecoveryHook=joinAdmissionArmFinalCleanup;
 const auto delivery=fixtureWorkReceipt(SgWork::WakeSuspend,generation);
 gate.worker=std::thread([&gate,delivery]{try{consumeActualWake(delivery);}catch(...){gate.error=std::current_exception();}});
 check(gate.ready(),"admission: actual worker did not reach final stop after its locked guard");
 check(!frozen&&resumeCount==1,"admission: worker barrier preceded exact lease return");
}
void joinAdmissionReturn(JoinAdmissionGate& gate){
 gate.release();if(gate.error)std::rethrow_exception(gate.error);
 check(!gate.timedOut,"admission: actual final cleanup barrier timed out");
 if(g_sgEntryHandoffPending.load()){
  check(sgServiceEntryObservationHandoff(),"admission: existing worker did not deliver deferred admission");
  sgConsumeEntryObservationHandoffReady(WM_TIMER);
 }
}
static SgWorkItem joinAdmissionPublishedDelivery{};
void joinAdmissionConsumeOldWorker(){
 std::exception_ptr error;
 std::thread worker([&]{try{consumeActualWake(joinAdmissionPublishedDelivery);}catch(...){error=std::current_exception();}});
 worker.join();if(error)std::rethrow_exception(error);
}
void joinAdmissionReverse(bool unexpected){
 const auto origin=joinAdmissionPrepare(unexpected);joinAdmissionPublishedDelivery=fixtureWorkReceipt(SgWork::WakeSuspend,generation);
 joinStartPublishedHook=joinAdmissionConsumeOldWorker;joinAdmissionStart(unexpected);
 check(!joinStartPublishedHook&&sgSleepRetryActive()&&timerDue&&g_sgTask.generation==generation&&
       g_sgLastPowerButtonSleepIntentFileTime.load()==origin&&frozen&&resumeCount==0&&g_sgAutomaticSleepBudget.requests()==2,
       "admission: a later worker crossed retry publication before external admission effects");
 dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
       "admission: start-first ordering lost the original last request slot");
}
void joinAdmissionCleanup(bool unexpected){
 const auto origin=joinAdmissionPrepare(unexpected);const auto gen=generation;
 JoinAdmissionGate gate;joinAdmissionReach(gate);
 const auto notices=fixtureEntryHandoffNotifies;
 const auto started=std::chrono::steady_clock::now();joinAdmissionStart(unexpected);
 check(std::chrono::steady_clock::now()-started<std::chrono::milliseconds(250),"admission: UI blocked on old worker final lock");
 joinAdmissionStart(unexpected);joinAdmissionStart(unexpected);
 joinAdmissionReturn(gate);
 check(sgSleepRetryActive()&&timerDue&&g_sgRetryDueTick==timerDue&&
       g_sgTask.retryKind==(unexpected?SgRetryKind::UnexpectedWake:SgRetryKind::SleepTimeout),
       "admission: old final recovery cleanup erased a newly eligible non-entry retry");
 check(generation==gen&&g_sgLastPowerButtonSleepIntentFileTime.load()==origin&&
       g_sgAutomaticSleepBudget.requests()==2&&!requestCount&&resumeCount==1,
       "admission: deferred start replaced original owner, spent/refunded or repeated resource return");
 check(fixtureEntryHandoffNotifies==notices+1,"admission: repeated lock-busy delivery notified a worker more than once");
 dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
       "admission: surviving timeout/unexpected retry did not send the final original slot exactly once");
 sgDispatchSameModeRetry();check(requestCount==1,"admission: accepted deferred start repeated");
 joinAdmissionReverse(unexpected);
 passed(unexpected?"admission-old-cleanup-preserves-unexpected":"admission-old-cleanup-preserves-timeout");
}
void joinAdmissionVetoes(bool unexpected){
 for(const std::string kind:{"manual","success","off-on","generation","pending","new-intent","exit"}){
  joinAdmissionPrepare(unexpected);JoinAdmissionGate gate;joinAdmissionReach(gate);joinAdmissionStart(unexpected);
  gate.release();if(gate.error)std::rethrow_exception(gate.error);
  if(kind=="manual"){g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;}
  else if(kind=="success")sgSleepTimeoutRecordSystemSuccess(nowFile);
  else if(kind=="off-on"){
   if(unexpected){g_sgResleepEnabled=false;sgClearUnexpectedWake("setting-disabled",false);g_sgResleepEnabled=true;}
   else{g_sgRetrySleepTimeout=false;sgSleepTimeoutStop("timeout-setting-disabled");g_sgRetrySleepTimeout=true;}
  }else if(kind=="generation")++generation;
  else if(kind=="pending")suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
  else if(kind=="new-intent")g_sgLastPowerButtonSleepIntentFileTime=nowFile+10000ULL;
  else g_exitRequested=true;
  if(g_sgEntryHandoffPending.load())sgServiceEntryObservationHandoff();
  sgConsumeEntryObservationHandoffReady(WM_TIMER);sgDispatchSameModeRetry();
  check(!requestCount&&!sgSleepRetryActive()&&!timerDue&&g_sgAutomaticSleepBudget.requests()==2,
        "admission: stale deferred start crossed manual/success/off/new source/exit veto");
  g_exitRequested=false;
 }
 passed(unexpected?"admission-unexpected-seven-final-vetoes":"admission-timeout-seven-final-vetoes");
}
void joinAdmissionPublication(){
 for(const bool unexpected:{false,true}){
  joinAdmissionPrepare(unexpected);JoinAdmissionGate gate;joinAdmissionReach(gate);joinAdmissionStart(unexpected);
  gate.release();if(gate.error)std::rethrow_exception(gate.error);
  ++g_sharedPowerPublicationRevision;
  if(g_sgEntryHandoffPending.load())sgServiceEntryObservationHandoff();
  sgConsumeEntryObservationHandoffReady(WM_TIMER);
  check(sgSleepRetryActive()&&timerDue&&g_sgAutomaticSleepBudget.requests()==2,
        "admission: harmless Ready/publication projection retired original deferred start");
  dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
        "admission: publication-only continuation did not preserve original budget");
 }
 passed("admission-publication-only-keeps-original-two-kinds");
}

void joinAdmissionClassification(){
 baseCycle(true,true);joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
 const auto origin=nowFile,gen=generation,start=nowTick;
 originalEntry(origin);handle506(1,origin);
 at(start+130000);resumeAutomatic();resumeInteractive();
 check(sgResumeClassificationHeld(gen)&&classificationTimerDue&&g_sgSleepTimeoutWindow.active(),
       "admission: long original did not establish actual two-second resume classification");
 const auto timeoutDue=timeoutTimerDue;
 JoinRepairOtherMutexOwner owner;check(owner.ready(),"admission: old operation did not hold mutex during classification");
 g_sgLastKernel507EventFileTime=nowFile;handle507Native(32,nowFile);
 check(g_sgEntryHandoffPending.load()&&!sgSleepRetryActive(),
       "admission: non-user507 did not defer its existing unexpected-wake request");
 at(classificationTimerDue);sgResumeClassificationTick();
 check(!classificationTimerDue&&g_sgLastPowerButtonSleepIntentFileTime.load()==origin&&timeoutTimerDue==timeoutDue,
       "admission: normal classification changed original human intent or timeout deadline");
 owner.stop();check(sgServiceEntryObservationHandoff(),"admission: normal classification lost original worker signal");
 sgConsumeEntryObservationHandoffReady(WM_TIMER);
 check(sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::UnexpectedWake&&timerDue&&
       generation==gen&&g_sgLastPowerButtonSleepIntentFileTime.load()==origin,
       "admission: ordinary classification completion erased the pending unexpected-wake admission");
 dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,
       "admission: classification-returned original request did not reach one real sender port");
 passed("admission-normal-classification-preserves-busy-unexpected-ticket");
}

void joinNonEntryDeliveryBoundary(){
 for(const bool unexpected:{false,true})for(const std::string mode:{"post-success","post-failure","cancel-before-ready","cancel-after-ready","ordinary-cleanup","late-old-message"}){
  JoinRepairReadyPostScope ports;
  const auto origin=joinAdmissionPrepare(unexpected),gen=generation;
  const auto posts=fixtureEntryHandoffPostAttempts,notices=fixtureEntryHandoffNotifies;
  JoinRepairOtherMutexOwner owner;check(owner.ready(),"final delivery: actual operation owner missing");
  joinAdmissionStart(unexpected);joinAdmissionStart(unexpected);
  check(g_sgEntryHandoffPending.load()&&!sgSleepRetryActive()&&!requestCount&&
        fixtureEntryHandoffNotifies==notices+1,"final delivery: repeated busy admission spun, spent or lost original event");
  if(mode=="cancel-before-ready")sgStopSleepRetry();
  owner.stop();fixtureEntryHandoffPostAccepted=mode!="post-failure";
  check(sgServiceEntryObservationHandoff(),"final delivery: original worker did not consume pending work");
  check(g_sgEntryHandoffReady.load()&&fixtureEntryHandoffPostAttempts==posts+1&&!sgSleepRetryActive()&&!requestCount,
        "final delivery: Post result lost Ready or made worker issue a power request");
  check(!sgServiceEntryObservationHandoff()&&fixtureEntryHandoffPostAttempts==posts+1,
        "final delivery: idle original service repeated Post");
  if(mode=="cancel-after-ready")sgStopSleepRetry();
  if(mode=="ordinary-cleanup")sgStopSleepRetry(true);
  for(const UINT message:{UINT(WM_POWERBROADCAST),UINT(kSleepPowerForwardMessage),UINT(kSharedPowerStateMessage),
                         UINT(WM_CLOSE),UINT(WM_DESTROY),UINT(WM_NCDESTROY),UINT(WM_QUERYENDSESSION),UINT(WM_ENDSESSION)}){
   sgConsumeEntryObservationHandoffReady(message);
   check(!requestCount&&!sgSleepRetryActive()&&!timerDue,"final delivery: power/exit priority was crossed by pending autonomous work");
  }
  sgConsumeEntryObservationHandoffReady(WM_NULL);sgDispatchSameModeRetry();
  const bool cancelled=mode=="cancel-before-ready"||mode=="cancel-after-ready";
  if(cancelled){
   check(!sgSleepRetryActive()&&!timerDue&&!requestCount&&g_sgAutomaticSleepBudget.requests()==2,
         "final delivery: default cancellation revived an old deferred request");
  }else{
   check(sgSleepRetryActive()&&timerDue&&generation==gen&&g_sgLastPowerButtonSleepIntentFileTime.load()==origin&&
         g_sgAutomaticSleepBudget.requests()==2,"final delivery: successful/failed Post lost original same-intent scheduling");
   const auto due=timerDue;
   sgConsumeEntryObservationHandoffReady(WM_NULL);sgDispatchSameModeRetry();
   check(timerDue==due&&!requestCount&&g_sgAutomaticSleepBudget.requests()==2,
         "final delivery: a stale/duplicate ordinary message extended due or charged budget");
   dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
         "final delivery: unissued original continuation did not send exactly the last slot");
   sgDispatchSameModeRetry();check(requestCount==1,"final delivery: stale original retry timer resent accepted request");
  }
  fixtureEntryHandoffDeliveries.clear();
 }
 passed("final-both-nonentry-kinds-six-delivery-cancel-cleanup-modes");
}
void joinNonEntryCoalescingBoundary(){
 for(const bool firstUnexpected:{false,true}){
  const auto origin=joinAdmissionPrepare(true),gen=generation;
  JoinRepairOtherMutexOwner owner;check(owner.ready(),"final coalescing: operation owner missing");
  joinAdmissionStart(firstUnexpected);joinAdmissionStart(!firstUnexpected);joinAdmissionStart(firstUnexpected);
  check(g_sgEntryHandoffPending.load()&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==2,
        "final coalescing: two features sharing one intent spent/rebuilt before operation return");
  owner.stop();check(sgServiceEntryObservationHandoff(),"final coalescing: missing single worker return");
  sgConsumeEntryObservationHandoffReady(WM_NULL);
  check(sgSleepRetryActive()&&g_sgTask.retryKind==(firstUnexpected?SgRetryKind::UnexpectedWake:SgRetryKind::SleepTimeout)&&
        g_sgLastPowerButtonSleepIntentFileTime.load()==origin&&generation==gen,
        "final coalescing: later feature replaced first original deferred request");
  dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,"final coalescing: both features dispatched or refunded shared budget");
  fixtureEntryHandoffDeliveries.clear();
 }
 passed("final-two-feature-admission-coalesces-first-with-one-shared-last-slot");
}
static json joinAuxiliaryEvidence(const std::string& mode){
 json values={{"DurationInUs",1000ULL},{"DripsResidencyInUs",0ULL},{"HwDripsResidencyInUs",0ULL}};
 if(mode=="software")values["DripsResidencyInUs"]=1ULL;
 else if(mode=="hardware")values["HwDripsResidencyInUs"]=1ULL;
 else if(mode=="missing")values=json::object();
 else if(mode=="invalid")values["DripsResidencyInUs"]=1001ULL;
 return {{"windowsSleepStage","entered"},{"values",values}};
}
void joinDripsAuxiliaryDirect(){
 std::vector<std::string> parameters;
 for(const std::string mode:{"software","hardware","zero","missing","invalid"}){
  joinAdmissionPrepare(true);sgEvaluateExternalDeviceWake();
  check(sgSleepRetryActive()&&timerDue,"DRIPS direct: original unexpected retry missing");
  const auto success=sgSleepTimeoutSuccessfulExitTime();
  sgSleepTimeoutObserveCompleted(joinAuxiliaryEvidence(mode),nowFile,generation,5);
  check(sgSleepTimeoutSuccessfulExitTime()==success,"DRIPS direct: auxiliary counter fabricated conclusive Windows success");
  dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,"DRIPS direct: auxiliary accounting changed original request/budget");
  parameters.push_back(mode);
 }
 std::cout<<"DRIPS_DIRECT_PARAMETERS "<<json(parameters).dump()<<'\n';
 passed("drips-auxiliary-only-direct-five-counter-shapes-original-sender");
}
void joinDripsAuxiliarySource(){
 std::vector<std::string> parameters;
 for(const std::string mode:{"positive","zero","missing","invalid"}){
  baseCycle(false,false);const auto origin=nowFile,deadline=timeoutTimerDue;
  auto xml=timeoutXml(507,32,origin+10000ULL,true);
  const std::string field="<Data Name=\"DripsResidencyInUs\">1000</Data>";
  const auto atField=xml.find(field);check(atField!=std::string::npos,"DRIPS source: counter input missing");
  if(mode=="zero")xml.replace(atField,field.size(),"<Data Name=\"DripsResidencyInUs\">0</Data>");
  else if(mode=="missing")xml.erase(atField,field.size());
  else if(mode=="invalid")xml.replace(atField,field.size(),"<Data Name=\"DripsResidencyInUs\">1000001</Data>");
  timeoutSourceEvents={xml,timeoutXml(506,1,origin)};
  at(deadline);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
  check(sgSleepRetryActive()&&timerDue&&timeoutSourceHandles.empty()&&timeoutSourceQueries==1,
        "DRIPS source: auxiliary accounting vetoed original deadline or retained query handles");
  dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"DRIPS source: original one-shot timeout sender/budget changed");
  sgSleepTimeoutTick();sgDispatchSameModeRetry();check(requestCount==1,"DRIPS source: original request replayed");
  parameters.push_back(mode);
 }
 std::cout<<"DRIPS_SOURCE_PARAMETERS "<<json(parameters).dump()<<'\n';
 passed("drips-auxiliary-only-original-query-four-counter-shapes");
}

void joinKernelSuccessBeforeJournal();
static void joinPublishOrdinarySleepExit(ULONGLONG origin,ULONGLONG durationUs){
 joinKernelXml=timeoutXml(507,32,nowFile,false);
 joinKernelXml.insert(joinKernelXml.find("</EventData>"),
  "<Data Name=\"SleepEntered\">true</Data><Data Name=\"IsCsSessionInProgressOnExit\">false</Data>"
  "<Data Name=\"DurationInUs\">"+std::to_string(durationUs)+"</Data><Data Name=\"SleepDurationInUs\">"+std::to_string(durationUs)+"</Data>"
  "<Data Name=\"DripsResidencyInUs\">0</Data><Data Name=\"HwDripsResidencyInUs\">0</Data>");
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 check(sgSleepTimeoutSuccessAfter(origin)==(durationUs==(nowFile-origin)/10),"paired success: exact completion readback differed");
}
static ULONGLONG joinUnexpectedWithOriginalEntry(){
 const auto origin=joinAdmissionPrepare(true);
 joinKernelXml=timeoutXml(506,1,origin);
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 check(!sgSleepTimeoutSuccessAfter(origin),"paired success: original entry already completed");
 return origin;
}
static void joinUnexpectedPairedSuccess(){
 static ULONGLONG origin,systemWake;
 static unsigned calls;
 static const auto publish=[] {
  ++calls;
  joinPublishOrdinarySleepExit(origin,(nowFile-origin)/10);
  check(sgSleepTimeoutSuccessfulExitTime()==systemWake,
        "paired success: ordinary callback did not publish exact Windows completion independently of DRIPS");
 };
 for(const unsigned stage:{0U,1U,2U,3U}){
  JoinRepairHooksScope hooks;
  origin=joinUnexpectedWithOriginalEntry();
  const auto gen=generation;
  sgEvaluateExternalDeviceWake();
  check(sgSleepRetryActive()&&timerDue&&!requestCount,"paired success: unexpected retry not scheduled");
  systemWake=sgSleepTimeoutSuccessfulExitTime();
  calls=0;
  if(stage==0)publish();else if(stage==1)joinPrivilegeHook=publish;
  else if(stage==2)joinDispatchHook=publish;else joinDispatchHook=[] {joinPowerReadHook=publish;};
  dispatch();
  check(calls==1&&!requestCount,"paired success: newly completed ordinary Windows cycle crossed unexpected-wake sender");
  check(generation==gen&&!sgSleepRetryActive()&&!timerDue&&g_sgLastPowerButtonSleepIntentFileTime.load()==0&&
        g_sgAutomaticSleepBudget.requests()==(stage==0?2U:3U),
        "paired success: superseded retry did not retire or changed the charged budget");
 }
 for(const bool knownBeforeAdmission:{false,true}){
  origin=joinUnexpectedWithOriginalEntry();
  systemWake=sgSleepTimeoutSuccessfulExitTime();
  if(knownBeforeAdmission)publish();
  sgEvaluateExternalDeviceWake();
  check(sgSleepRetryActive()&&timerDue,"paired success: prior evidence vetoed a later unexpected wake");
  if(knownBeforeAdmission)sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  else joinPublishOrdinarySleepExit(origin,1000000);
  dispatch();
  check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
        "paired success: duplicate prior completion or mismatched interval stopped the legitimate request");
 }
}
void joinUnexpectedNewSuccess(){
 for(const unsigned stage:{0U,1U,2U}){
  const auto origin=joinAdmissionPrepare(true),gen=generation;
  sgEvaluateExternalDeviceWake();check(sgSleepRetryActive()&&timerDue&&!requestCount,"final success: unexpected retry not scheduled");
  const auto publish=[]{
   joinKernelBeforeJournal=nullptr;joinKernelXml=timeoutXml(507,20,nowFile,false);
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  };
  if(stage==0)publish();else if(stage==1)joinPrivilegeHook=publish;else joinDispatchHook=publish;
  dispatch();
  check(!requestCount,"final success: newly confirmed Windows success crossed unexpected-wake sender");
  check(generation==gen&&g_sgLastPowerButtonSleepIntentFileTime.load()==0&&
        g_sgClosedSleepIntentFileTime.load()>=origin&&g_sgAutomaticSleepBudget.requests()==(stage==0?2U:3U),
        "final success: cancellation did not retire this exact intent or preserve original charged budget");
  g_sgNonUserWakeObserved=true;sgEvaluateExternalDeviceWake();sgDispatchSameModeRetry();
  check(!requestCount&&!sgSleepRetryActive()&&!timerDue,
        "final success: late old wake evidence revived a success-cancelled intent");
 }
 // Prior success belongs to the sleep that subsequently woke unexpectedly.
 // Equal/older duplicate observations cannot turn it into a new cancellation.
 joinAdmissionPrepare(true);
 sgSleepTimeoutRecordSystemSuccess(nowFile-10000ULL);
 const auto previous=sgSleepTimeoutSuccessfulExitTime();
 sgEvaluateExternalDeviceWake();check(sgSleepRetryActive()&&timerDue,"final success: prior successful sleep blocked a genuine later unexpected wake");
 sgSleepTimeoutRecordSystemSuccess(previous);sgSleepTimeoutRecordSystemSuccess(previous-10000ULL);
 dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
       "final success: unchanged/older successful evidence canceled legitimate unexpected wake repair");
 joinKernelSuccessBeforeJournal();
 joinUnexpectedPairedSuccess();
 passed("final-new-windows-success-vetoes-unexpected-queued-privilege-log-stages");
}

void joinUnexpectedResumeWitness(){
 joinAdmissionPrepare(true);sgSleepTimeoutRecordSystemSuccess(nowFile-10000ULL);
 const auto admitted=sgSleepTimeoutSuccessfulExitTime();
 JoinRepairOtherMutexOwner owner;check(owner.ready(),"final resume witness: original operation not held");
 sgEvaluateExternalDeviceWake();check(g_sgEntryHandoffPending.load()&&!sgSleepRetryActive(),"final resume witness: no original deferred operation");
 owner.stop();check(sgServiceEntryObservationHandoff(),"final resume witness: original operation completion not delivered");
 joinPowerReadHook=[]{sgSleepTimeoutRecordSystemSuccess(nowFile);};
 sgConsumeEntryObservationHandoffReady(WM_NULL);
 if(sgSleepRetryActive())dispatch();
 check(!joinPowerReadHook&&sgSleepTimeoutSuccessfulExitTime()>admitted,
       "final resume witness: native observation leaf did not publish strictly newer positive success");
 check(!requestCount&&!sgSleepRetryActive()&&!timerDue&&g_sgAutomaticSleepBudget.requests()==2,
       "final resume witness: continuation resampled new Windows success as a fresh baseline");
 fixtureEntryHandoffDeliveries.clear();
 {
  static ULONGLONG origin;
  origin=joinUnexpectedWithOriginalEntry();
  JoinRepairOtherMutexOwner busy;check(busy.ready(),"paired defer: original operation not held");
  sgEvaluateExternalDeviceWake();check(g_sgEntryHandoffPending.load()&&!sgSleepRetryActive(),"paired defer: retry was not deferred");
  busy.stop();check(sgServiceEntryObservationHandoff(),"paired defer: original operation completion not delivered");
  joinPowerReadHook=[] {joinPublishOrdinarySleepExit(origin,(nowFile-origin)/10);};
  sgConsumeEntryObservationHandoffReady(WM_NULL);
  if(sgSleepRetryActive())dispatch();
  check(!joinPowerReadHook&&!requestCount&&!sgSleepRetryActive()&&!timerDue&&g_sgAutomaticSleepBudget.requests()==2,
        "paired defer: continuation resampled ordinary completion or spent a request");
  fixtureEntryHandoffDeliveries.clear();
 }
 passed("final-deferred-original-success-witness-survives-native-observation-read");
}


void joinManualWakePublication(){
 // Raw original wake may precede the later GUI collection-time fallback.
 // Use the actual complete WinEvt callback and both real atomic publishers.
 for(const unsigned kind:{0U,1U,2U})for(const unsigned stage:{0U,1U,2U,3U}){
  JoinRepairHooksScope hooks;
  if(kind==0){const auto origin=joinRepairSettle(true,false,true,true);joinRepairSchedule(origin);}
  else{joinAdmissionPrepare(kind==2);joinAdmissionStart(kind==2);}
  check(sgSleepRetryActive()&&timerDue,"manual publication: original admitted retry missing");
  const auto sourceEntry=g_sgLatestUserSleepEntryFileTime.load(),collectedIntent=nowFile;
  const auto rawWake=collectedIntent-10000ULL,priorWake=rawWake-10000ULL;
  const auto priorHighWater=collectedIntent-1;
  check(sourceEntry&&sourceEntry<=priorWake&&rawWake<collectedIntent,"manual publication: original/fallback time ordering not established");
  if(kind!=1)g_sgLastPowerButtonSleepIntentFileTime=collectedIntent;
  g_sgLastPowerButtonWakeEventFileTime=stage==3?priorHighWater:(stage==2?priorWake:0);
  g_sgOriginalPowerButtonWakeFileTime=stage==2?priorWake:0;
  const auto spent=g_sgAutomaticSleepBudget.requests();unsigned called=0;
  const auto interleave=[&]{
   ++called;
   if(stage!=0)check(g_sgOriginalPowerButtonWakeFileTime.load()==rawWake,"manual publication: original publisher did not execute before observer");
   dispatch();
   check(!requestCount,"manual publication: partial callback witness crossed actual sleep sender");
  };
  joinKernelAfterOriginalWake=nullptr;joinKernelAfterConfirmedWake=nullptr;
  if(stage==0||stage==3)joinKernelAfterConfirmedWake=interleave;else joinKernelAfterOriginalWake=interleave;
  joinKernelXml=timeoutXml(507,1,rawWake,false);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(called==1&&!joinKernelAfterOriginalWake&&!joinKernelAfterConfirmedWake,"manual publication: exact original publisher interleave not consumed once");
  check(!sgSleepRetryActive()&&!timerDue&&g_sgAutomaticSleepBudget.requests()==spent,"manual publication: cancellation stranded work or refunded prior requests");
  const auto expectedHighWater=stage==3?priorHighWater:rawWake;
  check(g_sgOriginalPowerButtonWakeFileTime.load()==rawWake&&g_sgLastPowerButtonWakeEventFileTime.load()==expectedHighWater,"manual publication: final markers lost original wake or regressed highwater");
 }
 // An older callback cannot veto a newer original506-confirmed sleep.
 {
  JoinRepairHooksScope hooks;const auto origin=joinRepairSettle(true,false,true,true);joinRepairSchedule(origin);
  const auto spent=g_sgAutomaticSleepBudget.requests();unsigned called=0;
  g_sgLastPowerButtonWakeEventFileTime=0;g_sgOriginalPowerButtonWakeFileTime=0;
  joinKernelAfterOriginalWake=[&]{++called;dispatch();};
  joinKernelXml=timeoutXml(507,1,origin-1,false);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(called==1&&requestCount==1&&g_sgAutomaticSleepBudget.requests()==spent+1,"manual publication: older original wake blocked newer admitted sleep");
 }
 // Missing original time retains the existing collection-time human veto.
 {
  JoinRepairHooksScope hooks;const auto origin=joinRepairSettle(true,false,true,true);joinRepairSchedule(origin);
  (void)origin;const auto spent=g_sgAutomaticSleepBudget.requests();unsigned called=0;
  g_sgLastPowerButtonWakeEventFileTime=0;g_sgOriginalPowerButtonWakeFileTime=0;
  joinKernelAfterConfirmedWake=[&]{++called;dispatch();};
  joinKernelXml=timeoutXml(507,1,nowFile,false);
  const auto begin=joinKernelXml.find("<TimeCreated "),end=joinKernelXml.find("/>",begin);
  check(begin!=std::string::npos&&end!=std::string::npos,"manual publication: missing-time XML anchor");
  joinKernelXml.erase(begin,end+2-begin);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(called==1&&!requestCount&&!sgSleepRetryActive()&&!timerDue&&g_sgAutomaticSleepBudget.requests()==spent,"manual publication: missing original time lost existing manual veto");
  check(g_sgOriginalPowerButtonWakeFileTime.load()==0,"manual publication: missing original time manufactured raw witness");
 }
}

void joinFinalReadManualKinds(){
 // The real shared reader is retained. Only its existing hardware-admission
 // leaf publishes a callback witness while the final cancellation reads it.
 for(const bool unexpected:{false,true}){
  JoinRepairHooksScope hooks;joinAdmissionPrepare(unexpected);joinAdmissionStart(unexpected);
  check(sgSleepRetryActive()&&timerDue,"final manual: original non-entry retry did not arm");
  joinDispatchHook=[]{joinPowerReadHook=[]{
   g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;
  };};
  dispatch();
  check(!joinDispatchHook&&!joinPowerReadHook&&!requestCount&&!sgSleepRetryActive()&&!timerDue,
        "final manual: completed wake inside shared read crossed non-entry sender");
  check(g_sgAutomaticSleepBudget.requests()==3,"final manual: cancellation refunded original non-entry slot");
 }
 // Absent or older evidence must not block an otherwise eligible new entry.
 for(const bool oldWake:{false,true}){
  JoinRepairHooksScope hooks;const auto origin=joinRepairSettle(true,false,true,true);joinRepairSchedule(origin);
  const auto spent=g_sgAutomaticSleepBudget.requests();
  if(oldWake){g_sgLastPowerButtonWakeEventFileTime=origin-1;g_sgOriginalPowerButtonWakeFileTime=origin-1;}
  dispatch();
  check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==spent+1,
        "final manual: missing/older callback rejected a current valid entry retry");
 }
}

void joinKernelSuccessBeforeJournal(){
 for(const int id:{506,507}){
  baseCycle(false,false);
  auto& lastTime=id==506?g_sgLastKernel506EventFileTime:g_sgLastKernel507EventFileTime;
  auto& lastReason=id==506?g_sgLastKernel506Reason:g_sgLastKernel507Reason;
  const auto original=nowFile-10000ULL;
  joinKernelXml=timeoutXml(id,32,original,false);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(lastTime.load()==original&&lastReason.load()==32,"valid Kernel boundary did not update the consumer cache");
  const int successorReason=id==506?3:5;
  joinKernelXml=timeoutXml(id,successorReason,nowFile,false);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(lastTime.load()==nowFile&&lastReason.load()==successorReason,"newer Kernel boundary did not update the consumer cache");
  for(const auto oldOrDuplicate:{original,nowFile}){
   joinKernelXml=timeoutXml(id,32,oldOrDuplicate,false);
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
   check(lastTime.load()==nowFile&&lastReason.load()==successorReason,
      "late or equal-time Kernel boundary erased a newer retry consumer fact");
  }
  for(const bool missing:{false,true}){
   joinKernelXml=timeoutXml(id,7,nowFile+10000ULL,false);
   if(missing){
    const auto start=joinKernelXml.find("<TimeCreated "),end=joinKernelXml.find("/>",start);
    check(start!=std::string::npos&&end!=std::string::npos,"missing Kernel cache timestamp fixture anchor");
    joinKernelXml.erase(start,end+2-start);
   }
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
   check(lastTime.load()==nowFile&&lastReason.load()==successorReason,
    "invalid Kernel timestamp replaced a valid boundary used by the retry consumer");
  }
 }
 // A programmatic entry fences the previous physical intent's age. A
 // redelivered original button entry is still historical, not a new cycle.
 {
  baseCycle(false,true,false);
  const auto origin=nowFile;
  g_sgLastPowerButtonSleepIntentFileTime=origin;
  const auto deliver=[&](int reason,ULONGLONG stamp){
   joinKernelXml=timeoutXml(506,reason,stamp,false);
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  };
  deliver(1,origin);
  at(nowTick+120001);
  ULONGLONG age=0;
  check(sgExternalDeviceWakeIntentAgeAt(age,0),"entry cache control lacks eligible original button age");
  deliver(3,nowFile);
  check(!sgExternalDeviceWakeIntentAgeAt(age,0),"programmatic entry did not fence the old button age");
  deliver(1,origin);
  check(!sgExternalDeviceWakeIntentAgeAt(age,0)&&!requestCount,
    "late original button entry reopened the old age across a programmatic entry");
 }
 for(const unsigned kind:{0U,1U,2U}){
  JoinRepairHooksScope hooks;
  if(kind==0){const auto origin=joinRepairSettle(true,false,true,true);joinRepairSchedule(origin);}
  else{joinAdmissionPrepare(kind==2);joinAdmissionStart(kind==2);}
  check(sgSleepRetryActive()&&timerDue,"callback success: original retry did not arm");
  joinKernelXml=timeoutXml(507,20,nowFile,false);const auto before=joinKernelJournalPoints;
  joinKernelBeforeJournal=[]{dispatch();};
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(joinKernelJournalPoints==before+1&&!joinKernelBeforeJournal,
        "callback success: complete original callback did not reach journal interleave once");
  check(!requestCount&&!sgSleepRetryActive()&&!timerDue,
        "callback success: completed Windows success waited behind journal and crossed sender");
 }
 // Unavailable/zero/invalid completed accounting is not success and never
 // turns into an automatic failure signal. Keep the original timeout policy.
 for(const std::string mode:{"positive","zero","not-entered","inconsistent","missing-time","future-catches-up","throw"}){
  JoinRepairHooksScope hooks;const auto origin=joinRepairSettle(true,false,true,true);joinRepairSchedule(origin);
  const auto stamp=mode=="future-catches-up"?nowFile+10000ULL:nowFile;
  joinKernelXml=timeoutXml(507,32,stamp,true);
  if(mode=="future-catches-up")joinKernelDuringEvidence=[]{at(nowTick+1);};
  const auto change=[&](const std::string& from,const std::string& to){
   const auto at=joinKernelXml.find(from);check(at!=std::string::npos,"callback negative XML anchor missing");
   joinKernelXml.replace(at,from.size(),to);
  };
  if(mode=="zero")change("<Data Name=\"DripsResidencyInUs\">1000</Data>","<Data Name=\"DripsResidencyInUs\">0</Data>");
  else if(mode=="not-entered")change("<Data Name=\"SleepEntered\">true</Data>","<Data Name=\"SleepEntered\">false</Data>");
  else if(mode=="inconsistent")change("<Data Name=\"DurationInUs\">1000000</Data>","<Data Name=\"DurationInUs\">100</Data>");
  else if(mode=="throw")joinKernelEvidenceThrows=true;
  else if(mode=="missing-time"){const auto at=joinKernelXml.find("<TimeCreated "),end=joinKernelXml.find("/>",at);check(at!=std::string::npos&&end!=std::string::npos,"callback missing-time anchor");joinKernelXml.erase(at,end+2-at);}
  const auto success=sgSleepTimeoutSuccessfulExitTime(),builds=static_cast<ULONGLONG>(joinKernelEvidenceBuilds);joinKernelBeforeJournal=[]{dispatch();};
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  if(mode=="future-catches-up"){
   check(!joinKernelDuringEvidence&&nowFile>=stamp,"clock did not catch up during residency parsing");
   check(g_sgKernelCycles.latest().exit.at!=stamp,"future-at-ingress 507 became an original completed cycle after parsing");
  }
  check(requestCount==1&&sgSleepTimeoutSuccessfulExitTime()==success,
        "callback negative: unknown accounting manufactured success or blocked current valid retry");
  check(joinKernelEvidenceBuilds==builds+1&&!joinKernelEvidenceThrows,
        "callback negative: original evidence construction repeated or failed to return");
  if(mode=="throw"){
   const auto found=std::find_if(facts.rbegin(),facts.rend(),[](const auto& row){return row.first=="kernel-power";});
   check(found!=facts.rend()&&found->second.at("residencyParsed")==false,
         "callback parse fault escaped or lost ordinary unavailable-accounting diagnostic");
  }
 }
 // Success already known at admission belongs to the prior completed sleep.
 joinAdmissionPrepare(true);joinKernelBeforeJournal=nullptr;joinKernelXml=timeoutXml(507,32,nowFile-10000,true);
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 joinAdmissionStart(true);dispatch();
 check(requestCount==1,"callback prior success blocked a genuine subsequent unexpected wake");
 // A valid original 507 does not confirm the display cycle without an explicit end.
 for(const std::string status:{"false","true","","unknown","parse-fault"}){
  baseCycle(false,false);
  joinKernelXml=timeoutXml(507,32,nowFile,false);
  if(status=="parse-fault")joinKernelEvidenceThrows=true;
  if(!status.empty())joinKernelXml.insert(joinKernelXml.find("</EventData>"),
      "<Data Name='IsCsSessionInProgressOnExit'>"+(status=="parse-fault"?std::string("false"):status)+"</Data>");
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  const auto exit=g_sgKernelCycles.displayCycle(0,0,generation,0,0).exit;
  check(!joinKernelEvidenceThrows&&exit.at==nowFile&&exit.sessionEnded==(status=="false"),
        "actual 507 callback conflated unavailable or continuing session status with ended");
 }
}



static ULONGLONG joinNew506Prior=0,joinNew506Stamp=0;
static unsigned joinNew506Callbacks=0;
static void joinNew506Publish(){
 at(nowTick+1);const auto stamp=joinNew506Stamp?joinNew506Stamp:nowFile;
 joinKernelXml=timeoutXml(506,1,stamp,false);
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 ++joinNew506Callbacks;
 check(g_sgLastKernel506EventFileTime.load()==stamp,"new506 matrix: actual original callback not consumed");
 check(g_sgLatestUserSleepEntryFileTime.load()==(std::max)(joinNew506Prior,stamp),"new506 matrix: original entry publisher lost monotonicity");
}
static void joinNew506Arm(unsigned kind,unsigned initialSpent=2){
 if(kind==0){const auto origin=joinRepairSettle(true,false,true,true);joinRepairSchedule(origin);}
 else{joinAdmissionPrepare(kind==2,initialSpent);joinAdmissionStart(kind==2);}
 check(sgSleepRetryActive()&&timerDue,"new506 matrix: original eligible repair missing");
 joinNew506Prior=g_sgLatestUserSleepEntryFileTime.load();joinNew506Stamp=0;joinNew506Callbacks=0;
}
void joinNewEntryRequestBoundaries(){
 json observations=json::array();
 for(const unsigned kind:{0U,1U,2U})for(const unsigned stage:{0U,1U,2U,3U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind);
  const auto spent=g_sgAutomaticSleepBudget.requests();const auto resumes=resumeCount;const auto gen=generation;const bool wasFrozen=frozen;
  if(stage==0)joinNew506Publish();
  else if(stage==1)joinPrivilegeHook=joinNew506Publish;
  else if(stage==2)joinDispatchHook=joinNew506Publish;
  else joinDispatchHook=[]{joinPowerReadHook=joinNew506Publish;};
  dispatch();
  observations.push_back({{"kind",kind},{"stage",stage},{"calls",requestCount},{"requests",g_sgAutomaticSleepBudget.requests()}});
  check(joinNew506Callbacks==1&&!joinPrivilegeHook&&!joinDispatchHook&&!joinPowerReadHook,"new506 matrix: selected hook not consumed once");
  check(!requestCount&&!sgSleepRetryActive()&&!timerDue,"new506 matrix: newer Windows entry crossed old automatic sender");
  check(generation==gen&&resumeCount==resumes&&frozen==wasFrozen,"new506 matrix: cancellation disrupted current Windows sleep or exact game lease");
  check(g_sgAutomaticSleepBudget.requests()>=spent&&g_sgAutomaticSleepBudget.requests()<=spent+1,"new506 matrix: old budget refunded or consumed twice");
  sgDispatchSameModeRetry();check(!requestCount&&!timerDue,"new506 matrix: stale queued timer revived cancelled work");
 }
 for(const unsigned kind:{0U,1U,2U})for(const unsigned witness:{0U,1U,2U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind);const auto spent=g_sgAutomaticSleepBudget.requests();
  if(witness){joinNew506Stamp=joinNew506Prior-(witness==2?1:0);joinDispatchHook=joinNew506Publish;}
  dispatch();
  observations.push_back({{"kind",kind},{"witness",witness},{"calls",requestCount},{"requests",g_sgAutomaticSleepBudget.requests()}});
  check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==spent+1,"new506 matrix: absent/same/older original entry blocked legitimate retry");
  check(joinNew506Callbacks==(witness?1U:0U),"new506 matrix: positive callback count wrong");
 }

 // Reconstruct the queued request without its original 506 witness. Entry
 // repair and timeout still reconcile an older 506 during dispatch. Unexpected
 // wake needs the physical-button origin before it can enter the sender.
 for(const unsigned kind:{0U,1U,2U})for(const bool beforeSender:{false,true}){
  if(beforeSender&&kind!=2)continue;
  JoinRepairHooksScope hooks;joinNew506Arm(kind);const auto original=joinNew506Prior;const auto spent=g_sgAutomaticSleepBudget.requests();
  g_sgLatestUserSleepEntryFileTime=0;g_sgLastKernel506EventFileTime=0;g_sgLastKernel506Reason=-1;
  sgScheduleNextSleepRetry("fixture-original506-previously-unavailable");
  joinNew506Prior=0;joinNew506Stamp=original;
  if(beforeSender)joinNew506Publish();else joinDispatchHook=joinNew506Publish;
  dispatch();
  const bool allowed=kind!=2||beforeSender;
  observations.push_back({{"kind",kind},{"lateFirstOriginal",true},{"beforeSender",beforeSender},{"calls",requestCount},{"requests",g_sgAutomaticSleepBudget.requests()}});
  if(allowed){
   check(joinNew506Callbacks==1&&requestCount==1&&g_sgAutomaticSleepBudget.requests()==spent+1,
         "late-first506: timely original entry older than queued request blocked legitimate retry");
  }else{
   check(!joinNew506Callbacks&&joinDispatchHook&&!requestCount&&g_sgAutomaticSleepBudget.requests()==spent&&
         !sgSleepRetryActive()&&!timerDue,"late-first506: missing physical origin entered sender or spent retry budget");
  }
 }

 std::cout<<"NEW506_MATRIX "<<observations.dump()<<'\n';
 // The existing parent alone records this canonical case.
}


static int joinAnyReason=0;
static unsigned joinAnyCalls=0,joinAnyMode=0;
static ULONGLONG joinAnyTime=0,joinAnyOlder=0;
static void joinAnyEntryOne(int reason,ULONGLONG stamp,bool missing=false){
 joinKernelXml=timeoutXml(506,reason,stamp,false);
 if(missing){const auto a=joinKernelXml.find("<TimeCreated "),b=joinKernelXml.find("/>",a);check(a!=std::string::npos&&b!=std::string::npos,"any-entry: missing-time fixture anchor");joinKernelXml.erase(a,b+2-a);}
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));++joinAnyCalls;
}
static void joinAnyEntryPublish(){
 at(nowTick+1);const auto atFile=joinAnyTime?joinAnyTime:nowFile;
 joinAnyEntryOne(joinAnyReason,atFile,joinAnyMode==1);
 if(joinAnyMode==2)joinAnyEntryOne(joinAnyReason,joinAnyOlder);
}
void joinDeferredEntryDuringReadyRead(){
 for(const bool journalOnly:{false,true})for(const bool unexpected:{true,false})for(const bool duringRead:{true,false}){
  JoinRepairHooksScope hooks;
  const auto origin=joinAdmissionPrepare(unexpected),gen=generation;
  JoinRepairOtherMutexOwner owner;check(owner.ready(),"deferred 506: original operation not held");
  const auto previousEntry=g_sgLatestSleepEntryFileTime.load();
  joinAdmissionStart(unexpected);
  check(sgRetryAdmissionHeld(unexpected?SgRetryKind::UnexpectedWake:SgRetryKind::SleepTimeout,gen,origin)&&
        !sgSleepRetryActive()&&!timerDue,"deferred 506: did not hold original request");
  owner.stop();check(sgServiceEntryObservationHandoff(),"deferred 506: original operation completion not delivered");
  const auto resumes=resumeCount;const auto paused=frozen;
  joinAnyReason=7;joinAnyCalls=joinAnyMode=0;joinAnyTime=0;
  const auto inject=journalOnly?+[]{++joinAnyCalls;at(nowTick+1);sgSleepTimeoutRecordKernel(506,7,nowFile,currentPowerGeneration());}:joinAnyEntryPublish;
  if(duringRead)joinPowerReadHook=inject;else inject();
  if(!duringRead)check(!sgRetryAdmissionHeld(unexpected?SgRetryKind::UnexpectedWake:SgRetryKind::SleepTimeout,gen,origin),
   "deferred 506: superseded ticket reported as still held");
  const auto beforeFacts=facts.size();
  sgConsumeEntryObservationHandoffReady(WM_NULL);
  check(!joinPowerReadHook&&joinAnyCalls==1&&
        (journalOnly?g_sgLatestSleepEntryFileTime.load()==previousEntry&&g_sgKernelCycles.latest().entry.at==nowFile:
                     g_sgLatestSleepEntryFileTime.load()==nowFile)&&
        g_sgLastPowerButtonSleepIntentFileTime.load()==origin,"deferred 506: successor did not land during Ready read");
  sgConsumeEntryObservationHandoffReady(WM_NULL);
  unsigned vetoRows=0;
  for(std::size_t i=beforeFacts;i<facts.size();++i)if(facts[i].first=="sleep-retry-admission-veto"){
   ++vetoRows;const auto& detail=facts[i].second;
   check(detail.at("generation")==gen&&detail.at("originalHumanIntent100ns")==origin&&
         detail.at("previousEntry100ns")==previousEntry&&detail.at("observedEntry100ns")==nowFile&&
         detail.at("kind")==sgRetryKindName(unexpected?SgRetryKind::UnexpectedWake:SgRetryKind::SleepTimeout)&&
         detail.at("stage")== (duringRead?"after-power-read":"before-power-read")&&
         detail.at("reason")=="newer-original-entry"&&detail.at("powerActionDispatched")==false,
         "deferred 506: veto journal mislabeled the coordinator evidence");
  }
  std::cout<<"DEFERRED_JOURNAL_506 "<<json{{"journalOnly",journalOnly},{"unexpected",unexpected},{"duringRead",duringRead},
    {"vetoRows",vetoRows},{"armed",sgSleepRetryActive()||timerDue},{"calls",requestCount}}.dump()<<std::endl;
  check(vetoRows==1,"deferred 506: expected one terminal diagnostic, even if Ready is repeated");
  const bool armed=sgSleepRetryActive()||timerDue;
  if(sgSleepRetryActive())dispatch();
  check(!armed&&!requestCount&&!timerDue&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==2&&
        generation==gen&&resumeCount==resumes&&frozen==paused,
        "deferred 506: Ready re-adopted successor and revived an old retry");
 }
 for(const bool unexpected:{true,false})for(const bool manual:{true,false}){
  JoinRepairHooksScope hooks;
  const auto origin=joinAdmissionPrepare(unexpected),gen=generation;
  JoinRepairOtherMutexOwner owner;check(owner.ready(),"deferred authority: original operation not held");
  joinAdmissionStart(unexpected);
  owner.stop();check(sgServiceEntryObservationHandoff(),"deferred authority: original operation completion not delivered");
  if(manual)joinPowerReadHook=[]{g_sgLastPowerButtonWakeEventFileTime=nowFile;};
  else joinPowerReadHook=[]{sgSleepTimeoutRecordSystemSuccess(nowFile);};
  const auto beforeFacts=facts.size();
  sgConsumeEntryObservationHandoffReady(WM_NULL);
  unsigned vetoRows=0;
  for(std::size_t i=beforeFacts;i<facts.size();++i)if(facts[i].first=="sleep-retry-admission-veto"){
   ++vetoRows;const auto& detail=facts[i].second;
   check(detail.at("generation")==gen&&detail.at("originalHumanIntent100ns")==origin&&
         detail.at("stage")=="after-power-read"&&detail.at("reason")== (manual?"physical-wake-veto":"newer-windows-success")&&
         detail.at("powerActionDispatched")==false,"deferred authority: late wake/success journal mismatch");
  }
  check(!joinPowerReadHook&&vetoRows==1&&!requestCount&&!timerDue&&!sgSleepRetryActive()&&
        g_sgAutomaticSleepBudget.requests()==2,"deferred authority: late wake/success must not revive an old request");
 }
 // Also test the ticket creation read and same/older journal controls.
 for(const bool unexpected:{true,false})for(const int order:{-1,0,1}){
  JoinRepairHooksScope hooks;
  const auto origin=joinAdmissionPrepare(unexpected),gen=generation;
  sgCancelRetryAdmission(SgRetryKind::None);sgRevokeResumeEntryObservation();
  const auto kind=unexpected?SgRetryKind::UnexpectedWake:SgRetryKind::SleepTimeout;
  const auto cutoff=nowFile,latest=g_sgLatestSleepEntryFileTime.load();
  at(nowTick+1);
  static ULONGLONG stamp;stamp=order<0?cutoff-1:order==0?cutoff:cutoff+1;
  joinPowerReadHook=[]{sgSleepTimeoutRecordKernel(506,7,stamp,currentPowerGeneration());};
  const auto before=facts.size();
  sgDeferRetryAdmission(kind,origin,{sgSleepTimeoutSuccessfulExitTime(),sgSleepTimeoutSuccessAfter(origin)},latest,cutoff);
  const bool held=sgRetryAdmissionHeld(kind,gen,origin);
  const auto deferred=std::count_if(facts.begin()+before,facts.end(),[](const auto& fact){return fact.first=="sleep-retry-admission-deferred";});
  std::cout<<"DEFERRED_CREATE_JOURNAL_506 "<<json{{"unexpected",unexpected},{"order",order},{"held",held},{"deferred",deferred}}.dump()<<std::endl;
  check(!joinPowerReadHook&&g_sgKernelCycles.latest().entry.at==stamp&&g_sgLatestSleepEntryFileTime.load()==latest,
   "deferred creation: original evidence did not arrive only in the journal");
  check(held==(order<=0)&&deferred==(order<=0?1:0)&&(!g_sgEntryHandoffPending.load()||order<=0)&&
        !sgSleepRetryActive()&&!timerDue&&!requestCount&&g_sgAutomaticSleepBudget.requests()==2,
   "deferred creation: new receipt created a stale ticket or same/older receipt removed it");
  sgCancelRetryAdmission(SgRetryKind::None);sgRevokeResumeEntryObservation();
 }
 passed("admission-new-entry-during-ready-read");
}
void joinNonButtonEntryBoundaries(){
 json observations=json::array();
 // Publish an actual successor 506 while the already-admitted repair is
 // closing its existing hardware gate, before the first retry timer can arm.
 for(const unsigned kind:{0U,1U,2U}){
  JoinRepairHooksScope hooks;
  ULONGLONG origin=0;
  if(kind==0)origin=joinRepairSettle(true,false,true,true);
  else origin=joinAdmissionPrepare(kind==2);
  const auto gen=generation;const auto spent=g_sgAutomaticSleepBudget.requests();const auto resumes=resumeCount;
  const bool paused=frozen;
  joinAnyCalls=joinAnyMode=0;joinAnyTime=0;joinAnyReason=32;
  joinInitialArmHook=joinAnyEntryPublish;
  if(kind==0){at((origin-epoch)/10000ULL+5415);joinLateEntryDeliver507(origin);}
  else joinAdmissionStart(kind==2);
  check(!joinInitialArmHook&&joinAnyCalls==1,"initial arm: did not publish exactly one successor during admission");
  check(!timerDue&&!sgSleepRetryActive()&&!requestCount&&g_sgAutomaticSleepBudget.requests()==spent,
        "initial arm: successor 506 was adopted as the old retry cutoff");
  check(generation==gen&&resumeCount==resumes&&frozen==paused,
        "initial arm: old retry cancellation interfered with the successor or exact paused lease");
 }

 for(const unsigned kind:{0U,1U,2U})for(const int reason:{0,7,28,32})for(const unsigned stage:{0U,1U,2U,3U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind);joinAnyCalls=joinAnyMode=0;joinAnyTime=0;joinAnyReason=reason;
  const auto userEntry=g_sgLatestUserSleepEntryFileTime.load(),intent=g_sgLastPowerButtonSleepIntentFileTime.load();const auto gen=generation;const auto resumes=resumeCount;const bool paused=frozen;
  if(stage==0)joinAnyEntryPublish();else if(stage==1)joinPrivilegeHook=joinAnyEntryPublish;
  else if(stage==2)joinDispatchHook=joinAnyEntryPublish;else joinDispatchHook=[]{joinPowerReadHook=joinAnyEntryPublish;};
  dispatch();
  check(joinAnyCalls==1&&!joinPrivilegeHook&&!joinDispatchHook&&!joinPowerReadHook,"any-entry: selected callback not consumed once");
  check(!requestCount&&!sgSleepRetryActive()&&!timerDue,"any-entry: new nonbutton entry crossed previous automatic sender");
  check(g_sgLatestUserSleepEntryFileTime.load()==userEntry&&g_sgLastPowerButtonSleepIntentFileTime.load()==intent,"any-entry: nonbutton callback borrowed human intent");
  check(generation==gen&&resumeCount==resumes&&frozen==paused,"any-entry: cancellation changed Windows sleep or exact paused lease");
  observations.push_back({{"kind",kind},{"reason",reason},{"stage",stage},{"calls",requestCount}});
 }
 for(const unsigned kind:{0U,1U,2U})for(const int reason:{0,32}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind);joinAnyCalls=0;joinAnyMode=2;joinAnyTime=0;joinAnyReason=reason;joinAnyOlder=nowFile-10000;
  const auto journalBefore=joinKernelJournalPoints;
  joinDispatchHook=joinAnyEntryPublish;dispatch();
  check(joinAnyCalls==2&&!requestCount&&!sgSleepRetryActive()&&!timerDue,"any-entry: out-of-order older506 erased new entry veto");
  check(joinKernelJournalPoints==journalBefore+2,"any-entry: retaining newer cached 506 suppressed original journaling");
  check(g_sgLastKernel506EventFileTime.load()==g_sgLatestSleepEntryFileTime.load()&&
        g_sgLastKernel506EventFileTime.load()>joinAnyOlder,"any-entry: consumer cache regressed below the newer entry");
  observations.push_back({{"kind",kind},{"reason",reason},{"oldAfterNew",true},{"calls",requestCount}});
 }
 // Existing EntryFailure's legacy latest-event guard remains outside this
 // new witness. Prove no new cancellation authority for invalid timestamps
 // using both non-entry consumers that previously had no valid506 evidence.
 for(const unsigned kind:{1U,2U})for(const unsigned mode:{0U,1U,2U,3U,4U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind);joinAnyCalls=0;joinAnyMode=mode==0?1:0;joinAnyReason=0;
  const auto before=g_sgLatestSleepEntryFileTime.load();const auto spent=g_sgAutomaticSleepBudget.requests();
  joinAnyTime=mode==1?nowFile+100000000ULL:mode==2?g_sgTask.retryEntryFileTime:mode==3?joinNew506Prior:joinNew506Prior-1;
  if(mode==4){g_sgLatestSleepEntryFileTime=0;sgScheduleNextSleepRetry("first-old-nonbutton-original");joinAnyTime=joinNew506Prior;}
  const auto timeoutOrigin=sgSleepTimeoutOriginalIntent();
  const bool outsideTimeoutOrigin=kind==1&&mode==2&&joinAnyTime>timeoutOrigin;
  joinDispatchHook=joinAnyEntryPublish;dispatch();
  check(joinAnyCalls==1&&g_sgAutomaticSleepBudget.requests()==spent+1,"any-entry: missing callback or dispatch charge");
  if(outsideTimeoutOrigin)check(!requestCount&&!timerDue&&!sgSleepRetryActive(),"any-entry: elapsed sender borrowed a later 506 into the original window");
  else check(requestCount==1,"any-entry: missing/future/queued/old/first-delayed time canceled legitimate non-entry request");
  if(mode<=1)check(g_sgLatestSleepEntryFileTime.load()==before,"any-entry: missing/future XML time became valid raw-entry evidence");
  observations.push_back({{"kind",kind},{"positiveMode",mode},{"outsideTimeoutOrigin",outsideTimeoutOrigin},{"calls",requestCount}});
 }
 std::cout<<"ANY_ENTRY_MATRIX "<<observations.dump()<<'\n';
}
static void joinJournalOnlySuccessor506(){
 for(const unsigned kind:{0U,2U})for(const unsigned stage:{0U,1U,2U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);
  const auto published=g_sgLatestSleepEntryFileTime.load(),cutoff=g_sgTask.retryEntryFileTime;
  const auto gen=generation;const auto seq=g_sleepPowerDispatch.observedSequence();const auto resumes=resumeCount;
  const bool wasFrozen=frozen;const auto spent=g_sgAutomaticSleepBudget.requests();
  at((std::max)(nowTick,timerDue)+1);static unsigned ingress;ingress=0;
  static const auto record=[]{
   ++ingress;sgSleepTimeoutRecordKernel(506,1,nowFile,currentPowerGeneration());
  };
  check(nowFile>cutoff,"journal 506: successor must be newer than retry cutoff");
  requestAccepted=stage!=2;
  if(stage==0)record();else if(stage==1)joinDispatchHook=[]{joinPowerReadHook=record;};else joinAfterCallHook=record;
  dispatch();
  std::cout<<"JOURNAL_506_RETRY "<<json{{"kind",kind},{"stage",stage},{"osCalls",requestCount},{"spent",g_sgAutomaticSleepBudget.requests()-spent},{"active",sgSleepRetryActive()}}.dump()<<'\n';
  check(g_sgLatestSleepEntryFileTime.load()==published&&g_sgKernelCycles.latest().entry.at==nowFile&&
      generation==gen&&g_sleepPowerDispatch.observedSequence()==seq,"journal 506: accidentally published another veto");
  check(ingress==1&&!joinDispatchHook&&!joinPowerReadHook&&!joinAfterCallHook,"journal 506: missing selected scope");
  check(requestCount==(stage==2?1U:0U)&&!sgSleepRetryActive()&&!timerDue&&g_sgAutomaticSleepBudget.requests()==spent+(stage?1:0),
      "journal 506: old retry sent or remained armed, or budget changed");
  check(generation==gen&&resumeCount==resumes&&frozen==wasFrozen,"journal 506: retired frame disturbed the successor lease");
  sgDispatchSameModeRetry();check(requestCount==(stage==2?1U:0U),"journal 506: duplicate timer sent abandoned work");
 }
 passed("journal-only-successor-506-before-retry-publication");
}

void joinPartialEntryPublication(){
 json observations=json::array();
 for(const unsigned kind:{0U,1U,2U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind);
  g_sensorSuspendCallbackActive=false;g_powerLifecycle=PowerLifecycle::Resuming;
  g_sgLastKernel506EventFileTime=g_sgLatestUserSleepEntryFileTime.load();g_sgLastKernel507EventFileTime=nowFile;
  const auto gen=generation;const auto resumes=resumeCount;const bool paused=frozen;unsigned calls=0;
  at((std::max)(nowTick,timerDue)+1);const auto stamp=nowFile;
  joinKernelAfterOriginalWake=[&]{
   ++calls;check(g_sgLatestSleepEntryFileTime.load()==stamp,"partial entry: original highwater not published first");
   dispatch();
   observations.push_back({{"kind",kind},{"calls",requestCount},{"phase",static_cast<unsigned>(g_powerLifecycle.load())},{"resumesDelta",resumeCount-resumes},{"pausedBefore",paused},{"pausedAfter",frozen}});
  };
  joinAnyEntryOne(0,stamp);
  check(calls==1&&!joinKernelAfterOriginalWake&&!requestCount&&!sgSleepRetryActive(),"partial entry: exact original publisher hook missing or old request sent");
  check(generation==gen,"partial entry: cancellation changed original generation");
 }
 std::cout<<"PARTIAL_ENTRY_RECOVERY "<<observations.dump()<<'\n';
 for(const auto& row:observations)check(row.at("phase")!=static_cast<unsigned>(PowerLifecycle::Ready)&&row.at("resumesDelta")==0&&row.at("pausedBefore")==row.at("pausedAfter"),"partial entry: request cancellation reopened Ready or returned lease before Native sleep fact");
}

void joinFailedReturnEntryBoundaries(){
 json observations=json::array();
 for(const unsigned kind:{0U,1U,2U})for(const unsigned stage:{0U,1U,2U})for(const bool exhausted:{false,true}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,exhausted?2U:0U);joinAnyCalls=joinAnyMode=0;joinAnyTime=0;joinAnyReason=0;
  if(exhausted){g_sgTask.retryAttempt=SG_MAX_ENTRY_RETRIES-1;while(g_sgAutomaticSleepBudget.requests()<SG_MAX_ENTRY_RETRIES-1)check(g_sgAutomaticSleepBudget.consume(),"return entry: prepare original last request budget");}
  const auto gen=generation;const auto resumes=resumeCount;const bool paused=frozen;
  requestAccepted=false;
  if(stage==0)joinAfterCallHook=joinAnyEntryPublish;else if(stage==1)joinRouteResultHook=joinAnyEntryPublish;else joinRetryResultHook=joinAnyEntryPublish;
  dispatch();const auto firstCalls=requestCount;const auto phase=static_cast<unsigned>(g_powerLifecycle.load());
  sgDispatchSameModeRetry();if(timerDue)dispatch();
  observations.push_back({{"kind",kind},{"stage",stage},{"exhausted",exhausted},{"firstCalls",firstCalls},{"calls",requestCount},
   {"active",sgSleepRetryActive()},{"timer",timerDue},{"phase",phase},{"resumes",resumeCount-resumes},{"pausedBefore",paused},{"pausedAfter",frozen},{"generationSame",generation==gen},{"callbacks",joinAnyCalls},
   {"hookEmpty",!joinAfterCallHook&&!joinRouteResultHook&&!joinRetryResultHook}});
  joinAfterCallHook=joinRouteResultHook=joinRetryResultHook=nullptr;requestAccepted=true;
 }
 std::cout<<"FAILED_RETURN_ENTRY_MATRIX "<<observations.dump()<<'\n';
 for(const auto& row:observations){
  check(row.at("firstCalls")==1&&row.at("calls")==1,"return entry: failed API superseded by new entry repeated Windows call");
  check(row.at("active")==false&&row.at("timer")==0,"return entry: old retry not retired after superseding Windows entry");
  check(row.at("phase")!=static_cast<unsigned>(PowerLifecycle::Ready)&&row.at("phase")!=static_cast<unsigned>(PowerLifecycle::Resuming)&&row.at("resumes")==0&&row.at("pausedBefore")==row.at("pausedAfter"),
        "return entry: failed old frame reopened recovery during a new Windows entry");
  check(row.at("generationSame")==true&&row.at("callbacks")==1&&row.at("hookEmpty")==true,"return entry: boundary selection or owner changed");
 }
 // An accepted call's own entry remains Windows-owned, with no second send.
 for(const unsigned kind:{0U,1U,2U})for(const unsigned stage:{0U,1U,2U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind);joinAnyCalls=joinAnyMode=0;joinAnyTime=0;joinAnyReason=0;
  const auto gen=generation;const auto resumes=resumeCount;requestAccepted=true;
  if(stage==0)joinAfterCallHook=joinAnyEntryPublish;else if(stage==1)joinRouteResultHook=joinAnyEntryPublish;else joinRetryResultHook=joinAnyEntryPublish;
  dispatch();sgDispatchSameModeRetry();
  check(requestCount==1&&sgSleepRetryActive()&&!timerDue&&generation==gen&&resumeCount==resumes,"return entry: accepted own entry disturbed Windows-owned pending request");
  check(joinAnyCalls==1&&!joinAfterCallHook&&!joinRouteResultHook&&!joinRetryResultHook,"return entry: accepted own callback selection");
 }
 for(const unsigned kind:{1U,2U})for(const unsigned mode:{0U,1U,2U,3U,4U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);joinAnyCalls=joinAnyMode=0;joinAnyReason=0;requestAccepted=false;
  const auto before=g_sgLatestSleepEntryFileTime.load();const auto spent=g_sgAutomaticSleepBudget.requests();
  joinAnyTime=mode==1?g_sgTask.retryEntryFileTime:mode==2?joinNew506Prior:mode==3?nowFile+100000000ULL:0;
  if(mode==4)joinAnyMode=1;
  if(mode)joinRetryResultHook=joinAnyEntryPublish;
  dispatch();
  check(requestCount==1&&sgSleepRetryActive()&&timerDue&&g_sgAutomaticSleepBudget.requests()==spent+1,"return entry: absent/same/old/future/missing timestamp suppressed legal rejected-request retry");
  if(mode==3||mode==4)check(g_sgLatestSleepEntryFileTime.load()==before,"return entry: invalid timestamp published new veto");
  check(joinAnyCalls==(mode?1U:0U)&&!joinRetryResultHook,"return entry: positive control callback selection");
  joinAfterCallHook=joinRouteResultHook=joinRetryResultHook=nullptr;requestAccepted=true;
 }
}


void joinCleanupEntryBoundaries(){
 json observations=json::array();
 for(const unsigned kind:{0U,1U,2U})for(const unsigned stage:{0U,1U,2U,3U,4U})for(const int reason:{0,1,32}){
  if((stage==2&&kind!=2)||(stage==3&&kind!=1))continue;
  const bool exhausted=stage!=0;
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);joinAnyCalls=joinAnyMode=0;joinAnyTime=0;joinAnyReason=reason;
  if(exhausted){g_sgTask.retryAttempt=SG_MAX_ENTRY_RETRIES-1;while(g_sgAutomaticSleepBudget.requests()<SG_MAX_ENTRY_RETRIES-1)check(g_sgAutomaticSleepBudget.consume(),"cleanup entry: prepare original final budget slot");}
  const auto gen=generation;const auto resumes=resumeCount;const bool paused=frozen;const auto cutoff=g_sgTask.retryEntryFileTime;
  requestAccepted=false;keepInput=stage==4;
  joinCleanupFactEvent=stage==0?"internal-sleep-request-cleared":stage==1?"sleep-retry-finished":stage==2?"unexpected-wake-cleared":stage==3?"sleep-timeout-stopped":"sleep-retry-exhausted-keep-writer";
  joinCleanupFactSource=stage==0?"sleep-retry-request-rejected":stage==2?"sleep-retry-exhausted":"";
  joinCleanupFactFired=false;joinCleanupFactHook=joinAnyEntryPublish;
  dispatch();
  const auto phase=static_cast<unsigned>(g_powerLifecycle.load());const auto closed=g_sgClosedSleepIntentFileTime.load();
  sgDispatchSameModeRetry();if(timerDue)dispatch();
  observations.push_back({{"kind",kind},{"stage",stage},{"reason",reason},{"calls",requestCount},{"active",sgSleepRetryActive()},{"timer",timerDue},
    {"phase",phase},{"resumes",resumeCount-resumes},{"pausedBefore",paused},{"pausedAfter",frozen},{"generationSame",generation==gen},{"fired",joinCleanupFactFired},
    {"callbacks",joinAnyCalls},{"closed",closed},{"newEntry",g_sgLatestSleepEntryFileTime.load()},{"cutoffBefore",cutoff}});
  joinCleanupFactHook=nullptr;requestAccepted=true;keepInput=false;
 }
 std::cout<<"CLEANUP_ENTRY_MATRIX "<<observations.dump()<<'\n';
 for(const auto& row:observations){
  check(row.at("fired")==true&&row.at("callbacks")==1,"cleanup entry: selected journal callback was not consumed exactly once");
  check(row.at("calls")==1&&row.at("active")==false&&row.at("timer")==0,"cleanup entry: late callback rebased and resent original repair");
  check(row.at("phase")!=static_cast<unsigned>(PowerLifecycle::Ready)&&row.at("phase")!=static_cast<unsigned>(PowerLifecycle::Resuming)&&row.at("resumes")==0&&row.at("pausedBefore")==row.at("pausedAfter"),
    "cleanup entry: late callback allowed exhausted frame to restore resources");
  check(row.at("closed")<row.at("newEntry"),"cleanup entry: old exhaustion retired the new Windows entry");
  check(row.at("generationSame")==true,"cleanup entry: cleanup changed original generation");
 }
 // No new evidence still permits original recovery or the remaining retry.
 for(const unsigned kind:{0U,1U,2U})for(const bool exhausted:{false,true}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);requestAccepted=false;keepInput=false;joinCleanupFactHook=nullptr;
  if(exhausted){g_sgTask.retryAttempt=SG_MAX_ENTRY_RETRIES-1;while(g_sgAutomaticSleepBudget.requests()<SG_MAX_ENTRY_RETRIES-1)check(g_sgAutomaticSleepBudget.consume(),"cleanup control: last original slot");}
  const auto gen=generation;const auto origin=g_sgLastPowerButtonSleepIntentFileTime.load();const auto spent=g_sgAutomaticSleepBudget.requests();
  dispatch();
  check(requestCount==1&&generation==gen&&g_sgAutomaticSleepBudget.requests()==spent+1,"cleanup control: ordinary failure changed budget or owner");
  if(exhausted)check(!sgSleepRetryActive()&&!timerDue&&g_powerLifecycle.load()==PowerLifecycle::Resuming&&g_sgClosedSleepIntentFileTime.load()>=origin,
                    "cleanup control: unopposed exhaustion lost existing recovery");
  else check(sgSleepRetryActive()&&timerDue,"cleanup control: unopposed rejection lost remaining retry");
  requestAccepted=true;
 }
 // Accepted internal506 can legitimately be followed by an observed failure.
 for(const unsigned kind:{0U,1U,2U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);joinAnyCalls=joinAnyMode=0;joinAnyTime=0;joinAnyReason=0;requestAccepted=true;
  joinAfterCallHook=joinAnyEntryPublish;dispatch();const auto ownEntry=g_sgLatestSleepEntryFileTime.load();
  sgObserveUnattributedSleepRetryFailure("fixture-accepted-entry-failed");sgDispatchSameModeRetry();
  check(requestCount==1&&sgSleepRetryActive()&&!timerDue&&g_sgLatestSleepEntryFileTime.load()==ownEntry,
    "cleanup control: unbound failure replaced an accepted attempt or its entry");
 }
}

static unsigned joinCleanupSignalMode=0;
static ULONGLONG joinCleanupSignalTime=0;
static void joinCleanupSignal(){
 at(nowTick+1);joinCleanupSignalTime=nowFile;
 if(joinCleanupSignalMode==0){++generation;return;}
 if(joinCleanupSignalMode==1){sgSleepTimeoutRecordSystemSuccess(nowFile);return;}
 if(joinCleanupSignalMode==4){g_sgKernelCycles.recordUnclassifiedClassicResume({nowFile,generation});return;}
 if(joinCleanupSignalMode==2){
  joinKernelXml=timeoutXml(507,1,nowFile,false);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));return;
 }
 suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
}
void joinCleanupSignalBoundaries(){
 json rows=json::array();
 for(const unsigned mode:{0U,1U,2U,3U,4U})for(const unsigned kind:{0U,1U,2U})for(const unsigned stage:{0U,1U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);requestAccepted=false;keepInput=false;joinCleanupSignalMode=mode;
  if(stage==1){g_sgTask.retryAttempt=SG_MAX_ENTRY_RETRIES-1;while(g_sgAutomaticSleepBudget.requests()<SG_MAX_ENTRY_RETRIES-1)check(g_sgAutomaticSleepBudget.consume(),"cleanup signal: final original slot");}
  const auto gen=generation;const bool paused=frozen;const auto resumed=resumeCount;
  const auto intent=g_sgLastPowerButtonSleepIntentFileTime.load(),success=sgSleepTimeoutSuccessfulExitTime();
  joinCleanupFactEvent=stage==0?"internal-sleep-request-cleared":"sleep-retry-finished";joinCleanupFactSource=stage==0?"sleep-retry-request-rejected":"";
  joinCleanupFactFired=false;joinCleanupFactHook=joinCleanupSignal;dispatch();sgDispatchSameModeRetry();if(timerDue)dispatch();
  rows.push_back({{"mode",mode},{"kind",kind},{"stage",stage},{"fired",joinCleanupFactFired},{"calls",requestCount},{"phase",static_cast<unsigned>(g_powerLifecycle.load())},{"paused",frozen},{"pausedBefore",paused},{"resumes",resumeCount-resumed},{"active",sgSleepRetryActive()},{"timer",timerDue},{"generation",generation},{"oldGeneration",gen}});
  check(joinCleanupFactFired&&requestCount==1,"cleanup signal: superseded return issued another power request");
  if(mode!=0)check(!sgSleepRetryActive()&&!timerDue,"cleanup signal: callback did not retire old retry");
  if(mode==4)check(g_sgLastPowerButtonSleepIntentFileTime.load()==intent&&sgSleepTimeoutSuccessfulExitTime()==success,
        "unknown classic resume must preserve the original intent and not become success");
  check(g_powerLifecycle.load()!=PowerLifecycle::Ready&&g_powerLifecycle.load()!=PowerLifecycle::Resuming&&frozen==paused&&resumeCount==resumed,
        "cleanup signal: stale exhaustion recovered over newer Native evidence");
  if(mode==2){
   handle507Native(1,joinCleanupSignalTime);drainActualWake();
   check(!frozen&&!sgSleepRetryActive()&&!timerDue&&requestCount==1,"cleanup signal: deferred cancellation blocked confirmed human GUI recovery");
  }
  joinCleanupFactHook=nullptr;requestAccepted=true;
 }
 std::cout<<"CLEANUP_SIGNAL_MATRIX "<<rows.dump()<<'\n';
}


static void joinEntryFailureUnclassifiedExit(){
 for(const int variant:{0,1,2}){
  JoinRepairHooksScope hooks;
  baseCycle(true,false);const auto origin=nowFile;originalEntry(origin);handle506(1,origin);
  const auto priorDue=timerDue,priorRetryDue=g_sgRetryDueTick;
  const auto phase=g_powerLifecycle.load();
  const auto blocked=g_sgWakeClassificationBlockedGeneration.load();
  const auto intent=g_sgLastPowerButtonSleepIntentFileTime.load();
  const auto queued=actualWakeQueue.size();
  check(intent==origin&&!sgSleepRetryActive(),"entry admission control needs a fresh physical origin");
  at(nowTick+1);
  g_sgKernelCycles.recordUnclassifiedClassicResume({variant==1?origin-1:nowFile,variant==2?generation-1:generation});
  sgStartSleepRetry(SgRetryKind::EntryFailure,"unclassified-resume-admission-test");
  if(variant==0){
   check(!sgSleepRetryActive()&&timerDue==priorDue&&g_sgRetryDueTick==priorRetryDue&&
         g_sgWakeClassificationBlockedGeneration.load()==blocked&&g_powerLifecycle.load()==phase&&
         g_sgLastPowerButtonSleepIntentFileTime.load()==intent&&actualWakeQueue.size()==queued&&
         !requestCount&&!g_sgAutomaticSleepBudget.requests(),
         "entry admission must reject unclassified 107 before blocking shared classification");
  }else{
   check(sgSleepRetryActive()&&timerDue&&!requestCount,"older or retired 107 blocked the current entry retry");
   dispatch();check(requestCount==1,"older or retired 107 blocked the eligible entry sender");
  }
 }
 for(const unsigned kind:{0U,1U,2U}){
  JoinRepairHooksScope hooks;
  joinNew506Arm(kind,0);
  const auto intent=g_sgLastPowerButtonSleepIntentFileTime.load();
  const auto phase=g_powerLifecycle.load();
  const auto resumed=resumeCount;
  const auto paused=frozen;
  const auto spent=g_sgAutomaticSleepBudget.requests();
  const auto success=sgSleepTimeoutSuccessfulExitTime();
  at(nowTick+1);
  g_sgKernelCycles.recordUnclassifiedClassicResume({nowFile,generation});
  dispatch();drainActualWake();
  check(!requestCount&&!sgSleepRetryActive()&&!timerDue&&g_sgAutomaticSleepBudget.requests()==spent,
        "unclassified 107 must retire a queued retry before charging another request");
  check(g_sgLastPowerButtonSleepIntentFileTime.load()==intent&&g_powerLifecycle.load()==phase&&
        resumeCount==resumed&&frozen==paused&&sgSleepTimeoutSuccessfulExitTime()==success,
        "unclassified 107 must not recover or close the original intent when canceling queued retry");
 }
 {
  JoinRepairHooksScope hooks;
  joinNew506Arm(0,0);
  const auto spent=g_sgAutomaticSleepBudget.requests();
  sgSleepTimeoutRecordKernel(507,-1,nowFile,generation);
  dispatch();
  check(!requestCount&&!sgSleepRetryActive()&&!timerDue&&g_sgAutomaticSleepBudget.requests()==spent,
        "unknown exit before the timer must cancel without spending a request");
 }
 for(const bool stale:{false,true}){
  JoinRepairHooksScope hooks;
  joinNew506Arm(0,0);
  const auto origin=g_sgLastPowerButtonSleepIntentFileTime.load();
  check(origin!=0,"entry failure missing its original intent");
  joinDispatchHook=stale?+[]{sgSleepTimeoutRecordKernel(507,-1,g_sgLastPowerButtonSleepIntentFileTime.load()-1,generation);}
                       :+[]{sgSleepTimeoutRecordKernel(507,-1,nowFile,generation);};
  dispatch();
  check(!joinDispatchHook&&requestCount==(stale?1u:0u),"entry failure sender did not distinguish old and current unknown exits");
  if(!stale)check(!sgSleepRetryActive()&&!timerDue,"unknown exit left the old retry armed");
 }
 for(const int variant:{0,1,2,3,4}){
  JoinRepairHooksScope hooks;
  joinNew506Arm(0,0);
  const auto origin=g_sgLastPowerButtonSleepIntentFileTime.load();
  check(origin&&generation>1,"classic veto test needs a current and retired generation");
  if(variant==0)g_sgKernelCycles.recordUnclassifiedClassicResume({origin+1,generation});
  else joinDispatchHook=variant==1?+[]{g_sgKernelCycles.recordUnclassifiedClassicResume({nowFile,generation});}:
       variant==2?+[]{g_sgKernelCycles.recordUnclassifiedClassicResume({nowFile,generation-1});}:
       variant==3?+[]{g_sgKernelCycles.recordUnclassifiedClassicResume({g_sgLastPowerButtonSleepIntentFileTime.load()-1,generation});}:
       +[]{g_sgKernelCycles.recordUnclassifiedClassicResume({g_sgLastPowerButtonSleepIntentFileTime.load(),generation});};
  const auto beforeSuccess=sgSleepTimeoutSuccessfulExitTime();
  dispatch();
  check(!joinDispatchHook&&requestCount==(variant<2?0U:1U)&&sgSleepTimeoutSuccessfulExitTime()==beforeSuccess,
        "unclassified 107 must veto the current entry retry without becoming Windows success");
  if(variant<2)check(!sgSleepRetryActive()&&!timerDue,"unclassified 107 left the old entry retry armed");
 }
 passed("entry-failure-unclassified-exit-veto");
}

static unsigned joinPreparationMode=0;
static void joinPreparationPublicInput(){
 const ULONG codes[]={PBT_APMRESUMEAUTOMATIC,PBT_APMRESUMESUSPEND,PBT_APMRESUMECRITICAL,PBT_APMQUERYSUSPENDFAILED,PBT_APMQUERYSTANDBYFAILED,PBT_APMSUSPEND};
 if(joinPreparationMode<3||joinPreparationMode==5)suspendResumeSubscriptionCallback(nullptr,codes[joinPreparationMode],nullptr);
 else if(joinPreparationMode<5)g_sleepPowerDispatch.callback(codes[joinPreparationMode],nowTick,[](const auto&){return true;},nowFile);
 else if(joinPreparationMode==6)++g_sharedPowerPublicationRevision;
 else if(joinPreparationMode==7)++g_sharedPowerSuspendSerial;
 else if(joinPreparationMode==8)++generation;
 else if(joinPreparationMode==9)g_powerLifecycle=PowerLifecycle::Ready;
 else if(joinPreparationMode==11)g_exitRequested=true;
 else if(joinPreparationMode==12)g_sgLastPowerButtonSleepIntentFileTime.store(
  g_sgLastPowerButtonSleepIntentFileTime.load()+10000ULL);
}
void joinPreparationPublicObservation(){
 json rows=json::array();
 for(const unsigned kind:{0U,1U,2U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);requestAccepted=true;
  const auto spent=g_sgAutomaticSleepBudget.requests();const auto seq=g_sleepPowerDispatch.observedSequence();
  joinRetryBeforePreparationHook=[] {
   g_sleepPowerDispatch.callback(PBT_APMQUERYSUSPENDFAILED,nowTick,[](const auto&){return true;},nowFile);
  };
  dispatch();
  check(!joinRetryBeforePreparationHook&&g_sleepPowerDispatch.observedSequence()>seq,
        "preparation: fresh notification arrived before snapshot capture");
  check(!requestCount&&!timerDue&&!sgSleepRetryActive(),"preparation: old retry must not borrow a newer coherent snapshot");
  check(g_sgAutomaticSleepBudget.requests()==spent+1,"preparation: superseded retry retains its original charge");
  rows.push_back({{"kind",kind},{"input","notification-before-capture"},{"requests",requestCount},
                  {"sequenceBefore",seq},{"sequenceAfter",g_sleepPowerDispatch.observedSequence()}});
 }
 for(const unsigned kind:{0U,1U,2U})for(const unsigned mode:{0U,1U,2U,3U,4U,5U,6U,7U,8U,9U,10U,11U,12U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);requestAccepted=true;
  const auto priorIntent=g_sgLastPowerButtonSleepIntentFileTime.load();
  const auto priorResumes=resumeCount;const bool wasFrozen=frozen;
  const auto spent=g_sgAutomaticSleepBudget.requests();const auto oldGeneration=generation;
  joinPreparationMode=mode;joinCleanupFactEvent="internal-sleep-request-armed";
  joinCleanupFactSource.clear();joinCleanupFactFired=false;joinCleanupFactHook=joinPreparationPublicInput;
  dispatch();check(joinCleanupFactFired&&!joinCleanupFactHook,"preparation: original request journal hook was not reached once");
  const bool expectedCall=mode==6||mode==10;
  std::cout<<"PREPARATION_OBSERVATION "<<json({{"kind",kind},{"input",mode},{"calls",requestCount},{"expected",expectedCall?1:0}}).dump()<<std::endl;
  check(requestCount==(expectedCall?1:0),"preparation: source change was recaptured as a fresh sender permit");
  if(mode==12&&kind!=1)check(g_sgLastPowerButtonSleepIntentFileTime.load()==priorIntent+10000ULL &&
    !sgSleepRetryActive()&&!timerDue&&frozen==wasFrozen&&resumeCount==priorResumes&&
    g_sgInternalSleepRequest.kind==SgRetryKind::None,
    "preparation: retire only the obsolete retry, not the replacement intent or held game");
  check(g_sgAutomaticSleepBudget.requests()==spent+1,"preparation: original request charge was refunded or duplicated");
  rows.push_back({{"kind",kind},{"input",mode},{"requests",requestCount},{"spentBefore",spent},{"spentAfter",g_sgAutomaticSleepBudget.requests()},{"generationBefore",oldGeneration},{"generationAfter",generation},{"publicSequence",g_sleepPowerDispatch.observedSequence()},{"phase",static_cast<unsigned>(g_powerLifecycle.load())}});
  joinCleanupFactHook=nullptr;g_exitRequested=false;
 }
 std::cout<<"RETRY_PREPARATION_PUBLIC_MATRIX "<<rows.dump()<<'\n';
 passed("joined-retry-preparation-original-public-observation");
}

static unsigned joinReturnObservationMode=0;
static unsigned joinReturnObservationHooks=0;
static void joinReturnObservationInput(){
 ++joinReturnObservationHooks;
 if(joinReturnObservationMode==0)++g_sharedPowerSuspendSerial;
 else if(joinReturnObservationMode==1)g_powerLifecycle=PowerLifecycle::Ready;
 else if(joinReturnObservationMode==2)g_powerLifecycle=PowerLifecycle::Resuming;
 else if(joinReturnObservationMode==3)suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
 else if(joinReturnObservationMode==4)++g_sharedPowerPublicationRevision;
}
void joinReturnPublicObservation(){
 json rows=json::array();
 {
  JoinRepairHooksScope hooks;joinNew506Arm(1,0);requestAccepted=false;
  const auto origin=sgSleepTimeoutOriginalIntent();
  check(origin!=0,"timeout return: independent original intent remains active");
  g_sgLastPowerButtonSleepIntentFileTime=0;
  joinAfterCallHook=[] {sgSleepTimeoutRecordSystemSuccess(nowFile);};
  dispatch();
  check(requestCount==1&&!joinAfterCallHook&&sgSleepTimeoutSuccessfulExitTime()>=origin,
        "timeout return: original call and later Windows completion were observed");
  check(!sgSleepRetryActive()&&!timerDue&&g_powerLifecycle.load()==PowerLifecycle::Suspending,
        "timeout return: Windows success uses the independent original intent after the generic marker is cleared");
  rows.push_back({{"kind",1},{"input","timeout-origin-after-generic-clear"},{"calls",requestCount},{"active",sgSleepRetryActive()},{"timer",timerDue}});
  requestAccepted=true;
 }
 for(const unsigned kind:{0U,1U,2U})for(const bool entering:{false,true}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);requestAccepted=false;
  const auto resumed=resumeCount;
  const auto priorEntry=g_sgLatestSleepEntryFileTime.load();
  joinCleanupFactEvent="internal-sleep-request-cleared";
  joinCleanupFactSource="sleep-retry-request-rejected";
  joinCleanupFactFired=false;
  if(entering){
   joinAnyCalls=joinAnyMode=0;joinAnyTime=0;joinAnyReason=32;
   joinCleanupFactHook=[] {joinPowerReadHook=joinAnyEntryPublish;};
  }else joinCleanupFactHook=[] {joinPowerReadHook=[] {sgSleepTimeoutRecordSystemSuccess(nowFile);};};
  dispatch();
  check(requestCount==1&&joinCleanupFactFired&&!joinPowerReadHook&&
        (entering ? joinAnyCalls==1&&g_sgLatestSleepEntryFileTime.load()>priorEntry : sgSleepTimeoutSuccessfulExitTime()==nowFile),
        "return observation: Windows evidence arrives inside the final public read");
  check(!sgSleepRetryActive()&&!timerDue&&resumeCount==resumed,
        entering ? "return observation: entry during final read must veto stale rearm and recovery" :
        "return observation: completion during final read must veto stale rearm and recovery");
  rows.push_back({{"kind",kind},{"input",entering?"entry-inside-final-read":"completion-inside-final-read"},{"calls",requestCount},{"active",sgSleepRetryActive()},{"timer",timerDue}});
  requestAccepted=true;
 }
 for(const unsigned kind:{0U,1U,2U})for(const unsigned stage:{0U,1U,2U,3U,4U,5U})for(const unsigned mode:{0U,1U,2U,3U,4U,5U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);requestAccepted=false;keepInput=stage==5;
  if(stage>=4){g_sgTask.retryAttempt=SG_MAX_ENTRY_RETRIES-1;while(g_sgAutomaticSleepBudget.requests()<SG_MAX_ENTRY_RETRIES-1)check(g_sgAutomaticSleepBudget.consume(),"return observation: original final request slot");}
  const auto spent=g_sgAutomaticSleepBudget.requests();const auto gen=generation;const auto resumed=resumeCount;const bool paused=frozen;
  joinReturnObservationMode=mode;joinReturnObservationHooks=0;
  if(stage==0)joinAfterCallHook=joinReturnObservationInput;
  else if(stage==1)joinRouteResultHook=joinReturnObservationInput;
  else if(stage==2)joinRetryResultHook=joinReturnObservationInput;
  else {joinCleanupFactEvent=stage==3?"internal-sleep-request-cleared":stage==4?"sleep-retry-finished":"sleep-retry-exhausted-keep-writer";joinCleanupFactSource=stage==3?"sleep-retry-request-rejected":"";joinCleanupFactFired=false;joinCleanupFactHook=joinReturnObservationInput;}
  dispatch();
  rows.push_back({{"kind",kind},{"stage",stage},{"input",mode},{"calls",requestCount},{"active",sgSleepRetryActive()},{"timer",timerDue},{"phase",static_cast<unsigned>(g_powerLifecycle.load())},{"paused",frozen},{"resumes",resumeCount-resumed}});
  std::cout<<"RETURN_OBSERVATION "<<rows.back().dump()<<std::endl;
  check(joinReturnObservationHooks==1,"return observation: original return boundary did not run exactly once");
  check(requestCount==1&&generation==gen&&g_sgAutomaticSleepBudget.requests()==spent+1,"return observation: original failed API charge changed");
  if(mode<4){
   check(!sgSleepRetryActive()&&!timerDue,"return observation: revoked public observation rearmed the old sleep request");
   check(frozen==paused&&resumeCount==resumed,"return observation: obsolete failed-return frame recovered the game");
   const auto expected=mode==1?PowerLifecycle::Ready:mode==2?PowerLifecycle::Resuming:PowerLifecycle::Suspending;
   check(g_powerLifecycle.load()==expected,"return observation: obsolete frame overwrote the newer public phase");
   sgDispatchSameModeRetry();check(requestCount==1,"return observation: stale timer replayed a revoked return");
  }else if(stage>=4){
   check(!sgSleepRetryActive()&&!timerDue&&g_powerLifecycle.load()==PowerLifecycle::Resuming,"return observation: unchanged/diagnostic publication blocked original exhausted recovery");
   sgDispatchSameModeRetry();check(requestCount==1,"return observation: exhausted positive control replayed an API");
  }else{
   check(sgSleepRetryActive()&&timerDue,"return observation: unchanged/diagnostic publication blocked legitimate fallback retry");
   requestAccepted=true;dispatch();check(requestCount==2&&g_sgAutomaticSleepBudget.requests()==spent+2,"return observation: legitimate retry lost its original budget");
  }
  joinAfterCallHook=joinRouteResultHook=joinRetryResultHook=joinCleanupFactHook=nullptr;requestAccepted=true;keepInput=false;
 }
 std::cout<<"RETURN_PUBLIC_OBSERVATION_MATRIX "<<rows.dump()<<'\n';
 passed("joined-failed-return-retains-public-observation");
}

static unsigned joinAdvanceMode=0,joinAdvanceHooks=0;
static void joinAdvanceInput(){
 ++joinAdvanceHooks;
 if(joinAdvanceMode==0)joinNew506Publish();
 else if(joinAdvanceMode==1){joinAnyMode=0;joinAnyReason=0;joinAnyTime=0;joinAnyEntryPublish();}
 else if(joinAdvanceMode==2)++g_sharedPowerSuspendSerial;
 else if(joinAdvanceMode==3)g_powerLifecycle=PowerLifecycle::Ready;
 else if(joinAdvanceMode==4)++g_sharedPowerPublicationRevision;
 else if(joinAdvanceMode==6){joinCleanupSignalMode=2;joinCleanupSignal();}
 else if(joinAdvanceMode==7)suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
 else if(joinAdvanceMode==9){at(nowTick+1);g_sgKernelCycles.recordUnclassifiedClassicResume({nowFile,generation});}
}
static void joinUnattributedRetryIngress(){
  for(const unsigned arm:{0U,1U,2U}){
   JoinRepairHooksScope hooks;
   if(arm==2)joinAdmissionPrepare(true,0);
   else joinNew506Arm(arm==0?0:1,0);
   if(arm==2)joinAdmissionStart(true);
   requestAccepted=true;
   dispatch();
   check(requestCount==1&&sgSleepRetryActive()&&!timerDue,"first sleep call did not return accepted-pending");
   const auto generationBefore=generation;const auto priorBudget=g_sgAutomaticSleepBudget.requests();
   const auto priorKind=static_cast<int>(g_sgTask.retryKind);
   const auto beforeCount=requestCount;
   const auto marker=g_sgInternalSleepRequest.dispatchFileTime;
   const bool beforeFrozen=frozen;
   auto windowBefore=g_sgSleepTimeoutWindow;
   const auto beforeResume=resumeCount;
   std::uint64_t receiptSequence=0;
   if(arm==0){
    at(nowTick+91);joinKernelXml=timeoutXml(507,7,nowFile,false);
    sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
    check(g_sgLastKernel507EventFileTime==nowFile,"actual Kernel callback did not receive the original 507");
    handle507Native(7,nowFile);
   }
   else if(arm==1){
    at(nowTick+91);
    ymcc::sleeppower::Dispatch::Receipt ingress;
    g_sleepPowerDispatch.callback(PBT_APMQUERYSUSPENDFAILED,nowTick,[&](const auto& r){ingress=r;return true;},nowFile);
    const auto forwarded=g_sleepPowerDispatch.forwarded(ingress.sequence,PBT_APMQUERYSUSPENDFAILED,nowTick);
    check(bool(forwarded)&&!sgIgnorePowerReturnBeforeCurrentIntent(forwarded),"actual public chronology check rejected the delayed event");
    receiptSequence=forwarded.sequence;
    check(timeoutQueryFailureActiveBranch(),"original query-failed arm not reached");
    g_sleepPowerDispatch.complete(forwarded,nowTick);
   }
   else {
    const auto origin=g_sgLastPowerButtonSleepIntentFileTime.load();
    check(origin!=0,"timer control requires original user anchor");
    g_sgRetrySleepTimeout=true;
    g_sgSleepTimeoutWindow={};
    sgSleepTimeoutArm(1,origin);
    check(g_sgSleepTimeoutWindow.waiting,"original timeout did not arm");
    windowBefore=g_sgSleepTimeoutWindow;
    const auto due=(origin-epoch)/10000ULL+240000;
    if(nowTick<due){at(due-1);sgSleepTimeoutTick();check(requestCount==1&&!timerDue,"retry before the original 240 second deadline");}
    at((std::max)(nowTick,static_cast<ULONGLONG>(due)));sgSleepTimeoutTick();
   }
   const auto armed=timerDue;
   if(armed)dispatch();
   check(!armed&&requestCount==beforeCount&&g_sgAutomaticSleepBudget.requests()==priorBudget&&
      static_cast<int>(g_sgTask.retryKind)==priorKind,"unattributed observation changed existing request or budget");
   check(g_sgInternalSleepRequest.dispatchFileTime==marker&&g_sgSleepTimeoutWindow.origin==windowBefore.origin&&
       g_sgSleepTimeoutWindow.requested==windowBefore.requested&&g_sgSleepTimeoutWindow.waiting==windowBefore.waiting,
     "unattributed observation consumed the active request marker or original timeout window");
   check(std::any_of(facts.begin(),facts.end(),[](const auto& fact){
      return fact.first=="sleep-retry-failure-attribution"&&fact.second.at("attribution")=="unknown"&&
          fact.second.at("retryAuthorized")==false;
   }),"consumer did not explicitly report the unknown attribution");
   at(nowTick+1);resumeAutomatic();drainActualWake();
   check(sgSleepRetryActive()&&frozen==beforeFrozen&&resumeCount==beforeResume&&requestCount==beforeCount,
      "unattributed observation or automatic wake released or retried the accepted attempt");
   at(nowTick+1);const auto manual=nowFile;
   joinKernelXml=timeoutXml(507,1,manual,false);
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
   handle507Native(1,manual);drainActualWake();
   handle507Native(1,manual);drainActualWake();
   check(!frozen&&resumeCount==beforeResume+static_cast<int>(beforeFrozen)&&!sgSleepRetryActive()&&!timerDue&&requestCount==beforeCount,
      "original button wake failed to restore the exact lease once without another sleep call");
   auto calls=json::array();
   for(const auto& [name,body]:facts)if(name=="sleep-request-route-result"){
    for(const auto& attempt:body.at("attempts")){
     const auto& api=attempt.at("apiCall");
     if(!api.is_null())calls.push_back({{"serial",api.at("callSerial")},{"accepted",api.at("accepted")},{"generation",api.at("generation")}});
    }
   }
   std::cout<<"ATTRIBUTION_ROW "<<json{{"arm",arm},{"generationBefore",generationBefore},{"generationAfter",generation},
    {"priorKind",priorKind},{"afterKind",static_cast<int>(g_sgTask.retryKind)},{"beforeCalls",beforeCount},
    {"afterCalls",requestCount},{"priorBudget",priorBudget},{"afterBudget",g_sgAutomaticSleepBudget.requests()},
    {"armed",armed},{"receiptSequence",receiptSequence},{"requestIdentitySupplied",false},{"calls",calls}}.dump()<<std::endl;
  }
}
void joinRetryAdvanceObservation(bool exhausted=false){
 if(!exhausted)joinUnattributedRetryIngress();
 json rows=json::array();
 for(const unsigned kind:{1U,2U,0U})for(const unsigned stage:(exhausted?std::vector<unsigned>{0U}:std::vector<unsigned>{0U,1U}))for(const unsigned mode:{0U,1U,2U,3U,4U,5U,6U,7U,8U,9U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);requestAccepted=true;
  if(exhausted){g_sgTask.retryAttempt=SG_MAX_ENTRY_RETRIES-1;while(g_sgAutomaticSleepBudget.requests()<SG_MAX_ENTRY_RETRIES-1)check(g_sgAutomaticSleepBudget.consume(),"advance: original final attempt slot");}
  dispatch();
  check(requestCount==1&&sgSleepRetryActive()&&!timerDue,"advance: did not reach one original accepted request");
  if(mode==8){resumeAutomatic();drainActualWake();check(sgSleepRetryActive(),"advance: prior automatic duplicate lost original request");}
  const auto gen=generation;const auto spent=g_sgAutomaticSleepBudget.requests();const auto resumed=resumeCount;const bool paused=frozen;
  const auto acceptedAt=g_sgInternalSleepRequest.dispatchFileTime;
  const auto intent=g_sgLastPowerButtonSleepIntentFileTime.load();
  if(stage==1)check(timeoutQueryFailureActiveBranch(),"advance: repeated unknown query missed its branch");
  joinAdvanceMode=mode;joinAdvanceHooks=0;joinCleanupFactEvent="sleep-retry-failure-attribution";joinCleanupFactSource="retry-query-rejected";joinCleanupFactFired=false;joinCleanupFactHook=joinAdvanceInput;
  check(timeoutQueryFailureActiveBranch(),"advance: original active query-failure arm was not reached");
  const bool requeued=timerDue!=0;
  if(timerDue)dispatch();
  rows.push_back({{"kind",kind},{"stage",stage},{"input",mode},{"calls",requestCount},{"requeued",requeued},{"active",sgSleepRetryActive()},{"timer",timerDue},{"spentBefore",spent},{"spentAfter",g_sgAutomaticSleepBudget.requests()},{"phase",static_cast<unsigned>(g_powerLifecycle.load())},{"resumes",resumeCount-resumed}});
  std::cout<<"RETRY_ADVANCE_OBSERVATION "<<rows.back().dump()<<std::endl;
  check(joinAdvanceHooks==1&&joinCleanupFactFired,"advance: selected original journal did not run once");
  const bool valid=mode==4||mode==5||mode==8;
  if(valid){
   check(!requeued&&requestCount==1&&sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==spent&&frozen==paused&&resumeCount==resumed,
       "advance: unknown query replaced or retired a current accepted request");
  }else{
   check(!requeued&&requestCount==1&&!sgSleepRetryActive()&&!timerDue,"advance: obsolete query-failure frame rebased and resent after new evidence");
   check(g_sgAutomaticSleepBudget.requests()==spent&&generation==gen,"advance: revoked frame spent/refunded original request budget or changed owner");
   check(frozen==paused&&resumeCount==resumed,"advance: revoked query-failure frame recovered game before current Native evidence");
   check(g_powerLifecycle.load()==(mode==3?PowerLifecycle::Ready:PowerLifecycle::Suspending),"advance: obsolete frame overwrote current public phase");
   if(mode==9)check(acceptedAt&&g_sgInternalSleepRequest.dispatchFileTime==acceptedAt&&
       g_sgLastPowerButtonSleepIntentFileTime.load()==intent,
       "advance: unclassified 107 erased accepted request evidence or original button intent");
   sgDispatchSameModeRetry();check(requestCount==1,"advance: stale timer revived revoked continuation");
   if(mode==9){
    const auto savedHibernateIngress=g_sgOriginalHibernateIngress;
    g_sgOriginalHibernateIngress={};
    at(nowTick+1);const auto manual=nowFile;
    joinKernelXml=timeoutXml(507,1,manual,false);
    sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
    check(g_sgOriginalPowerButtonWakeFileTime.load()==manual,"advance: current button wake did not reach the original callback");
    handle507Native(1,manual);drainActualWake();
    handle507Native(1,manual);drainActualWake();
    g_sgOriginalHibernateIngress=savedHibernateIngress;
    check(!frozen&&resumeCount==resumed+static_cast<int>(paused)&&!sgSleepRetryActive()&&!timerDue&&
          requestCount==1&&g_sgAutomaticSleepBudget.requests()==0,
          "advance: button wake after unknown 107 did not recover the exact lease once without another request");
   }
  }
  joinCleanupFactHook=nullptr;
 }
 std::cout<<(exhausted?"RETRY_ADVANCE_EXHAUSTION_MATRIX ":"RETRY_ADVANCE_MATRIX ")<<rows.dump()<<'\n';passed(exhausted?"joined-original-query-failure-advance-exhaustion":"joined-original-query-failure-advance-observation");
}

static unsigned joinScheduledFacts(){return static_cast<unsigned>(std::count_if(facts.begin(),facts.end(),[](const auto& fact){return fact.first=="sleep-retry-scheduled";}));}
void joinDuplicateQueryDeadline(){
 json rows=json::array();
 for(const unsigned kind:{1U,2U,0U})for(const unsigned sent:{1U,2U})for(const unsigned edge:{1U,0U,2U,3U,4U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);requestAccepted=false;dispatch();if(sent==2)dispatch();requestAccepted=true;
  check(requestCount==static_cast<int>(sent)&&sgSleepRetryActive()&&timerDue>nowTick,"duplicate query: exact rejection did not schedule its original deadline");
  check(timeoutQueryFailureActiveBranch(),"duplicate query: unknown query did not reach active branch");
  const auto due=timerDue,entry=g_sgTask.retryEntryFileTime,trigger=g_sgSleepTriggerTick,gen=generation;
  const auto attempts=g_sgTask.retryAttempt;const auto spent=g_sgAutomaticSleepBudget.requests();const auto scheduled=joinScheduledFacts();const auto resumed=resumeCount;const bool paused=frozen;
  const auto duplicateTick=edge==0?nowTick:edge==1?nowTick+1:edge==2?due-1:edge==3?due:due+1;at(duplicateTick);
  check(timeoutQueryFailureActiveBranch(),"duplicate query: repeated original failure arm missing");
  rows.push_back({{"kind",kind},{"sent",sent},{"edge",edge},{"originalDue",due},{"duplicateTick",duplicateTick},{"dueAfter",timerDue},{"entryBefore",entry},{"entryAfter",g_sgTask.retryEntryFileTime},{"scheduledBefore",scheduled},{"scheduledAfter",joinScheduledFacts()},{"calls",requestCount}});
  std::cout<<"DUPLICATE_QUERY_OBSERVATION "<<rows.back().dump()<<std::endl;
  check(timerDue==due&&g_sgRetryDueTick==due,"duplicate query: repeated failure moved original retry deadline");
  check(g_sgTask.retryEntryFileTime==entry&&g_sgTask.retryAttempt==attempts&&g_sgSleepTriggerTick==trigger,"duplicate query: repeated failure rebased original attempt");
  check(joinScheduledFacts()==scheduled&&g_sgAutomaticSleepBudget.requests()==spent&&requestCount==static_cast<int>(sent),"duplicate query: repeated failure rescheduled, dispatched or changed request account");
  check(generation==gen&&resumeCount==resumed&&frozen==paused,"duplicate query: repeated failure changed owner or recovered game");
  at((std::max)(nowTick,due));
  const bool originalQuickExpired=kind==0&&g_entryFailureExpanded&&g_entryFailureQuickDeadline&&nowFile>g_entryFailureQuickDeadline;
  sgDispatchSameModeRetry();
  check(requestCount==static_cast<int>(sent)+(originalQuickExpired?0:1),"duplicate query: original timer did not retain original expiry/send semantics");
  check(g_sgAutomaticSleepBudget.requests()==spent+(originalQuickExpired?0:1),"duplicate query: original timer spent/refunded outside original account");
  sgDispatchSameModeRetry();check(requestCount==static_cast<int>(sent)+(originalQuickExpired?0:1),"duplicate query: queued duplicate timer replayed accepted request");
  rows.back()["originalQuickExpired"]=originalQuickExpired;rows.back()["callsAfterOriginalTimer"]=requestCount;rows.back()["spentAfterOriginalTimer"]=g_sgAutomaticSleepBudget.requests();
 }
 for(const unsigned kind:{1U,2U,0U})for(const unsigned input:{0U,1U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);requestAccepted=false;dispatch();requestAccepted=true;timeoutQueryFailureActiveBranch();
  const auto spent=g_sgAutomaticSleepBudget.requests();const auto resumed=resumeCount;const bool paused=frozen;
  if(input==0)suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
  else{joinCleanupSignalMode=2;joinCleanupSignal();}
  check(timeoutQueryFailureActiveBranch(),"duplicate query: cancellation control did not reach original arm");
  check(!sgSleepRetryActive()&&!timerDue&&requestCount==1&&g_sgAutomaticSleepBudget.requests()==spent,"duplicate query: already queued guard masked public/manual cancellation");
  check(frozen==paused&&resumeCount==resumed,"duplicate query: cancellation control recovered ahead of current Native boundary");
  rows.push_back({{"kind",kind},{"cancellationInput",input},{"calls",requestCount},{"active",sgSleepRetryActive()},{"timer",timerDue}});
 }
 std::cout<<"DUPLICATE_QUERY_MATRIX "<<rows.dump()<<'\n';passed("joined-duplicate-query-keeps-original-deadline");
}

static unsigned joinTimerInputMode=0,joinTimerInputs=0;
static void joinTimerInput(){
 ++joinTimerInputs;
 if(joinTimerInputMode==2||joinTimerInputMode==6||joinTimerInputMode==9)joinNew506Publish();
 else if(joinTimerInputMode==3||joinTimerInputMode==8)++g_sharedPowerSuspendSerial;
 else if(joinTimerInputMode==4)suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
 else if(joinTimerInputMode==5){joinCleanupSignalMode=2;joinCleanupSignal();}
 else if(joinTimerInputMode==7)suspendResumeSubscriptionCallback(nullptr,PBT_APMRESUMEAUTOMATIC,nullptr);
 else if(joinTimerInputMode==10)++generation;
 else if(joinTimerInputMode==11)g_exitRequested=true;
}
static unsigned joinTimerFailureFacts(){return static_cast<unsigned>(std::count_if(facts.begin(),facts.end(),[](const auto& row){return row.first=="sleep-retry-timer-failed";}));}
static void joinJournalOnlyTerminal506(){
 bool timerSafe=true,recoverySafe=true;
 for(const unsigned kind:{0U,1U,2U})for(const unsigned stage:{0U,1U,2U,3U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);
  const auto cutoff=g_sgTask.retryEntryFileTime;
  const auto published=g_sgLatestSleepEntryFileTime.load();
  const auto gen=generation;const auto seq=g_sleepPowerDispatch.observedSequence();
  const auto phase=g_powerLifecycle.load();const auto closed=g_sgClosedSleepIntentFileTime.load();
  const auto queued=actualWakeQueue.size();const auto resumed=resumeCount;const bool paused=frozen;
  const auto spent=g_sgAutomaticSleepBudget.requests();const auto requests=requestCount;
  at((std::max)(nowTick,timerDue)+1);const auto stamp=nowFile;
  check(stamp>cutoff,"terminal journal 506: original cutoff did not precede the successor");
  static unsigned received;received=0;
  static const auto successor=[]{++received;sgSleepTimeoutRecordKernel(506,1,nowFile,currentPowerGeneration());};
  joinTimerCalls=joinTimerFailures=0;joinTimerFail=stage==2;joinCleanupFactFired=false;
  joinCleanupFactEvent=stage==2?"sleep-retry-timer-failed":"sleep-retry-finished";joinCleanupFactSource.clear();
  if(stage==0)successor();
  else if(stage==1)joinTimerApiHook=successor;
  else joinCleanupFactHook=successor;
  bool armed=false;
  if(stage==3){g_sgTask.retryAttempt=SG_MAX_ENTRY_RETRIES;sgScheduleNextSleepRetry("terminal-journal-successor");}
  else armed=sgArmSleepRetryTimer(1,"terminal-journal-successor");
  std::cout<<"JOURNAL_506_TERMINAL "<<json{{"kind",kind},{"stage",stage},{"armed",armed},{"timerCalls",joinTimerCalls},
    {"wakeQueueDelta",actualWakeQueue.size()-queued},{"active",sgSleepRetryActive()}}.dump()<<std::endl;
  check(received==1&&g_sgLatestSleepEntryFileTime.load()==published&&g_sgKernelCycles.latest().entry.at==stamp&&
    generation==gen&&g_sleepPowerDispatch.observedSequence()==seq,"terminal journal 506: injection escaped the journal-only boundary");
  timerSafe &= !armed&&!sgSleepRetryActive()&&!timerDue&&joinTimerCalls==(stage==1||stage==2?1U:0U);
  recoverySafe &= g_powerLifecycle.load()==phase&&g_sgClosedSleepIntentFileTime.load()==closed&&actualWakeQueue.size()==queued&&frozen==paused&&resumeCount==resumed;
  sgDispatchSameModeRetry();check(requestCount==requests&&g_sgAutomaticSleepBudget.requests()==spent,
    "terminal journal 506: old timer spent the successor budget or dispatched a system request");
  joinCleanupFactHook=joinTimerApiHook=nullptr;joinTimerFail=false;
 }
 check(timerSafe,"terminal journal 506: stale timer was armed or remained active");
 check(recoverySafe,"terminal journal 506: stale recovery reopened the successor or returned its lease");
 passed("journal-only-506-cancels-old-timer-and-exhaustion");
}

void joinRetryTimerFailure(){
 json rows=json::array();
 const auto one=[&](unsigned kind,unsigned stage,unsigned input){
  JoinRepairHooksScope hooks;joinTimerFail=false;joinTimerApiHook=joinTimerFinishHook=nullptr;joinCleanupFactHook=nullptr;requestAccepted=true;
  ULONGLONG origin=0;
  if(stage==0){
   if(kind==0){origin=joinRepairSettle(true,false,true,true);const auto start=(origin-epoch)/10000ULL;at(start+4414);sgObserveEntryFailureDisplay(1,"timer-failure-late-entry");at(start+5415);}
   else origin=joinAdmissionPrepare(kind==2,0);
  }else if(stage==4){
   baseCycle(true,false);origin=nowFile;originalEntry(origin);handle506(1,origin);sgStartSleepRetry(SgRetryKind::EntryFailure,"timer-pause-readiness");
   check(sgSleepRetryActive()&&timerDue,"timer failure: original fresh entry did not schedule");g_sgPauseWorkCompletedGeneration=0;
  }else{
   joinNew506Arm(kind,0);if(stage==1)dispatch();
  }
  if(stage==3){at(timerDue-1);fakeKillTimer(g_hwnd,SG_RETRY_TIMER_ID);}
  if(stage==4){at(timerDue);fakeKillTimer(g_hwnd,SG_RETRY_TIMER_ID);}
  const auto calls=requestCount;const auto spent=g_sgAutomaticSleepBudget.requests();const auto resumed=resumeCount;const bool paused=frozen;const auto queued=actualWakeQueue.size();const auto scheduled=joinScheduledFacts();const auto failed=joinTimerFailureFacts();
  joinNew506Prior=g_sgLatestUserSleepEntryFileTime.load();joinNew506Stamp=0;joinNew506Callbacks=0;
  joinTimerInputMode=input;joinTimerInputs=0;joinTimerCalls=joinTimerFailures=0;joinTimerFail=input!=1;joinCleanupFactFired=false;
  if(input==6||input==7){joinCleanupFactEvent="sleep-retry-timer-failed";joinCleanupFactSource.clear();joinCleanupFactHook=joinTimerInput;}
  else if(input==8||input==9)joinTimerFinishHook=joinTimerInput;
  else if(input>=2)joinTimerApiHook=joinTimerInput;
  if(stage==0){if(kind==0)joinLateEntryDeliver507(origin);else joinAdmissionStart(kind==2);}
  else if(stage==1){
   check(timeoutQueryFailureActiveBranch(),"timer failure: original query-failure branch missing");
   check(joinTimerCalls==0&&requestCount==calls&&g_sgAutomaticSleepBudget.requests()==spent&&sgSleepRetryActive()&&!timerDue&&frozen==paused&&resumeCount==resumed,
      "timer failure: an unbound query started a timer or released the accepted attempt");
   joinTimerApiHook=joinTimerFinishHook=joinCleanupFactHook=nullptr;joinTimerFail=false;
   return;
  }else if(stage==2){requestAccepted=false;dispatch();requestAccepted=true;}
  else sgDispatchSameModeRetry();
  rows.push_back({{"kind",kind},{"stage",stage},{"input",input},{"timerCalls",joinTimerCalls},{"timerFailures",joinTimerFailures},{"active",sgSleepRetryActive()},{"timer",timerDue},{"due",g_sgRetryDueTick},{"requests",requestCount},{"budget",g_sgAutomaticSleepBudget.requests()},{"phase",static_cast<unsigned>(g_powerLifecycle.load())},{"phaseAtTimer",joinTimerPhase},{"wakeQueueBefore",queued},{"wakeQueueAfter",actualWakeQueue.size()},{"pausedBefore",paused},{"pausedAfter",frozen}});
  std::cout<<"RETRY_TIMER_OBSERVATION "<<rows.back().dump()<<std::endl;
  check(joinTimerCalls==1&&joinTimerFailures==(input==1?0U:1U),"timer failure: selected original API boundary was not called once");
  check(requestCount==calls+(stage==2?1:0)&&g_sgAutomaticSleepBudget.requests()==spent+(stage==2?1:0),"timer failure: timer arm dispatched or refunded system sleep");
  if(input==1){
   check(sgSleepRetryActive()&&timerDue,"timer failure: normal SetTimer success lost original retry");
   if(stage==4)g_sgPauseWorkCompletedGeneration=generation;
   dispatch();check(requestCount==calls+(stage==2?2:1),"timer failure: normal success lost original next send");
  }else{
   check(!sgSleepRetryActive()&&!timerDue&&!g_sgRetryDueTick,"timer failure: active retry stranded without an actual timer");
   check(joinTimerFailureFacts()==failed+1&&joinScheduledFacts()==scheduled,"timer failure: failed arm was reported as scheduled or lost its mandatory failure fact");
   if(input==0){
    check(g_powerLifecycle.load()==PowerLifecycle::Resuming,"timer failure: current failed attempt did not use existing recovery");
    drainActualWake();check(!frozen&&resumeCount==resumed+(paused?1:0),"timer failure: existing exact lease was not returned once");
   }else{
    check(joinTimerInputs==1,"timer failure: selected original callback/yield boundary was not reached once");
    check(actualWakeQueue.size()==queued&&frozen==paused&&resumeCount==resumed,"timer failure: revoked timer frame recovered over newer Native evidence");
    check(static_cast<unsigned>(g_powerLifecycle.load())==joinTimerPhase,"timer failure: revoked timer frame overwrote current public phase");
   }
   sgDispatchSameModeRetry();check(requestCount==calls+(stage==2?1:0),"timer failure: already queued WM_TIMER revived failed work");
  }
  joinTimerApiHook=joinTimerFinishHook=joinCleanupFactHook=nullptr;joinTimerFail=false;g_exitRequested=false;
 };
 for(const unsigned kind:{1U,2U,0U})for(const unsigned stage:{0U,1U,2U,3U})for(const unsigned input:{0U,1U,2U,3U,4U,5U,6U,7U})one(kind,stage,input);
 for(const unsigned input:{0U,1U,2U,3U,4U,5U,6U,7U})one(0,4,input);
 for(const unsigned input:{8U,9U,10U,11U})one(1,0,input);
 for(const unsigned kind:{0U,1U,2U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);
  const auto queued=actualWakeQueue.size();const auto phase=g_powerLifecycle.load();const auto calls=requestCount;
  at(nowTick+1);sgSleepTimeoutRecordSystemSuccess(nowFile);
  const auto beforeTimerCalls=joinTimerCalls;
  const bool armed=sgArmSleepRetryTimer(1,"completed-before-timer-test");
  std::cout<<"TIMER_COMPLETED_BEFORE_ARM "<<json({{"kind",kind},{"armed",armed},
   {"timerCalls",joinTimerCalls-beforeTimerCalls},{"queued",actualWakeQueue.size()-queued}}).dump()<<std::endl;
  check(!armed&&!sgSleepRetryActive()&&!timerDue&&requestCount==calls&&joinTimerCalls==beforeTimerCalls&&
    actualWakeQueue.size()==queued&&g_powerLifecycle.load()==phase,
    "timer completion: completed Windows sleep was absorbed as the timer baseline");
 }
 for(const unsigned kind:{0U,1U,2U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);
  const auto queued=actualWakeQueue.size();const auto phase=g_powerLifecycle.load();const auto calls=requestCount;
  const auto closed=g_sgClosedSleepIntentFileTime.load();
  g_sgTask.retryAttempt=SG_MAX_ENTRY_RETRIES;
  at(nowTick+1);sgSleepTimeoutRecordSystemSuccess(nowFile);
  sgScheduleNextSleepRetry("request-rejected");
  std::cout<<"CLEANUP_COMPLETED_BEFORE_ENTRY "<<json({{"kind",kind},{"queued",actualWakeQueue.size()-queued},
    {"timer",timerDue},{"closedOldIntent",g_sgClosedSleepIntentFileTime.load()!=closed}}).dump()<<std::endl;
  check(!sgSleepRetryActive()&&!timerDue&&requestCount==calls&&actualWakeQueue.size()==queued&&
    g_powerLifecycle.load()==phase&&g_sgClosedSleepIntentFileTime.load()==closed,
    "cleanup completion: completed Windows sleep was absorbed as the cleanup baseline");
 }
 for(const unsigned kind:{0U,1U,2U})for(const bool exhausted:{false,true}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);
  const auto cutoff=g_sgTask.retryEntryFileTime;const auto queued=actualWakeQueue.size();
  const auto calls=requestCount;const auto phase=g_powerLifecycle.load();
  g_sgTask.retryAttempt=exhausted?SG_MAX_ENTRY_RETRIES:1;
  joinAnyCalls=joinAnyMode=0;joinAnyTime=0;joinAnyReason=32;
  joinAnyEntryPublish();
  sgScheduleNextSleepRetry("request-rejected");
  std::cout<<"REARM_ENTRY_BOUNDARY "<<json({{"kind",kind},{"cutoff",cutoff},{"exhausted",exhausted},
    {"newEntry",g_sgLatestSleepEntryFileTime.load()},{"timer",timerDue},{"queued",actualWakeQueue.size()-queued}}).dump()<<std::endl;
  check(joinAnyCalls==1&&g_sgLatestSleepEntryFileTime.load()>cutoff,"retry rearm: successor input missing");
  check(!sgSleepRetryActive()&&!timerDue&&requestCount==calls&&actualWakeQueue.size()==queued&&
    g_powerLifecycle.load()==phase,exhausted?"retry exhaustion: rejected request borrowed the successor entry":
      "retry rearm: rejected request borrowed the successor entry");
 }
 for(const unsigned kind:{0U,1U,2U}){
  JoinRepairHooksScope hooks;joinNew506Arm(kind,0);
  const auto phase=g_powerLifecycle.load();const auto queued=actualWakeQueue.size();
  const auto calls=requestCount;const bool paused=frozen;
  joinAnyCalls=joinAnyMode=0;joinAnyTime=0;joinAnyReason=32;
  joinPowerReadHook=joinAnyEntryPublish;
  sgFinishSleepRetryFailure("cleanup-power-read-test");
  std::cout<<"CLEANUP_POWER_READ "<<json({{"kind",kind},{"callbacks",joinAnyCalls},
    {"queued",actualWakeQueue.size()-queued},{"phase",static_cast<unsigned>(g_powerLifecycle.load())}}).dump()<<std::endl;
  check(joinAnyCalls==1&&!joinPowerReadHook,"cleanup power read: original boundary was not injected");
  check(!sgSleepRetryActive()&&!timerDue&&requestCount==calls&&frozen==paused&&
        actualWakeQueue.size()==queued&&g_powerLifecycle.load()==phase,
        "cleanup power read: old recovery borrowed the new Windows entry");
 }
 for(const bool exhausted:{false,true}){
  JoinRepairHooksScope hooks;joinNew506Arm(1,0);
  check(g_sgTask.retryKind==SgRetryKind::SleepTimeout,"timeout terminal: wrong retry kind");
  const auto origin=sgSleepTimeoutOriginalIntent();
  check(origin&&g_sgLastPowerButtonSleepIntentFileTime.load()==origin,"timeout terminal: missing original intent");
  g_sgLastPowerButtonSleepIntentFileTime=0;
  const auto queued=actualWakeQueue.size();const auto phase=g_powerLifecycle.load();const bool paused=frozen;
  const auto calls=requestCount;joinCleanupFactFired=false;joinCleanupSignalMode=2;
  if(exhausted){
   g_sgTask.retryAttempt=SG_MAX_ENTRY_RETRIES-1;
   while(g_sgAutomaticSleepBudget.requests()<SG_MAX_ENTRY_RETRIES-1)
    check(g_sgAutomaticSleepBudget.consume(),"timeout terminal: prepare last budget slot");
   joinCleanupFactEvent="sleep-retry-finished";joinCleanupFactSource.clear();joinCleanupFactHook=joinCleanupSignal;
   requestAccepted=false;dispatch();requestAccepted=true;
  }else{
   joinTimerApiHook=joinCleanupSignal;joinTimerFail=true;
   fakeKillTimer(g_hwnd,SG_RETRY_TIMER_ID);
   (void)sgArmSleepRetryTimer(1,"timeout-terminal-test");
  }
  std::cout<<"TIMEOUT_TERMINAL_BUTTON "<<json({{"exhausted",exhausted},{"wake",g_sgOriginalPowerButtonWakeFileTime.load()},
    {"queued",actualWakeQueue.size()},{"phase",static_cast<unsigned>(g_powerLifecycle.load())}}).dump()<<std::endl;
  check(g_sgOriginalPowerButtonWakeFileTime.load()>origin,"timeout terminal: physical wake input not published");
  check(!sgSleepRetryActive()&&!timerDue&&actualWakeQueue.size()==queued&&frozen==paused&&
     g_powerLifecycle.load()==(exhausted?PowerLifecycle::Suspending:phase),
     "timeout terminal: cleared ordinary marker hid a confirmed physical wake");
  sgDispatchSameModeRetry();
  check(requestCount==calls+(exhausted?1:0),"timeout terminal: retired request reached the sender again");
  joinTimerApiHook=joinCleanupFactHook=nullptr;joinTimerFail=false;
 }
 for(const unsigned fault:{0U,1U,2U,3U,4U}){
  JoinRepairHooksScope hooks;joinNew506Arm(2,0);requestAccepted=false;keepInput=fault==2;
  const auto resumes=resumeCount;const auto queued=actualWakeQueue.size();const bool paused=frozen;
  const auto spent=g_sgAutomaticSleepBudget.requests();const auto calls=requestCount;
  if(fault==0)joinTimerFail=true;
  else{
   g_sgTask.retryAttempt=SG_MAX_ENTRY_RETRIES-1;
   while(g_sgAutomaticSleepBudget.requests()<SG_MAX_ENTRY_RETRIES-1)check(g_sgAutomaticSleepBudget.consume(),"terminal journal: prepare last budget slot");
  }
  const auto beforeSend=g_sgAutomaticSleepBudget.requests();
  joinCleanupFactEvent=fault==0?"sleep-retry-timer-failed":fault==2?"sleep-retry-exhausted-keep-writer":"sleep-retry-finished";
  joinCleanupFactSource.clear();joinCleanupFactFired=false;
  const auto fail=[](){throw std::runtime_error("terminal journal port refused");};
  if(fault==3)joinResumeIpcHook=fail;
  else if(fault==4)joinCleanupFactHook=[](){joinNew506Publish();throw std::runtime_error("terminal journal port refused after new Windows entry");};
  else joinCleanupFactHook=fail;
  bool escaped=false;try{dispatch();}catch(const std::runtime_error&){escaped=true;}
  const bool observed=fault==3?!joinResumeIpcHook:joinCleanupFactFired;
  joinResumeIpcHook=joinCleanupFactHook=nullptr;joinTimerFail=false;requestAccepted=true;keepInput=false;
  check(observed&&!escaped,"terminal journal: observer failure interrupts the original recovery");
  check(requestCount==calls+1&&g_sgAutomaticSleepBudget.requests()==beforeSend+1&&beforeSend>=spent,
     "terminal journal: failure did not add, refund or skip an original request");
  check(!sgSleepRetryActive()&&!timerDue&&!g_sgRetryDueTick&&g_sgInternalSleepRequest.kind==SgRetryKind::None,
     "terminal journal: no active retry, timer or request marker remains");
  if(fault==4){
   check(joinNew506Callbacks==1&&g_powerLifecycle.load()!=PowerLifecycle::Resuming&&actualWakeQueue.size()==queued&&frozen==paused,
      "terminal journal: newer Windows entry vetoes all old recovery");
  }else{
   check(g_powerLifecycle.load()==PowerLifecycle::Resuming&&actualWakeQueue.size()==queued+1,
      "terminal journal: current failed attempt queues original recovery once");
   drainActualWake();check(!frozen&&resumeCount==resumes+(paused?1:0),"terminal journal: existing lease was returned exactly once");
  }
  sgDispatchSameModeRetry();check(requestCount==calls+1,"terminal journal: stale timer cannot replay retired retry");
 }
 std::cout<<"RETRY_TIMER_MATRIX "<<rows.dump()<<'\n';passed("joined-original-retry-timer-failure-owned-terminal");
}



void joinField074830NewBoundaryVeto(){
 baseCycle(true,false);const auto original=nowFile,start=nowTick;
 originalEntry(original);handle506(1,original);const auto due=timeoutTimerDue,old=generation;
 at(start+1117);resumeAutomatic();resumeInteractive();drainActualWake();
 at(start+1332);suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
 const auto pending=g_sleepPowerDispatch.pendingReplay();check(bool(pending),"new-boundary control has no real receipt");
 const auto claim=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,nowTick);check(bool(claim),"new-boundary control has no claimed receipt");
 handleSuspendAdmission(PBT_APMSUSPEND,&claim);g_sleepPowerDispatch.complete(claim,nowTick);
 check(generation>old&&frozen&&!requestCount,"new-boundary control did not retire the old native generation");
 at(due);sgSleepTimeoutTick();if(timerDue)dispatch();
 check(!requestCount&&!g_sgAutomaticSleepBudget.requests(),
       "unclassified new Suspend borrowed old physical506 and sent old timeout across a retired generation");
 passed("field074830-new-suspend-without-continuation-rejects-old-timeout");
}

void joinField074830ReentryTimeout(){
 for(const int classic:{0,1,2}){
 baseCycle(true,false);joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
 const auto originalGeneration=generation,originalObserved=nowFile,start=nowTick;
 const auto original=originalObserved-485435ULL;
 originalEntry(original);handle506(1,original);
 const auto originalDue=timeoutTimerDue;
 check(originalDue&&g_sgSleepTimeoutGeneration==generation,"field074830: original physical506 did not arm its independent window");
 // 506:53.9138436, PBT:53.9623915; old507:55.0747674;
 // next506:55.0766043, Resume PBT:55.0791288, nextSuspend PBT:55.2946458.
 at(start+1117);resumeAutomatic();resumeInteractive();drainActualWake();
 check(classificationTimerDue&&!sgSleepRetryActive()&&generation==originalGeneration,
       "field074830: first resume did not retain the original classification");
 if(classic){
  joinKernelXml=timeoutXml(107,0,classic==1?nowFile:original-1);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(g_sgKernelCycles.unclassifiedClassicResumeAfter(original,originalGeneration)==(classic==1),
        "field074830: untyped classic event did not respect the original generation and time");
 }
 at(start+1332);suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
 const auto pending=g_sleepPowerDispatch.pendingReplay();check(bool(pending),"field074830: new Suspend receipt missing");
 const auto claim=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,nowTick);
 check(bool(claim),"field074830: original receipt cannot be claimed");
 handleSuspendAdmission(PBT_APMSUSPEND,&claim);g_sleepPowerDispatch.complete(claim,nowTick);
 check(generation>originalGeneration&&!g_sleepPowerDispatch.pendingSuspend()&&frozen&&!requestCount,
       "field074830: new admitted Suspend did not own a distinct current generation and retained lease");
 const auto successorGeneration=generation;
 const auto oldExit=original+11609238ULL,nextEntry=original+11627607ULL;
 at(start+2052);
 // Original callback publishes source high-water before the GUI consumes its
 // posts; journal row order is not the atomic publication order.
 joinKernelXml=timeoutXml(507,16777220,oldExit,false);
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 joinKernelXml=timeoutXml(506,16777220,nextEntry,false);
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 handle507Native(16777220,oldExit);handle506(16777220,nextEntry);drainActualWake();
 check(!sgSleepRetryActive(),"field074830: delayed non-button506 source should match field entryFailure=false, not schedule a quick retry");
 std::cout<<"FIELD074830_STATE "<<json{{"originalGeneration",originalGeneration},{"successorGeneration",successorGeneration},
  {"originalIntent100ns",original},{"old507100ns",oldExit},{"next506100ns",nextEntry},
  {"windowActive",g_sgSleepTimeoutWindow.active()},{"timeoutGeneration",g_sgSleepTimeoutGeneration},
  {"timeoutTimerDue",timeoutTimerDue},{"originalDue",originalDue},{"timeoutCurrent",sgSleepTimeoutCurrent()},
  {"actionRequests",requestCount},{"facts",facts}}.dump()<<"\n";
 at(originalDue);sgSleepTimeoutTick();
 if(timerDue)dispatch();
 check(requestCount==(classic==1?0U:1U)&&g_sgAutomaticSleepBudget.requests()==requestCount,
       "field074830: reentry ignored the original classic veto or lost a valid original deadline");
 check(frozen&&resumeCount==0,"field074830: untyped classic event changed the game lease");
 }
 passed("field074830-original-timeout-after-automatic-reentry");
}


void joinField074830OwnerMatrix(){
 json results=json::array();
 for(const std::string kind: {"duplicate","manual913","new-human","success","off","exit","unrelated-entry"}){
  baseCycle(true,false);joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
  const auto originalGeneration=generation,originalObserved=nowFile,start=nowTick;
  const auto original=originalObserved-485435ULL;
  originalEntry(original);handle506(1,original);const auto due=timeoutTimerDue;
  check(due&&g_sgSleepTimeoutGeneration==generation,"owner: original window missing");
  at(start+1117);resumeAutomatic();resumeInteractive();drainActualWake();
  at(start+1332);suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
  const auto pending=g_sleepPowerDispatch.pendingReplay();check(bool(pending),"owner: no original receipt");
  const auto claim=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,nowTick);check(bool(claim),"owner: receipt not claimed");
  handleSuspendAdmission(PBT_APMSUSPEND,&claim);g_sleepPowerDispatch.complete(claim,nowTick);
  const auto successor=generation;check(successor==originalGeneration+1&&frozen,"owner: missing retained exact lease");
  const auto oldExit=original+11609238ULL;
  const auto nextEntry=kind=="unrelated-entry"?claim.fileTime100ns+10000ULL:original+11627607ULL;
  at(start+2052);
  joinKernelXml=timeoutXml(507,16777220,oldExit,false);sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  joinKernelXml=timeoutXml(506,16777220,nextEntry,false);sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  handle507Native(16777220,oldExit);handle506(16777220,nextEntry);drainActualWake();
  if(kind=="unrelated-entry"){
   at(due);sgSleepTimeoutTick();if(timerDue)dispatch();
   check(!requestCount&&!g_sgAutomaticSleepBudget.requests(),"owner: unrelated post-receipt entry granted original intent");
  }else{
   check(sgSleepTimeoutCurrent()&&g_sgSleepTimeoutGeneration==successor&&g_sgSleepTimeoutWindow.origin==original&&timeoutTimerDue==due,
         "owner: typed adoption changed original origin/deadline or lost current relation");
   if(kind!="duplicate")check(g_sgAutomaticSleepBudget.consume()&&g_sgAutomaticSleepBudget.consume(),"owner: original two charges missing");
   if(kind=="manual913"||kind=="new-human"){
    at(kind=="manual913"?start+913183:due);
    joinKernelXml=timeoutXml(kind=="manual913"?507:506,1,nowFile,false);
    sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
   }else{at(due);if(kind=="success")sgSleepTimeoutRecordSystemSuccess(nowFile);if(kind=="off")g_sgRetrySleepTimeout=false;if(kind=="exit")g_exitRequested=true;}
   const auto queries=timeoutSourceQueries;sgSleepTimeoutTick();if(timerDue)dispatch();
   if(kind=="duplicate"){
    check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"owner: continued original did not issue once");
    sgSleepTimeoutTick();if(timerDue)dispatch();
    check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"owner: duplicate timer replayed original action");
   }else check(!requestCount&&g_sgAutomaticSleepBudget.requests()==2&&frozen&&resumeCount==0&&timeoutSourceQueries==queries,
              "owner: callback/final veto changed original action account, query or exact lease");
  }
  results.push_back(kind);
 }
 std::cout<<"OWNER074830_MATRIX "<<results.dump()<<"\n";
 passed("field074830-owner-adoption-and-seven-boundary-parameters");
}


void joinField074830OwnerInterval(bool fresh){
 baseCycle(true,false);joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
 const auto originalObserved=nowFile,start=nowTick,originalGeneration=generation;
 const auto original=originalObserved-485435ULL;
 originalEntry(original);handle506(1,original);const auto due=timeoutTimerDue;
 const auto admit=[&](){
  suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
  const auto pending=g_sleepPowerDispatch.pendingReplay();check(bool(pending),"interval: receipt missing");
  const auto claim=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,nowTick);check(bool(claim),"interval: receipt not claimed");
  handleSuspendAdmission(PBT_APMSUSPEND,&claim);g_sleepPowerDispatch.complete(claim,nowTick);
 };
 const auto publish=[&](ULONGLONG exit,ULONGLONG entry){
  joinKernelXml=timeoutXml(507,16777220,exit,false);sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  joinKernelXml=timeoutXml(506,16777220,entry,false);sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  handle507Native(16777220,exit);handle506(16777220,entry);drainActualWake();
 };
 at(start+1117);resumeAutomatic();resumeInteractive();drainActualWake();
 at(start+1332);admit();const auto firstExit=original+11609238ULL,firstEntry=original+11627607ULL;
 at(start+2052);publish(firstExit,firstEntry);
 check(generation==originalGeneration+1&&sgSleepTimeoutCurrent()&&frozen,"interval: initial relation did not adopt original");
 at(start+2700);resumeAutomatic();resumeInteractive();drainActualWake();
 at(start+2800);admit();check(generation==originalGeneration+2&&frozen&&!requestCount,"interval: subsequent actual boundary missing");
 at(start+3500);publish(fresh?original+21000000ULL:firstExit,fresh?original+22000000ULL:firstEntry);
 at(due);sgSleepTimeoutTick();if(timerDue)dispatch();
 if(fresh)check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"interval: fresh successor interval lost original deadline");
 else check(!requestCount&&!g_sgAutomaticSleepBudget.requests(),"interval: reused old506/507 evidence authorized a second new Suspend");
 passed(fresh?"field074830-fresh-second-interval-retains-original-deadline":"field074830-replayed-old-interval-cannot-adopt-another-boundary");
}


void joinOwnerPublicationOverlap(bool vetoes){
 const std::vector<std::string> kinds=vetoes?std::vector<std::string>{"manual","success","off","exit","new-human","new-pbt"}:std::vector<std::string>{"continue"};
 json observed=json::array();
 for(const auto& kind:kinds){
  baseCycle(true,false);joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
  const auto originalObserved=nowFile,start=nowTick,oldGeneration=generation;
  const auto original=originalObserved-485435ULL,oldExit=original+11609238ULL,nextEntry=original+11627607ULL;
  originalEntry(original);handle506(1,original);const auto due=timeoutTimerDue;
  if(vetoes)check(g_sgAutomaticSleepBudget.consume()&&g_sgAutomaticSleepBudget.consume(),"publication: original action account missing");
  at(start+1117);resumeAutomatic();resumeInteractive();drainActualWake();
  at(start+1332);suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
  const auto receipt=g_sleepPowerDispatch.pendingReplay();check(bool(receipt),"publication: no original Suspend receipt");
  const auto claim=g_sleepPowerDispatch.forwarded(receipt.sequence,receipt.type,nowTick);check(bool(claim),"publication: receipt was not claimed");
  handleSuspendAdmission(PBT_APMSUSPEND,&claim);g_sleepPowerDispatch.complete(claim,nowTick);
  check(generation==oldGeneration+1&&frozen&&!requestCount,"publication: second original boundary not admitted");
  at(start+2052);joinKernelXml=timeoutXml(507,16777220,oldExit,false);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  bool interleaved=false;
  joinKernelAfterTimeoutRecord=[&](){
   interleaved=true;
   check(g_sgLatestSleepEntryFileTime.load()!=nextEntry,"publication: source high-water already advanced before the intended seam");
   if(kind=="manual"||kind=="new-human"){
    joinKernelXml=timeoutXml(kind=="manual"?507:506,1,nowFile,false);
    sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
   }
   if(kind=="success")sgSleepTimeoutRecordSystemSuccess(nowFile);
   if(kind=="off")g_sgRetrySleepTimeout=false;
   if(kind=="exit")g_exitRequested=true;
   if(kind=="new-pbt")suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
   handle507Native(16777220,oldExit);drainActualWake();
   if(!vetoes)check(g_sgSleepTimeoutWindow.active()&&g_sgSleepTimeoutWindow.origin==original&&
                    !requestCount&&g_sgAutomaticSleepBudget.requests()==0,
                    "publication: old507 GUI retired pending original between coherent record and source high-water");
  };
  joinKernelXml=timeoutXml(506,16777220,nextEntry,false);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(interleaved&&!joinKernelAfterTimeoutRecord,"publication: real callback interleave not consumed once");
  handle506(16777220,nextEntry);drainActualWake();
  at(due);const auto queries=timeoutSourceQueries;sgSleepTimeoutTick();if(timerDue)dispatch();
  if(!vetoes)check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"publication: source completion did not continue original deadline once");
  else check(!requestCount&&g_sgAutomaticSleepBudget.requests()==2&&timeoutSourceQueries==queries,
             "publication: pending observation crossed a callback/final veto or refunded original actions");
  observed.push_back(kind);
 }
 std::cout<<"OWNER_PUBLICATION_PARAMETERS "<<observed.dump()<<"\n";
 passed(vetoes?"owner-pending-observation-six-vetoes-before-source-publication":"owner-old507-between-record-and-source-publication-keeps-original");
}


void joinOwnerOverduePublication(bool entryUnconsumed,const char* veto=nullptr,bool report=true){
 baseCycle(true,false);joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
 const auto originalObserved=nowFile,start=nowTick;
 const auto original=originalObserved-485435ULL,oldExit=original+11609238ULL,nextEntry=original+11627607ULL;
 originalEntry(original);handle506(1,original);const auto due=timeoutTimerDue;
 if(veto)check(g_sgAutomaticSleepBudget.consume()&&g_sgAutomaticSleepBudget.consume(),"publication-overdue: original two charges missing");
 at(start+1117);resumeAutomatic();resumeInteractive();drainActualWake();
 at(start+1332);suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
 const auto receipt=g_sleepPowerDispatch.pendingReplay();check(bool(receipt),"publication-overdue: missing receipt");
 const auto claim=g_sleepPowerDispatch.forwarded(receipt.sequence,receipt.type,nowTick);check(bool(claim),"publication-overdue: unclaimed receipt");
 handleSuspendAdmission(PBT_APMSUSPEND,&claim);g_sleepPowerDispatch.complete(claim,nowTick);
 check(!sgSleepRetryActive()&&!timerDue,"previous interval: successor already owned retry before old507 GUI");
 at(start+2052);joinKernelXml=timeoutXml(507,16777220,oldExit,false);
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 bool interleaved=false;
 joinKernelAfterTimeoutRecord=[&](){
  interleaved=true;check(g_sgLatestSleepEntryFileTime.load()!=nextEntry,"publication-overdue: intended source seam missed");
  handle507Native(16777220,oldExit);drainActualWake();
  check(!sgSleepRetryActive()&&!timerDue,"previous interval: old507 started successor EntryFailure retry before source publication");
  check(g_sgSleepTimeoutWindow.active(),"publication-overdue: GUI retired pending original before timer");
  at(due);sgSleepTimeoutTick();
  check(g_sgSleepTimeoutWindow.waiting&&g_sgSleepTimeoutWindow.origin==original&&!requestCount&&
        g_sgAutomaticSleepBudget.requests()==(veto?2U:0U)&&!timeoutTimerDue,
        "publication-overdue: original timer retired an in-progress known source publication");
 };
 joinKernelXml=timeoutXml(506,16777220,nextEntry,false);
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 check(interleaved&&joinDeferredPrefixSupported,"publication-overdue: actual original WndProc prefix unavailable");
 // The existing ordinary WndProc ingress runs even when the specific entry
 // GUI message remains unconsumed. No new post, timer owner or poller is used.

 if(veto){
  const std::string kind=veto;const auto queries=timeoutSourceQueries;
  if(kind=="manual"||kind=="new-human"){
   joinKernelXml=timeoutXml(kind=="manual"?507:506,1,nowFile,false);
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  }
  if(kind=="success")sgSleepTimeoutRecordSystemSuccess(nowFile);
  if(kind=="off")g_sgRetrySleepTimeout=false;
  if(kind=="exit")g_exitRequested=true;
  if(kind=="new-pbt")suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
  joinActualDeferredWndProcPrefix();sgSleepTimeoutTick();if(timerDue)dispatch();
  check(!requestCount&&g_sgAutomaticSleepBudget.requests()==2&&!g_sgSleepTimeoutWindow.active()&&
        !timeoutTimerDue&&timeoutSourceQueries==queries&&frozen&&resumeCount==0,
        "publication-overdue: deferred owner crossed veto, refunded charges, queried or returned exact lease");
  if(report)passed("owner-overdue-one-deferred-veto");
  return;
 }
 joinActualDeferredWndProcPrefix();
 if(!entryUnconsumed){handle506(16777220,nextEntry);drainActualWake();}
 check(g_sgSleepTimeoutWindow.origin==original&&timeoutTimerDue&&timeoutTimerDue<=due+1&&
       !requestCount&&!g_sgAutomaticSleepBudget.requests(),"publication-overdue: original owner did not restore one due timer without action");
 at(timeoutTimerDue);sgSleepTimeoutTick();if(timerDue)dispatch();
 check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"publication-overdue: restored original deadline did not send once");
 joinActualDeferredWndProcPrefix();sgSleepTimeoutTick();if(timerDue)dispatch();
 check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1&&!timeoutTimerDue,
       "publication-overdue: ordinary prefix replayed timer or refunded action");
 passed(entryUnconsumed?"owner-overdue-source-publication-ordinary-prefix-without-entry-handler":"owner-overdue-source-publication-restores-original-timer-once");
}


void joinOwnerOverdueVetoes(){
 json parameters=json::array();
 for(const char* kind:{"manual","success","off","exit","new-human","new-pbt"}){
  joinOwnerOverduePublication(true,kind,false);parameters.push_back(kind);
 }
 std::cout<<"OWNER_OVERDUE_VETO_PARAMETERS "<<parameters.dump()<<"\n";
 passed("owner-overdue-deferred-publication-six-vetoes");
}


static void joinUnexpectedWakeMissingReason(){
 for(const char* source:{"pbt-resume-automatic","pbt-resume-suspend"}){
  joinAdmissionPrepare(true,0);
  g_sgNonUserWakeObserved=false;
  g_sgLastKernel507EventFileTime=0;
  const bool admitted=sgObserveNonUserWake(source);
  if(timerDue)dispatch();
  check(!admitted&&!g_sgNonUserWakeObserved&&!sgSleepRetryActive()&&!requestCount&&
        !g_sgAutomaticSleepBudget.requests(),"bare resume broadcast authorized an unexpected-wake request");
 }
 for(const int reason:{-1,28}){
  joinAdmissionPrepare(true,0);
  g_sgNonUserWakeObserved=false;
  const auto exit=nowFile;
  g_sgLastKernel507Reason=reason;
  g_sgLastKernel507EventFileTime=exit;
  handle507Native(reason,exit);
  if(timerDue)dispatch();
  if(reason<0){
   check(!g_sgNonUserWakeObserved&&!sgSleepRetryActive()&&!requestCount&&
         !g_sgAutomaticSleepBudget.requests(),"missing 507 reason armed or sent an unexpected-wake request");
  }else{
   check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,
         "a confirmed charger wake lost its original retry path");
  }
 }
 passed("missing-507-reason-cannot-authorize-resleep");
}

static void joinUnclassifiedWakePublication(){
 joinAdmissionPrepare(true);
 auto& facts=ymcc::sleeppower::nativeWakeFacts;
 facts.resetLocked();
 g_sgLastLiveKernelExit=0;g_sgLastRecoveredKernelExit=0;
 const auto baseline=facts.snapshot().revision;
 const auto generation=currentPowerGeneration();
 const auto deliver=[](int reason){
  joinKernelXml=timeoutXml(507,reason,nowFile);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 };
 deliver(-1);
 check(facts.snapshot().revision==baseline,"unclassified 507 became a public completion");
 check(sgUnclassifiedKernelExitSupersedes(nowFile,nowFile),"unclassified exit lost its original veto evidence");
 at(nowTick+1);deliver(5);
 const auto completion=facts.snapshot().completedResume;
 check(completion.generation==generation&&completion.eventId==507&&completion.eventFileTime==nowFile,
       "classified 507 lost its normal public completion");
 const auto savedHibernateIngress=g_sgOriginalHibernateIngress;
 g_sgOriginalHibernateIngress={};
 for(const unsigned stage:{0U,1U,2U}){
  const auto origin=joinLateEntryAfterClassification();
  const auto stamp=origin+4398478ULL*10ULL;
  at((origin-epoch)/10000ULL+5415);
  const auto classifiedTick=g_sgModernWakeClassifiedTick;
  const auto interrupted=g_entryFailureInterruptedAt;
  const auto publish=[] {g_sgKernelCycles.recordUnclassifiedClassicResume({nowFile,currentPowerGeneration()});};
  if(stage==0)publish();
  else if(stage==1){
   joinCleanupFactEvent="s0-wake-message";joinCleanupFactSource.clear();
   joinCleanupFactFired=false;joinCleanupFactHook=publish;
  }else g_sgKernelCycles.recordUnclassifiedClassicResume({stamp-1,currentPowerGeneration()});
  const auto firstFact=::facts.size();
  joinLateEntryDeliver507(origin);
  bool delivered=false;
  for(auto i=firstFact;i<::facts.size();++i)
   if(::facts[i].first=="s0-wake-message"&&::facts[i].second.at("eventFileTime100ns")==stamp)delivered=true;
  check(stage!=1||joinCleanupFactFired,"unclassified 107 during queued 507 journal was not injected");
  check(delivered==(stage!=0),"queued 507 did not reach its expected delivery stage");
  if(stage==2)check(g_sgLastS0WakeReason==32&&!requestCount,
        "older unclassified 107 blocked delivery of newer original 507");
  else check(!sgSleepRetryActive()&&!timerDue&&!requestCount&&
        g_sgModernWakeClassifiedTick==classifiedTick&&g_entryFailureInterruptedAt==interrupted,
        "superseded 507 changed entry failure or wake classification");
 }
 g_sgOriginalHibernateIngress=savedHibernateIngress;
 passed("unclassified-507-not-published-as-completion");
}

static void joinTimeoutDeadlineButtonAction(){
 for(const auto mode:{SgSleepMode::S4,SgSleepMode::Unknown,SgSleepMode::S3}){
  g_sgOriginalHibernateIngress={}; // The fixture restarts the clock and generation.
  const auto origin=joinAdmissionPrepare(false,0);
  check(g_sgSleepTimeoutWindow.waiting,"deadline action diagnostic did not arm the original timeout");
  suspendConfiguredMode=mode;
  if(mode==SgSleepMode::S3)g_sgLastPowerButtonWakeEventFileTime=nowFile;
  sgSleepTimeoutTick();
  check(!requestCount&&!g_sgAutomaticSleepBudget.requests()&&!g_sgSleepTimeoutWindow.active(),
        "a deadline action veto must stop without dispatch or a budget charge");
  const auto event=std::find_if(facts.begin(),facts.end(),[](const auto& fact){return fact.first=="sleep-timeout-deadline-blocked";});
  check(event!=facts.end()&&event->second.at("originalHumanIntent100ns")==origin&&
        event->second.at("powerActionAuthorized")==false,"deadline action diagnostic lost the original intent or no-action flag");
  const auto& details=event->second;
  const json action=mode==SgSleepMode::S4?json("hibernate"):mode==SgSleepMode::Unknown?json("unknown-or-non-sleep"):json(nullptr);
  check(details.contains("buttonActionAtDeadline")&&details.at("buttonActionAtDeadline")==action,
        "blocked deadline omitted the sampled button action or reported one without a read");
  if(mode==SgSleepMode::S3)check(details.at("hardVeto")=="manual-wake","manual veto reason was replaced by the action diagnostic");
 }
 passed("timeout-deadline-logs-sampled-button-action");
}

static void joinTimeoutFinalButtonPolicy(){
 for(const bool disabled:{false,true}){
  JoinRepairHooksScope hooks;
  joinNew506Arm(1,0);
  if(disabled)joinDispatchHook=[] {
   joinButtonModeReadHook=[] {
    joinButtonModeReadHook=[] {g_sgRetrySleepTimeout=false;};
   };
  };
  dispatch();
  if(disabled)check(!joinButtonModeReadHook&&!g_sgRetrySleepTimeout,
                    "timeout policy: final button read did not observe the injected opt-out");
  check(requestCount==(disabled?0:1),"timeout policy: stale authorization reached the OS call or lost the unchanged request");
 }
 for(const bool phaseChanged:{false,true}){
  JoinRepairHooksScope hooks;
  joinNew506Arm(1,0);
  const auto originalGeneration=currentPowerGeneration();
  const auto originalSequence=g_sleepPowerDispatch.observedSequence();
  joinDispatchHook=[] {
   joinButtonModeReadHook=[] {
    joinButtonModeReadHook=[] {++g_sharedPowerPublicationRevision;};
   };
  };
  if(phaseChanged)joinDispatchHook=[] {
   joinButtonModeReadHook=[] {
    joinButtonModeReadHook=[] {g_powerLifecycle=PowerLifecycle::Suspended;};
   };
  };
  dispatch();
  check(!joinButtonModeReadHook&&currentPowerGeneration()==originalGeneration&&
        g_sleepPowerDispatch.observedSequence()==originalSequence,
        "timeout final observation: missing hook or unexpected generation/sequence change");
  check(requestCount==(phaseChanged?0U:1U),
        "timeout final observation: changed phase reached OS or benign publication stopped the request");
 }
 passed("timeout-final-button-policy-revalidates-opt-out");
}

static void joinTimeoutClassificationExpiry(){
 for(const bool scheduled:{false,true})for(const bool expired:{false,true}){
  g_sgOriginalHibernateIngress={};
  baseCycle(true,false);
  const auto origin=nowFile,start=nowTick,gen=generation;
  originalEntry(origin);handle506(1,origin);
  if(scheduled){
   at(start+240000);sgSleepTimeoutTick();
   check(sgSleepRetryActive()&&g_sgSleepTimeoutWindow.requested&&timerDue,"classification expiry did not schedule original timeout");
  }
  at(start+269998);resumeAutomatic();resumeInteractive();
  check(classificationTimerDue&&sgResumeClassificationHeld(gen),"classification expiry did not hold actual resume classifier");
  at(start+(expired?270000:269999));
  if(scheduled)sgDispatchSameModeRetry();else sgSleepTimeoutTick();
  check(!requestCount&&!g_sgAutomaticSleepBudget.requests(),"classification wait sent or spent a sleep request");
  check(classificationTimerDue&&sgResumeClassificationHeld(gen),"expiring timeout stopped normal resume classification");
  if(expired){
   check(!g_sgSleepTimeoutWindow.active()&&!sgSleepRetryActive()&&!g_sgSleepTimeoutClassificationOrigin,
         "expired timeout was retained by the resume classifier");
  }else{
   check(g_sgSleepTimeoutWindow.active()&&g_sgSleepTimeoutClassificationOrigin==origin,
         "timeout was not deferred while still inside its dispatch window");
  }
  at(classificationTimerDue);sgResumeClassificationTick();drainActualWake();
  check(!requestCount&&!g_sgSleepTimeoutWindow.active()&&!timerDue&&!timeoutTimerDue,
        "classification return revived an expired timeout");
 }
 passed("timeout-classification-cannot-retain-expired-request");
}

static void joinTimeoutClassificationReturnClock(){
 for(const bool scheduled:{false,true})for(const bool rollback:{false,true}){
  g_sgOriginalHibernateIngress={};
  baseCycle(true,false);
  const auto origin=nowFile,start=nowTick,gen=generation;
  originalEntry(origin);handle506(1,origin);
  if(scheduled){
   at(start+240000);sgSleepTimeoutTick();
   check(sgSleepRetryActive()&&g_sgSleepTimeoutWindow.requested&&timerDue,"classification return did not schedule the original timeout");
  }
  at(start+240010);resumeAutomatic();resumeInteractive();
  check(classificationTimerDue&&sgResumeClassificationHeld(gen),"classification return did not hold the actual classifier");
  if(scheduled)sgDispatchSameModeRetry();else sgSleepTimeoutTick();
  check(g_sgSleepTimeoutClassificationOrigin==origin&&!timerDue&&!timeoutTimerDue,"original timeout was not handed off");
  if(rollback)nowFile=origin-1;
  sgSleepTimeoutClassificationComplete(gen);
  check(!requestCount&&!g_sgAutomaticSleepBudget.requests(),"classification return itself sent or spent a request");
  if(rollback){
   check(!g_sgSleepTimeoutWindow.active()&&!sgSleepRetryActive()&&!timerDue&&!timeoutTimerDue,
         "classification return rearmed an original intent after clock rollback");
   const auto stopped=std::find_if(facts.begin(),facts.end(),[](const auto& fact){return fact.first=="sleep-timeout-stopped";});
   check(stopped!=facts.end()&&stopped->second.at("reason")=="classification-return-clock-rollback",
         "classification return did not distinguish clock rollback from an elapsed deadline");
  }else{
   check(g_sgSleepTimeoutWindow.active()&&(scheduled?timerDue:timeoutTimerDue),"unchanged clock lost the original timer on return");
  }
 }
 passed("timeout-classification-return-rejects-clock-rollback");
}

static void joinTimeoutEarlyTimer(){
 for(const bool manual:{false,true}){
  g_sgOriginalHibernateIngress={};
  const auto origin=joinAdmissionPrepare(false,0);
  const auto deadline=timeoutTimerDue;
  check(deadline==nowTick&&g_sgSleepTimeoutWindow.waiting,"early timer test did not arm the original deadline");
  at(deadline-1);
  suspendConfiguredMode=SgSleepMode::Unknown;
  if(manual)g_sgLastPowerButtonWakeEventFileTime=nowFile;
  sgSleepTimeoutTick();
  check(!requestCount&&!g_sgAutomaticSleepBudget.requests(),"early timer sent or spent a sleep request");
  if(manual){
   check(!g_sgSleepTimeoutWindow.active()&&!timeoutTimerDue,"early timer ignored a confirmed manual wake");
   continue;
  }
  check(g_sgSleepTimeoutWindow.waiting&&g_sgSleepTimeoutWindow.origin==origin&&timeoutTimerDue==deadline,
        "early timer retired or moved the original deadline when the button setting was transiently unknown");
  suspendConfiguredMode=SgSleepMode::S3;
  at(deadline);sgSleepTimeoutTick();
  if(timerDue)dispatch();
  check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"original deadline did not send exactly once");
 }
 passed("timeout-early-timer-preserves-original-deadline");
}

static void joinUnexpectedWakeButtonModeBeforeBudget(){
 for(const auto mode:{SgSleepMode::S4,SgSleepMode::Unknown,SgSleepMode::S3}){
  joinAdmissionPrepare(true);
  joinAdmissionStart(true);
  check(sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::UnexpectedWake&&timerDue,
        "button-mode control did not schedule the unexpected-wake retry");
  suspendConfiguredMode=mode;
  dispatch();
  if(mode==SgSleepMode::S3){
   check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
         "unchanged sleep button mode did not use the retained final slot");
  }else{
   check(!requestCount&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==2,
         "unexpected-wake button-mode veto consumed the last slot without calling Windows");
  }
 }
 for(bool current:{false,true}){
  const auto origin=joinAdmissionPrepare(true);
  joinAdmissionStart(true);
  const auto notification=g_sleepPowerDispatch.observedSequence();
  g_sgLastLiveKernelExit=0;g_sgLastRecoveredKernelExit=0;
  const auto stamp=current?nowFile:origin-10000;
  joinKernelXml=timeoutXml(507,1,stamp);
  joinButtonModeReadHook=[]{sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));};
  dispatch();
  check(!joinButtonModeReadHook&&g_sgOriginalPowerButtonWakeFileTime==stamp&&
        g_sleepPowerDispatch.observedSequence()==notification,"manual-wake control did not publish the original 507 without a new notice");
  if(current)check(!requestCount&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==2,
                   "manual 507 during button-mode read charged the old retry");
  else check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
             "manual 507 from before this intent incorrectly vetoed the current retry");
 }
 joinAdmissionPrepare(true);
 joinAdmissionStart(true);
 joinButtonModeReadHook=[]{suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);};
 dispatch();
 check(!joinButtonModeReadHook&&g_sleepPowerDispatch.pendingSuspend(),"button-mode read did not receive a pending Suspend");
 check(!requestCount&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==2,
       "new Suspend during button-mode read was used to send or charge the old retry");
 for(bool valid:{false,true}){
  joinAdmissionPrepare(true);
  joinAdmissionStart(true);
  const auto notification=g_sleepPowerDispatch.observedSequence();
  const auto success=sgSleepTimeoutSuccessfulExitTime();
  g_sgLastLiveKernelExit=0;g_sgLastRecoveredKernelExit=0;
  joinButtonModeReadHook=valid?+[]{
   joinKernelXml=timeoutXml(107,1,nowFile);
   joinKernelXml.insert(joinKernelXml.find("</EventData>"),"<Data Name='TargetState'>5</Data>");
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  }:+[]{
   joinKernelXml=timeoutXml(107,1,nowFile+10000);
   joinKernelXml.insert(joinKernelXml.find("</EventData>"),"<Data Name='TargetState'>5</Data>");
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  };
  dispatch();
  check(!joinButtonModeReadHook&&g_sleepPowerDispatch.observedSequence()==notification&&
        sgSleepTimeoutSuccessfulExitTime()==(valid?nowFile:success),"S4 control did not preserve ingress timestamp and notification identity");
  if(valid)check(!requestCount&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==2,
                 "S4 completion during button-mode read charged the old retry");
  else check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
             "future S4 event incorrectly vetoed the current retry");
 }
 for(bool current:{false,true}){
  const auto origin=joinAdmissionPrepare(true);
  joinAdmissionStart(true);
  const auto notice=g_sleepPowerDispatch.observedSequence();
  g_sgLastLiveKernelExit=0;g_sgLastRecoveredKernelExit=0;
  joinKernelXml=timeoutXml(507,-1,current?nowFile:origin-10000);
  joinButtonModeReadHook=[]{sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));};
  dispatch();
  check(!joinButtonModeReadHook&&g_sleepPowerDispatch.observedSequence()==notice&&
        sgUnclassifiedKernelExitSupersedes(origin,0)==current,"unknown-507 control did not publish the intended original exit");
  if(current)check(!requestCount&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==2,
                   "same-cycle unclassified 507 charged the old retry");
  else check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
             "unclassified 507 before this intent incorrectly vetoed the current retry");
 }
 for(const int reason:{0,1})for(const bool newer:{false,true}){
  joinAdmissionPrepare(true);
  joinAdmissionStart(true);
  const auto cutoff=g_sgTask.retryEntryFileTime;
  const auto notice=g_sleepPowerDispatch.observedSequence();
  const auto stamp=cutoff+(newer?1:0);
  joinKernelXml=timeoutXml(506,reason,stamp);
  joinButtonModeReadHook=[]{sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));};
  dispatch();
  check(!joinButtonModeReadHook&&g_sleepPowerDispatch.observedSequence()==notice&&
        g_sgLatestSleepEntryFileTime.load()==stamp,"506 control did not publish the entry on the callback side alone");
  // A physical 506 at the cutoff is still newer than the original button
  // that authorized this retry. A non-button record exactly at the cutoff
  // does not replace that physical origin or advance the entry watermark.
  if(newer||reason==1)check(!requestCount&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==2,
                 "newer entry or replacement physical origin charged the old retry");
  else check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
             "non-button 506 at the old retry cutoff incorrectly vetoed the current retry");
 }
 for(const ULONGLONG age:{119999ULL,120000ULL}){
  const auto origin=joinAdmissionPrepare(true);
  joinAdmissionStart(true);
  check(sgSleepRetryActive()&&timerDue,"late original exit control did not schedule the provisional retry");
  const auto notice=g_sleepPowerDispatch.observedSequence();
  const auto stamp=origin+age*10000ULL;
  g_sgLastLiveKernelExit=0;g_sgLastRecoveredKernelExit=0;
  joinKernelXml=timeoutXml(507,32,stamp);
  joinButtonModeReadHook=[]{sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));};
  dispatch();
  check(!joinButtonModeReadHook&&g_sgLastKernel507EventFileTime==stamp&&g_sleepPowerDispatch.observedSequence()==notice,
        "late original exit did not reach ingress without a window notification");
  if(age==119999)check(!requestCount&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==2,
                       "late short standby still charged the old retry");
  else check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
             "original exit exactly at the standby threshold lost its authorized retry");
 }
 for(const int tail:{0,1,2,3,4,5,6}){
  const auto origin=joinAdmissionPrepare(true);
  joinAdmissionStart(true);
  check(sgSleepRetryActive()&&timerDue,"out-of-order exit control did not schedule the provisional retry");
  const auto notice=g_sleepPowerDispatch.observedSequence();
  const auto stamp=origin+(tail==6?120000ULL:119999ULL)*10000ULL;
  const auto next=tail==1?stamp-10000:tail==2?stamp:tail==3?0:tail==4?nowFile+1000000000ULL:
                  tail==5?stamp+10000:origin-10000;
  g_sgLastLiveKernelExit=0;g_sgLastRecoveredKernelExit=0;
  joinKernelXml=timeoutXml(507,32,stamp)+"\n"+timeoutXml(507,tail==5?1:7,next);
  joinButtonModeReadHook=[]{
   const auto split=joinKernelXml.find('\n');
   const auto second=joinKernelXml.substr(split+1);
   joinKernelXml.resize(split);
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
   joinKernelXml=second;
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  };
  dispatch();
  check(tail==6?(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3):
        (!requestCount&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==2),
        "out-of-order exit changed retry eligibility or overrode a manual wake");
  check(!joinButtonModeReadHook&&g_sleepPowerDispatch.observedSequence()==notice&&
        g_sgLastKernel507EventFileTime==(tail==5?next:stamp)&&g_sgLastKernel507Reason==(tail==5?1:32),
        "out-of-order exit replaced the latest valid original exit");
 }
 for(const bool rollback:{true,false}){
  const auto origin=joinAdmissionPrepare(true);
  joinAdmissionStart(true);
  check(sgSleepRetryActive()&&timerDue,"exit clock control did not schedule the provisional retry");
  g_sgLastLiveKernelExit=0;g_sgLastRecoveredKernelExit=0;
  const auto notice=g_sleepPowerDispatch.observedSequence();
  joinButtonModeReadHook=rollback?+[]{
   joinKernelXml=timeoutXml(507,32,nowFile);
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
   nowFile-=10000;
  }:+[]{
   joinKernelXml=timeoutXml(507,32,nowFile);
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  };
  dispatch();
  check(!joinButtonModeReadHook&&g_sleepPowerDispatch.observedSequence()==notice&&
        g_sgLastKernel507EventFileTime==nowFile+(rollback?10000:0)&&nowFile-origin>=120000ULL*10000,
        "exit clock control did not roll back across the published exit alone");
  if(rollback)check(!requestCount&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==2,
                    "rollback across original 507 still sent or charged the retry");
  else check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
             "original 507 equal to current time incorrectly vetoed the retry");
 }
 passed("unexpected-wake-button-mode-rechecked-before-budget");
}

static void joinRetryS0OnlyRoute(){
 for(const int scenario:{0,1,2,3}){
  JoinRepairHooksScope hooks;
  const auto origin=joinRepairSettle(false,false,true,true);
  joinRepairSchedule(origin);
  // Preserve admission evidence but change the actual capability/API answers
  // at the sender: both-capable and unsupported, classic only, unknown, both + accepted.
  joinSenderCapsOverride=scenario==3?0:scenario;
  requestAccepted=scenario==3;
  joinSuspendError=ERROR_NOT_SUPPORTED;
  dispatch();
  joinSuspendError=ERROR_ACCESS_DENIED;joinSenderCapsOverride=-1;
  const auto route=std::find_if(facts.rbegin(),facts.rend(),[](const auto& fact){return fact.first=="sleep-request-route-result";});
  check(route!=facts.rend(),"S0 route: real sender was not reached");
  std::cout<<"S0_ROUTE "<<json{{"scenario",scenario},{"calls",requestCount},{"route",route->second}}.dump()<<'\n';
  check(requestCount==(scenario==0||scenario==3 ? 1 : 0),"S0 repair crossed into a second/ordinary Windows sleep call");
  for(const auto& attempt:route->second.at("attempts"))
   check(attempt.at("target")=="modern-standby","S0 repair produced a classic or hibernate route");
  const auto plan=std::find_if(facts.rbegin(),facts.rend(),[](const auto& fact){return fact.first=="sleep-request-route";});
  check(plan!=facts.rend()&&plan->second.at("order")==json::array({"modern-standby"}),"S0 repair diagnostic lists non-S0 targets");
 }
 passed("s0-repair-no-classic-fallback");
}

static void joinFinalSourceSnapshotPowerCutoff(){
 for(const int control:{0,1,2,3}){
  JoinRepairHooksScope hooks;
  const auto origin=joinRepairSettle(false,false,true,true);
  joinRepairSchedule(origin);
  const auto notice=g_sleepPowerDispatch.observedSequence();
  if(control==1){
   joinDispatchHook=[] {
    ymcc::powerSource::joinSourceSnapshotsUntilHook=2;
    ymcc::powerSource::joinFinalSourceSnapshotHook=[] {
     suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
    };
   };
  }else if(control==2)joinDispatchHook=[] {
   ymcc::powerSource::joinSourceSnapshotsUntilHook=2;
   ymcc::powerSource::joinFinalSourceSnapshotHook=[] {
    g_sgKernelCycles.recordUnclassifiedClassicResume({nowFile,generation});
   };
  };
  else if(control==3)joinDispatchHook=[] {
   ymcc::powerSource::joinSourceSnapshotsUntilHook=2;
   ymcc::powerSource::joinFinalSourceSnapshotHook=[] {
    g_sgKernelCycles.recordUnclassifiedClassicResume({nowFile,generation-1});
   };
  };
  dispatch();
  if(control==1){
   check(!ymcc::powerSource::joinFinalSourceSnapshotHook&&g_sleepPowerDispatch.pendingSuspend()&&
         g_sleepPowerDispatch.observedSequence()>notice,"final source cutoff: failed to publish newer coordinator ingress in final source read");
   check(!requestCount,"final source cutoff: old entry repair sent despite newer pending suspend");
  }else if(control==2){
   check(!ymcc::powerSource::joinFinalSourceSnapshotHook&&g_sleepPowerDispatch.observedSequence()==notice&&
         sgUnclassifiedKernelExitSupersedes(origin,origin),"final source cutoff: missing same-cycle unclassified exit");
   check(!requestCount,"final source cutoff: old entry repair sent after unclassified 107");
  }else{
   if(control==3)check(!ymcc::powerSource::joinFinalSourceSnapshotHook,"final source cutoff: old generation injection missed");
   check(requestCount==1,"final source cutoff: unchanged boundary lost original system sleep call");
  }
 }
 passed("final-source-read-revalidates-coordinator-ingress");
}

static void joinEntryFailureButtonModeBeforeBudget(){
 for(const int control:{0,1,2,3,4}){
  g_sgOriginalHibernateIngress={}; // Each control restarts the fixture clock and generation.
  const auto origin=joinRepairSettle(false,false,true,true);
  joinRepairSchedule(origin);
  check(g_sgAutomaticSleepBudget.consume()&&g_sgAutomaticSleepBudget.consume(),"entry failure control missing retained budget");
  g_sgLastLiveKernelExit=0;g_sgLastRecoveredKernelExit=0;
  if(control==2)joinButtonModeReadHook=[]{suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);};
  else if(control!=4){
   const bool entry=control==1||control==3;
   const auto stamp=control==3?origin-10000:nowFile;
   joinKernelXml=timeoutXml(entry?506:507,entry?0:1,stamp);
   joinButtonModeReadHook=[]{sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));};
  }
  dispatch();
  check(!joinButtonModeReadHook,"entry failure did not read applicable button action");
  if(control==0)check(g_sgOriginalPowerButtonWakeFileTime>origin,"entry failure missed original manual wake");
  if(control==1)check(g_sgLatestSleepEntryFileTime>origin,"entry failure missed newer original entry");
  if(control==2)check(g_sleepPowerDispatch.pendingSuspend(),"entry failure missed pending suspend");
  if(control<3)check(!requestCount&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==2,
                     "entry failure spent budget or dispatched after a superseding callback");
  else check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3,
             "unchanged entry failure lost its authorized request");
 }
 passed("entry-failure-button-mode-rechecked-before-budget");
}

// Classifier-side half of the Win5 2026-12-10 nonempty recovery replay.
// The recovery endpoint is a counted fixture port, not the NT dispatcher.
static void joinWin5OpenS0ClassifierHandoff(){
 JoinRepairHooksScope hooks;
 baseCycle(true,false);
 auto& wakeFacts=ymcc::sleeppower::nativeWakeFacts;
 wakeFacts.resetLocked();
 g_sgLastLiveKernelExit=0;g_sgLastRecoveredKernelExit=0;
 const auto origin=nowFile,start=nowTick,gen=generation;
 const auto nativeBoundary=g_sleepPowerDispatch.latestSleepBoundary();
 check(nativeBoundary&&nativeBoundary.type==PBT_APMSUSPEND&&nativeBoundary.fileTime100ns==origin&&
       !g_sleepPowerDispatch.pendingSuspend(),"Win5 classifier: original consumed Native suspend receipt missing");
 joinKernelXml=timeoutXml(506,1,origin);
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 handle506(1,origin);
 check(sgLatestKernelControlSuspendEntryFileTime()==origin&&g_sgKernelCycles.latest().entry.at==origin&&
       !g_sgKernelCycles.latest().exit.at&&frozen&&generation==gen,
       "Win5 classifier: qualified open 506 or original lease missing");
 at(start+1375);resumeAutomatic();resumeInteractive();drainActualWake();
 check(classificationTimerDue&&frozen&&!resumeCount&&!requestCount,
       "Win5 classifier: early receipts did not hold the exact game owner");
 const auto firstFact=facts.size();
 at(classificationTimerDue);sgResumeClassificationTick();
 const auto complete=std::find_if(facts.begin()+firstFact,facts.end(),[](const auto& row){
  return row.first=="resume-classification-complete";
 });
 check(complete!=facts.end()&&complete->second.at("reason")=="no-entry-failure-evidence"&&
       complete->second.at("confirmedUserWake")==false,
       "Win5 classifier: expected actual timeout completion without confirmed wake");
 check(!actualWakeQueue.empty()&&frozen&&!resumeCount&&!requestCount&&
       !wakeFacts.snapshot().completedResume.eventFileTime&&generation==gen,
       "Win5 classifier: timeout did not enqueue common recovery before any terminal 507");
 check(actualWakeQueue.size()==1&&actualWakeQueue.front().kind==SgWork::WakeSuspend,
       "Win5 classifier: expected one explicit queued wake");
 const auto delivery=actualWakeQueue.front();
 const auto observed=g_sleepPowerDispatch.observedSequence();
 joinRecoveryHook=+[]{check(!g_sgKernelCycles.latest().exit.at,
                            "Win5 classifier: unexpected 507 at game recovery endpoint");};
 drainActualWake();
 check(!joinRecoveryHook&&!frozen&&resumeCount==1&&!requestCount&&generation==gen&&
       g_powerLifecycle==PowerLifecycle::Ready,
       "Win5 classifier: common Ready or game recovery handoff did not reach its counted port");
 // Serialize only the fixture queue delivery, not a new power/action source.
 std::cout<<"WIN5_CLASSIFIER_HANDOFF "<<json({{"schema",1},{"kind","WakeSuspend"},
   {"generation",delivery.generation},{"suspendSerial",delivery.wakeSuspendSerial},
   {"sleepSequence",delivery.wakeSleepSequence},{"observedSequence",observed},
   {"manualPauseFence",delivery.wakeManualPauseFence},{"original107",delivery.wakeOriginal107},
   {"entryOriginal",origin},{"nativeBoundaryTick",start},{"queuedTick",nowTick},
   {"queuedGameFileTime",delivery.wakeGameQueuedFileTime},{"knownGameEntry",delivery.wakeGameKnownEntry},
   {"readyAfterWorker",g_powerLifecycle==PowerLifecycle::Ready},{"completed507",false},
   {"confirmedUserWake",false},{"source","actual-classifier-fixture-queue-port"}}).dump()<<std::endl;
 passed("win5-open-qualified-s0-classifier-handoff-before-507");
}
static void joinS0KernelGeneration(){
 joinAdmissionPrepare(true);
 auto& facts=ymcc::sleeppower::nativeWakeFacts;
 facts.resetLocked();
 g_sgLastLiveKernelExit=0;g_sgLastRecoveredKernelExit=0;
 const auto ingress=currentPowerGeneration();
 const auto notifications=joinKernelSteamNotifications;
 const auto posts=joinKernelS0Posts;
 const auto deliver=[](){
  joinKernelXml=timeoutXml(507,1,nowFile);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 };
 joinKernelBeforeJournal=[]{++generation;};
 deliver();
 check(!joinKernelBeforeJournal&&currentPowerGeneration()==ingress+1,"S0 control did not advance generation during journaling");
 check(joinKernelS0Posts==posts+1,"S0 exit lost its window delivery during generation change");
 const auto older=facts.snapshot();
 check(older.completedResume.generation==ingress&&older.completedResume.sourceGeneration==ingress&&
       older.completedResume.eventFileTime==nowFile,"S0 completion was relabeled into the next generation");
 check(joinKernelSteamNotifications==notifications,"old S0 exit notified Steam in the next generation");
 at(nowTick+1);
 deliver();
 const auto current=facts.snapshot();
 check(current.completedResume.generation==ingress+1&&current.completedResume.eventFileTime==nowFile&&
       joinKernelSteamNotifications==notifications+1,"current-generation S0 exit lost its completion or Steam notification");
 // Native records the successor Suspend before its original 506 is delivered.
 // Let that happen during the old 507 callback, after it captured its original time.
 const auto latestEntry=g_sgLatestSleepEntryFileTime.load();
 const auto before=facts.snapshot();
 const auto steamBefore=joinKernelSteamNotifications;
 at(nowTick+2);
 const auto previousExit=nowFile;
 joinKernelBeforeJournal=[]{
  at(nowTick+1);
  g_sleepPowerDispatch.callback(PBT_APMSUSPEND,nowTick,[](const auto&){return true;},nowFile);
 };
 deliver();
 check(!joinKernelBeforeJournal&&g_sleepPowerDispatch.latestSleepBoundary().fileTime100ns>previousExit&&
       g_sgLatestSleepEntryFileTime.load()==latestEntry,"S0 control did not record the successor Native boundary without a 506");
 check(facts.snapshot().revision==before.revision&&joinKernelSteamNotifications==steamBefore,
       "old S0 exit crossed a newer Native Suspend without its 506 and published completion");
 at(nowTick+1);
 deliver();
 check(facts.snapshot().completedResume.eventFileTime==nowFile&&joinKernelSteamNotifications==steamBefore+1,
       "successor exit newer than Native Suspend must still publish without a delivered 506");
 const auto beforeUntimed=facts.snapshot();
 const auto steamBeforeUntimed=joinKernelSteamNotifications;
 at(nowTick+1);
 const auto untimed=g_sleepPowerDispatch.callback(PBT_APMSUSPEND,nowTick,[](const auto&){return true;},0);
 const auto boundary=g_sleepPowerDispatch.latestSleepBoundary();
 check(untimed&&boundary&&!boundary.fileTime100ns,"untimed Native Suspend control must retain a receipt without original time");
 const auto postsBeforeUntimed=joinKernelS0Posts;
 at(nowTick+1);
 deliver();
 check(facts.snapshot().revision==beforeUntimed.revision&&joinKernelSteamNotifications==steamBeforeUntimed,
       "untimed Native Suspend cannot authorize S0 completion or Steam notification");
 check(joinKernelS0Posts==postsBeforeUntimed+1,"untimed Native Suspend must not erase original window delivery");
 at(nowTick+1);
 g_sleepPowerDispatch.callback(PBT_APMSUSPEND,nowTick,[](const auto&){return true;},nowFile);
 at(nowTick+1);
 deliver();
 check(facts.snapshot().completedResume.eventFileTime==nowFile&&joinKernelSteamNotifications==steamBeforeUntimed+1,
       "known successor boundary must permit a later original exit after an untimed receipt");
 passed("s0-kernel-completion-keeps-ingress-generation");
}

static void joinKernelPublicationTime(){
 joinAdmissionPrepare(true);
 auto& facts=ymcc::sleeppower::nativeWakeFacts;
 facts.resetLocked();
 g_sgLastLiveKernelExit=0;g_sgLastRecoveredKernelExit=0;
 for(int id:{507,107,506}){
  const auto deliver=[&](ULONGLONG stamp){
   joinKernelXml=timeoutXml(id,1,stamp);
   if(id==107)joinKernelXml.insert(joinKernelXml.find("</EventData>"),"<Data Name='TargetState'>5</Data>");
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  };
  const auto revision=facts.snapshot().revision;
  const auto notifications=joinKernelSteamNotifications;
  const auto posts=joinKernelPosts;
  at(nowTick+1);
  deliver(0);
  check(facts.snapshot().revision==revision,"missing original time published a kernel fact");
  check(joinKernelPosts==posts+(id!=107),"missing original time changed kernel window delivery");
  if(id==507)check(g_sgLastPowerButtonWakeEventFileTime==nowFile,"missing time lost the immediate manual wake veto");
  const auto future=nowFile+10000;
  joinKernelBeforeJournal=[]{at(nowTick+2);};
  deliver(future);
  check(!joinKernelBeforeJournal&&nowFile>future,"future timestamp control did not advance the clock inside the callback");
  check(facts.snapshot().revision==revision,"future-at-ingress timestamp published a kernel fact");
  check(joinKernelPosts==posts+2*(id!=107),"future-at-ingress timestamp changed kernel window delivery");
  check(joinKernelSteamNotifications==notifications,"invalid original time notified Steam without a public kernel fact");
  at(nowTick+1);
  deliver(nowFile);
  check(facts.snapshot().revision>revision&&joinKernelSteamNotifications==notifications+1,
        "valid original time must still publish a kernel fact and notify Steam");
 }
 passed("kernel-publication-requires-original-time-at-ingress");
}

static void joinS4KernelGeneration(){
 joinAdmissionPrepare(true);
 auto& facts=ymcc::sleeppower::nativeWakeFacts;
 facts.resetLocked();
 g_sgLastLiveKernelExit=0;g_sgLastRecoveredKernelExit=0;
 const auto baseline=facts.snapshot().revision;
 const auto previous=currentPowerGeneration();
 const auto steamCalls=joinKernelOtherConsumers;
 const auto deliver=[&](const std::string& target,const std::string& additional={}){
  joinKernelXml=timeoutXml(107,5,nowFile);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),"<Data Name='TargetState'>"+target+"</Data>"+additional);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 };
 const auto posts=joinKernelPosts;
 const auto success=sgSleepTimeoutSuccessfulExitTime();
 deliver("5invalid");
 check(facts.snapshot().revision==baseline&&joinKernelOtherConsumers==steamCalls&&
       joinKernelPosts==posts&&sgSleepTimeoutSuccessfulExitTime()==success,
       "malformed TargetState published an S4 completion or posted a wake");
 for(const std::string additional:{"<Data Name='EffectiveState'>4</Data>",
        "<Data Name='EffectiveState'>invalid</Data>",
        "<Data Name='EffectiveState' />",
        "<Data Name='EffectiveState'>5</Data><Data Name='EffectiveState'>4</Data>",
        "<Data Name='TargetState'>4</Data>"}){
  const auto atExit=nowFile;
  deliver("5",additional);
  check(facts.snapshot().revision==baseline&&joinKernelOtherConsumers==steamCalls&&
        joinKernelPosts==posts&&sgSleepTimeoutSuccessfulExitTime()==success,
        "contradictory or invalid 107 states published a hibernate completion");
  timeoutSourceEvents={joinKernelXml,timeoutXml(506,1,atExit-10000)};
  const auto read=sgReadOriginalKernelWake(atExit-10000,0,[]{return true;});
  check(!read.error&&read.fact.at==atExit&&read.fact.id==107&&read.fact.target==-1&&
        !read.fact.completed&&read.xml==joinKernelXml&&timeoutSourceHandles.empty(),
        "history reader must retain contradictory or invalid 107 only as unclassified evidence");
 }
 timeoutSourceEvents.clear();
 at(nowTick+1);
 joinKernelXml=timeoutXml(507,20,nowFile);
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 check(sgSleepTimeoutSuccessfulExitTime()==nowFile&&joinKernelPosts==posts+1,
       "hibernate handoff lost its timeout veto or window delivery");
 check(facts.snapshot().revision==baseline&&joinKernelOtherConsumers==steamCalls+1,
       "hibernate handoff published recovery before the original 107");
 const auto consumersAfterHandoff=joinKernelOtherConsumers;
 at(nowTick+1);
 joinKernelBeforeJournal=[]{++generation;};
 deliver("5");
 check(!joinKernelBeforeJournal&&currentPowerGeneration()==previous+1,"S4 generation changed during kernel journaling");
 check(facts.snapshot().revision==baseline,"retired S4 callback published an original 107 into the next generation");
 check(joinKernelOtherConsumers==consumersAfterHandoff,"retired S4 callback notified Steam for the next generation");
 at(nowTick+1);
 deliver(" 5 ","<Data Name='EffectiveState'>5</Data>");
 const auto current=facts.snapshot();
 check(current.revision>baseline&&current.completedResume.generation==previous+1&&
       current.completedResume.eventId==107&&current.completedResume.eventFileTime==nowFile,
       "current S4 callback must publish its original 107 and generation");
 check(joinKernelOtherConsumers==consumersAfterHandoff+1,"current S4 callback must notify Steam once");
 timeoutSourceEvents={joinKernelXml,timeoutXml(506,1,nowFile-10000)};
 const auto read=sgReadOriginalKernelWake(nowFile-10000,0,[]{return true;});
 check(!read.error&&read.fact.at==nowFile&&read.fact.target==5&&read.xml==joinKernelXml&&timeoutSourceHandles.empty(),
       "history reader lost explicit matching S4 target and effective states");
 timeoutSourceEvents.clear();
 for(const int boundary:{1,2,0}){
  g_sgKernelCycles.reset();
  at(nowTick+2);
  const auto wake=nowFile,gen=currentPowerGeneration();
  const auto publishedEntry=g_sgLatestSleepEntryFileTime.load();
  const auto postsBefore=joinKernelPosts,steamBefore=joinKernelSteamNotifications;
  bool injected=false;
  const auto insertSuccessor=[&]{
   injected=true;at(nowTick+1);
   sgSleepTimeoutRecordKernel(506,1,wake+1,gen);
  };
  if(boundary==1)joinKernelDuringSharedPublication=insertSuccessor;
  if(boundary==2)joinKernelDuringSteamNotification=insertSuccessor;
  deliver("5");
  check(injected==(boundary!=0)&&!joinKernelDuringSharedPublication&&!joinKernelDuringSteamNotification&&
        g_sgLatestSleepEntryFileTime.load()==publishedEntry,
        "S4 delivery test did not isolate a journal-only successor at the intended seam");
  check(sgSleepTimeoutSuccessfulExitTime()==wake,"S4 journal successor cannot undo prior valid timeout settlement");
  check(joinKernelSteamNotifications==steamBefore+(boundary!=1),"S4 must revalidate the original 107 after shared publication");
  check(joinKernelPosts==postsBefore+(boundary==0),"S4 must not post an original 107 after later ingress overtakes it");
 }
 passed("s4-kernel-publication-respects-ingress-generation");
}

static void joinS4CommonJournalBoundary(){
 for(const bool successor:{true,false}){
  baseCycle(false,false);
  g_sgKernelCycles.reset();g_sgAcceptedS4WakeFileTime=0;
  at(nowTick+2000);
  const auto original=nowFile,gen=currentPowerGeneration();
  const auto atomicEntry=g_sgLatestSleepEntryFileTime.load();
  const auto seq=g_sleepPowerDispatch.observedSleepBoundarySequence();
  const auto serial=g_sharedPowerSuspendSerial.load();
  const auto queued=actualWakeQueue.size();
  const auto phase=g_powerLifecycle.load();
  joinCleanupFactEvent="power-resume-notification";joinCleanupFactSource.clear();joinCleanupFactFired=false;
  if(successor)joinCleanupFactHook=[](){
   const auto nextEntry=nowFile+1;at(nowTick+1);
   sgSleepTimeoutRecordKernel(506,1,nextEntry,currentPowerGeneration());
  };
  handleS4(gen,static_cast<LPARAM>(original));
  check(g_sgAcceptedS4WakeFileTime==original&&joinCleanupFactFired==successor&&!joinCleanupFactHook&&
        g_sgLatestSleepEntryFileTime.load()==atomicEntry&&currentPowerGeneration()==gen&&
        g_sleepPowerDispatch.observedSleepBoundarySequence()==seq&&g_sharedPowerSuspendSerial.load()==serial,
        "S4 common: test did not isolate the journal-only successor after window admission");
  if(successor){
   check(g_sgKernelCycles.latest().entry.at==original+1,"S4 common: missing original successor receipt");
   check(actualWakeQueue.size()==queued&&g_powerLifecycle.load()==phase,
         "S4 common: old 107 admitted wake work across a journal-only successor");
  }else check(actualWakeQueue.size()==queued+1&&actualWakeQueue.back().wakeOriginal107==original,
             "S4 common: unsuperseded wake must queue the original 107 once");
  check(requestCount==0,"S4 common: wake control issued an automatic sleep request");
 }
 passed("s4-common-journal-only-successor");
}

static void joinS4CloseThroughOriginal107(){
 baseCycle(true,false);
 g_sgKernelCycles.reset();g_sgAcceptedS4WakeFileTime=0;
 const auto origin=nowFile,start=nowTick,gen=currentPowerGeneration();
 originalEntry(origin);handle506(1,origin);
 at(start+8233);const auto wake=nowFile;
 joinKernelXml=timeoutXml(107,5,wake);
 joinKernelXml.insert(joinKernelXml.find("</EventData>"),
     "<Data Name='TargetState'>5</Data><Data Name='EffectiveState'>5</Data>");
 const auto posts=joinKernelPosts;
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 check(joinKernelPosts==posts+1,"S4 cutoff: original full 107 did not post wake");
 at(start+9600);const auto successor=nowFile;
 at(start+10000);handleS4(gen,static_cast<LPARAM>(wake));drainActualWake();
 check(g_sgAcceptedS4WakeFileTime==wake&&!frozen&&resumeCount==1,
       "S4 cutoff: original full wake failed to restore its paused game");
 check(g_sgClosedSleepIntentFileTime.load()==wake,
       "S4 cutoff: delayed 107 closed intent past its original time");
 joinKernelXml=timeoutXml(506,1,successor);
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 handle506(1,successor);
 check(g_sgLastPowerButtonSleepIntentFileTime.load()==successor&&sgSleepTimeoutOriginalIntent()==successor&&!requestCount,
       "S4 cutoff: delayed new 506 lost its physical-button intent after old full wake");
 passed("s4-wake-closes-only-through-original-107");
}

static void joinS4WorkerJournalBoundary(){
 for(const unsigned stage:{1U,2U,3U,0U}){
  baseCycle(true,false);
  g_sgKernelCycles.reset();g_sgAcceptedS4WakeFileTime=0;
  at(nowTick+2000);
  const auto original=nowFile,gen=currentPowerGeneration();
  const auto atomicEntry=g_sgLatestSleepEntryFileTime.load();
  const auto seq=g_sleepPowerDispatch.observedSleepBoundarySequence();
  const auto serial=g_sharedPowerSuspendSerial.load();
  check(frozen,"S4 worker: expected an owned mock game pause");
  handleS4(gen,static_cast<LPARAM>(original));
  check(g_sgAcceptedS4WakeFileTime==original&&actualWakeQueue.size()==1&&
        actualWakeQueue.front().kind==SgWork::WakeHibernate&&actualWakeQueue.front().wakeOriginal107==original,
        "S4 worker: expected one current original receipt to enter the queue");
  check(g_powerLifecycle.load()==PowerLifecycle::Resuming,"S4 worker: fixture did not enter Resuming");
  const auto resumes=resumeCount;
  bool injected=false;
  const auto next=[&]{injected=true;at(nowTick+1);sgSleepTimeoutRecordKernel(506,1,original+1,gen);};
  if(stage==1)next();
  if(stage==2)joinS4GraceHook=next;
  if(stage==3)joinS4GameAdmissionHook=next;
  drainActualWake();
  check(injected==(stage!=0)&&!joinS4GraceHook&&!joinS4GameAdmissionHook&&
        g_sgLatestSleepEntryFileTime.load()==atomicEntry&&currentPowerGeneration()==gen&&
        g_sleepPowerDispatch.observedSleepBoundarySequence()==seq&&g_sharedPowerSuspendSerial.load()==serial,
        "S4 worker: intended journal-only successor seam not exercised");
  if(stage){
   check(g_sgKernelCycles.latest().entry.at==original+1,"S4 worker: missing successor entry evidence");
   check(frozen&&resumeCount==resumes&&g_resumeReadyGeneration.load()!=gen&&g_powerLifecycle.load()==PowerLifecycle::Resuming,
         "S4 worker: old 107 resumed mock game or published Ready across a journal-only successor");
  }else check(!frozen&&resumeCount==resumes+1&&g_resumeReadyGeneration.load()==gen&&g_powerLifecycle.load()==PowerLifecycle::Ready,
             "S4 worker: current wake must resume its owned game and publish Ready exactly once");
  check(!requestCount,"S4 worker: wake queued an automatic sleep request");
 }
 passed("s4-worker-journal-only-successor");
}

static void joinS4ReadyJournalBoundary(){
 for(const unsigned stage:{1U,2U,3U,0U}){
  baseCycle(false,false);
  g_sgKernelCycles.reset();clearPowerResumeReady();
  g_powerLifecycle=PowerLifecycle::Resuming;g_hardwareWriteGate=false;
  at(nowTick+2000);
  const auto original=nowFile,gen=currentPowerGeneration();
  const auto atomicEntry=g_sgLatestSleepEntryFileTime.load();
  const auto boundary=capturePowerResumeBoundary(stage==3?0:original);
  const auto notice=g_sleepPowerDispatch.observedSequence();
  unsigned long long key=0;
  const auto next=[&]{at(nowTick+1);sgSleepTimeoutRecordKernel(506,1,original+1,gen);};
  if(stage==1)next();
  const auto ticket=recordPowerResumeReady(gen,boundary,true);
  if(stage==1){
   check(!ticket&&!g_resumeReadyGeneration.load(),"S4 Ready: stale worker published a receipt across journal-only successor");
  }else{
   check(ticket!=0,"S4 Ready: expected current worker receipt");
   const auto accepted=readPowerResumeReady(gen,ticket);
   check(accepted.ticket==ticket,"S4 Ready: missing initial UI read before injection");
   if(stage)next();
   const auto reread=readPowerResumeReady(gen,ticket);
   const auto committed=commitPowerResumeGate(accepted,notice,false,false,key);
   check((reread.ticket==ticket)==(stage!=2)&&committed==(stage!=2),
         "S4 Ready: stale queued UI receipt passed read or final commit across journal-only successor");
  }
  check((g_powerLifecycle.load()==PowerLifecycle::Ready)==(stage==0||stage==3)&&
        g_hardwareWriteGate.load()==(stage==0||stage==3),"S4 Ready: unexpected gate transition");
  check(g_sgLatestSleepEntryFileTime.load()==atomicEntry&&currentPowerGeneration()==gen&&
        capturePowerResumeBoundary(boundary.originalWakeFileTime)==boundary&&g_sleepPowerDispatch.observedSequence()==notice&&
        (!stage||g_sgKernelCycles.latest().entry.at==original+1)&&!requestCount,
        "S4 Ready: failed to isolate the kernel journal from other boundaries");
 }
 passed("s4-ready-journal-only-successor");
}

void joinKernelDeliveryOrder(const std::string& kind){
 if(kind=="before-gui"){
  baseCycle(false,false);
  // This case restarts the simulated clock. Discard the previous case's entry watermark.
  g_sgCancellationReady.~CancellationReady();
  new (&g_sgCancellationReady) ymcc::sleeppower::CancellationReady{};
  const auto closed=nowFile-20000;
  g_sgClosedSleepIntentFileTime=closed;
  g_sgLastPowerButtonWakeEventFileTime=0;
  const auto observeEntry=[](ULONGLONG stamp){
   joinKernelXml=timeoutXml(506,20,stamp);
   const auto before=joinKernelStaticScanCancellations;
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
   return joinKernelStaticScanCancellations-before;
  };
  check(observeEntry(closed-1)==0,"late Kernel-Power 506 cannot revoke the newer Ready scan");
  check(observeEntry(closed)==0,"entry at the closed boundary cannot revoke the newer Ready scan");
  check(observeEntry(0)==0,"missing original entry time cannot revoke a Ready scan");
  check(observeEntry(nowFile+1)==0,"future entry cannot revoke a Ready scan");
  check(observeEntry(closed+1)==1,"a fresh original entry still revokes inventory before window work");
  const auto sendFanFact=[](int id,ULONGLONG stamp,int reason=12,bool inProgress=false){
   const auto before=joinKernelFanPosts, beforeS0=joinKernelS0Posts;
   joinKernelXml=timeoutXml(id,reason,stamp);
   if(inProgress)joinKernelXml.insert(joinKernelXml.find("</EventData>"),"<Data Name=\"IsCsSessionInProgressOnExit\">true</Data>");
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
   if(id==507){
    check(joinKernelFanPosts==before,"507 must not use a second Fan window post");
    return joinKernelS0Posts>beforeS0&&joinLastS0At!=0 ? 1u : 0u;
   }
   return joinKernelFanPosts-before;
  };
  check(sendFanFact(506,nowFile+1,32)==0,"future original 506 cannot create a Fan Close boundary");
  const auto futureWake=nowFile+10000ULL;
  joinKernelBeforeJournal=[&](){at(nowTick+2);};
  check(sendFanFact(507,futureWake)==0,"future original 507 cannot become a Fan wake during callback logging");
  check(!joinKernelBeforeJournal&&nowFile>futureWake,"Fan future receipt control advanced the clock before posting");
  check(sendFanFact(506,0,32)==0&&sendFanFact(507,0)==0,"missing original time cannot change Fan ordering");
  const auto validEntry=futureWake-1,validWake=futureWake;
  check(sendFanFact(506,validEntry-1,12)==0,"display-idle 506 alone cannot create a Fan Close boundary");
  check(sendFanFact(506,validEntry,32)==1&&joinLastFanFact==validEntry,
        "valid control-revoking 506 still reaches Fan with its exact timestamp");
  check(sendFanFact(507,validWake,55,true)==0,
        "continuing 507 must not reach Fan as a completed wake");
  check(sendFanFact(507,validWake)==1&&joinLastS0At==validWake,
        "valid original 507 reaches the common window with its exact timestamp");
  const auto savedDelivery=g_sgFailedS4Delivery;
  const auto savedRecovered=g_sgLastRecoveredKernelExit;
  g_sgLastRecoveredKernelExit=validWake;
  g_sgFailedS4Delivery.modern={currentPowerGeneration(),validWake,WM_SG_S0_WAKE,12};
  const auto lookups=joinKernelOwnerLookups;
  check(sendFanFact(507,validWake)==0&&joinKernelOwnerLookups==lookups+1,
        "live copy of recovered 507 can rearm only the already retained delivery");
  g_sgFailedS4Delivery.modern={};
  check(sendFanFact(507,validWake)==0&&joinKernelOwnerLookups==lookups+1,
        "live copy cannot recreate a settled recovered delivery");
  g_sgLastRecoveredKernelExit=savedRecovered;
  g_sgFailedS4Delivery=savedDelivery;
 }
 baseCycle(true,false);joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
 const auto observed=nowFile,start=nowTick,from=generation;
 const auto original=observed-485435ULL,oldExit=original+11609238ULL,nextEntry=original+11627607ULL;
 if(kind=="timeout-off"){g_sgRetrySleepTimeout=false;sgSleepTimeoutStop("controlled-existing-timeout-off");}
 originalEntry(original);handle506(1,original);const auto due=timeoutTimerDue;
 check(kind=="timeout-off"?!due:bool(due),"source order: initial independent timeout mode mismatch");
 at(start+1117);resumeAutomatic();resumeInteractive();drainActualWake();
 const auto receive=[&](){suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);};
 const auto consume=[&](){const auto r=g_sleepPowerDispatch.pendingReplay();check(bool(r),"source order: no pending receipt");const auto c=g_sleepPowerDispatch.forwarded(r.sequence,r.type,nowTick);check(bool(c),"source order: no claimed receipt");handleSuspendAdmission(PBT_APMSUSPEND,&c);g_sleepPowerDispatch.complete(c,nowTick);};
 const auto callbacks=[&](){
  joinKernelXml=timeoutXml(507,16777220,oldExit,false);sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  joinKernelXml=timeoutXml(506,16777220,nextEntry,false);sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 };
 if(kind=="timeout-off"){
  at(start+1332);receive();consume();at(start+2052);
  joinKernelXml=timeoutXml(507,16777220,oldExit,false);sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  bool used=false;joinKernelAfterTimeoutRecord=[&](){used=true;handle507Native(16777220,oldExit);drainActualWake();
   check(!sgSleepRetryActive()&&!timerDue,"source order: timeout OFF let old507 start successor quick retry");};
  joinKernelXml=timeoutXml(506,16777220,nextEntry,false);sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(used&&!requestCount&&!g_sgAutomaticSleepBudget.requests()&&frozen&&resumeCount==0,"source order: feature OFF altered native lease or action account");
 }else{
  if(kind=="before-receipt"){at(start+1300);callbacks();at(start+1332);receive();}
  else{at(start+1332);receive();at(start+2052);callbacks();}
  consume();check(generation==from+1&&!sgSleepRetryActive()&&!requestCount,"source order: original owner did not admit one successor generation");
  handle507Native(16777220,oldExit);handle506(16777220,nextEntry);drainActualWake();
  at(due);sgSleepTimeoutTick();if(timerDue)dispatch();
  check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,
        "source order: original deadline lost when kernel source callback preceded Suspend GUI admission");
 }
 passed(kind=="timeout-off"?"native-old507-interval-attribution-independent-of-timeout-feature":kind=="before-receipt"?"owner-kernel-source-before-suspend-receipt-keeps-original-deadline":"owner-kernel-source-before-suspend-gui-keeps-original-deadline");
}

static std::string completedWin5Session(ULONGLONG stamp){
 auto xml=timeoutXml(507,5,stamp);
 xml.insert(xml.find("</EventData>"),"<Data Name=\"SleepEntered\">true</Data><Data Name=\"DurationInUs\">3286870421</Data><Data Name=\"SleepDurationInUs\">3286825339</Data><Data Name=\"IsCsSessionInProgressOnExit\">false</Data>");
 return xml;
}
static void joinWin5DelayedCompletedClear();
static void joinWin5CompletedTimeout(){
 {
  // Win5 20261207-121500: the old-generation 506 publication precedes GUI
  // consumption, not receipt, of the previously queued suspend (journal 204–207).
  baseCycle(true,false,false);const auto origin=nowFile,start=nowTick,previous=generation;
  at(start+16);sgObserveSleepSessionDisplay(1,0);
  at(start+47);suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
  const auto queued=g_sleepPowerDispatch.pendingReplay();
  check(queued&&queued.type==PBT_APMSUSPEND&&generation==previous,
        "Win5 121500: ingress did not retain the unconsumed suspend receipt");
  at(start+3512132);joinKernelXml=timeoutXml(506,1,origin);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(generation==previous&&g_sgLastKernel506EventFileTime.load()==origin,
        "Win5 121500: late 506 did not publish in the previous generation");
  at(start+3512274);
  const auto claim=g_sleepPowerDispatch.forwarded(queued.sequence,queued.type,nowTick);
  check(bool(claim),"Win5 121500: delayed suspend receipt was not claimable");
  handleSuspendAdmission(PBT_APMSUSPEND,&claim);
  check(generation==previous+1&&!g_sleepPowerDispatch.pendingSuspend()&&frozen&&!requestCount,
        "Win5 121500: delayed suspend did not advance the generation while retaining the lease");
  g_sgPauseWorkCompletedGeneration=generation; // Fixture-owned pause worker boundary.
  at(start+3512337);resumeAutomatic();
  at(start+3512348);resumeInteractive();drainActualWake();
  at(start+3512381);handle506(1,origin);
  const auto relights=[&](bool kernelExit){return std::count_if(facts.begin(),facts.end(),[&](const auto& f){
   return f.first=="s0-session-display-relit"&&f.second.at("powerActionAuthorized")==false&&
          f.second.at("userWakeProvenByDisplay")==false&&f.second.at("kernelExitObserved")==kernelExit&&
          f.second.at("originalHumanIntent100ns")==origin&&f.second.at("displayOffGeneration")==previous;
  });};
  at(start+3512499);sgObserveSleepSessionDisplay(0,1);
  check(relights(false)==1&&!relights(true)&&frozen&&!resumeCount&&!requestCount,
        "Win5 121500: relight did not stay observational before the kernel exit");
  check(classificationTimerDue&&g_sgResumeClassification.origin==origin&&!g_sgSleepTimeoutWindow.active()&&
        std::none_of(facts.begin(),facts.end(),[](const auto& f){return f.first=="sleep-timeout-armed";}),
        "Win5 121500: stale GUI delivery armed timeout or lost the original wake classifier");
  at(start+3512874);sgSleepTimeoutTick();if(timerDue)dispatch();
  check(classificationTimerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
        "Win5 121500: old timeout boundary spent a request or retired wake classification");
  const auto exit=origin+35124691791ULL;
  at(start+3512977);joinKernelXml=timeoutXml(507,1,exit);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),
   "<Data Name='SleepEntered'>true</Data><Data Name='DurationInUs'>3512468823</Data>"
   "<Data Name='SleepDurationInUs'>3512407655</Data><Data Name='HwDripsResidencyInUs'>3445490019</Data>"
   "<Data Name='IsCsSessionInProgressOnExit'>false</Data>");
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(sgSleepTimeoutSuccessAfter(origin),"Win5 121500: missed true S0 accounting after stale timeout boundary");
  at(start+3512987);handle507Native(1,exit);drainActualWake();
  check(relights(false)==1&&relights(true)==1,
        "Win5 121500: kernel exit did not enrich exactly the existing relight without supplying display authority");
  drainTimeoutSource();sgSleepTimeoutTick();
  check(!frozen&&resumeCount==1&&!classificationTimerDue&&!requestCount&&!sgSleepRetryActive()&&
        !g_sgSleepTimeoutWindow.active()&&timeoutSourceHandles.empty()&&!timeoutTimerDue,
        "Win5 121500: manual 507 lost exact lease return, left an observer, or opened a second suspend");
 }
 {
  baseCycle(false,false);const auto origin=nowFile,start=nowTick;
  originalEntry(origin);sgSleepTimeoutRecordKernel(506,1,origin,generation);handle506(1,origin);
  check(g_sgSleepTimeoutWindow.waiting,"Win5 101742: original timeout must be armed");
  at(start+708160);sgSleepTimeoutTick();if(timerDue)dispatch();
  check(!requestCount&&!g_sgAutomaticSleepBudget.requests()&&!sgSleepRetryActive()&&
        !g_sgSleepTimeoutWindow.active(),"Win5 101742: stale deadline requested sleep before delayed Windows accounting");
  const auto continued=origin+7130283970ULL;at(start+714028);
  joinKernelXml=timeoutXml(507,20,continued);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),
   "<Data Name='SleepEntered'>true</Data><Data Name='DurationInUs'>713028397</Data>"
   "<Data Name='SleepDurationInUs'>709940669</Data><Data Name='IsCsSessionInProgressOnExit'>true</Data>");
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(sgSleepTimeoutSuccessAfter(origin)&&!requestCount,"Win5 101742: later Windows sleep evidence must still be preserved");
 }
 for(int mode:{0,1,2}){
  baseCycle(false,false);const auto origin=nowFile,start=nowTick;
  originalEntry(origin);handle506(1,origin);
  at(start+240000);sgSleepTimeoutTick();
  check(sgSleepRetryActive()&&timerDue,"a fresh 240-second timeout must enter the shared scheduler");
  at(start+(mode==0?269999:270000));
  if(mode==2){at(start+269998);joinDispatchHook=[]{at(nowTick+2);};}
  dispatch();
  check(requestCount==(mode==0?1U:0U)&&!joinDispatchHook,
        "timeout dispatch must respect the same boundary in the scheduler and in the Windows sender");
  if(mode==1)check(!g_sgAutomaticSleepBudget.requests()&&!g_sgSleepTimeoutWindow.active(),
                    "expiry before dispatch must not spend an automatic request");
 }
 baseCycle(false,false);const auto origin=nowFile,entryTick=nowTick;
 joinKernelXml=timeoutXml(506,1,origin);sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 at(entryTick+3286869);resumeAutomatic();resumeInteractive();drainActualWake();handle506(1,origin);
 check(!g_sgSleepTimeoutWindow.active()&&classificationTimerDue,
       "Win5 001301: expired original timeout armed or replaced the wake classifier");
 const auto exit=origin+32868694796ULL;at(entryTick+3286870);joinKernelXml=completedWin5Session(exit);
 sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 check(sgSleepTimeoutSuccessAfter(origin),"Win5 001301: original callback did not settle the matching button intent");
 handle507Native(5,exit);drainActualWake();
 if(classificationTimerDue){at((std::max)(nowTick,classificationTimerDue));sgResumeClassificationTick();drainActualWake();}
 sgSleepTimeoutTick();if(timerDue)dispatch();
 check(!requestCount&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&!timeoutTimerDue,
       "Win5 001301: classifier or overdue timer retained a second suspend request");

 baseCycle(false,false);const auto queryOrigin=nowFile,deadline=timeoutTimerDue;
 const auto queryExit=queryOrigin+32868694796ULL;
 timeoutSourceEvents={completedWin5Session(queryExit),timeoutXml(506,1,queryOrigin)};
 at((std::max)(deadline,nowTick+3286870));sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
 if(timerDue)dispatch();
 check(!timeoutSourceQueries&&timeoutSourceHandles.empty()&&!requestCount&&!sgSleepTimeoutOriginalIntent(),
       "Win5 001301: expired timeout must not request the bounded source or issue sleep");
 // The archived Windows pair still has the same meaning in the real source
 // reader; test it separately from the now-expired automatic action owner.
 ymcc::sleeppower::SharedPowerV1 readbackPower;
 check(ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,readbackPower),"Win5 001301: diagnostic uses original public power scope");
 const auto readback=sgReadOriginalKernelCycle(readbackPower,queryOrigin,0,[]{return true;});
 check(!readback.error&&readback.fact.entry==queryOrigin&&
       readback.fact.result==ymcc::sleeppower::KernelCycleResult::Completed&&timeoutSourceQueries==1&&timeoutSourceHandles.empty(),
       "Win5 001301: bounded original-event source still recognizes completed session and closes handles");

 // Drive a completion for the subsequent OS cycle after the original timer
 // has already sent one request. The first intent's accounting stays separate.
 for(const bool superseded:{false,true}){
  JoinRepairHooksScope hooks;joinNew506Arm(1,0);requestAccepted=true;
  const auto original=g_sgLastPowerButtonSleepIntentFileTime.load();
  dispatch();const auto request=g_sgInternalSleepRequest.dispatchFileTime;
  check(requestCount==1&&request>original&&!timerDue,"completed retry cycle: one accepted request");
  at(nowTick+1);const auto entry=nowFile;
  joinKernelXml=timeoutXml(506,0,entry,false);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  handle506(0,entry);
  at(nowTick+20);const auto exit=nowFile;
  joinKernelXml=timeoutXml(507,32,exit,false);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),
   "<Data Name=\"SleepEntered\">true</Data><Data Name=\"DurationInUs\">20000</Data>"
   "<Data Name=\"SleepDurationInUs\">12000</Data><Data Name=\"IsCsSessionInProgressOnExit\">false</Data>");
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(sgSleepTimeoutSuccessAfter(entry)&&!sgSleepTimeoutSuccessAfter(original),
        "completed retry cycle: completion is bound to its exact entry");
  if(superseded){
   at(nowTick+1);joinKernelXml=timeoutXml(506,32,nowFile,false);
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  }
  handle507Native(32,exit);handle507Native(32,exit);
  check(!timerDue&&requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,
        "completed retry cycle: callback, duplicate and superseded exit must not schedule or charge another retry");
  check(superseded ? sgSleepRetryActive() : !sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active(),
        "completed retry cycle: only the current exit can retire the old timeout owner");
 }
 joinWin5DelayedCompletedClear();
 passed("win5-001301-completed-session-retires-callback-and-query-timeout");
}
static void joinWin5DelayedCompletedClear(){
 // Win5 150201: callbacks arrive near resume; Windows times retain the full standby interval.
 baseCycle(false,false);
 const auto origin=nowFile,start=nowTick,gen=generation;
 const auto began=beginCount;
 const auto deliver=[](int id,ULONGLONG stamp,const std::string& fields={}){
  joinKernelXml=timeoutXml(id,1,stamp);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),fields);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 };
 at(start+561062);deliver(506,origin);
 at(start+561207);resumeAutomatic();resumeInteractive();drainActualWake();
 at(start+561228);handle506(1,origin);
 check(generation==gen&&beginCount==began&&!g_sgSleepTimeoutWindow.active()&&
       g_sgResumeClassification.origin==origin&&classificationTimerDue,
       "Win5 150201: delayed original entry must join the existing resume without a second pause");
 at(start+561457);sgObserveEntryFailureDisplay(1,"win5-150201-display-on");
 at(start+561744);sgSleepTimeoutTick();
 check(!requestCount&&!timerDue&&!sgSleepRetryActive()&&classificationTimerDue,
       "Win5 150201: overdue timer or display alone must not issue a request before the original exit");
 const auto exit=origin+5614115240ULL;
 at(start+562066);deliver(507,exit,"<Data Name='IsCsSessionInProgressOnExit'>false</Data>"
  "<Data Name='SleepEntered'>true</Data><Data Name='SleepDurationInUs'>561325647</Data>"
  "<Data Name='DurationInUs'>561412457</Data><Data Name='ScreenOffDurationInUs'>86267</Data>");
 check(sgSleepTimeoutSuccessAfter(origin),"Win5 150201: Windows completion must cancel pending timeout before GUI delivery");
 at(start+562072);handle507Native(1,exit);drainActualWake();
 at(start+565000);sgResumeClassificationTick();sgSleepTimeoutTick();if(timerDue)dispatch();
 check(generation==gen&&beginCount==began&&!requestCount&&!g_sgAutomaticSleepBudget.requests()&&
       !sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&!classificationTimerDue,
       "Win5 150201: normal completion reopened a pause, timeout, or retry");
 check(std::none_of(facts.begin(),facts.end(),[](const auto& f){return f.first=="s0-long-screen-off-not-entered";}),
       "Win5 150201: Windows-recorded Sleep triggered a long screen-off diagnostic");
}
static void joinWin5LongScreenOff(){
 const auto deliver=[](int id,int reason,ULONGLONG stamp,const std::string& fields={}){
  joinKernelXml=timeoutXml(id,reason,stamp);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),fields);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 };
 const auto count=[](){return std::count_if(facts.begin(),facts.end(),[](const auto& f){return f.first=="s0-long-screen-off-not-entered";});};
 const std::string ended="<Data Name='IsCsSessionInProgressOnExit'>false</Data>";
 const std::string entered="<Data Name='SleepEntered'>false</Data>";
 const std::string zero="<Data Name='SleepDurationInUs'>0</Data>";
 const std::string total="<Data Name='DurationInUs'>8661077406</Data>";
 const std::string off="<Data Name='ScreenOffDurationInUs'>8661077336</Data>";
 const std::string boot="<Data Name='BootId'>1</Data>";
 const std::string scenario="<Data Name='ScenarioInstanceIdV2'>12</Data>";
 for(int control:{0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15}){
  baseCycle(false,false);const auto origin=nowFile,start=nowTick;
  sgSleepTimeoutStop("fixture-no-human-origin");
  if(control!=1)deliver(506,control==2?1:12,origin,control==9?std::string{}:boot+scenario);
  if(control==9)++generation;
  if(control==10)generation+=2;
  at(start+8663936);
  if(control==3)deliver(506,28,nowFile-10000);
  if(control==15)deliver(506,12,0);
  if(control==4)sgSleepTimeoutRecordSystemSuccess(nowFile-10000);
  std::string fields=control==5?"":ended;
  fields+=control==6?"<Data Name='SleepEntered'>true</Data>":entered;
  if(control!=7)fields+=zero;
  fields+=total+(control==8?"<Data Name='ScreenOffDurationInUs'>1</Data>":off);
  if(control==0)fields+="<Data Name='AudioPlaying'>true</Data><Data Name='AudioPlaybackInUs'>8661077406</Data>";
  if(control==11)fields+=ended;
  fields+=control==13?"<Data Name='BootId'>2</Data>":boot;
  if(control!=14)fields+=control==12?"<Data Name='ScenarioInstanceIdV2'>13</Data>":scenario;
  deliver(507,1,nowFile,fields);deliver(507,1,nowFile,fields);
  const auto caseLabel="Win5 long screen-off: wrong session attribution or duplicate record (control "+std::to_string(control)+")";
  check(count()==(control==0||control==9||control==14?1:0),caseLabel.c_str());
  if(count()){
   const auto found=std::find_if(facts.begin(),facts.end(),[](const auto& f){return f.first=="s0-long-screen-off-not-entered";});
   const auto& d=found->second;
   check(d.at("screenOffUs")==8661077336ULL&&d.at("entryFileTime100ns")==origin&&d.at("exitFileTime100ns")==nowFile&&
         d.at("detailLogsRequired")==false&&d.at("powerActionAuthorized")==false,"Win5 055735: evidence changed the source fact or granted action");
   check(control==0?d.value("windowsAudio",json{})==json{{"playing",true},{"playbackUs",8661077406ULL}}
                   :!d.contains("windowsAudio"),"Win5 long screen-off: preserve supplied Windows audio accounting only");
  }
  check(!requestCount&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),"Win5 055735: observation changed automatic sleep authority");
 }
 // Win5 2026-12-02 System records 12220 and 12307. Shift both times to the fixture epoch.
 const auto fieldIdentity=boot+"<Data Name='ScenarioInstanceIdV2'>19</Data>";
 const auto fieldExit=fieldIdentity+ended+entered+zero+
     "<Data Name='DurationInUs'>14216223804</Data><Data Name='ScreenOffDurationInUs'>14216223101</Data>";
 for(bool reverse:{false,true}){
  baseCycle(false,true);
  sgSleepTimeoutStop("fixture-no-human-origin");
  const auto entry=nowFile;
  const auto start=nowTick;
  if(!reverse)deliver(506,12,entry,fieldIdentity);
  at(start+14218608);
  const auto exit=entry+142186079502ULL;
  deliver(507,1,exit,fieldExit);
  if(reverse){
   check(count()==0,"Win5 12307: exit without a paired entry cannot claim the diagnostic");
   deliver(506,12,entry,fieldIdentity);
   check(count()==1,"Win5 12307: late matching entry must settle the diagnostic without replaying 507");
  }
  deliver(507,1,exit,fieldExit);
  check(count()==1,"Win5 12307: paired observation must survive delivery order and duplicate exit");
  const auto found=std::find_if(facts.begin(),facts.end(),[](const auto& f){return f.first=="s0-long-screen-off-not-entered";});
  check(found->second.at("screenOffUs")==14216223101ULL&&found->second.at("entryFileTime100ns")==entry&&
        found->second.at("exitFileTime100ns")==exit&&found->second.at("powerActionAuthorized")==false,
        "Win5 12307: preserve original accounting and diagnostic authority");
  drainActualWake();
  check(!requestCount&&!g_sgAutomaticSleepBudget.requests(),"Win5 12307: explicit wake cannot dispatch sleep");
 }
 for(int boundary:{0,1,2,3}){
  baseCycle(false,true);
  sgSleepTimeoutStop("fixture-no-human-origin");
  const auto entry=nowFile;
  at(nowTick+14218608);
  const auto exit=entry+142186079502ULL;
  deliver(507,1,exit,fieldExit);
  if(boundary==1)deliver(506,12,nowFile,fieldIdentity);
  if(boundary==2)sgSleepTimeoutRecordSystemSuccess(exit);
  if(boundary==3)++generation;
  deliver(506,12,entry,boundary==0?"<Data Name='BootId'>2</Data><Data Name='ScenarioInstanceIdV2'>19</Data>":fieldIdentity);
  drainActualWake();
  check(count()==0&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
        "Win5 12307: foreign boot, new entry, system resume and changed generation block delayed diagnosis");
 }
 passed("win5-055735-long-screen-off-windows-evidence-only");
}
static void joinG3ELongScreenOffAfterPowerChange(){
 const auto deliver=[](int id,int reason,ULONGLONG stamp,const std::string& fields={}){
  joinKernelXml=timeoutXml(id,reason,stamp);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),fields);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 };
 const auto count=[](){return std::count_if(facts.begin(),facts.end(),[](const auto& f){return f.first=="s0-long-screen-off-not-entered";});};
 const auto early=[](){return std::find_if(facts.begin(),facts.end(),[](const auto& f){return f.first=="s0-long-screen-off-ac-segment-not-entered";});};
 const std::string acFields="<Data Name='IsCsSessionInProgressOnExit'>true</Data>"
  "<Data Name='SleepEntered'>false</Data><Data Name='SleepDurationInUs'>0</Data>"
  "<Data Name='DurationInUs'>66445945042</Data><Data Name='ScreenOffDurationInUs'>66445944305</Data>";
 baseCycle(false,false);const auto origin=nowFile,start=nowTick;
 sgSleepTimeoutStop("fixture-no-human-origin");
 deliver(506,12,origin);
 at(start+66445944);
 const auto acExit=nowFile-10000;
 const auto acAccounting=acFields+"<Data Name='PowerStateAc'>true</Data>";
 deliver(507,28,acExit,acAccounting);deliver(507,28,acExit,acAccounting);
 check(count()==0,"G3E 140347: continuing AC segment was treated as a final exit");
 check(std::count_if(facts.begin(),facts.end(),[](const auto& f){return f.first=="s0-long-screen-off-ac-segment-not-entered";})==1,
       "G3E 140347: missing or duplicate no-Sleep evidence before display relight");
 const auto& a=early()->second;
 check(a.at("entryFileTime100ns")==origin&&a.at("exitFileTime100ns")==acExit&&a.at("entryReason")==12&&
       a.at("exitReason")==28&&a.at("sessionContinues")==true&&a.at("windowsPowerStateAc")==true&&
       a.at("screenOffUs")==66445944305ULL&&a.at("powerActionAuthorized")==false,
       "G3E 140347: early diagnostic used the wrong interval or grants power authority");
 check(!requestCount&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),"G3E 140347: AC segment changed sleep authority");
 const auto batteryEntry=nowFile;
 deliver(506,28,batteryEntry);
 at(start+66445944+31179314);
 const std::string finalFields="<Data Name='IsCsSessionInProgressOnExit'>false</Data>"
  "<Data Name='SleepEntered'>false</Data><Data Name='SleepDurationInUs'>0</Data>"
  "<Data Name='DurationInUs'>31179314305</Data><Data Name='ScreenOffDurationInUs'>31179313981</Data>";
 deliver(507,1,nowFile,finalFields);deliver(507,1,nowFile,finalFields);
 check(count()==1,"G3E 140347: missing or duplicate battery segment with no sleep");
 const auto result=std::find_if(facts.begin(),facts.end(),[](const auto& f){return f.first=="s0-long-screen-off-not-entered";});
 const auto& d=result->second;
 check(d.at("entryReason")==28&&d.at("entryFileTime100ns")==batteryEntry&&d.at("exitFileTime100ns")==nowFile&&
       d.at("screenOffUs")==31179313981ULL&&d.at("powerActionAuthorized")==false,"G3E 140347: wrong segment or action authority");
 check(!requestCount&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),"G3E 140347: observation changed sleep authority");
 for(int variant:{0,1,2,3,4,5,6,7,8,9,10}){
  baseCycle(false,false);const auto begin=nowFile,tick=nowTick;
  sgSleepTimeoutStop("fixture-no-human-origin");
  const std::string boot1="<Data Name='BootId'>1</Data>";
  if(variant!=4)deliver(506,variant==3?1:12,begin,boot1);
  at(tick+66445944);const auto close=nowFile-10000;
  if(variant==0)deliver(506,28,nowFile); // The successor notification may be delivered first.
  if(variant==9)deliver(506,28,nowFile,"<Data Name='BootId'>2</Data>");
  if(variant==10)deliver(506,28,nowFile,boot1);
  if(variant==5)sgSleepTimeoutRecordSystemSuccess(close-10000);
  auto fields=variant==1?acFields:acAccounting;
  if(variant==2)fields.replace(fields.find("PowerStateAc'>true"),18,"PowerStateAc'>false");
  if(variant==6){
   fields.replace(fields.find("SleepEntered'>false"),19,"SleepEntered'>true");
   fields.replace(fields.find("SleepDurationInUs'>0"),20,"SleepDurationInUs'>600000000");
  }
  if(variant==8)fields+="<Data Name='PowerStateAc'>true</Data>";
  fields+=boot1;
  deliver(507,variant==7?55:28,close,fields);
  check((early()!=facts.end())==(variant==0||variant==10),"G3E 140347: continuing AC segment association or veto failed");
  check(count()==0&&!requestCount&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),
        "G3E 140347: a continuing segment emitted a final diagnostic or retried sleep");
 }
 passed("g3e-140347-screen-off-after-power-change");
}
static void joinWin5ReasonFiveScreenOff(){
 const auto deliver=[](int id,int reason,ULONGLONG stamp,const std::string& fields={}){
  joinKernelXml=timeoutXml(id,reason,stamp);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),fields);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 };
 const auto accounting=[](bool ac,bool continuing,ULONGLONG total,ULONGLONG off){
  return std::string("<Data Name='SleepEntered'>false</Data><Data Name='SleepDurationInUs'>0</Data><Data Name='BootId'>42</Data>")+
   "<Data Name='PowerStateAc'>"+(ac?"true":"false")+"</Data><Data Name='IsCsSessionInProgressOnExit'>"+
   (continuing?"true":"false")+"</Data><Data Name='DurationInUs'>"+std::to_string(total)+
   "</Data><Data Name='ScreenOffDurationInUs'>"+std::to_string(off)+"</Data>";
 };
 const auto expectSegment=[](const char* event,ULONGLONG entry,ULONGLONG exit,int exitReason,ULONGLONG screenOff){
  unsigned matches=0;
  for(const auto& [name,d]:facts)if(name==event){
   ++matches;
   check(d.at("entryFileTime100ns")==entry&&d.at("exitFileTime100ns")==exit&&d.at("entryReason")==5&&
         d.at("exitReason")==exitReason&&d.at("screenOffUs")==screenOff&&d.at("powerActionAuthorized")==false,
         "Win5 111424: diagnostic is bound to its own Reason 5 segment and has no action authority");
  }
  check(matches==1,"Win5 111424: exactly one diagnostic for the selected segment");
 };
 for(const bool reversed:{false,true}){
  baseCycle(false,false);const auto first=nowFile,start=nowTick;
  sgSleepTimeoutStop("fixture-no-human-origin");
  deliver(506,5,first);
  at(start+15331009);const auto handoff=nowFile;
  if(reversed)deliver(506,28,handoff);
  deliver(507,28,handoff,accounting(true,true,15331011509ULL,15331010340ULL));
  if(!reversed)deliver(506,28,handoff);
  deliver(507,28,handoff,accounting(true,true,15331011509ULL,15331010340ULL));
  at(start+15332125);deliver(507,5,nowFile,accounting(false,false,1117720ULL,1116664ULL));
  at(start+15337249);const auto second=nowFile;deliver(506,5,second);
  at(start+18410194);deliver(507,8,nowFile,accounting(true,false,3072946969ULL,3072946045ULL));
  expectSegment("s0-long-screen-off-ac-segment-not-entered",first,handoff,28,15331010340ULL);
  expectSegment("s0-long-screen-off-not-entered",second,nowFile,8,3072946045ULL);
  check(!requestCount&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),"Reason 5 diagnostics never request sleep or consume the budget");
 }
 const auto interval=[](ULONGLONG gap,int successorReason,ULONGLONG successorGeneration,
                        bool interveningExit,ULONGLONG systemWake,bool shortAccounting){
  ymcc::sleeppower::KernelCycleObservations observations;
  constexpr ULONGLONG entry=100,spanUs=600000000,exit=entry+spanUs*10;
  observations.record(506,{entry,42,5});
  if(interveningExit)observations.record(507,{entry+10,42,1,0,false,true});
  observations.record(506,{exit+gap,successorGeneration,successorReason});
  observations.record(507,{exit,42,28,0,true,false});
  return observations.claimLongScreenOffExit(exit,42,28,shortAccounting?spanUs-5000001:spanUs,systemWake,true).at;
 };
 check(interval(20000000,28,42,false,0,false)==100,"AC successor at two seconds retains the prior segment");
 check(!interval(20000001,28,42,false,0,false)&&!interval(0,12,42,false,0,false)&&
       !interval(0,28,43,false,0,false),"too late, wrong reason or different generation cannot select the prior segment");
 check(!interval(0,28,42,true,0,false)&&!interval(0,28,42,false,100,false)&&
       !interval(0,28,42,false,0,true),"intervening exit, S4 witness and incompatible accounting veto a match");
 passed("win5-111424-reason5-diagnostic");
}
static void joinWin5BriefSleepScreenOff(bool deadlineHold=false){
 // Original System 5148/5152/5154/5160/5162/5166/5168/5174.
 constexpr int continued=16777220;
 const auto deliver=[](int id,int reason,ULONGLONG stamp,ULONGLONG total=0,ULONGLONG off=0,ULONGLONG slept=0,bool continuing=true,bool ac=true){
  joinKernelXml=timeoutXml(id,reason,stamp);
  if(id==507)joinKernelXml.insert(joinKernelXml.find("</EventData>"),
   std::string("<Data Name='IsCsSessionInProgressOnExit'>")+(continuing?"true":"false")+"</Data><Data Name='SleepEntered'>true</Data>"
   "<Data Name='PowerStateAc'>"+(ac?std::string("true"):std::string("false"))+"</Data><Data Name='BootId'>1</Data>"
   "<Data Name='DurationInUs'>"+std::to_string(total)+"</Data><Data Name='ScreenOffDurationInUs'>"+
   std::to_string(off)+"</Data><Data Name='SleepDurationInUs'>"+std::to_string(slept)+"</Data>");
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 };
 if(deadlineHold){
  for(unsigned mode=0;mode<12;++mode){
   baseCycle(false,false);g_sgOriginalHibernateIngress={};
   const auto origin=nowFile,start=nowTick;
   const auto first=origin+11034825ULL,tail=origin+195624044ULL,third=origin+2422762806ULL;
   deliver(506,1,origin);handle506(1,origin);
   at(start+1105);
   if(mode!=2)deliver(507,continued,first,1104303,30269,mode==3?0:1073547);
   deliver(506,continued,origin+11041431ULL);
   at(start+19564);
   deliver(507,continued,origin+195617623ULL,18458336,17450897,1007398);
   deliver(506,mode==4?12:continued,tail);
   at(start+240026);
   if(mode==5)deliver(507,1,tail+50000,1,0,1,false);
   if(mode==6)deliver(507,20,tail+50000,1,0,1,false);
   if(mode==7)deliver(507,8,tail+2000000000ULL,200000000,150000000,50000000,false);
   if(mode==8)g_sleepPowerDispatch.window(PBT_APMSUSPEND,nowTick,nowFile);
   sgSleepTimeoutTick();
   check(requestCount==0&&!sgSleepTimeoutDispatchPermitted(),"continued standby is never a timeout send permit");
   if(mode>1&&mode<9){
    check(!g_sgSleepTimeoutWindow.active(),"missing lineage or a newer/manual/system/final boundary must stop the old deadline");
    continue;
   }
   check(g_sgSleepTimeoutWindow.waiting&&g_sgSleepTimeoutWindow.origin==origin&&
         g_sgSleepTimeoutWindow.lastOrigin==origin&&!g_sgSleepTimeoutWindow.requested,
    "Win5 180812: proved continuing entries must preserve the original deadline for evidence only");
   check(std::count_if(facts.begin(),facts.end(),[](const auto& f){return f.first=="sleep-timeout-armed";})==1,
    "brief continuing Sleep must not rearm or restart the original deadline");
   at(start+242279);
   const bool unknown=mode>=10;
   deliver(507,unknown?-1:mode==1?1:continued,mode==11?origin-1:third,
           222714334,221710008,unknown?0:1004539,mode!=1&&!unknown);
   if(mode==0)deliver(506,continued,origin+2422781025ULL);
   if(mode==9)deliver(506,12,origin+2422781025ULL);
   sgSleepTimeoutTick();
   check(requestCount==0&&!sgSleepTimeoutDispatchPermitted()&&g_sgSleepTimeoutWindow.active()==(mode==0||mode==11),
    "manual wake, current unknown exit or unrelated entry must retire the continuation hold");
   at(start+270000);sgSleepTimeoutTick();
   check(!requestCount&&!g_sgSleepTimeoutWindow.active()&&!g_sgAutomaticSleepBudget.requests(),
    "original dispatch grace expires once with zero dispatch or retry budget");
  }
  passed("win5-180812-original-deadline-evidence-only");
  return;
 }
 for(int mode=0;mode<3;++mode){
  baseCycle(false,false);g_sgOriginalHibernateIngress={};
  const auto origin=nowFile,start=nowTick;
  deliver(506,1,origin); handle506(1,origin);
  check(g_sgSleepTimeoutWindow.waiting,"field timer did not arm");
  const auto firstExit=origin+11034825ULL;
  at(start+1105);
  if(mode!=1)deliver(507,continued,firstExit,1104303,30269,1073547);
  if(mode!=2){
   deliver(506,continued,origin+11041431ULL);handle506(continued,origin+11041431ULL);
   at(start+19564);
   if(mode!=1)deliver(507,continued,origin+195617623ULL,18458336,17450897,1007398);
   deliver(506,continued,origin+195624044ULL);handle506(continued,origin+195624044ULL);
  }
  at(start+240026);
  const auto success=sgSleepTimeoutSuccessAfter(origin);
  const auto entryAdvanced=g_sgLatestSleepEntryFileTime.load()>origin;
  const auto current=sgSleepTimeoutCurrent();
  sgSleepTimeoutTick();
  check(success==(mode!=1),"short continuing Sleep did not reproduce the success fence independently");
  check(entryAdvanced==(mode!=2),"continued 506 did not reproduce the entry fence independently");
  check(!current&&g_sgSleepTimeoutWindow.active()==(mode==0)&&requestCount==0,"evidence-only hold must not admit a timeout dispatch");
  check(std::any_of(facts.begin(),facts.end(),[&](const auto& f){return mode==0?f.first=="sleep-timeout-continuation-evidence-wait":
    f.first=="sleep-timeout-deadline-blocked"&&f.second.at("newerOriginalEntry")==entryAdvanced&&
    f.second.at("originalEntryHadSleep")==success;}),"wait or independent deadline stop evidence is missing");
  std::cout<<"WIN5_180812_FENCE "<<json{{"mode",mode},{"shortSleepVeto",success},
   {"newerEntryVeto",entryAdvanced},{"requests",requestCount}}.dump()<<"\n";
  if(mode==0){
   at(start+242278);
   deliver(507,continued,origin+2422762806ULL,222714334,221710008,1004539);
   check(std::none_of(facts.begin(),facts.end(),[](const auto& f){return f.first=="s0-long-screen-off-not-entered"||
    f.first=="s0-long-screen-off-ac-segment-not-entered";}),"short Sleep was misclassified as zero Sleep");
   check(requestCount==0,"late continuation issued power request");
  }
 }
 const auto count=[](){return std::count_if(facts.begin(),facts.end(),[](const auto& f){
  return f.first=="s0-long-screen-off-brief-sleep-continuing";
 });};
 for(unsigned mode=0;mode<13;++mode){
  baseCycle(false,false);g_sgOriginalHibernateIngress={};
  const auto origin=nowFile,start=nowTick;
  const bool g3e=mode==12;
  const ULONGLONG entry=origin+195624044ULL,exit=g3e?entry+2401080000ULL:origin+2422762806ULL;
  at(start+19564);
  if(mode!=2)deliver(506,continued,entry);
  at(start+(g3e?259781:242390));
  if(mode==1)deliver(506,continued,origin+2422781025ULL); // Matching successor arrives first.
  if(mode==3)deliver(506,1,exit+10000); // Later human intent is a barrier.
  if(mode==4)deliver(506,continued,exit+1000001); // Not the adjacent successor.
  if(mode==5)deliver(507,1,exit+10000,1,0,1,false);
  if(mode==6)deliver(507,20,exit+10000,1,0,1,false);
  if(mode==10)deliver(506,continued,0); // Unattributed boundary.
  if(mode==11)sgSleepTimeoutRecordSystemSuccess(exit+10000); // Original 107/S4 fence.
  const ULONGLONG total=g3e?240110118:222714334,off=g3e?239049770:mode==8?170000000:221710008;
  const ULONGLONG sleep=g3e?1060826:mode==7?57913729:1004539;
  deliver(507,continued,exit,total,off,sleep,true,mode!=9);
  deliver(507,continued,exit,total,off,sleep,true,mode!=9);
  if(mode==0){
   deliver(506,continued,origin+2422781025ULL);
   at(start+539235);
   deliver(507,1,origin+5392340000ULL,296957128,239043454,57913729,false);
  }
  check(count()==(mode<2||g3e?1:0),"Win5 / G3E: original continuing segment must emit one brief-Sleep diagnostic only when paired");
  for(const auto& [name,d]:facts)if(name=="s0-long-screen-off-brief-sleep-continuing"){
   check(d.at("entryFileTime100ns")==entry&&d.at("exitFileTime100ns")==exit&&
    d.at("entryReason")==continued&&d.at("exitReason")==continued&&d.at("sleepUs")==sleep&&
    d.at("screenOffUs")==off&&d.at("sessionUs")==total&&d.at("powerActionAuthorized")==false,
    "Win5 180812: diagnostic must preserve original times and all three accounted durations");
   std::cout<<"WIN5_BRIEF_SLEEP_FACT "<<json{{"event",name},{"details",d}}.dump()<<"\n";
  }
  check(!requestCount&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),
   "Win5 180812: diagnostic must not start a retry, spend budget or request sleep");
 }
 passed("win5-180812-brief-sleep-long-screen-off-diagnostic");
}
static void joinWin5RelightAfterSleepSplit(){
 const auto deliver=[](int id,int reason,ULONGLONG stamp,const std::string& fields={}){
  joinKernelXml=timeoutXml(id,reason,stamp);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),fields);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 };
 for(int control:{0,1,2,3}){
  const bool hasAccounting=control!=0;
  baseCycle(hasAccounting,control>=2);const auto origin=nowFile,start=nowTick;
  joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
  if(!hasAccounting)sgSleepTimeoutStop("fixture-no-human-origin");
  at(start+15);sgObserveSleepSessionDisplay(1,0);
  if(hasAccounting){
   at(start+7237083);deliver(506,1,origin);
   at(start+7237173);resumeAutomatic();resumeInteractive();drainActualWake();
   at(start+7237187);handle506(1,origin);
  }
  at(start+7237570);sgObserveSleepSessionDisplay(0,1);
  check(!requestCount&&!sgSleepRetryActive(),"Win5 162101: display relight alone authorized sleep");
  if(hasAccounting){
   // Win5 162101: accounting arrived after relight; only the last half-second segment had zero Sleep time.
   at(start+7237983);
   deliver(507,55,origin+72370750146ULL,"<Data Name='IsCsSessionInProgressOnExit'>true</Data>"
    "<Data Name='SleepEntered'>true</Data><Data Name='SleepDurationInUs'>7237001006</Data>"
    "<Data Name='DurationInUs'>7237075015</Data><Data Name='ScreenOffDurationInUs'>73683</Data>");
   const auto reentry=origin+72370763420ULL,finalExit=origin+72375481187ULL;
   at(start+7237986);deliver(506,55,reentry);handle506(55,reentry);
   check(sgSleepTimeoutSuccessAfter(origin)&&!requestCount&&!sgSleepRetryActive(),
         "Win5 162101: continuing phase lost confirmed Sleep or authorized a retry");
   at(start+7237987);
   deliver(507,32,finalExit,"<Data Name='IsCsSessionInProgressOnExit'>false</Data>"
    "<Data Name='SleepEntered'>false</Data><Data Name='SleepDurationInUs'>0</Data>"
    "<Data Name='DurationInUs'>472521</Data><Data Name='ScreenOffDurationInUs'>473570</Data>");
   at(start+7237989);handle507Native(32,finalExit);
   check(!requestCount&&sgSleepRetryActive()==(control>=2),
         "Win5 162101: final exit did not apply the non-user wake setting");
  }
  std::vector<json> accounting;
  for(const auto& [name,detail]:facts){
   check(name!="s0-long-screen-off-not-entered","Win5 162101: display span or zero-length tail was treated as a long interval without Sleep");
   if(name=="s0-low-power-residency")accounting.push_back(detail.at("values"));
  }
  check(accounting.size()==(hasAccounting?2u:0u),"Win5 162101: display alone fabricated Windows Sleep accounting or a segment was lost");
  if(hasAccounting){
   check(accounting[0].at("IsCsSessionInProgressOnExit")==true&&accounting[0].at("SleepEntered")==true&&
         accounting[0].at("SleepDurationInUs")==7237001006ULL&&accounting[1].at("IsCsSessionInProgressOnExit")==false&&
         accounting[1].at("SleepEntered")==false&&accounting[1].at("SleepDurationInUs")==0,
         "Win5 162101: positive Sleep accounting and the final no-Sleep segment must remain distinct");
  }
  if(control==3){
   at(start+7238000);deliver(507,1,nowFile,"<Data Name='IsCsSessionInProgressOnExit'>false</Data>");
  }
  if(timerDue)dispatch();
  if(classificationTimerDue){at((std::max)(classificationTimerDue,nowTick));sgResumeClassificationTick();}
  drainActualWake();
  check(requestCount==(control==2?1:0),"Win5 162101: final sender ignored the setting or a newer button-wake veto");
  if(control!=2)check(!sgSleepRetryActive()&&!frozen,"Win5 162101: canceled wake retained the old recovery or repair");
 }
 passed("win5-162101-relight-after-sleep-split");
}
static void joinWin5ManualWithoutResidency(){
 const auto deliver=[](int id,int reason,ULONGLONG stamp){
  joinKernelXml=timeoutXml(id,reason,stamp);
  if(id==507)joinKernelXml.insert(joinKernelXml.find("</EventData>"),
   "<Data Name=\"SleepEntered\">false</Data><Data Name=\"SleepDurationInUs\">0</Data>"
   "<Data Name=\"ScreenOffDurationInUs\">8232626</Data>");
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 };
 for(const bool queuedEntry:{false,true}){
  baseCycle(true,false);const auto origin=nowFile,start=nowTick,gen=generation;
  deliver(506,1,origin);
  if(!queuedEntry)handle506(1,origin);
  at(start+8233);resumeAutomatic();resumeInteractive();drainActualWake();
  const auto wake=origin+82326260ULL;deliver(507,1,wake);
  check(!sgSleepTimeoutSuccessAfter(origin),"Win5 223310: no-sleep manual exit counted as Windows completion");
  handle507Native(1,wake);drainActualWake();
  if(queuedEntry)handle506(1,origin);
  deliver(507,1,wake);handle507Native(1,wake);drainActualWake();
  at(start+240001);sgSleepTimeoutTick();if(timerDue)dispatch();
  check(!requestCount&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&!timeoutTimerDue,
        "Win5 223310: manual abort or duplicate issued automatic sleep");
  check(!frozen&&resumeCount==1&&generation==gen&&g_powerLifecycle.load()==PowerLifecycle::Ready,
        "Win5 223310: manual abort did not restore the exact lease and Ready once");
 }
 // A bad original timestamp may veto work in this callback's current cycle.
 // It must not cancel a subsequent original sleep request.
 baseCycle(false,false);const auto wake=nowFile,scanTick=nowTick;
 deliver(507,1,wake+100000000ULL);
 at(scanTick+1);const auto next=nowFile;
 deliver(506,1,next);handle506(1,next);
 check(g_sgLastPowerButtonSleepIntentFileTime.load()==next&&sgSleepTimeoutOriginalIntent()==next,
       "manual future stamp: callback veto canceled a newer original 506");
 check(!sgUserWakeCancelsSleepIntent(next,g_sgLastPowerButtonWakeEventFileTime.load())&&
       !sgSleepTimeoutSuccessAfter(next),"manual future stamp: bad evidence leaked to successor");
 passed("win5-223310-manual-exit-without-residency");
}
static void joinManualWakeJournal506(){
 for(const unsigned mode:{0u,1u,2u,3u}){
  baseCycle(true,false);
  const auto origin=nowFile,start=nowTick,gen=generation;
  joinKernelXml=timeoutXml(506,1,origin);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  handle506(1,origin);
  at(start+8233);resumeAutomatic();resumeInteractive();drainActualWake();
  const auto wake=origin+82326260ULL;
  joinKernelXml=timeoutXml(507,1,wake);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  const auto originalPhase=g_powerLifecycle.load();
  const auto queued=actualWakeQueue.size();const auto returned=resumeCount;
  const auto published=g_sgLatestSleepEntryFileTime.load();
  const auto seq=g_sleepPowerDispatch.observedSleepBoundarySequence();
  const auto serial=g_sharedPowerSuspendSerial.load();
  check(frozen&&sgResumeClassificationOwned(gen),"manual wake journal: missing held classification and lease");
  joinCleanupFactEvent="s0-user-wake-accepted";joinCleanupFactSource.clear();
  joinCleanupFactFired=false;
  if(mode==1)joinCleanupFactHook=[]{sgSleepTimeoutRecordKernel(506,1,nowFile,currentPowerGeneration());};
  if(mode==2)joinCleanupFactHook=[]{sgSleepTimeoutRecordKernel(506,12,nowFile,currentPowerGeneration());};
  if(mode==3)joinCleanupFactHook=[]{sgSleepTimeoutRecordKernel(506,1,g_sgOriginalPowerButtonWakeFileTime.load(),currentPowerGeneration());};
  at(start+8234);
  const auto before=facts.size();
  handle507Native(1,wake);
  const auto stops=std::count_if(facts.begin()+before,facts.end(),[](const auto& row){return
   row.first=="s0-user-wake-delivery-superseded"&&row.second.at("stage")=="before-wake-recovery"&&
   row.second.at("automaticReplay")==false;});
  check(stops==(mode==1?1:0),"manual wake journal: stop diagnostic did not match revoked delivery");
  check(joinCleanupFactFired==(mode!=0)&&!joinCleanupFactHook&&generation==gen&&
        g_sgLatestSleepEntryFileTime.load()==published&&g_sleepPowerDispatch.observedSleepBoundarySequence()==seq&&
        g_sharedPowerSuspendSerial.load()==serial,"manual wake journal: did not isolate journal-only entry at the accepted receipt");
  if(mode==1){
   check(g_sgKernelCycles.latest().entry.at>wake,"manual wake journal: successor missing");
   check(frozen&&resumeCount==returned&&actualWakeQueue.size()==queued&&g_powerLifecycle.load()==originalPhase&&
         sgResumeClassificationOwned(gen),"manual wake journal: old accepted wake finished successor classification or queued recovery");
  }else{
   drainActualWake();
   check(!frozen&&resumeCount==returned+1&&g_powerLifecycle.load()==PowerLifecycle::Ready,
         "manual wake journal: unchanged, idle, or earlier 506 suppressed valid recovery");
  }
  check(requestCount==0,"manual wake journal: sent an automatic power request");
 }
 for(const bool successor:{false,true}){
  JoinRepairHooksScope hooks;
  joinNew506Arm(0,0);
  at(nowTick+1);const auto wake=nowFile;
  joinKernelXml=timeoutXml(507,1,wake);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(sgSleepRetryActive(),"manual retry journal: wake callback did not leave the GUI abort pending");
  const auto queued=actualWakeQueue.size(),returned=static_cast<size_t>(resumeCount),before=facts.size();
  const auto oldPhase=g_powerLifecycle.load();
  const bool paused=frozen;
  joinCleanupFactEvent="s0-sleep-retry-canceled-user-wake";joinCleanupFactSource.clear();
  joinCleanupFactFired=false;
  if(successor)joinCleanupFactHook=[]{sgSleepTimeoutRecordKernel(506,1,nowFile,currentPowerGeneration());};
  at(nowTick+1);handle507Native(1,wake);drainActualWake();
  const auto stops=std::count_if(facts.begin()+before,facts.end(),[](const auto& row){return
   row.first=="s0-user-wake-delivery-superseded"&&row.second.at("stage")=="before-retry-abort";});
  check(joinCleanupFactFired==successor&&!joinCleanupFactHook&&stops==(successor?1:0),
        "manual retry journal: did not reach intended revocation stage");
  if(successor)check(sgSleepRetryActive()&&actualWakeQueue.size()==queued&&resumeCount==returned&&frozen==paused&&
       g_powerLifecycle.load()==oldPhase,"manual retry journal: old abort altered the successor");
  else check(!sgSleepRetryActive()&&!frozen&&g_powerLifecycle.load()==PowerLifecycle::Ready,
       "manual retry journal: original manual wake no longer cancels its retry");
  check(!requestCount,"manual retry journal: sent an automatic power request");
 }
 passed("manual-wake-accepted-journal-only-successor");
}
static void joinDirectManualWakeJournal506(){
 for(const unsigned mode:{0u,1u,2u,3u,4u}){
  JoinRepairHooksScope hooks;
  baseCycle(true,false);
  const auto origin=nowFile,start=nowTick,gen=generation;
  joinKernelXml=timeoutXml(506,1,origin);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  handle506(1,origin);
  at(start+8233);const auto wake=nowFile;
  joinKernelXml=timeoutXml(507,1,wake);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(frozen&&!sgResumeClassificationOwned(gen)&&!sgSleepRetryActive(),"direct manual 507: not on direct wake route");
  const auto phase=g_powerLifecycle.load();const auto active=g_sgModernStandbyActive;
  const auto classified=g_sgModernWakeClassified;const auto tick=g_sgModernWakeClassifiedTick;
  const auto queued=actualWakeQueue.size();const auto returned=resumeCount;
  const auto published=g_sgLatestSleepEntryFileTime.load();const auto seq=g_sleepPowerDispatch.observedSleepBoundarySequence();
  joinCleanupFactEvent="s0-wake-classified";joinCleanupFactSource.clear();joinCleanupFactFired=false;
  const auto successor=[] {sgSleepTimeoutRecordKernel(506,1,nowFile,currentPowerGeneration());};
  if(mode==1)joinCleanupFactHook=successor;
  if(mode==2)joinCleanupFactHook=[]{sgSleepTimeoutRecordKernel(506,12,nowFile,currentPowerGeneration());};
  if(mode==3)joinCleanupFactHook=[]{sgSleepTimeoutRecordKernel(506,1,g_sgOriginalPowerButtonWakeFileTime.load(),currentPowerGeneration());};
  if(mode==4)joinResumeIpcHook=successor;
  at(start+8234);handle507Native(1,wake);
  check(joinCleanupFactFired==(mode>=1&&mode<=3)&&!joinCleanupFactHook&&!joinResumeIpcHook&&generation==gen&&
        g_sgLatestSleepEntryFileTime.load()==published&&g_sleepPowerDispatch.observedSleepBoundarySequence()==seq,
        "direct manual 507: fixture did not isolate journal-only successor");
  if(mode==1||mode==4){
   check(g_sgKernelCycles.latest().entry.at>wake,"direct manual 507: newer original entry not retained");
   check(frozen&&resumeCount==returned&&actualWakeQueue.size()==queued,"direct manual 507: superseded wake queued recovery for successor");
   if(mode==1)check(g_powerLifecycle.load()==phase&&g_sgModernStandbyActive==active&&g_sgModernWakeClassified==classified&&
                    g_sgModernWakeClassifiedTick==tick,"direct manual 507: stale classification changed successor state");
  }else{
   drainActualWake();
   check(!frozen&&resumeCount==returned+1&&g_powerLifecycle.load()==PowerLifecycle::Ready,
         "direct manual 507: absent, display-idle or equal 506 blocked valid recovery");
  }
  check(!requestCount,"direct manual 507: a wake attempted to send sleep");
 }
 passed("manual-wake-direct-classifier-journal-only-successor");
}
static void joinInterruptedEntryOriginalCutoff(){
 for(const bool successor:{false,true}){
  JoinRepairHooksScope hooks;
  baseCycle(true,false);
  const auto origin=nowFile,start=nowTick;
  originalEntry(origin);handle506(1,origin);
  at(start+1900);const auto exit=nowFile;
  joinKernelXml=timeoutXml(507,7,exit,false);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  at(start+2100); // delivery is after the successor's original time
  const auto before=requestCount;const auto spent=g_sgAutomaticSleepBudget.requests();
  const auto published=g_sgLatestSleepEntryFileTime.load();
  if(successor)joinInitialArmHook=[] {
   const auto next=g_sgLastKernel507EventFileTime.load()+1;
   sgSleepTimeoutRecordKernel(506,1,next,currentPowerGeneration());
  };
  handle507Native(7,exit);
  if(successor){
   check(!joinInitialArmHook&&g_sgLatestSleepEntryFileTime.load()==published&&g_sgKernelCycles.latest().entry.at==exit+1,
         "entry repair cutoff: successor must first arrive only in the original journal during admission");
   check(!sgSleepRetryActive()&&!timerDue&&requestCount==before&&g_sgAutomaticSleepBudget.requests()==spent,
         "entry repair cutoff: a later original 506 did not cancel the older 507 admission");
  }else{
   check(sgSleepRetryActive()&&timerDue,"entry repair cutoff: valid original interrupted entry did not retain its retry");
   dispatch();check(requestCount==before+1,"entry repair cutoff: valid original interrupted entry lost its send");
  }
 }
 passed("entry-repair-cutoff-original-507-before-successor-506");
}
// Win5 original XML records 16047/16051: replay their time difference and
// closed, zero-residency fields, not an inference about either human action.
static void joinWin5ShortClosedManualVeto(){
 for(const bool delayedDelivery:{false,true}){
  baseCycle(true,false);
  g_sgRetrySleepTimeout=true;
  const auto origin=nowFile,start=nowTick,gen=generation;
  const auto emit=[](int id,ULONGLONG stamp){
   joinKernelXml=timeoutXml(id,1,stamp);
   if(id==507)joinKernelXml.insert(joinKernelXml.find("</EventData>"),
    "<Data Name=\"SleepEntered\">false</Data><Data Name=\"IsCsSessionInProgressOnExit\">false</Data>"
    "<Data Name=\"DurationInUs\">1249547</Data><Data Name=\"SleepDurationInUs\">0</Data>"
    "<Data Name=\"DripsResidencyInUs\">0</Data><Data Name=\"HwDripsResidencyInUs\">0</Data>");
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  };
  emit(506,origin);handle506(1,origin);
  check(sgSleepTimeoutOriginalIntent()==origin,"short manual: original timeout witness not admitted");
  at(start+1);sgObserveEntryFailureDisplay(0,"fixture-off");
  at(start+1247);sgObserveEntryFailureDisplay(1,"fixture-on");
  check(monitorTimerDue>nowTick,"short manual: monitor failure timer not armed");
  at(start+1248);
  const auto wake=origin+12479991ULL;
  emit(507,wake);
  check(g_sgOriginalPowerButtonWakeFileTime.load()==wake,"short manual: callback did not preserve the original veto timestamp");
  if(delayedDelivery){
   at(monitorTimerDue);sgMonitorEntryFailureTick();
   check(!requestCount&&!sgSleepRetryActive()&&!timerDue,
    "short manual: monitor fallback armed a retry ahead of delayed window delivery");
  }
  handle507Native(1,wake);drainActualWake();
  handle507Native(1,wake);drainActualWake();
  at(start+240001);sgSleepTimeoutTick();
  check(!requestCount&&!g_sgAutomaticSleepBudget.requests()&&!sgSleepRetryActive()&&!timerDue&&
    !timeoutTimerDue&&!monitorTimerDue&&generation==gen&&!frozen&&resumeCount==1,
    "short manual: old timeout or duplicate wake retried or misreturned the game lease");
  std::cout<<"WIN5_SHORT_MANUAL "<<json{{"delayedDelivery",delayedDelivery},{"requests",requestCount},
   {"releasedLeases",resumeCount},{"windowsEventInterval100ns",wake-origin}}.dump()<<"\n";
 }
 passed("win5-short-closed-manual-veto-before-late-window");
}
static void joinManualWakeCloseThroughOriginal(){
 for(const bool held:{false,true})for(const bool provisional:{false,true}){
  baseCycle(true,false);
  const auto origin=nowFile,start=nowTick,gen=generation;
  const auto emit=[](int id,ULONGLONG stamp){
   joinKernelXml=timeoutXml(id,1,stamp);
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  };
  emit(506,origin);handle506(1,origin);
  at(start+8100);
  if(held){resumeAutomatic();resumeInteractive();drainActualWake();}
  check(frozen&&sgResumeClassificationOwned(gen)==held,"manual close cutoff: wrong selected wake branch");
  at(start+8233);const auto wake=nowFile;emit(507,wake);
  // Physical successor entry has already happened in original time, but its
  // kernel callback and window delivery are both late. No pre-commit journal
  // look-up in the old manual wake can see it yet.
  at(start+9600);const auto successor=nowFile;
  at(start+10000);
  if(provisional)g_sgLastPowerButtonSleepIntentFileTime=nowFile; // late PBT collection, exact 506 and 507 already retained
  handle507Native(1,wake);drainActualWake();
  check(!frozen&&resumeCount==1&&g_powerLifecycle.load()==PowerLifecycle::Ready,
        "manual close cutoff: valid original wake did not restore old game lease");
  check(!g_sgLastPowerButtonSleepIntentFileTime.load()&&g_sgClosedSleepIntentFileTime.load()==wake,
        "manual close cutoff: admitted provisional intent not cleared exactly through original wake");
  emit(506,successor);handle506(1,successor);
  check(g_sgClosedSleepIntentFileTime.load()<successor&&g_sgLastPowerButtonSleepIntentFileTime.load()==successor&&
        sgSleepTimeoutOriginalIntent()==successor,"manual close cutoff: collector time swallowed delayed new physical 506");
  check(!requestCount,"manual close cutoff: unsolicited sleep request");
 }
 passed("manual-wake-closes-only-through-original-507");
}
static void joinG3EFiveSecondWakeTail(){
 const auto deliver=[](int id,int reason,ULONGLONG stamp,const std::string& fields={}){
  joinKernelXml=timeoutXml(id,reason,stamp);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),fields);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
 };
 // Kernel ingress records 506 in the journal before it can publish the
 // atomic timestamp under the coordinator Ready mutex. Exercise that gap.
 for(const auto target:{4,5})for(const int order:{1,0,-1}){
  baseCycle(false,false);
  g_sgKernelCycles.reset();g_sgOriginalHibernateIngress={};
  g_sgLastLiveKernelExit=g_sgLastRecoveredKernelExit=0;g_sgKernelSystemWake=0;
  at(nowTick+2000);
  const auto event=nowFile-10000ULL;
  const auto atomicEntry=g_sgLatestSleepEntryFileTime.load();
  const auto pendingEntry=order>0?event+1:order==0?event:event-1;
  sgSleepTimeoutRecordKernel(506,1,pendingEntry,currentPowerGeneration());
  check(g_sgLatestSleepEntryFileTime.load()==atomicEntry&&atomicEntry<event&&
        g_sgKernelCycles.latest().entry.at==pendingEntry,"107 test isolates the pre-publication journal boundary");
  const auto posts=joinKernelPosts;
  const auto revision=ymcc::sleeppower::nativeWakeFacts.snapshot().revision;
  deliver(107,target,event,target==4?
    "<Data Name='TargetState'>4</Data><Data Name='EffectiveState'>4</Data>":
    "<Data Name='TargetState'>5</Data><Data Name='EffectiveState'>5</Data>");
  check(sgSleepTimeoutSuccessfulExitTime()==(order<0?event:0),
        "107 may settle an existing deadline only when newer than the observed 506");
  if(order>=0||target==4)
   check(joinKernelPosts==posts&&ymcc::sleeppower::nativeWakeFacts.snapshot().revision==revision,
         "S3 or superseded 107 cannot publish a full wake or post a consumer message");
  else
   check(joinKernelPosts==posts+1,"current S4 107 still posts its original consumer message");
  if(target==5&&order>0){
   const auto accepted=g_sgAcceptedS4WakeFileTime;
   handleS4(currentPowerGeneration(),static_cast<LPARAM>(event));
   check(g_sgAcceptedS4WakeFileTime==accepted,"queued S4 107 cannot accept wake across a newer journal-only 506");
  }
  std::cout<<"CLASSIC_107_PENDING_506 "<<json{{"targetState",target},{"entryOrder",order},
    {"settled",sgSleepTimeoutSuccessfulExitTime()==event},{"wakePosted",joinKernelPosts!=posts},
    {"windowChecked",target==5&&order>0}}.dump()<<"\n";
 }
 // Reason=20 is a Windows handoff, not a completed hibernate. Test the
 // same journal-vs-watermark gap without mistaking native Suspend for a veto.
 for(const int order:{1,0,-1}){
  baseCycle(false,false);g_sgKernelCycles.reset();g_sgOriginalHibernateIngress={};
  g_sgLastLiveKernelExit=g_sgLastRecoveredKernelExit=0;g_sgKernelSystemWake=0;
  joinKernelHandoffRejections.clear();at(nowTick+2000);
  const auto handoff=nowFile-10000ULL;
  const auto beforeEntry=g_sgLatestSleepEntryFileTime.load();
  const auto pendingEntry=order>0?handoff+1:order==0?handoff:handoff-1;
  sgSleepTimeoutRecordKernel(506,1,pendingEntry,currentPowerGeneration());
  check(g_sgLatestSleepEntryFileTime.load()==beforeEntry&&beforeEntry<handoff&&
        g_sgKernelCycles.latest().entry.at==pendingEntry,"handoff isolates original 506 before watermark publication");
  const auto posts=joinKernelPosts;
  const auto revision=ymcc::sleeppower::nativeWakeFacts.snapshot().revision;
  const auto latestExit=g_sgLastKernel507EventFileTime.load();
  deliver(507,20,handoff);
  check(sgSleepTimeoutSuccessfulExitTime()==(order>0?0:handoff)&&joinKernelPosts==posts+(order>0?0:1),
        "late handoff cannot settle or post across a newer journal-only entry");
  check(ymcc::sleeppower::nativeWakeFacts.snapshot().revision==revision&&
        !sgKernelEventSupersededByS4(currentPowerGeneration(),handoff),
        "Reason=20 cannot manufacture completed S4 evidence");
  if(order>0){
   check(g_sgLastLiveKernelExit==0&&g_sgLastKernel507EventFileTime.load()==latestExit,
         "stale Reason=20 cannot advance the live 507 high-water mark");
   check(joinKernelHandoffRejections.size()==1&&
         joinKernelHandoffRejections.front().at("latestEntryFileTime100ns")==pendingEntry&&
         joinKernelHandoffRejections.front().at("eventFileTime100ns")==handoff,
         "handoff rejection must retain exact newer journal and old exit times");
  }else check(joinKernelHandoffRejections.empty(),"matching/older journal entry does not retire a current Windows handoff");
  std::cout<<"HANDOFF_507_PENDING_506 "<<json{{"entryOrder",order},{"settled",sgSleepTimeoutSuccessfulExitTime()==handoff},
    {"handoffPosted",joinKernelPosts!=posts},{"rejected",!joinKernelHandoffRejections.empty()}}.dump()<<"\n";
 }
 // Journal rendering occurs after early settlement. The remaining window
 // delivery must not forward a handoff across a now-observed successor.
 for(const int boundary:{1,2,3,0}){
  baseCycle(false,false);g_sgKernelCycles.reset();g_sgOriginalHibernateIngress={};
  g_sgLastLiveKernelExit=g_sgLastRecoveredKernelExit=0;g_sgKernelSystemWake=0;
  joinKernelHandoffRejections.clear();at(nowTick+2000);
  const auto handoff=nowFile-10000ULL;
  const auto originalGeneration=currentPowerGeneration();
  const auto published=g_sgLatestSleepEntryFileTime.load();
  const auto posts=joinKernelS0Posts;
  const auto otherConsumers=joinKernelOtherConsumers;
  bool journalHookRan=false,abnormalHookRan=false;
  if(boundary==3)joinKernelDuringAbnormal=[&]{
   abnormalHookRan=true;sgSleepTimeoutRecordKernel(506,1,handoff+1,originalGeneration);
  };
  joinKernelBeforeJournal=[&]{
   journalHookRan=true;
   if(boundary==1)sgSleepTimeoutRecordKernel(506,1,handoff+1,originalGeneration);
   if(boundary==2)++generation;
  };
  deliver(507,20,handoff);
  check(journalHookRan&&g_sgLatestSleepEntryFileTime.load()==published,
        "Reason=20 delivery race injection did not run at the journal boundary");
  check(abnormalHookRan==(boundary==3)&&joinKernelOtherConsumers==otherConsumers+((boundary==3||boundary==0)?1:0),
        "Reason=20 delivery respects the boundary before each consumer");
  check(joinKernelS0Posts==posts+(boundary==0?1:0),
        "Reason=20 cannot post after journal work observes a successor entry or generation");
  check(sgSleepTimeoutSuccessfulExitTime()==handoff,
        "suppressing late delivery does not roll back already-valid settlement");
  check(joinKernelHandoffRejections.size()==(boundary==0?0:1),"late handoff diagnostics must match rejection");
  if(boundary)check(joinKernelHandoffRejections.front().at("reason")==
        (boundary==2?"retired-native-generation":"newer-original-kernel-sleep-entry")&&
        joinKernelHandoffRejections.front().at("stage")==
        (boundary==3?"before-window-post":"before-consumer-delivery"),
        "late handoff rejection preserves its authoritative cause");
  std::cout<<"HANDOFF_507_LATE_DELIVERY "<<json{{"boundary",boundary},
    {"handoffPosted",joinKernelS0Posts!=posts},{"settled",sgSleepTimeoutSuccessfulExitTime()==handoff}}.dump()<<"\n";
 }
 // Original FILETIME offsets from 134397503457067747, journal lines 831, 850, 871.
 constexpr ULONGLONG continuedOffset=72203914185ULL,reentryOffset=72203925308ULL,exitOffset=72254754019ULL;
 bool admissionContract=true,dispatchContract=true;
 enum Control { Off, On, ManualAfter, NoCounters, NoSleepProof, MissingTail, DistantTail,
                NewEntry, NewSuspend, LateManualAtDispatch, NewEntryAtDispatch, HandoffAfter, HandoffBeforeLatestEntry, HandoffBeforeNativeSuspend, S4After, S4BeforeLatestEntry, S4AtLatestEntry,
                S4BeforeNativeSuspend, S4UnknownSuspendTime, S3After, S3Readback, S3ReadbackRevoked, S3Mismatched, S3Future, S3BeforeOrigin, S3BeforeLatestEntry, S3BeforeNativeSuspend, S3AtLatestEntry, S3AtNativeSuspend, S3UnknownSuspendTime, UnknownEntry, ReorderedTail,
                WrongOriginExit, WrongTailExit, WrongTailBoot };
 for(const auto control:{Off,On,ManualAfter,NoCounters,NoSleepProof,MissingTail,DistantTail,
                       NewEntry,NewSuspend,LateManualAtDispatch,NewEntryAtDispatch,HandoffAfter,HandoffBeforeLatestEntry,HandoffBeforeNativeSuspend,S4After,S4BeforeLatestEntry,S4AtLatestEntry,
                       S4BeforeNativeSuspend,S4UnknownSuspendTime,S3After,S3Readback,S3ReadbackRevoked,S3Mismatched,S3Future,S3BeforeOrigin,S3BeforeLatestEntry,S3BeforeNativeSuspend,S3AtLatestEntry,S3AtNativeSuspend,S3UnknownSuspendTime,UnknownEntry,ReorderedTail,
                       WrongOriginExit,WrongTailExit,WrongTailBoot}){
  const bool enabled=control!=Off, optionalMissing=control==NoCounters;
  const bool identityConflict=control==WrongOriginExit||control==WrongTailExit||control==WrongTailBoot;
  const auto identity=[&](int boot,int scenario){return optionalMissing?std::string{}:
   "<Data Name='BootId'>"+std::to_string(boot)+"</Data><Data Name='ScenarioInstanceIdV2'>"+
   std::to_string(scenario)+"</Data>";};
  baseCycle(true,enabled);const auto origin=nowFile,start=nowTick;
  g_sgOriginalHibernateIngress={}; // Each archive replay represents a separate Native process.
  g_sgLastLiveKernelExit=0;g_sgLastRecoveredKernelExit=0;
  joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
  at(start+16);if(control!=ReorderedTail)sgObserveSleepSessionDisplay(1,0);
  at(start+7220410);deliver(506,1,origin,identity(1,30));
  at(start+7220563);resumeAutomatic();resumeInteractive();drainActualWake();
  at(start+7220588);handle506(1,origin);
  const std::string optional=optionalMissing?"":
    "<Data Name='DripsResidencyInUs'>7175642600</Data><Data Name='HwDripsResidencyInUs'>7171192509</Data>"
    "<Data Name='EnergyDrain'>201</Data>";
  at(start+7221380);
  const auto tail=origin+reentryOffset+(control==DistantTail?2000000ULL:0);
  const auto tailIdentity=identity(control==WrongTailBoot?2:1,31);
  if(control==ReorderedTail){deliver(506,55,tail,tailIdentity);handle506(55,tail);}
  const std::string sleep=control==NoSleepProof?
    "<Data Name='SleepEntered'>false</Data><Data Name='SleepDurationInUs'>0</Data>":
    "<Data Name='SleepEntered'>true</Data><Data Name='SleepDurationInUs'>7220340182</Data>";
  deliver(507,55,origin+continuedOffset,
    "<Data Name='PowerStateAc'>false</Data><Data Name='IsCsSessionInProgressOnExit'>true</Data>"+sleep+
    "<Data Name='DurationInUs'>7220391475</Data><Data Name='ScreenOffDurationInUs'>51057</Data>"+optional+
    identity(1,control==WrongOriginExit?29:30));
  at(start+7221383);
  if(control!=MissingTail&&control!=ReorderedTail){deliver(506,55,tail,tailIdentity);handle506(55,tail);}
  if(control==UnknownEntry)deliver(506,-1,0);
  if(classificationTimerDue){at((std::max)(classificationTimerDue,nowTick));sgResumeClassificationTick();drainActualWake();}
  check(sgSleepTimeoutSuccessAfter(origin)==(control!=NoSleepProof)&&!requestCount&&!sgSleepRetryActive(),
        "G3E: continuing phase lost actual Sleep or queued a request");
  at(start+7225420);handleSuspendAdmission();
  at(start+7225731);if(control!=ReorderedTail)sgObserveSleepSessionDisplay(0,1);
  resumeAutomatic();resumeInteractive();drainActualWake();
  check(!requestCount&&!sgSleepRetryActive(),"G3E: relight or PBT alone authorized retry");
  at(start+7226452);deliver(507,32,origin+exitOffset,
    "<Data Name='PowerStateAc'>false</Data><Data Name='IsCsSessionInProgressOnExit'>false</Data>"
    "<Data Name='SleepEntered'>false</Data><Data Name='SleepDurationInUs'>0</Data>"
    "<Data Name='DurationInUs'>5083507</Data><Data Name='ScreenOffDurationInUs'>5084586</Data>"+
    identity(1,control==WrongTailExit?32:31));
  at(start+7226454);
  if(control==NewEntry)deliver(506,3,origin+exitOffset+1);
  handle507Native(32,origin+exitOffset);
  const bool admitted=sgSleepRetryActive();
  const bool qualifies=enabled&&control!=NoSleepProof&&control!=MissingTail&&control!=DistantTail&&
     control!=NewEntry&&control!=UnknownEntry&&!identityConflict;
  admissionContract=admissionContract&&!requestCount&&admitted==qualifies;
  ULONGLONG suppressedAgeMs=0;
  unsigned accounting=0,matchedRelights=0;
  for(const auto& [name,detail]:facts){
   check(name!="s0-long-screen-off-not-entered"&&name!="s0-long-screen-off-ac-segment-not-entered",
         "G3E: five-second tail replaced the preceding two hours of Sleep");
   if(name=="external-device-wake-suppressed")suppressedAgeMs=detail.at("intentAgeMs").get<ULONGLONG>();
   if(name=="s0-session-display-relit"){
    check(detail.at("powerActionAuthorized")==false&&detail.at("userWakeProvenByDisplay")==false,
          "G3E: display evidence supplied power authority");
    if(detail.at("kernelExitObserved")==true){
     check(detail.at("originalHumanIntent100ns")==origin&&detail.at("kernelExitFileTime100ns")==origin+exitOffset&&
           detail.at("kernelExitReason")==32,"G3E: relight attached to the wrong original sleep or final exit");
     ++matchedRelights;
    }
   }
   if(name=="s0-low-power-residency"){
    const auto& values=detail.at("values");
    const bool entered=!accounting&&control!=NoSleepProof;
    check(values.at("SleepEntered")==entered&&values.at("SleepDurationInUs")== (entered?7220340182ULL:0ULL),
          "G3E: initial Sleep and short tail were not preserved independently");
    check(!values.contains("BatteryRemainingCapacityOnExit"),"G3E: missing battery capacity was fabricated");
    if(optionalMissing)check(!values.contains("DripsResidencyInUs")&&!values.contains("EnergyDrain"),"G3E: absent optional counters were fabricated");
    ++accounting;
   }
  }
  check(accounting==2&&matchedRelights<=1,"G3E: expected separate Windows accounting and at most one matched display relight");
  if(control==ReorderedTail)check(!matchedRelights,"G3E: proof without display input fabricated a relight");
  else if(control==Off||qualifies)check(matchedRelights==1,"G3E: valid chain lost its independent display evidence");
  if(control==ManualAfter){at(start+7226460);deliver(507,1,nowFile,"<Data Name='IsCsSessionInProgressOnExit'>false</Data>");}
  if(control==HandoffAfter||control==HandoffBeforeLatestEntry||control==HandoffBeforeNativeSuspend){
   at(start+7226460);
   const auto handoff=control==HandoffBeforeLatestEntry?tail-1:
      control==HandoffBeforeNativeSuspend?nowFile-1:nowFile;
   if(control==HandoffBeforeNativeSuspend)
    g_sleepPowerDispatch.callback(PBT_APMSUSPEND,nowTick,[](const auto&){return true;},nowFile);
   const auto beforeSuccess=sgSleepTimeoutSuccessfulExitTime();
   const auto beforeLive=g_sgLastLiveKernelExit;
   const auto beforeExit=g_sgLastKernel507EventFileTime.load();
   const auto beforePosts=joinKernelPosts;
   const auto beforeRevision=ymcc::sleeppower::nativeWakeFacts.snapshot().revision;
   joinKernelHandoffRejections.clear();
   deliver(507,20,handoff);
   if(control!=HandoffBeforeLatestEntry){
    check(joinKernelHandoffRejections.empty(),"current Windows handoff must not log a rejection");
    check(sgSleepTimeoutSuccessfulExitTime()==handoff,
          "current Windows handoff must veto retry even if its native Suspend was delivered first");
    check(joinKernelPosts==beforePosts+1,
          "current handoff keeps its original direct window delivery; it is not a completed S4");
   }else{
    check(sgSleepTimeoutSuccessfulExitTime()==beforeSuccess,
          "stale Windows handoff must not settle the newer repair cycle");
    check(g_sgLastLiveKernelExit==beforeLive&&g_sgLastKernel507EventFileTime==beforeExit&&joinKernelPosts==beforePosts,
          "stale Windows handoff must not update exit ingress or post a wake");
    const auto expected=json{{"reason","newer-original-kernel-sleep-entry"},
      {"eventFileTime100ns",handoff},{"latestEntryFileTime100ns",tail},
      {"callbackGeneration",currentPowerGeneration()},{"generation",currentPowerGeneration()},
      {"stage","before-commit"},{"detailLogsRequired",false},{"mandatoryEvidence",true}};
    check(joinKernelHandoffRejections.size()==1&&joinKernelHandoffRejections.front()==expected,
          "stale handoff must log the exact original-time rejection evidence");
    std::cout<<"G3E_HANDOFF_DIAGNOSTIC "<<joinKernelHandoffRejections.front().dump()<<"\n";
   }
   check(ymcc::sleeppower::nativeWakeFacts.snapshot().revision==beforeRevision,
         "Windows handoff alone must not publish a completed S4 receipt");
  }
  if(control==S4After||control==S4BeforeLatestEntry||control==S4AtLatestEntry||
     control==S4BeforeNativeSuspend||control==S4UnknownSuspendTime){
   at(start+7226460);
   const auto event=control==S4BeforeLatestEntry?tail-1:control==S4AtLatestEntry?tail:
      control==S4BeforeNativeSuspend?nowFile-1:nowFile;
   if(control==S4BeforeNativeSuspend||control==S4UnknownSuspendTime)
    g_sleepPowerDispatch.callback(PBT_APMSUSPEND,nowTick,[](const auto&){return true;},
       control==S4UnknownSuspendTime?0:nowFile);
   const auto beforeSuccess=sgSleepTimeoutSuccessfulExitTime();
   const auto beforeRevision=ymcc::sleeppower::nativeWakeFacts.snapshot().revision;
   const auto beforeLive=g_sgLastLiveKernelExit;
   deliver(107,5,event,"<Data Name='TargetState'>5</Data>");
   if(control!=S4After){
    check(sgSleepTimeoutSuccessfulExitTime()==beforeSuccess,"stale S4 must not complete the current repair cycle");
    check(g_sgLastLiveKernelExit==beforeLive&&!sgKernelEventSupersededByS4(currentPowerGeneration(),event)&&
          ymcc::sleeppower::nativeWakeFacts.snapshot().revision==beforeRevision,
          "stale S4 must not publish shared wake evidence or supersede an exact exit");
   }
  }
  if(control==S3After||control==S3Mismatched||control==S3Future||control==S3BeforeOrigin||
     control==S3BeforeLatestEntry||control==S3BeforeNativeSuspend||control==S3AtLatestEntry||
     control==S3AtNativeSuspend||control==S3UnknownSuspendTime){
   at(start+7226460);
   const auto beforeWake=g_sgOriginalPowerButtonWakeFileTime.load();
   const auto beforeSystemWake=sgSleepTimeoutSuccessfulExitTime();
   const auto beforeMode=g_sgAutomaticSleepTarget.load();
   const auto event=control==S3Future?nowFile+1:control==S3BeforeOrigin?origin-1:
      control==S3BeforeLatestEntry?tail-1:control==S3AtLatestEntry?tail:
      control==S3BeforeNativeSuspend?nowFile-1:nowFile;
   if(control==S3BeforeNativeSuspend||control==S3AtNativeSuspend||control==S3UnknownSuspendTime)
    g_sleepPowerDispatch.callback(PBT_APMSUSPEND,nowTick,[](const auto&){return true;},
       control==S3UnknownSuspendTime?0:nowFile);
   const auto beforePosts=joinKernelPosts;
   const auto beforeConsumers=joinKernelOtherConsumers;
   const auto beforeRevision=ymcc::sleeppower::nativeWakeFacts.snapshot().revision;
   deliver(107,4,event,control==S3Mismatched?
    "<Data Name='TargetState'>4</Data><Data Name='EffectiveState'>5</Data>":
    "<Data Name='TargetState'>4</Data><Data Name='EffectiveState'>4</Data>");
   check(sgSleepTimeoutSuccessfulExitTime()==(control==S3After?event:beforeSystemWake),
         "classic 107 success fence did not follow original confirmed S3 evidence");
   check(g_sgOriginalPowerButtonWakeFileTime.load()==beforeWake&&g_sgAutomaticSleepTarget.load()==beforeMode,
         "classic 107 fabricated button intent or changed sender target");
   check(joinKernelPosts==beforePosts&&joinKernelOtherConsumers==beforeConsumers&&
         ymcc::sleeppower::nativeWakeFacts.snapshot().revision==beforeRevision,
         "live S3 evidence must not publish a wake receipt or release a consumer");
  }
  if(control==S3Readback||control==S3ReadbackRevoked){
   at(start+7226460);
   const auto entry=g_sgLatestSleepEntryFileTime.load();
   const auto boundary=g_sleepPowerDispatch.latestSleepBoundary();
   const auto serial=g_sharedPowerSuspendSerial.load();
   const auto beforeSystem=sgSleepTimeoutSuccessfulExitTime();
   const auto beforeButton=g_sgOriginalPowerButtonWakeFileTime.load();
   const auto beforePosts=joinKernelPosts;
   const auto beforeConsumers=joinKernelOtherConsumers;
   const auto beforeRevision=ymcc::sleeppower::nativeWakeFacts.snapshot().revision;
   auto xml107=timeoutXml(107,4,nowFile);
   xml107.insert(xml107.find("</EventData>"),"<Data Name='TargetState'>4</Data><Data Name='EffectiveState'>4</Data>");
   const auto xml506=timeoutXml(506,55,entry);
   timeoutSourceEvents={xml107};
   check(!sgReadOriginalKernelWake(entry,boundary.fileTime100ns,[]{return true;}).fact.at,
         "S3 history without the original 506 must not supply a veto");
   timeoutSourceEvents={xml107,xml506};
   check(!sgReadOriginalKernelWake(entry,nowFile,[]{return true;}).fact.at,
         "S3 history must not cross the current sleep boundary");
   auto sameTimeS4=timeoutXml(107,5,nowFile);
   sameTimeS4.insert(sameTimeS4.find("</EventData>"),"<Data Name='TargetState'>5</Data>");
   timeoutSourceEvents={xml107,sameTimeS4,xml506};
   check(!sgReadOriginalKernelWake(entry,boundary.fileTime100ns,[]{return true;}).fact.at,
         "ambiguous same-time 107 history must not supply a veto");
   timeoutSourceEvents={xml107,xml506};
   auto recovered=sgReadOriginalKernelWake(entry,boundary.fileTime100ns,[]{return true;});
   check(!recovered.error&&recovered.fact.id==107&&recovered.fact.target==4&&recovered.fact.at==nowFile&&
         recovered.xml==xml107&&timeoutSourceHandles.empty(),"scoped original S3 107 must survive history readback");
   SgOriginalWakeDelivery delivery{currentPowerGeneration(),entry,boundary.sequence,boundary.fileTime100ns,
      serial,recovered.fact,std::move(recovered.xml)};
   if(control==S3ReadbackRevoked)++g_sharedPowerSuspendSerial;
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,&delivery,nullptr);
   g_sharedPowerSuspendSerial=serial;
   using Admission=SgOriginalWakeDelivery::Admission;
   check(delivery.admission==(control==S3Readback?Admission::ClassicEvidenceOnly:Admission::Rejected)&&
         sgSleepTimeoutSuccessfulExitTime()==(control==S3Readback?nowFile:beforeSystem),
         "S3 readback must veto only with a current exact delivery receipt");
   check(g_sgOriginalPowerButtonWakeFileTime.load()==beforeButton&&joinKernelPosts==beforePosts&&
         joinKernelOtherConsumers==beforeConsumers&&ymcc::sleeppower::nativeWakeFacts.snapshot().revision==beforeRevision,
         "S3 readback must not publish user wake or release a consumer");
   timeoutSourceEvents.clear();
  }
  if(control==NewSuspend)joinInjectSuspendOnDispatch=true;
  if(control==LateManualAtDispatch)joinDispatchHook=[] {
   joinKernelXml=timeoutXml(507,1,g_sgLatestUserSleepEntryFileTime.load()+100000ULL);
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  };
  if(control==NewEntryAtDispatch)joinDispatchHook=[] {
   joinKernelXml=timeoutXml(506,3,g_sgLastKernel507EventFileTime.load()+1);
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  };
  if(timerDue)dispatch();
  if(classificationTimerDue){at((std::max)(classificationTimerDue,nowTick));sgResumeClassificationTick();}
  drainActualWake();
  const unsigned expected=control==On||control==NoCounters||control==ReorderedTail||
      control==S3Future||control==S3BeforeOrigin||control==S3BeforeLatestEntry||
      control==S3AtLatestEntry||control==S3ReadbackRevoked||
      control==S4BeforeLatestEntry||control==S4AtLatestEntry||control==HandoffBeforeLatestEntry?1:0;
  dispatchContract=dispatchContract&&requestCount==expected;
  std::cout<<"G3E_FIELD_CONTROL "<<json{{"control",static_cast<int>(control)},{"enabled",enabled},{"laterButtonWake",control==ManualAfter},
    {"omittedOptionalCounters",optionalMissing},{"admitted",admitted},{"suppressedAgeMs",suppressedAgeMs},
    {"matchedRelights",matchedRelights},{"requests",requestCount},{"expectedRequests",expected}}.dump()<<"\n";
 }
 check(admissionContract,"G3E: second PBT cycle changed non-user wake admission");
 check(dispatchContract,"G3E: wrong public dispatch count after final policy/veto");
 passed("g3e-142742-real-sleep-five-second-final-tail");
}
int main(int argc,char** argv){try{
 if(argc>2||(argc==2&&argv[1][0]==0)){std::cerr<<"unknown or empty joined selector\n";return 3;}
 const std::string selected=argc==2?argv[1]:"";const bool suffix=selected.rfind("from:",0)==0;
 const auto exact=suffix?selected.substr(5):selected;bool reached=false;unsigned selectedCount=0;
 std::vector<std::string> selectedNames;json joinedCaseBindings=json::array();
 const auto run=[&](const char* name,const std::function<void()>& body){if(exact==name)reached=true;if(!selected.empty()&&(suffix?!reached:exact!=name))return;++selectedCount;const auto before=resumeCases.size();body();check(resumeCases.size()==before+1,"joined selection must produce one original case");selectedNames.emplace_back(name);joinedCaseBindings.push_back(json{{"selector",name},{"case",resumeCases.back()}});};
 run("retry-timer-failure",joinRetryTimerFailure);
 run("completed-s0-timeout",joinWin5CompletedTimeout);
 run("win5-long-screen-off",joinWin5LongScreenOff);
 run("g3e-long-screen-off",joinG3ELongScreenOffAfterPowerChange);
 run("g3e-142742",joinG3EFiveSecondWakeTail);
 run("win5-111424-reason5",joinWin5ReasonFiveScreenOff);
 run("win5-180812-brief-sleep",[]{joinWin5BriefSleepScreenOff();});
 run("win5-180812-deadline-hold",[]{joinWin5BriefSleepScreenOff(true);});
 run("win5-relight-after-sleep-split",joinWin5RelightAfterSleepSplit);
 run("manual-s0-without-residency",joinWin5ManualWithoutResidency);
 run("manual-wake-journal-506",joinManualWakeJournal506);
 run("manual-wake-direct-journal-506",joinDirectManualWakeJournal506);
 run("win5-short-closed-manual-veto",joinWin5ShortClosedManualVeto);
 run("manual-wake-original-cutoff",joinManualWakeCloseThroughOriginal);
 run("entry-repair-original-cutoff",joinInterruptedEntryOriginalCutoff);
 run("field074830-timeout-reentry",joinField074830ReentryTimeout);
 run("field074830-new-suspend-veto",joinField074830NewBoundaryVeto);
 run("field074830-owner-matrix",joinField074830OwnerMatrix);
 run("field074830-replayed-interval",[]{joinField074830OwnerInterval(false);});
 run("field074830-fresh-interval",[]{joinField074830OwnerInterval(true);});
 run("owner-overlap-publication",[]{joinOwnerPublicationOverlap(false);});
 run("owner-overlap-vetoes",[]{joinOwnerPublicationOverlap(true);});
 run("owner-overdue-publication",[]{joinOwnerOverduePublication(false);});
 run("owner-overdue-entry-unconsumed",[]{joinOwnerOverduePublication(true);});
 run("owner-overdue-vetoes",joinOwnerOverdueVetoes);
 run("owner-source-timeout-off",[]{joinKernelDeliveryOrder("timeout-off");});
 run("owner-source-before-gui",[]{joinKernelDeliveryOrder("before-gui");});
 run("owner-source-before-receipt",[]{joinKernelDeliveryOrder("before-receipt");});
 run("duplicate-query-deadline",joinDuplicateQueryDeadline);
 run("retry-advance-exhaustion-observation",[]{joinRetryAdvanceObservation(true);});
 run("retry-advance-observation",[]{joinRetryAdvanceObservation();});
 run("return-public-observation",joinReturnPublicObservation);
 run("preparation-public-observation",joinPreparationPublicObservation);
 run("field-first-pid",[]{fieldScenario(false,true,0);});
 run("field-second-no-pid",[]{fieldScenario(false,false,1);});
 run("long-reason1-control",joinLongReason1Control);
 run("new-pbt-inside-sender",joinPendingDuringActualSender);
 run("new-suspend-before-old-timer",joinPendingBeforeOldTimer);
 run("exact-second-late-gui-2985537us",[]{fieldScenario(false,false,0,2985537ULL);});
 run("consumed-suspend-before-old-timer",joinConsumedSuspendBeforeOldTimer);
 run("duplicate-resume-before-retry",joinDuplicateResumeBeforeRetry);
 run("timeout-pbt-first",[]{timeoutObservationField(false);});
 run("timeout-late-original",[]{timeoutObservationField(true);});
#ifdef YMCC_TIMEOUT_OBSERVATION_ENABLE
 run("timeout-manual475",timeoutObservationManual475);
 run("timeout-source-dispatch-horizon",timeoutObservationDispatchHorizon);
 run("timeout-veto-manual",[]{timeoutObservationVeto("manual");});
 run("timeout-veto-success",[]{timeoutObservationVeto("success");});
 run("timeout-veto-off",[]{timeoutObservationVeto("off");});
 run("timeout-veto-exit",[]{timeoutObservationVeto("exit");});
 run("timeout-veto-generation",[]{timeoutObservationVeto("generation");});
 run("timeout-veto-new-pbt",[]{timeoutObservationVeto("new-pbt");});
 run("timeout-source-prior-107",[]{timeoutObservationSystemWake(true);});
 run("timeout-source-current-107",[]{timeoutObservationSystemWake(false);});
 run("timeout-source-unclassified-exit",timeoutObservationUnclassifiedWake);
 run("entry-failure-unclassified-exit",joinEntryFailureUnclassifiedExit);
 run("timeout-source-unknown",[]{timeoutObservationSource("unknown");});
 run("original-wake-read-budget",originalWakeReadBudget);
 run("timeout-source-non-button",[]{timeoutObservationSource("non-button");});
 run("timeout-source-old-entry",[]{timeoutObservationSource("old-entry");});
 run("timeout-source-new-entry",[]{timeoutObservationSource("new-entry");});
 run("timeout-source-manual-exit",[]{timeoutObservationSource("manual-exit");});
 run("timeout-source-success-exit",[]{timeoutObservationSource("success-exit");});
 run("timeout-source-render-failed",[]{timeoutObservationSource("render-failed");});
 run("timeout-source-query-failed",[]{timeoutObservationSource("query-failed");});
 run("timeout-source-pool-busy",[]{timeoutObservationSource("pool-busy");});
 run("timeout-duplicate-and-early",timeoutObservationDuplicate);
 run("timeout-initial-s4",[]{timeoutObservationAction(static_cast<int>(SgSleepMode::S4));});
 run("timeout-initial-unknown",[]{timeoutObservationAction(static_cast<int>(SgSleepMode::Unknown));});
 run("timeout-query-expired",timeoutObservationLateCompletion);
 run("timeout-final-manual-veto",timeoutObservationFinalManual);
 run("timeout-query-interrupted",timeoutObservationSourceInterruption);
 run("timeout-query-max-eight",[]{
  baseCycle(false,false);timeoutSourceEvents.assign(9,timeoutXml(507,32,nowFile));
  at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
  check(timeoutSourceQueries==1&&timeoutSourceHandles.empty()&&!requestCount&&!timeoutTimerDue,"bounded no-entry query exceeded one batch or leaked");
  passed("timeout-query-eight-event-limit-without-original");
 });
 run("timeout-completed-late",[]{timeoutObservationCompletionDeadline(true);});
 run("timeout-completed-ui-late",[]{timeoutObservationCompletionDeadline(false);});
 run("timeout-completed-validation-late",timeoutObservationCompletionDuringValidation);
 run("timeout-query-failure-retry",[]{timeoutObservationQueryFailure(true);});
 run("timeout-query-failure-pending",[]{timeoutObservationQueryFailure(false);});
 run("timeout-refined-reason3",[]{timeoutObservationReason3Cache(true);});
 run("timeout-cached-reason3",[]{timeoutObservationReason3Cache(false);});
#endif
 run("receipt-query-230s",[]{receiptDelayed(true,230000);});
 run("receipt-suspend-230s",[]{receiptDelayed(false,230000);});
 run("receipt-query-475s",[]{receiptDelayed(true,475000);});
 run("receipt-suspend-475s",[]{receiptDelayed(false,475000);});
 run("receipt-query-confirmation",receiptConfirmation);
 run("receipt-late-original",receiptOriginal);
 run("receipt-manual238",receiptManual238);
 run("receipt-success",receiptSuccess);
 run("receipt-new-suspend",receiptNewSuspend);
 run("receipt-unknown-time",[]{receiptInvalid(false);});
 run("receipt-future-time",[]{receiptInvalid(true);});
 run("receipt-source-missing",receiptMissing);
 run("receipt-settled-late-original",[]{receiptSettled(true);});
 run("receipt-settled-source",[]{receiptSettled(false);});
 run("receipt-settled-cancel",receiptSettledCancel);
 run("receipt-settled-proof",receiptSettledProof);
 run("receipt-settled-budget",receiptSettledBudget);
 run("receipt-settled-arm-refused",receiptSettledArmRefused);
 run("receipt-settled-retired-original",receiptSettledRetiredOriginal);
 run("consumer-delayed-manual443",consumerDelayedManual443);
 run("consumer-classification-expiry",[]{consumerClassificationExpiry(false);});
 run("consumer-classification-duplicates",[]{consumerClassificationExpiry(true);});
 run("consumer-classification-veto",consumerClassificationVeto);
 run("consumer-no-classification",consumerNoClassification);
 run("consumer-remaining-budget",consumerRemainingBudget);
 run("consumer-scheduled-manual",[]{consumerResumeAfterScheduled(true);});
 run("consumer-scheduled-unknown",[]{consumerResumeAfterScheduled(false);});
 run("consumer-return-timer-failed",[]{consumerReturnTimerFailure(false);});
 run("consumer-retry-timer-failed",[]{consumerReturnTimerFailure(true);});
 run("late-entry-rog193736-field",joinLateEntryField);
 run("late-entry-display-five-second",joinLateEntryDisplay);
 run("late-entry-veto-manual-before-gui",[]{joinLateEntryVeto("manual-before-gui");});
 run("late-entry-veto-success",[]{joinLateEntryVeto("success");});
 run("late-entry-veto-settings-off-on",[]{joinLateEntryVeto("settings-off-on");});
 run("late-entry-veto-display-off-on",[]{joinLateEntryVeto("display-off-on");});
 run("late-entry-veto-new-suspend",[]{joinLateEntryVeto("new-suspend");});
 run("late-entry-veto-new506",[]{joinLateEntryVeto("new506");});
 run("late-entry-veto-expired",[]{joinLateEntryVeto("expired");});
 run("late-entry-duplicates",joinLateEntryDuplicates);
 run("repair-old-worker-terminal-interleave",joinRepairOldWorker);
 run("repair-timeout-off-nonuser-duplicate-pbt",joinRepairTimeoutOffDuplicate);
 run("repair-veto-guard-off-on-stages",[]{joinRepairVetoStages("guard-off-on");});
 run("repair-veto-entry-off-on-stages",[]{joinRepairVetoStages("entry-off-on");});
 run("repair-veto-manual-callback-stages",[]{joinRepairVetoStages("manual-callback");});
 run("repair-veto-windows-success-stages",[]{joinRepairVetoStages("windows-success");});
 run("repair-veto-new-off-stages",[]{joinRepairVetoStages("new-off");});
 run("journal-only-successor-506",joinJournalOnlySuccessor506);
 run("journal-only-terminal-506",joinJournalOnlyTerminal506);
 run("repair-veto-new506-stages",[]{joinRepairVetoStages("new506");});
 run("repair-timeout-off-late506-then507",joinRepairLate506ThenExit);
 run("repair-timeout-off507-on-before506",joinRepairEvidenceBefore506);
 run("repair-timeout-off-unknown-nonbutton506",joinRepairUnknownOrNonButton506);
 run("repair-retired-invalid-original506",joinRepairRetiredOrInvalidOriginal506);
#ifdef YMCC_FIXTURE_ENTRY_HANDOFF_READY_ENABLE
 run("repair-real-mutex-handoff",joinRepairBusyMutexHandoff);
#endif
 run("repair-header-recovery-prefix",joinRepairWakeRecoveryHeaderPrefix);
#ifdef YMCC_FIXTURE_ENTRY_HANDOFF_READY_ENABLE
 run("repair-ready-handoff-delivery",joinRepairReadyDeliveryModes);
#endif

 run("admission-cleanup-timeout",[]{joinAdmissionCleanup(false);});
 run("admission-cleanup-unexpected",[]{joinAdmissionCleanup(true);});
 run("admission-timeout-vetoes",[]{joinAdmissionVetoes(false);});
 run("admission-unexpected-vetoes",[]{joinAdmissionVetoes(true);});
 run("admission-publication-only",joinAdmissionPublication);
 run("admission-new-entry-during-ready-read",joinDeferredEntryDuringReadyRead);
 run("admission-classification-keeps-unexpected",joinAdmissionClassification);
 run("boundary-nonentry-delivery",joinNonEntryDeliveryBoundary);
 run("boundary-nonentry-coalescing",joinNonEntryCoalescingBoundary);
 run("drips-direct-only",joinDripsAuxiliaryDirect);
 run("drips-source-only",joinDripsAuxiliarySource);
 run("boundary-unexpected-new-success",joinUnexpectedNewSuccess);
 run("boundary-unexpected-resume-witness",joinUnexpectedResumeWitness);
 run("s4-kernel-generation",joinS4KernelGeneration);
 run("s4-common-journal-boundary",joinS4CommonJournalBoundary);
 run("s4-original-cutoff",joinS4CloseThroughOriginal107);
 run("s4-worker-journal-boundary",joinS4WorkerJournalBoundary);
 run("s4-ready-journal-boundary",joinS4ReadyJournalBoundary);
 run("unexpected-wake-missing-reason",joinUnexpectedWakeMissingReason);
 run("unclassified-wake-publication",joinUnclassifiedWakePublication);
 // The real callback records a manual veto; keep it out of older scenarios.
 run("kernel-publication-time",joinKernelPublicationTime);
 run("win5-open-s0-classifier-handoff",joinWin5OpenS0ClassifierHandoff);
 run("s0-kernel-generation",joinS0KernelGeneration);
 run("unexpected-wake-button-mode-before-budget",joinUnexpectedWakeButtonModeBeforeBudget);
 run("entry-failure-button-mode-before-budget",joinEntryFailureButtonModeBeforeBudget);
 run("entry-failure-final-source-snapshot-cutoff",joinFinalSourceSnapshotPowerCutoff);
 run("s0-repair-no-classic-fallback",joinRetryS0OnlyRoute);
 run("timeout-deadline-button-action",joinTimeoutDeadlineButtonAction);
 run("timeout-final-button-policy",joinTimeoutFinalButtonPolicy);
 run("timeout-early-timer",joinTimeoutEarlyTimer);
 run("timeout-classification-expiry",joinTimeoutClassificationExpiry);
 run("timeout-classification-return-clock",joinTimeoutClassificationReturnClock);
 if(!selectedCount){std::cerr<<"unknown or empty joined selector\n";return 3;}
 std::cout<<"RESUME_SENDER_JOIN "<<json{{"cases",resumeCases},{"count",resumeCases.size()},{"assertions",joinAssertions},{"selectors",selectedNames},{"caseBindings",joinedCaseBindings},{"actualSender",true},{"actualReader",true},{"actualCommonAndWorkers",true},{"realSystemSleep",false}}.dump()<<"\n";return 0;
}catch(const std::exception& e){std::cerr<<"ASSERTION: "<<e.what()<<"\n";return 2;}}
