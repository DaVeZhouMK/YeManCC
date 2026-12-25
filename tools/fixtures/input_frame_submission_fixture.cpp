// Inert OS/transport boundaries. Named production blocks are inserted verbatim.
#define NOMINMAX
#include <windows.h>
#include <Xinput.h>
#include "controller_hid_source_lane.h"
#include "controller_axis_calibration.h"
#include <wincrypt.h>
#include <charconv>
#include <cmath>
#include <limits>
#include <type_traits>
static ULONGLONG fixtureGetTickCount64();
#define GetTickCount64 fixtureGetTickCount64
#include "json.hpp"
#include "controller_persona.h"
#include "canonical_frame_fingerprint_memo.h"
#include "input_frame_submission.h"
#include "input_host_recovery_health.h"
#include "touch_haptic_dispatch.h"
#include "game_feedback_receipt.h"
#include "windows_motion_submission.h"
#include "legion_motion_source.h"
#include "neptune_gamepad.h"
#include "sony_dual_surface.h"
#include "msi_virtual_report_diagnostic.h"
#include "input_host_shared_power.h"
#include "input_host_compact_frame_reply.h"
#include "win5_menu_shortcut_policy.h"
#include <memory>
#include <atomic>
#include <cstring>
#include <functional>
#include <iostream>
#include <mutex>
#include <string>
#include <vector>
// Explicit policy facts; no installed application or output device is used.
static struct{bool enabled=true,virtualTargetEnabled=true;std::string virtualTargetPersona="steamdeck";
 bool steamControlled=false,targetGyroEnabled=false,motionEnabled=false,motionActionEnabled=false,motionTriggerResolved=false;}g_realStickTest;
static std::atomic<bool> g_inputHostRequestedPersonaMatchesBound{true};
using json=nlohmann::json;
static bool g_xinputSpecialButton=true;static DWORD g_xinputPrimarySlot=0,g_xinputConnectedMask=1;
static ULONGLONG fixtureTick=100;static ULONGLONG GetTickCount64(){return fixtureTick;}
static std::atomic<ULONGLONG> fixturePowerGeneration{1},g_inputHostVirtualIntentRevision{0},g_msiMainSourceRevision{1},g_msiFeedbackModeGeneration{1};
static std::atomic<unsigned> g_inputHostVirtualIntentWriters{0},g_xinputTopologyEpoch{1},g_xinputSlotIdentityEpoch{1};
static std::atomic<bool> g_inputReady{true},g_inputHostPowerAdmissionRevoked{false},g_inputHostFaultHoldsStart{false},g_msiDinputRouteDinputArmed{false};
static std::mutex g_inputHostPersonaMx;
static struct { int available=1; int steamPresence() const {return available;} } g_steamSettingsObserver;
static std::string g_inputHostBuildPersona,g_inputHostBoundPersona="steamdeck";
static std::string g_inputHostRunId="native-rog-submission-fixture",g_inputHostStartupNonce="native-rog-submission-fixture-nonce";
static unsigned long long g_inputHostBoundPowerGeneration=1,g_inputHostSequence=0,g_inputHostSampleSequence=0,g_inputHostConfigRevision=1;
static std::atomic<ULONGLONG>& g_powerGeneration=fixturePowerGeneration;
static unsigned fixtureRequestId=0;
static std::string inputHostNewId(){return "native-fixture-request-"+std::to_string(++fixtureRequestId);}
static ULONGLONG g_inputHostEpoch=7;
@@PERSONA@@
@@ENVELOPE@@
static const char kC6aHexDigits[]="0123456789abcdef";
@@HASH@@
static ULONGLONG inputHostEpochToken(){return g_inputHostEpoch;}static ULONGLONG currentPowerGeneration(){return fixturePowerGeneration;}
static bool g_inputHostProcess=true,g_inputHostPrepared=true,g_inputHostNeutralized=true,g_inputHostTransportFault=false,g_inputHostActive=true;
static bool exitFence=false,writerAllowed=true,knownMsi=false,msiEligible=true;
static bool inputHostExitFenceRaised(){return exitFence;}static bool msiClawKnownBoardAuthority(){return knownMsi;}static bool msiDinputMainSourceEligible(){return msiEligible;}static bool msiControllerNeutralCleanupAllowed(bool neutral){return neutral&&knownMsi;}
static bool logThrows=false;static std::vector<json> logs;static void appendNativeLifecycleLog(const char*,const json& row){if(logThrows)throw std::runtime_error("inert evidence failure");logs.push_back(row);}
static bool frameLogDetail=false;static bool domainLogEnabled(const char*){return frameLogDetail;}

// Controlled original fixture inputs project through one public Reader. No device/OS power read.
namespace sp=ymcc::sleeppower;namespace ip=ymcc::inputHost::sharedPower;
static std::uint64_t fixturePublication=1,fixtureNotification=1,fixtureSuspendSerial=1;
static std::uint32_t fixturePowerPhase=0;static bool fixtureNotificationPending=false;
static sp::RevocationMirrors g_sharedPowerRevocations;
static ip::Cache g_inputHostInputPowerCache;
static thread_local std::shared_ptr<ip::Scope> t_inputHostRequestPower;
@@HARDWARE_TLS@@
static bool sgShouldKeepInputDuringStandby(){return true;}
static int __cdecl readSharedSystemPower(sp::SharedPowerV1* output,std::uint32_t bytes){
 if(!output||bytes!=sizeof(*output))return 0;
 sp::SharedPowerV1 value;value.generation=currentPowerGeneration();
 value.publicationRevision=fixturePublication;value.observedNotificationSequence=fixtureNotification;
 value.suspendSerial=fixtureSuspendSerial;value.phase=fixturePowerPhase;
 value.flags=sp::kKnown|(writerAllowed&&value.phase==0?sp::kHardwareAllowed:0u)|
  (fixtureNotificationPending?sp::kNotificationPending:0u);*output=value;return 1;
}
static sp::SharedPowerV1 fixtureReadPublicPower(){sp::SharedPowerV1 result;
 if(!sp::capturePowerObservation(&readSharedSystemPower,result))throw std::runtime_error("public Reader UNKNOWN");return result;}
@@POWER_WRITER@@

