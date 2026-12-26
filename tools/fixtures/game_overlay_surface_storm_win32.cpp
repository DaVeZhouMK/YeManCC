// Actual surface lifecycle functions plus real Carrier/DisplayTreeLease.
// WebView/COM and panel input attachment are declared faultable ports.
#include <windows.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <atomic>
#include <chrono>
#include <filesystem>
#include <fstream>
#include <functional>
#include <mutex>
#include <json.hpp>
static unsigned removeFailures=0,destroyFailures=0;static HWND failedDestroy=nullptr;
static BOOL fixtureRemoveSubclass(HWND h,SUBCLASSPROC p,UINT_PTR id){if(removeFailures){--removeFailures;SetLastError(ERROR_ACCESS_DENIED);return FALSE;}return ::RemoveWindowSubclass(h,p,id);}
static BOOL fixtureDestroy(HWND h){if(destroyFailures){--destroyFailures;failedDestroy=h;SetLastError(ERROR_ACCESS_DENIED);return FALSE;}return ::DestroyWindow(h);}
static HWND summonForeground=nullptr;
static bool fakeCarrierForeground=false;
static HWND fixtureCarrierForeground(){return fakeCarrierForeground?summonForeground : ::GetForegroundWindow();}
#define RemoveWindowSubclass fixtureRemoveSubclass
#define GetForegroundWindow() fixtureCarrierForeground()
#include "game_overlay_presentation.h"
#undef GetForegroundWindow
#include "game_overlay_display_tree_lease.h"
#include "shortcut_window_toggle.h"
#include "window_taskbar_layout.h"
#include "controller_editor_width.h"
#include "sleep_power_dispatch.h"
#include "sleep_power_observation.h"
#include "touch_haptic_dispatch.h"
#include "fan_physical_wake.h"
#include "game_overlay_route.h"
#include "monitor_identity.h"
#include "native_foreground_source_policy.h"
#undef RemoveWindowSubclass
using json=nlohmann::json;
static ymcc::gameoverlay::Carrier g_gameOverlay;
static HWND g_hwnd=nullptr,g_gameOverlaySurface=nullptr,child=nullptr;
static bool g_gameOverlaySurfaceAttached=false,g_webviewReady=true,g_deferFirstShow=false;
static bool g_gameOverlaySurfaceReturnPending=false;
static std::atomic<bool> g_fullHeight=false;
static std::atomic<bool> g_exitRequested=false,g_shortcutRecordingActive=false;
static ymcc::sleeppower::SharedPowerV1 sharedPower;
static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* value,std::uint32_t bytes){if(!value||bytes<sizeof(*value))return 0;*value=sharedPower;return 1;}
struct FocusSessionPort{
 bool active=false,lightNoGame=false,returning=false,lightForegroundAcquired=false,strictReturnOnly=false;
 ULONGLONG returnStarted=0,returnDeadline=0,returnNextAt=0;
 struct {bool fullscreen=false; DWORD pid=0;} target;
};static FocusSessionPort g_focusSession;
static unsigned returnFailures=0,attachFailures=0,submitFailures=0,retargetCalls=0;
struct ControllerPort {bool visible=false;RECT bounds{};HRESULT put_IsVisible(BOOL v){visible=v!=FALSE;return S_OK;}HRESULT put_Bounds(RECT r){if(submitFailures){--submitFailures;return E_FAIL;}bounds=r;return S_OK;}HRESULT NotifyParentWindowPositionChanged(){return S_OK;}};
struct ViewPort{HRESULT get_BrowserProcessId(UINT32*){return E_NOTIMPL;}HRESULT ExecuteScript(const wchar_t*,void*){return S_OK;}};
static ControllerPort controller;static ViewPort view;static ControllerPort* g_ctrl=&controller;static ViewPort* g_view=&view;
struct CompositionPort {
 bool enabled=true,background=false;HWND parent=nullptr;
 bool active()const{return enabled;}
 bool handle(HWND,UINT,WPARAM,LPARAM,LRESULT&){return false;}
 void setBackgroundInput(bool on){background=on;}
 HRESULT retarget(HWND h){++retargetCalls;if(h==g_hwnd&&returnFailures){--returnFailures;return E_FAIL;}parent=h;if(child)SetParent(child,h);return S_OK;}
};static CompositionPort g_mainWebViewComposition;
struct PanelPort {
 bool attached=false,hidden=false;void close(){attached=false;hidden=false;}
 void hide(){hidden=true;}
 bool attach(HWND,CompositionPort&){if(attachFailures){--attachFailures;return false;}attached=true;return true;}
 bool synchronize(){return attached;}bool ready()const{return attached&&!hidden;}bool retired()const{return false;}
};static PanelPort g_gameOverlayPanel;
static ymcc::gameoverlayinput::DisplayTreeLease g_gameOverlayDisplayTree;
static ymcc::editorwidth::Session g_controllerEditorWidth;
static int g_baseW=580,g_baseH=780;
static bool windowPlacementIsLeft(){return false;}
#include "editor-width-consumers.inc"
static ymcc::radial::ReleaseGate g_gameOverlayReturn;
static std::atomic<std::shared_ptr<const ymcc::gameoverlay::Binding>> g_gameOverlayReturning;
struct FocusTargetSnapshot{
 HWND hwnd=nullptr;DWORD pid=0;bool valid=false;
 ULONGLONG processCreated=0;std::wstring path,className;bool fullscreen=false;
};
static ULONGLONG summonTick=100;
static std::uint64_t g_summonGeneration=0;
static std::atomic<std::uint64_t> g_summonRegistrationGeneration=0;
static std::atomic<bool> g_inputReady{false};
static std::atomic<bool> g_controllerFrontendIsolationEnabled{true},g_inputCaptureStop{false},
 g_inputHostPowerAdmissionRevoked{false},g_inputHostFaultHoldsStart{false};
static std::atomic<std::uint64_t> g_msiMainSourceRevision{1},g_xinputTopologyEpoch{1};
static std::uint64_t inputHostEpochToken(){return 1;}
static bool useProductionOverlayRoute=false;
static long long g_nativeKeyboardShortcutRevision=1;
static bool g_mainWindowWasMaximized=false;
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& out);
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& expected);
namespace ymcc::screenpads {
// Fixture port for current-power/readiness checks; shared input and button-configuration owners are modeled separately.
static bool summonPowerCurrent(const ymcc::sleeppower::SharedPowerV1& power){return sharedPowerLifecycleCurrent(power)&&g_inputReady.load(std::memory_order_acquire);}
}
static void gameOverlaySurfaceRecord(const char*,const json& =json::object())noexcept{}
static json dismissReceipt;
static void appendNativeLifecycleLog(const char* event,const json& data){
 if(std::string_view(event)=="game-overlay-surface"&&data.value("phase","")=="hide-request"&&!g_gameOverlay.active()&&!g_gameOverlayPanel.ready())dismissReceipt=data;
}
static bool radialHasInputOwner(){return false;}static bool customSteamLibraryInputSuppressed(){return false;}
static ULONGLONG fixtureBirth=10;
static std::wstring fixtureImage;
static bool fixtureIdentityUnavailable=false,fixtureMonitorExternal=false;
static bool focusQueryProcessIdentity(DWORD pid,std::wstring* path,ULONGLONG* birth){
 if(fixtureIdentityUnavailable||pid!=GetCurrentProcessId()||!birth)return false;
 if(path)*path=fixtureImage;
 *birth=fixtureBirth;return true;
}
static bool focusTargetIdentityMatches(const FocusTargetSnapshot& target,DWORD pid){
 if(!useProductionOverlayRoute)return true;
 ULONGLONG birth=0;return focusQueryProcessIdentity(pid,nullptr,&birth)&&birth==target.processCreated;
}
static std::uint64_t currentPowerGeneration(){return sharedPower.generation;}
static bool focusMainWindowIsForeground();
static void desktopMousePresentationChanged() noexcept {} // Desktop mouse policy is outside this fixture.
static std::mutex g_virtualOutputObservationMx;
static struct {std::uint64_t hostEpoch=0;int verdict=0;} g_virtualOutputSuppression;
struct FocusPlan{const char* virtualUiPersona="";bool steamDeckTarget=false,ps5Target=false,msiTarget=false;};
static struct {bool enabled=true,virtualTargetEnabled=false;} g_realStickTest;
#define GetForegroundWindow() summonForeground
#include "overlay-input-consumer.inc"
#undef GetForegroundWindow
static void closeSplash(){}static void controllerIsolationOverlayRendererProbe(){}[[maybe_unused]] static void ipc_emit(const char*,const json&){}
static bool focusMainWindowIsForeground(){return summonForeground&&summonForeground==g_hwnd;}
static unsigned summonFailedNotices=0;
static void nativeShortcutFeedback(const std::string& action,const char* state,const char*,const std::string&){
 if(action=="window.summon"&&std::string_view(state)=="failed")++summonFailedNotices;
}
[[maybe_unused]] static bool ipc_emit_shared_power_fact(const json&,bool,bool&,std::vector<int>&){return true;}
[[maybe_unused]] static bool sleepPowerQueueProjection(HWND){throw std::logic_error("unselected WebView transport fallback");}
static void gameOverlayStop(const char* reason){g_gameOverlay.end(reason);}
static constexpr UINT SUMMON_FOCUS_TIMER_ID=1,RETURN_GAME_FOCUS_TIMER_ID=2;
static LRESULT windowOverlayPrelude(HWND h,UINT m,WPARAM w,LPARAM l){
#include "window-overlay-prelude.inc"
 return -1;
}
static bool gameOverlayOwnPresentationPeer(HWND){return false;}
static HWND g_keyFeedbackPresentedOverlay=nullptr;
static std::atomic<unsigned long long> g_keyFeedbackConfirmEpoch{1},g_keyFeedbackPresentationRevision{0},g_keyFeedbackStrengthRevision{1};
static std::atomic<int> g_keyFeedbackStrength{35};
static std::atomic<bool> g_keyFeedbackSoundEnabled{true};
struct KeyFeedbackConfirm {
 unsigned long long sequence,issued,epoch;int strength;HWND window;ymcc::touchhaptic::SourceToken source;
 ymcc::sleeppower::SharedPowerV1 power;unsigned long long presentation;
};
struct InputCaptureGamepadSnapshot {
 bool live=false,readContextStable=false;
 unsigned long long readContinuityGeneration=0;
 ULONGLONG readCompletedTick=0;
 ymcc::sleeppower::SharedPowerV1 sharedPower;
 ymcc::touchhaptic::SourceToken feedbackSource;
 unsigned connectedMask=0;std::string inputSource="none";
 std::uint64_t readPowerGeneration=1,readTopologyGeneration=1,readIdentityGeneration=1,
  neptuneRawGeneration=4,neptuneRevision=9,neptuneTick=990;
};
static std::mutex g_inputCaptureGamepadSnapshotMx;
static InputCaptureGamepadSnapshot g_inputCaptureGamepadSnapshot;
static std::vector<KeyFeedbackConfirm> feedbackTickets;
static void keyFeedbackPlayConfirm(KeyFeedbackConfirm ticket){feedbackTickets.push_back(ticket);}
static bool gamepadSerialSubmit(std::function<void()> job){job();return true;}
#define GetTickCount64() summonTick
#include "window-feedback-consumer.inc"
#undef GetTickCount64
static void keyFeedbackPresentation(bool visible,const ymcc::sleeppower::SharedPowerV1& power,bool userEdge=true){
 WindowKeyFeedbackScope::observe(visible,userEdge,++g_keyFeedbackPresentationRevision,power);
}
#define DestroyWindow fixtureDestroy
#include "surface-consumers.inc"
#undef DestroyWindow
enum class GameOverlayAttempt{Ordinary,Begun,Refused};
static std::atomic<std::uint64_t> g_quickGamePresentation=1;
static std::uint64_t quickPresentationAtIsolation=0;
static std::atomic<bool> g_focusIsolationGameOpen=false;static FocusTargetSnapshot g_pendingSummonTarget;
static unsigned registrationCalls=0,ordinaryShows=0;static bool refuseRoute=false,ordinaryRoute=false;
static DWORD pausedFixturePid=0;
static bool focusTargetHasPauseMarker(DWORD pid){return pausedFixturePid&&pid==pausedFixturePid;}
static ymcc::gameoverlay::Binding binding(){
 ymcc::gameoverlay::Binding b;b.globalProbe=true;b.originalUiInput=true;b.power=currentPowerGeneration();
 if(!g_summonRegistrationGeneration.load())g_summonRegistrationGeneration=++g_summonGeneration;
 b.originalUiToken=g_summonRegistrationGeneration.load();return b;
}
static void focusShortcutInputEvidence(const char*,std::uint64_t,bool){}
static std::atomic<bool> g_focusIsolationPrepared=false;
static std::atomic<ULONGLONG> g_focusLightProofNotBefore=0;
static std::pair<std::uint64_t,std::uint64_t> g_focusIsolationPowerPeriod;
static std::pair<std::uint64_t,std::uint64_t> g_focusSessionPowerPeriod;
static unsigned focusPowerReturns=0;
static void focusPrepareIsolationBeforeShow(){quickPresentationAtIsolation=g_quickGamePresentation.load();g_focusIsolationPrepared=true;g_focusIsolationPowerPeriod={sharedPower.generation,sharedPower.suspendSerial};}
static void focusEndIsolationOnUi(){g_focusIsolationPrepared=false;}
static void focusClearSession(){++focusPowerReturns;g_focusSession={};g_focusSessionPowerPeriod={};g_gameOverlay.end("controller-focus-return");if(useProductionOverlayRoute)g_summonRegistrationGeneration=0;}
static bool focusLosslessSharedPowerChanged(const ymcc::sleeppower::SharedPowerV1&){return true;}
static bool taskViewSharedPowerChanged(const ymcc::sleeppower::SharedPowerV1&){return true;}
static std::uint64_t g_focusSessionSequence=0;
static unsigned g_summonFocusRetries=0,focusExternalCalls=0;
static bool g_summonAltTried=false,fixtureLosslessVeto=false,fixturePowerVeto=false;
static void focusLightHandoffCancel(){}
static void focusReleaseOwnedTopmost(){}
static bool focusLightReturnTick(ULONGLONG){++focusExternalCalls;return true;}
static bool focusLosslessReturnBegin(ULONGLONG){return fixtureLosslessVeto;}
static bool focusSessionPowerAllowsAction(ymcc::sleeppower::SharedPowerV1* out){*out=sharedPower;return !fixturePowerVeto;}
static bool focusGameControlBlocked(){return false;}
static bool focusPidIsManuallyPaused(DWORD){return false;}
static bool refocusPreviousWindow(){++focusExternalCalls;return true;}
static void hideWindowAnimated(HWND h){ShowWindow(h,SW_HIDE);}
static std::function<void()> onBackgroundHide;
static void hideWindowAnimated(HWND,bool,const char*);
static unsigned taskViewInvalidations=0;
static void taskViewInvalidateHandover() noexcept {++taskViewInvalidations;}
static LRESULT dispatchOverlaySysCommand(HWND h,WPARAM w){
    switch(WM_SYSCOMMAND){
#include "overlay-syscommand-dispatch.inc"
        break;
    }
    return 1;
}
static bool focusLightNoGameQualified(ULONGLONG){return false;}static bool focusLightIsolationCurrent(){return true;}
static json nativeSummonCandidateSnapshot(const FocusTargetSnapshot&,std::uint64_t generation,const ymcc::sleeppower::SharedPowerV1&){return{{"generation",generation}};}
static bool fixtureRegisteredTarget=false,fixturePendingTarget=false;
static void queueSummonGameRegistration(const FocusTargetSnapshot& target,std::uint64_t,const ymcc::sleeppower::SharedPowerV1&){
 fixtureRegisteredTarget=target.valid||target.pid||target.hwnd;++registrationCalls;
}
static void bringToFront(HWND h,bool maximize,bool outsideSteamFse,const std::function<bool()>* current=nullptr,bool* committed=nullptr){if(current&&!(*current)())return;if(outsideSteamFse)throw std::logic_error("unselected ROG FSE show");if(committed)*committed=true;++ordinaryShows;ShowWindow(h,maximize?SW_MAXIMIZE:SW_SHOWNOACTIVATE);g_ctrl->put_IsVisible(TRUE);}
static bool gameOverlayEnabled(){return true;}
static std::string fixtureManufacturer,fixtureBoard;
static auto nativeForegroundProfile(){return ymcc::nativeForeground::machineProfile(fixtureManufacturer,fixtureBoard);}
// Deck game-route ports: only the canonical source, GameValve and virtual
// transaction are supplied. Route, summon, visibility and return run unchanged.
#include "virtual_output_status.h"
#include "../../capabilities/SteamDeckCapability.h"
namespace ymcc::neptune_source {
static bool chassis(){using namespace capabilities::deck;return supported(identify(fixtureManufacturer,fixtureBoard,fixtureBoard));}
}
namespace ymcc::sonydual {static std::atomic<bool> available{false};}
static std::atomic<bool> g_externalPriorityPolicyEnabled{},g_externalPriorityVirtualSuspended{};
static std::atomic<unsigned> g_externalPrioritySourceMask{},g_inputHostVirtualIntentWriters{};
static std::atomic<std::uint64_t> g_gameRulesEpoch{2},g_xinputSlotIdentityEpoch{1},g_hidResolveCacheGeneration{4},
 g_inputHostVirtualIntentRevision{},g_inputHostEpochMirror{};
