std::vector<std::string> resumeCases;
void check(bool ok,const char* why){if(!ok)throw std::runtime_error(why);}
void passed(const std::string& name){resumeCases.push_back(name);std::cout<<"PASS "<<name<<"\n";}
void drainActualWake(){unsigned count=0;while(!actualWakeQueue.empty()){check(++count<20,"bounded actual queue");auto item=actualWakeQueue.front();actualWakeQueue.erase(actualWakeQueue.begin());consumeActualWake(item);}}
void baseCycle(bool pid,bool nonUser,bool admitSuspend=true){
 reset(pid);sgResetKernelPowerIntervalObservations();actualWakeQueue.clear();classificationTimerDue=timeoutTimerDue=0;
 g_lastSuspendNotifyTick=g_lastSuspendReceiptTick=0;
 g_sgLastModernStandbyIntentTick=0;g_sgSleepQueryGateClosed=g_sgSleepQueryOwnsGeneration=false;g_sgSleepQueryGeneration=0;
 g_resumeReadyGeneration=0;g_sgResleepEnabled=nonUser;g_sgRetrySleepTimeout=true;
 g_sgSleepTimeoutWindow={};g_sgKernelSystemWake=0;
#ifdef YMCC_TIMEOUT_OBSERVATION_ENABLE
 g_sgSleepTimeoutObservation={};g_sgSleepTimeoutGeneration=0;resetTimeoutSourcePorts();
#endif
 g_sleepPowerDispatch.~Dispatch();new (&g_sleepPowerDispatch) ymcc::sleeppower::Dispatch();
#ifdef CURRENT_COORDINATOR
 g_sgResumeClassification.generation=0;g_sgResumeClassification.observedGeneration=0;
 g_sgSleepDisplayEvidence={};
 g_sgWakeClassificationBlockedGeneration=0;softwareReadyNotices=0;
#ifdef YMCC_FIXTURE_ACTUAL_SHARED_PUBLICATION
 g_sharedPowerPublicationRevision=0;g_sharedPowerProjectionPending=false;
 classificationConsumePublicationPost(classificationPostReceipt);classificationPostReceipt=0;
 g_sleepPowerRedeliveryArmed=false;classificationTimerAttempts=0;
 classificationPostSucceeds=classificationTimerSucceeds=true;
 classificationPublicationPosts=classificationBatteryNotices=0;
 g_recoveryPowerBoundary.revocations=g_sharedPowerRevocations.revocations=0;
#endif
 g_sgResumeClassification.origin=g_sgResumeClassification.attemptTick=g_sgResumeClassification.firstReceiptTick=g_sgResumeClassification.deadlineTick=g_sgResumeClassification.interactiveReceiptTick=0;
 g_sgResumeClassification.firstReceiptFileTime=0;
#endif
 sgObserveEntryFailureDisplay(0,"field-session-off");
 if(admitSuspend){handleSuspendAdmission();g_sgPauseWorkCompletedGeneration=generation;}
 g_sgInSuspend=frozen;g_sgGameActuallySuspended=frozen;
}
void originalEntry(ULONGLONG original){
 sgRememberKernelSleepEntry(1,original);g_sgLastKernel506Reason=1;g_sgLastKernel506EventFileTime=original;
}
void inputWithoutPhysicalButtonCannotSupplyRetryOrigin(){
 baseCycle(false,true,false);g_sgRetryEntryFailure=false;g_sgRetrySleepTimeout=false;
 const auto entry=nowFile;
 sgRememberKernelSleepEntry(3,entry);
 g_sgLastKernel506Reason=3;g_sgLastKernel506EventFileTime=entry;g_sgLatestSleepEntryFileTime=entry;
 handle506(3,entry);
 at(nowTick+130000);
 ULONGLONG age=0;
 check(g_sgLastPowerButtonSleepIntentFileTime.load()!=entry && sgSleepTriggerOrigin(nowFile)!=entry &&
       !sgExternalDeviceWakeIntentAgeAt(age,nowFile),"unconfirmed 506 reason 3 supplied physical button retry authority");
 check(!requestCount&&!g_sgAutomaticSleepBudget.requests(),"unconfirmed 506 spent sleep budget");
 baseCycle(false,true,false);g_sgRetryEntryFailure=false;g_sgRetrySleepTimeout=false;
 const auto button=nowFile;
 originalEntry(button);g_sgLatestSleepEntryFileTime=button;handle506(1,button);
 at(nowTick+1000);const auto other=nowFile;
 sgRememberKernelSleepEntry(3,other);
 g_sgLastKernel506Reason=3;g_sgLastKernel506EventFileTime=other;g_sgLatestSleepEntryFileTime=other;
 handle506(3,other);at(nowTick+130000);
 check(g_sgLatestUserSleepEntryFileTime.load()==button && !sgExternalDeviceWakeIntentAgeAt(age,nowFile),
       "new nonbutton 506 borrowed the preceding physical intent age");
 passed("506-reason3-cannot-create-physical-button-retry");
}
void suspendOnlyCannotQualifyNonUserRetry(){
 baseCycle(false,true);g_sgRetryEntryFailure=false;g_sgRetrySleepTimeout=false;
 const auto provisional=g_sgLastPowerButtonSleepIntentFileTime.load();
 check(provisional && !g_sgLatestUserSleepEntryFileTime.load(),"fixture did not establish a provisional Suspend origin");
 at(nowTick+130000);const auto exit=nowFile;
 g_sgLastKernel507EventFileTime=exit;
 ULONGLONG age=0;
 check(!sgExternalDeviceWakeIntentAgeAt(age,exit),"standalone 507 used a Suspend receipt as a physical-button origin");
 handle507Native(5,exit);resumeAutomatic();resumeInteractive();drainActualWake();
 check(!g_sgAutomaticSleepBudget.requests()&&!requestCount,"Suspend-only non-user wake requested automatic sleep");
 // Reason 3 after a generic Suspend is still not physical input, even
 // for the separate short EntryFailure retry path with a genuine 507.
 for(const int reason:{7,8})for(const int source:{0,1,2}){
  baseCycle(false,false);g_sgRetryEntryFailure=true;g_sgRetrySleepTimeout=false;
  const auto provisional=g_sgLastPowerButtonSleepIntentFileTime.load();
  check(provisional!=0&&!g_sgLatestUserSleepEntryFileTime.load(),
        "short failure fixture lost its provisional origin");
  if(source){originalEntry(provisional);g_sgLatestSleepEntryFileTime=provisional;handle506(1,provisional);}
  at(nowTick+1000);
  if(source!=2){
   g_sgLastKernel506Reason=3;g_sgLastKernel506EventFileTime=nowFile;g_sgLatestSleepEntryFileTime=nowFile;
   handle506(3,nowFile);
   sgObserveEntryFailureDisplay(1,"short-failure-nonbutton-display-relit");
  }
  at(nowTick+1000);handle507Native(reason,nowFile);drainActualWake();
  if(source==2){
   check(sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::EntryFailure&&timerDue,
         "matching original 506 no longer authorizes short EntryFailure");
  }else{
   check(!sgSleepRetryActive()&&!g_monitorEntryFailureTimerArmed&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
         "unowned 506 Reason 3 borrowed a provisional or displaced physical origin for EntryFailure");
  }
 }
 passed("standalone-507-cannot-borrow-suspend-origin");
}
void queued506AcrossS4Ingress(){
 // Isolate this original-107 vector from the previous case's PBT receipts.
 baseCycle(false,false,false);
 const auto entry=nowFile;
 originalEntry(entry);
 g_sgLatestSleepEntryFileTime=entry;
 at(nowTick+1000);
 g_sgOriginalHibernateIngress={generation,nowFile,0,0};
 handle506(1,entry);
 check(!g_sgModernStandbyActive&&!g_sgLastPowerButtonSleepIntentFileTime.load()&&!requestCount,
       "direct queued 506 armed an intent already superseded by original 107 ingress");
 at(nowTick+1000);
 originalEntry(nowFile);
 g_sgLatestSleepEntryFileTime=nowFile;
 handle506(1,nowFile);
 check(g_sgModernStandbyActive&&g_sgLastPowerButtonSleepIntentFileTime.load()==nowFile&&!requestCount,
       "new human 506 after original 107 did not arm its own intent");
 g_sgOriginalHibernateIngress={};
 passed("direct-queued-506-respects-original-107-ingress");
}
void deliverOriginalEntryWithJournalFault(ULONGLONG origin,const char* fault){
 if(!fault){handle506(1,origin);return;}
 static const char* event=nullptr;static unsigned hits=0;
 event=fault;hits=0;
 fixtureSleepFactHook=[](const char* name){if(strcmp(name,event)==0){++hits;throw std::runtime_error(event);}};
 bool escaped=false;
 try{handle506(1,origin);}catch(...){escaped=true;}
 fixtureSleepFactHook=nullptr;
 check(hits==1,"late original 506 missed selected journal fault");
 if(escaped)throw std::runtime_error(std::string("late original 506 unwound at ")+fault);
}
void fieldScenario(bool nonUser,bool pid,int order,ULONGLONG durationUs=0,const char* fault=nullptr){
 baseCycle(pid,nonUser);const auto gen=generation,origin=nowFile;
 // Both field durations preserve original-event time separately from GUI
 // collection. No DRIPS zero or event category alone is a failure assertion.
 at(13000);originalEntry(origin);
 if(order==1)handle506(1,origin);
 resumeAutomatic();drainActualWake();resumeInteractive();drainActualWake();
 check(g_sgLastPowerButtonSleepIntentFileTime.load()==origin,"early PBT cleared original sleep intent");
 check(g_sgTask.generation==gen&&g_sgRepairEligible,"early PBT cleared shared sleep task");
 check(requestCount==0,"broadcast alone dispatched sleep");
 if(order==2)sgNoteExternalDeviceNodeChange();
 const auto firstDeadline=classificationTimerDue;
 if(order!=1)deliverOriginalEntryWithJournalFault(origin,fault);
 if(fault)check(firstDeadline&&classificationTimerDue==firstDeadline&&frozen&&!requestCount,
                "late original 506 changed the first classification deadline or game lease");
 check(generation==gen,"late original506 allocated another generation");
 check(sgSleepTimeoutOriginalIntent()==origin,"late original506 lost independent timeout arm");
 const auto exit=origin+(durationUs?durationUs:(order==1?2985537ULL:3675033ULL))*10ULL;
 at(14000);g_sgLastKernel507EventFileTime=exit;handle507Native(32,exit);
 check(sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::EntryFailure,"late507 failed shared fast admission");
 check(requestCount==0&&timerDue,"classification must use original scheduled retry");
 // Original 506 delivered after three seconds, reason 32 is expanded.
 // Classification may schedule; the sender must not reuse stale evidence.
 const auto shown=fixtureDisplayCalls;
 dispatch();drainActualWake();
 check(!requestCount&&fixtureDisplayCalls==shown&&!timerDue&&!sgSleepRetryActive()&&
       !g_sgAutomaticSleepBudget.requests(),"late reason 32 issued a stale request");
 check(!frozen&&resumeCount==(pid?1:0),"late reason 32 must return the exact held lease once");
 passed(std::string("field-pbt-late506-507/nonUser=")+(nonUser?"on":"off")+"/pid="+(pid?"yes":"no")+"/order="+std::to_string(order)+(durationUs?"/durationUs="+std::to_string(durationUs):"")+(fault?std::string("/fault=")+fault:""));
}
// Model the AMD USB4 receipt order in the actual coordinator, rather than
// asking the legacy extraction (hardwired to no hold) to stand in for it.
// The long and short durations exercise policy, not physical residency.
void usb4InteractiveBeforeOriginalExit(bool shortSleep,bool buttonDuringGrace){
 baseCycle(true,true);const auto gen=generation,origin=nowFile;
 originalEntry(origin);handle506(1,origin);
 at(nowTick+(shortSleep?119999:120000));const auto exit=nowFile;
 resumeAutomatic();drainActualWake();at(nowTick+37);resumeInteractive();drainActualWake();
 sgNoteExternalDeviceNodeChange();sgNoteExternalDeviceAcDcChange();
 check(generation==gen&&frozen&&sgResumeClassificationHeld(gen)&&!requestCount&&!timerDue&&
       g_sgLastPowerButtonSleepIntentFileTime.load()==origin,
       "USB4 broadcasts must retain the original lease/intent without scheduling a request");
 at(nowTick+1280);g_sgLastKernel507EventFileTime=exit;handle507Native(5,exit);
 if(shortSleep){
  check(!timerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
        "USB4 short original exit was promoted by delivery time");
  const auto deadline=classificationTimerDue;check(deadline>=nowTick,"short USB4 missing terminal deadline");
  at(deadline);sgResumeClassificationTick();drainActualWake();
  check(!frozen&&resumeCount==1&&!requestCount,"short USB4 did not return original lease without retry");
 }else{
  check(timerDue>nowTick&&sgSleepRetryActive()&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
        "USB4 long original exit failed to defer its one eligible request");
  if(buttonDuringGrace){
   at(nowTick+1);g_sgLastPowerButtonWakeEventFileTime=nowFile;
   sgPublishSleepEventTime(g_sgOriginalPowerButtonWakeFileTime,nowFile);
  }
  dispatch();drainActualWake();
  if(buttonDuringGrace){
   check(!requestCount&&!g_sgAutomaticSleepBudget.requests()&&!sgSleepRetryActive()&&!frozen&&resumeCount==1,
         "USB4 callback-side button did not veto the pending request and return the lease");
  }else{
   check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1&&frozen,
         "USB4 classified exit did not submit exactly one request with its original lease");
  }
 }
 passed(shortSleep?"usb4-interactive-before-507/short":
        buttonDuringGrace?"usb4-interactive-before-507/button-in-grace":"usb4-interactive-before-507/long");
}
// Keep recorded delivery times separate from the (second-resolution) original
// event stamps. These archives have no timeout-success or physical PID evidence;
// replay only the non-user-wake feature, with the independent 240s option off.
void archivedUsb4Timeline(const char* name,bool shortenSecondSleep=false,bool wakeBeforeBroadcast=false,bool missingSecondEntry=false,bool missingSecondSuspend=false,bool internalReason3=false){
 const auto path=std::string("tools/fixtures/sleep_non_user_wake/")+name+".json";
 std::ifstream file(path);check(bool(file),"archived USB4 fixture could not be opened");
 json fixture;file>>fixture;
 const auto expected=fixture.at("expectedWakeCycles").get<int>()-((shortenSecondSleep||missingSecondEntry||missingSecondSuspend)?1:0);
 baseCycle(false,true,false);g_sgRetryEntryFailure=false;g_sgRetrySleepTimeout=false;
 const auto advanceReplay=[&](ULONGLONG until){
  unsigned steps=0;
  while(true){
   ULONGLONG due=0;
   for(const auto timer:{timerDue,classificationTimerDue,monitorTimerDue})
    if(timer&&timer<until&&(!due||timer<due))due=timer;
   if(!due)break;
   check(++steps<=32,"archived USB4 replay timer did not settle");
   at((std::max)(nowTick,due));
   if(due==classificationTimerDue)sgResumeClassificationTick();
   else if(due==monitorTimerDue)sgMonitorEntryFailureTick();
   else dispatch();
   drainActualWake();
  }
  at(until);
 };
 unsigned events=0,exits=0,suspends=0;int allowed=0;
 ULONGLONG lastEntry=0;
 auto timeline=fixture.at("events");
 if(missingSecondEntry){
  const auto end=std::remove_if(timeline.begin(),timeline.end(),[](const auto& row){
   return row.value("id",0)==506&&row.value("eventAtMs",0)==4060000;
  });
  check(end!=timeline.end(),"fixture is missing the expected second entry to remove");
  timeline.erase(end,timeline.end());
 }
 if(missingSecondSuspend){
  const auto end=std::remove_if(timeline.begin(),timeline.end(),[](const auto& row){
   return row.value("code",0)==PBT_APMSUSPEND&&row.value("atMs",0)==4060195;
  });
  check(end!=timeline.end(),"fixture is missing the expected second Suspend to remove");
  timeline.erase(end,timeline.end());
 }
 if(wakeBeforeBroadcast){
  for(auto& row:timeline)
   if(row.value("id",0)==507&&row.value("eventAtMs",0)==4701000)row["atMs"]=4701801;
   else if(row.value("kind",std::string{})=="broadcast"&&row.at("atMs").get<ULONGLONG>()>=4701801)
    row["atMs"]=row.at("atMs").get<ULONGLONG>()+100;
  std::stable_sort(timeline.begin(),timeline.end(),[](const auto& a,const auto& b){return a.at("atMs")<b.at("atMs");});
 }
 for(const auto& row:timeline){
  auto delivery=row.at("atMs").get<ULONGLONG>();
  // Boundary counterfactuals shorten the second interval, not the gap
  // between the real timestamps and the delivery except for changed order.
  if((shortenSecondSleep||wakeBeforeBroadcast)&&delivery>=4701801)delivery-=521801;
  check(delivery>=nowTick,"archived USB4 deliveries are not monotonic");
  advanceReplay(delivery);
  check(requestCount<=allowed,"archived USB4 requested sleep before eligible original evidence");
  const auto kind=row.at("kind").get<std::string>();
  if(kind=="broadcast"){
   const auto code=row.at("code").get<int>();
   if(code==PBT_APMSUSPEND){handleSuspendAdmission();g_sgPauseWorkCompletedGeneration=generation;++suspends;}
   else if(code==PBT_APMRESUMEAUTOMATIC)resumeAutomatic();
   else if(code==PBT_APMRESUMESUSPEND)resumeInteractive();
   else check(false,"unrecognized archived USB4 broadcast");
  }else if(kind=="kernel"){
   const auto id=row.at("id").get<int>();auto reason=row.at("reason").get<int>();
   auto eventMs=row.at("eventAtMs").get<ULONGLONG>();
   if((shortenSecondSleep||wakeBeforeBroadcast)&&eventMs==4701000)
    eventMs=shortenSecondSleep?4179999:4180000;
   check(eventMs<=delivery,"archived original USB4 event is in the future");
   const auto stamp=epoch+eventMs*10000ULL;
   if(id==506){
    check(reason==1,"archived entry is not a power-button observation");
    if(internalReason3&&eventMs==4060000)reason=3;
    lastEntry=stamp;g_sgLatestSleepEntryFileTime=stamp;
    sgRememberKernelSleepEntry(reason,stamp);g_sgLastKernel506Reason=reason;g_sgLastKernel506EventFileTime=stamp;
    handle506(reason,stamp);
    if(reason==3)check(g_sgLatestUserSleepEntryFileTime.load()!=stamp &&
                      g_sgLastPowerButtonSleepIntentFileTime.load()==epoch+9000*10000ULL,
                      "owned reason3 changed the original physical button anchor");
   }else{
    check(id==507&&lastEntry&&stamp>=lastEntry&&(reason==5||reason==1),"invalid archived USB4 exit");
    ++exits;
    g_sgLastKernel507EventFileTime=stamp;
    if(reason==1){
     g_sgLastPowerButtonWakeEventFileTime=stamp;
     sgPublishSleepEventTime(g_sgOriginalPowerButtonWakeFileTime,stamp);
    }else if(!((missingSecondEntry||missingSecondSuspend)&&exits==2)&&(stamp-lastEntry)/10000ULL>=120000){++allowed;}
    if(missingSecondSuspend&&exits==2){
     ULONGLONG age=0;
     check(g_sgInternalSleepRequest.kind==SgRetryKind::UnexpectedWake,"missing-Suspend control must still own its internal request");
     check(!sgExternalDeviceWakeIntentAgeAt(age,stamp),"internal exit borrowed old physical-intent age without its own Suspend");
    }
    handle507Native(reason,stamp);
   }
  }else if(kind=="device")sgNoteExternalDeviceNodeChange();
  else if(kind=="acdc")sgNoteExternalDeviceAcDcChange();
  else check(false,"unrecognized archived USB4 event");
  ++events;drainActualWake();
 }
 advanceReplay(nowTick+10000);
 check(!timeoutTimerDue,"independent timeout unexpectedly entered non-user replay");
 std::cout<<"ARCHIVED_USB4 "<<json({{"fixture",name},{"rows",events},{"suspends",suspends},{"exits",exits},
     {"eligibleOriginalExits",allowed},{"expectedRequests",expected},{"modeledRequests",requestCount},
     {"resumeClassHeld",sgResumeClassificationHeld(generation)},{"shortenSecondSleep",shortenSecondSleep},{"wakeBeforeBroadcast",wakeBeforeBroadcast},{"missingSecondEntry",missingSecondEntry},{"missingSecondSuspend",missingSecondSuspend},{"internalReason3",internalReason3},{"osSleep",false}}).dump()<<"\n";
 if(requestCount!=expected){
  const auto first=facts.size()>25?facts.end()-25:facts.begin();
  std::cerr<<"ARCHIVED_USB4_TAIL "<<json(std::vector<std::pair<std::string,json>>(first,facts.end())).dump()<<"\n";
 }
 check(requestCount==expected&&allowed==expected,"archived USB4 request count differs from original contract");
 passed(std::string("archived-usb4/")+name+(internalReason3?(wakeBeforeBroadcast?"/internal-reason3-507-first":"/internal-reason3-broadcast-first"):missingSecondSuspend?"/missing-second-suspend":missingSecondEntry?"/missing-second-506":
        wakeBeforeBroadcast?(shortenSecondSleep?"/short-second-507-first":"/boundary-second-507-first"):
        shortenSecondSleep?"/short-second-cycle":""));
}
void standaloneNonUserWakeExpiry(bool original,bool replaceEntry){
 baseCycle(true,true);g_sgRetryEntryFailure=false;g_sgRetrySleepTimeout=false;
 const auto origin=nowFile,gen=generation;
 if(original){originalEntry(origin);handle506(1,origin);}
 at(nowTick+130000);resumeAutomatic();drainActualWake();
 const auto deadline=classificationTimerDue;
 check((deadline!=0)==original,"standalone non-user observation used missing entry or lost original entry");
 at(nowTick+1);
 if(replaceEntry){g_sgLatestSleepEntryFileTime=nowFile;originalEntry(nowFile);}
 resumeInteractive();drainActualWake();
 if(original&&!replaceEntry){
  check(classificationTimerDue==deadline&&frozen&&sgResumeClassificationHeld(gen),
        "duplicate standalone broadcast extended its original classification deadline");
  at(deadline);sgResumeClassificationTick();drainActualWake();
 }
 check(!timerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests()&&!classificationTimerDue&&
       !monitorTimerDue&&!sgResumeEntryObservationPresent(gen)&&!frozen&&resumeCount==1,
       "standalone classification did not return the lease without retry when evidence absent or superseded");
 passed(!original?"standalone-non-user-rejects-fallback-origin":
        replaceEntry?"standalone-non-user-newer-entry-veto":"standalone-non-user-no-507-expires-on-first-deadline");
}
// CURRENT_COORDINATOR_CONTROLS
void noEvidence(bool interactive){
 baseCycle(true,false);const auto origin=nowFile,gen=generation;
 at(13000);originalEntry(origin);resumeAutomatic();if(interactive)resumeInteractive();drainActualWake();
 check(g_powerLifecycle==PowerLifecycle::Ready&&frozen,"input Ready must retain exact lease while pending");
 const auto due=classificationTimerDue;
 for(int i=0;i<100;i++){at(13001+i);resumeInteractive();}
 check(classificationTimerDue==due,"duplicate PBT extended first classification deadline");
 at(due);sgResumeClassificationTick();drainActualWake();
 check(!frozen&&resumeCount==1&&!requestCount&&!classificationTimerDue,"missing evidence did not return exact lease normally");
 check(generation==gen&&g_sgTask.generation==0,"normal completion rebuilt or retained task");
 // Timeout is independently keyed to original506; arm it on the frozen
 // original entry before the broadcasts in the dedicated deadline case.
 passed(interactive?"missing-evidence-bounded-return/interactive":"missing-evidence-bounded-return/automatic");
}
void displayEvidence(){
 baseCycle(false,false);const auto origin=nowFile;at(13000);originalEntry(origin);
 resumeAutomatic();drainActualWake();handle506(1,origin);
 at(13100);sgObserveEntryFailureDisplay(1,"field-session-on");const auto monitor=monitorTimerDue;
 check(monitor==18100,"original display five-second window missing");
 at(classificationTimerDue);sgResumeClassificationTick();
 check(classificationTimerDue==monitor&&requestCount==0,"classification shortened or restarted display window");
 at(monitor-1);sgResumeClassificationTick();check(!requestCount&&!sgSleepRetryActive(),"display confirmation shortened");
 at(monitor);sgMonitorEntryFailureTick();
 check(sgSleepRetryActive(),"Ready pending witness was not consumed by display failure");
 sgResumeClassificationTick();check(sgSleepRetryActive(),"late classification timer canceled admitted retry");
 const auto shown=fixtureDisplayCalls;
 dispatch();check(!requestCount&&fixtureDisplayCalls==shown&&!timerDue&&!sgSleepRetryActive()&&
  !g_sgAutomaticSleepBudget.requests(),"five-second display witness cannot authorize late power request");
 passed("display-five-second-remaining-window");
}
void manualBeforeGui(){
 baseCycle(true,false);const auto original=nowFile-1000;at(13000);originalEntry(original);
 // Callback-side real human evidence precedes fallback origin, but is newer
 // than original506. It must be compared after refinement, before GUI delivery.
 g_sgLastPowerButtonWakeEventFileTime=original+500;g_sgOriginalPowerButtonWakeFileTime=original+500;
 resumeInteractive();drainActualWake();
 check(!sgSleepRetryActive()&&!frozen&&!requestCount,"original human callback did not immediately veto recovery wait");
 check(!classificationTimerDue,"human veto left classifier timer");passed("human-original-time-veto-before-gui");
}
void manualDuringPending(){
 baseCycle(true,false);const auto origin=nowFile;at(13000);originalEntry(origin);resumeAutomatic();drainActualWake();handle506(1,origin);
 at(14000);g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;
 handle507Native(1,nowFile);drainActualWake();check(!frozen&&!requestCount&&!classificationTimerDue,"human GUI veto did not return lease");
 sgResumeClassificationTick();check(!requestCount,"late timer sent sleep after human veto");passed("human-veto-pending-and-late-timer");
}
void windowsHandoff(int superseded=0){
 baseCycle(true,false);const auto origin=nowFile;at(13000);originalEntry(origin);resumeAutomatic();drainActualWake();handle506(1,origin);
 const auto originalDue=classificationTimerDue;
 check(originalDue&&frozen,"handoff test requires a pending classification with an owned lease");
 for(const auto invalidTime:{0ULL,nowFile+10000ULL}){
  handle507Native(20,invalidTime);drainActualWake();
  check(classificationTimerDue==originalDue&&frozen&&!resumeCount&&!requestCount,
        "missing or future reason20 retired the original classification without an S4 handoff");
 }
 ULONGLONG staleWake=0;
 if(superseded){
  const auto due=classificationTimerDue,gen=generation;
  check(due&&frozen,"stale handoff control did not retain the original lease");
  at(14000);staleWake=nowFile;at(15000);
  if(superseded==1)sgPublishSleepEventTime(g_sgLatestSleepEntryFileTime,nowFile);
  else fixtureSleepFactHook=+[](const char* event){
   if(strcmp(event,"s0-wake-message")!=0)return;
   fixtureSleepFactHook=nullptr;
   sgPublishSleepEventTime(g_sgLatestSleepEntryFileTime,nowFile);
  };
  handle507Native(20,staleWake);drainActualWake();
  check(!fixtureSleepFactHook,"new entry missed the selected logging interleave");
  check(classificationTimerDue==due&&frozen&&!resumeCount&&!requestCount&&generation==gen,
        "old reason20 ended current classification after a newer original 506");
 }
 at(superseded?16000:14000);g_sgLastKernel507EventFileTime=nowFile;sgSleepTimeoutRecordSystemSuccess(nowFile);handle507Native(20,nowFile);drainActualWake();
 check(frozen&&!requestCount&&!classificationTimerDue,"Reason20 prematurely completed Windows S4 handoff");
 if(staleWake){
  handleS4(currentPowerGeneration(),static_cast<LPARAM>(staleWake));drainActualWake();
  check(frozen&&!requestCount&&!resumeCount,"stale 107 completed a newer Windows S4 handoff");
 }
 at(nowTick+1);
 handleS4();drainActualWake();check(!frozen&&!requestCount&&resumeCount==1,"completed S4 boundary did not recover exact lease");
 passed(superseded==1?"windows-handoff-rejects-stale-reason20-after-original-506":superseded==2?
        "windows-handoff-rechecks-original-506-after-logging":"windows-handoff-awaits-completed-s4");
}
void s4WakeSupersededBeforeClassification(int control){
 baseCycle(true,false);const auto origin=nowFile,gen=generation;
 at(13000);originalEntry(origin);resumeAutomatic();drainActualWake();handle506(1,origin);
 const auto due=classificationTimerDue;
 check(due&&frozen&&!sharedSleepWakeClassified(gen),"S4 reentry case did not hold classification");
 g_sgAutomaticSleepTarget=ymcc::sleeprequest::Mode::Hibernate;
 static const auto publish=[](const char* event,const char* expected,bool nativeSuspend){
  if(strcmp(event,expected)!=0)return;
  fixtureSleepFactHook=nullptr;at(nowTick+1);
  if(nativeSuspend)g_sleepPowerDispatch.callback(PBT_APMSUSPEND,nowTick,[](const auto&){return true;},nowFile);
  else sgPublishSleepEventTime(g_sgLatestSleepEntryFileTime,nowFile);
 };
 if(control==0)fixtureSleepFactHook=+[](const char* e){publish(e,"s4-wake-message",false);};
 if(control==1)fixtureSleepFactHook=+[](const char* e){publish(e,"s4-wake-message",true);};
 if(control==2)fixtureSleepFactHook=+[](const char* e){publish(e,"resume-classification-stopped",false);};
 if(control==3)fixtureSleepFactHook=+[](const char* e){publish(e,"sleep-timeout-stopped",false);};
 if(control==4)fixtureSleepFactHook=+[](const char* event){
  if(strcmp(event,"s4-wake-message")!=0)return;
  fixtureSleepFactHook=nullptr;
  at(nowTick+1);
  g_sgOriginalHibernateIngress={generation,nowFile};
 };
 at(14000);handleS4();drainActualWake();
 check(!fixtureSleepFactHook,"S4 wake missed the requested reentry point");
 check(!sharedSleepWakeClassified(gen)&&g_sgAutomaticSleepTarget==ymcc::sleeprequest::Mode::Hibernate&&
       frozen&&!resumeCount&&!requestCount,"superseded original 107 committed public classification or cleared the current sleep target");
 if(control<2||control==4)check(classificationTimerDue==due,"superseded 107 retired the classification timer before commit");
 if(control==1){
  const auto pending=g_sleepPowerDispatch.pendingReplay();
  const auto claimed=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,nowTick);
  check(bool(claimed),"current suspend was not preserved for delivery");
  handleSuspendAdmission(PBT_APMSUSPEND,&claimed);g_sleepPowerDispatch.complete(claimed,nowTick);
 }
 if(control!=4)at(nowTick+1);
 handleS4();drainActualWake();
 check(!frozen&&resumeCount==1&&!requestCount&&sharedSleepWakeClassified(generation),"current original 107 did not recover once after supersession");
 passed(std::string("s4-final-wake-revalidates-before-publication/")+std::to_string(control));
}
void delayedWork(){
 baseCycle(true,false);const auto origin=nowFile;at(13000);originalEntry(origin);resumeAutomatic();resumeInteractive();handle506(1,origin);
 const auto exit=origin+3600*10000ULL;at(14000);g_sgLastKernel507EventFileTime=exit;handle507Native(32,exit);
 check(sgSleepRetryActive(),"fast retry was not admitted before delayed wake queue");
 actualWakeQueue.push_back(fixtureWorkReceipt(SgWork::WakeSuspend,generation));drainActualWake();
 check(sgSleepRetryActive()&&frozen&&!requestCount,"old wake worker cleared admitted retry or exact lease");
 const auto shown=fixtureDisplayCalls;
 dispatch();drainActualWake();
 check(!requestCount&&fixtureDisplayCalls==shown&&!timerDue&&!sgSleepRetryActive()&&
       !g_sgAutomaticSleepBudget.requests()&&!frozen&&resumeCount==1,
       "old work or expired reason 32 replayed power or lost lease recovery");
 passed("delayed-common-worker-cannot-clear-new-retry");
}
bool displayExitEnded(const std::string& fields){
 return ymcc::sleep_residency::sessionInProgressOnExit(
     ymcc::sleep_residency::makeEvidence("<Event><EventData>"+fields+"</EventData></Event>"))==false;
}
void win5DisplayRelight(int control){
 baseCycle(false,false);const auto original=nowFile,offGeneration=generation;
 constexpr ULONGLONG continuedDelta=72370750146ULL,finalDelta=72375481187ULL;
 const auto continued=original+continuedDelta,finalExit=original+finalDelta;
 at(10015);sgObserveSleepSessionDisplay(control==3?-1:1,0);
 if(control==4)sgObserveSleepSessionDisplay(0,2);
 generation+=control==5?2:1;
 const auto current=generation;
 at(7247549);originalEntry(original);sgSleepTimeoutRecordKernel(506,1,original,offGeneration);
 sgSleepTimeoutRecordKernel(507,55,continued,current,true);
 sgSleepTimeoutRecordKernel(506,55,continued+13274,current);
 const auto count=[](bool paired){return std::count_if(facts.begin(),facts.end(),[&](const auto& record){
   return record.first=="s0-session-display-relit"&&record.second.at("kernelExitObserved")==paired&&
       record.second.at("powerActionAuthorized")==false;});};
 const std::string endedField="<Data Name='IsCsSessionInProgressOnExit'>false</Data>";
 if(control==0||control==6||control==10){
  const auto reason=control==6?1:32;
  sgSleepTimeoutRecordKernel(507,reason,finalExit,current,false,displayExitEnded(endedField));
  if(control==6)g_sgClosedSleepIntentFileTime=nowFile;
 }
 if(control==8||control==9||control==11){
  const std::string fields=control==8?"":control==9?
      "<Data Name='IsCsSessionInProgressOnExit'>unknown</Data>":endedField+endedField;
  sgSleepTimeoutRecordKernel(507,32,finalExit,current,false,displayExitEnded(fields));
 }
 if(control==10)sgSleepTimeoutRecordKernel(507,-1,finalExit+100,current,false,true);
 at(7247570);sgObserveSleepSessionDisplay(control==4?2:0,1);
 if(control==1){
  check(count(false)==1&&!count(true),"display callback borrowed continuing 507 as exit");
  at(7248100);sgSleepTimeoutRecordKernel(507,32,finalExit,current,false,true);handle507Native(32,finalExit);
 }
 if(control==12||control==13){
  at(7247580);sgObserveSleepSessionDisplay(1,2);
  if(control==12){
   at(7247590);sgObserveSleepSessionDisplay(2,1);
  }else{
   at(7247590);sgObserveSleepSessionDisplay(2,0);
  }
  at(7248100);sgSleepTimeoutRecordKernel(507,32,finalExit,current,false,true);handle507Native(32,finalExit);
 }
 if(control==7){
  at(7247800);g_sgLatestSleepEntryFileTime=nowFile;
  sgSleepTimeoutRecordKernel(507,32,finalExit,current,false,true);handle507Native(32,finalExit);
 }
 sgObserveSleepSessionDisplay(1,1);sgReportSleepDisplayRelight();
 const auto paired=control==0||control==1||control==6||control==12;
 const auto initial=control==1||control==2||control>=7;
 check(count(true)==(paired?1:0)&&count(false)==(initial?1:0),"session display qualification, association or dedup failed");
 check(!requestCount&&!sgSleepRetryActive(),"session display evidence authorized re-sleep");
 passed(std::string("win5-session-display-relight/")+std::to_string(control));
}
void g3eDisplayRelight(int control){
 baseCycle(false,false);const auto original=nowFile,offGeneration=generation;
 constexpr ULONGLONG continuedDelta=72203920000ULL,successorDelta=72203930000ULL,finalDelta=72254760000ULL;
 const auto continued=original+continuedDelta,successor=original+successorDelta,finalExit=original+finalDelta;
 at(10016);sgObserveSleepSessionDisplay(1,0);
 generation+=control==4?3:2;const auto current=generation;
 at(7235476);originalEntry(original);sgSleepTimeoutRecordKernel(506,1,original,offGeneration+1);
 if(control==3)sgSleepTimeoutRecordKernel(506,28,continued-50000000ULL,offGeneration+1);
 sgSleepTimeoutRecordKernel(507,55,continued,offGeneration+1,true);
 if(control!=2)g_sgKernelCycles.observeSleepExit({continued,offGeneration+1,55,7220392441ULL,true});
 sgSleepTimeoutRecordKernel(506,55,successor,current);
 if(control!=1)sgSleepTimeoutRecordKernel(507,32,finalExit,control==6?current-1:current,false,control!=5);
 at(7235731);sgObserveSleepSessionDisplay(0,1);
 const auto count=[](){return std::count_if(facts.begin(),facts.end(),[](const auto& record){
   if(record.first!="s0-session-display-relit")return false;
   check(record.second.at("kernelExitObserved")==true&&record.second.at("powerActionAuthorized")==false,
         "G3E cross-generation light lacked a final exit or granted power authority");return true;
 });};
 if(control==1){
  check(!count(),"G3E cross-generation light became evidence without final exit");
  at(7236454);sgSleepTimeoutRecordKernel(507,32,finalExit,current,false,true);handle507Native(32,finalExit);
 }
 check(count()==(control<2?1:0),"G3E two-generation display correlation was lost or borrowed");
 check(!requestCount&&!sgSleepRetryActive(),"G3E display-only evidence dispatched re-sleep");
 passed(std::string("g3e-two-generation-display-relight/")+std::to_string(control));
}
#ifdef YMCC_FIXTURE_ENTRY_HANDOFF_ENABLE
void win5ContinuingThenFinalExit(int control){
 baseCycle(false,control!=1);const auto origin=nowFile,gen=generation;
 constexpr ULONGLONG continuingDelta=72370750146ULL, reentryDelta=72370763420ULL, finalDelta=72375481187ULL;
 const auto continuing=origin+continuingDelta,reentry=origin+reentryDelta,finalExit=origin+finalDelta;
 at(7247090);originalEntry(origin);sgSleepTimeoutRecordKernel(506,1,origin,gen);
 resumeAutomatic();resumeInteractive();drainActualWake();handle506(1,origin);
 check(classificationTimerDue>nowTick,"Win5 delayed suspend did not hold resume classification");
 sgSleepTimeoutRecordKernel(507,55,continuing,gen,true);
 g_sgKernelCycles.observeSleepExit({continuing,gen,55,7237001006ULL,true});
 sgSleepTimeoutRecordKernel(506,55,reentry,gen);g_sgLatestSleepEntryFileTime=reentry;
 handle506(55,reentry);
 check(!requestCount&&!sgSleepRetryActive(),"continuing session started wake repair");
 check(sgSleepTimeoutSuccessAfter(origin),"Win5 entered session was lost after the successor 506");

 // Deliver after the original final exit, preserving its sub-millisecond timestamp.
 at((finalExit-epoch+9999)/10000);
 sgSleepTimeoutRecordKernel(507,32,finalExit,gen);g_sgLastKernel507EventFileTime=finalExit;
 // Force the actual operation-lock admission onto the existing handoff.
 std::mutex sync;std::condition_variable cv;bool held=false,release=false;
 std::thread worker([&]{std::lock_guard op(g_sgOpMtx);std::unique_lock lock(sync);held=true;cv.notify_one();cv.wait(lock,[&]{return release;});});
 {std::unique_lock lock(sync);cv.wait(lock,[&]{return held;});}
 std::exception_ptr failed;
 try{handle507Native(32,finalExit);}catch(...){failed=std::current_exception();}
 {std::lock_guard lock(sync);release=true;}cv.notify_one();worker.join();
 if(failed)std::rethrow_exception(failed);
 check(sgRetryAdmissionHeld(SgRetryKind::UnexpectedWake,gen,origin)==(control!=1),"Win5 final exit did not honor the non-user wake setting");
 if(control==2){g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;}
 if(control==3)sgSleepTimeoutRecordSystemSuccess(nowFile);
 if(control==4)g_sgLatestSleepEntryFileTime=nowFile;
 at(classificationTimerDue);sgResumeClassificationTick();
 if(control==5)g_sgLatestSleepEntryFileTime=nowFile;
 sgResumeRetryAdmission();
 if(control==0){
  check(sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::UnexpectedWake,"earlier Windows sleep success erased the admitted Win5 re-sleep");
  dispatch();check(requestCount==1,"Win5 final exit did not reach one bounded re-sleep");
 }else check(!requestCount&&!sgSleepRetryActive(),"Win5 cancellation control admitted re-sleep");
 sgCancelRetryAdmission(SgRetryKind::None);
 passed(std::string("win5-continuing-then-final/")+std::to_string(control));
}
#endif
void newerEntry(){
 baseCycle(true,false);const auto origin=nowFile;at(13000);originalEntry(origin);resumeAutomatic();drainActualWake();handle506(1,origin);
 const auto old=generation;at(15000);originalEntry(nowFile);handle506(1,nowFile);
 check(generation>old&&!classificationTimerDue,"new original506 did not retire old wait and allocate its own generation");
 const auto gen=generation;sgResumeClassificationTick();check(generation==gen&&!requestCount,"late old timer touched successor");passed("new-original-entry-retires-old-wait");
}
void timeoutIndependent(){
 baseCycle(false,false);const auto origin=nowFile;originalEntry(origin);handle506(1,origin);
 const auto deadline=timeoutTimerDue;check(deadline!=0,"independent timeout not armed");
 at(13000);resumeAutomatic();resumeInteractive();drainActualWake();check(timeoutTimerDue==deadline,"PBT prematurely stopped or refunded240s");
 at(classificationTimerDue);sgResumeClassificationTick();drainActualWake();
 check(timeoutTimerDue==deadline&&sgSleepTimeoutOriginalIntent()==origin,"classification expiry retired independent240s");
 at(deadline);sgSleepTimeoutTick();check(sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::SleepTimeout,"original240s consumer did not admit its shared retry");
 passed("independent240s-survives-unclassified-broadcasts");
}
void oldResumeBeforeIndependentTimeout(bool critical,bool taskRetired=false){
 baseCycle(!taskRetired,false);at(13000);const auto origin=nowFile;
 originalEntry(origin);handle506(1,origin);
 const auto due=timeoutTimerDue;
 check(due&&sgSleepTimeoutOriginalIntent()==origin,"independent timeout did not arm");
 g_sgLastPowerButtonSleepIntentFileTime=0;
 g_sgRepairEligible=false;
 if(taskRetired)g_sgTask={};
 const auto code=static_cast<ULONG>(critical?PBT_APMRESUMECRITICAL:PBT_APMRESUMESUSPEND);
 for(const auto receipt : {ymcc::sleeppower::Dispatch::Receipt{9,0,code,true,origin+10000},
                           ymcc::sleeppower::Dispatch::Receipt{9,nowTick,code,true,0}}) {
  check(sgIgnorePowerReturnBeforeCurrentIntent(receipt),
        "unverifiable forwarded resume cannot retire the independently owned timeout");
  check(timeoutTimerDue==due&&sgSleepTimeoutOriginalIntent()==origin,
        "rejected resume preserves the original deadline");
 }
 for(const auto queryFailure : {PBT_APMQUERYSUSPENDFAILED,PBT_APMQUERYSTANDBYFAILED}) {
  const auto type=static_cast<ULONG>(queryFailure);
  check(sgIgnorePowerReturnBeforeCurrentIntent({9,nowTick,type,true,origin-1}),
        "older query failure cannot retire independently owned timeout");
  check(sgIgnorePowerReturnBeforeCurrentIntent({9,0,type,true,origin+10000}),
        "untimed forwarded query failure cannot retire independently owned timeout");
  check(!sgIgnorePowerReturnBeforeCurrentIntent({9,nowTick,type,true,origin+10000}),
        "current query failure remains eligible for downstream cancellation checks");
 }
 for(const auto receipt : {ymcc::sleeppower::Dispatch::Receipt{9,nowTick,PBT_APMRESUMEAUTOMATIC,true,origin-1},
                           ymcc::sleeppower::Dispatch::Receipt{9,0,PBT_APMRESUMEAUTOMATIC,true,origin},
                           ymcc::sleeppower::Dispatch::Receipt{9,nowTick,PBT_APMRESUMEAUTOMATIC,true,0}}) {
  check(sgIgnorePowerReturnBeforeCurrentIntent(receipt),
        "stale or untimed automatic resume cannot reach recovery for the independent timeout");
 }
 check(!sgIgnorePowerReturnBeforeCurrentIntent({9,nowTick,PBT_APMRESUMEAUTOMATIC,true,origin}),
       "current automatic resume must still reach downstream classification");
 if(!critical)g_sgAutomaticSleepTarget=ymcc::sleeprequest::Mode::Sleep;
 const auto resume=[&]{if(critical)resumeCritical();else resumeInteractive();};
 at(12999);resume();drainActualWake();
 check(timeoutTimerDue==due&&sgSleepTimeoutOriginalIntent()==origin&&frozen==!taskRetired&&!resumeCount,
       "old resume retired the newer independent deadline or its lease");
 at(14000);resume();drainActualWake();
 check(!timeoutTimerDue&&!frozen&&resumeCount==(taskRetired?0:1)&&!requestCount,
       "current resume failed to retire the timeout and release its lease");
 passed(taskRetired?"old-critical-receipt-cannot-retire-timeout-after-game-task-retired":critical?"old-critical-receipt-cannot-retire-independent-timeout":
        "old-classic-interactive-receipt-cannot-retire-independent-timeout");
}
void retiredLifetime(bool exit){
 baseCycle(true,false);const auto origin=nowFile;at(13000);originalEntry(origin);resumeAutomatic();drainActualWake();
 if(exit)g_exitRequested=true;else g_guardEnabled=false;
 at(classificationTimerDue);sgResumeClassificationTick();drainActualWake();
 check(!requestCount&&!classificationTimerDue,"retired lifetime kept timer or dispatched sleep");
 passed(exit?"exit-retires-pending-observation":"disabled-guard-retires-pending-observation");
}
void lateReceipt(){
 baseCycle(true,false);const auto original=nowFile;at(13000);originalEntry(original);handle506(1,original);
 const auto before=original-10000;
 ymcc::sleeppower::Dispatch::Receipt receipt{9,9999,PBT_APMRESUMESUSPEND,true,before};
 check(sgIgnorePowerReturnBeforeCurrentIntent(receipt),"old callback predating original506 was accepted");
 check(frozen&&g_sgTask.generation==generation&&!classificationTimerDue&&!requestCount,"old callback changed successor transaction");
 receipt.tick=0;receipt.fileTime100ns=0;
 check(sgIgnorePowerReturnBeforeCurrentIntent(receipt),"unknown forwarded receive time was rejuvenated");
 // A genuine wake may be received before delayed suspend GUI processing;
 // its original receive FILETIME after506 is sufficient, not UI trigger tick.
 receipt.tick=9999;receipt.fileTime100ns=original+10000;
 check(!sgIgnorePowerReturnBeforeCurrentIntent(receipt),"valid earlier receipt was confused with earlier GUI processing");
 for(const auto code:{PBT_APMQUERYSUSPENDFAILED,PBT_APMQUERYSTANDBYFAILED}){
  receipt={9,9999,static_cast<ULONG>(code),true,before};
  check(sgIgnorePowerReturnBeforeCurrentIntent(receipt),"old query rejection predating original506 could affect the current sleep");
  receipt.tick=0;receipt.fileTime100ns=0;
  check(sgIgnorePowerReturnBeforeCurrentIntent(receipt),"unknown forwarded query rejection could affect the current sleep");
  receipt.tick=9999;receipt.fileTime100ns=original+10000;
  check(!sgIgnorePowerReturnBeforeCurrentIntent(receipt),"fresh query rejection changes the existing cancellation path");
  g_sgRetryInProgress=true;g_sgTask.retryKind=SgRetryKind::EntryFailure;
  g_sgInternalSleepRequest={SgRetryKind::EntryFailure,10000,original+10000};
  check(sgIgnorePowerReturnBeforeCurrentIntent(receipt),"query rejection received before this attempt could advance it");
  receipt.tick=10000;
  check(!sgIgnorePowerReturnBeforeCurrentIntent(receipt),"equal receipt tick was falsely treated as proof of an old query rejection");
  g_sgInternalSleepRequest={};g_sgTask.retryKind=SgRetryKind::None;g_sgRetryInProgress=false;
 }
 passed("old-and-unknown-callback-receipt-versus-original506");
}
void manualCallbackThenBroadcast(){
 baseCycle(true,false);const auto original=nowFile;at(13000);originalEntry(original);resumeAutomatic();drainActualWake();
 at(14000);g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;
 resumeInteractive();drainActualWake();
 check(!classificationTimerDue&&!frozen&&!requestCount,"callback veto followed by PBT left pending observation");
 check(sharedSleepWakeClassified(generation),"final human wake did not reopen software classification gate");
 passed("human-callback-veto-then-PBT-retires-pending");
}
// Accepted-marker controls need a real API path, not an expired display hint.
static void classificationAcceptedWake(bool pid){
 baseCycle(pid,true);const auto origin=nowFile;
 originalEntry(origin);handle506(1,origin);
 at(nowTick+130000);const auto exit=nowFile;resumeAutomatic();drainActualWake();
 g_sgLastKernel507EventFileTime=exit;handle507Native(5,exit);
 check(timerDue&&g_sgTask.retryKind==SgRetryKind::UnexpectedWake,"accepted wake: missing independent admission");
 dispatch();
 check(requestCount==1&&g_sgInternalSleepRequest.dispatchFileTime&&!timerDue,"accepted wake: missing sender marker");
}
const char* retryEntryPublishAt=nullptr;
void retryExitWithNewEntryDuringClassification(const char* publishAt){
 classificationAcceptedWake(true);const auto gen=generation;
 check(requestCount==1&&sgSleepRetryActive()&&!timerDue,"first request was not issued and waiting");
 const auto marker=g_sgInternalSleepRequest.dispatchFileTime;
 const auto spent=g_sgAutomaticSleepBudget.requests();
 const auto resumes=resumeCount;
 const auto unassigned=[&]{return std::count_if(facts.begin(),facts.end(),[](const auto& fact){
  return fact.first=="sleep-retry-failure-attribution"&&fact.second.at("attribution")=="unknown"&&fact.second.at("retryAuthorized")==false;
 });};
 const auto priorUnassigned=unassigned();
 at(nowTick+100);const auto oldExit=nowFile;
 retryEntryPublishAt=publishAt;
 if(publishAt)fixtureSleepFactHook=[](const char* event){
  if(strcmp(event,retryEntryPublishAt)!=0)return;
  fixtureSleepFactHook=nullptr;
  at(nowTick+1);
  sgSleepTimeoutRecordKernel(506,20,nowFile,generation);
  sgPublishSleepEventTime(g_sgLatestSleepEntryFileTime,nowFile);
 };
 handle507Native(7,oldExit);
 check(!timerDue&&requestCount==1&&g_sgAutomaticSleepBudget.requests()==spent,"unattributed or superseded exit cannot authorize or refund another request");
 check(frozen&&resumeCount==resumes&&generation==gen,"unattributed or superseded exit cannot return the exact game lease");
 check(g_sgInternalSleepRequest.dispatchFileTime==marker,"unattributed or superseded exit replaced the accepted request marker");
 if(publishAt){
  check(!fixtureSleepFactHook,"new original entry was not published at the selected log");
  if(strcmp(publishAt,"s0-wake-classified")==0){
   check(unassigned()==priorUnassigned&&sgSleepRetryActive(),"old exit reached request attribution after a newer kernel entry");
  }else{
   check(unassigned()==priorUnassigned+1&&!sgSleepRetryActive(),"new entry during unknown attribution did not retire the superseded retry frame");
  }
 }else{
  check(unassigned()==priorUnassigned+1&&sgSleepRetryActive(),"unattributed short exit did not preserve the accepted retry owner");
 }
 sgDispatchSameModeRetry();check(requestCount==1,"stale timer added another request");
 at(nowTick+100);const auto manual=nowFile;
 g_sgLastPowerButtonWakeEventFileTime=manual;g_sgOriginalPowerButtonWakeFileTime=manual;
 handle507Native(1,manual);drainActualWake();handle507Native(1,manual);drainActualWake();
 check(!frozen&&resumeCount==resumes+1&&!sgSleepRetryActive()&&!timerDue&&requestCount==1&&generation==gen,"valid later wake did not return the original game lease exactly once");
 passed(!publishAt?"unattributed-short-exit-waits-for-valid-wake":strcmp(publishAt,"s0-wake-classified")==0?
  "new-kernel-entry-during-wake-classification-vetoes-retry":"new-kernel-entry-during-unknown-attribution-retires-old-frame");
}
void repeatedAttempt(){
 classificationAcceptedWake(false);
 check(requestCount==1&&!sharedSleepWakeClassified(generation),"accepted retry lost shared classification block");
 confirmRetrySuspend();check(!sgSleepRetryActive(),"retry confirmation failed");
 const auto attempt=g_sgSleepTriggerTick;at(attempt+3000);originalEntry(g_sgInternalSleepRequest.dispatchFileTime);
 resumeAutomatic();drainActualWake();check(classificationTimerDue!=0,"next actual same-generation attempt could not classify");
 check(requestCount==1,"next broadcast refunded or dispatched another request");
 passed("same-generation-next-confirmed-attempt-has-own-first-deadline");
}
void softwareGate(){
 baseCycle(false,false);const auto original=nowFile,gen=generation;
 check(!sharedSleepWakeClassified(gen),"software final wake allowed at sleep boundary");
 at(13000);originalEntry(original);resumeAutomatic();drainActualWake();
 check(!sharedSleepWakeClassified(gen),"system Ready borrowed final software wake permission");
 at(classificationTimerDue);sgResumeClassificationTick();drainActualWake();
#ifdef YMCC_FIXTURE_ACTUAL_SHARED_PUBLICATION
 check(sharedSleepWakeClassified(gen)&&g_sharedPowerPublicationRevision.load()>0&&
  g_sharedPowerProjectionPending.load()&&classificationPublicationPosts==1&&classificationBatteryNotices>0,
  "same-generation final software projection was not published and queued once");
 const auto published=g_sharedPowerPublicationRevision.load();
 publishSharedPowerLifecycle("fixture-coalesced-publication");
 check(g_sharedPowerPublicationRevision.load()==published+1&&classificationPublicationPosts==1&&generation==gen,
  "actual publisher did not coalesce a burst without changing power generation");
#else
 check(sharedSleepWakeClassified(gen)&&softwareReadyNotices==1,"same-generation final software notification missing");
#endif
 g_hardwareWriteGate=false;g_inputReady=false;g_powerLifecycle=PowerLifecycle::Resuming;
 check(sharedSleepWakeClassified(gen),"software classification gate incorrectly requires hardware/InputHost Ready");
 check(!sharedSleepWakeClassified(gen-1),"old generation software admission");g_exitRequested=true;
 check(!sharedSleepWakeClassified(gen),"exit software admission");
#ifdef YMCC_FIXTURE_ACTUAL_SHARED_PUBLICATION
 const auto stopped=g_sharedPowerPublicationRevision.load();
 const auto battery=classificationBatteryNotices.load();
 publishSharedPowerLifecycle("fixture-after-exit");
 check(g_sharedPowerPublicationRevision.load()==stopped&&classificationBatteryNotices==battery&&classificationPublicationPosts==1,
  "actual publisher notified after exit");
#endif
 passed("pure-software-classification-gate-and-same-generation-final-notice");
}
#ifdef YMCC_FIXTURE_ACTUAL_SHARED_PUBLICATION
void publicationEndpointAdmission(){
 g_exitRequested=false;
 classificationConsumePublicationPost(classificationPostReceipt);
 g_sharedPowerProjectionPending=false;g_sleepPowerRedeliveryArmed=false;
 const auto posts=classificationPublicationPosts.load(),timers=classificationTimerAttempts.load();
 const auto revision=g_sharedPowerPublicationRevision.load();
 const auto gen=generation;
 classificationPostSucceeds=classificationTimerSucceeds=false;
 publishSharedPowerLifecycle("fixture-refused-post-and-timer");
 check(classificationPublicationPosts==posts+2&&classificationTimerAttempts==timers+1&&
       !g_sleepPowerRedeliveryArmed&&g_sharedPowerProjectionPending,
       "initial and final posts must refuse while the projection remains due");
 classificationPostSucceeds=classificationTimerSucceeds=true;
 publishSharedPowerLifecycle("fixture-next-valid-publication");
 check(classificationPublicationPosts==posts+3&&classificationTimerAttempts==timers+1&&
       g_sharedPowerPublicationRevision.load()==revision+2&&generation==gen&&g_sharedPowerProjectionPending,
       "next valid publication must retry after both OS delivery endpoints refuse");
 // An untagged timer or sensor notification may take the debt while the
 // publisher's accepted window message is still queued.
 classificationConsumePublicationPost(0);g_sharedPowerProjectionPending=false;
 publishSharedPowerLifecycle("fixture-untagged-delivery-does-not-retire-post");
 check(classificationPublicationPosts==posts+3&&g_sharedPowerProjectionPending,
       "untagged delivery must preserve the outstanding Post receipt");
 classificationConsumePublicationPost(classificationPostReceipt);g_sharedPowerProjectionPending=false;
 const auto savedWindow=g_hwnd;g_hwnd=nullptr;
 publishSharedPowerLifecycle("fixture-window-not-yet-available");
 check(classificationPublicationPosts==posts+3&&classificationTimerAttempts==timers+1&&g_sharedPowerProjectionPending,
       "missing window must retain unscheduled projection debt");
 g_hwnd=savedWindow;
 publishSharedPowerLifecycle("fixture-window-now-available");
 check(classificationPublicationPosts==posts+4&&g_sharedPowerPublicationRevision.load()==revision+5&&generation==gen,
       "first publication after the window becomes available must post current facts");
 classificationConsumePublicationPost(classificationPostReceipt);g_sharedPowerProjectionPending=false;
 const auto fallbackPosts=classificationPublicationPosts.load(),fallbackTimers=classificationTimerAttempts.load();
 classificationRefuseNextPost=true;classificationTimerSucceeds=false;
 publishSharedPowerLifecycle("fixture-final-post-accepted");
 check(!classificationRefuseNextPost&&classificationPublicationPosts==fallbackPosts+2&&
       classificationTimerAttempts==fallbackTimers+1&&g_sharedPowerProjectionPending&&!g_sleepPowerRedeliveryArmed,
       "final post must schedule retained debt when the event and timer cannot");
 publishSharedPowerLifecycle("fixture-coalesce-behind-final-post");
 check(classificationPublicationPosts==fallbackPosts+2&&classificationTimerAttempts==fallbackTimers+1,
       "a later publication coalesces behind the accepted final post");
 classificationConsumePublicationPost(classificationPostReceipt);g_sharedPowerProjectionPending=false;
 const auto priorPosts=classificationPublicationPosts.load(),priorTimers=classificationTimerAttempts.load();
 const auto priorRevision=g_sharedPowerPublicationRevision.load();
 ClassificationPublicationInterleave interleave{true,classificationBatteryNotices.load()+2};
 classificationPublicationInterleave=&interleave;classificationTimerSucceeds=false;
 std::thread first([]{publishSharedPowerLifecycle("fixture-in-flight-post-will-refuse");});
 interleave.postEntered.wait();
 std::thread second([]{publishSharedPowerLifecycle("fixture-competing-current-publication");});
 interleave.secondPublication.wait();interleave.releasePost.count_down();
 first.join();second.join();classificationPublicationInterleave=nullptr;classificationTimerSucceeds=true;
 check(classificationPublicationPosts==priorPosts+2&&classificationTimerAttempts==priorTimers+1&&
       g_sharedPowerPublicationRevision.load()==priorRevision+2&&g_sharedPowerProjectionPending&&!g_sleepPowerRedeliveryArmed,
       "a competing current publication must not coalesce behind an unaccepted Post");
 classificationConsumePublicationPost(classificationPostReceipt);g_sharedPowerProjectionPending=false;
}
#endif
void wakeBeforeEntryGui(bool nonUser,const char* fault=nullptr){
 baseCycle(false,nonUser);const auto original=nowFile,gen=generation;
 at(13000);originalEntry(original);resumeAutomatic();resumeInteractive();drainActualWake();
 at(14000);const auto exit=original+3600*10000ULL;g_sgLastKernel507EventFileTime=exit;handle507Native(32,exit);
 const auto due=timerDue;check(sgSleepRetryActive()&&due,"507 before506GUI did not admit retry");
 deliverOriginalEntryWithJournalFault(original,fault);check(generation==gen&&sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::EntryFailure&&timerDue==due,"late506GUI reset admitted retry or generation");
 check(sgSleepTimeoutOriginalIntent()==original,"late506GUI after retry lost240s identity");
 const auto shown=fixtureDisplayCalls;
 dispatch();check(!requestCount&&fixtureDisplayCalls==shown&&!timerDue&&!sgSleepRetryActive()&&
                  !g_sgAutomaticSleepBudget.requests(),"late506GUI must preserve admission but not refresh the display deadline");
 passed(std::string(nonUser?"507-before506GUI-nonUser-on":"507-before506GUI-nonUser-off")+(fault?std::string("/fault=")+fault:""));
}
void lateOriginalEntryJournalFaults(){
 for(const char* event:{"user-standby","s0-intent-joined-pending-resume"})fieldScenario(false,true,0,0,event);
 wakeBeforeEntryGui(false,"s0-intent-joined-classified-retry");
}
void queuedButtonWakeAcrossKernelEntry(int control){
 baseCycle(true,false);const auto original=nowFile,gen=generation;
 at(13000);originalEntry(original);resumeAutomatic();drainActualWake();handle506(1,original);
 const auto due=classificationTimerDue;
 check(due&&frozen,"queued button control did not retain the original sleep lease");
 at(14000);const auto queued=nowFile;
 sgPublishSleepEventTime(g_sgLastPowerButtonWakeEventFileTime,queued);
 sgPublishSleepEventTime(g_sgOriginalPowerButtonWakeFileTime,queued);
 at(15000);const auto entry=control?nowFile:queued-1;
 // Native ingress publishes this even when a non-user 506 has no intent message.
 if(control==3){
  fixtureSleepFactHook=+[](const char* event){
   if(strcmp(event,"s0-wake-message")!=0)return;
   fixtureSleepFactHook=nullptr;
   sgPublishSleepEventTime(g_sgLatestSleepEntryFileTime,nowFile);
  };
 }else sgPublishSleepEventTime(g_sgLatestSleepEntryFileTime,entry);
 const auto newerButton=nowFile+10000;
 if(control==2){
  at(15001);
  sgPublishSleepEventTime(g_sgLastPowerButtonWakeEventFileTime,newerButton);
  sgPublishSleepEventTime(g_sgOriginalPowerButtonWakeFileTime,newerButton);
 }
 handle507Native(1,queued);drainActualWake();
 check(!fixtureSleepFactHook,"506 did not arrive at the selected logging boundary");
 if(control){
  check(classificationTimerDue==due&&frozen&&resumeCount==0&&!requestCount,
        "old queued button 507 ended classification or released the lease after a newer original 506");
  at(15001);
  sgPublishSleepEventTime(g_sgLastPowerButtonWakeEventFileTime,newerButton);
  sgPublishSleepEventTime(g_sgOriginalPowerButtonWakeFileTime,newerButton);
  handle507Native(1,newerButton);drainActualWake();
 }
 check(!classificationTimerDue&&!frozen&&resumeCount==1&&!requestCount&&generation==gen,
       "current original button 507 did not complete the retained lease once");
 passed(std::string("queued-button-507-vs-original-506/")+std::to_string(control));
}
void queued507AcrossSuspendReceipt(int control){
 baseCycle(true,false);const auto original=nowFile,gen=generation;
 at(13000);originalEntry(original);resumeAutomatic();drainActualWake();handle506(1,original);
 const auto due=classificationTimerDue;
 check(due&&frozen,"queued 507 control did not retain the original sleep lease");
 at(14000);const auto queued=nowFile;
 const auto receipt=[&](ULONGLONG stamp){
  check(g_sleepPowerDispatch.callback(PBT_APMSUSPEND,nowTick,[](const auto&){return true;},stamp),
        "suspend ingress did not queue");
 };
 if(control!=3){
  sgPublishSleepEventTime(g_sgLastPowerButtonWakeEventFileTime,queued);
  sgPublishSleepEventTime(g_sgOriginalPowerButtonWakeFileTime,queued);
 }
 at(15000);
 if(control==2){
  fixtureSleepFactHook=+[](const char* event){
   if(strcmp(event,"s0-wake-message")!=0)return;
   fixtureSleepFactHook=nullptr;
   g_sleepPowerDispatch.callback(PBT_APMSUSPEND,nowTick,[](const auto&){return true;},nowFile);
  };
 }else receipt(control?nowFile:queued-1);
 handle507Native(control==3?20:1,queued);drainActualWake();
 check(!fixtureSleepFactHook&&g_sleepPowerDispatch.pendingSuspend(),"suspend did not arrive at the selected ingress point");
 if(control){
  check(classificationTimerDue==due&&frozen&&resumeCount==0&&!requestCount&&generation==gen,
        "old queued 507 settled classification after a newer native suspend receipt");
 }else{
  check(!classificationTimerDue&&!requestCount&&generation==gen,
        "an older native suspend receipt prevented current 507 classification");
 }
 passed(std::string("queued-507-vs-native-suspend/")+std::to_string(control));
}
void automatic507AcrossIntentChange(bool newGeneration){
 baseCycle(true,true);const auto original=nowFile;
 at(13000);originalEntry(original);resumeAutomatic();drainActualWake();handle506(1,original);
 at(14000);const auto queued=nowFile;
 at(15000);const auto previousReason=g_sgLastS0WakeReason;
 if(newGeneration){
  fixtureSleepFactHook=+[](const char* event){
   if(strcmp(event,"s0-wake-message")!=0)return;
   fixtureSleepFactHook=nullptr;
   ++generation;
  };
 }else{
  fixtureSleepFactHook=+[](const char* event){
   if(strcmp(event,"s0-wake-message")!=0)return;
   fixtureSleepFactHook=nullptr;
   g_sgLastPowerButtonSleepIntentFileTime=nowFile;
  };
 }
 handle507Native(32,queued);
 check(!fixtureSleepFactHook,"successor scope change did not arrive during wake journal");
 check(g_sgLastS0WakeReason==previousReason&&!requestCount,"old automatic 507 changed state after its intent retired");
 passed(newGeneration?"automatic-507-generation-retired":"automatic-507-intent-retired");
}
void queuedS4SupersededBeforeWorker(){
 g_sgOriginalHibernateIngress={};
 baseCycle(true,false);const auto origin=nowFile;
 at(13000);originalEntry(origin);resumeAutomatic();drainActualWake();handle506(1,origin);
 at(14000);handleS4();
 check(actualWakeQueue.size()==1&&frozen,"S4 work did not queue with its original lease");
 at(14001);g_sgOriginalHibernateIngress={generation,nowFile};
 drainActualWake();
 check(frozen&&resumeCount==0,"older queued S4 work thawed the lease");
 handleS4();drainActualWake();
 check(!frozen&&resumeCount==1&&g_powerLifecycle==PowerLifecycle::Ready,"latest S4 work did not restore the lease and Ready");
 g_powerLifecycle=PowerLifecycle::Resuming;
 const auto boundary=capturePowerResumeBoundary(nowFile);
 const auto ticket=recordPowerResumeReady(generation,boundary,true,PowerResumeReadyReceipt::Origin::KernelS4);
 check(ticket&&readPowerResumeReady(generation,ticket).ticket==ticket,"equal original 107 did not admit a Ready receipt");
 at(nowTick+1);g_sgOriginalHibernateIngress={generation,nowFile};
 check(!readPowerResumeReady(generation,ticket).ticket,"newer original 107 did not retire the pending Ready receipt");
 g_sgOriginalHibernateIngress={};
 passed("s4-queued-worker-rejects-older-original107");
}
void criticalDuringPending(){
 baseCycle(true,false);const auto original=nowFile,gen=generation;
 at(13000);originalEntry(original);resumeAutomatic();drainActualWake();
 check(classificationTimerDue&&frozen,"critical control did not begin pending");
 at(14000);resumeCritical();drainActualWake();
 check(!classificationTimerDue&&!frozen&&resumeCount==1&&!requestCount,"critical resume left pending observation or lease");
 sgResumeClassificationTick();drainActualWake();
 check(generation==gen&&!requestCount&&sharedSleepWakeClassified(gen),"late timer changed critical final wake");
 passed("critical-resume-retires-pending-and-late-timer");
}
void finalResumeBeforeRetryAttempt(bool critical){
 baseCycle(true,false);const auto origin=nowFile,gen=generation;
 at(13000);originalEntry(origin);handle506(1,origin);
 g_sgRetryInProgress=true;g_sgTask.retryKind=SgRetryKind::SleepTimeout;
 g_sgInternalSleepRequest={SgRetryKind::SleepTimeout,15000,epoch+15000*10000ULL};
 g_sgLastPowerButtonSleepIntentFileTime=0;
 g_sgRepairEligible=false;
 if(!critical)g_sgAutomaticSleepTarget=ymcc::sleeprequest::Mode::Sleep;
 for(const auto code:{PBT_APMQUERYSUSPENDFAILED,PBT_APMQUERYSTANDBYFAILED}) {
  const auto type=static_cast<ULONG>(code);
  check(sgIgnorePowerReturnBeforeCurrentIntent({9,14000,type,true,epoch+14000*10000ULL}),
        "previous query failure reached the newer retry after the original marker retired");
  check(!sgIgnorePowerReturnBeforeCurrentIntent({10,15000,type,true,epoch+15000*10000ULL}),
        "equal-tick query failure still belongs to downstream attribution checks");
 }
 at(15000);
 const auto observed=g_sleepPowerDispatch.observedSequence();
 check(observed!=0,"fixture needs a coordinator observation before dispatch");
 sgMarkInternalSleepRequest(SgRetryKind::SleepTimeout,observed);
 // Start after the independent timer has retired, with the accepted retry still active.
 sgSleepTimeoutStop("fixture-timeout-retired");
 check(!sgSleepTimeoutOwnedOriginalIntent()&&sgSleepRetryActive(),"fixture did not isolate retry ownership");
 for(const ULONG type:{PBT_APMRESUMECRITICAL,PBT_APMRESUMESUSPEND,PBT_APMRESUMEAUTOMATIC,
                      PBT_APMQUERYSUSPENDFAILED,PBT_APMQUERYSTANDBYFAILED}) {
  check(sgIgnorePowerReturnBeforeCurrentIntent({observed,nowTick,type,true,nowFile}),
        "already observed return in the dispatch tick reached the newer retry");
  check(!sgIgnorePowerReturnBeforeCurrentIntent({observed+1,nowTick,type,true,nowFile}),
        "new return in the dispatch tick must remain eligible for downstream checks");
  check(sgIgnorePowerReturnBeforeCurrentIntent({9,0,type,true,epoch+16000*10000ULL}),
        "forwarded return without receipt tick reached dispatched retry");
  check(sgIgnorePowerReturnBeforeCurrentIntent({9,16000,type,true,0}),
        "forwarded return without receipt FILETIME reached dispatched retry");
  check(!sgIgnorePowerReturnBeforeCurrentIntent({10,16000,type,true,epoch+16000*10000ULL}),
        "current timed return must remain eligible after timeout retires");
 }
 const auto resume=[&]{if(critical)resumeCritical();else resumeInteractive();};
 at(14000);resume();drainActualWake();
 check(frozen&&!resumeCount&&sgSleepRetryActive()&&generation==gen,
       "final resume receipt predating the current attempt ended its retry or lease");
 at(16000);resume();drainActualWake();
 check(!frozen&&resumeCount==1&&!sgSleepRetryActive()&&!requestCount,
       "fresh final resume receipt failed to release the current attempt");
 passed(critical?"old-critical-receipt-does-not-end-newer-timeout-attempt":
        "old-classic-interactive-receipt-does-not-end-newer-timeout-attempt");
}
void automaticResumeBeforeRetryAttempt(bool hibernate){
 baseCycle(true,false);const auto origin=nowFile,gen=generation;
 at(13000);originalEntry(origin);handle506(1,origin);
 g_sgRetryInProgress=true;g_sgTask.retryKind=SgRetryKind::SleepTimeout;
 g_sgInternalSleepRequest={SgRetryKind::SleepTimeout,15000,epoch+15000*10000ULL};
 g_sgLastPowerButtonSleepIntentFileTime=0;
 g_sgRepairEligible=false;
 g_sgAutomaticSleepTarget=hibernate?ymcc::sleeprequest::Mode::Hibernate:ymcc::sleeprequest::Mode::Sleep;
 at(14000);
 check(sgIgnorePowerReturnBeforeCurrentIntent({1,nowTick,PBT_APMRESUMEAUTOMATIC,true,nowFile}),
       "automatic resume receipt predating the current attempt entered recovery");
 at(15000);
 check(!sgIgnorePowerReturnBeforeCurrentIntent({2,nowTick,PBT_APMRESUMEAUTOMATIC,true,nowFile}),
       "equal receipt tick was falsely treated as proof of an old automatic resume");
 resumeAutomatic();drainActualWake();
 check(frozen&&!resumeCount&&sgSleepRetryActive()&&generation==gen&&!requestCount,
       "equal-tick automatic resume must keep the classic attempt and game lease until final wake");
 at(16000);resumeCritical();drainActualWake();
 check(!frozen&&resumeCount==1&&!sgSleepRetryActive()&&!requestCount,
       "current final wake did not release the classic attempt exactly once");
 passed(hibernate?"old-automatic-receipt-before-s4-attempt":"old-automatic-receipt-before-s3-attempt");
}
void criticalRenewsCancellationReady(){
 baseCycle(true,false);const auto gen=generation;
 at(13000);
 const auto boundary=g_sleepPowerDispatch.observedSleepBoundarySequence();
 check(g_sgCancellationReady.bind(gen,nowFile,boundary),"could not seed same-generation cancellation Ready");
 at(14000);g_sgLatestSleepEntryFileTime=nowFile;
 g_sgCancellationReady.observeRevokingKernelEntry(nowFile);
 check(!g_sgCancellationReady.allowsCurrent(gen,boundary),"new entry did not revoke old cancellation Ready");
 at(13500);resumeCritical();drainActualWake();
 check(frozen&&!resumeCount&&!requestCount,"critical receipt older than the kernel entry changed the current lease");
 check(!g_sgCancellationReady.allowsCurrent(gen,boundary),"stale critical resume renewed cancellation Ready");
 at(15000);resumeCritical();drainActualWake();
 check(!frozen&&!requestCount,"critical resume must return the lease without requesting sleep");
 check(g_sgCancellationReady.allowsCurrent(gen,boundary),"current critical resume left cancellation Ready revoked");
 passed("current-critical-resume-renews-same-generation-cancellation-ready");
}
void missingKernelEvidence(bool pid){
 baseCycle(pid,false);const auto gen=generation;at(13000);
 // No original506 callback, no506 GUI and no507 at all.
 resumeAutomatic();resumeInteractive();drainActualWake();
 check(classificationTimerDue&&g_sgTask.generation==gen,"missing Kernel evidence did not enter bounded wait");
 const auto due=classificationTimerDue;at(due);sgResumeClassificationTick();drainActualWake();
 check(!classificationTimerDue&&!requestCount&&!frozen&&g_sgTask.generation==0,"missing all Kernel evidence failed normal bounded return");
 check(resumeCount==(pid?1:0)&&generation==gen&&sharedSleepWakeClassified(gen),"missing Kernel evidence changed exact owner or generation");
 if(pid){
  g_sgRetrySleepTimeout=false;sgSleepTimeoutStop("fixture-independent-timeout-off");
  const auto original=g_sgResumeClassification.origin;
  check(original!=0,"retired classification lost its original observation");
  static unsigned hits=0;hits=0;
  fixtureSleepFactHook=[](const char* event){if(strcmp(event,"s0-intent-ignored")==0){++hits;throw std::runtime_error("retired entry journal fault");}};
  const bool ignored=sgJoinResumeEntryObservationOriginal(1,original);
  fixtureSleepFactHook=nullptr;
  check(ignored&&hits==1,"late original did not exercise the retired-entry branch");
  check(generation==gen&&!requestCount&&!frozen&&resumeCount==1&&sharedSleepWakeClassified(gen),"retired original reopened a settled wake");
  passed("retired-entry-original-remains-ignored-on-journal-failure");
 }
 passed(pid?"missing506-and507-normal-return/pid=yes":"missing506-and507-normal-return/pid=no");
}
static const char* failingClassificationObserver=nullptr;
static unsigned classificationObserverVisits[3]{};
static void classificationObserverFault(const char* name){
 const int index=strcmp(name,"steam-close")==0?0:strcmp(name,"steam-interactive")==0?1:
   strcmp(name,"resume-classification-complete")==0?2:-1;
 if(index<0)return;
 ++classificationObserverVisits[index];
 if(strcmp(name,failingClassificationObserver)==0)throw std::runtime_error("classification observer fault");
}
void classificationCompletionObserverFaults(){
 bool allContinue=true;
 for(const char* observer:{"steam-close","steam-interactive","resume-classification-complete"}){
  baseCycle(true,false);const auto gen=generation;at(13000);
  resumeAutomatic();resumeInteractive();drainActualWake();
  check(classificationTimerDue&&frozen&&!resumeCount,"observer control did not hold the original game lease");
  at(classificationTimerDue);
  failingClassificationObserver=observer;
  for(auto& visits:classificationObserverVisits)visits=0;
  fixtureSleepFactHook=classificationObserverFault;
  fixtureClassificationSteamPort=classificationObserverFault;
  bool escaped=false;
  try{sgResumeClassificationTick();}catch(const std::runtime_error&){escaped=true;}
  fixtureSleepFactHook=nullptr;fixtureClassificationSteamPort=nullptr;
  drainActualWake();
  sgResumeClassificationTick();drainActualWake();
  const bool continued=!escaped&&!classificationTimerDue&&!requestCount&&!frozen&&resumeCount==1&&
   generation==gen&&sharedSleepWakeClassified(gen)&&classificationObserverVisits[0]==1&&
   classificationObserverVisits[1]==1&&classificationObserverVisits[2]==1;
  std::cout<<"CLASSIFICATION_OBSERVER_FAULT "<<json{{"observer",observer},{"escaped",escaped},
   {"leaseRetained",frozen},{"resumes",resumeCount},{"sleepRequests",requestCount},
   {"observerVisits",{classificationObserverVisits[0],classificationObserverVisits[1],classificationObserverVisits[2]}},
   {"continued",continued}}.dump()<<"\n";
  allContinue&=continued;
  if(continued)passed(std::string("classification-completion-observer-fault/")+observer);
 }
 check(allContinue,"classification observer failure stranded the public wake or replayed a consumer");
}
void classificationTimerAcrossJournal506(){
 for(int order:{-1,0,1,2,3,4,5}){
  const bool idle=order==2,settings=order==3,manual=order>=4;
  const bool originalWakeReceipt=order==4;
  baseCycle(true,false);const auto origin=nowFile,gen=generation;
  at(13000);originalEntry(origin);resumeAutomatic();resumeInteractive();drainActualWake();
  const auto receipt=nowFile,due=classificationTimerDue;
  check(due>nowTick&&frozen&&!resumeCount&&!sharedSleepWakeClassified(gen),"journal 506: old resume did not enter classification");
  const auto entry=order<0?receipt-1:order>0?receipt+1:receipt;
  at(due);
  // Callback journal is visible; do not publish a window entry, intent or generation.
  g_sgKernelCycles.record(506,{entry,gen,idle?12:1});
  check(g_sgKernelCycles.latest().entry.at==entry&&g_sgLatestUserSleepEntryFileTime.load()==origin,
        "journal 506: fixture accidentally published successor intent");
  for(auto& visits:classificationObserverVisits)visits=0;
  fixtureClassificationSteamPort=classificationObserverFault;
  if(settings){
   g_sgRetryEntryFailure=g_sgRetrySleepTimeout=false;
   consumeActualSettingsCancellation();
  }else if(manual){
   if(originalWakeReceipt)sgRecordOriginalButtonWake(nowFile,gen);
   else g_sgOriginalPowerButtonWakeFileTime=nowFile; // Watermark alone cannot authorize recovery.
   g_sgLastPowerButtonWakeEventFileTime=nowFile;
   handle507Native(1,nowFile);
  }else sgResumeClassificationTick();
  drainActualWake();
  fixtureClassificationSteamPort=nullptr;
  std::cout<<"CLASSIFICATION_TIMER_JOURNAL_506 "<<json{{"order",order},{"resumes",resumeCount},
   {"steamClose",classificationObserverVisits[0]},{"steamInteractive",classificationObserverVisits[1]},
   {"classified",sharedSleepWakeClassified(gen)},{"frozen",frozen}}.dump()<<std::endl;
  check(!classificationTimerDue&&!requestCount&&generation==gen,"journal 506: timer changed generation or sent sleep");
  if(manual&&originalWakeReceipt){
   check(!frozen&&resumeCount==1&&sharedSleepWakeClassified(gen)&&!classificationObserverVisits[1],
         "journal 506: current button wake was suppressed or replayed the old interactive receipt");
  }else if(order>0&&!idle){
   check(frozen&&!resumeCount&&!sharedSleepWakeClassified(gen)&&!classificationObserverVisits[0]&&!classificationObserverVisits[1],
         "journal 506: superseded timer published recovery for the old resume");
   originalEntry(entry);handle506(1,entry);
   at(nowTick+100);const auto wake=nowFile;
   sgRecordOriginalButtonWake(wake,generation);g_sgLastPowerButtonWakeEventFileTime=wake;
   handle507Native(1,wake);drainActualWake();
   check(!frozen&&resumeCount==1&&!requestCount&&sharedSleepWakeClassified(generation),
         "journal 506: current human wake did not recover once");
  }else check(!frozen&&resumeCount==1&&sharedSleepWakeClassified(gen)&&classificationObserverVisits[0]==1&&
              classificationObserverVisits[1]==1,"journal 506: same or older entry blocked normal recovery");
  passed(std::string("classification-timer-journal-506/")+std::to_string(order));
 }
}
static const std::function<void(const char*)>* classificationConsumerInjection=nullptr;
static void classificationConsumerInjectionPort(const char* name){(*classificationConsumerInjection)(name);}
void classificationConsumerAcrossJournal506(){
 bool allCurrent=true;
 const char* stages[]={"resume-classification-stopped","steam-close","steam-interactive","resume-classification-complete"};
 for(int row:{0,1,2,3,4,5,6}){
  const bool manual=row==6;
  const int stage=manual?0:row<4?row:1;const bool stale=row<4||manual;
  baseCycle(true,false);const auto origin=nowFile,gen=generation;at(13000);
  originalEntry(origin);resumeAutomatic();resumeInteractive();drainActualWake();
  const auto receipt=nowFile,due=classificationTimerDue;
  check(due>nowTick&&frozen&&!resumeCount,"consumer journal 506: classification not held");
  at(due);
  unsigned inserted=0;unsigned visits[3]={};ULONGLONG entry=0;
  const std::function<void(const char*)> hook=[&](const char* name){
   for(int i=0;i<3;++i)if(strcmp(name,stages[i+1])==0)++visits[i];
   if(strcmp(name,stages[stage])==0){
    ++inserted;
    if(manual)at(nowTick+1); // This 506 is newer even than the accepted 507.
    entry=row==5?receipt:nowFile;
    g_sgKernelCycles.record(506,{entry,gen,row==4?12:1});
   }
  };
  // The production body crosses log and Steam ports; inject only the existing journal publication.
  classificationConsumerInjection=&hook;
  fixtureSleepFactHook=classificationConsumerInjectionPort;fixtureClassificationSteamPort=classificationConsumerInjectionPort;
  if(manual){
   sgRecordOriginalButtonWake(nowFile,gen);g_sgLastPowerButtonWakeEventFileTime=nowFile;
   handle507Native(1,nowFile);
  }else sgResumeClassificationTick();
  drainActualWake();
  fixtureSleepFactHook=nullptr;fixtureClassificationSteamPort=nullptr;classificationConsumerInjection=nullptr;
  check(inserted==1&&generation==gen&&!classificationTimerDue&&!requestCount&&
        (g_sgLatestUserSleepEntryFileTime.load()==origin),"consumer journal 506: invalid fixture order");
  const bool correct=frozen==stale&&resumeCount==unsigned(!stale)&&sharedSleepWakeClassified(gen)==!stale&&
    visits[0]==unsigned(!stale||stage>=1)&&visits[1]==unsigned(!stale||stage>=2)&&visits[2]==unsigned(!stale||stage>=3);
  std::cout<<"CLASSIFICATION_CONSUMER_JOURNAL_506 "<<json{{"row",row},{"correct",correct},{"resumes",resumeCount},
    {"frozen",frozen},{"classified",sharedSleepWakeClassified(gen)},{"visits",{visits[0],visits[1],visits[2]}}}.dump()<<std::endl;
  allCurrent&=correct;
  if(correct){
   if(stale){
    originalEntry(entry);handle506(1,entry);
    at(nowTick+100);const auto wake=nowFile;
    sgRecordOriginalButtonWake(wake,generation);g_sgLastPowerButtonWakeEventFileTime=wake;
    handle507Native(1,wake);drainActualWake();
    check(!frozen&&resumeCount==1&&!requestCount&&sharedSleepWakeClassified(generation),
          "consumer journal 506: successor button could not release the retained lease once");
   }
   passed(std::string("classification-consumer-journal-506/")+std::to_string(row));
  }
 }
 check(allCurrent,"classification completion sent a stale downstream recovery");
}
void actualSettingsCancellation(){
 baseCycle(true,false);const auto original=nowFile,gen=generation;
 at(13000);originalEntry(original);resumeAutomatic();drainActualWake();
 const auto due=classificationTimerDue;g_sgRetryEntryFailure=false;
 consumeActualSettingsCancellation();drainActualWake();
 check(classificationTimerDue==due&&frozen&&g_guardEnabled,"one remaining classification feature was canceled");
 g_sgRetrySleepTimeout=false;consumeActualSettingsCancellation();drainActualWake();
 check(!classificationTimerDue&&!frozen&&!requestCount&&g_sgTask.generation==0&&g_guardEnabled,"actual settings branch did not return pending lease");
 sgResumeClassificationTick();drainActualWake();
 check(generation==gen&&!requestCount&&sharedSleepWakeClassified(gen),"late timer revived disabled classification");
 passed("actual-setConfig-both-features-off-while-guard-on");
}

