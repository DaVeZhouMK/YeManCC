#ifndef YMCC_SCREEN_NATIVE_INPUT_CANDIDATE
#define YMCC_SCREEN_NATIVE_INPUT_CANDIDATE 1
#endif
// Explicit private cases layered over the original cold fixture. No copied cold
// algorithm; only existing IO leaves and observations are controlled below.
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <exception>
#include <future>
#include <mutex>
#include <stdexcept>
#include <string_view>
#include <thread>
#include <functional>
#include <string>
#include <vector>
#include "cold-repair-config.h"
static void startupPhysicalFallbackCases();
static std::string coldRepairBootIdentity;
static void coldRepairObserveGeneric(const char*);
static void coldRepairObservePsReopenTrace(const std::string&);
static bool coldRepairPsReopenApply(const std::string&,bool);
static unsigned long coldRepairHelperExit();
static std::function<bool(std::vector<std::string>&)> coldRepairVisibility;
static std::function<void()> coldRepairCliHook;
static std::string coldElitePrepareDetail;
static bool coldSetupRunning=false;
static unsigned long coldCliPathError=0;
static unsigned coldCliPathChecks=0;

#if COLD_REPAIR_EXPECT_EXCLUSIVE != 1
#error "Canonical cold fixture requires current imported exclusive cold-owner expectation"
#endif
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <string>
#include <vector>
#include <functional>
#include "virtual_target_return_record.h"
static void coldRepairObservePsReopenProgress(const char*,const nlohmann::json&);
namespace ymcc::targetReturn::pnpAbsence {struct Result;}
namespace ymcc::targetReturn::physicalPath {struct Result;}
namespace ymcc::targetReturn::process {struct Probe;}
static std::string coldBinding();
static std::wstring coldWriterPath();
static ymcc::targetReturn::pnpAbsence::Result coldAbsence(const std::vector<std::string>&);
static bool coldHidden(std::vector<std::string>&);
static ymcc::targetReturn::physicalPath::Result coldProof(const std::string&,const std::string&);
static ymcc::targetReturn::process::Probe coldProbe(const ymcc::targetReturn::ProcessIdentity&);
static bool coldCli(const std::wstring&,std::string*,DWORD*);
// Reuse the existing offline ends and real coordinator TU; never call its old suites.
static bool fixtureMatrixFse=false;
static ULONGLONG fixtureMatrixClock=1000;
#define wmain originalCoordinatorFixtureMain
#include "base.fixture.cpp"
#undef wmain
namespace cold131 {
namespace duty=ymcc::targetReturn;
namespace runtime=ymcc::inputHost::targetReturnRuntime;
namespace continuation=ymcc::inputHost::switchExecutionReturnRuntime;
static const duty::ProcessIdentity oldParent{710131,"132000000000000131"},oldHost{710132,"132000000000000132"};
static std::string path="HID\\VID_1234&PID_5678\\COLD131",root="USB\\VID_1234&PID_5678\\COLD131";
static duty::process::State nativeState=duty::process::State::Dead,hostState=duty::process::State::Dead;
static duty::pnpAbsence::State census=duty::pnpAbsence::State::Absent,pathCensus=duty::pnpAbsence::State::Absent;
static std::string matchedPsId;
static duty::physicalPath::State proofState=duty::physicalPath::State::Proven;
static duty::physicalPath::Reason proofReason=duty::physicalPath::Reason::RootMatched;
static CONFIGRET proofReturn=CR_SUCCESS;
static bool hiddenReadable=true,hiddenPresent=true;
static unsigned absenceCalls=0,pathCensusCalls=0,hiddenCalls=0,unhideCalls=0,proofCalls=0;
static std::function<void()> observationAction;
static json ports=json::array();
static void port(const char* name){ports.push_back({{"port",name},{"clock",startProtectionClock},{"deadline",g_inputHostSwitchRecoveryStartDeadline},{"request",g_inputHostSwitchRecoveryStartRequestId},{"power",currentPowerGeneration()}});}
static unsigned creates(){return static_cast<unsigned>(std::count(g_startEntrySeam.trace.begin(),g_startEntrySeam.trace.end(),"create-process"));}
static unsigned finals(std::uint64_t ticket){unsigned n=0;for(const auto& e:fixtureEvents)if(e.value("event","")=="input-host-switch-verification"&&e["detail"].value("stage","")=="final"&&e["detail"].value("requestId",0ULL)==ticket)++n;return n;}
static void reset(const std::string& name,bool off=false,unsigned protocol=1,bool pathDebt=true){
 if(g_inputHostProcess){cleanup();if(g_inputHostProcess){CloseHandle(g_inputHostProcess);g_inputHostProcess=nullptr;}}
 seed();cases.push_back({{"name","COLD131/"+name}});fixtureFullPipe=false;
 g_machineIdentity.family=YmccFamily::AsusRogAllyX;g_machineIdentity.manufacturer="ASUSTEK COMPUTER INC.";g_machineIdentity.product="ROG Ally X";
 g_msiDinput.enabled=false;g_msiDinputSourceValid=false;g_msiSteamDeckReleaseDebt.clear();g_psEndpointOwnership.clear();
 g_inputReady=true;g_powerLifecycle=PowerLifecycle::Ready;g_inputHostPowerAdmissionRevoked=false;g_inputCaptureStop=false;g_exitRequested=false;
 g_externalPriorityVirtualSuspended=false;g_shortcutRecordingActive=false;g_inputHostEpoch=0;g_inputHostRunId.clear();g_inputHostHostInstanceId.clear();
 g_physicalReleaseWindowNeutral=false;g_physicalReleaseWindowStage=0;g_physicalReleaseWindowTransition=0;
 {std::lock_guard<std::mutex> lock(g_msiNativeForegroundMx);g_msiNativeForegroundLease.active=false;g_msiNativeForegroundLease.restorePending=false;g_msiNativeForegroundLease.cycleProcess=nullptr;}
 {std::lock_guard<std::mutex> lock(g_inputHostLifecycleWorkMx);g_inputHostLifecycleWorkQueue.clear();g_inputHostLifecycleWorkRequested=false;}
 g_realStickTest.enabled=true;g_realStickTest.virtualTargetEnabled=!off;g_realStickTest.virtualTargetPersona=off?"disabled":"steamdeck";g_inputShortcutRuntime.clear();
 fixtureXinputSourceLive=true;g_xinputAdmittedMask=1;g_xinputPhysicalSourceMask=1;g_xinputConnectedMask=1;fixtureFrameFirstAck=true;
 nativeState=hostState=duty::process::State::Dead;census=pathCensus=duty::pnpAbsence::State::Absent;matchedPsId.clear();
 proofState=duty::physicalPath::State::Proven;proofReason=duty::physicalPath::Reason::RootMatched;proofReturn=CR_SUCCESS;
 hiddenReadable=true;hiddenPresent=pathDebt;absenceCalls=pathCensusCalls=hiddenCalls=unhideCalls=proofCalls=0;observationAction={};ports=json::array();
 duty::Origin owner;owner.transactionId="cold131-old";owner.parent=oldParent;owner.host=oldHost;owner.hostInstanceId="cold131-old-host";owner.runId="cold131-old-run";owner.epoch=131;owner.targetId=kInputHostTargetId;owner.persona="steamdeck";owner.physicalRoot=pathDebt?root:"";owner.cliWriterProtocol=protocol;
 auto session=duty::Session::open(fixtureTargetReturnRecordPath(),coldBinding());if(!session.ready()||!session.reserveTarget(session.record()->revision,owner,{true,true})||(pathDebt&&!session.reservePath(session.record()->revision,owner,path,{true,true,true})))throw std::runtime_error("actual private cold history seed failed");
 check(!runtime::state.session,"history seeded on disk before actual runtime open");
}
static bool hasOld(){const auto r=duty::load(fixtureTargetReturnRecordPath(),coldBinding());return r.record&&std::any_of(r.record->obligations.begin(),r.record->obligations.end(),[](const auto& g){return g.origin.transactionId=="cold131-old";});}
static void advance(std::uint64_t ms){startProtectionClock+=ms;fixturePowerClockOffset+=ms;}
static void maintenance(){std::lock_guard<InputHostMutex> lock(g_inputHostMx);inputHostSwitchExecutionReturnMaintenanceLocked();}
static void inspect(){std::lock_guard<InputHostMutex> lock(g_inputHostMx);inputHostSwitchVerificationMaintenanceLocked();}
static void pump(){fullPipeDrainQueuedLifecycle();}
static void resume(){advance(1000);maintenance();pump();}
static void retainFacts(){cases.back()["ports"]=ports;cases.back()["nativeEvents"]=fixtureEvents;cases.back()["state"]=state();cases.back()["oldDutyRetained"]=hasOld();}
static InputCaptureGamepadSnapshot publishRead(){
 auto read=fullPipeReadNow(1);
 const auto binding=inputCaptureBindStandardInput(&read);
 // The production publisher stamps the provider before Frame reads the snapshot.
 read.readBindingOrdinal=inputCaptureReadBindingOrdinal(binding);
 {
  std::lock_guard<std::mutex> lock(g_inputCaptureGamepadSnapshotMx);
  const auto previous=inputHostRecoveryHealthSource(&g_inputCaptureGamepadSnapshot,true);
  const auto current=inputHostRecoveryHealthSource(&read,true,&binding);
  read.readContinuityGeneration=ymcc::input::recoveryHealth::nextContinuity(previous,current,GetTickCount64());
  g_inputCaptureGamepadSnapshot=read;
 }
 return read;
}
static void sample(){
 auto read=publishRead();
 fullPipeSubmitSource(read,true,false);
}
// Replay a retained Host after the cold-start coordinator has settled the
// previous session. Only the bound persona and physical input leaves are modeled.
static void keptWakeSourceCases(){
 namespace wake=ymcc::inputHost::wakeExecutionRuntime;
 for(const std::string persona:{"elite","dualsense-edge","steamdeck"}){
  for(const bool win5:{true,false})for(const std::string mode:{"late-success","failure-limit","expired","foreign-run","multiple","unlocked"}){
   if(mode!="late-success" && mode!="failure-limit" && (win5 || persona!="elite"))continue;
   reset("startup-wake/"+persona+(win5?"/win5/":"/rog/")+mode);
   if(!inputHostStart())throw std::runtime_error("wake replay needs a live offline Host");
   const auto run=g_inputHostRunId;
   const auto epoch=g_inputHostEpoch;
   const auto host=g_inputHostProcess;
   if(win5){
    g_machineIdentity.family=YmccFamily::Gpd;
    g_machineIdentity.manufacturer="GPD";
    g_machineIdentity.product="G1618-05";
    g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
   }
   g_realStickTest.virtualTargetPersona=persona;
   g_inputHostBoundPersona=persona;
   g_hidHideVisibilityJournal.active=true;
   g_hidHideVisibilityJournal.transactionId=run;
   g_hidHideVisibilityJournal.physicalSources={g_hidHideVisibilityJournal.physical};
   g_xinputPhysicalSourceLocked=true;
   g_xinputPreTargetSlots=1;
   g_xinputPhysicalSourceMask=0;
   g_xinputConnectedMask=persona=="elite"?2:0;
   g_inputCaptureGamepadSnapshot={};
   const auto generation=currentPowerGeneration();
   g_wakeKeptTargetGeneration=0;
   g_wakeHotReplaceRetryAfterTick=0;
   wake::episode={};
   fixtureWakeHideResult=false;
   const auto priorHides=fixtureWakeHideCalls;
   auto dispatch=[](bool publish=false){
    const auto due=g_wakeHotReplaceRetryAfterTick.load(),now=GetTickCount64();
    if(due>now)advance(due-now+1);
    if(publish)(void)publishRead();
    inputHostConsumeWakeRescan();
    fullPipeConfirmInactiveDesktopMouse();
    FullPipeWakeIoScope io;
    fullPipeDrainQueuedLifecycle();
   };
   inputHostRequestWakeRescan(generation);
   const auto original=wake::episode;
   check(original.serial && !inputHostWakePhysicalHandshakeReady(),"no physical slot on the original wake");
   if(mode=="foreign-run" || mode=="multiple" || mode=="unlocked"){
    if(mode=="foreign-run")g_hidHideVisibilityJournal.transactionId="other-run";
    if(mode=="multiple")g_hidHideVisibilityJournal.physicalSources.push_back(g_hidHideVisibilityJournal.physical);
    if(mode=="unlocked")g_xinputPhysicalSourceLocked=false;
    dispatch();
    check(!wake::episode.physicalReturnWaits && wake::episode.keptHideFailures==1 &&
        fixtureWakeHideCalls==priorHides+1,"unmatched ownership or source count retains the ordinary refresh path");
    g_hidHideVisibilityJournal.transactionId=run;
    g_hidHideVisibilityJournal.physicalSources.resize(1);
    g_xinputPhysicalSourceLocked=true;
    fixtureWakeHideResult=true;
    retainFacts();
    g_inputHostBoundPersona=g_realStickTest.virtualTargetPersona="steamdeck";
    continue;
   }
   for(int attempt=0;attempt<3;++attempt)dispatch();
   cases.back()["hideCallsBeforeSource"]=fixtureWakeHideCalls-priorHides;
   cases.back()["waitsBeforeSource"]=wake::episode.physicalReturnWaits;
   check(wake::episode.physicalReturnWaits==3 && !wake::episode.keptHideFailures &&
       !wake::episode.completed && fixtureWakeHideCalls==priorHides && g_wakeRescanRequested,
       "a missing physical source cannot spend any of the three kept-hide attempts");
   if(mode!="expired"){
    g_xinputConnectedMask|=1;
    g_xinputPhysicalSourceMask=1;
    check(inputHostWakePhysicalHandshakeReady(),"physical slot returns on the same Host");
   }
   const auto onReturn=fixtureWakeHideCalls;
   if(mode=="expired"){
    advance(original.maxAgeMs+1);
    dispatch();
    check(wake::episode.completed && !g_wakeRescanRequested && !wake::episode.keptHideFailures &&
        fixtureWakeHideCalls==priorHides && g_wakeKeptTargetGeneration.load()!=generation,
        "missing source at the original deadline retires without a refresh or success");
   }else if(mode=="late-success"){
    fixtureWakeHideResult=true;
    dispatch(true);
    check(wake::episode.completed && !g_wakeRescanRequested && !wake::episode.keptHideFailures &&
        fixtureWakeHideCalls==onReturn+1 && g_wakeKeptTargetGeneration.load()==generation,
        "current physical read and a successful hide complete the same wake once");
   }else{
    for(int attempt=0;attempt<3;++attempt)dispatch();
    check(wake::episode.keptHideFailures==3 && wake::episode.completed && !g_wakeRescanRequested &&
        fixtureWakeHideCalls==onReturn+3 && g_wakeKeptTargetGeneration.load()!=generation,
        "three genuine failed refreshes after source return still retire the original wake");
   }
   check(original.serial==wake::episode.serial && original.armedAt==wake::episode.armedAt &&
       original.playerDeadline==wake::episode.playerDeadline && g_inputHostProcess==host &&
       g_inputHostRunId==run && g_inputHostEpoch==epoch && !wake::episode.recreateAttempts &&
       !wake::episode.startAttempts,"source wait preserves the original Host, deadlines and budgets");
   fixtureWakeHideResult=true;
   retainFacts();
   g_inputHostBoundPersona=g_realStickTest.virtualTargetPersona="steamdeck";
  }
 }
}
static void run(){
 keptWakeSourceCases();
 const auto baselineStartupState=g_startupInputState.load();
 for(const auto* persona:{"elite","dualsense-edge","steamdeck"}){
  reset(std::string("startup-no-source-record-admits-")+persona);
  g_startupInputState=ymcc::StartupInputState::Waiting;
  g_realStickTest.virtualTargetPersona=persona;
  fixtureXinputSourceLive=false;
  g_xinputAdmittedMask=g_xinputPhysicalSourceMask=g_xinputConnectedMask=0;
  inputHostTargetReturnQueueColdStartup();
  check(inputHostTargetReturnMayQueueColdStart(),"same-machine startup record permits the original owner to run before source discovery");
  check(!absenceCalls&&!hiddenCalls&&!unhideCalls&&creates()==0&&hasOld(),"BUS eligibility performs no PnP, visibility, unhide or Host work");
  g_inputHostVirtualIntentWriters=1;
  check(!inputHostTargetReturnMayQueueColdStart(),"concurrent configuration writer vetoes bootstrap");
  g_inputHostVirtualIntentWriters=0;
  g_startupInputState=ymcc::StartupInputState::Failed;
  check(!inputHostTargetReturnMayQueueColdStart(),"finished startup cannot create another cold period");
  retainFacts();
 }
 reset("startup-no-source-legacy-record-refuses",false,0);
 g_startupInputState=ymcc::StartupInputState::Waiting;
 g_realStickTest.virtualTargetPersona="elite";
 inputHostTargetReturnQueueColdStartup();
 check(!inputHostTargetReturnMayQueueColdStart()&&!absenceCalls&&!unhideCalls&&hasOld(),
       "records without writer provenance cannot bypass source discovery");
 retainFacts();
 g_startupInputState=baselineStartupState;
 for(const std::string mode:{"elite","dualsense-edge","steamdeck","elite-missing-id","still-present","same",
                             "cancel","expired","power","blocked","verifying","writer","replaced"}){
  reset("cold-fault-switch/"+mode);
  const std::string from=mode=="steamdeck"?"dualsense-edge":"steamdeck";
  const std::string to=mode=="same"?from:mode=="elite-missing-id"?"elite":
      mode=="elite"||mode=="steamdeck"?mode:"dualsense-edge";
  g_startupInputState=ymcc::StartupInputState::Failed;
  g_realStickTest.virtualTargetPersona=from;
  g_inputHostAttemptPersona.clear();
  census=duty::pnpAbsence::State::Present;
  check(!inputHostStart()&&continuation::state.pending,"old target present defers original cold Start");
  resume();resume();
  const auto old=g_virtualStartProtection.view(startProtectionClock);
  advance(old.verificationRemainingMs);inspect();inspect();
  check(g_inputHostFaultHoldsStart&&!g_inputHostProcess&&hasOld()&&creates()==0&&
      finals(old.requestId)==1&&continuation::state.coldPasses==3,"cold failure finishes once without a Host");
  check(!inputHostAttemptPersonaChanged(),"same failed persona cannot keep enqueueing policy work");
  const auto calls=absenceCalls;
  if(mode!="still-present")census=duty::pnpAbsence::State::Absent;
  const auto next=g_virtualStartProtection.admit(to,startProtectionClock);
  g_realStickTest.virtualTargetPersona=to;
  check(next.accepted&&next.requestId!=old.requestId,"new player period follows old final");
  const bool changed=mode!="same";
  check(inputHostAttemptPersonaChanged()==changed,"only a different persona is an explicit rearm");
  if(mode=="blocked")g_inputHostStartBlocked=true;
  check(inputHostTargetReturnMayQueueColdStart()==(changed&&mode!="blocked")&&absenceCalls==calls,
      "missing-source bootstrap respects explicit rearm and does no device work");
  check(inputHostQueueLifecycleWork("initial-target-admission"),"real queue binds the new player period");
  if(mode=="cancel")g_virtualStartProtection.cancel(startProtectionClock);
  if(mode=="power")++g_powerGeneration;
  if(mode=="writer")++g_inputHostVirtualIntentWriters;
  if(mode=="replaced")g_realStickTest.virtualTargetPersona=from;
  if(mode=="verifying")check(g_virtualStartProtection.beginVerification(next.requestId,"failure",startProtectionClock),
      "queued request began inspection before delayed work arrived");
  advance(mode=="expired"?30000:125);
  if(to=="elite"){
   // The two Elite requests differ only in the fake Host receipt. An old
   // fixture Stop must not leave a pending boundary scan on the second run.
   g_xinputPrimarySlot=0;g_xinputSemanticSlot=0;g_xinputPhysicalSourceLocked=true;
   g_xinputPhysicalSourceMask=g_xinputAdmittedMask=g_xinputConnectedMask=g_xinputPreTargetSlots=1;
   g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSourceReconfirmMask=0;g_xinputSlotReprobeMask=0;
   g_xinputSlotIdentityResolvedEpoch[0]=g_xinputSlotIdentityEpoch.load();
   g_xinputPreTargetBoundaryScanned=true;g_xinputBoundaryScanEpoch=g_xinputTopologyEpoch.load();
  }
  if(mode=="elite")coldElitePrepareDetail=";pnp-hid-ids="+W2U(fixtureEliteHid)+"[started];pnp-primary-root-ids="+W2U(fixtureEliteRoot)+"[started]";
  pump();
  if(mode=="writer")--g_inputHostVirtualIntentWriters;
  coldElitePrepareDetail.clear();
  cases.back()["startTrace"]=g_startEntrySeam.trace;
  if(mode=="elite-missing-id"){
   check(!hasOld()&&unhideCalls==1&&creates()==1&&!g_inputHostProcess&&g_inputHostFaultHoldsStart&&
       g_virtualStartProtection.view(startProtectionClock).candidateOutcome=="failure",
       "missing Elite PREPARE identity still refuses publication after valid cold return");
  }else if(mode=="still-present"){
   check(continuation::state.pending&&continuation::state.requestId==next.requestId&&
       continuation::state.coldPasses==1&&absenceCalls==calls+1,"new request owns one first observation");
   resume();resume();
   check(continuation::state.coldPasses==3&&absenceCalls==calls+3&&g_inputHostFaultHoldsStart&&
       !inputHostAttemptPersonaChanged()&&hasOld()&&!unhideCalls&&!creates(),"persistent obstruction stays bounded and re-latches hold");
  }else if(mode=="elite"||mode=="dualsense-edge"||mode=="steamdeck"){
   const auto view=g_virtualStartProtection.view(startProtectionClock);
   check(!g_inputHostFaultHoldsStart&&!hasOld()&&unhideCalls==1&&creates()==1&&g_inputHostPrepared&&
       g_inputHostNeutralized,"worker rechecks history and starts exactly once after confirmed return");
   check(view.requestId==next.requestId&&view.remainingMs==29875&&!view.fallbackAttempts&&
       finals(old.requestId)==1,"dispatch preserves deadline, fallback budget and old final");
  }else check(g_inputHostFaultHoldsStart&&hasOld()&&absenceCalls==calls&&!unhideCalls&&!creates(),
      "same or retired intent never clears hold or touches a device");
  retainFacts();
 }
 g_startupInputState=baselineStartupState;
 reset("ON-owned-hidden-return-before-new-Start");check(inputHostStart(),"real cold ON settles exact history before actual remaining Start");check(unhideCalls==1&&!hasOld()&&creates()==1,"one configuration-only unhide and one new Start after committed settlement");check(g_inputHostPrepared&&g_inputHostNeutralized,"real Start publishes prepared neutralized target through existing offline process/pipe ends");retainFacts();
 reset("ON-deferred-resume-original-budget-and-sole-final");hostState=duty::process::State::Unknown;const auto at=startProtectionClock;check(!inputHostStart()&&hasOld()&&creates()==0,"unknown old Host blocks target construction without consuming historical responsibility");const auto ticket=g_virtualStartProtection.view(startProtectionClock).requestId;check(continuation::state.cold&&continuation::state.pending,"actual continuation owns the deferred cold player intent");hostState=duty::process::State::Dead;resume();check(!hasOld()&&creates()==1&&g_inputHostPrepared,"actual same-ticket queued cold continuation resumes one normal Start");check(g_virtualStartProtection.view(startProtectionClock).remainingMs==30000-(startProtectionClock-at)&&g_virtualStartProtection.view(startProtectionClock).fallbackAttempts==0,"cold return retains original thirty-second budget with zero fallback");for(int n=0;n<kInputHostFreshNeutralFramesRequired+2;++n)sample();const auto ready=g_virtualStartProtection.view(startProtectionClock);check(ready.phase=="verifying"&&ready.candidateOutcome=="success","actual accepted current source supplies candidate after cold Start");advance(ready.verificationRemainingMs);sample();inspect();inspect();check(g_virtualStartProtection.view(startProtectionClock).phase=="success"&&finals(ticket)==1,"actual inspection publishes exactly one final for original cold ON request");retainFacts();
 reset("OFF-startup-pre-ready-queue",true);g_inputReady=false;inputHostTargetReturnQueueColdStartup();check(g_inputHostLifecycleWorkRequested&&hasOld()&&unhideCalls==0,"pre-ready bootstrap only loads history and queues actual startup-owned-return");pump();const auto offTicket=g_virtualStartProtection.view(startProtectionClock).requestId;check(continuation::state.pending&&continuation::state.cold&&creates()==0&&hasOld()&&unhideCalls==0,"actual OFF worker pauses cold execution until current environment permits it");g_inputReady=true;resume();check(!hasOld()&&creates()==0&&!continuation::state.pending,"actual OFF continuation settles exact history without creating a new target");auto offView=g_virtualStartProtection.view(startProtectionClock);check(offView.phase=="verifying"&&offView.candidateOutcome=="success","OFF cleanup only creates a candidate for common inspection");advance(offView.verificationRemainingMs);inspect();inspect();check(g_virtualStartProtection.view(startProtectionClock).phase=="success"&&finals(offTicket)==1,"OFF completes through one real common final");retainFacts();
 for(const std::string pause:{"focus","input-ready","power","recording","native-lease"}){
  reset("current-pause-"+pause);auto set=[&](bool on){if(pause=="focus")g_externalPriorityVirtualSuspended=on;else if(pause=="input-ready")g_inputReady=!on;else if(pause=="power")g_powerLifecycle=on?PowerLifecycle::Suspending:PowerLifecycle::Ready;else if(pause=="recording")g_shortcutRecordingActive=on;else g_msiNativeForegroundLease.active=on;};hostState=duty::process::State::Unknown;check(!inputHostStart()&&creates()==0&&hasOld(),"actual unproven old writer establishes original cold continuation before a current pause");const auto ticket=g_virtualStartProtection.view(startProtectionClock).requestId;hostState=duty::process::State::Dead;set(true);const auto passes=continuation::state.coldPasses;advance(3000);maintenance();pump();check(unhideCalls==0&&creates()==0&&continuation::state.coldPasses==passes,"known current pause does not consume cold observation quota or write configuration");set(false);maintenance();pump();check(creates()==1&&!hasOld()&&g_virtualStartProtection.view(startProtectionClock).requestId==ticket&&g_virtualStartProtection.view(startProtectionClock).remainingMs==27000,"resumed actual current environment uses only original remaining Start time");retainFacts();
 }
 reset("paused-at-original-thirty-second-cap");g_shortcutRecordingActive=true;check(!inputHostStart(),"cold execution waits during actual recording pause");const auto expiredTicket=g_virtualStartProtection.view(startProtectionClock).requestId;advance(30000);maintenance();g_shortcutRecordingActive=false;maintenance();pump();inspect();inspect();check(creates()==0&&unhideCalls==0&&hasOld()&&!continuation::state.pending&&g_virtualStartProtection.view(startProtectionClock).remainingMs==0,"pause at original deadline cannot renew lifetime or discharge old duty");check(finals(expiredTicket)==1,"expired original cold request has one common failure final");retainFacts();
 reset("cancel-queued-cold-return");hostState=duty::process::State::Unknown;check(!inputHostStart(),"unknown old writer defers cancel scenario");hostState=duty::process::State::Dead;advance(1000);maintenance();check(continuation::state.queued,"actual maintenance enqueues same cold request");check(g_virtualStartProtection.cancel(startProtectionClock),"caller cancellation retires the actual pending R3 intent");pump();maintenance();check(creates()==0&&unhideCalls==0&&hasOld()&&!continuation::state.pending&&g_virtualStartProtection.view(startProtectionClock).phase=="cancelled","late queued cold return cannot write or Start after cancellation");retainFacts();
 reset("legacy-protocol-blocks-new-Start",false,0);check(!inputHostStart()&&creates()==0&&unhideCalls==0&&hasOld(),"imported legacy-zero provenance blocks new Start without cleanup authority");resume();resume();check(creates()==0&&hasOld()&&g_inputHostFaultHoldsStart,"bounded actual observations preserve legacy duty and hold a new Start");retainFacts();
 for(const std::string change:{"expired","new-ticket","power","cancel"}){
  reset("OS-observation-retirement-"+change);census=duty::pnpAbsence::State::Present;check(!inputHostStart(),"first complete-present observation defers cold intent");resume();check(continuation::state.coldPasses==2,"actual second deferred observation reaches preterminal cold pass count");const auto oldTicket=g_virtualStartProtection.view(startProtectionClock).requestId;std::uint64_t newer=0;
  observationAction=[&]{if(change=="power")++g_powerGeneration;else if(change=="cancel")g_virtualStartProtection.cancel(startProtectionClock);else {advance(30000);if(change=="new-ticket")newer=g_virtualStartProtection.admit("steamdeck",startProtectionClock).requestId;}};
  resume();check(creates()==0&&unhideCalls==0&&hasOld()&&!continuation::state.pending&&!g_inputHostFaultHoldsStart,"retired OS observation cannot set failure hold or Start for old or newer intent");
  if(change=="new-ticket")check(newer&&newer!=oldTicket&&g_virtualStartProtection.view(startProtectionClock).requestId==newer&&g_virtualStartProtection.view(startProtectionClock).phase=="pending","old return preserves new ticket and its pending result ownership");retainFacts();
 }
 for(const std::string outcome:{"absent","present","unknown","other-ancestry-error"}){
  reset("missing-old-devnode-"+outcome);proofState=duty::physicalPath::State::Unknown;proofReason=outcome=="other-ancestry-error"?duty::physicalPath::Reason::ParentQueryFailed:duty::physicalPath::Reason::TargetLocateFailed;proofReturn=CR_NO_SUCH_DEVNODE;pathCensus=outcome=="present"?duty::pnpAbsence::State::Present:outcome=="unknown"?duty::pnpAbsence::State::Unknown:duty::pnpAbsence::State::Absent;
  const bool started=inputHostStart();if(outcome=="absent")check(started&&unhideCalls==1&&pathCensusCalls>0&&!hasOld(),"only exact missing-devnode plus complete exact-path/family absence permits configuration-only unhide");else check(!started&&unhideCalls==0&&hasOld()&&(outcome!="other-ancestry-error"||pathCensusCalls==0),"present unknown or other ancestry errors preserve exact old key without unhide");retainFacts();
 }
}
}
static std::string coldBinding(){return "windows-machine-guid:private-fixture-cold131";}
static std::wstring coldWriterPath(){return (fspath::path(fixtureTargetReturnRecordPath()).parent_path()/L"cli-writer.json").wstring();}
static ymcc::targetReturn::process::Probe coldProbe(const ymcc::targetReturn::ProcessIdentity& identity){using namespace cold131;port("PID-birth-model");duty::process::State value;if(duty::detail::sameProcess(identity,oldParent))value=nativeState;else if(duty::detail::sameProcess(identity,oldHost))value=hostState;else {++forbiddenIo;throw std::logic_error("unregistered-cold-writer-identity");}return {value,value==duty::process::State::Dead?duty::process::Reason::MatchingExited:duty::process::Reason::OpenFailed,ERROR_SUCCESS};}
static ymcc::targetReturn::pnpAbsence::Result coldAbsence(const std::vector<std::string>& known){using namespace cold131;++absenceCalls;port("complete-PnP-census-model");const bool exact=std::find(known.begin(),known.end(),path)!=known.end();if(exact)++pathCensusCalls;if(observationAction){auto action=std::move(observationAction);observationAction={};action();}duty::pnpAbsence::Result value;value.state=exact?pathCensus:census;value.reason=value.absent()?duty::pnpAbsence::Reason::CompleteAbsence:value.state==duty::pnpAbsence::State::Present?duty::pnpAbsence::Reason::ExactIdPresent:duty::pnpAbsence::Reason::EnumerationFailed;
 if(value.state==duty::pnpAbsence::State::Present && !matchedPsId.empty() && std::find(known.begin(),known.end(),matchedPsId)!=known.end())value.matchedHistoricalInstanceId=matchedPsId;
 return value;
}
static bool coldHidden(std::vector<std::string>& hidden){using namespace cold131;++hiddenCalls;port("complete-hidden-list-model");if(!hiddenReadable)return false;if(coldRepairVisibility)return coldRepairVisibility(hidden);hidden=hiddenPresent?std::vector<std::string>{path}:std::vector<std::string>{};return true;}
static ymcc::targetReturn::physicalPath::Result coldProof(const std::string& r,const std::string& target){using namespace cold131;++proofCalls;port("exact-ancestry-model");if(r!=root||target!=path){++forbiddenIo;throw std::logic_error("foreign-cold-physical-path");}return {proofState,proofReason,1,proofReturn};}
static bool coldCli(const std::wstring& arguments,std::string* output,DWORD* code){using namespace cold131;if(fixtureHealthInventoryRead&&arguments==L"--dev-all"){fixtureHealthInventoryRead=false;if(output)*output="offline-readonly-health-observation";if(code)*code=0;return true;}if(arguments!=L"--dev-unhide \""+U2W(path)+L"\""){++forbiddenIo;throw std::logic_error("unadmitted-cold-driver-command");}if(coldRepairCliHook)coldRepairCliHook();port("exact-configuration-unhide-model");++unhideCalls;hiddenPresent=false;if(code)*code=0;return true;}
// Validate the runner's already-created private root before any cold work.
// Refuse a mismatched root before entering the coordinator.
static bool preflightOriginalColdRuntime(const wchar_t* root){
 try{
  g_yemanccDataDir=root;g_appDataDir=root;
  (void)fixturePrivateSettingsMutexName();
  return true;
 }catch(const std::exception& error){
  std::cerr<<"original cold runtime refused: "<<error.what()<<"\n";
  return false;
 }
}
int originalColdFixtureEntry(int argc,wchar_t**argv){if(argc!=3||!preflightOriginalColdRuntime(argv[1]))return 2;try{cold131::run();startupPhysicalFallbackCases();const bool pass=failures.empty()&&forbiddenIo==0;json result={{"status",pass?"PASS":"FAIL"},{"caseCount",cases.size()},{"checks",checks},{"cases",cases},{"assertionTrace",assertionTrace},{"failures",failures},{"forbiddenIo",forbiddenIo},{"actualFullTranslationUnit",true},{"actualColdEnvironmentSessionAlgorithmContinuation",true},{"osDriverLeaves","explicit private file binding; registered PID/birth and complete census/hidden/ancestry/configuration models"},{"normalProductHostCliDevicesSteamRun",false},{"oldAllSuiteRun",false}};std::ofstream(fspath::path(argv[2]))<<result.dump(2)<<"\n";std::cout<<json{{"status",result["status"]},{"caseCount",cases.size()},{"checks",checks},{"failures",failures}}.dump()<<"\n";return pass?0:1;}catch(const std::exception& error){json result={{"status","INCOMPLETE"},{"exception",error.what()},{"checks",checks},{"failures",failures},{"events",fixtureEvents},{"ports",cold131::ports},{"state",state()}};if(argc==3)std::ofstream(fspath::path(argv[2]))<<result.dump(2)<<"\n";std::cerr<<error.what()<<"\n";return 3;}}

