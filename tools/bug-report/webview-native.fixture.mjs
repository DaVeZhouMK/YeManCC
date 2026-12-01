import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

const output = process.argv[2];
const exerciseReserve = process.argv[3] === '--exercise-reserve';
assert.ok(output && (process.argv.length === 3 || (process.argv.length === 4 && exerciseReserve)),
  'Usage: webview-native.fixture.mjs <output.cpp> [--exercise-reserve]');
const main = await readFile(new URL('../../native/main.cpp', import.meta.url), 'utf8');
const availability = /^static constexpr bool +kBugReportingAvailable = false;[^\r\n]*/m.exec(main)?.[0];
const latch = /^static bool +g_webviewBugReportFailure = false;\r?$/m.exec(main)?.[0];
const ordinaryReload = /^static void beginWebViewRecovery\(const char\* kind, const char\* action, size_t attempt\) \{[\s\S]*?^\}/m.exec(main)?.[0];
const recover = /^static void recoverWebViewProcess\(const WebViewFailureInfo& info\) \{[\s\S]*?^\}/m.exec(main)?.[0];
const context = /^    ipc_on\("window\.renderContext", (\[\]\(const json&\) -> json \{[\s\S]*?^    \})\);/m.exec(main)?.[1];
const minimize = /^    ipc_on\("window\.minimize", (\[\]\(const json& args\) -> json \{[\s\S]*?^    \})\);/m.exec(main)?.[1];
const childContext = /if \(fromChild && cmd == "window\.renderContext"\) \{[\s\S]*?return;\s*\}/.exec(main)?.[0];
assert.ok(availability && latch && recover && context && minimize && childContext && ordinaryReload, 'The Native product functions must be extractable.');
assert.doesNotMatch(ordinaryReload, /g_webviewBugReportFailure/);
assert.match(childContext, /"child-"/);
assert.doesNotMatch(childContext, /bugReportWebViewFailure/);