#ifdef YMCC_PUBLIC_CLASSIFICATION_FACTS
static unsigned publicFactChecks=0;static json publicFactRows=json::array();
static void publicFactRequire(bool ok,const char* why){++publicFactChecks;check(ok,why);}
static void publicFactsReset(){baseCycle(false,false);ymcc::sleeppower::nativeWakeFacts.resetLocked();const auto origin=nowFile;ymcc::sleeppower::nativeWakeFacts.kernel(generation,506,1,-1,origin,nowFile);at(13000);originalEntry(origin);resumeAutomatic();drainActualWake();}
static bool publicFactsAllowed(){const auto f=[](){std::lock_guard lock(ymcc::sleeppower::nativeWakeFacts.mutex);return ymcc::sleeppower::nativeWakeFacts.snapshotForLocked(generation,4,1,generation);}();ymcc::sleeppower::CompletedWake v;v.generation=generation;v.epoch=4;v.boundary=1;v.boundaryGeneration=generation;v.readyGeneration=f.readyCommit.generation;v.readyEpoch=f.readyCommit.configEpoch;v.readyBoundary=f.readyCommit.boundaryFileTime;v.interactiveGeneration=f.interactiveResume.generation;v.interactiveEpoch=f.interactiveResume.configEpoch;v.interactiveBoundary=f.interactiveResume.boundaryFileTime;v.interactiveAt=f.interactiveResume.eventFileTime;v.completedGeneration=f.completedResume.generation;v.completedEpoch=f.completedResume.configEpoch;v.completedBoundary=f.completedResume.boundaryFileTime;v.completedAt=f.completedResume.eventFileTime;v.latestEntry=f.kernelSleepEntry.eventFileTime;v.now=nowFile;v.interactiveReceiptTick=f.interactiveResume.receiptTick;v.nowTick=nowTick;v.limitMs=60000;v.eventId=f.completedResume.eventId;v.ownerAllowed=sharedSleepWakeClassified(generation);v.retrying=sgSleepRetryActive();v.ready=g_powerLifecycle==PowerLifecycle::Ready;return ymcc::sleeppower::completedWake(v)==ymcc::sleeppower::CompletedWakeResult::Allowed;}
static void publicFactFinish(){ymcc::sleeppower::nativeWakeFacts.kernel(generation,507,1,-1,nowFile,nowFile);at(classificationTimerDue);sgResumeClassificationTick();drainActualWake();ymcc::sleeppower::nativeWakeFacts.ready(generation);}
static int publicFactsMain(bool firstOnly,bool retryOnly=false){
 const auto test=[&](const char* name,const auto& fn){if(retryOnly&&strcmp(name,"accepted-retry-held-interactive-remains-public")!=0)return;if(firstOnly&&!publicFactRows.empty())return;const auto n=publicFactChecks;try{fn();publicFactRows.push_back({{"name",name},{"pass",true},{"checks",publicFactChecks-n}});}catch(const std::exception& e){publicFactRows.push_back({{"name",name},{"pass",false},{"checks",publicFactChecks-n},{"reason",e.what()}});}};
 test("held-interactive-pbt-retained-and-joins-after-classification",[]{publicFactsReset();const auto first=classificationTimerDue;resumeInteractive();const auto f=ymcc::sleeppower::nativeWakeFacts.snapshot();publicFactRequire(f.interactiveResume.generation==generation&&f.interactiveResume.eventFileTime==nowFile,"held-pbt-missing-from-public-native-owner");publicFactRequire(!publicFactsAllowed()&&!sharedSleepWakeClassified(generation),"pending-evidence-granted-action");publicFactFinish();publicFactRequire(publicFactsAllowed(),"classification-complete-cannot-join-original-public-pbt");publicFactRequire(!requestCount&&nowTick==first,"classification-clock-or-action-refunded");});
 test("critical-interactive-is-native-evidence",[]{publicFactsReset();publicActualInteractiveIngress(PBT_APMRESUMECRITICAL,{21,nowTick,PBT_APMRESUMECRITICAL,false,nowFile},false);publicFactRequire(ymcc::sleeppower::nativeWakeFacts.snapshot().interactiveResume.eventFileTime==nowFile,"critical-public-receipt-missing");publicFactRequire(!publicFactsAllowed(),"critical-proof-bypassed-held-classification");});
 test("classifier-manual-veto-refills-only-with-original-time",[]{
  for(bool timed:{false,true}){
   baseCycle(true,false);const auto origin=nowFile;at(13000);originalEntry(origin);
   resumeAutomatic();drainActualWake();handle506(1,origin);
   publicFactRequire(classificationTimerDue&&frozen&&g_sgAutomaticSleepBudget.consume(),"classifier was not holding a charged cycle");
   at(classificationTimerDue);g_sgLastPowerButtonWakeEventFileTime=nowFile;
   if(timed)g_sgOriginalPowerButtonWakeFileTime=nowFile;
   sgResumeClassificationTick();drainActualWake();
   publicFactRequire(!classificationTimerDue&&!frozen&&!requestCount,"manual veto did not recover the original lease");
   publicFactRequire(g_sgAutomaticSleepBudget.requests()==(timed?0:1),"classifier incorrectly refilled the shared budget");
   if(timed){
    publicFactRequire(g_sgAutomaticSleepBudget.consume(),"could not charge after first wake consumption");
    const auto originalWake=nowFile;at(nowTick+1);handle507Native(1,originalWake);drainActualWake();
    publicFactRequire(g_sgAutomaticSleepBudget.requests()==1&&!requestCount,"GUI replay refunded an allowance already granted by classifier");
   }
  }
 });
 test("duplicate-held-pbt-keeps-first-classification-deadline",[]{publicFactsReset();const auto due=classificationTimerDue;resumeInteractive();for(int i=0;i<10;++i){at(13001+i);resumeInteractive();}publicFactRequire(classificationTimerDue==due&&!requestCount,"duplicate-held-pbt-refunded-clock-or-sleep");publicFactRequire(ymcc::sleeppower::nativeWakeFacts.snapshot().interactiveResume.receiptTick==nowTick,"later-real-public-receipt-not-observed");publicFactFinish();publicFactRequire(publicFactsAllowed(),"last-current-interactive-fact-not-joinable");});
 test("delayed-gui-preserves-original-receipt-time",[]{publicFactsReset();const auto original=nowFile;at(14000);publicActualInteractiveIngress(PBT_APMRESUMESUSPEND,{22,13000,PBT_APMRESUMESUSPEND,true,original},true);publicFactRequire(ymcc::sleeppower::nativeWakeFacts.snapshot().interactiveResume.eventFileTime==original,"queued-pbt-rejuvenated-to-gui-time");publicFactRequire(!publicFactsAllowed(),"queued-pbt-granted-while-held");});
 test("future-interactive-receipt-refused",[]{publicFactsReset();publicActualInteractiveIngress(PBT_APMRESUMESUSPEND,{23,nowTick+1,PBT_APMRESUMESUSPEND,true,nowFile},true);publicFactRequire(!ymcc::sleeppower::nativeWakeFacts.snapshot().interactiveResume.eventFileTime,"future-pbt-receipt-granted");});
 test("expired-interactive-receipt-refused",[]{publicFactsReset();at(73000);publicActualInteractiveIngress(PBT_APMRESUMESUSPEND,{24,13000,PBT_APMRESUMESUSPEND,true,nowFile-60000ULL*10000},true);publicFactRequire(!ymcc::sleeppower::nativeWakeFacts.snapshot().interactiveResume.eventFileTime,"expired-pbt-receipt-rejuvenated");});
 test("automatic-broadcast-is-not-interactive-evidence",[]{publicFactsReset();publicActualInteractiveIngress(PBT_APMRESUMEAUTOMATIC,{25,nowTick,PBT_APMRESUMEAUTOMATIC,true,nowFile},true);publicFactRequire(!ymcc::sleeppower::nativeWakeFacts.snapshot().interactiveResume.eventFileTime,"automatic-broadcast-promoted-to-interactive");});
 test("late-new-entry-still-revokes-held-interactive-join",[]{publicFactsReset();resumeInteractive();at(14000);ymcc::sleeppower::nativeWakeFacts.kernel(generation,506,20,-1,nowFile,nowFile);publicFactFinish();publicFactRequire(!publicFactsAllowed(),"late-entry-borrowed-older-held-pbt");publicFactRequire(!requestCount,"public-facts-test-issued-sleep");});
 test("accepted-retry-held-interactive-remains-public",[]{publicFactsReset();const auto origin=ymcc::sleeppower::nativeWakeFacts.snapshot().kernelSleepEntry.eventFileTime;at(14000);const auto firstExit=origin+3600*10000ULL;g_sgLastKernel507EventFileTime=firstExit;handle507Native(32,firstExit);dispatch();publicFactRequire(requestCount==1&&sgSleepRetryActive(),"actual-retry-not-accepted");at(nowTick+1);resumeInteractive();publicFactRequire(ymcc::sleeppower::nativeWakeFacts.snapshot().interactiveResume.eventFileTime==nowFile,"accepted-retry-lost-public-interactive");publicFactRequire(!publicFactsAllowed(),"accepted-retry-public-proof-granted-action");at(nowTick+1);ymcc::sleeppower::nativeWakeFacts.kernel(generation,507,1,-1,nowFile,nowFile);g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;handle507Native(1,nowFile);drainActualWake();ymcc::sleeppower::nativeWakeFacts.ready(generation);publicFactRequire(!sgSleepRetryActive()&&publicFactsAllowed(),"valid-final-wake-cannot-join-accepted-retry-pbt");publicFactRequire(requestCount==1,"accepted-retry-replayed-sleep");});
 const auto retryReturn=[&](int control){
  baseCycle(true,false);
  const auto gen=generation,origin=nowFile;
  ymcc::sleeppower::nativeWakeFacts.resetLocked();
  ymcc::sleeppower::nativeWakeFacts.kernel(gen,506,1,-1,origin,nowFile);
  originalEntry(origin);handle506(1,origin);
  at(12000);const auto firstExit=origin+1553*10000ULL;
  g_sgLastKernel507EventFileTime=firstExit;handle507Native(32,firstExit);dispatch();
  publicFactRequire(requestCount==1&&sgSleepRetryActive(),"retry not accepted");
  at(92752);const auto oldS4=origin+13000*10000ULL;
  sgSleepTimeoutRecordSystemSuccess(oldS4);
  ymcc::sleeppower::nativeWakeFacts.kernel(gen,107,-1,5,oldS4,nowFile);
  at(94000);const auto retryEntry=nowFile-640*10000ULL,finalExit=nowFile-73*10000ULL;
  if(control!=4)sgSleepTimeoutRecordKernel(506,20,retryEntry,gen);
  ymcc::sleeppower::nativeWakeFacts.kernel(gen,506,20,-1,retryEntry,nowFile);
  sgRememberKernelSleepEntry(20,retryEntry);
  handleSuspendAdmission();
  const auto confirmedRetrySequence=g_sleepPowerDispatch.latestSleepBoundary().sequence;
  publicFactRequire(!sgSleepRetryActive()&&g_powerLifecycle==PowerLifecycle::Suspended&&generation==gen&&frozen,"retry suspend did not retain original target");
  if(control==1){
   at(94009);const auto fresh=nowFile;
   sgSleepTimeoutRecordSystemSuccess(fresh);
   ymcc::sleeppower::nativeWakeFacts.kernel(gen,107,-1,5,fresh,nowFile);
   handleS4(gen,static_cast<LPARAM>(fresh));drainActualWake();
   publicFactRequire(!frozen&&resumeCount==1&&!sgResumeClassificationHeld(gen),"current S4 was blocked by the retry classifier");
   publicFactRequire(generation==gen&&requestCount==1,"current S4 changed generation or retried");
   return;
  }
  at(94018);resumeInteractive();drainActualWake();
  at(94027);handleS4(gen,static_cast<LPARAM>(oldS4));drainActualWake();
  publicFactRequire(std::any_of(facts.begin(),facts.end(),[](const auto& f){return f.first=="s4-wake-ignored";}),"older S4 GUI message was not rejected");
  const auto earlyResumes=resumeCount;
  if(control==2){
   const auto due=classificationTimerDue;
   publicFactRequire(due>nowTick&&frozen&&earlyResumes==0,"missing final evidence did not hold the lease");
   at(due-1);resumeInteractive();drainActualWake();
   publicFactRequire(classificationTimerDue==due&&resumeCount==0,"duplicate PBT reset the original wait or released early");
   at(due);sgResumeClassificationTick();drainActualWake();
   publicFactRequire(!frozen&&resumeCount==1&&generation==gen&&requestCount==1,"missing 507 stranded the lease or retried");
   return;
  }
  std::cout<<"C196_EARLY "<<json{{"retryActive",sgSleepRetryActive()},{"classificationHeld",sgResumeClassificationHeld(gen)},{"sharedClassified",sharedSleepWakeClassified(gen)},{"frozen",frozen},{"resumes",earlyResumes},{"classificationDue",classificationTimerDue},{"timeoutDue",timeoutTimerDue},{"closedIntent",g_sgClosedSleepIntentFileTime.load()},{"intent",g_sgLastPowerButtonSleepIntentFileTime.load()}}.dump()<<"\n";
  at(95015);
  if(control==3){
   const auto prior=g_sleepPowerDispatch.latestSleepBoundary();
   g_sleepPowerDispatch.callback(PBT_APMSUSPEND,nowTick,[](const auto&){return true;},prior.fileTime100ns);
  }
  if(control==5)sgPublishSleepEventTime(g_sgLatestSleepEntryFileTime,nowFile);
  ymcc::sleeppower::nativeWakeFacts.kernel(gen,507,1,-1,finalExit,nowFile);
  g_sgLastPowerButtonWakeEventFileTime=finalExit;g_sgOriginalPowerButtonWakeFileTime=finalExit;
  fixtureFanS0Exit={};
  handle507Native(1,finalExit);drainActualWake();
  if(control>=3){
   publicFactRequire(frozen&&resumeCount==0&&requestCount==1&&!sharedSleepWakeClassified(gen),
                     "507 borrowed a retired or unproven retry suspend");
   publicFactRequire(!fixtureFanS0Exit.startup&&!fixtureFanS0Exit.suspendSequence&&!fixtureFanS0Exit.entry,
                     "rejected late 507 passed a retry boundary to Fan");
   return;
  }
  std::cout<<"C196_LATE "<<json{{"frozen",frozen},{"resumes",resumeCount},{"requests",requestCount},{"generation",generation},{"sharedClassified",sharedSleepWakeClassified(gen)}}.dump()<<"\n";
  publicFactRequire(earlyResumes==0,"original lease admitted before final classification");
  publicFactRequire(!frozen&&resumeCount==1&&requestCount==1&&generation==gen,"same lease did not recover once after 507");
  publicFactRequire(fixtureFanS0Exit.startup&&fixtureFanS0Exit.generation==gen&&fixtureFanS0Exit.wake==finalExit&&
                    confirmedRetrySequence&&fixtureFanS0Exit.suspendSequence==confirmedRetrySequence&&fixtureFanS0Exit.entry==retryEntry,
                    "WM_SG_S0_WAKE did not hand the exact late retry evidence to Fan");
 };
 test("retry-suspend-before-late-507",[&]{retryReturn(0);});
 test("retry-suspend-current-s4-completion",[&]{retryReturn(1);});
 test("retry-suspend-without-507-releases-at-original-deadline",[&]{retryReturn(2);});
 test("retry-suspend-does-not-borrow-replacement-sequence",[&]{retryReturn(3);});
 test("retry-suspend-requires-original-506",[&]{retryReturn(4);});
 test("retry-suspend-rejects-new-entry",[&]{retryReturn(5);});
 unsigned failed=0;for(const auto& row:publicFactRows)if(row["pass"]==false)++failed;std::cout<<"PUBLIC_CLASSIFICATION_FACTS "<<json{{"tests",publicFactRows.size()},{"checks",publicFactChecks},{"failed",failed},{"cases",publicFactRows},{"actualNativeOwner",true},{"actualPrelude",true},{"actualClassification",true},{"nativeOsActions",0}}.dump()<<"\n";return failed?2:0;
}
#endif

