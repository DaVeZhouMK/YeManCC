// Generated runner inserts exact production helpers from native/main.cpp.
// Every Win32 probe is a fixture; this executable opens no real process/window.
#define NOMINMAX
#include <windows.h>
#include <xinput.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <cstring>
#include <functional>
#include <iostream>
#include <mutex>
#include <string>
#include <vector>
#include "json.hpp"
#include "dsu_frame.h"
#include "touch_haptic_dispatch.h"
#include "presentation_power_scope.h"
#include "sleep_power_observation.h"
#include "controller_persona.h"
#include "gamepad_ui_gate_evidence.h"
using json = nlohmann::json;
static uint64_t currentPowerGeneration();
static std::atomic<uint64_t> g_sharedPowerSuspendSerial{1};
static ymcc::sleeppower::SharedPowerV1 fixturePublicPower() {
    using namespace ymcc::sleeppower;
    return {sizeof(SharedPowerV1),1,currentPowerGeneration(),1,1,0,kKnown|kHardwareAllowed,g_sharedPowerSuspendSerial.load()};
}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& power) {
    return ymcc::sleeppower::samePowerRevocation(power,fixturePublicPower());
}
static unsigned long long inputHostEpochToken();
static std::atomic<unsigned long long> g_msiMainSourceRevision{1};

struct FixtureWindow {
    bool valid = true, visible = true, iconic = false, present = false;
    DWORD pid = 77;
    ULONG_PTR owner = 2, parentPid = 42;
    std::wstring image = L"G:\\Fixture\\CustomSteamLibrary.exe";
    const wchar_t* windowClass = L"FixtureWindow";
    HWND root = nullptr;
};
static FixtureWindow mainWindow, childWindow, mainPopup, otherWindow;
static HWND mainHandle = reinterpret_cast<HWND>(&mainWindow);
static HWND childHandle = reinterpret_cast<HWND>(&childWindow);
static HWND popupHandle = reinterpret_cast<HWND>(&mainPopup);
static HWND otherHandle = reinterpret_cast<HWND>(&otherWindow);
static HWND g_hwnd = mainHandle, foregroundWindow = mainHandle;
static ULONGLONG fixtureTick = 50000;
static bool processDenied = false, processQueryFailed = false;
static bool g_webviewReady = true, directFocusAllowed = true, altFocusAllowed = true, altInserted = false, altInsertionSucceeds = true;
static unsigned foregroundAttempts = 0, altAttempts = 0, windowRestores = 0;
static unsigned foregroundReads = 0, findWindowCalls = 0;
static unsigned windowPropertyReads = 0;
static std::array<std::atomic<bool>, 2> g_domainLogEnabled{};
static std::function<void()> duringImageQuery;
static json discoveryReceipts=json::array();
static json uiHandoffReceipts=json::array();
static unsigned assertionCount=0;
static unsigned processOpens = 0, imageQueries = 0, processCloses = 0;
struct FixtureWebViewController {
    unsigned moves = 0;
    HRESULT MoveFocus(int) { ++moves; return S_OK; }
};
static FixtureWebViewController fixtureController;
static FixtureWebViewController* g_ctrl = &fixtureController;
static constexpr int COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC = 0;
static FixtureWindow* fixture(HWND window) { return reinterpret_cast<FixtureWindow*>(window); }
static BOOL fixtureIsWindow(HWND window) { return window && fixture(window)->valid; }
static BOOL fixtureIsVisible(HWND window) { return fixtureIsWindow(window) && fixture(window)->visible; }
static BOOL fixtureIsIconic(HWND window) { return fixtureIsWindow(window) && fixture(window)->iconic; }
static HWND fixtureForeground() { ++foregroundReads; return foregroundWindow; }
static HWND fixtureAncestor(HWND window, UINT) { return window ? fixture(window)->root : nullptr; }
static unsigned classNameReads = 0;
static bool classAtomUnavailable = false, classAtomCollision = false;
static UINT fixtureClassNameId(const wchar_t* name) {
    if (_wcsicmp(name,L"QQ")==0) return 0xC310;
    return _wcsicmp(name,L"YeManSteamLibraryWorkspace")==0 ? 0xC311 : 0xC312;
}
static ULONG_PTR fixtureClassAtom(HWND window, int index) {
    if(index!=GCW_ATOM || !fixtureIsWindow(window))return 0;
    if(window==mainHandle)return 0xC310;
    if(classAtomUnavailable || !fixture(window)->windowClass)return 0;
    return classAtomCollision ? 0xC311 : fixtureClassNameId(fixture(window)->windowClass);
}
static int fixtureClassName(HWND window, wchar_t* name, int size) {
    ++classNameReads;
    if (!fixtureIsWindow(window) || !fixture(window)->windowClass) return 0;
    const auto text = fixture(window)->windowClass;
    const int count = (std::min)(static_cast<int>(std::wcslen(text)), size - 1);
    std::copy_n(text, count, name);
    name[count] = L'\0';
    return count;
}
static HWND fixtureFindWindow(const wchar_t* name, const wchar_t*) {
    ++findWindowCalls;return childWindow.present && std::wcscmp(name, L"YeManSteamLibraryWorkspace") == 0 ? childHandle : nullptr;
}
static HANDLE fixtureGetProp(HWND window, const wchar_t* name) {
    ++windowPropertyReads;
#ifdef YMCC_WINDOW_PROPERTY_NAMES
    if (IS_INTRESOURCE(name)) name = reinterpret_cast<ULONG_PTR>(name) == 0xC201 ? L"YeManSteamLibrary.InputOwner" : L"YeManSteamLibrary.ParentPid";
#endif
    if (!window) return nullptr;
    return reinterpret_cast<HANDLE>(std::wcscmp(name, L"YeManSteamLibrary.InputOwner") == 0
        ? fixture(window)->owner : fixture(window)->parentPid);
}
static DWORD fixtureWindowPid(HWND window, DWORD* pid) { if (pid) *pid = fixture(window)->pid; return 1; }
static DWORD fixtureCurrentPid() { return 42; }
static HANDLE fixtureOpenProcess(DWORD, BOOL, DWORD pid) {
    ++processOpens;
    return processDenied || pid != childWindow.pid ? nullptr : reinterpret_cast<HANDLE>(childHandle);
}
static BOOL fixtureQueryProcess(HANDLE, DWORD, wchar_t* buffer, DWORD* length) {
    ++imageQueries;if(duringImageQuery)duringImageQuery();
    if (processQueryFailed || childWindow.image.size() >= *length) return FALSE;
    std::wcscpy(buffer, childWindow.image.c_str()); *length = static_cast<DWORD>(childWindow.image.size()); return TRUE;
}
static BOOL fixtureCloseHandle(HANDLE) { ++processCloses; return TRUE; }
static ULONGLONG fixtureGetTickCount64() { return fixtureTick; }
static BOOL fixtureBringWindowToTop(HWND) { return TRUE; }
static BOOL fixtureSetForeground(HWND window) {
    ++foregroundAttempts;
    if (!directFocusAllowed && !(altInserted && altFocusAllowed)) return FALSE;
    foregroundWindow = window;
    return TRUE;
}
static HWND fixtureSetActive(HWND window) { return window; }
static HWND fixtureSetFocus(HWND window) { return window; }
static BOOL fixtureShowWindow(HWND window, int command) {
    if (command == SW_RESTORE) { fixture(window)->visible = true; fixture(window)->iconic = false; ++windowRestores; }
    return TRUE;
}
// Light-mode modifier admission belongs to its own original consumer. Fail
// explicitly if this ordinary-window projection ever reaches those OS leaves.
static BOOL fixtureGetKeyboardState(PBYTE) { throw std::runtime_error("light keyboard state outside selected window consumer"); }
static SHORT fixtureGetAsyncKeyState(int) { throw std::runtime_error("light async key state outside selected window consumer"); }
#ifdef YMCC_WINDOW_PROPERTY_NAMES
static FixtureWindow propertyNameHolder;
static HWND propertyNameHolderHandle=reinterpret_cast<HWND>(&propertyNameHolder);
static BOOL fixtureNameSet(HWND window,const wchar_t* name,HANDLE value) {
    if(window!=propertyNameHolderHandle)return FALSE;
    if(std::wcscmp(name,L"YeManSteamLibrary.InputOwner")==0)propertyNameHolder.owner=reinterpret_cast<ULONG_PTR>(value);
    else propertyNameHolder.parentPid=reinterpret_cast<ULONG_PTR>(value);
    return TRUE;
}
static HANDLE fixtureNameRemove(HWND window,const wchar_t* name) {
    if(window!=propertyNameHolderHandle)return nullptr;
    auto& field=std::wcscmp(name,L"YeManSteamLibrary.InputOwner")==0?propertyNameHolder.owner:propertyNameHolder.parentPid;
    const auto old=field;field=0;return reinterpret_cast<HANDLE>(old);
}
static ATOM fixtureNameFind(const wchar_t* name) {
    if(std::wcscmp(name,L"YeManSteamLibrary.InputOwner")==0)return propertyNameHolder.owner?0xC201:0;
    return propertyNameHolder.parentPid?0xC202:0;
}
static int fixtureNameEnum(HWND,PROPENUMPROCEXW,LPARAM){return -1;}
#define SetPropW fixtureNameSet
#define RemovePropW fixtureNameRemove
#define GlobalFindAtomW fixtureNameFind
#define EnumPropsExW fixtureNameEnum
#endif
#define IsWindow fixtureIsWindow
#define IsWindowVisible fixtureIsVisible
#define IsIconic fixtureIsIconic
#define GetForegroundWindow fixtureForeground
#define RegisterWindowMessageW fixtureClassNameId
#undef GetClassLongPtrW
#define GetClassLongPtrW fixtureClassAtom
#define GetClassNameW fixtureClassName
#define GetAncestor fixtureAncestor
#define FindWindowW fixtureFindWindow
#define GetPropW fixtureGetProp
#define GetWindowThreadProcessId fixtureWindowPid
#define GetCurrentProcessId fixtureCurrentPid
#define OpenProcess fixtureOpenProcess
#define QueryFullProcessImageNameW fixtureQueryProcess
#define CloseHandle fixtureCloseHandle
#define GetTickCount64 fixtureGetTickCount64
#define BringWindowToTop fixtureBringWindowToTop
#define SetForegroundWindow fixtureSetForeground
#define SetActiveWindow fixtureSetActive
#define SetFocus fixtureSetFocus
#define ShowWindow fixtureShowWindow
#define GetKeyboardState fixtureGetKeyboardState
#define GetAsyncKeyState fixtureGetAsyncKeyState

namespace ymcc::keyboardEvents { enum class SourceId { FocusAltFallback }; }
static UINT keyboardSelfSendWithEvidence(ymcc::keyboardEvents::SourceId, UINT requested, INPUT*) {
    ++altAttempts;
    altInserted = altInsertionSucceeds;
    return altInserted ? requested : 0;
}

