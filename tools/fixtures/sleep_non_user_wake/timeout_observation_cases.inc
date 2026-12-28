static void timeoutObservationField(bool deliverCallback=false){
 baseCycle(true,false);const auto gen=generation,origin=nowFile;
 check(timeoutTimerDue!=0,"PBT-first sleep lost the original 240-second pending observation");
#ifdef YMCC_TIMEOUT_OBSERVATION_ENABLE
 check(g_sgSleepTimeoutObservation.waiting&&!g_sgSleepTimeoutWindow.active()&&!requestCount,"PBT observation became an action permit");
 const auto deadline=timeoutTimerDue;
 if(deliverCallback){at(nowTick+230000);originalEntry(origin);sgRefreshSleepTriggerOrigin();handle506(1,origin);
  check(timeoutTimerDue==deadline&&sgSleepTimeoutOriginalIntent()==origin,"late original506 refunded or lost observed deadline");
 }else timeoutSourceEvents={timeoutXml(506,1,origin)};
 at(deadline);sgSleepTimeoutTick();
 if(!deliverCallback){check(timeoutSourceQueries==0&&timeoutSourceWork.size()==1&&!requestCount,"deadline did not offer exactly one inert source read");drainTimeoutSource();sgSleepTimeoutTick();}
 check(g_sgTask.generation==gen&&sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::SleepTimeout,"original deadline failed to join original sleep retry");
 dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"confirmed overdue original did not dispatch and charge exactly once");
 sgSleepTimeoutTick();sgDispatchSameModeRetry();check(requestCount==1,"completed timeout replayed automatic suspend");