static struct { unsigned accessoryDemand() const { return 0; } } g_gamepadStatusOverlay;
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1&) {
    throw std::logic_error("unexpected accessory power capture");
}
@@SNAPSHOT_TYPE@@
static InputCaptureGamepadSnapshot g_inputCaptureGamepadSnapshot;
static ymcc::input::frameSubmission::ReadProgress g_inputHostReadProgress;
struct DualRead { std::uint64_t revision{};ymcc::sonydual::Surface surface{}; };
static void captureReadSnapshot(const std::string& inputSource="xinput",DWORD admittedMask=1,bool dualVirtual=false,DualRead dualRead={}){
 const bool dualLive=dualVirtual && dualRead.revision!=0;
 const bool live=true;const XINPUT_GAMEPAD pad{};const bool rogRawInputSubstitution=inputSource=="rog-hid-raw";
 const bool usedCommonHid=inputSource=="xinput-hid";
 const CommonControllerHidRead commonHidRead{1,100,false,true,32768};
@@SNAPSHOT_GUIDE@@
 g_inputCaptureGamepadSnapshot.sharedPower=fixtureReadPublicPower();
}
static json sourceDiagnostic(bool uiSony=false){
 const struct {bool sony;} externalUi{uiSony};
 return json{
@@UI_SOURCE_FIELD@@
};}
static const InputCaptureGamepadSnapshot* t_commonFrameSource=nullptr;
@@COMMON_SOURCE_SCOPE@@
static thread_local const ymcc::legion_motion::Sample* t_legionMotionSubmission=nullptr;
static thread_local const ymcc::windows_motion::Stamp* t_windowsMotionSubmission=nullptr;
static bool legionMotionSubmissionCurrent(const ymcc::legion_motion::Sample&,ULONGLONG) noexcept{return true;}
// Serial feedback remains an inert terminal outside frame/power acceptance.
struct InputFrameSubmission;
static void nativeSubmitGameFeedbackFrame(const InputFrameSubmission&,bool);
static void gamepadSerialRevokeGameFeedback() {}
@@CONTEXT@@
static void nativeSubmitGameFeedbackFrame(const InputFrameSubmission&,bool) {}
// Visibility ownership is outside this selected frame-only consumer. Its
// production guard is inactive here; unexpected entry remains an explicit fail.
static thread_local const void* t_inputHostDeferredPhysicalHideWrite=nullptr;
static bool inputHostDeferredPhysicalHideWriteCurrent(){throw std::logic_error("unmodeled-deferred-visibility-in-frame-fixture");}
static thread_local bool t_inputHostOneXStartWrite=false;
static bool inputHostOneXStartCurrent(){throw std::logic_error("OneX lifecycle outside frame fixture");}
static bool inputHostOneXStartMayIssue(){throw std::logic_error("OneX lifecycle outside frame fixture");}
static thread_local bool t_inputHostDeferredPhysicalHideRefreshIssueActive=false;
static bool inputHostDeferredPhysicalHideReserveRefreshIssue(){throw std::logic_error("visibility refresh outside frame fixture");}
@@ADAPTERS@@
static bool msiControllerRepairScope(){return knownMsi;}
// Synthetic policy/writer inputs only. No physical I/O or HID visibility calls.
static std::atomic<std::uint64_t> g_inputHostEpochMirror{7};
@@HEALTH_SOURCE@@
@@HEALTH_DURATION@@
static std::atomic<bool> g_exitRequested{},g_inputCaptureStop{},g_externalPriorityVirtualSuspended{},g_wakeHoldPhysicalUnhide{};
namespace ymcc::sonydual {
inline std::atomic<bool> visibilityVerified{};
inline SurfaceGate surfaceGate;
inline std::uint64_t padClickHost{};
namespace stick {
inline constexpr const char* proof="unreachable-stick-fixture";
inline bool consumed(const InputFrameSubmission&,const InputCaptureGamepadSnapshot*,ULONGLONG){
 throw std::logic_error("no local stick mapping in selected transport");
}
}
namespace feedback {
inline std::atomic<bool> attached{};
inline struct { std::uint64_t intent{}; } writer;
@@DUAL_EFFECTS@@
inline void accepted(const InputFrameSubmission&,bool,const json&,const InputCaptureGamepadSnapshot*){}
inline struct { void acknowledge(const InputFrameSubmission&){} } returnTicket;
}
}
#include "sony_dual_motion.h"
namespace ymcc::sonydual {
@@DUAL_GATES@@
}
namespace ymcc::screenpads {using Json=nlohmann::json;
@@SCREENPAD_TYPES@@
@@TRANSPORT_TYPES@@
}
@@NORMALIZE_AXIS@@
@@FRAME@@
@@SERIALIZERS@@
enum class InputHostPublicationStage{SourceAbsent};static void inputHostNotePublicationStage(InputHostPublicationStage){}
static std::atomic<ULONGLONG> g_inputHostHealthySinceTick{0};
@@FAST_RECEIPT@@
@@COMPACT_GLOBALS@@
namespace inputHostSelfTestRules{struct ReceiptObservation;}
static unsigned pipeWrites=0,commandSequence=0,failuresFromHost=0;static bool connectFails=false;
static bool freshNeutralReady=true;static unsigned freshNeutralCalls=0;
namespace openingFixture {
using InputHostMutex=std::mutex;
static InputHostMutex g_inputHostMx;
static bool enabled=false,g_inputHostFreshNeutralAdmitted=false;
static DWORD g_inputHostFreshNeutralMask=0;
static int g_inputHostFreshNeutralFrames=0;
static std::string g_inputHostLifecycle;
static bool msiControllerRepairScope(){return false;}
static json inputHostFreshNeutralAdmissionReceipt(DWORD){return json::object();}
@@OPENING_CHECK@@
}
static XINPUT_GAMEPAD openingSample{};
static bool inputHostFreshNeutralReady(bool live,const XINPUT_GAMEPAD& value,unsigned mask){
 ++freshNeutralCalls;openingSample=value;
 return openingFixture::enabled?openingFixture::inputHostFreshNeutralReady(live,value,mask):freshNeutralReady;
}
namespace axisCalibrationRuntime {
enum class PowerLifecycle {Ready};
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static std::atomic<bool> g_exitRequested{false};
#pragma warning(push)
#pragma warning(disable:4996) // Actual profile publication still uses C++20's deprecated shared_ptr atomic overload.
@@AXIS_RUNTIME@@
#pragma warning(pop)
}
static unsigned g_xinputAdmittedMask=1;
static std::function<void()> connectHook,afterAssemblyHook,issueHook;
static json wire=json::object(),pendingFrame,controlObservation,dualCommand;
static json issuedCommands=json::array();static bool exportIssued=false;
static std::string caseName,caseSource="xinput";
@@HAS_POWER_OFFER_SUFFIX@@
#ifdef YMCC_MSI_REPORT_CHAIN_DIAGNOSTIC
@@DIAGNOSTIC_SUFFIX_LEAF@@
#endif
static bool request(const char* command,const json& payload,json* responseOut,
 std::string* preparedText=nullptr,const std::string* preparedRequestId=nullptr,const unsigned long long* preparedSequence=nullptr,
 bool compactRequest=false,std::string* issuedText=nullptr,
 [[maybe_unused]] const std::string* publicPowerOfferHeader=nullptr,[[maybe_unused]] const json* diagnosticMetadata=nullptr){
 const InputHostRequestPowerScope sharedRequest(t_inputFrameSubmission?t_inputFrameSubmission->powerScope:
  g_inputHostInputPowerCache.acquire(&readSharedSystemPower,g_sharedPowerRevocations,sgShouldKeepInputDuringStandby()));
@@PRE_ENVELOPE@@
@@PREPARED_ENVELOPE@@
 }else{
@@LEGACY_ENVELOPE@@
 }
@@REQUEST_ID_BINDING@@
@@POWER_OFFER_SUFFIX@@
#if defined(YMCC_MSI_REPORT_CHAIN_DIAGNOSTIC) && defined(YMCC_FIXTURE_HAS_DIAGNOSTIC_SUFFIX)
 // Authorization and the metadata producer are controlled inputs here; only the append leaf is real.
 if(diagnosticMetadata&&!inputHostMsiReportDiagnosticAppendOptional(requestText,"msiReportChainSource",*diagnosticMetadata))
  throw std::logic_error("fixture diagnostic metadata failed to append");
#endif
@@COMPACT_REPLY_SUFFIX@@
 if(requestIdValue.empty()||!sequenceValue)throw std::runtime_error("invalid tuple");
 if(connectHook){auto hook=std::move(connectHook);connectHook={};hook();}
 const bool connected=!connectFails;
@@PRE_PIPE@@
 if(issueHook){auto hook=std::move(issueHook);issueHook={};hook();}
 if(!inputHostFrameSubmissionMayIssue(t_inputFrameSubmission))return false;
 if(connectFails){++failuresFromHost;return false;}
 const auto issued=json::parse(requestText);
 if(issuedText)*issuedText=requestText;
 for(const auto& item:controlObservation.items())if(issued.at(item.key())!=item.value())throw std::runtime_error("issued controls differ from actual frame");
 ++pipeWrites;++commandSequence;g_inputHostSequence=sequenceValue;wire=controlObservation;
 if(t_inputFrameSubmission && t_inputFrameSubmission->sample.sonyRevision)dualCommand=issued;
 if(exportIssued)issuedCommands.push_back({{"case",caseName},{"source",t_commonFrameSource?t_commonFrameSource->inputSource:"none"},{"command",issued}});
 return true;
}
static bool inputHostRequestPreparedLocked(const char* command,const json& frame,const char*,int,json* responseOut,std::string* text,const std::string* id,const unsigned long long* sequence,InputHostFastReceipt*,bool advanceSequence=true,inputHostSelfTestRules::ReceiptObservation* observation=nullptr,bool compactRequest=false,InputFrameSubmission* =nullptr){if(!advanceSequence||observation||compactRequest)throw std::logic_error("unselected compact/diagnostic request terminal");pendingFrame=frame;return request(command,frame,responseOut,text,id,sequence);}
[[maybe_unused]] static bool inputHostRequestLocked(const char* command,const json& frame,const char*,int,json* responseOut){pendingFrame=frame;return request(command,frame,responseOut);}
struct Result{bool accepted=false,neutral=false,rejected=false,fault=false;json receipt;};
static unsigned long long nativeSignalWireSample=0,nativeSignalWireTick=0;
static const char* inputCaptureMotionProofId(bool){return "pair-unproven-safe-zero";}
static Result submit(const InputCaptureGamepadSnapshot* sample,bool semanticNeutral=false,bool fast=true,const std::function<void()>& afterTicket={},bool sampleControls=false,bool physicalSourceAdmitted=true){
#ifdef FRAME_HAS_STAMPED_READ_BINDING
 // Synthetic source facts model a canonical publication before the actual Host gate.
 InputCaptureGamepadSnapshot published;
 if(sample){published=*sample;published.readBindingOrdinal=inputCaptureReadBindingOrdinal(inputCaptureBindStandardInput(&published));}
 CommonFrameSourceScope commonScope(sample?&published:nullptr);
#else
 CommonFrameSourceScope commonScope(sample);
#endif
@@SETUP@@
@@POWER@@
 if(!powerAdmitted){t_commonFrameSource=nullptr;return {};}
 if(afterTicket)afterTicket();
 bool suppressPublication=false;
@@NORMALIZE@@
 if(suppressPublication){t_commonFrameSource=nullptr;return {};}
 const bool msiNeutralCleanup=msiControllerNeutralCleanupAllowed(semanticNeutral);
 const XINPUT_GAMEPAD defaultPad{0x1001,127,255,1234,-4321,5678,-2345};
 const XINPUT_GAMEPAD pad=sampleControls&&sample?sample->pad:defaultPad;
@@GUIDE_ASSEMBLY@@
 const auto rawPad=pad;
 float ltRaw=pad.bLeftTrigger/255.0f,rtRaw=pad.bRightTrigger/255.0f;
@@TRIGGER_FALLBACK@@
@@FRESH_WAIT@@
  t_commonFrameSource=nullptr;return {};
 }
 struct MotionContribution { bool mapped=false; };
 const MotionContribution busContribution{};
@@AXIS_EFFECTIVE@@
 (void)motionContribution;
 const int buttons=outputPad.wButtons;const short lxShort=outputPad.sThumbLX,lyShort=outputPad.sThumbLY,rx=outputPad.sThumbRX,ry=outputPad.sThumbRY;