static void coldRepairWriteResult(const wchar_t*,const json&);
namespace coldRepair {
static std::string selectedCase;
static std::atomic<unsigned> work{0},maint{0},polls{0};
static std::atomic<int> terminal{-1};
static unsigned launches=0;static DWORD controlledExit=13;static bool exactInventory=true;
static std::mutex observedMx;static std::condition_variable observed;
static void need(bool value,const char* message){check(value,message);if(!value)throw std::runtime_error(message);}
template<class R>static bool rejected(const R& r){if constexpr(requires {r.preMutationRejected;})return r.preMutationRejected;else return false;}
template<class R>static unsigned resumes(const R& r){if constexpr(requires {r.preMutationResumes;})return r.preMutationResumes;else return 0;}
static void begin(const std::string& name,bool dispatch=true,const std::string& selectedRoot=fixtureGpdPostHideRoot()){
 coldRepairVisibility={};cold131::path=cold131::root=selectedRoot;cold131::reset(name,true);
 g_machineIdentity.resolved=true;g_machineIdentity.family=YmccFamily::Gpd;g_machineIdentity.manufacturer="GPD";g_machineIdentity.product="G1619-05";
 {std::lock_guard lease(g_msiNativeForegroundMx);g_msiNativeForegroundLease=MsiNativeForegroundLease{};}
 g_coldReturnCycleOwned=false;g_postHideCycleOwned=false;g_msiNativeForegroundCyclePending=false;g_msiNativeForegroundPowerHold=false;
 g_inputHostVirtualIntentWriters=0;g_msiNativeForegroundVirtualYieldPending=false;
 work=maint=polls=0;launches=0;terminal=-1;controlledExit=13;exactInventory=true;
 cold131::pathCensus=cold131::duty::pnpAbsence::State::Present;
 g_msiForegroundTestIo.locations=[](const std::string& r){return r==cold131::root?std::vector<std::wstring>{fixtureGpdPostHideLocation()}:std::vector<std::wstring>{};};
 g_msiNativeForegroundTestIo={};auto& io=g_msiNativeForegroundTestIo;
 io.ui=[](){return true;};io.queue=[](){};
 io.xusbInventory=[](const HidHidePhysicalIdentity& source){MsiNativeForegroundXusbInventory v;v.complete=true;ymcc::msi::NativeForegroundXusbInterface i;i.activeInterface=i.ancestorMatched=true;i.instanceId=exactInventory?cold131::root:std::string("USB\\VID_045E&PID_028E\\OTHER-CURRENT-ROOT");i.ancestorRoot=source.baseContainerDeviceInstanceId;v.interfaces={i};return v;};
 io.postHideRootStarted=[](const std::string& r){return r==cold131::root;};
 io.xusbRefresh=[](const HidHidePhysicalIdentity& p,const std::wstring& where){need(p.deviceInstanceId==cold131::root&&where==fixtureGpdPostHideLocation(),"exact cold root and original location");++launches;return 1;};
 io.poll=[](){++polls;return terminal.load();};
 const auto loaded=cold131::duty::load(fixtureTargetReturnRecordPath(),coldBinding());bool reserved=false;
 if(loaded.record)for(const auto& o:loaded.record->obligations)for(const auto& p:o.paths)reserved|=p.instanceId==cold131::root&&p.stage==cold131::duty::DispatchStage::Reserved;
 need(reserved,"actual Session reservation is Reserved before observed hidden return");
 if(!dispatch)return;
 inputHostTargetReturnQueueColdStartup();cold131::pump();
 need(g_coldReturnCycleOwned&&g_msiNativeForegroundLease.active&&g_msiNativeForegroundLease.coldReturnCycle&&g_msiNativeForegroundCyclePending,"real ColdEnvironment/ColdPass/continuation establishes pending cold owner");
 need(g_msiNativeForegroundLease.coldReturnReceipt.observedRootHidden&&launches==1,"original unhide observed exact Reserved root hidden and dispatched one controlled helper");
 need(cold131::continuation::state.cold&&cold131::continuation::state.pending&&cold131::creates()==0,"original OFF continuation is pending without new Host Start");
}
static void finishSame(unsigned expectedLaunches,std::uint64_t ticket,std::uint64_t deadline){
 terminal=0;cold131::resume();
 need(launches==expectedLaunches,"no extra helper dispatch beyond scenario allowance");
 need(inputHostConfiguredPersona()=="disabled"&&!g_realStickTest.virtualTargetEnabled&&cold131::creates()==0,"final OFF persona has no virtual target or new Host");
 const auto v=g_virtualStartProtection.view(startProtectionClock);
 need(v.requestId==ticket&&startProtectionClock<deadline&&v.remainingMs==deadline-startProtectionClock,"original request and absolute remaining budget retained after temporary execution Scope returned");
 need(!cold131::hasOld()&&!cold131::continuation::state.pending,"actual cold Session and continuation completed");
 need(v.phase=="verifying"&&v.candidateOutcome=="success","actual common OFF verification candidate");
 cold131::advance(v.verificationRemainingMs);cold131::inspect();cold131::inspect();
 need(cold131::finals(ticket)==1&&g_virtualStartProtection.view(startProtectionClock).phase=="success","one original common OFF final");cold131::retainFacts();
}
static void locks(){for(const bool host:{true,false})for(const bool maintenance:{false,true}){
 begin(std::string("lock-route/")+(host?"host/":"native/")+(maintenance?"maintenance":"work"));
 const auto ticket=g_msiNativeForegroundLease.coldReturnTicket,deadline=g_msiNativeForegroundLease.coldReturnDeadline;
 const auto before=polls.load(),beforeWork=work.load(),beforeMaint=maint.load();std::promise<void> ready,release,done;auto acquired=ready.get_future(),freed=release.get_future(),finished=done.get_future();
 std::exception_ptr failure;
 std::thread holder([&]{if(host){std::lock_guard<InputHostMutex> lock(g_inputHostMx);ready.set_value();freed.wait();}else{std::lock_guard<std::mutex> lock(g_msiNativeForegroundMx);ready.set_value();freed.wait();}});
 acquired.wait();std::thread caller([&]{try{if(maintenance)msiNativeForegroundMaintenance();else msiNativeForegroundHandleWork();}catch(...){failure=std::current_exception();}done.set_value();});
 bool decisive=false;
 if(COLD_REPAIR_EXPECT_EXCLUSIVE)decisive=finished.wait_for(std::chrono::seconds(5))==std::future_status::ready;
 else {std::unique_lock lock(observedMx);decisive=observed.wait_for(lock,std::chrono::seconds(5),[&]{return work.load()!=beforeWork||maint.load()!=beforeMaint;});}
 release.set_value();holder.join();caller.join();
 const auto afterWork=work.load(),afterMaint=maint.load(),afterPolls=polls.load();
 cases.back()["contention"]={{"held",host?"Host":"native"},{"entry",maintenance?"Maintenance":"HandleWork"},{"decisive",decisive},{"before",{{"genericWork",beforeWork},{"genericMaintenance",beforeMaint},{"polls",before}}},{"after",{{"genericWork",afterWork},{"genericMaintenance",afterMaint},{"polls",afterPolls}}},{"genericWork",afterWork-beforeWork},{"genericMaintenance",afterMaint-beforeMaint},{"polls",afterPolls-before},{"scope","real mutexes/actual functions; deltas start after ColdStartup pump; synthetic helper IO only"}};
 if(failure)std::rethrow_exception(failure);
 need(decisive,"actual entry reached deterministic contention observation before lock release");
 if(COLD_REPAIR_EXPECT_EXCLUSIVE){need(afterWork==beforeWork&&afterMaint==beforeMaint,"owned cold route stays exclusive while either real mutex is held");need(afterPolls==before,"no generic or cold poll while lock contention persists");}
 else need(afterWork!=beforeWork||afterMaint!=beforeMaint,"baseline falls through into actual generic foreground entry");
 need(!g_msiNativeForegroundLease.coldReturnAborted&&launches==1&&g_msiNativeForegroundCyclePending,"lock contention alone does not replace pending helper");
 finishSame(1,ticket,deadline);
}}
// Semantic baseline, independent of receipt member availability. Preserve actual
// old record and observed declared-success facts BEFORE asserting the defect.
static void baselineRepro(){
 begin("baseline-repro/old3-aborted-absent-same-period");
 const auto ticket=g_msiNativeForegroundLease.coldReturnTicket,deadline=g_msiNativeForegroundLease.coldReturnDeadline;
 g_physicalReleaseWindowStage=1;(void)msiColdReturnMaintainOwner("private-baseline-abort");
 controlledExit=3;terminal=2;(void)msiColdReturnMaintainOwner("private-baseline-old3-terminal");g_physicalReleaseWindowStage=0;
 cases.back()["typedReceiptObservation"]={{"rejected",rejected(g_msiNativeForegroundLease.coldReturnReceipt)},{"resumes",resumes(g_msiNativeForegroundLease.coldReturnReceipt)}};
 cold131::pathCensus=cold131::duty::pnpAbsence::State::Absent;terminal=-1;cold131::resume();
 const auto absentView=g_virtualStartProtection.view(startProtectionClock);
 cases.back()["baselineAbsentRaw"]={{"oldDutyRetained",cold131::hasOld()},{"record",cold131::duty::load(fixtureTargetReturnRecordPath(),coldBinding()).record.has_value()},{"declaredSuccess",absentView.candidateOutcome=="success"||absentView.phase=="success"},{"continuationPending",cold131::continuation::state.pending},{"ticket",ticket},{"deadline",deadline},{"clock",startProtectionClock}};
 const bool retained=cold131::hasOld(),declaredSuccess=absentView.candidateOutcome=="success"||absentView.phase=="success";
 const auto absentLaunches=launches;
 cold131::pathCensus=cold131::duty::pnpAbsence::State::Present;cold131::resume();
 const auto presentView=g_virtualStartProtection.view(startProtectionClock);
 const auto& receipt=g_msiNativeForegroundLease.coldReturnReceipt;
 cases.back()["baselineResumeRaw"]={{"launches",launches},{"oldDutyRetained",cold131::hasOld()},{"sameTicket",presentView.requestId==ticket},{"beforeDeadline",startProtectionClock<deadline},{"declaredSuccess",presentView.candidateOutcome=="success"||presentView.phase=="success"},{"spent",receipt.spent},{"accepted",receipt.accepted},{"preMutationRejected",rejected(receipt)},{"preMutationResumes",resumes(receipt)},{"expectedLaunches",1},{"terminalCode",3}};
 cold131::retainFacts();
 check(retained&&!declaredSuccess&&absentLaunches==1,"old3 + transient absent must retain original duty without declared success or another helper");
 check(launches==1&&cold131::hasOld()&&!rejected(receipt)&&resumes(receipt)==0&&receipt.spent&&!receipt.accepted,"root present after untyped old3 remains nonretryable and retains unresolved original duty");
 check(presentView.requestId==ticket&&startProtectionClock<deadline&&presentView.candidateOutcome!="success"&&presentView.phase!="success","old3 root return preserves original period without a false success");
}

static auto actualColdPass(std::uint64_t ticket,std::uint64_t power){
 std::lock_guard<InputHostMutex> host(g_inputHostMx);
 return inputHostTargetReturnColdPassLocked(ticket,power,"disabled");
}
static void rejectedTerminal13(){
 g_inputHostVirtualIntentWriters=1;(void)msiColdReturnMaintainOwner("private-rejection-pending");
 controlledExit=13;terminal=2;(void)msiColdReturnMaintainOwner("private-rejection-terminal");g_inputHostVirtualIntentWriters=0;
}
static void failedDutySuccessor(){for(const std::string change:{"new-OFF-ticket","power"}){
 begin("failed-duty-successor/"+change);
 const auto ticket=g_msiNativeForegroundLease.coldReturnTicket,power=currentPowerGeneration(),deadline=g_msiNativeForegroundLease.coldReturnDeadline;
 rejectedTerminal13();need(cold131::hasOld()&&g_msiNativeForegroundLease.coldReturnReceipt.spent,"actual failed first helper retains original exact-origin obligation");
 terminal=-1;(void)actualColdPass(ticket,power);
 need(launches==2&&resumes(g_msiNativeForegroundLease.coldReturnReceipt)==1,"actual ColdEnvironment admits only the one original-period preIO resume");
 rejectedTerminal13();need(cold131::hasOld()&&resumes(g_msiNativeForegroundLease.coldReturnReceipt)==1,"exhausted typed13 retains exact original origin before context succession");
 std::uint64_t successor=ticket,newPower=power;
 if(change=="new-OFF-ticket"){
  cold131::advance(deadline>startProtectionClock?deadline-startProtectionClock+1:1);
  successor=g_virtualStartProtection.admit("disabled",startProtectionClock).requestId;
  need(successor&&successor!=ticket,"new OFF is a real distinct admitted request");
 }else{++g_powerGeneration;newPower=currentPowerGeneration();}
 cold131::pathCensus=cold131::duty::pnpAbsence::State::Absent;terminal=-1;
 const auto result=actualColdPass(successor,newPower);
 cases.back()["failedDutySuccessorRaw"]={{"change",change},{"oldTicket",ticket},{"currentTicket",successor},{"oldPower",power},{"currentPower",newPower},{"state",static_cast<int>(result.state)},{"oldDutyRetained",cold131::hasOld()},{"launches",launches},{"spent",g_msiNativeForegroundLease.coldReturnReceipt.spent},{"accepted",g_msiNativeForegroundLease.coldReturnReceipt.accepted}};
 cold131::retainFacts();
 check(cold131::hasOld(),"failed spent exact-origin duty survives ticket/power change and transient root absence");
 check(result.state!=cold131::duty::coldExecution::State::Clean&&launches==2,"new context cannot borrow absent root as restoration or old typed resume authority");
}}
static void pendingZeroAbsence(){
 begin("pending-zero-absence/accepted-before-absence");
 const auto ticket=g_msiNativeForegroundLease.coldReturnTicket,power=currentPowerGeneration();
 terminal=0;
 // The real ColdEnvironment polls the pending operation before the next census.
 // Only that existing census response becomes absent; no direct receipt mutation.
 cold131::observationAction=[](){cold131::pathCensus=cold131::duty::pnpAbsence::State::Absent;};
 const auto result=actualColdPass(ticket,power);
 cases.back()["pendingZeroRaw"]={{"state",static_cast<int>(result.state)},{"accepted",g_msiNativeForegroundLease.coldReturnReceipt.accepted},{"oldDutyRetained",cold131::hasOld()},{"launches",launches},{"polls",polls.load()}};
 cold131::retainFacts();
 check(g_msiNativeForegroundLease.coldReturnReceipt.accepted,"actual pollOwnColdRefresh terminal0 commits accepted before transient census absence");
 check(result.state==cold131::duty::coldExecution::State::Clean&&!cold131::hasOld()&&launches==1,"accepted helper completes original exact duty without duplicate cycle or false failure");
}
static void typed(){
 for(const std::string mode:{"writer","borrow","old3","error6","error8","unknown","exact-inventory","generation-only","new-ticket","power","on","deadline","exhaust"}){
  begin("typed-preio/"+mode);const auto ticket=g_msiNativeForegroundLease.coldReturnTicket,deadline=g_msiNativeForegroundLease.coldReturnDeadline;
  const auto power=currentPowerGeneration();const auto identity=g_xinputSlotIdentityEpoch.load();
  if(mode=="writer")g_inputHostVirtualIntentWriters=1;else g_physicalReleaseWindowStage=1;
  (void)msiColdReturnMaintainOwner("private-controlled-pause");
  need(g_msiNativeForegroundLease.coldReturnAborted&&g_msiNativeForegroundCyclePending,"actual owner cleanup revokes pending controlled helper before terminal");
  controlledExit=mode=="old3"?3:mode=="error6"?6:mode=="error8"?8:mode=="unknown"?259:13;
  terminal=2;(void)msiColdReturnMaintainOwner("private-controlled-terminal");
  g_inputHostVirtualIntentWriters=0;g_physicalReleaseWindowStage=0;
  need(g_msiNativeForegroundLease.coldReturnReceipt.spent,"spent survives actual lease cleanup");
  const bool eligible=controlledExit==13;
  need(rejected(g_msiNativeForegroundLease.coldReturnReceipt)==eligible,"only typed terminal13 supplies pre-mutation receipt; old3 and failures do not");
  if(mode=="exact-inventory")exactInventory=false;
  if(mode=="generation-only")++g_xinputSlotIdentityEpoch;
  if(mode=="power")++g_powerGeneration;
  if(mode=="on"){g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="steamdeck";}
  if(mode=="deadline")cold131::advance(deadline-startProtectionClock);
  if(mode=="new-ticket"){cold131::advance(30000);g_virtualStartProtection.admit("disabled",startProtectionClock);}
  const bool deny=!eligible||mode=="exact-inventory"||mode=="power"||mode=="on"||mode=="deadline"||mode=="new-ticket";
  if(deny){cold131::resume();need(launches==1,"retired identity/request/power/persona or untyped failure cannot resume");cold131::retainFacts();continue;}
  if(mode=="writer")++g_inputHostVirtualIntentRevision; // same admitted request, completed seqlock writer
  cold131::pathCensus=cold131::duty::pnpAbsence::State::Absent;terminal=-1;cold131::resume();
  need(cold131::hasOld()&&cold131::continuation::state.pending&&launches==1,"short root absence cannot settle failed/awaiting-resume cold responsibility");
  cold131::pathCensus=cold131::duty::pnpAbsence::State::Present;cold131::resume();
  need(launches==2&&g_msiNativeForegroundCyclePending&&resumes(g_msiNativeForegroundLease.coldReturnReceipt)==1,"same current exact root admits at most one preIO resume");
  need(currentPowerGeneration()==power&&g_msiNativeForegroundLease.coldReturnTicket==ticket&&g_msiNativeForegroundLease.coldReturnDeadline==deadline,"resume preserves original identity power request and deadline");
  if(mode=="exhaust"){controlledExit=13;terminal=2;g_physicalReleaseWindowStage=1;(void)msiColdReturnMaintainOwner("private-second13");g_physicalReleaseWindowStage=0;terminal=-1;cold131::resume();need(launches==2,"second typed13 cannot dispatch a third helper");cold131::retainFacts();continue;}
  finishSame(2,ticket,deadline);
 }
}
}
namespace coldRepair {
using Env=ymcc::inputHost::targetReturnRuntime::ColdEnvironment;
static std::uint64_t direct(const std::string& name){
 begin(name,false);std::lock_guard<InputHostMutex> host(g_inputHostMx);
 need(cold131::runtime::open(),"actual Session opens private historical record");
 const auto a=g_virtualStartProtection.admit("disabled",startProtectionClock);
 need(a.accepted&&a.requestId,"actual original OFF admission");return a.requestId;
}
static bool durable(){const auto loaded=cold131::duty::load(fixtureTargetReturnRecordPath(),coldBinding());
 if(!loaded.record)return false;for(const auto& g:loaded.record->obligations)for(const auto& p:g.paths)
  if(p.instanceId==cold131::root&&p.stage==cold131::duty::DispatchStage::MayHaveIssued)return true;return false;}
static HANDLE blockRecord(){return CreateFileW(fixtureTargetReturnRecordPath().c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);}
static std::wstring sharedRecord(){wchar_t b[32768]{};const auto n=GetEnvironmentVariableW(L"YMCC_COLD_SHARED_RECORD",b,32768);need(n&&n<32768,"explicit private shared record");return std::wstring(b,n);}
static void bindShared(bool writer){
 cold131::runtime::state={};const auto target=sharedRecord();
 if(writer){fspath::create_directories(fspath::path(target).parent_path());need(fspath::copy_file(fixtureTargetReturnRecordPath(),target),"copy initial actual reservation to explicit crash record");}
 fixtureTargetReturnPath=target;
 std::lock_guard<InputHostMutex> host(g_inputHostMx);need(cold131::runtime::open(),"fresh process loads same on-disk record");
}
static void cutWriter(const std::string& cut,const wchar_t* result){
 (void)direct("durable-write/"+cut);bindShared(true);const auto ticket=g_virtualStartProtection.view(startProtectionClock).requestId;
 const auto saveCut=[&]{need(durable()&&cold131::hasOld(),"root duty persisted before crash boundary");
  coldRepairWriteResult(result,{{"status","PASS"},{"cut",cut},{"durable",durable()},{"hidden",cold131::hiddenPresent},{"launches",launches},{"cases",cases},{"checks",checks},{"failures",failures},{"abruptProcessExit",true}});ExitProcess(0);};
 {std::lock_guard<InputHostMutex> host(g_inputHostMx);Env env{ticket,currentPowerGeneration(),"disabled"};
  if(cut=="marker")coldRepairCliHook=saveCut;
  need(env.unhide(cold131::root),"actual unhide after durable stage commit");coldRepairCliHook={};}
 if(cut=="unhide")saveCut();
 need(cut=="helper","known abrupt boundary");
 (void)actualColdPass(ticket,currentPowerGeneration());need(launches==1,"one pending controlled helper at helper cut");
 terminal=0;{std::lock_guard lease(g_msiNativeForegroundMx);need(msiNativeForegroundPollCycleLocked()==0,"actual terminal poll before any path consume");}
 need(!g_msiNativeForegroundCyclePending&&!g_msiNativeForegroundLease.cycleProcess&&!g_msiNativeForegroundLease.nativeRefreshWriter,"writer leaf retired before helper cut");saveCut();
}
static void cutReader(const std::string& cut){
 const auto ticket=direct("durable-read/"+cut);bindShared(false);need(durable(),"fresh OS process sees prior committed root stage with no old memory");
 need(!g_msiNativeForegroundLease.coldReturnReceipt.spent&&!g_msiNativeForegroundLease.coldReturnReceipt.observedRootHidden,"fresh process has no borrowed old receipt or retry authority");
 cold131::hiddenPresent=cut=="marker";
 for(const auto census:{cold131::duty::pnpAbsence::State::Unknown,cold131::duty::pnpAbsence::State::Absent}){
  cold131::pathCensus=census;const auto r=actualColdPass(ticket,currentPowerGeneration());
  need(!r.clean()&&cold131::hasOld()&&durable()&&launches==0,"unknown or transient absent cannot erase persisted root duty or issue cycle");
 }
 cold131::pathCensus=cold131::duty::pnpAbsence::State::Present;terminal=-1;
 (void)actualColdPass(ticket,currentPowerGeneration());need(launches==1&&g_msiNativeForegroundCyclePending,"new process current exact root gets one fresh authorized helper");
 need(resumes(g_msiNativeForegroundLease.coldReturnReceipt)==0,"new process does not borrow old preIO resume");
 terminal=0;const auto r=actualColdPass(ticket,currentPowerGeneration());need(r.clean()&&!cold131::hasOld()&&launches==1,"fresh exact helper success settles original durable duty");cold131::retainFacts();
}
static void win5OffRootReturnForeground(){
 using Census=cold131::duty::pnpAbsence::State;
 auto& history=cold131::runtime::state;
 begin("win5-off-root-return-foreground",false);
 g_machineIdentity.product="G1618-05";
 g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
 g_msiNativeForegroundTestIo.coldForegroundSources=[](std::vector<HidHidePhysicalIdentity>& out){out={fixtureGpdPostHideSource()};return true;};
 g_controllerFrontendIsolationEnabled=true;
 g_msiNativeForegroundDesiredUi=false;
 g_msiNativeForegroundObserverActive=true;
 g_hidHidePhysicalIdentity={};
 cold131::pathCensus=Census::Absent;
 inputHostTargetReturnQueueColdStartup();cold131::pump();
 const auto first=g_virtualStartProtection.view(startProtectionClock);
 need(first.requestId&&first.locked&&history.coldOffAbsentRootTicket==first.requestId&&
     history.coldOffAbsentRoot==cold131::root,"actual cold pass records absent historical root before any refresh");
 need(durable()&&cold131::hasOld()&&launches==0&&!g_coldReturnCycleOwned,"absence cannot discard the real record or fabricate a helper");
 cold131::advance(first.remainingMs);cold131::maintenance();cold131::inspect();
 need(!cold131::continuation::state.pending&&cold131::finals(first.requestId)==1,
     "original OFF expires once with debt retained");
 ++g_powerGeneration; // a later Ready period observes the same physical source
 cold131::pathCensus=Census::Present;
 g_hidHidePhysicalIdentity.resolved=true;
 g_hidHidePhysicalIdentity.baseContainerDeviceInstanceId=cold131::root;
 inputHostRetryColdOffOnNativeForeground(nullptr);
 need(g_virtualStartProtection.view(startProtectionClock).requestId==first.requestId&&launches==0,
     "same source in background may not disrupt a game with cold refresh");
 g_msiNativeForegroundDesiredUi=true;
 g_controllerFrontendIsolationEnabled=false;
 inputHostRetryColdOffOnNativeForeground(nullptr);
 g_controllerFrontendIsolationEnabled=true;
 g_hidHidePhysicalIdentity.baseContainerDeviceInstanceId="USB\\VID_045E&PID_028E\\OTHER-ROOT";
 inputHostRetryColdOffOnNativeForeground(nullptr);
 g_hidHidePhysicalIdentity.baseContainerDeviceInstanceId=cold131::root;
 cold131::pathCensus=Census::Unknown;
 inputHostRetryColdOffOnNativeForeground(nullptr);
 need(g_virtualStartProtection.view(startProtectionClock).requestId==first.requestId&&launches==0&&durable(),
     "disabled isolation, foreign root and unknown census keep the old duty and ticket");
 cold131::pathCensus=Census::Present;
 cold131::observationAction=[](){++g_powerGeneration;};
 inputHostRetryColdOffOnNativeForeground(nullptr);
 need(g_virtualStartProtection.view(startProtectionClock).requestId==first.requestId&&launches==0,
     "power changes during positive census reject that edge");
 // Drive the existing input lifecycle dispatcher, not a separate repair job.
 inputHostQueueLifecycleWork("msi-native-foreground");cold131::pump();
 const auto next=g_virtualStartProtection.view(startProtectionClock);
 need(next.requestId!=first.requestId&&next.requestId==history.coldOffForegroundSuccessor&&
     next.remainingMs==30000&&next.fallbackAttempts==0&&launches==1&&g_coldReturnCycleOwned,
     "exact returning root gets one distinct OFF-only period on current foreground");
 inputHostRetryColdOffOnNativeForeground(nullptr);
 need(launches==1&&cold131::hasOld()&&cold131::finals(first.requestId)==1,
     "duplicate foreground cannot redispatch or change the original failure");
 finishSame(1,next.requestId,startProtectionClock+next.remainingMs);
 need(inputHostTargetReturnHistorySettledLocked()&&cold131::creates()==0,
     "terminal helper plus record readback opens the existing native-isolation history gate without a Host");
}
static void seedSelectedPs(const std::string& name){
 begin(name,false);
 g_machineIdentity.product="G1618-05";
 g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
 g_realStickTest.virtualTargetPersona="dualsense-edge";g_realStickTest.virtualTargetEnabled=true;
 cold131::census=cold131::duty::pnpAbsence::State::Present;
 cold131::matchedPsId="ROOT\\HIDCLASS\\HM_0000";
 std::lock_guard<InputHostMutex> host(g_inputHostMx);
 need(nativeForegroundIsExactWin5()&&nativeForegroundProfile()==ymcc::nativeForeground::Profile::Gpd&&
     inputHostConfiguredPersona()=="dualsense-edge","actual Win5 and selected persona gates agree");
 need(cold131::runtime::open(),"actual Win5 Session opens prior to seed");
 auto& s=*cold131::runtime::state.session;const auto old=s.record()->obligations.front().origin;
 need(s.consumePath(s.record()->revision,old,cold131::root)&&s.consumeOrigin(s.record()->revision,old),"replace the generic seed in the fixture file only");
 auto physical=old;physical.persona="dualsense-edge";physical.transactionId="cold131-win5-physical";
 auto ps=physical;ps.physicalRoot.clear();ps.transactionId="cold131-win5-ps";
 need(s.reservePath(s.record()->revision,physical,cold131::root,{true,true,true})&&
     s.reserveTarget(s.record()->revision,ps,{true,true})&&
     s.attachAcceptedPsPin(s.record()->revision,ps,{cold131::matchedPsId,{"HID\\HIDCLASS\\1&74102611&0&0000"},1}),"paired Win5 PS and physical duties in actual Session");
}
static void offSameRootLateTarget(){
 using Census=cold131::duty::pnpAbsence::State;
 for(const auto late:{Census::Present,Census::Unknown}){
  seedSelectedPs(late==Census::Present?"off-same-root-late-target/present":"off-same-root-late-target/unknown");
  const std::string child="HID\\VID_045E&PID_028E&IG_00\\COLD-LATE-CHILD";
  const std::string foreign="HID\\VID_1234&PID_5678\\FOREIGN";
  g_realStickTest.virtualTargetEnabled=false;g_realStickTest.virtualTargetPersona="disabled";
  cold131::census=Census::Absent;
  std::uint64_t ticket{};
  {
   std::lock_guard<InputHostMutex> host(g_inputHostMx);
   auto& s=*cold131::runtime::state.session;
   const auto physical=s.record()->obligations.front().origin;
   need(physical.physicalRoot==cold131::root&&s.reservePath(s.record()->revision,physical,child,{true,true,true}),"same recorded physical root and sibling belong to the real private Session");
   const auto a=g_virtualStartProtection.admit("disabled",startProtectionClock);
   need(a.accepted&&a.requestId,"actual OFF ticket");ticket=a.requestId;
  }
  const auto power=currentPowerGeneration();
  std::vector<std::string> hidden{cold131::root,child,foreign},writes;
  bool lateInjected=false,armed=true;
  auto& io=g_msiNativeForegroundTestIo;
  struct Restore {~Restore(){coldRepairVisibility={};g_msiNativeForegroundTestIo.coldPathProven={};g_msiNativeForegroundTestIo.coldUnhide={};}} restore;
  coldRepairVisibility=[&](auto& value){value=hidden;return true;};
  io.coldPathProven=[&](const std::string& root,const std::string& path){
   if(root!=cold131::root||(path!=root&&path!=child)){++forbiddenIo;return false;}
   if(armed&&path==child&&writes==std::vector<std::string>{root}){lateInjected=true;cold131::census=late;}
   return true;
  };
  io.coldUnhide=[&](const std::string& path){
   if(path!=cold131::root&&path!=child){++forbiddenIo;return false;}
   writes.push_back(path);std::erase(hidden,path);return true;
  };
  const auto latePass=actualColdPass(ticket,power);
  const auto pending=cold131::duty::load(fixtureTargetReturnRecordPath(),coldBinding());
  cases.back()["lateSibling"]={{"injected",lateInjected},{"writes",writes},{"hidden",hidden},{"launches",launches},
      {"retainedOrigins",pending.record?pending.record->obligations.size():0}};
  check(lateInjected,"late target observation is injected after the first root write while proving the hidden sibling");
  check(!latePass.clean()&&launches==0&&pending.record&&pending.record->obligations.size()==2&&durable(),"late target keeps both original duties and suppresses the refresh helper");
  check(writes==std::vector<std::string>{cold131::root}&&hidden==std::vector<std::string>{child,foreign},"late target cannot expose a hidden same-root sibling");
  armed=false;cold131::census=Census::Absent;
  const auto started=actualColdPass(ticket,power);
  check(!started.clean()&&launches==1&&writes==std::vector<std::string>{cold131::root,child}&&hidden==std::vector<std::string>{foreign},"the same OFF resumes only the owned sibling and starts one helper after proven absence");
  terminal=0;
  const auto done=actualColdPass(ticket,power);
  check(done.clean()&&!cold131::hasOld()&&launches==1&&cold131::creates()==0,"one accepted helper settles both duties without creating another Host");
  cold131::retainFacts();
 }
}
static void selectedPsFallback(){
 seedSelectedPs("supplement/win5-selected-ps-cold-physical-return");
 namespace result=ymcc::targetReturn::coldExecution;
 std::lock_guard<InputHostMutex> host(g_inputHostMx);
 auto& s=*cold131::runtime::state.session;
 const auto a=g_virtualStartProtection.admit("dualsense-edge",startProtectionClock);
 need(a.accepted&&a.requestId,"original PS start ticket");
 const auto power=currentPowerGeneration();
 const auto run=[&]{return inputHostTargetReturnColdPassLocked(a.requestId,power,"dualsense-edge");};
 const auto inFlight=run();
 need(!inFlight.clean()&&durable()&&launches==1&&cold131::unhideCalls==1&&g_msiNativeForegroundCyclePending&&
     g_msiNativeForegroundLease.coldReturnForSelectedWin5Ps&&g_msiNativeForegroundLease.coldReturnTicket==a.requestId&&
     cold131::creates()==0,"actual selected PS pass unhides only the exact physical root and holds the original helper lease");
 cold131::census=cold131::duty::pnpAbsence::State::Absent;
 const auto pending=run();
 need(!pending.clean()&&durable()&&launches==1&&s.record()->obligations.size()==2&&cold131::creates()==0,
     "target absence alone cannot complete the original physical refresh owner");
 terminal=0;const auto completed=run();
 need(completed.clean()&&completed.reason==result::Reason::Complete&&launches==1&&s.record()->obligations.empty()&&
     inputHostConfiguredPersona()=="dualsense-edge"&&cold131::creates()==0&&!g_coldReturnCycleOwned,
     "actual helper terminal and fresh absence settle both duties without changing PS intent or creating a Host inside cold return");
 cold131::retainFacts();
}
static bool psReopenOldDuty(const cold131::duty::Record& record){
 return std::any_of(record.obligations.begin(),record.obligations.end(),[](const auto& group){
  const auto& id=group.origin.transactionId;
  return id=="cold131-win5-ps"||id=="cold131-win5-physical";
 });
}
static void selectedPsColdReopen(bool absentFirst){
 seedSelectedPs(absentFirst?"win5-ps-cold-reopen-absent-first":"win5-ps-cold-reopen");
 if(absentFirst)cold131::census=cold131::duty::pnpAbsence::State::Absent;
 const auto prepareCount=[](){return std::count(g_startEntrySeam.trace.begin(),g_startEntrySeam.trace.end(),"pipe:PREPARE_TARGET");};
 const auto diskPath=fixtureTargetReturnRecordPath();
 const auto before=cold131::duty::load(diskPath,coldBinding());
 need(before.record&&before.record->obligations.size()==2&&psReopenOldDuty(*before.record),"paired old PS and physical groups are on disk before Start");
 const auto at=startProtectionClock;
 const bool started=inputHostStart();
 cold131::retainFacts();
 cases.back()["traceAfterStart"]=g_startEntrySeam.trace;
 need(!started&&cold131::creates()==0&&prepareCount()==0,absentFirst?
     "actual PS Start sends no Host or PREPARE when old PS is absent but physical refresh is still owed":
     "actual PS Start sends no Host or PREPARE while the old target is present");
 const auto admitted=g_virtualStartProtection.view(startProtectionClock);
 const auto deadline=startProtectionClock+admitted.remainingMs;
 need(admitted.requestId&&deadline==at+30000&&cold131::continuation::state.pending&&cold131::continuation::state.cold&&
     durable()&&g_msiNativeForegroundCyclePending&&launches==1&&cold131::unhideCalls==1,
     "original ticket queues one owned physical refresh and preserves its thirty-second deadline");
 cold131::census=cold131::duty::pnpAbsence::State::Absent;
 cold131::resume();
 cold131::retainFacts();
 const auto pending=cold131::duty::load(diskPath,coldBinding());
 need(pending.record&&pending.record->obligations.size()==2&&psReopenOldDuty(*pending.record)&&
     durable()&&cold131::continuation::state.pending&&cold131::creates()==0&&prepareCount()==0,
     "complete target absence alone cannot send PREPARE or settle while physical refresh is pending");
 terminal=0;
 cold131::resume();
 cold131::retainFacts();
 cases.back()["traceAfterResume"]=g_startEntrySeam.trace;
 const auto observed=cases.back().value("reopenBoundaries",json::array());
 check(observed.size()==2&&observed[0]["entry"]=="create-process"&&observed[1]["entry"]=="pipe:PREPARE_TARGET"&&
       std::all_of(observed.begin(),observed.end(),[&](const json& row){
        return row.at("recordReadable")==true&&row.at("oldDutyPresent")==false&&row.at("revision").get<std::uint64_t>()>pending.record->revision&&
            row.at("persona")=="dualsense-edge"&&row.at("ticket")==admitted.requestId&&row.at("deadline")==deadline&&
            row.at("executingTicket")==admitted.requestId&&row.at("executingDeadline")==deadline&&row.at("fallbackAttempts")==0;
       }),"disk old groups are gone at both dispatch boundaries under the original PS intent, ticket, deadline and zero fallback");
 check(launches==1&&cold131::creates()==1&&prepareCount()==1,"same helper terminal resumes exactly one Host and one PS PREPARE");
 const auto settled=cold131::duty::load(diskPath,coldBinding());
 const auto after=g_virtualStartProtection.view(startProtectionClock);
 check(settled.record&&!psReopenOldDuty(*settled.record)&&!g_coldReturnCycleOwned&&cold131::continuation::state.returned&&
       !cold131::continuation::state.pending&&!cold131::continuation::state.queued&&
       inputHostConfiguredPersona()=="dualsense-edge"&&g_realStickTest.virtualTargetEnabled&&
       after.requestId==admitted.requestId&&after.remainingMs==deadline-startProtectionClock&&after.fallbackAttempts==0,
       "resumed dispatch neither restores old duty nor renews the original PS request");
 cold131::resume();
 check(cold131::creates()==1&&prepareCount()==1&&launches==1,"a later maintenance pump cannot dispatch the same cold reopen twice");
 cold131::retainFacts();
 cases.back()["traceAfterNextPump"]=g_startEntrySeam.trace;
}
static void supplemental(){
 {const auto ticket=direct("supplement/real-file-commit-failure");std::lock_guard<InputHostMutex> host(g_inputHostMx);Env env{ticket,currentPowerGeneration(),"disabled"};
  const auto origin=cold131::runtime::state.session->record()->obligations.front().origin;const auto lock=blockRecord();need(lock!=INVALID_HANDLE_VALUE,"private record locked against replace");
  const bool unhidden=env.unhide(cold131::root),consumed=env.consumePath(origin,cold131::root);need(CloseHandle(lock)!=FALSE,"release private record lock");
  need(!unhidden&&!consumed&&env.rootProofCommitFailed&&cold131::hiddenPresent&&cold131::unhideCalls==0&&launches==0&&!durable(),"real commit failure blocks unhide cycle and consume despite unhide return being optional");
  ++g_inputHostVirtualIntentRevision;Env retry{ticket,currentPowerGeneration(),"disabled"};need(retry.unhide(cold131::root)&&durable()&&!cold131::hiddenPresent,"current same OFF can persist previous exact observation and unhide after file returns");
  need(!g_msiNativeForegroundLease.active&&!g_msiNativeForegroundLease.coldReturnReceipt.spent,"observation intent rebind does not dispatch or refund an attempt");cold131::retainFacts();}
 {const auto ticket=direct("supplement/root-first-multiple-paths");
  {std::lock_guard<InputHostMutex> host(g_inputHostMx);auto& s=*cold131::runtime::state.session;const auto origin=s.record()->obligations.front().origin;
   need(s.reservePath(s.record()->revision,origin,"HID\\VID_045E&PID_028E&IG_00\\COLD-CHILD",{true,true,true}),"actual same-origin child follows root in record");}
  (void)actualColdPass(ticket,currentPowerGeneration());need(launches==1,"multi-path starts one exact root helper");terminal=0;
  const auto r=actualColdPass(ticket,currentPowerGeneration());need(r.clean()&&!cold131::hasOld()&&launches==1,"root first and child path settle after async0 without recreating root marker or second cycle");cold131::retainFacts();}
 {const auto ticket=direct("supplement/stale-origin-no-promotion");std::lock_guard<InputHostMutex> host(g_inputHostMx);Env env{ticket,currentPowerGeneration(),"disabled"};
  const auto lock=blockRecord();need(lock!=INVALID_HANDLE_VALUE,"lock prevents old marker commit");need(!env.unhide(cold131::root),"old observation captured with failed commit");need(CloseHandle(lock)!=FALSE,"unlock private record");
  auto& s=*cold131::runtime::state.session;const auto old=s.record()->obligations.front().origin;
  need(s.consumePath(s.record()->revision,old,cold131::root)&&s.consumeOrigin(s.record()->revision,old),"controlled history change retires old exact origin");
  auto next=old;next.transactionId+="-replacement";next.runId+="-replacement";
  need(s.reserveTarget(s.record()->revision,next,{true,true})&&s.reservePath(s.record()->revision,next,cold131::root,{true,true,true}),"new same-root origin remains only Reserved");
  Env fresh{ticket,currentPowerGeneration(),"disabled"};need(!fresh.prepareColdRoot(next)&&!durable()&&launches==0,"old exact-origin observation cannot promote a different same-root origin");cold131::retainFacts();}
 for(const bool rog:{true,false}){const auto ticket=direct(std::string("supplement/other-family/")+(rog?"rog":"known-unsupported"));
  std::lock_guard<InputHostMutex> host(g_inputHostMx);Env env{ticket,currentPowerGeneration(),"disabled"};need(env.unhide(cold131::root)&&durable(),"seed observed duty through actual GPD consumer");
  if(rog){g_machineIdentity.family=YmccFamily::AsusRogAllyX;g_machineIdentity.manufacturer="ASUSTEK COMPUTER INC.";g_machineIdentity.product="ROG Ally X";}
  else{g_machineIdentity.family=YmccFamily::Unknown;g_machineIdentity.manufacturer="OTHER";g_machineIdentity.product="OTHER";}
  const auto origin=cold131::runtime::state.session->record()->obligations.front().origin;
  need(env.prepareColdRoot(origin)&&launches==0,"known non GPD retains original pass-through without new GPD cycle");cold131::retainFacts();
 }
 selectedPsFallback();
 coldRepairCliHook={};coldRepairVisibility={};
}
}

