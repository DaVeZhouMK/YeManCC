// Shared joined replay of the three original field archives; AMD has additional veto controls.
static json* amdAgeProbe=nullptr;
static void amdRecordAge(const char* stage){
 ULONGLONG age=0;
 const auto origin=g_sgLastPowerButtonSleepIntentFileTime.load();
 const auto entry=sgConfirmedUnexpectedRetryEntry(origin,sgNowFileTime(),GetTickCount64());
 const bool admitted=sgExternalDeviceWakeIntentAge(age);
 amdAgeProbe->push_back({{"stage",stage},{"tick",nowTick},{"admitted",admitted},{"ageMs",age},
   {"retryEntry",entry ? json(*entry) : json(nullptr)},{"marker",g_sgInternalSleepRequest.dispatchFileTime},
   {"kernelEntry",g_sgLastKernel506EventFileTime.load()},{"kernelExit",g_sgLastKernel507EventFileTime.load()},
   {"suspend",g_sleepPowerDispatch.latestSleepBoundary().fileTime100ns}});
}
enum class AmdVeto { None, New506, New507, Suspend, Button };
static AmdVeto amdVeto=AmdVeto::None;
static unsigned amdVetoInjections=0;
static void amdApplyVeto(){
 if(amdVeto==AmdVeto::None||requestCount!=1)return;
 ++amdVetoInjections;
 switch(amdVeto){
 case AmdVeto::New506:
  joinKernelXml=timeoutXml(506,3,nowFile-10000);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  break;
 case AmdVeto::New507:
  joinKernelXml=timeoutXml(507,5,nowFile-10000);
  sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  break;
 case AmdVeto::Suspend:joinInjectSuspendOnDispatch=true;break;
 case AmdVeto::Button:joinInjectManualOnDispatch=true;break;
 default:break;
 }
}
static void advanceArchive(ULONGLONG until){
  unsigned steps=0;
  for(;;){
   ULONGLONG due=0;
   for(const auto candidate:{timerDue,classificationTimerDue})
    if(candidate&&candidate<until&&(!due||candidate<due))due=candidate;
   if(!due)break;
   check(++steps<20,"archive trace fixture timer made no progress");
   at((std::max)(nowTick,due));
   if(classificationTimerDue==due){sgResumeClassificationTick();drainActualWake();}
   if(timerDue==due){if(amdAgeProbe)amdRecordAge("before-timer");dispatch();}
  }
  at(until);
}
static void replayArchivedWakeOrder(const char* label,const char* raw,unsigned eventCount,AmdVeto veto=AmdVeto::None,
                                    bool entryFailureEnabled=true,bool firstExitOnly=false,bool missingSecondEntry=false){
 const auto archived=json::parse(raw);
 baseCycle(false,true,false);g_sgRetrySleepTimeout=false;g_sgRetryEntryFailure=entryFailureEnabled;
 joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
 json edges=json::array(),entriesClaimedByMockRequest=json::array();unsigned observed=0;
 json ageTrace=json::array();amdAgeProbe=&ageTrace;amdVeto=veto;amdVetoInjections=0;
 struct ResetProbe { ~ResetProbe(){amdAgeProbe=nullptr;fixtureSleepFactHook=nullptr;} } resetProbe;
 fixtureSleepFactHook=[](const char* kind){
  if(std::string_view(kind)=="internal-sleep-request-armed")amdRecordAge("after-marker");
  if(std::string_view(kind)=="sleep-request-dispatch"){
   amdRecordAge("dispatch-journal");amdApplyVeto();
  }
 };
 ULONGLONG cutoff=0;
 unsigned omittedEntries=0;
 for(const auto& event:archived.at("events")){
  if(missingSecondEntry&&event.value("id",0)==506&&event.value("eventAtMs",0)==4060000){++omittedEntries;continue;}
  const auto tick=event.at("atMs").get<ULONGLONG>();
  if(firstExitOnly&&!edges.empty()&&edges.back().value("event",0)==507){cutoff=tick;break;}
  ++observed;
  check(tick>=nowTick,"archive trace time order changed");advanceArchive(tick);
  const auto kind=event.at("kind").get<std::string>();
  if(kind=="broadcast"){
   const int code=event.at("code");
   if(code==4){handleSuspendAdmission();g_sgPauseWorkCompletedGeneration=generation;}
   else if(code==18)resumeAutomatic();
   else if(code==7)resumeInteractive();
   else check(false,"unexpected archive broadcast");
   drainActualWake();
   edges.push_back({{"at",tick},{"code",code},{"hold",classificationTimerDue},{"retry",timerDue},{"requests",requestCount}});
  }else if(kind=="kernel"){
   const int id=event.at("id"),reason=event.at("reason");
   const auto factStart=facts.size();
   const auto stamp=epoch+event.at("eventAtMs").get<ULONGLONG>()*10000ULL;
   joinKernelXml=timeoutXml(id,reason,stamp);
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
   const auto markerBeforeDelivery=g_sgInternalSleepRequest.dispatchFileTime;
   if(id==506)handle506(reason,stamp);
   else if(id==507)handle507Native(reason,stamp);
   else check(false,"unexpected archive Kernel event");
   drainActualWake();
   json decisions=json::array();
   for(auto i=factStart;i<facts.size();++i){
    const auto& [key,value]=facts[i];
    if(id==506&&key=="internal-sleep-506"&&value.value("requestMarkerMatched",false)){
     check(markerBeforeDelivery!=0,"matched archive 506 lost its mock dispatch marker");
     entriesClaimedByMockRequest.push_back({{"eventAtMs",event.at("eventAtMs")},{"deliveredAtMs",tick},
      {"reason",reason},{"mockDispatchFileTime100ns",markerBeforeDelivery},{"kind",value.at("requestKind")}});
    }
    if(key=="s0-wake-message"||key=="s0-wake-classified"||key=="s0-wake-ignored"||
       key=="external-device-wake-suppressed"||key=="sleep-retry-scheduled"||key=="internal-sleep-506")
     decisions.push_back({key,value});
   }
   edges.push_back({{"at",tick},{"eventAt",event.at("eventAtMs")},{"event",id},{"reason",reason},
    {"hold",classificationTimerDue},{"retry",timerDue},{"requests",requestCount},{"newDecisions",decisions}});
  }else if(kind=="device")sgNoteExternalDeviceNodeChange();
  else if(kind=="acdc")sgNoteExternalDeviceAcDcChange();
  else check(false,"unexpected archive input kind");
 }
 check(!firstExitOnly||cutoff>nowTick,"isolated archive replay lost its next-row cutoff");
 advanceArchive(firstExitOnly?cutoff:nowTick+10000);
 const unsigned expected=archived.at("expectedWakeCycles");
 if(veto!=AmdVeto::None){
  bool canceled=false;
  for(const auto& [key,value]:facts)
   if(key=="sleep-retry-request"&&value.value("automaticRequests",0U)==2U)
    canceled=!value.value("accepted",true)&&value.value("requestError",0U)==ERROR_CANCELLED;
  std::cout<<"ARCHIVED_AMD_VETO "<<static_cast<int>(veto)<<" events="<<observed<<" injections="<<amdVetoInjections
   <<" calls="<<requestCount<<" budget="<<g_sgAutomaticSleepBudget.requests()<<" canceled="<<canceled<<"\n";
  check(observed==50&&amdVetoInjections==1&&requestCount==1&&canceled&&g_sgAutomaticSleepBudget.requests()==2,
       "AMD prior-cycle witness ignored a superseding event");
  return;
 }
 if(!entryFailureEnabled){
  std::cout<<"ARCHIVED_ENTRY_FAILURE_OFF "<<label<<" events="<<observed<<" calls="<<requestCount
   <<" budget="<<g_sgAutomaticSleepBudget.requests()<<"\n";
  check(observed==eventCount&&requestCount==expected&&expected==0&&g_sgAutomaticSleepBudget.requests()==0&&entriesClaimedByMockRequest.empty(),
       "short Intel wakes consumed the unexpected-wake budget with independent entry repair disabled");
  std::cout<<"ARCHIVED_WAKE "<<json({{"selector",label},{"events",observed},{"requests",requestCount},
      {"historicalExpected",expected},{"independentEntryFailureEnabled",false},{"realSleep",false}}).dump()<<"\n";
  return;
 }
 json dispatchFacts=json::array(),callsByKind=json::object();
 unsigned correlatedCalls=0,pendingCalls=0;
 bool haveRoute=false;
 for(const auto& [key,value]:facts){
  if(key=="sleep-request-route-result"){
   check(!haveRoute,"archive sender route duplicated without a retry result");
   haveRoute=true;
   for(const auto& attempt:value.at("attempts"))if(!attempt.at("apiCall").is_null())++pendingCalls;
  }else if(key=="sleep-retry-request"){
   check(haveRoute,"archive retry result missing sender receipt");
   const auto retryKind=value.at("kind").get<std::string>();
   callsByKind[retryKind]=callsByKind.value(retryKind,0U)+pendingCalls;
   correlatedCalls+=pendingCalls;pendingCalls=0;haveRoute=false;
  }
  if(key.rfind("sleep-retry",0)==0||key.rfind("sleep-request",0)==0||key=="internal-sleep-request-armed"||
     key=="user-initiated-sleep"||key=="internal-sleep-506")dispatchFacts.push_back({key,value});
 }
 check(!haveRoute&&correlatedCalls==requestCount,"archive sender receipts do not reconcile with counted API terminal");
 if(missingSecondEntry){
  std::cout<<"ARCHIVED_AMD_MISSING_SECOND_506 "<<json({{"events",observed},{"omittedEntries",omittedEntries},
      {"callsByKind",callsByKind},{"requests",requestCount},{"budget",g_sgAutomaticSleepBudget.requests()},
      {"entriesClaimedByMockRequest",entriesClaimedByMockRequest},{"realSleep",false}}).dump()<<"\n";
  check(observed==eventCount&&omittedEntries==1&&requestCount==1&&callsByKind.value("unexpected-wake",0U)==1&&
        g_sgAutomaticSleepBudget.requests()==1&&entriesClaimedByMockRequest.empty(),
        "AMD missing original second 506 must not grant a second Windows call");
  return;
 }
 if(firstExitOnly){
  check(!edges.empty(),"isolated Intel replay lost the first exit edge");
  const auto& firstExit=edges.back();
  constexpr auto original506=epoch+74000ULL*10000ULL;
  constexpr auto original507=epoch+81000ULL*10000ULL;
  unsigned wakeMessages=0;bool shortEntry=false;
  for(const auto& [key,value]:facts){
   if(key!="s0-wake-message")continue;
   ++wakeMessages;
   shortEntry=value.value("reason",-1)==5&&value.value("entryFailure",false)&&
    value.value("attemptFileTime100ns",0ULL)==original506&&value.value("eventFileTime100ns",0ULL)==original507;
  }
  std::cout<<"ARCHIVED_FIRST_EXIT "<<json({{"selector",label},{"events",observed},{"cutoffBeforeNextRowMs",cutoff},
   {"firstExit",firstExit},{"requests",requestCount},{"callsByKind",callsByKind},
   {"entriesClaimedByMockRequest",entriesClaimedByMockRequest},{"realSleep",false}}).dump(-1,' ',true)<<"\n";
  check(observed==eventCount&&firstExit.value("requests",1U)==0&&wakeMessages==1&&shortEntry&&
        cutoff==87488&&entriesClaimedByMockRequest.empty()&&!requestCount&&
        !fixtureDisplayCalls&&callsByKind.empty()&&!g_sgAutomaticSleepBudget.requests()&&
        firstExit.value("retry",0ULL)==84500&&!timerDue,
        "Intel first reason-5 exit must classify but retire without a late power action");
  return;
 }
 const bool intel=std::string_view(label)=="archived-intel-usb4-order";
 std::cout<<(intel?"ARCHIVED_INTEL_COMBINED ":"ARCHIVED_WAKE ")<<json({{"selector",label},{"events",observed},{"requests",requestCount},{"historicalExpected",expected},{"recoveries",resumeCount},
   {"ageTrace",ageTrace},{"holdsAndEdges",edges},{"dispatchFacts",dispatchFacts},{"callsByKind",callsByKind},
   {"entriesClaimedByMockRequest",entriesClaimedByMockRequest},{"independentEntryFailureEnabled",entryFailureEnabled},
   {"independentTimeoutEnabled",false},{"realSleep",false}}).dump(-1,' ',true)<<"\n";
 if(intel){
  std::vector<std::pair<ULONGLONG,ULONGLONG>> shortEntries;
  for(const auto& [key,value]:facts)
   if(key=="s0-wake-message"&&value.value("reason",-1)==5&&value.value("entryFailure",false))
    shortEntries.emplace_back(value.value("attemptFileTime100ns",0ULL),value.value("eventFileTime100ns",0ULL));
  const auto stamp=[](ULONGLONG ms){return epoch+ms*10000ULL;};
  const std::vector<std::pair<ULONGLONG,ULONGLONG>> expectedShortEntries{
    {stamp(74000),stamp(81000)},{stamp(89000),stamp(95000)},{stamp(102000),stamp(109000)}};
  check(observed==eventCount&&expected==0&&!requestCount&&!fixtureDisplayCalls&&callsByKind.empty()&&
        shortEntries==expectedShortEntries&&entriesClaimedByMockRequest.empty()&&!g_sgAutomaticSleepBudget.requests(),
        "Intel combined replay must classify all three old exits without claiming an internal entry");
  return;
 }
 check(observed==eventCount&&requestCount==expected,"joined field replay differs from original expected requests");
}
static void joinArchivedAmdOrder(){
 replayArchivedWakeOrder("archived-amd-usb4-order",originalFieldArchive0,50);
 replayArchivedWakeOrder("archived-amd-usb4-order",originalFieldArchive0,49,AmdVeto::None,true,false,true);
 for(const auto veto:{AmdVeto::New506,AmdVeto::New507,AmdVeto::Suspend,AmdVeto::Button})
  replayArchivedWakeOrder("archived-amd-usb4-order",originalFieldArchive0,50,veto);
 passed("archived-amd-usb4-delivery-order-through-actual-coordinator");
}
static void joinArchivedIntelOrder(){
 // The historical 120-second-only contract and the combined current-policy run are different tests.
 // Preserve the historical zero-call check in the disabled arm. Later rows may become feedback
 // for mocked calls in the enabled arm, so it is not an old-build field reconstruction.
 replayArchivedWakeOrder("archived-intel-usb4-order",originalFieldArchive3,21,AmdVeto::None,false);
 replayArchivedWakeOrder("archived-intel-usb4-order",originalFieldArchive3,7,AmdVeto::None,true,true);
 replayArchivedWakeOrder("archived-intel-usb4-order",originalFieldArchive3,21);
 passed("archived-intel-usb4-delivery-order-through-actual-coordinator");
}
static void joinArchivedButtonOrder(){
 replayArchivedWakeOrder("archived-amd-button-order",originalFieldArchive1,24);
 passed("archived-amd-button-delivery-order-through-actual-coordinator");
}
static void replayArchivedG3E(bool forwardedBeforeExit){
 const char* label="archived-g3e-delayed-entry";
 const auto archived=json::parse(originalFieldArchive2);
 const auto original=std::stoull(archived.at("entryFileTime").get<std::string>());
 const auto normalized=epoch+10000*10000ULL;
 const auto convert=[&](const json& value){
  const auto stamp=std::stoull(value.get<std::string>());
  check(stamp>=original,"G3E nonmonotonic relative to archived entry");
  return normalized+(stamp-original);
 };
 baseCycle(false,true,false);g_sgRetrySleepTimeout=false;
 joinInjectSuspendOnDispatch=joinInjectManualOnDispatch=false;
 // Same SHA-pinned ZIP, sleep-facts.log:107 wakeAdmission.boundaryFileTime.
 // This is the historical Steam preparation boundary, NOT a captured native
 // receipt. Only the comparison arm projects it onto a native callback.
 const auto nativeAt=convert(json("134373136883002272"));
 const auto initialPosts=joinKernelS0Posts;
 std::uint64_t pendingSequence=0;
 if(forwardedBeforeExit){
  const auto firstDelivery=convert(archived.at("events").at(0).at("observedFileTime"));
  check(normalized<nativeAt&&nativeAt<firstDelivery,"G3E corroborating boundary order changed");
  advanceArchive((nativeAt-epoch)/10000ULL);nowFile=nativeAt;
  check(suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr)==ERROR_SUCCESS,
        "G3E projected native callback refused");
  const auto boundary=g_sleepPowerDispatch.latestSleepBoundary();
  check(boundary&&boundary.fileTime100ns==nativeAt&&g_sleepPowerDispatch.pendingSuspend(),"G3E projected native witness did not queue");
  pendingSequence=boundary.sequence;
 }
 json edges=json::array();unsigned observed=0;ULONGLONG wake=0;
 for(const auto& event:archived.at("events")){
  ++observed;
  const auto observedAt=convert(event.at("observedFileTime"));
  const auto tick=(observedAt-epoch)/10000ULL;
  check(tick>=nowTick&&observedAt>=nowFile,"G3E archive observation order changed");
  const auto kind=event.at("kind").get<std::string>();
  advanceArchive(tick);nowFile=observedAt;
  const int id=event.value("id",0),reason=event.value("reason",-1);
  if(kind=="suspend"){
   if(pendingSequence){
    const auto receipt=g_sleepPowerDispatch.forwarded(pendingSequence,PBT_APMSUSPEND,nowTick);
    check(receipt&&receipt.fileTime100ns==nativeAt,"G3E forwarded receipt lost its native timestamp");
    handleSuspendAdmission(PBT_APMSUSPEND,&receipt);g_sleepPowerDispatch.complete(receipt,nowTick);
   }else handleSuspendAdmission(); // Archive records UI observation, not native receipt time.
   g_sgPauseWorkCompletedGeneration=generation;
  }else if(kind=="resume-auto")resumeAutomatic();
  else if(kind=="resume-interactive")resumeInteractive();
  else if(kind=="kernel-callback"){
   check(id==506||id==507,"unexpected G3E callback");
   const auto stamp=convert(event.at("eventFileTime"));
   joinKernelXml=timeoutXml(id,reason,stamp);
   if(id==507){
    wake=stamp;
    // The archive contains literal rendered EventData values, not a full XML event.
    std::string data;
    for(const auto& [key,value]:archived.at("originalRaw507").items())
     data+="<Data Name=\""+key+"\">"+value.get<std::string>()+"</Data>";
    joinKernelXml.insert(joinKernelXml.find("</EventData>"),data);
   }
   sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(0xb01));
  }else if(kind=="kernel-gui"){
   const auto stamp=convert(event.at("eventFileTime"));
   if(id==506)handle506(reason,stamp);
   else if(id==507)handle507Native(reason,stamp);
   else check(false,"unexpected G3E window event");
  }else check(false,"unexpected G3E archive row");
  drainActualWake();
  edges.push_back({{"kind",kind},{"id",id},{"at",observedAt},
   {"origin",g_sgLastPowerButtonSleepIntentFileTime.load()},{"raw506",g_sgLastKernel506EventFileTime.load()},
   {"raw507",g_sgLastKernel507EventFileTime.load()},{"hold",classificationTimerDue},{"retry",timerDue}});
 }
 const auto boundary=g_sleepPowerDispatch.latestSleepBoundary();
 ULONGLONG age=0;const auto admitted=sgExternalDeviceWakeIntentAge(age);
 advanceArchive(nowTick+10000);
 const auto expected=archived.at("expectedWakeCyclesAfterFix").get<unsigned>();
 json wakeFacts=json::array();bool receiptVeto=false;
 for(const auto& [key,value]:facts){
  if(key=="s0-wake-ignored"||key=="non-user-wake-observed"||key=="sleep-retry-request")wakeFacts.push_back({key,value});
  if(key=="s0-wake-ignored"&&value.value("reason",std::string{})=="newer-or-unknown-native-sleep-ingress"&&
     value.value("sleepReceiptFileTime100ns",0ULL)==boundary.fileTime100ns&&
     value.value("sleepReceiptSequence",0ULL)==boundary.sequence&&
     value.value("sleepReceiptSource",std::string{})=="window")receiptVeto=true;
 }
 std::cout<<(forwardedBeforeExit?"ARCHIVED_G3E_RECEIPT_CONTROL ":"ARCHIVED_WAKE ")<<json({{"selector",label},{"events",observed},{"requests",requestCount},
  {"historicalExpected",expected},{"recoveries",resumeCount},{"realSleep",false},
  {"ageAdmitted",admitted},{"ageMs",age},{"expectedOriginalAgeMs",(wake-normalized)/10000ULL},
  {"holdsAndEdges",edges},{"wakeFacts",wakeFacts},{"suspendReceiptTime",boundary.fileTime100ns},
  {"suspendTimeBasis",forwardedBeforeExit?"archive-steam-boundary-projected-as-native-ingress":"archived-ui-observation-only"},
  {"kernelWakePosts",joinKernelS0Posts-initialPosts}}).dump(-1,' ',true)<<"\n";
 check(forwardedBeforeExit ? boundary.fileTime100ns<wake&&!receiptVeto : boundary.fileTime100ns>wake&&receiptVeto,
       "G3E did not preserve the original wake versus exact suspend receipt order");
 check(observed==7&&admitted&&age==(wake-normalized)/10000ULL&&requestCount==(forwardedBeforeExit?expected:0U)&&resumeCount==0,
       "G3E delayed 506 failed original age/request contract");
}
static void joinArchivedG3E(){
 replayArchivedG3E(true);
 replayArchivedG3E(false);
 passed("archived-g3e-delayed-entry-through-actual-coordinator");
}
