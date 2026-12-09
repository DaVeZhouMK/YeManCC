from pathlib import Path
import re,sys
root=Path(__file__).resolve().parent.parent
out=Path(sys.argv[1]).resolve();out.mkdir(parents=True,exist_ok=True)
source=(root/'native/main.cpp').read_text(encoding='utf-8-sig')
names=['effectiveInputShortcutRuntimeLocked','effectiveRuntimeInputSettings','publishStartupInputState','skipDisabledStartupInputGate','initializeStartupInputGate','recordStartupInputAttempt','observeStartupInputGate']
parts=[]
for name in names:
 m=re.search(r'^static (?:void|json) '+name+r'\([^\n]*\) \{\n.*?^\}\n',source,re.M|re.S)
 if not m:raise RuntimeError('Function not found: '+name)
 parts.append(m.group())
head=r'''
#include <atomic>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <vector>
#include <algorithm>
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include "@ROOT@/deps/json/json.hpp"
#include "@ROOT@/native/startup_readiness.h"
#include "@ROOT@/native/virtual_start_protection.h"
#include "@ROOT@/native/game_input_override.h"
#include "@ROOT@/native/input_shortcut_toggle.h"
using json = nlohmann::json;
using ULONGLONG = unsigned long long;
using S = ymcc::StartupInputState;
using InputHostMutex = std::mutex;
static bool msiTargetIntentEvidenceEnabled() { return false; }
static void msiTargetIntentObserveInput(const json&,const json&,bool,bool) {}
static ULONGLONG tick = 100;
static ULONGLONG GetTickCount64() { return tick; }
static int g_hwnd = 1, messages = 0;
static constexpr int WM_STARTUP_INPUT_SETTLED = 25;
static void PostMessageW(int, int, int, int) { ++messages; }
static std::vector<json> logs;
static void appendNativeLifecycleLog(const char*, const json& data) { logs.push_back(data); }
static json settings = json::object();
static std::atomic<std::uint64_t> g_inputHostVirtualIntentRevision{12};
static unsigned bootConfigCalls = 0;
static std::uint64_t bootConfigIntent = 0;
static void inputHostReturnBootConfiguration(std::uint64_t intent){++bootConfigCalls;bootConfigIntent=intent;}
static std::mutex g_inputShortcutRuntimeMx;
static ymcc::InputShortcutRuntime g_inputShortcutRuntime;
// Desktop mouse proof publication is outside this startup observer fixture.
static int g_desktopMouseDeckProof;
struct DesktopMouseDeckChange { void begin(int&) {} };
// Isolated owner-session boundary only; real override resolver comes from the header.
static const std::string& gameInputOwnerSession() { static const std::string fixture; return fixture; }
static json ymSettingsSection(const char*) { return settings; }
static std::shared_ptr<const json> ymSettingsSectionView(const char* section) {
    return std::make_shared<const json>(ymSettingsSection(section));
}
static std::string trim_ascii(std::string s) {
    const auto a = s.find_first_not_of(" \t\r\n"), b = s.find_last_not_of(" \t\r\n");
    return a == std::string::npos ? "" : s.substr(a, b-a+1);
}
static std::string ascii_lower(std::string s) {
    std::transform(s.begin(),s.end(),s.begin(),[](unsigned char c){return static_cast<char>(std::tolower(c));}); return s;
}
static std::unique_ptr<ymcc::VirtualStartProtection> startupProtection = std::make_unique<ymcc::VirtualStartProtection>();
#define g_virtualStartProtection (*startupProtection)
static std::atomic<bool> g_externalPriorityVirtualSuspended{false}, g_inputHostSwitchRecoveryPending{false}, g_inputHostSwitchExecutionReturnPending{false};
// These scenarios do not stage a module compatibility update.
static std::atomic<bool> g_inputModuleReplayPending{false};
static std::uint64_t g_inputHostStartProtectionBoundTicket=0;
static std::uint64_t inputHostStartProtectionNow() { return tick; }
static void inputHostStartProtectionFinish(std::uint64_t, const char*, const char*) {}
static json startupInputDiagnosticSnapshot() { return json::object(); }
static std::atomic<S> g_startupInputState{S::Initializing};
static ULONGLONG g_startupInputSince = 0;
static bool g_startupInputAttempted = false, g_startupInputStartSucceeded = false;
static std::atomic<bool> g_inputCaptureStop{false}, g_inputHostFaultHoldsStart{false};
static std::atomic<bool> g_inputHostLifecycleWorkRequested{false}, g_inputHostLifecycleWorkInFlight{false};
static std::atomic<bool> g_ymccSlotHandoffPlanActive{false}, g_inputHostRecoveryPending{false};
static std::atomic<bool> g_inputHostRecoveryTerminalLogged{false};
static std::mutex g_inputCaptureBusTickMx, g_inputHostMx, g_inputHostPersonaMx;
static bool alive = false, g_inputHostHello = false, g_inputHostPrepared = false, g_inputHostTransportFault = false;
static bool inputHostProcessAliveLocked() { return alive; }
static std::string g_inputHostAttemptPersona;
static struct Config { bool enabled = true, virtualTargetEnabled = true; std::string persona = "elite"; } g_realStickTest;
static std::string inputHostConfiguredPersona() { std::lock_guard<std::mutex> lock(g_inputHostPersonaMx); return g_realStickTest.persona; }
namespace ymcc {
class GamepadDriverSetup {
public:
    enum State { NotStarted=0, Pending=1, Ready=2, Failed=3, RebootRequired=4, Slow=5, InstallerMissing=6, InstallerInvalid=7 };
    static constexpr bool HasWarning(State s) { return s!=NotStarted && s!=Ready; }
    State state() const { return state_; }
    bool warnsTargets() const { return HasWarning(state_); }
    void setState(State s) { state_ = s; }
private:
    State state_ = NotStarted;
};
}
static ymcc::GamepadDriverSetup g_gamepadDriverSetup;
'''.replace('@ROOT@',root.as_posix())
foot=r'''
static int checks = 0;
static void check(bool ok, const char* why) { ++checks; if (!ok) { std::fprintf(stderr,"FAIL: %s\nCHECKS=%d\n",why,checks); std::exit(1); } }
static void reset() {
    startupProtection = std::make_unique<ymcc::VirtualStartProtection>();
    g_externalPriorityVirtualSuspended=g_inputHostSwitchRecoveryPending=g_inputHostSwitchExecutionReturnPending=false;
    g_inputModuleReplayPending=false;
    g_startupInputState = S::Initializing; g_startupInputSince = 0;
    g_startupInputAttempted = g_startupInputStartSucceeded = false;
    g_inputCaptureStop = g_inputHostFaultHoldsStart = false;
    g_inputHostLifecycleWorkRequested = g_inputHostLifecycleWorkInFlight = false;
    g_ymccSlotHandoffPlanActive = g_inputHostRecoveryPending = g_inputHostRecoveryTerminalLogged = false;
    alive = g_inputHostHello = g_inputHostPrepared = g_inputHostTransportFault = false;
    g_realStickTest = Config{}; g_inputHostAttemptPersona.clear(); settings = json::object();
    g_inputShortcutRuntime.clear();
    messages = 0; logs.clear(); tick = 100; bootConfigCalls = 0; bootConfigIntent = 0;
}
int main(int argc, char** argv) {
    const bool all=argc==1;
    const std::string_view selected=argc==2?argv[1]:"";
    if(!all && (argc!=2 || (selected!="old-15s-freeze" && selected!="renewed-observer-deadline" &&
                           selected!="cancelled-intent-revival"))) {
        std::fprintf(stderr,"Unknown startup observer case\n");
        return 2;
    }
    if(!all) std::printf("CASE=%s\n",argv[1]);
    if(all) {
    // Exercise the actual extracted startup observer for every preparation state.
    for (auto state : {ymcc::GamepadDriverSetup::NotStarted, ymcc::GamepadDriverSetup::Pending,
            ymcc::GamepadDriverSetup::Ready, ymcc::GamepadDriverSetup::Failed,
            ymcc::GamepadDriverSetup::RebootRequired, ymcc::GamepadDriverSetup::Slow,
            ymcc::GamepadDriverSetup::InstallerMissing, ymcc::GamepadDriverSetup::InstallerInvalid}) {
        reset(); g_gamepadDriverSetup.setState(state); initializeStartupInputGate();
        recordStartupInputAttempt(true); alive = g_inputHostHello = g_inputHostPrepared = true;
        observeStartupInputGate();
        check(g_startupInputState == S::Ready,"preparation warning cannot override actual ready backend");
        check(g_gamepadDriverSetup.warnsTargets() == (state != ymcc::GamepadDriverSetup::NotStarted && state != ymcc::GamepadDriverSetup::Ready),"preparation state preserved for warning");
    }
    g_gamepadDriverSetup.setState(ymcc::GamepadDriverSetup::NotStarted);
    reset(); skipDisabledStartupInputGate();
    check(g_startupInputState == S::Skipped && messages == 1 && !bootConfigCalls,"default settings skip before worker delay without boot repair authority");
    initializeStartupInputGate(); recordStartupInputAttempt(false); observeStartupInputGate();
    check(g_startupInputState == S::Skipped && !g_inputHostFaultHoldsStart && messages == 1,"disabled terminal never regates or faults later intents");
    for (const char* persona : {"elite","dualshock4","dualsense-edge","steamdeck","xbox360","dualsense"}) {
        reset(); settings = {{"outputTarget",{{"persona",persona},{"buttonMappingEnabled",true}}}};
        skipDisabledStartupInputGate(); check(g_startupInputState == S::Initializing && !bootConfigCalls,"all requested personas await authoritative initialization, no boot repair");
    }
    reset(); settings = {{"outputTarget",{{"persona"," ELITE "},{"gyroEnabled",true}}}}; skipDisabledStartupInputGate();
    check(g_startupInputState == S::Initializing,"gyro-only output also waits");
    reset(); settings = {{"outputTarget",{{"persona","disabled"},{"gyroEnabled",true}}}}; skipDisabledStartupInputGate();
    check(g_startupInputState == S::Skipped && bootConfigCalls==1 && bootConfigIntent==12,"explicit OFF ignores retained switches and hands boot repair the observed intent revision");
    reset(); settings = json::array(); skipDisabledStartupInputGate();
    check(g_startupInputState == S::Initializing && !bootConfigCalls,"unreadable config is not interpreted as disabled");
    }
    // Full-screen logon may expose the physical pad after the old 15s observer.
    // Execute the actual observer against the production request authority.
    if(all || selected=="old-15s-freeze") for (const char* persona : {"elite","steamdeck","dualsense-edge"}) {
        reset(); g_realStickTest.persona=persona;
        auto admitted=g_virtualStartProtection.consume(persona,tick);
        initializeStartupInputGate(); tick += 16000; observeStartupInputGate();
        check(g_startupInputState == S::Waiting && !g_inputHostFaultHoldsStart && messages == 0,
              "late physical source remains admissible inside original 30s request");
        check(g_virtualStartProtection.view(tick).requestId==admitted.requestId,
              "waiting never creates or renews the request");
        recordStartupInputAttempt(true); alive=g_inputHostHello=g_inputHostPrepared=true;
        observeStartupInputGate();
        check(g_startupInputState == S::Ready && messages==1,
              "same cold-start request can finish after a late source");
    }
    if(all || selected=="renewed-observer-deadline") {
    reset(); auto original=g_virtualStartProtection.consume("elite",tick);
    tick += 12000; initializeStartupInputGate(); tick += 17999; observeStartupInputGate();
    check(g_startupInputState==S::Waiting,"startup observer does not shorten original deadline");
    tick++; observeStartupInputGate();
    check(g_startupInputState==S::Failed && g_inputHostFaultHoldsStart,
          "startup observer honors original deadline, never its own renewed 30s");
    check(g_virtualStartProtection.view(tick).requestId==original.requestId,
          "expiration preserves original request identity");
    }
    if(all || selected=="cancelled-intent-revival") {
    reset(); g_virtualStartProtection.consume("elite",tick); initializeStartupInputGate();
    g_virtualStartProtection.cancel(tick+1); tick+=2; observeStartupInputGate();
    check(g_startupInputState==S::Failed,"cancelled original startup cannot be revived");
    }
    if(all) {
    reset(); initializeStartupInputGate(); tick += 29999; observeStartupInputGate();
    check(g_startupInputState == S::Waiting && messages == 0,"unbound startup source wait remains bounded by 30s");
    tick++; observeStartupInputGate();
    check(g_startupInputState == S::Failed && g_inputHostFaultHoldsStart && g_inputHostAttemptPersona == "elite","missing source freezes exact startup intent before fail-open UI");
    const auto failedLogs = logs.size(); observeStartupInputGate(); publishStartupInputState(S::Ready,"late");
    check(messages == 1 && logs.size() == failedLogs && g_startupInputState == S::Failed,"failure terminal is event-level and monotonic");
    for (auto* busy : {&g_inputHostLifecycleWorkRequested,&g_inputHostLifecycleWorkInFlight,&g_ymccSlotHandoffPlanActive,&g_inputHostRecoveryPending}) {
        reset(); initializeStartupInputGate(); alive=g_inputHostHello=g_inputHostPrepared=true; recordStartupInputAttempt(true);
        *busy=true; tick += 90000; observeStartupInputGate();
        check(g_startupInputState == S::Waiting && messages == 0,"no queued/inflight/handoff/recovery timeout bypass");
        *busy=false; observeStartupInputGate();
        check(g_startupInputState == S::Ready && messages == 1,"success only after real lifecycle queues drain");
    }
    reset(); initializeStartupInputGate(); recordStartupInputAttempt(false); g_inputHostLifecycleWorkRequested=true;
    observeStartupInputGate(); check(g_startupInputState == S::Waiting,"failed attempt waits cleanup queue");
    g_inputHostLifecycleWorkRequested=false; observeStartupInputGate();
    check(g_startupInputState == S::Failed && messages == 1,"failed attempt settles after cleanup");
    reset(); initializeStartupInputGate(); recordStartupInputAttempt(false);
    g_inputHostRecoveryPending=true; g_inputHostRecoveryTerminalLogged=true; observeStartupInputGate();
    check(g_startupInputState == S::Failed,"spent recovery flag cannot keep spinner forever");
    reset(); initializeStartupInputGate(); g_realStickTest.virtualTargetEnabled=false; observeStartupInputGate();
    check(g_startupInputState == S::Skipped,"cancelled virtual intent settles without target");
    reset(); initializeStartupInputGate(); recordStartupInputAttempt(true); tick += 90000;
    observeStartupInputGate(); check(g_startupInputState == S::Failed,"successful start receipt with dead target is not ready");
    reset(); initializeStartupInputGate(); recordStartupInputAttempt(true); g_inputCaptureStop=true; observeStartupInputGate();
    check(g_startupInputState == S::Waiting,"stopping worker cannot signal before its cleanup");
    publishStartupInputState(S::Failed,"worker-stopped");
    check(g_startupInputState == S::Failed,"worker termination explicit failure closes init path");
    }
    std::printf("STARTUP_NATIVE_OBSERVER_PASS checks=%d hardwareOperations=0\n",checks);
}
'''
(out/'startup_native_observer_probe.cpp').write_text(head+'\n'.join(parts)+foot,encoding='utf-8')
print(out/'startup_native_observer_probe.cpp')
