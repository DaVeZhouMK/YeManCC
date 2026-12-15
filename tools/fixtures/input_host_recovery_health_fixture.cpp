// Inert native health adapter harness. Production blocks are inserted verbatim.
#include "json.hpp"
#include "input_host_recovery_health.h"
#include "sleep_recovery_diagnostics.h"
#include "input_frame_submission.h"
#include "legion_motion_source.h"
#include "windows_motion_submission.h"
#include "touch_haptic_dispatch.h"
#include "game_feedback_receipt.h"
#include "HcControllerInputCapabilityCatalog.h"
#include "sleep_power_state.h"
#include <atomic>
#include <cstdint>
#include <functional>
#include <iostream>
#include <mutex>
#include <memory>
#include <string>
#include <vector>
using json=nlohmann::json;using ULONGLONG=unsigned long long;using InputHostMutex=std::mutex;
// The health fixture never constructs or calls the shared-power owner.
namespace ymcc::inputHost::sharedPower {class Scope;}
static ULONGLONG fakeNow=100;static ULONGLONG GetTickCount64(){return fakeNow;}
static std::atomic<unsigned long long> fakePower{1},g_inputHostPresentationWorkGeneration{1},g_wakeKeptTargetGeneration{0};
static std::atomic<unsigned> g_xinputTopologyEpoch{1},g_xinputSlotIdentityEpoch{1};
static std::atomic<unsigned long long> g_msiMainSourceRevision{1};
static std::atomic<unsigned long long> g_msiFeedbackModeGeneration{0};
static auto currentPowerGeneration(){return fakePower.load();}
struct InputCaptureGamepadSnapshot {bool live=true;unsigned connectedMask=1;std::string inputSource="xinput";unsigned long long readAttemptSequence=1,readPowerGeneration=1;ULONGLONG readStartedTick=100,readCompletedTick=100;unsigned readTopologyGeneration=1,readIdentityGeneration=1;bool readContextStable=true;unsigned long long readContinuityGeneration=0,readMsiSourceRevision=1;unsigned primarySlot=0;unsigned physicalReaderPid=0;unsigned long long readMsiModeGeneration=0,commonHidReportSequence=0,physicalReaderSequence=0;std::uint8_t readBindingOrdinal=0;std::uint64_t neptuneRevision=0;};
static InputCaptureGamepadSnapshot g_inputCaptureGamepadSnapshot;static const InputCaptureGamepadSnapshot* t_commonFrameSource=nullptr;static std::mutex g_inputCaptureGamepadSnapshotMx;
static std::mutex g_inputHostMx;static std::atomic<ULONGLONG> g_inputHostHealthySinceTick{0};
static ymcc::input::recoveryHealth::Window g_inputHostRecoveryHealth;static bool g_inputHostRecoveryHealthWasTracking=false;
static constexpr ULONGLONG kRecoveryHealthyCompleteMs=2000,kRecoveryCooldownMs=1000;
static std::atomic<bool> g_inputHostRecoveryPending{false},g_inputHostRecoveryTerminalLogged{false},g_inputHostRecoveryIntentReset{false},g_inputHostTupleHealPending{false};
static std::atomic<int> g_inputHostRecoveryEpisodeAttempts{2},g_inputHostRecoveryFallbackState{0};
static std::atomic<ULONGLONG> g_inputHostRecoveryDeferredUntil{0},g_inputHostRecoveryLastStartTick{0};
static unsigned long long g_inputHostEpoch=7,g_inputHostBoundPowerGeneration=1;static bool g_inputHostProcess=true,g_inputHostPrepared=true,g_inputHostNeutralized=true,g_inputHostTransportFault=false;
static std::atomic<bool> g_inputHostFaultHoldsStart{false},g_inputHostPowerAdmissionRevoked{false},g_externalPriorityVirtualSuspended{false},g_inputReady{true};
struct {bool enabled=true,virtualTargetEnabled=true;}g_realStickTest;
static std::atomic<bool> g_inputHostRequestedPersonaMatchesBound{true};
enum class PowerLifecycle{Ready,Suspended};static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static int personaCopies=0;static std::string configuredPersona="elite",boundPersona="elite";static const char* inputHostPersona(){return configuredPersona.c_str();}static std::string inputHostBoundPersonaValue(){personaCopies++;return boundPersona;}
static bool exitFence=false,writerAllowed=true,releaseWindow=false;static bool inputHostExitFenceRaised(){return exitFence;}static bool sgVirtualWriterAllowedNow(){return writerAllowed;}static bool physicalReleaseWindowActive(){return releaseWindow;}
static bool fakeMsiBoard=true,fakeMsiEligible=true;static bool msiClawKnownBoardAuthority(){return fakeMsiBoard;}static std::atomic<bool> g_msiDinputRouteDinputArmed{false};static bool msiDinputMainSourceEligible(){return fakeMsiEligible;}static bool msiControllerRepairScope(){return g_msiDinputRouteDinputArmed.load()&&msiClawKnownBoardAuthority();}static bool msiControllerNeutralCleanupAllowed(bool semanticNeutral){return semanticNeutral&&msiClawKnownBoardAuthority();}
namespace ymcc::screenpads {
enum class NativeTransportReason { Unspecified, SourceSuppressed };
static void observeNativeTransport(unsigned long long,bool,NativeTransportReason=NativeTransportReason::Unspecified){}
}
static int queueCalls=0,ackCalls=0;static std::vector<json> logs;static void appendNativeLifecycleLog(const char*,const json& row){logs.push_back(row);}static bool inputHostQueueLifecycleWork(const char*){queueCalls++;return true;}
enum class InputHostRecoveryAdmission{Allowed,DeferredPower,Cancelled,BudgetExhausted};static InputHostRecoveryAdmission inputHostRecoveryAdmissionLocked(){return InputHostRecoveryAdmission::Allowed;}
static bool g_inputHostActive=true;static std::string g_inputHostLifecycle="ready";
// Other lifecycle consumers are separate tests. Their queues are inactive here;
// this harness executes health settlement, never Stop, reopen or target return.
static std::atomic<bool> g_inputHostSwitchVerificationPending{false},g_inputHostSwitchExecutionReturnPending{false},g_inputHostSwitchRecoveryPending{false},g_inputHostRuntimeRecoveryPending{false};
static std::string g_inputHostRunId="health-fixture",g_inputHostHostInstanceId="inert-host";
static std::atomic<unsigned long long> g_inputHostVirtualIntentRevision{1};
static void inputHostSwitchExecutionReturnMaintenanceLocked(){}
static void inputHostSwitchRecoveryMaintenanceLocked(){}
static void inputHostRuntimeRecoveryMaintenanceLocked(){}
static void inputHostRecoveryFallbackMaintenanceLocked(){}
static void inputHostSwitchVerificationMaintenanceLocked(){}
static bool inputHostTupleRecoveryMaintenanceLocked(std::string&){return false;}
// Diagnostic sink only; it is not the production writer-identity consumer.
static json inputHostRecoveryEpisodeLogRecord(const json&,unsigned long long,const std::string&,const std::string&,unsigned long long,unsigned long long,unsigned long long,unsigned long long){return json::object();}
// This fixture supplies an Elite target; the Win5 retained Steam Deck policy
// is tested separately. Keep the current proof implementation in this fixture.
static const auto& g_inputHostBoundPersona=boundPersona;
static bool inputHostWin5KeptSteamDeckWake(const std::string&){return false;}
static std::atomic<unsigned long long> g_sharedPowerSuspendSerial{0},g_wakeKeptTargetSuspendSerial{0};
@@WAKE_BINDING@@
// Downstream serial feedback is outside health settlement; no output worker runs.
static void gamepadSerialRevokeGameFeedback() {}
@@FRAME_CONTEXT@@
static ymcc::input::frameSubmission::ReadProgress g_inputHostReadProgress;
// Feedback dispatch is an inert downstream terminal; health tests do not drive motors.
static void nativeSubmitGameFeedbackFrame(const InputFrameSubmission&,bool) {}
// The health cases supply no motion. Fail closed if a Legion sample is accidentally attached.
static bool legionMotionSubmissionCurrent(const ymcc::legion_motion::Sample&,ULONGLONG) noexcept {return false;}
@@STANDARD_INPUT_BINDER@@
// Fixtures that overwrite canonical facts model a new publication, not a mutation of an owned read.
static void fixtureRestampPublishedSource(){
#ifdef HEALTH_STAMPED_READ_BINDING
 g_inputCaptureGamepadSnapshot.readBindingOrdinal=inputCaptureReadBindingOrdinal(inputCaptureBindStandardInput(&g_inputCaptureGamepadSnapshot));
#endif
}
@@SOURCE_GATE@@
@@HELPERS@@
@@MAINTENANCE@@
static json frame(bool semanticNeutral=false,bool physicalSourceAdmitted=true,const std::function<void()>& afterCapture={}){
 const auto held=g_inputCaptureGamepadSnapshot;t_commonFrameSource=&held;
 @@FRAME_LOCAL@@
 @@SUPPRESS@@
 if(suppressPublication){t_commonFrameSource=nullptr;return {};}
 std::lock_guard<std::mutex> hostLock(g_inputHostMx);
 @@REQUEST@@
 if(afterCapture)afterCapture();ackCalls++;
 @@ACK@@
 t_commonFrameSource=nullptr;return {};
}
static unsigned long long readSequence=1;
static void source(ULONGLONG time,bool live=true,const char* route="xinput",unsigned readerPid=0){fakeNow=time;
 @@PRODUCER_PREVIOUS@@
g_inputCaptureGamepadSnapshot={live,live?1u:0u,live?route:"none",++readSequence,fakePower.load(),time,time,g_xinputTopologyEpoch.load(),g_xinputSlotIdentityEpoch.load(),true};
 g_inputCaptureGamepadSnapshot.readMsiSourceRevision=g_msiMainSourceRevision.load(std::memory_order_acquire);
 g_inputCaptureGamepadSnapshot.readMsiModeGeneration=g_msiFeedbackModeGeneration.load(std::memory_order_acquire);
 g_inputCaptureGamepadSnapshot.physicalReaderPid=readerPid;
 g_inputCaptureGamepadSnapshot.commonHidReportSequence=live&&std::string(route)=="xinput-hid"?readSequence:0;
 g_inputCaptureGamepadSnapshot.physicalReaderSequence=live&&readerPid&&std::string(route)=="rog-medium-xinput"?readSequence:0;
 @@PRODUCER_COMMIT@@
}
static void reset(){g_msiMainSourceRevision=1;fakeMsiBoard=true;fakeMsiEligible=true;g_msiDinputRouteDinputArmed=false;fakeNow=100;fakePower=1;g_xinputTopologyEpoch=1;g_xinputSlotIdentityEpoch=1;g_inputHostPresentationWorkGeneration=1;g_inputHostEpoch=7;g_inputHostBoundPowerGeneration=1;g_inputHostProcess=g_inputHostPrepared=g_inputHostNeutralized=true;g_inputHostTransportFault=false;g_inputHostFaultHoldsStart=false;g_inputHostPowerAdmissionRevoked=false;g_externalPriorityVirtualSuspended=false;g_inputReady=true;g_realStickTest={true,true};g_powerLifecycle=PowerLifecycle::Ready;configuredPersona=boundPersona="elite";exitFence=false;writerAllowed=true;releaseWindow=false;g_inputHostRecoveryPending=false;g_inputHostTupleHealPending=false;g_inputHostRecoveryEpisodeAttempts=2;g_inputHostRecoveryTerminalLogged=true;g_inputHostRecoveryIntentReset=false;g_inputHostRecoveryFallbackState=0;g_inputHostRecoveryDeferredUntil=0;g_inputHostRecoveryLastStartTick=0;g_inputHostHealthySinceTick=0;g_inputHostRecoveryHealth.clear();g_inputHostRecoveryHealthWasTracking=false;personaCopies=0;queueCalls=ackCalls=0;logs.clear();g_wakeKeptTargetGeneration=0;g_msiFeedbackModeGeneration=0;
#ifdef HEALTH_WAKE_BINDING
 g_inputHostRecreatedWakePowerProof={};
#endif
 source(100);}