@@TRIGGER_SELECTION@@
 const bool imuAdmitted=!sampleControls,useMotion=!sampleControls;
 const double imuRawGx=12,imuRawGy=3,imuRawGz=0,maxa=0,may=0,maz=1,orientationW=1,orientationX=1,orientationY=0,orientationZ=0;
@@FRAME_CONTENT@@
 if(!sampleControls){frameContent.backButtons=3;frameContent.screenButtons=1;frameContent.touchpads.present=true;}
@@ASSEMBLY@@
@@HOST_READY@@
@@TOUCH_READY@@
 const bool effUseMotion=useMotion&&!semanticNeutral;
@@DUAL_PROOF@@
@@DUAL_MERGE@@
 // Synthetic screen input is absent for the Sony feed. Keep the original
 // non-Sony neutral oracle (including its intentionally non-empty raw pads).
 if(dualSource)effectiveContent.touchpads=frameContent.touchpads;
 // Observe controls only after the production Sony merge, not before it.
 controlObservation=materializeFrame();
 if(afterAssemblyHook){auto hook=std::move(afterAssemblyHook);afterAssemblyHook={};hook();}
 bool accepted=false,fault=false;std::string lastRejectDetail;json receipt;
 if(hostFrameReady){
  const int effButtons=effectiveContent.buttons;
  const float effLx=inputHostNormalizeAxis(effectiveContent.lxShort),effLy=inputHostNormalizeAxis(effectiveContent.lyShort),effRx=inputHostNormalizeAxis(effectiveContent.rxShort),effRy=inputHostNormalizeAxis(effectiveContent.ryShort),effLt=effectiveContent.lt,effRt=effectiveContent.rt;
  const bool frameTextReady=fast;const std::string frameRequestId=inputHostNewId();
  const unsigned long long frameSequence=g_inputHostSequence+1;
  std::string frameRequestText=focusIsolationBuildTypedSubmitText(effectiveContent,frameRequestId,frameSequence,++g_inputHostSampleSequence,GetTickCount64(),inputHostCanonicalFrameHash(effButtons,effLx,effLy,effRx,effRy,effLt,effRt),frameMotionProof());
  InputHostFastReceipt fastReceipt;
@@LEGACY_PAYLOAD@@
@@DISPATCH@@
  if(accepted){
@@ACCEPTED_NOTE@@
  }else if(frameSubmission.rejected){
@@NOFAULT@@
  }else{fault=true;}
 }
 json result=json::object();
@@RESULT_NEUTRAL@@
 const json& hostFrame=result;const bool submitNeutral=false;bool publishedSemanticNeutral=submitNeutral;
@@REPORT_NEUTRAL@@
 if(semanticNeutral!=publishedSemanticNeutral)throw std::runtime_error("reported output differs from actual full-neutral assembly");
 t_commonFrameSource=nullptr;return {accepted,publishedSemanticNeutral,frameSubmission.rejected,fault,receipt};
}
static const InputCaptureGamepadSnapshot* fixtureLatest();
namespace switchFixture {
namespace health=ymcc::input::recoveryHealth;
@@ACCEPTED_SOURCE@@
// Current Host, pending ticket and latest read are controlled facts. The
// ticket checks, production source adapter and proofs below are not mocks.
static std::atomic<std::uint64_t> g_inputHostSwitchVerificationPending{12};
static struct {std::uint64_t revision() const {return 31;}} g_psEndpointOwnership;
static struct {
 struct View {std::uint64_t requestId;bool locked;std::string phase,persona;};
 View view(std::uint64_t) const {return {12,true,"pending","dualsense-edge"};}
} g_virtualStartProtection;
static std::uint64_t inputHostStartProtectionNow(){return GetTickCount64();}
static const std::string& inputHostBoundPersonaValue(){return g_inputHostBoundPersona;}
static health::Context acceptedContextLocked(){
 return {g_inputHostEpoch,currentPowerGeneration(),g_inputHostVirtualIntentRevision.load(),
    g_xinputTopologyEpoch.load(),g_xinputSlotIdentityEpoch.load(),true};
}
static health::Source inputHostRecoveryHealthLatestSourceLocked(){return inputHostRecoveryHealthSource(fixtureLatest(),true);}
@@ACCEPTED_GUARD@@
static bool gamepadUiInputEligible(){return true;}
static bool physicalReleaseWindowActive(){return false;}
static bool uiProof(const AcceptedSource& switchAcceptedSource,bool recording){
    const auto* commonFrameSource=t_commonFrameSource;
    const auto commonFrameBinding=inputCapturePublishedReadBinding(commonFrameSource);
    const bool semanticNeutral=true,physicalSourceAdmitted=true,g_inputHostStartProtectionBoundTicket=false;
    const std::atomic<bool> g_shortcutRecordingActive{recording};
@@UI_NEUTRAL@@
    return expectedUiNeutral;
}
}
static InputCaptureGamepadSnapshot sample;
static const InputCaptureGamepadSnapshot* fixtureLatest(){return &sample;}
static auto& now=fixtureTick;
static void reset(){g_inputHostFrameReplyBinding.clear();g_inputHostCompactFrameRequest=false;t_inputHostRequestHardwareRequired=false;g_inputHostInputPowerCache.reset();t_inputHostRequestPower.reset();g_sharedPowerRevocations.revoke();fixturePublication=fixtureNotification=fixtureSuspendSerial=1;fixturePowerPhase=0;fixtureNotificationPending=false;g_inputHostReadProgress={};g_realStickTest={true,true};g_inputHostRequestedPersonaMatchesBound=true;logThrows=false;freshNeutralReady=true;freshNeutralCalls=0;now=100;fixturePowerGeneration=1;g_inputHostVirtualIntentRevision=0;g_msiMainSourceRevision=1;g_inputHostVirtualIntentWriters=0;g_xinputTopologyEpoch=g_xinputSlotIdentityEpoch=1;g_inputReady=true;g_inputHostPowerAdmissionRevoked=false;g_inputHostFaultHoldsStart=false;g_msiDinputRouteDinputArmed=false;g_inputHostEpoch=7;g_inputHostProcess=g_inputHostPrepared=g_inputHostNeutralized=g_inputHostActive=true;g_inputHostTransportFault=exitFence=knownMsi=false;writerAllowed=msiEligible=true;logs.clear();sample={};sample.live=true;sample.connectedMask=1;sample.readAttemptSequence=1;sample.readStartedTick=sample.readCompletedTick=100;sample.readPowerGeneration=1;sample.readMsiSourceRevision=sample.readMsiModeGeneration=1;sample.readTopologyGeneration=sample.readIdentityGeneration=1;sample.readContextStable=true;sample.sharedPower=fixtureReadPublicPower();sample.inputSource=caseSource;sample.commonHidReportSequence=caseSource=="xinput-hid"?1:0;sample.commonHidObservedTick=caseSource=="xinput-hid"?100:0;sample.commonHidCompleteBasic=caseSource=="xinput-hid";sample.commonHidCombinedTriggerRaw=caseSource=="xinput-hid"?32768:0;sample.specialXbox=true;g_xinputSpecialButton=true;g_xinputConnectedMask=1;g_inputCaptureGamepadSnapshot={};t_commonFrameSource=nullptr;t_inputFrameSubmission=nullptr;pipeWrites=commandSequence=failuresFromHost=0;wire=json::object();controlObservation=json::object();connectHook=afterAssemblyHook={};connectFails=false;g_inputHostSequence=g_inputHostSampleSequence=0;fixtureRequestId=0;exportIssued=false;g_inputHostBoundPowerGeneration=1;g_inputHostBoundPersona="steamdeck";g_inputHostBuildPersona.clear();}
static json cases=json::array(),failures=json::array();static unsigned assertions=0;
static json pairedFrames=json::object();
static void require(bool value,const char* message){++assertions;if(!value)failures.push_back({{"case",caseName},{"message",message}});}
template<class F>static void run(const std::string& name,F fn){
#ifdef YMCC_COMMON_HID_DIRECTED
 if(name.rfind("legacy/xinput-hid/",0)!=0&&name.rfind("prepared/xinput-hid/",0)!=0&&name.rfind("common-hid/",0)!=0)return;
#endif
 reset();
 namespace dual=ymcc::sonydual;
 dual::host=dual::publishedRevision=dual::virtualRevision=0;
 dual::visibilityVerified=dual::feedback::attached=false;dual::feedback::writer={};
 dual::triggerGate={};dual::surfaceGate.reset();dual::motion::session={};dual::padClickHost=0;
 g_inputHostEpochMirror=7;issueHook={};dualCommand=json::object();
 openingFixture::enabled=false;openingSample={};
 axisCalibrationRuntime::virtualProfileHint=nullptr;axisCalibrationRuntime::published.reset();
 caseName=name;const auto before=failures.size();const auto checks=assertions;fn();require(t_inputFrameSubmission==nullptr&&t_commonFrameSource==nullptr,"thread-local scopes unwind after every path");cases.push_back({{"name",name},{"passed",before==failures.size()},{"assertions",assertions-checks},{"pipeWrites",pipeWrites},{"commandSequence",commandSequence}});}
