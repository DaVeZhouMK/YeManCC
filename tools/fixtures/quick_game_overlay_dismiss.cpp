#include <atomic>
#include <functional>
#include <iostream>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string_view>

#include "json.hpp"
#include "presentation_power_scope.h"

using json = nlohmann::json;
using DWORD = unsigned long;
using ULONGLONG = unsigned long long;
using Power = ymcc::sleeppower::SharedPowerV1;
struct Window { bool visible{}, iconic{}; } mainWindow, carrier;
using HWND = Window*;
static const HWND g_hwnd = &mainWindow;
static HWND g_keyFeedbackPresentedOverlay;
static Power currentPower;
static int audioEdges, silentEdges, minimizes, landings, posts;
static bool hideSucceeds, revokeOnRestore, supersedeOnRestore;
static std::string stopReason;
static json lastHandoff;
static bool IsWindowVisible(HWND h) { return h && h->visible; }
static bool IsIconic(HWND h) { return h && h->iconic; }
static bool IsWindow(HWND h) { return h != nullptr; }
static DWORD GetCurrentProcessId() { return 9; }
static ULONGLONG nativeJsonProcessCreated(const json& value) { return std::stoull(value.get<std::string>()); }
static int __cdecl readPower(Power* power, std::uint32_t) { *power = currentPower; return 1; }
static bool captureSharedPowerLifecycle(Power& power) { return ymcc::sleeppower::capturePower(readPower, power); }
static bool sharedPowerLifecycleCurrent(const Power& power) { return ymcc::sleeppower::powerCurrent(readPower, power); }

struct Binding { bool originalUiInput{true}, visualProbe{}; Power sharedPower; unsigned power{}; } binding;
static std::atomic<const Binding*> g_gameOverlayReturning;
static struct ReturnPort { void begin(unsigned, ULONGLONG) {} void end(unsigned, ULONGLONG) {} } g_gameOverlayReturn;
static ULONGLONG GetTickCount64() { return 1; }
static bool observation = false;
static struct ViewPort { void ExecuteScript(const wchar_t*, void*) {} } view;
static const auto g_view = &view;
static const std::function<void()> ended = [] {};
static void gameOverlaySurfaceRecord(const char*) {}
static std::atomic<std::uint64_t> g_quickGamePresentation;
static void gameOverlaySurfaceRestore() {
    if (revokeOnRestore) ++currentPower.observedNotificationSequence;
    if (supersedeOnRestore) ++g_quickGamePresentation;
}
static void keyFeedbackPresentation(bool visible, const Power&, bool userEdge) {
    if (visible) throw std::logic_error("unexpected open edge");
    ++(userEdge ? audioEdges : silentEdges);
}
static void surfaceClose(HWND, const Binding*, const char*);
static struct CarrierPort {
    bool published{};
    bool active() const { return published; }
    const Binding* snapshot() const { return published ? &binding : nullptr; }
    void end(const char* reason) {
        if (!published) return;
        stopReason = reason;
        if (hideSucceeds) carrier.visible = false;
        surfaceClose(&carrier, &binding, reason);
        published = false;
    }
} g_gameOverlay;

static constexpr int WM_SYSCOMMAND = 0x112, SC_MINIMIZE = 0xf020, WM_SG_RESUME_GAME_FOCUS = 0x8001;
static void SendMessageW(HWND window, int message, int command, int) {
    if (window == g_hwnd && message == WM_SYSCOMMAND && command == SC_MINIMIZE) {
        ++minimizes;
        window->iconic = true;
    }
}
static bool PostMessageW(HWND, int, int, int) { ++posts; return true; }
static void appendNativeLifecycleLog(const char*, const json& value) { lastHandoff = value; }
static bool gameOverlayInputEligible() { return true; }
static unsigned g_focusSessionSequence;
static struct Focus { bool lightNoGame{}, strictReturnOnly{}, ownedTopmost{}; } g_focusSession;
static int g_focusSessionPowerPeriod, g_pendingSummonTarget, g_summonFocusRetries, g_bClosePendingSince, g_bCloseReadyAt;
static bool g_deferFirstShow, g_summonAltTried, g_bClosePending;
static std::atomic<int> g_focusLightIsolationTicket, g_summonRegistrationGeneration;
static void taskViewInvalidateHandover() {}
static void focusLightHandoffCancel() {}
static void steamLightGamepadUiChanged() {}
static void focusLosslessReturnCancel() {}
static constexpr int SUMMON_FOCUS_TIMER_ID = 1, RETURN_GAME_FOCUS_TIMER_ID = 2;
static constexpr int HWND_NOTOPMOST = 0, SWP_NOMOVE = 1, SWP_NOSIZE = 2, SWP_NOACTIVATE = 4;
static void KillTimer(HWND, int) {}
static void SetWindowPos(HWND, int, int, int, int, int, int) {}
static void focusClearSession(bool retainFloatingPresentation = false);
static std::atomic<bool> g_exitRequested, g_quickGamePostDeferred;
static std::mutex g_quickGameHandoffMx;
struct QuickGameHandoff;
static void sgQueueQuickPauseLanding(const QuickGameHandoff&) { ++landings; }

#include "production.inc"

static void reset() {
    mainWindow = {};
    carrier = {true, false};
    g_gameOverlay.published = true;
    g_keyFeedbackPresentedOverlay = &carrier;
    currentPower = {};
    currentPower.generation = currentPower.suspendSerial = currentPower.publicationRevision = 1;
    currentPower.flags = ymcc::sleeppower::kKnown | ymcc::sleeppower::kHardwareAllowed;
    binding.sharedPower = currentPower;
    g_quickGamePresentation = 10;
    g_exitRequested = false;
    g_quickGameHandoff.reset();
    audioEdges = silentEdges = minimizes = landings = posts = 0;
    hideSucceeds = true;
    revokeOnRestore = supersedeOnRestore = false;
    stopReason.clear();
    lastHandoff = nullptr;
    g_focusSessionSequence = 0;
}