#endif
 passed(deliverCallback?"timeout-late-original506-preserves-pbt-deadline":"timeout-pbt-first-original-source-reaches-actual-sender");
}
#ifdef YMCC_TIMEOUT_OBSERVATION_ENABLE
static void timeoutObservationManual475(){
 baseCycle(true,false);const auto origin=nowFile;at(nowTick+474890);originalEntry(origin);
 sgRefreshSleepTriggerOrigin();resumeAutomatic();resumeInteractive();
 check(sgResumeClassificationOwned(generation)&&timeoutTimerDue,"475-second late original lost exact classification hold or deadline");
 timeoutSourceEvents={timeoutXml(507,1,nowFile),timeoutXml(506,1,origin)};
 sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
 g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;g_sgLastKernel507EventFileTime=nowFile;
 handle507Native(1,nowFile);drainActualWake();
 check(!requestCount&&!frozen&&resumeCount==1&&!timeoutTimerDue,"475-second manual wake was re-slept or retained game lease");
 passed("timeout-field475s-manual-wake-stops-original-observation");
}
static void timeoutObservationDispatchHorizon(){
 for(const unsigned variant:{0U,1U,2U,3U,4U,5U}){
  const ULONGLONG age=variant==1?270000:269999;
  baseCycle(false,false);const auto origin=nowFile;
  timeoutSourceEvents={timeoutXml(506,1,origin)};
  at(nowTick+age);
  if(variant==3)joinPowerReadHook=[]{at(nowTick+1);};
  sgSleepTimeoutTick();
  check(!requestCount&&timeoutSourceQueries==0,"provisional timer cannot become a physical repair permit");
  if(age==270000||variant==3){
   check(!joinPowerReadHook,"original-source admission read was not reached");
   check(timeoutSourceWork.empty()&&!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting,
         "expired provisional deadline must not queue an original-source read");
  }else{
   check(timeoutSourceWork.size()==1&&g_sgSleepTimeoutObservation.waiting,"last admissible millisecond keeps its original source read");
   const auto job=g_sgSleepTimeoutObservation.job;
   check(job&&job->completionDueTick==nowTick+1&&timeoutTimerDue==job->completionDueTick,
         "original-source wait must fit within the remaining dispatch horizon");
   bool renderedAgain=false;
   if(variant==4){
    timeoutSourceEvents.push_back(timeoutXml(506,1,origin-10000ULL));
    timeoutSourceAfterRender=[&]{
     at(nowTick+1);timeoutSourceAfterRender=[&]{renderedAgain=true;};
    };
   }
   if(variant==5)timeoutSourceAfterQuery=[]{at(nowTick+1);};
   if(variant==2)at(nowTick+1);
   drainTimeoutSource();
   timeoutSourceAfterRender=nullptr;
   if(variant==4)check(!renderedAgain&&!timeoutSourcePosts&&job->error==ERROR_TIMEOUT&&!job->entry,
                       "in-flight source read crossed the exclusive dispatch deadline");
   check(timeoutSourceQueries==(variant==2?0U:1U),"a worker that starts after expiry must not query Windows");
   if(variant==5)check(!timeoutSourceAfterQuery&&timeoutSourceHandles.empty()&&!timeoutSourcePosts&&
                       job->error==ERROR_TIMEOUT&&!job->entry,"query-open expiry must discard the source receipt");
   check(timeoutSourceNextCalls==(variant==2||variant==5?0U:1U),
         "source batch must only be fetched if still current after opening the query");
   if(variant==0)check(timeoutSourcePosts==1&&!job->error&&job->entry==origin,
                       "current query must still return and notify the original entry");
   if(variant==0)at(nowTick+1);
   sgSleepTimeoutTick();
   check(!requestCount&&!g_sgAutomaticSleepBudget.requests()&&!sgSleepRetryActive()&&!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting,
         "source receipt at the exclusive deadline cannot rearm or send");
  }
  std::cout<<"TIMEOUT_SOURCE_EXPIRY "<<json{{"variant",variant},{"ageMs",age},{"sourceReads",timeoutSourceQueries},
    {"nextCalls",timeoutSourceNextCalls},{"requests",requestCount},{"observationPending",g_sgSleepTimeoutObservation.waiting}}.dump()<<"\n";
 }
 passed("timeout-unconfirmed-original-source-dispatch-horizon");
}
static void timeoutObservationVeto(const std::string& boundary){
 for(const bool retireBeforeWorker:{false,true}){
 if(retireBeforeWorker&&boundary=="new-pbt")continue; // An overlapping receipt alone does not retire the owner.
 baseCycle(false,false);const auto origin=nowFile,deadline=timeoutTimerDue;
 timeoutSourceEvents={timeoutXml(506,1,origin)};
 at(deadline);sgSleepTimeoutTick();check(timeoutSourceWork.size()==1,"missing one pending query");
 const auto job=g_sgSleepTimeoutObservation.job;
 if(boundary=="manual")g_sgLastPowerButtonWakeEventFileTime=nowFile;
 else if(boundary=="success")sgSleepTimeoutRecordSystemSuccess(nowFile);
 else if(boundary=="off")g_sgRetrySleepTimeout=false;
 else if(boundary=="exit")g_exitRequested=true;
 else if(boundary=="generation")++generation;
 else if(boundary=="new-pbt")suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
 if(retireBeforeWorker){
  sgSleepTimeoutTick();
  check(job&&nowTick<job->completionDueTick&&g_sgSleepTimeoutObservation.job!=job,
        ("queued cancellation case did not retire a still-timely job: "+boundary).c_str());
  drainTimeoutSource();
  check(!timeoutSourceQueries&&!timeoutSourcePosts,"retired source job queried Windows or posted a completion");
 }
 drainTimeoutSource();sgSleepTimeoutTick();
 check(!requestCount&&!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting&&!g_sgAutomaticSleepBudget.requests(),
       "pending timeout survived original cancellation");
 }
 if(boundary=="manual"){
  for(const bool inFlight:{false,true}){
   baseCycle(false,false);const auto observed=nowFile,intent=observed-20000ULL;
   g_sgLastPowerButtonSleepIntentFileTime=intent;
   timeoutSourceEvents={timeoutXml(506,1,intent),timeoutXml(506,1,intent-10000ULL)};
   at(timeoutTimerDue);sgSleepTimeoutTick();const auto job=g_sgSleepTimeoutObservation.job;
   check(job&&timeoutSourceWork.size()==1,"manual ingress case did not queue a read");
   bool renderedAgain=false;
   const auto publishWake=[&]{g_sgLastPowerButtonWakeEventFileTime=intent+1;};
   if(inFlight)timeoutSourceAfterRender=[&]{
    publishWake();timeoutSourceAfterRender=[&]{renderedAgain=true;};
   };
   else publishWake();
   drainTimeoutSource();timeoutSourceAfterRender=nullptr;
   check(g_sgSleepTimeoutObservation.job==job&&job->error==ERROR_CANCELLED&&!job->entry&&
         timeoutSourceQueries==(inFlight?1U:0U)&&!renderedAgain&&!timeoutSourcePosts,
         "manual wake ingress did not fence worker before UI retirement");
   sgSleepTimeoutTick();
   check(!timeoutTimerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
         "manual wake ingress left a retry or charged an action");
  }
  baseCycle(false,false);const auto origin=nowFile;
  timeoutSourceEvents={timeoutXml(506,1,origin),timeoutXml(506,1,origin-10000ULL)};
  at(timeoutTimerDue);sgSleepTimeoutTick();const auto job=g_sgSleepTimeoutObservation.job;
  check(job&&timeoutSourceWork.size()==1,"in-flight cancellation case did not queue a read");
  bool retiredDuringRead=false,renderedAgain=false;
  timeoutSourceAfterRender=[&]{
   g_sgLastPowerButtonWakeEventFileTime=nowFile;sgSleepTimeoutTick();
   retiredDuringRead=!g_sgSleepTimeoutObservation.job;
   timeoutSourceAfterRender=[&]{renderedAgain=true;};
  };
  drainTimeoutSource();timeoutSourceAfterRender=nullptr;
  check(retiredDuringRead&&timeoutSourceQueries==1,"manual cancellation did not retire an in-flight query");
  check(!renderedAgain&&job->error==ERROR_CANCELLED&&!job->entry&&!timeoutSourcePosts,
        "in-flight retired source continued reading or returned a stale result");
  check(!timeoutTimerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
        "in-flight retired source retained a timeout or charged an action");
 }
 passed("timeout-pending-source-canceled-"+boundary);
}
static void originalWakeReadBudget(){
 for(const int variant:{0,1,2,3}){
  baseCycle(false,false);const auto origin=nowFile;
  at(nowTick+100);
  const auto wake=nowFile;
  timeoutSourceEvents={timeoutXml(507,1,wake),timeoutXml(506,1,origin)};
  bool current=true;
  const auto advance=[&]{at(nowTick+(variant==0?1000:1001));if(variant==3)current=false;};
  if(variant==2)timeoutSourceAfterRender=advance;
  else timeoutSourceAfterQuery=advance;
  const auto read=sgReadOriginalKernelWake(origin,0,[&]{return current;});
  check(timeoutSourceQueries==1&&timeoutSourceNextCalls==(variant==0||variant==2?1U:0U)&&
        timeoutSourceHandles.empty()&&!requestCount,"wake reader exceeded its batch budget or retained handles");
  if(variant==0)check(!read.error&&read.fact.at==wake&&!read.xml.empty(),"wake reader lost evidence at the allowed time limit");
  else{
   check(read.error==(variant==3?ERROR_CANCELLED:ERROR_TIMEOUT),"wake reader must distinguish read-budget timeout from revoked ownership");
   check(!read.fact.at&&read.xml.empty(),"wake reader exposed partial or revoked history");
  }
 }
 for(const int variant:{0,1,2,3,4,5}){
  baseCycle(false,false);
  const auto entry=nowFile,boundary=entry+334438ULL;
  at(nowTick+1978);
  const auto wake=nowFile;
  const std::string boot="<Data Name=\"BootId\">1</Data>";
  const std::string scenario="<Data Name=\"ScenarioInstanceIdV2\">10</Data>";
  auto press=timeoutXml(506,1,entry),exit=timeoutXml(507,1,wake);
  press.insert(press.find("</EventData>"),boot+scenario+(variant==2?scenario:""));
  exit.insert(exit.find("</EventData>"),boot+(variant==3?"":scenario));
  timeoutSourceEvents={exit,press};
  if(variant==1)std::reverse(timeoutSourceEvents.begin(),timeoutSourceEvents.end());
  if(variant==4)timeoutSourceEvents.push_back(timeoutXml(507,55,boundary-1));
  if(variant==5)timeoutSourceAfterRender=[&]{at(nowTick+1001);};
  const auto read=sgReadOriginalKernelWake(entry,boundary,[]{return true;});
  check(timeoutSourceQueries==1&&timeoutSourceNextCalls==1&&timeoutSourceHandles.empty()&&!requestCount,
        "button-pair query leaked handles, requested work or changed the batch budget");
  if(variant==5)check(read.error==ERROR_TIMEOUT&&!read.fact.at&&!read.fact.exactButtonPair&&read.xml.empty(),
        "a partial read exposed a strict button pair");
  else check(!read.error&&read.xml==exit&&read.fact.at==wake&&read.fact.exactButtonPair==(variant<2),
        "strict button identity must survive record order but reject missing, duplicate or intervening evidence");
 }
 passed("original-wake-read-budget-distinguishes-timeout-from-cancel");
}
static void timeoutObservationSource(const std::string& kind){
 baseCycle(false,false);const auto origin=nowFile,deadline=timeoutTimerDue;
 if(kind=="unknown")timeoutSourceEvents={};
 else if(kind=="non-button")timeoutSourceEvents={timeoutXml(506,3,origin)};
 else if(kind=="old-entry")timeoutSourceEvents={timeoutXml(506,1,origin-31000*10000ULL)};
 else if(kind=="new-entry")timeoutSourceEvents={timeoutXml(506,1,origin+10000ULL)};
 else if(kind=="manual-exit")timeoutSourceEvents={timeoutXml(507,1,origin+10000ULL),timeoutXml(506,1,origin)};
 else if(kind=="success-exit")timeoutSourceEvents={timeoutXml(507,20,origin+10000ULL,false),timeoutXml(506,1,origin)};
 else if(kind=="render-failed"){timeoutSourceEvents={timeoutXml(506,1,origin)};timeoutSourceRenderAllowed=false;}
 else if(kind=="query-failed")timeoutSourceQueryAllowed=false;
 else if(kind=="pool-busy")timeoutSourcePoolAllowed=false;
 if(kind=="unknown"||kind=="query-failed"||kind=="render-failed"){
  const auto read=sgReadOriginalKernelWake(origin,0,[]{return true;});
  const auto expected=kind=="unknown"?ERROR_SUCCESS:kind=="query-failed"?ERROR_ACCESS_DENIED:ERROR_INVALID_DATA;
  check(read.error==expected&&!read.fact.at&&read.xml.empty()&&timeoutSourceHandles.empty(),
        "original wake reader distinguishes empty history from transport failure and returns every handle");
  timeoutSourceQueries=0;
 }
 at(deadline);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
 check(!requestCount&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting&&timeoutSourceHandles.empty(),"unconfirmed/vetoed source dispatched or retained timer/handles");
 check(timeoutSourceQueries<=1,"unconfirmed timeout source repeated discovery");
 passed("timeout-source-rejects-"+kind);
}
static void timeoutObservationSystemWake(bool stale){
 baseCycle(false,false);
 const auto observed=nowFile,entry=observed-200000ULL;
 const auto systemWake=stale?entry-10000ULL:entry+10000ULL;
 // Reverse record order can show a wake from the prior cycle first. In the
 // control the wake still predates the public observation, but follows 506.
 timeoutSourceEvents={timeoutXml(107,0,systemWake),timeoutXml(506,1,entry)};
 at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
 if(stale){
  check(sgSleepRetryActive()&&g_sgSleepTimeoutWindow.origin==entry,
        "prior system wake hid current original 506");
  dispatch();
  check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"current original 506 did not reach exactly one send");
 }else{
  check(!requestCount&&!timeoutTimerDue&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active(),
        "system wake following 506 but before PBT did not veto retry");
 }
 check(timeoutSourceQueries==1&&timeoutSourceHandles.empty(),"system wake case changed the bounded one-shot read");
 if(!stale)for(unsigned stage:{0U,1U,2U,3U}){
  baseCycle(false,false);
  const auto origin=nowFile;
  timeoutSourceEvents={timeoutXml(506,1,origin)};
  at(timeoutTimerDue);sgSleepTimeoutTick();
  check(timeoutSourceWork.size()==1&&!timeoutSourceQueries,"missing queued source read");
  const auto button=[&]{g_sgOriginalPowerButtonWakeFileTime=stage==3?origin-1:origin+1;};
  if(stage==0||stage==3)button();
  if(stage==1)timeoutSourceAfterQuery=button;
  drainTimeoutSource();
  if(stage==2)button();
  sgSleepTimeoutTick();
  std::cout<<"SOURCE_BUTTON "<<stage<<" queries="<<timeoutSourceQueries<<" batches="<<timeoutSourceNextCalls
           <<" retry="<<sgSleepRetryActive()<<std::endl;
  check(!timeoutSourceAfterQuery&&timeoutSourceHandles.empty(),"button source read leaked a query");
  check(timeoutSourceQueries==(stage==0?0U:1U)&&timeoutSourceNextCalls==(stage<2?0U:1U),
        "source read continued past original button publication");
  if(stage==3){
   check(sgSleepRetryActive(),"prior button suppressed current observation");
   dispatch();check(requestCount==1,"prior button prevented legitimate send");
  }else check(!sgSleepRetryActive()&&!timeoutTimerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
              "original button left timeout retry active");
 }
 if(!stale)for(int offset:{-1,0,1}){
  baseCycle(false,false);
  const auto observedAt=nowFile,original=observedAt-200000ULL;
  timeoutSourceEvents={timeoutXml(506,1,original)};
  at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();
  check(timeoutSourceQueries==1&&g_sgSleepTimeoutObservation.job&&
        g_sgSleepTimeoutObservation.job->entry==original,"missing earlier 506 readback");
  g_sgOriginalPowerButtonWakeFileTime=offset<0?original-1:original+offset;
  sgSleepTimeoutTick();
  std::cout<<"REFINED_BUTTON offset="<<offset<<" retry="<<sgSleepRetryActive()
           <<" refined="<<(g_sgLastPowerButtonSleepIntentFileTime.load()==original)<<std::endl;
  if(offset<0){
   check(sgSleepRetryActive(),"prior button suppressed earlier original entry");
   dispatch();check(requestCount==1,"prior button suppressed valid refined request");
  }else{
   check(!sgSleepRetryActive()&&!timeoutTimerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
         "button after readback entry allowed retry");
   check(g_sgLastPowerButtonSleepIntentFileTime.load()==observedAt,"revoked readback rewrote the provisional intent");
  }
 }
 passed(stale?"timeout-source-prior-107-keeps-current-506":"timeout-source-current-107-vetoes-current-506");
}
static void timeoutObservationDuplicate(){
 baseCycle(false,false);const auto origin=nowFile,deadline=timeoutTimerDue;
 at(nowTick+1000);sgSleepTimeoutObserveSuspend();sgSleepTimeoutObserveSuspend();
 check(timeoutTimerDue==deadline&&g_sgSleepTimeoutObservation.origin==origin,"duplicate PBT refunded pending deadline");
 at(deadline-1);sgSleepTimeoutTick();check(timeoutTimerDue==deadline&&!timeoutSourceQueries&&!requestCount,"early pending timer accelerated source or request");
 sgSleepTimeoutStop("explicit-cancel");sgSleepTimeoutObserveSuspend();
 check(!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting,"same canceled observation was revived");
 passed("timeout-pending-duplicate-early-and-retired-original");
}
static void timeoutObservationUnclassifiedWake(){
 const auto savedHibernateIngress=g_sgOriginalHibernateIngress;
 const auto savedLiveExit=g_sgLastLiveKernelExit;
 const auto savedRecoveredExit=g_sgLastRecoveredKernelExit;
 for(const int state:{0,4,5})for(const bool inFlight:{false,true}){
  baseCycle(false,false);const auto origin=nowFile;
  g_sgOriginalHibernateIngress={};g_sgLastLiveKernelExit=g_sgLastRecoveredKernelExit=0;
  timeoutSourceEvents={timeoutXml(506,1,origin),timeoutXml(506,1,origin-10000ULL)};
  at(timeoutTimerDue);sgSleepTimeoutTick();const auto job=g_sgSleepTimeoutObservation.job;
  check(job&&timeoutSourceWork.size()==1,"classic resume case did not queue old read");
  const auto publish=[&]{
   joinKernelXml=timeoutXml(107,0,nowFile);
   if(state){const auto code=std::to_string(state);
    joinKernelXml.insert(joinKernelXml.find("</EventData>"),"<Data Name='TargetState'>"+code+"</Data><Data Name='EffectiveState'>"+code+"</Data>");}
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  };
  bool renderedAgain=false;
  if(inFlight)timeoutSourceAfterRender=[&]{publish();timeoutSourceAfterRender=[&]{renderedAgain=true;};};
  else publish();
  drainTimeoutSource();timeoutSourceAfterRender=nullptr;
  check(g_sgSleepTimeoutObservation.job==job&&job->error==ERROR_CANCELLED&&!job->entry&&
        timeoutSourceQueries==(inFlight?1U:0U)&&!renderedAgain&&!timeoutSourcePosts,
        "classic resume evidence did not fence S0 source worker before UI retirement");
  sgSleepTimeoutTick();
  check(!timeoutTimerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),"classic resume left an S0 request alive");
 }
 for(const int variant:{0,1,2,3,4}){
  baseCycle(false,false);const auto origin=nowFile;
  g_sgLastLiveKernelExit=g_sgLastRecoveredKernelExit=0;
  at(timeoutTimerDue);sgSleepTimeoutTick();const auto job=g_sgSleepTimeoutObservation.job;
  check(job&&timeoutSourceWork.size()==1,"unclassified history control did not queue timeout read");
  const auto wake=nowFile;
  const auto boundary=g_sleepPowerDispatch.latestSleepBoundary();
  const auto serial=g_sharedPowerSuspendSerial.load();
  auto xml107=timeoutXml(107,0,variant==3?origin:wake);
  if(variant==4)xml107.insert(xml107.find("</EventData>"),
    "<Data Name='TargetState'>4</Data><Data Name='EffectiveState'>5</Data>");
  timeoutSourceEvents={xml107};
  if(variant!=2)timeoutSourceEvents.push_back(timeoutXml(506,1,origin));
  const auto beforeSuccess=sgSleepTimeoutSuccessfulExitTime();
  const auto beforeButton=g_sgOriginalPowerButtonWakeFileTime.load();
  const auto beforePosts=joinKernelPosts;
  const auto beforeConsumers=joinKernelOtherConsumers;
  const auto beforeRevision=ymcc::sleeppower::nativeWakeFacts.snapshot().revision;
  auto read=sgReadOriginalKernelWake(origin,boundary.fileTime100ns,[]{return true;});
  if(variant==2||variant==3)check(!read.error&&!read.fact.at&&read.xml.empty(),
    "unclassified history without a matched entry or strictly later original timestamp must not be paired");
  else{
   check(!read.error&&read.fact.id==107&&read.fact.target==-1&&read.fact.at==wake&&read.xml==xml107,
     "unclassified original 107 history must survive only as cancellation evidence");
   g_sgLatestSleepEntryFileTime.store(origin);
   SgOriginalWakeDelivery delivery{currentPowerGeneration(),origin,boundary.sequence,boundary.fileTime100ns,
       serial,read.fact,std::move(read.xml)};
   if(variant==1)++g_sharedPowerSuspendSerial;
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,&delivery,nullptr);
   g_sharedPowerSuspendSerial=serial;
   using Admission=SgOriginalWakeDelivery::Admission;
   check(delivery.admission==(variant==1?Admission::Rejected:Admission::ClassicEvidenceOnly),
     "unclassified history must respect the original delivery receipt");
  }
  const bool veto=variant==0||variant==4;
  check(g_sgKernelCycles.unclassifiedClassicResumeAfter(origin,generation)==veto&&
        sgSleepTimeoutSuccessfulExitTime()==beforeSuccess&&g_sgOriginalPowerButtonWakeFileTime.load()==beforeButton&&
        joinKernelPosts==beforePosts&&joinKernelOtherConsumers==beforeConsumers&&
        ymcc::sleeppower::nativeWakeFacts.snapshot().revision==beforeRevision,
        "unclassified readback changed wake ownership or success evidence");
  if(veto){
   timeoutSourceEvents={timeoutXml(506,1,origin)};
   const auto beforeQueries=timeoutSourceQueries;
   drainTimeoutSource();sgSleepTimeoutTick();
   check(job->error==ERROR_CANCELLED&&timeoutSourceQueries==beforeQueries&&!timeoutSourcePosts&&
         !timeoutTimerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
         "unclassified history did not retire the old S0 timeout worker");
  }else{sgSleepTimeoutStop("fixture-retire");drainTimeoutSource();}
 }
 g_sgOriginalHibernateIngress=savedHibernateIngress;
 g_sgLastLiveKernelExit=savedLiveExit;g_sgLastRecoveredKernelExit=savedRecoveredExit;
 for(const int order:{0,1,2}){
  baseCycle(false,false);const auto origin=nowFile;
  timeoutSourceEvents={timeoutXml(506,1,origin)};
  at(timeoutTimerDue);
  if(order){sgSleepTimeoutTick();check(timeoutSourceWork.size()==1,"superseded observation had no queued read");}
  sgSleepTimeoutRecordKernel(506,3,origin+1,generation);
  check(g_sgLatestSleepEntryFileTime.load()<origin+1,"superseded observation must exercise journal-only ingress");
  if(order==2){
   drainTimeoutSource();
   check(!timeoutSourceQueries&&!timeoutSourcePosts&&g_sgSleepTimeoutObservation.waiting,
         "superseded worker queried or posted before the UI consumed the newer entry");
  }
  sgSleepTimeoutTick();drainTimeoutSource();
  check(!timeoutSourceQueries&&!timeoutSourcePosts&&!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting&&
        !requestCount&&!g_sgAutomaticSleepBudget.requests(),"newer journal-only entry did not retire the original observation");
 }
 {
  baseCycle(false,false);const auto origin=nowFile;
  timeoutSourceEvents={timeoutXml(506,1,origin),timeoutXml(506,1,origin-10000ULL)};
  at(timeoutTimerDue);sgSleepTimeoutTick();const auto job=g_sgSleepTimeoutObservation.job;
  bool renderedAgain=false;
  timeoutSourceAfterRender=[&]{
   sgSleepTimeoutRecordKernel(506,3,origin+1,generation);
   timeoutSourceAfterRender=[&]{renderedAgain=true;};
  };
  drainTimeoutSource();timeoutSourceAfterRender=nullptr;
  check(job&&job->error==ERROR_CANCELLED&&!job->entry&&timeoutSourceQueries==1&&!renderedAgain&&!timeoutSourcePosts,
        "in-flight read continued after a newer journal-only entry");
  sgSleepTimeoutTick();
  check(!timeoutTimerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),"superseded in-flight read kept the old action alive");
 }
 for(const bool stale:{false,true})for(const bool entryFirst:{false,true})for(const int eventId:{507,107}){
  baseCycle(false,false);
  const auto entry=nowFile-200000ULL;
  timeoutSourceEvents={timeoutXml(eventId,-1,stale?entry-1:entry),timeoutXml(506,1,entry)};
  if(entryFirst)std::swap(timeoutSourceEvents[0],timeoutSourceEvents[1]);
  at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
  if(timerDue)dispatch();
  check(requestCount==(stale?1u:0u)&&g_sgAutomaticSleepBudget.requests()==requestCount,
        "timeout readback must veto only the unknown exit at or after original 506");
  check(timeoutSourceQueries==1&&timeoutSourceHandles.empty(),"unknown exit changed one-shot read ownership");
 }
 // Readback may veto across a classic boundary without proving successful S0 entry.
 for(const auto& expected:std::initializer_list<std::pair<const char*,const char*>>{
      {"", "classic-resume-unclassified"},
      {"<Data Name='TargetState'>4</Data><Data Name='EffectiveState'>4</Data>", "s3-resume-reported"},
      {"<Data Name='TargetState'>5</Data><Data Name='EffectiveState'>5</Data>", "s4-resume-reported"},
      {"<Data Name='TargetState'>6</Data><Data Name='EffectiveState'>5</Data>", "classic-resume-unclassified"}}){
  for(const bool manual:{false,true}){
   baseCycle(false,false);const auto original=nowFile-200000ULL;
   auto xml=timeoutXml(107,0,original+2);
   xml.insert(xml.find("</EventData>"),expected.first);
   timeoutSourceEvents={xml,timeoutXml(506,1,original)};
   if(manual)timeoutSourceEvents.insert(timeoutSourceEvents.begin()+1,timeoutXml(507,1,original+1));
   at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
   if(timerDue)dispatch();
   const auto row=std::find_if(facts.rbegin(),facts.rend(),[](const auto& r){return r.first=="sleep-timeout-original-source-rejected";});
   check(row!=facts.rend()&&row->second.contains("originalEvidence")&&
         row->second.at("originalEvidence")== (manual?"manual-wake":expected.second),
         "timeout source reported classic boundary as generic success or hid original manual evidence");
   check(!requestCount&&!timerDue&&!g_sgAutomaticSleepBudget.requests()&&timeoutSourceQueries==1&&timeoutSourceHandles.empty(),
         "typed timeout veto changed sender, budget or observation ownership");
  }
 }
 for(const bool handoff:{false,true})for(const bool reversed:{false,true}){
  baseCycle(false,false);const auto original=nowFile-200000ULL;
  const auto classic=[&](unsigned state){auto xml=timeoutXml(107,0,original+2);
    const auto code=std::to_string(state);
    xml.insert(xml.find("</EventData>"),"<Data Name='TargetState'>"+code+"</Data><Data Name='EffectiveState'>"+code+"</Data>");return xml;};
  timeoutSourceEvents={classic(4),classic(5),timeoutXml(506,1,original)};
  if(handoff)timeoutSourceEvents.push_back(timeoutXml(507,20,original+1));
  if(reversed)std::reverse(timeoutSourceEvents.begin(),timeoutSourceEvents.end());
  at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
  const auto row=std::find_if(facts.rbegin(),facts.rend(),[](const auto& r){return r.first=="sleep-timeout-original-source-rejected";});
  check(row!=facts.rend()&&row->second.at("originalEvidence")== (handoff?"hibernate-handoff":"classic-resume-unclassified")&&
        !requestCount&&!timerDue&&!g_sgAutomaticSleepBudget.requests()&&timeoutSourceQueries==1&&timeoutSourceHandles.empty(),
        "ambiguous tied classic modes or hibernate handoff manufactured a completed resume");
 }
 baseCycle(false,false);
 const auto older=nowFile-200000ULL;
 timeoutSourceEvents={timeoutXml(506,1,older),timeoutXml(506,3,older+1)};
 at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
 if(timerDue)dispatch();
 check(!requestCount&&!sgSleepRetryActive(),"older button entry hid a newer non-button 506");
 for(const int kind:{0,1,2,3,4,5,6})for(const bool reversed:{false,true}){
  baseCycle(false,false);
  const auto latest=nowFile-200000ULL;
  const auto press=[](ULONGLONG at,int reason,int boot,int scenario){
   auto xml=timeoutXml(506,reason,at);
   if(boot)xml.insert(xml.find("</EventData>"),"<Data Name='BootId'>"+std::to_string(boot)+"</Data>");
   if(scenario)xml.insert(xml.find("</EventData>"),"<Data Name='ScenarioInstanceIdV2'>"+std::to_string(scenario)+"</Data>");
   return xml;
  };
  timeoutSourceEvents={press(latest,1,1,10),press(latest,kind==2?3:1,kind==0?2:1,kind==1||kind==3?11:10)};
  if(kind==3)timeoutSourceEvents.insert(timeoutSourceEvents.begin()+1,press(latest,1,0,0));
  if(kind==5)timeoutSourceEvents.push_back(press(latest,1,1,0));
  if(kind==6){
   timeoutSourceEvents.push_back(press(latest-1,1,2,11));
   timeoutSourceEvents.push_back(press(latest-1,1,3,12));
  }
  if(reversed)std::reverse(timeoutSourceEvents.begin(),timeoutSourceEvents.end());
  at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
  if(timerDue)dispatch();
  const bool compatible=kind>=4;
  check(requestCount==unsigned(compatible)&&g_sgAutomaticSleepBudget.requests()==requestCount,
        ("timeout entry identity lost at tied 506: kind="+std::to_string(kind)+" reversed="+std::to_string(reversed)).c_str());
  check(timeoutSourceQueries==1&&timeoutSourceHandles.empty(),"tied 506 repeated the query or retained a handle");
 }
 for(const int stage:{0,1,2})for(const int kind:{0,1,2,3,4,5}){
  baseCycle(false,false);
  const auto button=nowFile-200000ULL;
  auto xml=timeoutXml(506,1,button);
  xml.insert(xml.find("</EventData>"),"<Data Name='BootId'>1</Data><Data Name='ScenarioInstanceIdV2'>10</Data>");
  timeoutSourceEvents={xml};
  const auto live=[&]{
   const auto stamp=kind==5?button-1:button;
   if(kind==3)sgSleepTimeoutRecordKernel(506,1,stamp,generation,false,false,{1,10});
   sgSleepTimeoutRecordKernel(506,kind==0?3:1,stamp,generation,false,false,
       {kind==1?2ULL:1ULL,kind==2||kind==3||kind==5?11ULL:10ULL});
  };
  at(timeoutTimerDue);sgSleepTimeoutTick();
  if(stage==0)live();
  drainTimeoutSource();
  if(stage==1)live();
  sgSleepTimeoutTick();
  if(stage==2){
   check(sgSleepRetryActive()&&timerDue,"live 506 conflict was not injected after timeout admission");
   live();
  }
  if(timerDue)dispatch();
  const bool compatible=kind>=4;
  check(requestCount==unsigned(compatible)&&g_sgAutomaticSleepBudget.requests()==requestCount,
        ("live 506 disagrees with timeout source: stage="+std::to_string(stage)+" kind="+std::to_string(kind)).c_str());
  check(timeoutSourceQueries==1&&timeoutSourceHandles.empty(),"live 506 changed source read ownership");
 }
 for(const bool conflict:{false,true}){
  baseCycle(false,false);
  const auto button=nowFile-200000ULL;
  auto xml=timeoutXml(506,1,button);
  xml.insert(xml.find("</EventData>"),"<Data Name='BootId'>1</Data><Data Name='ScenarioInstanceIdV2'>10</Data>");
  timeoutSourceEvents={xml};
  at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
  check(sgSleepRetryActive()&&timerDue&&!g_sgAutomaticSleepBudget.requests(),"final 506 test did not stage one request");
  static ULONGLONG finalButton,finalScenario;
  finalButton=button;finalScenario=conflict?11:10;
  joinDispatchHook=[]{
   ymcc::powerSource::joinSourceSnapshotsUntilHook=3;
   ymcc::powerSource::joinFinalSourceSnapshotHook=[]{
    sgSleepTimeoutRecordKernel(506,1,finalButton,generation,false,false,{1,finalScenario});
   };
  };
  dispatch();
  check(!joinDispatchHook&&!ymcc::powerSource::joinFinalSourceSnapshotHook&&
        g_sgKernelCycles.latest().entry.at==button,"final 506 source injection missed sender");
  check(requestCount==unsigned(!conflict)&&g_sgAutomaticSleepBudget.requests()==1,
        "final 506 disagreement sent an automatic sleep or refunded the attempt");
  check(timeoutSourceQueries==1&&timeoutSourceHandles.empty(),"final 506 check repeated the source read");
 }
 baseCycle(false,false);const auto entry=nowFile;
 timeoutSourceEvents={timeoutXml(506,1,entry)};
 at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
 check(sgSleepRetryActive()&&timerDue,"timeout did not reach final sender");
 sgSleepTimeoutRecordKernel(507,-1,nowFile,generation);
 dispatch();
 check(!requestCount&&!g_sgAutomaticSleepBudget.requests()&&!sgSleepRetryActive(),
       "live unknown exit after readback still allowed timeout request");
 for(const int control:{0,1,2}){
  baseCycle(false,false);const auto origin=nowFile;
  timeoutSourceEvents={timeoutXml(506,1,origin)};
  at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
  check(sgSleepRetryActive()&&timerDue,"live classic test did not arm the timeout sender");
  const auto posts=joinKernelPosts,consumers=joinKernelOtherConsumers;
  const auto button=g_sgOriginalPowerButtonWakeFileTime.load();
  const auto confirmed=sgSleepTimeoutSuccessfulExitTime();
  joinKernelXml=timeoutXml(107,0,control==1?origin-1:control==2?nowFile+1:nowFile);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),"<Data Name='TargetState'>4</Data><Data Name='EffectiveState'>5</Data>");
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(joinKernelPosts==posts&&joinKernelOtherConsumers==consumers&&
        g_sgOriginalPowerButtonWakeFileTime.load()==button&&sgSleepTimeoutSuccessfulExitTime()==confirmed,
        "unclassified classic event was promoted to a wake or confirmed state");
  dispatch();
  check(requestCount==(control?1U:0U)&&g_sgAutomaticSleepBudget.requests()==requestCount,
        "live unclassified classic boundary must veto only the current timeout send");
 }
 passed("timeout-current-unclassified-exit-veto");
}
static void timeoutObservationAction(int action){
 baseCycle(false,false);sgSleepTimeoutStop("case-initial-observation");g_sgSleepTimeoutObservation={};
 g_sgTask.mode=static_cast<SgSleepMode>(action);sgSleepTimeoutObserveSuspend();
 check(!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting&&!requestCount,"nonSleep initial action armed observation");
 passed("timeout-initial-nonSleep-action-"+std::to_string(action));
}
static void timeoutObservationLateCompletion(){
 for(const int offset:{-1,0,1}){
  baseCycle(false,false);const auto origin=nowFile;timeoutSourceEvents={timeoutXml(506,1,origin)};
  at(timeoutTimerDue);sgSleepTimeoutTick();const auto job=g_sgSleepTimeoutObservation.job;
  check(bool(job),"source completion did not queue original read");
  at(job->completionDueTick-1+static_cast<unsigned>(offset+1));
  if(offset>0)sgSleepTimeoutTick();
  drainTimeoutSource();
  check(job->complete.load()&&timeoutSourceQueries==(offset<0?1U:0U)&&
        (offset<0?job->entry==origin:job->error==ERROR_TIMEOUT&&!job->entry),
        "worker starting at or after its deadline must not query Windows");
  sgSleepTimeoutTick();
  if(offset<0){check(sgSleepRetryActive()&&timerDue,"timely worker lost retry");dispatch();}
  else check(!g_sgSleepTimeoutObservation.waiting&&!timeoutTimerDue&&!sgSleepRetryActive()&&
        !g_sgAutomaticSleepBudget.requests(),"late worker resurrected the retired request");
  check(requestCount==(offset<0?1:0),"wrong sleep request count around worker deadline");
 }
 passed("timeout-source-expiry-and-late-completion-return");
}
static void timeoutObservationFinalManual(){
 baseCycle(false,false);timeoutSourceEvents={timeoutXml(506,1,nowFile)};
 at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
 check(sgSleepRetryActive(),"final manual test did not reach original retry");
 joinInjectManualOnDispatch=true;dispatch();
 if(requestCount||sgSleepRetryActive()||timeoutTimerDue)std::cerr<<"FINAL_MANUAL_STATE "<<json{{"api",requestCount},{"retry",sgSleepRetryActive()},{"timeoutDue",timeoutTimerDue},{"manualInjected",!joinInjectManualOnDispatch},{"facts",facts}}.dump()<<"\n";
 check(!requestCount&&!sgSleepRetryActive()&&!timeoutTimerDue,"final dispatch log manual wake reached Windows sleep call");
 passed("timeout-final-sender-manual-veto-after-log");
}
static void timeoutObservationSourceInterruption(){
 baseCycle(false,false);timeoutSourceEvents={timeoutXml(506,1,nowFile)};
 timeoutSourceAfterRender=[]{suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);};
 at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
 check(!requestCount&&!timeoutTimerDue&&timeoutSourceHandles.empty(),"new native receipt during event query leaked or authorized");
 passed("timeout-query-return-rechecks-native-notification");
}

