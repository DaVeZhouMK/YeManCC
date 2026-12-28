// Offline counterfactual: real admission, mocked hint, real timer and
// cancellation guards. No permission to call the OS or the generic sender.
struct StudyFlight {
 SgSleepRetryFailureScope scope{};
 ULONGLONG serial=0,sentAt=0;
 bool active=false;
};
static StudyFlight studyFlight;
static bool studyOwned(const StudyFlight& flight){
 const auto& s=flight.scope;
 return flight.active&&sgSleepRetryActive()&&g_sgTask.retryKind==s.kind&&
    g_sgTask.generation==s.generation&&currentPowerGeneration()==s.generation&&
    g_sgTask.retryAttempt==s.attempt&&g_sgTask.retryEntryFileTime==s.entryCutoff&&
    g_sgRetryDueTick==s.dueTick&&g_sgAutomaticSleepBudget.requestSerial()==flight.serial&&
    g_sgLastPowerButtonSleepIntentFileTime.load()==s.intent&&
    g_sgInternalSleepRequest.kind==s.request.kind&&g_sgInternalSleepRequest.isEmptyOrMatches(s.request);
}
static void studyExpire(const StudyFlight& flight){
 if(!studyOwned(flight))return;
 const auto wall=sgNowFileTime();
 if(!studyOwned(flight))return;
 // A wall rollback cannot lengthen the timer. Never infer a wake or a
 // successful suspend from a clock jump; recheck the original power scope.
 if(GetTickCount64()<flight.scope.dueTick&&
    (wall<flight.sentAt||wall-flight.sentAt<5000ULL*10000))return;
 const auto& s=flight.scope;
 if(s.kind==SgRetryKind::UnexpectedWake&&sgSleepTimeoutOriginalIntent()==s.humanIntent){
  if(!ymcc::sleeppower::powerObservationCurrent(&readSharedSystemPower,s.power)||!studyOwned(flight)||
     g_sleepPowerDispatch.pendingSuspend()||g_sleepPowerDispatch.observedSequence()!=s.power.observedNotificationSequence||
     sgSleepTimeoutSuccessfulExitTime()!=s.successfulExit||sgRetryWakeRetired(s.originalWake)||
     sgUserWakeCancelsSleepIntent(s.humanIntent,g_sgLastPowerButtonWakeEventFileTime.load())||
     sgUnclassifiedKernelExitSupersedes(s.humanIntent,0)||
     g_sgLatestUserSleepEntryFileTime.load()>s.entryCutoff||g_sgLatestSleepEntryFileTime.load()>s.entryCutoff||
     sgKernelPowerWakePredatesLatestEntry(0,s.entryCutoff,nullptr)){
   if(studyOwned(flight))sgCancelEntryFailureRetry("study-superseded",s.kind,true);
   return;
  }
  if(sgSleepTimeoutOriginalIntent()==s.humanIntent)sgSleepTimeoutStop("study-same-origin");
 }
 if(studyOwned(flight))sgFinishSleepRetryFailure("study-no-suspend",&s,0);
}
static std::function<void()> studyInsideDisplay;
static void studyDisplayEndpoint(){
 fixtureDisplayOnly(g_hwnd,WM_SYSCOMMAND,SC_MONITORPOWER,2);
 if(studyInsideDisplay)studyInsideDisplay();
}
static std::function<void()> studyFinalClock;
static void studySubmit(SgRetryKind kind,ULONGLONG origin,ULONGLONG cutoff,ULONGLONG seq){
 check(kind==SgRetryKind::SleepTimeout||kind==SgRetryKind::UnexpectedWake,"wrong pilot path");
 StudyFlight candidate{};
 auto& s=candidate.scope;
 s.generation=g_sgTask.generation;s.kind=kind;s.attempt=g_sgTask.retryAttempt;
 s.dueTick=g_sgRetryDueTick;s.intent=g_sgLastPowerButtonSleepIntentFileTime.load();
 s.humanIntent=origin;s.entryCutoff=cutoff;s.successfulExit=sgSleepTimeoutSuccessfulExitTime();
 if(kind==SgRetryKind::UnexpectedWake)s.originalWake=g_sgObservedNonUserWakeFileTime.load();
 s.request=g_sgInternalSleepRequest;candidate.serial=g_sgAutomaticSleepBudget.requestSerial();candidate.active=true;
 check(ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,s.power),"study missing original observation");
 if(!studyOwned(candidate))return;
 const auto source=ymcc::powerSource::snapshot();
 const auto policy=sgPowerButtonSleepMode();
 if(!studyOwned(candidate))return;
 const auto veto=[&]{
  const auto current=ymcc::powerSource::snapshot();
  if(source.revision!=current.revision || source.ac!=current.ac || source.known!=current.known ||
     source.readable!=current.readable ||
     (kind==SgRetryKind::UnexpectedWake?!g_sgResleepEnabled:!g_sgRetrySleepTimeout))return true;
  return policy!=SgSleepMode::S3 || !g_guardEnabled || g_exitRequested.load() ||
    g_sleepPowerDispatch.observedSequence()!=seq ||
    g_sgOriginalPowerButtonWakeFileTime.load()>=origin ||
    sgUserWakeCancelsSleepIntent(origin,g_sgLastPowerButtonWakeEventFileTime.load()) ||
    !ymcc::sleeppower::powerObservationCurrent(&readSharedSystemPower,s.power) ||
    sgKernelPowerWakePredatesLatestEntry(0,cutoff,nullptr) ||
    sgSleepTimeoutSuccessfulExitTime()!=s.successfulExit ||
    sgUnclassifiedKernelExitSupersedes(origin,kind==SgRetryKind::UnexpectedWake?0:origin);
 };
 if(veto()){
  if(studyOwned(candidate))sgCancelEntryFailureRetry("study-preflight",kind,true);
  return;
 }
 if(studyFinalClock)fixtureFileTimeReadHook=studyFinalClock;
 const auto wall=sgNowFileTime();
 if(studyFinalClock)fixtureFileTimeReadHook={};
 if(!studyOwned(candidate))return;
 // The preflight cannot grant a lease across the last wall-clock sample.
 if(veto()){
  if(studyOwned(candidate))sgCancelEntryFailureRetry("study-final-clock",kind,true);
  return;
 }
 // Study limit only. Never calculate a new deadline from a delayed WM_TIMER.
 if(kind==SgRetryKind::UnexpectedWake&&(!s.originalWake||wall<s.originalWake||
      wall-s.originalWake>=SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL)){
  if(sgSleepTimeoutOriginalIntent()==origin)sgSleepTimeoutStop("study-stale-origin");
  if(studyOwned(candidate))sgFinishSleepRetryFailure("study-stale-wake",&s,0);
  return;
 }
 if(kind==SgRetryKind::SleepTimeout&&!sgSleepTimeoutDispatchWindowCurrent(wall)){
  sgFinishSleepRetryFailure("study-stale-deadline",&s,0);return;
 }
 check(g_sgAutomaticSleepBudget.consume(),"study charge");
 candidate.serial=g_sgAutomaticSleepBudget.requestSerial();
 candidate.sentAt=wall;
 s.dueTick=g_sgRetryDueTick=GetTickCount64()+5000;studyFlight=candidate;
 studyDisplayEndpoint();
 if(!studyOwned(candidate))return;
 const auto returned=sgNowFileTime();
 if(!studyOwned(candidate))return;
 const auto tick=GetTickCount64();
 const auto elapsed=returned>wall?(returned-wall)/10000ULL:0ULL;
 if(tick>=s.dueTick||elapsed>=5000){
  studyExpire(candidate);return;
 }
 const auto left=(std::min)(ULONGLONG(s.dueTick-tick),ULONGLONG(5000-elapsed));
 sgArmSleepRetryTimer(static_cast<UINT>(left),"study-observation");
}
// STUDY_DISPATCH
static void studyDispatch(){
 const auto flight=studyFlight;
 // A mismatched observation is not authorization for the ordinary sender.
 // Only a distinct admission can switch back to the prefix.
 if(flight.active&&g_sgTask.generation==flight.scope.generation&&
    g_sgTask.retryKind==flight.scope.kind&&g_sgTask.retryEntryFileTime==flight.scope.entryCutoff){
  studyExpire(flight);
  return;
 }
 studyDispatchPrefix();
}
static void joinDisplayHandoffStudy(){
 for(bool unexpected:{false,true}){
  JoinRepairHooksScope hooks;studyFlight={};joinAdmissionPrepare(unexpected,0);
  joinAdmissionStart(unexpected);check(timerDue&&frozen,"clock veto missing original admission");at(timerDue);
  studyFinalClock=[]{
   g_sgLastPowerButtonWakeEventFileTime=nowFile;
   g_sgOriginalPowerButtonWakeFileTime=nowFile;
  };
  studyDispatch();studyFinalClock={};
  check(g_sgOriginalPowerButtonWakeFileTime.load()==nowFile,"clock hook did not execute");
  check(!requestCount&&!fixtureDisplayCalls&&!g_sgAutomaticSleepBudget.requests(),"manual wake during final clock leaked display");
  handle507Native(1,nowFile);resumeAutomatic();resumeInteractive();drainActualWake();
  check(!timerDue&&!sgSleepRetryActive()&&!frozen&&resumeCount==1,"clock veto lost recovery");
 }
 {
  JoinRepairHooksScope hooks;studyFlight={};joinAdmissionPrepare(true,0);
  const auto wake=g_sgObservedNonUserWakeFileTime.load();
  joinAdmissionStart(true);check(timerDue&&frozen,"missing deadline admission");at(timerDue);
  studyFinalClock=[wake]{nowFile=wake+SG_S0_ENTRY_FAILURE_WINDOW_MS*10000ULL;};
  studyDispatch();studyFinalClock={};drainActualWake();
  check(nowFile==wake+300000000ULL,"final deadline hook missed");
  check(!requestCount&&!fixtureDisplayCalls&&!g_sgAutomaticSleepBudget.requests(),"deadline leaked display");
  check(!timerDue&&!sgSleepRetryActive()&&!frozen&&resumeCount==1,"deadline lost recovery");
 }
 for(bool unexpected:{false,true})for(int mode:{0,1,2,3,4}){
  JoinRepairHooksScope hooks;studyFlight={};joinAdmissionPrepare(unexpected,0);
  joinAdmissionStart(unexpected);check(timerDue&&frozen,"return admission");at(timerDue);
  const auto sentTick=nowTick;ULONGLONG nextDue=0;
  studyInsideDisplay=[&]{
   check(studyOwned(studyFlight)&&fixtureDisplayCalls==1,"missing in-call observation");
   if(mode==0){at(nowTick+2000);return;}
   if(mode==1){nowFile+=5100ULL*10000;return;}
   if(mode==2){at(nowTick+5001);studyDispatch();return;}
   at(nowTick+100);g_sgOriginalPowerButtonWakeFileTime=nowFile;g_sgLastPowerButtonWakeEventFileTime=nowFile;
   handle507Native(1,nowFile);resumeAutomatic();resumeInteractive();drainActualWake();
   check(!frozen&&resumeCount==1&&!sgSleepRetryActive(),"nested manual wake lost lease");
   if(mode==4){
    at(nowTick+100);g_sgResleepEnabled=false;g_sgRetrySleepTimeout=true;
    originalEntry(nowFile);handle506(1,nowFile);at(nowTick+240000);
    joinAdmissionStart(false);nextDue=timerDue;
    check(nextDue>nowTick&&sgSleepRetryActive(),"replacement not admitted");
   }
  };
  studyDispatch();studyInsideDisplay={};
  check(!requestCount&&fixtureDisplayCalls==1,"reentrant duplicate request");
  if(mode==4){check(timerDue==nextDue&&sgSleepRetryActive(),"old timer overwrote successor");continue;}
  if(mode==0){
   check(timerDue==sentTick+5000,"return restarted observation");
   at(timerDue);studyDispatch();
  }
  drainActualWake();
  check(!timerDue&&!sgSleepRetryActive()&&!frozen&&resumeCount==1,"return extended or lost lease");
 }
 for(bool unexpected:{false,true})for(int change:{0,1,2}){
  JoinRepairHooksScope hooks;studyFlight={};joinAdmissionPrepare(unexpected,0);
  joinAdmissionStart(unexpected);check(timerDue&&frozen,"setting admission");at(timerDue);
  const auto original=ymcc::powerSource::joinSourceSnapshot;
  bool injected=false;
  studyFinalClock=[&]{
   injected=true;
   auto& source=ymcc::powerSource::joinSourceSnapshot;
   if(change==0){if(unexpected)g_sgResleepEnabled=false;else g_sgRetrySleepTimeout=false;}
   if(change==1){source.ac=1-source.ac;++source.revision;}
   if(change==2)source.revision+=2;
  };
  studyDispatch();studyFinalClock={};ymcc::powerSource::joinSourceSnapshot=original;
  check(injected&&!fixtureDisplayCalls&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
        "final setting or source change leaked hint");
  check(!timerDue&&!sgSleepRetryActive(),"setting veto retained timer");
  at(nowTick+50);g_sgOriginalPowerButtonWakeFileTime=nowFile;g_sgLastPowerButtonWakeEventFileTime=nowFile;
  handle507Native(1,nowFile);resumeAutomatic();resumeInteractive();drainActualWake();
  check(!frozen&&resumeCount==1&&!requestCount,"setting veto lost manual return");
 }
 // Win5 RID 28515 / 30064: replay relative 18+7 and reason-5 timing,
 // not the historical process, external device, or actual system endpoint.
 for(bool second:{false,true})for(bool pilot:{false,true}){
  JoinRepairHooksScope hooks;studyFlight={};baseCycle(!second,true,!second);
  const auto t0=nowTick,origin=nowFile;
  joinKernelXml=timeoutXml(506,1,origin);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  handle506(1,origin);
  if(second){
   // The standalone ingress's pause queue is a port. Install its simulated
   // lease only after the new generation has taken the original button.
   check(g_sgTask.standaloneEntry==origin,"field: standalone entry missing");
   frozen=true;g_sgInSuspend=true;g_sgGameActuallySuspended=true;
   at(t0+10000);handleSuspendAdmission();
  }
  g_sgPauseWorkCompletedGeneration=generation;
  const auto wake=origin+(second?4519184041ULL:1714476037ULL);
  at(t0+(second?451650:171188));resumeAutomatic();resumeInteractive();
  at(t0+(second?452958:172543));
  joinKernelXml=timeoutXml(507,5,wake);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),
    std::string("<Data Name='SleepEntered'>true</Data><Data Name='IsCsSessionInProgressOnExit'>false</Data>")+
    (second?"<Data Name='DurationInUs'>451919736</Data><Data Name='SleepDurationInUs'>440291229</Data><Data Name='ScreenOffDurationInUs'>11628185</Data>":
            "<Data Name='DurationInUs'>171448662</Data><Data Name='SleepDurationInUs'>170286321</Data><Data Name='ScreenOffDurationInUs'>1162021</Data>"));
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  handle507Native(5,wake);drainActualWake();
  std::cerr<<"FIELD "<<second<<" "<<pilot<<" "<<timerDue-nowTick<<" "<<frozen<<" "<<resumeCount<<" "<<g_sgSleepTimeoutWindow.active()<<std::endl;
  check(timerDue==nowTick+2000&&sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::UnexpectedWake&&
        frozen&&!resumeCount&&!g_sgSleepTimeoutWindow.active(),"field: classification, lease or timeout retirement mismatch");
  at(timerDue);
  if(!pilot){
   sgDispatchSameModeRetry();
   check(requestCount==1&&!fixtureDisplayCalls,"field: actual sender did not reach mock system endpoint");
   continue;
  }
  studyDispatch();
  check(fixtureDisplayCalls==1&&!requestCount&&timerDue,"field: pilot did not substitute display");
  at(timerDue);studyDispatch();drainActualWake();
  check(!sgSleepRetryActive()&&!timerDue&&!requestCount&&!frozen&&resumeCount==1,"field: pilot expiry lost lease");
 }
 bool allReturned=true;
 for(bool unexpected:{false,true})for(int clock:{0,1,2}){
  JoinRepairHooksScope hooks;studyFlight={};joinAdmissionPrepare(unexpected,0);
  joinAdmissionStart(unexpected);at(timerDue);
  if(clock==0)nowFile+=180000ULL*10000;
  if(clock==1)nowFile-=10000ULL*10000;
  if(clock==2)at(nowTick+180000);
  if(unexpected&&clock==1)sgDispatchSameModeRetry();else studyDispatch();
  drainActualWake();
  if(fixtureDisplayCalls)std::cerr<<"LATE_SEND "<<unexpected<<" "<<clock<<std::endl;
  check(!fixtureDisplayCalls&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
        "stale or rolled-back initial timer issued a power request");
  if(timerDue||sgSleepRetryActive()||frozen)std::cerr<<"STALE_HOLD "<<unexpected<<" "<<clock<<" "<<frozen<<" "<<timerDue<<std::endl;
  check(!timerDue&&!sgSleepRetryActive(),"stale timer kept retry active");
  if(!unexpected||clock==1){
   check(frozen&&!resumeCount,"clock alone cannot authorize a game return");
   if(unexpected){
    check(std::any_of(facts.begin(),facts.end(),[](const auto& item){return item.first=="sleep-retry-canceled"&&
      item.second.value("reason","")=="unexpected-wake-clock-rollback";}),"rollback missed dedicated cancellation");
    sgDispatchSameModeRetry();check(!timerDue&&!requestCount&&!fixtureDisplayCalls,"rollback timer revived");
   }
   at(nowTick+200000);const auto manual=nowFile;
   g_sgLastPowerButtonWakeEventFileTime=manual;g_sgOriginalPowerButtonWakeFileTime=manual;
   handle507Native(1,manual);resumeAutomatic();resumeInteractive();drainActualWake();
  }
  check(!frozen&&resumeCount==1&&!requestCount&&!fixtureDisplayCalls,
        "stale timer lost recovery after confirmed manual wake or prior reported exit");
  
 }
 for(bool unexpected:{false,true})for(bool replacement:{false,true}){
  JoinRepairHooksScope hooks;studyFlight={};joinAdmissionPrepare(unexpected,0);
  joinAdmissionStart(unexpected);at(timerDue);studyDispatch();
  const auto old=studyFlight;
  check(studyOwned(old),"missing superseded owner");
  // Finish through a physical wake; do not reset the fixture or reuse the old clock.
  at(nowTick+100);const auto manual=nowFile;
  g_sgLastPowerButtonWakeEventFileTime=manual;g_sgOriginalPowerButtonWakeFileTime=manual;
  handle507Native(1,manual);resumeAutomatic();resumeInteractive();drainActualWake();
  check(!frozen&&resumeCount==1&&!timerDue&&!sgSleepRetryActive(),"old wake failed");
  at(nowTick+200);const auto origin=nowFile;
  g_sgResleepEnabled=replacement;g_sgRetrySleepTimeout=true;
  originalEntry(origin);handle506(1,origin);
  at(nowTick+240000);
  if(replacement){g_sgNonUserWakeObserved=true;g_sgLastKernel507EventFileTime=nowFile;g_sgObservedNonUserWakeFileTime=nowFile;}
  joinAdmissionStart(replacement);
  check(timerDue>nowTick&&sgSleepRetryActive(),"fresh physical handoff not admitted");
  const auto fresh=timerDue;
  studyExpire(old);studyDispatch();
  check(timerDue==fresh&&fixtureDisplayCalls==1&&!requestCount,"old delivery stole fresh timer");
  at(fresh);studyDispatch();
  check(fixtureDisplayCalls==2&&!requestCount&&studyOwned(studyFlight),"new admission blocked by stale ticket");
  studyExpire(old);
  check(studyOwned(studyFlight),"old expiry consumed new observation");
 }
 for(bool unexpected:{false,true})for(int timing:{0,1,2,3}){
  JoinRepairHooksScope hooks;studyFlight={};joinAdmissionPrepare(unexpected,0);
  joinAdmissionStart(unexpected);at(timerDue);studyDispatch();
  check(studyOwned(studyFlight),"clock: missing owner");
  const auto sent=nowFile;
  // Wall-only sleep, ordinary progression, clock rollback, late delivery.
  if(timing==0)nowFile+=180000ULL*10000;
  if(timing==1)at(timerDue);
  if(timing==2){at(timerDue);nowFile=sent-1;}
  if(timing==3)at(timerDue+180000);
  studyDispatch();studyDispatch();drainActualWake();
  check(fixtureDisplayCalls==1&&!requestCount&&!timerDue&&!sgSleepRetryActive()&&
       !frozen&&resumeCount==1,"clock: expiry failed to settle one lease");
 }
 for(bool unexpected:{false,true})for(int replace:{0,1,2,3}){
  JoinRepairHooksScope hooks;studyFlight={};joinAdmissionPrepare(unexpected,0);
  joinAdmissionStart(unexpected);at(timerDue);studyDispatch();
  check(studyOwned(studyFlight),"study replacement missing initial owner");
  const auto old=studyFlight;at(timerDue);
  if(replace==0)++generation;
  if(replace==1)++g_sgRetryDueTick;
  if(replace==2)g_sgLastPowerButtonSleepIntentFileTime.fetch_add(1);
  if(replace==3)check(g_sgAutomaticSleepBudget.consume(),"study replacement charge");
  const auto pending=g_sgSleepTimeoutWindow.active();const auto due=g_sgRetryDueTick;
  studyExpire(old);studyDispatch();drainActualWake();
  if(fixtureDisplayCalls!=1||g_sgRetryDueTick!=due||pending!=g_sgSleepTimeoutWindow.active())
   std::cerr<<"REPLACED "<<unexpected<<" "<<replace<<" "<<fixtureDisplayCalls<<" "<<due<<" "<<g_sgRetryDueTick<<std::endl;
  check(g_sgSleepTimeoutWindow.active()==pending&&g_sgRetryDueTick==due&&frozen&&!resumeCount&&
       !requestCount&&fixtureDisplayCalls==1,"obsolete observation crossed replacement");
 }
 for(bool unexpected:{false,true})for(int signal=0;signal<=7;++signal){
  JoinRepairHooksScope hooks;studyFlight={};
  auto origin=joinAdmissionPrepare(unexpected,0);
  joinAdmissionStart(unexpected);
  check(sgSleepRetryActive()&&timerDue&&frozen,"study needs a paused admitted retry");
  at(timerDue);studyDispatch();
  check(studyFlight.active&&timerDue==nowTick+5000&&fixtureDisplayCalls==1,"missing pilot display");
  const auto flight=studyFlight;
  const auto due=timerDue;
  if(signal<6){at(due-1);studyDispatch();}
  check(fixtureDisplayCalls==1&&timerDue==due&&!requestCount,"early duplicate extended observation");
  if(!signal){
   at(due);studyDispatch();studyDispatch();
   check(fixtureDisplayCalls==1&&g_sgAutomaticSleepBudget.requests()==1&&!requestCount,"expiry forwarded as second hint");
  }
  if(signal>=6){
   at(nowTick+480);suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
   const auto pending=g_sleepPowerDispatch.pendingReplay();
   check(bool(pending),"study missing PBT");
   const auto claim=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,nowTick);
   check(bool(claim),"study PBT not deliverable");
   handleSuspendAdmission(PBT_APMSUSPEND,&claim);g_sleepPowerDispatch.complete(claim,nowTick);
   if(signal==7){
    at(nowTick+1000);const auto entry=nowFile-1050ULL*10000;
    joinAnyEntryOne(3,entry);handle506(3,entry);
   }
   at(due);studyExpire(flight);drainActualWake();
   check(!requestCount&&!sgSleepRetryActive()&&!timerDue&&frozen&&!resumeCount&&fixtureDisplayCalls==1,
         "study obsolete timer disturbed confirmed suspend");
   at(nowTick+130000);const auto manual=nowFile;
   g_sgLastPowerButtonWakeEventFileTime=manual;g_sgOriginalPowerButtonWakeFileTime=manual;
   handle507Native(1,manual);resumeAutomatic();resumeInteractive();drainActualWake();
   check(!frozen&&resumeCount==1&&!timerDue&&!requestCount,"study confirmed suspend lost manual recovery");
   continue;
  }
  if(signal)at(due-1);
  if(signal==1){g_sgOriginalPowerButtonWakeFileTime=nowFile;g_sgLastPowerButtonWakeEventFileTime=nowFile;}
  if(signal==2)sgSleepTimeoutRecordKernel(506,3,nowFile,generation);
  if(signal==3)suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
  if(signal==4)g_sgKernelCycles.recordUnclassifiedClassicResume({nowFile,generation});
  if(signal==5)sgSleepTimeoutRecordSystemSuccess(nowFile);
  const bool priorTimeout=g_sgSleepTimeoutWindow.active();
  at(due);
  studyDispatch();
  if(signal&&unexpected&&priorTimeout)
    check(g_sgSleepTimeoutWindow.active(),"superseded expiry retired timeout before validating evidence");
  drainActualWake();
  std::cerr<<"STUDY "<<signal<<" "<<unexpected<<" "<<origin<<" held="<<frozen<<" recovered="<<resumeCount<<" timeout="<<g_sgSleepTimeoutWindow.active()<<" active="<<sgSleepRetryActive()<<" timer="<<timerDue<<std::endl;
  check(!timerDue&&!sgSleepRetryActive()&&!requestCount&&fixtureDisplayCalls==1&&
        g_sgAutomaticSleepBudget.requests()==1&&!g_sgInternalSleepRequest.dispatchFileTime,"study attempted a fallback or refunded");
  if(signal){
   check(frozen&&!resumeCount,"study stale frame returned the lease over current evidence");
   if(signal!=1)continue;
  }
  if(!signal)allReturned=allReturned&&(!frozen&&resumeCount==1&&!g_sgSleepTimeoutWindow.active());
  at(nowTick+100);const auto wake=nowFile;
  g_sgLastPowerButtonWakeEventFileTime=wake;g_sgOriginalPowerButtonWakeFileTime=wake;
  handle507Native(1,wake);resumeAutomatic();resumeInteractive();drainActualWake();
  std::cerr<<"RETURN "<<unexpected<<" held="<<frozen<<" recovered="<<resumeCount<<" timeout="<<g_sgSleepTimeoutWindow.active()<<std::endl;
  check(!frozen&&resumeCount==1&&!sgSleepRetryActive()&&!timerDue&&!requestCount,"study later human wake lost exact lease");
 }
 check(allReturned,"study unconfirmed hint left orphaned sleep or game state");
 passed("offline-display-handoff-without-suspend");
}