await writeFile(output, `
#include <Windows.h>
#include <WebView2.h>
#include "json.hpp"
#include <atomic>
#include <cassert>
#include <cstdio>
#include <string>
using json = nlohmann::json;
struct WebViewFailureInfo {
  COREWEBVIEW2_PROCESS_FAILED_KIND kind = COREWEBVIEW2_PROCESS_FAILED_KIND_UNKNOWN_PROCESS_EXITED;
  COREWEBVIEW2_PROCESS_FAILED_REASON reason = COREWEBVIEW2_PROCESS_FAILED_REASON_UNEXPECTED;
  int exitCode = 0;
  unsigned long long generation = 0;
  DWORD browserProcessId = 0;
  bool fromBrowserProcessExited = false;
};
enum class WebViewGpuMode { Default, Legacy };
enum class WebViewDeferredRecovery { Reload, RecreateController };
static std::atomic<bool> g_exitRequested{false};
static std::atomic<unsigned long long> g_webviewGeneration{1};
static unsigned long long g_webviewNavigationId = 1, g_gyroTelemetryDocument = 1;
static bool g_webviewRecoveryInProgress = false, g_webviewReady = true;
static WebViewGpuMode g_webviewGpuMode = WebViewGpuMode::Default;
static struct { void Reset() {} } g_env;
static size_t attempts = 1;
static unsigned budgetCharges = 0, recoveries = 0, degraded = 0;
static json lastDiagnostic;
static const char* webViewProcessKindName(COREWEBVIEW2_PROCESS_FAILED_KIND) { return "fixture"; }
static size_t recordWebViewFailureAttempt(COREWEBVIEW2_PROCESS_FAILED_KIND) { ++budgetCharges; return attempts; }
static void appendWebViewDiagnostic(const json& diagnostic) { lastDiagnostic = diagnostic; }
static void appendNativeLifecycleLog(const char*, const json&) {}
static void persistSoftwareWebViewGpuMode(const char*) {}
static void enterWebViewDegradedState(const char*, size_t, const WebViewFailureInfo&) { ++degraded; }
static void beginWebViewRecovery(const char*, const char*, size_t) { ++recoveries; ++g_webviewGeneration; }
static bool writeWebViewFailureMarker(const WebViewFailureInfo&) { return true; }
static void hideMainForWebViewRebuild() {}
static void closeWebViewControllers() {}
static void failWebViewRecovery(const char*) {}
static void scheduleWebViewRecoveryAction(WebViewDeferredRecovery) {}
static DWORD WINAPI browserProfileIsolationThread(LPVOID) { return 0; }
static HANDLE fixtureCreateThread(LPSECURITY_ATTRIBUTES, SIZE_T, LPTHREAD_START_ROUTINE, LPVOID, DWORD, LPDWORD) { return reinterpret_cast<HANDLE>(1); }
static BOOL fixtureCloseHandle(HANDLE) { return TRUE; }
#define CreateThread fixtureCreateThread
#define CloseHandle fixtureCloseHandle
${exerciseReserve ? availability.replace('= false;', '= true;') : availability}
${latch}
${recover}
static auto renderContext = ${context};
static HWND g_hwnd = reinterpret_cast<HWND>(1);
static struct { bool open = false; bool active() const { return open; } } g_gameOverlay;
static unsigned invalidates = 0, hides = 0, posts = 0, handovers = 0;
static bool acceptHandover = false;
static void taskViewInvalidateHandover() { ++invalidates; }
static int taskViewActionEvidenceBegin(const json&,const char*,bool) { return 1; }
static void taskViewActionEvidenceEnd(const json&,int,const char* outcome,DWORD,bool postKnown=false,bool postAccepted=false) {
  if (std::string(outcome) == "overlay-hide-handled") assert(!postKnown && !postAccepted);
}
static void hideWindowAnimated(HWND h,bool preserve,const char* caller) {
  assert(h==g_hwnd && !preserve && g_gameOverlay.active() && std::string(caller)=="ipc.window.minimize");
  ++hides; g_gameOverlay.open=false;
}
static BOOL taskViewQueueHandover(const json&) { ++handovers; return acceptHandover; }
static BOOL fixturePostMessage(HWND h,UINT m,WPARAM w,LPARAM l) {
  assert(h==g_hwnd && m==WM_SYSCOMMAND && w==SC_MINIMIZE && !l); ++posts; return TRUE;
}
#undef PostMessageW
#define PostMessageW fixturePostMessage
static auto minimizeWindow = ${minimize};
#undef PostMessageW
static bool seen() { return renderContext({}).value("bugReportWebViewFailure", false); }
static void reset() {
  g_exitRequested = false; g_webviewGeneration = 7; g_webviewNavigationId = 10;
  g_webviewRecoveryInProgress = false; g_webviewBugReportFailure = false; attempts = 1;
  budgetCharges = recoveries = degraded = 0; lastDiagnostic = nullptr;
}
int main() {
  reset();
  const auto clean = renderContext({});
  assert(clean.size() == 4 && clean.at("generation") == "7" && clean.at("navigationId") == "10");
  if constexpr (!kBugReportingAvailable) {
    g_webviewBugReportFailure = true;
    assert(!seen());
    reset();
  }
  beginWebViewRecovery("user-reload", "controller-recreate", 1);
  assert(!seen());

  for (auto kind : {COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
       COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
       COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE}) {
    reset(); WebViewFailureInfo event{kind, COREWEBVIEW2_PROCESS_FAILED_REASON_CRASHED, 0, 7};
    recoverWebViewProcess(event);
    ++g_webviewNavigationId;
    const auto replacement = renderContext({});
    assert(replacement.size() == (kBugReportingAvailable ? 5 : 4) && replacement.at("generation") == "8" && replacement.at("navigationId") == "11");
    assert(g_webviewBugReportFailure == kBugReportingAvailable && seen() == kBugReportingAvailable);
  }

  using Info = WebViewFailureInfo;
  const auto renderer = COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED;
  const auto crash = COREWEBVIEW2_PROCESS_FAILED_REASON_CRASHED;
  for (const Info ignored : {Info{renderer, crash, 0, 6}, Info{renderer, crash, 0, 0},
       Info{renderer, COREWEBVIEW2_PROCESS_FAILED_REASON_TERMINATED, 0, 7},
       Info{COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED, crash, 0, 7}}) {
    reset(); recoverWebViewProcess(ignored); assert(!seen());
  }
  reset(); g_exitRequested = true; recoverWebViewProcess(Info{renderer, crash, 0, 7}); assert(!seen());
  reset(); g_webviewRecoveryInProgress = true; recoverWebViewProcess(Info{renderer, crash, 0, 7}); assert(!seen());
  assert(budgetCharges == 0 && recoveries == 0 && lastDiagnostic.at("attemptCounted") == false);
  const auto browser=COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;
  recoverWebViewProcess(Info{browser, crash, 0, 7, 9084, true});
  assert(budgetCharges == 0 && recoveries == 0 && degraded == 0);
  g_webviewRecoveryInProgress=false; attempts=2;
  recoverWebViewProcess(Info{browser, crash, 0, 7});
  recoverWebViewProcess(Info{browser, crash, 0, 7, 9084, true});
  assert(budgetCharges == 1 && recoveries == 1 && degraded == 0 && lastDiagnostic.at("event") == "process-failed-stale-generation");
  reset(); attempts = 3; recoverWebViewProcess(Info{renderer, crash, 0, 7});
  assert(seen() == kBugReportingAvailable && g_webviewGeneration == 7);
  assert(budgetCharges == 1 && degraded == 1);

  const auto args=json::object();
  const json handover={{"diagnosticAction","game-recognition-switch-program"}};
  g_gameOverlay.open=true;
  assert(minimizeWindow(args)==true && !g_gameOverlay.open && hides==1 && invalidates==1 && posts==0);
  assert(minimizeWindow(args)==true && hides==1 && invalidates==1 && posts==1);
  g_gameOverlay.open=true;
  assert(minimizeWindow(handover)==false && g_gameOverlay.open && handovers==1);
  acceptHandover=true;
  assert(minimizeWindow(handover)==true && g_gameOverlay.open && handovers==2 && hides==1 && invalidates==1 && posts==1);
  std::puts(kBugReportingAvailable ? "WEBVIEW_NATIVE_RESERVE_EXERCISE_PASS" : "WEBVIEW_NATIVE_REPORT_DISABLED_PASS");
}
`, 'utf8');