static void timeoutObservationReason3Cache(bool refined){
 baseCycle(false,false);const auto origin=nowFile,deadline=timeoutTimerDue;
 if(refined){
  const auto entry=origin-10000ULL;sgRememberKernelSleepEntry(3,entry);g_sgLastKernel506Reason=3;g_sgLastKernel506EventFileTime=entry;
  sgRefreshSleepTriggerOrigin();
 }else{
  sgSleepTimeoutStop("cache-proof-setup");g_sgSleepTimeoutObservation={};
  sgRememberKernelSleepEntry(3,origin);g_sgLastKernel506Reason=3;g_sgLastKernel506EventFileTime=origin;
  sgSleepTimeoutObserveSuspend();
 }
 check(!g_sgSleepTimeoutWindow.active()&&!sgSleepRetryActive()&&!requestCount&&timeoutTimerDue==deadline,"Reason3 cached timestamp manufactured original button proof");
 passed(refined?"timeout-refined-Reason3-is-observation-only":"timeout-cached-Reason3-is-observation-only");
}

static void timeoutObservationCompletionDeadline(bool workerLate){
 baseCycle(false,false);timeoutSourceEvents={timeoutXml(506,1,nowFile)};
 at(timeoutTimerDue);sgSleepTimeoutTick();const auto job=g_sgSleepTimeoutObservation.job;
 check(bool(job),"completion deadline case did not submit original read");
 if(workerLate)timeoutSourceAfterRender=[]{at(nowTick+2001);};
 drainTimeoutSource();if(!workerLate)at(nowTick+2001);
 check(job->complete.load(),"worker did not complete before delayed UI");
 sgSleepTimeoutTick();
 check(!requestCount&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting,"expired completed result authorized or retained timeout");
 passed(workerLate?"timeout-worker-completed-after-deadline-before-UI":"timeout-timely-worker-result-expired-before-UI");
}
static void timeoutObservationCompletionDuringValidation(){
 for(const bool expired:{false,true}){
  baseCycle(false,false);const auto origin=nowFile;
  timeoutSourceEvents={timeoutXml(506,1,origin)};
  at(timeoutTimerDue);sgSleepTimeoutTick();const auto job=g_sgSleepTimeoutObservation.job;
  check(bool(job),"validation deadline: original read not queued");
  drainTimeoutSource();
  check(job->complete.load()&&job->entry==origin&&nowTick<job->completionDueTick,
        "validation deadline: expected timely original result");
  at(job->completionDueTick-2);
  joinPowerReadHook=expired?+[]{at(nowTick+2);}: +[]{at(nowTick+1);};
  sgSleepTimeoutTick();
  check(!joinPowerReadHook,"validation deadline: reader hook was not reached");
  if(expired)check(!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&!timeoutTimerDue&&
        !g_sgSleepTimeoutObservation.waiting&&!g_sgLatestUserSleepEntryFileTime.load()&&!requestCount&&
        !g_sgAutomaticSleepBudget.requests(),"expired source receipt refined the original intent during validation");
  else {
   check(sgSleepRetryActive()&&timerDue,"validation before cutoff lost the original timeout");
   dispatch();check(requestCount==1,"valid source no longer reaches the existing sender");
  }
 }
 passed("timeout-source-expiry-during-coordinator-validation");
}
static void receiptFresh();
static ymcc::sleeppower::Dispatch::Receipt receiptAdmit(bool query,ULONGLONG delay);
static void timeoutObservationQueryFailure(bool active){
 if(active){
  baseCycle(false,false);const auto origin=nowFile;
  timeoutSourceEvents={timeoutXml(506,1,origin)};at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();dispatch();
  check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1&&sgSleepRetryActive(),"query failure test did not reach first original send");
  timeoutQueryFailureActiveBranch();
  check(sgSleepRetryActive()&&g_sgSleepTimeoutWindow.requested&&!timerDue,"unbound query lost the original request or armed another");
  sgDispatchSameModeRetry();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"unbound query added a send or refunded shared budget");
 }else{
  for(const bool confirmed:{false,true}){
   receiptFresh();receiptAdmit(!confirmed,0);
   const auto due=timeoutTimerDue,gen=generation,origin=g_sgSleepTimeoutObservation.origin;
   check(due&&origin&&g_sgSleepTimeoutObservation.waiting&&g_sgSleepQueryOwnsGeneration==!confirmed,
         "query-failure test did not establish the intended public boundary and active observation");
   const auto failure=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPENDFAILED,nowTick,nowFile);
   check(bool(failure),"query failure did not enter actual ordered delivery");
   timeoutQueryFailureActiveBranch(failure);
   g_sleepPowerDispatch.complete(failure,nowTick);
   if(!confirmed)
    check(!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting&&!g_sgSleepTimeoutWindow.active()&&!requestCount,"query failure retained an unconfirmed observation");
   else
    check(timeoutTimerDue==due&&g_sgSleepTimeoutObservation.waiting&&g_sgSleepTimeoutObservation.origin==origin&&
          generation==gen&&!requestCount&&!sgSleepRetryActive(),"late query failure erased the confirmed observation or started a retry");
  }
  // A generic query has no physical intent. The actual full rejection
  // handler must return its original ownership instead of starting EntryFailure.
  for(const std::string kind:{"missing","button","programmatic","stale","manual","late-delivery","newer-entry","later-ingress","pending-suspend"}){
   receiptFresh();g_sgRetryEntryFailure=true;g_sgLatestSleepEntryFileTime=0;
   g_sgLastKernel506EventFileTime=0;g_sgLastKernel506Reason=-1;
   const auto origin=nowFile;
   if(kind!="missing"&&kind!="programmatic")originalEntry(origin);
   else if(kind=="programmatic"){g_sgLastKernel506EventFileTime=origin;g_sgLastKernel506Reason=3;}
   at(nowTick+(kind=="stale"?31000:1));
   receiptAdmit(true,0);
   at(nowTick+1);
   if(kind=="manual")g_sgLastPowerButtonWakeEventFileTime=nowFile;
   const auto failure=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPENDFAILED,nowTick,nowFile);
   check(bool(failure)&&g_sgRepairEligible&&g_sgSleepQueryOwnsGeneration,"full query fixture lost provisional ownership");
   const auto aborts=abortCount;
   if(kind=="late-delivery")at(nowTick+31000);
   if(kind=="newer-entry")g_sgLatestSleepEntryFileTime=nowFile;
   if(kind=="later-ingress"){at(nowTick+1);g_sgLatestSleepEntryFileTime=nowFile;}
   if(kind=="pending-suspend")suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
   const auto oldIntent=g_sgLastPowerButtonSleepIntentFileTime.load();
   const auto oldTimer=timeoutTimerDue;
   check(timeoutQueryFailureFullBranch(failure),"full query failure did not consume its receipt");
   g_sleepPowerDispatch.complete(failure,nowTick);
   if(kind=="button"){
    check(!requestCount&&!fixtureDisplayCalls&&!g_sgAutomaticSleepBudget.requests()&&
          !timerDue&&!sgSleepRetryActive()&&abortCount==aborts+1&&
          g_powerLifecycle.load()==PowerLifecycle::Ready&&!g_sgLastPowerButtonSleepIntentFileTime.load(),
          "query failure without a matching kernel 507 must release ownership without a power action");
    sgDispatchSameModeRetry();sgButtonDisplayTick();
    check(!requestCount&&!fixtureDisplayCalls&&abortCount==aborts+1,
          "stale timer after query rejection must not send or recover twice");
   }else if(kind=="later-ingress"||kind=="pending-suspend"){
    check(!sgSleepRetryActive()&&!timerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests()&&abortCount==aborts&&
          g_sgLastPowerButtonSleepIntentFileTime.load()==oldIntent&&timeoutTimerDue==oldTimer,
          "stale query result consumed sleep ownership before the new Native boundary");
   }else{
    if(timerDue)dispatch();
    check(!sgSleepRetryActive()&&!timerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests()&&abortCount==aborts+1,
          ("generic query failure without a current button scheduled or sent automatic sleep: "+kind).c_str());
   }
  }
 }
 passed(active?"timeout-query-rejection-keeps-original-retry-budget":"timeout-query-rejection-retires-unconfirmed-observation");
}