static void coldSettingsRoundTripCases() {
 using namespace cold131;
 for(const std::string mode:{"proven","legacy","successor"}){
  reset("cold-bus-source-missing/"+mode,false,mode=="legacy"?0:1);
  g_startupInputState=ymcc::StartupInputState::Waiting;
  g_realStickTest.virtualTargetPersona="elite";g_hidHideLastStartAttemptTick=0;
  fixtureXinputSourceLive=false;g_xinputPhysicalSourceLocked=false;
  g_xinputConnectedMask=g_xinputPhysicalSourceMask=g_xinputAdmittedMask=g_xinputPreTargetSlots=0;
  inputHostTargetReturnQueueColdStartup();pump();
  const auto request=g_virtualStartProtection.admit("elite",startProtectionClock);
  census=duty::pnpAbsence::State::Present;
  const auto depth=[](){std::lock_guard lock(g_inputHostLifecycleWorkMx);return g_inputHostLifecycleWorkQueue.size();};
  check(request.accepted&&request.requestId&&depth()==0&&!g_xinputPhysicalSourceLocked,
      "admitted Elite request has no physical source and no initial work");
  for(int i=0;i<8;++i)fixtureColdBusAdmission();
  const auto initial=depth();
  check(initial==(mode=="legacy"?0u:1u)&&!absenceCalls&&!hiddenCalls&&!creates()&&!unhideCalls,
      "missing-source BUS bootstrap needs current local evidence and does no cold IO");
  pump();
  if(mode!="legacy"){
   check(continuation::state.pending&&continuation::state.requestId==request.requestId&&
       continuation::state.coldPasses==1&&absenceCalls==1&&!creates(),
       "only serialized worker consumes first cold observation");
   if(mode=="successor"){
    check(g_virtualStartProtection.cancel(startProtectionClock),"retire old missing-source player");
    check(!g_virtualStartProtection.admit("elite",startProtectionClock).accepted,
        "cancellation retains the original player cooldown");
    advance(ymcc::VirtualStartProtection::settleMs);
    const auto later=g_virtualStartProtection.admit("elite",startProtectionClock);
    maintenance();
    check(!continuation::state.pending&&later.requestId!=request.requestId&&later.accepted,
        "old continuation is retired by maintenance without a new BUS request");
    fixtureColdBusAdmission();
    check(depth()==1,"new admission is not lost after retiring the old continuation");
    pump();
    check(continuation::state.requestId==later.requestId&&continuation::state.coldPasses==1&&absenceCalls==2,
        "only the independent successor owns its first observation");
   }
   resume();resume();
   check(!continuation::state.pending&&continuation::state.coldPasses==3&&g_inputHostFaultHoldsStart,
       "verified missing-source case still refuses the present old target");
  }
  check(hasOld()&&!creates()&&!unhideCalls,"missing-source tests never replace an unretired target");
  cases.back()["initialDepth"]=initial;
  retainFacts();
 }
 for(const std::string mode:{"sampled-off","quiet-off","quiet-off-changing-persona","quiet-off-still-present"}){
  reset("cold-settings-reopen/"+mode,true);
  g_startupInputState=ymcc::StartupInputState::Failed;
  g_inputShortcutRuntime.clear();g_externalPriorityVirtualSuspended=false;
  reg_fs();
  const auto base=targetDocument("disabled",0);
  const auto first=targetDocument("steamdeck",1),off=targetDocument("disabled",2);
  const auto next=targetDocument(mode=="quiet-off-changing-persona"?"dualsense-edge":"steamdeck",3);
  coldRepair::need(sgWriteFileAtomic(YM_SETTINGS_FILE,base.dump()),"private roundtrip settings initialized");
  const auto configure=[](const json& before,const json& after){
   const auto reply=writeTarget(before,after);
   cases.back()["writes"].push_back({{"ok",reply.value("ok",false)},{"reason",reply.value("reason","")},
       {"target",after["input"]["outputTarget"]["persona"]}});
   if(!reply.value("ok",false))return std::uint64_t{};
   inputCaptureRefreshRealStickSettings(true);
   inputHostDesktopMouseStopped(g_desktopMouseTakeover.view());
   return g_virtualStartProtection.view(startProtectionClock).requestId;
  };
  const auto tick=[]{
   const bool prior=g_inputCaptureReady;g_inputCaptureReady=true;
   inputCaptureOnGamepad(false,{},0,0,"none");g_inputCaptureReady=prior;
  };
  const auto finish=[]{
   advance(g_virtualStartProtection.view(startProtectionClock).verificationRemainingMs);
   inspect();inspect();
   return g_virtualStartProtection.view(startProtectionClock).phase;
  };
  census=duty::pnpAbsence::State::Present;
  const auto dispatch=[&](std::uint64_t ticket){
   const auto view=g_virtualStartProtection.view(startProtectionClock);
   const auto calls=absenceCalls;
   for(int n=0;n<8;++n)fixtureColdBusAdmission();
   std::lock_guard queueLock(g_inputHostLifecycleWorkMx);
   namespace queued=ymcc::inputHost::queuedPlayerStart;
   queued::Work work;
   const auto count=g_inputHostLifecycleWorkQueue.size();
   const bool bound=count==1&&queued::decode(std::string(fixtureLifecycleWorkReason(g_inputHostLifecycleWorkQueue.front())),work)&&work.bound;
   cases.back()["dispatch"].push_back({{"ticket",ticket},{"queueSize",count},{"request",work.request},
       {"reason",work.reason},{"power",work.power},{"persona",work.persona},{"deadline",work.deadline},
       {"expectedDeadline",startProtectionClock+view.remainingMs},{"busCalls",8},{"censusDelta",absenceCalls-calls}});
   check(bound&&work.request==ticket&&work.persona==view.persona&&work.power==currentPowerGeneration()&&
         work.deadline==startProtectionClock+view.remainingMs&&work.reason=="initial-target-admission"&&
         absenceCalls==calls,"eight BUS admission passes queue exactly one unchanged player period without a cold census");
  };
  g_hidHideLastStartAttemptTick=0;
  const auto one=configure(base,first);
  check(one&&inputHostConfiguredPersona()=="steamdeck","real OFF to SD admitted");
  tick();
  dispatch(one);
  pump();resume();
  advance(1100);
  const auto priorPasses=continuation::state.coldPasses;
  const auto beforeDue=absenceCalls;
  const auto dueDeadline=continuation::state.deadline;
  check(continuation::state.pending&&continuation::state.requestId==one&&priorPasses==2&&
      GetTickCount64()-g_hidHideLastStartAttemptTick>=2000,"original return still owns the next observation after the admission throttle");
  for(int n=0;n<8;++n)fixtureColdBusAdmission();
  {
   std::lock_guard queueLock(g_inputHostLifecycleWorkMx);
   cases.back()["pendingDispatch"]={{"ticket",one},{"passes",priorPasses},{"depth",g_inputHostLifecycleWorkQueue.size()},
       {"deadline",dueDeadline},{"censusDelta",absenceCalls-beforeDue},{"busCalls",8}};
   check(g_inputHostLifecycleWorkQueue.empty()&&!g_inputHostLifecycleWorkRequested&&absenceCalls==beforeDue,
       "BUS does not queue another initial Start while the cold continuation owns this player");
  }
  maintenance();pump();
  check(continuation::state.deadline==dueDeadline&&continuation::state.coldPasses==3&&absenceCalls==beforeDue+1,
      "only the due third observation runs on the original deadline");
  const auto firstPhase=finish();
  check(firstPhase=="failure"&&finals(one)==1&&g_inputHostFaultHoldsStart&&hasOld()&&!creates(),
      "exhaustion before Host leaves exactly one failed player result and a retained duty");
  const auto oldCensus=absenceCalls;
  inputCaptureRefreshRealStickSettings(true);tick();tick();
  check(g_inputHostFaultHoldsStart&&absenceCalls==oldCensus&&hasOld()&&!creates(),
      "settings reload and ordinary frames cannot automatically rearm the failed request");
  if(mode!="quiet-off-still-present")census=duty::pnpAbsence::State::Absent;
  const auto two=configure(first,off);
  check(two>one&&inputHostConfiguredPersona()=="disabled","explicit OFF accepted as a new request");
  pump();
  if(continuation::state.pending){resume();resume();}
  const auto offPhase=finish();
  const bool blocked=mode=="quiet-off-still-present";
  check(finals(two)==1&&offPhase==(blocked?"failure":"success")&&hasOld()==blocked&&!creates(),
      "OFF resolves only proven history and finalizes without creating a Host");
  if(mode=="sampled-off")tick();
  const auto three=configure(off,next);
  const auto before=absenceCalls;
  check(three>two&&g_realStickTest.virtualTargetEnabled,"reopen is an admitted new player request");
  check(!g_inputHostFaultHoldsStart&&g_inputHostRecoveryIntentReset,
      "reopen releases the previous hold at the effective setting before any input frame");
  tick();
  cases.back()["reopen"]={{"first",one},{"off",two},{"next",three},{"offPhase",offPhase},
      {"hold",g_inputHostFaultHoldsStart.load()},{"blocked",g_inputHostStartBlocked},
      {"priorCensus",before},{"oldDuty",hasOld()}};
  check(!g_inputHostFaultHoldsStart&&!g_inputHostStartBlocked&&absenceCalls==before,
      "explicit re-enable rearms without relying on sampling OFF and never does device IO on the frame");
  dispatch(three);
  pump();
  if(blocked){
   resume();resume();
   check(!creates()&&hasOld()&&absenceCalls==before+3&&g_inputHostFaultHoldsStart&&finish()=="failure"&&finals(three)==1,
       "new attempt cannot bypass a still-present old target");
  }else{
   check(creates()==1&&g_inputHostPrepared&&g_inputHostNeutralized&&!hasOld()&&unhideCalls==1,
       "a proven OFF followed by ON builds exactly one neutralized Host");
   if(creates()==1){
    for(int i=0;i<kInputHostFreshNeutralFramesRequired+2;++i)sample();
    advance(g_virtualStartProtection.view(startProtectionClock).verificationRemainingMs);sample();inspect();inspect();
    check(finals(three)==1&&g_virtualStartProtection.view(startProtectionClock).phase=="success",
        "real reopened request completes once after neutral source frames");
   }
  }
  cases.back()["reopen"]["creates"]=creates();
  cases.back()["reopen"]["currentCensus"]=absenceCalls;
  retainFacts();
 }
}