//__PRODUCTION_REFOCUS_SUPPORT__
struct { bool enabled = true, virtualTargetEnabled = true; std::string virtualTargetPersona; bool invertHorizontal=false,invertVertical=false; } g_realStickTest;
static XINPUT_GAMEPAD g_curPad{};
static WORD g_prevW = 0;
// Only the screen-pad type dependency is mocked; neutral assembly never
// consults a real screen pad or sends mouse/keyboard input.
namespace ymcc::screenpads {
struct Snapshot { bool present = false; };
static json snapshotJson(const Snapshot&) { return json::object(); }
}
// This consumer exercises the original main/library window route. The game
// overlay is a separate owner and is explicitly inactive in these cases.
static struct FixtureInactiveOverlay {
    bool active() const noexcept { return false; }
    void requestCheck() const noexcept {}
} g_gameOverlay;
static bool gameOverlayInputEligible() { throw std::runtime_error("overlay input is outside this window consumer"); }
static bool gameOverlayOutputOwns() noexcept { return false; }
namespace ymcc::logging {
struct FixtureLogDeliveryEpoch { unsigned long long recoveryEpoch() const noexcept { return 0; } };
static FixtureLogDeliveryEpoch& nativeLogFailureEvidence() { static FixtureLogDeliveryEpoch epoch; return epoch; }
}
//__PRODUCTION_OWNER_DECLARATIONS__
//__PRODUCTION_WINDOW_HELPERS__
//__PRODUCTION_UI_GLOBALS__
static bool fixtureKnownMsi = false;
static bool msiClawKnownBoardAuthority() { return fixtureKnownMsi; }
using InputHostMutex = std::mutex;
static InputHostMutex g_inputHostMx;
static HANDLE g_inputHostProcess = reinterpret_cast<HANDLE>(static_cast<uintptr_t>(1));
static bool g_inputHostPrepared = true, g_inputHostNeutralized = true, g_inputHostTransportFault = false;
static std::string g_inputHostBoundPersona;
static std::atomic<bool> g_inputHostRequestedPersonaMatchesBound{false};
static void bindFixturePersona(const std::string& persona) {
    g_inputHostBoundPersona.assign(persona);
    g_inputHostRequestedPersonaMatchesBound.store(!persona.empty(), std::memory_order_release);
}
static unsigned long long g_inputHostEpoch = 1;
static unsigned long long inputHostEpochToken() { return g_inputHostEpoch; }
static std::atomic<bool> g_inputHostFaultHoldsStart{false}, g_inputReady{true}, g_inputHostPowerAdmissionRevoked{false};
static std::atomic<unsigned long long> g_focusIsolationSubmitSkipped{0}, g_focusIsolationNeutralFrames{0};
static bool fixtureHostLifecycleBusy = false, fixtureVirtualWriterAllowed = true;
static bool inputHostLifecycleBusy() { return fixtureHostLifecycleBusy; }
static bool sgVirtualWriterAllowedNow() { return fixtureVirtualWriterAllowed; }
static std::vector<json> outputReceipts;
static void appendNativeLifecycleLog(const char* event, const json& receipt) {
    auto row = receipt;
    row["event"] = event;
    outputReceipts.push_back(row);
}
//__PRODUCTION_UI_LOG_RECOVERY_MEMO__
//__PRODUCTION_OUTPUT_GATES__
//__PRODUCTION_FRAME_ASSEMBLY__