#endif

// Public ingress origin successor; all actual power/Windows calls remain counted ports.
static void receiptFresh(){
 baseCycle(false,false);sgSleepTimeoutStop("fixture-empty-cycle");g_sgSleepTimeoutObservation={};g_sgSleepTimeoutWindow={};
 g_sgTask={};g_sgRepairEligible=false;g_sgSleepIntentArmed=false;g_sgSleepCycleActive=false;g_sgSleepTriggerTick=0;
 g_sgLastPowerButtonSleepIntentFileTime=0;g_sgClosedSleepIntentFileTime=0;g_sgLatestUserSleepEntryFileTime=0;
 g_sgSleepQueryGateClosed=g_sgSleepQueryOwnsGeneration=false;g_sgSleepQueryGeneration=0;
 g_powerLifecycle=PowerLifecycle::Ready;g_lastSuspendNotifyTick=g_lastSuspendReceiptTick=0;g_resumeReadyGeneration=0;
 g_sleepPowerDispatch.~Dispatch();new (&g_sleepPowerDispatch) ymcc::sleeppower::Dispatch();
}
static ymcc::sleeppower::Dispatch::Receipt receiptAdmit(bool query,ULONGLONG delay){
 const auto code=query?PBT_APMQUERYSUSPEND:PBT_APMSUSPEND;
 ymcc::sleeppower::Dispatch::Receipt original;
 g_sleepPowerDispatch.callback(code,nowTick,[&](const auto& r){original=r;return true;},nowFile);
 at(nowTick+delay);
 const auto received=g_sleepPowerDispatch.forwarded(original.sequence,code,nowTick);
 check(bool(received)&&received.tick==original.tick&&received.fileTime100ns==original.fileTime100ns,"actual Dispatch lost original ingress");
 if(query)handleQueryAdmission(&received);else handleSuspendAdmission(code,&received);
 return original;
}
static void receiptDelayed(bool query,ULONGLONG delay){
 receiptFresh();const auto original=receiptAdmit(query,delay);const auto gen=generation;
 check(g_sgSleepTriggerTick==original.tick,"GUI delay replaced original monotonic trigger");
 check(g_sgLastPowerButtonSleepIntentFileTime.load()==original.fileTime100ns,"GUI delay replaced original observed intent");
 const auto expected=delay>=240000?nowTick+1:original.tick+240000;
 check(timeoutTimerDue==expected&&g_sgSleepTimeoutObservation.waiting&&!requestCount,"late public receipt delayed240s or granted action");
 timeoutSourceEvents={timeoutXml(506,1,original.fileTime100ns)};
 at(expected);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
 if(delay>=270000){
  check(generation==gen&&!requestCount&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&
        !timeoutTimerDue&&!g_sgAutomaticSleepBudget.requests(),"past-deadline source must retire without sending or charging");
  passed(std::string("public-receipt-")+(query?"query":"suspend")+"-expired"+std::to_string(delay));
  for(const bool live:{false,true}){
   receiptFresh();const auto delayed=receiptAdmit(query,delay);
   check(timeoutTimerDue==nowTick+1,"expired observation must keep its one-shot tick");
   ++nowTick;nowFile=delayed.fileTime100ns+245000ULL*10000;
   timeoutSourceEvents={timeoutXml(506,1,delayed.fileTime100ns)};
   if(live){originalEntry(delayed.fileTime100ns);sgSleepTimeoutArm(1,delayed.fileTime100ns);}
   sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
   std::cout<<"EXPIRED_ROLLBACK live="<<live<<" retry="<<sgSleepRetryActive()<<" requests="<<requestCount<<std::endl;
   check(!sgSleepRetryActive(),"clock rollback scheduled expired retry before dispatch");
   check(!requestCount&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&
         !timeoutTimerDue&&!g_sgAutomaticSleepBudget.requests(),"clock rollback revived expired observation");
  }
  return;
 }
 check(generation==gen&&sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::SleepTimeout,"original elapsed deadline did not reach same Native retry");
 dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"original source must dispatch and charge exactly once");
 sgSleepTimeoutTick();sgDispatchSameModeRetry();check(requestCount==1,"queued duplicate replayed original request");
 passed(std::string("public-receipt-")+(query?"query":"suspend")+"-delay"+std::to_string(delay));
 for(const bool liveFirst:{false,true}){
  receiptFresh();const auto receipt=receiptAdmit(query,delay);
  const auto origin=receipt.fileTime100ns;
  at(receipt.tick+270000);
  if(liveFirst){originalEntry(origin);sgSleepTimeoutArm(1,origin);}
  else sgSleepTimeoutTick();
  check(!g_sgSleepTimeoutObservation.waiting&&!timeoutTimerDue&&!g_sgSleepTimeoutWindow.active(),
        "observation must retire at the end of the grace period");
  ++nowTick;nowFile=origin+245000ULL*10000;
  originalEntry(origin);sgSleepTimeoutArm(1,origin);
  std::cout<<"EXPIRED_REPLAY liveFirst="<<liveFirst<<" timer="<<timeoutTimerDue<<std::endl;
  check(!timeoutTimerDue&&!g_sgSleepTimeoutWindow.active()&&!sgSleepRetryActive()&&
        !requestCount&&!g_sgAutomaticSleepBudget.requests(),"late 506 reopened retired timeout after rollback");
 }
}
static void receiptConfirmation(){
 receiptFresh();const auto original=receiptAdmit(true,230000);const auto due=timeoutTimerDue,gen=generation;
 at(nowTick+5000);handleSuspendAdmission();check(timeoutTimerDue==due&&generation==gen,"suspend confirmation reset original query deadline/generation");
 at(nowTick+5000);handleSuspendAdmission();check(timeoutTimerDue==due&&generation==gen,"duplicate confirmation reset original query deadline/generation");
 check(g_sgSleepTimeoutObservation.origin==original.fileTime100ns&&!requestCount,"confirmation authorized original observation");
 passed("public-query-confirm-and-duplicate-preserve-first-deadline");
}
static void receiptOriginal(){
 receiptFresh();const auto original=receiptAdmit(false,230000);const auto due=timeoutTimerDue,gen=generation;
 originalEntry(original.fileTime100ns);handle506(1,original.fileTime100ns);
 check(timeoutTimerDue==due&&sgSleepTimeoutOriginalIntent()==original.fileTime100ns&&generation==gen,"late original506 restarted elapsed window or Native generation");
 for(const int order:{0,1,2,3,4}){
  receiptFresh();
  const auto previous=nowFile;
  if(order>=3){
   originalEntry(previous);g_sgLatestSleepEntryFileTime=previous;
   g_sgLastPowerButtonSleepIntentFileTime=previous;
  }
  at(nowTick+1000);
  const auto completed=nowFile;
  joinKernelXml=timeoutXml(107,0,completed);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),"<Data Name='TargetState'>4</Data><Data Name='EffectiveState'>4</Data>");
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(sgSleepTimeoutSuccessfulExitTime()==completed,"previous S3 completion not recorded");
  const auto stale=[&]{originalEntry(previous);g_sgLatestSleepEntryFileTime=previous;};
  if(order==0)stale();
  at(nowTick+1000);const auto fresh=nowFile;
  at(nowTick+33);
  const auto next=receiptAdmit(order==4,0);
  const auto nextGeneration=generation;
  check(g_sgLastPowerButtonSleepIntentFileTime.load()==next.fileTime100ns&&timeoutTimerDue==next.tick+240000,
        order>=3?"old accepted intent survived 107 and replaced the next receipt":
        "cached 506 before previous 107 replaced new Suspend origin");
  if(order==4)handleSuspendAdmission();
  if(order==1)stale();
  at(nowTick+100);resumeAutomatic();
  check(g_sgLastPowerButtonSleepIntentFileTime.load()==next.fileTime100ns&&classificationTimerDue,
        "resume refresh borrowed 506 across previous 107");
  const auto classificationDeadline=classificationTimerDue;
  if(order==2)stale();
  handle506(1,previous);
  check(g_sgLastPowerButtonSleepIntentFileTime.load()==next.fileTime100ns&&
        g_sgResumeClassification.origin==next.fileTime100ns&&classificationTimerDue==classificationDeadline&&
        timeoutTimerDue==next.tick+240000&&!g_sgSleepTimeoutWindow.active(),
        "delayed 506 before previous 107 changed pending classification");
  originalEntry(fresh);g_sgLatestSleepEntryFileTime=fresh;handle506(1,fresh);
  check(generation==nextGeneration&&g_sgLastPowerButtonSleepIntentFileTime.load()==fresh&&
        sgSleepTimeoutOriginalIntent()==fresh&&timeoutTimerDue==next.tick+240000-33&&
        classificationTimerDue==classificationDeadline&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
        "current 506 after previous 107 lost its exact deadline or spent retry budget");
 }
 receiptFresh();
 check(sgSleepTimeoutRecordSystemSuccess(nowFile),"prior system completion missing");
 at(nowTick+1000);
 const auto buttonTime=nowFile,buttonTick=nowTick;
 originalEntry(buttonTime);g_sgLatestSleepEntryFileTime=buttonTime;
 g_sgLastPowerButtonSleepIntentFileTime=buttonTime;
 at(nowTick+33);
 receiptAdmit(false,100);
 check(g_sgLastPowerButtonSleepIntentFileTime.load()==buttonTime&&
       g_sgSleepTimeoutObservation.origin==buttonTime&&timeoutTimerDue==buttonTick+240000&&
       !requestCount&&!g_sgAutomaticSleepBudget.requests(),"new Suspend replaced the current post-107 button time");
 for(const bool query:{false,true}){
  receiptFresh();
  const auto prior=nowFile;
  originalEntry(prior);g_sgLatestSleepEntryFileTime=prior;
  g_sgLastPowerButtonSleepIntentFileTime=prior;
  sgSleepTimeoutArm(1,prior);
  const auto oldDue=timeoutTimerDue;
  check(oldDue==nowTick+240000&&g_sgSleepTimeoutWindow.waiting,"previous timeout was not waiting");
  at(nowTick+1000);
  joinKernelXml=timeoutXml(107,0,nowFile);
  joinKernelXml.insert(joinKernelXml.find("</EventData>"),"<Data Name='TargetState'>4</Data><Data Name='EffectiveState'>4</Data>");
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  check(sgSleepTimeoutSuccessfulExitTime()==nowFile&&g_sgSleepTimeoutWindow.waiting,
        "previous completion did not precede timer cleanup");
  at(nowTick+1000);const auto nextButton=nowFile;
  at(nowTick+33);const auto next=receiptAdmit(query,100);
  if(query)handleSuspendAdmission();
  const auto nextDue=next.tick+240000;
  check(!g_sgSleepTimeoutWindow.active()&&g_sgSleepTimeoutObservation.waiting&&
        g_sgSleepTimeoutObservation.generation==generation&&g_sgSleepTimeoutObservation.origin==next.fileTime100ns&&
        timeoutTimerDue==nextDue,"completed timeout prevented the next receipt from owning its observation");
  at(oldDue);sgSleepTimeoutTick();
  check(timeoutTimerDue==nextDue&&!timeoutSourceQueries&&!requestCount&&!sgSleepRetryActive()&&
        !g_sgAutomaticSleepBudget.requests(),"old queued timer changed the next deadline or authorized a send");
  timeoutSourceEvents={timeoutXml(506,1,nextButton)};
  at(nextDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
  check(g_sgSleepTimeoutWindow.origin==nextButton&&sgSleepRetryActive()&&timeoutSourceQueries==1,
        "next timeout failed to verify its own original 506");
  dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"next timeout did not send exactly once");
 }
 receiptFresh();
 const auto priorIntent=nowFile;
 originalEntry(priorIntent);g_sgLatestSleepEntryFileTime=priorIntent;
 g_sgLastPowerButtonSleepIntentFileTime=priorIntent;
 sgSleepTimeoutArm(1,priorIntent);
 at(timeoutTimerDue);
 check(g_sgSleepTimeoutWindow.request(nowFile)&&g_sgAutomaticSleepBudget.consume(),
       "old timeout did not reserve its request");
 at(nowTick+1000);
 check(sgSleepTimeoutRecordSystemSuccess(nowFile),"completion missing after reserved request");
 at(nowTick+1000);
 receiptAdmit(true,0);
 check(g_sgSleepTimeoutWindow.requested&&g_sgSleepTimeoutWindow.origin==priorIntent&&
       !g_sgSleepTimeoutObservation.waiting&&g_sgAutomaticSleepBudget.requests()==1&&!requestCount,
       "new query replaced an issued timeout or refunded its reservation");
 passed("public-delayed-suspend-late506-same-deadline-and-generation");
}
static void receiptManual238(){
 receiptFresh();const auto original=receiptAdmit(false,230000);at(original.tick+238177);
 g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;
 resumeAutomatic();resumeInteractive();drainActualWake();at(original.tick+240000);sgSleepTimeoutTick();
 check(!requestCount&&!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting&&!sgSleepRetryActive(),"238s human wake must veto original240s");
 passed("public-delayed-suspend-manual238-veto");
}
static void receiptSuccess(){
 receiptFresh();const auto original=receiptAdmit(false,230000);sgSleepTimeoutRecordSystemSuccess(nowFile);
 at(original.tick+240000);sgSleepTimeoutTick();check(!requestCount&&!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting,"Windows success must veto original observed deadline");
 passed("public-delayed-suspend-Windows-success-veto");
}
static void receiptNewSuspend(){
 receiptFresh();const auto original=receiptAdmit(false,230000);const auto due=timeoutTimerDue;
 suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
 at(due);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
 check(!requestCount&&!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting,"new pending Native suspend must revoke old deadline action");
 passed("public-delayed-suspend-new-ingress-revokes-old-source");
}
static void receiptInvalid(bool future){
 for(bool nonUser:{false,true}){
 receiptFresh();g_sgResleepEnabled=nonUser;const auto code=PBT_APMSUSPEND;
 const auto received=g_sleepPowerDispatch.window(code,future?nowTick+1:0,future?nowFile+10000:0);
 handleSuspendAdmission(code,&received);
 check(!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting&&!requestCount,"unknown/future ingress manufactured fresh timeout origin");
 }
 passed(future?"public-future-receipt-does-not-manufacture-origin":"public-unknown-receipt-does-not-manufacture-origin");
}
static void receiptMissing(){
 receiptFresh();const auto original=receiptAdmit(false,230000);at(original.tick+240000);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
 check(timeoutSourceQueries==1&&!requestCount&&!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting&&timeoutSourceHandles.empty(),"missing original proof repeated query or dispatched");
 passed("public-delayed-receipt-missing-original-source-closes-once");
}