static void coldSetupReadinessCases() {
 using namespace cold131;
 reset("setup-cli-target-only",true,1,false);
 coldSetupRunning=true;coldCliPathError=ERROR_PATH_NOT_FOUND;coldCliPathChecks=0;
 inputHostTargetReturnQueueColdStartup();pump();
 check(!coldCliPathChecks&&!hiddenCalls&&!unhideCalls&&!hasOld()&&!creates(),
     "target-only ledger can settle without waiting for the visibility tool");
 retainFacts();
 for(const std::string mode:{"off","on","early","expired","power","setup-failed","access-denied","read-error","inactive"}){
  const bool off=mode!="on";
  reset("setup-cli/"+mode,off);
  coldSetupRunning=mode!="inactive";
  coldCliPathError=mode=="access-denied"?ERROR_ACCESS_DENIED:mode=="read-error"?ERROR_SUCCESS:
      mode=="early"?ERROR_FILE_NOT_FOUND:ERROR_PATH_NOT_FOUND;
  coldCliPathChecks=0;hiddenReadable=false;
  const auto began=startProtectionClock;
  if(off){inputHostTargetReturnQueueColdStartup();pump();}
  else check(!inputHostStart(),"missing tool does not start a target");
  const auto ticket=g_virtualStartProtection.view(startProtectionClock).requestId;
  const auto deadline=continuation::state.deadline;
  const bool wait=mode!="access-denied"&&mode!="read-error"&&mode!="inactive";
  for(int i=0;i<(wait?9:2);++i)resume();
  cases.back()["initial"]={{"pending",continuation::state.pending},{"passes",continuation::state.coldPasses},
      {"hiddenCalls",hiddenCalls},{"census",absenceCalls},{"attributeChecks",coldCliPathChecks}};
  if(wait){
   check(continuation::state.pending&&continuation::state.coldPasses==0&&ticket&&
       !hiddenCalls&&!absenceCalls&&!unhideCalls&&!creates()&&hasOld()&&!g_inputHostFaultHoldsStart,
       "missing CLI during setup waits without charging any read, census or fallback");
   check(continuation::state.deadline==deadline&&deadline==began+30000&&
       g_virtualStartProtection.view(startProtectionClock).requestId==ticket,
       "waiting keeps the original admission and deadline");
   coldSetupRunning=mode=="early"||mode=="expired";
   if(mode=="power")++g_powerGeneration;
   if(mode=="expired")advance(20000);
   if(mode!="setup-failed"&&mode!="expired"){coldCliPathError=0;hiddenReadable=true;}
   resume();
   if(mode=="expired"||mode=="power"){
    check(!continuation::state.pending&&!hiddenCalls&&!creates()&&!unhideCalls&&hasOld(),
        "deadline or power change retires waiting work before a driver operation");
   }else if(mode=="setup-failed"){
    resume();resume();
    check(continuation::state.coldPasses==3&&hiddenCalls==3&&!unhideCalls&&hasOld()&&g_inputHostFaultHoldsStart,
        "failed setup returns to the existing bounded failure policy");
   }else{
    const auto view=g_virtualStartProtection.view(startProtectionClock);
    check(!hasOld()&&unhideCalls==1&&creates()==(off?0u:1u)&&!continuation::state.pending&&
        view.requestId==ticket&&view.remainingMs==20000&&!view.fallbackAttempts,
        "available CLI resumes exactly one owned return within the original period");
    if(off){
     advance(view.verificationRemainingMs);inspect();inspect();
     check(g_virtualStartProtection.view(startProtectionClock).phase=="success"&&finals(ticket)==1,
         "OFF success is confirmed once by the normal verifier");
    }
   }
  }else{
   check(!continuation::state.pending&&continuation::state.coldPasses==3&&hiddenCalls==3&&
       !unhideCalls&&!creates()&&hasOld()&&g_inputHostFaultHoldsStart,
       "unrelated tool failures still exhaust three observations without a write");
  }
  cases.back()["end"]={{"passes",continuation::state.coldPasses},{"hiddenCalls",hiddenCalls},
      {"unhides",unhideCalls},{"creates",creates()},{"attributeChecks",coldCliPathChecks}};
  retainFacts();
  coldSetupRunning=false;coldCliPathError=0;hiddenReadable=true;
 }
}