int main(int argc,char** argv){try{
#ifdef YMCC_PUBLIC_CLASSIFICATION_FACTS
 if(argc==2&&(strcmp(argv[1],"--classification-public-facts-only")==0||strcmp(argv[1],"--classification-public-facts-first")==0||strcmp(argv[1],"--classification-public-facts-retry-only")==0))return publicFactsMain(strcmp(argv[1],"--classification-public-facts-first")==0,strcmp(argv[1],"--classification-public-facts-retry-only")==0);
#endif

 if(argc!=1&&!(argc==2&&(strcmp(argv[1],"--classification-lifetime-only")==0||strcmp(argv[1],"--classification-edge-only")==0||strcmp(argv[1],"--classification-publication-only")==0||strcmp(argv[1],"--s3")==0||strcmp(argv[1],"--caps-unknown")==0)))throw std::runtime_error("unknown-resume-classification-selector");
 if(argc==2&&strcmp(argv[1],"--classification-publication-only")==0){softwareGate();
#ifdef YMCC_FIXTURE_ACTUAL_SHARED_PUBLICATION
  publicationEndpointAdmission();
#endif
 }
 else if(argc==2&&strcmp(argv[1],"--classification-lifetime-only")==0){criticalDuringPending();oldResumeBeforeIndependentTimeout(true);oldResumeBeforeIndependentTimeout(false);oldResumeBeforeIndependentTimeout(true,true);finalResumeBeforeRetryAttempt(true);finalResumeBeforeRetryAttempt(false);automaticResumeBeforeRetryAttempt(false);automaticResumeBeforeRetryAttempt(true);criticalRenewsCancellationReady();missingKernelEvidence(true);missingKernelEvidence(false);actualSettingsCancellation();classificationCompletionObserverFaults();classificationTimerAcrossJournal506();classificationConsumerAcrossJournal506();}
 else if(argc==2&&strcmp(argv[1],"--classification-edge-only")==0){lateOriginalEntryJournalFaults();wakeBeforeEntryGui(false);wakeBeforeEntryGui(true);for(int control:{0,1,2,3})queuedButtonWakeAcrossKernelEntry(control);for(int control:{0,1,2,3})queued507AcrossSuspendReceipt(control);automatic507AcrossIntentChange(false);automatic507AcrossIntentChange(true);for(int mode:{0,1,2})windowsHandoff(mode);for(int mode:{0,1,2,3,4})s4WakeSupersededBeforeClassification(mode);queuedS4SupersededBeforeWorker();queued506AcrossS4Ingress();win5DisplayRelight(12);win5DisplayRelight(13);}
 else
 if(argc==2&&(strcmp(argv[1],"--s3")==0||strcmp(argv[1],"--caps-unknown")==0)){
  platformAoAc=false;platformCapsKnown=strcmp(argv[1],"--caps-unknown")!=0;
  baseCycle(true,false);at(13000);resumeInteractive();drainActualWake();
  check(!classificationTimerDue&&!frozen&&!requestCount,"classic or unknown capability lost normal final wake");
  passed(argv[1]);
 }else{
  for(bool nonUser:{false,true})for(bool pid:{false,true})for(int order:{0,1,2})fieldScenario(nonUser,pid,order);
  lateOriginalEntryJournalFaults();
  usb4InteractiveBeforeOriginalExit(false,false);usb4InteractiveBeforeOriginalExit(false,true);usb4InteractiveBeforeOriginalExit(true,false);
  for(const char* archive:{"amd_usb4_failure","intel_usb4_failure","amd_power_button_wake"})archivedUsb4Timeline(archive);
  archivedUsb4Timeline("amd_usb4_failure",true);archivedUsb4Timeline("amd_usb4_failure",true,true);
  archivedUsb4Timeline("amd_usb4_failure",false,true);archivedUsb4Timeline("amd_usb4_failure",false,false,true);
  archivedUsb4Timeline("amd_usb4_failure",false,true,false,true);
  inputWithoutPhysicalButtonCannotSupplyRetryOrigin();
  suspendOnlyCannotQualifyNonUserRetry();
  archivedUsb4Timeline("amd_usb4_failure",false,false,false,false,true);
  archivedUsb4Timeline("amd_usb4_failure",false,true,false,false,true);
  standaloneNonUserWakeExpiry(false,false);standaloneNonUserWakeExpiry(true,false);standaloneNonUserWakeExpiry(true,true);
  noEvidence(false);noEvidence(true);displayEvidence();manualBeforeGui();manualDuringPending();
  for(int mode:{0,1,2})windowsHandoff(mode);
  for(int mode:{0,1,2,3,4})s4WakeSupersededBeforeClassification(mode);queuedS4SupersededBeforeWorker();
  queued506AcrossS4Ingress();
  delayedWork();newerEntry();timeoutIndependent();retiredLifetime(false);retiredLifetime(true);
  for(int control:{0,1,2,3,4,5,6,7,8,9,10,11,12,13})win5DisplayRelight(control);
  for(int control:{0,1,2,3,4,5,6})g3eDisplayRelight(control);
#ifdef YMCC_FIXTURE_ENTRY_HANDOFF_ENABLE
  for(int control:{0,1,2,3,4,5})win5ContinuingThenFinalExit(control);
#endif
  lateReceipt();manualCallbackThenBroadcast();retryExitWithNewEntryDuringClassification(nullptr);
  retryExitWithNewEntryDuringClassification("s0-wake-classified");retryExitWithNewEntryDuringClassification("sleep-retry-failure-attribution");
  repeatedAttempt();softwareGate();
  wakeBeforeEntryGui(false);wakeBeforeEntryGui(true);
  for(int control:{0,1,2,3})queuedButtonWakeAcrossKernelEntry(control);
  for(int control:{0,1,2,3})queued507AcrossSuspendReceipt(control);
  criticalDuringPending();oldResumeBeforeIndependentTimeout(true);oldResumeBeforeIndependentTimeout(false);oldResumeBeforeIndependentTimeout(true,true);finalResumeBeforeRetryAttempt(true);finalResumeBeforeRetryAttempt(false);criticalRenewsCancellationReady();missingKernelEvidence(true);missingKernelEvidence(false);actualSettingsCancellation();classificationCompletionObserverFaults();classificationTimerAcrossJournal506();classificationConsumerAcrossJournal506();
 }
 std::cout<<"RESUME_CLASSIFICATION "<<json({{"cases",resumeCases},{"count",resumeCases.size()},{"actualCommon",true},{"actualWorkerArms",3},{"osSleep",false}}).dump()<<"\n";
 return 0;
}catch(const std::exception& e){std::cerr<<"ASSERTION: "<<e.what()<<"\n";return 2;}}