static json cases=json::array(),checks=json::array();static void expect(const char* name,json actual,json expected){checks.push_back({{"name",name},{"actual",actual},{"expected",expected},{"passed",actual==expected}});}static void finish(const std::string& name,bool witness=false){bool pass=true;for(const auto& c:checks)pass=pass&&c["passed"].get<bool>();cases.push_back({{"name",name},{"regressionWitness",witness},{"passed",pass},{"checks",checks},{"healthySince",g_inputHostHealthySinceTick.load()},{"attempts",g_inputHostRecoveryEpisodeAttempts.load()},{"ackCalls",ackCalls}});checks=json::array();}
int main(){
#if HEALTH_FIXED
 {
  InputCaptureGamepadSnapshot deck{};
  deck.inputSource="neptune-hid";deck.connectedMask=0;
  expect("Deck recovery refuses a source name without a reader",inputHostRecoveryHealthSource(&deck,true).live,false);
  deck.neptuneRevision=23;
  const auto owner=inputHostRecoveryHealthSource(&deck,true);
  expect("Deck recovery has an independent reader",owner.live&&owner.incarnation==23&&std::string(ymcc::input::recoveryHealth::routeName(owner.route))=="neptune-hid",true);
  expect("Deck neutral never validates recovery",inputHostRecoveryHealthSource(&deck,false).live,false);
  deck.connectedMask=1;
  expect("Deck recovery rejects XInput splicing",inputHostRecoveryHealthSource(&deck,true).live,false);
 }
#endif
 reset();frame();source(150,false);frame(false,false);fakeNow=3000;inputHostRecoveryMaintenanceTick();expect("source absence clears health",g_inputHostHealthySinceTick.load(),0);expect("single ACK then disconnect does not refund budget",g_inputHostRecoveryEpisodeAttempts.load(),2);finish("single-ACK-source-none-no-new-ACK",true);
 reset();frame();fakeNow=8000;inputHostRecoveryMaintenanceTick();expect("time alone does not refund budget",g_inputHostRecoveryEpisodeAttempts.load(),2);finish("one-ACK-wall-clock-only",true);
 reset();frame();source(150);frame(false,true,[]{fakeNow=8000;});inputHostRecoveryMaintenanceTick();expect("delayed response covers read time not waiting time",g_inputHostRecoveryEpisodeAttempts.load(),2);finish("long-ACK-source-read-horizon",true);
 reset();frame();source(3000,false);frame(true,false);inputHostRecoveryMaintenanceTick();expect("semantic cleanup still sent",ackCalls,2);expect("source-none neutral cannot keep old health",g_inputHostRecoveryEpisodeAttempts.load(),2);finish("source-none-neutral-cleanup",true);
 for(const std::string bad:{"power","topology","identity","unstable","missing-read"}){
  reset();frame();source(3000);if(bad=="power")g_inputCaptureGamepadSnapshot.readPowerGeneration=99;if(bad=="topology")g_inputCaptureGamepadSnapshot.readTopologyGeneration=99;if(bad=="identity")g_inputCaptureGamepadSnapshot.readIdentityGeneration=99;if(bad=="unstable")g_inputCaptureGamepadSnapshot.readContextStable=false;if(bad=="missing-read")g_inputCaptureGamepadSnapshot.readAttemptSequence=0;frame();inputHostRecoveryMaintenanceTick();expect("stale/unknown real-source proof cannot refund budget",g_inputHostRecoveryEpisodeAttempts.load(),2);finish("stale-source-"+bad,true);
 }
 for(const std::string changed:{"host","power","intent","topology","identity"}){
  reset();frame();if(changed=="host")g_inputHostEpoch++;if(changed=="power"){fakePower++;g_inputHostBoundPowerGeneration=fakePower.load();}if(changed=="intent")g_inputHostPresentationWorkGeneration++;if(changed=="topology")g_xinputTopologyEpoch++;if(changed=="identity")g_xinputSlotIdentityEpoch++;source(3000);frame();inputHostRecoveryMaintenanceTick();expect("new generation restarts rather than inherits old timer",g_inputHostRecoveryEpisodeAttempts.load(),2);if(changed=="power"){
  reset();fakePower=2;source(100);frame();source(1100);frame();source(2200);frame();inputHostRecoveryMaintenanceTick();expect("old protocol power without wake proof cannot settle",g_inputHostRecoveryEpisodeAttempts.load(),2);
  g_wakeKeptTargetGeneration=2;source(2300);frame();source(3300);frame();source(4400);frame();inputHostRecoveryMaintenanceTick();expect("owned kept proof accepts current power sources",g_inputHostRecoveryEpisodeAttempts.load(),0);
#ifdef HEALTH_WAKE_BINDING
  reset();fakePower=2;g_inputHostRecreatedWakePowerProof={g_inputHostEpoch+1,2};source(100);frame();source(1100);frame();source(2200);frame();inputHostRecoveryMaintenanceTick();expect("wrong-epoch recreated proof cannot settle",g_inputHostRecoveryEpisodeAttempts.load(),2);
  g_inputHostRecreatedWakePowerProof={g_inputHostEpoch,2};source(2300);frame();source(3300);frame();source(4400);frame();inputHostRecoveryMaintenanceTick();expect("same-epoch recreated proof accepts current power sources",g_inputHostRecoveryEpisodeAttempts.load(),0);
#endif
 }
 finish("new-context-"+changed,true);
 }
 for(const std::string changed:{"off","persona","power-revoked","host-not-ready"}){
  reset();frame();source(3000);if(changed=="off")g_realStickTest.virtualTargetEnabled=false;if(changed=="persona")configuredPersona="xbox360";if(changed=="power-revoked")g_inputHostPowerAdmissionRevoked=true;if(changed=="host-not-ready")g_inputHostPrepared=false;inputHostRecoveryMaintenanceTick();expect("current target/power/Host gate blocks completion",g_inputHostRecoveryEpisodeAttempts.load(),2);finish("maintenance-context-"+changed,true);
 }
 // Normal source readings may have identical buttons/payload forever. No
 // comparison with a prior input hash or key press is used for health.
 reset();frame();source(1100);frame();source(2200);frame();inputHostRecoveryMaintenanceTick();expect("unchanged real input with receipts completes",g_inputHostRecoveryEpisodeAttempts.load(),0);finish("idle-same-payload-valid-read-and-ACK");
 reset();frame();source(150,false);frame(false,false);source(4000);frame();inputHostRecoveryMaintenanceTick();expect("source recovery cannot inherit old elapsed window",g_inputHostRecoveryEpisodeAttempts.load(),2);source(4500);source(5100);source(5700);source(6100);frame();inputHostRecoveryMaintenanceTick();expect("returned source accumulates fresh health",g_inputHostRecoveryEpisodeAttempts.load(),0);finish("source-return-new-window",true);
 reset();frame();source(700);source(1300);source(1900);source(2300);inputHostRecoveryMaintenanceTick();expect("dedupe is not source loss",g_inputHostHealthySinceTick.load()!=0,true);expect("dedupe does not manufacture a newer receipt horizon",g_inputHostRecoveryEpisodeAttempts.load(),2);frame();inputHostRecoveryMaintenanceTick();expect("sparse fresh receipt may close without frequency threshold",g_inputHostRecoveryEpisodeAttempts.load(),0);finish("dedup-or-sparse-ACK-no-disconnect",true);
 reset();frame();fakeNow=5000;frame();inputHostRecoveryMaintenanceTick();expect("reused source snapshot cannot extend coverage",g_inputHostRecoveryEpisodeAttempts.load(),2);expect("expired reader evidence clears health",g_inputHostHealthySinceTick.load(),0);finish("reused-read-no-fabricated-progress",true);cases.back()["readerGapWitness"]=true;
 reset();frame();fakeNow=1800;inputHostRecoveryMaintenanceTick();expect("cached live snapshot expires without a live=false write",g_inputHostHealthySinceTick.load(),0);finish("stale-cached-live-source",true);cases.back()["readerGapWitness"]=true;
 reset();frame();fakeNow=3000;frame();inputHostRecoveryMaintenanceTick();expect("ACK cannot refresh cached source",g_inputHostHealthySinceTick.load(),0);finish("stale-cached-source-with-new-ACK",true);cases.back()["readerGapWitness"]=true;
 reset();frame();source(4100);frame();inputHostRecoveryMaintenanceTick();expect("long reader stop is not healthy coverage",g_inputHostRecoveryEpisodeAttempts.load(),2);source(5100);frame();source(6200);frame();inputHostRecoveryMaintenanceTick();expect("fresh reads after restart can later close",g_inputHostRecoveryEpisodeAttempts.load(),0);finish("reader-long-stop-and-recovery",true);cases.back()["readerGapWitness"]=true;
 reset();frame();source(4200);g_inputCaptureGamepadSnapshot.readStartedTick=100;frame();inputHostRecoveryMaintenanceTick();expect("long canonical call cannot appear fresh at its end",g_inputHostRecoveryEpisodeAttempts.load(),2);finish("long-blocked-canonical-read",true);cases.back()["readerGapWitness"]=true;
 reset();frame();g_inputHostHealthySinceTick=0;source(3000);frame();inputHostRecoveryMaintenanceTick();expect("external fault reset restarts pure state",g_inputHostRecoveryEpisodeAttempts.load(),2);finish("existing-fault-reset-synchronizes-window",true);
 reset();frame();source(3000);frame(false,true,[]{g_inputHostPowerAdmissionRevoked=true;});inputHostRecoveryMaintenanceTick();expect("power revocation during ACK cannot complete",g_inputHostRecoveryEpisodeAttempts.load(),2);finish("power-revoked-during-receipt",true);
 reset();source(200);frame(true,true);fakeNow=5000;inputHostRecoveryMaintenanceTick();expect("neutral cleanup is not faulted",ackCalls,1);expect("semantic neutral cannot start health",g_inputHostHealthySinceTick.load(),0);expect("semantic neutral does not refund budget",g_inputHostRecoveryEpisodeAttempts.load(),2);finish("semantic-neutral-remains-deliverable");
 reset();frame();source(2200);frame();g_inputHostRecoveryPending=true;inputHostRecoveryMaintenanceTick();expect("pending recovery cannot close budget",g_inputHostRecoveryEpisodeAttempts.load(),2);finish("pending-recovery-retains-budget");
 reset();frame();source(2200);frame();g_inputHostTupleHealPending=true;inputHostRecoveryMaintenanceTick();expect("pending tuple heal cannot close budget",g_inputHostRecoveryEpisodeAttempts.load(),2);finish("pending-tuple-retains-budget");

 reset();g_msiDinputRouteDinputArmed=true;
 for(const ULONGLONG t:{100ULL,1100ULL,2200ULL}){source(t,true,"msi-dinput");g_inputCaptureGamepadSnapshot.connectedMask=0;
#if HEALTH_FIXED
 expect("authorized MSI canonical route allows zero slot mask",inputHostRecoveryHealthSource(&g_inputCaptureGamepadSnapshot,true).live,true);
#endif
 frame();}
 inputHostRecoveryMaintenanceTick();expect("legal MSI zero-mask reads and receipts can close",g_inputHostRecoveryEpisodeAttempts.load(),0);finish("MSI-canonical-zero-slot-mask");cases.back()["candidateGapWitness"]=true;
 reset();g_msiDinputRouteDinputArmed=true;source(100,true,"msi-dinput");frame();source(1100,true,"msi-dinput");frame();g_msiMainSourceRevision=2;source(2100,true,"msi-dinput");frame();inputHostRecoveryMaintenanceTick();expect("new MSI reader cannot settle old recovery budget",g_inputHostRecoveryEpisodeAttempts.load(),2);source(3100,true,"msi-dinput");frame();source(4100,true,"msi-dinput");frame();inputHostRecoveryMaintenanceTick();expect("new MSI reader fresh accepted window can settle",g_inputHostRecoveryEpisodeAttempts.load(),0);json healthyReceipt=json::object();for(const auto& row:logs)if(row.contains("proofScope"))healthyReceipt=row;expect("ordinary healthy receipt names actual reader",healthyReceipt.value("sourceRoute",std::string{}),"msi-dinput");expect("ordinary healthy receipt binds new source revision",healthyReceipt.value("sourceIncarnation",0ULL),2);expect("ordinary healthy receipt keeps continuity proof",healthyReceipt.value("sourceContinuity",0ULL)!=0,true);reset();g_msiDinputRouteDinputArmed=true;source(100,true,"msi-dinput");frame();source(1100,true,"msi-dinput");frame();g_msiFeedbackModeGeneration=2;
 expect("old MSI mode read is revoked before next canonical sample",inputHostRecoveryHealthSource(&g_inputCaptureGamepadSnapshot,true).live,false);
 source(2200,true,"msi-dinput");frame();inputHostRecoveryMaintenanceTick();expect("new MSI mode cannot inherit accepted health",g_inputHostRecoveryEpisodeAttempts.load(),2);
 source(3200,true,"msi-dinput");frame();source(4300,true,"msi-dinput");frame();inputHostRecoveryMaintenanceTick();expect("new MSI mode fresh window can later settle",g_inputHostRecoveryEpisodeAttempts.load(),0);
 finish("MSI-republish-cannot-settle-old-episode");
 for(const std::string kind:{"MSI-unauthorized-board","MSI-route-not-armed","MSI-main-not-eligible","XInput-zero-mask","virtual-loop-zero-mask","unknown-source-name","real-source-none"}){
  reset();source(100);g_inputCaptureGamepadSnapshot.inputSource="msi-dinput";g_inputCaptureGamepadSnapshot.connectedMask=0;g_msiDinputRouteDinputArmed=true;
  if(kind=="MSI-unauthorized-board")fakeMsiBoard=false;
  if(kind=="MSI-route-not-armed")g_msiDinputRouteDinputArmed=false;
  if(kind=="MSI-main-not-eligible")fakeMsiEligible=false;
  if(kind=="XInput-zero-mask"||kind=="virtual-loop-zero-mask")g_inputCaptureGamepadSnapshot.inputSource="xinput";
  if(kind=="unknown-source-name"){g_inputCaptureGamepadSnapshot.inputSource="unknown";g_inputCaptureGamepadSnapshot.connectedMask=1;}
  if(kind=="real-source-none"){g_inputCaptureGamepadSnapshot.inputSource="none";g_inputCaptureGamepadSnapshot.live=false;}
  fixtureRestampPublishedSource();
#if HEALTH_FIXED
  expect("route/authority/mask contract excludes unproven source",inputHostRecoveryHealthSource(&g_inputCaptureGamepadSnapshot,true).live,false);
#else
  expect("pre-helper baseline lacks this projection contract",true,true);
#endif
  finish(kind);cases.back()["candidateGapWitness"]=true;
 }
 for(const std::string family:{"XInput","ROG","GPD","legacy-XInput-fallback"}){
  reset();fakeMsiBoard=false;for(const ULONGLONG t:{100ULL,1100ULL,2200ULL}){source(t,true,family=="legacy-XInput-fallback"?"xinput-any-connected":"xinput");frame();}inputHostRecoveryMaintenanceTick();expect("normal non-MSI canonical source remains accepted",g_inputHostRecoveryEpisodeAttempts.load(),0);if(family=="ROG"){
  for(const char* route:{"rog-hid-raw","rog-medium-xinput"}){reset();fakeMsiBoard=false;for(const ULONGLONG t:{100ULL,1100ULL,2200ULL}){source(t,true,route,std::string(route)=="rog-medium-xinput"?17u:0u);frame();}inputHostRecoveryMaintenanceTick();expect("current ROG raw or medium source settles fresh receipts",g_inputHostRecoveryEpisodeAttempts.load(),0);}
  reset();source(100,true,"rog-medium-xinput",0);expect("medium reader without PID remains unproven",inputHostRecoveryHealthSource(&g_inputCaptureGamepadSnapshot,true).live,false);
  reset();source(100,true,"rog-medium-xinput",17);frame();source(1100,true,"rog-medium-xinput",17);frame();source(2200,true,"rog-medium-xinput",18);frame();inputHostRecoveryMaintenanceTick();expect("replacement medium reader cannot inherit prior health",g_inputHostRecoveryEpisodeAttempts.load(),2);source(3200,true,"rog-medium-xinput",18);frame();source(4300,true,"rog-medium-xinput",18);frame();inputHostRecoveryMaintenanceTick();expect("replacement medium reader can settle its own fresh window",g_inputHostRecoveryEpisodeAttempts.load(),0);
 }
 finish(family+"-normal-canonical");if(family=="legacy-XInput-fallback")cases.back()["candidateGapWitness"]=true;
 }

#if HEALTH_HAS_STANDARD_INPUT_BINDER
#if HEALTH_REUSES_FRAME_BINDING
 reset();g_msiDinputRouteDinputArmed=true;source(100,true,"msi-dinput");
 const auto heldMsi=g_inputCaptureGamepadSnapshot;
 const auto heldProvider=inputCaptureBindStandardInput(&heldMsi);
 expect("prebound MSI source starts eligible",inputHostRecoveryHealthSource(&heldMsi,true,&heldProvider).live,true);
 expect("neutral eligibility remains distinct",inputHostRecoveryHealthSource(&heldMsi,false,&heldProvider).live,false);
 g_msiFeedbackModeGeneration=2;
 expect("same provider binding cannot revive retired mode",inputHostRecoveryHealthSource(&heldMsi,true,&heldProvider).live,false);
 finish("held-provider-reuse-does-not-cache-MSI-authority");
#endif
 reset();fakeMsiBoard=false;
 for(const ULONGLONG t:{100ULL,1100ULL,2200ULL}){source(t,true,"rog-medium-xinput",17);g_inputCaptureGamepadSnapshot.physicalReaderSequence=0;fixtureRestampPublishedSource();expect("medium PID and mask without a physical read cannot prove health",inputHostRecoveryHealthSource(&g_inputCaptureGamepadSnapshot,true).live,false);frame();}
 expect("actual standard binder rejects medium reader without sequence",inputCaptureBindStandardInput(&g_inputCaptureGamepadSnapshot).kind()==ymcc::capabilities::controller::InputKind::None,true);
 inputHostRecoveryMaintenanceTick();expect("unproven medium reads cannot retain a healthy window",g_inputHostHealthySinceTick.load(),0);expect("unproven medium reads cannot settle recovery budget",g_inputHostRecoveryEpisodeAttempts.load(),2);finish("ROG-medium-PID-mask-without-read-sequence");
#endif

 reset();g_inputHostRecoveryEpisodeAttempts=0;g_inputHostRecoveryTerminalLogged=false;frame();source(700);source(1300);source(1900);source(2300);inputHostRecoveryMaintenanceTick();frame();expect("ordinary path adds no persona copies",personaCopies,0);expect("normal T1 timestamp remains available",g_inputHostHealthySinceTick.load()!=0,true);finish("no-recovery-lightweight-dedupe");cases.back()["candidateGapWitness"]=true;
 for(const bool terminal:{false,true}){
  reset();g_inputHostRecoveryEpisodeAttempts=0;g_inputHostRecoveryTerminalLogged=false;frame();source(700);source(1300);source(1900);source(2300);g_inputHostRecoveryEpisodeAttempts=terminal?0:1;g_inputHostRecoveryTerminalLogged=terminal;frame();expect("first recovery receipt establishes current source window",g_inputHostHealthySinceTick.load(),2300);expect("old normal timer cannot refund new episode",g_inputHostRecoveryEpisodeAttempts.load(),terminal?0:1);expect("tracking performs current persona verification",personaCopies>0,true);finish(terminal?"terminal-first-frame-tracks":"episode-first-frame-tracks",true);cases.back()["candidateGapWitness"]=true;
 }
 int failed=0,count=0;for(const auto& c:cases){if(!c["passed"].get<bool>())failed++;count+=static_cast<int>(c["checks"].size());}std::cout<<json{{"cases",cases},{"caseCount",cases.size()},{"checks",count},{"failedCases",failed},{"deviceIO",false},{"newThreads",false}}.dump(2)<<std::endl;return failed?1:0;
}