static void postHideNoSlotCases() {
 using namespace cold131;
 for(const std::string scenario:{"elite","steamdeck","dualsense-edge","empty","virtualOnly","unknown","rootWait","freshWait"}){
  const bool diagnose=!ymcc::controllerPersona::currentOutput(scenario);
  const std::string persona=diagnose?"elite":scenario;
  coldRepair::begin((diagnose?"post-hide-receipt/":"post-hide-wait/")+scenario,false);
  coldRepair::controlledExit=0;
  g_realStickTest.virtualTargetEnabled=true;
  g_realStickTest.virtualTargetPersona=persona;
  g_inputHostEpoch=51;g_inputHostRunId="post-hide-original-request";
  const auto ticket=g_virtualStartProtection.admit(persona,startProtectionClock).requestId;
  g_inputHostStartProtectionBoundTicket=ticket;
  fixtureFullPipe=true;
  const bool applied=fixtureGpdPostHideApply(g_inputHostRunId,false);
  fixtureFullPipe=false;
  check(applied,"controlled GPD journal and original post-hide helper installed");
  auto& io=g_msiNativeForegroundTestIo;
  io.postHideReadmit={};
  std::lock_guard<InputHostMutex> hostLock(g_inputHostMx);
  const auto step=[&]{return msiPostHideCycleStep(ticket);};
  const auto readmit=[&]{return ymStartReadmitGpdPostHideSource(ticket);};
  const auto first=step();
  const auto second=step();
  auto& lease=g_msiNativeForegroundLease;
  check(first==1&&second==1&&lease.postHideTerminalTick&&!lease.postHideReadmitted&&
      lease.postHideTicket==ticket,"original GPD cycle waits for post-helper physical admission");
  const auto deadline=lease.postHideDeadline;
  unsigned locations=0,roots=0,inventories=0,selected=0;
  bool sameLocation=true,started=true;
  g_msiForegroundTestIo.locations=[&](const std::string& r){
   ++locations;return r==fixtureGpdPostHideRoot()&&sameLocation?
       std::vector<std::wstring>{fixtureGpdPostHideLocation()}:std::vector<std::wstring>{};
  };
  io.postHideRootStarted=[&](const std::string& r){++roots;return started&&r==fixtureGpdPostHideRoot();};
  io.candidates=[&](){++inventories;return std::vector<HidHidePhysicalIdentity>{fixtureGpdPostHideSource()};};
  io.postHideAdmitSelectedSource=[&](){
   ++selected;
   if(g_xinputPhysicalSourceLocked||g_xinputPhysicalSourceMask||g_xinputConnectedMask!=2)return false;
   g_xinputPhysicalSourceLocked=true;g_xinputPhysicalSourceMask=g_xinputAdmittedMask=2;return true;
  };
  g_xinputPhysicalSourceLocked=true;g_xinputPhysicalSourceMask=0;
  g_xinputConnectedMask=g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;
  g_xinputPreTargetBoundaryScanned=true;g_xinputBoundaryScanEpoch=g_xinputTopologyEpoch.load();
  g_xinputSlotFullScanOnce=false;
  if(diagnose){
   const auto eventsBefore=fixtureEvents.size();
   const auto live=io.postHideSource;
   g_xinputConnectedMask=scenario=="empty"?0:2;
   g_xinputVirtualEndpointMask=scenario=="virtualOnly"?2:0;
   g_xinputSlotUnknownMask=scenario=="unknown"?2:0;
   started=scenario!="rootWait";
   const bool fresh=scenario=="freshWait";
   if(fresh)io.postHideSource=[&]{auto v=live();v.sequence=lease.postHideBaselineSequence;return v;};
   bool waiting=true;
   for(int i=0;i<16;++i)waiting=readmit()==(fresh?0:1)&&step()==1&&waiting;
   check(waiting&&fixtureEvents.size()==eventsBefore+unsigned(fresh)&&lease.postHideDeadline==deadline,
       "wait records no extra events and does not extend the deadline");
   const auto before=std::array{locations,roots,inventories,selected};
   check(msiPostHideCancelForStop("post-hide-start-aborted")&&!lease.active,
       "the original owner retires before reading the receipt");
   json receipt=nullptr;unsigned noted=0;
   for(const auto& event:fixtureEvents){
    const auto& detail=event["detail"];
    if(detail.contains("postHideWaitV1")){
     ++noted;
     if(detail.value("phase","")=="post-hide-writer-retired"&&detail.value("postHideTicket",0ULL)==ticket)
         receipt=detail.at("postHideWaitV1");
    }
   }
   check(noted==1&&receipt.is_object()&&receipt.value(scenario,0)==16&&
       receipt.value("readmitAttempted",false)==fresh,"one matching retirement distinguishes the simulated wait reason");
   check(before==std::array{locations,roots,inventories,selected}&&selected==unsigned(fresh)&&
       inventories==unsigned(fresh)&&!unhideCalls&&!creates(),"summary does not cause additional device work");
   cases.back()["observedCalls"]=before;
   retainFacts();
   io={};g_msiForegroundTestIo.locations={};fixtureGpdPostHideApplied=false;
   g_hidHideVisibilityJournal={};
   continue;
  }
  bool waiting=true;
  for(unsigned i=0;i<64;++i){
   g_xinputConnectedMask=i<32?0:2;
   g_xinputVirtualEndpointMask=i>=32&&i<48?2:0;
   g_xinputSlotUnknownMask=i>=48?2:0;
   waiting=readmit()==1&&step()==1&&waiting;
  }
  cases.back()["noSlot"]={{"iterations",64},{"locations",locations},{"roots",roots},
      {"inventories",inventories},{"selected",selected}};
  check(waiting&&!lease.postHideReadmitAttempted&&!selected&&!inventories&&lease.postHideDeadline==deadline,
      "no physical candidate keeps original deadline and admission untouched");
  check(!locations&&!roots,"absent, virtual-only and unknown slots cannot trigger repeated root probes");
  g_xinputSlotUnknownMask=0;
  g_xinputConnectedMask=0;
  g_xinputBoundaryScanEpoch=g_xinputTopologyEpoch.load()+1;
  check(readmit()==1&&g_xinputSlotFullScanOnce&&g_xinputSlotFullScanEpochStart==g_xinputTopologyEpoch.load()&&
      !selected,"an obsolete empty boundary still requests the current complete scan");
  g_xinputBoundaryScanEpoch=g_xinputTopologyEpoch.load();g_xinputSlotFullScanOnce=false;
  g_xinputConnectedMask=3;
  check(readmit()==2&&!selected,"ambiguous physical slots are not admitted");
  g_xinputConnectedMask=2;
  sameLocation=false;
  check(readmit()==1&&!selected,"wrong physical location cannot bind the returning slot");
  sameLocation=true;started=false;
  check(readmit()==1&&!selected,"stopped root cannot bind the returning slot");
  started=true;
  ++g_powerGeneration;
  check(readmit()==2&&!selected,"another power generation cannot use this cycle");
  --g_powerGeneration;
  const auto normal=io.candidates;
  const auto oldMask=g_xinputPhysicalSourceMask;
  const auto oldIdentity=g_xinputSlotIdentityEpoch.load();
  json observations=json::array();
  for(const std::string kind:{"stable-empty","stable-foreign","topology","identity","slot","changed-valid"}){
   const bool stable=kind.starts_with("stable-");
   const auto inventoryBefore=inventories;
   io.candidates=[&]{
    auto items=normal();
    if(kind=="topology"||kind=="changed-valid")++g_xinputTopologyEpoch;
    if(kind=="identity")++g_xinputSlotIdentityEpoch;
    if(kind=="slot")g_xinputConnectedMask=1;
    if(kind=="stable-foreign"||kind=="identity")items.front().baseContainerDeviceInstanceId+="OTHER";
    else if(kind!="changed-valid")items.clear();
    return items;
   };
   const int result=readmit();
   observations.push_back({{"kind",kind},{"result",result},{"inventoryCalls",inventories-inventoryBefore},
       {"selected",selected},{"readmitAttempted",lease.postHideReadmitAttempted},{"deadline",lease.postHideDeadline}});
   check(result==(stable?2:1)&&!selected&&inventories==inventoryBefore+1&&
       !lease.postHideReadmitAttempted&&g_xinputPhysicalSourceMask==oldMask&&lease.postHideDeadline==deadline,
       "stale inventory is discarded before any admission or terminal rejection; stable mismatch still rejects");
   g_xinputConnectedMask=2;
   if(g_xinputBoundaryScanEpoch!=g_xinputTopologyEpoch.load()){
    check(readmit()==1&&g_xinputSlotFullScanOnce&&g_xinputSlotFullScanEpochStart==g_xinputTopologyEpoch.load()&&
        inventories==inventoryBefore+1,"stale topology requests one current boundary scan before inventory");
    g_xinputBoundaryScanEpoch=g_xinputTopologyEpoch.load();g_xinputSlotFullScanOnce=false;
   }
  }
  io.candidates=normal;
  cases.back()["inventoryRace"]=observations;
  check(g_xinputSlotIdentityEpoch.load()!=oldIdentity,"identity change reached the live source checker");
  const auto beforeReturn=inventories;
  const auto rebound=readmit();
  check(rebound==0&&selected==1&&inventories==beforeReturn+1&&lease.postHideReadmitted&&g_xinputPhysicalSourceMask==2&&
      lease.postHideDeadline==deadline,"one exact root rebinds to the new slot with no renewed deadline");
  const auto live=io.postHideSource;
  io.postHideSource=[&]{auto sample=live();sample.sequence=lease.postHideBaselineSequence;return sample;};
  check(step()==1&&lease.postHideCycle,"old source cannot finish the post-hide cycle");
  io.postHideSource=live;
  check(step()==0&&!lease.active&&selected==1&&!creates()&&!unhideCalls,"fresh current source completes without a new Host or unhide");
  check(std::none_of(fixtureEvents.begin(),fixtureEvents.end(),[](const auto& e){
      return e["detail"].contains("postHideWaitV1");}),"normal source return adds no failure summary");
  cases.back()["afterReturn"]={{"locations",locations},{"roots",roots},{"inventories",inventories-beforeReturn},{"selected",selected}};
  retainFacts();
  io={};g_msiForegroundTestIo.locations={};fixtureGpdPostHideApplied=false;
  g_hidHideVisibilityJournal={};
 }
 reset("post-hide-no-arrival-notification");
 const auto scan=[](ULONGLONG probeNow){
  const int probeSrc=kGpReadBus;const bool probeCostOn=false;
  const auto diagnosticReadPower=currentPowerGeneration();const auto diagnosticReadTopology=g_xinputTopologyEpoch.load();
  #include "xinput_discovery.inc"
  return discoveryPass;
 };
 const auto initialTick=GetTickCount64();
 g_xinputDiscoveryDirty=false;g_xinputSlotFullScanOnce=true;
 g_xinputSlotFullScanEpochStart=g_xinputTopologyEpoch.load();
 g_xinputKnownSlotMask=0;fixtureXinputSourceLive=false;
 check(scan(initialTick)&&!g_xinputConnectedMask,"no slot at post-hide boundary");
 fixtureXinputSourceLive=true;
 const auto before=inertXinputReads;
 check(!scan(initialTick+kXInputSlotDiscoveryIntervalMs-1)&&!g_xinputConnectedMask&&inertXinputReads==before,
    "no arrival event and no extra slot polls before shared discovery is due");
 check(scan(initialTick+kXInputSlotDiscoveryIntervalMs)&&g_xinputConnectedMask==1&&inertXinputReads>=before+4,
    "existing discovery finds returning physical source without an arrival event");
 cases.back()["fallbackDiscovery"]={{"intervalMs",kXInputSlotDiscoveryIntervalMs},{"connected",g_xinputConnectedMask},
     {"reads",inertXinputReads-before}};
 retainFacts();
}

