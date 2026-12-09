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
#if __has_include("quick_pause_landing.h")
#include "quick_pause_landing.h"
#endif

using json = nlohmann::json;
using DWORD = unsigned long;
using ULONGLONG = unsigned long long;
#ifndef WINAPI
#define WINAPI
#endif
using Power = ymcc::sleeppower::SharedPowerV1;
struct Window { bool visible{}, iconic{}; } fixtureMainWindow, carrier;
using HWND = Window*;
static const HWND g_hwnd = &fixtureMainWindow;
static HWND g_keyFeedbackPresentedOverlay;
static Power currentPower;
static int audioEdges, silentEdges, minimizes, landings, posts;
static int panelHides;
[[maybe_unused]] static struct PanelPort { void hide() { ++panelHides; } } g_gameOverlayPanel;
static bool hideSucceeds, revokeOnRestore, supersedeOnRestore;
static std::string stopReason;
static json lastHandoff;
static bool IsWindowVisible(HWND h) { return h && h->visible; }
static bool IsIconic(HWND h) { return h && h->iconic; }
static bool IsWindow(HWND h) { return h != nullptr; }
static DWORD GetCurrentProcessId() { return 9; }
static ULONGLONG nativeJsonProcessCreated(const json& value) { return std::stoull(value.get<std::string>()); }
static int __cdecl readPower(Power* power, std::uint32_t) { *power = currentPower; return 1; }
[[maybe_unused]] static bool captureSharedPowerLifecycle(Power& power) { return ymcc::sleeppower::capturePower(readPower, power); }
static bool sharedPowerLifecycleCurrent(const Power& power) { return ymcc::sleeppower::powerCurrent(readPower, power); }

struct Binding { bool originalUiInput{true}, visualProbe{}; Power sharedPower; unsigned power{}; } binding;
static std::atomic<const Binding*> g_gameOverlayReturning;
static struct ReturnPort { void begin(unsigned, ULONGLONG) {} void end(unsigned, ULONGLONG) {} } g_gameOverlayReturn;
static ULONGLONG now;
static ULONGLONG GetTickCount64() { return now; }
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
static constexpr int QUICK_GAME_WINDOW_TIMER_ID = 3;
static int quickTimerStops;
static void KillTimer(HWND, int timer) { if (timer == QUICK_GAME_WINDOW_TIMER_ID) ++quickTimerStops; }
static void SetWindowPos(HWND, int, int, int, int, int, int) {}
static void focusClearSession(bool retainFloatingPresentation = false);
static std::atomic<bool> g_exitRequested, g_quickGamePostDeferred;
static std::mutex g_quickGameHandoffMx;
struct QuickGameHandoff;
static void sgQueueQuickPauseLanding(const QuickGameHandoff&) noexcept;
[[maybe_unused]] static std::function<void()> landingWork;
[[maybe_unused]] static std::function<void()> duringSteam;
[[maybe_unused]] static int processOpens, steamChecks, xboxChecks, foregrounds;
[[maybe_unused]] static bool fullscreenOn, steamAvailable;
[[maybe_unused]] static std::atomic<bool> g_poolCancel;
[[maybe_unused]] static bool poolSubmit(std::function<void()> work) {
    ++landings;
    landingWork = std::move(work);
    return true;
}
[[maybe_unused]] static void traceLogTry(const char*) {}
[[maybe_unused]] static constexpr DWORD PROCESS_QUERY_LIMITED_INFORMATION = 1, SYNCHRONIZE = 2;
[[maybe_unused]] static constexpr bool FALSE = false;
[[maybe_unused]] static bool OpenProcess(DWORD, bool, DWORD pid) { ++processOpens; return pid == 42; }
static Window pausedGame;
[[maybe_unused]] static DWORD GetWindowThreadProcessId(HWND window, DWORD* pid) { *pid = window == &pausedGame ? 42 : 43; return 1; }
[[maybe_unused]] static std::atomic<DWORD> g_manualPausedPid;
[[maybe_unused]] static bool focusPidIsManuallyPaused(DWORD pid) { return pid == g_manualPausedPid; }
using HANDLE = int*;
[[maybe_unused]] static constexpr DWORD WAIT_TIMEOUT = 258;
[[maybe_unused]] static int threadStatus, threadCloses, windowCloses;
[[maybe_unused]] static DWORD WaitForSingleObject(HANDLE thread, DWORD) { return *thread ? WAIT_TIMEOUT : 0; }
[[maybe_unused]] static void CloseHandle(HANDLE) { ++threadCloses; }
[[maybe_unused]] static void CloseWindow(HWND window) { ++windowCloses; window->iconic = true; }
[[maybe_unused]] static int resumeFocusSubmissions;
[[maybe_unused]] static void focusQueueResumedGame(DWORD, ULONGLONG, const Power&, unsigned,
    std::nullopt_t, std::uint64_t, const std::shared_ptr<const std::function<bool()>>&) { ++resumeFocusSubmissions; }
