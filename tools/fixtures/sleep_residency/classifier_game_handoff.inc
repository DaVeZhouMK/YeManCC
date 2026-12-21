// Receives the actual classifier fixture queue receipt as build-time constants.
// The process, public Ready and timing inputs are fixture ports, not field claims.
static int fixtureClassifierRelay(){
__CLASSIFIER_RECEIPT_FIELDS__
 const SgWorkItem original=[&]{SgWorkItem w{SgWork::WakeSuspend,generation};
  w.wakeSleepSequence=sleepSequence;w.wakeSuspendSerial=suspendSerial;
  w.wakeManualPauseFence=manualPauseFence;w.wakeOriginal107=original107;
#ifdef YMCC_WAKE_GAME_KERNEL_CUTOFF
  w.wakeGameQueuedFileTime=queuedGameFileTime;
#endif
  return w;
 }();
 constexpr ULONGLONG laterTick=queuedTick+26058046,attempt=laterTick+188,exitAt=attempt+797;
 const auto boundaryAt=[&](ULONGLONG t){return entryOriginal+(t-nativeBoundaryTick)*10000ULL;};
 json arms=json::array();
 for(const std::string mode:{"wake-after-later-pbt","public-denied-until-ready","successor-native-before-worker",
     "successor-native-after-capture","no-terminal-507","continuing-507","successor-journal-only",
     "display-506-without-native","late-old-original-506","early-ready-without-later-receipts","new-native-then-fresh-wake",
     "successor-journal-before-worker","successor-journal-mid-open","successor-journal-then-fresh-wake"}){
  reset();::generation=original.generation;g_sgTask.generation=original.generation;
  procs[100].threadTotal=108;
  constexpr ULONGLONG birth=134413186494645614ULL;procs[100].created=birth;
  owner={100,birth,original.generation,true,true};
  const auto markerPath=SG_SLEEP_LEASE_DIR+L"\\100.txt";
  const auto text="pid=100|created="+std::to_string(birth)+"|state=suspended|generation="+std::to_string(original.generation);
  assert(sgWriteFileAtomic(markerPath,text));
  const auto ingress=[&](ULONG kind,ULONGLONG when){
   const auto receipt=g_sleepPowerDispatch.window(kind,when,boundaryAt(when));
   assert(receipt);g_sleepPowerDispatch.complete(receipt,when);return receipt.sequence;
  };
  assert(ingress(PBT_APMSUSPEND,nativeBoundaryTick)==sleepSequence);
  g_sharedPowerSuspendSerial=suspendSerial;
  g_sgKernelCycles.record(506,{entryOriginal,original.generation,1});
  ingress(PBT_APMRESUMEAUTOMATIC,nativeBoundaryTick+1375);
  assert(ingress(PBT_APMRESUMESUSPEND,interactiveTick)==observedSequence);
  assert(original.wakeBoundaryMatches(g_sleepPowerDispatch.observedSleepBoundarySequence(),g_sharedPowerSuspendSerial));
  const bool before=mode=="successor-native-before-worker";
  const bool after=mode=="successor-native-after-capture"||mode=="new-native-then-fresh-wake";
  const bool journalBefore=mode=="successor-journal-before-worker";
  const bool journalMidOpen=mode=="successor-journal-mid-open";
  const bool journalFresh=mode=="successor-journal-then-fresh-wake";
  const bool journalAfter=mode=="successor-journal-only"||journalFresh;
  const auto nextJournal=[&]{g_sgKernelCycles.record(506,{boundaryAt(laterTick-1),original.generation,1});};
  if(before)ingress(PBT_APMSUSPEND,queuedTick+1);
  if(journalBefore)nextJournal();
  tick=journalBefore?laterTick:queuedTick+(before?1:0);
  sgRealWake("resume_suspend",original.generation,&original);
  const bool batchAdmitted=g_sgLastGameWakeGeneration==original.generation;
  if(batchAdmitted==(before||journalBefore)||!fixtureNtDispatches.empty()){
   std::cerr<<"wrong game admission "<<mode<<std::endl;return 71;
  }
  if(after)ingress(PBT_APMSUSPEND,laterTick-1);
  if(mode=="continuing-507")g_sgKernelCycles.record(507,{boundaryAt(laterTick-2),original.generation,20,0,true});
  if(journalAfter)nextJournal();
  if(mode=="display-506-without-native")g_sgKernelCycles.record(506,{boundaryAt(laterTick-1),original.generation,12});
  if(mode=="late-old-original-506")g_sgKernelCycles.record(506,{boundaryAt(nativeBoundaryTick+1),original.generation,1});
  assert((g_sgKernelCycles.latestControlSuspendEntryAt()>boundaryAt(queuedTick))==(journalBefore||journalAfter));
  const bool early=mode=="early-ready-without-later-receipts";
  if(!early){ingress(PBT_APMRESUMEAUTOMATIC,laterTick);ingress(PBT_APMRESUMESUSPEND,laterTick);}
  const bool denied=mode=="public-denied-until-ready";
  if(denied)fixturePublicGameWakeAllowed=false;
  if(journalMidOpen)onProcessOpen=[&](DWORD pid){if(pid==100)nextJournal();};
  at(early?queuedTick:attempt);
  onProcessOpen={};
  const auto beforeExitCalls=fixtureNtDispatches.size();
  const bool intact=owner.markerOwned&&sgReadFile(markerPath)==text&&procs[100].depth==1;
  if(before||after||denied||journalBefore||journalAfter||journalMidOpen){
   if(beforeExitCalls||!intact){std::cerr<<"revoked game delivery crossed successor "<<mode<<std::endl;return 72;}
  }
  else assert(beforeExitCalls&&!owner.markerOwned&&procs[100].depth==0&&!exists(100));
  if(journalBefore){
   // The original delivery is now rejected by sgRealWake before constructing a batch.
   assert(!batchAdmitted&&!g_sgWakeRecoveryPending&&g_powerLifecycle==PowerLifecycle::Ready&&
          fixturePublicGameWakeAllowed&&g_inputReady);
  }
  if(journalAfter||journalMidOpen){
   const auto& fact=lastFact("sleep-game-recovery-wake-superseded");
   assert(fact.at("stage")=="batch-dispatch" &&
       fact.at("wakeQueuedFileTime100ns")==queuedGameFileTime &&
       fact.at("laterQualified506FileTime100ns")==boundaryAt(laterTick-1));
   assert(g_powerLifecycle==PowerLifecycle::Ready&&fixturePublicGameWakeAllowed&&g_inputReady);
  }
  if(mode=="wake-after-later-pbt"||denied){
   g_sgKernelCycles.record(507,{boundaryAt(exitAt),original.generation,1,0,false,true});
   fixturePublicGameWakeAllowed=true;sgNotifyParkedWakeGameRecovery();at(exitAt);
   assert(!owner.markerOwned&&procs[100].depth==0);
  }
  if(mode=="new-native-then-fresh-wake"||journalFresh){
   if(journalFresh){
    sgRealWake("resume_suspend",original.generation,&original);at(attempt);
    assert(fixtureNtDispatches.empty()&&owner.markerOwned&&sgReadFile(markerPath)==text);
   }
   auto fresh=fixtureWakeDelivery(original.generation);
#ifdef YMCC_WAKE_GAME_KERNEL_CUTOFF
   fresh.wakeGameQueuedFileTime=boundaryAt(laterTick);
#endif
   assert((fresh.wakeSleepSequence>original.wakeSleepSequence)!=journalFresh);
   sgRealWake("resume_suspend",original.generation,&fresh);at(attempt);
   assert(!owner.markerOwned&&procs[100].depth==0&&!exists(100)&&!fixtureNtDispatches.empty());
  }
  assert(!inlineResumeCalls&&!fixtureOpenHandles);
  arms.push_back({{"arm",mode},{"admitted",batchAdmitted},{"callsBeforeTerminal507",beforeExitCalls},
      {"exactLeaseIntactBeforeTerminal507",intact},{"totalNtCalls",fixtureNtDispatches.size()}});
 }
 json queueRows=json::array();
#ifdef YMCC_WAKE_GAME_KERNEL_CUTOFF
 for(const bool retained:{false,true}){
  reset();::generation=original.generation;g_sgWorkQ.clear();g_sgRetainedWorkDelivery={};g_sgLastQueuedGameWake={};
  fixtureQueueTime=200;g_sgManualPauseSerial=1;
  sgQueueWork(SgWork::WakeSuspend,generation,0,nullptr,nullptr,false);
  assert(g_sgWorkQ.size()==1&&g_sgWorkQ.front().wakeGameQueuedFileTime==200);
  const auto old=g_sgWorkQ.front();
  if(retained){g_sgWorkQ.clear();assert(sgRetainWorkDeliveryLocked(old,false));}
  fixtureQueueTime=250;sgQueueWork(SgWork::WakeSuspend,generation,0,nullptr,nullptr,false);
  assert(g_sgWorkQ.size()==(retained?0:1)); // ordinary duplicates still coalesce
  g_sgKernelCycles.record(506,{300,generation,1});
  fixtureQueueTime=350;g_sgManualPauseSerial=2;
  sgQueueWork(SgWork::WakeSuspend,generation,0,nullptr,nullptr,false);
  assert(g_sgWorkQ.size()==(retained?1:2));
  auto fresh=g_sgWorkQ.back();
  // A later qualified 506 invalidates the first wake even within the same generation.
  assert(old.wakeManualPauseFence==1&&!old.gameWakeKernelCurrent(300));
  assert(fresh.wakeGameQueuedFileTime==350&&fresh.wakeGameKnownEntry==300&&fresh.wakeManualPauseFence==2);
  if(retained){g_sgWorkQ.clear();assert(sgRetainWorkDeliveryLocked(fresh,false));}
  SgWorkItem selected{};
  if(!retained)assert(sgTakeWorkDeliveryLocked(selected)&&selected.wakeGameQueuedFileTime==200&&!selected.gameWakeKernelCurrent(300));
  assert(sgTakeWorkDeliveryLocked(selected)&&selected.wakeGameQueuedFileTime==350&&selected.gameWakeKernelCurrent(300));
  assert(!sgTakeWorkDeliveryLocked(selected));
  // Redelivery after dequeue must still keep the first fence of this new boundary.
  fixtureQueueTime=400;g_sgManualPauseSerial=3;
  sgQueueWork(SgWork::WakeSuspend,generation,0,nullptr,nullptr,false);
  assert(sgTakeWorkDeliveryLocked(selected)&&selected.wakeManualPauseFence==fresh.wakeManualPauseFence);
  assert(!sgTakeWorkDeliveryLocked(selected));
  queueRows.push_back({{"retained",retained},{"ordinaryDuplicateCoalesced",true},{"successorSurvives",true}});
 }
#endif
 std::cout<<"WIN5_CLASSIFIER_GAME_RELAY "<<json({{"arms",arms},{"actualQueueControls",queueRows},{"producerQueueTerminalIsFixturePort",true},
     {"actualSgRealWake",true},{"actualGameLeaseBatch",true},{"realProcessResume",false}}).dump()<<std::endl;
 return 0;
}