static std::vector<std::string> childActions, parentActions;
//__PRODUCTION_UI_SAMPLE__
static void gamepadObserveUiGate(ymcc::logging::UiInputGate, WORD) noexcept {}
static void gamepadEmitUiAction(const char* action, bool repeat = false, ULONGLONG heldMs = 0,
                               const UiActionSharedHidSample& = {}, const ymcc::touchhaptic::SourceToken* = nullptr) {
    if (!gamepadUiInputEligible()) return;
    if (customSteamLibraryChildForeground()) {
        if (const auto semantic = customSteamLibrarySemanticAction(action)) childActions.push_back(semantic);
    } else parentActions.push_back(action);
}
//__PRODUCTION_UI_PROCESS__
static bool physicalRelease = false;
static bool physicalReleaseWindowActive() { return physicalRelease; }
static std::uint64_t fixtureDsuTicket=1;
static std::uint64_t fixtureDsuDemand() {return fixtureDsuTicket;}
#define dsu_frame_demand fixtureDsuDemand
static json outputFrame(const FocusPlan& focusPlan, const FocusFrameContent& frameContent) {
//__PRODUCTION_FINAL_OUTPUT_DECISION__
    const bool semanticNeutral = submitNeutral;
//__PRODUCTION_EFFECTIVE_FRAME__
    // Invoke the actual production lazy JSON oracle for comparison.
    return materializeFrame();
}
extern "C" {
void dsu_publish(const ymcc::dsu::Frame& frame);
size_t dsu_encode_pad_data_for_test(uint8_t* out, size_t outLen, int slot, uint64_t timestampMs);
}
static ymcc::dsu::Frame lastDsuFrame;
static void fixtureDsuPublish(const ymcc::dsu::Frame& frame) {lastDsuFrame=frame;dsu_publish(frame);}
static unsigned fixtureDsuPublishes=0;
static bool fixtureDsuPublishForDemand(std::uint64_t ticket, ymcc::dsu::Frame&& frame) {
    if(!ticket||ticket!=fixtureDsuTicket)return false;
    ++fixtureDsuPublishes;fixtureDsuPublish(frame);return true;
}
// Source metadata is a controlled seam in this focus-only regression. Actual
// source retirement and producer admission run in dsu_motion_selftest.mjs.
static uint64_t currentPowerGeneration(){return 1;}
struct FixtureReadBinding {};
static FixtureReadBinding inputCapturePublishedReadBinding(const void*){return {};}
static ymcc::input::frameSubmission::Sample inputHostFrameSubmissionSample(const void*,const FixtureReadBinding*){return {};}
static ymcc::dsu::Admission inputCaptureDsuFrameCurrent(const ymcc::dsu::Frame& f,uint64_t) noexcept {return {f.live,f.live&&f.motionReady};}
struct FixtureDsuSensor {std::atomic<uint64_t> activeBindingGeneration{1};};
static const auto windowsMotionSensorOwner=std::make_shared<FixtureDsuSensor>();
static const uint64_t gyroBindingGeneration=1;
static const struct { ymcc::windows_motion::Stamp submission{}; } windowsSensorView;
static const struct FixtureDsuSample {ymcc::sleeppower::SharedPowerV1 sharedPower;}* t_commonFrameSource=nullptr;
static constexpr int kTickCostPreHostDsu = 0;
static struct { long long dsuUs = 0; } g_tickPreHostSub;
struct TickPreHostSubScope { TickPreHostSubScope(int, long long*) {} };
//__PRODUCTION_DSU_NEUTRAL__
#define dsu_publish fixtureDsuPublish
#define dsu_publish_for_demand fixtureDsuPublishForDemand
static std::array<uint8_t, 100> dsuOutput(const FocusPlan& focusPlan, bool live = true) {
    const auto canonicalPad = g_curPad;
    const auto focusMaskedButtons = canonicalPad.wButtons;
    const double mgx = 11, mgy = 22, mgz = 33, maxa = .2, may = .3, maz = 1;
    const bool gamepadMotionPlaneProven=live,frameSteeringYaw=false,controllerMotionRoute=false;
    const std::optional<ymcc::legion_motion::Sample> controllerMotion;
//__PRODUCTION_DSU_DECISION__
//__PRODUCTION_DSU_FEED__
    std::array<uint8_t, 100> packet{};
    if (dsu_encode_pad_data_for_test(packet.data(), packet.size(), 0, 1234) != packet.size())
        throw std::runtime_error("Actual DSU packet encoder failed");
    return packet;
}
#undef dsu_publish
#undef dsu_frame_demand
#undef dsu_publish_for_demand
static FocusPlan nativeDsuPlan() {
    g_realStickTest.enabled = g_realStickTest.virtualTargetEnabled = false;
    g_inputHostProcess = nullptr;
    bindFixturePersona("");
    return focusIsolationPlanTick(true);
}
static FocusPlan deckPlan() { FocusPlan plan; plan.steamDeckTarget = true; return plan; }
static FocusPlan ps5Plan() { FocusPlan plan; plan.ps5Target = true; return plan; }
static FocusPlan virtualPlan(const std::string& persona) {
    bindFixturePersona(persona);
    return focusIsolationPlanTick(true);
}
static void check(bool value, const char* reason) { ++assertionCount;if (!value) throw std::runtime_error(reason); }
static void dsuLiveSample() {
    g_curPad.wButtons = 0xffff;
    g_curPad.sThumbLX = -32768; g_curPad.sThumbLY = 32767;
    g_curPad.sThumbRX = 16384; g_curPad.sThumbRY = -8192;
    g_curPad.bLeftTrigger = 230; g_curPad.bRightTrigger = 204;
}
static void checkDsuNeutral(const std::array<uint8_t, 100>& packet) {
    check(lastDsuFrame.semanticNeutral, "DSU producer did not retain semantic neutral intent");
    check(std::memcmp(packet.data(), "DSUS", 4) == 0 && packet[22] == 2,
        "Neutral DSU output lost connected protocol envelope");
    check(std::all_of(packet.begin() + 36, packet.begin() + 40, [](uint8_t value) { return value == 0; }) &&
        std::all_of(packet.begin() + 44, packet.begin() + 68, [](uint8_t value) { return value == 0; }) &&
        packet[40]==128 && packet[41]==127 && packet[42]==128 && packet[43]==127,
        "Encoded DSU buttons/triggers/touch retained input");
    for (size_t offset = 76; offset < 100; offset += sizeof(float)) {
        float value = 1;
        std::memcpy(&value, packet.data() + offset, sizeof(value));
        check(value == 0, "Encoded DSU motion retained input");
    }
}
static void checkDsuLive(const std::array<uint8_t, 100>& packet) {
    check(lastDsuFrame.motionReady && !lastDsuFrame.semanticNeutral && lastDsuFrame.buttons == 0xffff && lastDsuFrame.lt == 230 && lastDsuFrame.rt == 204,
        "Background DSU feed lost live sample");
    check(lastDsuFrame.lx == -32768 && lastDsuFrame.ly == 32767 && lastDsuFrame.rx == 16384 && lastDsuFrame.ry == -8192,
        "Background DSU axes changed");
    check(packet[36] == 255 && packet[37] == 252 && packet[54] == 204 && packet[55] == 230,
        "Background DSU wire lost buttons/triggers");
    float gyro = 0;
    std::memcpy(&gyro, packet.data() + 88, sizeof(gyro));
    check(gyro == 11, "Background DSU wire lost motion");
}
static void reset() {
    fixtureDsuTicket=1;fixtureDsuPublishes=0;
    g_controllerFrontendIsolationEnabled.store(true);
    fixtureKnownMsi = false;
    g_inputReleaseRequired.store(false);
    mainWindow = {}; childWindow = {}; mainPopup = {}; otherWindow = {};
    childWindow.windowClass = L"YeManSteamLibraryWorkspace";
    mainWindow.root = mainHandle; childWindow.root = childHandle;
    mainPopup.root = mainHandle; otherWindow.root = otherHandle;
    g_hwnd = mainHandle; foregroundWindow = mainHandle;
    processDenied = processQueryFailed = physicalRelease = false;
    g_webviewReady = directFocusAllowed = altFocusAllowed = altInsertionSucceeds = true;
    altInserted = false; foregroundAttempts = altAttempts = windowRestores = 0;
    classNameReads=0;classAtomUnavailable=classAtomCollision=false;
    foregroundReads = findWindowCalls = windowPropertyReads = 0;duringImageQuery={}; processOpens = imageQueries = processCloses = 0;
    g_domainLogEnabled[1].store(false);
    fixtureController.moves = 0; g_ctrl = &fixtureController;
    g_inputHostProcess = reinterpret_cast<HANDLE>(static_cast<uintptr_t>(1));
    g_inputHostPrepared = g_inputHostNeutralized = fixtureVirtualWriterAllowed = true;
    g_inputHostTransportFault = fixtureHostLifecycleBusy = false;
    bindFixturePersona(""); g_inputHostEpoch = 1;
    g_inputHostFaultHoldsStart = g_inputHostPowerAdmissionRevoked = false; g_inputReady = true;
    g_focusIsolationSubmitSkipped = g_focusIsolationNeutralFrames = 0;
    fixtureTick = 50000; g_realStickTest = {true, true};
    radialInputIsolationInvalidate();
    g_customSteamLibraryInputPhase.store(static_cast<int>(CustomSteamLibraryInputPhase::disabled));
    g_customSteamLibraryInputDeadline.store(fixtureTick + kCustomSteamLibraryLaunchTimeoutMs);
    g_prevW = 0; g_curPad = {}; childActions.clear(); parentActions.clear();
    g_uiShoulderPending = 0; g_uiSummonShoulderHeld = false; g_uiShoulderSuppressUntil = 0;
    g_uiNavX = g_uiNavY = 0; g_uiNavLastEmitTick = 0;
    g_uiSliderTriggerDirection = 0; g_uiSliderTriggerLastEmitTick = 0;
    g_uiStartPending = g_uiStartUsedAsModifier = g_uiFanNodeEditActive = false;
    g_gamepadAxisNeutralAdmissionRequired = false;
}
static void useChild() {
    mainWindow.visible = false; childWindow.present = true; foregroundWindow = childHandle;
    g_customSteamLibraryInputPhase.store(static_cast<int>(CustomSteamLibraryInputPhase::active));
}
static void sample(WORD buttons, ULONGLONG now) {
    g_curPad.wButtons = buttons;
    gamepadProcessUiInput(buttons, now, {0,0,fixturePublicPower()}); g_prevW = buttons;
}
static FocusFrameContent liveFrame() {
    FocusFrameContent frame; frame.buttons = XINPUT_GAMEPAD_A | XINPUT_GAMEPAD_X;
    frame.lxShort = -32768; frame.lyShort = 32767; frame.rxShort = 16384; frame.ryShort = -8192;
    frame.lt = .75f; frame.rt = .5f; frame.ltRaw = .9f; frame.rtRaw = .8f;
    frame.rawLtByte = 230; frame.rawRtByte = 204; frame.backButtons = 3;
    frame.imuAdmitted = true; frame.gyroX = 11; frame.gyroY = 22; frame.gyroZ = 33;
    frame.accelX = .2; frame.accelY = .3; frame.accelZ = 1; frame.qw = .8; frame.qx = .2;
    frame.screenButtons = 4; frame.touchpads.present = true;
    return frame;
}
int main(int argc,char** argv) {
#ifdef YMCC_WINDOW_PROPERTY_NAMES
    customSteamLibraryInitClassAtom(mainHandle);
    propertyNameHolder.owner=propertyNameHolder.parentPid=0;
    if(!g_customSteamLibraryPropertyNames.attach(propertyNameHolderHandle))throw std::runtime_error("test property-name holder not attached");
#endif
    const std::vector<std::string> selected(argv+1,argv+argc);
    const bool defaultFrontendIsolationEnabled = g_controllerFrontendIsolationEnabled.load();
    json cases = json::array();
    const auto test = [&](const char* name, const std::function<void()>& action) {
        if(!selected.empty()&&std::find(selected.begin(),selected.end(),std::string(name))==selected.end())return;
        reset();const auto beforeAssertions=assertionCount;
        try { action(); cases.push_back({{"name", name}, {"passed", true},{"assertions",assertionCount-beforeAssertions}}); }
        catch (const std::exception& error) { cases.push_back({{"name", name}, {"passed", false}, {"error", error.what()},{"assertions",assertionCount-beforeAssertions}}); }
    };
    test("frontend-isolation-default-and-json-setting", [&] {
        check(defaultFrontendIsolationEnabled, "Production frontend isolation must default ON");
        for (const auto& input : {json(), json::array(), json(false), json(0), json("false"), json::object()})
            check(controllerFrontendIsolationSetting(input), "Missing or invalid input disabled isolation");
        for (const auto& ownership : {json(), json::array(), json(false), json(0), json("false"), json::object()})
            check(controllerFrontendIsolationSetting(json{{"ownership", ownership}}), "Missing or invalid ownership disabled isolation");
        for (const auto& enabled : {json(), json::array(), json::object(), json(0), json(1), json("false"), json("true")})
            check(controllerFrontendIsolationSetting(json{{"ownership", {{"frontendIsolationEnabled", enabled}}}}), "Non-boolean setting disabled isolation");
        check(controllerFrontendIsolationSetting(json{{"ownership", {{"frontendIsolationEnabled", true}}}}), "Explicit true disabled isolation");
        check(!controllerFrontendIsolationSetting(json{{"ownership", {{"frontendIsolationEnabled", false}}}}), "Explicit false did not disable isolation");
        check(controllerFrontendIsolationSetting(json{{"frontendIsolationEnabled", false}}), "Setting outside ownership changed isolation");
    });
    test("frontend-isolation-main-toggle-all-output-gates", [] {
        fixtureKnownMsi = true;
        const auto live = liveFrame();
        const auto neutral = focusIsolationAssembleFrame(focusIsolationNeutralContent());
        for (const bool enabled : {false, true, false}) {
            g_controllerFrontendIsolationEnabled.store(controllerFrontendIsolationSetting(
                json{{"ownership", {{"frontendIsolationEnabled", enabled}}}}));
            for (const auto& persona : {"elite", "steamdeck", "dualsense-edge"}) {
                const auto plan = virtualPlan(persona);
                check(virtualUiOwnsInput(plan) == enabled, "Generic output ignored main isolation setting");
                check(steamDeckUiOwnsInput(plan) == (enabled && plan.steamDeckTarget), "Deck gate ignored main isolation setting or target");
                check(ps5UiOwnsInput(plan) == (enabled && plan.ps5Target), "PS5 gate ignored main isolation setting or target");
                check(msiUiOwnsInput(plan) == (enabled && plan.msiTarget), "MSI gate ignored main isolation setting or target");
                check(outputFrame(plan, live) == (enabled ? neutral : focusIsolationAssembleFrame(live)), "Main toggle did not restore the complete final frame");
                check(gamepadUiInputEligible(), "Main isolation toggle disabled native navigation admission");
            }
        }
    });
    test("frontend-isolation-off-preserves-main-navigation", [] {
        g_controllerFrontendIsolationEnabled.store(false);
        check(gamepadUiInputEligible() && !gamepadUiOutputIsolationEligible(), "Main output setting changed navigation admission");
        sample(XINPUT_GAMEPAD_A, 1000); sample(0, 1020);
        sample(XINPUT_GAMEPAD_DPAD_DOWN, 1040); sample(0, 1060);
        sample(XINPUT_GAMEPAD_Y, 1080);
        check(parentActions == std::vector<std::string>{"confirm", "nav-down", "edit-game"} && childActions.empty(), "Isolation OFF changed native main actions");
        foregroundWindow = otherHandle;
        check(!gamepadUiInputEligible(), "Isolation OFF admitted background main navigation");
        sample(0, 1100); sample(XINPUT_GAMEPAD_A, 1120);
        check(parentActions.size() == 3, "Background navigation escaped input admission with isolation OFF");
    });
    test("frontend-isolation-off-keeps-radial-and-return-protected", [] {
        g_controllerFrontendIsolationEnabled.store(false); foregroundWindow = otherHandle;
        for (const bool returning : {false, true}) {
            const auto power=fixturePublicPower();
            radialInputIsolationOwnership(true,power);
            if (returning) radialInputIsolationOwnership(false,power);
            check(gamepadUiOutputIsolationEligible(), "Isolation OFF bypassed radial ownership or return");
            for (const auto& persona : {"elite", "steamdeck", "dualsense-edge"})
                check(outputFrame(virtualPlan(persona), liveFrame()) == focusIsolationAssembleFrame(focusIsolationNeutralContent()), "Radial-owned virtual output retained input with isolation OFF");
            const auto nativePlan = nativeDsuPlan(); dsuLiveSample(); checkDsuNeutral(dsuOutput(nativePlan));
            g_realStickTest = {true, true}; g_inputHostProcess = reinterpret_cast<HANDLE>(static_cast<uintptr_t>(1));
        }
        radialInputIsolationObserve(true);
        check(!gamepadUiOutputIsolationEligible(), "Radial return release retained background output ownership");
    });
    test("frontend-isolation-off-keeps-verified-child-and-navigation-protected", [] {
        g_controllerFrontendIsolationEnabled.store(false); useChild();
        for (const auto& persona : {"elite", "steamdeck", "dualsense-edge"})
            check(outputFrame(virtualPlan(persona), liveFrame()) == focusIsolationAssembleFrame(focusIsolationNeutralContent()), "Isolation OFF leaked verified child output");
        sample(XINPUT_GAMEPAD_X, 1000); sample(XINPUT_GAMEPAD_X, 1008);
        check(childActions == std::vector<std::string>{"edit"} && parentActions.empty(), "Isolation OFF duplicated or disabled child semantic navigation");
        const auto plan = nativeDsuPlan(); dsuLiveSample(); checkDsuNeutral(dsuOutput(plan));
        childWindow.owner = 0;
        check(!gamepadUiInputEligible() && !gamepadUiOutputIsolationEligible(), "Isolation OFF trusted an unowned child");
        checkDsuLive(dsuOutput(plan));
    });
    test("frontend-isolation-toggle-native-dsu-wire", [] {
        const auto plan = nativeDsuPlan(); dsuLiveSample(); const auto physical = g_curPad;
        g_controllerFrontendIsolationEnabled.store(false);
        const auto baseline = dsuOutput(plan); checkDsuLive(baseline);
        g_controllerFrontendIsolationEnabled.store(true); checkDsuNeutral(dsuOutput(plan));
        g_controllerFrontendIsolationEnabled.store(false);
        check(dsuOutput(plan) == baseline, "Native DSU did not restore its exact wire payload after toggle");
        check(std::memcmp(&physical, &g_curPad, sizeof physical) == 0, "Native DSU toggle modified physical UI sample");
    });
    test("frontend-isolation-off-source-loss-keeps-neutral-cleanup", [] {
        g_controllerFrontendIsolationEnabled.store(false);
        for (const auto& persona : {"elite", "steamdeck", "dualsense-edge"}) {
            bindFixturePersona(persona);
            const auto plan = focusIsolationPlanTick(false);
            check(plan.decision == FocusDecision::Neutral && plan.neutralCleanup && !gamepadUiOutputIsolationEligible(), "Isolation OFF changed source-loss cleanup admission");
            check(outputFrame(plan, liveFrame()) == focusIsolationAssembleFrame(focusIsolationNeutralContent()), "Isolation OFF leaked virtual output after source loss");
            dsuLiveSample(); checkDsuNeutral(dsuOutput(plan, false));
        }
        auto plan = nativeDsuPlan(); plan.neutralCleanup = true;
        checkDsuNeutral(dsuOutput(plan, false));
    });
    test("frontend-isolation-off-physical-release-still-neutral", [] {
        g_controllerFrontendIsolationEnabled.store(false); physicalRelease = true;
        check(outputFrame(virtualPlan("elite"), liveFrame()) == focusIsolationAssembleFrame(focusIsolationNeutralContent()), "Isolation OFF bypassed physical release protection");
        const auto plan = nativeDsuPlan(); dsuLiveSample(); checkDsuNeutral(dsuOutput(plan));
    });
    test("headless-process-without-window-never-suppresses-parent", [] {
        mainWindow.visible=false;foregroundWindow=otherHandle;
        for(int phase=0;phase<4;++phase){g_customSteamLibraryInputPhase.store(phase);check(!customSteamLibraryInputSuppressed(),"Headless process phase suppressed input");}
    });
    test("background-visible-child-never-suppresses-parent-shortcuts", [] {
        useChild();foregroundWindow=otherHandle;
        check(!customSteamLibraryInputSuppressed()&&!customSteamLibraryChildForeground(),"Background visible child retained parent suppression");
    });
    test("hidden-child-never-suppresses-parent-shortcuts", [] {
        useChild();childWindow.visible=false;check(!customSteamLibraryInputSuppressed(),"Hidden child suppressed shortcuts");
    });
    test("minimized-child-never-suppresses-parent-shortcuts", [] {
        useChild();childWindow.iconic=true;check(!customSteamLibraryInputSuppressed(),"Minimized child suppressed shortcuts");
    });
    test("foreground-loss-releases-library-immediately-and-refocus-reacquires", [] {
        useChild();check(customSteamLibraryInputSuppressed(),"Foreground library was not admitted");
        foregroundWindow=otherHandle;check(!customSteamLibraryInputSuppressed(),"Focus loss left a return barrier");
        foregroundWindow=childHandle;check(customSteamLibraryInputSuppressed(),"Foreground library could not reacquire");
    });
    test("background-bridge-enable-and-disable-never-arm-release-barrier", [] {
        useChild();foregroundWindow=otherHandle;customSteamLibrarySetIntegrationSession(true);
        check(!customSteamLibraryInputSuppressed(),"Background enable muted input");
        customSteamLibrarySetIntegrationSession(false);
        check(!g_inputReleaseRequired.load()&&!customSteamLibraryInputSuppressed(),"Background close armed held-input suppression");
    });
    for (int stalePhase=0;stalePhase<4;++stalePhase) {
        test((std::string("background-child-main-ui-not-blocked-phase-")+std::to_string(stalePhase)).c_str(), [&] {
            useChild();mainWindow.visible=true;foregroundWindow=mainHandle;
            g_customSteamLibraryInputPhase.store(stalePhase);
            check(!customSteamLibraryInputSuppressed()&&gamepadUiInputEligible(),"Background library retained parent UI ownership");
            sample(XINPUT_GAMEPAD_A,60000);sample(0,60010);
            check(parentActions==std::vector<std::string>{"confirm"}&&childActions.empty(),"Background library diverted parent confirmation");
            check(!g_inputReleaseRequired.load(),"Background observation created a held-input barrier");
        });
        test((std::string("background-child-external-output-live-phase-")+std::to_string(stalePhase)).c_str(), [&] {
            useChild();foregroundWindow=otherHandle;
            g_customSteamLibraryInputPhase.store(stalePhase);
            const auto live=liveFrame();const auto assembled=focusIsolationAssembleFrame(live);
            for(const char* persona:{"steamdeck","dualsense-edge","elite"})
                check(outputFrame(virtualPlan(persona),live)==assembled,"Background library muted the external virtual report");
            const auto plan=nativeDsuPlan();dsuLiveSample();checkDsuLive(dsuOutput(plan));
            check(!customSteamLibraryInputSuppressed()&&!g_inputReleaseRequired.load(),"Background game retained a child release gate");
        });
    }
    test("hidden-child-cannot-divert-main-confirmation", [] {
        useChild();mainWindow.visible=true;foregroundWindow=mainHandle;childWindow.visible=false;
        sample(XINPUT_GAMEPAD_A,60000);sample(0,60010);
        check(parentActions==std::vector<std::string>{"confirm"}&&childActions.empty(),"Hidden child diverted main input");
    });
    test("minimized-child-cannot-divert-main-confirmation", [] {
        useChild();mainWindow.visible=true;foregroundWindow=mainHandle;childWindow.iconic=true;
        sample(XINPUT_GAMEPAD_A,60000);sample(0,60010);
        check(parentActions==std::vector<std::string>{"confirm"}&&childActions.empty(),"Minimized child diverted main input");
    });
    test("background-bridge-repetition-cannot-stick-input-gate", [] {
        useChild();foregroundWindow=otherHandle;
        for(int i=0;i<100;++i){customSteamLibrarySetIntegrationSession(true);check(!customSteamLibraryInputSuppressed(),"Repeated background enable acquired input");customSteamLibrarySetIntegrationSession(false);}
        check(!g_inputReleaseRequired.load()&&!customSteamLibraryInputSuppressed(),"Repeated background bridge close retained release barrier");
    });
    test("foreground-close-still-protects-final-physical-release", [] {
        useChild();customSteamLibrarySetIntegrationSession(false);
        check(g_inputReleaseRequired.load(),"Genuine foreground close lost final-button protection");
        foregroundWindow=otherHandle;
        check(!customSteamLibraryInputSuppressed(),"Foreground close left a persistent library ownership gate");
    });
    test("background-library-repeated-probes-do-zero-process-identity-work", [] {
        useChild(); foregroundWindow=otherHandle;otherWindow.owner=0;otherWindow.parentPid=0;
        for(int i=0;i<2000;++i){check(!customSteamLibraryInputSuppressed(),"Background child acquired input");check(!gamepadUiInputEligible(),"Background child allowed UI input");}
        check(processOpens==0&&imageQueries==0&&processCloses==0,"Background input path repeated full process identity probes");
        discoveryReceipts.push_back({{"iterations",2000},{"suppressionDecisions",4000},{"findWindowCalls",findWindowCalls},{"processOpens",processOpens},{"imageQueries",imageQueries},{"processCloses",processCloses}});
        check(findWindowCalls==0,"unrelated foreground repeats global child-window discovery");
    });
    test("unrelated-window-class-skips-owner-properties-but-clears-phase", [] {
        useChild();foregroundWindow=otherHandle;
        g_customSteamLibraryInputPhase.store(static_cast<int>(CustomSteamLibraryInputPhase::active));
        for(int i=0;i<2000;++i)check(!customSteamLibraryInputSuppressed(),"Unrelated class claimed input");
        check(classNameReads==0,"Known unrelated class repeated name queries");
        classAtomCollision=true;
        check(!customSteamLibraryInputSuppressed()&&classNameReads==1,"Class atom alone bypassed the name check");
        classAtomCollision=false;classAtomUnavailable=true;
        check(!customSteamLibraryInputSuppressed()&&classNameReads==2,"Missing atom did not fall back to class name");
        check(windowPropertyReads==0&&findWindowCalls==0&&processOpens==0,"Unrelated class read live ownership");
        check(g_customSteamLibraryInputPhase.load()==static_cast<int>(CustomSteamLibraryInputPhase::disabled)&&
            g_customSteamLibraryInputDeadline.load()==0,"Unrelated class left stale input phase or deadline");
    });
    test("unverified-class-atoms-keep-name-and-owner-checks", [] {
        useChild();
        const auto before = g_customSteamLibraryClassAtom.exchange(0);
        customSteamLibraryInitClassAtom(otherHandle);
        const auto unverified = g_customSteamLibraryClassAtom.load();
        const bool admitted = customSteamLibraryInputSuppressed();
        g_customSteamLibraryClassAtom.store(before);
        check(!unverified && admitted && classNameReads == 1,"Unverified class mapping skipped name or owner checks");
    });
    test("library-class-keeps-late-properties-and-class-query-fallback", [] {
        useChild();childWindow.windowClass=L"yemansteamlibraryworkspace";
        childWindow.owner=0;childWindow.parentPid=0;
        check(!customSteamLibraryInputSuppressed(),"Window without an owner claimed input");
        childWindow.owner=2;
        check(!customSteamLibraryInputSuppressed(),"Window without a parent claimed input");
        childWindow.parentPid=42;
        check(customSteamLibraryInputSuppressed(),"Late owner properties did not take effect");
        classAtomUnavailable=true;
        check(customSteamLibraryInputSuppressed(),"Missing class atom lost current owner");
        childWindow.windowClass=nullptr;
        check(customSteamLibraryInputSuppressed(),"Failed class lookup lost valid ownership");
        childWindow.owner=0;
        check(!customSteamLibraryInputSuppressed(),"Revoked owner property stayed active");
    });
    test("hidden-and-minimized-library-probes-do-zero-process-identity-work", [] {
        useChild(); childWindow.visible=false;
        for(int i=0;i<1000;++i)check(!customSteamLibraryInputSuppressed(),"Hidden child acquired input");
        childWindow.visible=true; childWindow.iconic=true;
        for(int i=0;i<1000;++i)check(!customSteamLibraryInputSuppressed(),"Minimized child acquired input");
        check(processOpens==0&&imageQueries==0,"Hidden/minimized window queried process identity");
    });
    test("foreground-eligibility-verifies-identity-once-per-decision", [] {
        useChild();
        for(int i=0;i<1000;++i)check(gamepadUiInputEligible(),"Verified child lost eligibility");
        check(processOpens==1000&&imageQueries==1000&&processCloses==1000,"One eligibility decision duplicated identity queries");
    });
    test("focus-loss-stops-identity-work-without-stale-admission", [] {
        useChild();check(customSteamLibraryInputSuppressed(),"Foreground child not admitted");
        const auto opens=processOpens,queries=imageQueries;foregroundWindow=otherHandle;
        for(int i=0;i<2000;++i)check(!customSteamLibraryInputSuppressed(),"Focus loss retained child input");
        check(processOpens==opens&&imageQueries==queries,"Focus loss kept probing the child process");
    });
    test("foreground-identity-is-fresh-without-long-lived-cache", [] {
        useChild();check(gamepadUiInputEligible(),"Foreground child not admitted");
        childWindow.image=L"G:\\Fixture\\Unrelated.exe";
        check(!gamepadUiInputEligible(),"Prior identity bypassed a fresh executable check");
        childWindow.image=L"G:\\Fixture\\CustomSteamLibrary.exe";processQueryFailed=true;
        check(!gamepadUiInputEligible(),"Prior identity bypassed failed verification");
        processQueryFailed=false;duringImageQuery=[] {foregroundWindow=otherHandle;};
        check(!customSteamLibraryInputSuppressed(),"Focus loss during fresh image query retained child admission");
        for (const bool before : {false,true}) for (const bool after : {false,true}) {
            reset(); useChild(); mainWindow.visible=true;
            g_controllerFrontendIsolationEnabled.store(before);
            duringImageQuery=[after] {foregroundWindow=mainHandle;g_controllerFrontendIsolationEnabled.store(after);};
            check(gamepadUiOutputIsolationEligible()==after,"Preference changed during image query used its old main-window value");
            check(g_customSteamLibraryInputPhase.load()==static_cast<int>(CustomSteamLibraryInputPhase::disabled),"Rejected child left active phase");
            check(g_customSteamLibraryInputDeadline.load()==0,"Rejected child left launch deadline");
            check(processOpens==processCloses && imageQueries==1,"Same decision retained or duplicated the child image handle");
        }
        reset(); useChild(); check(gamepadUiOutputIsolationEligible(),"Current child lost isolation");
        childWindow.image=L"G:\\Fixture\\Unrelated.exe";
        check(!gamepadUiOutputIsolationEligible(),"Previous output decision cached the old executable");
        childWindow.image=L"G:\\Fixture\\CustomSteamLibrary.exe"; const auto closesBeforeDenied=processCloses; processDenied=true;
        check(!gamepadUiOutputIsolationEligible(),"Previous output decision survived denied fresh identity");
        check(processCloses==closesBeforeDenied,"Denied open incorrectly produced an owned handle to close");

    });
    test("deck-main-foreground-still-neutral", [] { check(steamDeckUiOwnsInput(deckPlan()), "Main UI lost Deck neutral output"); });
    test("deck-main-root-owner-popup-still-neutral", [] { foregroundWindow = popupHandle; check(steamDeckUiOwnsInput(deckPlan()), "Main root-owner foreground behavior changed"); });
    test("deck-parent-owned-library-foreground-neutral", [] { useChild(); check(steamDeckUiOwnsInput(deckPlan()), "Library missed Deck output neutralization"); });
    test("deck-child-recovered-without-renderer-callback", [] { useChild(); g_customSteamLibraryInputPhase.store(0); check(steamDeckUiOwnsInput(deckPlan()), "Recovered native child did not own output"); });
    test("deck-child-during-native-launch-promotion-neutral", [] { useChild(); g_customSteamLibraryInputPhase.store(1); check(steamDeckUiOwnsInput(deckPlan()), "Launching child did not reuse native promotion"); });
    test("deck-no-target-does-not-neutral", [] { useChild(); g_realStickTest.virtualTargetEnabled = false; check(!steamDeckUiOwnsInput(deckPlan()), "Disabled target was suppressed"); });
    test("deck-test-disabled-does-not-neutral", [] { useChild(); g_realStickTest.enabled = false; check(!steamDeckUiOwnsInput(deckPlan()), "Disabled source was suppressed"); });
    test("requested-deck-cannot-mute-other-bound-persona", [] { useChild(); check(!steamDeckUiOwnsInput(FocusPlan{}), "Requested instead of bound persona used"); });
    test("deck-child-hidden-is-not-eligible", [] { useChild(); childWindow.visible = false; check(!steamDeckUiOwnsInput(deckPlan()) && !gamepadUiInputEligible(), "Hidden child owned input"); });
    test("deck-child-iconic-is-not-eligible", [] { useChild(); childWindow.iconic = true; check(!steamDeckUiOwnsInput(deckPlan()), "Minimized child owned output"); });
    test("deck-child-background-leaves-external-output-active", [] { useChild(); foregroundWindow = otherHandle; check(!steamDeckUiOwnsInput(deckPlan()), "Background child muted external input"); });
    test("deck-main-hidden-does-not-neutral", [] { mainWindow.visible = false; check(!steamDeckUiOwnsInput(deckPlan()), "Hidden main muted output"); });
    test("deck-main-iconic-does-not-neutral", [] { mainWindow.iconic = true; check(!steamDeckUiOwnsInput(deckPlan()), "Minimized main muted output"); });
    test("deck-unrelated-window-does-not-neutral", [] { foregroundWindow = otherHandle; check(!steamDeckUiOwnsInput(deckPlan()), "Foreign foreground muted output"); });
    test("deck-invalid-main-window-does-not-neutral", [] { mainWindow.valid = false; check(!steamDeckUiOwnsInput(deckPlan()), "Invalid main owned output"); });
    test("host-owned-standalone-library-is-not-parent-neutralized", [] { useChild(); childWindow.owner = 1; g_customSteamLibraryInputPhase.store(0); check(!steamDeckUiOwnsInput(deckPlan()) && !gamepadUiInputEligible(), "Standalone child was claimed by parent"); });
    test("foreign-parent-pid-cannot-claim-output", [] { useChild(); childWindow.parentPid = 99; check(!steamDeckUiOwnsInput(deckPlan()), "Foreign parent child trusted"); });
    test("wrong-process-image-cannot-claim-output", [] { useChild(); childWindow.image = L"G:\\Fixture\\Unrelated.exe"; check(!steamDeckUiOwnsInput(deckPlan()), "Wrong process was trusted"); });
    test("child-process-query-denied-fails-closed", [] { useChild(); processDenied = true; check(!steamDeckUiOwnsInput(deckPlan()) && !gamepadUiInputEligible(), "Unverified process consumed input"); });
    test("child-process-image-query-failed-fails-closed", [] { useChild(); processQueryFailed = true; check(!steamDeckUiOwnsInput(deckPlan()), "Image query failure trusted"); });
    test("legacy-supported-child-name-still-neutral", [] { useChild(); childWindow.image = L"G:\\Fixture\\SteamLibraryWorkspace.exe"; check(steamDeckUiOwnsInput(deckPlan()), "Existing supported executable name rejected"); });
    test("launch-without-foreground-child-keeps-main-input", [] { g_customSteamLibraryInputPhase.store(1); check(!customSteamLibraryInputSuppressed() && gamepadUiInputEligible() && steamDeckUiOwnsInput(deckPlan()), "Background launch blocked the actual main foreground"); });
    test("old-return-phase-does-not-block-main-foreground", [] { g_customSteamLibraryInputPhase.store(3); check(!customSteamLibraryInputSuppressed() && gamepadUiInputEligible() && steamDeckUiOwnsInput(deckPlan()), "Stale library return phase suppressed main input"); });
    test("ps5-main-foreground-still-neutral", [] { check(ps5UiOwnsInput(ps5Plan()), "PS5 main behavior changed"); });
    test("ps5-child-reuses-same-owner-boundary", [] { useChild(); check(ps5UiOwnsInput(ps5Plan()), "PS5 child missed shared owner boundary"); });
    test("ps5-disabled-target-does-not-neutral", [] { useChild(); g_realStickTest.virtualTargetEnabled = false; check(!ps5UiOwnsInput(ps5Plan()), "PS5 disabled target suppressed"); });
    test("xbox-passthrough-not-expanded-by-this-fix", [] { useChild(); check(!steamDeckUiOwnsInput(FocusPlan{}) && !ps5UiOwnsInput(FocusPlan{}), "Other personas changed"); });
    test("settled-disconnected-ui-skips-only-the-redundant-query", [] {
        foregroundWindow = otherHandle;
        check(!customSteamLibraryInputSuppressed(), "Unrelated window unexpectedly owns input");
        const auto before = foregroundReads;
        for (int i = 0; i != 32; ++i) gamepadProcessUiInput(0, fixtureTick + i * 50, {0,0,fixturePublicPower()}, true);
        check(foregroundReads == before && parentActions.empty() && childActions.empty(), "Idle samples revisited ownership or emitted an action");
        gamepadProcessUiInput(0, fixtureTick + 1600, {0,0,fixturePublicPower()});
        check(foregroundReads > before, "Ordinary admission must still query ownership without the settled proof");
    });
    test("settled-disconnected-ui-keeps-diagnostics", [] {
        foregroundWindow = otherHandle;
        g_domainLogEnabled[1].store(true);
        const auto before = foregroundReads;
        gamepadProcessUiInput(0, fixtureTick, {0,0,fixturePublicPower()}, true);
        check(foregroundReads > before, "Diagnostic sample skipped its real admission gate");
    });
    test("power-change-retires-deferred-shoulder", [] {
        sample(0, fixtureTick);
        g_uiShoulderPending = XINPUT_GAMEPAD_LEFT_SHOULDER;
        g_uiShoulderPendingTick = fixtureTick;
        auto changed=fixturePublicPower();++changed.suspendSerial;
        gamepadProcessUiInput(0, fixtureTick + GP_UI_SHOULDER_DECISION_MS, {0,0,changed}, true);
        check(!g_uiShoulderPending && parentActions.empty(),"Retained a deferred action across suspend");
    });
    test("settled-disconnected-ui-keeps-delayed-shoulder-and-release", [] {
        sample(0, fixtureTick);
        g_uiShoulderPending = XINPUT_GAMEPAD_LEFT_SHOULDER;
        g_uiShoulderPendingTick = fixtureTick;
        gamepadProcessUiInput(0, fixtureTick + GP_UI_SHOULDER_DECISION_MS, {0,0,fixturePublicPower()}, true);
        check(g_uiShoulderPending == 0 && parentActions == std::vector<std::string>{"page-prev"}, "Lost the deferred shoulder action");
        g_uiStartPending = true;
        g_prevW = XINPUT_GAMEPAD_START;
        gamepadProcessUiInput(0, fixtureTick + 100, {0,0,fixturePublicPower()}, true);
        check(!g_uiStartPending && parentActions == std::vector<std::string>{"page-prev", "debug"}, "Lost the pending release action");
    });
    test("settled-disconnected-ui-keeps-axis-and-trigger-recovery", [] {
        g_curPad.sThumbLX = GP_UI_THUMB_THRESHOLD;
        g_curPad.bLeftTrigger = XINPUT_GAMEPAD_TRIGGER_THRESHOLD;
        gamepadProcessUiInput(0, fixtureTick, {0,0,fixturePublicPower()}, true);
        check(parentActions == std::vector<std::string>{"slider-decrease", "nav-right"}, "Discarded analog activity when no live source was reported");
        g_curPad = {};
        const auto before = foregroundReads;
        gamepadProcessUiInput(0, fixtureTick + 50, {0,0,fixturePublicPower()}, true);
        check(foregroundReads > before && g_uiNavX == 0 && g_uiNavLastEmitTick == 0 &&
            g_uiSliderTriggerDirection == 0 && g_uiSliderTriggerLastEmitTick == 0, "Neutral transition failed to retire repeat state");
    });
    test("child-X-held-produces-one-edit-and-no-parent-action", [] { useChild(); for (int i = 0; i != 30; ++i) sample(XINPUT_GAMEPAD_X, 1000 + i * 8); check(childActions == std::vector<std::string>{"edit"} && parentActions.empty(), "One physical X duplicated or escaped child"); check(steamDeckUiOwnsInput(deckPlan()), "Semantic X left Deck output active"); });
    test("child-two-X-presses-remain-two-legitimate-edits", [] { useChild(); sample(XINPUT_GAMEPAD_X, 1000); sample(0, 1020); sample(XINPUT_GAMEPAD_X, 1040); check(childActions == std::vector<std::string>{"edit", "edit"}, "Legitimate second X was swallowed"); });
    test("child-A-held-produces-one-accept", [] { useChild(); for (int i = 0; i != 30; ++i) sample(XINPUT_GAMEPAD_A, 1000 + i * 8); check(childActions == std::vector<std::string>{"accept"}, "A repeated without release"); });
    test("child-B-held-produces-one-back", [] { useChild(); for (int i = 0; i != 30; ++i) sample(XINPUT_GAMEPAD_B, 1000 + i * 8); check(childActions == std::vector<std::string>{"back"} && parentActions.empty(), "B leaked to parent or doubled"); });
    test("child-direction-retains-main-repeat-cadence", [] { useChild(); for (int i = 0; i <= 56; ++i) sample(XINPUT_GAMEPAD_DPAD_DOWN, 1000 + i * 8); check(childActions == std::vector<std::string>{"navigate-down", "navigate-down", "navigate-down"}, "Direction duplicated outside existing repeat cadence"); });
    test("child-back-X-chord-does-not-become-edit", [] { useChild(); sample(XINPUT_GAMEPAD_BACK | XINPUT_GAMEPAD_X, 1000); check(childActions.empty() && parentActions.empty(), "Existing modifier ownership lost"); });
    test("held-X-on-focus-entry-does-not-become-new-edge", [] { foregroundWindow = otherHandle; sample(XINPUT_GAMEPAD_X, 1000); useChild(); sample(XINPUT_GAMEPAD_X, 1010); check(childActions.empty(), "Focus entry replayed held X"); });
    test("main-X-remains-reserved-and-not-keyboard-action", [] { sample(XINPUT_GAMEPAD_X, 1000); check(parentActions.empty() && childActions.empty(), "Main X mapping changed"); });
    test("main-Y-editor-mapping-remains-intact", [] { sample(XINPUT_GAMEPAD_Y, 1000); check(parentActions == std::vector<std::string>{"edit-game"} && childActions.empty(), "Main Y editor mapping changed"); });
    test("child-Y-does-not-create-second-edit-path", [] { useChild(); sample(XINPUT_GAMEPAD_Y, 1000); check(parentActions.empty() && childActions.empty(), "Child Y duplicated existing X mapping"); });
    test("child-frame-is-fully-neutral-not-just-buttons", [] { useChild(); const auto frame = outputFrame(deckPlan(), liveFrame()); const auto neutral = focusIsolationAssembleFrame(focusIsolationNeutralContent()); check(frame == neutral, "Axes/triggers/IMU/raw/back/touch state survived neutral output"); });
    test("child-output-gate-does-not-modify-physical-sample", [] { useChild(); g_curPad = {XINPUT_GAMEPAD_X, 12, 34, -32768, 32767, 100, -200}; const auto before = g_curPad; const auto live = liveFrame(); outputFrame(deckPlan(), live); check(std::memcmp(&before, &g_curPad, sizeof before) == 0 && live.buttons != 0 && live.imuAdmitted, "Virtual neutral gate changed physical UI input"); });
    test("foreign-foreground-frame-stays-identical", [] { useChild(); foregroundWindow = otherHandle; const auto live = liveFrame(); check(outputFrame(deckPlan(), live) == focusIsolationAssembleFrame(live), "External foreground frame changed"); });
    test("disabled-virtual-target-frame-stays-identical", [] { useChild(); g_realStickTest.virtualTargetEnabled = false; const auto live = liveFrame(); check(outputFrame(deckPlan(), live) == focusIsolationAssembleFrame(live), "Disabled virtual target affected frame"); });
    test("existing-source-neutral-cleanup-still-wins", [] { foregroundWindow = otherHandle; auto plan = deckPlan(); plan.neutralCleanup = true; check(outputFrame(plan, liveFrame()) == focusIsolationAssembleFrame(focusIsolationNeutralContent()), "Source neutral cleanup lost"); });
    test("existing-physical-release-window-still-wins", [] { foregroundWindow = otherHandle; physicalRelease = true; check(outputFrame(deckPlan(), liveFrame()) == focusIsolationAssembleFrame(focusIsolationNeutralContent()), "Physical release boundary lost"); });
    for (const std::string persona : {"steamdeck", "dualsense-edge", "dualshock4", "elite"}) {
        test(("msi-" + persona + "-bound-foreground-neutral").c_str(), [&] {
            // This historical row now verifies the explicit retired-persona boundary.
            // The original neutral-output assertions below still execute for every current persona.
            if(!ymcc::controllerPersona::currentOutput(persona)){check(!msiUiBoundTargetAdmitted(persona)&&!virtualUiBoundPersona(persona)[0],"Retired persona regained current virtual-output admission");return;}
            fixtureKnownMsi = true; FocusPlan plan; plan.msiTarget = msiUiBoundTargetAdmitted(persona);
            check(plan.msiTarget && msiUiOwnsInput(plan), "MSI bound persona missed UI output isolation");
            const auto physical = liveFrame(); const auto before = physical;
            check(outputFrame(plan, physical) == focusIsolationAssembleFrame(focusIsolationNeutralContent()), "MSI virtual report not fully neutral");
            check(std::memcmp(&physical, &before, sizeof physical) == 0, "MSI UI source sample was changed");
            sample(XINPUT_GAMEPAD_A, 60000); sample(0, 60010);
            check(!parentActions.empty(), "MSI physical UI action was suppressed with virtual output");
        });
        test(("msi-" + persona + "-background-passthrough").c_str(), [&] {
            fixtureKnownMsi = true; FocusPlan plan; plan.msiTarget = msiUiBoundTargetAdmitted(persona); foregroundWindow = otherHandle;
            const auto physical = liveFrame(); check(outputFrame(plan, physical) == focusIsolationAssembleFrame(physical), "MSI background game report changed");
        });
        test(("msi-" + persona + "-parent-child-neutral").c_str(), [&] {
            // This historical row now verifies the explicit retired-persona boundary.
            // The original neutral-output assertions below still execute for every current persona.
            if(!ymcc::controllerPersona::currentOutput(persona)){check(!msiUiBoundTargetAdmitted(persona)&&!virtualUiBoundPersona(persona)[0],"Retired persona regained current virtual-output admission");return;}
            fixtureKnownMsi = true; FocusPlan plan; plan.msiTarget = msiUiBoundTargetAdmitted(persona); useChild();
            check(outputFrame(plan, liveFrame()) == focusIsolationAssembleFrame(focusIsolationNeutralContent()), "MSI owned child missed same UI isolation");
        });
        test(("other-family-" + persona + "-msi-policy-inactive").c_str(), [&] {
            FocusPlan plan; plan.msiTarget = msiUiBoundTargetAdmitted(persona); const auto physical = liveFrame();
            check(!plan.msiTarget && !msiUiOwnsInput(plan), "MSI-only policy leaked to another family");
            check(outputFrame(plan, physical) == focusIsolationAssembleFrame(physical), "MSI-only report change leaked to another family");
        });
    }
    test("msi-unbound-requested-persona-cannot-mute", [] { fixtureKnownMsi = true; FocusPlan plan; plan.msiTarget = msiUiBoundTargetAdmitted(""); check(!msiUiOwnsInput(plan), "Unbound requested persona gained isolation"); });
    test("msi-unknown-bound-persona-cannot-mute", [] { fixtureKnownMsi = true; check(!msiUiBoundTargetAdmitted("unknown") && !msiUiBoundTargetAdmitted("disabled"), "Unknown/off persona gained isolation"); });
    test("msi-virtual-off-physical-ui-stays-eligible", [] { fixtureKnownMsi = true; FocusPlan plan; plan.msiTarget = msiUiBoundTargetAdmitted("elite"); g_realStickTest.virtualTargetEnabled = false; check(!msiUiOwnsInput(plan) && gamepadUiInputEligible(), "Virtual off disabled physical UI route"); });
    test("msi-hidden-or-minimized-ui-does-not-own-output", [] { fixtureKnownMsi = true; FocusPlan plan; plan.msiTarget = msiUiBoundTargetAdmitted("elite"); mainWindow.visible = false; check(!msiUiOwnsInput(plan), "Hidden UI owned MSI output"); mainWindow.visible = true; mainWindow.iconic = true; check(!msiUiOwnsInput(plan), "Minimized UI owned MSI output"); });
    test("msi-launch-return-barrier-still-wins", [] { fixtureKnownMsi = true; FocusPlan plan; plan.msiTarget = msiUiBoundTargetAdmitted("elite"); g_customSteamLibraryInputPhase.store(static_cast<int>(CustomSteamLibraryInputPhase::returning)); check(msiUiOwnsInput(plan), "Stale return phase blocked actual main foreground input"); });

    for (const std::string persona : {"steamdeck", "dualsense-edge", "dualshock4", "elite"}) {
        test(("virtual-" + persona + "-main-foreground-neutral").c_str(), [&] {
            // This historical row now verifies the explicit retired-persona boundary.
            // The original neutral-output assertions below still execute for every current persona.
            if(!ymcc::controllerPersona::currentOutput(persona)){check(!msiUiBoundTargetAdmitted(persona)&&!virtualUiBoundPersona(persona)[0],"Retired persona regained current virtual-output admission");return;}
            check(gamepadUiInputEligible(), "Main UI must retain physical input");
            check(outputFrame(virtualPlan(persona), liveFrame()) == focusIsolationAssembleFrame(focusIsolationNeutralContent()), "Foreground virtual output was not fully neutral");
        });
        test(("virtual-" + persona + "-child-foreground-neutral").c_str(), [&] {
            // This historical row now verifies the explicit retired-persona boundary.
            // The original neutral-output assertions below still execute for every current persona.
            if(!ymcc::controllerPersona::currentOutput(persona)){check(!msiUiBoundTargetAdmitted(persona)&&!virtualUiBoundPersona(persona)[0],"Retired persona regained current virtual-output admission");return;}
            useChild();
            check(gamepadUiInputEligible(), "Owned child must retain physical input");
            check(outputFrame(virtualPlan(persona), liveFrame()) == focusIsolationAssembleFrame(focusIsolationNeutralContent()), "Child virtual output was not fully neutral");
        });
        test(("virtual-" + persona + "-background-passthrough").c_str(), [&] {
            foregroundWindow = otherHandle;
            const auto physical = liveFrame();
            check(outputFrame(virtualPlan(persona), physical) == focusIsolationAssembleFrame(physical), "Background output did not resume");
        });
        test(("virtual-" + persona + "-hidden-and-minimized-passthrough").c_str(), [&] {
            const auto physical = liveFrame();
            mainWindow.visible = false;
            check(outputFrame(virtualPlan(persona), physical) == focusIsolationAssembleFrame(physical), "Hidden UI muted output");
            mainWindow.visible = true; mainWindow.iconic = true;
            check(outputFrame(virtualPlan(persona), physical) == focusIsolationAssembleFrame(physical), "Minimized UI muted output");
        });
        test(("virtual-" + persona + "-disabled-keeps-native-ui").c_str(), [&] {
            g_realStickTest.virtualTargetEnabled = false;
            check(!virtualUiOwnsInput(virtualPlan(persona)) && gamepadUiInputEligible(), "Virtual-off changed native UI input");
        });
        test(("virtual-" + persona + "-launch-return-barrier").c_str(), [&] {
            g_customSteamLibraryInputPhase.store(static_cast<int>(CustomSteamLibraryInputPhase::launching));
            check(virtualUiOwnsInput(virtualPlan(persona)) == ymcc::controllerPersona::currentOutput(persona), "Launch hint changed actual foreground/persona admission");
            g_customSteamLibraryInputPhase.store(static_cast<int>(CustomSteamLibraryInputPhase::returning));
            check(virtualUiOwnsInput(virtualPlan(persona)) == ymcc::controllerPersona::currentOutput(persona), "Stale return phase changed actual foreground/persona admission");
        });
        test(("virtual-" + persona + "-reuses-same-tick-foreground-observation").c_str(), [&] {
            check(gamepadUiInputEligible(), "Fixture UI must be foreground eligible");
            foregroundReads = 0;
            check(gamepadUiOutputIsolationEligible(), "Fixture output must be foreground eligible");
            const auto singleObservationReads = foregroundReads;
            foregroundReads = 0;
            (void)outputFrame(virtualPlan(persona), liveFrame());
            check(foregroundReads == singleObservationReads, "Generic output added duplicate foreground observations");
        });
    }
    test("retired-personas-cannot-claim-current-output", [] {
        fixtureKnownMsi=true;
        for(const std::string persona:{"xbox360","dualshock4","dualsense"}){const auto plan=virtualPlan(persona);check(!msiUiBoundTargetAdmitted(persona)&&!virtualUiBoundPersona(persona)[0]&&!plan.msiTarget&&!plan.steamDeckTarget&&!plan.ps5Target&&!virtualUiOwnsInput(plan),"Retired persona bypassed actual catalog or bound-output gates");}
    });
    test("virtual-unbound-disabled-unknown-cannot-mute", [] {
        check(!virtualUiOwnsInput(virtualPlan("")) && !virtualUiOwnsInput(virtualPlan("disabled")) &&
            !virtualUiOwnsInput(virtualPlan("unknown")), "Unbound, native or unknown target gained output ownership");
    });
    test("virtual-source-disabled-cannot-mute", [] {
        g_realStickTest.enabled = false;
        check(!virtualUiOwnsInput(virtualPlan("elite")), "Disabled source gained output ownership");
    });

    test("virtual-output-receipts-follow-transition-and-first-acceptance", [] {
        outputReceipts.clear();
        const auto xbox = virtualPlan("elite"), edge = virtualPlan("dualsense-edge");
        const json pending = {{"hostSubmission", "publication-suppressed"}};
        const json active = {{"hostSubmission", "frame-accepted"}, {"focusIsolationSemanticNeutral", false}};
        const json neutral = {{"hostSubmission", "frame-accepted"}, {"focusIsolationSemanticNeutral", true}};
        virtualUiOutputNote(xbox, true, true, pending, true, "xinput");
        check(outputReceipts.size() == 1 && !outputReceipts.back()["neutralAccepted"].get<bool>(), "Pending submission claimed neutral acceptance");
        virtualUiOutputNote(xbox, true, true, pending, true, "xinput");
        virtualUiOutputNote(xbox, true, true, active, true, "xinput");
        check(outputReceipts.size() == 1, "Pending or non-neutral frames produced repeated acceptance logs");
        virtualUiOutputNote(xbox, true, true, neutral, true, "xinput");
        check(outputReceipts.size() == 2 && outputReceipts.back()["phase"] == "neutral-accepted", "First actual neutral acceptance was not logged");
        for (int frame = 0; frame < 10; ++frame) virtualUiOutputNote(xbox, true, true, neutral, true, "xinput");
        check(outputReceipts.size() == 2, "Steady output wrote per-frame receipts");
        virtualUiOutputNote(edge, true, true, neutral, true, "xinput");
        check(outputReceipts.size() == 3 && outputReceipts.back()["persona"] == "dualsense-edge", "Bound persona change lost its receipt");
        virtualUiOutputNote(edge, false, false, active, true, "xinput");
        check(outputReceipts.size() == 4 && outputReceipts.back()["phase"] == "passthrough-requested", "UI release was not logged");
        virtualUiOutputNote(edge, false, false, active, true, "xinput");
        check(outputReceipts.size() == 4 && outputReceipts.back()["verificationScope"] == "final-virtual-output-only", "Background receipt repeated or claimed physical isolation");
        auto replacedHost = edge;
        replacedHost.virtualUiHostEpoch = 2;
        virtualUiOutputNote(replacedHost, true, true, neutral, true, "xinput");
        replacedHost.virtualUiHostEpoch = 3;
        virtualUiOutputNote(replacedHost, true, true, neutral, true, "xinput");
        check(outputReceipts.size() == 6 && outputReceipts.back()["hostEpoch"] == 3 &&
            outputReceipts.back()["neutralAccepted"].get<bool>(), "Same-persona Host replacement lost neutral acceptance evidence");
    });

    test("native-focus-direct-handoff-preserves-virtual-off-ui", [] {
        foregroundWindow = otherHandle;
        g_realStickTest.virtualTargetEnabled = false;
        check(refocusWebView(true) && gamepadUiInputEligible(), "Native mode lost main foreground handoff");
        check(foregroundAttempts == 1 && altAttempts == 0 && fixtureController.moves == 1, "Successful direct handoff sent unnecessary fallback input");
    });
    test("native-focus-alt-fallback-after-denied-handoff", [] {
        foregroundWindow = otherHandle; directFocusAllowed = false;
        check(refocusWebView(true) && gamepadUiInputEligible(), "Bounded Alt fallback did not recover foreground");
        check(foregroundAttempts == 2 && altAttempts == 1 && fixtureController.moves == 1, "Fallback did not use one retry and one UI focus move");
    });
    test("native-focus-without-fallback-does-not-claim-success", [] {
        foregroundWindow = otherHandle; directFocusAllowed = false;
        check(!refocusWebView(false) && !gamepadUiInputEligible(), "Denied foreground handoff claimed native ownership");
        check(foregroundAttempts == 1 && altAttempts == 0 && fixtureController.moves == 0, "Unrequested fallback or UI focus was sent");
    });
    test("native-focus-failed-alt-does-not-claim-success", [] {
        foregroundWindow = otherHandle; directFocusAllowed = false; altInsertionSucceeds = false;
        check(!refocusWebView(true) && fixtureController.moves == 0, "Failed Alt fallback claimed native focus");
    });
    test("native-focus-cold-webview-retains-first-frame-gate", [] {
        g_webviewReady = false; foregroundWindow = otherHandle;
        check(!refocusWebView(true) && foregroundAttempts == 0 && altAttempts == 0, "Cold shell bypassed first-frame admission");
    });
    test("native-focus-minimized-window-restores-once", [] {
        mainWindow.iconic = true; foregroundWindow = otherHandle;
        check(refocusWebView(true) && windowRestores == 1 && gamepadUiInputEligible(), "Native focus failed to restore minimized main window");
    });
    test("native-focus-invalid-window-does-no-io", [] {
        g_hwnd = nullptr;
        check(!refocusWebView(true) && foregroundAttempts == 0 && altAttempts == 0, "Invalid main HWND caused focus/input operations");
    });

    test("virtual-plan-uses-bound-target-and-captured-host-generation", [] {
        g_realStickTest.virtualTargetPersona = "elite";
        const auto unbound = focusIsolationPlanTick(true);
        check(!virtualUiOwnsInput(unbound), "Requested target gained ownership before binding");
        bindFixturePersona("elite"); g_inputHostEpoch = 91;
        g_realStickTest.virtualTargetPersona = "disabled";
        const auto bound = focusIsolationPlanTick(true);
        check(virtualUiOwnsInput(bound) && std::strcmp(bound.virtualUiPersona, "elite") == 0 &&
            bound.virtualUiHostEpoch == 91, "Output did not capture actual bound target and generation");
    });
    test("virtual-plan-host-and-power-publication-guards-remain-authoritative", [] {
        for (const auto* persona : {"steamdeck", "elite", "dualsense-edge"}) {
            bindFixturePersona(persona);
            g_inputHostRequestedPersonaMatchesBound.store(false, std::memory_order_release);
            for (bool live : {false,true}) {
                const auto retired = focusIsolationPlanTick(live);
                check(retired.decision == FocusDecision::SkipHostUnavailable && !retired.neutralCleanup,
                      "Retiring Host scheduled output or cleanup for its successor");
            }
        }
        bindFixturePersona("elite");
        g_inputHostProcess = nullptr;
        check(focusIsolationPlanTick(true).decision == FocusDecision::SkipHostUnavailable, "Missing Host lost publication guard");
        g_inputHostProcess = reinterpret_cast<HANDLE>(static_cast<uintptr_t>(1));
        g_inputHostPrepared = false;
        check(focusIsolationPlanTick(true).decision == FocusDecision::SkipHostUnavailable, "Unprepared Host gained admission");
        g_inputHostPrepared = true; g_inputHostNeutralized = false;
        check(focusIsolationPlanTick(true).decision == FocusDecision::SkipHostUnavailable, "Host without first neutral gained admission");
        g_inputHostNeutralized = true; g_inputHostTransportFault = true;
        check(focusIsolationPlanTick(true).decision == FocusDecision::SkipHostUnavailable, "Transport fault lost publication guard");
        g_inputHostTransportFault = false; fixtureHostLifecycleBusy = true;
        check(focusIsolationPlanTick(true).decision == FocusDecision::SkipHostUnavailable, "Lifecycle handoff gained admission");
        fixtureHostLifecycleBusy = false; g_inputHostPowerAdmissionRevoked = true;
        check(focusIsolationPlanTick(true).decision == FocusDecision::SkipHostUnavailable, "Power revocation lost publication guard");
        g_inputHostPowerAdmissionRevoked = false; fixtureVirtualWriterAllowed = false;
        check(focusIsolationPlanTick(true).decision == FocusDecision::SkipHostUnavailable, "Closed virtual writer gained admission");
    });
    test("virtual-plan-source-loss-retains-complete-neutral-cleanup", [] {
        bindFixturePersona("elite"); foregroundWindow = otherHandle;
        const auto plan = focusIsolationPlanTick(false);
        check(plan.decision == FocusDecision::Neutral && plan.neutralCleanup &&
            outputFrame(plan, liveFrame()) == focusIsolationAssembleFrame(focusIsolationNeutralContent()), "Background source loss retained live output");
    });

    test("dsu-native-main-foreground-neutral-wire", [] {
        const auto plan = nativeDsuPlan(); dsuLiveSample();
        const auto physical = g_curPad;
        checkDsuNeutral(dsuOutput(plan));
        check(std::memcmp(&physical, &g_curPad, sizeof(physical)) == 0, "DSU shielding changed physical UI sample");
    });
    test("dsu-idle-skips-window-probes-and-fresh-subscription-honors-child", [] {
        const auto plan=nativeDsuPlan();dsuLiveSample();useChild();
        fixtureDsuTicket=0;
        const auto reads=foregroundReads,opens=processOpens;
        for(unsigned i=0;i<1000;++i)(void)dsuOutput(plan);
        check(foregroundReads==reads&&processOpens==opens,"Idle DSU still checks foreground ownership");
        check(fixtureDsuPublishes==0,"Idle DSU still publishes frames");
        fixtureDsuTicket=2;
        checkDsuNeutral(dsuOutput(plan));
        check(fixtureDsuPublishes==1&&foregroundReads>reads&&processOpens>opens,"First subscribed frame skipped current child admission");
        foregroundWindow=otherHandle;
        check(dsuOutput(plan)[54]==g_curPad.bRightTrigger&&!lastDsuFrame.semanticNeutral,"Active DSU did not release child gate on current focus loss");
    });
    test("dsu-native-child-foreground-neutral-wire", [] {
        const auto plan = nativeDsuPlan(); useChild(); dsuLiveSample();
        checkDsuNeutral(dsuOutput(plan));
    });
    test("dsu-native-root-owner-foreground-neutral-wire", [] {
        const auto plan = nativeDsuPlan(); foregroundWindow = popupHandle; dsuLiveSample();
        checkDsuNeutral(dsuOutput(plan));
    });
    test("dsu-native-background-preserves-real-wire", [] {
        const auto plan = nativeDsuPlan(); foregroundWindow = otherHandle; dsuLiveSample();
        checkDsuLive(dsuOutput(plan));
    });
    test("dsu-native-focus-roundtrip-restores-identical-wire", [] {
        const auto plan = nativeDsuPlan(); dsuLiveSample(); foregroundWindow = otherHandle;
        const auto baseline = dsuOutput(plan); checkDsuLive(baseline);
        foregroundWindow = mainHandle; checkDsuNeutral(dsuOutput(plan));
        foregroundWindow = otherHandle;
        check(dsuOutput(plan) == baseline, "DSU pass-through did not restore original wire payload");
    });
    test("dsu-native-no-host-still-neutral", [] {
        const auto plan = nativeDsuPlan(); dsuLiveSample();
        check(plan.decision == FocusDecision::SkipHostUnavailable && !plan.virtualUiPersona[0], "Native test accidentally acquired virtual output");
        checkDsuNeutral(dsuOutput(plan));
    });
    test("dsu-native-child-hidden-passthrough", [] {
        const auto plan = nativeDsuPlan(); useChild(); childWindow.visible = false; dsuLiveSample();
        checkDsuLive(dsuOutput(plan));
    });
    test("dsu-native-child-iconic-passthrough", [] {
        const auto plan = nativeDsuPlan(); useChild(); childWindow.iconic = true; dsuLiveSample();
        checkDsuLive(dsuOutput(plan));
    });
    test("dsu-native-child-background-passthrough", [] {
        const auto plan = nativeDsuPlan(); useChild(); foregroundWindow = otherHandle; dsuLiveSample();
        checkDsuLive(dsuOutput(plan));
    });
    test("dsu-native-unowned-child-passthrough", [] {
        const auto plan = nativeDsuPlan(); useChild(); childWindow.owner = 0; dsuLiveSample();
        checkDsuLive(dsuOutput(plan));
    });
    test("dsu-native-launch-without-child-passthrough", [] {
        const auto plan = nativeDsuPlan(); foregroundWindow = otherHandle;
        g_customSteamLibraryInputPhase.store(static_cast<int>(CustomSteamLibraryInputPhase::launching));
        dsuLiveSample(); checkDsuLive(dsuOutput(plan));
    });
    test("dsu-native-return-without-child-passthrough", [] {
        const auto plan = nativeDsuPlan(); foregroundWindow = otherHandle;
        g_customSteamLibraryInputPhase.store(static_cast<int>(CustomSteamLibraryInputPhase::returning));
        dsuLiveSample(); checkDsuLive(dsuOutput(plan));
    });
    test("dsu-native-main-hidden-passthrough", [] {
        const auto plan = nativeDsuPlan(); mainWindow.visible = false; dsuLiveSample();
        checkDsuLive(dsuOutput(plan));
    });
    test("dsu-native-main-iconic-passthrough", [] {
        const auto plan = nativeDsuPlan(); mainWindow.iconic = true; dsuLiveSample();
        checkDsuLive(dsuOutput(plan));
    });
    test("dsu-native-invalid-main-passthrough", [] {
        const auto plan = nativeDsuPlan(); g_hwnd = nullptr; dsuLiveSample();
        checkDsuLive(dsuOutput(plan));
    });
    test("dsu-native-physical-release-keeps-neutral-cleanup", [] {
        const auto plan = nativeDsuPlan(); foregroundWindow = otherHandle; physicalRelease = true; dsuLiveSample();
        checkDsuNeutral(dsuOutput(plan));
    });
    test("dsu-background-source-loss-keeps-neutral-cleanup", [] {
        auto plan = nativeDsuPlan(); foregroundWindow = otherHandle; plan.neutralCleanup = true; dsuLiveSample();
        checkDsuNeutral(dsuOutput(plan, false));
    });
    for (const auto& persona : {"elite", "dualshock4", "steamdeck", "dualsense-edge"}) {
        test((std::string("dsu-virtual-") + persona + "-foreground-neutral-wire").c_str(), [&] {
            dsuLiveSample(); checkDsuNeutral(dsuOutput(virtualPlan(persona)));
        });
        test((std::string("dsu-virtual-") + persona + "-background-live-wire").c_str(), [&] {
            foregroundWindow = otherHandle; dsuLiveSample(); checkDsuLive(dsuOutput(virtualPlan(persona)));
        });
    }
    test("dsu-native-disabled-target-with-stale-binding-neutral", [] {
        const auto plan = virtualPlan("elite"); g_realStickTest.virtualTargetEnabled = false; dsuLiveSample();
        checkDsuNeutral(dsuOutput(plan));
    });
    test("dsu-native-disabled-test-with-stale-binding-neutral", [] {
        const auto plan = virtualPlan("elite"); g_realStickTest.enabled = false; dsuLiveSample();
        checkDsuNeutral(dsuOutput(plan));
    });
    test("dsu-receipts-only-on-actual-output-transitions", [] {
        const auto plan = nativeDsuPlan(); dsuLiveSample(); foregroundWindow = otherHandle;
        dsuOutput(plan); outputReceipts.clear(); foregroundWindow = mainHandle;
        for (unsigned frame = 0; frame < 5; ++frame) dsuOutput(plan);
        check(outputReceipts.size() == 1 && outputReceipts[0].value("event", "") == "dsu-ui-output" &&
            outputReceipts[0].value("uiOwnsInput", false) && outputReceipts[0].value("submitNeutral", false) &&
            outputReceipts[0].value("verificationScope", "") == "dsu-feed-only", "DSU transition receipt missing or repeated per tick");
        foregroundWindow = otherHandle; dsuOutput(plan);
        check(outputReceipts.size() == 2 && outputReceipts[1].value("phase", "") == "passthrough", "DSU return receipt missing");
    });

    for(const std::string plane:{"virtual","dsu"}) {
        test(("radial-owner-during-child-query-neutral-"+plane).c_str(),[&] {
            useChild();
            const auto plan=plane=="virtual"?virtualPlan("elite"):nativeDsuPlan();
            if(plane=="dsu")dsuLiveSample();
            duringImageQuery=[] {radialInputIsolationOwnership(true,fixturePublicPower());foregroundWindow=otherHandle;};
            if(plane=="virtual") {
                const auto actual=outputFrame(plan,liveFrame());
                const auto neutral=focusIsolationAssembleFrame(focusIsolationNeutralContent());
                uiHandoffReceipts.push_back({{"plane",plane},{"actualFrame",actual},{"expectedNeutralFrame",neutral},
                    {"radialOwnsAfterQuery",radialHasInputOwner()}});
                check(actual==neutral,"Radial owner established during child identity query leaked a live virtual frame");
            } else {
                const auto packet=dsuOutput(plan);
                uiHandoffReceipts.push_back({{"plane",plane},{"semanticNeutral",lastDsuFrame.semanticNeutral},
                    {"wire",packet},{"radialOwnsAfterQuery",radialHasInputOwner()}});
                checkDsuNeutral(packet);
            }
            duringImageQuery={};
            check(radialHasInputOwner(),"Fixture never established radial ownership during identity query");
        });
    }

    size_t failures = 0; for (const auto& result : cases) if (!result["passed"].get<bool>()) ++failures;
    if(!selected.empty()&&cases.size()!=selected.size())++failures;
    std::cout << json{{"allPassed", failures == 0},{"assertions",assertionCount},{"discoveryReceipts",discoveryReceipts},{"uiHandoffReceipts",uiHandoffReceipts}, {"caseCount", cases.size()}, {"failedCount", failures}, {"cases", cases},
        {"productionHelpersExecuted", true}, {"win32AndActionsMocked", true}, {"realSteamFilesModified", false}, {"realDeviceIo", false}}.dump(2) << '\n';
#ifdef YMCC_WINDOW_PROPERTY_NAMES
    g_customSteamLibraryPropertyNames.detach(propertyNameHolderHandle);
#endif
    return failures ? 1 : 0;
}