static ymcc::sleeppower::Dispatch::Receipt receiptSettledSetup(){
 receiptFresh();const auto original=receiptAdmit(false,0);const auto gen=generation;
 at(nowTick+1000);resumeAutomatic();resumeInteractive();drainActualWake();
 check(classificationTimerDue!=0,"missing bounded original classification");
 at(classificationTimerDue);sgResumeClassificationTick();drainActualWake();
 check(g_powerLifecycle==PowerLifecycle::Ready&&g_sgTask.generation==0&&!frozen&&!classificationTimerDue,"classification settlement retained original resource task");
 check(generation==gen&&g_sgSleepTimeoutObservation.waiting&&timeoutTimerDue==original.tick+240000,"unknown classification erased original observation/deadline");
 at(original.tick+30000);resumeAutomatic();resumeInteractive();drainActualWake();
 check(generation==gen&&timeoutTimerDue==original.tick+240000,"late duplicate resume replaced settled observation generation/deadline");
 return original;
}
static void receiptSettled(bool originalCallback){
 const auto original=receiptSettledSetup();const auto gen=generation,due=timeoutTimerDue;
 if(originalCallback){at(original.tick+230000);originalEntry(original.fileTime100ns);handle506(1,original.fileTime100ns);
  check(generation==gen&&g_sgTask.generation==0&&timeoutTimerDue==due,"late original506 reopened shared resource task/deadline");
 }else timeoutSourceEvents={timeoutXml(506,1,original.fileTime100ns)};
 at(due);sgSleepTimeoutTick();if(!originalCallback){drainTimeoutSource();sgSleepTimeoutTick();}
 check(sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::SleepTimeout&&generation==gen,"settled original failed same-owner timeout admission");
 dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"settled source did not use exactly one original sender/budget");
 if(originalCallback)for(int offset:{-1,0,1}){
  const auto receipt=receiptSettledSetup();
  const auto entry=receipt.fileTime100ns-200000ULL,owner=currentPowerGeneration();
  at(receipt.tick+230000);
  g_sgKernelCycles.recordUnclassifiedClassicResume({offset<0?entry-1:entry+offset,owner});
  originalEntry(entry);handle506(1,entry);
  const bool refined=g_sgLastPowerButtonSleepIntentFileTime.load()==entry;
  std::cout<<"LIVE_ENTRY_107 offset="<<offset<<" refined="<<refined<<" timer="<<timeoutTimerDue<<std::endl;
  check(currentPowerGeneration()==owner&&!g_sgTask.generation&&!requestCount,
        "late original after 107 reopened resource task");
  if(offset<=0)check(refined&&timeoutTimerDue&&g_sgSleepTimeoutWindow.active(),"non-successor 107 blocked current entry");
  else check(!refined&&!timeoutTimerDue&&!g_sgSleepTimeoutWindow.active()&&!g_sgSleepTimeoutObservation.waiting,
             "unclassified resume after original entry revived settled intent");
 }
 passed(originalCallback?"public-settled-resource-late506-keeps-original240s":"public-settled-resource-source-read-keeps-original240s");
}
static void receiptSettledCancel(){
 for(const auto kind:{"manual","success","off","exit","generation","new-pbt","query-failed"}){
  const auto original=receiptSettledSetup();const auto due=timeoutTimerDue;
  if(std::string(kind)=="manual")g_sgLastPowerButtonWakeEventFileTime=nowFile;
  else if(std::string(kind)=="success")sgSleepTimeoutRecordSystemSuccess(nowFile);
  else if(std::string(kind)=="off")g_sgRetrySleepTimeout=false;
  else if(std::string(kind)=="exit")g_exitRequested=true;
  else if(std::string(kind)=="generation")++generation;
  else if(std::string(kind)=="new-pbt")suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
  else{
   const auto failure=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPENDFAILED,nowTick,nowFile);
   check(bool(failure),"settled cancellation control requires its real receipt");
   timeoutQueryFailureActiveBranch(failure);g_sleepPowerDispatch.complete(failure,nowTick);
  }
  timeoutSourceEvents={timeoutXml(506,1,original.fileTime100ns)};
  at(due);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
  check(!requestCount&&!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting&&!g_sgSleepTimeoutWindow.active(),"settled observation survived real veto");
 }
 // Replace the observation while the previous timer is still on the UI stack.
 for(const int stage:{0,1,2,3,4}){
  const auto original=receiptSettledSetup();
  const auto priorGeneration=generation;
  timeoutSourceEvents=stage==3?std::vector<std::string>{}:std::vector<std::string>{timeoutXml(506,1,original.fileTime100ns)};
  static ULONGLONG replacementTime,replacementDeadline;
  replacementTime=replacementDeadline=0;
  static const auto replace=[]{
   check(sgSleepTimeoutRecordSystemSuccess(nowFile),"missing completion of outgoing observation");
   at(nowTick+100);
   const auto replacement=receiptAdmit(false,0);
   replacementTime=replacement.fileTime100ns;
   replacementDeadline=replacement.tick+240000;
   check(g_sgSleepTimeoutObservation.origin==replacementTime&&timeoutTimerDue==replacementDeadline,
         "replacement observation was never installed");
  };
  at(timeoutTimerDue);
  if(stage==0)joinPowerReadHook=replace;
  sgSleepTimeoutTick();
  if(stage!=0){
   check(timeoutSourceWork.size()==1,"missing prior observation job");
   drainTimeoutSource();
   if(stage==1)joinPowerReadHook=replace;
   if(stage==2)joinPowerReadHook=[]{joinPowerReadHook=replace;};
   if(stage==3||stage==4){
    joinCleanupFactEvent=stage==3?"sleep-timeout-original-source-rejected":"sleep-timeout-armed";
    joinCleanupFactSource.clear();joinCleanupFactHook=replace;
   }
   sgSleepTimeoutTick();
  }
  check(replacementTime&&generation>priorGeneration&&!joinPowerReadHook&&!joinCleanupFactHook,
        "old timer did not encounter a replacement");
  check(g_sgSleepTimeoutObservation.waiting&&g_sgSleepTimeoutObservation.origin==replacementTime&&
        g_sgSleepTimeoutObservation.generation==generation&&!g_sgSleepTimeoutObservation.job&&
        timeoutTimerDue==replacementDeadline&&!g_sgSleepTimeoutWindow.active()&&!requestCount&&
        !g_sgAutomaticSleepBudget.requests(),"old observation stopped or changed its successor");
  timeoutSourceEvents={timeoutXml(506,1,replacementTime)};
  at(replacementDeadline);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
  check(sgSleepRetryActive()&&g_sgSleepTimeoutWindow.origin==replacementTime,"successor lost its source read");
  dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"successor did not send exactly once");
 }
 for(unsigned stage:{0U,1U,2U,3U,4U,5U,6U,7U}){
  const auto original=receiptSettledSetup();
  const auto oldGeneration=generation;
  timeoutSourceEvents={timeoutXml(506,1,original.fileTime100ns)};
  at(timeoutTimerDue);sgSleepTimeoutTick();
  const auto old=g_sgSleepTimeoutObservation.job;
  check(old&&timeoutSourceWork.size()==1,"missing outgoing worker");
  ULONGLONG next=0,due=0;
  const auto replace=[&]{
   g_sgOriginalPowerButtonWakeFileTime=nowFile;
   g_sgLastPowerButtonWakeEventFileTime=nowFile;
   sgSleepTimeoutTick();
   check(old->retired.load()&&!timeoutTimerDue,"button did not retire outgoing worker");
   if(stage>=5)check(sgSleepTimeoutRecordSystemSuccess(nowFile),"missing prior completion");
   at(nowTick+100);
   originalEntry(nowFile);
   if(stage==3)g_sgIgnoredEarlyWakeFileTime=nowFile;
   if(stage>=4){
    g_sgKernelCycles.record(506,{nowFile,generation,stage==6?3:1});
    g_sgKernelCycles.record(506,{nowFile,generation,stage>=6?1:3});
    check(g_sgKernelCycles.conflictsWithButton(nowFile,{})==(stage!=7),"wrong 506 conflict status");
   }
   const auto receipt=receiptAdmit(false,0);
   next=receipt.fileTime100ns;due=receipt.tick+240000;
   std::cout<<"HANDOVER "<<stage<<" next="<<next<<" intent="<<g_sgLastPowerButtonSleepIntentFileTime.load()
            <<" origin="<<g_sgSleepTimeoutObservation.origin<<" due="<<due<<" timer="<<timeoutTimerDue
            <<" waiting="<<g_sgSleepTimeoutObservation.waiting<<std::endl;
  };
  if(!stage||stage>=3)replace();
  if(stage==1)timeoutSourceAfterQuery=replace;
  if(stage==2)timeoutSourceAfterRender=replace;
  drainTimeoutSource();
  check(next&&generation>oldGeneration&&old->complete.load()&&!timeoutSourcePosts&&
        timeoutSourceHandles.empty()&&!timeoutSourceAfterQuery&&!timeoutSourceAfterRender,
        "outgoing worker posted into new cycle or retained query");
  std::cout<<"HANDOVER_DONE timer="<<timeoutTimerDue<<" origin="<<g_sgSleepTimeoutObservation.origin<<std::endl;
  if(stage>=3&&stage!=7){
   check(!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting&&!requestCount,
         "rejected same-time entry borrowed the provisional receipt");
   continue;
  }
  check(g_sgSleepTimeoutObservation.origin==next&&timeoutTimerDue==due&&
        !g_sgSleepTimeoutObservation.job&&!requestCount,"old worker displaced new observation");
  timeoutSourceEvents={timeoutXml(506,1,next)};
  at(due);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();
  check(sgSleepRetryActive()&&g_sgSleepTimeoutWindow.origin==next,"replacement lost new button entry");
  dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"wrong replacement charge");
 }
 passed("public-settled-observation-seven-real-cancellation-boundaries");
}