static void startupPhysicalFallbackCases() {
 namespace duty=ymcc::targetReturn;
 using Census=duty::pnpAbsence::State;
 using Startup=ymcc::StartupInputState;
 using namespace cold131;
 const auto previousStartup=g_startupInputState.load();
 const auto previousPath=path,previousRoot=root;
 const auto seedPaired=[](const std::string& name,const char* persona,bool gpd,bool fencedElite=false) {
  coldRepair::begin(name,false);
  if(!gpd) {
   g_machineIdentity.family=YmccFamily::AsusRogAllyX;
   g_machineIdentity.manufacturer="ASUSTEK COMPUTER INC.";
   g_machineIdentity.product="ROG Ally X";
  }
  g_startupInputState=Startup::Waiting;
  g_realStickTest.virtualTargetEnabled=true;
  g_realStickTest.virtualTargetPersona=persona;
  census=Census::Present;
  auto ledger=duty::Session::open(fixtureTargetReturnRecordPath(),coldBinding());
  coldRepair::need(ledger.ready(),"open private history before the startup owner");
  const auto old=ledger.record()->obligations.front().origin;
  auto physical=old;
  physical.transactionId="cold131-fallback-physical";
  auto target=old;
  target.physicalRoot.clear();
  if(fencedElite)physical.persona=target.persona="elite";
  coldRepair::need(ledger.consumePath(ledger.record()->revision,old,root) &&
      ledger.consumeOrigin(ledger.record()->revision,old) &&
      ledger.reservePath(ledger.record()->revision,physical,root,{true,true,true,true}) &&
      ledger.reserveTarget(ledger.record()->revision,target,{true,true}),
      "seed distinct old physical hide and target obligations from the same run");
  if(fencedElite){
   using Fence=duty::EliteReclaimState;
   const auto sidePath=(fspath::path(fixtureTargetReturnRecordPath()).parent_path()/L"elite-create-witness.json").wstring();
   auto side=duty::Session::openEliteWitness(sidePath,coldBinding());
   const duty::eliteWitness::CreateProof proof{
       {{std::string(duty::eliteWitness::rootPrefix)+"HM_0000","HM_0000",0},
        std::string(duty::eliteWitness::childPrefix)+"FIXTURE",{1,2,3},{4,5,6}},
       "80970624BCF84DE5BD72E8E2B26E7DDE",coldRepairBootIdentity,1};
   coldRepair::need(side.saveEliteCreateProof(*ledger.record(),target,proof) &&
       side.transitionEliteReclaim(*ledger.record(),target,coldRepairBootIdentity,Fence::None,Fence::MayHaveIssued),
       "private same-boot witness saves an unconfirmed Elite uninstall attempt");
  }
 };
 const auto targetOnly=[] {
  const auto ledger=duty::load(fixtureTargetReturnRecordPath(),coldBinding());
  return ledger.record && ledger.record->obligations.size()==1 &&
      ledger.record->obligations.front().targetMayExist && ledger.record->obligations.front().paths.empty();
 };
 const auto presentUntilFinal=[] {
  check(!inputHostStart() && continuation::state.pending && continuation::state.coldPasses==1 && unhideCalls==0,
      "first startup observation retains both duties and schedules the admitted request");
  resume();
  check(continuation::state.coldPasses==2 && creates()==0 && unhideCalls==0,
      "second startup observation leaves visibility alone");
 };
 for(const auto* persona:{"elite","dualsense-edge","steamdeck"}) {
  seedPaired(std::string("startup-physical-fallback/")+persona,persona,false);
  presentUntilFinal();
  resume();
  check(!hiddenPresent && unhideCalls==1 && targetOnly(),
      "final observation clears only the same-run physical path and saves the unresolved target duty");
  check(creates()==0 && !continuation::state.pending && continuation::state.coldPasses==3 &&
      !inputHostTargetReturnHistorySettledLocked(),"returning the physical path does not authorize target creation");
  retainFacts();
 }
 for(const std::string outcome:{"success","failure","power-change"}) {
  seedPaired("startup-physical-fallback/gpd-"+outcome,"elite",true);
  presentUntilFinal();
  resume();
  check(!hiddenPresent && unhideCalls==1 && coldRepair::launches==1 && coldRepair::durable() &&
      g_msiNativeForegroundCyclePending && continuation::state.pending && continuation::state.coldPasses==2,
      "final pass spends one GPD root refresh and retains the durable duty while the helper runs");
  const auto observations=absenceCalls;
  resume();
  check(continuation::state.pending && continuation::state.coldPasses==2 && absenceCalls==observations &&
      creates()==0 && coldRepair::launches==1 && coldRepair::durable(),
      "pending owned helper neither spends another pass nor repeats device census or unhide");
  if(outcome=="power-change")++g_powerGeneration;
  coldRepair::controlledExit=5;
  coldRepair::terminal=outcome=="failure"?2:0;
  resume();
  if(outcome=="power-change") (void)msiColdReturnMaintainOwner("fixture-retired-power");
  if(outcome=="success") {
   check(targetOnly() && !g_coldReturnCycleOwned && continuation::state.coldPasses==3,
       "owned terminal success settles durable physical duty with the old target still present");
  } else {
   check(coldRepair::durable() && !targetOnly(),
       "helper failure and power retirement preserve the durable return duty");
  }
  check(!continuation::state.pending && creates()==0 && unhideCalls==1 && coldRepair::launches==1,
      "terminal result cannot create a new target or grant another refresh");
  retainFacts();
 }
 seedPaired("startup-physical-fallback/gpd-reopen-with-durable-root","elite",true);
 {
  auto ledger=duty::Session::open(fixtureTargetReturnRecordPath(),coldBinding());
  coldRepair::need(ledger.ready(),"fresh process fixture opens durable return record before recovery");
  const auto physical=ledger.record()->obligations.front().origin;
  coldRepair::need(ledger.markMayHaveIssued(ledger.record()->revision,physical,root),
      "persist observed GPD root hide before modeling interruption after unhide");
 }
 hiddenPresent=false;
 census=Census::Absent;
 check(!inputHostStart() && continuation::state.pending && creates()==0 && coldRepair::durable() &&
     g_msiNativeForegroundCyclePending && coldRepair::launches==1 && unhideCalls==0,
     "after restart, virtual absence cannot consume the existing GPD refresh duty before helper terminal");
 coldRepair::terminal=0;
 resume();
 check(!coldRepair::durable() && inputHostTargetReturnHistorySettledLocked() && coldRepair::launches==1 &&
     !g_coldReturnCycleOwned && unhideCalls==0,"same helper success settles the durable visible root and absent target");
 retainFacts();
 coldRepairBootIdentity="windows-volatile-v2|{00000000-0000-0000-0000-000000000001}";
 for(const std::string outcome:{"present","absent","unknown"}) {
  seedPaired("startup-physical-fallback/fenced-elite-"+outcome,"steamdeck",false,true);
  census=outcome=="present"?Census::Present:outcome=="absent"?Census::Absent:Census::Unknown;
  presentUntilFinal();
  check(absenceCalls==0,"normal observation of a fenced target avoids a PnP scan");
  resume();
  const bool observed=outcome!="unknown";
  check(absenceCalls==1 && unhideCalls==(observed?1u:0u) && targetOnly()==observed,
      "real final startup pass returns the physical key only after a known census");
  const auto sidePath=(fspath::path(fixtureTargetReturnRecordPath()).parent_path()/L"elite-create-witness.json").wstring();
  const auto side=duty::load(sidePath,coldBinding(),duty::RecordRole::EliteWitness);
  check(side.record && side.record->eliteReclaim==duty::EliteReclaimState::MayHaveIssued &&
      !continuation::state.pending && creates()==0 && !runtime::win5EliteReclaimWork,
      "returning the physical key preserves the Elite fence and never submits another uninstall or Host");
  retainFacts();
 }
 for(const std::string mode:{"present","pending-fence","unknown","live-writer","cancel","refresh-failed","startup-off"}){
  const bool startup=mode=="startup-off";
  const bool blocked=mode=="unknown" || mode=="live-writer" || mode=="cancel";
  coldRepairBootIdentity="windows-volatile-v2|{00000000-0000-0000-0000-000000000001}";
  seedPaired("off-physical-fallback/elite-"+mode,"elite",true,true);
  // A different boot gives the legitimate historical proof an observe-only
  // route. Both cases exclude every real SDK worker from this offline test.
  if(mode!="pending-fence")coldRepairBootIdentity="windows-volatile-v2|{00000000-0000-0000-0000-000000000002}";
  g_startupInputState=Startup::Failed;
  g_realStickTest.virtualTargetEnabled=false;
  g_realStickTest.virtualTargetPersona="disabled";
  if(mode=="unknown")census=Census::Unknown;
  if(mode=="live-writer")hostState=duty::process::State::Alive;
  {
   std::lock_guard<InputHostMutex> lock(g_inputHostMx);
   coldRepair::need(runtime::open(),"open paired old Elite duties before OFF");
  }
  coldRepair::need(inputHostPerformColdStartupReturn(startup) && continuation::state.pending,
      "OFF enters the actual cold continuation without a new Host");
  const auto request=continuation::state.requestId;
  const auto deadline=continuation::state.deadline;
  resume();
  check(continuation::state.coldPasses==2 && !unhideCalls && !coldRepair::launches,
      "nonfinal OFF observations leave the paired physical duty intact");
  if(mode=="cancel")g_virtualStartProtection.cancel(startProtectionClock);
  resume();
  if(blocked){
   check(hiddenPresent && !unhideCalls && !coldRepair::launches && !targetOnly(),
       "OFF requires a known census, retired owner and a live request before physical fallback");
  }else{
   check(unhideCalls==1 && !hiddenPresent && coldRepair::launches==1 && coldRepair::durable() &&
       g_msiNativeForegroundCyclePending && continuation::state.pending && continuation::state.coldPasses==2,
       "final OFF restores the recorded root while a stale Elite target remains");
   coldRepair::controlledExit=5;
   coldRepair::terminal=mode=="refresh-failed"?2:0;
   resume();
   check(coldRepair::launches==1 && unhideCalls==1 &&
        (mode=="refresh-failed"?coldRepair::durable():targetOnly()),
       "OFF settles only the physical duty on success and preserves it on refresh failure");
  }
  check(request==continuation::state.requestId && deadline==continuation::state.deadline &&
       !continuation::state.pending && hasOld() && !creates() && !runtime::win5EliteReclaimWork &&
       inputHostConfiguredPersona()=="disabled" && !inputHostTargetReturnHistorySettledLocked(),
       "OFF keeps unresolved target, original budget and user selection without starting a Host");
  retainFacts();
 }
 coldRepairBootIdentity.clear();
 for(const auto* persona:{"elite","dualsense-edge","steamdeck"}) {
  seedPaired(std::string("startup-physical-fallback/after-target-commit-")+persona,persona,false);
  {
   auto ledger=duty::Session::open(fixtureTargetReturnRecordPath(),coldBinding());
   coldRepair::need(ledger.ready() && ledger.record()->obligations.size()==2,
       "open the physical and target duties before modeling reclaimer completion");
   const auto target=ledger.record()->obligations.back().origin;
   coldRepair::need(ledger.consumeOrigin(ledger.record()->revision,target),
       "the previous reclaimer has removed only the target duty");
  }
  presentUntilFinal();
  resume();
  const auto ledger=duty::load(fixtureTargetReturnRecordPath(),coldBinding());
  check(!hiddenPresent && unhideCalls==1 && ledger.record && ledger.record->obligations.empty(),
      "another present virtual endpoint cannot keep the recorded physical key hidden");
  check(creates()==0 && !continuation::state.pending && continuation::state.coldPasses==3,
      "physical-only recovery leaves the final virtual start decision deferred");
  retainFacts();
 }
 coldSettingsRoundTripCases();
 coldSetupReadinessCases();
 postHideNoSlotCases();
 g_startupInputState=previousStartup;
 path=previousPath;
 root=previousRoot;
}

