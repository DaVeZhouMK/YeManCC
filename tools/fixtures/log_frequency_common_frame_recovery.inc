#include <Xinput.h>
#include "input_capture_log_evidence.h"
#include "log_ai_index.h"
struct CommonFrameSample {
 std::string inputSource="xinput";bool live=true,readContextStable=true,specialXbox=false;
 unsigned long long readTopologyGeneration=7,readPowerGeneration=1,readAttemptSequence=1,readStartedTick=100,readCompletedTick=100,readMsiSourceRevision=0,readMsiModeGeneration=0,physicalReaderSequence=0;
 unsigned primarySlot=0,connectedMask=1,physicalReaderPid=0,physicalReaderPacket=0,physicalReaderActualSlot=0;
 unsigned long long commonHidReportSequence=0,commonHidObservedTick=0;
 unsigned long long neptuneRevision=0,neptuneRawGeneration=0,neptuneTick=0;
 struct {bool observed=false;unsigned sequence=0;} neptuneMotion;
 bool commonHidIndependentTriggers=false,commonHidCompleteBasic=false,commonHidIsolationSharedRead=false;
 unsigned commonHidCombinedTriggerRaw=0,commonHidNativeStickMask=0;
 ymcc::commonhid::CombinedTriggerFallback commonHidCombinedTriggerFallback;
 XINPUT_GAMEPAD pad{};
 XINPUT_GAMEPAD physicalReaderRawPad{};
};
static const CommonFrameSample* t_commonFrameSource=nullptr;
static unsigned long long g_commonFrameEvidenceRows=0,g_commonFrameEvidenceFailures=0;
static std::mutex g_hidHidePhysicalIdentityMx;
static struct {bool resolved=false;} g_hidHidePhysicalIdentity;
static unsigned fixtureIdentityCalls=0;
static json hidHideIdentityJson(const decltype(g_hidHidePhysicalIdentity)&){++fixtureIdentityCalls;return {{"fixture",true}};}
static struct {int family=0;std::string product="fixture-board";} g_machineIdentity;
static const char* ymccFamilyName(int){return "gpd";}
static std::atomic<unsigned long long> g_xinputTopologyEpoch{7};
static ULONGLONG fixtureTick=1000;
static ULONGLONG commonFrameFixtureTick(){return fixtureTick;}
#define GetTickCount64 commonFrameFixtureTick
@@PRODUCER@@
#undef GetTickCount64
static json readDetailRows(const fspath::path& root){
 std::ifstream input(root/L"native-detail.log");json rows=json::array();std::string line;while(std::getline(input,line))if(!line.empty())rows.push_back(json::parse(line));return rows;
}
int wmain(int argc,wchar_t** argv){try{
 if(argc!=2)return 3;const fspath::path root(argv[1]);fspath::create_directories(root);g_testRoot=root.wstring();(void)ymcc::sleepfactlog::writerIdentity();DWORD before=0,after=0;if(!GetProcessHandleCount(GetCurrentProcess(),&before))return 3;
 {
    const auto probe=[](bool enabled,bool transition,bool boundary,ULONGLONG stamp,long long expectedPerSecond,bool g_inputCaptureOwnerDispatchesBus){
        (void)g_inputCaptureOwnerDispatchesBus;
        const long long busWindowMs=1008;
        const unsigned long long g_inputCaptureBusTickCount=expectedPerSecond+6,busySkips=0,expectedPublishHz=125,readyPower=2;
        const unsigned evidenceRateFlags=0,previousRateFlags=1;
        const bool abnormal=false,excessiveRate=false;
        struct Window {bool transition,interruptionBoundary;const char* interruption;const char* previousInterruption;
            unsigned long long startReadyPower;};
        const Window window{transition,boundary,boundary?"power-context-changed":nullptr,nullptr,1};
        unsigned calls=0;
        auto clock=[&](){return stamp+calls++;};
        auto gate=[&](const char*){return enabled;};
        json captured=json::array();
        auto sink=[&](const char* event,json row){row["event"]=event;captured.push_back(std::move(row));};
#define GetTickCount64 clock
#define domainLogEnabled gate
#define appendNativeLifecycleLog sink
@@BUS_RATE@@
#undef appendNativeLifecycleLog
#undef domainLogEnabled
#undef GetTickCount64
        return std::make_pair(calls,captured);
    };
    for(bool owner:{false,true})for(long long reference:{120LL,240LL})for(bool enabled:{false,true})for(unsigned mode=0;mode<3;++mode)for(ULONGLONG tick:{0ULL,9007199254740993ULL}){
        const auto [calls,events]=probe(enabled,mode==1,mode==2,tick,reference,owner);
        bool ok=calls==unsigned(enabled||mode!=0) && events.size()==unsigned(enabled)+unsigned(mode!=0);
        for(const auto& row:events)ok=ok&&row.at("busRateTickV1")==tick&&row.at("windowMs")==1008&&
            row.value("lowTickThreshold",0LL)==reference-15&&row.value("busRefV1",0)==(owner?2:1);
        if(mode)ok=ok&&events.front().at("event")==(mode==1?"input-capture-bus-rate":"input-capture-bus-rate-boundary");
        if(enabled)ok=ok&&events.back().at("busRateSampleScope")==unsigned(mode==2?2:5);
        check(ok,("rate-clock-owner-"+std::to_string(owner)+"-gate-"+std::to_string(enabled)+"-reference-"+std::to_string(reference)+"-mode-"+std::to_string(mode)+"-tick-"+std::to_string(tick)).c_str());
    }
 }
 CommonFrameSample sample;t_commonFrameSource=&sample;
 const json frame={{"hostSubmission","frame-accepted"},{"frameProof",{{"hostReceipt",{{"epoch",1ULL},{"hostInstanceId","host"},{"runId","run"}}}}}};
 const auto initialFailures=g_commonFrameEvidenceFailures;ymcc::testing::allocationFault::failAfter(0);for(unsigned i=0;i<100000;++i)inputCaptureCommonFrameEvidence(frame,false);const auto offArm=ymcc::testing::allocationFault::countdown.load();ymcc::testing::allocationFault::failAfter(-1);
 check(offArm==0&&g_commonFrameEvidenceRows==0&&g_commonFrameEvidenceFailures==initialFailures&&!g_nativeLifecycleLog.is_open(),"virtual-detail-OFF100000-source-calls-stay-silent-and-allocation-free");
 g_domainLogEnabled[1]=true;inputCaptureCommonFrameEvidence(frame,false);flushNativeLifecycleLogs(false);auto rows=readRecoveryRows(root);
 check(rows.size()==1&&rows.back()["snapshotReason"]=="state-change"&&rows.back()["source"]["inputSource"]=="xinput","original-first-common-frame-evidence-is-resident");
 const auto writesBefore=g_nativeLifecycleFrameWrites;ymcc::testing::allocationFault::failAfter(0);for(unsigned i=0;i<100000;++i)inputCaptureCommonFrameEvidence(frame,i%2!=0);const auto hotArm=ymcc::testing::allocationFault::countdown.load();ymcc::testing::allocationFault::failAfter(-1);
 check(hotArm==0&&g_nativeLifecycleFrameWrites==writesBefore&&g_commonFrameEvidenceRows==1,"unchanged100000-frame-and-neutrality-offers-keep-original-quiet-hot-path");
 closeStreams();g_testRoot=(root/L"missing"/L"parent").wstring();++sample.readTopologyGeneration;const auto failBefore=count(Failure::eventOpen);inputCaptureCommonFrameEvidence(frame,false);
 check(count(Failure::eventOpen)==failBefore+1&&ymcc::logging::nativeLogFailureEvidence().eventFailurePending.load(),"actual-changed-frame-reaches-original-file-open-failure");
 g_testRoot=root.wstring();appendNativeLifecycleLog("session-clean-exit",{{"commonFrameRecovery",1}});const auto residentBefore=readRecoveryRows(root).size();inputCaptureCommonFrameEvidence(frame,false);flushNativeLifecycleLogs(false);rows=readRecoveryRows(root);
 bool recovered=rows.size()==residentBefore+1&&rows.back()["event"]=="input-host-frame-evidence"&&rows.back()["snapshotReason"]=="state-change";
#ifndef YMCC_COMMON_FRAME_OLD_ONLY
 recovered=recovered&&rows.back()["diagnosticRecoveryReoffer"]==true;
#endif
 check(recovered,"same-current-frame-reoffered-resident-after-original-successful-event-recovery");
#ifndef YMCC_COMMON_FRAME_OLD_ONLY
 const auto recoveryRows=g_commonFrameEvidenceRows;ymcc::testing::allocationFault::failAfter(0);for(unsigned i=0;i<100000;++i)inputCaptureCommonFrameEvidence(frame,false);const auto recoveredArm=ymcc::testing::allocationFault::countdown.load();ymcc::testing::allocationFault::failAfter(-1);
 check(recoveredArm==0&&g_commonFrameEvidenceRows==recoveryRows,"successful-recovery-is-offered-once-without-new-frame-allocations");
 bool quiet=false;
 fixtureTick=1999;inputCaptureCommonFrameEvidence(frame,true,&quiet);
 check(quiet,"unchanged-999ms-is-cadence-suppressed");
 check(g_commonFrameEvidenceRows==recoveryRows,"original-one-Hz-sampling-window-not-shortened");
 fixtureTick=2000;inputCaptureCommonFrameEvidence(frame,true,&quiet);
 check(!quiet,"periodic-1000ms-not-suppressed");
 flushNativeLifecycleLogs(false);auto detailed=readDetailRows(root);
 check(detailed.size()==1&&detailed.back()["snapshotReason"]=="periodic"&&detailed.back()["diagnosticRecoveryReoffer"]==false&&detailed.back()["semanticNeutral"]==true&&readRecoveryRows(root).size()==rows.size(),"original-periodic-neutrality-sample-remains-detailed");
 ++sample.readPowerGeneration;++g_powerGeneration;quiet=true;inputCaptureCommonFrameEvidence(frame,false,&quiet);
 check(!quiet,"transition-not-cadence-suppressed");rows=readRecoveryRows(root);
 check(rows.back()["snapshotReason"]=="state-change"&&rows.back()["diagnosticRecoveryReoffer"]==false&&rows.back()["source"]["powerGeneration"]==2,"real-source-generation-transition-keeps-original-meaning");
 ++sample.readTopologyGeneration;timestampAllocationFault=true;const auto preparationBefore=count(Failure::preparationException);inputCaptureCommonFrameEvidence(frame,false);timestampAllocationFault=false;
 check(count(Failure::preparationException)==preparationBefore+1&&ymcc::logging::nativeLogFailureEvidence().residentRecordPreparationFailurePending.load(),"generic-Native-record-preparation-failure-is-actual-and-separate");
 appendNativeLifecycleLog("session-clean-exit",{{"commonFrameRecovery",2}});const auto prepRows=readRecoveryRows(root).size();inputCaptureCommonFrameEvidence(frame,false);rows=readRecoveryRows(root);
 check(rows.size()==prepRows+1&&rows.back()["diagnosticRecoveryReoffer"]==true,"same-source-also-reoffered-after-original-Native-preparation-recovery");
 closeStreams();g_testRoot=(root/L"missing"/L"parent").wstring();appendNativeLifecycleLog("session-clean-exit",{{"commonFrameFailure",3}});g_testRoot=root.wstring();appendNativeLifecycleLog("session-clean-exit",{{"commonFrameRecovery",3}});
 g_domainLogEnabled[1]=false;quiet=true;inputCaptureCommonFrameEvidence(frame,false,&quiet);
 check(!quiet,"gate-off-not-cadence-suppressed");const auto offRows=g_commonFrameEvidenceRows;ymcc::testing::allocationFault::failAfter(0);for(unsigned i=0;i<100000;++i)inputCaptureCommonFrameEvidence(frame,false);const auto offEpochArm=ymcc::testing::allocationFault::countdown.load();ymcc::testing::allocationFault::failAfter(-1);
 check(offEpochArm==0&&g_commonFrameEvidenceRows==offRows,"log-recovery-does-not-bypass-virtual-detail-OFF-gate");
 g_domainLogEnabled[1]=true;const auto reenabled=readRecoveryRows(root).size();inputCaptureCommonFrameEvidence(frame,false);rows=readRecoveryRows(root);
 check(rows.size()==reenabled+1&&rows.back()["diagnosticRecoveryReoffer"]==true,"original-virtual-gate-ON-can-offer-current-state-after-confirmed-recovery");
 const auto errors=g_commonFrameEvidenceFailures;const json malformed={{"frameProof",false}};inputCaptureCommonFrameEvidence(malformed,false);inputCaptureCommonFrameEvidence(json::array(),false);
 check(g_commonFrameEvidenceFailures==errors+2&&readRecoveryRows(root).size()==rows.size(),"malformed-original-frame-is-counted-without-claiming-a-file-failure");
 // Present fields of the wrong type must not silently become "missing".
 for(const auto* name:{"epoch","hostInstanceId","runId","hostSubmission"}){
    auto invalid=frame;
    if(std::string_view(name)=="hostSubmission")invalid[name]=false;
    else invalid["frameProof"]["hostReceipt"][name]=nullptr;
    inputCaptureCommonFrameEvidence(invalid,false);
 }
 check(g_commonFrameEvidenceFailures==errors+6&&readRecoveryRows(root).size()==rows.size(),"malformed-host-fields-stay-failures-without-false-transitions");
 sample.inputSource="msi-dinput";sample.readMsiSourceRevision=8;sample.readMsiModeGeneration=9;inputCaptureCommonFrameEvidence(frame,false);rows=readRecoveryRows(root);
 check(rows.back()["source"]["msiProducerReadProofVersion"]==1&&rows.back()["source"]["producerSourceRevision"]==8&&rows.back()["source"]["producerModeGeneration"]==9,"original-MSI-source-proof-fields-retained");
 sample.physicalReaderPid=37;sample.physicalReaderSequence=123;sample.physicalReaderRawPad.wButtons=19;++sample.readTopologyGeneration;inputCaptureCommonFrameEvidence(frame,false);rows=readRecoveryRows(root);
 check(rows.back()["source"]["physicalReader"]["pid"]==37&&rows.back()["source"]["physicalReader"]["rawPad"]["buttons"]==19&&rows.back()["physicalIdentitySampleBindingProven"]==false&&rows.back()["steamConsumptionProven"]==false,"original-physical-reader-payload-and-unproven-consumption-boundaries-retained");
 t_commonFrameSource=nullptr;inputCaptureCommonFrameEvidence(frame,false);rows=readRecoveryRows(root);
 check(rows.back()["source"]["snapshotKnown"]==false&&rows.back()["snapshotReason"]=="state-change","original-missing-source-transition-remains-visible");
 CommonFrameSample idle;idle.inputSource="none";idle.live=false;idle.connectedMask=0;t_commonFrameSource=&idle;
 const json disabled={{"hostSubmission","publication-suppressed"},{"publicationReason","virtual-target-disabled"},{"hostActive",false}};
 const auto beforeIdle=rows.size();fixtureTick=3000;inputCaptureCommonFrameEvidence(disabled,false);rows=readRecoveryRows(root);
 check(rows.size()==beforeIdle+1&&rows.back()["snapshotReason"]=="state-change","first-confirmed-disabled-no-source-observation-is-resident");
 fixtureTick=3999;const auto idleRows=g_commonFrameEvidenceRows;const auto idleErrors=g_commonFrameEvidenceFailures;
 ymcc::testing::allocationFault::failAfter(0);for(unsigned i=0;i<50000;++i){++idle.readTopologyGeneration;inputCaptureCommonFrameEvidence(disabled,false);}const auto idleArm=ymcc::testing::allocationFault::countdown.load();ymcc::testing::allocationFault::failAfter(-1);
 check(idleArm==0&&g_commonFrameEvidenceRows==idleRows&&g_commonFrameEvidenceFailures==idleErrors,"50000-none-topology-advances-within-window-do-not-allocate-or-write");
 const auto oldDetail=readDetailRows(root).size();fixtureTick=4000;inputCaptureCommonFrameEvidence(disabled,false);flushNativeLifecycleLogs(false);detailed=readDetailRows(root);
 check(readRecoveryRows(root).size()==rows.size()&&detailed.size()==oldDetail+1&&detailed.back()["snapshotReason"]=="periodic"&&detailed.back()["source"]["inactiveTopologySample"]==true&&detailed.back()["source"]["topologyGeneration"]==idle.readTopologyGeneration,"due-sample-of-current-inactive-topology-uses-detail-file");
 check(!detailed.back().contains("inactiveFrameDefaultsV1") && detailed.back().at("source").at("hardwarePacketAgeKnown")==false,"topology-sample-retains-inline-proof-flags");
 fixtureTick+=1000;inputCaptureCommonFrameEvidence(disabled,false);flushNativeLifecycleLogs(false);detailed=readDetailRows(root);
 const auto& compactIdle=detailed.back();
 check(compactIdle.at("inactiveFrameDefaultsV1")==1 && compactIdle.at("frameCopiesV1")==1 &&
       compactIdle.at("source").at("readAttemptSequence")==idle.readAttemptSequence &&
       compactIdle.at("steamConsumptionProven")==false && !compactIdle.contains("physicalIdentitySampleBindingProven") &&
       !compactIdle.at("source").contains("hardwarePacketAgeKnown") && !compactIdle.at("source").contains("steamConsumptionProven"),
       "stable-disabled-same-row-negative-defaults-only");
 {
  json full=compactIdle;
  full.erase("inactiveFrameDefaultsV1");
  full["physicalIdentitySampleBindingProven"]=false;
  full["source"]["hardwarePacketAgeKnown"]=false;
  full["source"]["steamConsumptionProven"]=false;
  for(unsigned bits=1;bits<=3;++bits){
   auto input=full;
   input.erase("frameCopiesV1");
   const auto tick=input.at("source").at("readStartedTick").get<unsigned long long>();
   input["source"]["readCompletedTick"]=tick+(bits==2?1:0);
   if(bits&2)input["frameProof"]={{"sampleSequence",42},{"hostReceipt",{{"sampleSequence",42}}}};
   auto primary=input;
   primary["frameCopiesV1"]=bits;
   if(bits&1)primary["source"].erase("readCompletedTick");
   if(bits&2)primary["frameProof"]["hostReceipt"].erase("sampleSequence");
   const auto& expected=bits==1?compactIdle:primary;
   bool clean=true,finished=false;
   unsigned failuresSeen=0;
   for(int fail=0;fail<64;++fail){
    auto trial=input;
    ymcc::testing::allocationFault::failAfter(fail);
    bool escaped=false;
    try{ymcc::logging::compactCommonFrameCopies(trial);}catch(...){escaped=true;}
    const bool fired=ymcc::testing::allocationFault::countdown.load()<0;
    ymcc::testing::allocationFault::failAfter(-1);
    if(escaped)clean=false;
    if(!fired){finished=trial==expected;break;}
    ++failuresSeen;
    // A second optional marker can fail after the first is complete.
    if(trial!=input && !(bits==1 && trial==primary))clean=false;
   }
   check(clean&&finished&&failuresSeen>0,("frame-copy-allocation-fallback-mask-"+std::to_string(bits)).c_str());
  }
  bool reached=false,atomic=true;
  int injected=0;
  for(int fail=0;fail<64;++fail){
   auto trial=full;
   ymcc::testing::allocationFault::failAfter(fail);
   bool escaped=false;
   try{ymcc::logging::compactInactiveFrameDefaults(trial);}catch(...){escaped=true;}
   const bool fired=ymcc::testing::allocationFault::countdown.load()<0;
   ymcc::testing::allocationFault::failAfter(-1);
   if(escaped)atomic=false;
   if(!fired){reached=trial==compactIdle;break;}
   ++injected;
   if(trial!=full)atomic=false;
  }
  check(reached&&atomic&&injected>0,"optional-inactive-frame-allocation-failure-preserves-complete-inline-row");
  for(const auto* field:{"hardwarePacketAgeKnown","steamConsumptionProven","live","inactiveTopologySample"}){
   auto trial=full;trial["source"][field]=true;
   const auto original=trial;
   ymcc::testing::allocationFault::failAfter(0);
   ymcc::logging::compactInactiveFrameDefaults(trial);
   const auto arm=ymcc::testing::allocationFault::countdown.load();
   ymcc::testing::allocationFault::failAfter(-1);
   check(arm==0&&trial==original,"inactive-frame-conflicting-source-stays-inline-without-allocation");
  }
 }
 const auto expectResident=[&](const json& observation,const char* name){const auto count=readRecoveryRows(root).size();inputCaptureCommonFrameEvidence(observation,false);const auto result=readRecoveryRows(root);check(result.size()==count+1&&result.back()["snapshotReason"]=="state-change"&&!result.back()["source"].contains("inactiveTopologySample"),name);};
 --idle.readTopologyGeneration;expectResident(disabled,"topology-regression-retains-resident-evidence");
 ++idle.readTopologyGeneration;++idle.readPowerGeneration;expectResident(disabled,"power-generation-change-is-resident-without-waiting");
 ++idle.readTopologyGeneration;idle.readContextStable=false;expectResident(disabled,"unstable-read-is-resident-without-waiting");
 idle.readContextStable=true;idle.live=true;idle.inputSource="xinput";idle.connectedMask=1;expectResident(disabled,"source-admission-transition-remains-resident");
 ++idle.readTopologyGeneration;expectResident(disabled,"live-physical-source-topology-change-remains-resident");
 idle.live=false;idle.inputSource="none";idle.connectedMask=0;
 auto active=disabled;active["hostActive"]=true;inputCaptureCommonFrameEvidence(active,false);++idle.readTopologyGeneration;expectResident(active,"active-host-in-disabled-setting-is-not-downgraded");
 auto other=disabled;other["publicationReason"]="unknown";inputCaptureCommonFrameEvidence(other,false);++idle.readTopologyGeneration;expectResident(other,"other-suppression-reasons-are-not-downgraded");
 inputCaptureCommonFrameEvidence(disabled,false);closeStreams();g_testRoot=(root/L"missing"/L"parent").wstring();appendNativeLifecycleLog("session-clean-exit",{{"commonFrameFailure",4}});g_testRoot=root.wstring();appendNativeLifecycleLog("session-clean-exit",{{"commonFrameRecovery",4}});
 const auto preReplay=readRecoveryRows(root).size();++idle.readTopologyGeneration;inputCaptureCommonFrameEvidence(disabled,false);rows=readRecoveryRows(root);
 check(rows.size()==preReplay+1&&rows.back()["diagnosticRecoveryReoffer"]==true&&rows.back()["snapshotReason"]=="state-change"&&!rows.back()["source"].contains("inactiveTopologySample"),"resident-recovery-reoffers-even-when-only-topology-version-advanced");
 auto held=disabled;held["publicationReason"]="backend-fault-hold";
 expectResident(held,"same-outcome-with-a-different-publication-cause-is-resident");
 rows=readRecoveryRows(root);
 check(rows.back()["publicationReason"]=="backend-fault-hold"&&rows.back()["hostActive"]==false&&rows.back()["steamConsumptionProven"]==false,"publication-cause-and-explicit-inactive-stay-local-to-this-observation");
 held["hostActive"]=true;expectResident(held,"changed-reported-host-active-flag-is-resident");
 auto malformedPublication=held;malformedPublication["publicationReason"]="unrecognized";malformedPublication["hostActive"]=1;
 expectResident(malformedPublication,"unrecognized-publication-context-breaks-known-context");
 rows=readRecoveryRows(root);
 check(rows.back()["publicationReason"].is_null()&&rows.back()["hostActive"].is_null(),"unrecognized-reason-and-nonboolean-host-state-are-unknown");
 expectResident(held,"known-publication-context-returns-as-an-edge");
 rows=readRecoveryRows(root);const auto beforeHeldRows=g_commonFrameEvidenceRows;
 ymcc::testing::allocationFault::failAfter(0);for(unsigned i=0;i<50000;++i)inputCaptureCommonFrameEvidence(held,false);const auto heldArm=ymcc::testing::allocationFault::countdown.load();ymcc::testing::allocationFault::failAfter(-1);
 check(heldArm==0&&g_commonFrameEvidenceRows==beforeHeldRows&&readRecoveryRows(root).size()==rows.size(),"stable-publication-context-skips-allocation-and-log-writes-before-window");
 const auto beforeHeldDetail=readDetailRows(root).size();fixtureTick+=1000;
 inputCaptureCommonFrameEvidence(held,false);flushNativeLifecycleLogs(false);detailed=readDetailRows(root);
 check(readRecoveryRows(root).size()==rows.size()&&detailed.size()==beforeHeldDetail+1&&detailed.back()["publicationReason"]=="backend-fault-hold"&&detailed.back()["hostActive"]==true,"stable-publication-context-keeps-the-original-detailed-sample-window");
 const auto completeGuide=ymcc::logexport::aiReadingGuide();const auto& guide=completeGuide["commonFrameLogRecovery"];
 check(guide["field"]=="diagnosticRecoveryReoffer"&&guide["oldRowRestored"]==false&&guide["sourceTransitionOrDeviceRecoveryProven"]==false,"actual-guide-distinguishes-log-reoffer-from-source-or-device-recovery");
 const auto& periodicScope=guide.at("periodicScope");
 const auto marker=periodicScope.at("markerField").get<std::string>();
 const auto isCompact=[&](const json& row){
  const auto& source=row.at("source");
  return row.at("snapshotReason")=="periodic"&&row.at("formatVersion")==2&&row.at(marker)==periodicScope.at("markerValue")&&
      !row.contains("transitionScope")&&!source.contains("identityBindingScope")&&!source.contains("freshnessScope");
 };
 check(isCompact(detailed.back())&&detailed.back().at("source").at("snapshotKnown")==true,"periodic-frame-scopes-are-in-guide-and-source-facts-stay-inline");
 check(!rows.back().contains(marker)&&rows.back().at("transitionScope")==periodicScope.at("transitionScope")&&
     rows.back().at("source").at("identityBindingScope")==periodicScope.at("sourceIdentityBindingScope")&&
     rows.back().at("source").at("freshnessScope")==periodicScope.at("sourceFreshnessScope").at("other"),"resident-scope-stays-inline-and-matches-guide");
 idle.inputSource="msi-dinput";idle.live=true;idle.readMsiSourceRevision=7;idle.readMsiModeGeneration=8;
 expectResident(held,"MSI-read-source-change-stays-resident");
 rows=readRecoveryRows(root);
 check(rows.back().at("source").at("freshnessScope")==periodicScope.at("sourceFreshnessScope").at("msi-dinput"),"MSI-resident-freshness-convention-remains-exact");
 fixtureTick+=1000;inputCaptureCommonFrameEvidence(held,false);flushNativeLifecycleLogs(false);detailed=readDetailRows(root);
 check(isCompact(detailed.back())&&detailed.back().at("source").at("producerSourceRevision")==7&&detailed.back().at("source").at("producerModeGeneration")==8,"MSI-periodic-keeps-producer-binding");
 check(!detailed.back().at("source").contains("neptuneReadV1")&&!detailed.back().at("source").contains("neptuneReadOmissionV1"),"MSI-has-no-deck-read");
 idle.inputSource="neptune-hid";idle.neptuneRevision=22;idle.neptuneRawGeneration=5;
 idle.neptuneMotion.observed=true;idle.neptuneTick=100;idle.connectedMask=0;
 expectResident(held,"deck-source-change-resident");
 rows=readRecoveryRows(root);
 check(rows.back().at("source").at("neptuneReadV1")==json::array({5,100,22,0}),"deck-read-preserves-zero-sequence");
 const auto deckRows=g_commonFrameEvidenceRows;
 idle.neptuneMotion.sequence=42;idle.neptuneTick=101;
 inputCaptureCommonFrameEvidence(held,false);
 check(g_commonFrameEvidenceRows==deckRows,"deck-sequence-alone-does-not-emit");
 fixtureTick+=1000;inputCaptureCommonFrameEvidence(held,false);flushNativeLifecycleLogs(false);detailed=readDetailRows(root);
 check(isCompact(detailed.back())&&detailed.back().at("source").at("neptuneReadV1")==json::array({5,101,22,42}),"deck-periodic-current-read");
 check(!detailed.back().at("source").contains("neptuneReadOmissionV1"),"deck-read-never-also-omitted");
 check(!detailed.back().at("source").contains("neptuneUnobservedTailV1"),"deck-current-no-unobserved-tail");
 idle.neptuneMotion.observed=false;
 inputCaptureCommonFrameEvidence(held,false);
 check(g_commonFrameEvidenceRows==deckRows+1,"deck-omission-alone-does-not-emit");
 fixtureTick+=1000;inputCaptureCommonFrameEvidence(held,false);flushNativeLifecycleLogs(false);detailed=readDetailRows(root);
 check(!detailed.back().at("source").contains("neptuneReadV1")&&detailed.back().at("source").value("neptuneReadOmissionV1","")=="motion-unobserved","deck-unobserved-omits-read");
 check(detailed.back().at("source").value("neptuneUnobservedTailV1",json(nullptr))==json::array({5,22,42,101}),"deck-unobserved-tail-on-existing-frame");
 idle.neptuneMotion.sequence=0;
 fixtureTick+=1000;inputCaptureCommonFrameEvidence(held,false);flushNativeLifecycleLogs(false);detailed=readDetailRows(root);
 check(detailed.back().at("source").value("neptuneUnobservedTailV1",json(nullptr))==json::array({5,22,0,101}),"deck-unobserved-tail-zero-sequence");
 const auto omission=[&](const char* reason){
     fixtureTick+=1000;inputCaptureCommonFrameEvidence(held,false);flushNativeLifecycleLogs(false);
     const auto currentRows=readDetailRows(root);
     const auto& src=currentRows.back().at("source");
     return !src.contains("neptuneReadV1")&&src.value("neptuneReadOmissionV1","")==reason&&!src.contains("neptuneUnobservedTailV1");
 };
 idle.neptuneTick=0;check(omission("motion-unobserved"),"deck-unobserved-no-tick");
 idle.neptuneTick=fixtureTick+1001;check(omission("motion-unobserved"),"deck-unobserved-future-tick");
 idle.neptuneTick=101;
 idle.neptuneRevision=0;check(omission("no-revision"),"deck-missing-revision-before-unobserved");
 idle.neptuneRevision=22;idle.neptuneMotion.observed=true;idle.neptuneTick=0;
 check(omission("no-tick"),"deck-missing-tick");
 idle.neptuneTick=fixtureTick+1001;check(omission("after-observation"),"deck-future-tick");
 idle.neptuneTick=101;
 {
    ymcc::logging::CaptureDrainEvidence g_inputCaptureDrainEvidence;
    const auto probe=[&](bool deckMotionRoute,std::uint64_t statusAdmission){
        const auto& hostFrame=held;
        const bool publishedSemanticNeutral=false;
        json gyroStatus=json::object();
        if(statusAdmission){
@@QUIET_PRIOR@@
            g_inputCaptureDrainEvidence.noteDetailDecision(statusAdmission,true,false);
        }
@@QUIET_CALL@@
        return gyroStatus;
    };
    const auto countBefore=g_commonFrameEvidenceRows;
    check(probe(true,1).empty(),"no-quiet-before-first-Deck-status");
    probe(true,0);
    check(probe(true,2).at("priorDeckFrameQuietV1")==1 && g_commonFrameEvidenceRows==countBefore,
          "same-Deck-iteration-throttled-exact-carry-no-extra-frame");
    fixtureTick+=1000;
    check(probe(true,3).at("priorDeckFrameQuietV1")==2 && g_commonFrameEvidenceRows==countBefore+1,
          "Deck-throttle-prior-even-when-current-periodic");
    check(!probe(true,4).contains("priorDeckFrameQuietV1"),"Deck-periodic-no-stale-quiet");
    check(probe(false,5).at("priorDeckFrameQuietV1")==4 &&
          !probe(true,6).contains("priorDeckFrameQuietV1"),"exit-carries-quiet-non-Deck-cannot-seed");
 }
 t_commonFrameSource=nullptr;expectResident(held,"missing-source-remains-a-resident-change");
 fixtureTick+=1000;inputCaptureCommonFrameEvidence(held,false);flushNativeLifecycleLogs(false);detailed=readDetailRows(root);
 check(isCompact(detailed.back())&&detailed.back().at("source").at("snapshotKnown")==false&&!detailed.back().at("source").contains("inputSource"),"periodic-missing-source-stays-unknown-with-no-freshness-observation");
#endif
 closeStreams();GetProcessHandleCount(GetCurrentProcess(),&after);check(before==after,"all-owned-file-handles-returned-before-exit");unsigned failed=0;for(const auto& item:checks)failed+=!item["pass"].get<bool>();std::cout<<json{{"checks",checks},{"failures",failed},{"handlesBefore",before},{"handlesAfter",after},{"sourceFunctionExecuted",true},{"controlledClockLeaf",true},{"deviceOrSteamActions",0},{"identityQueryPortCalls",fixtureIdentityCalls}}.dump(2)<<'\n';return failed?2:0;
}catch(const std::exception& error){ymcc::testing::allocationFault::failAfter(-1);std::cerr<<error.what()<<'\n';return 3;}}