static void receiptSettledProof(){
 // A queued live button can beat the timer that consumes the one-shot read.
 for(const bool pending:{false,true})for(const std::string kind:{
     "manual","classic","tie","newer","older","same","missing","only507","only107","next","identity"}){
  const auto original=receiptSettledSetup();
  const auto button=original.fileTime100ns-200000ULL,gen=generation;
  timeoutSourceEvents={timeoutXml(506,1,button)};
  if(kind=="manual"||kind=="older")timeoutSourceEvents.push_back(timeoutXml(507,1,kind=="older"?button-1:button+1));
  if(kind=="classic")timeoutSourceEvents.push_back(timeoutXml(107,0,button+1));
  if(kind=="tie"||kind=="newer")timeoutSourceEvents.push_back(timeoutXml(506,3,kind=="tie"?button:button+1));
  if(kind=="missing")timeoutSourceEvents.clear();
  if(kind=="only507"||kind=="only107")timeoutSourceEvents={timeoutXml(kind=="only507"?507:107,1,button+1)};
  if(kind=="next")timeoutSourceEvents={timeoutXml(507,1,button-1),timeoutXml(506,1,button-2)};
  if(kind=="identity"){
   auto& xml=timeoutSourceEvents.front();
   xml.insert(xml.find("</EventData>"),"<Data Name='BootId'>2</Data>");
  }
  at(timeoutTimerDue);sgSleepTimeoutTick();
  const auto job=g_sgSleepTimeoutObservation.job;
  check(job&&timeoutSourceWork.size()==1,"late live original lacked its pending read");
  if(!pending)drainTimeoutSource();
  if(!pending&&(kind=="manual"||kind=="classic"))
   check(job->complete&&job->originalEvidence!=ymcc::sleeppower::KernelCycleResult::Unknown&&job->entry==button,
         "missing historical wake veto before live callback");
  originalEntry(button);g_sgLatestSleepEntryFileTime=button;
  sgSleepTimeoutRecordKernel(506,1,button,generation,false,false,{1,10});
  handle506(1,button);handle506(1,button);
  check(g_sgSleepTimeoutObservation.job==job&&!job->retired&&!g_sgSleepTimeoutWindow.active()&&
        !requestCount&&!g_sgAutomaticSleepBudget.requests(),"duplicate live 506 consumed the unresolved batch");
  if(pending)drainTimeoutSource();
  if(timeoutTimerDue){at(nowTick+1);sgSleepTimeoutTick();}
  if(timerDue)dispatch();
  const bool allowed=kind=="older"||kind=="same"||kind=="missing"||kind=="next";
  check(requestCount==unsigned(allowed)&&g_sgAutomaticSleepBudget.requests()==requestCount,
        ("live 506 bypassed the pending observation: "+kind+" pending="+std::to_string(pending)).c_str());
  check(generation==gen&&job->retired&&!g_sgSleepTimeoutObservation.waiting&&!g_sgSleepTimeoutObservation.job&&
        timeoutSourceQueries==1&&timeoutSourceHandles.empty(),"live button reopened resources or leaked read ownership");
 }
 for(const auto kind:{"reason3","too-old","after-observation","closed","newer-original"}){
  const auto original=receiptSettledSetup();auto entry=original.fileTime100ns;int reason=1;
  if(std::string(kind)=="reason3")reason=3;
  else if(std::string(kind)=="too-old")entry-=31000*10000ULL;
  else if(std::string(kind)=="after-observation")entry+=10000;
  else if(std::string(kind)=="closed")g_sgClosedSleepIntentFileTime=entry;
  sgRememberKernelSleepEntry(reason,entry);
  if(std::string(kind)=="newer-original")sgRememberKernelSleepEntry(1,entry+10000);
  check(!sgSleepTimeoutJoinEntry(reason,entry)&&!g_sgSleepTimeoutWindow.active()&&!requestCount,"settled observation borrowed unproved/wrong/closed original");
 }
 passed("public-settled-observation-five-original-evidence-fences");
}
static void receiptSettledBudget(){
 const auto original=receiptSettledSetup();const auto due=timeoutTimerDue;
 check(g_sgAutomaticSleepBudget.consume()&&g_sgAutomaticSleepBudget.consume(),"prior cumulative budget not prepared");
 originalEntry(original.fileTime100ns);handle506(1,original.fileTime100ns);
 check(g_sgAutomaticSleepBudget.requests()==2&&timeoutTimerDue==due,"late original506 refunded settled action budget/deadline");
 at(due);sgSleepTimeoutTick();requestAccepted=false;dispatch();drainActualWake();
 check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3&&!sgSleepRetryActive(),"settled retry exceeded remaining original action budget");
 sgSleepTimeoutTick();sgDispatchSameModeRetry();check(requestCount==1,"settled exhausted budget replayed original request");
 passed("public-settled-original-retains-two-spent-slots-and-final-third-only");
}