enum class NativeGameDiscoveryState { Complete,Pending };
struct DeckGamePort {
 struct {DWORD pid=0;ULONGLONG processCreated=0;std::wstring path;} game;
 NativeGameDiscoveryState discoveryState=NativeGameDiscoveryState::Complete;
 std::uint64_t rulesEpoch=2,qualificationObservedAt=1;
};
static std::atomic<std::shared_ptr<const DeckGamePort>> g_gameValveObservation;
static std::string fixtureDeckPersona="disabled";
static std::string inputHostConfiguredPersona(){return fixtureDeckPersona;}
namespace ymcc::bootmode {
static struct {bool activeKnown=false,active=false;} fixturePlatform;
static auto readPlatform(){return fixturePlatform;}
}
static HRESULT fixtureQueryUserNotificationState(QUERY_USER_NOTIFICATION_STATE* state){*state=QUNS_ACCEPTS_NOTIFICATIONS;return S_OK;}
static bool fixtureSteamLightExcluded=false;
static bool focusPrepareSummonSession(std::uint64_t* ticket,bool excludeSteamLight){
 if(!ymcc::presentationpower::ready(sharedPower))return false;
 fixturePendingTarget=g_pendingSummonTarget.valid||g_pendingSummonTarget.hwnd||g_pendingSummonTarget.pid;
 focusPrepareIsolationBeforeShow();fixtureSteamLightExcluded=excludeSteamLight;*ticket=1;g_focusSession.active=true;return true;
}
static unsigned fixtureNativeEdges=0;
static bool fixtureLastIsolationRequest=false;
static void msiNativeForegroundUiEvent(bool,bool=false,const ymcc::sleeppower::SharedPowerV1* =nullptr,
 std::uint64_t=0,std::uint64_t=0){++fixtureNativeEdges;fixtureLastIsolationRequest=gamepadUiOutputIsolationEligible();}