@@UNIFIED_CONTROLLER_INPUT@@
static void sonyStart(){
 namespace dual=ymcc::sonydual;
 g_realStickTest.virtualTargetPersona=g_inputHostBoundPersona="dualsense-edge";
 dual::host=g_inputHostEpoch;dual::visibilityVerified=true;dual::publishedRevision=dual::virtualRevision=41;
 dual::feedback::attached=true;
 sample.inputSource="sony-dual-hid";sample.primarySlot=4;sample.connectedMask=0;
 sample.sonyRevision=41;sample.specialXbox=false;sample.readContinuityGeneration=1;
 sample.sonySurface.triggers.known=true;sample.sonySurface.validContacts=sample.sonySurface.full=true;
}
static void sonyAdvance(unsigned elapsed=1){
 now+=elapsed;++sample.readAttemptSequence;sample.readStartedTick=sample.readCompletedTick=now;
}
static void sonyFrameCases(){
 namespace dual=ymcc::sonydual;
 namespace health=ymcc::input::recoveryHealth;
 namespace sw=switchFixture;
 run("sony-dual/snapshot",[]{
    captureReadSnapshot("xinput",1);
    require(sourceDiagnostic(true).at("source")=="sony-dual-hid","independent Sony UI selection");
    captureReadSnapshot("sony-dual-hid",0,true,{41,{}});
    const auto& src=g_inputCaptureGamepadSnapshot;
    require(src.primarySlot==4 && !src.connectedMask && src.sonyRevision==41,"actual slotless Sony snapshot");
    require(inputCaptureBindStandardInput(&src).kind()==ymcc::capabilities::controller::InputKind::SonyDual,"slotless Sony provider");
    captureReadSnapshot("none",0,true);
    require(!g_inputCaptureGamepadSnapshot.sonyRevision,"offline read cannot retain the old revision");
 });
 run("sony-dual/health/accepted-continuity",[]{
    sonyStart();
    health::Window window;
    const auto ctx=sw::acceptedContextLocked();
    auto src=inputHostRecoveryHealthSource(&sample,true);
    require(src.live && src.route==health::Route::SonyDual && src.incarnation==41,"current admitted Sony route must be live");
    require(!inputHostRecoveryHealthSource(&sample,false).live,"UI neutral cannot build recovery coverage");
    require(sw::readCurrent(src,ctx,now),"valid settings receipt proof");
    window.accepted(ctx,src,ctx,src,now);
    require(window.since()==100 && !window.complete(kRecoveryHealthyCompleteMs),"begin only on first current ACK");
    // Existing window needs consecutive fresh reports, not just elapsed wall time.
    for(ULONGLONG i=0;i<kRecoveryHealthyCompleteMs;i+=25){
       sonyAdvance(25);
       auto next=inputHostRecoveryHealthSource(&sample,true);
       next.continuity=sample.readContinuityGeneration=health::nextContinuity(src,next,now);
       window.accepted(ctx,next,ctx,next,now);src=next;
    }
    require(src.continuity==1 && window.complete(kRecoveryHealthyCompleteMs),"two seconds of same-lineage accepted reads extend health");
    require(window.through()==now && window.since()==100,"coverage bounded by read endpoints");
    require(sw::readCurrent(src,ctx,now+50) && !sw::readCurrent(src,ctx,now+51),"exact Sony age boundary, not the XInput window");
    require(!window.observe(ctx,src,now+51) && !window.complete(kRecoveryHealthyCompleteMs),"silence cancels coverage");
    sonyAdvance(51);
    require(health::nextContinuity(src,inputHostRecoveryHealthSource(&sample,true),now)==src.continuity+1,"gap starts a separate lineage");
 });
 for(const std::string edge:{"ok","newer","suppressed","changed-device","host","epoch","intent","unpublished",
                             "expired","lease","torn","foreign-reader","slot","xinput-mask","deck","unbound","disconnected","power","topology","no-owner","mixed-ticks","zero-tick","no-sequence"}){
    run("sony-dual/switch/"+edge,[&]{
       sonyStart();
       CommonFrameSourceScope scope(&sample);
       const auto ticket=sw::captureAcceptedSourceLocked(true);
       if(edge=="newer")sonyAdvance();
       if(edge=="changed-device"){++sample.sonyRevision;dual::publishedRevision=dual::virtualRevision=42;}
       if(edge=="host")++g_inputHostEpoch;
       if(edge=="epoch")dual::host=8;
       if(edge=="intent")++g_inputHostVirtualIntentRevision;
       if(edge=="unpublished")dual::publishedRevision=0;
       if(edge=="expired")now+=51;
       if(edge=="lease")dual::virtualRevision=0;
       if(edge=="torn")sample.readContextStable=false;
       if(edge=="foreign-reader")sample.physicalReaderPid=33;
       if(edge=="slot")sample.primarySlot=0;
       if(edge=="xinput-mask")sample.connectedMask=1;
       if(edge=="deck")sample.neptuneRevision=5;
       if(edge=="unbound")sample.sonyRevision=0;
       if(edge=="disconnected")sample.live=false;
       if(edge=="power")++fixturePowerGeneration;
       if(edge=="topology")++g_xinputTopologyEpoch;
       if(edge=="no-owner")dual::host=0;
       if(edge=="mixed-ticks")--sample.readStartedTick;
       if(edge=="zero-tick")sample.readStartedTick=sample.readCompletedTick=0;
       if(edge=="no-sequence")sample.readAttemptSequence=0;
       const bool ok=sw::acceptCurrentSourceLocked(ticket,edge!="suppressed");
       require(ok==(edge=="ok" || edge=="newer"),"current ticket, same owner, fresh stable latest source only");
    });
 }
 for(bool fast:{false,true}){
    const auto prefix=std::string("sony-dual/")+(fast?"prepared/":"legacy/");
    for(bool full:{false,true})for(bool feedback:{false,true}){
       run(prefix+"pad-click/"+(full?"full/":"simple/")+(feedback?"feedback":"input-only"),[&]{
          sonyStart();dual::feedback::attached=feedback;
          auto& pad=sample.sonySurface;
          pad.full=pad.validContacts=full;
          const auto send=[&](bool pressed,bool expected,bool neutral=false){
             pad.click=pressed;
             auto r=submit(&sample,neutral,fast,{},true);
             require(r.accepted && r.neutral==neutral && !r.fault,"pad click reaches the existing transport");
             require(dualCommand.value("sonyDualPadClickRevision",0)==(expected?41:0) &&
                (expected || !dualCommand.contains("sonyDualPadClickRevision")),"pad-click wire");
             require(!dualCommand.contains("touchpads") && !wire.at("buttons").get<int>() &&
                !wire.contains("screenButtons"),"never synthesize contacts, face keys or screen keys");
             require(dualCommand.contains("sonyDualRevision")==(!neutral && feedback),"input switch cannot arm feedback");
             sonyAdvance();
          };
          // Old or replaced Hosts must continue to receive their old frame format.
          send(false,false);send(true,false);
          dual::padClickHost=9;send(true,false);
          dual::padClickHost=g_inputHostEpoch;
          send(false,false);send(true,true);send(true,true);send(false,false);
          send(true,false,true);send(true,false);send(false,false);send(true,true);
          if(full) {
             pad.validContacts=false;send(true,false);
             pad.validContacts=true;send(true,false);send(false,false);send(true,true);
          }
          pad.triggers.known=false;pad.full=pad.validContacts=false;
          send(false,false);send(true,false);
       });
    }
    run(prefix+"isolation-and-handback",[&]{
       sonyStart();
       g_realStickTest.steamControlled=g_realStickTest.motionEnabled=g_realStickTest.targetGyroEnabled=true;
       auto& surface=sample.sonySurface;
       surface.motion.gyro[0]=160;surface.motion.accel[2]=8192;surface.motion.clock=4;
       const auto send=[&](bool neutral=false){
          const auto result=submit(&sample,neutral,fast,{},true);
          require(result.accepted && result.neutral==neutral && !result.fault,"controlled source reaches selected sink");
          sonyAdvance();++surface.motion.clock;
       };
       send();
       require(!wire["imu"]["admitted"].get<bool>() && !wire.contains("touchpads"),"first sample establishes a baseline");
       surface.triggers={1,30,12,true};surface.first={true,521,-262};surface.buttons=6;
       sample.pad.wButtons=XINPUT_GAMEPAD_A;
       send();
       require(dualCommand.value("sonyDualRevision",0)==41 && dualCommand.at("persona")=="dualsense-edge","effects tag belongs to active Sony writer");
       require(wire.at("raw").at("bLeftTrigger")==1 && wire.at("raw").at("bRightTrigger")==30 &&
           wire.at("lt")==0 && wire.at("rt")==0,"recover only raw low pressure");
       require(wire.at("buttons")==XINPUT_GAMEPAD_A && wire.at("screenButtons")==6 && wire.contains("touchpads"),"same-device controls survive assembly");
       require(wire.at("imu").at("admitted")==true && dualCommand.at("motionPairProofId")==dual::motion::proof,"only physical motion proof");
       const auto ticket=[&]{CommonFrameSourceScope scope(&sample);return sw::captureAcceptedSourceLocked(true);}();
       send(true);
       require(sw::uiProof(ticket,false) && sw::acceptCurrentSourceLocked(ticket,true),"accepted foreground neutral can verify current target");
       require(!sw::uiProof(ticket,true) && !inputHostRecoveryHealthSource(&sample,false).live,"recording does not qualify; neutral cannot heal");
       const auto zero=focusIsolationAssembleFrame(focusIsolationNeutralContent());
       require(wire==zero && !dualCommand.contains("sonyDualRevision"),"foreground neutral drains controls, sensor and effects");
       sample.pad.wButtons=0;send();
       require(wire==zero,"held light pressure, accessory and touch must release after return");
       surface.first={};surface.buttons=0;surface.triggers={0,0,0,true};send();
       surface.triggers={7,0,4,true};surface.buttons=2;surface.first={true,11,21};send();
       require(wire.at("raw").at("bLeftTrigger")==7 && wire.contains("touchpads") && wire.at("screenButtons")==2,"fresh actions restored after release");
       auto replay=submit(&sample,false,fast,{},true);
       require(replay.accepted && !replay.neutral,"first use of the next canonical observation");
       replay=submit(&sample,false,fast,{},true);
       require(replay.accepted && replay.neutral && wire==zero && !dualCommand.contains("sonyDualRevision"),"same read never reissues a live sample");
    });
    run(prefix+"previous-xinput",[&]{
       sonyStart();sample.inputSource="xinput";sample.connectedMask=1;sample.primarySlot=0;sample.sonyRevision=0;
       sample.pad.wButtons=XINPUT_GAMEPAD_A;
       const auto r=submit(&sample,false,fast,{},true);
       require(r.accepted && r.neutral && wire==focusIsolationAssembleFrame(focusIsolationNeutralContent()),"prior XInput cannot drive an owned Sony target");
    });
    for(const std::string phase:{"assembly","connect","issue"})
    for(const std::string retire:{"lease","host","source","age","intent"}){
       run(prefix+phase+"/"+retire,[&]{
          sonyStart();sample.pad.wButtons=XINPUT_GAMEPAD_A;
          bool reached=false;
          auto& hook=phase=="assembly"?afterAssemblyHook:phase=="connect"?connectHook:issueHook;
          hook=[&]{
             reached=true;
             if(retire=="lease")dual::virtualRevision=0;
             if(retire=="host")dual::host=8;
             if(retire=="source")dual::publishedRevision=42;
             if(retire=="age")now+=51;
             if(retire=="intent")++g_inputHostVirtualIntentRevision;
          };
          const auto r=submit(&sample,false,fast,{},true);
          require(reached && !r.accepted && r.rejected && !r.fault,"late revocation rejects the live frame without a Host fault");
          require(!pipeWrites && !commandSequence && dualCommand.empty(),"no retired data or feedback marker reaches the sink");
       });
    }
 }
}
int main(){
 for(const std::string kind:{"accepted","connect-rejected","unwind","compact-unbound"})run("prepared-envelope/"+kind,[&]{
   const std::string id="test-request",token(64,'a');const unsigned long long sequence=1;
   const std::string original=R"({"controls":{"neutral":false},"note":"preserve } here"})";
   auto text=original;std::string issued;json receipt;
   if(kind!="compact-unbound")g_inputHostFrameReplyBinding=token;
   if(kind=="connect-rejected")connectFails=true;
   struct DeliberateUnwind{};
   bool arrivedAtConnect=false,threw=false,accepted=false;
   connectHook=[&]{arrivedAtConnect=true;if(kind=="unwind")throw DeliberateUnwind{};};
   try{accepted=request("SUBMIT_FRAME",json::object(),&receipt,&text,&id,&sequence,kind=="compact-unbound",&issued);}
   catch(const DeliberateUnwind&){threw=true;}
   require(text==original,"original prepared bytes are restored for the first witness");
   require(arrivedAtConnect==(kind!="compact-unbound"),"unbound compact frame does not reach connect");
   require(threw==(kind=="unwind"),"post-envelope unwind reaches the caller");
   require(accepted==(kind=="accepted"),"only the admitted prepared envelope completes");
   const std::string expected=original.substr(0,original.size()-1)+",\"frameReplyBinding\":\""+token+"\"}";
   require(issued==(accepted?expected:std::string{}),"whole emitted bytes match the original plus exactly one token suffix");
   require(pipeWrites==(accepted?1U:0U),"refused and unwound requests do not consume an inert write");
 });