static void checkReturnedTimeoutObservationRefused(bool newerEntry){
 baseCycle(false,false);const auto original=nowFile,gen=generation;
 timeoutSourceEvents={timeoutXml(506,1,original)};
 at(timeoutTimerDue);sgSleepTimeoutTick();const auto returned=g_sgSleepTimeoutObservation.job;
 drainTimeoutSource();
 check(returned&&returned->complete.load()&&returned->entry==original&&timeoutSourceQueries==1,
       "bounded read did not return the original 506");
 check(sgSleepTimeoutObservationHeld(gen)&&!g_sgSleepTimeoutObservation.classificationSettled,
       "fixture requires an unsettled observation for the original generation");
 if(newerEntry){
  g_sgLatestSleepEntryFileTime.store(original+10000);
  sgRememberKernelSleepEntry(1,original+10000);
 }else suspendConfiguredMode=SgSleepMode::S4;
 sgSleepTimeoutTick();
 check(!requestCount&&!sgSleepRetryActive()&&!timeoutTimerDue&&timeoutSourceHandles.empty(),
       "refused timeout readback sent or retained a timer or Windows handle");
 check(!sgSleepTimeoutObservationHeld(gen)&&!g_sgSleepTimeoutObservation.waiting&&!g_sgSleepTimeoutObservation.joined&&
       !g_sgSleepTimeoutObservation.job&&!g_sgSleepTimeoutWindow.active(),
       newerEntry?"newer 506 left the completed timeout observation held":"current button action left the completed timeout observation held");
 check(generation==gen&&g_sgClosedSleepIntentFileTime.load()<original,
       "local timeout refusal changed the public generation or closed its intent");
}