namespace GameProcessControl {
struct Handle { bool value{}; };
[[maybe_unused]] static bool heldIdentity(bool process, ULONGLONG birth) { return process && birth == 123; }
}
namespace ymcc {
namespace bootmode {
struct State { bool activeKnown, active; };
[[maybe_unused]] static State readPlatform() { return {true, fullscreenOn}; }
}
namespace steaminfo {
struct StartupWindowSource {
    template<class Current, class Activate>
    static bool focusForQuickPause(int, int, const Current& current, const Activate& activate) {
        ++steamChecks;
        if (duringSteam) duringSteam();
        return steamAvailable && activate(&carrier, current);
    }
};
}
template<class Ready> bool confirmQuickGameForeground(HWND, const Ready& ready) {
    if (!ready()) return false;
    ++foregrounds;
    return true;
}
}
[[maybe_unused]] static struct SteamObserver {
    int identitySnapshot() const { return 1; }
    int identityReadView() const { return 1; }
} g_steamSettingsObserver;
template<class Current> bool sgFocusXboxPauseLanding(DWORD, const Current& current) {
    ++xboxChecks;
    return ymcc::confirmQuickGameForeground(&carrier, current);
}

#include "production.inc"

#ifndef FIXTURE_STICKY_HANDOFF
static void sgQueueQuickPauseLanding(const QuickGameHandoff&) noexcept { ++landings; }
#endif

static void reset() {
    fixtureMainWindow = {};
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
    audioEdges = silentEdges = minimizes = landings = posts = panelHides = 0;
    landingWork = duringSteam = {};
    processOpens = steamChecks = xboxChecks = foregrounds = 0;
    fullscreenOn = steamAvailable = true;
    g_poolCancel = false;
    now = 1;
    pausedGame = {true, false};
    g_manualPausedPid = 42;
    threadStatus = threadCloses = windowCloses = quickTimerStops = resumeFocusSubmissions = 0;
#ifdef FIXTURE_STICKY_HANDOFF
    g_quickGameMinimizeThread = nullptr;
    g_quickGameWindow = nullptr;
    g_quickGameWindowDeadline = g_quickGameWindowRetryAt = 0;
    g_quickGameWindowPending.reset();
#endif
    hideSucceeds = true;
    revokeOnRestore = supersedeOnRestore = false;
    stopReason.clear();
    lastHandoff = nullptr;
    g_focusSessionSequence = 0;
}

static std::uint64_t revocationEpoch;
[[maybe_unused]] static auto fixtureAdmission() {
    return std::make_shared<const std::function<bool()>>([origin=currentPower, epoch=revocationEpoch] {
        return epoch == revocationEpoch && sharedPowerLifecycleCurrent(origin);
    });
}
static void queueReceipt(const json& result, bool resume) {
    const json args = {{"pid", 42}, {"processCreated", "123"},
        {"_nativeQuickGamePresentation", g_quickGamePresentation.load()},
        {"_nativeManualResumePower", sgManualResumePowerStamp(currentPower)},
        {"pids", json::array({{{"pid", 42}, {"processCreated", "123"}}})}};
#ifdef FIXTURE_STICKY_HANDOFF
    sgQueueQuickGameHandoff(args, result, resume, currentPower, fixtureAdmission());
#else
    sgQueueQuickGameHandoff(args, result, resume);
#endif
}
static bool withReceipt(const json& result, bool resume, const char* status) {
    queueReceipt(result, resume);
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
#ifdef FIXTURE_CLOSE_HIDES_PANEL
        if (panelHides != 1) return false;
#endif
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
#ifdef FIXTURE_STICKY_HANDOFF
        const QuickGameHandoff action{42, 123, 10, currentPower, false, fixtureAdmission()};
#else
        const QuickGameHandoff action{42, 123, 10, currentPower, false};
#endif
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
        fixtureMainWindow.visible = true;
        return withReceipt(resumed, true, "resumed") && minimizes == 1 && fixtureMainWindow.iconic &&
            g_focusSessionSequence == 1 && stopReason.empty() && !audioEdges && !silentEdges;
    });
    test("presentation becomes stale during callback; no pause landing", [&] {
        supersedeOnRestore = true;
        return !withReceipt(paused, false, "minimized") && !carrier.visible && !landings && !minimizes;
    });