#ifdef YMCC_FIXTURE_HAS_POWER_OFFER_SUFFIX
 for(const std::string kind:{"stacked","stacked-unwind","exact-offer-limit","offer-over-budget"})run("prepared-envelope/"+kind,[&]{
   const std::string id="test-offer",token(64,'b');const unsigned long long sequence=1;
   const std::string original=R"({"controls":{"neutral":true},"note":"preserve } here"})";
   const bool stack=kind=="stacked"||kind=="stacked-unwind",over=kind=="offer-over-budget",unwind=kind=="stacked-unwind";
   const std::string key=",\"sharedPowerBinding\":";
   const std::string offer=stack?"fixture\"offer":std::string(16384-original.size()-key.size()-2+(over?1:0),'x');
   const json metadata={{"origin","fixture"}};
   auto text=original;std::string issued;json receipt;
   if(stack)g_inputHostFrameReplyBinding=token;
   struct DeliberateUnwind{};
   bool arrivedAtConnect=false,threw=false,accepted=false;
   connectHook=[&]{arrivedAtConnect=true;if(unwind)throw DeliberateUnwind{};};
   try{accepted=request("SUBMIT_FRAME",json::object(),&receipt,&text,&id,&sequence,false,&issued,&offer,stack?&metadata:nullptr);}
   catch(const DeliberateUnwind&){threw=true;}
   require(text==original,"metadata stack preserves original prepared bytes after return or unwind");
   require(arrivedAtConnect==!over&&threw==unwind,"oversized offer refuses before connect; stacked unwind reaches caller");
   require(accepted==(!over&&!unwind),"only complete, in-budget envelopes are issued");
   std::string expected=original.substr(0,original.size()-1)+key+json(offer).dump();
#if defined(YMCC_MSI_REPORT_CHAIN_DIAGNOSTIC) && defined(YMCC_FIXTURE_HAS_DIAGNOSTIC_SUFFIX)
   if(stack)expected+=",\"msiReportChainSource\":"+metadata.dump();
#endif
   if(stack)expected+=",\"frameReplyBinding\":\""+token+"\"";
   expected+='}';
   require(stack||expected.size()==16384+(over?1U:0U),"budget control reaches the exact boundary and one byte over");
   require(issued==(accepted?expected:std::string{}),"pipe receives the exact original plus ordered enabled suffixes");
   require(pipeWrites==(accepted?1U:0U),"oversized and unwound requests consume no inert write");
   if(over)require(receipt.is_object()&&receipt.value("detail","")==std::string("Host-power-offer-message-budget")&&
              !receipt.value("deviceWriteAttempted",true),"budget refusal retains its explicit no-write receipt");
 });
#endif
 unifiedControllerInputCases();
 for(const std::string persona:{"elite","dualsense-edge","steamdeck"})for(int present:{0,1})
 for(bool semanticNeutral:{false,true})run("Neptune/guide/"+persona+"/"+std::to_string(present)+"/"+std::to_string(semanticNeutral),[&]{
    g_realStickTest.virtualTargetPersona=g_inputHostBoundPersona=persona;
    sample.neptuneRevision=1;sample.specialXbox=true;
    CommonFrameSourceScope scope(&sample);
    g_steamSettingsObserver.available=present;
    const XINPUT_GAMEPAD pad{0x1001,42,71,321,-111,0,233};
@@DECK_GUIDE_CHECK@@
    g_steamSettingsObserver.available=1;
    require(outputPad.wButtons==((semanticNeutral||(present&&persona=="elite"))?0x1001:0x1401),
        "only Steam-owned Deck to Elite removes Guide from physical frame");
    require(outputPad.bLeftTrigger==42&&outputPad.bRightTrigger==71&&outputPad.sThumbLX==321&&outputPad.sThumbRY==233,
        "Deck menu route leaves physical analog values untouched");
 });
 run("snapshot/Guide-press-is-captured",[]{g_xinputSpecialButton=true;captureReadSnapshot();require(g_inputCaptureGamepadSnapshot.specialXbox,"producer captures Guide together with physical snapshot");});
 run("snapshot/Guide-release-replaces-press",[]{g_inputCaptureGamepadSnapshot.specialXbox=true;g_xinputSpecialButton=false;captureReadSnapshot();require(!g_inputCaptureGamepadSnapshot.specialXbox,"producer clears Guide on a later complete snapshot");});
 for(const std::string route:{"xinput","msi-dinput","none"})run("diagnostic/actual-source/"+route,[&]{g_xinputConnectedMask=route=="xinput"?1:0;captureReadSnapshot(route,g_xinputConnectedMask);require(sourceDiagnostic().at("source")==route,"neutral admission reports captured source, never guesses ROG HID from zero XInput mask");});
#ifdef YMCC_COMMON_HID_DIRECTED
 const std::array<std::string,1> selectedSources{"xinput-hid"};
#else
 const std::array<std::string,2> selectedSources{"xinput","rog-hid-raw"};