static void receiptSettledArmRefused(){
 const auto original=receiptSettledSetup();const auto gen=generation;
 at(original.tick+230000);suspendConfiguredMode=SgSleepMode::S4;originalEntry(original.fileTime100ns);handle506(1,original.fileTime100ns);
 check(generation==gen&&g_sgTask.generation==0&&!g_sgSleepTimeoutWindow.active()&&!requestCount,"matched late original whose arm was refused reopened shared sleep cycle");
 check(!timeoutTimerDue&&!g_sgSleepTimeoutObservation.waiting,"matched refused original kept an unusable observation");
 checkReturnedTimeoutObservationRefused(false);
 checkReturnedTimeoutObservationRefused(true);
 passed("public-settled-matched-original-final-action-refusal-stays-consumed");
}
static void receiptSettledRetiredOriginal(){
 for(const auto kind:{"off","query-failed","source-unknown","new-cycle-first"}){
  const auto original=receiptSettledSetup();const auto gen=generation;
  if(std::string(kind)=="new-cycle-first"){
   at(nowTick+1000);const auto fresh=nowFile;originalEntry(fresh);handle506(1,fresh);
   check(generation==gen+1&&sgSleepTimeoutOriginalIntent()==fresh,"new original did not replace settled observation normally");
   handle506(1,original.fileTime100ns);
   check(generation==gen+1&&g_sgLastPowerButtonSleepIntentFileTime.load()==fresh&&sgSleepTimeoutOriginalIntent()==fresh,"old original overwrote a newer Native cycle");
   continue;
  }
  if(std::string(kind)=="off"){g_sgRetrySleepTimeout=false;sgSleepTimeoutStop("feature-off");}
  else if(std::string(kind)=="query-failed"){
   const auto failure=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPENDFAILED,nowTick,nowFile);
   check(bool(failure),"retirement cancellation control requires its real receipt");
   timeoutQueryFailureActiveBranch(failure);g_sleepPowerDispatch.complete(failure,nowTick);
  }
  else{at(timeoutTimerDue);sgSleepTimeoutTick();drainTimeoutSource();sgSleepTimeoutTick();}
  originalEntry(original.fileTime100ns);handle506(1,original.fileTime100ns);
  check(generation==gen&&g_sgTask.generation==0&&!g_sgSleepTimeoutWindow.active()&&!requestCount,"retired observation accepted its old queued original as a new cycle");
  at(nowTick+1000);g_sgRetrySleepTimeout=true;const auto fresh=nowFile;originalEntry(fresh);handle506(1,fresh);
  check(generation==gen+1&&g_sgTask.generation==generation&&sgSleepTimeoutOriginalIntent()==fresh,"original retirement fence blocked or reused a truly newer sleep");
 }
 passed("public-settled-retired-old506-refused-new-cycle-still-admitted");
}


// SleepTimeout consumes the existing public classification; no fresh grace,
// user proof, power generation, game task or action budget is created here.
static ULONGLONG consumerOverdueResume(ULONGLONG elapsed=245000){
 receiptFresh();const auto original=receiptAdmit(false,0);
 at(original.tick+elapsed);originalEntry(original.fileTime100ns);
 resumeAutomatic();resumeInteractive();drainActualWake();handle506(1,original.fileTime100ns);
 using Policy=ymcc::sleeptimeout::Window;
 const bool dispatchWindowOpen=elapsed<Policy::delayMs+Policy::dispatchGraceMs;
 check(sgResumeClassificationHeld(generation)&&classificationTimerDue&&g_sgSleepTimeoutWindow.waiting==dispatchWindowOpen,
       "setup lost original classification or armed a timeout outside the dispatch window");
 return original.fileTime100ns;
}
static void consumerDelayedManual443(){
 const auto original=consumerOverdueResume(443000),resumeTick=nowTick;
 const auto classificationDeadline=classificationTimerDue;
 sgSleepTimeoutTick();at(resumeTick+700);sgDispatchSameModeRetry();
 check(!requestCount,"overdue timeout erased existing classification and slept before delayed human507");
 check(sgResumeClassificationHeld(generation)&&classificationTimerDue==classificationDeadline&&!sgSleepRetryActive(),"timeout replaced original classification owner or deadline");
 at(resumeTick+900);g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;g_sgLastKernel507EventFileTime=nowFile;
 handle507Native(1,nowFile);drainActualWake();sgSleepTimeoutTick();sgDispatchSameModeRetry();
 check(!requestCount&&!timeoutTimerDue&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&!classificationTimerDue,"late manual wake did not retire both original consumers");
 check(g_sgAutomaticSleepBudget.requests()==0&&g_sgClosedSleepIntentFileTime.load()>=original,"waiting spent budget or manual closure lost original anchor");
 passed("consumer443s-timeout-waits-original-classification-delayed-manual507");
}
static void consumerClassificationExpiry(bool duplicates){
 const auto original=consumerOverdueResume(),resumeTick=nowTick,deadline=classificationTimerDue;
 const auto elapsed=sgNowFileTime()-original;sgSleepTimeoutTick();
 if(duplicates){
  for(unsigned i=0;i<10;++i){at(resumeTick+10+i);resumeAutomatic();resumeInteractive();sgSleepTimeoutTick();}
 }
 check(classificationTimerDue==deadline&&!timeoutTimerDue&&!sgSleepRetryActive()&&!requestCount,"overdue timeout duplicated/replaced original classification timer");
 at(deadline);sgResumeClassificationTick();drainActualWake();
 check(!classificationTimerDue&&timeoutTimerDue&&g_sgSleepTimeoutWindow.waiting&&sgSleepTimeoutOriginalIntent()==original,"classification completion lost overdue original continuation");
 const auto first=timeoutTimerDue;sgStopResumeClassificationWait("duplicate-finished-observation");
 check(timeoutTimerDue==first,"duplicate finish redelivered consumed continuation");
 at(timeoutTimerDue);sgSleepTimeoutTick();dispatch();
 check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1&&sgNowFileTime()-original>=elapsed,"unknown completion did not continue original overdue sender/budget");
 sgSleepTimeoutTick();sgDispatchSameModeRetry();check(requestCount==1,"continued overdue request duplicated");
 passed(duplicates?"consumer-classification-duplicates-preserve-first-window":"consumer-classification-unknown-continues-original-overdue-timeout");
}
static void consumerClassificationVeto(){
 for(const auto kind:{"manual","success","off","exit","generation","new-pbt"}){
  consumerOverdueResume();sgSleepTimeoutTick();const auto due=classificationTimerDue;
  if(std::string(kind)=="manual")g_sgLastPowerButtonWakeEventFileTime=nowFile;
  else if(std::string(kind)=="success")sgSleepTimeoutRecordSystemSuccess(nowFile);
  else if(std::string(kind)=="off")g_sgRetrySleepTimeout=false;
  else if(std::string(kind)=="exit")g_exitRequested=true;
  else if(std::string(kind)=="generation")++generation;
  else suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
  at(due);sgResumeClassificationTick();drainActualWake();sgSleepTimeoutTick();sgDispatchSameModeRetry();
  // A newly pending native notification is vetoed by the actual sender when
  // the existing500ms retry reaches its deadline; do not inspect it early.
  if(sgSleepRetryActive())dispatch();
  if(requestCount||timeoutTimerDue||sgSleepRetryActive()||g_sgSleepTimeoutWindow.active())std::cerr<<"CONSUMER_VETO_STATE "<<json{{"kind",kind},{"requests",requestCount},{"timeoutDue",timeoutTimerDue},{"retry",sgSleepRetryActive()},{"window",g_sgSleepTimeoutWindow.active()},{"classificationDue",classificationTimerDue},{"facts",facts}}.dump()<<"\n";
  check(!requestCount&&!timeoutTimerDue&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active(),"original veto resurrected deferred timeout continuation");
 }
 passed("consumer-classification-deferred-six-original-vetoes");
}
static void consumerNoClassification(){
 receiptFresh();const auto original=receiptAdmit(false,0);originalEntry(original.fileTime100ns);handle506(1,original.fileTime100ns);
 at(original.tick+240000);sgSleepTimeoutTick();
 check(sgSleepRetryActive()&&timerDue&&!classificationTimerDue,"without resume observation original240s sender gained a classification wait");
 dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"plain original240s was blocked by new consumer join");
 passed("consumer-no-resume-classification-keeps-original240s-send");
}
static void consumerRemainingBudget(){
 consumerOverdueResume();check(g_sgAutomaticSleepBudget.consume()&&g_sgAutomaticSleepBudget.consume(),"prior request slots missing");
 const auto due=classificationTimerDue;sgSleepTimeoutTick();at(due);sgResumeClassificationTick();drainActualWake();
 at(timeoutTimerDue);sgSleepTimeoutTick();requestAccepted=false;dispatch();drainActualWake();
 check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==3&&!sgSleepRetryActive(),"classification continuation refunded or exceeded existing cumulative budget");
 sgSleepTimeoutTick();sgDispatchSameModeRetry();check(requestCount==1,"last spent slot resumed retired timeout");
 passed("consumer-classification-continuation-keeps-last-third-slot-only");
}


static void consumerResumeAfterScheduled(bool manual){
 receiptFresh();const auto original=receiptAdmit(false,0);
 at(original.tick+245000);originalEntry(original.fileTime100ns);handle506(1,original.fileTime100ns);
 sgSleepTimeoutTick();const auto originalDue=timerDue;check(sgSleepRetryActive()&&originalDue&&!requestCount,"late resume setup did not schedule unissued timeout");
 at(nowTick+100);const auto resumeTick=nowTick;resumeAutomatic();resumeInteractive();drainActualWake();
 check(sgResumeClassificationHeld(generation)&&classificationTimerDue,"first resume after scheduled timeout lost original classification grace");
 const auto classifyDue=classificationTimerDue;at(originalDue);sgDispatchSameModeRetry();
 check(!requestCount&&sgSleepRetryActive()&&g_sgRetryDueTick==originalDue&&!timerDue,"pending classification failed to hold original unissued retry without polling/refund");
 if(manual){
  at(resumeTick+900);g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;g_sgLastKernel507EventFileTime=nowFile;handle507Native(1,nowFile);drainActualWake();sgDispatchSameModeRetry();
  if(requestCount||sgSleepRetryActive()||g_sgSleepTimeoutWindow.active()||classificationTimerDue)std::cerr<<"CONSUMER_SCHEDULED_MANUAL_STATE "<<json{{"requests",requestCount},{"retry",sgSleepRetryActive()},{"window",g_sgSleepTimeoutWindow.active()},{"classificationDue",classificationTimerDue},{"token",g_sgSleepTimeoutClassificationGeneration},{"facts",facts}}.dump()<<"\n";
  check(!requestCount&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&!classificationTimerDue,"late first resume manual wake reached Windows sleep");
 }else{
  at(classifyDue);sgResumeClassificationTick();drainActualWake();
  check(timerDue&&g_sgRetryDueTick==originalDue&&!classificationTimerDue,"classification completion lost/refunded already scheduled original retry");
  dispatch();check(requestCount==1&&g_sgAutomaticSleepBudget.requests()==1,"scheduled retry did not continue once after original classification");
 }
 passed(manual?"consumer-resume-after-scheduled-timeout-delayed-manual-veto":"consumer-resume-after-scheduled-timeout-unknown-continues-once");
}


static void consumerReturnTimerFailure(bool scheduled){
 if(scheduled){
  receiptFresh();const auto original=receiptAdmit(false,0);at(original.tick+245000);originalEntry(original.fileTime100ns);handle506(1,original.fileTime100ns);
  sgSleepTimeoutTick();const auto due=timerDue;at(nowTick+100);resumeAutomatic();resumeInteractive();drainActualWake();at(due);sgDispatchSameModeRetry();
  check(sgSleepRetryActive()&&!timerDue&&sgResumeClassificationHeld(generation),"timer-failure setup did not hold scheduled original");
 }else{consumerOverdueResume();sgSleepTimeoutTick();}
 const auto classifyDue=classificationTimerDue;timeoutConsumerFailTimer=scheduled?SG_RETRY_TIMER_ID:SG_SLEEP_TIMEOUT_TIMER_ID;
 at(classifyDue);sgResumeClassificationTick();drainActualWake();
 check(!timeoutConsumerFailTimer&&!requestCount&&!sgSleepRetryActive()&&!timerDue&&!timeoutTimerDue&&!g_sgSleepTimeoutWindow.active(),"failed continuation timer stranded active retry or granted action");
 sgSleepTimeoutTick();sgDispatchSameModeRetry();check(!requestCount,"failed continuation replayed original sender");
 passed(scheduled?"consumer-scheduled-retry-return-timer-failure-retires":"consumer-overdue-window-return-timer-failure-retires");
}