#ifdef FIXTURE_STICKY_HANDOFF
    test("same snapshot after sticky revocation cannot dismiss or land", [&] {
        queueReceipt(paused, false);
        if (!g_quickGameHandoff || !posts) return false;
        ++revocationEpoch;
        return !sgHideQuickGameUi(*g_quickGameHandoff, "minimized") && carrier.visible && !panelHides && !landings && !audioEdges;
    });
    const auto queueLanding = [&] { return withReceipt(paused, false, "minimized") && landingWork; };
    test("live pause landing selects Steam without Xbox fallback", [&] {
        if (!queueLanding()) return false;
        landingWork();
        return processOpens == 1 && steamChecks == 1 && !xboxChecks && foregrounds == 1 && lastHandoff.value("result", "") == "steam";
    });
    test("live pause landing falls back to Xbox when Steam is unavailable", [&] {
        if (!queueLanding()) return false;
        steamAvailable = false;
        landingWork();
        return steamChecks == 1 && xboxChecks == 1 && foregrounds == 1 && lastHandoff.value("result", "") == "xbox";
    });
    test("retired queued landing never opens the paused process", [&] {
        if (!queueLanding()) return false;
        ++revocationEpoch;
        landingWork();
        return !processOpens && !steamChecks && !xboxChecks && !foregrounds && !lastHandoff.contains("result");
    });
    test("retirement during Steam lookup suppresses activation and Xbox fallback", [&] {
        if (!queueLanding()) return false;
        duringSteam = [] { ++revocationEpoch; };
        landingWork();
        return processOpens == 1 && steamChecks == 1 && !xboxChecks && !foregrounds && !lastHandoff.contains("result");
    });
    test("expired queued landing cannot open the paused process", [&] {
        if (!queueLanding()) return false;
        now += 2000;
        landingWork();
        return !processOpens && !steamChecks && !xboxChecks && !foregrounds && !lastHandoff.contains("result");
    });
    test("current minimize worker acts only on its paused window", [&] {
        queueReceipt(paused, false);
        if (!g_quickGameHandoff) return false;
        return sgQuickGameMinimizeWorker(new QuickGameMinimizeJob{*g_quickGameHandoff, &pausedGame}) == 0 &&
            windowCloses == 1 && pausedGame.iconic;
    });
    test("retired minimize worker cannot close the window", [&] {
        queueReceipt(paused, false);
        if (!g_quickGameHandoff) return false;
        ++revocationEpoch;
        return sgQuickGameMinimizeWorker(new QuickGameMinimizeJob{*g_quickGameHandoff, &pausedGame}) == 0 &&
            !windowCloses && !pausedGame.iconic;
    });
    const auto armTick = [&](bool resume) {
        queueReceipt(resume ? resumed : paused, resume);
        if (!g_quickGameHandoff) return false;
        g_quickGameWindowPending = *g_quickGameHandoff;
        g_quickGameWindow = &pausedGame;
        g_quickGameWindowDeadline = now + 750;
        g_quickGameWindowRetryAt = now;
        g_quickGameMinimizeThread = &threadStatus;
        return true;
    };
    test("current pause tick waits then dismisses once when its window is iconic", [&] {
        if (!armTick(false)) return false;
        threadStatus = 1;
        sgQuickGameWindowTick();
        if (!g_quickGameWindowPending || g_quickGameWindowRetryAt != now + 20 || quickTimerStops || !carrier.visible) return false;
        pausedGame.iconic = true;
        sgQuickGameWindowTick();
        return !g_quickGameWindowPending && !g_quickGameWindow && !g_quickGameWindowRetryAt &&
            !carrier.visible && landings == 1 && quickTimerStops == 1 && !threadCloses;
    });
    test("retired pause tick clears pending state without dismissal or landing", [&] {
        if (!armTick(false)) return false;
        ++revocationEpoch;
        sgQuickGameWindowTick();
        return !g_quickGameWindowPending && !g_quickGameWindow && !g_quickGameWindowRetryAt &&
            !g_quickGameMinimizeThread && carrier.visible && !landings && !audioEdges && quickTimerStops == 1 && threadCloses == 1;
    });
    test("retired resume tick cannot submit focus after minimize completes", [&] {
        if (!armTick(true)) return false;
        threadStatus = 1;
        sgQuickGameWindowTick();
        if (!g_quickGameWindowPending || resumeFocusSubmissions) return false;
        threadStatus = 0;
        ++revocationEpoch;
        sgQuickGameWindowTick();
        return !g_quickGameWindowPending && !resumeFocusSubmissions && quickTimerStops == 1 && threadCloses == 1;
    });
#endif
    std::cout << (cases - failures) << '/' << cases << " cases passed\n";
    return failures ? 1 : 0;
}