#endif
 for(const bool fast:{false,true})for(const std::string source:selectedSources){
  caseSource=source;
  const std::string mode=fast?"prepared/":"legacy/";
  const std::string prefix=mode+source+"/";
  run(prefix+"rog-compare/live-and-release",[&]{
   exportIssued=true;sample.specialXbox=false;sample.pad={0x1009,153,204,-32768,12345,32767,-23456};
   const auto binding=inputCaptureBindStandardInput(&sample);
   require(binding.known()&&binding.capabilityId()=="controller.input.xinput.standard","actual native wrapper gives either provenance original XInput capability");
   const bool requestedSteamDeck=inputHostConfiguredPersona()=="steamdeck";
   const auto held=submit(&sample,false,fast,{},true);
   require(held.accepted&&!held.neutral&&pipeWrites==1,"nonzero controls reach actual SUBMIT_FRAME dispatch");
   require(wire["buttons"]==0x1009&&wire["raw"]["buttons"]==0x1009,"A and up/right D-pad preserved");
   require(wire["raw"]["sThumbLX"]==-32768&&wire["raw"]["sThumbLY"]==12345&&wire["raw"]["sThumbRX"]==32767&&wire["raw"]["sThumbRY"]==-23456,"all four raw axes preserved");
   require(wire["raw"]["bLeftTrigger"]==153&&wire["raw"]["bRightTrigger"]==204&&wire["lt"]==static_cast<float>(153/255.0)&&wire["rt"]==static_cast<float>(204/255.0),"raw and normalized triggers preserved");
   require(wire["lx"]==-1.0f&&wire["rx"]==1.0f,"actual asymmetric normalization preserves signed endpoints");
   pairedFrames[mode+source+"/held"]=wire;
   sample.pad={};++sample.readAttemptSequence;
   const auto released=submit(&sample,false,fast,{},true);
   require(released.accepted&&!released.neutral&&pipeWrites==2,"advanced zero read produces release without retired-read cleanup");
   require(wire==focusIsolationAssembleFrame(focusIsolationNeutralContent()),"release clears all controls");
   pairedFrames[mode+source+"/release"]=wire;
   require(requestedSteamDeck&&inputHostConfiguredPersona()=="steamdeck"&&std::string(inputHostBoundOrCurrentPersona())=="steamdeck","requestedSteamDeck and bound target stay unchanged");
  });
  run(prefix+"rog-compare/intentional-YMCC-focus-shield",[&]{
   exportIssued=true;sample.specialXbox=true;sample.pad={0x1009,153,204,-32768,12345,32767,-23456};
   const auto shielded=submit(&sample,true,fast,{},true);
   require(shielded.accepted&&shielded.neutral&&wire==focusIsolationAssembleFrame(focusIsolationNeutralContent()),"intentional semantic focus shield retains full neutral submission");
   require(sample.pad.wButtons==0x1009&&sample.pad.bLeftTrigger==153,"shield retains original physical snapshot");
   ++sample.readAttemptSequence;sample.specialXbox=false;
   require(submit(&sample,false,fast,{},true).accepted&&wire["buttons"]==0x1009,"next fresh read resumes after shield");
  });
  run(prefix+"rog-compare/stale-and-unauthorized-live-rejected",[&]{
   exportIssued=true;sample.specialXbox=false;sample.pad={0x1009,153,204,-32768,12345,32767,-23456};
   sample.connectedMask=0;
   const auto denied=submit(&sample,false,fast,{},true);
   require(denied.accepted&&denied.neutral&&wire==focusIsolationAssembleFrame(focusIsolationNeutralContent()),"unauthorized live controls rejected; existing release cleanup permitted");
   sample.connectedMask=1;++sample.readAttemptSequence;now=2000;
   const auto stale=submit(&sample,false,fast,{},true);
   require(stale.accepted&&stale.neutral&&wire==focusIsolationAssembleFrame(focusIsolationNeutralContent()),"stale controls cannot cross actual frame gate");
  });
  run(prefix+"rog-compare/retired-before-dispatch",[&]{
   exportIssued=true;sample.specialXbox=false;sample.pad={0x1009,153,204,-32768,12345,32767,-23456};
   connectHook=[]{++g_xinputTopologyEpoch;};
   const auto retired=submit(&sample,false,fast,{},true);
   require(retired.rejected&&!retired.accepted&&!retired.fault&&pipeWrites==0,"source retirement before write issues no command");
   require(inputHostConfiguredPersona()=="steamdeck","retirement leaves requestedSteamDeck unchanged");
  });
  if(source!="rog-hid-raw")for(const std::string persona:{"elite","steamdeck"})
  for(const bool owned:{false,true})for(const bool inPad:{false,true})
  run(prefix+"ROG-Guide/"+persona+(owned?"/bound/":"/passthrough/")+(inPad?"both":"ordinal"),[&]{
   g_realStickTest.virtualTargetPersona=g_inputHostBoundPersona=persona;
   sample.rogGuideOwned=owned;sample.specialXbox=true;
   if(inPad)sample.pad.wButtons|=0x0400;
   const auto r=submit(&sample,false,fast);
   require(inputHostConfiguredPersona()==persona,"physical Guide preserves requested persona");
   require(r.accepted&&!r.neutral&&pipeWrites==1,"verified Guide keeps the rest of the physical frame");
   require(wire["buttons"]==(owned?0x1001:0x1401)&&wire["backButtons"]==3,"only the owned physical Guide is removed");
  });
  for(const bool capturedGuide:{false,true})run(prefix+"same-generation-Guide/"+(capturedGuide?"press":"release"),[&]{
   sample.specialXbox=capturedGuide;g_xinputSpecialButton=!capturedGuide;
   const auto r=submit(&sample,false,fast);
   require(r.accepted&&!r.neutral&&pipeWrites==1,"same-generation complete snapshot remains publishable");
   require(wire["buttons"]==(capturedGuide?0x1401:0x1001),"Guide belongs to captured physical sample despite opposite later UI read");
   require(sample.readPowerGeneration==fixturePowerGeneration&&sample.readTopologyGeneration==g_xinputTopologyEpoch&&sample.readIdentityGeneration==g_xinputSlotIdentityEpoch,"interleaving does not change any lifecycle generation");
  });
  for(const std::string route:{"xinput","xinput-any-connected","msi-dinput"})run(prefix+"valid-"+route,[&]{sample.inputSource=route;if(route=="msi-dinput"){knownMsi=true;g_msiDinputRouteDinputArmed=true;sample.connectedMask=0;}const auto r=submit(&sample,false,fast);require(r.accepted&&!r.neutral&&!r.fault&&pipeWrites==1,"current authorized source crosses actual guard/dispatch");require(wire["buttons"]==0x1401&&wire["backButtons"]==3,"normal content remains live");});
  const std::vector<std::pair<std::string,std::function<void()>>> stale={
   {"power",[]{++fixturePowerGeneration;}},{"topology",[]{++g_xinputTopologyEpoch;}},{"identity",[]{++g_xinputSlotIdentityEpoch;}},
   {"age",[]{now=2000;}},{"unstable",[]{sample.readContextStable=false;}},{"no-sequence",[]{sample.readAttemptSequence=0;}},
   {"future-read",[]{sample.readCompletedTick=1000;}},{"unknown-route",[]{sample.inputSource="unknown";}},
   {"xinput-zero-mask",[]{sample.connectedMask=0;}},{"MSI-source-revoked",[]{knownMsi=true;g_msiDinputRouteDinputArmed=true;sample.inputSource="msi-dinput";sample.connectedMask=0;++g_msiMainSourceRevision;}}
  };
  for(const auto& row:stale)run(prefix+"initial-stale-neutral/"+row.first,[&]{row.second();const auto r=submit(&sample,false,fast);require(r.accepted&&r.neutral&&!r.fault&&pipeWrites==1,"already stale sample sends full neutral rather than stale live values");require(wire==focusIsolationAssembleFrame(focusIsolationNeutralContent()),"buttons,Guide,back,raw,triggers,IMU,touch and screen bits all use actual neutral assembly");});
  const std::vector<std::pair<std::string,std::function<void()>>> changes={
   {"target-persona-mismatch",[]{g_inputHostRequestedPersonaMatchesBound=false;}},{"target-disabled",[]{g_realStickTest.virtualTargetEnabled=false;}},{"capture-disabled",[]{g_realStickTest.enabled=false;}},{"power",[]{++fixturePowerGeneration;}},{"power-revoked",[]{g_inputHostPowerAdmissionRevoked=true;}},{"writer-gate",[]{writerAllowed=false;}},
   {"Host",[]{++g_inputHostEpoch;}},{"intent",[]{++g_inputHostVirtualIntentRevision;}},{"intent-writing",[]{++g_inputHostVirtualIntentWriters;}},
   {"topology",[]{++g_xinputTopologyEpoch;}},{"identity",[]{++g_xinputSlotIdentityEpoch;}},{"read-expired",[]{now=2000;}}
  };
  for(const auto& row:changes)for(const bool duringConnect:{false,true})run(prefix+(duringConnect?"connect/":"assembled/")+row.first,[&]{if(duringConnect)connectHook=row.second;else afterAssemblyHook=row.second;const auto r=submit(&sample,false,fast);require(!r.accepted&&r.rejected&&!r.fault,"retired normal frame is a transient skip, not Host failure");require(pipeWrites==0&&commandSequence==0&&failuresFromHost==0,"pre-write rejection consumes no pipe request/sequence or backend recovery");require(g_inputHostActive,"retirement preserves target and accepted prior report ownership");require(r.receipt.is_object()&&r.receipt.value("deviceWriteAttempted",true)==false,"explicit receipt says no write attempt");});
  run(prefix+"MSI-revoke-during-connect",[&]{knownMsi=true;g_msiDinputRouteDinputArmed=true;sample.inputSource="msi-dinput";sample.connectedMask=0;connectHook=[]{++g_msiMainSourceRevision;};const auto r=submit(&sample,false,fast);require(r.rejected&&!r.fault&&pipeWrites==0,"old MSI source generation cannot be relabeled current");});
  run(prefix+"semantic-neutral-survives-source-loss",[&]{sample.live=false;sample.inputSource="none";sample.connectedMask=0;connectHook=[]{++g_xinputTopologyEpoch;++g_xinputSlotIdentityEpoch;};const auto r=submit(&sample,true,fast);require(r.accepted&&r.neutral&&pipeWrites==1,"same-target full neutral releases old input despite source absence/replacement");require(wire==focusIsolationAssembleFrame(focusIsolationNeutralContent()),"cleanup remains fully neutral");});
  run(prefix+"neutral-does-not-cross-target-replacement",[&]{connectHook=[]{++g_inputHostEpoch;};const auto r=submit(&sample,true,fast);require(r.rejected&&!r.fault&&pipeWrites==0,"neutral source exception cannot bypass original Host target");});
  run(prefix+"late-context-rejection-next-tick-releases-old-report",[&]{const auto first=submit(&sample,false,fast);require(first.accepted&&wire["buttons"]!=0,"a real old report was accepted first");++sample.readAttemptSequence;connectHook=[]{++g_xinputTopologyEpoch;};const auto blocked=submit(&sample,false,fast);require(blocked.rejected&&!blocked.fault&&pipeWrites==1,"interleaved retirement does not write over prior accepted report");const auto cleanup=submit(&sample,false,fast);require(cleanup.accepted&&cleanup.neutral&&pipeWrites==2,"next tick sees retired snapshot and sends same-target neutral cleanup");require(wire==focusIsolationAssembleFrame(focusIsolationNeutralContent()),"prior pressed state is cleared even while no new canonical read arrives");});
  for(const std::string route:{"xinput","xinput-any-connected","msi-dinput"})run(prefix+"stalled-read-immediate-neutral/"+route,[&]{
   sample.inputSource=route;if(route=="msi-dinput"){knownMsi=true;g_msiDinputRouteDinputArmed=true;sample.connectedMask=0;}
   const auto first=submit(&sample,false,fast);require(first.accepted&&!first.neutral,"first valid canonical read remains admitted");
   const auto oldSequence=sample.readAttemptSequence;
   for(unsigned i=0;i<4;++i){const auto repeated=submit(&sample,false,fast);require(repeated.accepted&&repeated.neutral&&!repeated.fault,"repeated live read is neutral immediately even at age zero");require(wire==focusIsolationAssembleFrame(focusIsolationNeutralContent()),"all old controls released; no gyro/Guide/back/touch composition survives");}
   require(sample.readAttemptSequence==oldSequence&&sample.live,"neutralization must not forge producer/disconnect evidence");
   sample.readAttemptSequence++;const auto resumed=submit(&sample,false,fast);require(resumed.accepted&&!resumed.neutral&&!resumed.fault,"next actual API read resumes same target even when values and clock are identical");
  });
  run(prefix+"stalled-read-backwards-and-provider-revisit",[&]{
   sample.readAttemptSequence=50;require(submit(&sample,false,fast).accepted,"initial valid read");
   sample.readAttemptSequence=49;require(submit(&sample,false,fast).neutral,"backwards proof cannot replay old state");
   sample.inputSource="msi-dinput";sample.connectedMask=0;knownMsi=true;g_msiDinputRouteDinputArmed=true;sample.readAttemptSequence=7;require(!submit(&sample,false,fast).neutral,"separate valid provider has its own proof");
   sample.inputSource="xinput";sample.connectedMask=1;knownMsi=false;g_msiDinputRouteDinputArmed=false;sample.readAttemptSequence=50;require(submit(&sample,false,fast).neutral,"provider round trip cannot erase old XInput read history");
   sample.readAttemptSequence=51;require(!submit(&sample,false,fast).neutral,"fresh same-value API read restores output");
  });
  run(prefix+"invalid-generation-cannot-reset-read-history",[&]{
   sample.readAttemptSequence=80;require(!submit(&sample,false,fast).neutral,"initial valid read");
   sample.readPowerGeneration=2;sample.readAttemptSequence=1;require(submit(&sample,false,fast).neutral,"invalid power source is neutral");
   sample.readPowerGeneration=1;sample.readAttemptSequence=80;require(submit(&sample,false,fast).neutral,"invalid source cannot erase current read history");
   sample.readAttemptSequence=81;require(!submit(&sample,false,fast).neutral,"fresh valid read recovers without target rebuild");
  });
  run(prefix+"fresh-next-read-resumes-without-rearm",[&]{afterAssemblyHook=[]{++g_xinputSlotIdentityEpoch;};const auto old=submit(&sample,false,fast);require(old.rejected&&!old.fault,"old read was skipped");sample.readIdentityGeneration=g_xinputSlotIdentityEpoch;sample.readAttemptSequence++;const auto fresh=submit(&sample,false,fast);require(fresh.accepted&&!fresh.neutral&&!fresh.fault&&pipeWrites==1,"next current sample resumes same target without recreate or retry counter");});
  run(prefix+"unbound-lifecycle-contract-preserved",[&]{const auto r=submit(nullptr,true,fast);require(r.accepted&&pipeWrites==1,"unbound lifecycle-neutral path preserves existing transport contract");});
  run(prefix+"stale-cleanup-does-not-fabricate-opening-neutral-evidence",[&]{freshNeutralReady=false;now=2000;const auto r=submit(&sample,false,fast);require(r.accepted&&r.neutral&&freshNeutralCalls==0,"full stale-source release bypasses opening wait without supplying fake physical-neutral samples");sample.readAttemptSequence++;sample.readStartedTick=sample.readCompletedTick=now;const auto fresh=submit(&sample,false,fast);require(!fresh.accepted&&freshNeutralCalls==1&&pipeWrites==1,"fresh live input still needs original physical-neutral admission");});
  run(prefix+"persistent-connect-rejection-is-event-bounded",[&]{const auto before=submit(&sample,false,fast);require(before.accepted,"normal frame establishes recovery logging baseline");const auto baselineLogs=logs.size();for(unsigned i=0;i<1000;++i){++sample.readAttemptSequence;afterAssemblyHook=[]{++g_inputHostVirtualIntentRevision;};const auto r=submit(&sample,false,fast);require(r.rejected&&!r.fault,"each changed intent still rejects before pipe");}require(logs.size()-baselineLogs<=1,"a normal assembly cannot emit a fake recovery before every persistent pre-write rejection");++sample.readAttemptSequence;const auto resumed=submit(&sample,false,fast);require(resumed.accepted&&logs.size()-baselineLogs<=2,"one actual accepted current frame emits at most one recovery transition");});
  run(prefix+"read-repeat-retains-evidence-without-changing-submission",[&]{
   const auto noteCount=[](const char* key,const char* value){return std::count_if(logs.begin(),logs.end(),[&](const json& log){return log.value(key,std::string{})==value;});};
   require(submit(&sample,false,fast).accepted,"fresh baseline accepted");
   for(unsigned i=0;i<12;++i){
    const auto repeated=submit(&sample,false,fast);
    require(repeated.accepted&&repeated.neutral,"repeated read still sends only the original neutral cleanup");
    ++sample.readAttemptSequence;
    const auto fresh=submit(&sample,false,fast);
    require(fresh.accepted&&!fresh.neutral,"fresh read still reaches the same target");
   }
   require(noteCount("assemblyCause","canonical-read-already-consumed")==1&&
    noteCount("readRepeatRecord","episode-start")==1&&noteCount("readRepeatRecord","first-recovery")==1,
    "only first repeat and first valid recovery are built with detail off");
   frameLogDetail=true;
   submit(&sample,false,fast);++sample.readAttemptSequence;submit(&sample,false,fast);
   frameLogDetail=false;
   require(std::count_if(logs.begin(),logs.end(),[](const json& log){return log.value("readRepeatSample",false);})==2,
    "detail switch admits the repeat and its subsequent ACK with explicit routing marker");
   sample.readContextStable=false;submit(&sample,false,fast);
   require(noteCount("assemblyCause","canonical-window-or-binding-retired")==1,"retired read window stays resident");
   sample.readContextStable=true;sample.sharedPower.suspendSerial++;submit(&sample,false,fast);
   require(noteCount("assemblyCause","shared-power-observation-retired")==1,"power observation retirement stays distinct");
  });
  run(prefix+"evidence-failure-never-admits-stale-live-or-breaks-cleanup",[&]{logThrows=true;now=2000;const auto r=submit(&sample,false,fast);require(r.accepted&&r.neutral&&pipeWrites==1,"throwing log sink does not change actual neutralization/admission");});
  run(prefix+"true-transport-failure-stays-fault",[&]{connectFails=true;const auto r=submit(&sample,false,fast);require(!r.accepted&&!r.rejected&&r.fault&&failuresFromHost==1,"a genuine current-context transport failure is not hidden as a transient skip");});
 }