static void coldRepairObserveGeneric(const char* tag){if(std::string_view(tag)=="work")++coldRepair::work;else ++coldRepair::maint;{std::lock_guard lock(coldRepair::observedMx);}coldRepair::observed.notify_all();}
static unsigned long coldRepairHelperExit(){return coldRepair::controlledExit;}
static void coldRepairObservePsReopenTrace(const std::string& entry){
 if(entry=="pipe:HELLO"&&!cases.back().contains("physicalSourceReadAfterColdRefresh")){
  // Cold refresh invalidates source admission. Feed the same fresh, offline
  // four-slot scan used by the GPD pre-hide fixture; never set an admitted bit.
  auto& row=cases.back();
  std::cerr<<"PS cold reopen: HELLO, publishing returned physical source"<<std::endl;
  row["physicalSourceReadAfterColdRefresh"]=fullPipeReadPhysicalSourceForElite(false,true);
  std::cerr<<row.at("physicalSourceReadAfterColdRefresh").dump()<<std::endl;
  coldRepair::need(g_xinputPhysicalSourceLocked&&g_xinputPhysicalSourceMask==1&&xinputPhysicalConnectedMask()==1,
      "fixture returned an admissible physical source after cold refresh");
  return;
 }
 if(entry!="create-process"&&entry!="pipe:PREPARE_TARGET")return;
 const auto disk=cold131::duty::load(fixtureTargetReturnRecordPath(),coldBinding());
 const auto view=g_virtualStartProtection.view(startProtectionClock);
 auto& rows=cases.back()["reopenBoundaries"];
 rows.push_back({{"entry",entry},{"recordReadable",!!disk.record},{"revision",disk.record?disk.record->revision:0},
                 {"oldDutyPresent",disk.record&&coldRepair::psReopenOldDuty(*disk.record)},
                 {"persona",inputHostConfiguredPersona()},{"ticket",view.requestId},
                 {"deadline",startProtectionClock+view.remainingMs},{"fallbackAttempts",view.fallbackAttempts},
                 {"executingTicket",g_inputHostSwitchRecoveryStartRequestId},{"executingDeadline",g_inputHostSwitchRecoveryStartDeadline}});
 std::cerr<<rows.back().dump()<<std::endl;
}
static void coldRepairObservePsReopenProgress(const char* event,const nlohmann::json& detail){
 const std::string_view name=event?event:"";
 if(name.starts_with("input-host-")||name.starts_with("gamepad-physical-source"))
  std::cerr<<json{{"event",name},{"clock",startProtectionClock},{"detail",detail}}.dump()<<std::endl;
}
static bool coldRepairPsReopenApply(const std::string& transaction,bool powerCycle){
 const bool prior=fixtureFullPipe;
 struct Restore {bool prior;~Restore(){fixtureFullPipe=prior;}} restore{prior};
 fixtureFullPipe=true;
 const bool ok=fixtureGpdPostHideApply(transaction,powerCycle);
 // A different helper belongs to ordinary new-Start post-hide, not to the
 // old cold return. Exercise the production optional-refresh skip here.
 g_msiNativeForegroundTestIo.xusbInventory=[](const HidHidePhysicalIdentity&){return MsiNativeForegroundXusbInventory{};};
 cases.back()["successorHideJournalModeled"]=ok;
 return ok;
}
static void coldRepairWriteResult(const wchar_t* file,const json& value){
 HANDLE h=CreateFileW(file,GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
 if(h==INVALID_HANDLE_VALUE)throw std::runtime_error("result exists or exclusive creation failed");
 json receipt=value;
 receipt["selection"]=coldRepair::selectedCase;receipt["caseCount"]=cases.size();receipt["assertionTrace"]=assertionTrace;
 receipt["controlledHelperIo"]=true;receipt["helperTerminalQueryFactsSource"]="controlled-test-only-helper-terminal-leaf";
 receipt["fullStartHostQualified"]=false;receipt["realRun15MappingQualified"]=false;receipt["realHelperJobRetirementQualified"]=false;receipt["actualSdkCyclePortExecuted"]=false;receipt["externalInputDeliveryProven"]=false;
 const auto bytes=receipt.dump(2)+"\n";DWORD written=0;const bool ok=WriteFile(h,bytes.data(),static_cast<DWORD>(bytes.size()),&written,nullptr)!=FALSE&&written==bytes.size();const bool closed=CloseHandle(h)!=FALSE;
 if(!ok||!closed)throw std::runtime_error("exclusive result write incomplete");
}

#include "foreground_matrix.inc"

int wmain(int argc,wchar_t** argv){
 if(argc==3)return originalColdFixtureEntry(argc,argv); // original default group unchanged
 if(argc!=4)return 2;
 const std::wstring selected=argv[3];
 if(selected==L"original-cold-environment")return originalColdFixtureEntry(3,argv);
 const bool known=selected==L"foreground-matrix"||selected==L"lock-route"||selected==L"typed-preio"||selected==L"baseline-repro"||selected==L"failed-duty-successor"||selected==L"pending-zero-absence"||selected==L"supplement"||selected==L"off-same-root-late-target"||selected==L"win5-off-root-return-foreground"||
  selected==L"durable-write-marker"||selected==L"durable-read-marker"||selected==L"durable-write-unhide"||selected==L"durable-read-unhide"||selected==L"durable-write-helper"||selected==L"durable-read-helper";
 const bool absentFirst=selected==L"win5-ps-cold-reopen-absent-first";
 if(!known&&selected!=L"win5-ps-cold-reopen"&&!absentFirst){std::cerr<<"unknown explicit cold case\n";return 2;}
 try{coldRepair::selectedCase=W2U(selected);g_yemanccDataDir=argv[1];g_appDataDir=argv[1];fspath::create_directories(g_yemanccDataDir);
  if(selected==L"win5-ps-cold-reopen"||absentFirst)coldRepair::selectedPsColdReopen(absentFirst);
  else if(selected==L"off-same-root-late-target")coldRepair::offSameRootLateTarget();
  else if(selected==L"win5-off-root-return-foreground")coldRepair::win5OffRootReturnForeground();
  else if(selected==L"foreground-matrix")isolationMatrix::run();
  else if(selected==L"lock-route")coldRepair::locks();else if(selected==L"typed-preio")coldRepair::typed();else if(selected==L"baseline-repro")coldRepair::baselineRepro();else if(selected==L"failed-duty-successor")coldRepair::failedDutySuccessor();else if(selected==L"pending-zero-absence")coldRepair::pendingZeroAbsence();else if(selected==L"supplement")coldRepair::supplemental();else if(selected.rfind(L"durable-write-",0)==0)coldRepair::cutWriter(W2U(selected.substr(14)),argv[2]);else if(selected.rfind(L"durable-read-",0)==0)coldRepair::cutReader(W2U(selected.substr(13)));else throw std::runtime_error("unknown explicit private case");
  const bool ok=failures.empty()&&forbiddenIo==0;json result={{"status",ok?"PASS":"FAIL"},{"cases",cases},{"checks",checks},{"failures",failures},{"forbiddenIo",forbiddenIo},{"scope","actual cold coordinator/record/continuation and real mutexes; controlled synthetic helper endpoint"},{"fullStartHostQualified",false},{"realRun15MappingQualified",false},{"realHelperJobRetirementQualified",false},{"externalInputDeliveryProven",false}};coldRepairWriteResult(argv[2],result);return ok?0:1;
 }catch(const std::exception& e){coldRepairWriteResult(argv[2],json{{"status",failures.empty()?"INCOMPLETE":"FAIL"},{"exception",e.what()},{"cases",cases},{"failures",failures}});return 3;}
}