static bool withReceipt(const json& result, bool resume, const char* status) {
    const json args = {{"pid", 42}, {"processCreated", "123"},
        {"_nativeQuickGamePresentation", g_quickGamePresentation.load()},
        {"_nativeManualResumePower", sgManualResumePowerStamp(currentPower)},
        {"pids", json::array({{{"pid", 42}, {"processCreated", "123"}}})}};
    sgQueueQuickGameHandoff(args, result, resume);
    return g_quickGameHandoff && sgHideQuickGameUi(*g_quickGameHandoff, status);
}

int main() {
    int failures = 0, cases = 0;
    const auto test = [&](const char* name, auto run) {
        reset();
        const bool pass = run();
        std::cout << (pass ? "PASS " : "FAIL ") << name << '\n';
        failures += !pass;
        ++cases;
    };
    const json paused = {{"paused", true}};
    const json resumed = {{"resumedPids", {42}}};
    const auto dismissed = [] {
        return !carrier.visible && audioEdges == 1 && !silentEdges && g_focusSessionSequence == 1 &&
            stopReason == "quick-game-dismiss" && posts == 1 && !minimizes;
    };
    test("confirmed pause", [&] { return withReceipt(paused, false, "minimized") && dismissed() && landings == 1; });
    test("confirmed pause with unconfirmed game-window minimize", [&] {
        return withReceipt(paused, false, "minimize-unconfirmed") && dismissed() && landings == 1;
    });
    test("confirmed resume", [&] {
        return withReceipt(resumed, true, "resumed") && dismissed() && !landings &&
            sgHideQuickGameUi(*g_quickGameHandoff, "resumed") && audioEdges == 1;
    });
    test("partial receipt without root pause", [&] {
        return !withReceipt({{"paused", false}, {"okCount", 1}, {"failCount", 1}}, false, "minimized") &&
            !posts && carrier.visible && !audioEdges;
    });
    test("synthetic root-confirmed pause with auxiliary failure metadata", [&] {
        return withReceipt({{"paused", true}, {"failedPids", {43}}}, false, "minimized") && dismissed();
    });
    test("partial or pending resume", [&] {
        for (const auto* key : {"recoveryPending", "failedPids", "confirmationPendingPids"}) {
            auto result = resumed;
            result[key] = std::string_view(key) == "recoveryPending" ? json(true) : json::array({43});
            if (withReceipt(result, true, "resumed") || posts || !carrier.visible || audioEdges) return false;
        }
        return true;
    });
    test("generic and retained focus clear", [] {
        focusClearSession(true);
        if (!carrier.visible || g_focusSessionSequence != 1) return false;
        focusClearSession();
        return !carrier.visible && stopReason == "focus-session-cleared" && !audioEdges && silentEdges == 1;
    });
    test("exact reason, no prefix or suffix alias", [] {
        gameOverlayStop("quick-game-dismiss-extra");
        return !carrier.visible && !audioEdges && silentEdges == 1;
    });
    test("existing original-close action", [] {
        gameOverlayStop("original-close-action");
        return !carrier.visible && audioEdges == 1 && !silentEdges;
    });
    test("stale presentation, power and exit", [] {
        const QuickGameHandoff action{42, 123, 10, currentPower, false};
        ++g_quickGamePresentation;
        if (sgHideQuickGameUi(action, "minimized")) return false;
        --g_quickGamePresentation;
        ++currentPower.observedNotificationSequence;
        if (sgHideQuickGameUi(action, "minimized")) return false;
        --currentPower.observedNotificationSequence;
        g_exitRequested = true;
        return !sgHideQuickGameUi(action, "minimized") && carrier.visible && !audioEdges && !g_focusSessionSequence;
    });
    test("power episode mismatch", [&] {
        ++currentPower.generation;
        return withReceipt(resumed, true, "resumed") && !audioEdges && silentEdges == 1;
    });
    test("power revoked during restore", [&] {
        revokeOnRestore = true;
        return !withReceipt(resumed, true, "resumed") && !carrier.visible && !audioEdges && silentEdges == 1;
    });
    test("unpublished audio presentation", [&] {
        g_keyFeedbackPresentedOverlay = nullptr;
        return withReceipt(resumed, true, "resumed") && !carrier.visible && !audioEdges && !silentEdges;
    });
    test("carrier HWND still reported visible", [&] {
        hideSucceeds = false;
        // The sound gate looks at physical visibility, not the handoff return value.
        return withReceipt(resumed, true, "resumed") && carrier.visible && !audioEdges && !silentEdges;
    });
    test("ordinary WM_SYSCOMMAND fallback, no overlay edge", [&] {
        g_gameOverlay.published = carrier.visible = false;
        mainWindow.visible = true;
        return withReceipt(resumed, true, "resumed") && minimizes == 1 && mainWindow.iconic &&
            g_focusSessionSequence == 1 && stopReason.empty() && !audioEdges && !silentEdges;
    });
    test("presentation becomes stale during callback; no pause landing", [&] {
        supersedeOnRestore = true;
        return !withReceipt(paused, false, "minimized") && !carrier.visible && !landings && !minimizes;
    });
    std::cout << (cases - failures) << '/' << cases << " cases passed\n";
    return failures ? 1 : 0;
}