#ifdef YMCC_COMMON_HID_DIRECTED
 caseSource="xinput-hid";
 run("common-hid/unproven-report-rejected",[]{sample.commonHidReportSequence=0;require(!inputCaptureBindStandardInput(&sample).known(),"HID alias requires actual report sequence");});
 run("common-hid/missing-slot-rejected",[]{sample.connectedMask=0;require(!inputCaptureBindStandardInput(&sample).known(),"HID alias requires original physical slot mask");});
 run("common-hid/persona-preserved",[]{sample.pad.wButtons=XINPUT_GAMEPAD_A;auto r=submit(&sample,false,false);require(r.accepted&&inputHostConfiguredPersona()=="steamdeck","source data does not change requested persona");});
 for(const bool fast:{false,true})for(const std::string persona:{"steamdeck","dualsense-edge","elite"})
 for(const std::string route:{"xinput","xinput-hid"}){
  caseSource=route;
  const auto prefix=std::string("common-hid/trigger-wire/")+(fast?"prepared/":"legacy/")+persona+"/"+route+"/";
  for(const std::string kind:{"lt","rt","release","native-pair","opening","opening-rt","shield","old-host","calibrated","other-key","unknown-axis","profile-revoked","opposite-release"}){
   run(prefix+kind,[&]{
    g_realStickTest.virtualTargetPersona=g_inputHostBoundPersona=persona;
    sample.specialXbox=false;sample.pad={0x1001,0,0,1234,-4321,5678,-2345};
    ymcc::commonhid::Lane lane;
    const ymcc::commonhid::Epoch epoch{1,2,3,4,0};
    const bool profileCase=kind=="calibrated"||kind=="other-key"||kind=="unknown-axis"||kind=="profile-revoked";
    const bool opening=kind=="opening"||kind=="opening-rt";
    const bool right=kind=="rt"||kind=="opening-rt"||profileCase;
    const auto z=right?15360u:36224u;
    lane.observe(epoch,{{},1,100,false,true,z,false,kind=="old-host"?6ULL:7ULL});
    if(kind=="release")lane.observe(epoch,{{},2,101,false,true,32768,false,7});
    if(kind=="native-pair"){sample.pad.bLeftTrigger=89;sample.pad.bRightTrigger=177;}
    if(kind=="opposite-release"){
     auto other=sample.pad;other.bRightTrigger=171;
     require(!lane.readCombinedTrigger(epoch,7,other).host,"independent RT wins over prior LT");
    }
    sample.commonHidCombinedTriggerFallback=lane.readCombinedTrigger(epoch,7,sample.pad);
    if(profileCase){
     using namespace axisCalibrationRuntime;
     auto p=std::make_shared<Profile>();p->deviceKey="selected";
     p->config.enabled=true;p->config.rt.fullScalePct=80;
     p->plan=ymcc::axisCalibration::prepareRaw(p->config);
     auto state=std::make_shared<Published>();state->profile=p;
     published=state;virtualProfileHint=p.get();
     sample.axisCalibrationDeviceKey=std::make_shared<const std::string>(kind=="other-key"?"foreign":"selected");
     sample.feedbackSource.backend=ymcc::touchhaptic::Backend::XInput;
     sample.feedbackSource.generation=sample.readContinuityGeneration=1;
     sample.axisCalibrationRtAnalog=kind!="unknown-axis";
     if(kind=="profile-revoked")connectHook=[]{axisCalibrationRuntime::virtualProfileHint=nullptr;};
    }
    if(opening){
     sample.pad={};openingFixture::enabled=true;openingFixture::g_inputHostFreshNeutralAdmitted=false;
     openingFixture::g_inputHostFreshNeutralFrames=0;openingFixture::g_inputHostFreshNeutralMask=0;
    }
    exportIssued=true;
    const auto r=submit(&sample,kind=="shield",fast,{},true);
    if(opening){
     require(!r.accepted&&!pipeWrites&&openingSample.bLeftTrigger==(right?0:27)&&openingSample.bRightTrigger==(right?135:0)&&
         !openingFixture::g_inputHostFreshNeutralFrames,
         "recovered trigger reaches opening guard before any frame issue");
     sample.commonHidCombinedTriggerFallback={};
     for(int n=1;n<=openingFixture::kInputHostFreshNeutralFramesRequired;++n){
      ++sample.readAttemptSequence;
      const auto next=submit(&sample,false,fast,{},true);
      const bool ready=n==openingFixture::kInputHostFreshNeutralFramesRequired;
      require(next.accepted==ready&&pipeWrites==unsigned(ready),"release admits only after the original fresh-neutral count");
     }
     require(wire==focusIsolationAssembleFrame(focusIsolationNeutralContent()),"first public opening frame has no old press");
     return;
    }
    if(kind=="profile-revoked"){
     require(!r.accepted&&!pipeWrites&&!r.fault,"retired calibration cannot reach pipe issue or fault the Host");
     return;
    }
    require(r.accepted&&pipeWrites==1,"one admitted trigger frame");
    if(!r.accepted)return;
    require(issuedCommands.back()["command"]["persona"]==persona,"wire carries the bound persona");
    if(kind=="shield"){
     require(r.neutral&&wire==focusIsolationAssembleFrame(focusIsolationNeutralContent()),"shield wins over trigger projection");
     return;
    }
    const int expectedLt=kind=="native-pair"?89:kind=="lt"?27:0;
    const int expectedRt=kind=="native-pair"?177:kind=="calibrated"?169:right?135:0;
    require(wire["raw"]["bLeftTrigger"]==expectedLt&&wire["raw"]["bRightTrigger"]==expectedRt,
        "trigger raw bytes preserve selected native or recovered signal");
    require(wire["lt"]==static_cast<float>(expectedLt/255.0)&&wire["rt"]==static_cast<float>(expectedRt/255.0),
        "normalized triggers agree with raw bytes");
    require(wire["raw"]["buttons"]==0x1001&&wire["raw"]["sThumbLX"]==1234&&wire["raw"]["sThumbLY"]==-4321&&
        wire["raw"]["sThumbRX"]==5678&&wire["raw"]["sThumbRY"]==-2345,"projection keeps buttons and all four stick components");
    require(sample.pad.bLeftTrigger==(kind=="native-pair"?89:0)&&sample.pad.bRightTrigger==(kind=="native-pair"?177:0),
        "submission leaves the physical snapshot unchanged");
   });
  }
 }
