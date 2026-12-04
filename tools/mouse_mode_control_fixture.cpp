#define NOMINMAX
#include <windows.h>
#include <atomic>
#include <chrono>
#include <cstring>
#include <functional>
#include <filesystem>
#include <iostream>
#include <map>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_set>
#include "json.hpp"
#include "mouse_mode_foreground.h"
#include "mouse_mode_policy.h"
#include "mouse_mode_application_rules.h"
#include "input_shortcut_toggle.h"
#include "ymcc_desktop_mouse.h"
using json=nlohmann::json;
static std::mutex g_gamepadSettingsMx,g_inputHostPersonaMx,g_mouseModeMx;
static std::string g_mouseBackend="joyxoff",g_inputHostBuildPersona,g_inputHostBoundPersona="xbox",requestedPersona="xbox";
static bool requestedEnabled=true,joyRunning=false,joyKnown=true,joyAvailable=true,gamebarOn=false;
static bool joyStartFails=false,joyStopFails=false,gamebarSetFails=false,switchToSdOnStart=false;
static bool simulateJoyNoop=false;
static unsigned joyEnableNoops=0;
static bool settingsWriteFails=false;
static HRESULT gamebarHr=S_OK;
enum class YmccFamily { Unknown,AsusRogAllyX,AsusRogAlly,AsusRogAllyClassic,AsusRogAllyXClassic,AsusGeneric,ValveSteamDeck };
static struct {YmccFamily family=YmccFamily::Unknown;} g_machineIdentity;
static void ymccResolveMachineIdentityOnce(){}
static int g_asyncMode=0;
static std::atomic<int> g_mousePolicyMode{2};
static unsigned reads=0,writes=0,joyStarts=0,joyStops=0,gamebarStarts=0,gamebarStops=0,saves=0,cases=0;
static unsigned readbackAdmissions=0,joyReadCount=0,joyUnknownAt=0,policyWakes=0;
static json lastEvent,lastFeedback;
static const std::wstring JOYXOFF_EXE=L"isolated-fixture/Joyxoff.exe";
namespace fspath {
using std::filesystem::path;
static bool exists(const std::wstring&){++reads;return joyAvailable;}
static bool create_directories(const path&,std::error_code&){return true;}
}
namespace ymcc::processEfficiency {static void createProcess(){}}
namespace ymcc::mouseProcess {
struct Result {bool ok=false,running=false,known=false;DWORD error=0;const char* reason="fixture";};
static Result observe(const std::wstring&){++reads;++joyReadCount;const bool known=joyKnown&&joyReadCount!=joyUnknownAt;return {known,joyRunning,known,0,"process-observed"};}
template<class Creator>static Result set(const std::wstring&,bool enabled,Creator){
 if(simulateJoyNoop&&enabled&&joyRunning){
  ++joyEnableNoops;
  if(switchToSdOnStart){requestedPersona="steamdeck";g_inputHostBoundPersona="steamdeck";}
  return {true,true,true,0,"already-running"};
 }
 ++writes;if(enabled)++joyStarts;else ++joyStops;
 if((enabled&&joyStartFails)||(!enabled&&joyStopFails))return {false,joyRunning,true,5,"fixture-process-failure"};
 joyRunning=enabled;
 if(enabled&&switchToSdOnStart){requestedPersona="steamdeck";g_inputHostBoundPersona="steamdeck";}
 return {true,joyRunning,true,0,enabled?"process-started":"process-stopped"};
}
}
static std::mutex g_inputShortcutRuntimeMx;
static ymcc::InputShortcutRuntime g_inputShortcutRuntime;
static const std::string& gameInputOwnerSession(){static const std::string session="mouse-mode-fixture";return session;}
static HRESULT gamebarMouseGet(bool& value){++reads;value=SUCCEEDED(gamebarHr)&&gamebarOn;return gamebarHr;}
static HRESULT gamebarMouseDisable(bool& actual){++writes;++gamebarStops;if(gamebarSetFails){actual=gamebarOn;return E_FAIL;}gamebarOn=actual=false;return S_OK;}
static bool g_summonEnabled=true,g_bDoubleMinimize=true,g_startDoubleF7=false,g_tdpShortcut=true,g_fpsShortcut=true,g_killGame=true,g_openKeyboard=true,g_returnDesktop=true,g_mouseToggle=true;
static json savedGamepad=json::object();
static std::atomic<bool> g_legacyGamebarMouseRetirement{false},g_desktopMouseFeeding{false},g_desktopMouseBackendSelected{false};
static void desktopMouseScheduleCursorHook() noexcept {}
static std::atomic<std::uint64_t> g_desktopMouseArmedAt{0},g_desktopMouseFeedSession{0};
static std::atomic<ymcc::desktopMouse::StickInterest> g_desktopMouseStickInterest{};
static bool g_desktopMouseOwnsJoyHandoff=false;
static ymcc::desktopMouse::Profile g_desktopMouseProfile,g_desktopMouseActiveProfile;
namespace ymcc::sleeppower {struct SharedPowerV1 {std::uint64_t generation=4;};}
static ymcc::sleeppower::SharedPowerV1 g_desktopMousePower;
static struct Cancellation {bool revoked=false;explicit operator bool()const{return true;}bool cancelled()const{return revoked;}} g_desktopMousePowerCancellation;
static bool powerAvailable=true,powerRevoked=false,desktopCurrent=true,releaseSucceeds=true;
struct NativeDesktopMouseRequest {
 std::wstring route,reader;
 std::uint64_t boundary=0,power=0,suspend=0,started=0;
 int mode=0;
};
struct FixtureDesktopMouseSource {std::wstring route=L"physical-route";bool singlePad=true;};
static bool exclusiveSupported=false,exclusiveSource=true,returnedWhileRunning=false;
static std::atomic<bool> g_exitRequested{false};
static int exclusiveState=1;
static std::atomic<std::uint64_t> g_desktopMouseSafety{1},g_sharedPowerSuspendSerial{2};
static std::atomic<std::shared_ptr<const NativeDesktopMouseRequest>> g_nativeDesktopMouseRequest;
static bool nativeDesktopMouseSupported(){return exclusiveSupported;}
static int nativeDesktopMouseState(){return exclusiveState;}
static bool nativeDesktopMouseRequestMatches(const NativeDesktopMouseRequest& req){return req.boundary==g_desktopMouseSafety&&req.mode==g_mousePolicyMode;}
static std::shared_ptr<const FixtureDesktopMouseSource> nativeDesktopMouseCandidate(std::uint64_t){
 static const auto source=std::make_shared<const FixtureDesktopMouseSource>();return exclusiveSource?source:nullptr;
}
static std::string inputHostConfiguredPersona(){return requestedPersona;}
static void nativeDesktopMouseSetRequest(std::shared_ptr<const NativeDesktopMouseRequest> req){g_nativeDesktopMouseRequest=std::move(req);}
static void nativeDesktopMouseReturn(bool=false){
 if(g_nativeDesktopMouseRequest.load()&&(joyRunning||g_desktopMouseFeeding.load()))returnedWhileRunning=true;
 g_nativeDesktopMouseRequest.store({});
}
static void nativeDesktopMouseFail(){exclusiveState=-1;}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1&){return powerAvailable&&!powerRevoked;}
static auto qualifiedDesktop(){ymcc::mousePolicy::Context c{1,1,1,true,false,false};c.identityKnown=c.classificationKnown=c.desktopOnly=true;return c;}
static ymcc::mousePolicy::Context g_desktopMouseContext,observedDesktop=qualifiedDesktop();
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1&){return powerAvailable;}
static Cancellation observeSharedPowerRevocation(const ymcc::sleeppower::SharedPowerV1&){return {powerRevoked};}
static auto mouseModeObserveForeground(){return observedDesktop;}
// Focus continuation itself is covered by desktop_mouse_production_selftest.
static unsigned g_desktopMouseFocusResume=0,resumedPointer=0;
static void desktopMouseResumePointer(unsigned resume,ULONGLONG){resumedPointer=resume;}
static void desktopMouseBoundary(){}
static bool desktopMouseDisarm(){g_desktopMouseFeeding=false;g_desktopMouseFocusResume=0;return releaseSucceeds;}
static bool desktopMouseCurrent(){return desktopCurrent;}
static void desktopMouseLoadProfileLocked(){}
static bool ymSettingsPatchSection(const char*,const json& patch){
 ++saves;
 if(settingsWriteFails)return false;
 savedGamepad.update(patch);return true;
}
static json mouseModeApplyState(bool,const std::function<bool()>& = {});
static json mouseModeRequestExpired();
static std::wstring summonPath(){return L"private-memory/summon.json";}
static std::string sgReadFile(const std::wstring&){return {};}
static bool ymSettingsExists(){return true;}
static json ymSettingsSection(const char* section){
 if(std::strcmp(section,"input")==0)return {{"outputTarget",{{"persona",requestedPersona},{"buttonMappingEnabled",requestedEnabled}}}};
 return savedGamepad;
}
static std::shared_ptr<const json> ymSettingsSectionView(const char* section) {
    return std::make_shared<const json>(ymSettingsSection(section));
}
static void gamepadSerialPostEvent(const std::string&,const json& value){lastEvent=value;}
static bool gamepadSerialTryPostEvent(const std::string&,const json& value,unsigned long long,unsigned long long){lastFeedback=value;return true;}
static thread_local unsigned long long g_gamepadSerialActionPower=0;
static unsigned long long currentPowerGeneration(){return 4;}
static std::map<std::string,std::function<json(const json&)>> handlers;
template<class F>static void ipc_on(const std::string& name,F callback){handlers[name]=callback;}
// The lower provider regression keeps policy scheduling as an explicit IO
// boundary. The actual production policy Runtime is exercised independently.
// LED async routing is an unrelated hardware leaf of ipc_cmd_async.
static const char* ymccFamilyName(YmccFamily){return "owned-memory";}
#include "settings_baseline.h"
static const std::wstring YM_SETTINGS_FILE=L"owned-memory/yeman-settings.json";
struct SettingsFileGuard {};
static std::string ymSettingsReadRaw(const std::wstring&){return "{}";}
static bool ymSettingsWriteDocumentUnlocked(const std::string&,long long*,const json*,json*,bool,long long,bool*,bool*,bool){throw std::runtime_error("boot storage is outside lower ordinary-provider fixture");}
namespace ymcc::gyro_telemetry {struct Record;}
static json mouseModeGetState();
static json mousePolicyGet();
static json mousePolicySet(const std::string& mode,bool=false,const std::function<bool()>& valid={},const json* bootContext=nullptr){if(bootContext)throw std::runtime_error("boot scheduling requires actual Runtime fixture");if(valid&&!valid())return mouseModeRequestExpired();return mouseModeApplyState(mode=="on",valid);}
static json mousePolicyCycle(){return mouseModeApplyState(!joyRunning);}
struct PolicyScheduleBoundary {json receipt=json::object();int current(){return 0;}json set(int){return mouseModeGetState();}json refresh(const std::function<bool()>& valid={}){if(valid&&!valid())return mouseModeRequestExpired();return mouseModeGetState();}json state(){return receipt;}
void wake(){++policyWakes;}
json acceptBackendReadback(json observed){++readbackAdmissions;
 for(const auto* key:{"mode","scene","policyReason","requestedOn","pending","sequence","observedAt","foregroundPid","foregroundCreated","foregroundWindow"})if(receipt.contains(key))observed[key]=receipt[key];
 if(receipt.contains("ok")&&!receipt.value("ok",true)){observed["ok"]=false;for(const auto* key:{"error","reason"})if(receipt.contains(key))observed[key]=receipt[key];}return observed;
}};
static PolicyScheduleBoundary g_mousePolicy;
// PRODUCTION_FUNCTIONS
static void need(bool condition,const char* reason){if(!condition)throw std::runtime_error(reason);++cases;}
static void reset(){
 g_mousePolicy.receipt=json::object();
 savedGamepad=json::object();g_mousePolicyMode=2;
 g_legacyGamebarMouseRetirement=false;g_desktopMouseFeeding=false;g_desktopMouseOwnsJoyHandoff=false;
 selectMouseBackendLocked("joyxoff");g_inputHostBuildPersona.clear();g_inputHostBoundPersona="xbox";requestedPersona="xbox";
 observedDesktop=qualifiedDesktop();powerAvailable=desktopCurrent=releaseSucceeds=true;powerRevoked=false;
 exclusiveSupported=returnedWhileRunning=false;exclusiveSource=true;exclusiveState=1;g_nativeDesktopMouseRequest.store({});
 g_desktopMouseFocusResume=resumedPointer=0;g_desktopMouseFeedSession=0;
 requestedEnabled=true;joyRunning=false;joyKnown=true;joyAvailable=true;gamebarOn=false;g_machineIdentity.family=YmccFamily::Unknown;
 simulateJoyNoop=false;joyEnableNoops=0;
 joyStartFails=joyStopFails=gamebarSetFails=switchToSdOnStart=settingsWriteFails=false;gamebarHr=S_OK;
 readbackAdmissions=joyReadCount=joyUnknownAt=policyWakes=0; reads=writes=joyStarts=joyStops=gamebarStarts=gamebarStops=saves=0;lastEvent=lastFeedback=json::object();
}
int main(){try{
 registerMouseHandlers();
 for(const auto* backend:{"joyxoff","ymcc"}){
  reset();selectMouseBackendLocked(backend);exclusiveSupported=true;requestedPersona="disabled";
  const bool joy=std::string_view(backend)=="joyxoff";
  auto pending=mouseModeApplyState(true);
  const auto requested=g_nativeDesktopMouseRequest.load();
  need(requested&&requested->route==L"physical-route"&&requested->reader.empty()!=joy&&
       pending.value("desktopInputPending",false)&&!pending.value("on",true)&&
       !joyRunning&&!g_desktopMouseFeeding,"desktop-exclusive-waits-before-provider-start");
  exclusiveState=2;
  const auto on=mouseModeApplyState(true);
  need(on.value("on",false)&&(joy?joyRunning:g_desktopMouseFeeding.load()),"desktop-exclusive-same-route-readback-opens-selected-provider");
  if(joy){
   joyStopFails=true;
   need(!mouseModeApplyState(false).value("ok",true)&&joyRunning&&g_nativeDesktopMouseRequest.load()==requested,
        "desktop-exclusive-does-not-return-on-failed-joy-stop");
   joyStopFails=false;
  }
  need(!mouseModeApplyState(false).value("on",true)&&!g_nativeDesktopMouseRequest.load()&&!returnedWhileRunning,
       "desktop-exclusive-returns-after-selected-provider-stops");
 }
 reset();exclusiveSupported=true;requestedPersona="disabled";exclusiveSource=false;
 need(mouseModeApplyState(true).value("desktopInputPending",false)&&!g_nativeDesktopMouseRequest.load()&&!joyStarts,
      "desktop-exclusive-unproven-source-does-not-request-hide-or-start");
 reset();g_machineIdentity.family=YmccFamily::ValveSteamDeck;joyRunning=true;auto model=mouseModeSetBackend("ymcc");
 need(!model.value("ok",true)&&model.value("reason",std::string{})=="physical_steamdeck","physical-deck-selection-must-reject");
 need(writes==0&&saves==0&&joyRunning&&g_mouseBackend=="joyxoff","physical-deck-rejection-preserves-existing-backend");
 reset();g_machineIdentity.family=YmccFamily::AsusRogAlly;need(mouseModeSetBackend("ymcc").value("ok",false),"ymcc-is-not-the-rog-blocked-component");
 reset();model=mouseModeSetBackend("gamebar");need(!model.value("ok",true)&&reads==0&&writes==0&&saves==0,"retired-microsoft-selection-rejected-before-io");
 reset();g_mouseBackend="ymcc";g_legacyGamebarMouseRetirement=true;gamebarOn=true;model=mouseModeApplyState(false);
 need(model.value("ok",false)&&!gamebarOn&&gamebarStops==1&&!g_legacyGamebarMouseRetirement&&savedGamepad["mouseBackend"]=="ymcc","legacy-off-retires-and-saves-only-ymcc");
 reset();g_mouseBackend="ymcc";g_legacyGamebarMouseRetirement=gamebarOn=gamebarSetFails=true;model=mousePolicyRelease();
 need(!model.value("ok",true)&&!model.value("stateKnown",true)&&gamebarOn,"lifecycle-failed-retirement-stays-unknown");
 gamebarSetFails=false;model=mousePolicyRelease();
 need(model.value("ok",false)&&model.value("stateKnown",false)&&!model.value("on",true)&&!gamebarOn,"lifecycle-release-reads-off-after-retiring-legacy-mapping");
 reset();g_mouseBackend="ymcc";g_legacyGamebarMouseRetirement=gamebarOn=true;requestedPersona="steamdeck";model=mousePolicyRelease();
 need(model.value("ok",false)&&!model.value("stateKnown",true)&&model.value("provider",std::string{})=="steam"&&!gamebarOn,"lifecycle-release-cannot-claim-steam-state-known");
 for(unsigned failure:{1u,2u,3u}){
  reset();g_mouseBackend="ymcc";g_legacyGamebarMouseRetirement=gamebarOn=true;
  g_desktopMouseFeeding=joyRunning=true;
  joyStopFails=(failure&1u)!=0;releaseSucceeds=(failure&2u)==0;
  model=mousePolicyRelease();
  need(gamebarStops==1&&!gamebarOn&&!g_legacyGamebarMouseRetirement&&savedGamepad["mouseBackend"]=="ymcc",
      "lifecycle-release-retires-microsoft-even-when-another-release-fails");
  need(!model.value("ok",true)&&model.value("reason",std::string{})=="policy_release_failed"&&
      joyStops==1&&!g_desktopMouseFeeding&&joyStarts==0&&gamebarStarts==0,"lifecycle-release-preserves-the-other-failure-without-starting-a-provider");
 }
 reset();g_mouseBackend="ymcc";g_legacyGamebarMouseRetirement=gamebarOn=joyStopFails=settingsWriteFails=true;
 model=mousePolicyRelease();
 need(!model.value("ok",true)&&!gamebarOn&&g_legacyGamebarMouseRetirement&&saves==1,"lifecycle-release-keeps-retirement-pending-until-persistence-succeeds");
 joyStopFails=settingsWriteFails=false;model=mousePolicyRelease();
 need(model.value("ok",false)&&gamebarStops==1&&!g_legacyGamebarMouseRetirement&&saves==2,"lifecycle-release-retries-persistence-without-repeating-disable");
 reset();savedGamepad={{"mouseBackend","gamebar"},{"mouseMode","on"},{"otherUserSetting",71}};
 gamebarOn=true;summonLoad();
 need(savedGamepad["mouseBackend"]=="gamebar"&&g_mouseBackend=="ymcc"&&g_legacyGamebarMouseRetirement,"load-backfill-preserves-retirement-marker");
 auto pending=handlers.at("summon.set")({{"mouseBackend","joyxoff"},{"mouseToggle",false}});
 need(pending["mouseBackend"]=="ymcc"&&savedGamepad["mouseBackend"]=="gamebar"&&savedGamepad["mouseToggle"]==false,"ordinary-save-keeps-retirement-marker");
 need(policyWakes==0,"ordinary-save-cannot-schedule-a-provider-switch-with-migration-pending");
 gamebarSetFails=true;pending=mouseModeSetBackend("joyxoff");
 need(!pending.value("ok",true)&&pending["reason"]=="legacy_mouse_retirement_failed"&&savedGamepad["mouseBackend"]=="gamebar"&&gamebarOn&&joyStarts==0,"failed-disable-retains-retirement-marker");
 gamebarSetFails=false;settingsWriteFails=true;pending=mouseModeApplyState(true);
 need(!pending.value("ok",true)&&!gamebarOn&&g_legacyGamebarMouseRetirement&&!g_desktopMouseFeeding&&savedGamepad["mouseBackend"]=="gamebar","failed-save-keeps-debt-after-confirmed-disable");
 settingsWriteFails=false;g_legacyGamebarMouseRetirement=false;g_mouseBackend="joyxoff";summonLoad();
 need(g_legacyGamebarMouseRetirement&&g_mouseBackend=="ymcc","restart-recovers-retirement-debt-from-disk");
 const auto oldStops=gamebarStops;pending=mouseModeApplyState(true);
 need(pending.value("ok",false)&&g_desktopMouseFeeding&&!g_legacyGamebarMouseRetirement&&savedGamepad["mouseBackend"]=="ymcc"&&savedGamepad["mouseMode"]=="on"&&savedGamepad["mouseToggle"]==false&&savedGamepad["otherUserSetting"]==71&&gamebarStops==oldStops,"retry-persists-ymcc-without-touching-unrelated-settings-or-disabling-again");
 reset();g_mouseBackend="ymcc";g_legacyGamebarMouseRetirement=gamebarOn=true;
 pending=mouseModeApplyState(true,[]{return reads==0;});
 need(!pending.value("ok",true)&&pending["reason"]=="foreground_changed"&&gamebarOn&&!g_desktopMouseFeeding&&writes==0&&saves==0,"expired-state-request-does-not-disable-or-commit-legacy-mapping");
 reset();g_mouseBackend="ymcc";g_legacyGamebarMouseRetirement=gamebarOn=true;
 pending=mouseModeApplyState(true,[]{return writes==0;});
 need(!pending.value("ok",true)&&pending["reason"]=="foreground_changed"&&!gamebarOn&&g_legacyGamebarMouseRetirement&&!g_desktopMouseFeeding&&gamebarStops==1&&saves==0,"expiry-during-disable-keeps-marker-without-saving-or-starting-ymcc");
 reset();g_machineIdentity.family=YmccFamily::AsusRogAlly;model=mouseModeApplyState(true);
 need(model.value("ok",false)&&joyRunning&&joyStarts==1,"rog-joyxoff-remains-available");

 for(const int mode:{0,1,2}){g_asyncMode=mode;for(const std::string command:{"mouseMode.get","mouseMode.set","mouseMode.toggle","mouseMode.setBackend","mouseMode.releaseJoyxoff"})need(ipc_cmd_async(command),"mouse-io-must-stay-off-ui-in-all-async-modes");}
 for(int target=0;target<3;++target){reset();if(target==0)requestedPersona="steamdeck";if(target==1)g_inputHostBuildPersona="steamdeck";if(target==2)g_inputHostBoundPersona="steamdeck";
  for(const std::string name:{"mouseMode.toggle","mouseMode.setBackend","mouseMode.set"}){
   const auto result=handlers.at(name)(json{{"backend","gamebar"},{"on",true}});
   need(!result.value("ok",true)&&result.value("reason",std::string{})=="steamdeck_managed","steamdeck-entry-must-reject");
   need(reads==0&&writes==0&&saves==0,"steamdeck-rejection-before-backend-io");
  }
  const auto state=handlers.at("mouseMode.get")(json::object());need(state.value("ok",false)&&!state.value("controlAllowed",true)&&!state.value("stateKnown",true),"steamdeck-is-observer-only");
  toggleMouseMode("joyxoff");need(!lastEvent.value("ok",true)&&writes==0,"physical-shortcut-must-reject-steamdeck");
  nativeShortcutFeedbackFromResult("gamepad.mouse-toggle",lastEvent);need(lastFeedback.empty(),"blocked-mouse-shortcut-has-no-large-notice");
 }
 reset();requestedPersona="steamdeck";joyRunning=true;auto released=handlers.at("mouseMode.releaseJoyxoff")(json::object());need(released.value("ok",false)&&released.value("closed",false)&&!joyRunning&&gamebarStarts==0&&joyStarts==0,"sd-lifecycle-release-cannot-enable-any-provider");
 reset();joyRunning=joyStopFails=true;released=mouseModeReleaseJoyxoff();need(!released.value("ok",true)&&!released.value("closed",true)&&joyRunning,"failed-release-never-reports-closed");
 reset();requestedPersona="steamdeck";requestedEnabled=false;g_inputHostBoundPersona.clear();need(mouseModeGetState().value("controlAllowed",false),"disabled-sd-config-is-not-active-target");
 reset();auto state=handlers.at("mouseMode.set")(json{{"on",true}});need(state.value("ok",false)&&state.value("on",false)&&joyStarts==1,"explicit-direct-start");need(state.value("verification",std::string{})=="process-liveness"&&!state.value("mappingVerified",true),"process-liveness-is-not-mapping-proof");
 nativeShortcutFeedbackFromResult("gamepad.mouse-toggle",state);need(lastFeedback.empty(),"mouse-state-uses-hud-hint-not-large-notice");
 state=handlers.at("mouseMode.set")(json{{"on",true}});need(state.value("ok",false)&&joyRunning,"explicit-on-does-not-toggle-off");
 state=handlers.at("mouseMode.set")(json{{"on",false}});need(state.value("ok",false)&&!state.value("on",true)&&!joyRunning,"explicit-off-confirmed");
 reset();joyStartFails=true;state=mouseModeApplyState(true);need(!state.value("ok",true)&&!state.value("on",true),"start-failure-must-not-report-on");
 reset();joyKnown=false;state=mouseModeApplyState(true);need(!state.value("ok",true)&&writes==0,"unknown-process-no-write");
 reset();joyUnknownAt=2;state=mouseModeApplyState(false);need(!state.value("ok",true)&&!state.value("stateKnown",true)&&state.value("reason",std::string{})=="mouse_state_not_confirmed","final-unknown-is-returned-without-a-recovering-reread");need(joyReadCount==2&&writes==0,"final-confirmation-failure-does-not-repeat-provider-io");
 reset();gamebarOn=g_legacyGamebarMouseRetirement=true;gamebarSetFails=true;state=mouseModeApplyState(true);need(!state.value("ok",true)&&joyStarts==0&&gamebarOn&&g_legacyGamebarMouseRetirement,"failed-gamebar-stop-prevents-joy-start");
 reset();g_mouseBackend="ymcc";joyRunning=true;joyStopFails=true;state=mouseModeApplyState(true);need(!state.value("ok",true)&&!g_desktopMouseFeeding,"failed-joy-stop-prevents-ymcc-start");
 reset();g_mouseBackend="ymcc";joyRunning=true;state=mouseModeApplyState(true);need(state.value("ok",false)&&!joyRunning&&g_desktopMouseFeeding&&joyStops==1,"confirmed-provider-handoff");
 enum class Blocker {Game,Overlay,NonDesktop,PowerUnavailable,PowerRevoked,StaleDesktop,ReleasePending};
 for(const int decisionMode:{1,2}){
  for(const auto [blocker,reason]:std::initializer_list<std::pair<Blocker,const char*>>{
      {Blocker::Game,"ymcc-cannot-resume-while-a-game-runs"},
      {Blocker::Overlay,"ymcc-cannot-resume-over-its-overlay"},
      {Blocker::NonDesktop,"ymcc-cannot-resume-over-an-unqualified-window"},
      {Blocker::PowerUnavailable,"ymcc-cannot-resume-without-shared-power"},
      {Blocker::PowerRevoked,"ymcc-cannot-resume-on-revoked-power"},
      {Blocker::StaleDesktop,"ymcc-cannot-resume-after-desktop-proof-retires"},
      {Blocker::ReleasePending,"ymcc-cannot-resume-while-an-old-button-release-is-pending"}}){
   reset();selectMouseBackendLocked("ymcc");g_mousePolicyMode=decisionMode;
   switch(blocker){
    case Blocker::Game: observedDesktop.gameRunning=true;break;
    case Blocker::Overlay: observedDesktop.ymcc=true;break;
    case Blocker::NonDesktop: observedDesktop.desktop=false;break;
    case Blocker::PowerUnavailable: powerAvailable=false;break;
    case Blocker::PowerRevoked: powerRevoked=true;break;
    case Blocker::StaleDesktop: desktopCurrent=false;break;
    case Blocker::ReleasePending: releaseSucceeds=false;break;
   }
   g_desktopMouseFocusResume=7;state=mouseModeApplyState(true);
   need(!state.value("ok",true)&&!g_desktopMouseFeeding&&g_desktopMouseFeedSession==0&&resumedPointer==0,reason);
  }
  reset();selectMouseBackendLocked("ymcc");g_mousePolicyMode=decisionMode;g_desktopMouseFocusResume=7;
  state=mouseModeApplyState(true);
  need(state.value("ok",false)&&g_desktopMouseFeeding&&g_desktopMouseFeedSession==1&&resumedPointer==7&&g_desktopMouseFocusResume==0,
      "desktop-provider-hands-the-old-pointer-proof-to-resume-only-after-new-admission");
 }
 reset();g_legacyGamebarMouseRetirement=true;gamebarHr=E_ACCESSDENIED;state=mouseModeApplyState(true);need(!state.value("ok",true)&&writes==0,"unreadable-provider-no-write");
 reset();g_legacyGamebarMouseRetirement=true;gamebarHr=REGDB_E_CLASSNOTREG;state=mouseModeApplyState(true);need(state.value("ok",false)&&joyRunning,"absent-microsoft-component-allows-joy");
 reset();g_mouseBackend="ymcc";g_legacyGamebarMouseRetirement=true;gamebarHr=REGDB_E_CLASSNOTREG;state=mouseModeApplyState(true);need(state.value("ok",false)&&g_desktopMouseFeeding&&writes==0,"native-mouse-never-requires-the-old-component");
 reset();g_mouseBackend="ymcc";joyRunning=g_desktopMouseOwnsJoyHandoff=true;state=mouseModeApplyState(false);need(state.value("ok",false)&&!joyRunning,"explicit-off-settles-pending-joy-handoff");
 reset();joyRunning=gamebarOn=g_legacyGamebarMouseRetirement=true;state=mouseModeApplyState(false);need(state.value("ok",false)&&!joyRunning&&!gamebarOn,"explicit-off-settles-both");
 reset();switchToSdOnStart=true;state=mouseModeApplyState(true);need(!state.value("ok",true)&&!joyRunning&&joyStops==1&&state.value("reason",std::string{})=="steamdeck_target_changed","late-sd-switch-withdraws-start");
 reset();switchToSdOnStart=joyStopFails=true;state=mouseModeApplyState(true);need(!state.value("ok",true)&&state.value("on",false)&&state.value("reason",std::string{})=="steamdeck_cleanup_failed","failed-sd-withdrawal-remains-visible");
 reset();state=handlers.at("mouseMode.set")(json{{"on","yes"}});need(!state.value("ok",true)&&writes==0,"invalid-explicit-state-rejected");
 reset();state=mouseModeApplyState(true,[]{return false;});need(!state.value("ok",true)&&joyStarts==0,"changed-foreground-prevents-enable");
 reset();g_mousePolicyMode=1;state=mouseModeApplyState(true,[]{return !joyRunning;});need(!state.value("ok",true)&&!joyRunning&&joyStops==1,"changed-foreground-withdraws-late-enable");
 reset();g_mousePolicyMode=1;joyRunning=simulateJoyNoop=true;exclusiveSupported=true;exclusiveState=2;
 auto held=std::make_shared<NativeDesktopMouseRequest>();held->reader=JOYXOFF_EXE;g_nativeDesktopMouseRequest=held;
 state=mouseModeApplyState(true,[]{return !joyEnableNoops;});
 need(!state.value("ok",true)&&state.value("reason",std::string{})=="foreground_changed"&&state.value("joyEnableUnchanged",false)&&joyEnableNoops==1&&
      joyRunning&&!joyStops&&!joyStarts&&g_nativeDesktopMouseRequest.load()==held,
      "stale Auto no-op preserves the running Joy provider and its physical lease");
 state=mouseModeApplyState(true);
 need(state.value("ok",false)&&state.value("joyEnableUnchanged",false)&&joyEnableNoops==2&&
      joyRunning&&!joyStops&&!joyStarts&&g_nativeDesktopMouseRequest.load()==held,
      "fresh Auto no-op tells the policy it cannot withdraw a launch after a late focus change");
 reset();g_mousePolicyMode=1;joyRunning=simulateJoyNoop=switchToSdOnStart=true;
 state=mouseModeApplyState(true,[]{return !joyEnableNoops;});
 need(!state.value("ok",true)&&!joyRunning&&joyEnableNoops==1&&joyStops==1,
      "Steam takes precedence over an already-running Joy no-op");
 reset();g_mousePolicy.receipt={{"ok",false},{"error","owned-stop-failed"},{"mode","auto"},{"scene","ymcc"}};state=mousePolicyGet();need(!state.value("ok",true)&&state.value("error",std::string{})=="owned-stop-failed","refresh-preserves-policy-failure");
 reset();state=mouseModeSetBackend("bad");need(!state.value("ok",true)&&writes==0&&saves==0,"invalid-provider-rejected");
 reset();joyRunning=true;state=mouseModeSetBackend("steam");need(!state.value("ok",true)&&state.value("reason",std::string{})=="steam-desktop-mouse-retired"&&g_mouseBackend=="joyxoff"&&joyRunning&&reads==0&&writes==0&&saves==0,"retired-steam-backend-cannot-touch-working-provider");
 reset();state=handlers.at("summon.set")({{"mouseBackend","steam"}});need(g_mouseBackend=="joyxoff"&&state["mouseBackend"]=="joyxoff"&&writes==0,"legacy-preference-ipc-cannot-select-steam");
 for(int target=0;target<5;++target){
  reset();joyRunning=true;
  if(target==0)g_machineIdentity.family=YmccFamily::ValveSteamDeck;
  if(target==1)requestedPersona="steamdeck";
  if(target==2)g_inputHostBuildPersona="steamdeck";
  if(target==3)g_inputHostBoundPersona="steamdeck";
  g_mouseToggle=true;
  state=handlers.at("summon.set")({{"mouseBackend","ymcc"},{"mouseToggle",false}});
  need(state["mouseBackend"]=="joyxoff"&&savedGamepad["mouseBackend"]=="joyxoff"&&!g_desktopMouseBackendSelected&&
       joyRunning&&reads==0&&writes==0&&policyWakes==0,"shortcut-save-cannot-bypass-mouse-provider-ownership");
  need(state["mouseToggle"]==false&&savedGamepad["mouseToggle"]==false&&saves==1,"shortcut-save-still-persists-shortcut-with-stale-backend");
 }
 reset();model=handlers.at("mouseMode.setBackend")({{"backend","ymcc"}});
 need(model.value("ok",false)&&g_mouseBackend=="ymcc"&&g_desktopMouseOwnsJoyHandoff&&savedGamepad["mouseBackend"]=="ymcc",
      "dedicated-backend-handler-still-selects-ymcc-and-records-joy-handoff");
 state=handlers.at("summon.set")({{"mouseBackend","joyxoff"}});
 need(state["mouseBackend"]=="ymcc"&&savedGamepad["mouseBackend"]=="ymcc"&&g_desktopMouseOwnsJoyHandoff&&policyWakes==0&&writes==0,
      "stale-shortcut-save-cannot-switch-back-or-retire-joy-handoff");
 for(const char* mode:{"on","auto","off"}){
  reset();savedGamepad={{"mouseBackend","steam"},{"mouseMode",mode},{"enabled",true},{"bDoubleMinimize",false},{"startDoubleF7",false},{"tdpShortcut",true},{"fpsShortcut",false},{"killGame",true},{"openKeyboard",true},{"returnDesktop",true},{"mouseToggle",true},{"otherUserSetting",71}};
  summonLoad();need(g_mouseBackend=="joyxoff"&&g_mousePolicyMode.load()==0&&saves==1&&savedGamepad["mouseMode"]=="off"&&savedGamepad["otherUserSetting"]==71&&!g_bDoubleMinimize&&!g_fpsShortcut&&writes==0,"retired-steam-preference-migrates-off-without-input-io");
  summonLoad();need(saves==1,"migration-is-idempotent-after-persisted-normalization");
 }
 for(const char* backend:{"joyxoff","ymcc","gamebar"}){
  reset();savedGamepad={{"mouseBackend",backend},{"mouseMode","auto"},{"enabled",true},{"bDoubleMinimize",true},{"startDoubleF7",false},{"tdpShortcut",true},{"fpsShortcut",true},{"killGame",true},{"openKeyboard",true},{"returnDesktop",true},{"mouseToggle",true}};
  const bool legacy=std::string(backend)=="gamebar";
  summonLoad();need(g_mouseBackend==(legacy?"ymcc":backend)&&g_legacyGamebarMouseRetirement==legacy&&g_mousePolicyMode.load()==1&&saves==0&&writes==0,"load-preserves-mode-and-detects-legacy-without-input-io");
 }
 reset();joyRunning=true;state=handlers.at("mouseMode.get")(json::object());need(readbackAdmissions==1&&state.value("on",false)&&writes==0,"real-get-wires-fresh-on-through-policy-admission-without-control");
 reset();joyKnown=false;state=handlers.at("mouseMode.get")(json::object());need(readbackAdmissions==1&&!state.value("stateKnown",true)&&writes==0,"real-get-wires-unknown-through-policy-admission");
 std::cout<<json{{"status","PASS"},{"cases",cases},{"consumer","extracted-production-provider-consumers;policy-scheduling-explicit-boundary"}}.dump();return 0;
}catch(const std::exception& error){std::cout<<json{{"status","FAIL"},{"error",error.what()}}.dump();return 1;}}