static void desktopMouseSummonHidden(std::uint64_t,HWND){}
static void steamLightGamepadUiChanged(){}
#define SHQueryUserNotificationState fixtureQueryUserNotificationState
#define GetForegroundWindow() summonForeground
static ymcc::ShortcutWindowVisibility readShortcutWindowVisibility(HWND);
// All fixture HWNDs belong to this private process. Model a distinct caller
// identity only at the production admission check, not in the carrier.
#define GetCurrentProcessId() (fixtureMonitorExternal?0u:(::GetCurrentProcessId)())
#define gameOverlayTryBegin productionGameOverlayTryBegin
#define GetTickCount64() summonTick
#include "overlay-route-consumers.inc"
#undef GetTickCount64
#undef gameOverlayTryBegin
#undef GetCurrentProcessId
#undef GetForegroundWindow
#undef SHQueryUserNotificationState
static GameOverlayAttempt gameOverlayTryBegin(const FocusTargetSnapshot& target,bool maximize,bool& rogFse,const std::function<bool()>* current=nullptr){
 if(useProductionOverlayRoute)return productionGameOverlayTryBegin(target,maximize,rogFse,current);
 rogFse=false;
 if(ordinaryRoute||(pausedFixturePid&&!target.valid))return GameOverlayAttempt::Ordinary;
 return !refuseRoute&&gameOverlaySurfaceShow(target,binding(),false,{},maximize,current)?GameOverlayAttempt::Begun:GameOverlayAttempt::Refused;
}
#define GetForegroundWindow() summonForeground
// Keep the real WS_VISIBLE/IsIconic tests. Only supply the DWM observation
// for the main HWND: a private desktop cannot put itself in Xbox FSE.
static std::optional<DWORD> fixtureMainCloak;
static HRESULT fixtureDwmGetWindowAttribute(HWND h,DWORD attr,void* value,DWORD size){
 if(fixtureMainCloak&&h==g_hwnd&&attr==DWMWA_CLOAKED&&size==sizeof(DWORD)){
  *static_cast<DWORD*>(value)=*fixtureMainCloak;return S_OK;
 }
 return ::DwmGetWindowAttribute(h,attr,value,size);
}
#define DwmGetWindowAttribute fixtureDwmGetWindowAttribute
#define GetTickCount64() summonTick
#include "summon-consumer.inc"
#undef DwmGetWindowAttribute
#undef GetTickCount64
#undef GetForegroundWindow
// All other public power consumers are inert ports. The actual projector and
// actual monitor delivery deduplication are extracted unchanged from main.cpp.
enum class PowerLifecycle : uint8_t { Ready, Suspending, Suspended, Resuming };
static const char* powerLifecycleName(PowerLifecycle value){
    switch(value){case PowerLifecycle::Ready:return "Ready";case PowerLifecycle::Suspending:return "Suspending";
    case PowerLifecycle::Suspended:return "Suspended";default:return "Resuming";}
}
static std::atomic<bool> g_sharedPowerProjectionPending=false,g_sensorSuspendCallbackActive=false;
static std::atomic<bool> g_ayaLightingProjectionRecheck=false;
static std::atomic<bool> g_sleepPowerRedeliveryArmed=false;
static std::atomic<bool> g_powerResumeCommitRedelivery=false,g_powerInputRecoverRedelivery=false;
static std::atomic<std::uint64_t> g_sharedPowerPublicationRevision=0;
static ymcc::sleeppower::GameWakeCompletion g_gameWakeRecoveryCompletion;
static unsigned redeliveries=0,otherPowerConsumers=0,monitorInvalidations=0;
static void sleepPowerArmRedelivery(HWND){++redeliveries;g_sleepPowerRedeliveryArmed=true;}
static bool sleepPowerArmUnknownRedelivery(HWND window,unsigned long long){sleepPowerArmRedelivery(window);return true;}
static void sharedPowerProjectionConsumerFailed(const char*,const ymcc::sleeppower::SharedPowerV1* =nullptr,const std::uint64_t* =nullptr){}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& value){value=sharedPower;return ymcc::sleeppower::powerAdmitted(value);}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& value){return ymcc::sleeppower::powerAdmitted(sharedPower)&&ymcc::sleeppower::samePowerRevocation(value,sharedPower);}
struct MonitorPort{unsigned deliveries=0;void sharedPowerChanged(){++deliveries;}};static MonitorPort g_desktopMonitorHud,g_monitorNoticeCarrier;
// The private desktop owns neither the monitor HUD control nor radial touch observers.
struct InactivePowerPort{bool current()const{return false;}};
static const InactivePowerPort* g_monitorHudPulsePower=nullptr;
static struct {std::string nonce;} g_monitorControlLease;
static void monitorHudPulseRetire(){throw std::logic_error("unselected HUD pulse retirement");}
static bool monitorControlCurrent(){throw std::logic_error("unselected monitor control lease");}
static void monitorControlClose(){throw std::logic_error("unselected monitor control close");}
namespace ymcc::monitorgamepad {struct PowerScope{std::uint64_t generation=0,suspend=0,notification=0;};}
using StatusScope=ymcc::monitorgamepad::PowerScope;
static StatusScope gamepadStatusScope(const ymcc::sleeppower::SharedPowerV1& power) noexcept{return {power.generation,power.suspendSerial,power.observedNotificationSequence};}
static void gamepadStatusRefreshAccessories(HWND,const StatusScope&) noexcept {} // Disabled status-overlay port in this fixture.
static struct {
 bool enabled()const{return false;}
 void reconcilePower(HWND,ymcc::monitorgamepad::PowerScope,void(*)(),std::uint64_t){throw std::logic_error("unselected gamepad status reconcile");}
 void sharedPowerChanged(const ymcc::monitorgamepad::PowerScope&){throw std::logic_error("unselected gamepad status overlay");}
} g_gamepadStatusOverlay;
static void seedGamepadStatusFrame(){throw std::logic_error("unselected gamepad status seed");}
static void retireRevokedPendingChildWindows(){}
static const InactivePowerPort* g_radialTouchObserverPower=nullptr;
static bool radialTouchObserversCurrent(){throw std::logic_error("unselected radial touch observer");}
static bool radialRetireTouchObservers(){throw std::logic_error("unselected radial touch retirement");}
static json radialTouchSourceStatus(){throw std::logic_error("unselected radial touch status");}
static std::atomic<std::uint64_t> g_radialReadyDocument{0};
static std::uint64_t g_radialDocumentSerial=0;
static std::mutex g_nativeMonitorMx;struct MonitorCvPort{unsigned notifications=0;void notify_all(){++notifications;}};static MonitorCvPort g_nativeMonitorCv;
static std::atomic<bool> g_nativeMonitorPowerWaiting{false};
static void monitorSnapshotInvalidate(){++monitorInvalidations;}
static bool inputCaptureResumeSensorsForPower(){++otherPowerConsumers;return true;}
static bool msiNativeForegroundSharedPowerReady(const ymcc::sleeppower::SharedPowerV1&){++otherPowerConsumers;return true;}
static bool msiNativeForegroundSharedPowerBoundary(const ymcc::sleeppower::SharedPowerV1&){return true;}
static bool radialOverlaySharedPowerChanged(const ymcc::sleeppower::SharedPowerV1&){return true;}
static bool sharedSleepWakeClassified(std::uint64_t){return true;}static bool sgSleepRetryActive(){return false;}
namespace ymcc::sleeppower {
struct WakePort {struct Snapshot{std::uint64_t revision=1;};void ready(std::uint64_t){}Snapshot snapshot()const{return {};}};static WakePort nativeWakeFacts;
static bool wakeDeliveryAlreadyCurrent(bool known,const SharedPowerV1& before,const SharedPowerV1& now,std::uint64_t beforeWake,std::uint64_t nowWake){return known&&samePowerRevocation(before,now)&&beforeWake==nowWake;}
}
struct SleepRecoveryAuto{static void powerReady(std::uint64_t){++otherPowerConsumers;}};
static void steamOriginalRecoveryPowerReady(std::uint64_t){++otherPowerConsumers;}
namespace ymcc::lossless {struct RuntimePort{void powerChanged(){++otherPowerConsumers;}};static RuntimePort& runtimeMonitor(){static RuntimePort value;return value;}}
struct SteamControllerCursor{static void power(const ymcc::sleeppower::SharedPowerV1&){++otherPowerConsumers;}};
namespace ymcc::screenpads {static void ownerSharedPowerChanged(const sleeppower::SharedPowerV1&){++otherPowerConsumers;}}
namespace ymcc::inputHost::msiPowerWork {static void readyDelivery(const sleeppower::SharedPowerV1&){++otherPowerConsumers;}}
static void sleepPowerRedeliverCommitted(HWND){++otherPowerConsumers;}
enum class FanReadyDelivery { Idle, Settled, Deferred };
static std::uint64_t currentFanPowerGeneration(){return sharedPower.generation;}
static FanReadyDelivery fanHostScheduleEmergencyResume(std::uint64_t){++otherPowerConsumers;return FanReadyDelivery::Settled;}
static bool fanHostPhysicalWakeCurrent(){return false;}
static FanReadyDelivery fanHostPublishPhysicalWake(std::uint64_t,bool){return FanReadyDelivery::Idle;}
// This fixture owns no Fan Host and never admits a physical wake.
static ymcc::fan_wake::Observation g_fanPhysicalWake;
static ULONGLONG sgLatestKernelControlSuspendEntryFileTime() noexcept{return 0;}
static ymcc::sleeppower::Dispatch g_sleepPowerDispatch;
static bool fanStartupWakeCurrent(const ymcc::sleeppower::SharedPowerV1&,unsigned long long,unsigned long long){return false;}
static bool fanManualActivityRevision(std::uint64_t&){return false;}
static bool fanActivityIntentPresent(){return false;}
static void fanHostQueueSuspend(const char*,unsigned long long){throw std::logic_error("unselected Fan Host suspend");}
static struct {std::uint64_t revocationRevision()const{return 0;}} g_sharedPowerRevocations;
static void sgJoinLateRetryWake(const ymcc::sleeppower::SharedPowerV1&){}
struct FanResumePort{bool registered,awaitingPower;};
static FanResumePort fanHostScheduleFanResume(unsigned long long,bool){throw std::logic_error("unselected Fan Host resume");}
static void publishSharedFanWake(unsigned long long){throw std::logic_error("unselected Fan wake publication");}
static bool steamAppearancePublicReady(unsigned long long,const ymcc::sleeppower::SharedPowerV1*)noexcept{++otherPowerConsumers;return true;}
static bool nativeAyaLightingPublicReady(const ymcc::sleeppower::SharedPowerV1&){return true;}
static bool projectPowerSourceRecovery(HWND,const ymcc::sleeppower::SharedPowerV1&){return true;}
static bool deckySidebarRecheckPublicReady(const ymcc::sleeppower::SharedPowerV1&){return true;}
static bool steamWallpaperForegroundSharedPowerChanged(const ymcc::sleeppower::SharedPowerV1&){return true;}
static bool sgOfferStartupResume(const ymcc::sleeppower::SharedPowerV1&){++otherPowerConsumers;return true;}
static void sgNotifyParkedWakeGameRecovery(){}
static bool cpuUvTrialPowerChanged(){return false;}
static json sharedPowerLifecycleSnapshot(){
 if(!ymcc::sleeppower::powerObservationKnown(sharedPower))return {{"known",false},{"reason","power-context-changing"}};
 return {{"known",true},{"hardwareWritesAllowed",(sharedPower.flags&ymcc::sleeppower::kHardwareAllowed)!=0},
  {"generation",sharedPower.generation},{"phase",powerLifecycleName(static_cast<PowerLifecycle>(sharedPower.phase))},
  {"suspendSerial",sharedPower.suspendSerial},{"observedNotificationSequence",sharedPower.observedNotificationSequence},
  {"notificationPending",(sharedPower.flags&ymcc::sleeppower::kNotificationPending)!=0},
  {"inputReady",g_inputReady.load()},{"publicationRevision",sharedPower.publicationRevision}};
}
#include "public-power-consumers.inc"
static void publishPowerToActualProjector(){sharedPower.publicationRevision=++g_sharedPowerPublicationRevision;g_sharedPowerProjectionPending=true;projectSharedPowerLifecycle(g_hwnd);}
static void need(bool value,const char* why){if(!value)throw std::runtime_error(why);}
static void cleanup(){sharedPower={};sharedPower.generation=1;sharedPower.flags=ymcc::sleeppower::kKnown;removeFailures=destroyFailures=0;g_gameOverlay.end("fixture-cleanup");returnFailures=attachFailures=submitFailures=0;gameOverlaySurfaceRestore();if(g_controllerEditorWidth.active())endControllerEditorWidth(g_controllerEditorWidth.owner);if(failedDestroy&&IsWindow(failedDestroy))DestroyWindow(failedDestroy);failedDestroy=nullptr;g_mainWebViewComposition.enabled=true;g_ctrl=&controller;g_view=&view;}
#include "game_overlay_surface_render_ready_cases.inc"
// Use the real ordinary withdrawal, including its post-hide isolation audit.
// The private HWND has DefWindowProc only; no OEM handler or WebView IPC.
static bool g_rogHideEnsureDone=false;
static constexpr UINT WM_ROG_HIDE_ENSURE=WM_USER+21;
static void stopTaskbarLayoutObserver(){}
static bool windowAnimationsEnabled(){return false;}
static void ipc_emit(const char* name){
 if(std::string_view(name)=="window.hidden"&&onBackgroundHide)onBackgroundHide();
}
#include "ordinary-hide.inc"
int wmain(int argc,wchar_t** argv){
 if(argc!=2)return 2;json result={{"scope","actual surface, original overlay route, shared input/output and virtual neutral decisions; real private-desktop HWNDs; controlled OS/power/settings/Host and COM/panel ports; observes native edge requests, not isolation worker execution, renderer or device input"}};json cases=json::array();bool ok=true;
 const auto original=GetThreadDesktop(GetCurrentThreadId());auto name=L"YMCC_SurfaceStorm_"+std::to_wstring(GetCurrentProcessId());auto desktop=CreateDesktopW(name.c_str(),nullptr,nullptr,0,DESKTOP_CREATEWINDOW|DESKTOP_READOBJECTS|DESKTOP_WRITEOBJECTS,nullptr);if(!desktop||!SetThreadDesktop(desktop))return 3;
 WNDCLASSW cls{};cls.hInstance=GetModuleHandleW(nullptr);cls.lpfnWndProc=DefWindowProcW;cls.lpszClassName=L"YMCC_SurfaceStorm_Original";RegisterClassW(&cls);
 g_hwnd=CreateWindowExW(WS_EX_NOACTIVATE|WS_EX_TOOLWINDOW|WS_EX_NOREDIRECTIONBITMAP,cls.lpszClassName,L"",WS_POPUP,0,0,500,600,nullptr,nullptr,cls.hInstance,nullptr);
 child=CreateWindowExW(0,L"STATIC",L"",WS_CHILD,0,0,20,20,g_hwnd,nullptr,cls.hInstance,nullptr);g_mainWebViewComposition.parent=g_hwnd;
 auto test=[&](const char* name,auto action){try{cleanup();action();cases.push_back({{"case",name},{"pass",true}});}catch(const std::exception& e){ok=false;cases.push_back({{"case",name},{"pass",false},{"failure",e.what()}});}cleanup();};
 test("ordinary-foreground-shortcut-hides-even-when-external-return-is-vetoed",[]{
  struct Reset { ~Reset(){fixturePowerVeto=fixtureLosslessVeto=false;summonForeground=nullptr;g_focusSession={};ShowWindow(g_hwnd,SW_HIDE);} } reset;
  for (unsigned veto=0;veto<2;++veto) {
   fixtureLosslessVeto=veto==0;fixturePowerVeto=veto==1;
   ShowWindow(g_hwnd,SW_SHOWNOACTIVATE);summonForeground=g_hwnd;
   const auto before=focusExternalCalls;
   focusBeginReturnToPreviousWindow(summonTick);
   need(IsWindowVisible(g_hwnd),"non-shortcut callers still honor the veto");
   need(nativeYmccShortcutSummon({})&&!IsWindowVisible(g_hwnd),"one shortcut closes the foreground HWND despite external veto");
   need(focusExternalCalls==before,"local close must not override external focus admission");
  }
 });
 test("first-unknown-monitor-projection-is-delivered-once",[]{sharedPower.flags=0;const auto monitor=g_desktopMonitorHud.deliveries,notice=g_monitorNoticeCarrier.deliveries;monitorSharedPowerChanged();need(g_desktopMonitorHud.deliveries==monitor+1&&g_monitorNoticeCarrier.deliveries==notice+1,"initial UNKNOWN still reaches existing owners");monitorSharedPowerChanged();need(g_desktopMonitorHud.deliveries==monitor+1&&g_monitorNoticeCarrier.deliveries==notice+1,"unchanged UNKNOWN is not replayed");});
 test("96-setup-show-hide-return-cycles",[]{for(unsigned i=0;i<96;++i){need(gameOverlaySurfaceShow({},binding(),false),"show");need(g_gameOverlay.active()&&GetParent(child)==g_gameOverlaySurface,"same controller child borrowed");g_gameOverlay.end("normal-close");need(!g_gameOverlaySurface&&!g_gameOverlaySurfaceAttached&&GetParent(child)==g_hwnd&&IsWindowEnabled(child),"full return");}});
 test("setup-revoke-after-retarget-restores-without-showing",[]{
  bool revoked=false,shown=false;
  const std::function<bool()> current=[&]{if(g_gameOverlaySurfaceAttached&&!revoked){shown=IsWindowVisible(g_gameOverlaySurface)!=FALSE;sharedPower.flags|=ymcc::sleeppower::kNotificationPending;revoked=true;}return true;};
  need(!gameOverlaySurfaceShow({},binding(),false,{},false,&current)&&revoked&&!shown,"revocation after retarget must stop before showing");
  need(!g_gameOverlay.active()&&!g_gameOverlaySurface&&GetParent(child)==g_hwnd,"borrowed child restored");
 });
 test("carrier-revoke-before-show-releases-once",[]{
  bool revoked=false,shown=false;unsigned releases=0;
  const std::function<bool()> current=[&]{if(g_gameOverlay.active()&&!revoked){shown=IsWindowVisible(g_gameOverlaySurface)!=FALSE;sharedPower.flags|=ymcc::sleeppower::kNotificationPending;revoked=true;}return true;};
  need(!gameOverlaySurfaceShow({},binding(),false,[&]{++releases;},false,&current)&&revoked&&!shown,"published setup must still reject before show");
  need(releases==1&&!g_gameOverlay.active()&&!g_gameOverlaySurface&&GetParent(child)==g_hwnd,"retire partial ownership once");
 });
 test("foreground-veto-rechecks-the-bound-session",[]{
  struct ForegroundReset{~ForegroundReset(){fakeCarrierForeground=false;summonForeground=nullptr;}} reset;
  fakeCarrierForeground=true;summonForeground=g_hwnd;
  FocusTargetSnapshot target{g_hwnd,GetCurrentProcessId(),true};
  auto b=binding();b.globalProbe=false;b.target=target.hwnd;b.pid=target.pid;b.birth=1;
  need(gameOverlaySurfaceShow(target,b,false),"show with a fixed foreground target");const auto session=g_gameOverlay.snapshot();
  summonForeground=nullptr;
  need(!gameOverlayInputEligible(),"do not send controller input when foreground is unknown");
  summonForeground=g_hwnd;
  SendMessageW(session->carrier,ymcc::gameoverlay::Carrier::message,static_cast<WPARAM>(session->session),0);
  need(g_gameOverlay.snapshot()==session&&gameOverlayInputEligible(),"same session survives a recovered foreground read");
  summonForeground=child; // It now belongs to the carrier, not the target root.
  need(!gameOverlayInputEligible(),"wrong root cannot receive navigation");
  SendMessageW(session->carrier,ymcc::gameoverlay::Carrier::message,static_cast<WPARAM>(session->session),0);
  need(!g_gameOverlay.active()&&GetParent(child)==g_hwnd,"sustained foreground change returns the surface");
  summonForeground=g_hwnd;
  need(gameOverlaySurfaceShow(target,b,false),"new summon on the original target");
  const auto reopened=g_gameOverlay.snapshot();
  SendMessageW(reopened->carrier,ymcc::gameoverlay::Carrier::message,static_cast<WPARAM>(session->session),0);
  need(g_gameOverlay.snapshot()==reopened&&gameOverlayInputEligible(),"old session message cannot close or disable the new session");
  sharedPower.flags|=ymcc::sleeppower::kNotificationPending;
  need(!gameOverlayInputEligible(),"pending shared power must still deny input");
  SendMessageW(reopened->carrier,ymcc::gameoverlay::Carrier::message,static_cast<WPARAM>(reopened->session),0);
  need(!g_gameOverlay.active()&&GetParent(child)==g_hwnd,"persistent invalid power still retires and returns the surface");
 });
 test("ordinary-shortcut-waits-for-exclusive-webview-return",[]{
  need(gameOverlaySurfaceShow({},binding(),false),"show");const auto old=g_gameOverlaySurface;
  returnFailures=2;g_gameOverlay.end("close-fault");const auto calls=retargetCalls,shows=ordinaryShows;
  ordinaryRoute=true;
  const auto first=nativeYmccShortcutSummon({});
  const bool blocked=!first&&ordinaryShows==shows&&!IsWindowVisible(g_hwnd)&&g_gameOverlaySurface==old&&retargetCalls==calls+1;
  const auto second=nativeYmccShortcutSummon({});
  const bool restored=second&&ordinaryShows==shows+1&&IsWindowVisible(g_hwnd)&&!g_gameOverlaySurface&&GetParent(child)==g_hwnd&&retargetCalls==calls+2;
  ordinaryRoute=false;ordinaryShows=shows;ShowWindow(g_hwnd,SW_HIDE);
  need(blocked,"one failed explicit retry cannot show or focus the ordinary window");
  need(restored,"the next explicit ordinary summon returns the WebView before opening");
 });
 test("detached-editor-keeps-width-across-target-loss-and-reopen",[]{
  RECT before{},area{};
  need(GetWindowRect(g_hwnd,&before)&&ymcc::windowlayout::safeMonitorArea(MonitorFromWindow(g_hwnd,MONITOR_DEFAULTTONEAREST),area),"read original main geometry");
  const auto style=GetWindowLongPtrW(g_hwnd,GWL_STYLE);
  const int base=before.right-before.left,work=area.right-area.left;
  const auto width=[](HWND h){RECT r{};return GetWindowRect(h,&r)?r.right-r.left:0;};
  need(gameOverlaySurfaceShow({},binding(),false),"open detached surface at normal width");
  g_controllerEditorWidth.owner="mounted-editor";g_controllerEditorWidth.scale=1.5;
  g_gameOverlay.displayChanged();
  SendMessageW(g_gameOverlaySurface,ymcc::gameoverlay::Carrier::message,static_cast<WPARAM>(g_gameOverlay.snapshot()->session),0);
  const int expected=ymcc::editorwidth::scaledWidth(base,work,1.5);
  need(g_gameOverlay.active()&&width(g_gameOverlaySurface)==expected,"detached editor applies custom scale to its own normal layout");
  g_gameOverlay.end("target-not-foreground");
  need(!g_gameOverlaySurface&&GetParent(child)==g_hwnd&&!IsWindowVisible(g_hwnd),"return to the original hidden HWND without taking focus");
  need(g_controllerEditorWidth.owner=="mounted-editor"&&width(g_hwnd)==expected,"target loss preserves editor ownership and reapplies width on main");
  RECT client{};GetClientRect(g_hwnd,&client);
  need(EqualRect(&controller.bounds,&client),"renderer bounds follow the main client after retarget");
  need(!endControllerEditorWidth("old-editor"),"a late release cannot retire the current owner");
  for(int i=0;i<3;++i){
   need(gameOverlaySurfaceShow({},binding(),false)&&width(g_gameOverlaySurface)==expected,"repeat carrier switch never doubles already-wide bounds");
   g_gameOverlay.end("target-not-foreground");
   need(width(g_hwnd)==expected,"main remains at the chosen scale");
  }
  need(endControllerEditorWidth("mounted-editor"),"explicit close returns the width lease");
  RECT after{};GetWindowRect(g_hwnd,&after);
  need(EqualRect(&before,&after)&&GetWindowLongPtrW(g_hwnd,GWL_STYLE)==style&&!IsWindowVisible(g_hwnd),"original main rectangle and frame are restored");
 });
 test("original-summon-handler-400-toggle-actions-keep-one-route",[]{const auto start=g_summonGeneration;const auto registrations=registrationCalls;for(unsigned i=0;i<400;++i){need(nativeYmccShortcutSummon({}),"actual original summon accepted");need(g_gameOverlay.active()==(i%2==0),"original toggle owns one presentation");need(!IsWindowVisible(g_hwnd),"floating route cannot show original main HWND");need(g_summonRegistrationGeneration.load()==g_summonGeneration,"hide invalidates late original registration generation too");}need(g_summonGeneration==start+400&&registrationCalls==registrations+200&&ordinaryShows==0,"one registration for each actual open, no ordinary route");});
 test("failed-floating-route-does-not-open-ordinary-window",[]{refuseRoute=true;const auto registrations=registrationCalls;const bool accepted=nativeYmccShortcutSummon({});refuseRoute=false;need(!accepted,"refused action must not report success");need(!g_gameOverlay.active()&&!IsWindowVisible(g_hwnd)&&registrationCalls==registrations&&ordinaryShows==0,"refusal cannot create duplicate presentation or registration");});
 test("paused-captured-target-is-removed-before-summon-routing",[]{
  const auto oldPresentation=g_quickGamePresentation.load();
  const auto priorShows=ordinaryShows;
  pausedFixturePid=GetCurrentProcessId();const FocusTargetSnapshot target{g_hwnd,pausedFixturePid,true};
  const bool accepted=nativeYmccShortcutSummon(target);
  const bool oldHandoffRevokedBeforeIsolation=quickPresentationAtIsolation!=oldPresentation;
  pausedFixturePid=0;
  const bool ordinary=gameOverlayMainPresented(g_hwnd)&&!g_gameOverlay.active()&&!g_pendingSummonTarget.valid;
  ShowWindow(g_hwnd,SW_HIDE);ordinaryShows=priorShows;
  need(oldHandoffRevokedBeforeIsolation,"new presentation must revoke old Y handoff before preparing isolation");
  need(accepted&&ordinary,"paused foreground is not bound to the current or return presentation");
 });
 test("minimized-main-retains-state-and-restores-maximized-surface",[]{
  ShowWindow(g_hwnd,SW_SHOWMINNOACTIVE);g_mainWindowWasMaximized=true;
  need(IsWindowVisible(g_hwnd)&&IsIconic(g_hwnd),"test requires visible minimized HWND");
  need(nativeYmccShortcutSummon({})&&g_gameOverlay.active(),"summon from minimized main");
  RECT actual{},wanted{};need(GetWindowRect(g_gameOverlaySurface,&actual)&&ymcc::windowlayout::safeMonitorArea(MonitorFromWindow(g_gameOverlaySurface,MONITOR_DEFAULTTONEAREST),wanted)&&EqualRect(&wanted,&actual),"floating surface uses actual maximized work area");
  const auto presentationBeforeClose=g_quickGamePresentation.load();
  need(IsIconic(g_hwnd)&&nativeYmccShortcutSummon({})&&!g_gameOverlay.active()&&IsIconic(g_hwnd)&&GetParent(child)==g_hwnd,"close restores parent without raising the main window");
  need(g_quickGamePresentation.load()!=presentationBeforeClose,"explicit close revokes the pending Y handoff");
  g_mainWindowWasMaximized=false;ShowWindow(g_hwnd,SW_RESTORE);ShowWindow(g_hwnd,SW_HIDE);
 });
 test("delayed-render-coalesces-and-replays-once-with-maximize",[]{
  summonForeground=g_hwnd;const FocusTargetSnapshot target{g_hwnd,GetCurrentProcessId(),true};
  const auto start=registrationCalls;g_webviewReady=false;summonTick=100;
  need(nativeYmccShortcutSummon(target)&&!g_gameOverlay.active()&&registrationCalls==start,"accepted while renderer is busy without touching display");
  ++summonTick;need(nativeYmccShortcutSummon(target,true)&&g_pendingShortcutSummon->requestedAt==100,"second edge coalesces and does not extend deadline");
  summonTick=2400;g_webviewReady=true;replayShortcutSummonAfterRender();replayShortcutSummonAfterRender();
  need(g_gameOverlay.active()&&!g_pendingShortcutSummon&&registrationCalls==start+1,"one presentation on delayed readiness");
  RECT actual{},wanted{};need(GetWindowRect(g_gameOverlaySurface,&actual)&&ymcc::windowlayout::safeMonitorArea(MonitorFromWindow(g_gameOverlaySurface,MONITOR_DEFAULTTONEAREST),wanted)&&EqualRect(&wanted,&actual),"maximize survives render delay");
 });
 test("deferred-request-retires-on-foreground-sleep-rules-expiry-or-explicit-close",[]{
  const auto start=registrationCalls;
  for(int cause=0;cause<6;++cause){
   summonForeground=g_hwnd;g_webviewReady=false;summonTick=100;
   need(nativeYmccShortcutSummon({g_hwnd,GetCurrentProcessId(),true}),"queue deferred request");
   if(cause==0)summonForeground=nullptr;
   if(cause==1)++sharedPower.suspendSerial;
   if(cause==2)++g_nativeKeyboardShortcutRevision;
   if(cause==3)summonTick+=ymcc::kSummonIntentLifetimeMs+1;
   if(cause==4)++g_summonGeneration;
   if(cause==5)shortcutSummonClearRenderWait();
   g_webviewReady=true;replayShortcutSummonAfterRender();
   need(!g_pendingShortcutSummon&&!g_gameOverlay.active()&&registrationCalls==start,"invalidated request never opens");
  }
 });
 test("shared-power-unknown-pending-and-nonready-refuse-before-attachment",[]{for(unsigned shape=0;shape<5;++shape){sharedPower.generation=1;sharedPower.flags=shape==0?0:ymcc::sleeppower::kKnown;sharedPower.phase=shape>1?shape-1:0;if(shape==1)sharedPower.flags|=ymcc::sleeppower::kNotificationPending;const auto calls=retargetCalls;need(!gameOverlaySurfaceShow({},binding(),false)&&!g_gameOverlaySurface&&retargetCalls==calls,"held power cannot borrow or show browser");}});
 test("shared-ready-without-hardware-admission-still-allows-settings",[]{sharedPower.flags=ymcc::sleeppower::kKnown;need(!ymcc::sleeppower::powerAdmitted(sharedPower)&&gameOverlaySurfaceShow({},binding(),false),"presentation Ready must not require hardware admission");});
 test("metadata-only-shared-publication-does-not-recreate-ui",[]{need(gameOverlaySurfaceShow({},binding(),false),"show");const auto surface=g_gameOverlaySurface;const auto calls=retargetCalls;for(unsigned i=0;i<1000;++i){++sharedPower.publicationRevision;g_gameOverlay.sharedPowerChanged(sharedPower);}need(g_gameOverlay.active()&&surface==g_gameOverlaySurface&&calls==retargetCalls,"metadata cannot replay display work");});
 test("late-ready-resume-preserves-committed-original-only",[]{
  need(gameOverlaySurfaceShow({},binding(),false),"show");const auto shown=g_gameOverlay.snapshot();const auto surface=g_gameOverlaySurface;
  ++sharedPower.observedNotificationSequence;publishPowerToActualProjector();
  need(!ymcc::presentationpower::current(shown->sharedPower,sharedPower),"strict admission must reject an old pre-notification ticket");
  need(g_gameOverlay.snapshot()==shown&&g_gameOverlay.inputReady()&&gameOverlayBindingCurrent(*shown)&&GetParent(child)==surface,"ready-only receipt must not retire the committed original UI");
  ++sharedPower.suspendSerial;publishPowerToActualProjector();
  need(!g_gameOverlay.active()&&GetParent(child)==g_hwnd,"a real boundary still returns the original UI");
 });
 test("same-generation-pending-retires-ui-and-ready-does-not-reopen-it",[]{need(gameOverlaySurfaceShow({},binding(),false),"show");sharedPower.flags|=ymcc::sleeppower::kNotificationPending;g_gameOverlay.sharedPowerChanged(sharedPower);need(!g_gameOverlay.active()&&!g_gameOverlaySurface&&GetParent(child)==g_hwnd,"pending notification retires original display");sharedPower.flags=ymcc::sleeppower::kKnown;g_gameOverlay.sharedPowerChanged(sharedPower);need(!g_gameOverlay.active()&&!g_gameOverlaySurface,"Ready cannot reopen a closed presentation");need(gameOverlaySurfaceShow({},binding(),false),"next explicit summon works");});
 test("shared-focus-isolation-preserves-current-session-and-retires-old-suspend-serial",[]{
  sharedPower.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
  for(const bool light:{false,true}){
   const auto returns=focusPowerReturns;
   focusPrepareIsolationBeforeShow();g_focusSession={true,light};
   ++sharedPower.observedNotificationSequence;publishPowerToActualProjector();
   need(g_focusSession.active&&g_focusIsolationPrepared&&focusPowerReturns==returns,"late notification and Ready publication without a new sleep cannot retire the fresh focus session");
   ++sharedPower.suspendSerial;publishPowerToActualProjector();
   need(!g_focusSession.active&&!g_focusIsolationPrepared&&focusPowerReturns==returns+1,"coalesced same-generation sleep retires the old focus session");
   publishPowerToActualProjector();
   need(!g_focusSession.active&&focusPowerReturns==returns+1,"duplicate Ready neither replays nor opens a session");
   focusPrepareIsolationBeforeShow();g_focusSession={true,light};publishPowerToActualProjector();
   need(g_focusSession.active&&focusPowerReturns==returns+1,"fresh post-wake focus is not retired by delayed projection of its own episode");
   sharedPower.phase=1;publishPowerToActualProjector();
   need(!g_focusSession.active&&focusPowerReturns==returns+2,"real non-Ready phase retires even before a serial advances");
   sharedPower.phase=0;publishPowerToActualProjector();
  }
 });
 test("coalesced-suspend-serial-ready-retires-old-presentation",[]{need(gameOverlaySurfaceShow({},binding(),false),"show");++sharedPower.suspendSerial;g_gameOverlay.sharedPowerChanged(sharedPower);need(!g_gameOverlay.active()&&!g_gameOverlaySurface,"final Ready still retires pre-sleep session");});
 test("monitor-notice-current-power-metadata-is-not-replayed",[]{sharedPower.flags|=ymcc::sleeppower::kHardwareAllowed;monitorSharedPowerChanged();const auto monitor=g_desktopMonitorHud.deliveries,notice=g_monitorNoticeCarrier.deliveries,notify=g_nativeMonitorCv.notifications;for(unsigned i=0;i<1000;++i){++sharedPower.publicationRevision;monitorSharedPowerChanged();}need(g_desktopMonitorHud.deliveries==monitor&&g_monitorNoticeCarrier.deliveries==notice&&g_nativeMonitorCv.notifications==notify,"metadata must not refresh renderers or wake collection again");sharedPower.flags|=ymcc::sleeppower::kNotificationPending;monitorSharedPowerChanged();need(g_desktopMonitorHud.deliveries==monitor+1&&g_monitorNoticeCarrier.deliveries==notice+1,"actual revocation reaches both owners");});
 test("actual-common-projector-wakes-same-ready-monitor-waiter",[]{
  sharedPower.flags|=ymcc::sleeppower::kHardwareAllowed;publishPowerToActualProjector();
  const auto publication=g_sharedPowerPublicationRevision.load();
  const auto hud=g_desktopMonitorHud.deliveries,notice=g_monitorNoticeCarrier.deliveries,notifications=g_nativeMonitorCv.notifications;
  const auto retry=[] {g_sharedPowerProjectionPending=true;projectSharedPowerLifecycle(g_hwnd);};
  retry();need(g_nativeMonitorCv.notifications==notifications,"unchanged fact does not wake an idle collector");
  g_nativeMonitorPowerWaiting=true;retry();g_nativeMonitorPowerWaiting=false;
  need(g_sharedPowerPublicationRevision==publication&&g_nativeMonitorCv.notifications==notifications+1&&
      g_desktopMonitorHud.deliveries==hud&&g_monitorNoticeCarrier.deliveries==notice,
      "the same Ready retry must wake the parked collector without replaying either presentation");
  ++sharedPower.observedNotificationSequence;sharedPower.flags|=ymcc::sleeppower::kNotificationPending;
  retry();retry();
  need(g_nativeMonitorCv.notifications==notifications+2&&g_desktopMonitorHud.deliveries==hud+1&&
      g_monitorNoticeCarrier.deliveries==notice+1,"new pending fact reaches both monitor owners once before any publication");
 });
 test("actual-common-projector-retires-pending-ui-and-does-not-reopen",[]{publishPowerToActualProjector();need(gameOverlaySurfaceShow({},binding(),false),"show");sharedPower.flags|=ymcc::sleeppower::kNotificationPending;publishPowerToActualProjector();need(!g_gameOverlay.active()&&!g_gameOverlaySurface,"actual shared projection must retire UI");sharedPower.flags=ymcc::sleeppower::kKnown;publishPowerToActualProjector();need(!g_gameOverlay.active()&&!g_gameOverlaySurface,"actual Ready projection cannot summon UI");});
 test("actual-common-projector-retires-pending-ui-before-publication-advances",[]{
  publishPowerToActualProjector();need(gameOverlaySurfaceShow({},binding(),false),"show");
  const auto publication=g_sharedPowerPublicationRevision.load();
  ++sharedPower.observedNotificationSequence;sharedPower.flags|=ymcc::sleeppower::kNotificationPending;
  g_sharedPowerProjectionPending=true;projectSharedPowerLifecycle(g_hwnd);
  need(g_sharedPowerPublicationRevision==publication&&!g_gameOverlay.active()&&!g_gameOverlaySurface&&GetParent(child)==g_hwnd,
      "pending fact readback must return the attached child before the next publication");
  const auto restored=retargetCalls;
  g_sharedPowerProjectionPending=true;projectSharedPowerLifecycle(g_hwnd);
  need(retargetCalls==restored,"duplicate pending readback must not repeat the native return");
  sharedPower.flags=ymcc::sleeppower::kKnown;publishPowerToActualProjector();
  need(!g_gameOverlay.active()&&!g_gameOverlaySurface&&gameOverlaySurfaceShow({},binding(),false),
      "current Ready waits for the next explicit summon and admits it");
 });
 test("failed-return-at-sleep-boundary-recovers-only-on-explicit-post-wake-summon",[]{publishPowerToActualProjector();need(gameOverlaySurfaceShow({},binding(),false),"show");const auto old=g_gameOverlaySurface;returnFailures=1;sharedPower.flags|=ymcc::sleeppower::kNotificationPending;publishPowerToActualProjector();need(!g_gameOverlay.active()&&g_gameOverlaySurface==old&&!IsWindowVisible(old),"failed sleep-boundary return stays hidden and owned");sharedPower.flags=ymcc::sleeppower::kKnown;++sharedPower.suspendSerial;publishPowerToActualProjector();need(!g_gameOverlay.active()&&g_gameOverlaySurface==old,"Ready does not retry or replay hidden owner");need(gameOverlaySurfaceShow({},binding(),false),"explicit post-wake summon recovers");});
 test("actual-common-projector-contains-reentrant-close-publication",[]{
  for(const bool alreadyArmed:{false,true}){
   sharedPower.flags=ymcc::sleeppower::kKnown;publishPowerToActualProjector();
   bool nested=false,deferredInside=false;
   need(gameOverlaySurfaceShow({},binding(),false,[&]{
    nested=true;
    const auto beforeNested=redeliveries;
    sharedPower.publicationRevision=++g_sharedPowerPublicationRevision;
    g_sharedPowerProjectionPending=true;
    projectSharedPowerLifecycle(g_hwnd);
    deferredInside=g_sharedPowerProjectionPending&&redeliveries==beforeNested;
   }),"show");
   g_sleepPowerRedeliveryArmed=alreadyArmed;
   const auto before=redeliveries;
   sharedPower.flags|=ymcc::sleeppower::kNotificationPending;publishPowerToActualProjector();
   need(nested&&deferredInside&&!g_gameOverlay.active()&&g_sharedPowerProjectionPending&&g_sleepPowerRedeliveryArmed,
       "reentrant request keeps pending work and a timer without nesting projection");
   need(redeliveries==before+(alreadyArmed?0:1),"reuse an armed timer or request exactly one new timer");
   g_sleepPowerRedeliveryArmed=false; // Simulate the one-shot window timer delivery.
   projectSharedPowerLifecycle(g_hwnd);
   need(!g_sharedPowerProjectionPending&&!g_gameOverlay.active(),"deferred current state completes without reopening");
  }
 });
 test("return-failure-retries-on-next-explicit-summon",[]{
  need(gameOverlaySurfaceShow({},binding(),false),"show");const auto old=g_gameOverlaySurface;returnFailures=1;g_gameOverlay.end("close-fault");
  need(g_gameOverlaySurface==old&&IsWindow(old)&&!IsWindowVisible(old)&&!g_gameOverlay.active(),"failed return retains hidden owner");const auto calls=retargetCalls;
  need(gameOverlaySurfaceShow({},binding(),false),"next explicit summon must recover failed return");need(retargetCalls==calls+2,"one bounded return retry then one new attachment");
 });
 test("persistent-return-failure-stays-bounded-and-later-recovers",[]{
  need(gameOverlaySurfaceShow({},binding(),false),"show");returnFailures=10;g_gameOverlay.end("close-fault");
  const auto calls=retargetCalls;need(!gameOverlaySurfaceShow({},binding(),false),"persistent failure refuses partial UI");need(retargetCalls==calls+1,"one repair attempt per explicit summon");
  returnFailures=0;need(gameOverlaySurfaceShow({},binding(),false),"later retry recovers");
 });
 test("panel-attach-failure-cleans-and-next-summon-recovers",[]{attachFailures=1;need(!gameOverlaySurfaceShow({},binding(),false),"failed panel refuses");need(!g_gameOverlaySurface&&!g_gameOverlay.active()&&GetParent(child)==g_hwnd,"partial attachment cleaned");need(gameOverlaySurfaceShow({},binding(),false),"next show");});
 test("submit-failure-cleans-and-next-summon-recovers",[]{submitFailures=1;need(!gameOverlaySurfaceShow({},binding(),false),"failed submission refuses");need(!g_gameOverlaySurface&&!g_gameOverlay.active()&&GetParent(child)==g_hwnd,"failed submission cleaned");need(gameOverlaySurfaceShow({},binding(),false),"next show");});
 test("failed-start-does-not-retry-failed-return-in-the-same-summon",[]{
  const auto calls=retargetCalls;submitFailures=returnFailures=1;
  need(!gameOverlaySurfaceShow({},binding(),false),"failed submission refuses");
  need(g_gameOverlaySurface&&g_gameOverlaySurfaceReturnPending&&!g_gameOverlay.active()&&!IsWindowVisible(g_gameOverlaySurface)&&retargetCalls==calls+2,"one attach and one failed return only");
  need(gameOverlaySurfaceShow({},binding(),false)&&retargetCalls==calls+4,"next summon retries return then attaches once");
 });
 test("child-restore-failure-retains-retryable-lease",[]{need(gameOverlaySurfaceShow({},binding(),false),"show");removeFailures=1;const auto old=g_gameOverlaySurface;g_gameOverlay.end("child-restore-fault");need(g_gameOverlaySurface==old&&IsWindow(old)&&!IsWindowVisible(old),"failed child restore keeps hidden retryable owner");need(gameOverlaySurfaceRestore(),"next explicit restore recovers");need(IsWindowEnabled(child)&&!(GetWindowLongPtrW(child,GWL_EXSTYLE)&WS_EX_TRANSPARENT),"child returns original interaction policy after retry");});
 test("dismiss-hides-display-and-panel-before-return-work",[]{
  bool ended=false,bothHidden=false;
  need(gameOverlaySurfaceShow({},binding(),false,[&]{ended=true;bothHidden=!IsWindowVisible(g_gameOverlaySurface)&&!g_gameOverlayPanel.ready();}),"show");
  need(g_gameOverlayPanel.ready(),"panel starts visible");
  const auto session=g_gameOverlay.snapshot()->session;
  dismissReceipt=nullptr;gameOverlaySurfaceDismiss("ipc.window.minimize","original-hide-action");
  need(ended&&bothHidden&&!g_gameOverlaySurface&&GetParent(child)==g_hwnd,"both surfaces are hidden before focus return and original parent restored");
  need(dismissReceipt.is_object()&&dismissReceipt.at("entrypoint")=="ipc.window.minimize"&&
      dismissReceipt.at("dismissUs").get<long long>()>=0&&dismissReceipt.at("presentation").at("overlay").at("session")==session,
      "lightweight dismissal receipt is emitted after both surfaces have been withdrawn with the retired session identity");
 });
 test("focus-return-and-summon-toggle-share-timed-dismissal",[]{
  need(gameOverlaySurfaceShow({},binding(),false),"show for focus return");
  dismissReceipt=nullptr;focusBeginReturnToPreviousWindow(100,true);
  need(dismissReceipt.value("entrypoint","")=="focus-return"&&dismissReceipt.value("reason","")=="original-close-action","focus return preserves reason and logs after withdrawal");
  need(gameOverlaySurfaceShow({},binding(),false),"show for shortcut");
  dismissReceipt=nullptr;need(nativeYmccShortcutSummon({}),"toggle accepted");
  need(dismissReceipt.value("entrypoint","")=="summon-shortcut"&&dismissReceipt.value("reason","")=="summon-toggle","summon toggle preserves reason and logs after withdrawal");
 });
 test("native-minimize-consumes-only-active-main-overlay",[]{
  need(gameOverlaySurfaceShow({},binding(),false),"show for native minimize");
  dismissReceipt=nullptr;
  need(dispatchOverlaySysCommand(child,SC_MINIMIZE)==1&&g_gameOverlay.active(),"not the main HWND");
  need(dispatchOverlaySysCommand(g_hwnd,SC_MAXIMIZE)==1&&g_gameOverlay.active(),"not a minimize");
  const auto before=taskViewInvalidations;
  need(dispatchOverlaySysCommand(g_hwnd,SC_MINIMIZE|2)==0,"consume native minimize before ordinary taskbar policy");
  need(taskViewInvalidations==before+1&&!g_gameOverlay.active()&&!g_gameOverlaySurface&&GetParent(child)==g_hwnd,"invalidate handover and retire only the floating surface");
  need(dismissReceipt.value("entrypoint","")=="wm.syscommand.minimize","keep native minimize distinguishable in logs");
  need(dispatchOverlaySysCommand(g_hwnd,SC_MINIMIZE)==1,"ordinary main must fall through to its existing policy");
 });
 test("failed-window-destruction-retains-owner-until-retry",[]{
  need(gameOverlaySurfaceShow({},binding(),false),"show");const auto old=g_gameOverlaySurface;
  RECT shown{},retained{};need(GetWindowRect(old,&shown),"presented geometry");
  destroyFailures=1;g_gameOverlay.end("destroy-fault");
  need(g_gameOverlaySurface==old&&IsWindow(old)&&!IsWindowVisible(old),"failed destruction cannot forget owned HWND");
  need(GetWindowRect(old,&retained)&&EqualRect(&shown,&retained)&&!IsWindowEnabled(old),"retained surface stays hidden and inert without desktop geometry restoration");
  need(gameOverlaySurfaceRestore()&&!IsWindow(old)&&!g_gameOverlaySurface,"next explicit close destroys retained owner");
 });
 test("raw-reentrant-resume-cannot-close-the-current-window-overlay",[]{
  need(gameOverlaySurfaceShow({},binding(),false),"show");const auto surface=g_gameOverlaySurface;
  ymcc::sleeppower::Dispatch dispatch;
  const auto active=dispatch.window(PBT_APMRESUMEAUTOMATIC,100);
  need(bool(active),"original native dispatch owns a receipt");
  need(windowOverlayPrelude(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMESUSPEND,0)==-1,"power reaches the common consumer");
  need(!dispatch.window(PBT_APMRESUMESUSPEND,101),"actual dispatcher defers reentrant raw receipt");
  need(g_gameOverlay.active()&&g_gameOverlaySurface==surface&&GetParent(child)==surface,"raw wake cannot retire the current presentation before common admission");
  dispatch.complete(active,102);
  sharedPower.flags|=ymcc::sleeppower::kNotificationPending;publishPowerToActualProjector();
  need(!g_gameOverlay.active()&&!g_gameOverlaySurface&&GetParent(child)==g_hwnd,"effective common revocation returns the surface and its child");
  sharedPower.flags=ymcc::sleeppower::kKnown;++sharedPower.suspendSerial;publishPowerToActualProjector();
  need(!g_gameOverlay.active()&&gameOverlaySurfaceShow({},binding(),false),"next admitted summon recovers without an automatic reopen");
  windowOverlayPrelude(g_hwnd,WM_CLOSE,0,0);
  need(!g_gameOverlay.active()&&!g_gameOverlaySurface,"ordinary window close still returns presentation");
 });
 runReadinessCases(test);
 using Profile=ymcc::nativeForeground::Profile;
 struct Model{const char* name;const char* manufacturer;const char* board;Profile profile;};
 const Model models[]={
  {"Win5","GPD","G1618-05",Profile::Gpd},
  {"Claw","MICRO-STAR INTERNATIONAL","MS-1T52",Profile::Msi},
  {"SteamDeck","Valve","Jupiter",Profile::Unsupported},
  {"ROG-Ally-X","ASUSTEK COMPUTER INC.","RC72LA",Profile::Rog},
  {"Xbox-ROG-Ally-X","ASUSTEK COMPUTER INC.","RC73XA",Profile::Rog},
  {"OneXPlayer","ONE-NETBOOK TECHNOLOGY CO., LTD.","ONEXPLAYER X2",Profile::Unsupported},
 };
 for(const auto& model:models)for(const bool fse:{false,true})for(const char* persona:{"disabled","steamdeck","dualsense-edge","elite"}){
  const auto name=std::string("production-overlay/")+model.name+(fse?"/Xbox-FSE/":"/ordinary/")+persona;
  test(name.c_str(),[&]{
   struct Reset {
    ~Reset(){g_gameOverlay.end("matrix-cleanup");fakeCarrierForeground=false;summonForeground=nullptr;
     fixtureImage.clear();fixtureMonitorExternal=fixtureIdentityUnavailable=false;
     fixtureMainCloak.reset();g_fullHeight=false;
     onBackgroundHide={};ShowWindow(g_hwnd,SW_HIDE);g_shortcutRecordingActive=false;
     useProductionOverlayRoute=false;g_realStickTest.virtualTargetEnabled=false;g_controllerFrontendIsolationEnabled=true;}
   } reset;
   useProductionOverlayRoute=true;fakeCarrierForeground=true;
   fixtureManufacturer=model.manufacturer;fixtureBoard=model.board;
   ymcc::bootmode::fixturePlatform={true,fse};
   need(nativeForegroundProfile()==model.profile,"fixture board reaches the expected production profile");
   const auto targetWindow=CreateWindowExW(WS_EX_NOACTIVATE,cls.lpszClassName,L"",WS_POPUP|WS_VISIBLE,
     10,10,320,240,nullptr,nullptr,cls.hInstance,nullptr);
   struct Window{HWND window;~Window(){if(window)DestroyWindow(window);}} owned{targetWindow};
   need(targetWindow!=nullptr,"create owned game root on the private desktop");
   summonForeground=targetWindow;
   const FocusTargetSnapshot target{targetWindow,GetCurrentProcessId(),true,fixtureBirth,L"C:\\Fixture\\Game.exe",L"FixtureGame",false};
   const bool virtualOn=std::string_view(persona)!="disabled";
   const FocusPlan plan{virtualOn?persona:"",std::string_view(persona)=="steamdeck",std::string_view(persona)=="dualsense-edge",false};
   g_realStickTest.virtualTargetEnabled=virtualOn;
   need(!gamepadUiOutputIsolationEligible()&&!selectedVirtualUiNeutral(plan),"hidden UI never requests isolation before the summon");
   const auto edges=fixtureNativeEdges;
   need(nativeYmccShortcutSummon(target),"accepted production summon");
   const auto session=g_gameOverlay.snapshot();
   need(session&&session->originalUiInput&&session->globalProbe!=fse&&session->target==targetWindow&&
    session->originalUiToken==g_summonGeneration&&session->originalUiToken!=0,"ordinary and FSE route binding must retain its exact session and target");
   need(fixtureSteamLightExcluded==(fse&&model.profile==Profile::Rog),"only the exact non-Steam ROG FSE target excludes Steam light preparation");
   need(fixtureNativeEdges==edges+1&&fixtureLastIsolationRequest,"show publishes the current ordinary isolation request once");
   need(gamepadUiInputEligible()&&gamepadUiOutputIsolationEligible()&&selectedVirtualUiNeutral(plan)==virtualOn,
    "current UI owns navigation; only the selected virtual output requests neutrality");
   g_controllerFrontendIsolationEnabled=false;
   need(gamepadUiInputEligible()&&!gamepadUiOutputIsolationEligible()&&!selectedVirtualUiNeutral(plan),
    "disabling ordinary isolation must leave navigation working without output takeover");
   g_controllerFrontendIsolationEnabled=true;
   if(fse){
    summonForeground=nullptr;
    need(!gamepadUiInputEligible()&&g_gameOverlay.snapshot()==session,"unknown foreground denies navigation without inline retirement");
    summonForeground=child;
    need(!gamepadUiInputEligible()&&!gamepadUiOutputIsolationEligible()&&!selectedVirtualUiNeutral(plan),"wrong foreground cannot receive navigation or retain output isolation");
    summonForeground=targetWindow;
    SendMessageW(session->carrier,ymcc::gameoverlay::Carrier::message,static_cast<WPARAM>(session->session),0);
    need(g_gameOverlay.snapshot()==session&&gamepadUiOutputIsolationEligible(),"queued recheck cannot retire a recovered current target");
   }
   need(nativeYmccShortcutSummon(target)&&fixtureNativeEdges==edges+2&&!fixtureLastIsolationRequest,
    "same shortcut close must publish one return request for the retired presentation");
   need(!g_gameOverlay.active()&&!g_focusSession.active&&!g_focusIsolationPrepared.load()&&GetParent(child)==g_hwnd&&
    !gamepadUiOutputIsolationEligible()&&!selectedVirtualUiNeutral(plan),"close restores the browser and drops its input and output claims");
   auto stale=target;--stale.processCreated;
   need(!nativeYmccShortcutSummon(stale)&&!g_gameOverlay.active()&&fixtureNativeEdges==edges+2,
    "stale captured process identity cannot present or send an isolation request");
   // Win5 12:59:25: no usable foreground yet. Steam takes over after the
   // ordinary summon; WS_VISIBLE survives, but navigation no longer belongs to it.
   auto steam=target;steam.path=L"C:\\Fixture\\steamwebhelper.exe";steam.fullscreen=true;
   const auto ordinaryBefore=ordinaryShows;
   need(nativeYmccShortcutSummon({})&&ordinaryShows==ordinaryBefore+1&&gameOverlayMainPresented(g_hwnd),
    "unbound startup must retain its ordinary route");
   summonForeground=targetWindow;
   need(!gamepadUiInputEligible()&&!gamepadUiOutputIsolationEligible(),"background main does not own the controller");
   stale=steam;--stale.processCreated;
   need(!nativeYmccShortcutSummon(stale)&&gameOverlayMainPresented(g_hwnd)&&fixtureNativeEdges==edges+2,
    "stale fullscreen identity cannot withdraw the background main");
   g_shortcutRecordingActive=true;
   const bool duringRecording=nativeYmccShortcutSummon(steam);
   g_shortcutRecordingActive=false;
   need(!duringRecording&&gameOverlayMainPresented(g_hwnd),"another input owner must prevent the transfer");
   g_mainWebViewComposition.enabled=false;
   const bool unavailable=nativeYmccShortcutSummon(steam);
   g_mainWebViewComposition.enabled=true;
   need(!unavailable&&gameOverlayMainPresented(g_hwnd)&&fixtureNativeEdges==edges+2,
    "missing composition must not discard the existing window");
   g_focusSession.active=true;
   need(nativeYmccShortcutSummon(steam)&&g_gameOverlay.active()&&!gameOverlayMainPresented(g_hwnd),
    "one fullscreen recall must transfer the background main to the overlay");
   need(!fixtureSteamLightExcluded&&g_gameOverlay.snapshot()->target==targetWindow&&
    gamepadUiInputEligible()&&gamepadUiOutputIsolationEligible()&&selectedVirtualUiNeutral(plan)==virtualOn&&
    ordinaryShows==ordinaryBefore+1&&fixtureNativeEdges==edges+4&&fixtureLastIsolationRequest&&g_focusIsolationPrepared&&controller.visible,
    "recall must restore navigation without stealing focus or duplicating output claims");
   need(nativeYmccShortcutSummon(steam)&&!g_gameOverlay.active()&&!gameOverlayMainPresented(g_hwnd)&&
    !gamepadUiInputEligible()&&!gamepadUiOutputIsolationEligible()&&GetParent(child)==g_hwnd&&fixtureNativeEdges==edges+5,
    "one close returns the browser and leaves neither surface owning input");
   need(nativeYmccShortcutSummon({}),"open ordinary main again");
   onBackgroundHide=[&]{summonForeground=child;};
   need(!nativeYmccShortcutSummon(steam)&&!g_gameOverlay.active()&&fixtureNativeEdges==edges+6&&!fixtureLastIsolationRequest,
    "a foreground swap during withdrawal cannot authorize an overlay");
   onBackgroundHide={};summonForeground=targetWindow;
   need(nativeYmccShortcutSummon({}),"ordinary recovery after target change");
   onBackgroundHide=[&]{++sharedPower.suspendSerial;};
   need(!nativeYmccShortcutSummon(steam)&&!g_gameOverlay.active()&&fixtureNativeEdges==edges+7&&!fixtureLastIsolationRequest,
    "a suspend during withdrawal cannot rebase the old press onto new power");
   onBackgroundHide={};
   need(nativeYmccShortcutSummon({}),"reopen before disabled-isolation transfer");
   g_controllerFrontendIsolationEnabled=false;
   need(nativeYmccShortcutSummon(steam)&&g_gameOverlay.active()&&gamepadUiInputEligible()&&
    !gamepadUiOutputIsolationEligible()&&!selectedVirtualUiNeutral(plan)&&!fixtureLastIsolationRequest,
    "background transfer must also navigate with isolation disabled");
   need(nativeYmccShortcutSummon(steam)&&!g_gameOverlay.active(),"close without isolation");
   g_controllerFrontendIsolationEnabled=true;
   if(!fse){
    const auto shows=ordinaryShows;
    need(nativeYmccShortcutSummon({})&&nativeYmccShortcutSummon(target)&&!g_gameOverlay.active()&&
     gameOverlayMainPresented(g_hwnd)&&ordinaryShows==shows+2,"non-fullscreen background recall stays ordinary");
    ShowWindow(g_hwnd,SW_HIDE);
   }
   // Win5 15:32:06: second-instance show left WS_VISIBLE on the ordinary
   // full-height main, but the shell cloaked it behind the fullscreen game.
   auto game=target;game.fullscreen=true;
   g_fullHeight=true;
   ShowWindow(g_hwnd,SW_SHOWNOACTIVATE);controller.visible=true;
   const auto beforeCloak=fixtureNativeEdges;
   const auto noTransfer=[&](const FocusTargetSnapshot& captured){
    return !nativeYmccShortcutSummon(captured)&&gameOverlayMainPresented(g_hwnd)&&
     !g_gameOverlay.active()&&GetParent(child)==g_hwnd&&fixtureNativeEdges==beforeCloak;
   };
   for(DWORD cloak:{DWM_CLOAKED_APP,DWM_CLOAKED_INHERITED,DWM_CLOAKED_APP|DWM_CLOAKED_SHELL}){
    fixtureMainCloak=cloak;
    need(noTransfer(game),"app, inherited and mixed cloaks cannot authorize a shell transfer");
   }
   fixtureMainCloak=DWM_CLOAKED_SHELL;
   need(!readShortcutWindowVisibility(g_hwnd).presentable()&&!gamepadUiInputEligible(),
    "WS_VISIBLE alone cannot own navigation behind the shell");
   if(fse){
    auto wrongBirth=game;--wrongBirth.processCreated;
    need(noTransfer(wrongBirth)&&noTransfer(target),"require the same live fullscreen process and target");
    need(nativeYmccShortcutSummon(game)&&g_gameOverlay.active()&&!gameOverlayMainPresented(g_hwnd),
     "first Xbox FSE press must transfer the shell-cloaked full-height main");
    const auto live=g_gameOverlay.snapshot();
    need(live&&live->target==targetWindow&&GetParent(child)==live->carrier&&controller.visible&&
     gamepadUiInputEligible()&&gamepadUiOutputIsolationEligible()&&selectedVirtualUiNeutral(plan)==virtualOn&&
     fixtureNativeEdges==beforeCloak+2&&fixtureLastIsolationRequest,
     "transfer must restore navigation and the selected isolation on the same press");
    need(nativeYmccShortcutSummon(game)&&!g_gameOverlay.active()&&!gameOverlayMainPresented(g_hwnd)&&
     GetParent(child)==g_hwnd&&!gamepadUiInputEligible()&&!gamepadUiOutputIsolationEligible()&&
     fixtureNativeEdges==beforeCloak+3&&!fixtureLastIsolationRequest,"one toggle releases the FSE transfer");
    ShowWindow(g_hwnd,SW_SHOWNOACTIVATE);
    g_controllerFrontendIsolationEnabled=false;
    need(nativeYmccShortcutSummon(game)&&gamepadUiInputEligible()&&!gamepadUiOutputIsolationEligible()&&
     !selectedVirtualUiNeutral(plan)&&!fixtureLastIsolationRequest,"shell transfer respects disabled isolation");
    need(nativeYmccShortcutSummon(game)&&!g_gameOverlay.active(),"close unisolated FSE transfer");
    g_controllerFrontendIsolationEnabled=true;
   }else{
    need(noTransfer(game),"shell cloak outside Xbox FSE cannot withdraw an ordinary window");
    ShowWindow(g_hwnd,SW_HIDE);
   }
   fixtureMainCloak.reset();g_fullHeight=false;
   // 17:03:38: the real return-target filter produced an empty snapshot.
   // The foreground was an invisible owned HWiNFO64 #32770, not Steam.
   Window dialog{CreateWindowExW(WS_EX_NOACTIVATE,L"#32770",L"",WS_POPUP,
    20,20,240,120,targetWindow,nullptr,cls.hInstance,nullptr)};
   need(dialog.window&&!IsWindowVisible(dialog.window)&&GetWindow(dialog.window,GW_OWNER)==targetWindow,
    "create a hidden owned dialog");
   summonForeground=dialog.window;g_fullHeight=true;
   fixtureImage=L"C:\\Fixture\\HWiNFO64.exe";
   const auto expectOrdinary=[&]{
    const auto shows=ordinaryShows;
    need(nativeYmccShortcutSummon({})&&!g_gameOverlay.active()&&ordinaryShows==shows+1,
     "do not generalize the monitor exception to other empty captures");
    ShowWindow(g_hwnd,SW_HIDE);controller.visible=false;
   };
   expectOrdinary(); // own PID
   fixtureMonitorExternal=true;
   fixtureIdentityUnavailable=true;expectOrdinary();fixtureIdentityUnavailable=false;
   fixtureImage=L"C:\\Fixture\\NotHWiNFO64.exe";expectOrdinary();
   fixtureImage=L"C:\\Fixture\\HWiNFO64.exe";
   ShowWindow(dialog.window,SW_SHOWNOACTIVATE);expectOrdinary();ShowWindow(dialog.window,SW_HIDE);
   if(!fse)expectOrdinary();
   else {
    const auto before=fixtureNativeEdges,shows=ordinaryShows;
    need(nativeYmccShortcutSummon({})&&g_gameOverlay.active()&&!gameOverlayMainPresented(g_hwnd)&&ordinaryShows==shows,
     "first FSE press with invisible monitor foreground must not activate ordinary main");
    const auto anchor=g_gameOverlay.snapshot();
    need(anchor&&!anchor->globalProbe&&anchor->target==dialog.window&&!fixtureRegisteredTarget&&!fixturePendingTarget&&
     !fixtureSteamLightExcluded&&!IsWindowVisible(dialog.window)&&GetParent(child)==anchor->carrier&&
     gamepadUiInputEligible()&&gamepadUiOutputIsolationEligible()&&selectedVirtualUiNeutral(plan)==virtualOn&&
     fixtureNativeEdges==before+1,"monitor only anchors the display, never game registration or return focus");
    summonForeground=targetWindow;
    need(!gamepadUiInputEligible()&&!gamepadUiOutputIsolationEligible(),"new foreground cannot inherit monitor presentation");
    SendMessageW(anchor->carrier,ymcc::gameoverlay::Carrier::message,static_cast<WPARAM>(anchor->session),0);
    need(!g_gameOverlay.active()&&!IsWindowVisible(dialog.window)&&GetParent(child)==g_hwnd&&fixtureNativeEdges==before+2,
     "foreground switch returns the exact presentation");
    summonForeground=dialog.window;
    need(nativeYmccShortcutSummon({})&&g_gameOverlay.active(),"reopen monitor case on explicit action");
    const auto reopened=g_gameOverlay.snapshot();
    ShowWindow(dialog.window,SW_SHOWNOACTIVATE);
    SendMessageW(reopened->carrier,ymcc::gameoverlay::Carrier::message,static_cast<WPARAM>(reopened->session),0);
    need(!g_gameOverlay.active()&&IsWindowVisible(dialog.window),"visible dialog retires the special route without hiding it");
    ShowWindow(dialog.window,SW_HIDE);
    for(bool birthChange:{true,false}){
     need(nativeYmccShortcutSummon({})&&g_gameOverlay.active(),"fresh monitor proof allows an explicit summon");
     const auto prior=g_gameOverlay.snapshot();
     if(birthChange)++fixtureBirth;else fixtureIdentityUnavailable=true;
     SendMessageW(prior->carrier,ymcc::gameoverlay::Carrier::message,static_cast<WPARAM>(prior->session),0);
     fixtureIdentityUnavailable=false;if(birthChange)--fixtureBirth;
     need(!g_gameOverlay.active()&&!gamepadUiOutputIsolationEligible()&&!IsWindowVisible(dialog.window),
      "lost or replaced monitor identity cannot keep a presentation alive");
    }
    g_controllerFrontendIsolationEnabled=false;
    need(nativeYmccShortcutSummon({})&&gamepadUiInputEligible()&&!gamepadUiOutputIsolationEligible()&&
     !selectedVirtualUiNeutral(plan)&&!fixtureLastIsolationRequest,"monitor route respects isolation off");
    need(nativeYmccShortcutSummon({})&&!g_gameOverlay.active()&&!IsWindowVisible(dialog.window),
     "toggle returns the overlay without exposing monitor");
    g_controllerFrontendIsolationEnabled=true;
   }
   fixtureMonitorExternal=false;fixtureImage.clear();summonForeground=targetWindow;g_fullHeight=false;
   need(nativeYmccShortcutSummon(target)&&g_gameOverlay.active(),"current target can reopen after stale refusal");
   ++sharedPower.suspendSerial;
   need(!gamepadUiInputEligible()&&!gamepadUiOutputIsolationEligible()&&!selectedVirtualUiNeutral(plan),
    "old presentation loses all isolation claims after a coalesced suspend in the same generation");
   g_gameOverlay.sharedPowerChanged(sharedPower);
   need(!g_gameOverlay.active()&&GetParent(child)==g_hwnd,"current power consumer retires rather than replaying the invalidated presentation");
  });
 }
 // 225156: the no-activate surface accepted navigation while the same
 // Steam game kept foreground. Model the ordinary focus grant separately.
 for(const char* board:{"JUPITER","GALILEO"})for(bool fse:{false,true}){
  const auto name=std::string("deck-game-foreground/")+board+(fse?"/FSE":"/desktop");
  test(name.c_str(),[&]{
   struct Reset {
    ~Reset(){
     g_gameOverlay.end("deck-cleanup");useProductionOverlayRoute=fakeCarrierForeground=false;
     summonForeground=nullptr;ShowWindow(g_hwnd,SW_HIDE);g_focusSession={};g_focusIsolationGameOpen=false;
     g_gameValveObservation.store({});ymcc::neptune_source::publishedRevision=0;
     fixtureManufacturer.clear();fixtureBoard.clear();fixtureImage.clear();g_inputReady=false;
    }
   } reset;
   useProductionOverlayRoute=fakeCarrierForeground=true;
   fixtureManufacturer="VALVE";fixtureBoard=board;fixtureImage=L"C:\\Fixture\\Game.exe";
   g_focusIsolationGameOpen=true;g_inputReady=true;g_webviewReady=true;g_controllerFrontendIsolationEnabled=true;
   ymcc::bootmode::fixturePlatform={true,fse};ShowWindow(g_hwnd,SW_HIDE);
   const auto game=CreateWindowExW(WS_EX_NOACTIVATE,cls.lpszClassName,L"",WS_POPUP|WS_VISIBLE,
     0,0,1280,800,nullptr,nullptr,cls.hInstance,nullptr);
   struct Window{HWND window;~Window(){if(window)DestroyWindow(window);}} owned{game};
   need(game!=nullptr,"create private game root");summonForeground=game;
   const FocusTargetSnapshot target{game,GetCurrentProcessId(),true,fixtureBirth,fixtureImage,L"FixtureGame",true};
   DeckGamePort observation;observation.game={target.pid,fixtureBirth,fixtureImage};
   g_gameValveObservation.store(std::make_shared<DeckGamePort>(observation));
   sharedPower.flags|=ymcc::sleeppower::kHardwareAllowed;
   auto& pad=g_inputCaptureGamepadSnapshot;pad={};pad.sharedPower=sharedPower;summonTick=1000;
   pad.live=pad.readContextStable=true;pad.inputSource="neptune-hid";
   ymcc::neptune_source::publishedRevision=pad.neptuneRevision;
   const auto wantsFocus=[&]{return deckNativeGameNeedsForeground(target);};
   need(wantsFocus(),"fresh slotless Neptune with current game");
   auto refuse=[&](auto& value,auto replacement,const char* reason){
    const auto old=value;value=replacement;const bool result=wantsFocus();value=old;need(!result,reason);
   };
   auto refuseFlag=[&](auto& value,auto replacement,const char* reason){
    const auto old=value.exchange(replacement);const bool result=wantsFocus();value=old;need(!result,reason);
   };
   for(auto mode:{"steamdeck","dualsense-edge","elite"})refuse(fixtureDeckPersona,mode,"virtual target");
   refuseFlag(g_inputHostVirtualIntentWriters,1,"intent mutation");
   refuseFlag(g_inputHostEpochMirror,1,"live Host");
   refuseFlag(g_controllerFrontendIsolationEnabled,false,"isolation disabled");
   refuseFlag(g_focusIsolationGameOpen,false,"light session");
   refuseFlag(g_externalPrioritySourceMask,1,"external XInput");
   refuseFlag(g_externalPriorityVirtualSuspended,true,"external handover");
   g_externalPriorityPolicyEnabled=true;
   need(wantsFocus(),"priority without external pad");
   refuseFlag(ymcc::sonydual::available,true,"Sony UI override");g_externalPriorityPolicyEnabled=false;
   refuse(fixtureBoard,"FREMONT","non Deck");
   refuse(fixtureManufacturer,"GPD","non Valve");
   refuse(pad.inputSource,"xinput","wrong input provider");
   refuse(pad.connectedMask,1,"XInput slot");
   refuse(pad.live,false,"retired sample");
   refuse(pad.readContextStable,false,"unstable read");
   refuse(pad.neptuneTick,949,"older than 50ms");
   refuse(pad.neptuneTick,1001,"future report");
   refuse(pad.neptuneRevision,8,"replaced reader");
   refuse(pad.neptuneRawGeneration,3,"re-enumerated HID");
   refuse(pad.readTopologyGeneration,0,"topology changed");
   refuse(pad.readIdentityGeneration,0,"identity changed");
   refuse(pad.readPowerGeneration,0,"power changed");
   refuse(sharedPower.suspendSerial,1,"same generation suspend");
   refuse(summonForeground,child,"focus changed");
   refuse(fixtureBirth,fixtureBirth+1,"PID reuse");
   refuse(fixtureIdentityUnavailable,true,"unreadable process");
   refuseFlag(g_gameRulesEpoch,3,"stale game rule");
   auto rejectGame=[&](auto mutate,const char* why){
    auto other=observation;mutate(other);
    refuseFlag(g_gameValveObservation,std::make_shared<const DeckGamePort>(other),why);
   };
   rejectGame([](auto& o){o.game={};},"Steam only");
   rejectGame([](auto& o){++o.game.pid;},"background game");
   rejectGame([](auto& o){++o.game.processCreated;},"different process birth");
   rejectGame([](auto& o){o.game.path=L"other";},"different image");
   rejectGame([](auto& o){o.discoveryState=NativeGameDiscoveryState::Pending;},"game pending");
   need(wantsFocus(),"negative context did not poison next summon");
   const auto shows=ordinaryShows,edges=fixtureNativeEdges,returns=focusExternalCalls;
   need(nativeYmccShortcutSummon(target),"native game summon accepted");
   need(!g_gameOverlay.active()&&ordinaryShows==shows+1&&fixtureNativeEdges==edges,
       "native Deck must not leave game foreground under a navigating no-activate carrier");
   need(!gamepadUiInputEligible(),"no UI navigation before actual focus");
   summonForeground=g_hwnd;
   need(gamepadUiInputEligible()&&gamepadUiOutputIsolationEligible()&&!selectedVirtualUiNeutral({}),
       "main owns input only after foreground without synthesizing a virtual pad");
   need(nativeYmccShortcutSummon(target)&&!IsWindowVisible(g_hwnd)&&focusExternalCalls==returns+1&&
        !gamepadUiInputEligible(),"close takes the existing return path once and relinquishes input");
  });
 }
 test("controller-close-releases-retained-hidden-owner",[]{need(gameOverlaySurfaceShow({},binding(),false),"show");returnFailures=2;g_gameOverlay.end("close-fault");const auto old=g_gameOverlaySurface;g_mainWebViewComposition.enabled=false;g_ctrl=nullptr;g_view=nullptr;gameOverlaySurfaceControllerClosed();need(!g_gameOverlaySurface&&!g_gameOverlaySurfaceAttached&&!IsWindow(old),"closed controller permits final hidden owner destruction");child=nullptr;});
 cleanup();if(g_gameOverlaySurface&&IsWindow(g_gameOverlaySurface))DestroyWindow(g_gameOverlaySurface);g_gameOverlaySurface=nullptr;if(g_hwnd)DestroyWindow(g_hwnd);g_hwnd=nullptr;
 result["cases"]=cases;result["hooksAfterClose"]=g_gameOverlay.ownedHookCount();const bool restored=SetThreadDesktop(original)!=FALSE,closed=CloseDesktop(desktop)!=FALSE;result["privateDesktopClosed"]=closed;result["pass"]=ok&&restored&&closed&&!g_gameOverlay.ownedHookCount();
 std::ofstream out{std::filesystem::path(argv[1])};out<<result.dump(2);return result["pass"].get<bool>()&&out.good()?0:1;
}