#endif
 caseSource="xinput";
 run("diagnostic/read-repeat-bounded-counters-and-quiet-recurrence",[]{
  using namespace ymcc::input::frameSubmission;
  InputFrameSubmission frame;
  g_inputHostEpoch=97;
  frame.ticket={g_inputHostEpoch,1,0,false};frame.sample=inputHostFrameSubmissionSample(&sample);
  frame.sourcePower=sample.sharedPower;frame.assemblyCause=AssemblyCause::ReadAlreadyConsumed;
  const InputFrameSubmissionScope scope(&frame);
  const auto repeat=[&]{inputHostFrameSubmissionNote(Verdict::SourceRetired,"before-frame-assembly",true);};
  const auto recover=[&]{++frame.sample.window.readAttemptSequence;inputHostFrameSubmissionNote(Verdict::Allowed,"frame-accepted",false);};
  repeat();recover();
  for(unsigned i=1;i<=50000;++i){++now;repeat();recover();}
  require(logs.size()==7,"50000 alternating pairs yield 1 start, 1 recovery and 5 summaries with detail off");
  unsigned summaries=0;
  for(const auto& row:logs)if(row.value("readRepeatRecord",std::string{})=="repeat-summary"){
   require(row.value("readRepeatIntervalMs",0)==10000&&row.value("readRepeatRejections",0)==10000&&
    row.value("readRepeatRecoveries",0)==(summaries?10000:9999),"summary covers the exact elapsed window until the reporting rejection");
   ++summaries;
  }
  ++g_inputHostVirtualIntentRevision;frame.ticket.intent=1;repeat();recover();
  require(logs.size()==9&&logs[7].value("readRepeatRecord",std::string{})=="episode-start"&&
   logs[8].value("readRepeatRecord",std::string{})=="first-recovery","intent change preserves the new pair");
  now+=1001;repeat();frame.ticket.neutral=true;recover();
  require(logs.size()==11&&logs[9].value("readRepeatRecord",std::string{})=="episode-start"&&
   logs[10].value("readRepeatRecord",std::string{})=="context-changed","quiet recurrence reopens; semantic neutral is not live recovery");
  frame.ticket.neutral=false;repeat();
  for(unsigned i=0;i<10;++i){now+=1000;repeat();}
  require(logs.size()==13&&logs.back().value("readRepeatRejections",0)==10&&logs.back().value("readRepeatRecoveries",-1)==0,
   "persistent rejection emits bounded counts without fabricating recovery");
 });
 run("rog-compare/canonical-and-raw-controls-identical",[]{
  for(const std::string mode:{"prepared/","legacy/"})for(const std::string state:{"held","release"})
   require(pairedFrames.at(mode+"xinput/"+state)==pairedFrames.at(mode+"rog-hid-raw/"+state),"source provenance cannot change actual final frame controls");
  for(const auto& row:issuedCommands){const auto& command=row.at("command");
   require(command.at("command")=="SUBMIT_FRAME"&&command.at("persona")=="steamdeck"&&command.at("profileIdentity")=="steam-deck-composite","actual envelope preserves requested SteamDeck tuple");
   require(!command.contains("source")&&!command.contains("case"),"case/source metadata stays outside production envelope");
  }
 });
 sonyFrameCases();
 g_inputHostInputPowerCache.reset();t_inputHostRequestPower.reset();
 if(!failures.empty())std::cerr<<failures.dump()<<std::endl;
 std::cout<<json({{"cases",cases},{"assertions",assertions},{"failures",failures},{"issuedCommands",issuedCommands},{"allTransportInert",true},{"realDeviceIo",false},{"wholeSubmitOrRequestCompiled",false}}).dump(2)<<std::endl;return failures.empty()?0:1;
}
