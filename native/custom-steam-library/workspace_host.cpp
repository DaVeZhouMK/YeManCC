#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define _WIN32_WINNT 0x0A00

#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include "../process_efficiency.h"
#include "../steam_information_client.h"
#include "../steam_offline_mutation_gate.h"
#include "../steam_client_action_channel.h"
#include "../library_key_feedback.h"
#include "../key_feedback_window_scope.h"
#include <commdlg.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <tlhelp32.h>
#include <iphlpapi.h>
#include <netioapi.h>
#include <xinput.h>
#include <wrl.h>
#include <WebView2.h>
#include "../webview_process_efficiency.h"
#include <gdiplus.h>
#include <psapi.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdlib>
#include <ctime>
#include <exception>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iterator>
#include <limits>
#include <memory>
#include <unordered_map>
#include <mutex>
#include <optional>
#include <queue>
#include <sstream>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <unordered_set>
#include <vector>

#include "json.hpp"
#include "custom_steam_library_paths.h"
#include "custom_steam_library_config.h"
#include "custom_steam_library_exclusions.h"
#include "custom_steam_library_inventory.h"
#include "custom_steam_library_identity_cache.h"
#include "custom_steam_library_plan_receipt.h"
#include "custom_steam_library_video_catalog.h"
#include "custom_steam_library_console_video.h"
#include "custom_steam_library_launch_file.h"
#include "custom_steam_library_script_shortcut_index.h"
#include "../shared_game_media_video_request.h"
#include "custom_steam_library_opti_catalog.h"
#include "../opti_catalog_startup.h"
#include "../process_inventory.h"
#include "../steamdeck_mouse_vdf.h"
#include "../shared_game_media.h"
#include "../shared_game_media_shortcut.h"
#include "../power_source_channel.h"
#include "workspace_sleep_power.h"
#include "../shared_game_media_download_worker.h"

#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "dwmapi.lib")
#pragma comment(lib, "gdiplus.lib")
#pragma comment(lib, "comdlg32.lib")
#pragma comment(lib, "iphlpapi.lib")
#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "xinput9_1_0.lib")

using json = nlohmann::json;
using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;
namespace fs = std::filesystem;

static constexpr UINT WM_WORKSPACE_RESULT = WM_APP + 0x41;
static constexpr ULONGLONG kSteamPreflightBudgetMs = 3000;
static constexpr UINT WM_WORKSPACE_DIRECTORY_DIRTY = WM_APP + 0x42;
static constexpr UINT WM_WORKSPACE_NETWORK_RESTORED = WM_APP + 0x43;
static constexpr UINT WM_WORKSPACE_WRITES_DRAINED = WM_APP + 0x46;
static constexpr UINT WM_WORKSPACE_WEB_FOCUS = WM_APP + 0x47;
static constexpr UINT WM_LIBRARY_FOCUS_READY = WM_APP + 0x563;
static constexpr UINT_PTR DIRECTORY_DEBOUNCE_TIMER = 0x51;
static constexpr UINT_PTR GAMEPAD_TIMER = 0x52;
static constexpr UINT_PTR UPDATE_HEALTH_EXIT_TIMER = 0x53;
static constexpr UINT_PTR WORKSPACE_STARTUP_TIMER = 0x54;
static constexpr UINT_PTR WORKSPACE_FOCUS_TIMER = 0x55;
static constexpr UINT WORKSPACE_STARTUP_TIMEOUT_MS = 10000;
static constexpr UINT WM_WORKSPACE_TITLEBAR_ACTION = WM_APP + 0x44;
static constexpr int kWorkspaceTitlebarHeight = 46;
static constexpr UINT_PTR TITLEBAR_ACTION_MINIMIZE = 1;
static constexpr UINT_PTR TITLEBAR_ACTION_MAXIMIZE = 2;
static constexpr UINT_PTR TITLEBAR_ACTION_CLOSE = 3;
// Window properties are the process-independent ownership marker used by
// YeManCC to distinguish a standalone host window from a parent-owned child.
// Keep these names/values in sync with native/main.cpp.
static constexpr wchar_t kInputOwnerProperty[] = L"YeManSteamLibrary.InputOwner";
static constexpr wchar_t kStartupPendingProperty[] = L"YeManSteamLibrary.StartupPending";
static constexpr wchar_t kParentPidProperty[] = L"YeManSteamLibrary.ParentPid";
static constexpr ULONG_PTR kHostInputOwnerMarker = 1;
static constexpr ULONG_PTR kParentInputOwnerMarker = 2;
// Automatic maintenance is temporarily disabled while the workspace UI is
// being simplified.  Explicitly opening the custom library still runs the
// existing scan/first-pass recognition pipeline.
static constexpr bool kAutomaticLibraryMaintenanceEnabled = false;
static constexpr UINT WM_WEBVIEW_PROCESS_FAILED = WM_APP + 0x45;
static constexpr wchar_t kWorkspaceUiHost[] = L"steam-library.localhost";
static constexpr wchar_t kWorkspaceUiHostLegacy[] = L"steam-library.local";
static constexpr wchar_t kWorkspaceDataHost[] = L"steam-library-data.localhost";
static constexpr wchar_t kWorkspaceDataHostLegacy[] = L"steam-library-data.local";
static constexpr wchar_t kWorkspaceUiUrl[] = L"https://steam-library.localhost/index.html";
static constexpr int kWebViewMaxNavigationRetries = 2;
static constexpr int kWebViewMaxProcessRecoveries = 3;

static std::atomic<HWND> g_window{nullptr};
static std::mutex g_resultPostMutex;
static std::atomic<bool> g_shuttingDown{false};
static HWND g_titlebar = nullptr;
static HWND g_minimizeButton = nullptr;
static HWND g_maximizeButton = nullptr;
static HWND g_closeButton = nullptr;
static HFONT g_titlebarFont = nullptr;
static HFONT g_titlebarSubtitleFont = nullptr;
static HFONT g_titlebarButtonFont = nullptr;
static ComPtr<ICoreWebView2Controller> g_controller;
static ComPtr<ICoreWebView2> g_webview;
static ComPtr<ICoreWebView2Environment> g_webviewEnvironment;
static std::atomic<UINT64> g_webviewExpectedNavigationId{0};
static std::atomic<uint64_t> g_refreshDocumentEpoch{1};
static std::atomic<uint64_t> g_refreshProtocolEpoch{0};
static std::atomic<uint64_t> g_mediaProgressProtocolEpoch{0};
static std::atomic<uint64_t> g_webviewBindingEpoch{0};
static std::mutex g_replyRoutesMutex;
static uint64_t g_replySequence=0;
struct WorkspaceReplyRoute {uint64_t browserId,document;};
static std::unordered_map<uint64_t,WorkspaceReplyRoute> g_replyRoutes;
struct SteamPreflightDelivery {
    ULONGLONG deadline;
    std::shared_ptr<const ymcc::steaminfo::DeliveryWitness> witness;
};
// Window thread only. Each proof is consumed once by the current document.
static std::map<std::wstring, SteamPreflightDelivery> g_steamPreflightDeliveries;
static std::atomic<bool> g_webviewMainDocumentReady{false};
static std::atomic<int> g_webviewNavigationRetries{0};
static std::atomic<int> g_webviewProcessRecoveries{0};
static std::atomic<bool> g_webviewInitializeBusy{false};
static std::mutex g_hostExitReasonMutex;
static std::string g_hostExitKind = "wm-close";
static std::string g_hostExitDetail;
static fs::path g_labRoot;
static fs::path g_dataRoot;
static fs::path g_worker;
static std::atomic<uint64_t> g_jsonBackupSequence{0};
static std::atomic<bool> g_hostCrashReportInProgress{false};
static std::atomic<unsigned> g_hostDiagnosticSequence{0};
static std::atomic<bool> g_hostExitRecordWritten{false};
// Host-side JSON mutations must not interleave.  Background recognition and
// UI edits use different worker paths, so this lock protects the local
// read/backup/replace section whenever the host writes a JSON document.
static std::mutex g_jsonWriteMutex;
// A background scan/recognition owns this boundary for its read/worker/write
// sequence.  An edit/save command must acquire it before touching library
// state, which closes the small race between checking a task flag and starting
// the actual worker thread.
static std::mutex g_taskBoundaryMutex;
// Steam shortcut operations share the selected target and the real Steam
// file boundary, but they must not hold the local-library transaction lock
// while waiting on Steam or a bounded Worker process.
static std::mutex g_steamOperationMutex;
static std::mutex g_uiErrorMutex;

// Keep the standalone product startup visual identical to YeManCC.  This is
// the same native, transparent GDI+ ring used by the main program; it is not
// a WebView/CSS loader, so it remains visible while WebView2 is still being
// created and the page has not painted its first navigation yet.
static HWND g_splash = nullptr;
static double g_splashAngle = 0.0;
static double g_splashPhase = 0.0;
static LARGE_INTEGER g_splashLastQpc{};
static LARGE_INTEGER g_splashQpcFrequency{};
static constexpr UINT_PTR SPLASH_ANIMATION_TIMER_ID = 1;
static constexpr UINT_PTR SPLASH_FALLBACK_TIMER_ID = 2;
static constexpr UINT SPLASH_TIMER_INTERVAL_MS = 8;
static constexpr UINT SPLASH_FALLBACK_TIMEOUT_MS = 8000;
static constexpr double SPLASH_ROTATION_DEGREES_PER_SECOND = 420.0;
static ULONG_PTR g_splashGdiplusToken = 0;
static HDC g_splashDc = nullptr;
static HBITMAP g_splashBitmap = nullptr;
static void* g_splashBits = nullptr;
static int g_splashSurfaceW = 0;
static int g_splashSurfaceH = 0;

static fs::path workspaceJobsRoot() {
    return custom_steam_library::jobsRoot(g_dataRoot);
}
static std::atomic<bool> g_taskRunning{false};
static std::atomic<bool> g_cancelRequested{false};
static std::mutex g_activeProcessMutex;
static HANDLE g_activeProcess = nullptr;
// Every process started by this host joins this job when Windows permits it.
// Closing the host then closes the job and prevents a stale Worker from a
// crashed instance writing into a new instance's scrape output.
static std::mutex g_workerProcessJobMutex;
static HANDLE g_workerProcessJob = nullptr;
// Network scraping runs outside the UI command lane.
static std::atomic<bool> g_libraryPipelineRunning{false};
static std::atomic<bool> g_scrapeQueueRunning{false};
struct ScrapePower {
    std::function<bool()> current, worker;
    std::string publication;
    bool admitted() const {return current&&worker&&!publication.empty()&&current();}
};
struct SteamPlanPowerRevoked : std::runtime_error {
    SteamPlanPowerRevoked() : std::runtime_error("media-power-superseded") {}
};
static void requireSteamPlanPower(const ScrapePower* power) {
    if (power && !power->admitted()) throw SteamPlanPowerRevoked();
}
static std::mutex g_scrapeQueueStateMutex;
static ScrapePower g_scrapeQueueForceRequested,g_scrapeQueueFollowupRequested; // guarded by queue state mutex
static std::atomic<uint64_t> g_scrapeBatchSequence{0};
static std::atomic<bool> g_manualIdentifyRunning{false};
static std::mutex g_manualSubmissionMutex;
static std::atomic<bool> g_identitySearchRunning{false};
static std::atomic<bool> g_artworkTaskRunning{false};
static std::atomic<bool> g_networkWakeRunning{false};
static std::mutex g_networkWakeMutex;
static ScrapePower g_networkWakePending,g_networkWakeNotification;
static std::atomic<bool> g_networkWakeCancelRequested{false};
static HANDLE g_networkWakeActiveProcess = nullptr;
static std::mutex g_scrapeStateMutex;
static json g_scrapeState = json::object();

static void initializeWorkerProcessJob() noexcept {
    try {
        HANDLE job = CreateJobObjectW(nullptr, nullptr);
        if (!job) return;
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION information{};
        information.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation,
                                     &information, sizeof(information))) {
            CloseHandle(job);
            return;
        }
        std::lock_guard<std::mutex> lock(g_workerProcessJobMutex);
        g_workerProcessJob = job;
    } catch (...) {
        // A host can still run if a policy prevents nested job assignment.
    }
}

static void assignProcessToHostWorkerJob(HANDLE process) noexcept {
    try {
        std::lock_guard<std::mutex> lock(g_workerProcessJobMutex);
        if (g_workerProcessJob) AssignProcessToJobObject(g_workerProcessJob, process);
    } catch (...) {
        // Assignment can be denied when an integrated parent owns a job.
    }
}

static void closeWorkerProcessJob() noexcept {
    HANDLE job = nullptr;
    {
        std::lock_guard<std::mutex> lock(g_workerProcessJobMutex);
        job = g_workerProcessJob;
        g_workerProcessJob = nullptr;
    }
    if (job) CloseHandle(job);
}
// Recognition, candidate search, and artwork requests are independent UI
// jobs.  Keep their cancellation handles and generations per request so a
// slow job for one game cannot reject or overwrite an edit on another game.
struct BackgroundJobControl {
    std::atomic<bool> cancelRequested{false};
    bool keepOnArtworkBack = false;
    HANDLE activeProcess = nullptr;
    std::string key;
    std::string jobId;
    uint64_t generation = 0;
    std::set<std::string> removedExecutableKeys; // Queue-local, released with its owner.
};
using BackgroundJob = std::shared_ptr<BackgroundJobControl>;
static std::mutex g_backgroundJobsMutex;
static std::vector<BackgroundJob> g_manualIdentifyJobs;
static std::vector<BackgroundJob> g_identitySearchJobs;
static std::vector<BackgroundJob> g_artworkJobs;
static std::vector<BackgroundJob> g_libraryPipelineJobs;
static std::vector<BackgroundJob> g_scrapeQueueJobs;
static std::vector<BackgroundJob> g_networkWakeJobs;
static std::unordered_map<std::string, uint64_t> g_manualIdentifyGenerations;
static std::unordered_map<std::string, uint64_t> g_identitySearchGenerations;
static std::unordered_map<std::string, uint64_t> g_artworkGenerations;
static std::unordered_map<std::string, uint64_t> g_libraryPipelineGenerations;
static std::unordered_map<std::string, uint64_t> g_scrapeQueueGenerations;
static std::unordered_map<std::string, uint64_t> g_networkWakeGenerations;
// One game may be reached from several UI paths at once: opening the library,
// pressing manual refresh, and saving an editor AppID.  These paths use
// different BackgroundJob vectors, so the vector-level generations alone do
// not prevent two workers from writing the same manifest.  Keep a small
// per-executable lease table as the final coordination boundary.
struct GameTaskLease {
    std::string key;
    std::string owner;
    uint64_t generation = 0;
};
struct GameTaskLeaseState {
    uint64_t generation = 0;
    std::string owner;
};
static std::mutex g_gameTaskLeaseMutex;
static std::unordered_map<std::string, GameTaskLeaseState> g_gameTaskLeases;
static HANDLE g_networkNotification = nullptr;
static WORD g_previousGamepadButtons = 0;
static int g_gamepadNavigationX = 0;
static int g_gamepadNavigationY = 0;
static ULONGLONG g_gamepadNavigationLastTick = 0;
static WORD g_gamepadShoulderPending = 0;
static ULONGLONG g_gamepadShoulderPendingTick = 0;
static bool g_gamepadShoulderComboHeld = false;
static bool g_gamepadTimerRunning = false;
static bool g_gamepadNeedsNeutral = true;
static ULONGLONG g_gamepadShoulderSuppressUntil = 0;
static std::atomic<bool> g_directoryDirty{false};
// The selected Steam target is UI state, not library state.  It is kept only
// for the lifetime of this isolated workspace process so refresh/scan actions
// continue to plan against the account the user selected.
static json g_steamTarget = json::object();
static std::mutex g_steamTargetMutex;
// Last explicitly observed read target only; never a Steam write target.
// Reuse the existing target mutex and keep it scoped to this data root/selection.
static json g_steamPlanReadTarget = json::object(), g_steamPlanReadSelection = json::object();
static fs::path g_steamPlanReadRoot;

static void setSteamTarget(const json& target) {
    std::lock_guard<std::mutex> lock(g_steamTargetMutex);
    g_steamTarget = target;
}

static json steamTargetSnapshot() {
    std::lock_guard<std::mutex> lock(g_steamTargetMutex);
    return g_steamTarget;
}

// Keep a worker from occupying a detached lane forever when a provider or
// proxy stops completing its request. The worker has its own retry policy;
// this is only the host-side last-resort process bound.
static constexpr DWORD kWorkerDefaultTimeoutMs = 15u * 60u * 1000u;
static constexpr DWORD kWeakNetworkWorkerTimeoutMs = 8u * 60u * 1000u;
static constexpr DWORD kArtworkWorkerTimeoutMs = 3u * 60u * 1000u;
// A library refresh must remain responsive even when Steam's search endpoint
// stops completing requests.  The worker already has its own bounded HTTP
// retry/circuit-breaker policy; these are only host-side process fences for a
// single queue attempt.  Keeping the queue fence below two minutes prevents
// one dead provider from occupying one of the two game lanes for the whole
// batch.
static constexpr DWORD kScrapeIdentityWorkerTimeoutMs = 90u * 1000u;
static constexpr DWORD kScrapeArtworkWorkerTimeoutMs = 120u * 1000u;
static constexpr int kScrapeRetryCount = 3;
static constexpr DWORD kScrapeRetryDelayMs[] = {1000u, 3000u, 5000u};
// The retry budget is shared by the complete identity -> Steam artwork ->
// IGDB fallback chain for one game. Without this outer deadline, four
// identity attempts plus four Steam-artwork attempts plus four IGDB attempts
// can keep one card in "scraping" long after useful work has stopped.
static constexpr DWORD kScrapePerGameBudgetMs = 5u * 60u * 1000u;
// Queue/semaphore waiting is not provider work. Suspend only idle time;
// retries and all worker stages still share the same finite five-minute budget.
struct ScrapeGameTimeBudget {
    using Clock = std::chrono::steady_clock;
    Clock::time_point deadline;
    std::optional<Clock::time_point> idleSince;
    explicit ScrapeGameTimeBudget(Clock::time_point now)
        : deadline(now + std::chrono::milliseconds(kScrapePerGameBudgetMs)) {}
    void suspend(Clock::time_point now) { if (!idleSince) idleSince = now; }
    void resume(Clock::time_point now) {
        if (!idleSince) return;
        if (now > *idleSince) deadline += now - *idleSince;
        idleSince.reset();
    }
    DWORD remaining(Clock::time_point now) const {
        const auto left = std::chrono::duration_cast<std::chrono::milliseconds>(
            deadline - (idleSince ? *idleSince : now)).count();
        return left <= 0 ? 0 : static_cast<DWORD>((std::min)(left, int64_t{kScrapePerGameBudgetMs}));
    }
};
static bool acquireScrapeArtworkSlot(std::mutex& mutex, std::condition_variable& cv,
    int& active, int limit, const std::atomic<bool>& cancelled, const std::atomic<bool>& jobCancelled) {
    std::unique_lock<std::mutex> lock(mutex);
    // Cancellation does not own this stack-local CV. A bounded wait ensures
    // ALL pending lanes leave, even if no active worker remains to notify them.
    while (active >= limit && !cancelled.load() && !jobCancelled.load())
        cv.wait_for(lock, std::chrono::milliseconds(200));
    if (cancelled.load() || jobCancelled.load()) return false;
    ++active;
    return true;
}
static constexpr DWORD kLocalScanWorkerTimeoutMs = 2u * 60u * 1000u;
static constexpr ULONGLONG kGamepadShoulderDecisionMs = 50ULL;
static constexpr ULONGLONG kGamepadNavigationRepeatMs = 220ULL;
static constexpr SHORT kGamepadThumbThreshold = 16000;

static bool backgroundLibraryTaskRunning() {
    return g_libraryPipelineRunning.load() || g_scrapeQueueRunning.load() ||
        g_manualIdentifyRunning.load() || g_identitySearchRunning.load() ||
        g_artworkTaskRunning.load() || g_networkWakeRunning.load();
}

// Input ownership is deliberately explicit.  The independent product owns
// XInput in host mode; hidden YeManCC integration mode accepts only semantic
// actions from the parent and never starts a second XInput poller here.
struct LaunchOptions {
    std::wstring inputOwner = L"host";
    std::wstring integration;
    std::wstring protocol;
    std::wstring launchPowerScope;
    DWORD parentPid = 0;
    std::wstring updateHealthHandshakePath;
    bool updateHealthIsolated = false;
    std::wstring updateHealthHandshakeToken;
    std::wstring updateHealthPackageVersion;
    bool englishUi = false;
    bool japaneseUi = false;
    bool updateHealthOnly = false;
};

static LaunchOptions g_launchOptions;
static bool g_updateHealthOnly = false;
static bool g_updateHealthDataRootWritable = false;
static fs::path g_updateHealthLegacyWritableRoot;

static LaunchOptions parseLaunchOptions() {
    LaunchOptions options;
    int argumentCount = 0;
    LPWSTR* arguments = CommandLineToArgvW(GetCommandLineW(), &argumentCount);
    if (!arguments) return options;
    for (int index = 1; index < argumentCount; ++index) {
        const std::wstring argument(arguments[index]);
        constexpr std::wstring_view inputPrefix = L"--input-owner=";
        constexpr std::wstring_view integrationPrefix = L"--integration=";
        constexpr std::wstring_view protocolPrefix = L"--protocol=";
        constexpr std::wstring_view parentPrefix = L"--parent-pid=";
        constexpr std::wstring_view launchPowerPrefix = L"--workspace-launch-scope=";
        if (argument.rfind(inputPrefix.data(), 0) == 0) {
            options.inputOwner = argument.substr(inputPrefix.size());
        } else if (argument.rfind(integrationPrefix.data(), 0) == 0) {
            options.integration = argument.substr(integrationPrefix.size());
        } else if (argument.rfind(protocolPrefix.data(), 0) == 0) {
            options.protocol = argument.substr(protocolPrefix.size());
        } else if (argument.rfind(launchPowerPrefix.data(), 0) == 0) {
            options.launchPowerScope = argument.substr(launchPowerPrefix.size());
        } else if (argument.rfind(parentPrefix.data(), 0) == 0) {
            try {
                const auto value = argument.substr(parentPrefix.size());
                const auto parsed = std::stoull(value);
                if (parsed <= (std::numeric_limits<DWORD>::max)()) options.parentPid = static_cast<DWORD>(parsed);
            } catch (...) {
                options.parentPid = 0;
            }
        } else if (argument == L"--ui-lang=en") {
            options.englishUi = true;
        } else if (argument == L"--ui-lang=ja") {
            options.japaneseUi = true;
        } else if (argument == L"--update-health-only") {
            options.updateHealthOnly = true;
        } else if (argument == L"--update-health-isolated") {
            options.updateHealthIsolated = true;
        } else if (argument.rfind(L"--update-health-handshake=", 0) == 0) {
            options.updateHealthHandshakePath = argument.substr(26);
        } else if (argument == L"--update-health-handshake" && index + 1 < argumentCount) {
            options.updateHealthHandshakePath = arguments[++index];
        } else if (argument.rfind(L"--update-health-handshake-token=", 0) == 0) {
            options.updateHealthHandshakeToken = argument.substr(32);
        } else if (argument == L"--update-health-handshake-token" && index + 1 < argumentCount) {
            options.updateHealthHandshakeToken = arguments[++index];
        } else if (argument.rfind(L"--update-health-package-version=", 0) == 0) {
            options.updateHealthPackageVersion = argument.substr(32);
        } else if (argument == L"--update-health-package-version" && index + 1 < argumentCount) {
            options.updateHealthPackageVersion = arguments[++index];
        }
    }
    LocalFree(arguments);
    return options;
}

static bool parentInputModeEnabled() {
    return g_launchOptions.inputOwner == L"parent" &&
        g_launchOptions.integration == L"YeManCC" &&
        g_launchOptions.protocol == L"1" &&
        g_launchOptions.parentPid != 0;
}

static ULONG_PTR windowPropertyValue(HWND window, const wchar_t* name) {
    return reinterpret_cast<ULONG_PTR>(GetPropW(window, name));
}

static bool windowUsesParentInput(HWND window) {
    return window && windowPropertyValue(window, kInputOwnerProperty) == kParentInputOwnerMarker;
}

static DWORD windowParentPid(HWND window) {
    return static_cast<DWORD>(windowPropertyValue(window, kParentPidProperty));
}

struct ParentWindowLookup {
    DWORD pid = 0;
    HWND window = nullptr;
};

static BOOL CALLBACK findParentWindowCallback(HWND window, LPARAM parameter) {
    auto* lookup = reinterpret_cast<ParentWindowLookup*>(parameter);
    DWORD pid = 0;
    GetWindowThreadProcessId(window, &pid);
    if (pid != lookup->pid || !IsWindowVisible(window) || GetWindow(window, GW_OWNER) != nullptr) return TRUE;
    lookup->window = window;
    return FALSE;
}

static void restoreParentWindow() {
    if (!parentInputModeEnabled()) return;
    ParentWindowLookup lookup{g_launchOptions.parentPid};
    EnumWindows(findParentWindowCallback, reinterpret_cast<LPARAM>(&lookup));
    if (!lookup.window || !IsWindow(lookup.window)) return;
    ShowWindow(lookup.window, SW_RESTORE);
    SetForegroundWindow(lookup.window);
}

static void focusWorkspaceWindow() {
    if (!g_window || !IsWindow(g_window)) return;
    ShowWindow(g_window, IsIconic(g_window) ? SW_RESTORE : SW_SHOW);
    SetActiveWindow(g_window);
    SetForegroundWindow(g_window);
    // Setting focus on the outer host window is not enough for WebView2:
    // XInput/semantic actions are dispatched by the native timer, but the
    // page still needs the WebView child to become the active keyboard/focus
    // surface. Mouse clicks used to repair this implicitly, which made the
    // first gamepad navigation start from the wrong document focus.
    if (g_controller) {
        const HRESULT moved = g_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        if (FAILED(moved)) SetFocus(g_window);
    } else {
        SetFocus(g_window);
    }
}

static std::wstring toWide(const std::string& value) {
    if (value.empty()) return {};
    const int count = MultiByteToWideChar(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), nullptr, 0);
    std::wstring output(static_cast<size_t>(count), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), output.data(), count);
    return output;
}

static std::string toUtf8(const std::wstring& value) {
    if (value.empty()) return {};
    const int count = WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
    std::string output(static_cast<size_t>(count), '\0');
    WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), output.data(), count, nullptr, nullptr);
    return output;
}

static std::wstring quoteArgument(const std::wstring& value) {
    if (value.empty()) return L"\"\"";
    if (value.find_first_of(L" \t\n\v\"") == std::wstring::npos) return value;
    std::wstring output = L"\"";
    size_t slashes = 0;
    for (wchar_t ch : value) {
        if (ch == L'\\') {
            ++slashes;
        } else if (ch == L'\"') {
            output.append(slashes * 2 + 1, L'\\');
            output.push_back(L'\"');
            slashes = 0;
        } else {
            output.append(slashes, L'\\');
            slashes = 0;
            output.push_back(ch);
        }
    }
    output.append(slashes * 2, L'\\');
    output.push_back(L'\"');
    return output;
}

struct HostIoHandle {
    HANDLE value = INVALID_HANDLE_VALUE;
    ~HostIoHandle() { if (value != INVALID_HANDLE_VALUE) CloseHandle(value); }
};

static bool hostRootOwnsPath(const fs::path& path);
static bool hostDataRootReadyForRead();
static void requireHostDataRootReady();
static void requireHostDataRootWrite(const fs::path& path);

static bool hostRegularFile(const fs::path& path) {
    std::error_code error;
    const auto status = fs::status(custom_steam_library::ioPath(path), error);
    if (error == std::errc::no_such_file_or_directory) return false;
    if (error) throw std::runtime_error("Cannot inspect JSON file: " + toUtf8(path.wstring()));
    if (status.type() == fs::file_type::not_found) return false;
    if (!fs::is_regular_file(status)) throw std::runtime_error("JSON path is not a regular file");
    return true;
}

static bool hostUserConfigPath(const fs::path& path) {
    return !g_dataRoot.empty() && path.parent_path().lexically_normal() ==
        (g_dataRoot / L"config").lexically_normal();
}

static bool hostConfigDocumentValid(const fs::path& path, const json& value) {
    if (!hostUserConfigPath(path)) return true;
    if(path.filename()!=L"library-config.json" && path.filename()!=L"manual-overrides.json")return value.is_object();
    return custom_steam_library::config::structurallyValid(value, custom_steam_library::config::library(path));
}

static std::string readText(const fs::path& path, size_t maximum = 64u << 20, bool requirePlainFile = false) {
    const auto ioPath = custom_steam_library::ioPath(path);
    if (!requirePlainFile && !hostRegularFile(path)) return {};
    HostIoHandle input{CreateFileW(ioPath.c_str(), GENERIC_READ,
        FILE_SHARE_READ | FILE_SHARE_DELETE | (requirePlainFile ? 0 : FILE_SHARE_WRITE), nullptr,
        OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_SEQUENTIAL_SCAN |
            (requirePlainFile ? FILE_FLAG_OPEN_REPARSE_POINT : 0), nullptr)};
    if (input.value == INVALID_HANDLE_VALUE) throw std::runtime_error("Cannot read JSON file");
    if (requirePlainFile) {
        BY_HANDLE_FILE_INFORMATION info{};
        if (GetFileType(input.value) != FILE_TYPE_DISK || !GetFileInformationByHandle(input.value, &info) ||
            info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT))
            throw std::runtime_error("启动文件或备份不是普通文件");
    }
    LARGE_INTEGER length{};
    if (!GetFileSizeEx(input.value, &length) || length.QuadPart < 0 ||
        static_cast<uint64_t>(length.QuadPart) > maximum) throw std::runtime_error("JSON file is too large");
    std::string result(static_cast<size_t>(length.QuadPart), '\0');
    size_t offset = 0;
    while (offset < result.size()) {
        DWORD read = 0;
        const DWORD count = static_cast<DWORD>((std::min)(result.size() - offset, static_cast<size_t>(1u << 20)));
        if (!ReadFile(input.value, result.data() + offset, count, &read, nullptr) || read == 0)
            throw std::runtime_error("Cannot completely read JSON file");
        offset += read;
    }
    LARGE_INTEGER after{};
    if (!GetFileSizeEx(input.value, &after) || after.QuadPart != length.QuadPart)
        throw std::runtime_error("JSON file changed while reading");
    return result;
}

static void writeHostBytes(const fs::path& path, std::string_view bytes) {
    requireHostDataRootWrite(path);
    HostIoHandle output{CreateFileW(custom_steam_library::ioPath(path).c_str(), GENERIC_WRITE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
        CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr)};
    if (output.value == INVALID_HANDLE_VALUE) {
        const auto error = GetLastError();
        throw std::runtime_error("无法写入隔离素材配置（系统错误码：" + std::to_string(error) + "）");
    }
    size_t offset = 0;
    while (offset < bytes.size()) {
        DWORD written = 0;
        const DWORD count = static_cast<DWORD>((std::min)(bytes.size() - offset, static_cast<size_t>(1u << 20)));
        if (!WriteFile(output.value, bytes.data() + offset, count, &written, nullptr) || written == 0)
            throw std::runtime_error("无法完成隔离素材配置写入");
        offset += written;
    }
    if (!FlushFileBuffers(output.value)) throw std::runtime_error("无法刷新隔离素材配置文件");
}

static std::vector<fs::path> jsonRecoveryCandidates(const fs::path& path) {
    std::vector<fs::path> candidates;
    candidates.push_back(path.parent_path() / (path.filename().wstring() + L".bak"));
    if (g_dataRoot.empty()) return candidates;
    const auto relative = path.lexically_relative(g_dataRoot);
    if (relative.empty() || relative.is_absolute()) return candidates;
    for (const auto& part : relative) if (part == L"..") return candidates;
    const auto section = relative.parent_path().filename().wstring();
    const auto backupDirectory = g_dataRoot / L"backups" /
        ((section == L"config" || section == L"state") ? section : L"runtime");
    const auto prefix = toUtf8(path.stem().wstring()) + "-";
    std::error_code error;
    const auto status = fs::status(custom_steam_library::ioPath(backupDirectory), error);
    if (error && error != std::errc::no_such_file_or_directory)
        throw std::runtime_error("Cannot inspect JSON recovery directory");
    if (!error && status.type() != fs::file_type::not_found) {
        if (!fs::is_directory(status)) throw std::runtime_error("JSON recovery path is not a directory");
        for (const auto& entry : fs::directory_iterator(custom_steam_library::ioPath(backupDirectory))) {
            const auto filename = toUtf8(entry.path().filename().wstring());
            if (entry.path().extension() == L".json" && filename.starts_with(prefix) &&
                entry.is_regular_file()) candidates.push_back(entry.path());
        }
    }
    std::sort(candidates.begin() + 1, candidates.end(), [](const fs::path& left, const fs::path& right) {
        return left.filename().wstring() > right.filename().wstring();
    });
    return candidates;
}

// Read-only discovery/cache state never grants external ownership or commits.
// Invalid bytes publish inactive defaults without repairing files during UI reads.
static bool hostDiscoveryStatePath(const fs::path& path) {
    if(g_dataRoot.empty()||path.parent_path().lexically_normal()!=(g_dataRoot/L"state").lexically_normal())return false;
    const auto name=path.filename().wstring();
    return name==L"library-scan.json"||name==L"steam-accounts.json"||name==L"steam-add-plan.json"||name==L"steam-import-plan.json"||
        name==L"library-steam-add-plan.json"||name==L"steam-delete-plan.json"||name==L"last-steam-add-all-accounts.json";
}
static bool hostDiscoveryDocumentValid(const fs::path& path,const json& value) {
    if(!value.is_object())return false;
    if(value.contains("schemaVersion")&&(!value["schemaVersion"].is_number_integer()||value["schemaVersion"]!=1))return false;
    const auto text=[](const json& item){return item.is_string()&&item.get_ref<const std::string&>().find('\0')==std::string::npos;};
    for(const auto* key:{"libraryState","accountId","shortcutsVdf","steamRoot","mode","selectionMode"})if(value.contains(key)&&!text(value[key]))return false;
    const auto name=path.filename().wstring();
    const auto rows=[&](const char* key, bool allowUnconfirmedPrimary = false){
        if(!value.contains(key))return true;
        if(!value[key].is_array())return false;
        for(const auto& row:value[key]){
            if(!row.is_object())return false;
            for(const auto* field:{"primaryExecutable","primaryRole"})
                if(row.contains(field)&&!text(row[field])&&!(allowUnconfirmedPrimary&&row[field].is_null()))return false;
            for(const auto* field:{"gameDirectory","directoryName","status","contentType","accountId","shortcutsVdf","steamRoot"})
                if(row.contains(field)&&!text(row[field]))return false;
            for(const auto* field:{"scanComplete","realSteamTarget","steamNative","committed"})if(row.contains(field)&&!row[field].is_boolean())return false;
        }
        return true;
    };
    // The Worker emits null primary fields when no executable was confirmed.
    if(name==L"library-scan.json"){
        if(!rows("roots"))return false;
        for(const auto* key:{"games","unscannedGames","missingGames"})if(!rows(key,true))return false;
    }
    if(name==L"steam-accounts.json"&&!rows("accounts"))return false;
    if(name==L"steam-add-plan.json"||name==L"library-steam-add-plan.json"){
        if(!value.contains("items")||!value["items"].is_array()||!value.contains("summary")||!value["summary"].is_object()||!rows("items",true))return false;
    }
    return true;
}
static json readHostDiscoveryState(const fs::path& path,const json& fallback) {
    try {
        namespace policy=custom_steam_library::config;
        const auto source=policy::readRuntime(path,64u<<20);
        if(source.unreadable||source.oversized||!source.exists)return fallback;
        std::array<std::set<std::string>,65> keys;
        const auto value=json::parse(source.bytes,[&](int depth,json::parse_event_t event,json& item){
            if(depth<0||depth>64)throw std::runtime_error("Discovery state exceeds its nesting limit");
            if(event==json::parse_event_t::object_start)keys[depth].clear();
            if(event==json::parse_event_t::key&&(depth==0||!keys[depth-1].insert(item.get<std::string>()).second))throw std::runtime_error("Duplicate discovery state key");
            return true;
        });
        return hostDiscoveryDocumentValid(path,value)?value:fallback;
    }catch(...){return fallback;}
}

static json readJson(const fs::path& path, json fallback) {
    if(hostRootOwnsPath(path)&&!hostDataRootReadyForRead())return hostUserConfigPath(path)&&(path.filename()==L"library-config.json"||path.filename()==L"manual-overrides.json")?custom_steam_library::config::defaults(path.filename()==L"library-config.json"):fallback;
    if(hostDiscoveryStatePath(path))return readHostDiscoveryState(path,fallback);
    if (hostUserConfigPath(path) && (path.filename()==L"library-config.json" || path.filename()==L"manual-overrides.json")) {
        namespace policy=custom_steam_library::config;
        // Never restore a backup over a newer incompatible object. Reads only
        // publish defaults; edits must still pass the fresh on-disk schema gate.
        auto source=policy::readRuntime(path);
        const auto isLibrary=policy::library(path);
        if(source.unreadable)return policy::remember(path,std::move(source),policy::defaults(isLibrary));
        if(source.document && policy::incompatible(*source.document))
            return policy::remember(path,std::move(source),policy::defaults(isLibrary));
        if(source.document && policy::structurallyValid(*source.document,isLibrary)) {
            auto view=policy::normalize(*source.document,isLibrary);
            return policy::remember(path,std::move(source),std::move(view));
        }
        std::vector<fs::path> candidates;
        try{candidates=jsonRecoveryCandidates(path);}catch(const std::runtime_error&){/* Preserve inaccessible recovery storage; serve runtime defaults only. */}
        for(const auto& backup:candidates) {
            auto candidate=policy::readRuntime(backup,policy::limit(path));
            if(candidate.unreadable)break;
            if(!candidate.document || !policy::structurallyValid(*candidate.document,isLibrary))continue;
            auto view=source.document?policy::recover(*source.document,*candidate.document,isLibrary):policy::normalize(*candidate.document,isLibrary);
            return policy::remember(path,std::move(source),std::move(view));
        }
        auto view=source.document?policy::normalize(*source.document,isLibrary):policy::defaults(isLibrary);
        return policy::remember(path,std::move(source),std::move(view));
    }

    bool damaged = false;
    const auto userConfig = hostUserConfigPath(path);
    const auto readCandidate = [&](const fs::path& candidate) -> std::optional<json> {
        if (!hostRegularFile(candidate)) return std::nullopt;
        // I/O is outside the parse catch. A locked/unreadable file is not a
        // corrupt file and must not publish old or empty user configuration.
        const auto bytes = readText(candidate);
        try {
            auto value = json::parse(bytes);
            if (!hostConfigDocumentValid(path, value)) { damaged = true; return std::nullopt; }
            return value;
        } catch (const json::parse_error&) {
            damaged = true;
            return std::nullopt;
        }
    };
    if (auto value = readCandidate(path)) return std::move(*value);
    // Do not enumerate recovery storage for a healthy main document.
    for (const auto& backup : jsonRecoveryCandidates(path))
        if (auto value = readCandidate(backup)) return std::move(*value);
    if (userConfig && damaged)
        throw std::runtime_error("自定义游戏库配置及可用备份均损坏；未写入默认值");
    return fallback;
}

// nlohmann::json::value() throws when a present field is null.  Config files
// are user-portable and can be interrupted mid-edit, so every boolean switch
// crossing the UI/worker boundary must treat null or a wrong type as default.
static bool jsonBoolOr(const json& value, const char* key, bool fallback = false) {
    if (!value.is_object()) return fallback;
    const auto it = value.find(key);
    return it != value.end() && it->is_boolean() ? it->get<bool>() : fallback;
}

static std::wstring normalizedPathKey(const fs::path& value) {
    std::error_code error;
    auto normalized = fs::weakly_canonical(value, error);
    if (error) normalized = fs::absolute(value, error);
    if (error) normalized = value;
    auto key = normalized.lexically_normal().wstring();
    std::replace(key.begin(), key.end(), L'/', L'\\');
    if (!key.empty()) CharLowerBuffW(key.data(), static_cast<DWORD>(key.size()));
    while (key.size() > 3 && key.back() == L'\\') key.pop_back();
    return key;
}

static bool samePath(const fs::path& left, const fs::path& right) {
    return normalizedPathKey(left) == normalizedPathKey(right);
}

struct HostDataRootReadiness { bool ready=false; std::string reason="unknown"; };
static std::wstring hostRootLexicalKey(const fs::path& path) {
    auto key=fs::absolute(path).lexically_normal().wstring();std::replace(key.begin(),key.end(),L'/',L'\\');
    if(!key.empty())CharLowerBuffW(key.data(),static_cast<DWORD>(key.size()));while(key.size()>3&&key.back()==L'\\')key.pop_back();return key;
}
static bool hostRootOwnsPath(const fs::path& path) {
    if(g_dataRoot.empty()||path.empty())return false;
    const auto root=hostRootLexicalKey(g_dataRoot),key=hostRootLexicalKey(path);
    return key==root||key.starts_with(root+L"\\");
}
static bool hostRootPathInspectable(const fs::path& path) {
    if(!path.is_absolute())return false;
    for(auto item=path;!item.empty();) {
        const auto attributes=GetFileAttributesW(custom_steam_library::ioPath(item).c_str());
        if(attributes==INVALID_FILE_ATTRIBUTES){const auto error=GetLastError();if(error!=ERROR_FILE_NOT_FOUND&&error!=ERROR_PATH_NOT_FOUND)return false;}
        else if(attributes&FILE_ATTRIBUTE_REPARSE_POINT)return false;
        const auto parent=item.parent_path();if(parent==item)break;item=parent;
    }
    return true;
}
static bool hostRootBoundPath(const json& value,const fs::path& expected) {
    if(!value.is_string())return false;const auto text=value.get<std::string>();
    if(text.empty()||text.size()>131040||text.find('\0')!=std::string::npos)return false;
    const fs::path path(toWide(text));return path.is_absolute()&&hostRootLexicalKey(path)==hostRootLexicalKey(expected);
}
static bool hostRootUnsigned(const json& value){return value.is_number_integer()&&(value.is_number_unsigned()||value.get<int64_t>()>=0);}
static std::optional<json> readHostRootRecord(const fs::path& path,size_t maximum) {
    if(!hostRootPathInspectable(path))throw std::runtime_error("unreadable-or-reparse");
    const auto source=custom_steam_library::config::readBytes(path,maximum);
    if(!source.exists)return std::nullopt;
    if(source.oversized||source.bytes.empty())throw std::runtime_error("empty-or-oversized");
    // Reuse decoding only after every current path/handle/content observation.
    // Permission/schema decisions below this reader are still made each time.
    // Two small documents cover the root record and migration debt per thread;
    // changed bytes, locked files and large documents always take the live path.
    struct ParsedRecord { std::string bytes; json value; };
    static thread_local std::array<ParsedRecord, 2> parsedRecords;
    static thread_local unsigned nextParsedRecord = 0;
    for (const auto& record : parsedRecords)
        if (record.bytes == source.bytes) return record.value;
    std::vector<std::set<std::string>> keys;
    const auto value=json::parse(source.bytes,[&](int depth,json::parse_event_t event,json& item){
        if(depth>64)throw std::runtime_error("record-too-deep");
        if(event==json::parse_event_t::object_start)keys.emplace_back();
        if(event==json::parse_event_t::key&&!keys.back().insert(item.get<std::string>()).second)throw std::runtime_error("duplicate-key");
        if(event==json::parse_event_t::object_end)keys.pop_back();return true;
    });
    if(!value.is_object())throw std::runtime_error("record-root-type");
    if (source.bytes.size() <= 4096) {
        ParsedRecord replacement{source.bytes, value};
        parsedRecords[nextParsedRecord++ % parsedRecords.size()] = std::move(replacement);
    }
    return value;
}
static HostDataRootReadiness hostDataRootReadiness() noexcept {
    try {
        if(g_dataRoot.empty()||!g_dataRoot.is_absolute())return {false,"root-not-selected"};
        const auto root=readHostRootRecord(g_dataRoot/L"data-root.json",1u<<20);
        if(!root)return {false,"missing-root-record"};
        const auto& doc=*root;
        if(!doc.contains("schemaVersion")||!doc["schemaVersion"].is_number_integer()||(doc["schemaVersion"]!=1&&doc["schemaVersion"]!=2))return {false,"root-schema-unknown"};
        if(!doc.contains("dataRoot")||!hostRootBoundPath(doc["dataRoot"],g_dataRoot))return {false,"root-identity-unknown"};
        if(doc.contains("dataLayoutVersion")&&(!doc["dataLayoutVersion"].is_number_integer()||(doc["dataLayoutVersion"]!=1&&doc["dataLayoutVersion"]!=2)))return {false,"root-layout-unknown"};
        for(const auto* field:{"featureName","productName","encoding","dataRootRole"})if(doc.contains(field)&&!doc[field].is_string())return {false,"root-field-type"};
        if((doc.contains("createdAt")&&!hostRootUnsigned(doc["createdAt"]))||(doc.contains("portableReinstallData")&&!doc["portableReinstallData"].is_boolean()))return {false,"root-field-type"};
        const auto migration=readHostRootRecord(g_dataRoot/L"state"/L"data-migration.json",4u<<20);
        if(migration) {
            const auto& debt=*migration;
            if(!debt.contains("schemaVersion")||!debt["schemaVersion"].is_number_integer()||(debt["schemaVersion"]!=1&&debt["schemaVersion"]!=2)||!debt.contains("targetDataRoot")||!hostRootBoundPath(debt["targetDataRoot"],g_dataRoot))return {false,"migration-identity-unknown"};
            if(!debt.contains("sources")||!debt["sources"].is_array()||debt["sources"].size()>64)return {false,"migration-sources-unknown"};
            auto allowed=custom_steam_library::legacyDataRoots(g_labRoot);allowed.push_back(g_labRoot/L"library-config.json");allowed.push_back(g_labRoot/L"manual-overrides.json");std::set<std::wstring> unique;
            for(const auto& item:debt["sources"]) {
                bool known=false;for(const auto& source:allowed)if(hostRootBoundPath(item,source)&&hostRootLexicalKey(source)!=hostRootLexicalKey(g_dataRoot)){known=true;break;}
                if(!known||!unique.insert(hostRootLexicalKey(fs::path(toWide(item.get<std::string>())))).second)return {false,"migration-sources-unknown"};
            }
            if(!debt.contains("strategy")||debt["strategy"]!="copy-missing-files-target-wins")return {false,"migration-strategy-unknown"};
            for(const auto* field:{"filesCopied","filesSkippedBecauseTargetWins","bytesCopied","symlinksSkipped"})
                if((debt["schemaVersion"]==2&&!debt.contains(field))||(debt.contains(field)&&!hostRootUnsigned(debt[field])))return {false,"migration-count-unknown"};
            if(debt.contains("backupDirectory")&&!debt["backupDirectory"].is_null()) {
                const auto& value=debt["backupDirectory"];if(!value.is_string())return {false,"migration-backup-unknown"};
                const auto text=value.get<std::string>();if(text.empty()||text.find('\0')!=std::string::npos)return {false,"migration-backup-unknown"};const fs::path backup(toWide(text));
                if(!backup.is_absolute()||(hostRootLexicalKey(backup)!=hostRootLexicalKey(g_dataRoot/L"backups"/L"migration")&&!hostRootLexicalKey(backup).starts_with(hostRootLexicalKey(g_dataRoot/L"backups"/L"migration")+L"\\")))return {false,"migration-backup-unknown"};
            }
            for(const auto* field:{"startedAt","normalizedAt","legacyCompletedAt"})if(debt.contains(field)&&!hostRootUnsigned(debt[field]))return {false,"migration-time-unknown"};
            if(debt.contains("phase")&&debt["phase"]!="committed")return {false,"migration-pending-or-unknown"};
            if(!debt.contains("completedAt")||!hostRootUnsigned(debt["completedAt"])||debt["completedAt"]==0)return {false,"migration-completion-unknown"};
            if((debt.contains("pathNormalization")&&debt["pathNormalization"]!="legacy-data-root-and-artwork-overrides-rewritten")||(debt["schemaVersion"]==2&&!debt.contains("pathNormalization")))return {false,"migration-normalization-unknown"};
        }
        return {true,"confirmed"};
    } catch(const std::exception&){return {false,"unreadable-or-invalid-record"};}catch(...){return {false,"unknown-record-failure"};}
}
static bool hostDataRootReadyForRead(){return hostDataRootReadiness().ready;}
static void requireHostDataRootReady() {
    const auto state=hostDataRootReadiness();if(!state.ready)throw std::runtime_error("library-data-root-read-only: "+state.reason+"; preserve original/debt, repair trusted record and retry");
}
static void requireHostDataRootWrite(const fs::path& path){if(hostRootOwnsPath(path))requireHostDataRootReady();}
static json hostReadOnlyDataRootSnapshot() {
    const auto state=g_updateHealthOnly ? HostDataRootReadiness{false,"update-health-only"} : hostDataRootReadiness();
    return {{"readOnly",true},{"dataRoot",toUtf8(g_dataRoot.wstring())},{"dataRootReadiness",{{"status","unknown"},{"reason",state.reason},{"retryable",true},{"ownershipConfirmed",false}}},
        {"config",custom_steam_library::config::defaults(true)},{"manualOverrides",custom_steam_library::config::defaults(false)},
        {"library",{{"games",json::array()}}},{"steamAccounts",{{"accounts",json::array()}}},{"steamPlan",{{"items",json::array()},{"ownershipConfirmed",false}}},
        {"gameMedia",{{"entries",json::object()}}},{"mediaDownloads",{{"status","unknown"}}},{"backgroundTaskRunning",false}};
}
static std::optional<json> admitHostDataRootCommand(const std::string& command) {
    // Pure window/dialog/cancellation control remains available; no storage or
    // worker/network entry may pass on an unknown root. New commands fail closed.
    static const std::set<std::string> controls={"closeWorkspace","cancelTask","cancelArtwork","cancelIdentitySearch","activateWorkspace","keyboard","pickArtwork","pickVideo","pickExecutable","pickDirectory","pickLaunchFile"};
    static const std::set<std::string> views={"state","startup","openLibrary","mediaState","mediaDownloadStatus","steamAccounts","steamCommitPreflight","uiError"};
    // The hidden upgrade probe loads the same real page, whose startup/open
    // requests must never begin business work or publish Steam ownership.
    if(g_updateHealthOnly){
        if(!views.contains(command))throw std::runtime_error("library-update-health-read-only");
        auto snapshot=hostReadOnlyDataRootSnapshot();snapshot["healthOnly"]=true;
        snapshot["dataRootReadiness"]["reason"]="update-health-only";
        if(command=="uiError")snapshot["recorded"]=false;
        return snapshot;
    }
    if(controls.contains(command))return std::nullopt;
    if(hostDataRootReadiness().ready)return std::nullopt;
    if(views.contains(command)){auto snapshot=hostReadOnlyDataRootSnapshot();if(command=="uiError")snapshot["recorded"]=false;return snapshot;}
    requireHostDataRootReady();return std::nullopt;
}

static fs::path hostBrowserDataRoot(const fs::path& selectedRoot) {
    if(g_updateHealthOnly)return custom_steam_library::webviewUserDataRoot(selectedRoot);
    if(hostDataRootReadiness().ready)return custom_steam_library::webviewUserDataRoot(selectedRoot);
    static const fs::path scratch=[] {
        wchar_t temporary[32768]{};const auto size=GetTempPathW(32768,temporary);
        GUID id{};wchar_t token[40]{};
        if(!size||size>=32768||FAILED(CoCreateGuid(&id))||!StringFromGUID2(id,token,40))throw std::runtime_error("Cannot allocate read-only browser scratch profile");
        return fs::path(temporary)/L"YeManCC-Library-ReadOnly-Browser"/token;
    }();
    return scratch;
}

static std::string backgroundExecutableKey(const std::string& executable) {
    return toUtf8(normalizedPathKey(fs::path(toWide(executable))));
}

static std::string consoleDownloadJobKey(const std::string& executableKey) {
    return "console-download|" + executableKey;
}

static GameTaskLease reserveManualGameTask(const std::string& executable) {
    const auto key = backgroundExecutableKey(executable);
    std::lock_guard<std::mutex> lock(g_gameTaskLeaseMutex);
    auto& state = g_gameTaskLeases[key];
    state.generation += 1;
    state.owner = "manual-identify";
    return {key, state.owner, state.generation};
}

static std::optional<GameTaskLease> tryAcquireScrapeGameTask(
    const std::string& executable, const std::string& stage) {
    const auto key = backgroundExecutableKey(executable);
    std::lock_guard<std::mutex> lock(g_gameTaskLeaseMutex);
    auto& state = g_gameTaskLeases[key];
    if (!state.owner.empty()) return std::nullopt;
    state.generation += 1;
    state.owner = "scrape-" + stage;
    return GameTaskLease{key, state.owner, state.generation};
}

static bool gameTaskLeaseIsCurrent(const GameTaskLease& lease) {
    if (lease.key.empty() || lease.generation == 0) return false;
    std::lock_guard<std::mutex> lock(g_gameTaskLeaseMutex);
    const auto it = g_gameTaskLeases.find(lease.key);
    return it != g_gameTaskLeases.end() && it->second.generation == lease.generation &&
        it->second.owner == lease.owner;
}

static void releaseGameTask(const GameTaskLease& lease) {
    if (lease.key.empty() || lease.generation == 0) return;
    std::lock_guard<std::mutex> lock(g_gameTaskLeaseMutex);
    const auto it = g_gameTaskLeases.find(lease.key);
    if (it == g_gameTaskLeases.end() || it->second.generation != lease.generation ||
        it->second.owner != lease.owner) return;
    it->second.owner.clear();
}

static void refreshBackgroundJobFlagsLocked() {
    g_manualIdentifyRunning = !g_manualIdentifyJobs.empty();
    g_identitySearchRunning = !g_identitySearchJobs.empty();
    g_artworkTaskRunning = !g_artworkJobs.empty();
}

static bool jobIsCurrent(
    const std::unordered_map<std::string, uint64_t>& generations,
    const BackgroundJob& job) {
    if (!job || job->cancelRequested.load()) return false;
    std::lock_guard<std::mutex> lock(g_backgroundJobsMutex);
    const auto it = generations.find(job->key);
    return it != generations.end() && it->second == job->generation;
}

static bool scrapeExecutableRemoved(const BackgroundJob& owner, const std::string& key) {
    if (!owner) return false;
    std::lock_guard<std::mutex> lock(g_backgroundJobsMutex);
    return owner->removedExecutableKeys.count(key) != 0;
}

static bool cancelBackgroundJobs(
    std::vector<BackgroundJob>& jobs,
    const std::string& key = {}, bool artworkBack = false) {
    std::vector<BackgroundJob> targets;
    {
        std::lock_guard<std::mutex> lock(g_backgroundJobsMutex);
        for (const auto& job : jobs) {
            if (job && (!artworkBack || !job->keepOnArtworkBack) && (key.empty() || job->key == key)) {
                job->cancelRequested = true;
                targets.push_back(job);
            }
        }
    }
    bool requested = !targets.empty();
    // Do not hold g_backgroundJobsMutex while taking g_activeProcessMutex:
    // runProcess takes the latter before a worker leaves, and reversing the
    // order here would make cancellation able to deadlock shutdown.
    std::lock_guard<std::mutex> processLock(g_activeProcessMutex);
    for (const auto& job : targets) {
        if (job && job->activeProcess) {
            TerminateProcess(job->activeProcess, ERROR_CANCELLED);
            requested = true;
        }
    }
    return requested;
}

static BackgroundJob beginBackgroundJob(
    const char* kind,
    std::vector<BackgroundJob>& jobs,
    std::unordered_map<std::string, uint64_t>& generations,
    const std::string& key, bool keepOnArtworkBack = false) {
    // Repeating the same action for one game replaces the older request. A
    // different game receives its own control and continues independently.
    cancelBackgroundJobs(jobs, key);
    auto job = std::make_shared<BackgroundJobControl>();
    job->key = key;
    job->keepOnArtworkBack = keepOnArtworkBack;
    {
        std::lock_guard<std::mutex> lock(g_backgroundJobsMutex);
        job->generation = ++generations[key];
        job->jobId = std::string(kind) + ":" + key + ":" + std::to_string(job->generation);
        jobs.push_back(job);
        refreshBackgroundJobFlagsLocked();
    }
    return job;
}

static void finishBackgroundJob(
    std::vector<BackgroundJob>& jobs,
    const BackgroundJob& job) {
    std::lock_guard<std::mutex> lock(g_backgroundJobsMutex);
    jobs.erase(std::remove_if(jobs.begin(), jobs.end(), [&](const auto& item) {
        return item == job;
    }), jobs.end());
    refreshBackgroundJobFlagsLocked();
}

static bool cancelAllBackgroundJobs() {
    bool requested = false;
    requested = cancelBackgroundJobs(g_manualIdentifyJobs) || requested;
    requested = cancelBackgroundJobs(g_identitySearchJobs) || requested;
    requested = cancelBackgroundJobs(g_artworkJobs) || requested;
    requested = cancelBackgroundJobs(g_libraryPipelineJobs) || requested;
    requested = cancelBackgroundJobs(g_scrapeQueueJobs) || requested;
    requested = cancelBackgroundJobs(g_networkWakeJobs) || requested;
    return requested;
}

static std::string mappedDataUrl(const fs::path& path) {
    if (path.empty() || !fs::is_regular_file(path)) return {};
    std::error_code error;
    auto relative = fs::relative(path, g_dataRoot, error);
    if (error || relative.empty()) return {};
    for (const auto& part : relative) {
        if (part == L"..") return {};
    }
    auto value = toUtf8(relative.generic_wstring());
    std::ostringstream encoded;
    encoded << "https://steam-library-data.localhost/";
    static constexpr char hex[] = "0123456789ABCDEF";
    for (const unsigned char ch : value) {
        if (std::isalnum(ch) || ch == '-' || ch == '_' || ch == '.' || ch == '~' || ch == '/') {
            encoded << static_cast<char>(ch);
        } else {
            encoded << '%' << hex[ch >> 4] << hex[ch & 15];
        }
    }
    return encoded.str();
}

static std::string jsonStringOr(const json& value, const char* key, const std::string& fallback = {});
static json refreshArtworkForAllSteamAccounts(const json& requestedTarget, bool* allAccountsConfirmed = nullptr,
    const ScrapePower* power = nullptr);

[[noreturn]] static void throwUnknownSteamPresence() {
    // Diagnose an orphaned workspace only after the public Steam read fails.
    // Parent liveness is never used to authorize a Steam operation.
    if (parentInputModeEnabled()) {
        const HANDLE parent = OpenProcess(SYNCHRONIZE, FALSE, g_launchOptions.parentPid);
        const bool absent = !parent && GetLastError() == ERROR_INVALID_PARAMETER;
        const bool exited = parent && WaitForSingleObject(parent, 0) == WAIT_OBJECT_0;
        if (parent) CloseHandle(parent);
        if (absent || exited)
            throw std::runtime_error("[steam-process-unknown] 此游戏库窗口所属的 YMCC 已退出，未写入 Steam。请关闭此窗口，再从当前 YMCC 打开自定义游戏库后重试。");
    }
    throw std::runtime_error("[steam-process-unknown] 无法从 YMCC Steam 层确认运行状态，未授权写入 Steam 文件或确认关闭成功");
}

static bool hostSteamRunning(std::wstring* firstPath = nullptr) {
    // Fresh facts are produced only by the YMCC Steam owner. Unknown is
    // never proof that offline Steam writes or shutdown have succeeded.
    const auto facts = ymcc::steaminfo::read(ymcc::steaminfo::Presence);
    if (!facts.available || facts.presence < 0) throwUnknownSteamPresence();
    if (firstPath) *firstPath = toWide(facts.processPath);
    return facts.presence == 1;
}

static uint64_t steamActionNumber(const json& value,const char* key,bool positive=true) {
    if(!value.is_object()||!value.contains(key)||!value[key].is_string())throw std::runtime_error("Steam 关闭请求缺少原实例身份，请重新检测并确认");
    const auto text=value[key].get<std::string>();uint64_t result=0;
    if(text.empty()||text.size()>20||(text.size()>1&&text.front()=='0'))throw std::runtime_error("Steam 关闭请求身份无效");
    for(const auto c:text){if(c<'0'||c>'9'||result>((std::numeric_limits<uint64_t>::max)()-uint64_t(c-'0'))/10)throw std::runtime_error("Steam 关闭请求身份无效");result=result*10+uint64_t(c-'0');}
    if(positive&&!result)throw std::runtime_error("Steam 关闭请求身份未知，请重新检测并确认");return result;
}
static json steamActionClient(const ymcc::steaminfo::Facts& facts) {
    if(facts.presence!=1||!facts.processPid||!facts.processBirth||!facts.actionPowerGeneration)return nullptr;
    return {{"pid",facts.processPid},{"birth",std::to_string(facts.processBirth)},
        {"powerGeneration",std::to_string(facts.actionPowerGeneration)},
        {"powerSequence",std::to_string(facts.actionPowerSequence)},{"powerSerial",std::to_string(facts.actionPowerSerial)}};
}
static void closeSteamForShortcutCommit(const json& arguments, bool* initialRunning = nullptr,
        std::string* initialPath = nullptr, const std::function<bool()>& powerCurrent = {}) {
    if(powerCurrent&&!powerCurrent())throw std::runtime_error("media-power-superseded");
    // One fresh observation both decides whether shutdown is needed and
    // binds the confirmed client. The action owner still revalidates at dispatch.
    const auto facts = ymcc::steaminfo::read(ymcc::steaminfo::Presence);
    if(!facts.available||facts.presence<0)throwUnknownSteamPresence();
    if(initialRunning)*initialRunning=facts.presence==1;
    if(initialPath)*initialPath=facts.processPath;
    if(facts.presence==0)return;
    const auto expected=arguments.value("steamClient",json{});
    if(!expected.is_object()||expected.size()!=5||!expected.contains("pid")||!expected["pid"].is_number_unsigned()||
        !expected["pid"].get<uint64_t>()||expected["pid"].get<uint64_t>()>MAXDWORD)
        throw std::runtime_error("Steam 关闭请求缺少已确认的实例，请重新检测并确认");
    const auto pid=expected["pid"].get<DWORD>();const auto birth=steamActionNumber(expected,"birth");
    const auto generation=steamActionNumber(expected,"powerGeneration"),sequence=steamActionNumber(expected,"powerSequence",false),serial=steamActionNumber(expected,"powerSerial",false);
    const auto deadline=arguments.value("_nativeSteamDeadlineTick",uint64_t{});
    const auto current=[&]{return !g_shuttingDown.load()&&!g_cancelRequested.load()&&GetTickCount64()<deadline&&(!powerCurrent||powerCurrent());};
    if(!current())throw std::runtime_error("Steam 关闭请求已取消或过期，请重新确认");
    if(facts.processPid!=pid||facts.processBirth!=birth||facts.actionPowerGeneration!=generation||
        facts.actionPowerSequence!=sequence||facts.actionPowerSerial!=serial)
        throw std::runtime_error("Steam 实例或电源状态已变化，请重新检测并确认；未关闭新实例");
    const auto outcome=ymcc::steamaction::shutdown(pid,birth,deadline,generation,sequence,serial,current);
    if(outcome==ymcc::steamaction::Outcome::Busy)
        throw std::runtime_error("Steam 命令通道正忙，本次未提交退出、未自动重发或写入文件，请稍后重新确认");
    if(outcome!=ymcc::steamaction::Outcome::Submitted)
        throw std::runtime_error(outcome==ymcc::steamaction::Outcome::Unknown?
            "Steam 关闭请求结果不确定，未自动重发或写入文件，请检查状态后重新确认":
            "Steam 层拒绝或未能提交温和退出，请检查状态后重新确认；未写入文件");
    // Submission is not an exit receipt. Fresh complete absence remains required.
    const auto until=GetTickCount64()+20000;
    while(!g_shuttingDown.load()&&!g_cancelRequested.load()&&GetTickCount64()<until&&(!powerCurrent||powerCurrent())){
        const auto observed=ymcc::steaminfo::read(ymcc::steaminfo::Presence);
        if(!observed.available||observed.presence<0)throw std::runtime_error("Steam 关闭后的状态未知，未写入文件");
        if(observed.presence==0)return;
        if(observed.processPid!=pid||observed.processBirth!=birth)throw std::runtime_error("Steam 关闭期间启动了新实例，未关闭新实例，也未写入文件");
        Sleep(100);
    }
    throw std::runtime_error("Steam 未在温和退出期限内关闭，或请求已取消；未写入文件，请手动检查 Steam");
}

static int64_t jsonIntegerOr(const json& value, const char* key, int64_t fallback = 0) {
    if (!value.is_object()) return fallback;
    const auto it = value.find(key);
    if (it == value.end()) return fallback;
    if (it->is_number_integer()) return it->get<int64_t>();
    if (it->is_number_unsigned()) {
        const auto raw = it->get<uint64_t>();
        return raw <= static_cast<uint64_t>((std::numeric_limits<int64_t>::max)()) ? static_cast<int64_t>(raw) : fallback;
    }
    return fallback;
}
static std::string jsonStringOr(const json& value, const char* key, const std::string& fallback) {
    if (!value.is_object()) return fallback;
    const auto it = value.find(key);
    return it != value.end() && it->is_string() ? it->get<std::string>() : fallback;
}
static bool workspaceRefreshEvent(const std::string& event) {
    static const std::set<std::string> events = {"library-first-run-scan-complete", "library-first-run-complete", "library-scan-complete", "library-plan-refreshed", "network-plan-refreshed"};
    return events.contains(event);
}
static void retireWorkspaceRefreshProtocol() noexcept {
    g_steamPreflightDeliveries.clear();
    std::lock_guard lock(g_replyRoutesMutex);
    g_refreshProtocolEpoch = 0;
    g_mediaProgressProtocolEpoch = 0;
    ++g_refreshDocumentEpoch;
    g_replyRoutes.clear();
}
// Browser request numbers restart in each document. Native work can outlive
// that document, so its correlation token must never be reused by a new page.
static uint64_t registerWorkspaceReply(uint64_t browserId){
    if(!browserId)return 0;
    std::lock_guard lock(g_replyRoutesMutex);
    if(g_replySequence==UINT64_MAX)throw std::runtime_error("Workspace reply identifiers exhausted");
    const auto token=++g_replySequence;g_replyRoutes.emplace(token,WorkspaceReplyRoute{browserId,g_refreshDocumentEpoch.load()});return token;
}
static std::optional<uint64_t> consumeWorkspaceReply(uint64_t token){
    std::lock_guard lock(g_replyRoutesMutex);const auto found=g_replyRoutes.find(token);
    if(found==g_replyRoutes.end())return std::nullopt;
    const auto route=found->second;g_replyRoutes.erase(found);
    return route.document==g_refreshDocumentEpoch.load()?std::optional<uint64_t>{route.browserId}:std::nullopt;
}
static void acceptWorkspaceRefreshProtocol(const json& arguments) {
    g_refreshProtocolEpoch = jsonIntegerOr(arguments, "advisoryRefreshProtocol", 0) == 1
        ? g_refreshDocumentEpoch.load() : 0;
    g_mediaProgressProtocolEpoch = jsonIntegerOr(arguments, "advisoryMediaProgressProtocol", 0) == 1
        ? g_refreshDocumentEpoch.load() : 0;
}
static bool workspaceRefreshMessageCurrent(const json& message) {
    if (!jsonBoolOr(message, "refreshRequested", false) || jsonStringOr(message, "kind") != "event") return true;
    const auto event = jsonStringOr(message, "event");
    const bool mediaProgress = event == "media-download-progress";
    if (!mediaProgress && !workspaceRefreshEvent(event)) return true;
    const auto epoch = jsonIntegerOr(message, "refreshDocument", 0);
    return jsonIntegerOr(message, mediaProgress ? "mediaProgressProtocol" : "refreshProtocol", 0) == 1 && epoch > 0 &&
        static_cast<uint64_t>(epoch) == g_refreshDocumentEpoch.load() &&
        static_cast<uint64_t>(epoch) == (mediaProgress ? g_mediaProgressProtocolEpoch.load() : g_refreshProtocolEpoch.load());
}

// Workspace state is assembled from manifests produced by several providers
// and from older schema revisions. Those files legitimately contain null for
// optional fields; never let json::value() throw while building a UI snapshot.
static json jsonArrayOr(const json& value, const char* key) {
    if (!value.is_object()) return json::array();
    const auto it = value.find(key);
    return it != value.end() && it->is_array() ? *it : json::array();
}
static json jsonObjectOr(const json& value, const char* key) {
    if (!value.is_object()) return json::object();
    const auto it = value.find(key);
    return it != value.end() && it->is_object() ? *it : json::object();
}
static double jsonNumberOr(const json& value, const char* key, double fallback = 0.0) {
    if (!value.is_object()) return fallback;
    const auto it = value.find(key);
    if (it == value.end() || !it->is_number()) return fallback;
    return it->get<double>();
}

static std::string lowerAscii(std::string value) {
    std::transform(value.begin(), value.end(), value.begin(), [](unsigned char ch) {
        return static_cast<char>(std::tolower(ch));
    });
    return value;
}

static std::string trimHost(std::string value) {
    const auto first = value.find_first_not_of(" \t\r\n");
    if (first == std::string::npos) return {};
    const auto last = value.find_last_not_of(" \t\r\n");
    return value.substr(first, last - first + 1);
}

// Candidate cache filtering must understand Chinese and full-width text too.
// Keep this deliberately small and dependency-free: fold the reversible
// full-width ASCII range, lowercase with the invariant Windows locale, and
// retain only Unicode letters/digits so punctuation differences do not make a
// valid cached result look unrelated.
static std::string identitySearchKey(const std::string& value) {
    std::wstring wide = toWide(value);
    for (auto& ch : wide) {
        if (ch >= 0xFF01 && ch <= 0xFF5E) ch = static_cast<wchar_t>(ch - 0xFEE0);
        else if (ch == 0x3000) ch = L' ';
    }
    const int needed = LCMapStringEx(
        LOCALE_NAME_INVARIANT, LCMAP_LOWERCASE | LCMAP_LINGUISTIC_CASING,
        wide.data(), static_cast<int>(wide.size()), nullptr, 0, nullptr, nullptr, 0);
    if (needed > 0) {
        std::wstring lowered(static_cast<size_t>(needed), L'\0');
        if (LCMapStringEx(
                LOCALE_NAME_INVARIANT, LCMAP_LOWERCASE | LCMAP_LINGUISTIC_CASING,
                wide.data(), static_cast<int>(wide.size()), lowered.data(), needed,
                nullptr, nullptr, 0) > 0) wide = std::move(lowered);
    }
    std::wstring key;
    for (const auto ch : wide) {
        WORD kind = 0;
        if (GetStringTypeW(CT_CTYPE1, &ch, 1, &kind) != 0 &&
            (kind & (C1_ALPHA | C1_DIGIT)) != 0) key.push_back(ch);
    }
    return toUtf8(key);
}

static bool supportedArtworkFile(const fs::path& path) {
    const auto extension = lowerAscii(toUtf8(path.extension().wstring()));
    return extension == ".jpg" || extension == ".jpeg" || extension == ".png" ||
        extension == ".webp" || extension == ".bmp" || extension == ".ico";
}

struct ArtworkDimensions {
    int width = 0;
    int height = 0;
    bool known = false;
};

static ArtworkDimensions inspectArtworkDimensions(const fs::path& path) {
    ArtworkDimensions result;
    std::error_code error;
    if (!fs::is_regular_file(path, error)) return result;
    std::ifstream input(custom_steam_library::ioPath(path), std::ios::binary);
    if (!input) return result;
    input.seekg(0, std::ios::end);
    const auto size = input.tellg();
    if (size <= 0 || static_cast<uint64_t>(size) > (8ull << 20)) return result;
    input.seekg(0, std::ios::beg);
    std::vector<unsigned char> bytes(static_cast<size_t>(size));
    input.read(reinterpret_cast<char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
    if (!input) return result;
    if (bytes.size() >= 24 && bytes[0] == 0x89 && bytes[1] == 'P' && bytes[2] == 'N' && bytes[3] == 'G' &&
        bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A) {
        result.width = (static_cast<int>(bytes[16]) << 24) | (static_cast<int>(bytes[17]) << 16) |
            (static_cast<int>(bytes[18]) << 8) | bytes[19];
        result.height = (static_cast<int>(bytes[20]) << 24) | (static_cast<int>(bytes[21]) << 16) |
            (static_cast<int>(bytes[22]) << 8) | bytes[23];
        result.known = result.width > 0 && result.height > 0;
        return result;
    }
    if (bytes.size() >= 4 && bytes[0] == 0xFF && bytes[1] == 0xD8) {
        size_t pos = 2;
        while (pos + 4 < bytes.size()) {
            while (pos < bytes.size() && bytes[pos] != 0xFF) ++pos;
            while (pos < bytes.size() && bytes[pos] == 0xFF) ++pos;
            if (pos >= bytes.size()) break;
            const unsigned char marker = bytes[pos++];
            if (marker == 0xD8 || marker == 0xD9 || marker == 0x01) continue;
            if (pos + 2 > bytes.size()) break;
            const size_t length = (static_cast<size_t>(bytes[pos]) << 8) | bytes[pos + 1];
            if (length < 2 || pos + length > bytes.size()) break;
            const bool sof = (marker >= 0xC0 && marker <= 0xC3) || (marker >= 0xC5 && marker <= 0xC7) ||
                (marker >= 0xC9 && marker <= 0xCB) || (marker >= 0xCD && marker <= 0xCF);
            if (sof && length >= 7) {
                result.height = (static_cast<int>(bytes[pos + 3]) << 8) | bytes[pos + 4];
                result.width = (static_cast<int>(bytes[pos + 5]) << 8) | bytes[pos + 6];
                result.known = result.width > 0 && result.height > 0;
                return result;
            }
            pos += length;
        }
    }
    return result;
}

static json artworkSizeRule(const std::string& type) {
    if (type == "wallpaper") return {{"minimumWidth", 800}, {"minimumHeight", 250}, {"preferredWidth", 1920}, {"preferredHeight", 620}};
    if (type == "long") return {{"minimumWidth", 300}, {"minimumHeight", 140}, {"preferredWidth", 920}, {"preferredHeight", 430}};
    return {{"minimumWidth", 240}, {"minimumHeight", 360}, {"preferredWidth", 600}, {"preferredHeight", 900}};
}

static std::string safeArtworkSegment(std::string value) {
    for (auto& ch : value) {
        const auto ok = std::isalnum(static_cast<unsigned char>(ch)) || ch == '-' || ch == '_';
        if (!ok) ch = '_';
    }
    if (value.empty()) value = "item";
    return value;
}

static std::string artworkGameKey(const fs::path& executable) {
    const auto normalized = toUtf8(normalizedPathKey(executable));
    uint64_t hash = 1469598103934665603ull;
    for (const unsigned char ch : normalized) {
        hash ^= ch;
        hash *= 1099511628211ull;
    }
    std::ostringstream result;
    result << std::hex << hash;
    return result.str();
}

static int64_t unixTimeMsHost();

static fs::path hostCentralBackupDirectory(const fs::path& path) {
    if (g_dataRoot.empty()) return path.parent_path() / L".backups";
    std::error_code error;
    const auto relative = path.lexically_relative(g_dataRoot);
    if (error || relative.empty() || relative.is_absolute()) return g_dataRoot / L"backups" / L"runtime";
    for (const auto& part : relative) if (part == L"..") return g_dataRoot / L"backups" / L"runtime";
    const auto section = relative.parent_path().filename().wstring();
    return g_dataRoot / L"backups" /
        ((section == L"config" || section == L"state") ? section : L"runtime");
}

static fs::path nextHostBackupPath(const fs::path& directory, const fs::path& target) {
    std::error_code error;
    fs::create_directories(directory, error);
    if (error) throw std::runtime_error("无法创建配置备份目录");
    const auto prefix = target.stem().wstring() + L"-" + std::to_wstring(unixTimeMsHost()) + L"-";
    for (uint64_t attempt = 0; attempt < 1000; ++attempt) {
        const auto sequence = g_jsonBackupSequence.fetch_add(1) + 1;
        const auto candidate = directory / (prefix + std::to_wstring(sequence) + L".json");
        if (!fs::exists(candidate, error)) return candidate;
        error.clear();
    }
    throw std::runtime_error("无法生成配置备份文件名");
}

struct HostStagedFile {
    fs::path path;
    ~HostStagedFile() noexcept { try { std::error_code error; if (!path.empty()) fs::remove(custom_steam_library::ioPath(path), error); } catch (...) {} }
};

static fs::path hostTemporaryPath(const fs::path& target) {
    return target.parent_path() / (target.filename().wstring() + L".tmp-" +
        std::to_wstring(GetCurrentProcessId()) + L"-" +
        std::to_wstring(g_jsonBackupSequence.fetch_add(1) + 1));
}

static bool hostTransientFileError(DWORD error, const fs::path& target) {
    if (error != ERROR_SHARING_VIOLATION && error != ERROR_ACCESS_DENIED &&
        error != ERROR_LOCK_VIOLATION) return false;
    const auto attributes = GetFileAttributesW(custom_steam_library::ioPath(target).c_str());
    return attributes == INVALID_FILE_ATTRIBUTES ||
        !(attributes & (FILE_ATTRIBUTE_READONLY | FILE_ATTRIBUTE_DIRECTORY));
}

static void requireWorkspaceWritePower(const std::function<bool()>& current) {
    if(current&&!current())throw std::runtime_error("media-power-superseded");
}

static void activateHostStagedFile(const fs::path& staged, const fs::path& target,const std::function<bool()>& current={}) {
    DWORD error = ERROR_SUCCESS;
    for (int attempt = 1; attempt <= 20; ++attempt) {
        requireHostDataRootWrite(target);
        requireWorkspaceWritePower(current);
        if (MoveFileExW(custom_steam_library::ioPath(staged).c_str(), custom_steam_library::ioPath(target).c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
            try { ymcc::media::publishInventoryFile(g_dataRoot, target); } catch (...) {} // Notification cannot undo a successful commit.
            return;
        }
        error = GetLastError();
        if (!hostTransientFileError(error, target)) break;
        if (g_shuttingDown.load()) break;
        if (attempt < 20) Sleep(static_cast<DWORD>((std::min)(attempt * 60, 720)));
    }
    throw std::runtime_error("原子文件替换失败：" + toUtf8(target.wstring()) +
        "（系统错误码：" + std::to_string(error) + "）；原文件未主动删除或截断，请检查持续占用、只读属性或目录权限");
}

class HostDataTransaction {
    HANDLE mutex_ = nullptr;
public:
    HostDataTransaction() {
        mutex_ = CreateMutexW(nullptr, FALSE, L"Local\\YeManCustomSteamLibraryDataTransaction");
        if (!mutex_) throw std::runtime_error("无法创建自定义游戏库数据互斥体");
        const auto wait = WaitForSingleObject(mutex_, 30000);
        if (wait != WAIT_OBJECT_0 && wait != WAIT_ABANDONED) {
            CloseHandle(mutex_); mutex_ = nullptr;
            throw std::runtime_error("等待自定义游戏库数据事务超时，未覆盖原文件");
        }
    }
    HostDataTransaction(const HostDataTransaction&) = delete;
    HostDataTransaction& operator=(const HostDataTransaction&) = delete;
    void release() { if (mutex_) { ReleaseMutex(mutex_); CloseHandle(mutex_); mutex_ = nullptr; } }
    ~HostDataTransaction() { release(); }
};

static void copyHostFileAtomic(const fs::path& source, const fs::path& target,const std::function<bool()>& current={}) {
    requireHostDataRootWrite(target);
    requireWorkspaceWritePower(current);
    if (samePath(source, target)) {
        std::error_code sameError;
        if (fs::is_regular_file(custom_steam_library::ioPath(source), sameError) && !sameError) return;
    }
    std::error_code error;
    fs::create_directories(custom_steam_library::ioPath(target.parent_path()), error);
    if (error) throw std::runtime_error("无法创建文件目录：" + toUtf8(target.parent_path().wstring()));
    HostStagedFile staged{hostTemporaryPath(target)};
    for (int attempt = 1; ; ++attempt) {
        if (CopyFileW(custom_steam_library::ioPath(source).c_str(), custom_steam_library::ioPath(staged.path).c_str(), FALSE)) break;
        const auto code = GetLastError();
        if (attempt >= 20 || !hostTransientFileError(code, source)) {
            throw std::runtime_error("无法准备文件副本：" + toUtf8(source.wstring()) +
                "（系统错误码：" + std::to_string(code) + "）；原文件已保留");
        }
        Sleep(static_cast<DWORD>((std::min)(attempt * 60, 720)));
    }
    activateHostStagedFile(staged.path,target,current);
}

static void writeHostBytesAtomic(const fs::path& target, std::string_view bytes) {
    requireHostDataRootWrite(target);
    std::error_code error;
    fs::create_directories(custom_steam_library::ioPath(target.parent_path()), error);
    if (error) throw std::runtime_error("无法创建配置备份目录");
    HostStagedFile staged{hostTemporaryPath(target)};
    writeHostBytes(staged.path, bytes);
    activateHostStagedFile(staged.path, target);
}

static void writeJsonWithLocalBackup(
    const fs::path& path, const json& document, bool writeCentralBackup = true, bool* activated = nullptr,
    const custom_steam_library::config::Read* expected = nullptr,const std::function<bool()>& current={}) {
    if (activated) *activated = false;
    requireHostDataRootWrite(path);
    auto text = document.dump(2) + '\n';
    // Take the cross-process lock first: callers may already own it for RMW.
    // The reverse order deadlocks an RMW caller with a standalone cache writer.
    HostDataTransaction transaction;
    std::lock_guard<std::mutex> lock(g_jsonWriteMutex);
    requireWorkspaceWritePower(current);
    std::error_code error;
    fs::create_directories(custom_steam_library::ioPath(path.parent_path()), error);
    if (error) throw std::runtime_error("无法创建配置目录");
    if (hostUserConfigPath(path) && (path.filename()==L"library-config.json" || path.filename()==L"manual-overrides.json")) {
        namespace policy=custom_steam_library::config;
        auto source=policy::read(path);
        if(expected&&!policy::same(source,*expected))throw std::runtime_error("配置已变化，请刷新后重试。");
        // This caller supplies a normalized edit of the exact active file,
        // not an edit of a potentially recovered UI projection.
        const auto committed=expected?document:policy::prepare(path,source,document);
        text=committed.dump(2)+'\n';
        if(text.size()>policy::limit(path))throw std::runtime_error("Configuration exceeds its read size limit");
        HostStagedFile temporary{hostTemporaryPath(path)};
        writeHostBytes(temporary.path,text);
        requireWorkspaceWritePower(current);
        if(source.exists) {
            bool repaired=false;
            if(source.document) policy::normalize(*source.document,policy::library(path),&repaired);
            if(source.document && source.document->is_object() && !repaired) {
                writeHostBytesAtomic(path.parent_path()/(path.filename().wstring()+L".bak"),source.bytes);
                if(writeCentralBackup) writeHostBytesAtomic(nextHostBackupPath(hostCentralBackupDirectory(path),path),source.bytes);
            } else {
                const auto archive=nextHostBackupPath(g_dataRoot/L"backups"/L"corrupt",path);
                if(source.oversized) policy::archive(path,archive);
                else writeHostBytesAtomic(archive,source.bytes);
            }
        }
        activateHostStagedFile(temporary.path,path,current);
        // Durable activation precedes optional readback/cache bookkeeping.
        if (activated) *activated = true;
        policy::remember(path,policy::read(path),committed);
        return;
    }
    const bool exists = hostRegularFile(path);
    const auto before = exists ? readText(path) : std::string{};
    bool valid = false;
    if (exists) {
        try { const auto parsed = json::parse(before); valid = hostConfigDocumentValid(path, parsed); }
        catch (const json::parse_error&) { }
    }
    HostStagedFile temporary{hostTemporaryPath(path)};
    writeHostBytes(temporary.path, text);
    requireWorkspaceWritePower(current);
    if (exists && valid) {
        const auto adjacent = path.parent_path() / (path.filename().wstring() + L".bak");
        // Back up the bytes we actually validated, not a second, potentially
        // changed read. Both recovery copies are atomic and checked.
        writeHostBytesAtomic(adjacent, before);
        if (writeCentralBackup)
            writeHostBytesAtomic(nextHostBackupPath(hostCentralBackupDirectory(path), path), before);
    } else if (exists) {
        const auto archive = (g_dataRoot.empty() ? path.parent_path() / L".backups" : g_dataRoot / L"backups") / L"corrupt";
        writeHostBytesAtomic(nextHostBackupPath(archive, path), before);
    }
    activateHostStagedFile(temporary.path, path,current);
    if (activated) *activated = true;
}

static void appendUiError(const json& payload) noexcept {
    try {
        std::lock_guard<std::mutex> lock(g_uiErrorMutex);
        const auto path = g_dataRoot / L"state" / L"ui-errors.jsonl";
        if(!hostDataRootReadiness().ready)return;
        std::error_code error;
        fs::create_directories(path.parent_path(), error);
        if (error) return;
        std::ofstream output(custom_steam_library::ioPath(path), std::ios::binary | std::ios::app);
        if (!output) return;
        auto record = payload.is_object() ? payload : json::object();
        record["recordedAt"] = unixTimeMsHost();
        record["processId"] = GetCurrentProcessId();
        output << record.dump() << '\n';
    } catch (...) {
        // Diagnostics must never become a new source of UI failure.
    }
}

static fs::path copyArtworkToIsolation(const fs::path& source, const std::string& gameKey, const std::string& type, const std::string& revision = {},const std::function<bool()>& current={}) {
    requireHostDataRootReady();
    requireWorkspaceWritePower(current);
    std::error_code error;
    if (!fs::is_regular_file(source, error)) throw std::runtime_error("指定图片不存在");
    if (!supportedArtworkFile(source)) throw std::runtime_error("仅支持 JPG、PNG、WEBP、BMP 或 ICO 图片");
    const auto size = fs::file_size(source, error);
    if (error || size == 0 || size > (64ull << 20)) throw std::runtime_error("图片大小必须在 1 字节到 64 MB 之间");
    const auto dimensions = inspectArtworkDimensions(source);
    const auto sizeRule = artworkSizeRule(type);
    if (dimensions.known && (dimensions.width < sizeRule.value("minimumWidth", 0) || dimensions.height < sizeRule.value("minimumHeight", 0))) {
        throw std::runtime_error(type == "wallpaper"
            ? "壁纸尺寸过小，至少需要 800x250；请重新选择更大的图片"
            : type == "long" ? "横版封面尺寸过小，至少需要 300x140；请重新选择更大的图片"
            : "封面尺寸过小，至少需要 240x360；请重新选择更大的图片");
    }
    const auto directory = g_dataRoot / L"artwork" / L"overrides" / toWide(safeArtworkSegment(gameKey));
    fs::create_directories(directory, error);
    if (error) throw std::runtime_error("无法创建隔离素材目录");
    const auto fileName = toWide(type + (revision.empty() ? std::string{} : "-" + safeArtworkSegment(revision)) +
        lowerAscii(toUtf8(source.extension().wstring())));
    const auto destination = directory / fileName;
    copyHostFileAtomic(source,destination,current);
    return destination;
}

static std::string urlEncodeUtf8(const std::string& value) {
    std::ostringstream encoded;
    static constexpr char hex[] = "0123456789ABCDEF";
    for (const unsigned char ch : value) {
        if (std::isalnum(ch) || ch == '-' || ch == '_' || ch == '.' || ch == '~') encoded << static_cast<char>(ch);
        else encoded << '%' << hex[ch >> 4] << hex[ch & 15];
    }
    return encoded.str();
}

static int64_t unixTimeMsHost() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
}

// Keep field diagnostics next to the portable package, rather than inside the
// data root.  This makes a failed scrape on another PC easy to collect without
// also copying its artwork/cache data.
static fs::path scrapeHistoryRoot() {
    return g_labRoot / L"logs" / L"scrape-history";
}

static fs::path hostCrashRoot() {
    return g_labRoot / L"logs" / L"host-crash";
}

static fs::path hostExitRoot() {
    return g_labRoot / L"logs" / L"host-exit";
}

static std::string diagnosticJsonString(std::string_view value) {
    std::string escaped;
    escaped.reserve(value.size() + 8);
    for (const unsigned char character : value) {
        switch (character) {
            case '\\': escaped += "\\\\"; break;
            case '"': escaped += "\\\""; break;
            case '\n': escaped += "\\n"; break;
            case '\r': escaped += "\\r"; break;
            case '\t': escaped += "\\t"; break;
            default:
                if (character < 0x20) {
                    static constexpr char hex[] = "0123456789abcdef";
                    escaped += "\\u00";
                    escaped += hex[character >> 4];
                    escaped += hex[character & 15];
                } else {
                    escaped += static_cast<char>(character);
                }
        }
    }
    return escaped;
}

static void pruneHostDiagnosticRecords(const fs::path& root) noexcept {
    constexpr size_t kRetainedHostCrashRecords = 3;
    try {
        std::error_code error;
        if (!fs::is_directory(root, error)) return;
        std::vector<fs::directory_entry> records;
        for (const auto& entry : fs::directory_iterator(root, error)) {
            if (error) { error.clear(); continue; }
            if (entry.is_regular_file(error) && entry.path().extension() == L".json") records.push_back(entry);
            error.clear();
        }
        std::sort(records.begin(), records.end(), [](const auto& left, const auto& right) {
            std::error_code leftError;
            std::error_code rightError;
            const auto leftTime = left.last_write_time(leftError);
            const auto rightTime = right.last_write_time(rightError);
            if (leftError != rightError) return !leftError;
            if (!leftError && leftTime != rightTime) return leftTime > rightTime;
            return left.path().filename().wstring() > right.path().filename().wstring();
        });
        for (size_t index = kRetainedHostCrashRecords; index < records.size(); ++index) {
            fs::remove(records[index].path(), error);
            error.clear();
        }
    } catch (...) {
        // Crash reporting must not mask the original failure.
    }
}

static void writeHostDiagnosticRecord(
    std::string_view kind, DWORD exceptionCode, std::string_view detail, unsigned sequence) noexcept {
    try {
        if (g_labRoot.empty()) return;
        if(hostRootOwnsPath(g_labRoot)&&!hostDataRootReadiness().ready)return;
        std::error_code error;
        const auto root = hostCrashRoot();
        fs::create_directories(root, error);
        if (error) return;
        const auto at = unixTimeMsHost();
        const auto path = root /
            (L"crash-" + std::to_wstring(at) + L"-" + std::to_wstring(GetCurrentProcessId()) +
             (sequence ? L"-" + std::to_wstring(sequence) : std::wstring{}) + L".json");
        std::ofstream output(custom_steam_library::ioPath(path), std::ios::binary | std::ios::trunc);
        if (!output) return;
        output << "{\n"
            << "  \"schemaVersion\": 1,\n"
            << "  \"kind\": \"" << diagnosticJsonString(kind) << "\",\n"
            << "  \"at\": " << at << ",\n"
            << "  \"processId\": " << GetCurrentProcessId() << ",\n"
            << "  \"threadId\": " << GetCurrentThreadId() << ",\n"
            << "  \"exceptionCode\": " << exceptionCode << ",\n"
            << "  \"detail\": \"" << diagnosticJsonString(detail) << "\"\n"
            << "}\n";
        output.flush();
        if (output.good()) pruneHostDiagnosticRecords(root);
    } catch (...) {
        // An out-of-memory or damaged filesystem failure is not recoverable
        // here, but the original process failure must continue unmodified.
    }
}

static void writeHostCrashRecord(
    std::string_view kind, DWORD exceptionCode = 0, std::string_view detail = {}) noexcept {
    bool expected = false;
    if (!g_hostCrashReportInProgress.compare_exchange_strong(expected, true)) return;
    writeHostDiagnosticRecord(kind, exceptionCode, detail, 0);
}

static void writeHostWarningRecord(
    std::string_view kind, DWORD exceptionCode, std::string_view detail) noexcept {
    if (g_hostCrashReportInProgress.load()) return;
    writeHostDiagnosticRecord(kind, exceptionCode, detail, g_hostDiagnosticSequence.fetch_add(1) + 1);
}

static void writeHostExitRecord(std::string_view fallbackKind = "wm-close") noexcept {
    bool expected = false;
    if (!g_hostExitRecordWritten.compare_exchange_strong(expected, true)) return;
    try {
        if (g_labRoot.empty()) return;
        if(hostRootOwnsPath(g_labRoot)&&!hostDataRootReadiness().ready)return;
        std::string kind(fallbackKind);
        std::string detail;
        {
            std::lock_guard<std::mutex> lock(g_hostExitReasonMutex);
            if (!g_hostExitKind.empty()) kind = g_hostExitKind;
            detail = g_hostExitDetail;
        }
        std::error_code error;
        const auto root = hostExitRoot();
        fs::create_directories(root, error);
        if (error) return;
        const auto path = root /
            (L"exit-" + std::to_wstring(unixTimeMsHost()) + L"-" +
             std::to_wstring(GetCurrentProcessId()) + L".json");
        std::ofstream output(custom_steam_library::ioPath(path), std::ios::binary | std::ios::trunc);
        if (!output) return;
        output << "{\n"
            << "  \"schemaVersion\": 1,\n"
            << "  \"kind\": \"" << diagnosticJsonString(kind) << "\",\n"
            << "  \"detail\": \"" << diagnosticJsonString(detail) << "\",\n"
            << "  \"at\": " << unixTimeMsHost() << ",\n"
            << "  \"processId\": " << GetCurrentProcessId() << ",\n"
            << "  \"scrapeQueueRunning\": " << (g_scrapeQueueRunning.load() ? "true" : "false") << "\n"
            << "}\n";
        output.flush();
        if (output.good()) pruneHostDiagnosticRecords(root);
    } catch (...) {
        // A normal close must remain available even if diagnostics fail.
    }
}

static std::string activeCppExceptionDetail() noexcept {
    try {
        const auto exception = std::current_exception();
        if (!exception) return "no active C++ exception";
        std::rethrow_exception(exception);
    } catch (const std::exception& error) {
        return error.what();
    } catch (...) {
        return "non-standard C++ exception";
    }
}

static void hostTerminateHandler() noexcept {
    writeHostCrashRecord("std-terminate", 0, activeCppExceptionDetail());
    std::abort();
}

static LONG WINAPI hostUnhandledExceptionFilter(EXCEPTION_POINTERS* exceptionPointers) {
    const DWORD code = exceptionPointers && exceptionPointers->ExceptionRecord
        ? exceptionPointers->ExceptionRecord->ExceptionCode : 0;
    writeHostCrashRecord("unhandled-seh", code, "unhandled Windows exception");
    return EXCEPTION_CONTINUE_SEARCH;
}

static std::string retainedDiagnosticOutput(const std::string& output, size_t maxBytes) {
    if (output.size() <= maxBytes) return output;
    const auto omitted = output.size() - maxBytes;
    return "[earlier worker output omitted: " + std::to_string(omitted) + " bytes]\n" +
        output.substr(omitted);
}

static bool writeScrapeHistoryRecord(const fs::path& path, const json& document) noexcept {
    if(hostRootOwnsPath(path)&&!hostDataRootReadiness().ready)return false;
    try {
        std::lock_guard<std::mutex> lock(g_jsonWriteMutex);
        std::error_code error;
        fs::create_directories(path.parent_path(), error);
        if (error) return false;
        const auto temporary = path.parent_path() /
            (path.filename().wstring() + L".tmp-" + std::to_wstring(GetCurrentProcessId()) + L"-" +
             std::to_wstring(g_jsonBackupSequence.fetch_add(1) + 1));
        {
            std::ofstream output(custom_steam_library::ioPath(temporary), std::ios::binary | std::ios::trunc);
            if (!output) return false;
            output << document.dump(2) << '\n';
            output.flush();
            if (!output.good()) return false;
        }
        if (!MoveFileExW(temporary.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
            DeleteFileW(temporary.c_str());
            return false;
        }
        return true;
    } catch (...) {
        return false;
    }
}

static void pruneScrapeHistory() noexcept {
    constexpr size_t kRetainedScrapeHistoryRounds = 3;
    try {
        std::lock_guard<std::mutex> lock(g_jsonWriteMutex);
        std::error_code error;
        const auto root = scrapeHistoryRoot();
        if (!fs::is_directory(root, error)) return;
        std::vector<fs::directory_entry> records;
        for (const auto& entry : fs::directory_iterator(root, error)) {
            if (error) { error.clear(); continue; }
            const auto name = entry.path().filename().wstring();
            if (entry.is_regular_file(error) && entry.path().extension() == L".json" &&
                name.rfind(L"round-", 0) == 0) {
                records.push_back(entry);
            }
            error.clear();
        }
        std::sort(records.begin(), records.end(), [](const auto& left, const auto& right) {
            std::error_code leftError;
            std::error_code rightError;
            const auto leftTime = left.last_write_time(leftError);
            const auto rightTime = right.last_write_time(rightError);
            if (leftError != rightError) return !leftError;
            if (!leftError && leftTime != rightTime) return leftTime > rightTime;
            return left.path().filename().wstring() > right.path().filename().wstring();
        });
        for (size_t index = kRetainedScrapeHistoryRounds; index < records.size(); ++index) {
            fs::remove(records[index].path(), error);
            error.clear();
        }
    } catch (...) {
        // History retention is diagnostic-only and must not affect scraping.
    }
}

static void markInterruptedScrapeHistory() noexcept {
    try {
        std::error_code error;
        const auto root = scrapeHistoryRoot();
        if (!fs::is_directory(root, error)) return;
        for (const auto& entry : fs::directory_iterator(root, error)) {
            if (error) { error.clear(); continue; }
            if (!entry.is_regular_file(error) || entry.path().extension() != L".json") {
                error.clear();
                continue;
            }
            const auto record = readJson(entry.path(), json::object());
            if (!record.is_object() || jsonStringOr(record, "status") != "running") continue;
            auto interrupted = record;
            interrupted["status"] = "interrupted";
            interrupted["finishedAt"] = unixTimeMsHost();
            interrupted["interruptionReason"] = "宿主进程在本轮刮削完成前退出";
            writeScrapeHistoryRecord(entry.path(), interrupted);
        }
    } catch (...) {
        // Retention diagnostics must never interfere with a new scrape.
    }
}

static void markScrapeHistoryFailed(const fs::path& path, std::string_view error) noexcept {
    try {
        if (path.empty()) return;
        auto record = readJson(path, json::object());
        if (!record.is_object()) record = json::object();
        record["status"] = "failed";
        record["finishedAt"] = unixTimeMsHost();
        record["error"] = error;
        record["failureSource"] = "host-scrape-queue-thread";
        writeScrapeHistoryRecord(path, record);
    } catch (...) {
        // The host-crash record remains available if the batch record cannot
        // be updated after a scheduler failure.
    }
}

static json compactFailureRecord(const json& failure) {
    json compact = json::object();
    if (!failure.is_object()) return compact;
    for (const auto* key : {"executable", "gameDirectory", "identificationTarget", "failure", "networkRetry"}) {
        const auto value = failure.find(key);
        if (value != failure.end()) compact[key] = *value;
    }
    const auto arbitration = failure.find("arbitration");
    if (arbitration != failure.end() && arbitration->is_object()) {
        json summary = json::object();
        for (const auto* key : {"decision", "resolverVersion"}) {
            const auto value = arbitration->find(key);
            if (value != arbitration->end()) summary[key] = *value;
        }
        compact["arbitration"] = std::move(summary);
    }
    const auto candidates = failure.find("manualReviewCandidates");
    if (candidates != failure.end() && candidates->is_array()) {
        json shortlist = json::array();
        for (const auto& candidate : *candidates) {
            if (!candidate.is_object() || shortlist.size() >= 3) continue;
            json summary = json::object();
            for (const auto* key : {"name", "steamAppId", "igdbId", "provider", "score"}) {
                const auto value = candidate.find(key);
                if (value != candidate.end()) summary[key] = *value;
            }
            shortlist.push_back(std::move(summary));
        }
        if (!shortlist.empty()) compact["manualReviewCandidates"] = std::move(shortlist);
    }
    return compact;
}

static json scrapeArtifactSummary(const fs::path& outputDirectory, const std::string& executable) {
    json summary = {{"outputDirectory", toUtf8(outputDirectory.wstring())}};
    try {
        std::vector<fs::path> manifestPaths;
        std::error_code error;
        const auto ioRoot = custom_steam_library::ioPath(outputDirectory, true);
        if (fs::is_regular_file(custom_steam_library::ioPath(outputDirectory / L"manifest.json"), error)) {
            manifestPaths.push_back(outputDirectory / L"manifest.json");
        }
        error.clear();
        if (fs::is_directory(ioRoot, error)) {
            for (const auto& entry : fs::recursive_directory_iterator(ioRoot, error)) {
                if (error) { error.clear(); continue; }
                const auto ordinaryPath = outputDirectory / entry.path().lexically_relative(ioRoot);
                if (entry.is_regular_file(error) && entry.path().filename() == L"manifest.json" &&
                    ordinaryPath != outputDirectory / L"manifest.json") {
                    manifestPaths.push_back(ordinaryPath);
                }
                error.clear();
            }
        }
        std::sort(manifestPaths.begin(), manifestPaths.end(), [](const auto& left, const auto& right) {
            std::error_code leftError;
            std::error_code rightError;
            const auto leftTime = fs::last_write_time(custom_steam_library::ioPath(left), leftError);
            const auto rightTime = fs::last_write_time(custom_steam_library::ioPath(right), rightError);
            if (leftError != rightError) return !leftError;
            if (!leftError && leftTime != rightTime) return leftTime > rightTime;
            return left.wstring() > right.wstring();
        });
        fs::path manifestPath;
        json manifest;
        for (const auto& candidate : manifestPaths) {
            const auto document = readJson(candidate, json::object());
            if (!document.is_object()) continue;
            const auto manifestExe = jsonStringOr(document, "exe");
            if (!executable.empty() && !manifestExe.empty() &&
                !samePath(fs::path(toWide(manifestExe)), fs::path(toWide(executable)))) continue;
            manifestPath = candidate;
            manifest = document;
            break;
        }
        if (manifestPath.empty()) {
            const auto failedPath = outputDirectory / L"rounds-failed.json";
            if (fs::is_regular_file(custom_steam_library::ioPath(failedPath), error)) {
                const auto failure = readJson(failedPath, json::object());
                if (failure.is_object()) {
                    summary["failureRecordPath"] = toUtf8(failedPath.wstring());
                    summary["failure"] = compactFailureRecord(failure);
                }
            }
            return summary;
        }
        summary["manifestPath"] = toUtf8(manifestPath.wstring());
        if (!manifest.is_object()) return summary;

        json manifestSummary = json::object();
        for (const auto* key : {"ok", "metadataOnly", "successCount", "required", "failure", "networkRetry"}) {
            const auto value = manifest.find(key);
            if (value != manifest.end()) manifestSummary[key] = *value;
        }
        const auto match = manifest.find("match");
        if (match != manifest.end() && match->is_object()) {
            json matchSummary = json::object();
            for (const auto* key : {"appId", "storefrontAppId", "igdbId", "displayName", "formalName",
                                    "identityStatus", "steamVerificationStatus", "primaryProvider", "score",
                                    "resolverVersion", "source"}) {
                const auto value = match->find(key);
                if (value != match->end()) matchSummary[key] = *value;
            }
            manifestSummary["match"] = std::move(matchSummary);
        }
        const auto policy = manifest.find("networkPolicy");
        if (policy != manifest.end() && policy->is_object()) {
            const auto diagnostics = policy->find("acceleratorDiagnostics");
            if (diagnostics != policy->end()) manifestSummary["acceleratorDiagnostics"] = *diagnostics;
        }
        const auto artwork = manifest.find("artwork");
        if (artwork != manifest.end() && artwork->is_array()) {
            json artworkSummary = json::array();
            for (const auto& item : *artwork) {
                if (!item.is_object()) continue;
                json itemSummary = json::object();
                for (const auto* key : {"type", "ok", "provider", "bytes", "width", "height",
                                        "candidateCount", "lowQualityOnlyCandidate", "networkRetry"}) {
                    const auto value = item.find(key);
                    if (value != item.end()) itemSummary[key] = *value;
                }
                json network = json::array();
                const auto attempts = item.find("attempts");
                if (attempts != item.end() && attempts->is_array()) {
                    size_t candidateCount = 0;
                    for (const auto& attempt : *attempts) {
                        if (!attempt.is_object() || candidateCount++ >= 8) continue;
                        const auto networkAttempts = attempt.find("networkAttempts");
                        if (networkAttempts == attempt.end() || !networkAttempts->is_array()) continue;
                        for (const auto& networkAttempt : *networkAttempts) {
                            if (!networkAttempt.is_object() || network.size() >= 16) continue;
                            json networkSummary = json::object();
                            for (const auto* key : {"provider", "networkRoute", "fallbackMode", "status", "ok",
                                                    "elapsedMs", "error", "winHttpError", "win32Error", "reason"}) {
                                const auto value = networkAttempt.find(key);
                                if (value != networkAttempt.end()) networkSummary[key] = *value;
                            }
                            const auto health = networkAttempt.find("acceleratorHealth");
                            if (health != networkAttempt.end()) networkSummary["acceleratorHealth"] = *health;
                            network.push_back(std::move(networkSummary));
                        }
                    }
                }
                if (!network.empty()) itemSummary["networkAttempts"] = std::move(network);
                artworkSummary.push_back(std::move(itemSummary));
            }
            manifestSummary["artwork"] = std::move(artworkSummary);
        }
        summary["manifest"] = std::move(manifestSummary);
    } catch (...) {
        summary["artifactReadError"] = true;
    }
    return summary;
}

static bool hostIdentityRecordValid(const custom_steam_library::identity_cache::Snapshot& snapshot,const std::string& executable,int64_t time) {
    namespace cache=custom_steam_library::identity_cache;
    try {
        if(snapshot.parsed&&snapshot.value.is_object()) {
            const auto& value=snapshot.value;
            if(value.contains("igdbId")&&cache::integer(value,"igdbId")<0)return false;
            if(value.contains("match")&&value["match"].is_object()) {
                const auto& match=value["match"];
                if(match.contains("igdbId")&&!match["igdbId"].is_null()&&cache::integer(match,"igdbId")<0)return false;
                if(value.contains("igdbId")&&cache::integer(value,"igdbId")!=cache::integer(match,"igdbId"))return false;
            }
        }
        if(cache::recordValid(snapshot,executable,time))return true;
        // Unverified IGDB/name hints are still useful UI candidates, but never
        // inherit the verified authority of a malformed whole cache document.
        if(!snapshot.exists||!snapshot.parsed||!cache::knownSchema(snapshot.value))return false;
        const auto& value=snapshot.value;
        if(!value.contains("executable")||!value["executable"].is_string()||cache::executableKey(value["executable"].get<std::string>())!=cache::executableKey(executable))return false;
        if(!value.contains("match")||!value["match"].is_object())return false;
        const auto& match=value["match"];
        if(custom_steam_library::verifiedSteamIdentityMatch(match)||jsonStringOr(match,"identityStatus")=="verified"||jsonStringOr(match,"steamVerificationStatus")=="steam-verified")return false;
        for(const auto* field:{"formalName","manifestPath"})if(value.contains(field)&&!value[field].is_string())return false;
        if(value.contains("metadata")&&!value["metadata"].is_object())return false;
        const auto updated=cache::integer(value,"updatedAt");if(updated<0||updated>time+300000)return false;
        for(const auto* field:{"formalName","displayName","name","source","query","primaryProvider","resolverVersion","identityStatus","steamVerificationStatus"})if(match.contains(field)&&!match[field].is_string())return false;
        for(const auto* field:{"appId","storefrontAppId","igdbId","matchedContentAppId","baseGameAppId"})if(match.contains(field)&&!match[field].is_null())if(cache::integer(match,field)<0)return false;
        const auto app=jsonIntegerOr(match,"storefrontAppId",jsonIntegerOr(match,"appId",0));
        if(value.contains("steamAppId")&&cache::integer(value,"steamAppId")!=app)return false;
        return !custom_steam_library::builtinExcludedSteamTool({{"executable",executable},{"match",match}})&&
            (app>0||jsonIntegerOr(match,"igdbId",0)>0||!jsonStringOr(match,"formalName",jsonStringOr(match,"displayName")).empty());
    }catch(...){return false;}
}
static bool matchesManualIdentityRequest(const json& match, const json& request);
static bool persistResolvedIdentityCache(const fs::path& manifestPath, const json& request = json::object(),const std::function<bool()>& current={}) {
    namespace cache=custom_steam_library::identity_cache;
    requireHostDataRootReady();
    // Preserve the existing cross-process owner and actual worker-artifact
    // observation source. Protect the entire read/modify/commit transaction.
    HostDataTransaction transaction;
    requireWorkspaceWritePower(current);
    const auto observed=cache::readSnapshot(manifestPath);
    if(!observed.exists||!observed.parsed||!observed.value.is_object())return false;
    const auto& manifest=observed.value;
    if(!manifest.contains("exe")||!manifest["exe"].is_string()||!manifest.contains("match")||!manifest["match"].is_object()||
        (manifest.contains("metadata")&&!manifest["metadata"].is_object()))return false;
    const auto executable=manifest["exe"].get<std::string>();
    const auto target=cache::executableKey(executable);
    const auto& match=manifest["match"];
    if (!matchesManualIdentityRequest(match, request)) return false;
    const auto appId=jsonIntegerOr(match,"storefrontAppId",jsonIntegerOr(match,"appId",0));
    const auto igdbId=jsonIntegerOr(match,"igdbId",0);
    const auto formalName=jsonStringOr(match,"formalName",jsonStringOr(match,"displayName"));
    if(appId<=0&&igdbId<=0&&formalName.empty())return false;
    // Retain the Host's historical canonical/sanitized filename protocol.
    const auto cachePath=g_dataRoot/L"cache"/L"identity"/toWide(safeArtworkSegment(toUtf8(normalizedPathKey(fs::path(toWide(executable)))))+".json");
    const auto previous=cache::readSnapshot(cachePath);const auto time=static_cast<int64_t>(unixTimeMsHost());
    if(previous.parsed&&cache::futureSchema(previous.value))return false;
    if(previous.parsed&&previous.value.contains("executable")&&previous.value["executable"].is_string()) {
        std::string previousTarget;try{previousTarget=cache::executableKey(previous.value["executable"].get<std::string>());}catch(...){}
        if(!previousTarget.empty()&&previousTarget!=target)return false;
    }
    const bool valid=hostIdentityRecordValid(previous,executable,time);
    const bool selectedMetadata = jsonStringOr(request,"steamId").empty()&&!jsonStringOr(request,"igdbId").empty()&&
        jsonStringOr(match,"primaryProvider")=="playnite-igdb"&&jsonStringOr(match,"identityStatus")=="metadata-verified"&&
        jsonStringOr(match,"metadataVerificationStatus")=="metadata-verified"&&matchesManualIdentityRequest(match,request);
    // Automatic hints cannot downgrade official identity. A bound explicit
    // metadata choice may supersede it without inheriting Steam authority.
    if(valid&&custom_steam_library::verifiedSteamIdentityMatch(previous.value["match"])&&!custom_steam_library::verifiedSteamIdentityMatch(match)&&!selectedMetadata)return false;
    if(valid&&cache::integer(previous.value,"updatedAt")>time)return false;
    json value=valid?previous.value:json::object();
    value["schemaVersion"]=1;value["executable"]=executable;value["manifestPath"]=toUtf8(manifestPath.wstring());
    value["updatedAt"]=time;value["match"]=match;value["metadata"]=jsonObjectOr(manifest,"metadata");
    if(!formalName.empty())value["formalName"]=formalName;else value.erase("formalName");
    if(appId>0)value["steamAppId"]=appId;else value.erase("steamAppId");
    if(igdbId>0)value["igdbId"]=igdbId;else value.erase("igdbId");
    cache::Snapshot candidate;candidate.exists=true;candidate.parsed=true;candidate.value=value;
    if(!hostIdentityRecordValid(candidate,executable,time))return false;
    cache::commit(cachePath,previous,value,previous.exists&&!valid,[&]{
        requireHostDataRootReady();
        cache::need(cache::sameSnapshot(observed,cache::readSnapshot(manifestPath)),"identity-observation-changed");
        requireWorkspaceWritePower(current);
    });
    const auto saved=cache::readSnapshot(cachePath);
    cache::need(hostIdentityRecordValid(saved,executable,unixTimeMsHost())&&saved.value==value,"identity-host-final-readback-failed");
    return true;
}

static bool matchesManualIdentityRequest(const json& match, const json& request) {
    const auto steamId = jsonStringOr(request, "steamId");
    if (!steamId.empty()) return custom_steam_library::steamIdentityMatchesManualSelection(match, {{"steamId", steamId}});
    const auto igdbId = jsonStringOr(request, "igdbId");
    if (igdbId.empty()) return true;
    if (igdbId.find_first_not_of('0') == std::string::npos) return false;
    return custom_steam_library::steamIdentityMatchesManualSelection(match, {{"igdbId", igdbId}});
}

static bool persistResolvedIdentityFromOutput(
    const fs::path& outputDirectory, const std::string& executable, const json& request = json::object(),const std::function<bool()>& current={}) {
    std::error_code error;
    for (const auto& entry : fs::recursive_directory_iterator(outputDirectory, error)) {
        if (error) { error.clear(); break; }
        if (!entry.is_regular_file(error) || entry.path().filename() != L"manifest.json") {
            error.clear();
            continue;
        }
        const auto manifest = readJson(entry.path(), json::object());
        if (samePath(fs::path(toWide(jsonStringOr(manifest, "exe"))),
                     fs::path(toWide(executable)))) {
            if (!matchesManualIdentityRequest(jsonObjectOr(manifest, "match"), request)) continue;
            return persistResolvedIdentityCache(entry.path(), request,current);
        }
        error.clear();
    }
    return false;
}

static int outputVerifiedSteamAppId(
    const fs::path& outputDirectory, const std::string& executable) {
    std::error_code error;
    for (const auto& entry : fs::recursive_directory_iterator(outputDirectory, error)) {
        if (error) { error.clear(); break; }
        if (!entry.is_regular_file(error) || entry.path().filename() != L"manifest.json") {
            error.clear();
            continue;
        }
        const auto manifest = readJson(entry.path(), json::object());
        if (samePath(fs::path(toWide(jsonStringOr(manifest, "exe"))),
                     fs::path(toWide(executable)))) {
            const auto match = jsonObjectOr(manifest, "match");
            const auto provider = jsonStringOr(match, "primaryProvider");
            const auto status = jsonStringOr(match, "steamVerificationStatus");
            const auto appId = jsonIntegerOr(match, "appId",
                jsonIntegerOr(match, "storefrontAppId", 0));
            if (provider == "steam" && status == "steam-verified" && appId > 0) {
                return static_cast<int>(appId);
            }
        }
        error.clear();
    }
    return 0;
}

static uint64_t outputResolvedIgdbId(
    const fs::path& outputDirectory, const std::string& executable) {
    std::error_code error;
    for (const auto& entry : fs::recursive_directory_iterator(outputDirectory, error)) {
        if (error) { error.clear(); break; }
        if (!entry.is_regular_file(error) || entry.path().filename() != L"manifest.json") {
            error.clear();
            continue;
        }
        const auto manifest = readJson(entry.path(), json::object());
        if (samePath(fs::path(toWide(jsonStringOr(manifest, "exe"))),
                     fs::path(toWide(executable)))) {
            const auto match = jsonObjectOr(manifest, "match");
            const auto igdbId = jsonIntegerOr(match, "igdbId", 0);
            if (igdbId > 0) return static_cast<uint64_t>(igdbId);
        }
        error.clear();
    }
    return 0;
}

static bool outputHasVerifiedSteamIdentity(
    const fs::path& outputDirectory, const std::string& executable) {
    return outputVerifiedSteamAppId(outputDirectory, executable) > 0;
}
static void attachResolvedIdentityCache(json& snapshot) {
    if(!hostDataRootReadiness().ready){snapshot["resolvedIdentities"]=json::object();return;}
    json byExecutable = json::object();
    std::unordered_map<std::wstring, const json*> manualIdentities;
    const auto manual = snapshot.find("manualOverrides");
    if (manual != snapshot.end() && manual->is_object()) {
        const auto items = manual->find("items");
        if (items != manual->end() && items->is_object()) for (auto it=items->cbegin();it!=items->cend();++it) {
            if (!it->is_object()) continue;
            const auto key = normalizedPathKey(fs::path(toWide(it.key())));
            if (it.key() == toUtf8(key)) manualIdentities.insert_or_assign(key, &it.value());
            else manualIdentities.try_emplace(key, &it.value());
        }
    }
    const auto identityCacheRoot = g_dataRoot / L"cache" / L"identity";
    std::vector<fs::path> roots{identityCacheRoot};
    std::error_code error;
    bool hasDurableIdentityCache = false;
    if (fs::is_directory(identityCacheRoot, error)) {
        for (const auto& entry : fs::directory_iterator(identityCacheRoot, error)) {
            if (error) { error.clear(); break; }
            if (entry.is_regular_file(error) && entry.path().extension() == L".json") {
                hasDurableIdentityCache = true;
                break;
            }
            error.clear();
        }
    }
    if (!hasDurableIdentityCache) {
        // One migration read preserves pre-index results. Once current jobs
        // have populated cache/identity, never recursively parse every old
        // worker artifact during ordinary startup or queue dispatch.
        roots.insert(roots.end(), {
            workspaceJobsRoot() / L"library-batch-identification",
            workspaceJobsRoot() / L"workspace-identification",
            g_labRoot / L"output" / L"library-batch-identification",
            g_labRoot / L"output" / L"workspace-identification"
        });
    }
    for (const auto& root : roots) {
        error.clear();
        const auto ioRoot = custom_steam_library::ioPath(root, true);
        if (!fs::is_directory(ioRoot, error)) continue;
        for (const auto& entry : fs::recursive_directory_iterator(ioRoot, error)) {
            if (error) { error.clear(); break; }
            if (!entry.is_regular_file(error)) { error.clear(); continue; }
            const bool cachedIdentity = entry.path().extension() == L".json" && entry.path().filename() != L"manifest.json";
            if (!cachedIdentity && entry.path().filename() != L"manifest.json") { error.clear(); continue; }
            try {
                namespace cache=custom_steam_library::identity_cache;
                const auto ordinaryPath = root / entry.path().lexically_relative(ioRoot);
                const auto observed=cache::readSnapshot(ordinaryPath);
                if(!observed.exists||!observed.parsed)continue;
                const auto& document=observed.value;
                const auto executable = jsonStringOr(document, "executable", jsonStringOr(document, "exe"));
                if(cachedIdentity&&!hostIdentityRecordValid(observed,executable,unixTimeMsHost()))continue;
                const auto matchIt = document.find("match");
                json match = matchIt != document.end() && matchIt->is_object() ? *matchIt : document;
                if (executable.empty() || !match.is_object() ||
                    custom_steam_library::builtinExcludedSteamTool({{"executable", executable}, {"match", match}})) {
                    error.clear(); continue;
                }
                const auto appId = jsonIntegerOr(match, "steamAppId", jsonIntegerOr(match, "storefrontAppId", jsonIntegerOr(match, "appId", 0)));
                const auto igdbId = jsonIntegerOr(match, "igdbId", 0);
                const auto formalName = jsonStringOr(match, "formalName", jsonStringOr(match, "displayName"));
                const auto provider = jsonStringOr(match, "primaryProvider");
                const auto identityStatus = jsonStringOr(match, "identityStatus");
                const auto steamVerificationStatus = jsonStringOr(match, "steamVerificationStatus");
                if (appId <= 0 && igdbId <= 0 && formalName.empty()) { error.clear(); continue; }
                const auto key = toUtf8(normalizedPathKey(fs::path(toWide(executable))));
                const auto selected = manualIdentities.find(normalizedPathKey(fs::path(toWide(executable))));
                if (selected != manualIdentities.end() &&
                    !custom_steam_library::steamIdentityMatchesManualSelection(match, *selected->second)) continue;
                json value = match;
                value["executable"] = executable;
                value["manifestPath"] = toUtf8(ordinaryPath.wstring());
                if (!formalName.empty()) value["formalName"] = formalName;
                if (appId > 0) value["steamAppId"] = appId;
                if (igdbId > 0) value["igdbId"] = igdbId;
                if (!provider.empty()) value["primaryProvider"] = provider;
                if (!identityStatus.empty()) value["identityStatus"] = identityStatus;
                if (!steamVerificationStatus.empty()) value["steamVerificationStatus"] = steamVerificationStatus;
                const auto prior = byExecutable.find(key);
                if (prior == byExecutable.end() || !custom_steam_library::verifiedSteamIdentityMatch(*prior) ||
                    custom_steam_library::verifiedSteamIdentityMatch(value)) byExecutable[key] = std::move(value);
            } catch (...) {
                // Cache and historical manifests are optional; malformed files
                // must never stop the isolated workspace from starting.
            }
            error.clear();
        }
    }
    snapshot["resolvedIdentities"] = std::move(byExecutable);
}
static void attachFailureCandidates(json& snapshot) {
    json byExecutable = json::object();
    std::map<std::string, fs::file_time_type> newestByExecutable;
    std::vector<fs::path> roots;
    roots.push_back(g_dataRoot / L"state" / L"failures");
    const auto outputRoot = workspaceJobsRoot();
    std::error_code error;
    if (fs::is_directory(outputRoot, error)) {
        for (const auto& entry : fs::directory_iterator(outputRoot, error)) {
            if (error) { error.clear(); break; }
            if (entry.is_directory(error)) roots.push_back(entry.path() / L"failures");
            error.clear();
        }
    }
    for (const auto& root : roots) {
        error.clear();
        if (!fs::is_directory(root, error)) continue;
        for (const auto& entry : fs::directory_iterator(root, error)) {
            if (error) { error.clear(); continue; }
            if (!entry.is_regular_file(error) || entry.path().extension() != L".json") { error.clear(); continue; }
            json document;
            try {
                document = readJson(entry.path(), json::object());
            } catch (const std::runtime_error&) {
                // Optional review history may be held by a writer or exporter.
                // Keep current cards/configuration usable; retry on the next
                // requested snapshot without changing the original record.
                error.clear();
                continue;
            }
            if (!document.is_object()) { error.clear(); continue; }
            const auto executable = jsonStringOr(document, "executable");
            const auto candidates = document.find("manualReviewCandidates");
            if (!executable.empty() && candidates != document.end() && candidates->is_array() && !candidates->empty()) {
                const auto key = toUtf8(normalizedPathKey(fs::path(toWide(executable))));
                std::error_code timeError;
                const auto modified = fs::last_write_time(entry.path(), timeError);
                const auto existing = newestByExecutable.find(key);
                if (existing != newestByExecutable.end() && !timeError && modified <= existing->second) {
                    error.clear();
                    continue;
                }
                if (!timeError) newestByExecutable[key] = modified;
                byExecutable[key] = {
                    {"executable", executable},
                    {"failureFile", toUtf8(entry.path().wstring())},
                    {"candidates", *candidates}
                };
            }
            error.clear();
        }
    }
    snapshot["identityCandidates"] = std::move(byExecutable);
}
static json readArtworkOverrides() {
    return custom_steam_library::config::projectLegacyArtworkSlots(
        readJson(g_dataRoot / L"config" / L"manual-overrides.json", json{{"items", json::object()}}), toWide, toUtf8);
}

// A single operation can visit the same manual configuration many times.
// Check the saved key first; lazily index legacy aliases as a fallback.
class ManualArtworkOverrideLookup {
public:
    explicit ManualArtworkOverrideLookup(const json& overrides) : overrides_(overrides) {}
    json find(const std::string& executable) {
        if (!overrides_.is_object()) return json::object();
        const auto wanted = normalizedPathKey(fs::path(toWide(executable)));
        if (!loaded_) {
            loaded_ = true;
            const auto items = overrides_.find("items");
            if (items != overrides_.end() && items->is_object()) {
                items_ = &*items;
                next_ = items_->cbegin();
            }
        }
        if (items_) {
            const auto exact = items_->find(toUtf8(wanted));
            if (exact != items_->end() && exact->is_object()) return *exact;
        }
        const auto cached = byPath_.find(wanted);
        if (cached != byPath_.end()) return *cached->second;
        while (items_ && next_ != items_->cend()) {
            const auto current = next_++;
            if (!current.value().is_object()) continue;
            const auto key = normalizedPathKey(fs::path(toWide(current.key())));
            const auto [found, inserted] = byPath_.try_emplace(key, &current.value());
            if (key == wanted) return *found->second;
        }
        return json::object();
    }
private:
    const json& overrides_;
    const json* items_ = nullptr;
    json::const_iterator next_;
    bool loaded_ = false;
    std::unordered_map<std::wstring, const json*> byPath_;
};

static json manualArtworkOverrideForExecutable(const json& overrides, const std::string& executable);

struct GridPreviewStamp {
    uint64_t volume, fileId, size;
    int64_t writeTime, changeTime;
    bool operator==(const GridPreviewStamp&) const = default;
};

static std::optional<GridPreviewStamp> gridPreviewStamp(const fs::path& path) {
    const HANDLE handle = CreateFileW(custom_steam_library::ioPath(path).c_str(), 0,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
    if (handle == INVALID_HANDLE_VALUE) return std::nullopt;
    BY_HANDLE_FILE_INFORMATION file{};
    FILE_BASIC_INFO times{};
    const bool ok = GetFileInformationByHandle(handle, &file) &&
        GetFileInformationByHandleEx(handle, FileBasicInfo, &times, sizeof(times));
    CloseHandle(handle);
    const uint64_t size = (uint64_t{file.nFileSizeHigh} << 32) | file.nFileSizeLow;
    if (!ok || !size || (file.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)))
        return std::nullopt;
    return GridPreviewStamp{file.dwVolumeSerialNumber, (uint64_t{file.nFileIndexHigh} << 32) | file.nFileIndexLow,
        size, times.LastWriteTime.QuadPart, times.ChangeTime.QuadPart};
}

static std::optional<std::pair<fs::path, GridPreviewStamp>> findJoinedGridArtwork(
    const fs::path& grid, uint32_t shortId, std::string_view type) {
    const auto stem = std::to_wstring(shortId) + (type == "tall" ? L"p" : type == "hero" ? L"_hero" :
        type == "logo" ? L"_logo" : type == "icon" ? L"_icon" : L"");
    const auto find = [&](const std::wstring& prefix) -> std::optional<std::pair<fs::path, GridPreviewStamp>> {
        for (const auto* extension : {L".png", L".jpg", L".jpeg", L".webp", L".bmp", L".ico"}) {
            auto path = grid / (prefix + extension);
            if (const auto stamp = gridPreviewStamp(path)) return std::pair{std::move(path), *stamp};
        }
        return std::nullopt;
    };
    if (auto source = find(stem)) return source;
    if (type == "long") return find(std::to_wstring((uint64_t{shortId} << 32) | 0x02000000ull));
    return std::nullopt;
}

static uint32_t joinedGridShortId(const json& item) {
    const auto id = jsonStringOr(item, "shortAppId");
    uint32_t parsed{};
    const auto end = id.data() + id.size();
    const auto result = std::from_chars(id.data(), end, parsed);
    return result.ec == std::errc{} && result.ptr == end ? parsed : 0;
}

static json joinedGridArtworkPreview(const fs::path& source, const GridPreviewStamp& sourceStamp,
    const fs::path& destination) {
    struct VerifiedCopy { fs::path source; GridPreviewStamp original, local; };
    static std::mutex mutex;
    static std::unordered_map<std::wstring, VerifiedCopy> copies;
    std::lock_guard<std::mutex> lock(mutex);
    auto local = gridPreviewStamp(destination);
    const auto key = destination.native();
    const auto found = copies.find(key);
    if (found == copies.end() || found->second.source != source || found->second.original != sourceStamp ||
        !local || found->second.local != *local) {
        // Only cache a stable original. A disposable preview must not wait on
        // Steam's file lock or publish the bytes from a previous source.
        try {
            requireHostDataRootWrite(destination);
            std::error_code error;
            fs::create_directories(custom_steam_library::ioPath(destination.parent_path()), error);
            if (error) return {};
            HostStagedFile staged{hostTemporaryPath(destination)};
            const auto stagePath = custom_steam_library::ioPath(staged.path);
            if (!CopyFileW(custom_steam_library::ioPath(source).c_str(), stagePath.c_str(), TRUE)) return {};
            // Do not let a read-only original make our disposable copy immutable.
            const auto attributes = GetFileAttributesW(stagePath.c_str());
            if (attributes == INVALID_FILE_ATTRIBUTES || ((attributes & FILE_ATTRIBUTE_READONLY) &&
                !SetFileAttributesW(stagePath.c_str(), attributes & ~FILE_ATTRIBUTE_READONLY))) return {};
            if (gridPreviewStamp(source) != sourceStamp || !MoveFileExW(stagePath.c_str(),
                custom_steam_library::ioPath(destination).c_str(), MOVEFILE_REPLACE_EXISTING)) return {};
        } catch (...) { return {}; }
        local = gridPreviewStamp(destination);
        if (!local || local->size != sourceStamp.size) return {};
        if (copies.size() >= 32768) copies.clear();
        copies.insert_or_assign(key, VerifiedCopy{source, sourceStamp, *local});
    }
    const auto url = mappedDataUrl(destination);
    if (url.empty()) return {};
    const auto revision = std::to_string(local->volume) + "-" + std::to_string(local->fileId) + "-" +
        std::to_string(local->writeTime) + "-" + std::to_string(local->changeTime) + "-" + std::to_string(local->size);
    return {{"url", url}, {"provider", "steam-grid-existing"}, {"previewRevision", revision},
        {"file", toUtf8(source.wstring())}, {"portableFile", toUtf8(destination.wstring())},
        {"source", "automatic"}, {"priority", "automatic"}};
}

static void attachExistingSteamArtwork(json& plan) {
    if(!hostDataRootReadiness().ready)return;
    if (!plan.contains("items") || !plan["items"].is_array()) return;
    const auto overrides = readArtworkOverrides();
    ManualArtworkOverrideLookup manualLookup(overrides);
    for (auto& item : plan["items"]) {
        const auto status = jsonStringOr(item, "status");
        if (status != "already-in-steam" && status != "added-to-steam") continue;
        const auto gridText = jsonStringOr(item, "gridDirectory");
        if (gridText.empty()) continue;
        const auto grid = fs::path(toWide(gridText));
        const auto shortId = joinedGridShortId(item);
        const auto executable = jsonStringOr(item, "primaryExecutable");
        if (!shortId || executable.empty() || !grid.is_absolute()) continue;
        std::string accountId = jsonStringOr(item, "accountId");
        if (accountId.empty()) {
            const auto parent = grid.parent_path().parent_path().filename().wstring();
            accountId = toUtf8(parent);
        }
        const auto cacheKey = ymcc::media::digestKey(toUtf8(normalizedPathKey(grid)) + "\n" + accountId + "\n" +
            std::to_string(shortId) + "\n" + toUtf8(normalizedPathKey(fs::path(toWide(executable)))));
        const auto cacheDirectory = g_dataRoot / L"cache" / L"existing-steam-artwork" / L"shortcut" / toWide(cacheKey);
        json previews = jsonObjectOr(item, "artworkPreview");
        const auto protection = jsonObjectOr(manualLookup.find(executable), "artworkProtection");
        for (const std::string type : {"tall", "long", "hero", "logo", "icon"}) {
            const auto slot = type == "tall" ? "cover" : type == "hero" ? "wallpaper" : type.c_str();
            if (jsonStringOr(protection, slot) == "deleted") { previews.erase(type); continue; }
            const auto prior = jsonObjectOr(previews, type.c_str());
            if (jsonStringOr(prior, "provider") == "steam-grid-existing") previews.erase(type);
            else if (!jsonStringOr(prior, "url").empty()) continue;
            if (const auto source = findJoinedGridArtwork(grid, shortId, type)) {
                const auto& [path, stamp] = *source;
                auto projected = joinedGridArtworkPreview(path, stamp, cacheDirectory / (toWide(type) + path.extension().wstring()));
                if (!projected.empty()) previews[type] = std::move(projected);
            }
        }
        if (!previews.empty()) item["artworkPreview"] = std::move(previews);
        else item.erase("artworkPreview");
    }
}
static std::vector<fs::path> directNativeSteamRoots(const json& item,
    const std::vector<ymcc::steaminfo::Installation>& installations) {
    std::vector<fs::path> result;
    std::set<std::wstring> seen;
    auto appendRoot = [&](const fs::path& root) {
        if (root.empty()) return;
        std::error_code error;
        if (!fs::is_directory(root, error)) return;
        const auto key = normalizedPathKey(root);
        if (seen.insert(key).second) result.push_back(root);
    };
    const auto native = jsonObjectOr(item, "nativeSteam");
    const auto manifestText = jsonStringOr(item, "nativeSteamManifestPath",
        jsonStringOr(native, "manifestPath"));
    if (!manifestText.empty()) {
        const auto manifest = fs::path(toWide(manifestText));
        appendRoot(manifest.parent_path().parent_path());
    }
    const auto gameDirectoryText = jsonStringOr(item, "nativeSteamGameDirectory",
        jsonStringOr(native, "gameDirectory"));
    if (!gameDirectoryText.empty()) {
        const auto gameDirectory = fs::path(toWide(gameDirectoryText));
        appendRoot(gameDirectory.parent_path().parent_path().parent_path());
    }
    for (const auto& candidate : installations)
        if (candidate.error == ERROR_SUCCESS && !candidate.path.empty())
            appendRoot(fs::path(toWide(candidate.path)));
    return result;
}

static std::vector<std::pair<std::string, fs::path>> directNativeSteamGridDirectories(
    const json& item, const json& steamAccounts,
    const std::vector<ymcc::steaminfo::Installation>& installations) {
    std::vector<std::pair<std::string, fs::path>> result;
    std::set<std::wstring> seen;
    auto appendGrid = [&](const std::string& accountId, const fs::path& grid) {
        std::error_code error;
        if (!fs::is_directory(grid, error)) return;
        const auto key = normalizedPathKey(grid);
        if (!seen.insert(key).second) return;
        result.push_back({accountId.empty() ? "native" : accountId, grid});
    };
    for (const auto& account : jsonArrayOr(steamAccounts, "accounts")) {
        const auto shortcutsText = jsonStringOr(account, "shortcutsVdf");
        if (shortcutsText.empty()) continue;
        appendGrid(jsonStringOr(account, "accountId", "native"),
            fs::path(toWide(shortcutsText)).parent_path() / L"grid");
    }
    for (const auto& root : directNativeSteamRoots(item, installations)) {
        const auto userdata = root / L"userdata";
        std::error_code error;
        for (const auto& entry : fs::directory_iterator(userdata, error)) {
            if (error) { error.clear(); break; }
            if (!entry.is_directory(error)) { error.clear(); continue; }
            appendGrid(toUtf8(entry.path().filename().wstring()),
                entry.path() / L"config" / L"grid");
        }
    }
    appendGrid("native", fs::path(toWide(jsonStringOr(item, "nativeSteamGridDirectory"))));
    return result;
}

static std::optional<fs::path> directNativeSteamLibraryCacheArtwork(
    const fs::path& steamRoot, const std::string& appId, const std::string& type) {
    const auto cache = steamRoot / L"appcache" / L"librarycache" / toWide(appId);
    std::error_code error;
    if (!fs::is_directory(cache, error)) return std::nullopt;
    const std::vector<std::string> prefixes = type == "cover"
        ? std::vector<std::string>{"library_600x900", "library_capsule"}
        : type == "long" ? std::vector<std::string>{"library_header", "header"}
        : std::vector<std::string>{"library_hero"};
    std::vector<fs::path> candidates;
    for (fs::recursive_directory_iterator it(cache, fs::directory_options::skip_permission_denied, error), end;
         it != end; it.increment(error)) {
        if (error) { error.clear(); continue; }
        if (!it->is_regular_file(error)) { error.clear(); continue; }
        const auto name = lowerAscii(toUtf8(it->path().filename().wstring()));
        if (name.find("blur") != std::string::npos || !supportedArtworkFile(it->path()) ||
            std::none_of(prefixes.begin(), prefixes.end(), [&](const auto& prefix) {
                // Steam stores localized/2x assets below AppID/hash folders.
                // Match the slot filename boundary, not unrelated prefix names.
                return name.starts_with(prefix + ".") || name.starts_with(prefix + "_");
            })) { error.clear(); continue; }
        candidates.push_back(it->path());
    }
    std::sort(candidates.begin(), candidates.end(), [&](const auto& left, const auto& right) {
        const auto leftName = lowerAscii(toUtf8(left.filename().wstring()));
        const auto rightName = lowerAscii(toUtf8(right.filename().wstring()));
        const auto prefixRank = [&](const std::string& name) {
            for (size_t index = 0; index < prefixes.size(); ++index) {
                if (name.starts_with(prefixes[index])) return index;
            }
            return prefixes.size();
        };
        const auto leftRank = prefixRank(leftName);
        const auto rightRank = prefixRank(rightName);
        if (leftRank != rightRank) return leftRank < rightRank;
        const auto leftPrefix = prefixes[leftRank];
        const auto rightPrefix = prefixes[rightRank];
        const auto leftExact = leftName == leftPrefix + ".jpg" || leftName == leftPrefix + ".png";
        const auto rightExact = rightName == rightPrefix + ".jpg" || rightName == rightPrefix + ".png";
        if (leftExact != rightExact) return leftExact > rightExact;
        return normalizedPathKey(left) < normalizedPathKey(right);
    });
    return candidates.empty() ? std::nullopt : std::optional<fs::path>(candidates.front());
}

static fs::path nativeSteamArtworkCachePath() {
    return g_dataRoot / L"cache" / L"native-steam-artwork-cache.json";
}

static json nativeSteamArtworkCacheDocument() {
    auto cache = readJson(nativeSteamArtworkCachePath(), json::object());
    if (!cache.is_object()) cache = json::object();
    cache["schemaVersion"] = 1;
    if (!cache.contains("items") || !cache["items"].is_object()) cache["items"] = json::object();
    return cache;
}

static json nativeSteamArtworkFromCache(const json& cached) {
    json previews = json::object();
    for (const auto& [type, value] : cached.items()) {
        if (!value.is_object()) continue;
        const auto portable = fs::path(toWide(jsonStringOr(value, "portableFile")));
        const auto original = fs::path(toWide(jsonStringOr(value, "file")));
        const auto source = fs::is_regular_file(portable) ? portable : original;
        if (source.empty() || !fs::is_regular_file(source)) continue;
        const auto url = mappedDataUrl(source);
        if (url.empty()) continue;
        auto preview = value;
        preview["url"] = url;
        if (preview.contains("file") && preview["file"].is_string()) {
            preview["file"] = jsonStringOr(preview, "file");
        }
        previews[type] = std::move(preview);
    }
    return previews;
}

static void attachNativeSteamArtwork(json& plan, const json& steamAccounts, bool refreshDirect,
    decltype(&ymcc::steaminfo::read) readFacts = ymcc::steaminfo::read) {
    if(!hostDataRootReadiness().ready)return;
    if (!plan.contains("items") || !plan["items"].is_array()) return;
    auto cache = nativeSteamArtworkCacheDocument();
    bool cacheDirty = false;
    ymcc::steaminfo::Facts installationFacts;
    const auto installations = [&]() -> const std::vector<ymcc::steaminfo::Installation>& {
        // Only a successful receipt survives within this display refresh.
        if (!installationFacts.available) installationFacts = readFacts(ymcc::steaminfo::Installations);
        return installationFacts.installations;
    };
    for (auto& item : plan["items"]) {
        if (!jsonBoolOr(item, "steamNative", false)) continue;
        const auto appId = jsonStringOr(item, "nativeSteamAppId",
            std::to_string(jsonIntegerOr(item, "steamStoreAppId", 0)));
        if (appId.empty() || appId == "0") continue;
        if (!refreshDirect) {
            const auto cached = cache["items"].find(appId);
            if (cached != cache["items"].end() && cached->is_object()) {
                const auto previews = nativeSteamArtworkFromCache(
                    jsonObjectOr(*cached, "artworkPreview"));
                if (!previews.empty()) item["artworkPreview"] = previews;
                else item.erase("artworkPreview");
                auto nativeState = jsonObjectOr(*cached, "nativeSteamArtwork");
                if (!nativeState.empty()) {
                    nativeState["directRead"] = false;
                    nativeState["cacheRead"] = true;
                    item["nativeSteamArtwork"] = std::move(nativeState);
                }
            } else {
                item.erase("artworkPreview");
                item.erase("nativeSteamArtwork");
            }
            continue;
        }

        // A startup/editor refresh is the only path allowed to inspect Steam's
        // local grid and appcache.  Begin with an empty preview set so stale
        // plan data can never survive a deliberate local refresh.
        json previews = json::object();
        bool localTallFound = false;
        bool localLongFound = false;
        bool localHeroFound = false;
        for (const auto& [accountId, grid] : directNativeSteamGridDirectories(item, steamAccounts, installations())) {
            std::error_code error;
            if (!fs::is_directory(grid, error)) continue;
            const auto cacheKey = safeArtworkSegment("native_" + accountId + "_" + appId);
            const auto cacheDirectory = g_dataRoot / L"cache" / L"existing-steam-artwork" / toWide(cacheKey);
            fs::create_directories(cacheDirectory, error);
            const std::array<std::pair<std::string, std::string>, 5> types = {{
                {"tall", appId + "p"}, {"long", appId}, {"hero", appId + "_hero"},
                {"logo", appId + "_logo"}, {"icon", appId + "_icon"}
            }};
            for (const auto& [type, stem] : types) {
                error.clear();
                for (const auto& entry : fs::directory_iterator(grid, error)) {
                    if (error) break;
                    if (!entry.is_regular_file(error)) { error.clear(); continue; }
                    if (toUtf8(entry.path().stem().wstring()) != stem || !supportedArtworkFile(entry.path())) {
                        error.clear();
                        continue;
                    }
                    const auto destination = cacheDirectory / (toWide(type) + entry.path().extension().wstring());
                    try { copyHostFileAtomic(entry.path(), destination); }
                    catch (...) { continue; }
                    const auto url = mappedDataUrl(destination);
                    if (url.empty()) continue;
                    previews[type] = {
                        {"url", url}, {"provider", "steam-grid-native"},
                        {"file", toUtf8(entry.path().wstring())},
                        {"portableFile", toUtf8(destination.wstring())},
                        {"steamAppId", std::stoi(appId)}, {"accountId", accountId}
                    };
                    if (type == "tall") localTallFound = true;
                    if (type == "long") localLongFound = true;
                    if (type == "hero") localHeroFound = true;
                    item["nativeSteamGridDirectory"] = toUtf8(grid.wstring());
                    break;
                }
            }
            // Steam's local grid is authoritative for native games.  Do not
            // let a stale YeManCC preview stop the local lookup; stop only
            // after this account supplied a fresh local cover or hero.
            if (localTallFound || localHeroFound) break;
        }
        // Native Steam artwork is normally stored in Steam's local
        // appcache\librarycache, not in the custom-shortcut grid directory.
        // Read it directly by AppID as the default source; this is local I/O,
        // not a network scrape and never enters the background queue.
        for (const auto& root : directNativeSteamRoots(item, installations())) {
            const auto cacheKey = safeArtworkSegment("native_appcache_" + appId);
            const auto cacheDirectory = g_dataRoot / L"cache" / L"existing-steam-artwork" / toWide(cacheKey);
            std::error_code error;
            fs::create_directories(cacheDirectory, error);
            for (const auto& [type, sourceType] : {std::pair<std::string, std::string>{"tall", "cover"}, {"long", "long"}, {"hero", "wallpaper"}}) {
                if ((type == "tall" && localTallFound) || (type == "long" && localLongFound) || (type == "hero" && localHeroFound)) continue;
                const auto source = directNativeSteamLibraryCacheArtwork(root, appId, sourceType);
                if (!source) continue;
                const auto destination = cacheDirectory / (toWide(type) + source->extension().wstring());
                try { copyHostFileAtomic(*source, destination); }
                catch (...) { continue; }
                const auto url = mappedDataUrl(destination);
                if (url.empty()) continue;
                previews[type] = {
                    {"url", url}, {"provider", "steam-librarycache-native"},
                    {"file", toUtf8(source->wstring())},
                    {"portableFile", toUtf8(destination.wstring())},
                    {"steamAppId", std::stoi(appId)}, {"source", "steam-local-appcache"}
                };
                if (type == "tall") localTallFound = true;
                if (type == "long") localLongFound = true;
                if (type == "hero") localHeroFound = true;
            }
            if (localTallFound && localLongFound && localHeroFound) break;
        }
        item["nativeSteamArtwork"] = {
            {"source", localTallFound || localLongFound || localHeroFound ? "steam-local" : "steam-local-missing"},
            {"directRead", true},
            {"cacheRead", false},
            {"coverAvailable", localTallFound},
            {"longAvailable", localLongFound},
            {"wallpaperAvailable", localHeroFound},
            {"gridDirectory", jsonStringOr(item, "nativeSteamGridDirectory")}
        };
        if (!previews.empty()) item["artworkPreview"] = std::move(previews);
        else item.erase("artworkPreview");

        json cacheItem = {
            {"appId", std::stoi(appId)},
            {"gameDirectory", jsonStringOr(item, "gameDirectory")},
            {"artworkPreview", jsonObjectOr(item, "artworkPreview")},
            {"nativeSteamArtwork", jsonObjectOr(item, "nativeSteamArtwork")},
            {"updatedAt", unixTimeMsHost()}
        };
        auto& cachedItem = cache["items"][appId];
        if (cachedItem != cacheItem) {
            cachedItem = std::move(cacheItem);
            cacheDirty = true;
        }
    }
    if (refreshDirect && cacheDirty) writeJsonWithLocalBackup(nativeSteamArtworkCachePath(), cache, false);
}
static json manualArtworkOverrideForExecutable(const json& overrides, const std::string& executable);
static std::optional<std::pair<json, fs::path>> findPortableArtworkManifestForHost(const std::string& executable);
static fs::path hostManifestArtworkSource(const json& artwork);

// One bounded walk per operation, resumed only when the requested EXE has not
// been seen. Keep paths for this inventory, not every parsed manifest.
class PortableArtworkManifestScanner {
public:
    std::optional<std::pair<json, fs::path>> next();
private:
    bool started_ = false;
    size_t inspected_ = 0;
    std::error_code error_;
    fs::recursive_directory_iterator next_, end_;
};

class PortableArtworkManifestLookup {
public:
    explicit PortableArtworkManifestLookup(const json& items) : items_(items) {}
    std::optional<std::pair<json, fs::path>> find(const std::string& executable);
private:
    const json& items_;
    bool loaded_ = false;
    std::unordered_set<std::wstring> wanted_;
    std::unordered_map<std::wstring, fs::path> paths_;
    PortableArtworkManifestScanner scanner_;
};

static void attachArtworkPreviews(json& plan) {
    if (!plan.contains("items") || !plan["items"].is_array()) return;
    const auto overrides = readArtworkOverrides();
    ManualArtworkOverrideLookup manualLookup(overrides);
    PortableArtworkManifestLookup manifests(plan["items"]);
    for (auto& item : plan["items"]) {
        auto manifestText = jsonStringOr(item, "artworkManifest");
        json manifest = manifestText.empty() ? json::object() : readJson(fs::path(toWide(manifestText)), json::object());
        const auto executable = jsonStringOr(item, "primaryExecutable", jsonStringOr(item, "exe"));
        if (manifest.empty() || !samePath(fs::path(toWide(jsonStringOr(manifest, "exe"))), fs::path(toWide(executable)))) {
            if (const auto durable = manifests.find(executable)) {
                manifest = durable->first;
                manifestText = toUtf8(durable->second.wstring());
            } else manifest = json::object();
        }
        if (!manifestText.empty() && !manifest.empty()) item["artworkManifest"] = manifestText;
        const auto manual = manualLookup.find(executable);
        if (!jsonBoolOr(manual, "idCleared", false) && !custom_steam_library::steamIdentityMatchesManualSelection(jsonObjectOr(manifest, "match"), manual)) {
            manifest = json::object();manifestText.clear();item.erase("artworkManifest");
        }
        const auto protection = jsonObjectOr(manual, "artworkProtection");
        json previews = json::object();
        using custom_steam_library::config::manualArtworkRecoveryMatchesSelection;
        using custom_steam_library::config::staticArtworkSlot;
        json invalidated;
        const auto priorPreviews = item.find("artworkPreview");
        if (priorPreviews != item.end() && priorPreviews->is_object()) {
            for (const auto& [type, prior] : priorPreviews->items()) {
                if (staticArtworkSlot(type) && prior.contains("manualRecovery") &&
                    !manualArtworkRecoveryMatchesSelection(prior, manual, type, true)) invalidated[type] = true;
            }
        }
        for (const auto& artwork : jsonArrayOr(manifest, "artwork")) {
            if (!jsonBoolOr(artwork, "ok", false)) continue;
            const auto type = jsonStringOr(artwork, "type");
            if (type.empty()) continue;
            const bool previewOnly = jsonBoolOr(artwork, "previewOnlyManualFallback", false);
            if (previewOnly && !custom_steam_library::config::hasManualArtworkPreviewSource(manual, type)) continue;
            const auto recovery = artwork.find("manualRecovery");
            if (recovery != artwork.end() && !manualArtworkRecoveryMatchesSelection(artwork, manual, type)) {
                if (staticArtworkSlot(type)) invalidated[type] = true;
                continue;
            }
            const auto source = hostManifestArtworkSource(artwork);
            const auto url = mappedDataUrl(source);
            if (url.empty()) continue;
            previews[type] = {
                {"url", url},
                {"width", jsonIntegerOr(artwork, "width", 0)},
                {"height", jsonIntegerOr(artwork, "height", 0)},
                {"provider", jsonStringOr(artwork, "provider")},
                {"source", jsonStringOr(artwork, "provider") == "manual-override" ? "manual" : "automatic"},
                {"priority", jsonStringOr(artwork, "provider") == "manual-override" ? "manual" : "automatic"},
                {"portableFile", toUtf8(source.wstring())},
                {"quality", jsonObjectOr(artwork, "quality")}
            };
            if (previewOnly) previews[type]["previewOnlyManualFallback"] = true;
            if (recovery != artwork.end()) {
                previews[type]["manualRecovery"] = *recovery;
                const auto revision = jsonStringOr(artwork, "sha256");
                if (!revision.empty()) previews[type]["previewRevision"] = revision;
            }
        }
        for (const auto& [slot, type] : {std::pair<const char*, const char*>{"cover", "tall"}, {"long", "long"}, {"wallpaper", "hero"}}) {
            if (jsonStringOr(protection, slot) == "deleted") { previews.erase(type); continue; }
            if (const auto recovered = previews.find(type); recovered != previews.end() && recovered->contains("manualRecovery")) continue;
            const auto asset = jsonObjectOr(manual, slot);
            const auto source = hostManifestArtworkSource(asset);
            const auto url = mappedDataUrl(source);
            if (!url.empty()) previews[type] = {{"url", url}, {"portableFile", toUtf8(source.wstring())},
                {"provider", "manual-override"}, {"source", "manual"}, {"priority", "manual"}};
        }
        if (!previews.empty()) item["artworkPreview"] = std::move(previews);
        else if (!jsonBoolOr(item, "steamNative", false)) item.erase("artworkPreview");
        if (!invalidated.empty()) item["invalidatedManualArtworkRecovery"] = std::move(invalidated);
        else item.erase("invalidatedManualArtworkRecovery");
    }
}

// All refresh sources must attach the same layers before publishing a
// snapshot. Portable-only refreshes used to erase joined Steam grid previews.
static void attachWorkspaceArtwork(json& plan, const json& accounts, bool refreshNative = false) {
    attachArtworkPreviews(plan);
    attachExistingSteamArtwork(plan);
    attachNativeSteamArtwork(plan, accounts, refreshNative);
}

std::optional<std::pair<json, fs::path>> PortableArtworkManifestScanner::next() {
    if (!started_) {
        started_ = true;
        const auto root = g_dataRoot / L"artwork";
        if (!fs::is_directory(root, error_)) return std::nullopt;
        next_ = fs::recursive_directory_iterator(root, fs::directory_options::skip_permission_denied, error_);
    }
    while (!error_ && next_ != end_ && ++inspected_ <= 20000 && !g_shuttingDown.load()) {
        const auto path = next_->path();
        const auto attributes = GetFileAttributesW(path.c_str());
        std::optional<std::pair<json, fs::path>> result;
        if (attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_REPARSE_POINT)) {
            next_.disable_recursion_pending();
        } else if (next_->is_regular_file(error_) && path.filename() == L"manifest.json") {
            try {
                auto manifest = readJson(path, json::object());
                if (manifest.is_object()) result = std::make_pair(std::move(manifest), path);
            } catch (...) { /* optional cache: one damaged row is not fatal */ }
        }
        error_.clear();
        next_.increment(error_);
        if (result) return result;
    }
    return std::nullopt;
}

static std::optional<std::pair<json, fs::path>> findPortableArtworkManifestForHost(
    const std::string& executable) {
    if (executable.empty()) return std::nullopt;
    PortableArtworkManifestScanner scanner;
    while (auto row = scanner.next()) {
        if (samePath(fs::path(toWide(jsonStringOr(row->first, "exe"))), fs::path(toWide(executable)))) return row;
    }
    return std::nullopt;
}

std::optional<std::pair<json, fs::path>> PortableArtworkManifestLookup::find(
    const std::string& executable) {
    if (executable.empty() || g_shuttingDown.load()) return std::nullopt;
    const auto key = normalizedPathKey(fs::path(toWide(executable)));
    if (!loaded_) {
        loaded_ = true;
        for (const auto& item : items_) {
            const auto exe = jsonStringOr(item, "primaryExecutable", jsonStringOr(item, "exe"));
            if (!exe.empty()) wanted_.insert(normalizedPathKey(fs::path(toWide(exe))));
        }
    }
    const auto found = paths_.find(key);
    if (found != paths_.end()) {
        // Indexed files may have changed since an earlier row. Recheck their
        // contents before giving this EXE any artwork or identity.
        const auto manifest = readJson(found->second, json::object());
        if (manifest.is_object() && samePath(fs::path(toWide(jsonStringOr(manifest, "exe"))), fs::path(toWide(executable))))
            return std::make_pair(manifest, found->second);
        return std::nullopt;
    }
    while (auto row = scanner_.next()) {
        const auto exe = jsonStringOr(row->first, "exe");
        if (exe.empty()) continue;
        const auto manifestKey = normalizedPathKey(fs::path(toWide(exe)));
        if (!wanted_.erase(manifestKey)) continue;
        paths_.emplace(manifestKey, row->second);
        if (manifestKey == key) return row;
    }
    return std::nullopt;
}

static fs::path hostManifestArtworkSource(const json& artwork) {
    const auto portable = fs::path(toWide(jsonStringOr(artwork, "portableFile")));
    if (!portable.empty() && fs::is_regular_file(portable)) return portable;
    const auto original = fs::path(toWide(jsonStringOr(artwork, "file")));
    return !original.empty() && fs::is_regular_file(original) ? original : fs::path{};
}

static json hostArtworkReadiness(const json& manifest, const json& manualOverride) {
    bool tall = false;
    bool longArtwork = false;
    bool hero = false;
    std::set<std::string> previewOnly;
    const auto manual = manualOverride.is_object() ? manualOverride : json::object();
    const auto cover = manual.find("cover");
    const auto longCover = manual.find("long");
    const auto wallpaper = manual.find("wallpaper");
    if (cover != manual.end() && cover->is_object()) tall =
        fs::is_regular_file(fs::path(toWide(jsonStringOr(*cover, "portableFile")))) ||
        fs::is_regular_file(fs::path(toWide(jsonStringOr(*cover, "file"))));
    if (longCover != manual.end() && longCover->is_object()) longArtwork =
        fs::is_regular_file(fs::path(toWide(jsonStringOr(*longCover, "portableFile")))) ||
        fs::is_regular_file(fs::path(toWide(jsonStringOr(*longCover, "file"))));
    if (wallpaper != manual.end() && wallpaper->is_object()) hero =
        fs::is_regular_file(fs::path(toWide(jsonStringOr(*wallpaper, "portableFile")))) ||
        fs::is_regular_file(fs::path(toWide(jsonStringOr(*wallpaper, "file"))));
    for (const auto& artwork : jsonArrayOr(manifest, "artwork")) {
        if (!jsonBoolOr(artwork, "ok", false)) continue;
        const auto type = jsonStringOr(artwork, "type");
        if (artwork.contains("manualRecovery") &&
            !custom_steam_library::config::manualArtworkRecoveryMatchesSelection(artwork, manual, type)) continue;
        if (hostManifestArtworkSource(artwork).empty()) continue;
        if (jsonBoolOr(artwork, "previewOnlyManualFallback", false)) {
            if (custom_steam_library::config::hasManualArtworkPreviewSource(manual, type)) previewOnly.insert(type);
            continue;
        }
        if (type == "tall") tall = true;
        if (type == "long") longArtwork = true;
        if (type == "hero") hero = true;
    }
    const auto protection = jsonObjectOr(manual, "artworkProtection");
    const bool tallDeleted = jsonStringOr(protection, "cover") == "deleted";
    const bool longDeleted = jsonStringOr(protection, "long") == "deleted";
    const bool heroDeleted = jsonStringOr(protection, "wallpaper") == "deleted";
    if (tallDeleted) tall = false;
    if (longDeleted) longArtwork = false;
    if (heroDeleted) hero = false;
    return {{"automaticSlotsComplete", (tall || tallDeleted || previewOnly.contains("tall")) &&
        (longArtwork || longDeleted || previewOnly.contains("long")) && (hero || heroDeleted || previewOnly.contains("hero"))},
        {"minimumComplete", tall && hero}, {"tall", tall}, {"long", longArtwork}, {"hero", hero}};
}

static void discardSteamPlanIdentity(json& item, const std::string& fallbackName) {
    for (const auto* field : {"steamStoreAppId", "storefrontAppId", "appId", "steamAppId", "canonicalAppId", "localAppId", "requestedAppId", "baseGameAppId", "matchedContentAppId", "igdbId",
             "identityStatus", "steamVerificationStatus", "metadataVerificationStatus", "resolverVersion", "identityKind", "contentRelation", "identitySource", "identityConfidence", "identityTrust", "primaryProvider",
             "year", "releaseYear", "releaseDate", "displayName", "artwork", "artworkFallbackComplete", "artworkFallbackEligible", "metadataGameSignal", "resolverRefreshRecommended", "reason"}) item.erase(field);
    item["formalName"] = fallbackName;
}

static bool steamPlanItemAlreadyOwned(const json& item) {
    const auto status = jsonStringOr(item, "status");
    return status == "already-in-steam" || status == "added-to-steam" ||
        status == "steam-native" || jsonBoolOr(item, "steamNative", false);
}

static bool steamPlanItemShortcutConflict(const json& item) {
    const auto status = jsonStringOr(item, "status");
    return status == "shortcut-id-conflict" || status == "shortcut-id-collision";
}

static json libraryPlanRow(const json& game) {
    const auto executable = jsonStringOr(game, "primaryExecutable");
    return {
        {"gameDirectory", jsonStringOr(game, "gameDirectory")},
        {"directoryName", jsonStringOr(game, "directoryName")},
        {"primaryExecutable", executable.empty() ? json(nullptr) : json(executable)},
        {"primarySelectionStatus", jsonStringOr(game, "status", "unknown")},
        {"selectionSource", jsonStringOr(game, "selectionSource")},
        {"selectedForAdd", true}
    };
}

static bool isScannedNativeSteamGame(const json& game) {
    return jsonBoolOr(game, "steamNative", false) || jsonStringOr(game, "contentType") == "steam-native";
}

static void setNativeSteamPlanIdentity(json& item, const json& game) {
    const auto appId = jsonIntegerOr(game, "nativeSteamAppId", 0);
    item["status"] = "already-in-steam";
    item["steamNative"] = true;
    item["steamOwnership"] = "native-steam";
    item["reason"] = "steam-native-game-excluded";
    item["nativeSteamAppId"] = appId;
    item["steamStoreAppId"] = appId;
    item["storefrontAppId"] = appId;
    item["nativeSteamExecutable"] = item["primaryExecutable"];
    item["nativeSteamGameDirectory"] = jsonStringOr(game, "nativeSteamGameDirectory", jsonStringOr(game, "gameDirectory"));
    item["nativeSteamManifestPath"] = jsonStringOr(game, "nativeSteamManifestPath");
    item["nativeSteam"] = jsonObjectOr(game, "nativeSteam");
    item["nativeSteam"]["appId"] = appId;
    item["nativeSteam"]["executablePath"] = item["primaryExecutable"];
    item["nativeSteam"]["gameDirectory"] = item["nativeSteamGameDirectory"];
    item["nativeSteam"]["manifestPath"] = item["nativeSteamManifestPath"];
    if (!item["nativeSteam"].contains("manifestName")) item["nativeSteam"]["manifestName"] = item["directoryName"];
}

// The account plan is reusable across scans, but native identity belongs to
// the current installation. Do this before any artwork lookup consumes it.
static void projectScannedNativeSteamRows(json& plan, const json& library) {
    const auto key = [](const std::string& path) {
        return path.empty() ? std::wstring{} : hostRootLexicalKey(fs::path(toWide(path)));
    };
    struct Projection { const json* game; json* retained = nullptr; bool compatible = false; };
    std::unordered_map<std::wstring, Projection> native;
    for (const auto& game : library["games"]) {
        if (!isScannedNativeSteamGame(game)) continue;
        const auto directory = key(jsonStringOr(game, "gameDirectory"));
        if (!directory.empty()) native.try_emplace(directory, Projection{&game});
    }
    auto& items = plan["items"];
    if (jsonBoolOr(library, "nativeSteamInstallationUnavailable", false)) {
        // Retained inventory rows are display-only. Do not let an older
        // account plan lend their native identity to active cards or artwork.
        std::unordered_set<std::wstring> pendingDirectories, pendingExecutables;
        for (const auto& game : library["unscannedGames"]) {
            if (!isScannedNativeSteamGame(game) || !jsonBoolOr(game, "nativeSteamScanUnconfirmed", false)) continue;
            auto directory = key(jsonStringOr(game, "gameDirectory"));
            if (directory.empty() || native.contains(directory)) continue;
            pendingDirectories.insert(std::move(directory));
            auto executable = key(jsonStringOr(game, "primaryExecutable"));
            if (!executable.empty()) pendingExecutables.insert(std::move(executable));
        }
        if (!pendingDirectories.empty()) {
            std::erase_if(items.get_ref<json::array_t&>(), [&](const json& item) {
                if (!isScannedNativeSteamGame(item) && jsonStringOr(item, "steamOwnership") != "native-steam" &&
                    jsonStringOr(item, "status") != "steam-native") return false;
                const auto directory = key(jsonStringOr(item, "gameDirectory"));
                return directory.empty() ? pendingExecutables.contains(key(jsonStringOr(item, "primaryExecutable")))
                                         : pendingDirectories.contains(directory);
            });
        }
    }
    if (native.empty()) return;
    bool removeDuplicates = false;
    for (auto& item : items) {
        const auto match = native.find(key(jsonStringOr(item, "gameDirectory")));
        if (match == native.end()) continue;
        auto& projection = match->second;
        const auto& game = *projection.game;
        const auto appId = jsonIntegerOr(game, "nativeSteamAppId", 0);
        const auto executable = key(jsonStringOr(game, "primaryExecutable"));
        const auto nested = jsonObjectOr(item, "nativeSteam");
        const bool compatible = jsonBoolOr(item, "steamNative", false) &&
            jsonIntegerOr(item, "nativeSteamAppId", 0) == appId &&
            jsonIntegerOr(item, "steamStoreAppId", appId) == appId &&
            jsonIntegerOr(item, "storefrontAppId", appId) == appId &&
            jsonIntegerOr(nested, "appId", appId) == appId &&
            key(jsonStringOr(item, "primaryExecutable")) == executable &&
            key(jsonStringOr(item, "nativeSteamExecutable", jsonStringOr(item, "primaryExecutable"))) == executable &&
            key(jsonStringOr(nested, "executablePath", jsonStringOr(item, "primaryExecutable"))) == executable;
        if (!projection.retained) {
            projection.retained = &item;
            projection.compatible = compatible;
        } else {
            // Keep the first display position but prefer the first compatible
            // row; a trailing legacy row must not replace it in the UI map.
            if (!projection.compatible && compatible) {
                *projection.retained = std::move(item);
                projection.compatible = true;
            }
            item = nullptr;
            removeDuplicates = true;
        }
    }
    for (auto it = native.begin(); it != native.end();) {
        auto& [game, retained, compatible] = it->second;
        if (!retained) { ++it; continue; }
        if (!compatible) {
            *retained = libraryPlanRow(*game);
            setNativeSteamPlanIdentity(*retained, *game);
        }
        it = native.erase(it);
    }
    if (removeDuplicates) std::erase_if(items.get_ref<json::array_t&>(), [](const json& item) { return item.is_null(); });
    for (const auto& game : library["games"]) {
        if (!isScannedNativeSteamGame(game) || !native.erase(key(jsonStringOr(game, "gameDirectory")))) continue;
        auto item = libraryPlanRow(game);
        setNativeSteamPlanIdentity(item, game);
        items.push_back(std::move(item));
    }
}

// A local artwork refresh has no authority to change Steam shortcut ownership.
// Only reuse ownership for the same library, directory AND selected executable;
// a fresh authoritative Steam plan can still report a removed shortcut.
static json buildLocalSteamPlanSnapshot(const json& snapshot, const json& ownershipPlan = json::object()) {
    const auto library = jsonObjectOr(snapshot, "library");
    const auto games = custom_steam_library::uniqueExecutableInventory(jsonArrayOr(library, "games"), [](const std::string& path) {
        return toUtf8(normalizedPathKey(fs::path(toWide(path))));
    });
    const auto overrides = jsonObjectOr(snapshot, "manualOverrides");
    ManualArtworkOverrideLookup manualLookup(overrides);
    const auto identities = jsonObjectOr(snapshot, "resolvedIdentities");
    PortableArtworkManifestLookup manifests(games);
    json items = json::array();
    const auto ownershipLibrary = jsonStringOr(ownershipPlan, "libraryState");
    const auto ownedItems = !ownershipLibrary.empty() && samePath(
        fs::path(toWide(ownershipLibrary)), g_dataRoot / L"state" / L"library-scan.json")
        ? jsonArrayOr(ownershipPlan, "items") : json::array();
    // Resume the original source order, indexing observed membership and conflicts.
    // Later games can reuse candidates for their EXE without rescanning other
    // games' directories. This index lives only for the current local plan.
    auto nextObserved = ownedItems.cbegin();
    std::unordered_map<std::wstring, std::vector<const json*>> observedByExecutable;
    auto findObserved = [&](const json& game, const std::string& executable) -> const json* {
        const auto directory = jsonStringOr(game, "gameDirectory");
        if (ownedItems.empty() || executable.empty() || directory.empty()) return nullptr;
        const auto wanted = normalizedPathKey(fs::path(toWide(executable)));
        auto directoryMatches = [&](const json& previous) {
            // The index only routes candidates; retain the current EXE check
            // before reusing any shortcut metadata.
            if (!samePath(fs::path(toWide(executable)), fs::path(toWide(jsonStringOr(previous, "primaryExecutable"))))) return false;
            const auto previousDirectory = jsonStringOr(previous, "gameDirectory");
            if (samePath(fs::path(toWide(directory)), fs::path(toWide(previousDirectory)))) return true;
            if (steamPlanItemShortcutConflict(previous)) return false;
            for (const auto& alias : jsonArrayOr(game, "alternateGameDirectories"))
                if (alias.is_string() && samePath(fs::path(toWide(alias.get<std::string>())), fs::path(toWide(previousDirectory)))) return true;
            return false;
        };
        const auto cached = observedByExecutable.find(wanted);
        if (cached != observedByExecutable.end()) for (const auto* previous : cached->second)
            if (directoryMatches(*previous)) return previous;
        while (nextObserved != ownedItems.cend()) {
            const auto& previous = *nextObserved++;
            if (!steamPlanItemAlreadyOwned(previous) && !steamPlanItemShortcutConflict(previous)) continue;
            const auto previousExe = jsonStringOr(previous, "primaryExecutable");
            if (previousExe.empty() || jsonStringOr(previous, "gameDirectory").empty()) continue;
            const auto key = normalizedPathKey(fs::path(toWide(previousExe)));
            observedByExecutable[key].push_back(&previous);
            if (key == wanted && directoryMatches(previous)) return &previous;
        }
        return nullptr;
    };
    size_t alreadyInSteam = 0;
    size_t readyToAdd = 0;
    size_t needsPrimary = 0;
    size_t needsIdentity = 0;
    size_t needsSteamVerification = 0;
    size_t needsArtwork = 0;
    size_t steamNativeGames = 0;
    size_t nonGames = 0;
    size_t shortcutConflicts = 0;

    auto cachedIdentityFor = [&](const std::string& executable) {
        const auto wanted = toUtf8(normalizedPathKey(fs::path(toWide(executable))));
        const auto direct = identities.find(wanted);
        if (direct != identities.end() && direct->is_object()) return *direct;
        for (const auto& [key, value] : identities.items()) {
            if (value.is_object() && samePath(fs::path(toWide(jsonStringOr(value, "executable"))),
                                               fs::path(toWide(executable)))) return value;
        }
        return json::object();
    };

    for (const auto& game : games) {
        if (!game.is_object()) continue;
        const auto executable = jsonStringOr(game, "primaryExecutable");
        auto item = libraryPlanRow(game);
        if (isScannedNativeSteamGame(game)) {
            setNativeSteamPlanIdentity(item, game);
            ++steamNativeGames;
            items.push_back(std::move(item));
            continue;
        }
        const auto* observed = findObserved(game, executable);
        const bool conflict = observed && steamPlanItemShortcutConflict(*observed);
        if (observed && !conflict) {
            // Preserve shortcut IDs, grid paths and existing previews as well as
            // the category. Artwork/online identity is not ownership evidence.
            auto retained = *observed;
            auto ownedMatch = retained;
            ownedMatch["appId"] = jsonIntegerOr(retained, "steamStoreAppId", jsonIntegerOr(retained, "storefrontAppId", 0));
            const auto manual = manualLookup.find(executable);
            if (!jsonBoolOr(retained, "steamNative", false) && !custom_steam_library::steamIdentityMatchesManualSelection(ownedMatch, manual)) {
                discardSteamPlanIdentity(retained, jsonStringOr(retained, "steamShortcutName", jsonStringOr(game, "directoryName")));
            }
            items.push_back(std::move(retained));
            if (jsonBoolOr(*observed, "steamNative", false)) ++steamNativeGames;
            else ++alreadyInSteam;
            continue;
        }
        if (!conflict && (jsonStringOr(game, "contentType") == "non-game" ||
            jsonBoolOr(game, "unrecognizedTool", false) ||
            jsonStringOr(game, "status") == "unrecognized-tool")) {
            item["status"] = "non-game";
            ++nonGames;
            items.push_back(std::move(item));
            continue;
        }
        if (!conflict && (executable.empty() || jsonStringOr(game, "status") != "ready" ||
            !fs::is_regular_file(fs::path(toWide(executable))))) {
            item["status"] = "needs-primary-confirmation";
            ++needsPrimary;
            items.push_back(std::move(item));
            continue;
        }

        const auto cachedIdentity = cachedIdentityFor(executable);
        const auto manifestResult = manifests.find(executable);
        const auto manualIdentity = manualLookup.find(executable);
        const bool idCleared = jsonBoolOr(manualIdentity, "idCleared", false);
        const bool manifestCompatible = manifestResult && (idCleared || custom_steam_library::steamIdentityMatchesManualSelection(jsonObjectOr(manifestResult->first, "match"), manualIdentity));
        const json manifest = manifestCompatible ? manifestResult->first : json::object();
        const auto match = jsonObjectOr(manifest, "match");
        const auto currentCached = custom_steam_library::steamIdentityMatchesManualSelection(cachedIdentity, manualIdentity) ? cachedIdentity : json::object();
        const auto identityMatch = idCleared ? json::object() :
            ((match.empty() || (!custom_steam_library::verifiedSteamIdentityMatch(match) &&
                custom_steam_library::verifiedSteamIdentityMatch(currentCached))) ? currentCached : match);
        const auto provider = jsonStringOr(identityMatch, "primaryProvider");
        const auto identityStatus = jsonStringOr(identityMatch, "identityStatus");
        const auto steamVerificationStatus = jsonStringOr(identityMatch, "steamVerificationStatus");
        const int steamAppId = jsonIntegerOr(identityMatch, "appId",
            jsonIntegerOr(identityMatch, "storefrontAppId", jsonIntegerOr(identityMatch, "steamAppId", 0)));
        const int igdbId = jsonIntegerOr(identityMatch, "igdbId", 0);
        const bool steamReady = custom_steam_library::verifiedSteamIdentityMatch(identityMatch);
        const bool metadataReady = provider == "playnite-igdb" && igdbId > 0 &&
            (identityStatus.empty() || identityStatus == "metadata-verified");
        const auto formalName = jsonStringOr(identityMatch, "formalName",
            jsonStringOr(identityMatch, "displayName", jsonStringOr(game, "directoryName")));
        if (!formalName.empty()) item["formalName"] = formalName;
        if (steamAppId > 0) {
            item["steamStoreAppId"] = steamAppId;
            item["storefrontAppId"] = steamAppId;
        }
        if (igdbId > 0) item["igdbId"] = igdbId;
        if (!provider.empty()) item["primaryProvider"] = provider;
        if (!identityStatus.empty()) item["identityStatus"] = identityStatus;
        if (!steamVerificationStatus.empty()) item["steamVerificationStatus"] = steamVerificationStatus;
        if (manifestCompatible) item["artworkManifest"] = toUtf8(manifestResult->second.wstring());

        const auto artwork = hostArtworkReadiness(manifest, manualIdentity);
        item["artwork"] = artwork;
        item["artworkFallbackComplete"] = artwork.value("minimumComplete", false);
        if (conflict) {
            item["status"] = jsonStringOr(*observed, "status");
            item["reason"] = jsonStringOr(*observed, "reason", "shortcut-id-conflict");
            item["selectedForAdd"] = false;
            ++shortcutConflicts;
        } else if (!steamReady) {
            item["status"] = artwork.value("minimumComplete", false)
                ? "waiting-steam-verification"
                : (metadataReady ? "needs-steam-verification" : "needs-identity-confirmation");
            if (metadataReady) item["metadataGameSignal"] = true;
            ++needsIdentity;
            ++needsSteamVerification;
        } else if (!artwork.value("minimumComplete", false)) {
            item["status"] = "needs-minimum-artwork";
            ++needsArtwork;
        } else {
            item["status"] = "ready-to-add";
            ++readyToAdd;
        }
        items.push_back(std::move(item));
    }

    return {
        {"schemaVersion", 1},
        {"isolated", true},
        {"mode", "portable-scrape-plan"},
        {"createdAt", unixTimeMsHost()},
        {"libraryState", toUtf8((g_dataRoot / L"state" / L"library-scan.json").wstring())},
        {"selectionMode", "all-ready"},
        {"summary", {
            {"scannedGames", games.size()}, {"readyToAdd", readyToAdd},
            {"readyNotSelected", 0}, {"alreadyInSteam", alreadyInSteam},
            {"needsPrimaryConfirmation", needsPrimary},
            {"needsIdentity", needsIdentity},
            {"needsSteamVerification", needsSteamVerification},
            {"needsMinimumArtwork", needsArtwork}, {"nonGames", nonGames},
            {"steamNativeGames", steamNativeGames},
            {"shortcutIdConflicts", shortcutConflicts}
        }},
        {"items", items}
    };
}

struct ProcessResult {
    DWORD exitCode = ERROR_GEN_FAILURE;
    std::string output;
    bool workerExited = false;
};

enum class HostProcessAdmission { readyRoot, startupRootInitialization };

static fs::path resolveExecutablePath(const fs::path& executable) {
    if (executable.is_absolute()) {
        std::error_code error;
        if (!fs::is_regular_file(executable, error))
            throw std::runtime_error("Cannot locate isolated worker executable: " + toUtf8(executable.wstring()));
        return executable;
    }

    // CreateProcess only performs PATH resolution when lpApplicationName is
    // null. Resolve command names here so GUI-hosted work does not depend on
    // console inheritance or the caller's current directory.
    std::vector<wchar_t> pathBuffer(32768);
    const DWORD length = SearchPathW(nullptr, executable.c_str(), nullptr,
        static_cast<DWORD>(pathBuffer.size()), pathBuffer.data(), nullptr);
    if (length == 0 || length >= pathBuffer.size()) {
        std::ostringstream detail;
        detail << "Cannot locate isolated worker executable (Win32=" << GetLastError() << ")";
        detail << "\nrequested=" << toUtf8(executable.wstring());
        throw std::runtime_error(detail.str());
    }
    return fs::path(std::wstring(pathBuffer.data(), length));
}

struct HostProcessAttributes {
    std::vector<unsigned char> storage;
    LPPROC_THREAD_ATTRIBUTE_LIST list = nullptr;
    ~HostProcessAttributes() { if (list) DeleteProcThreadAttributeList(list); }
    void setInheritedHandles(HANDLE* handles, size_t count) {
        SIZE_T bytes = 0;
        InitializeProcThreadAttributeList(nullptr, 1, 0, &bytes);
        storage.resize(bytes);
        auto candidate = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(storage.data());
        if (!InitializeProcThreadAttributeList(candidate, 1, 0, &bytes))
            throw std::runtime_error("Cannot initialize isolated worker handle list");
        list = candidate;
        if (!UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
            handles, count * sizeof(HANDLE), nullptr, nullptr))
            throw std::runtime_error("Cannot restrict isolated worker inherited handles");
    }
};

static ProcessResult runProcess(
    const fs::path& executable,
    const std::vector<std::wstring>& arguments,
    // Never let a host-side worker silently inherit an hour-long default.
    // Search and scrape callers use a shorter explicit fence; this default is
    // only for legacy local commands which have not supplied one.
    DWORD timeoutMs = kWorkerDefaultTimeoutMs,
    std::atomic<bool>* cancelFlag = nullptr,
    HANDLE* activeProcessSlot = nullptr,
    HostProcessAdmission admission = HostProcessAdmission::readyRoot,
    const std::function<bool()>& workerPowerCurrent = {}) {
    if (admission == HostProcessAdmission::startupRootInitialization) {
        // Only the existing startup cleanup may reach the original Worker
        // initializer before a missing record exists. Ordinary IPC/reads stay
        // read-only, and an invalid existing record never grants this path.
        const auto state = hostDataRootReadiness();
        if (g_updateHealthOnly || g_dataRoot.empty() || !samePath(executable, g_worker) ||
            arguments != std::vector<std::wstring>{L"--cleanup-interrupted-transactions", L"--expected-data-root", g_dataRoot.wstring()} ||
            (!state.ready && state.reason != "missing-root-record"))
            throw std::runtime_error("library-data-root-initialization-not-admitted");
    } else if(!g_dataRoot.empty())requireHostDataRootReady();
    auto* effectiveCancelFlag = cancelFlag ? cancelFlag : &g_cancelRequested;
    auto* effectiveProcessSlot = activeProcessSlot ? activeProcessSlot : &g_activeProcess;
    bool powerRevoked=false;
    const auto powerLost=[&]() noexcept {
        if(!powerRevoked&&workerPowerCurrent){
            try{powerRevoked=!workerPowerCurrent();}catch(...){powerRevoked=true;}
        }
        return powerRevoked;
    };
    const auto powerCancelled=[] {return ProcessResult{ERROR_CANCELLED,"media-power-superseded"};};
    if(powerLost())return powerCancelled();
    if (g_shuttingDown.load() || effectiveCancelFlag->load()) {
        return ProcessResult{ERROR_CANCELLED, "\nTASK_CANCELLED"};
    }
    const fs::path executablePath = resolveExecutablePath(executable);
    SECURITY_ATTRIBUTES security{sizeof(security), nullptr, TRUE};
    HANDLE readPipe = nullptr;
    HANDLE writePipe = nullptr;
    if (!CreatePipe(&readPipe, &writePipe, &security, 64u << 10)) throw std::runtime_error("Cannot create worker pipe");
    if (!SetHandleInformation(readPipe, HANDLE_FLAG_INHERIT, 0)) {
        CloseHandle(readPipe); CloseHandle(writePipe);
        throw std::runtime_error("Cannot isolate worker output pipe");
    }

    std::wstring command = quoteArgument(executablePath.wstring());
    for (const auto& argument : arguments) command += L" " + quoteArgument(argument);
    std::vector<wchar_t> mutableCommand(command.begin(), command.end());
    mutableCommand.push_back(0);

    STARTUPINFOEXW extendedStartup{};
    extendedStartup.StartupInfo.cb = sizeof(extendedStartup);
    auto& startup = extendedStartup.StartupInfo;
    startup.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    startup.wShowWindow = SW_HIDE;
    startup.hStdOutput = writePipe;
    startup.hStdError = writePipe;
    // GUI processes do not necessarily own a valid standard-input handle.
    // Supplying NUL keeps CREATE_NO_WINDOW workers isolated and avoids an
    // ERROR_INVALID_HANDLE failure when inheriting console handles.
    HANDLE nullInput = CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
        &security, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (nullInput == INVALID_HANDLE_VALUE) {
        CloseHandle(writePipe);
        CloseHandle(readPipe);
        throw std::runtime_error("Cannot create isolated worker input");
    }
    startup.hStdInput = nullInput;
    HostProcessAttributes attributes;
    HANDLE inherited[] = {writePipe, nullInput};
    try { attributes.setInheritedHandles(inherited, std::size(inherited)); }
    catch (...) { CloseHandle(nullInput); CloseHandle(writePipe); CloseHandle(readPipe); throw; }
    extendedStartup.lpAttributeList = attributes.list;
    PROCESS_INFORMATION process{};
    const BOOL created = ymcc::processEfficiency::createProcess(
        executablePath.c_str(), mutableCommand.data(), nullptr, nullptr, TRUE,
        CREATE_NO_WINDOW | CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT, nullptr, g_labRoot.c_str(), &startup, &process);
    CloseHandle(nullInput);
    CloseHandle(writePipe);
    if (!created) {
        const DWORD error = GetLastError();
        CloseHandle(readPipe);
        std::ostringstream detail;
        detail << "Cannot start isolated worker (Win32=" << error << ")";
        detail << "\nworker=" << toUtf8(executablePath.wstring());
        detail << "\nworkingDirectory=" << toUtf8(g_labRoot.wstring());
        throw std::runtime_error(detail.str());
    }
    assignProcessToHostWorkerJob(process.hProcess);

    bool cancelAfterStart = false;
    {
        std::lock_guard<std::mutex> lock(g_activeProcessMutex);
        cancelAfterStart = g_shuttingDown.load() || effectiveCancelFlag->load();
        if (!cancelAfterStart) *effectiveProcessSlot = process.hProcess;
    }
    cancelAfterStart=powerLost()||cancelAfterStart;
    if (!cancelAfterStart && ResumeThread(process.hThread) == static_cast<DWORD>(-1)) {
        TerminateProcess(process.hProcess, ERROR_PROCESS_ABORTED);
        WaitForSingleObject(process.hProcess, 5000);
        { std::lock_guard<std::mutex> lock(g_activeProcessMutex);
          if (*effectiveProcessSlot == process.hProcess) *effectiveProcessSlot = nullptr; }
        CloseHandle(readPipe); CloseHandle(process.hThread); CloseHandle(process.hProcess);
        if (g_shuttingDown.load() || effectiveCancelFlag->load())
            return ProcessResult{ERROR_CANCELLED, "\nTASK_CANCELLED"};
        throw std::runtime_error("Cannot resume isolated worker");
    }
    ProcessResult result;
    const ULONGLONG deadline = GetTickCount64() + timeoutMs;
    char buffer[8192];
    bool finished = false;
    bool forcedTermination = false;
    bool outputTruncated = false;
    ULONGLONG lastOutputAt = GetTickCount64();
    constexpr size_t maxOutputBytes = 4u << 20;
    auto appendOutput = [&](const char* data, size_t bytes) {
        const auto room = maxOutputBytes - (std::min)(result.output.size(), maxOutputBytes);
        result.output.append(data, (std::min)(room, bytes));
        if (bytes > room) outputTruncated = true;
    };
    while (!finished) {
        if (powerLost() || cancelAfterStart || g_shuttingDown.load() || effectiveCancelFlag->load()) {
            TerminateProcess(process.hProcess, ERROR_CANCELLED);
            result.output += "\nTASK_CANCELLED";
            forcedTermination = true;
            finished = true;
            break;
        }
        DWORD available = 0;
        bool hadOutput = false;
        // Bound each pump so a flooding worker cannot starve cancellation
        // or the timeout check. Continue draining after the retention cap.
        for (int pump = 0; pump < 32 && PeekNamedPipe(readPipe, nullptr, 0, nullptr, &available, nullptr) && available > 0; ++pump) {
            DWORD read = 0;
            if (!ReadFile(readPipe, buffer, (std::min)(available, static_cast<DWORD>(sizeof(buffer))), &read, nullptr) || read == 0) break;
            appendOutput(buffer, read);
            hadOutput = true;
            lastOutputAt = GetTickCount64();
            if (outputTruncated) {
                TerminateProcess(process.hProcess, ERROR_BUFFER_OVERFLOW);
                if (result.output.find("WORKER_OUTPUT_TRUNCATED") == std::string::npos)
                    result.output += "\nWORKER_OUTPUT_TRUNCATED";
                forcedTermination = true;
                finished = true;
                break;
            }
        }
        const DWORD idleDelay = GetTickCount64() - lastOutputAt < 500 ? 1 : 20;
        const DWORD wait = WaitForSingleObject(process.hProcess, hadOutput ? 0 : idleDelay);
        if (wait == WAIT_OBJECT_0) finished = true;
        else if (wait == WAIT_FAILED || GetTickCount64() >= deadline) {
            TerminateProcess(process.hProcess, ERROR_TIMEOUT);
            finished = true;
            forcedTermination = true;
            result.output += "\n错误：隔离任务超时";
        }
    }
    if (forcedTermination) {
        // TerminateProcess is asynchronous.  Waiting briefly before the
        // drain prevents a still-open inherited pipe from making the GUI
        // thread block forever in the final ReadFile.
        const auto terminated = WaitForSingleObject(process.hProcess, 5000);
        if (terminated != WAIT_OBJECT_0) {
            CloseHandle(readPipe);
            readPipe = nullptr;
        }
    }
    if (readPipe) {
        // A worker's descendant may retain stdout after the worker exits.
        // Never issue a blocking final read or wait for that descendant.
        const auto drainDeadline = GetTickCount64() + 250;
        DWORD available = 0;
        while (GetTickCount64() < drainDeadline &&
               PeekNamedPipe(readPipe, nullptr, 0, nullptr, &available, nullptr) && available > 0) {
            DWORD read = 0;
            if (!ReadFile(readPipe, buffer, (std::min)(available, static_cast<DWORD>(sizeof(buffer))), &read, nullptr) || read == 0) break;
            appendOutput(buffer, read);
        }
    }
    if (outputTruncated && result.output.find("WORKER_OUTPUT_TRUNCATED") == std::string::npos)
        result.output += "\nWORKER_OUTPUT_TRUNCATED";
    result.workerExited = WaitForSingleObject(process.hProcess,0)==WAIT_OBJECT_0;
    GetExitCodeProcess(process.hProcess, &result.exitCode);
    if (g_shuttingDown.load() || effectiveCancelFlag->load()) {
        result.exitCode = ERROR_CANCELLED;
        if (result.output.find("TASK_CANCELLED") == std::string::npos) result.output += "\nTASK_CANCELLED";
    }
    {
        std::lock_guard<std::mutex> lock(g_activeProcessMutex);
        if (*effectiveProcessSlot == process.hProcess) *effectiveProcessSlot = nullptr;
    }
    CloseHandle(readPipe);
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    if(powerLost())return ProcessResult{ERROR_CANCELLED,"media-power-superseded",result.workerExited};
    // Worker stderr is not guaranteed to be UTF-8. Replacement decoding
    // prevents one diagnostic byte from breaking the entire WebView reply.
    result.output = toUtf8(toWide(result.output));
    return result;
}

static ProcessResult runWorker(
    const std::vector<std::wstring>& arguments,
    std::atomic<bool>* cancelFlag = nullptr,
    HANDLE* activeProcessSlot = nullptr) {
    if (!fs::is_regular_file(g_worker)) throw std::runtime_error("SteamArtworkLab worker is missing");
    return runProcess(g_worker, arguments, kWorkerDefaultTimeoutMs, cancelFlag, activeProcessSlot);
}

static ProcessResult runWorkerBounded(
    const std::vector<std::wstring>& arguments,
    DWORD timeoutMs,
    std::atomic<bool>* cancelFlag = nullptr,
    HANDLE* activeProcessSlot = nullptr,
    const std::function<bool()>& workerPowerCurrent = {}) {
    if (!fs::is_regular_file(g_worker)) throw std::runtime_error("SteamArtworkLab worker is missing");
    return runProcess(g_worker, arguments, timeoutMs, cancelFlag, activeProcessSlot,HostProcessAdmission::readyRoot,workerPowerCurrent);
}

static ProcessResult runStartupTransactionCleanup() {
    return runProcess(g_worker,
        {L"--cleanup-interrupted-transactions", L"--expected-data-root", g_dataRoot.wstring()},
        10000, nullptr, nullptr, HostProcessAdmission::startupRootInitialization);
}

static fs::path workspacePlanPath() {
    return g_dataRoot / L"state" / L"steam-add-plan.json";
}

static fs::path batchPlanPath() {
    return g_dataRoot / L"state" / L"library-steam-add-plan.json";
}

struct CachedSteamPlan {
    json document = json::object();
    fs::path source;
    fs::file_time_type modified{};
};

static bool sameSteamPlanReadSelection(const json& left, const json& right) {
    for (const auto* key : {"selectionMode", "accountId", "steamRoot", "shortcutsVdf"})
        if (jsonStringOr(left,key) != jsonStringOr(right,key)) return false;
    return true;
}

static void rememberSteamPlanReadTarget(const json& target, const json& selection) {
    std::lock_guard<std::mutex> lock(g_steamTargetMutex);
    if (!sameSteamPlanReadSelection(selection,g_steamTarget)) return;
    g_steamPlanReadTarget = target;
    g_steamPlanReadSelection = selection;
    g_steamPlanReadRoot = g_dataRoot;
}

static json steamPlanReadTargetSnapshot() {
    std::lock_guard<std::mutex> lock(g_steamTargetMutex);
    if (!jsonStringOr(g_steamTarget,"accountId").empty() || !jsonStringOr(g_steamTarget,"steamRoot").empty() ||
        !jsonStringOr(g_steamTarget,"shortcutsVdf").empty()) return g_steamTarget;
    if (g_steamPlanReadRoot == g_dataRoot && sameSteamPlanReadSelection(g_steamTarget,g_steamPlanReadSelection))
        return g_steamPlanReadTarget;
    return g_steamTarget;
}

static bool steamPlanMatchesTarget(const json& plan, const json& selected) {
    const auto account=jsonStringOr(selected,"accountId");
    if(!account.empty()&&jsonStringOr(plan,"accountId")!=account)return false;
    const auto expected=jsonStringOr(selected,"shortcutsVdf");
    const auto actual=jsonStringOr(plan,"shortcutsVdf");
    if(!expected.empty()&&(actual.empty()||!samePath(fs::path(toWide(expected)),fs::path(toWide(actual)))))return false;
    const auto root=jsonStringOr(selected,"steamRoot");
    if(!root.empty()){
        if(actual.empty())return false;
        const auto owner=fs::path(toWide(actual)).parent_path().parent_path().parent_path().parent_path();
        if(!samePath(owner,fs::path(toWide(root))))return false;
    }
    return true;
}

static bool isPlanForCurrentLibrary(const json& plan, const json& expectedTarget = steamTargetSnapshot()) {
    if (!hostDiscoveryDocumentValid(workspacePlanPath(),plan)) return false;
    const auto libraryState=jsonStringOr(plan,"libraryState");
    if(libraryState.empty()||!samePath(fs::path(toWide(libraryState)),g_dataRoot/L"state"/L"library-scan.json"))return false;
    return steamPlanMatchesTarget(plan,expectedTarget);
}

static CachedSteamPlan newestCachedSteamPlan(bool allowBatchPlan, const json& expectedTarget = json::object()) {
    CachedSteamPlan newest;
    const auto readTarget = expectedTarget.empty() ? steamPlanReadTargetSnapshot() : expectedTarget;
    std::vector<fs::path> candidates = {workspacePlanPath()};
    if (allowBatchPlan) candidates.push_back(batchPlanPath());
    const auto selected=steamTargetSnapshot();
    if(jsonStringOr(selected,"selectionMode")=="all-steam-accounts"&&jsonStringOr(selected,"accountId").empty()&&jsonStringOr(selected,"steamRoot").empty()&&jsonStringOr(selected,"shortcutsVdf").empty()){
        const auto receipt=g_dataRoot/L"state"/L"last-steam-add-all-accounts.json";
        const auto committed=readJson(receipt,json::object());
        if(committed.value("allSteamAccounts",json(false))==json(true)&&jsonStringOr(committed,"mode")=="steam-library-add-commit-all-accounts")candidates.push_back(receipt);
    }
    for (const auto& candidate : candidates) {
        std::error_code timeError;
        const auto modified = fs::last_write_time(candidate, timeError);
        // library-scan.json is rewritten after recognition/artwork updates.
        // Its timestamp therefore says nothing about whether the Steam plan
        // is usable. Rejecting an older-but-valid plan here briefly replaced
        // authoritative already-in-Steam states with the local fallback
        // plan, making cards jump to "需处理" and then back to "已加入".
        // The plan is still constrained by isPlanForCurrentLibrary() and is
        // matched only to current executable/directory keys by the UI.
        if (timeError) continue;
        const auto document = readJson(candidate, json::object());
        if (!isPlanForCurrentLibrary(document) || !steamPlanMatchesTarget(document,readTarget)) continue;
        if (newest.source.empty() || modified > newest.modified) {
            newest.document = document;
            newest.source = candidate;
            newest.modified = modified;
        }
    }
    return newest;
}

static std::vector<std::wstring> steamTargetArguments(const json& target) {
    std::vector<std::wstring> arguments;
    const auto account = jsonStringOr(target, "accountId");
    const auto root = jsonStringOr(target, "steamRoot");
    const auto selectionMode = jsonStringOr(target, "selectionMode");
    if (!account.empty()) {
        arguments.push_back(L"--account");
        arguments.push_back(toWide(account));
    }
    if (!root.empty()) {
        arguments.push_back(L"--steam-root");
        arguments.push_back(toWide(root));
    }
    if (selectionMode == "all-ready" || selectionMode == "explicit-game-directories") {
        arguments.push_back(L"--selection-mode");
        arguments.push_back(toWide(selectionMode));
    } else if (selectionMode == "all-steam-accounts") {
        const auto selected = jsonArrayOr(target, "selectedGameDirectories");
        arguments.push_back(L"--selection-mode");
        arguments.push_back(selected.empty() ? L"all-ready" : L"explicit-game-directories");
    }
    for (const auto& directory : jsonArrayOr(target, "selectedGameDirectories")) {
        if (!directory.is_string()) continue;
        arguments.push_back(L"--select-game");
        arguments.push_back(toWide(directory.get<std::string>()));
    }
    return arguments;
}

static json defaultSteamPlanAccount(const json& report, bool useReadHistory = false);

static const char* steamRefreshWorkerFailure(const ProcessResult& result) noexcept {
    if (result.exitCode == ERROR_CANCELLED) return nullptr;
    if (result.exitCode == ERROR_TIMEOUT) return "worker-timeout";
    const auto& output = result.output;
    if (output.find("WORKER_OUTPUT_TRUNCATED") != std::string::npos) return "output-truncated";
    if (output.find("[steam-information-unavailable]") != std::string::npos) return "steam-information-unavailable";
    if (output.find("[steam-process-unknown]") != std::string::npos) return "steam-process-unknown";
    if (output.find("ERROR_STEAM_ADD_PLAN_UNCONFIRMED:") != std::string::npos) return "plan-publication-unconfirmed";
    if (output.find("ERROR_STEAM_ADD_PLAN_RECEIPT_UNAVAILABLE") != std::string::npos) return "worker-receipt-unavailable";
    return result.exitCode == 0 ? "receipt-unconfirmed" : "worker-failed";
}

static void recordSteamPlanRefreshFailure(const char* stage, const char* reason) noexcept {
    if (!reason) return;
    try {
        // The existing export includes ui-errors.jsonl; do not persist raw
        // Worker output, which can contain account IDs, game paths and VDF data.
        appendUiError({{"type", "steam-plan-refresh-failed"}, {"stage", stage}, {"reason", reason}});
    } catch (...) {}
}

template <size_t N>
static std::string steamWorkerErrorText(std::string_view output, const std::string_view (&receiptPrefixes)[N]) {
    constexpr size_t maxDetailBytes = 1600;
    constexpr std::string_view whitespace = " \t\r\n\v\f";
    // The pipe multiplexes stderr with stdout. Keep useful error lines, not
    // protocol headers, file paths and receipts from the Worker.
    std::string detail;
    for (std::string_view lines(output); !lines.empty() && detail.size() < maxDetailBytes;) {
        const auto newline = lines.find('\n');
        auto line = lines.substr(0, newline);
        lines.remove_prefix(newline == std::string_view::npos ? lines.size() : newline + 1);
        const auto first = line.find_first_not_of(whitespace);
        if (first == std::string_view::npos) continue;
        line.remove_prefix(first);
        if (std::any_of(std::begin(receiptPrefixes), std::end(receiptPrefixes),
            [&](std::string_view prefix) { return line.starts_with(prefix); })) continue;
        line = line.substr(0, line.find_last_not_of(whitespace) + 1);
        auto size = (std::min)(line.size(), maxDetailBytes - detail.size() - (detail.empty() ? 0 : 1));
        while (size > 0 && size < line.size() && (static_cast<unsigned char>(line[size]) & 0xc0) == 0x80) --size;
        if (!size) break;
        if (!detail.empty()) detail += '\n';
        detail.append(line.substr(0, size));
        if (size != line.size()) break;
    }
    return detail;
}

static json failedSteamAccountReport(const std::string& output = {}) {
    constexpr std::string_view receiptPrefixes[] = {
        "STEAM_ACCOUNTS:", "STEAM_ACCOUNTS_STATUS:", "STEAM_ACCOUNTS_JSON:",
        "ACCOUNTS_WRITE_CONFIRMED:", "MULTIPLE_STEAM_ACCOUNTS:",
        "EXPLICIT_ACCOUNT_SELECTION_REQUIRED:", "OUTPUT:", "WORKER_OUTPUT_TRUNCATED"
    };
    const auto detail = steamWorkerErrorText(output, receiptPrefixes);
    return json{{"schemaVersion", 1}, {"accounts", json::array()},
        {"steamStatus", "error"},
        {"steamDownloadUrl", "https://store.steampowered.com/about/"},
        {"error", detail.empty() ? "Steam 账户扫描未确认，请重新检测。" : detail}};
}

static bool steamPlanWorkerPowerRevoked(const ProcessResult& result) {
    return result.exitCode == ERROR_CANCELLED &&
        (result.output == "media-power-superseded" || result.output.find("\nWORKSPACE_POWER_REVOKED") != std::string::npos);
}

static void requireSteamPlanWorkerResult(const ScrapePower* power, const ProcessResult& result) {
    if (power && steamPlanWorkerPowerRevoked(result))
        throw SteamPlanPowerRevoked();
    requireSteamPlanPower(power);
}

static json readSteamAccounts(
    const json& requestedRoots = json::array(),
    const BackgroundJob& backgroundJob = nullptr,
    const char** failureReason = nullptr,const ScrapePower* power=nullptr,bool publishCache=true) {
    requireSteamPlanPower(power);
    std::vector<std::wstring> arguments = {L"--list-steam-accounts"};
    if(!publishCache)arguments.push_back(L"--stdout-json");
    for (const auto& root : requestedRoots) {
        if (!root.is_string() || root.get<std::string>().empty()) continue;
        arguments.push_back(L"--steam-root");
        arguments.push_back(toWide(root.get<std::string>()));
    }
    const auto outputPath = g_dataRoot / L"state" / L"steam-accounts.json";
    if(publishCache){arguments.push_back(L"--output");arguments.push_back(outputPath.wstring());}
    if(power){arguments.push_back(L"--workspace-plan-power");arguments.push_back(toWide(power->publication));}
    // Account discovery is part of the read-only planning path.  Bound it
    // like plan generation so a damaged or disconnected Steam install cannot
    // hold a foreground snapshot request indefinitely.
    auto* cancelFlag = backgroundJob ? &backgroundJob->cancelRequested : nullptr;
    auto* activeProcess = backgroundJob ? &backgroundJob->activeProcess : nullptr;
    const auto result=runWorkerBounded(arguments,kLocalScanWorkerTimeoutMs,cancelFlag,activeProcess,
        power?power->worker:std::function<bool()>{});
    requireSteamPlanWorkerResult(power,result);
    // A successful Worker may be followed by another account scan which
    // replaces the shared cache. Consume this process's immutable report,
    // keeping the durable file as a cache rather than a fresh-read receipt.
    const auto failure = [&] {
        requireSteamPlanPower(power);
        if (failureReason) *failureReason = steamRefreshWorkerFailure(result);
        return failedSteamAccountReport(result.output);
    };
    if (result.exitCode != 0 || result.output.find("WORKER_OUTPUT_TRUNCATED") != std::string::npos) return failure();
    unsigned currentCount=0, writeCount=0, payloadCount=0;
    std::string line, payload;
    std::istringstream lines(result.output);
    while (std::getline(lines, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.starts_with("STEAM_ACCOUNTS_STATUS:")) {
            if (line != "STEAM_ACCOUNTS_STATUS: current" || ++currentCount != 1) return failure();
        } else if (line.starts_with("ACCOUNTS_WRITE_CONFIRMED:")) {
            if (line != "ACCOUNTS_WRITE_CONFIRMED: true" || ++writeCount != 1) return failure();
        } else if (line.starts_with("STEAM_ACCOUNTS_JSON:")) {
            if (!line.starts_with("STEAM_ACCOUNTS_JSON: ") || ++payloadCount != 1) return failure();
            payload=line.substr(std::string("STEAM_ACCOUNTS_JSON: ").size());
        }
    }
    if (currentCount != 1 || writeCount != (publishCache?1u:0u) || payloadCount != 1) return failure();
    const auto report=json::parse(payload,nullptr,false);
    if (!hostDiscoveryDocumentValid(outputPath,report) || !report.contains("accounts") || !report["accounts"].is_array()) return failure();
    const auto status=jsonStringOr(report,"steamStatus");
    if ((status != "ready" && status != "not-installed" && status != "installed-no-account") ||
        ((status == "ready") != !report["accounts"].empty())) return failure();
    for (const auto& account : report["accounts"])
        if (jsonStringOr(account,"accountId").empty() ||
            (account.contains("readError") && !account["readError"].is_null())) return failure();
    if (report.contains("unavailableAccounts")) {
        const auto& unavailable = report["unavailableAccounts"];
        if (!unavailable.is_array() || unavailable.empty() || !jsonBoolOr(report,"partialAccounts",false)) return failure();
        std::set<std::pair<std::string,std::wstring>> known;
        for (const auto& account : report["accounts"])
            known.insert({jsonStringOr(account,"accountId"), normalizedPathKey(fs::path(toWide(jsonStringOr(account,"shortcutsVdf"))))});
        for (const auto& account : unavailable) {
            const auto id=jsonStringOr(account,"accountId"), root=jsonStringOr(account,"steamRoot"), vdf=jsonStringOr(account,"shortcutsVdf");
            if (id.empty() || root.empty() || !std::all_of(id.begin(),id.end(),[](unsigned char c){return c>='0'&&c<='9';}) ||
                !fs::path(toWide(root)).is_absolute() || !samePath(fs::path(toWide(vdf)),fs::path(toWide(root))/L"userdata"/toWide(id)/L"config"/L"shortcuts.vdf")) return failure();
            if (!account.is_object() || jsonStringOr(account,"accountId").empty() ||
                jsonStringOr(account,"shortcutsVdf").empty() || jsonStringOr(account,"readError").empty() ||
                !known.insert({jsonStringOr(account,"accountId"), normalizedPathKey(fs::path(toWide(jsonStringOr(account,"shortcutsVdf"))))}).second)
                return failure();
        }
        const auto selected = defaultSteamPlanAccount(report);
        if (!jsonStringOr(selected,"readError").empty()) {
            auto blocked = failure();
            blocked["error"] = "当前登录的 Steam 账户无法读取，未切换到历史账户；请关闭占用或修复账户文件后重新检测。";
            blocked["unavailableAccounts"] = unavailable;
            return blocked;
        }
    } else if (jsonBoolOr(report,"partialAccounts",false)) return failure();
    requireSteamPlanPower(power);
    return report;
}

// Read only at an explicit plan refresh. Historical userdata folders are not
// evidence of the currently signed-in user's library. Bind ActiveUser to the
// same registry installation before preferring its freshly discovered row.
static json defaultSteamPlanAccount(const json& report, bool useReadHistory) {
    const auto accounts = jsonArrayOr(report, "accounts");
    if (accounts.empty()) return json::object();
    const auto facts = ymcc::steaminfo::read(ymcc::steaminfo::Session);
    // UI account and registry candidate retain their distinct provenance.
    const auto accountId = facts.uiAccountKnown ? facts.uiAccount :
        (facts.accountError == ERROR_SUCCESS ? facts.registryAccount : 0);
    if (facts.available && accountId && facts.rootError == ERROR_SUCCESS && !facts.root.empty()) {
        const auto wanted = std::to_string(accountId);
        for (const auto* section : {"accounts", "unavailableAccounts"}) {
            for (const auto& account : jsonArrayOr(report, section)) {
                const auto root = jsonStringOr(account, "steamRoot");
                if (jsonStringOr(account, "accountId") == wanted && !root.empty() &&
                    samePath(fs::path(toWide(root)), fs::path(toWide(facts.root)))) return account;
            }
        }
    } else if (useReadHistory && (accounts.size() > 1 || !jsonArrayOr(report, "unavailableAccounts").empty())) {
        // When Steam is closed, a different userdata folder can still contain
        // the deleted card. Use history only to select which account to re-read.
        const auto matchDiscovered = [&](const json& previous) -> json {
            if (jsonStringOr(previous, "accountId").empty() ||
                (jsonStringOr(previous, "steamRoot").empty() && jsonStringOr(previous, "shortcutsVdf").empty()))
                return json::object();
            for (const auto* section : {"accounts", "unavailableAccounts"}) {
                for (const auto& account : jsonArrayOr(report, section)) {
                    if (steamPlanMatchesTarget(account, previous)) return account;
                }
            }
            return json::object();
        };
        auto remembered = matchDiscovered(steamPlanReadTargetSnapshot());
        if (!remembered.empty()) return remembered;
        const auto receipt = readJson(g_dataRoot / L"state" / L"last-steam-add-all-accounts.json", json::object());
        const bool validReceipt = jsonStringOr(receipt, "mode") == "steam-library-add-commit-all-accounts" &&
            jsonBoolOr(receipt, "allSteamAccounts", false) && isPlanForCurrentLibrary(receipt, json::object());
        const auto priorPlan = readHostDiscoveryState(workspacePlanPath(), json::object());
        const auto planAt = jsonIntegerOr(priorPlan, "createdAt");
        const auto receiptAt = validReceipt ? (std::max)(jsonIntegerOr(receipt, "createdAt"), jsonIntegerOr(receipt, "committedAt")) : 0;
        // Preserve the newer account selection across a Host restart, but
        // re-read that account to determine current shortcut membership.
        if (planAt > receiptAt && jsonStringOr(priorPlan, "mode") == "steam-library-add-plan" &&
            isPlanForCurrentLibrary(priorPlan, json::object())) {
            auto displayed = matchDiscovered(json{{"accountId", jsonStringOr(priorPlan, "accountId")},
                {"shortcutsVdf", jsonStringOr(priorPlan, "shortcutsVdf")}});
            if (!displayed.empty()) return displayed;
        }
        if (validReceipt) {
            const json displayTarget{{"accountId", jsonStringOr(receipt, "accountId")},
                {"shortcutsVdf", jsonStringOr(receipt, "shortcutsVdf")}};
            if (!jsonStringOr(displayTarget, "accountId").empty() && !jsonStringOr(displayTarget, "shortcutsVdf").empty()) {
                for (const auto& completed : jsonArrayOr(receipt, "accountResults")) {
                    if (jsonStringOr(completed, "mode") != "steam-library-add-commit" ||
                        !isPlanForCurrentLibrary(completed, displayTarget)) continue;
                    auto displayed = matchDiscovered(displayTarget);
                    if (!displayed.empty()) return displayed;
                    break;
                }
            }
        }
    }
    // Explicit/offline multi-account discovery keeps its original fallback.
    return accounts.front();
}

static bool planReplyMatchesDocument(const ProcessResult& result, const json& document) {
    if (result.exitCode != 0 || result.output.find("WORKER_OUTPUT_TRUNCATED") != std::string::npos) return false;
    std::istringstream lines(result.output);
    std::string line, receipt;
    unsigned count = 0;
    while (std::getline(lines, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (!line.starts_with("STEAM_PLAN_RECEIPT:")) continue;
        if (++count != 1) return false;
        receipt = line;
    }
    if (count != 1) return false;
    const auto digest = custom_steam_library::plan_receipt::digest(document);
    return !digest.empty() && receipt == "STEAM_PLAN_RECEIPT: sha256-v1:" + digest;
}

static bool identityWorkerQueuedNetworkRetry(const ProcessResult& result) {
    // The worker emits this acknowledgement only after committing its queue.
    // A failed write, truncated output, or a different worker failure keeps
    // the original Host retry policy.
    if ((result.exitCode != 1 && result.exitCode != 4) ||
        result.output.find("WORKER_OUTPUT_TRUNCATED") != std::string::npos) return false;
    constexpr std::string_view prefix = "NETWORK_RETRY_JOB: ";
    bool queued = false, waiting = false, unresolved = false;
    std::string_view lines(result.output);
    while (!lines.empty()) {
        const auto newline = lines.find('\n');
        auto line = lines.substr(0, newline);
        if (newline == std::string_view::npos) lines = {};
        else lines.remove_prefix(newline + 1);
        if (line.ends_with('\r')) line.remove_suffix(1);
        if (line.starts_with("NETWORK_RETRY_QUEUE_UNAVAILABLE:")) return false;
        if (line.starts_with("NETWORK_RETRY_JOB:")) {
            if (queued || !line.starts_with(prefix)) return false;
            const auto id = line.substr(prefix.size());
            if (id.size() != 64 || id.find_first_not_of("0123456789abcdef") != std::string_view::npos) return false;
            queued = true;
        } else if (line == "NETWORK_RETRY_WAKE_MODE: event-driven-no-polling") {
            if (waiting) return false;
            waiting = true;
        } else if ((result.exitCode == 1 && line == "FAILURE_KIND: network-unavailable") ||
                   (result.exitCode == 4 && line == "STEAM_ID_RESOLVED: false")) {
            unresolved = true;
        }
    }
    return queued && waiting && unresolved;
}

static void requireSuccess(const ProcessResult& result);
static json readSteamAddCompletion(const ProcessResult& result, const fs::path& outputPath, const json& target) {
    requireSuccess(result);
    std::string receipt, line;
    unsigned count = 0;
    std::istringstream lines(result.output);
    while (std::getline(lines, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.starts_with("STEAM_ADD_RESULT_RECEIPT:")) { receipt = line; ++count; }
    }
    const std::string prefix = "STEAM_ADD_RESULT_RECEIPT: sha256-v1:";
    if (result.output.find("WORKER_OUTPUT_TRUNCATED") != std::string::npos || count != 1 ||
        !receipt.starts_with(prefix) || receipt.size() != prefix.size() + 64 ||
        receipt.find_first_not_of("0123456789abcdef", prefix.size()) != std::string::npos)
        throw std::runtime_error("加入 Steam 子进程已结束，但完成回执未确认；请刷新游戏库核对，勿重复加入。");
    const auto account = jsonStringOr(target, "accountId");
    std::vector<fs::path> candidates{outputPath};
    if (!account.empty()) {
        std::string token = account;
        for (auto& ch : token) if (!std::isalnum(static_cast<unsigned char>(ch)) && ch != '-' && ch != '_') ch = '_';
        candidates.push_back(g_dataRoot / L"state" / toWide("last-steam-add-" + token + ".json"));
    }
    candidates.push_back(g_dataRoot / L"state" / L"last-steam-add.json");
    for (const auto& candidate : candidates) {
        const auto document = readHostDiscoveryState(candidate, json::object());
        if (!document.contains("schemaVersion") || !document["schemaVersion"].is_number_integer() || document["schemaVersion"] != json(1) ||
            jsonStringOr(document,"mode") != "steam-library-add-commit" ||
            !document.contains("committed") || !document["committed"].is_boolean() ||
            (!document["committed"].get<bool>() && jsonStringOr(document,"reason") != "nothing-ready-to-add") ||
            !isPlanForCurrentLibrary(document,target) || (!account.empty() && jsonStringOr(document,"accountId") != account)) continue;
        const auto actual = fs::path(toWide(jsonStringOr(document,"shortcutsVdf")));
        const auto expected = jsonStringOr(target,"shortcutsVdf"), root = jsonStringOr(target,"steamRoot");
        if (actual.empty() || (!expected.empty() && !samePath(actual,fs::path(toWide(expected)))) ||
            (!root.empty() && !samePath(actual.parent_path().parent_path().parent_path().parent_path(),fs::path(toWide(root))))) continue;
        const auto digest = custom_steam_library::plan_receipt::addCompletionDigest(document);
        if (!digest.empty() && receipt == prefix + digest) return document;
    }
    // This is result-readback uncertainty, never permission to replay a write.
    throw std::runtime_error("Steam 已完成本次加入处理，但结果记录未能确认；请刷新游戏库核对，勿重复加入。");
}

// A completed write is never retried merely because one result publication failed.
// Reuse the original bounded result files and completion digest semantics.
static json readSteamActionCompletion(const ProcessResult& result,const fs::path& outputPath,const json& target,bool refresh) {
    requireSuccess(result);
    const std::string token=refresh?"STEAM_REFRESH_RESULT_RECEIPT:":"STEAM_DELETE_RESULT_RECEIPT:";
    const auto prefix=token+" sha256-v1:";std::string line,receipt;unsigned count=0;
    std::istringstream lines(result.output);
    while(std::getline(lines,line)){if(!line.empty()&&line.back()=='\r')line.pop_back();if(line.starts_with(token)){receipt=line;++count;}}
    const auto uncertain=[&](){return std::runtime_error(std::string("Steam 已处理本次")+(refresh?"图片刷新":"删除")+"，但完成结果未能确认；请刷新游戏库核对，勿重复操作。");};
    if(result.output.find("WORKER_OUTPUT_TRUNCATED")!=std::string::npos||count!=1||!receipt.starts_with(prefix)||receipt.size()!=prefix.size()+64||receipt.find_first_not_of("0123456789abcdef",prefix.size())!=std::string::npos)throw uncertain();
    const auto global=g_dataRoot/L"state"/(refresh?L"last-steam-artwork-refresh.json":L"last-steam-delete.json");
    for(const auto& candidate:{outputPath,global}){
        const auto document=readHostDiscoveryState(candidate,json::object());
        if(!document.contains("schemaVersion")||!document["schemaVersion"].is_number_integer()||document["schemaVersion"]!=json(1)||jsonStringOr(document,"mode")!=(refresh?"steam-artwork-refresh":"steam-library-delete-commit")||
            !document.contains("committed")||!document["committed"].is_boolean()||!document["committed"].get<bool>()||
            !document.contains("items")||!document["items"].is_array()||!steamPlanMatchesTarget(document,target)||
            (!refresh&&!isPlanForCurrentLibrary(document,target)))continue;
        if(jsonStringOr(document,"accountId").empty()||jsonStringOr(document,"shortcutsVdf").empty())continue;
        const auto digest=custom_steam_library::plan_receipt::addCompletionDigest(document);
        if(!digest.empty()&&receipt==prefix+digest)return document;
    }
    throw uncertain();
}

struct NativeSteamArtworkTarget {
    json record = json::object();
    int64_t appId = 0;
    std::vector<std::pair<std::string, fs::path>> grids;
};

static int64_t positiveIntegerTextHost(const std::string& text) {
    if (text.empty() || text.size() > 20 ||
        !std::all_of(text.begin(), text.end(), [](unsigned char ch) { return std::isdigit(ch); })) return 0;
    try {
        const auto value = std::stoll(text);
        return value > 0 ? value : 0;
    } catch (...) {
        return 0;
    }
}

static bool isNativeSteamRecord(const json& value);

static bool nativeSteamRecordMatchesExecutable(const json& value, const fs::path& executable) {
    if (!value.is_object()) return false;
    if (!isNativeSteamRecord(value)) return false;
    const auto native = jsonObjectOr(value, "nativeSteam");
    const std::array<std::string, 4> fields = {
        jsonStringOr(value, "primaryExecutable"),
        jsonStringOr(value, "nativeSteamExecutable"),
        jsonStringOr(native, "executablePath"),
        jsonStringOr(native, "executable")
    };
    return std::any_of(fields.begin(), fields.end(), [&](const auto& field) {
        return !field.empty() && samePath(executable, fs::path(toWide(field)));
    });
}

static bool isNativeSteamRecord(const json& value) {
    if (!value.is_object()) return false;
    const auto native = jsonObjectOr(value, "nativeSteam");
    return jsonBoolOr(value, "steamNative", false) ||
        jsonStringOr(value, "contentType") == "steam-native" ||
        jsonStringOr(value, "steamOwnership") == "native-steam" ||
        jsonBoolOr(native, "steamNative", false) ||
        jsonStringOr(native, "ownership") == "native-steam";
}

static int64_t nativeSteamAppIdFromRecord(const json& value) {
    const auto native = jsonObjectOr(value, "nativeSteam");
    for (const auto* key : {"nativeSteamAppId", "steamStoreAppId", "storefrontAppId"}) {
        const auto number = jsonIntegerOr(value, key, 0);
        if (number > 0) return number;
        const auto text = positiveIntegerTextHost(jsonStringOr(value, key));
        if (text > 0) return text;
    }
    for (const auto* key : {"appId", "steamAppId"}) {
        const auto number = jsonIntegerOr(native, key, 0);
        if (number > 0) return number;
        const auto text = positiveIntegerTextHost(jsonStringOr(native, key));
        if (text > 0) return text;
    }
    return 0;
}

static std::optional<json> nativeSteamRecordForExecutable(const fs::path& executable) {
    const auto library = readJson(g_dataRoot / L"state" / L"library-scan.json", json::object());
    if (const auto games = library.find("games"); games != library.end() && games->is_array()) {
        for (const auto& game : *games) {
            if (!isNativeSteamRecord(game)) continue;
            const auto primary = jsonStringOr(game, "primaryExecutable");
            if (!primary.empty() && samePath(fs::path(toWide(primary)), executable)) return game;
        }
        return std::nullopt;  // A cached row cannot revive a retired primary.
    }
    const auto plan = readJson(workspacePlanPath(), json::object());
    if (isPlanForCurrentLibrary(plan)) for (const auto& item : plan["items"])
        if (nativeSteamRecordMatchesExecutable(item, executable)) return item;
    return std::nullopt;
}

static bool nativeSteamManifestMatches(const json& item, const fs::path& directory, int appId);

// A scan-confirmed native cover is identified by Steam's installation, not by
// a guessed executable (and never by the editable storefront/search AppID).
static json requireNativeCoverRecord(const json& arguments) {
    const auto appId = positiveIntegerTextHost(jsonStringOr(arguments, "nativeSteamAppId"));
    const auto directory = fs::path(toWide(jsonStringOr(arguments, "gameDirectory")));
    if (appId <= 0 || appId > INT_MAX || !directory.is_absolute() || !fs::is_directory(directory) ||
        !jsonStringOr(arguments, "executable").empty())
        throw std::runtime_error("缺少有效的原生 Steam 封面目标");
    const auto scan = readJson(g_dataRoot / L"state" / L"library-scan.json", json::object());
    std::optional<json> matched;
    for (const auto& row : jsonArrayOr(scan, "games")) {
        if (!isScannedNativeSteamGame(row) || jsonBoolOr(row, "nativeSteamScanUnconfirmed", false) ||
            jsonIntegerOr(row, "nativeSteamAppId", 0) != appId ||
            !samePath(directory, fs::path(toWide(jsonStringOr(row, "gameDirectory"))))) continue;
        if (matched) throw std::runtime_error("原生 Steam 封面目标存在冲突，请刷新游戏库");
        matched = row;
    }
    if (!matched || !nativeSteamManifestMatches(*matched, directory, static_cast<int>(appId)))
        throw std::runtime_error("原生 Steam 安装清单已改变或未确认，请刷新游戏库");
    return *matched;
}

static constexpr std::array editorArtworkSlots{"cover","long","wallpaper"};
static json editorArtworkSlot(const json& row,const char* slot) {
    const auto value=[](const json& object,const char* name){
        const auto field=object.find(name);return field==object.end()?json(nullptr):*field;
    };
    auto asset=value(row,slot);
    if(asset.is_object())asset.erase("available"); // UI availability is not a saved choice.
    return {{"policy",value(jsonObjectOr(row,"artworkProtection"),slot)}, {"asset",std::move(asset)},
        {"legacy",value(jsonObjectOr(row,"artwork"),slot)},
        {"revision",std::string_view(slot)=="wallpaper"?value(row,"wallpaperSourceRevision"):json(nullptr)}};
}

static json requireWorkspaceEditorTarget(const json& arguments,const fs::path& executable,const std::set<std::wstring>* exclusiveAliases=nullptr) {
    const fs::path directory(toWide(jsonStringOr(arguments,"gameDirectory")));
    if(!directory.is_absolute()||!executable.is_absolute())throw std::runtime_error("缺少有效的游戏编辑目标");
    const auto scan=readJson(g_dataRoot/L"state"/L"library-scan.json",json::object());
    json matched;
    const auto dirKey=hostRootLexicalKey(directory),exeKey=hostRootLexicalKey(executable);
    for(const auto& row:jsonArrayOr(scan,"games")){
        const fs::path dir(toWide(jsonStringOr(row,"gameDirectory"))),primary(toWide(jsonStringOr(row,"primaryExecutable")));
        const bool ownsDir=dir.is_absolute()&&hostRootLexicalKey(dir)==dirKey;
        const auto primaryKey=primary.is_absolute()?hostRootLexicalKey(primary):std::wstring{};
        const bool ownsExe=primaryKey==exeKey;
        if(exclusiveAliases&&!ownsDir&&exclusiveAliases->contains(primaryKey))
            throw std::runtime_error("游戏分类 EXE 别名同时属于另一张卡片，请刷新后重试。");
        if(!ownsDir&&!ownsExe)continue;
        if(!ownsDir||!ownsExe||!matched.is_null()||jsonBoolOr(row,"nativeSteamScanUnconfirmed",false))
            throw std::runtime_error("游戏编辑目标已变化，请重新打开编辑后再保存");
        matched=row;
    }
    if(matched.is_null())throw std::runtime_error("游戏编辑目标已不在当前库存");
    return matched;
}

static json editorArtworkBaseline(const json& overrides,const fs::path& executable,const std::string& appId,
                                  const json& slots) {
    auto candidates=json::object();
    std::string canonical;
    if(!executable.empty()){
        const auto key=normalizedPathKey(executable),lexical=hostRootLexicalKey(executable);
        canonical=toUtf8(key);
        const auto items=overrides.find("items");
        if(items!=overrides.end()&&items->is_object())for(const auto& [spelling,row]:items->items()){
            if(!row.is_object()||spelling.find('\0')!=std::string::npos)continue;
            const fs::path path(toWide(spelling));
            if(!path.is_absolute())continue;
            const auto candidate=hostRootLexicalKey(path);
            if(candidate==key||candidate==lexical)candidates[spelling]=row;
        }
        // Use the same legacy-slot projection as the editor's existing snapshot.
        auto view=custom_steam_library::config::projectLegacyArtworkSlots(json{{"items",std::move(candidates)}},toWide,toUtf8);
        candidates=std::move(view["items"]);
    }
    const auto covers=overrides.find("nativeCovers");
    const auto native=appId.empty()||covers==overrides.end()?json::object():jsonObjectOr(*covers,appId.c_str());
    const json empty=editorArtworkSlot(json::object(),"cover");
    auto baseline=json::object();
    for(const auto* slot:editorArtworkSlots)if(slots.contains(slot)){
        auto rows=json::object();
        for(const auto& [name,row]:candidates.items()){
            auto value=editorArtworkSlot(row,slot);
            if(value!=empty)rows[name]=std::move(value);
        }
        // A name-only save may materialize an identical canonical record.
        const auto direct=rows.find(canonical);
        if(direct!=rows.end()&&std::any_of(rows.begin(),rows.end(),[&](const json& value){return &value!=&*direct&&value==*direct;}))rows.erase(direct);
        baseline[slot]={{"rows",std::move(rows)},{"native",editorArtworkSlot(native,slot)}};
    }
    return baseline;
}

static NativeSteamArtworkTarget locateNativeSteamArtworkTarget(const json& record) {
    NativeSteamArtworkTarget target;
    target.record = record;
    target.appId = nativeSteamAppIdFromRecord(target.record);
    if (target.appId <= 0) return target;

    json accountDocument = readJson(g_dataRoot / L"state" / L"steam-accounts.json", json::object());
    auto accounts = jsonArrayOr(accountDocument, "accounts");
    std::set<std::wstring> seen;
    auto appendAccountGrids = [&](const json& values) {
        for (const auto& account : values) {
            const auto shortcutsText = jsonStringOr(account, "shortcutsVdf");
            if (shortcutsText.empty()) continue;
            const auto grid = fs::path(toWide(shortcutsText)).parent_path() / L"grid";
            std::error_code error;
            if (!fs::is_directory(grid, error)) continue;
            const auto key = normalizedPathKey(grid);
            if (!seen.insert(key).second) continue;
            auto accountId = jsonStringOr(account, "accountId", "native");
            if (accountId.empty()) accountId = "native";
            target.grids.push_back({accountId, grid});
        }
    };
    appendAccountGrids(accounts);
    // A portable YeManCC data directory may contain an account path from a
    // different machine.  Re-discover Steam accounts when that cached path no
    // longer resolves instead of treating the stale cache as authoritative.
    if (target.grids.empty()) appendAccountGrids(jsonArrayOr(readSteamAccounts(), "accounts"));

    // A plan generated before account discovery can still carry the exact
    // grid directory used for previews.  Keep it as a portable fallback.
    const auto gridText = jsonStringOr(target.record, "nativeSteamGridDirectory");
    if (!gridText.empty()) {
        const auto grid = fs::path(toWide(gridText));
        std::error_code error;
        if (fs::is_directory(grid, error) && seen.insert(normalizedPathKey(grid)).second) {
            target.grids.push_back({"native", grid});
        }
    }
    return target;
}

static std::vector<fs::path> nativeSteamArtworkFiles(
    const fs::path& grid, const std::string& stem) {
    std::vector<fs::path> result;
    std::error_code error;
    if (!fs::is_directory(custom_steam_library::ioPath(grid), error) || error)
        throw std::runtime_error("无法读取原生 Steam 素材目录：" + toUtf8(grid.wstring()));
    fs::directory_iterator entries(custom_steam_library::ioPath(grid), error), end;
    if (error) throw std::runtime_error("无法枚举原生 Steam 素材目录：" + toUtf8(grid.wstring()));
    for (; entries != end; entries.increment(error)) {
        if (error) break;
        const auto& entry = *entries;
        if (!entry.is_regular_file(error)) { if (error) break; continue; }
        if (toUtf8(entry.path().stem().wstring()) == stem && supportedArtworkFile(entry.path()))
            result.push_back(grid / entry.path().filename());
    }
    if (error) throw std::runtime_error("原生 Steam 素材枚举未完成，未继续写入：" + toUtf8(grid.wstring()));
    return result;
}

static std::string nativeSteamArtworkStem(int64_t appId, const std::string& type) {
    const auto id = std::to_string(appId);
    if (type == "cover") return id + "p";
    if (type == "long") return id;
    if (type == "wallpaper") return id + "_hero";
    return {};
}

static void backupNativeSteamArtworkFile(const fs::path& source, const fs::path& directory,const std::function<bool()>& current={}) {
    requireHostDataRootReady();
    requireWorkspaceWritePower(current);
    std::error_code error;
    fs::create_directories(custom_steam_library::ioPath(directory), error);
    if (error) throw std::runtime_error("无法创建原生 Steam 素材备份目录");
    const auto destination = directory / source.filename();
    copyHostFileAtomic(source,destination,current);
}

struct NativeSteamArtworkEdit {
    std::string type;
    fs::path source;
    bool clear = false;
};

static bool nativeArtworkFilesEqual(const fs::path& left, const fs::path& right) {
    std::error_code error;
    const auto a = fs::file_size(custom_steam_library::ioPath(left), error);
    if (error) return false;
    const auto b = fs::file_size(custom_steam_library::ioPath(right), error);
    if (error || a != b) return false;
    std::ifstream first(custom_steam_library::ioPath(left), std::ios::binary);
    std::ifstream second(custom_steam_library::ioPath(right), std::ios::binary);
    if (!first || !second) return false;
    std::array<char, 65536> x{}, y{};
    while (first && second) {
        first.read(x.data(), x.size()); second.read(y.data(), y.size());
        if (first.gcount() != second.gcount() ||
            !std::equal(x.begin(), x.begin() + first.gcount(), y.begin())) return false;
    }
    return first.eof() && second.eof() && !first.bad() && !second.bad();
}

// One synchronous editor write owns this bounded set of native files. Backups
// are durable; staging belongs only to this object. No startup replay or timer.
class NativeSteamArtworkWrite {
    struct Change {
        fs::path path, backup, replacement;
        bool existed = false, applied = false;
    };
    std::vector<Change> changes_;
    std::vector<std::pair<fs::path, std::string>> observedSlots_;
    std::vector<std::unique_ptr<HostStagedFile>> stages_;
    fs::path backupRoot_;
    const bool* configurationActivated_ = nullptr;
    bool committed_ = false, rollbackAttempted_ = false;
    bool durable() const { return committed_ || (configurationActivated_ && *configurationActivated_); }
    void verifyObservedFile(const Change& change) const {
        std::error_code error;
        const bool exists = fs::exists(custom_steam_library::ioPath(change.path), error);
        const bool expected = change.applied ? !change.replacement.empty() : change.existed;
        const auto& accepted = change.applied ? change.replacement : change.backup;
        if (error || exists != expected || (expected && !nativeArtworkFilesEqual(change.path, accepted)))
            throw std::runtime_error("原生 Steam 素材在准备后发生变化，已停止保存，请刷新后重试：" + toUtf8(change.path.wstring()));
    }
    void verifyObservedSlot(const fs::path& grid, const std::string& stem) const {
        std::set<std::wstring> expected, current;
        for (const auto& change : changes_) {
            if (!samePath(change.path.parent_path(), grid) || toUtf8(change.path.stem().wstring()) != stem) continue;
            if (change.applied ? !change.replacement.empty() : change.existed)
                expected.insert(normalizedPathKey(change.path));
        }
        for (const auto& path : nativeSteamArtworkFiles(grid, stem)) current.insert(normalizedPathKey(path));
        if (current != expected)
            throw std::runtime_error("原生 Steam 素材文件列表在准备后发生变化，已停止保存，请刷新后重试：" + toUtf8(grid.wstring()));
    }
    void verifyObservedState() const {
        // Include initially empty clear slots; a new extension is still a change.
        for (const auto& [grid, stem] : observedSlots_) verifyObservedSlot(grid, stem);
        for (const auto& change : changes_) verifyObservedFile(change);
    }
    void rollback() {
        if (durable() || rollbackAttempted_) return;
        rollbackAttempted_ = true;
        std::string failures;
        for (auto it = changes_.rbegin(); it != changes_.rend(); ++it) {
            auto& change = *it;
            if (!change.applied) continue;
            try {
                std::error_code error;
                const bool exists = fs::exists(custom_steam_library::ioPath(change.path), error);
                if (error) throw std::runtime_error("cannot inspect rollback target");
                if (change.existed && nativeArtworkFilesEqual(change.path, change.backup)) {
                    change.applied = false; continue;
                }
                if (!change.existed && !exists) { change.applied = false; continue; }
                // An intervening editor's different bytes are not ours to undo.
                if ((change.replacement.empty() && exists) ||
                    (!change.replacement.empty() && !nativeArtworkFilesEqual(change.path, change.replacement)))
                    throw std::runtime_error("native artwork changed after this write");
                if (change.existed) copyHostFileAtomic(change.backup, change.path);
                else {
                    fs::remove(custom_steam_library::ioPath(change.path), error);
                    if (error) throw std::runtime_error("cannot remove uncommitted native artwork");
                }
                change.applied = false;
            } catch (...) {
                if (!failures.empty()) failures += "; ";
                failures += toUtf8(change.path.wstring());
            }
        }
        if (!failures.empty()) throw std::runtime_error("原生 Steam 素材恢复未完成，请勿重复保存。备份：" +
            toUtf8(backupRoot_.wstring()) + "；未恢复文件：" + failures);
    }
public:
    NativeSteamArtworkWrite(const NativeSteamArtworkTarget& target,
        const std::vector<NativeSteamArtworkEdit>& edits, const bool* activated = nullptr,const std::function<bool()>& current={})
        : configurationActivated_(activated) {
        requireHostDataRootReady();
        requireWorkspaceWritePower(current);
        if (target.appId <= 0 || target.grids.empty() || edits.empty())
            throw std::runtime_error("未找到原生 Steam 的本地 grid 目录；请先登录 Steam 后重试");
        if (hostSteamRunning()) {
            throw std::runtime_error("原生 Steam 素材写入需要先关闭 Steam；请先退出 Steam 后再保存编辑内容");
        }
        const auto token = ymcc::media::randomId();
        backupRoot_ = g_dataRoot / L"backups" / L"native-steam-grid" / toWide(token) / toWide(std::to_string(target.appId));
        const auto stageRoot = g_dataRoot / L"cache" / L"native-steam-artwork-write";
        std::set<std::wstring> destinations;
        for (const auto& edit : edits) {
            const auto stem = nativeSteamArtworkStem(target.appId, edit.type);
            if (stem.empty()) throw std::runtime_error("原生 Steam 素材类型不受支持");
            fs::path staged;
            if (!edit.clear) {
                std::error_code error;
                if (!fs::is_regular_file(custom_steam_library::ioPath(edit.source), error) || error || !supportedArtworkFile(edit.source))
                    throw std::runtime_error("手动素材必须是本地 JPG、PNG、WEBP、BMP 或 ICO 文件");
                stages_.push_back(std::make_unique<HostStagedFile>());
                stages_.back()->path = stageRoot / (toWide(token + "-" + edit.type) + edit.source.extension().wstring());
                copyHostFileAtomic(edit.source,stages_.back()->path,current);
                staged = stages_.back()->path;
            }
            for (size_t gridIndex = 0; gridIndex < target.grids.size(); ++gridIndex) {
                const auto& [account, grid] = target.grids[gridIndex];
                const auto existing = nativeSteamArtworkFiles(grid, stem);
                observedSlots_.push_back({grid, stem});
                const auto backup = backupRoot_ / toWide(safeArtworkSegment(account) + "-" + std::to_string(gridIndex));
                const auto destination = edit.clear ? fs::path{} : grid / (toWide(stem) + staged.extension().wstring());
                for (const auto& path : existing) backupNativeSteamArtworkFile(path,backup,current);
                if (!edit.clear) {
                    if (!destinations.insert(normalizedPathKey(destination)).second)
                        throw std::runtime_error("原生 Steam 素材目标重复，未写入");
                    const auto previous = std::find_if(existing.begin(), existing.end(), [&](const auto& path) { return samePath(path, destination); });
                    changes_.push_back({destination, previous == existing.end() ? fs::path{} : backup / previous->filename(), staged, previous != existing.end(), false});
                }
                for (const auto& path : existing) {
                    if (!edit.clear && samePath(path, destination)) continue;
                    if (!destinations.insert(normalizedPathKey(path)).second)
                        throw std::runtime_error("原生 Steam 素材目标重复，未写入");
                    changes_.push_back({path, backup / path.filename(), {}, true, false});
                }
            }
        }
    }
    void write(const std::function<void()>& commit,const std::function<bool()>& current={}) {
        try {
            requireWorkspaceWritePower(current);
            verifyObservedState();
            if (hostSteamRunning()) {
                throw std::runtime_error("原生 Steam 素材写入需要先关闭 Steam；请先退出 Steam 后再保存编辑内容");
            }
            for (auto& change : changes_) {
                verifyObservedSlot(change.path.parent_path(), toUtf8(change.path.stem().wstring()));
                verifyObservedFile(change);
                requireWorkspaceWritePower(current);
                if (!change.replacement.empty()) {
                    copyHostFileAtomic(change.replacement,change.path,current);
                    change.applied = true;
                } else {
                    std::error_code error;
                    change.applied = fs::remove(custom_steam_library::ioPath(change.path), error);
                    if (error) throw std::runtime_error("原生 Steam 旧素材清理失败：" + toUtf8(change.path.wstring()));
                }
            }
            verifyObservedState();
            requireWorkspaceWritePower(current);
            commit();
            committed_ = true;
        } catch (...) {
            const auto primary = std::current_exception();
            try { rollback(); }
            catch (const std::exception& recovery) {
                std::string original = "原生 Steam 素材保存失败";
                try { std::rethrow_exception(primary); } catch (const std::exception& error) { original = error.what(); } catch (...) {}
                throw std::runtime_error(original + "；" + recovery.what());
            }
            std::rethrow_exception(primary);
        }
    }
    bool changed() const noexcept {
        return std::any_of(changes_.begin(),changes_.end(),[](const auto& change){return change.applied;});
    }
    ~NativeSteamArtworkWrite() noexcept {
        if (!durable() && !rollbackAttempted_) {
            try { rollback(); }
            catch (const std::exception& error) { appendUiError({{"type","native-artwork-rollback-failed"},{"error",error.what()}}); }
            catch (...) { }
        }
    }
};

static void writeNativeSteamArtwork(const NativeSteamArtworkTarget& target,
    const std::string& type, const std::string& sourceText, bool clear) {
    ymcc::steamoffline::Guard offline;
    if (!offline) throw std::runtime_error("Steam 文件正在处理，请稍后重试（错误码：" + std::to_string(offline.error()) + "）");
    HostDataTransaction transaction;
    NativeSteamArtworkWrite write(target, {{type, fs::path(toWide(sourceText)), clear}});
    write.write([] {});
}

static void requireSuccess(const ProcessResult& result) {
    if (result.exitCode != 0) {
        if (result.exitCode==ERROR_CANCELLED&&result.output=="media-power-superseded")
            throw std::runtime_error("media-power-superseded");
        if (result.output.find("TASK_CANCELLED") != std::string::npos) {
            throw std::runtime_error("任务已取消，残留事务将在下次打开时自动清理");
        }
        if (result.output.find("原子输出文件激活失败") != std::string::npos) {
            throw std::runtime_error(result.output);
        }
        if (result.output.find("错误：隔离任务超时") != std::string::npos) {
            throw std::runtime_error("隔离任务超时，残留事务将在下次打开时自动清理");
        }
        if (result.output.find("No library roots are configured") != std::string::npos) {
            throw std::runtime_error("还没有配置游戏库扫描目录；请点击“添加扫描目录”，或重新打开游戏库完成首次自动发现。 ");
        }
        throw std::runtime_error(result.output.empty() ? "隔离任务失败" : "隔离任务失败：" + result.output);
    }
}

static json describeWorkspaceMediaEntry(ymcc::media::Store& store,json entry) {
    if(entry.contains("asset")&&!entry.value("deleted",false))entry["previewUrl"]=mappedDataUrl(store.assetPath(entry["asset"]));
    if(entry.contains("assets"))for(const auto* slot:{"static","dynamic"})if(entry["assets"].contains(slot))
        entry[std::string(slot)+"PreviewUrl"]=mappedDataUrl(store.assetPath(entry["assets"][slot]));
    return entry;
}

static void adjustProjectedSteamPlanCount(json& summary, const char* field, int delta) {
    if (!summary.is_object()) summary = json::object();
    const bool artwork = std::string_view(field) == "needsMinimumArtwork";
    const bool legacyArtwork = artwork && summary.contains("needsArtwork");
    const auto count = jsonIntegerOr(summary, field, legacyArtwork ? jsonIntegerOr(summary, "needsArtwork", 0) : 0);
    const auto next = (std::max)(int64_t{0}, int64_t{count} + delta);
    summary[field] = next;
    if (legacyArtwork) summary["needsArtwork"] = next;
}

// Cached plans still record Steam membership, but an earlier identity cannot
// override a newer explicit selection. This changes only the returned snapshot.
static void applyManualIdentitySelectionToPlan(json& plan, const json& overrides) {
    const auto records = overrides.find("items");
    if (!overrides.is_object() || records == overrides.end() || !records->is_object()) return;
    const bool constrained = std::any_of(records->cbegin(), records->cend(), [](const json& value) {
        return value.is_object() && (value.contains("steamId") || value.contains("igdbId") || jsonBoolOr(value, "idCleared", false));
    });
    if (!constrained || !plan.is_object() || !plan.contains("items") || !plan["items"].is_array()) return;
    ManualArtworkOverrideLookup manualLookup(overrides);
    for (auto& item : plan["items"]) {
        if (!item.is_object() || jsonBoolOr(item, "steamNative", false) || jsonStringOr(item, "status") == "steam-native") continue;
        const auto manual = manualLookup.find(jsonStringOr(item, "primaryExecutable"));
        if (!manual.contains("steamId") && !manual.contains("igdbId") && !jsonBoolOr(manual, "idCleared", false)) continue;
        const auto app = jsonIntegerOr(item, "steamStoreAppId", jsonIntegerOr(item, "storefrontAppId", jsonIntegerOr(item, "appId", 0)));
        // A deliberately ID-less import remains eligible for manual import.
        if (app <= 0) continue;
        json match{{"appId", app}};
        for (const auto* field : {"matchedContentAppId", "baseGameAppId", "identityKind", "igdbId"}) if (item.contains(field)) match[field] = item[field];
        if (custom_steam_library::steamIdentityMatchesManualSelection(match, manual)) continue;
        const auto status = jsonStringOr(item, "status");
        const auto name = jsonStringOr(item, "steamShortcutName", jsonStringOr(item, "directoryName",
            toUtf8(fs::path(toWide(jsonStringOr(item, "gameDirectory"))).filename().wstring())));
        discardSteamPlanIdentity(item, name);
        item["identityStatus"] = "needs-confirmation";
        item["steamVerificationStatus"] = "needs-confirmation";
        if (status == "ready-to-add" || status == "ready-not-selected" || status == "needs-minimum-artwork") {
            item["status"] = "waiting-steam-verification";
            item["reason"] = "manual-steam-id-selection-changed";
            auto& summary = plan["summary"];
            const auto bump = [&](const char* field, int delta) { adjustProjectedSteamPlanCount(summary, field, delta); };
            bump(status == "ready-to-add" ? "readyToAdd" : status == "ready-not-selected" ? "readyNotSelected" : "needsMinimumArtwork", -1);
            bump("needsIdentity", 1);bump("needsSteamVerification", 1);
        }
    }
}

// Advisory pages read current state after identity publication. Project only
// unresolved current cards from the cache already loaded by this read; do not
// rebuild the plan, search manifests again or infer Steam membership here.
static bool artworkPreviewIsTemporary(const json& previews, const char* slot) {
    const auto preview = previews.find(slot);
    return preview != previews.end() && jsonBoolOr(*preview, "previewOnlyManualFallback", false);
}

static bool artworkPreviewIsPublishable(const json& previews, const char* slot) {
    const auto preview = previews.find(slot);
    return preview != previews.end() && !jsonBoolOr(*preview, "previewOnlyManualFallback", false) && !jsonStringOr(*preview, "url").empty();
}

static bool hasTemporaryStaticArtworkPreview(const json& previews) {
    return artworkPreviewIsTemporary(previews, "tall") || artworkPreviewIsTemporary(previews, "long") ||
        artworkPreviewIsTemporary(previews, "hero");
}

static void projectResolvedIdentityIntoPendingPlan(json& snapshot) {
    auto& plan = snapshot["steamPlan"];
    const auto identities = snapshot.find("resolvedIdentities");
    if (!plan.is_object() || !plan.contains("items") || !plan["items"].is_array() ||
        identities == snapshot.end() || !identities->is_object() || identities->empty()) return;
    const bool pending = std::any_of(plan["items"].cbegin(), plan["items"].cend(), [](const json& item) {
        const auto status = jsonStringOr(item, "status");
        return !steamPlanItemAlreadyOwned(item) && (status == "waiting-steam-verification" || status == "needs-steam-verification" || status == "needs-identity-confirmation" || status == "needs-identity-and-artwork");
    });
    if (!pending) return;
    const auto library = snapshot.find("library");
    if (library == snapshot.end() || !library->is_object()) return;
    std::unordered_map<std::wstring, std::unordered_set<std::wstring>> currentDirectories;
    for (const auto& game : jsonArrayOr(*library, "games")) {
        const auto exe = jsonStringOr(game, "primaryExecutable"), directory = jsonStringOr(game, "gameDirectory");
        if (exe.empty() || directory.empty() || jsonStringOr(game, "status") != "ready" ||
            jsonBoolOr(game, "steamNative", false) || jsonBoolOr(game, "unrecognizedTool", false) ||
            jsonStringOr(game, "contentType") == "steam-native" || jsonStringOr(game, "contentType") == "non-game") continue;
        currentDirectories[normalizedPathKey(fs::path(toWide(exe)))].insert(normalizedPathKey(fs::path(toWide(directory))));
    }
    const auto overrides = jsonObjectOr(snapshot, "manualOverrides");
    ManualArtworkOverrideLookup manualLookup(overrides);
    for (auto& item : plan["items"]) {
        if (!item.is_object() || steamPlanItemAlreadyOwned(item)) continue;
        const auto status = jsonStringOr(item, "status");
        if (status != "waiting-steam-verification" && status != "needs-steam-verification" && status != "needs-identity-confirmation" && status != "needs-identity-and-artwork") continue;
        if (jsonIntegerOr(item, "steamStoreAppId", jsonIntegerOr(item, "storefrontAppId", jsonIntegerOr(item, "appId", 0))) > 0) continue;
        const auto exe = jsonStringOr(item, "primaryExecutable"), directory = jsonStringOr(item, "gameDirectory");
        if (exe.empty() || directory.empty()) continue;
        const auto key = normalizedPathKey(fs::path(toWide(exe)));
        const auto current = currentDirectories.find(key);
        if (current == currentDirectories.end() || !current->second.contains(normalizedPathKey(fs::path(toWide(directory))))) continue;
        const auto identity = identities->find(toUtf8(key));
        const auto manual = manualLookup.find(exe);
        if (identity == identities->end() || !identity->is_object() || jsonBoolOr(manual, "idCleared", false) ||
            !custom_steam_library::verifiedSteamIdentityMatch(*identity) ||
            !custom_steam_library::steamIdentityMatchesManualSelection(*identity, manual)) continue;
        const auto appId = jsonIntegerOr(*identity, "steamAppId", jsonIntegerOr(*identity, "storefrontAppId", jsonIntegerOr(*identity, "appId", 0)));
        if (appId <= 0) continue;
        for (const auto* field : {"appId", "steamAppId", "canonicalAppId", "localAppId", "requestedAppId", "baseGameAppId", "matchedContentAppId", "igdbId",
                 "identityStatus", "steamVerificationStatus", "metadataVerificationStatus", "resolverVersion", "identityKind", "contentRelation", "identitySource", "identityConfidence", "identityTrust", "primaryProvider",
                 "year", "releaseYear", "releaseDate", "displayName", "metadataGameSignal", "resolverRefreshRecommended", "reason"}) item.erase(field);
        for (const auto* field : {"baseGameAppId", "matchedContentAppId", "igdbId", "identityStatus", "steamVerificationStatus", "metadataVerificationStatus", "resolverVersion", "identityKind", "contentRelation", "primaryProvider", "year", "releaseYear", "releaseDate", "displayName"})
            if (identity->contains(field)) item[field] = (*identity)[field];
        item["steamStoreAppId"] = appId;
        item["storefrontAppId"] = appId;
        item["formalName"] = jsonStringOr(*identity, "formalName", jsonStringOr(*identity, "displayName", jsonStringOr(item, "directoryName")));
        item["identitySource"] = "resolved-identity-cache";
        const auto previews = jsonObjectOr(item, "artworkPreview");
        const auto ready = [&](const char* slot) { return artworkPreviewIsPublishable(previews, slot); };
        const bool tall = ready("tall"), hero = ready("hero"), minimum = tall && hero;
        auto artwork = jsonObjectOr(item, "artwork");
        artwork["tall"] = tall;artwork["long"] = ready("long");artwork["hero"] = hero;artwork["minimumComplete"] = minimum;
        item["artwork"] = std::move(artwork);
        item["artworkFallbackComplete"] = minimum;
        const bool selected = jsonBoolOr(item, "selectedForAdd", true);
        item["status"] = !minimum ? "needs-minimum-artwork" : selected ? "ready-to-add" : "ready-not-selected";
        auto& summary = plan["summary"];
        const auto bump = [&](const char* field, int delta) { adjustProjectedSteamPlanCount(summary, field, delta); };
        bump("needsIdentity", -1);bump("needsSteamVerification", -1);
        bump(!minimum ? "needsMinimumArtwork" : selected ? "readyToAdd" : "readyNotSelected", 1);
    }
}

// Reconcile cached non-owned rows with the current artwork without reopening
// identity or Steam membership. A temporary portrait/hero is not ready to add.
static void projectCompletedArtworkIntoPendingPlan(json& snapshot) {
    auto& plan = snapshot["steamPlan"];
    if (!plan.is_object() || !plan.contains("items") || !plan["items"].is_array() ||
        !std::any_of(plan["items"].cbegin(), plan["items"].cend(), [](const json& item) {
            if (steamPlanItemAlreadyOwned(item)) return false;
            const auto status = jsonStringOr(item, "status");
            if (status == "needs-minimum-artwork") return true;
            if (status != "ready-to-add" && status != "ready-not-selected") return false;
            if (item.contains("invalidatedManualArtworkRecovery")) return true;
            const auto previews = item.find("artworkPreview");
            return previews != item.end() && hasTemporaryStaticArtworkPreview(*previews);
        })) return;
    std::unordered_map<std::wstring, std::unordered_set<std::wstring>> currentDirectories;
    for (const auto& game : jsonArrayOr(jsonObjectOr(snapshot, "library"), "games")) {
        const auto exe = jsonStringOr(game, "primaryExecutable"), directory = jsonStringOr(game, "gameDirectory");
        if (exe.empty() || directory.empty() || jsonStringOr(game, "status") != "ready" ||
            jsonBoolOr(game, "steamNative", false) || jsonBoolOr(game, "unrecognizedTool", false) ||
            jsonStringOr(game, "contentType") == "steam-native" || jsonStringOr(game, "contentType") == "non-game") continue;
        currentDirectories[normalizedPathKey(fs::path(toWide(exe)))].insert(normalizedPathKey(fs::path(toWide(directory))));
    }
    const auto overrides = jsonObjectOr(snapshot, "manualOverrides");
    ManualArtworkOverrideLookup manualLookup(overrides);
    for (auto& item : plan["items"]) {
        const auto status = jsonStringOr(item, "status");
        if (steamPlanItemAlreadyOwned(item) || (status != "needs-minimum-artwork" && status != "ready-to-add" && status != "ready-not-selected") ||
            jsonStringOr(item, "identityStatus") != "verified" || jsonStringOr(item, "steamVerificationStatus") != "steam-verified") continue;
        const json empty = json::object();
        const auto objectField = [&](const char* field) -> const json& {
            const auto it = item.find(field);
            return it != item.end() && it->is_object() ? *it : empty;
        };
        const auto& invalidated = objectField("invalidatedManualArtworkRecovery");
        const auto& previews = objectField("artworkPreview");
        if (previews.empty() && invalidated.empty()) continue;
        const bool temporary = hasTemporaryStaticArtworkPreview(previews);
        if (status != "needs-minimum-artwork" && !temporary && invalidated.empty()) continue;
        const auto appId = jsonIntegerOr(item, "steamStoreAppId", jsonIntegerOr(item, "storefrontAppId", jsonIntegerOr(item, "appId", 0)));
        if (appId <= 0 || appId > 2147483647) continue;
        const auto exe = jsonStringOr(item, "primaryExecutable"), directory = jsonStringOr(item, "gameDirectory");
        if (exe.empty() || directory.empty()) continue;
        const auto current = currentDirectories.find(normalizedPathKey(fs::path(toWide(exe))));
        if (current == currentDirectories.end() || !current->second.contains(normalizedPathKey(fs::path(toWide(directory))))) continue;
        auto identity = item;identity["appId"] = appId;
        const auto manual = manualLookup.find(exe);
        if (!custom_steam_library::steamIdentityMatchesManualSelection(identity, manual)) continue;
        auto artwork = jsonObjectOr(item, "artwork");
        const auto protection = jsonObjectOr(manual, "artworkProtection");
        const auto ready = [&](const char* type) {
            if (jsonStringOr(protection, custom_steam_library::config::staticArtworkSlot(type)) == "deleted") return false;
            if (artworkPreviewIsPublishable(previews, type)) return true;
            return !invalidated.empty() && !invalidated.contains(type) && !previews.contains(type) && jsonBoolOr(artwork, type, false);
        };
        const bool tall = ready("tall"), hero = ready("hero"), longArtwork = ready("long"), minimum = tall && hero;
        if (!minimum && !temporary && invalidated.empty()) continue;
        artwork["tall"] = tall;artwork["hero"] = hero;artwork["long"] = longArtwork;artwork["minimumComplete"] = minimum;
        if (temporary || !invalidated.empty()) {
            const auto settled = [&](const char* slot, const char* type, bool publishable) {
                return publishable || artworkPreviewIsTemporary(previews, type) || jsonStringOr(protection, slot) == "deleted";
            };
            artwork["automaticSlotsComplete"] = settled("cover", "tall", tall) && settled("long", "long", longArtwork) &&
                settled("wallpaper", "hero", hero);
        }
        item["artwork"] = std::move(artwork);item["artworkFallbackComplete"] = minimum;
        const bool selected = jsonBoolOr(item, "selectedForAdd", true);
        const std::string next = !minimum ? "needs-minimum-artwork" : status != "needs-minimum-artwork" ? status :
            selected ? "ready-to-add" : "ready-not-selected";
        if (status == next) continue;
        item["status"] = next;
        auto& summary = plan["summary"];
        const auto counter = [](const std::string& s) {
            return s == "needs-minimum-artwork" ? "needsMinimumArtwork" : s == "ready-to-add" ? "readyToAdd" : "readyNotSelected";
        };
        const auto oldCounter = counter(status), nextCounter = counter(next);
        adjustProjectedSteamPlanCount(summary, oldCounter, -1);
        adjustProjectedSteamPlanCount(summary, nextCounter, 1);
    }
}

static std::string packagedShortcutLauncherHash(const fs::path& root);

static json workspaceSnapshot(
    bool refreshPlan,
    const json& requestedTarget = json::object(),
    const BackgroundJob& backgroundJob = nullptr,
    bool refreshNativeArtwork = false,
    const json* verifiedAddCompletion = nullptr,const ScrapePower* planPower=nullptr) {
    if(!hostDataRootReadiness().ready)return hostReadOnlyDataRootSnapshot();
    requireSteamPlanPower(planPower);
    json snapshot;
    if (refreshPlan) {
        // This is package metadata only; the worker verifies the binary on admission.
        static const bool shortcutLifetimeApplyAvailable = [] {
            try { return !packagedShortcutLauncherHash(g_labRoot).empty(); }
            catch (const std::exception&) { return false; }
        }();
        snapshot["shortcutLifetimeApplyAvailable"] = shortcutLifetimeApplyAvailable;
    }
    snapshot["config"] = readJson(g_dataRoot / L"config" / L"library-config.json", json::object());
    snapshot["manualOverrides"] = readArtworkOverrides();
    // Availability is UI metadata only; never rewrite user overrides here.
    if (!snapshot["manualOverrides"].is_object()) snapshot["manualOverrides"] = {{"items", json::object()}};
    auto& manualItems = snapshot["manualOverrides"]["items"];
    if (manualItems.is_object()) for (auto& [key, item] : manualItems.items()) {
        if (!item.is_object()) continue;
        for (const auto* type : {"cover", "long", "wallpaper"}) {
            if (!item.contains(type) || !item[type].is_object()) continue;
            const auto source = hostManifestArtworkSource(item[type]);
            item[type]["available"] = !source.empty();
            if (!source.empty()) {
                const auto path=toUtf8(source.wstring());
                if(jsonStringOr(item[type],"portableFile")!=path){
                    const auto stored=item[type].find("portableFile");
                    item[type]["editorStoredPortableFile"]=stored==item[type].end()?json(nullptr):*stored;
                    item[type]["portableFile"]=path;
                }
            }
        }
    }
    attachFailureCandidates(snapshot);
    attachResolvedIdentityCache(snapshot);
    try {snapshot["gameMedia"]=ymcc::media::Store(g_dataRoot).snapshot();for(auto& entry:snapshot["gameMedia"]["entries"]){if(entry.contains("asset")&&!entry.value("deleted",false))entry["previewUrl"]=mappedDataUrl(ymcc::media::Store(g_dataRoot).assetPath(entry["asset"]));if(entry.contains("assets"))for(const auto* slot:{"static","dynamic"})if(entry["assets"].contains(slot))entry[std::string(slot)+"PreviewUrl"]=mappedDataUrl(ymcc::media::Store(g_dataRoot).assetPath(entry["assets"][slot]));}}catch(const std::exception& e){snapshot["gameMedia"]={{"entries",json::object()},{"error",e.what()}};}
    snapshot["mediaDownloads"] = ymcc::media::downloads::Queue(g_dataRoot).snapshot();
    snapshot["library"] = readJson(g_dataRoot / L"state" / L"library-scan.json", json{{"games", json::array()}});
    auto& launchProjection=snapshot["launchConfigurations"]=json::object();
    const auto launchConfigurations=custom_steam_library::launch_file::indexSavedLaunchConfigurations(snapshot["manualOverrides"],toWide);
    for (const auto* section : {"games", "unscannedGames", "missingGames"}) {
        const bool projectLaunch=std::string_view(section)=="games" && !launchConfigurations.empty();
        snapshot["library"][section] = custom_steam_library::uniqueExecutableInventory(
            jsonArrayOr(snapshot["library"], section), [&](const std::string& path) {
                const auto key=normalizedPathKey(fs::path(toWide(path)));
                if(projectLaunch)if(const auto saved=launchConfigurations.find(key);saved!=launchConfigurations.end())
                    launchProjection[path]=saved->second.value;
                return toUtf8(key);
            });
    }
    // Ordinary state refreshes must stay local and fast. Steam account
    // discovery is an explicit command/plan operation, not part of every
    // manual edit or artwork refresh.
    snapshot["steamAccounts"] = readJson(
        g_dataRoot / L"state" / L"steam-accounts.json",
        json{{"schemaVersion", 1}, {"accounts", json::array()}});
    const auto selectedTarget = steamTargetSnapshot();
    // A matching cached plan already has direct artwork paths. Build the local
    // fallback only when selected, avoiding a full manifest search per game.
    const auto localFallbackPlan = [&] { return buildLocalSteamPlanSnapshot(snapshot); };
    if (verifiedAddCompletion) {
        // Project the verified current account through the usual display layers.
        // Detailed account results travel once, in the unchanged command receipt.
        json display = json::object();
        for (const auto& [key, value] : verifiedAddCompletion->items()) {
            if (key != "accountResults") display[key] = value;
        }
        snapshot["steamPlan"] = std::move(display);
        snapshot["steamPlanSource"] = "verified-steam-add-completion";
        snapshot["steamPlanError"] = nullptr;
    } else if (refreshPlan) {
        auto target = requestedTarget.empty() ? selectedTarget : requestedTarget;
        const auto cancelled = [&] {
            return g_shuttingDown.load() ||
                (backgroundJob ? backgroundJob->cancelRequested.load() : g_cancelRequested.load());
        };
        // Account discovery is detached from the ordinary local snapshot, but
        // every explicit plan refresh should publish its result to the UI.
        // This distinguishes no Steam, no signed-in userdata account, and an
        // installed account whose shortcuts.vdf is still empty.
        bool accountDiscoveryFailed = false;
        if (jsonStringOr(target, "selectionMode") == "all-steam-accounts" || target.empty()) {
            const char* failureReason = nullptr;
            json discoveredAccounts;
            try { discoveredAccounts=readSteamAccounts(json::array(),backgroundJob,&failureReason,planPower); }
            catch (const SteamPlanPowerRevoked&) { throw; }
            catch (...) {
                requireSteamPlanPower(planPower);
                if (!hostDataRootReadiness().ready) return hostReadOnlyDataRootSnapshot();
                failureReason = cancelled() ? nullptr : "worker-exception";
                discoveredAccounts = failedSteamAccountReport();
            }
            requireSteamPlanPower(planPower);
            snapshot["steamAccounts"] = discoveredAccounts;
            accountDiscoveryFailed = jsonStringOr(discoveredAccounts, "steamStatus") == "error";
            if (accountDiscoveryFailed) recordSteamPlanRefreshFailure("account-discovery", failureReason);
        }
        if (!accountDiscoveryFailed && (target.empty() || jsonStringOr(target, "selectionMode") == "all-steam-accounts") &&
            jsonStringOr(target, "accountId").empty() && jsonStringOr(target, "steamRoot").empty() &&
            jsonStringOr(target, "shortcutsVdf").empty()) {
            const auto account = defaultSteamPlanAccount(snapshot["steamAccounts"], true);
            if (!account.empty()) {
                target["accountId"] = jsonStringOr(account, "accountId");
                target["steamRoot"] = jsonStringOr(account, "steamRoot");
                if (!jsonStringOr(account, "readError").empty()) {
                    accountDiscoveryFailed = true;
                    snapshot["steamAccounts"]["steamStatus"] = "error";
                    snapshot["steamAccounts"]["error"] = "上次使用的 Steam 账户暂时无法读取，已保留当前状态，未切换账户。";
                    requireSteamPlanPower(planPower);
                    rememberSteamPlanReadTarget(target, selectedTarget);
                }
            }
        }
        requireSteamPlanPower(planPower);
        if (accountDiscoveryFailed) {
            // An unconfirmed account scan cannot select a default account for
            // a new plan or erase the detection error. Keep display data only;
            // a later explicit refresh can resume after discovery succeeds.
            const auto cached = newestCachedSteamPlan(selectedTarget.empty());
            snapshot["steamPlan"] = cached.source.empty() ? localFallbackPlan() : cached.document;
            snapshot["steamPlanSource"] = cached.source.empty()
                ? "local-scrape-fallback" : toUtf8(cached.source.wstring());
            snapshot["steamPlanError"] = jsonStringOr(snapshot["steamAccounts"], "error",
                "Steam 账户检测未完成，请重新检测。");
        } else {
            if (!planPower) rememberSteamPlanReadTarget(target,selectedTarget);
            std::vector<std::wstring> arguments = {L"--plan-add-library-to-steam"};
            const auto targetArguments = steamTargetArguments(target);
            arguments.insert(arguments.end(), targetArguments.begin(), targetArguments.end());
            arguments.push_back(L"--output");
            arguments.push_back(workspacePlanPath().wstring());
            if(planPower){arguments.push_back(L"--workspace-plan-power");arguments.push_back(toWide(planPower->publication));}
            // Plan generation is read-only and may touch Steam files.  Keep the
            // snapshot path bounded so a slow/disconnected Steam install cannot
            // hold the UI request forever; the newest matching cached plan is
            // returned below when this worker times out or fails.
            auto* cancelFlag = backgroundJob ? &backgroundJob->cancelRequested : nullptr;
            auto* activeProcess = backgroundJob ? &backgroundJob->activeProcess : nullptr;
            ProcessResult result;
            bool workerException = false;
            try { result=runWorkerBounded(arguments,kLocalScanWorkerTimeoutMs,cancelFlag,activeProcess,
                planPower?planPower->worker:std::function<bool()>{}); }
            catch (...) {
                if (!hostDataRootReadiness().ready) return hostReadOnlyDataRootSnapshot();
                if (cancelled()) result.exitCode = ERROR_CANCELLED;
                else workerException = true;
            }
            requireSteamPlanWorkerResult(planPower,result);
            if (result.exitCode == 0) {
                const auto refreshed = readJson(workspacePlanPath(), json::object());
                const auto failureReason = !isPlanForCurrentLibrary(refreshed) ? "plan-not-current"
                    : !steamPlanMatchesTarget(refreshed, target) ? "plan-target-mismatch"
                    : !planReplyMatchesDocument(result, refreshed) ? steamRefreshWorkerFailure(result) : nullptr;
                requireSteamPlanPower(planPower);
                if (!failureReason) {
                    if (planPower) rememberSteamPlanReadTarget(target,selectedTarget);
                    snapshot["steamPlan"] = refreshed;
                    snapshot["steamPlanSource"] = toUtf8(workspacePlanPath().wstring());
                    snapshot["steamPlanError"] = nullptr;
                } else {
                    recordSteamPlanRefreshFailure("plan-receipt", failureReason);
                    const auto cached = newestCachedSteamPlan(selectedTarget.empty(),target);
                    snapshot["steamPlan"] = cached.source.empty() ? localFallbackPlan() : cached.document;
                    snapshot["steamPlanSource"] = cached.source.empty()
                        ? "local-scrape-fallback" : toUtf8(cached.source.wstring());
                    snapshot["steamPlanError"] = "Steam 计划回执未确认或内容已变化，已保留缓存，请重新检测。";
                }
            } else {
                recordSteamPlanRefreshFailure("plan-worker", workerException ? "worker-exception" : steamRefreshWorkerFailure(result));
                // Keep the newest matching read-only plan visible when a local
                // re-plan fails.  The batch plan is eligible only before the UI
                // has selected a target, so it can never replace a per-account or
                // per-selection plan.
                const auto cached = newestCachedSteamPlan(selectedTarget.empty(),target);
                snapshot["steamPlan"] = cached.source.empty() ? localFallbackPlan() : cached.document;
                snapshot["steamPlanSource"] = cached.source.empty()
                    ? "local-scrape-fallback" : toUtf8(cached.source.wstring());
                constexpr std::string_view receiptPrefixes[] = {
                    "STEAM_ADD_", "STEAM_ACCOUNT:", "STEAM_SHORTCUTS:", "STEAM_RELOAD_REQUIRED:",
                    "STEAM_PLAN_RECEIPT:", "OUTPUT:", "WORKER_OUTPUT_TRUNCATED"
                };
                const auto detail = steamWorkerErrorText(result.output, receiptPrefixes);
                snapshot["steamPlanError"] = result.exitCode != ERROR_CANCELLED && detail.empty()
                    ? "Steam 计划刷新失败，请重新检测。" : detail;
            }
        }
    } else {
        const auto cached = newestCachedSteamPlan(selectedTarget.empty());
        // Local rendering must not count as a successful shortcuts re-read.
        snapshot["steamPlanCacheOnly"] = true;
        snapshot["steamPlan"] = cached.source.empty() ? localFallbackPlan() : cached.document;
        snapshot["steamPlanSource"] = cached.source.empty()
            ? "local-scrape-fallback" : toUtf8(cached.source.wstring());
        snapshot["steamPlanError"] = nullptr;
    }
    if (snapshot["steamPlanSource"] != "local-scrape-fallback")
        projectScannedNativeSteamRows(snapshot["steamPlan"], snapshot["library"]);
    snapshot["steamPlan"]["items"] = custom_steam_library::uniqueExecutableInventory(
        jsonArrayOr(snapshot["steamPlan"], "items"), [](const std::string& path) {
            return toUtf8(normalizedPathKey(fs::path(toWide(path))));
        });
    applyManualIdentitySelectionToPlan(snapshot["steamPlan"], snapshot["manualOverrides"]);
    attachWorkspaceArtwork(snapshot["steamPlan"], snapshot["steamAccounts"], refreshNativeArtwork);
    projectResolvedIdentityIntoPendingPlan(snapshot);
    projectCompletedArtworkIntoPendingPlan(snapshot);
    snapshot["taskRunning"] = g_taskRunning.load();
    snapshot["backgroundTaskRunning"] = backgroundLibraryTaskRunning();
    {
        std::lock_guard<std::mutex> lock(g_scrapeStateMutex);
        snapshot["scrape"] = g_scrapeState;
    }
    snapshot["dataRoot"] = toUtf8(g_dataRoot.wstring());
    requireSteamPlanPower(planPower);
    return snapshot;
}

static json workspaceSnapshotAfterSteamWrite(const json& target,const BackgroundJob& job,const ScrapePower& power) {
    bool revoked=false;
    try {
        requireSteamPlanPower(&power);
        auto next=workspaceSnapshot(true,target,job,false,nullptr,&power);
        std::set<std::wstring> directories;
        for (const auto& row : jsonArrayOr(jsonObjectOr(next, "library"), "games")) {
            const auto value = jsonStringOr(row, "gameDirectory");
            if (!value.empty()) directories.insert(normalizedPathKey(fs::path(toWide(value))));
        }
        const auto selected = jsonArrayOr(target, "selectedGameDirectories");
        if (!jsonBoolOr(next, "readOnly") && std::all_of(selected.begin(), selected.end(), [&](const json& directory) {
            return directory.is_string() && directories.contains(normalizedPathKey(fs::path(toWide(directory.get<std::string>()))));
        })) {
            requireSteamPlanPower(&power);
            return next;
        }
    } catch (const SteamPlanPowerRevoked&) {
        revoked=true;
    } catch (const std::exception&) {
        // The account receipts have already been verified. A view failure cannot revoke them.
    }
    return {{"dataRoot", toUtf8(g_dataRoot.wstring())}, {"steamWriteViewUnavailable", true},
        {"steamPlanError", revoked ? "已收到 Steam 写入回执；睡眠状态变化取消了列表刷新，请重新刷新核对。"
                                   : "已收到 Steam 写入回执，但游戏库列表暂时无法读取。"}};
}

static void prepareMissingLibraryData() {
    std::vector<std::wstring> arguments = {
        L"-NoProfile", L"-ExecutionPolicy", L"Bypass", L"-File",
        (g_labRoot / L"prepare-library-for-steam.ps1").wstring()
    };
    requireSuccess(runProcess(L"powershell.exe", arguments));
}

static bool automaticScrapingEnabled() {
    const auto config = readJson(g_dataRoot / L"config" / L"library-config.json", json::object());
    return jsonBoolOr(config, "automaticScrapingEnabled", true);
}
static json manualArtworkOverrideForExecutable(const json& overrides, const std::string& executable) {
    return ManualArtworkOverrideLookup(overrides).find(executable);
}
static void preserveResolvedLaunchWhenMaterializingEditorOverride(const json& overrides,const fs::path& executable,
                                                                 const std::string& key,json& row) {
    const auto launch=row.find("launchConfiguration");
    if(launch==row.end())return;
    const auto& items=overrides.at("items");
    const auto existing=items.find(key);
    if(existing!=items.end()&&existing->is_object())return;
    // A canonical copy must not make one of several conflicting legacy launch choices authoritative.
    namespace launchFile=custom_steam_library::launch_file;
    const auto configurations=launchFile::indexSavedLaunchConfigurations(overrides,toWide);
    const auto saved=configurations.find(launchFile::launchOverridePathKey(executable));
    if(!launch->is_object()||saved==configurations.end()||saved->second.value!=*launch)row.erase(launch);
}
static bool manualArtworkProtected(const json& overrides, const std::string& executable) {
    const auto item = manualArtworkOverrideForExecutable(overrides, executable);
    const auto policy = jsonObjectOr(item, "artworkProtection");
    // Only a game with every UI slot deliberately controlled by the user can
    // skip automatic artwork. One manual cover must not block its background.
    for (const auto* type : {"cover", "long", "wallpaper"}) {
        if (jsonStringOr(policy, type) != "deleted" && hostManifestArtworkSource(jsonObjectOr(item, type)).empty()) return false;
    }
    return true;
}

static constexpr int kAutomaticIdentityWorkerRetries = 3;
static constexpr int64_t kAutomaticIdentityRetryBaseMs = 30000;
static constexpr int64_t kAutomaticIdentityRetryMaxMs = 10 * 60 * 1000;
static constexpr int64_t kAutomaticIdentitySuccessCooldownMs = 30 * 60 * 1000;

static constexpr int64_t automaticIdentityFailureDelayMs(int64_t attempts) {
    if (attempts <= 7) {
        const auto exponent = (std::clamp)(attempts, int64_t{1}, int64_t{7}) - 1;
        return (std::min)(kAutomaticIdentityRetryMaxMs, kAutomaticIdentityRetryBaseMs * (int64_t{1} << exponent));
    }
    return (std::min)(int64_t{21600000}, int64_t{1800000} << (std::min)(attempts - 8, int64_t{4}));
}

static bool automaticIdentityCacheExists(const std::string& executable) {
    try {
        const auto cachePath = g_dataRoot / L"cache" / L"identity" /
            toWide(safeArtworkSegment(toUtf8(normalizedPathKey(fs::path(toWide(executable)))) ) + ".json");
        std::error_code error;
        return fs::is_regular_file(cachePath, error) && !error;
    } catch (...) {
        return false;
    }
}

static bool automaticIdentityAttempted(const json& overrides, const std::string& executable) {
    // Attempt writers use this exact key. Legacy display/artwork aliases may
    // sort before it, but must not hide the current automatic retry record.
    json item;
    if (overrides.is_object()) {
        const auto items = overrides.find("items");
        if (items != overrides.end() && items->is_object()) {
            const auto key = toUtf8(normalizedPathKey(fs::path(toWide(executable))));
            const auto canonical = items->find(key);
            if (canonical != items->end() && canonical->is_object() &&
                (canonical->contains("automaticIdentityAttemptedAt") ||
                 canonical->contains("automaticIdentityRetryAfterAt"))) item = *canonical;
        }
    }
    if (!item.is_object()) item = manualArtworkOverrideForExecutable(overrides, executable);
    if (!item.is_object()) return false;
    // Success cooldown only applies while its durable identity cache exists.
    if (jsonStringOr(item, "automaticIdentityLastStatus") == "completed" &&
        !automaticIdentityCacheExists(executable)) return false;
    const auto retryAt = jsonIntegerOr(item, "automaticIdentityRetryAfterAt", 0);
    if (retryAt > unixTimeMsHost()) return true;
    // Older configuration files only have automaticIdentityAttemptedAt.  Keep
    // their old suppression behavior for a short cooldown, then allow the
    // improved retry policy to take over instead of abandoning the game.
    const auto attemptedAt = jsonIntegerOr(item, "automaticIdentityAttemptedAt", 0);
    return attemptedAt > 0 && attemptedAt + kAutomaticIdentityRetryBaseMs > unixTimeMsHost();
}
static void markAutomaticIdentityAttempt(const std::string& executable,
    const BackgroundJob& itemJob = nullptr, const BackgroundJob& ownerJob = nullptr,const std::function<bool()>& current={}) {
    // Only the read/modify/write transaction is protected.  Do not use the
    // task boundary as a lock for the whole weak-network scrape job: manual
    // edits and Steam commit commands must remain available while scraping.
    std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
    if ((itemJob && !jobIsCurrent(g_scrapeQueueGenerations, itemJob)) ||
        scrapeExecutableRemoved(ownerJob, backgroundExecutableKey(executable))) return;
    const auto path = g_dataRoot / L"config" / L"manual-overrides.json";
    HostDataTransaction configTransaction;

    auto overrides = readJson(path, json{{"schemaVersion", 1}, {"items", json::object()}});
    if (!overrides.is_object()) overrides = json::object();
    overrides["schemaVersion"] = 1;
    if (!overrides.contains("items") || !overrides["items"].is_object()) overrides["items"] = json::object();
    auto& item = overrides["items"][toUtf8(normalizedPathKey(fs::path(toWide(executable))))];
    if (!item.is_object()) item = json::object();
    const auto attempts = (std::clamp)(jsonIntegerOr(item, "automaticIdentityAttemptCount", 0), int64_t{0}, int64_t{999999});
    const auto now = unixTimeMsHost();
    item["automaticIdentityAttemptedAt"] = unixTimeMsHost();
    item["automaticIdentityAttemptCount"] = attempts + 1;
    item["automaticIdentityRetryAfterAt"] = now + kAutomaticIdentityRetryBaseMs;
    item["automaticIdentityLastStatus"] = "running";
    item["automaticIdentityAttemptSource"] = "new-game-first-pass";
    item["updatedAt"] = now;
    writeJsonWithLocalBackup(path,overrides,false,nullptr,nullptr,current);

    configTransaction.release();
}

static void recordAutomaticIdentityResult(
    const std::string& executable, bool success, const std::string& error = {},
    const BackgroundJob& itemJob = nullptr, const BackgroundJob& ownerJob = nullptr,const std::function<bool()>& current={}) {
    std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
    if ((itemJob && !jobIsCurrent(g_scrapeQueueGenerations, itemJob)) ||
        scrapeExecutableRemoved(ownerJob, backgroundExecutableKey(executable))) return;
    const auto path = g_dataRoot / L"config" / L"manual-overrides.json";
    HostDataTransaction configTransaction;

    auto overrides = readJson(path, json{{"schemaVersion", 1}, {"items", json::object()}});
    if (!overrides.is_object()) overrides = json::object();
    overrides["schemaVersion"] = 1;
    if (!overrides.contains("items") || !overrides["items"].is_object()) {
        overrides["items"] = json::object();
    }
    auto& item = overrides["items"][toUtf8(normalizedPathKey(fs::path(toWide(executable))))];
    if (!item.is_object()) item = json::object();
    const auto attempts = jsonIntegerOr(item, "automaticIdentityAttemptCount", 1);
    const auto now = unixTimeMsHost();
    const auto delay = success ? kAutomaticIdentitySuccessCooldownMs : automaticIdentityFailureDelayMs(attempts);
    item["automaticIdentityAttemptedAt"] = now;
    item["automaticIdentityLastStatus"] = success ? "completed" : "failed";
    if (success) item["automaticIdentityAttemptCount"] = 0;
    item["automaticIdentityRetryAfterAt"] = now + delay;
    item["automaticIdentityLastError"] = error.empty() ? json(nullptr) : json(error);
    item["updatedAt"] = now;
    writeJsonWithLocalBackup(path,overrides,false,nullptr,nullptr,current);

    configTransaction.release();
}

// Forward declarations for the non-blocking open-library pipeline.
static bool startLibraryPipeline(bool allowFirstRunDefaults, ScrapePower power);
static bool startScrapeQueue(bool forceManual,bool continueAfterBusy,ScrapePower power);
static bool startManualIdentifyTask(const json& arguments,std::function<bool()> current={},std::function<bool()> workerCurrent={},std::string publication={},json selection={});
static json startIdentitySearchTask(const json& arguments,std::function<bool()> current={},std::function<bool()> workerCurrent={},std::string publication={});
static void startArtworkTask(uint64_t id, std::string command, json arguments,
    std::shared_ptr<const custom_steam_library::workspacePower::CommandPermit> mediaPower={});
static void startNetworkWakeTask(uint64_t id,ScrapePower power);
static void postPipelineEvent(const std::string& event, json payload = json::object(),
    const std::function<bool()>& identitySearchPower = {}) noexcept;
static void postWorkspaceMediaProgress(const fs::path& root) noexcept;
static json identitySearchCandidatesFromDirectory(const fs::path& outputDirectory);
static json identitySearchCachedCandidates(const fs::path& executable, const std::string& query = {});
static json commitToAllSteamAccounts(const json& requestedTarget,const ScrapePower* power=nullptr,
    const std::function<void()>& beforeCommit={});
static json deleteFromAllSteamAccounts(const json& requestedTarget, bool requireAllReadable = false,
    const std::function<void()>& beforeCommit = {}, const std::function<void()>& steamRemovalCommitted = {},
    const ScrapePower* power=nullptr);

static ProcessResult runSteamTransactionWorker(std::vector<std::wstring> args,const ScrapePower* power,bool commit) {
    requireSteamPlanPower(power);
    if(!power)return runWorker(args);
    args.insert(args.end(),{L"--workspace-plan-power",toWide(power->publication)});
    // Only preparations can be killed on revocation. The committing worker
    // fences activation itself and owns readback/rollback once it starts.
    auto result=commit?runWorker(args):runWorkerBounded(args,kWorkerDefaultTimeoutMs,nullptr,nullptr,power->worker);
    if(!commit)requireSteamPlanWorkerResult(power,result);
    else if(steamPlanWorkerPowerRevoked(result))throw SteamPlanPowerRevoked();
    return result;
}
static void collectIdentitySearchCandidates(const json& value, std::vector<json>& output, const std::string& providerHint = {});

static bool firstRunDefaultScanPending() {
    const auto config = readJson(g_dataRoot / L"config" / L"library-config.json", json::object());
    const auto roots = jsonArrayOr(config, "roots");
    // Explicitly clearing the last root is a valid user choice, not first run.
    if (config.value("scanRootsExplicitlyCleared", false)) return false;
    // A zero-root configuration is never a usable completed scan.  Older
    // builds could persist status=completed after discovering no candidates,
    // and then a later open called --scan-library without --first-run-defaults
    // and surfaced the raw worker error.  Treat every empty-root state as
    // retryable; this is local directory discovery only and remains opt-in to
    // network scraping through the existing automaticScrapingEnabled switch.
    return roots.empty() || jsonStringOr(jsonObjectOr(config,"firstRunDefaultScan"),"status")=="running";
}

static std::vector<std::wstring> libraryScanWorkerArguments(bool allowFirstRunDefaults = true) {
    std::vector<std::wstring> arguments = {L"--scan-library"};
    if (allowFirstRunDefaults && firstRunDefaultScanPending())
        arguments.push_back(L"--first-run-defaults");
    return arguments;
}

static ProcessResult runWorkspaceScan(bool allowFirstRunDefaults,const BackgroundJob& job,const ScrapePower& power) {
    requireSteamPlanPower(&power);
    auto args=libraryScanWorkerArguments(allowFirstRunDefaults);
    args.push_back(L"--workspace-scan-power");
    args.push_back(toWide(power.publication));
    auto result=runWorkerBounded(args,kLocalScanWorkerTimeoutMs,job?&job->cancelRequested:nullptr,
        job?&job->activeProcess:nullptr,power.worker);
    requireSteamPlanWorkerResult(&power,result);
    return result;
}

static json readManualGameChange(const ProcessResult& worker,const fs::path& directory,const fs::path& executable) {
    requireSuccess(worker);
    constexpr std::string_view prefix="LIBRARY_GAME_CHANGE_JSON: ";
    const auto start=worker.output.find(prefix);
    const auto invalid=[] { throw std::runtime_error("无法确认游戏配置写入，请刷新后核对。"); };
    if(start==std::string::npos||(start&&worker.output[start-1]!='\n')||worker.output.find(prefix,start+prefix.size())!=std::string::npos)invalid();
    const auto payload=start+prefix.size();
    const auto end=worker.output.find('\n',payload);
    if(end==std::string::npos||end-payload>32768)invalid();
    const auto receipt=json::parse(worker.output.begin()+payload,worker.output.begin()+end,nullptr,false);
    const auto pathMatches=[&](const char* key,const fs::path& expected){
        const auto value=fs::path(toWide(jsonStringOr(receipt,key)));
        if(expected.empty())return receipt.contains(key)&&receipt[key].is_string()&&value.empty();
        return value.is_absolute()&&normalizedPathKey(value)==normalizedPathKey(expected);
    };
    if(!receipt.is_object()||jsonIntegerOr(receipt,"schemaVersion",0)!=1||jsonStringOr(receipt,"operation")!="add"||
       !receipt.contains("changed")||!receipt["changed"].is_boolean()||!pathMatches("dataRoot",g_dataRoot)||
       !pathMatches("gameDirectory",directory)||!pathMatches("executable",executable))invalid();
    return receipt;
}

// A legacy or malformed reply suppresses feedback without undoing accepted work.
static std::optional<bool> readEditorPrimaryChange(const ProcessResult& worker,const fs::path& directory,
                                                  const fs::path& previous,const fs::path& executable) {
    constexpr std::string_view prefix="LIBRARY_EDITOR_PRIMARY_JSON: ";
    const auto start=worker.output.find(prefix);
    if(worker.exitCode||worker.output.find("WORKER_OUTPUT_TRUNCATED")!=std::string::npos||start==std::string::npos||
       (start&&worker.output[start-1]!='\n')||worker.output.find(prefix,start+prefix.size())!=std::string::npos)return std::nullopt;
    const auto payload=start+prefix.size(),end=worker.output.find('\n',payload);
    if(end==std::string::npos||end-payload>32768)return std::nullopt;
    try {
        const auto reply=json::parse(worker.output.begin()+payload,worker.output.begin()+end,nullptr,false);
        if(!reply.is_object()||!reply.contains("schemaVersion")||!reply["schemaVersion"].is_number_integer()||reply["schemaVersion"]!=1||
           !reply.contains("changed")||!reply["changed"].is_boolean())return std::nullopt;
        const auto matches=[&](const char* field,const fs::path& expected){
            const auto value=reply.find(field);
            if(value==reply.end()||!value->is_string())return false;
            const auto& text=value->get_ref<const std::string&>();
            if(expected.empty())return text.empty();
            const fs::path path(toWide(text));
            return path.is_absolute()&&samePath(path,expected);
        };
        if(!matches("dataRoot",g_dataRoot)||!matches("gameDirectory",directory)||
           !matches("previousExecutable",previous)||!matches("executable",executable))return std::nullopt;
        const bool changed=previous.empty()||!samePath(previous,executable);
        if(reply["changed"]!=changed)return std::nullopt;
        return changed;
    } catch(const std::exception&) { return std::nullopt; }
}

static bool gameRemovalFeedbackConfirmed(const ProcessResult& worker,const fs::path& directory,
                                         const json* expectedPrimary,bool manualList) {
    constexpr std::string_view prefix="LIBRARY_GAME_REMOVAL_JSON: ";
    const auto start=worker.output.find(prefix);
    if(worker.exitCode||worker.output.find("WORKER_OUTPUT_TRUNCATED")!=std::string::npos||start==std::string::npos||
       (start&&worker.output[start-1]!='\n')||worker.output.find(prefix,start+prefix.size())!=std::string::npos)return false;
    const auto payload=start+prefix.size(),end=worker.output.find('\n',payload);
    if(end==std::string::npos||end-payload>32768)return false;
    const auto receipt=json::parse(worker.output.begin()+payload,worker.output.begin()+end,nullptr,false);
    if(!receipt.is_object()||!receipt.contains("schemaVersion")||!receipt["schemaVersion"].is_number_integer()||
       receipt["schemaVersion"]!=1||!receipt.contains("expectedPrimary")||
       receipt["expectedPrimary"]!=(expectedPrimary?*expectedPrimary:json(nullptr)))return false;
    const fs::path reportedRoot(toWide(jsonStringOr(receipt,"dataRoot"))),reportedDirectory(toWide(jsonStringOr(receipt,"gameDirectory")));
    if(!reportedRoot.is_absolute()||!reportedDirectory.is_absolute()||!samePath(reportedRoot,g_dataRoot)||
       !samePath(reportedDirectory,directory))return false;
    const auto changed=receipt.find(manualList?"manualDirectoryRemoved":"inventoryRecordRemoved");
    return changed!=receipt.end()&&changed->is_boolean()&&changed->get<bool>();
}

static json changeWorkspaceScanRoot(const json& arguments, bool adding, const std::function<bool()>& current = {}) {
    namespace policy=custom_steam_library::config;
    const auto text=jsonStringOr(arguments,"path");
    const fs::path target(toWide(text));
    if(!custom_steam_library::launch_file::absolutePath(target))
        throw std::runtime_error("扫描目录必须是有效的绝对路径。");
    if(adding&&!fs::is_directory(custom_steam_library::ioPath(target)))
        throw std::runtime_error("扫描根目录不存在");
    HostDataTransaction transaction;
    requireWorkspaceWritePower(current);
    const auto path=g_dataRoot/L"config"/L"library-config.json";
    requireHostDataRootWrite(path);
    const auto source=policy::read(path);
    if((source.exists&&(!source.document||!policy::structurallyValid(*source.document,true)))||
        (!source.exists&&!jsonRecoveryCandidates(path).empty()))
        throw std::runtime_error("当前扫描配置不可写，已保留原文件。请检查配置后重试。");
    bool repaired=false;
    auto config=source.document?policy::normalize(*source.document,true,&repaired):policy::defaults(true);
    if(repaired)throw std::runtime_error("当前扫描配置不完整，已保留原文件。请检查配置后重试。");
    auto& roots=config["roots"];
    const auto key=normalizedPathKey(target);
    const auto matches=[&](const json& root){return normalizedPathKey(fs::path(toWide(root.get_ref<const std::string&>())))==key;};
    const bool present=std::any_of(roots.begin(),roots.end(),matches);
    const bool changed=adding!=present;
    if(changed){
        if(g_cancelRequested.load()||g_shuttingDown.load())throw std::runtime_error("TASK_CANCELLED");
        if(adding)roots.push_back(text);
        else for(auto it=roots.begin();it!=roots.end();) {
            if(matches(*it))it=roots.erase(it);
            else ++it;
        }
        config["scanRootsExplicitlyCleared"]=roots.empty();
        bool activated=false;
        try{writeJsonWithLocalBackup(path,config,true,&activated,&source,current);}
        catch(...){if(!activated)throw;}
    }
    return {{"dataRoot",toUtf8(g_dataRoot.wstring())},{"scanRootChange",{
        {"operation",adding?"add":"remove"},{"path",text},{"changed",changed},
        {"roots",roots},{"explicitlyCleared",config["scanRootsExplicitlyCleared"]}}}};
}

// Match persisted path spellings without probing every configured game on disk.
static std::wstring workspaceBucketPathKey(std::wstring path) {
    std::replace(path.begin(),path.end(),L'/',L'\\');
    if(!path.empty())CharLowerBuffW(path.data(),static_cast<DWORD>(path.size()));
    while(!path.empty()&&path.back()==L'\\')path.pop_back();
    return path;
}

static json changeWorkspaceEditorBucket(const json& arguments,const std::function<bool()>& current) {
    namespace policy=custom_steam_library::config;
    const auto text=jsonStringOr(arguments,"gameDirectory"),bucket=jsonStringOr(arguments,"bucket");
    const auto baseline=jsonStringOr(arguments,"editorExpectedBucket");
    const fs::path directory(toWide(text)),primary(toWide(jsonStringOr(arguments,"expectedPrimary")));
    const auto valid=[](std::string_view value){return value=="auto"||value=="not-in-steam"||value=="unclassified"||value=="non-game";};
    if(!custom_steam_library::launch_file::absolutePath(directory)||(!primary.empty()&&!custom_steam_library::launch_file::absolutePath(primary))||
       !valid(bucket)||!(valid(baseline)||baseline=="in-steam"||baseline=="native-steam"))throw std::runtime_error("游戏分类参数无效");
    const auto directoryKey=workspaceBucketPathKey(directory.wstring()),primaryKey=workspaceBucketPathKey(primary.wstring());
    const auto canonicalKey=workspaceBucketPathKey(normalizedPathKey(directory));
    const auto directKey=toUtf8(directoryKey),directPrimary=toUtf8(primaryKey);
    HostDataTransaction transaction;
    requireWorkspaceWritePower(current);
    const auto file=g_dataRoot/L"config"/L"library-config.json";
    requireHostDataRootWrite(file);
    const auto source=policy::read(file);
    if((source.exists&&(!source.document||!policy::structurallyValid(*source.document,true)))||
       (!source.exists&&!jsonRecoveryCandidates(file).empty()))throw std::runtime_error("当前游戏库配置不可写，已保留原文件。");
    bool repaired=false;
    auto config=source.document?policy::normalize(*source.document,true,&repaired):policy::defaults(true);
    if(repaired)throw std::runtime_error("当前游戏库配置不完整，已保留原文件。");

    auto& rows=config["manualBuckets"];
    const auto persist=[&]{
        bool activated=false;
        try{writeJsonWithLocalBackup(file,config,true,&activated,&source,current);}
        catch(...){if(!activated)throw;}
    };
    if(const auto expected=arguments.find("editorExpectedBucketRows");expected!=arguments.end()){
        const bool primaryBound=jsonBoolOr(arguments,"editorPrimaryBound",false);
        const auto previous=jsonStringOr(arguments,"editorPreviousPrimary");
        const fs::path oldPrimary(toWide(previous));
        if((!primaryBound&&arguments.contains("editorPreviousPrimary"))||!expected->is_object()||primary.empty()||
           (!previous.empty()&&!custom_steam_library::launch_file::absolutePath(oldPrimary)))
            throw std::runtime_error("无法确认游戏分类的路径基线，请重新打开编辑。");
        const auto oldKey=workspaceBucketPathKey(oldPrimary.wstring());
        auto actual=json::object();
        std::vector<std::string> changeable;
        std::set<std::wstring> exclusiveAliases;
        std::map<std::wstring,std::string> aliasValues;
        std::string direct,exeDirect,fallback;
        bool changed=false;
        for(const auto& [key,row]:rows.items()){
            if(key.empty()||key.find('\0')!=std::string::npos)continue;
            const fs::path path(toWide(key));
            const auto folded=workspaceBucketPathKey(path.wstring());
            const bool directoryAlias=folded==directoryKey||folded==canonicalKey;
            const bool newAlias=folded==primaryKey,oldAlias=!oldKey.empty()&&folded==oldKey;
            const auto owner=jsonStringOr(row,"gameDirectory");
            const auto ownerKey=workspaceBucketPathKey(toWide(owner));
            const bool owned=ownerKey==directoryKey||ownerKey==canonicalKey;
            if(!directoryAlias&&!newAlias&&!oldAlias&&!owned)continue;
            const auto value=jsonStringOr(row,"bucket");
            actual[key]={{"gameDirectory",owner},{"bucket",value}};
            if((row.contains("gameDirectory")&&!row["gameDirectory"].is_string())||(!owner.empty()&&!owned)||
               (!directoryAlias&&!owned&&!value.empty()&&value!=bucket))
                throw std::runtime_error("游戏分类归属冲突，请刷新后重试。");
            if(!value.empty()){
                const auto [found,inserted]=aliasValues.try_emplace(folded,value);
                if(!inserted&&found->second!=value)throw std::runtime_error("游戏分类别名配置冲突，请刷新后重试。");
            }
            if(directoryAlias||owned){
                if(!directoryAlias){
                    const auto lexical=hostRootLexicalKey(path);
                    if(!custom_steam_library::launch_file::absolutePath(path)||
                       !custom_steam_library::launch_file::equal(path.extension().native(),L".exe")||
                       !(newAlias||oldAlias||lexical.starts_with(directoryKey+L"\\")||lexical.starts_with(canonicalKey+L"\\")))
                        throw std::runtime_error("无法确认旧游戏分类别名归属，请刷新后重试。");
                    exclusiveAliases.insert(lexical);
                }
                if(!value.empty()&&value!=bucket){changeable.push_back(key);changed=true;}
            }
            if(key==directKey)direct=value;
            if(newAlias&&key==directPrimary)exeDirect=value;
            if(fallback.empty()&&(folded==directoryKey||newAlias))fallback=value;
        }
        const auto current=direct.empty()?(exeDirect.empty()?fallback:exeDirect):direct;
        const auto effective=valid(current)||current=="in-steam"||current=="native-steam"?current:"auto";
        if(*expected!=actual||baseline!=effective)throw std::runtime_error("游戏分类已变化，请重新打开编辑后再保存。");
        if(isNativeSteamRecord(requireWorkspaceEditorTarget(arguments,primary,&exclusiveAliases)))
            throw std::runtime_error("主程序已变为原生 Steam 游戏，请重新打开编辑。");
        changed=changed||effective!=bucket;
        if(changed){
            if(g_cancelRequested.load()||g_shuttingDown.load())throw std::runtime_error("TASK_CANCELLED");
            const auto updatedAt=unixTimeMsHost();
            for(const auto& key:changeable){rows[key]["bucket"]=bucket;rows[key]["updatedAt"]=updatedAt;actual[key]["bucket"]=bucket;}
            auto& row=rows[directKey];
            if(!row.is_object())row=json::object();
            row["gameDirectory"]=text;row["bucket"]=bucket;row["source"]="user";row["updatedAt"]=updatedAt;
            actual[directKey]={{"gameDirectory",text},{"bucket",bucket}};
            config["updatedAt"]=updatedAt;
            persist();
        }
        return {{"saved",true},{"editorBucketChanged",changed},{"editorBucketSave",{{"gameDirectory",text},
            {"previousExecutable",previous},{"primaryExecutable",toUtf8(primary.wstring())},{"bucket",bucket},{"rows",std::move(actual)}}}};
    }
    std::string direct,exeDirect,fallback;
    std::vector<std::string> owned;
    for(const auto& [key,row]:rows.items()){
        if(key.empty()||key.find('\0')!=std::string::npos)continue;
        const auto folded=workspaceBucketPathKey(toWide(key));
        const bool visibleDirectory=folded==directoryKey,exeMatch=!primaryKey.empty()&&folded==primaryKey;
        if(!visibleDirectory&&!exeMatch&&folded!=canonicalKey)continue;
        const auto value=jsonStringOr(row,"bucket");
        const auto owner=workspaceBucketPathKey(toWide(jsonStringOr(row,"gameDirectory")));
        const bool explicitOwner=owner==directoryKey||owner==canonicalKey;
        // An EXE row with no proved owner can also apply to another card.
        if(!owner.empty()&&!explicitOwner&&(visibleDirectory||folded==canonicalKey))
            throw std::runtime_error("游戏分类归属冲突，请刷新后重试。");
        if(exeMatch&&!visibleDirectory&&folded!=canonicalKey&&!explicitOwner){
            if(!value.empty()&&value!=bucket)throw std::runtime_error("游戏分类归属冲突，请刷新后重试。");
        }else owned.push_back(key);
        if(key==directKey)direct=value;
        if(exeMatch&&key==directPrimary)exeDirect=value;
        if(fallback.empty()&&(visibleDirectory||exeMatch))fallback=value;
    }
    const auto currentBucket=direct.empty()?(exeDirect.empty()?fallback:exeDirect):direct;
    const auto effective=valid(currentBucket)||currentBucket=="in-steam"||currentBucket=="native-steam"?currentBucket:"auto";
    if(effective!=baseline)throw std::runtime_error("游戏分类已变化，请重新打开编辑后再保存。");
    for(const auto& key:owned){
        const auto value=jsonStringOr(rows[key],"bucket");
        if(!value.empty()&&value!=effective)throw std::runtime_error("游戏分类别名配置冲突，请刷新后重试。");
    }
    if(effective==bucket)return {{"saved",true},{"editorBucketChanged",false}};
    if(g_cancelRequested.load()||g_shuttingDown.load())throw std::runtime_error("TASK_CANCELLED");

    // Keep legacy records and unknown fields, but prevent a stale exclusion
    // in a same-card alias from winning in other consumers of this file.
    const auto updatedAt=unixTimeMsHost();
    for(const auto& key:owned){rows[key]["bucket"]=bucket;rows[key]["updatedAt"]=updatedAt;}
    auto& row=rows[directKey];
    if(!row.is_object())row=json::object();
    row["gameDirectory"]=text;row["bucket"]=bucket;row["source"]="user";row["updatedAt"]=updatedAt;
    config["updatedAt"]=updatedAt;
    persist();
    return {{"saved",true},{"editorBucketChanged",true}};
}

// Automatic identity search is a background lane in its own right.  Keep the
// request boundary cheap: it does not walk historical cache/output trees or
// wait for a provider.  Candidates are read from this request's worker output
// when its completion event is posted.  The shared BackgroundJob/generation
// coordinator coalesces repeated requests for the same executable while
// allowing different executables and the library scrape queue to continue
// independently.
static json startIdentitySearchRequest(const json& arguments,std::function<bool()> current={},std::function<bool()> workerCurrent={},std::string publication={}) {
    custom_steam_library::rejectBuiltinExcludedSteamTool(arguments);
    const auto executableText = jsonStringOr(arguments, "executable");
    const auto query = trimHost(jsonStringOr(arguments, "query"));
    if (executableText.empty() || query.empty()) throw std::runtime_error("搜索游戏需要主程序和名称");
    const fs::path executable = fs::path(toWide(executableText));
    if (!fs::is_regular_file(executable)) throw std::runtime_error("游戏主程序不存在");

    auto task = startIdentitySearchTask(arguments,std::move(current),std::move(workerCurrent),std::move(publication));
    task["query"] = query;
    task["pending"] = true;
    task["cached"] = false;
    task["candidates"] = json::array();
    return task;
}

// Media records may carry a completed Steam preparation ticket. The trusted
// library command owns this explicit edit/import; it does not borrow that ticket.
static json workspaceLibraryMediaArguments(const json& arguments) {
    auto owned=arguments;owned["demandConsumer"]="library";
    owned.erase("demandEpoch");owned.erase("demandRevision");return owned;
}

static void validateManualIdentityIds(const json& arguments) {
    const auto steamId=jsonStringOr(arguments,"steamId"),igdbId=jsonStringOr(arguments,"igdbId");
    if(!steamId.empty()&&!igdbId.empty())throw std::runtime_error("Steam AppID 与 IGDB ID 只能填写一个");
    const auto valid=[](const std::string& text,uint64_t maximum){
        if(text.empty()||text.size()>20)return false;
        uint64_t value=0;
        for(unsigned char ch:text){if(ch<'0'||ch>'9')return false;const auto digit=uint64_t(ch-'0');if(value>(maximum-digit)/10)return false;value=value*10+digit;}
        return value>0;
    };
    if(!steamId.empty()&&!valid(steamId,2147483647ULL))throw std::runtime_error("Steam AppID 必须是 1 到 2147483647 的整数");
    if(!igdbId.empty()&&!valid(igdbId,9223372036854775807ULL))throw std::runtime_error("IGDB ID 必须是 1 到 9223372036854775807 的整数");
}

static json editorManualIdentityState(const json& item) {
    const auto id = [&](const char* key) {
        const auto value = item.find(key);
        if (value == item.end() || value->is_null()) return std::string{};
        return value->is_string() ? value->get<std::string>() : value->dump();
    };
    return {{"steamId", id("steamId")}, {"igdbId", id("igdbId")}, {"idCleared", jsonBoolOr(item, "idCleared", false)}};
}

static void requireEditorManualIdentity(const json& expected, const json& current) {
    if (expected != current) throw std::runtime_error("游戏标识已变化，请重新打开编辑后再保存");
}

namespace workspaceLaunch = custom_steam_library::launch_file;

static workspaceLaunch::Configuration workspaceLaunchOwner(const json& arguments, json* inventory = nullptr) {
    workspaceLaunch::Configuration result;
    result.gameRoot = fs::path(toWide(jsonStringOr(arguments,"gameDirectory")));
    result.primaryExecutable = fs::path(toWide(jsonStringOr(arguments,"executable")));
    if (!workspaceLaunch::absolutePath(result.gameRoot) || !workspaceLaunch::absolutePath(result.primaryExecutable) ||
        !fs::is_directory(result.gameRoot) || !fs::is_regular_file(result.primaryExecutable) ||
        !workspaceLaunch::equal(result.primaryExecutable.extension().native(),L".exe"))
        throw std::runtime_error("无法确认游戏目录和真实主程序");
    auto state = readHostDiscoveryState(g_dataRoot/L"state"/L"library-scan.json",json::object());
    const bool editorPrimaryBound=jsonBoolOr(arguments,"editorPrimaryBound",false);
    const auto matches=[&](const json& game,const char* field,const fs::path& path){
        const auto stored=jsonStringOr(game,field);
        return editorPrimaryBound?hostRootBoundPath(stored,path):samePath(fs::path(toWide(stored)),path);
    };
    size_t found = 0;
    for (const auto& game : jsonArrayOr(state,"games")) {
        const bool ownsDirectory=matches(game,"gameDirectory",result.gameRoot);
        if(!ownsDirectory&&!editorPrimaryBound)continue;
        const bool ownsExecutable=matches(game,"primaryExecutable",result.primaryExecutable);
        if(editorPrimaryBound&&ownsDirectory!=ownsExecutable)
            throw std::runtime_error("启动配置的游戏或主程序已变化，请重新打开编辑");
        if(!ownsDirectory||!ownsExecutable)continue;
        if (jsonBoolOr(game,"steamNative",false) || jsonStringOr(game,"contentType")=="steam-native")
            throw std::runtime_error("原生 Steam 游戏不使用自定义启动文件");
        ++found;
    }
    if (found!=1) throw std::runtime_error("启动配置需要已保存的唯一主程序，请刷新或先保存内容");
    if (inventory) *inventory = std::move(state);
    return result;
}

static workspaceLaunch::Configuration workspaceLaunchSettings(workspaceLaunch::Configuration owner,const json& row) {
    const auto mode=jsonStringOr(row,"mode");
    if(mode!="direct"&&mode!="auto"&&mode!="manual")throw std::runtime_error("启动方式无效");
    owner.manual=mode=="manual";
    owner.source=fs::path(toWide(jsonStringOr(row,"source")));
    owner.workingDirectory=fs::path(toWide(jsonStringOr(row,"workingDirectory")));
    owner.command=toWide(jsonStringOr(row,"command"));
    return owner;
}

static bool workspaceShortcutFileAbsent(const fs::path& vdf, DWORD error) {
    if (error == ERROR_FILE_NOT_FOUND) return true;
    if (error != ERROR_PATH_NOT_FOUND) return false;
    // A newly discovered account can exist before Steam creates its config directory.
    const auto account = vdf.parent_path().parent_path();
    const auto attributes = GetFileAttributesW(account.c_str());
    return attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_DIRECTORY) &&
        !(attributes & FILE_ATTRIBUTE_REPARSE_POINT);
}

static fs::path resolveWorkspaceLaunchScript(const workspaceLaunch::Configuration& owner, const json& inventory, const json& accounts) {
    using Index = workspaceLaunch::SteamScriptShortcutIndex<json, normalizedPathKey, toWide>;
    const auto fallback = workspaceLaunch::wrapperPath(owner.gameRoot);
    const auto primaryKey = normalizedPathKey(owner.primaryExecutable);
    const bool complete = !inventory.contains("libraryScanRecovery");
    const auto uniqueFallback = [&] {
        Index ownership;
        ownership.observeScanAliases(inventory, complete, {}, true);
        Index::requireUniqueWrapperOwner(std::move(ownership).takeWrapperOwners(), fallback, primaryKey);
        return fallback;
    };
    const auto status = jsonStringOr(accounts,"steamStatus");
    if (status == "not-installed" || status == "installed-no-account") return uniqueFallback();
    const auto& sources = jsonArrayOr(accounts,"accounts");
    if (status != "ready" || sources.empty() || jsonBoolOr(accounts,"partialAccounts",false))
        throw std::runtime_error("无法确认 Steam 账户中的启动文件，请重新检测账户后再操作。");

    std::map<std::wstring, size_t> references;
    fs::path original;
    size_t confirmedReferences = 0;
    for (const auto& source : sources) {
        const auto account = jsonStringOr(source,"accountId");
        const fs::path root(toWide(jsonStringOr(source,"steamRoot"))), vdf(toWide(jsonStringOr(source,"shortcutsVdf")));
        if (account.empty() || account.find_first_not_of("0123456789") != std::string::npos ||
            !workspaceLaunch::absolutePath(root) || !workspaceLaunch::absolutePath(vdf) ||
            !workspaceLaunch::samePath(vdf, root/L"userdata"/toWide(account)/L"config"/L"shortcuts.vdf"))
            throw std::runtime_error("无法确认 Steam 账户文件路径，未改动启动文件。");
        const auto attributes = GetFileAttributesW(vdf.c_str());
        if (attributes == INVALID_FILE_ATTRIBUTES && workspaceShortcutFileAbsent(vdf, GetLastError())) continue;
        if (attributes == INVALID_FILE_ATTRIBUTES || attributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT))
            throw std::runtime_error("Steam 快捷方式不可读取，未改动启动文件。");
        const auto rows = ymcc::media::readShortcutItems(vdf);
        Index index;
        std::map<uint32_t, size_t> ids;
        bool directMatch = false;
        for (const auto& row : rows) {
            if (!row.is_object() || (row.contains("exe") && !row["exe"].is_string()) ||
                (row.contains("launchoptions") && !row["launchoptions"].is_string()) ||
                (row.contains("startdir") && !row["startdir"].is_string()))
                throw std::runtime_error("Steam 卡片字段无法核验，未改动启动文件。");
            const auto app = row.find("appid");
            const auto id = app!=row.end() && app->is_number_unsigned() && app->get<uint64_t>()<=UINT32_MAX ? app->get<uint32_t>() : 0u;
            ++ids[id];
            const auto exe = toWide(jsonStringOr(row,"exe")), options = toWide(jsonStringOr(row,"launchoptions"));
            if (index.observe(g_dataRoot, vdf, account, id, row, exe, toWide(jsonStringOr(row,"startdir")), options)) {
                const auto script = workspaceLaunch::steamScriptOperand(exe,options);
                ++references[normalizedPathKey(script)];
            } else {
                const fs::path direct(workspaceLaunch::unquoted(exe));
                if (workspaceLaunch::absolutePath(direct) && normalizedPathKey(direct) == primaryKey) directMatch = true;
            }
        }
        index.observeScanAliases(inventory,complete);
        const auto match = index.find(owner.gameRoot,primaryKey);
        if (match.conflicted() || (match.shortcut && directMatch))
            throw std::runtime_error("该游戏的 Steam 启动文件归属有冲突，未改动文件。");
        if (!match.shortcut) continue;
        const auto& row = *match.shortcut;
        const auto app = row.find("appid");
        const auto id = app!=row.end() && app->is_number_unsigned() && app->get<uint64_t>()<=UINT32_MAX ? app->get<uint32_t>() : 0u;
        const auto script = workspaceLaunch::steamScriptOperand(toWide(jsonStringOr(row,"exe")),toWide(jsonStringOr(row,"launchoptions")));
        // Verified bindings can recover an old ancestor directory, but must not
        // authorize editing a script outside this game's directory tree.
        auto ancestor = normalizedPathKey(script.parent_path());
        if (!ancestor.empty() && ancestor.back() != L'\\') ancestor.push_back(L'\\');
        if (id < 0x80000000u || ids.at(id) != 1 || script.empty() ||
            (!samePath(script,fallback) && (ancestor.empty() || !primaryKey.starts_with(ancestor))) ||
            (!original.empty() && !workspaceLaunch::samePath(original,script)))
            throw std::runtime_error("无法唯一确认原 Steam 卡片的启动文件，未改动文件。");
        original = script;
        ++confirmedReferences;
    }
    const auto result = original.empty() ? fallback : original;
    if (references[normalizedPathKey(result)] != confirmedReferences)
        throw std::runtime_error("其他 Steam 卡片也引用此启动文件，未改动文件。");
    return original.empty() ? uniqueFallback() : original;
}

static void requireUnreferencedWorkspaceLaunchFile(const json& accounts,const fs::path& script) {
    const auto rows = accounts.find("accounts");
    const auto status = jsonStringOr(accounts, "steamStatus");
    if (jsonBoolOr(accounts,"partialAccounts",false) || accounts.contains("unavailableAccounts") ||
        rows == accounts.end() || !rows->is_array())
        throw std::runtime_error("无法确认所有 Steam 账户，未删除启动文件");
    if (rows->empty()) {
        // An empty, current report from the account owner is not a failed discovery.
        const auto installed = accounts.find("steamInstalled");
        if (installed != accounts.end() && installed->is_boolean()) {
            if (status == "not-installed" && !installed->get<bool>()) return;
            if (status == "installed-no-account" && installed->get<bool>() &&
                workspaceLaunch::absolutePath(fs::path(toWide(jsonStringOr(accounts,"steamPath"))))) return;
        }
    }
    if (status != "ready" || rows->empty())
        throw std::runtime_error("无法确认所有 Steam 账户，未删除启动文件");
    for(const auto& account:*rows) {
        const fs::path vdf(toWide(jsonStringOr(account,"shortcutsVdf")));
        if(!workspaceLaunch::absolutePath(vdf))throw std::runtime_error("Steam 账户路径不可确认，未删除启动文件");
        const auto attributes=GetFileAttributesW(vdf.c_str());
        if(attributes==INVALID_FILE_ATTRIBUTES&&workspaceShortcutFileAbsent(vdf,GetLastError()))continue;
        if(attributes==INVALID_FILE_ATTRIBUTES||attributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT))
            throw std::runtime_error("Steam 快捷方式不可读取，未删除启动文件");
        for(const auto& row:ymcc::media::readShortcutItems(vdf)) {
            if(!row.is_object()||!row.contains("exe")||!row["exe"].is_string()||
                (row.contains("launchoptions")&&!row["launchoptions"].is_string()))
                throw std::runtime_error("Steam 快捷方式有无法确认的字段，未删除启动文件");
            const auto target=toWide(jsonStringOr(row,"exe")),opts=toWide(jsonStringOr(row,"launchoptions"));
            const auto operand=workspaceLaunch::steamScriptOperand(target,opts);
            if(!operand.empty()) {
                std::error_code error;
                if(workspaceLaunch::samePath(script,operand)||fs::equivalent(script,operand,error))
                    throw std::runtime_error("Steam 卡片仍在使用此启动文件，未删除");
                if(!error)continue;
            }
            // Unknown/relative script syntax is not evidence that deletion is safe.
            auto text=target+L" "+opts;
            CharLowerBuffW(text.data(),static_cast<DWORD>(text.size()));
            if(text.find(L"startgame.vbs")!=std::wstring::npos||text.find(L"startg~")!=std::wstring::npos||
                (operand.empty()&&(text.find(L"wscript.exe")!=std::wstring::npos||text.find(L"cscript.exe")!=std::wstring::npos)))
                throw std::runtime_error("Steam 卡片可能仍引用启动文件，未删除");
        }
    }
}

struct WorkspaceLaunchWrite {
    bool changed = false;
    fs::path backup;
};

static constexpr size_t kWorkspaceLaunchScriptLimit=4u*1024*1024;

static bool workspaceLaunchFileEmpty(const fs::path& path) {
    WIN32_FILE_ATTRIBUTE_DATA info{};
    return GetFileAttributesExW(custom_steam_library::ioPath(path).c_str(),GetFileExInfoStandard,&info) &&
        !(info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) &&
        !info.nFileSizeHigh && !info.nFileSizeLow;
}

static WorkspaceLaunchWrite writeWorkspaceLaunchScript(const fs::path& script,std::string_view text,bool updating,
    std::optional<std::string_view> expectedOriginal=std::nullopt,const std::function<bool()>& current={}) {
    requireWorkspaceWritePower(current);
    constexpr auto limit=kWorkspaceLaunchScriptLimit;
    const auto original=updating?readText(script,limit,true):std::string{};
    if(expectedOriginal&&original!=*expectedOriginal)
        throw std::runtime_error("启动文件已被其他程序修改，未覆盖，请重新打开后再试");
    if(updating&&original==text)return {};
    HostStagedFile staged{hostTemporaryPath(script)};
    writeHostBytes(staged.path,text);
    if(readText(staged.path,limit)!=text)throw std::runtime_error("新启动文件校验失败，未覆盖原文件");
    HostStagedFile backup;
    if(updating) {
        // Updating the script does not change shortcuts.vdf or its stored AppID.
        backup.path=hostTemporaryPath(script);
        backup.path+=L".bak";
        writeHostBytes(backup.path,original);
        if(readText(backup.path,limit,true)!=original)throw std::runtime_error("旧启动文件备份校验失败，未更新");
        if(readText(script,limit,true)!=original)
            throw std::runtime_error("启动文件已被其他程序修改，未覆盖，请重新打开后再试");
    }
    const DWORD flags=MOVEFILE_WRITE_THROUGH|(updating?MOVEFILE_REPLACE_EXISTING:0);
    requireWorkspaceWritePower(current);
    if(!MoveFileExW(custom_steam_library::ioPath(staged.path).c_str(),custom_steam_library::ioPath(script).c_str(),flags))
        throw std::runtime_error("启动文件写入失败（系统错误码："+std::to_string(GetLastError())+"），未覆盖原文件");
    auto recoveryBackup=std::exchange(backup.path,fs::path{});
    if(!workspaceLaunch::usableWrapper(script)||readText(script,limit)!=text)
        throw std::runtime_error("启动文件写入后未能确认内容"+(recoveryBackup.empty()?std::string{}:"；旧文件备份："+toUtf8(recoveryBackup.wstring())));
    return {true,std::move(recoveryBackup)};
}

static bool workspaceLaunchMatchesPriorAuto(const workspaceLaunch::Configuration& owner,const json& prior,std::string_view original) {
    if(jsonStringOr(prior,"mode")!="auto")return false;
    // An old launcher may have moved or changed. Only a full byte match
    // proves ownership; comments and the wrapper filename do not.
    try {
        const auto bytes=workspaceLaunch::scriptBytes(workspaceLaunchSettings(owner,prior));
        return original==std::string_view(reinterpret_cast<const char*>(bytes.data()),bytes.size());
    } catch(const std::runtime_error&) {
        return false;
    }
}

static bool isOrdinaryLaunchSave(const std::string& command,const json& arguments) {
    const auto requested=arguments.find("configuration");
    return command=="saveLaunchConfiguration" && requested!=arguments.end() && jsonStringOr(*requested,"mode")=="direct";
}

static bool workspaceLaunchFileWrite(std::string_view command) {
    return command=="saveLaunchConfiguration"||command=="createLaunchFile"||command=="updateLaunchFile"||command=="deleteLaunchFile";
}

static json workspaceLaunchFileActionWithAccounts(const std::string& command,const json& arguments,const json& accounts,
    const std::function<bool()>& current={}) {
    requireWorkspaceWritePower(current);
    HostDataTransaction transaction;
    requireWorkspaceWritePower(current);
    json inventory;
    auto owner=workspaceLaunchOwner(arguments,&inventory);
    const auto script=isOrdinaryLaunchSave(command,arguments)?workspaceLaunch::wrapperPath(owner.gameRoot):resolveWorkspaceLaunchScript(owner,inventory,accounts);
    owner.gameRoot=script.parent_path();
    const auto file=g_dataRoot/L"config"/L"manual-overrides.json";
    auto document=readJson(file,json{{"schemaVersion",1},{"items",json::object()}});
    const auto pathKey=workspaceLaunch::launchOverridePathKey(owner.primaryExecutable);
    if(!document.contains("items")||!document["items"].is_object())throw std::runtime_error("自定义游戏配置不可用");
    const json defaults={{"mode","direct"},{"source",""},{"workingDirectory",""},{"command",""}};
    const auto configurations=workspaceLaunch::indexSavedLaunchConfigurations(document,toWide);
    const auto previous=configurations.find(pathKey);
    auto saved=previous!=configurations.end()&&previous->second.value.is_object()?previous->second.value:defaults;
    const bool scriptMutation=command=="createLaunchFile"||command=="updateLaunchFile"||command=="deleteLaunchFile";
    if(scriptMutation&&arguments.contains("expectedScript")){
        const auto expected=toWide(jsonStringOr(arguments,"expectedScript"));
        if(!workspaceLaunch::absolutePath(fs::path(expected))||!workspaceLaunch::samePath(script,fs::path(expected)))
            throw std::runtime_error("启动文件路径已变化，请重新打开菜单后再操作");
    }
    if(scriptMutation&&arguments.contains("editorExpectedLaunch")){
        const auto current=previous==configurations.end()?json(nullptr):previous->second.value;
        if(arguments["editorExpectedLaunch"]!=current)throw std::runtime_error("启动配置已变化，请重新打开编辑后再操作");
    }
    auto state=[&] {
        const bool present=workspaceLaunch::usableWrapper(script);
        return json{{"configuration",saved},{"script",toUtf8(script.wstring())},
            {"fileState",present?"present":workspaceLaunchFileEmpty(script)?"empty":workspaceLaunch::mayCreateWrapper(script)?"missing":"unavailable"}};
    };
    if(command=="launchFileState")return state();
    if(command=="deleteLaunchFile") {
        if(!workspaceLaunch::usableWrapper(script))throw std::runtime_error("启动文件不存在或不可用");
        requireUnreferencedWorkspaceLaunchFile(accounts,script);
        if(hostSteamRunning())throw std::runtime_error("Steam 已启动，未删除启动文件");
        requireWorkspaceWritePower(current);
        if(!DeleteFileW(custom_steam_library::ioPath(script).c_str()))throw std::runtime_error("无法删除启动文件（系统错误码："+std::to_string(GetLastError())+"）");
        auto result=state();result["deleted"]=true;return result;
    }
    if(command=="editLaunchFile") {
        const auto status=state();
        if(status.at("fileState")!="present")
            throw std::runtime_error("启动文件不存在或不可用："+toUtf8(script.native()));
        fs::path editor;
        PWSTR programFiles=nullptr;
        if(SUCCEEDED(SHGetKnownFolderPath(FOLDERID_ProgramFiles,0,nullptr,&programFiles))&&programFiles)
            editor=fs::path(programFiles)/L"Windows NT"/L"Accessories"/L"wordpad.exe";
        if(programFiles)CoTaskMemFree(programFiles);
        const auto notepad=workspaceLaunch::systemFile(L"notepad.exe");
        const auto directory=notepad.parent_path();
        const auto documentPath=fs::path(script).make_preferred();
        transaction.release();
        // Open the original script as a single text-editor argument, never via
        // its file association or with a game directory as the editor's CWD.
        const auto openEditor=[&](const fs::path& image)->DWORD {
            auto line=quoteArgument(image.native())+L" "+quoteArgument(documentPath.native());
            STARTUPINFOW startup{sizeof(startup)};
            startup.dwFlags=STARTF_USESHOWWINDOW;
            startup.wShowWindow=SW_SHOWNORMAL;
            PROCESS_INFORMATION process{};
            requireWorkspaceWritePower(current);
            if(!ymcc::processEfficiency::createProcess(image.c_str(),line.data(),nullptr,nullptr,FALSE,
                0,nullptr,directory.c_str(),&startup,&process))return GetLastError();
            CloseHandle(process.hThread);
            CloseHandle(process.hProcess);
            return ERROR_SUCCESS;
        };
        std::error_code editorError;
        if(!editor.empty()&&fs::is_regular_file(editor,editorError)&&openEditor(editor)==ERROR_SUCCESS)return status;
        const auto error=openEditor(notepad);
        if(error!=ERROR_SUCCESS) {
            appendUiError({{"type","launch-file-editor-failed"},{"script",toUtf8(documentPath.native())},{"win32",error}});
            throw std::runtime_error("无法打开文本编辑器（系统错误码："+std::to_string(error)+"）。启动文件未改动。");
        }
        return status;
    }
    const auto submitted=arguments.value("configuration",saved);
    if(!submitted.is_object())throw std::runtime_error("启动配置无效，请重新选择启动方式");
    const auto settings=workspaceLaunchSettings(owner,submitted);
    if(command=="saveLaunchConfiguration") {
        const auto mode=jsonStringOr(submitted,"mode");
        if(const auto expected=arguments.find("editorExpectedLaunch");expected!=arguments.end()){
            const auto current=previous==configurations.end()?json(nullptr):previous->second.value;
            if(*expected!=current||(jsonBoolOr(arguments,"editorPrimaryBound",false)&&previous!=configurations.end()&&!current.is_object()))
                throw std::runtime_error("启动配置已变化或路径别名有冲突，请重新打开编辑后再保存");
        }
        const auto prior=std::move(saved);
        // Persist the selected source (blank means follow the current EXE), not the expanded default.
        saved={{"mode",mode},{"source",jsonStringOr(submitted,"source")},
            {"workingDirectory",jsonStringOr(submitted,"workingDirectory")},{"command",jsonStringOr(submitted,"command")}};
        auto& items=document["items"];
        const auto key=toUtf8(pathKey);
        auto canonical=items.find(key);
        const bool createsCanonical=canonical==items.end()||!canonical->is_object();
        if(createsCanonical) {
            // A launch-only canonical record would hide the visible legacy
            // title/artwork when the editor next selects the canonical key.
            auto original=manualArtworkOverrideForExecutable(document,toUtf8(owner.primaryExecutable.wstring()));
            items[key]=std::move(original);
            canonical=items.find(key);
        }
        auto& record=*canonical;
        const bool configChanged=createsCanonical||!record.contains("launchConfiguration")||record["launchConfiguration"]!=saved;
        if(configChanged)record["launchConfiguration"]=saved;
        std::vector<unsigned char> bytes;
        WorkspaceLaunchWrite sync;
        const char* scriptSync="missing";
        if(mode=="auto"&&!workspaceLaunch::mayCreateWrapper(script)) {
            bytes=workspaceLaunch::scriptBytes(settings);
            const std::string_view generated(reinterpret_cast<const char*>(bytes.data()),bytes.size());
            const auto original=readText(script,kWorkspaceLaunchScriptLimit,true);
            if(original==generated)scriptSync="current";
            else if(workspaceLaunchMatchesPriorAuto(owner,prior,original)) {
                sync=writeWorkspaceLaunchScript(script,generated,true,original,current);
                scriptSync=sync.changed?"updated":"current";
            } else {
                scriptSync="preserved";
            }
        } else if(mode!="direct") {
            workspaceLaunch::validated(settings);
        }
        bool configActivated=false;
        try {
            if(configChanged)writeJsonWithLocalBackup(file,document,false,&configActivated,nullptr,current);
        } catch (...) {
            if(sync.changed&&!configActivated) {
                const auto originalError=std::current_exception();
                try {
                    const std::string_view generated(reinterpret_cast<const char*>(bytes.data()),bytes.size());
                    constexpr auto limit=kWorkspaceLaunchScriptLimit;
                    const auto original=readText(sync.backup,limit);
                    if(original.empty())throw std::runtime_error("旧启动文件备份不可用");
                    HostStagedFile restore{hostTemporaryPath(script)};
                    writeHostBytes(restore.path,original);
                    // Recheck ownership before each replacement, including retries.
                    activateHostStagedFile(restore.path,script,[&]{
                        if(!workspaceLaunch::usableWrapper(script)||readText(script,limit)!=generated)
                            throw std::runtime_error("启动文件已变化");
                        return true;
                    });
                    if(readText(script,limit)!=original)throw std::runtime_error("旧启动文件回读失败");
                } catch (...) {
                    throw std::runtime_error("启动配置保存失败，且无法确认旧 VBS 已还原；旧文件备份："+toUtf8(sync.backup.wstring()));
                }
                std::rethrow_exception(originalError);
            }
            throw;
        }
        auto result=state();result["saved"]=true;
        result["editorConfigChanged"]=configChanged&&prior!=saved&&std::string_view(scriptSync)!="preserved";
        if(mode=="auto")result["scriptSync"]=scriptSync;
        return result;
    }
    if(command=="createLaunchFile"||command=="updateLaunchFile") {
        const bool updating=command=="updateLaunchFile";
        if(jsonStringOr(submitted,"mode")=="direct")throw std::runtime_error("请先选择 VBS 高级启动");
        const bool present=workspaceLaunch::usableWrapper(script);
        if(updating&&!present&&!workspaceLaunchFileEmpty(script))throw std::runtime_error("现有启动文件不存在或不可用，未更新");
        if(!updating&&present)return state();
        if(!updating&&!workspaceLaunch::mayCreateWrapper(script))throw std::runtime_error("已有启动文件不可用，未覆盖原文件");
        const auto bytes=workspaceLaunch::scriptBytes(settings);
        const auto write=writeWorkspaceLaunchScript(script,{reinterpret_cast<const char*>(bytes.data()),bytes.size()},updating,std::nullopt,current);
        auto result=state();
        result[!write.changed?"unchanged":updating?"updated":"created"]=true;
        if(updating&&write.changed)result["backup"]=toUtf8(write.backup.wstring());
        return result;
    }
    throw std::runtime_error("未知启动文件操作");
}

static json workspaceLaunchFileAction(const std::string& command,const json& arguments,const BackgroundJob& backgroundJob = nullptr,
    const ScrapePower* power=nullptr) {
    requireSteamPlanPower(power);
    // Account discovery publishes in the worker, before the data transaction.
    std::optional<ymcc::steamoffline::Guard> offline;
    if(command=="deleteLaunchFile") {
        offline.emplace();
        if(!*offline||hostSteamRunning())throw std::runtime_error("请先关闭 Steam 并等待写卡任务结束，再删除启动文件");
    }
    const auto accounts=isOrdinaryLaunchSave(command,arguments)?json{}:
        readSteamAccounts(json::array(),backgroundJob,nullptr,power,workspaceLaunchFileWrite(command));
    return workspaceLaunchFileActionWithAccounts(command,arguments,accounts,power?power->current:std::function<bool()>{});
}

static bool shortcutLifetimeCommand(std::string_view command) {
    return command == "planSteamShortcutLifetime" || command == "applySteamShortcutLifetime" ||
        command == "planRestoreSteamShortcutLifetime" || command == "restoreSteamShortcutLifetime";
}

static bool shortcutLifetimeWrite(std::string_view command) {
    return command == "applySteamShortcutLifetime" || command == "restoreSteamShortcutLifetime";
}

static bool shortcutLifetimeHash(std::string_view hash) {
    return hash.size() == 64 && hash.find_first_not_of("0123456789abcdef") == std::string_view::npos;
}

static uint64_t shortcutLifetimeId(const std::string& text) {
    uint64_t id = 0;
    const auto end = text.data() + text.size();
    const auto parsed = std::from_chars(text.data(),end,id);
    if (parsed.ec != std::errc{} || parsed.ptr != end || !id || std::to_string(id) != text)
        throw std::runtime_error("Invalid Steam shortcut identity");
    return id;
}

static std::string packagedShortcutLauncherHash(const fs::path& root) {
    const auto manifest = readJson(root/L"package-manifest.json",json::object());
    if (jsonStringOr(manifest,"packageId") != "custom-steam-library" ||
        jsonStringOr(manifest,"shortcutLifetimeLauncher") != "YeManSteamShortcut.exe")
        throw std::runtime_error("Steam shortcut launcher is not included in this package");
    std::string hash;
    for (const auto& file : jsonArrayOr(manifest,"fileIndex")) {
        if (jsonStringOr(file,"path") != "YeManSteamShortcut.exe") continue;
        const auto value = jsonStringOr(file,"sha256");
        if (!hash.empty() || !shortcutLifetimeHash(value)) throw std::runtime_error("Ambiguous shortcut launcher package identity");
        hash = value;
    }
    if (hash.empty()) throw std::runtime_error("Missing shortcut launcher package identity");
    return hash;
}

static json workspaceShortcutLifetimeAction(const std::string& command, const json& arguments,const ScrapePower& power) {
    const bool restore = command == "planRestoreSteamShortcutLifetime" || command == "restoreSteamShortcutLifetime";
    const bool write = shortcutLifetimeWrite(command);
    const auto account = jsonStringOr(arguments,"accountId"), appText = jsonStringOr(arguments,"appid"),
        game = jsonStringOr(arguments,"gameid");
    const auto appid = shortcutLifetimeId(appText);
    if (shortcutLifetimeId(account) > UINT32_MAX || appid < 0x80000000ull || appid > UINT32_MAX ||
        shortcutLifetimeId(game) != ((appid << 32) | 0x02000000ull))
        throw std::runtime_error("Invalid Steam shortcut identity");
    const auto vdfText = jsonStringOr(arguments,"shortcutsVdf");
    const auto vdf = fs::path(toWide(vdfText));
    if (vdfText.size() >= 32767 || vdfText.find_first_of(std::string_view("\0\r\n",3)) != std::string::npos || !vdf.is_absolute())
        throw std::runtime_error("An exact Steam shortcut file is required");
    const auto fingerprint = jsonStringOr(arguments,"currentSha256");
    if (write && (arguments.value("steamClosedConfirmed",json(false)) != json(true) || !shortcutLifetimeHash(fingerprint)))
        throw std::runtime_error("Steam closure and a current shortcut preview are required");
    std::vector<std::wstring> args{restore ? (write ? L"--restore-steam-shortcut-lifetime" : L"--plan-restore-steam-shortcut-lifetime")
        : (write ? L"--apply-steam-shortcut-lifetime" : L"--plan-steam-shortcut-lifetime"),
        toWide(account),toWide(appText),toWide(game)};
    const auto transaction = jsonStringOr(arguments,"transactionId");
    if (restore) {
        if ((write && transaction.empty()) || transaction.size() > 64 || transaction.find_first_not_of("0123456789-") != std::string::npos)
            throw std::runtime_error("Invalid Steam shortcut restoration receipt");
        if (!transaction.empty()) args.push_back(toWide(transaction));
    } else {
        const auto exe = jsonStringOr(arguments,"originalExecutable");
        if (exe.empty() || exe.size() >= 32767 || exe.find_first_of(std::string_view("\0\r\n",3)) != std::string::npos ||
            !fs::path(toWide(exe)).is_absolute()) throw std::runtime_error("An exact original shortcut path is required");
        args.push_back(toWide(exe));
        args.push_back(toWide(packagedShortcutLauncherHash(g_labRoot)));
    }
    if (write) {
        args.push_back(toWide(fingerprint));
        args.push_back(L"--confirm-steam-closed");
    }
    args.push_back(L"--expected-shortcuts-vdf");
    args.push_back(vdf.native());
    const auto worker = runSteamTransactionWorker(std::move(args),write?&power:nullptr,write);
    requireSuccess(worker);
    const auto result = json::parse(worker.output);
    const auto replyHash = jsonStringOr(result,restore && !write ? "currentSha256" : "beforeSha256");
    const auto replyTransaction = jsonStringOr(result,"transactionId");
    if (!result.is_object() || result.value("appid",json(0)) != json(appid) ||
        result.value("committed",json(nullptr)) != json(write) ||
        jsonStringOr(result,"accountId") != account || jsonStringOr(result,"gameid") != game ||
        normalizedPathKey(fs::path(toWide(jsonStringOr(result,"shortcutsVdf")))) != normalizedPathKey(vdf) ||
        !shortcutLifetimeHash(replyHash) || (write && (replyHash != fingerprint ||
            !shortcutLifetimeHash(jsonStringOr(result,"afterSha256")) || jsonStringOr(result,"transactionId").empty())) ||
        (restore && !write && (replyTransaction.empty() || replyTransaction.size() > 64 ||
            replyTransaction.find_first_not_of("0123456789-") != std::string::npos || (!transaction.empty() && replyTransaction != transaction))))
        throw std::runtime_error("Steam shortcut result could not be verified; refresh before retrying");
    return result;
}

static bool workspaceMediaRequiresPower(const std::string& command) {
    return command=="mediaCreate"||command=="mediaEdit"||command=="mediaImport"||command=="mediaDownloadNow"||command=="identifyOne"||command=="saveArtworkOverride";
}
static bool workspaceEditorLocalWrite(std::string_view command) {
    return command=="saveManualName"||command=="clearManualSteamId"||command=="setBucket"||command=="setPrimary"||workspaceLaunchFileWrite(command);
}
static bool workspaceMediaNeedsAdmission(const std::string& command) {
    if(command=="addRoot"||command=="removeRoot"||command=="addGame")return true;
    if(command=="editLaunchFile"||command=="openFolder"||command=="openSteamWebsite"||command=="keyboard")return true;
    return shortcutLifetimeWrite(command)||workspaceMediaRequiresPower(command)||workspaceEditorLocalWrite(command)||command=="mediaSearchVideos"||
        command=="mediaSearchConsoleVideos"||command=="mediaDownloadConsoleVideo"||
        command=="searchArtwork"||command=="downloadArtworkCandidate"||command=="searchIdentity"||command=="prepare"||command=="wakeNetwork"||
        command=="plan"||command=="rescanChangedRoots"||command=="rescanManualGame"||command=="steamAccounts"||command=="deleteFromSteam"||command=="commit";
}
static bool workspaceMediaCapturesPower(const std::string& command,const json& arguments=json::object()) {
    if(command=="saveEditor"){
        for(const auto& operation:jsonArrayOr(arguments,"operations"))
            if(operation.is_object()){
                const auto action=jsonStringOr(operation,"command");
                if(action=="identifyOne"||action=="saveArtworkOverride"||workspaceEditorLocalWrite(action))return true;
            }
    }
    return workspaceMediaNeedsAdmission(command)||command=="mediaSelectVideo"||
        command=="state"||command=="mediaDownloadStatus"||command=="openLibrary"||command=="scan"||
        command=="startup"||command=="removeGame"||command=="refreshSteamArtwork"||command=="deleteFromSteam";
}

template<class Work>
static void workspaceMediaMaintenance(const std::function<bool()>& current,Work&& work) {
    if(!current||!current())return;
    try {work();}
    catch(const std::runtime_error& error){
        if(std::string_view(error.what())!="media-power-transition")throw;
    }
}

static json executeWorkspaceCommand(
    const std::string& command,
    const json& arguments,
    const BackgroundJob& backgroundJob = nullptr,
    std::shared_ptr<const ymcc::steaminfo::DeliveryWitness>* steamReadWitness = nullptr,
    const std::function<void()>& gameRemovalCommitted = {},
    const std::function<bool()>& mediaPowerCurrent = {},const std::string& mediaPowerPublication = {},
    const std::function<bool()>& workerPowerCurrent = {}) {
    if(auto diagnostic=admitHostDataRootCommand(command))return *diagnostic;
    if(workspaceMediaNeedsAdmission(command)&&(!mediaPowerCurrent||!mediaPowerCurrent()))
        throw std::runtime_error("media-power-superseded");
    if (shortcutLifetimeCommand(command)) return workspaceShortcutLifetimeAction(command,arguments,{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication});
    if (command == "closeWorkspace") {
        // The old entry page used B to return to the first-level menu.  The
        // standalone executable now opens directly into the library, so B
        // and the header action close this workspace.  Parent mode still
        // closes only this child window and lets YeManCC restore itself.
        PostMessageW(g_window, WM_CLOSE, 0, 0);
        return json{{"closing", true}};
    }
    if (command == "uiError") {
        appendUiError(arguments);
        return json{{"recorded", true}};
    }
    // A state refresh must also rebuild the local add plan.  Recognition can
    // update library-scan.json and the batch plan while the workspace stays
    // open; merely checking that an older plan file exists left the UI stuck
    // on its previous ready-to-add count.
    if(command=="state"){
        static std::once_flag mediaInventoryRequested;
        workspaceMediaMaintenance(mediaPowerCurrent,[&]{
            std::call_once(mediaInventoryRequested,[&]{
                ymcc::media::downloads::Queue(g_dataRoot).requestSupplement(false,{},mediaPowerCurrent);
            });
        });
        static ymcc::media::downloads::Watcher downloadsWatcher(g_dataRoot,L"library",[]{postWorkspaceMediaProgress(g_dataRoot);});
        static ymcc::media::Watcher mediaWatcher(g_dataRoot,[]{postPipelineEvent("game-media-changed");},L"library");
        return workspaceSnapshot(false);
    }
    if(command=="mediaDownloadNow"){
        ymcc::media::downloads::Queue queue(g_dataRoot);
        const auto id=queue.requestSupplement(true,{},mediaPowerCurrent);
        auto reply=queue.snapshot();
        if(!id.empty())reply["manualReceipt"]={{"action","start"},{"requestId",id}};
        return reply;
    }
    if(command=="mediaDownloadStatus"){
        ymcc::media::downloads::Queue queue(g_dataRoot);
        workspaceMediaMaintenance(mediaPowerCurrent,[&]{queue.recheck(mediaPowerCurrent);});
        return queue.snapshot();
    }
    if(command=="mediaDownloadCancel"){
        ymcc::media::downloads::Queue queue(g_dataRoot);
        const auto id=queue.cancelManual(jsonStringOr(arguments,"expectedManualRequestId"));
        auto reply=queue.snapshot();
        if(!id.empty())reply["manualReceipt"]={{"action","cancel"},{"requestId",id}};
        return reply;
    }
    if(command=="mediaState"){
        if(jsonBoolOr(arguments,"entryOnly",false)){
            const auto key=jsonStringOr(arguments,"key");
            if(!ymcc::media::safeKey(key))throw std::runtime_error("media-key-required");
            ymcc::media::Store store(g_dataRoot);
            const auto entry=describeWorkspaceMediaEntry(store,store.resolve({{"key",key}}));
            return json{{"gameMedia",{{"entries",{{entry.at("key").get<std::string>(),entry}}}}},{"mediaDownloads",ymcc::media::downloads::Queue(g_dataRoot).snapshot()}};
        }
        return workspaceSnapshot(false);
    }
    if(command=="mediaCreate"){return ymcc::media::Store(g_dataRoot).registerEntry(workspaceLibraryMediaArguments(arguments),mediaPowerCurrent);}
    if(command=="mediaEdit"){ymcc::media::Store store(g_dataRoot);return describeWorkspaceMediaEntry(store,store.edit(workspaceLibraryMediaArguments(arguments),mediaPowerCurrent));}
    if(command=="launchFileState"||command=="editLaunchFile"||workspaceLaunchFileWrite(command)){
        const ScrapePower power{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication};
        return workspaceLaunchFileAction(command,arguments,backgroundJob,command!="launchFileState"?&power:nullptr);
    }
    if(command=="saveEditor"){
        const auto operations=jsonArrayOr(arguments,"operations");
        if(operations.size()>8)throw std::runtime_error("编辑保存项目过多");
        const std::set<std::string> allowed={"setPrimary","saveManualName","clearManualSteamId","identifyOne","saveArtworkOverride","setBucket","saveLaunchConfiguration"};
        // Validate the complete submission before the first durable write.
        for(const auto& operation:operations)if(!operation.is_object()||!allowed.contains(jsonStringOr(operation,"command"))||!operation.contains("arguments")||!operation["arguments"].is_object())throw std::runtime_error("编辑保存项目无效");
        for(size_t i=0;i<operations.size();++i)if(jsonStringOr(operations[i],"command")=="setPrimary"&&i!=0)throw std::runtime_error("请先保存主程序选择，再保存名称和素材");
        for(const auto& operation:operations){
            const auto action=jsonStringOr(operation,"command");
            if(action=="identifyOne")validateManualIdentityIds(operation["arguments"]);
            if((action=="identifyOne"||action=="saveArtworkOverride")&&(!mediaPowerCurrent||!mediaPowerCurrent()))
                throw std::runtime_error("media-power-superseded");
        }
        const bool boundPrimary=!operations.empty()&&jsonStringOr(operations.front(),"command")=="setPrimary"&&operations.front()["arguments"].contains("previousExecutable");
        if(boundPrimary){
            const auto& selection=operations.front()["arguments"];
            const fs::path directory(toWide(jsonStringOr(selection,"gameDirectory"))),executable(toWide(jsonStringOr(selection,"executable")));
            const auto previous=jsonStringOr(selection,"previousExecutable");
            bool nameSeen=false,identitySeen=false,artworkSeen=false,launchSeen=false,bucketSeen=false;
            for(const auto& operation:operations){
                const auto action=jsonStringOr(operation,"command");
                const auto& args=operation["arguments"];
                const bool name=action=="saveManualName",identity=action=="clearManualSteamId"||action=="identifyOne";
                const bool artwork=action=="saveArtworkOverride",launch=action=="saveLaunchConfiguration";
                const bool bucket=action=="setBucket";
                if(!name&&!identity&&!artwork&&!launch&&!bucket)continue;
                if(!hostRootBoundPath(jsonStringOr(args,"gameDirectory"),directory)||!hostRootBoundPath(jsonStringOr(args,bucket?"expectedPrimary":"executable"),executable))
                    throw std::runtime_error("编辑保存目标与所选主程序不一致，请重新打开编辑。");
                if(name){
                    if(nameSeen||!args.contains("editorExpectedName")||!args["editorExpectedName"].is_string())
                        throw std::runtime_error("缺少唯一的候选主程序名称基线，请重新打开编辑。");
                    nameSeen=true;
                }else if(identity){
                    if(identitySeen||!args.contains("editorExpectedIdentity")||!args["editorExpectedIdentity"].is_object()||
                       (action=="identifyOne"&&(jsonStringOr(args,"steamId").empty()||!jsonStringOr(args,"manualName").empty())))
                        throw std::runtime_error("缺少唯一的候选主程序 AppID 基线，请重新打开编辑。");
                    identitySeen=true;
                }else if(artwork){
                    if(artworkSeen||args.contains("nativeSteamAppId")||!args.contains("editorExpectedArtwork")||!args["editorExpectedArtwork"].is_object()||
                       !args.contains("editorArtworkTargetAppId")||args["editorArtworkTargetAppId"]!="")
                        throw std::runtime_error("缺少唯一的候选主程序素材基线，请重新打开编辑。");
                    artworkSeen=true;
                }else if(launch){
                    if(launchSeen||!args.contains("editorExpectedLaunch")||!(args["editorExpectedLaunch"].is_null()||args["editorExpectedLaunch"].is_object()))
                        throw std::runtime_error("缺少唯一的候选主程序启动配置基线，请重新打开编辑。");
                    launchSeen=true;
                }else{
                    if(bucketSeen||!args.contains("editorExpectedBucket")||!args["editorExpectedBucket"].is_string()||
                       !args.contains("editorExpectedBucketRows")||!args["editorExpectedBucketRows"].is_object()||
                       !args.contains("editorPreviousPrimary")||!args["editorPreviousPrimary"].is_string()||
                       (previous.empty()?args["editorPreviousPrimary"]!="":!hostRootBoundPath(args["editorPreviousPrimary"],fs::path(toWide(previous)))))
                        throw std::runtime_error("缺少唯一的候选主程序分类基线，请重新打开编辑。");
                    bucketSeen=true;
                }
            }
        }
        json launchSave, artworkSave, bucketSave;
        size_t confirmedEditorChanges=0;
        size_t completedEditorOperations=0;
        const bool editorUsesPower=workspaceMediaCapturesPower(command,arguments);
        bool verifiableEditorSave=!operations.empty(),primaryPublished=false;
        for(const auto& operation:operations) {
            const auto action=jsonStringOr(operation,"command");
            auto args=operation["arguments"];args["deferSnapshot"]=true;
            args.erase("editorPrimaryBound");
            if(boundPrimary&&(action=="saveLaunchConfiguration"||action=="setBucket"))args["editorPrimaryBound"]=true;
            json receipt;
            try{
                if(editorUsesPower&&(!mediaPowerCurrent||!mediaPowerCurrent()))throw SteamPlanPowerRevoked();
                receipt=executeWorkspaceCommand(action,args,action=="saveLaunchConfiguration"?backgroundJob:nullptr,
                    nullptr,{},mediaPowerCurrent,mediaPowerPublication,workerPowerCurrent);
            }catch(const std::exception& error){
                if(primaryPublished)
                    throw std::runtime_error(std::string("主程序已保存，但其余内容未全部保存。请刷新游戏库并重新打开编辑后再重试。\n")+error.what());
                if(completedEditorOperations&&std::string_view(error.what())=="media-power-superseded")
                    throw std::runtime_error(std::string("睡眠状态变化中止了后续保存。已经保存的修改仍有效，请刷新游戏库并重新打开编辑。\n")+error.what());
                throw;
            }
            ++completedEditorOperations;
            if(action=="setPrimary"&&args.contains("previousExecutable")&&jsonBoolOr(receipt,"saved",false)&&
               receipt.contains("editorPrimaryChanged")&&receipt["editorPrimaryChanged"].is_boolean()){
                if(receipt["editorPrimaryChanged"].get<bool>()){primaryPublished=true;++confirmedEditorChanges;}
            }else if(action=="saveManualName"&&args.contains("editorExpectedName")&&jsonBoolOr(receipt,"saved",false)){
                if(!jsonBoolOr(receipt,"unchanged",false))++confirmedEditorChanges;
            }else if((action=="clearManualSteamId"||(action=="identifyOne"&&!jsonStringOr(args,"steamId").empty()))&&
                     args.contains("editorExpectedIdentity")&&jsonBoolOr(receipt,"saved",false)&&
                     receipt.contains("editorIdentityChanged")&&receipt["editorIdentityChanged"].is_boolean()){
                if(receipt["editorIdentityChanged"].get<bool>())++confirmedEditorChanges;
            }else if(action=="setBucket"&&args.contains("editorExpectedBucket")&&jsonBoolOr(receipt,"saved",false)&&
                     receipt.contains("editorBucketChanged")&&receipt["editorBucketChanged"].is_boolean()){
                if(receipt["editorBucketChanged"].get<bool>())++confirmedEditorChanges;
                if(args.contains("editorExpectedBucketRows")){
                    const auto applied=receipt.find("editorBucketSave");
                    if(applied==receipt.end()||!applied->is_object()||bucketSave.is_object())verifiableEditorSave=false;
                    else bucketSave=std::move(*applied);
                }
            }else if(action=="saveArtworkOverride"&&args.contains("editorExpectedArtwork")&&jsonBoolOr(receipt,"saved",false)&&
                     receipt.contains("editorArtworkChanged")&&receipt["editorArtworkChanged"].is_boolean()){
                if(receipt["editorArtworkChanged"].get<bool>())++confirmedEditorChanges;
                if(artworkSave.is_object())verifiableEditorSave=false;
                artworkSave=receipt.at("artworkSave");
            }else if(action=="saveLaunchConfiguration"&&args.contains("editorExpectedLaunch")&&jsonBoolOr(receipt,"saved",false)&&
                     jsonStringOr(receipt,"scriptSync")!="preserved"){
                if(jsonBoolOr(receipt,"editorConfigChanged",false))++confirmedEditorChanges;
            }else verifiableEditorSave=false;
            if(action=="saveLaunchConfiguration")launchSave=std::move(receipt);
        }
        auto result=workspaceSnapshot(false,json::object(),nullptr,jsonBoolOr(arguments,"refreshNativeArtwork",false)&&
            (!editorUsesPower||(mediaPowerCurrent&&mediaPowerCurrent())));
        if(verifiableEditorSave&&confirmedEditorChanges)result["editorSaveFeedback"]={{"operations",operations.size()},{"changed",confirmedEditorChanges}};
        if(launchSave.is_object())result["launchSave"]=std::move(launchSave);
        if(artworkSave.is_object())result["artworkSave"]=std::move(artworkSave);
        if(bucketSave.is_object())result["editorBucketSave"]=std::move(bucketSave);
        return result;
    }
    if(command=="mediaImport"){ymcc::media::Store store(g_dataRoot);return describeWorkspaceMediaEntry(store,store.publish(workspaceLibraryMediaArguments(arguments),fs::path(toWide(jsonStringOr(arguments,"source"))),true,mediaPowerCurrent));}
    if (command == "steamAccounts") {
        json roots = json::array();
        for (const auto& root : jsonArrayOr(arguments, "steamRoots")) {
            if (root.is_string() && !root.get<std::string>().empty()) roots.push_back(root);
        }
        const ScrapePower power{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication};
        return readSteamAccounts(roots,backgroundJob,nullptr,&power);
    }
    if (command == "steamCommitPreflight") {
        const auto facts=steamReadWitness ? ymcc::steaminfo::readPresenceForDelivery(*steamReadWitness)
                                         : ymcc::steaminfo::read(ymcc::steaminfo::Presence);
        if(!facts.available||facts.presence<0)throw std::runtime_error("无法从 YMCC Steam 层确认运行状态，请重新检测");
        const bool running=facts.presence==1;
        return json{{"steamRunning",running},{"steamPath",facts.processPath},{"steamClient",steamActionClient(facts)},
            {"requiresClose",running},{"restartBigPicture",false}};
    }
    if (command == "closeSteam") {
        std::string runningPath;
        bool wasRunning = false;
        closeSteamForShortcutCommit(arguments, &wasRunning, &runningPath, mediaPowerPublication.empty()?std::function<bool()>{}:mediaPowerCurrent);
        std::wstring remainingPath;
        const bool stillRunning = hostSteamRunning(&remainingPath);
        return json{{"steamRunning", stillRunning}, {"steamPath", stillRunning ? toUtf8(remainingPath) : runningPath},
            {"closed", wasRunning && !stillRunning}};
    }
    if (command == "startup") {
        // Explicitly opening this library reuses its existing plan refresh as
        // the ownership authority for YMCC managed rules. No new scan, timer
        // or YMCC-side consumer is introduced; artwork stays cache-only later.
        const ScrapePower power{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication};
        if (power.admitted()) {
            try { return workspaceSnapshot(true,json::object(),backgroundJob,true,nullptr,&power); }
            catch (const SteamPlanPowerRevoked&) {}
        }
        return workspaceSnapshot(false);
    }
    if (command == "refreshNativeArtwork") {
        const auto executableText = jsonStringOr(arguments, "executable");
        if (executableText.empty()) throw std::runtime_error("缺少原生 Steam 游戏主程序路径");
        const auto executable = fs::path(toWide(executableText));
        if (!nativeSteamRecordForExecutable(executable).has_value()) {
            throw std::runtime_error("当前游戏不是原生 Steam 游戏");
        }
        // Manual editor entry is an explicit refresh point for local Steam
        // artwork.  It does not enqueue scraping or use network providers.
        return workspaceSnapshot(false, json::object(), nullptr, true);
    }
    // Opening the full library is intentionally non-blocking.  Return the
    // cached/local snapshot immediately, then refresh the directory and run
    // the weak-network scrape queue outside the UI command lane.
    if (command == "openLibrary") {
        startLibraryPipeline(true,{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication});
        return workspaceSnapshot(false);
    }
    if (command == "scan") {
        // Manual scan is also a first-run entry point.  New users often press
        // this button before opening the library once; without the flag the
        // worker had no --root and returned "No library roots...".
        const bool started=startLibraryPipeline(true,{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication});
        auto snapshot=workspaceSnapshot(false);
        snapshot["scanRequest"]={{"mode","manual-scan"},{"started",started}};
        return snapshot;
    }
    if (command == "plan") {
        const ScrapePower power{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication};
        requireSteamPlanPower(&power);
        if (!arguments.empty()) setSteamTarget(arguments);
        return workspaceSnapshot(true,arguments,backgroundJob,false,nullptr,&power);
    }
    if (command == "prepare") {
        const bool started=startScrapeQueue(true,false,{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication});
        auto result = workspaceSnapshot(false);
        result["scrapeRequest"] = {
            {"started", started},
            {"queued", !started},
            {"mode", "manual-refresh"}
        };
        return result;
    }
    if (command == "commit") {
        std::lock_guard<std::mutex> steamOperationLock(g_steamOperationMutex);
        const ScrapePower power{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication};
        requireSteamPlanPower(&power);
        if(jsonBoolOr(arguments,"updateVbsLaunch",false)&&jsonArrayOr(arguments,"selectedGameDirectories").size()!=1)
            throw std::runtime_error("更新启动文件只允许选中一张游戏卡片");
        setSteamTarget(arguments);
        const auto target = arguments;
        const bool forceClose = jsonBoolOr(target, "forceCloseSteam", false);
        if(!forceClose&&hostSteamRunning())throw std::runtime_error("请先关闭 Steam，再点击卡片中的加入 Steam 重试");
        // Writing shortcuts never authorizes restarting Steam or choosing its UI mode.
        json completed;
        if (target.value("selectionMode", std::string{}) == "all-steam-accounts") {
            completed=commitToAllSteamAccounts(target,&power,[&]{if(forceClose)closeSteamForShortcutCommit(target);});
        } else {
            requireSteamPlanPower(&power);
            if(forceClose)closeSteamForShortcutCommit(target);
            std::vector<std::wstring> workerArguments = {L"--commit-add-library-to-steam", L"--confirm-steam-closed"};
            if(jsonBoolOr(target,"updateVbsLaunch",false))workerArguments.push_back(L"--update-vbs-launch");
            const auto targetArguments = steamTargetArguments(target);
            workerArguments.insert(workerArguments.end(), targetArguments.begin(), targetArguments.end());
            workerArguments.push_back(L"--output");
            workerArguments.push_back(workspacePlanPath().wstring());
            completed=readSteamAddCompletion(runSteamTransactionWorker(std::move(workerArguments),&power,true),workspacePlanPath(),target);
        }
        // Use this invocation's verified completion even if the requested
        // output remained stale. Other accounts must not change this view.
        const auto* display = jsonBoolOr(completed,"displayAccountCompletionConfirmed",true) ? &completed : nullptr;
        auto snapshot = workspaceSnapshot(false, target, nullptr, false, display);
        auto warning = jsonStringOr(completed,"accountCommitWarning");
        const auto readWarning = jsonStringOr(completed,"accountReadWarning");
        if (!readWarning.empty()) warning += (warning.empty() ? "" : "\n") + readWarning;
        if (!warning.empty()) snapshot["steamAccountWriteWarning"] = std::move(warning);
        // The UI uses the raw receipt to report what was written, not the
        // projected rows (which can be deduplicated or reclassified).
        snapshot["steamAddCompletion"] = std::move(completed);
        return snapshot;
    }
    if (command == "refreshSteamArtwork") {
        std::lock_guard<std::mutex> steamOperationLock(g_steamOperationMutex);
        const ScrapePower power{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication};
        requireSteamPlanPower(&power);
        if (arguments.contains("expectedArtworkPrimaries")) {
            std::map<std::wstring, fs::path> captured;
            const auto selected = jsonArrayOr(arguments, "selectedGameDirectories");
            for (const auto& row : jsonArrayOr(arguments, "expectedArtworkPrimaries")) {
                const fs::path directory(toWide(jsonStringOr(row, "gameDirectory")));
                const fs::path executable(toWide(jsonStringOr(row, "primaryExecutable")));
                if (!directory.is_absolute() || !executable.is_absolute() ||
                    !captured.emplace(normalizedPathKey(directory), executable).second)
                    throw std::runtime_error("无法确认批量同步素材的游戏主程序。");
            }
            std::set<std::wstring> selectedKeys;
            for (const auto& row : selected) if (row.is_string())
                selectedKeys.insert(normalizedPathKey(fs::path(toWide(row.get<std::string>()))));
            if (arguments.contains("expectedPrimaryExecutable") || captured.empty() || captured.size() != selected.size() ||
                selectedKeys.size() != selected.size() || !std::all_of(captured.begin(), captured.end(), [&](const auto& item) {
                    return selectedKeys.contains(item.first);
                })) throw std::runtime_error("批量同步素材的游戏选择已变化，请刷新后重试。");
            const auto library = readJson(g_dataRoot / L"state" / L"library-scan.json", json::object());
            for (const auto& game : jsonArrayOr(library, "games")) {
                const auto key = normalizedPathKey(fs::path(toWide(jsonStringOr(game, "gameDirectory"))));
                if (!selectedKeys.contains(key)) continue;
                const auto expected = captured.find(key);
                if (expected == captured.end() || isNativeSteamRecord(game) ||
                    !samePath(expected->second, fs::path(toWide(jsonStringOr(game, "primaryExecutable")))))
                    throw std::runtime_error("游戏主程序或记录已变化，请刷新卡片后再同步素材。");
                captured.erase(expected);
            }
            if (!captured.empty()) throw std::runtime_error("游戏记录已变化，请刷新卡片后再同步素材。");
        }
        if (arguments.contains("expectedPrimaryExecutable")) {
            const auto selected = jsonArrayOr(arguments, "selectedGameDirectories");
            const fs::path expected(toWide(jsonStringOr(arguments, "expectedPrimaryExecutable")));
            const fs::path directory(selected.size() == 1 && selected.front().is_string()
                ? toWide(selected.front().get<std::string>()) : std::wstring{});
            if (!expected.is_absolute() || !directory.is_absolute())
                throw std::runtime_error("无法确认要同步素材的游戏卡片。");
            const auto library = readJson(g_dataRoot / L"state" / L"library-scan.json", json::object());
            bool matched = false;
            for (const auto& game : jsonArrayOr(library, "games")) {
                if (!samePath(directory, fs::path(toWide(jsonStringOr(game, "gameDirectory"))))) continue;
                if (matched || isNativeSteamRecord(game) ||
                    !samePath(expected, fs::path(toWide(jsonStringOr(game, "primaryExecutable")))))
                    throw std::runtime_error("游戏主程序或记录已变化，请刷新卡片后再同步素材。");
                matched = true;
            }
            if (!matched) throw std::runtime_error("游戏记录已变化，请刷新卡片后再同步素材。");
        }
        setSteamTarget(arguments);
        const auto target = arguments;
        const bool forceClose = jsonBoolOr(target, "forceCloseSteam", false);
        requireSteamPlanPower(&power);
        if (forceClose) closeSteamForShortcutCommit(target);
        // Success and failure both leave Steam closed; the user owns the next launch.
        bool allAccountsConfirmed=false;
        const auto completed = refreshArtworkForAllSteamAccounts(target,&allAccountsConfirmed,&power);
        auto snapshot=workspaceSnapshotAfterSteamWrite(target,backgroundJob,power);
        auto warning = jsonStringOr(completed, "accountReadWarning");
        const auto commitWarning = jsonStringOr(completed, "accountCommitWarning");
        if (!commitWarning.empty()) warning += (warning.empty() ? "" : "\n") + commitWarning;
        size_t files = 0, missing = 0, ambiguous = 0, unconfirmedCovers = 0, unconfirmedHorizontal = 0,
            unconfirmedWallpapers = 0, blockedCards = 0;
        std::set<std::wstring> checkedArtwork;
        bool unrecognizedArtworkResult = false;
        for (const auto& account : jsonArrayOr(completed, "accountResults")) {
            files += account.value("artworkFilesActivated", size_t{});
            for (const auto& item : jsonArrayOr(account, "items")) {
                const auto status = jsonStringOr(item, "status");
                if (status == "no-artwork-change") {
                    const fs::path directory(toWide(jsonStringOr(item, "gameDirectory")));
                    if (directory.is_absolute()) checkedArtwork.insert(normalizedPathKey(directory));
                } else if (status != "not-in-steam") unrecognizedArtworkResult = true;
                if (status == "ambiguous-card") ++ambiguous;
                const auto required = jsonArrayOr(item, "unresolvedRequiredArtworkSlots");
                const auto blocked = jsonArrayOr(item, "blockedArtworkSlots");
                if (!blocked.empty()) ++blockedCards;
                const auto unresolved = [&](const char* slot) {
                    return std::find(required.begin(), required.end(), slot) != required.end() &&
                        std::find(blocked.begin(), blocked.end(), slot) == blocked.end();
                };
                if (unresolved("cover")) ++unconfirmedCovers;
                if (jsonBoolOr(item, "unconfirmedHorizontalArtwork")) ++unconfirmedHorizontal;
                if (unresolved("wallpaper")) ++unconfirmedWallpapers;
                if ((status == "missing-artwork" && required.empty() && blocked.empty()) || !jsonArrayOr(item, "unusableArtworkSlots").empty()) ++missing;
            }
        }
        const auto appendWarning = [&](const std::string& message) {
            if (!warning.empty()) warning += '\n';
            warning += message;
        };
        if (ambiguous) appendWarning("有 " + std::to_string(ambiguous) + " 张旧卡无法唯一匹配，未改动。");
        if (unconfirmedCovers) appendWarning("仍有 " + std::to_string(unconfirmedCovers) + " 张 Steam 卡片未确认有可用竖版封面。");
        if (unconfirmedHorizontal) appendWarning("仍有 " + std::to_string(unconfirmedHorizontal) + " 张 Steam 卡片的横版封面未确认完整。");
        if (unconfirmedWallpapers) appendWarning("仍有 " + std::to_string(unconfirmedWallpapers) + " 张 Steam 卡片未确认有可用详情背景。");
        if (blockedCards) appendWarning("有 " + std::to_string(blockedCards) + " 张 Steam 卡片的旧素材暂时无法读取，已保留原文件。可读取后可再次修复。");
        if (missing) appendWarning("有 " + std::to_string(missing) + " 张卡的部分素材缺失或无法读取，未用坏图覆盖。");
        const bool viewStale = jsonBoolOr(snapshot, "readOnly") ||
            !snapshot.contains("steamPlanError") || !snapshot["steamPlanError"].is_null();
        const bool partial = jsonBoolOr(completed, "partialSteamAccounts", false);
        const bool coverageIncomplete = unconfirmedCovers != 0 || unconfirmedHorizontal != 0 || unconfirmedWallpapers != 0 ||
            blockedCards != 0 || missing != 0 || ambiguous != 0;
        const auto selected = jsonArrayOr(target, "selectedGameDirectories");
        const bool alreadyCurrent = !files && warning.empty() && !viewStale && !partial && !unrecognizedArtworkResult && !selected.empty() &&
            jsonBoolOr(completed, "committed") && std::all_of(selected.begin(), selected.end(), [&](const json& directory) {
                return directory.is_string() && checkedArtwork.contains(normalizedPathKey(fs::path(toWide(directory.get<std::string>()))));
            });
        if (!files && !alreadyCurrent && warning.empty()) appendWarning("在已检查的账户中没有可修复的原卡素材，未修改 Steam 文件。");
        if (viewStale) appendWarning("游戏库列表刷新未确认，请刷新列表核对，勿重复修复。");
        snapshot["steamAccountWriteWarning"] = std::move(warning);
        snapshot["steamArtworkFilesRepaired"] = files;
        snapshot["steamArtworkAlreadyCurrent"] = alreadyCurrent;
        snapshot["steamArtworkCoverageIncomplete"] = coverageIncomplete;
        // The Worker checked the captured primaries and published digest-bound write receipts.
        // Readback and summary publication cannot turn an actual repair into a second operation.
        snapshot["steamArtworkWriteConfirmed"] = allAccountsConfirmed && !partial && !coverageIncomplete && files > 0 &&
            !g_cancelRequested.load() && (target.contains("expectedPrimaryExecutable") || target.contains("expectedArtworkPrimaries"));
        snapshot["steamArtworkPartial"] = partial;
        snapshot["steamArtworkViewStale"] = viewStale;
        return snapshot;
    }
    if (command == "deleteFromSteam") {
        std::lock_guard<std::mutex> steamOperationLock(g_steamOperationMutex);
        const ScrapePower deletePower{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication};
        requireSteamPlanPower(&deletePower);
        const auto target = arguments;
        const bool fromEditor = target.contains("expectedPrimaryExecutable");
        const bool confirmedBatch = target.contains("expectedDeletePrimaries");
        if (confirmedBatch && jsonStringOr(target, "selectionMode") != "all-steam-accounts")
            throw std::runtime_error("无法确认批量移出范围，请重新选择游戏。");
        const auto expectedPrimary = fs::path(toWide(jsonStringOr(target, "expectedPrimaryExecutable")));
        fs::path editorDirectory;
        if (fromEditor) {
            const auto selected = jsonArrayOr(target, "selectedGameDirectories");
            if (jsonStringOr(target, "selectionMode") != "all-steam-accounts" || selected.size() != 1 ||
                !selected.front().is_string() || !expectedPrimary.is_absolute())
                throw std::runtime_error("无法确认要移出的 Steam 卡片，请重新打开卡片。");
            editorDirectory = fs::path(toWide(selected.front().get<std::string>()));
            const auto inventory = readJson(g_dataRoot / L"state" / L"library-scan.json", json::object());
            json game;
            for (const auto& row : jsonArrayOr(inventory, "games")) {
                if (!samePath(fs::path(toWide(jsonStringOr(row, "gameDirectory"))), editorDirectory)) continue;
                if (!game.is_null()) throw std::runtime_error("游戏目录存在多条记录，未移出 Steam。");
                game = row;
            }
            if (!editorDirectory.is_absolute() || game.is_null() || isNativeSteamRecord(game) ||
                !samePath(expectedPrimary, fs::path(toWide(jsonStringOr(game, "primaryExecutable")))))
                throw std::runtime_error("游戏记录已变化或不支持移出 Steam，请刷新后重试。");
        } else {
            setSteamTarget(target);
        }
        if (target.value("selectionMode", std::string{}) == "all-steam-accounts") {
            const auto completed = deleteFromAllSteamAccounts(target, fromEditor, [&] {
                // Plan all accounts before asking Steam to exit. The Worker
                // revalidates each source after Steam has actually exited.
                if (fromEditor || confirmedBatch) closeSteamForShortcutCommit(
                    jsonBoolOr(target, "forceCloseSteam", false) ? target : json::object());
            }, (fromEditor || confirmedBatch) ? gameRemovalCommitted : std::function<void()>{},&deletePower);
            auto snapshot=workspaceSnapshotAfterSteamWrite(target,backgroundJob,{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication});
            auto warning = jsonStringOr(completed, "accountReadWarning");
            const auto summaryWarning = jsonStringOr(completed, "accountCommitWarning");
            if (!summaryWarning.empty()) warning += (warning.empty() ? "" : "\n") + summaryWarning;
            {
                const auto plan = jsonObjectOr(snapshot, "steamPlan");
                const auto rows = jsonArrayOr(plan, "items");
                const auto selected = jsonArrayOr(target, "selectedGameDirectories");
                std::map<std::wstring, fs::path> capturedPrimaries;
                if (fromEditor) capturedPrimaries.emplace(normalizedPathKey(editorDirectory), expectedPrimary);
                for (const auto& capture : jsonArrayOr(target, "expectedDeletePrimaries")) {
                    capturedPrimaries.emplace(normalizedPathKey(fs::path(toWide(jsonStringOr(capture, "gameDirectory")))),
                        fs::path(toWide(jsonStringOr(capture, "primaryExecutable"))));
                }
                const bool partial = jsonBoolOr(completed, "partialSteamAccounts");
                const bool viewStale = partial || jsonBoolOr(snapshot, "readOnly") || jsonBoolOr(snapshot, "steamPlanCacheOnly") ||
                    jsonStringOr(snapshot, "steamPlanSource") == "local-scrape-fallback" || !snapshot.contains("steamPlanError") ||
                    !snapshot["steamPlanError"].is_null() || !jsonBoolOr(plan, "ownershipConfirmed", true) ||
                    std::any_of(selected.begin(), selected.end(), [&](const json& directory) {
                        if (!directory.is_string()) return true;
                        const fs::path wanted(toWide(directory.get<std::string>()));
                        const auto key = normalizedPathKey(wanted);
                        const auto expected = capturedPrimaries.find(key);
                        if ((fromEditor || confirmedBatch) && expected == capturedPrimaries.end()) return true;
                        size_t matches = 0;
                        for (const auto& row : rows) {
                            if (normalizedPathKey(fs::path(toWide(jsonStringOr(row, "gameDirectory")))) != key) continue;
                            if (++matches > 1 || steamPlanItemAlreadyOwned(row) || steamPlanItemShortcutConflict(row) ||
                                (expected != capturedPrimaries.end() && !samePath(expected->second, fs::path(toWide(jsonStringOr(row, "primaryExecutable")))))) return true;
                        }
                        return matches != 1;
                    });
                snapshot["steamRemovalPartial"] = partial;
                snapshot["steamRemovalViewStale"] = viewStale;
                if (viewStale) warning += (warning.empty() ? "" : "\n") + std::string("游戏库状态尚未确认更新，请重新打开或刷新游戏库核对。");
            }
            snapshot["steamAccountWriteWarning"] = std::move(warning);
            return snapshot;
        }
        std::vector<std::wstring> workerArguments = {L"--commit-delete-library-from-steam", L"--confirm-steam-closed"};
        const auto targetArguments = steamTargetArguments(target);
        workerArguments.insert(workerArguments.end(), targetArguments.begin(), targetArguments.end());
        for (const auto& directory : jsonArrayOr(arguments, "selectedGameDirectories")) {
            if (directory.is_string()) { workerArguments.push_back(L"--select-game"); workerArguments.push_back(toWide(directory.get<std::string>())); }
        }
        workerArguments.push_back(L"--output");
        const auto output=g_dataRoot/L"state"/L"steam-delete-plan.json";
        workerArguments.push_back(output.wstring());
        readSteamActionCompletion(runSteamTransactionWorker(std::move(workerArguments),&deletePower,true),output,target,false);
        return workspaceSnapshot(false);
    }
    if (command == "searchIdentity") {
        return startIdentitySearchRequest(arguments,mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication);
    }
    if (command == "setPrimary") {
        const auto directory=fs::path(toWide(jsonStringOr(arguments,"gameDirectory")));
        const auto executable=fs::path(toWide(jsonStringOr(arguments,"executable")));
        if(directory.empty()||executable.empty()||!fs::is_directory(directory)||!fs::is_regular_file(executable))throw std::runtime_error("主程序选择需要当前游戏目录和存在的 EXE");
        const auto library=readJson(g_dataRoot/L"state"/L"library-scan.json",json::object());
        json selected;for(const auto& game:jsonArrayOr(library,"games"))if(samePath(fs::path(toWide(jsonStringOr(game,"gameDirectory"))),directory)){
            if(!selected.is_null())throw std::runtime_error("游戏目录存在多个记录，请先刷新游戏库");selected=game;
        }
        if(selected.is_null())throw std::runtime_error("当前游戏已不在库中，请刷新后重试");
        if(isNativeSteamRecord(selected))throw std::runtime_error("原生 Steam 主程序由安装清单管理，不能在此改写");
        const auto previous=jsonStringOr(arguments,"previousExecutable",jsonStringOr(selected,"primaryExecutable"));
        const ScrapePower power{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication};
        const auto worker=runSteamTransactionWorker({L"--set-library-primary",L"--game-dir",directory.wstring(),L"--exe",executable.wstring(),L"--publish-primary-state",L"--expected-primary",toWide(previous)},&power,true);
        requireSuccess(worker);
        // The worker publishes only this game through the same scan validator.
        // Dependent identity writes now see the new EXE without a whole-library
        // scan, discovery, or a background refresh racing the save batch.
        if(!jsonBoolOr(arguments,"deferSnapshot",false))return workspaceSnapshot(false);
        json saved={{"saved",true}};
        if(const auto changed=readEditorPrimaryChange(worker,directory,fs::path(toWide(previous)),executable))saved["editorPrimaryChanged"]=*changed;
        return saved;
    }
    if (command == "identifyOne") {
        custom_steam_library::rejectBuiltinExcludedSteamTool(arguments);
        const auto executableText = jsonStringOr(arguments, "executable");
        const auto manualName = jsonStringOr(arguments, "manualName");
        const auto steamId = jsonStringOr(arguments, "steamId");
        const auto igdbId = jsonStringOr(arguments, "igdbId");
        const auto expectedIdentity = arguments.find("editorExpectedIdentity");
        const bool guarded = expectedIdentity != arguments.end();
        if (executableText.empty()) throw std::runtime_error("请选择需要识别的主 EXE");
        validateManualIdentityIds(arguments);
        if (manualName.empty() && steamId.empty() && igdbId.empty()) {
            throw std::runtime_error("请填写游戏名称、Steam AppID 或 IGDB ID");
        }
        if (manualName.size() > 300) throw std::runtime_error("游戏名称过长");
        const fs::path executable = fs::path(toWide(executableText));
        if (!fs::is_regular_file(executable)) throw std::runtime_error("主 EXE 不存在");
        const bool boundEditorTarget=guarded&&arguments.contains("gameDirectory");
        bool nativeSteam = false;
        if(!boundEditorTarget){
            bool knownPrimary = false;
            const auto library = readJson(g_dataRoot / L"state" / L"library-scan.json", json::object());
            for (const auto& game : jsonArrayOr(library, "games")) {
                const auto primary = jsonStringOr(game, "primaryExecutable");
                if (!primary.empty() && samePath(executable, fs::path(toWide(primary)))) {
                    knownPrimary = true;
                    nativeSteam = isNativeSteamRecord(game);
                    break;
                }
            }
            if (!knownPrimary) throw std::runtime_error("该 EXE 不是当前扫描状态中的已确认主程序");
        }
        if (nativeSteam && (!steamId.empty() || !igdbId.empty())) {
            throw std::runtime_error("原生 Steam AppID 由 Steam appmanifest 管理，不能通过手动识别改写");
        }
        // Manual identity is a two-phase operation like automatic scraping:
        // commit the user's identity choice first, then let a detached worker
        // retry network enrichment.  Artwork failure must never roll back the
        // name/AppID that the user explicitly selected.
        {
            std::lock_guard<std::mutex> submissionLock(g_manualSubmissionMutex);
            std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
            const auto overridesPath = g_dataRoot / L"config" / L"manual-overrides.json";
            HostDataTransaction configTransaction;
            if(boundEditorTarget&&isNativeSteamRecord(requireWorkspaceEditorTarget(arguments,executable)))
                throw std::runtime_error("原生 Steam AppID 由 Steam appmanifest 管理，不能通过手动识别改写");

            auto overrides = readJson(overridesPath, json{{"schemaVersion", 1}, {"items", json::object()}});
            if (!overrides.is_object()) overrides = json::object();
            overrides["schemaVersion"] = 1;
            if (!overrides.contains("items") || !overrides["items"].is_object()) overrides["items"] = json::object();
            const auto key = toUtf8(normalizedPathKey(executable));
            auto workerArguments = arguments;
            if (guarded) {
                if (steamId.empty()) throw std::runtime_error("编辑标识保存需要 Steam AppID");
                auto prior = manualArtworkOverrideForExecutable(overrides, executableText);
                const auto current = editorManualIdentityState(prior);
                requireEditorManualIdentity(*expectedIdentity, current);
                if (current == json{{"steamId", std::to_string(std::stoll(steamId))}, {"igdbId", ""}, {"idCleared", false}}) {
                    configTransaction.release();
                    return jsonBoolOr(arguments,"deferSnapshot",false)?json{{"saved",true},{"editorIdentityChanged",false}}:workspaceSnapshot(false);
                }
                // Migrate an alias without dropping its independent name or artwork fields.
                preserveResolvedLaunchWhenMaterializingEditorOverride(overrides,executable,key,prior);
                overrides["items"][key] = prior;
                workerArguments["manualName"] = jsonStringOr(prior, "name");
            }
            auto& item = overrides["items"][key];
            if (!item.is_object()) item = json::object();
            if (!guarded && !manualName.empty()) { item["name"] = manualName; item["source"] = "candidate-selection"; }
            if (nativeSteam) {
                item["identityStatus"] = "native-steam";
                item["retryable"] = false;
                item["lastError"] = nullptr;
                item.erase("steamId");
                item.erase("igdbId");
                item.erase("idCleared");
                item["updatedAt"] = unixTimeMsHost();
                writeJsonWithLocalBackup(overridesPath,overrides,true,nullptr,nullptr,mediaPowerCurrent);

                configTransaction.release();
                return jsonBoolOr(arguments,"deferSnapshot",false)?json{{"saved",true}}:workspaceSnapshot(false);
            }
            // A new request owns the choice, not the previous result's proof.
            for (const auto* field : {"formalName", "storefrontSteamId", "steamVerificationStatus", "metadataVerificationStatus", "steamIdCandidate"}) item.erase(field);
            if (!steamId.empty()) { item["steamId"] = std::stoll(steamId); item.erase("igdbId"); item.erase("idCleared"); }
            if (!igdbId.empty()) { item["igdbId"] = std::stoll(igdbId); item.erase("steamId"); item.erase("idCleared"); }
            item["identityStatus"] = "pending-network";
            item["retryable"] = true;
            item["lastError"] = nullptr;
            item["attempts"] = 0;
            item["updatedAt"] = unixTimeMsHost();
            item["manualIdentifyRequestId"]=ymcc::media::randomId();
            const auto selection=item;
            writeJsonWithLocalBackup(overridesPath,overrides,true,nullptr,nullptr,mediaPowerCurrent);

            configTransaction.release();
            if (mediaPowerCurrent()&&!startManualIdentifyTask(workerArguments,mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication,selection)) {
                throw std::runtime_error("无法启动后台识别任务；名称和 AppID 已保留，可稍后重试");
            }
        }
        return jsonBoolOr(arguments,"deferSnapshot",false)?json{{"saved",true},{"editorIdentityChanged",guarded}}:workspaceSnapshot(false);
    }
    if(command=="addRoot"||command=="removeRoot")return changeWorkspaceScanRoot(arguments,command=="addRoot",mediaPowerCurrent);
    if(command=="rescanChangedRoots"||command=="rescanManualGame") {
        // The root transaction has already committed. Do not pass a stale list
        // back to the Worker or use the config-writing --save-roots route.
        const ScrapePower power{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication};
        requireSuccess(runWorkspaceScan(command=="rescanManualGame",backgroundJob,power));
        return workspaceSnapshot(true,json::object(),backgroundJob,false,nullptr,&power);
    }
    if (command == "addGame") {
        const auto requested = fs::path(toWide(jsonStringOr(arguments, "path")));
        if (requested.empty()) throw std::runtime_error("游戏目录或 EXE 路径不能为空");
        std::error_code pathError;
        fs::path directory = requested;
        const bool selectedExecutable = fs::is_regular_file(requested, pathError);
        if (selectedExecutable) {
            if (lowerAscii(toUtf8(requested.extension().wstring())) != ".exe") {
                throw std::runtime_error("单独添加只能选择 EXE 文件或游戏目录");
            }
            directory = requested.parent_path();
        }
        pathError.clear();
        if (!fs::is_directory(directory, pathError)) {
            throw std::runtime_error("请选择已存在的游戏目录，或选择一个已存在的 EXE 文件");
        }
        std::error_code canonicalError;
        const auto canonicalDirectory = fs::weakly_canonical(directory, canonicalError);
        const auto directoryToAdd = canonicalError ? fs::absolute(directory) : canonicalDirectory;
        std::vector<std::wstring> addArguments{L"--add-library-game", L"--game-dir", directoryToAdd.wstring()};
        const auto executableToAdd=selectedExecutable?fs::absolute(requested):fs::path{};
        if (selectedExecutable) addArguments.insert(addArguments.end(), {L"--exe", executableToAdd.wstring()});
        const ScrapePower power{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication};
        const auto manualGameChange=readManualGameChange(runSteamTransactionWorker(std::move(addArguments),&power,true),directoryToAdd,executableToAdd);
        return {{"dataRoot",toUtf8(g_dataRoot.wstring())},{"manualGameChange",manualGameChange},{"path",jsonStringOr(arguments,"path")}};
    }
    if (command == "removeGame") {
        const auto directory = toWide(jsonStringOr(arguments, "gameDirectory"));
        if (directory.empty()) throw std::runtime_error("游戏目录不能为空");
        const bool fromCard = jsonBoolOr(arguments, "fromLibraryCard", false);
        const auto expected = arguments.find("expectedPrimaryExecutable");
        if (fromCard && (!fs::path(directory).is_absolute() || expected == arguments.end() || !expected->is_string()))
            throw std::runtime_error("无法确认要删除的游戏库记录，请刷新后重试。");
        std::lock_guard<std::mutex> steamOperationLock(g_steamOperationMutex);
        const ScrapePower removePower{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication};
        requireSteamPlanPower(&removePower);
        const bool combined = jsonBoolOr(arguments, "removeSteamShortcut", false);
        if (combined) {
            const fs::path selectedDirectory(directory);
            const fs::path expectedPrimary(toWide(jsonStringOr(arguments, "expectedPrimaryExecutable")));
            const auto config = readJson(g_dataRoot / L"config" / L"library-config.json", json::object());
            const auto manual = jsonArrayOr(config, "manualGameDirectories");
            const bool configured = std::any_of(manual.begin(), manual.end(), [&](const json& row) {
                const auto path = row.is_string() ? row.get<std::string>() :
                    jsonStringOr(row, "path", jsonStringOr(row, "gameDirectory"));
                return !path.empty() && samePath(fs::path(toWide(path)), selectedDirectory);
            });
            const auto inventory = readJson(g_dataRoot / L"state" / L"library-scan.json", json::object());
            json game;
            for (const auto& row : jsonArrayOr(inventory, "games")) {
                if (!samePath(fs::path(toWide(jsonStringOr(row, "gameDirectory"))), selectedDirectory)) continue;
                if (!game.is_null()) throw std::runtime_error("游戏目录存在多个记录，未移除；请刷新游戏库。");
                game = row;
            }
            if (!selectedDirectory.is_absolute() || !expectedPrimary.is_absolute() || (!configured && !fromCard) || game.is_null() ||
                isNativeSteamRecord(game) || !samePath(fs::path(toWide(jsonStringOr(game, "primaryExecutable"))), expectedPrimary))
                throw std::runtime_error("当前游戏记录已变化或不支持移除 Steam 快捷方式，未移除；请刷新游戏库。");
            // The existing deletion plan still needs the inventory row. Do
            // not remove it until every readable account verifies the result.
            const bool forceClose = jsonBoolOr(arguments, "forceCloseSteam", false);
            try {
                if (!forceClose && hostSteamRunning()) throw std::runtime_error("Steam 正在运行，请重新确认同时移除。");
                deleteFromAllSteamAccounts({{"selectedGameDirectories", json::array({toUtf8(directory)})},
                    {"expectedPrimaryExecutable", toUtf8(expectedPrimary.wstring())}}, true, [&] {
                    if (forceClose) closeSteamForShortcutCommit(arguments);
                    else if (hostSteamRunning()) throw std::runtime_error("Steam 在删除前启动，请重新确认同时移除。");
                },{},&removePower);
            } catch (const std::exception& error) {
                throw std::runtime_error(std::string(error.what()) + "\n自定义游戏库记录仍保留，可修复后重试。");
            }
        }
        {
            // A confirmed removal owns its deleted choices. Keep late manual
            // results outside that interval, then retire exactly the jobs whose
            // saved override disappeared. The Worker already decides ownership
            // for nested games and alternate executables; do not guess it here.
            std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
            const auto overridesPath = g_dataRoot / L"config" / L"manual-overrides.json";
            const auto before = jsonObjectOr(readJson(overridesPath, json::object()), "items");
            const auto inventoryPath = g_dataRoot / L"state" / L"library-scan.json";
            const auto beforeInventory = readJson(inventoryPath, json::object());
            std::vector<std::wstring> remove{L"--remove-library-game", L"--game-dir", directory};
            if (fromCard || combined) {
                remove.push_back(L"--expected-primary");
                remove.push_back(toWide(expected->get<std::string>()));
            }
            try {
                const auto removal=runSteamTransactionWorker(std::move(remove),&removePower,true);
                requireSuccess(removal);
                if(gameRemovalCommitted&&!g_cancelRequested.load()){
                    try{
                        if(gameRemovalFeedbackConfirmed(removal,fs::path(directory),fromCard||combined?&*expected:nullptr,!fromCard))
                            gameRemovalCommitted();
                    }catch(...){ /* Feedback must not change a completed removal. */ }
                }
            } catch (const SteamPlanPowerRevoked&) {
                if (!combined) throw;
                throw std::runtime_error("Steam 快捷方式已确认移除；睡眠状态变化取消了本地库记录删除。无需再次从 Steam 移除。");
            } catch (const std::exception& error) {
                if (!combined) throw;
                throw std::runtime_error("Steam 快捷方式已确认移除，但本地记录删除未确认。请刷新核对本地记录，无需再次从 Steam 移除。\n" + std::string(error.what()));
            }
            const auto after = jsonObjectOr(readJson(overridesPath, json::object()), "items");
            const auto afterInventory = readJson(inventoryPath, json::object());
            std::set<std::string> retainedKeys, candidates;
            for (const auto& [key, value] : after.items()) retainedKeys.insert(backgroundExecutableKey(key));
            auto directoryKey = normalizedPathKey(fs::path(directory));
            if (!directoryKey.empty() && directoryKey.back() != L'\\') directoryKey += L'\\';
            for (const auto& [key, value] : before.items()) {
                const auto executableKey = backgroundExecutableKey(key);
                if (toWide(executableKey).starts_with(directoryKey)) candidates.insert(executableKey);
            }
            // Artwork-only/queued games may never have written an override.
            // Use the Worker's actual inventory deletion for those identities.
            for (const auto* section : {"games", "missingGames", "unscannedGames"}) {
                for (const auto& row : jsonArrayOr(beforeInventory, section)) {
                    const auto executable = jsonStringOr(row, "primaryExecutable");
                    if (!executable.empty() && samePath(fs::path(toWide(jsonStringOr(row, "gameDirectory"))), fs::path(directory)))
                        candidates.insert(backgroundExecutableKey(executable));
                }
                for (const auto& row : jsonArrayOr(afterInventory, section)) {
                    const auto executable = jsonStringOr(row, "primaryExecutable");
                    if (!executable.empty()) retainedKeys.insert(backgroundExecutableKey(executable));
                }
            }
            for (const auto& executableKey : candidates) {
                if (retainedKeys.count(executableKey)) continue;
                {
                    std::lock_guard<std::mutex> lock(g_backgroundJobsMutex);
                    for (const auto& owner : g_scrapeQueueJobs)
                        if (owner && owner->key == "library") owner->removedExecutableKeys.insert(executableKey);
                }
                cancelBackgroundJobs(g_manualIdentifyJobs, executableKey);
                cancelBackgroundJobs(g_scrapeQueueJobs, "library-item|" + executableKey);
                cancelBackgroundJobs(g_artworkJobs, consoleDownloadJobKey(executableKey));
            }
        }
        // Removal is committed. A failed or revoked reconciliation must not
        // turn the already completed removal into a writable retry.
        try {
            requireSuccess(runWorkspaceScan(true,backgroundJob,removePower));
            return workspaceSnapshot(true,json::object(),backgroundJob,false,nullptr,&removePower);
        } catch (const std::exception& error) {
            json next;
            try { next = workspaceSnapshot(false); }
            catch (const std::exception&) {
                next = {{"dataRoot", toUtf8(g_dataRoot.wstring())}, {"steamWriteViewUnavailable", true}};
            }
            next["steamRemovalViewStale"] = true;
            next["steamPlanError"] = error.what();
            return next;
        }
    }
    if (command == "backup") {
        requireSuccess(runWorker({L"--backup-library-data"}));
        return workspaceSnapshot(false);
    }
    if (command == "setEnabled") {
        requireSuccess(runWorker({L"--set-library-scan-enabled", jsonBoolOr(arguments, "enabled", true) ? L"on" : L"off"}));
        return workspaceSnapshot(false);
    }
    if (command == "setScrapingEnabled") {
        requireSuccess(runWorker({L"--set-library-scraping-enabled", jsonBoolOr(arguments, "enabled", true) ? L"on" : L"off"}));
        return workspaceSnapshot(false);
    }
    if (command == "saveManualName") {
        std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
        const auto executableText = jsonStringOr(arguments, "executable");
        const auto name = trimHost(jsonStringOr(arguments, "name"));
        const bool clearName = jsonBoolOr(arguments, "clearName", false);
        if (executableText.empty() || (!clearName && name.empty())) throw std::runtime_error("保存内容需要主程序和名称");
        if (clearName && !name.empty()) throw std::runtime_error("清空名称不能同时提交新名称");
        const fs::path executable = fs::path(toWide(executableText));
        if (!fs::is_regular_file(executable)) throw std::runtime_error("游戏主程序不存在");
        const auto overridesPath = g_dataRoot / L"config" / L"manual-overrides.json";
        HostDataTransaction configTransaction;
        requireWorkspaceWritePower(mediaPowerCurrent);
        if(arguments.contains("editorExpectedName")&&arguments.contains("gameDirectory"))
            (void)requireWorkspaceEditorTarget(arguments,executable);

        auto overrides = readJson(overridesPath, json{{"schemaVersion", 1}, {"items", json::object()}});
        if (!overrides.is_object()) overrides = json::object();
        overrides["schemaVersion"] = 1;
        if (!overrides.contains("items") || !overrides["items"].is_object()) overrides["items"] = json::object();
        const auto key = toUtf8(normalizedPathKey(executable));
        if(const auto expected=arguments.find("editorExpectedName");expected!=arguments.end()){
            auto current=manualArtworkOverrideForExecutable(overrides,executableText);
            if(!expected->is_string()||expected->get_ref<const std::string&>()!=jsonStringOr(current,"name"))
                throw std::runtime_error("游戏名称已变化，请重新打开编辑后再保存");
            preserveResolvedLaunchWhenMaterializingEditorOverride(overrides,executable,key,current);
            overrides["items"][key] = std::move(current);
        }
        auto& item = overrides["items"][key];
        if (!item.is_object()) item = json::object();
        if(clearName ? !item.contains("name") : jsonStringOr(item,"name")==name){
            configTransaction.release();
            return jsonBoolOr(arguments,"deferSnapshot",false)?json{{"saved",true},{"unchanged",true}}:workspaceSnapshot(false);
        }
        if (clearName) item.erase("name");
        else { item["name"] = name; item["source"] = "manual"; }
        item["updatedAt"] = unixTimeMsHost();
        bool activated=false;
        try{writeJsonWithLocalBackup(overridesPath,overrides,true,&activated,nullptr,mediaPowerCurrent);}
        catch(...){if(!activated)throw;}

        configTransaction.release();
        return jsonBoolOr(arguments,"deferSnapshot",false)?json{{"saved",true}}:workspaceSnapshot(false);
    }
    if (command == "clearManualSteamId") {
        std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
        const auto executableText = jsonStringOr(arguments, "executable");
        if (executableText.empty()) throw std::runtime_error("清空 Steam AppID 需要主程序");
        const fs::path executable = fs::path(toWide(executableText));
        if (!fs::is_regular_file(executable)) throw std::runtime_error("游戏主程序不存在");
        const auto overridesPath = g_dataRoot / L"config" / L"manual-overrides.json";
        HostDataTransaction configTransaction;
        requireWorkspaceWritePower(mediaPowerCurrent);
        if(arguments.contains("editorExpectedIdentity")&&arguments.contains("gameDirectory")&&
           isNativeSteamRecord(requireWorkspaceEditorTarget(arguments,executable)))
            throw std::runtime_error("原生 Steam AppID 由 Steam appmanifest 管理，不能通过手动识别改写");

        auto overrides = readJson(overridesPath, json{{"schemaVersion", 1}, {"items", json::object()}});
        if (!overrides.is_object()) overrides = json::object();
        overrides["schemaVersion"] = 1;
        if (!overrides.contains("items") || !overrides["items"].is_object()) overrides["items"] = json::object();
        const auto key = toUtf8(normalizedPathKey(executable));
        const auto expected = arguments.find("editorExpectedIdentity");
        const bool guarded = expected != arguments.end();
        if (guarded) {
            auto prior = manualArtworkOverrideForExecutable(overrides, executableText);
            const auto current = editorManualIdentityState(prior);
            requireEditorManualIdentity(*expected, current);
            if (current == json{{"steamId", ""}, {"igdbId", ""}, {"idCleared", true}}) {
                configTransaction.release();
                return jsonBoolOr(arguments,"deferSnapshot",false)?json{{"saved",true},{"editorIdentityChanged",false}}:workspaceSnapshot(false);
            }
            preserveResolvedLaunchWhenMaterializingEditorOverride(overrides,executable,key,prior);
            overrides["items"][key] = std::move(prior);
        }
        auto it = overrides["items"].find(key);
        if (it == overrides["items"].end()) {
            overrides["items"][key] = json::object();
            it = overrides["items"].find(key);
        }
        if (it != overrides["items"].end() && it->is_object()) {
            // Explicit tombstone prevents historical plans/caches from
            // resurrecting a user-cleared Steam AppID on the next refresh.
            (*it)["idCleared"] = true;
            it->erase("steamId");
            it->erase("storefrontSteamId");
            it->erase("formalName");
            it->erase("igdbId");
            it->erase("identityStatus");
            it->erase("retryable");
            it->erase("lastError");
            it->erase("attempts");
            it->operator[]("updatedAt") = unixTimeMsHost();
            if (it->size() == 1 && it->contains("updatedAt")) overrides["items"].erase(key);
        }
        bool activated=false;
        try{writeJsonWithLocalBackup(overridesPath,overrides,true,&activated,nullptr,mediaPowerCurrent);}
        catch(...){if(!activated)throw;}

        configTransaction.release();
        // The tombstone is durable before retiring the older enrichment.
        // A failed save keeps the previously accepted task authoritative.
        cancelBackgroundJobs(g_manualIdentifyJobs, backgroundExecutableKey(executableText));
        return jsonBoolOr(arguments,"deferSnapshot",false)?json{{"saved",true},{"editorIdentityChanged",guarded}}:workspaceSnapshot(false);
    }
    if (command == "setBucket") {
        if(arguments.contains("editorExpectedBucket")){
            auto receipt=changeWorkspaceEditorBucket(arguments,mediaPowerCurrent);
            return jsonBoolOr(arguments,"deferSnapshot",false)?std::move(receipt):workspaceSnapshot(false);
        }
        const auto directory = toWide(jsonStringOr(arguments, "gameDirectory"));
        const auto bucket = toWide(jsonStringOr(arguments, "bucket"));
        if (directory.empty() || bucket.empty()) throw std::runtime_error("Missing game category selection");
        const ScrapePower power{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication};
        requireSuccess(runSteamTransactionWorker({L"--set-library-bucket", L"--game-dir", directory, L"--bucket", bucket},&power,true));
        return jsonBoolOr(arguments,"deferSnapshot",false)?json{{"saved",true}}:workspaceSnapshot(false);
    }
    if (command=="mediaSearchConsoleVideos" || command=="mediaDownloadConsoleVideo") {
        namespace console=custom_steam_library::console_video;
        using namespace ymcc::media;
        const auto exe=jsonStringOr(arguments,"executable");
        const auto path=fs::path(toWide(exe));
        const auto libraryTarget=workspaceLibraryMediaArguments({{"executable",exe}});
        const auto key="exe-"+digestKey(normalized(exe));
        Store store(g_dataRoot);
        const auto requireLocal=[&](const json& current,const console::Game& game){
            std::error_code ec;
            if(!path.is_absolute()||_wcsicmp(path.extension().c_str(),L".exe")!=0||
               !console::gameLauncher(game,toUtf8(path.stem().wstring()))||
               !fs::is_regular_file(custom_steam_library::ioPath(path),ec)||ec||
               current.value("key",std::string{})!=key||current.value("appId",int64_t{})!=0||
               current.value("deleted",false)||stringField(current,"status")=="ambiguous"||
               (!stringField(current,"executable").empty()&&normalized(stringField(current,"executable"))!=normalized(exe)))
                throw std::runtime_error("该素材需要游戏独立启动程序，不能绑定到通用模拟器或其他游戏");
        };
        auto* cancelFlag=backgroundJob?&backgroundJob->cancelRequested:&g_cancelRequested;
        const auto catalogPath=g_dataRoot/L"cache"/L"jobs"/L"console-video-search"/wide(key+".json");
        const auto currentPower=[&]{
            if(cancelFlag->load())throw std::runtime_error("media-download-cancelled");
            if(mediaPowerPublication.empty()||!mediaPowerCurrent())throw std::runtime_error("media-power-superseded");
            return true;
        };
        // An invalid saved owner must not downgrade to an unsaved draft.
        // nullopt means conflicting ownership, an empty path means no saved row.
        const auto savedDirectory=[&]() -> std::optional<fs::path> {
            if(!path.is_absolute())return std::nullopt;
            const auto inventory=readHostDiscoveryState(g_dataRoot/L"state"/L"library-scan.json",json::object());
            const auto games=inventory.find("games");
            if(games==inventory.end()||!games->is_array())return fs::path{};
            const json* saved=nullptr;
            for(const auto& row:*games){
                const auto primary=fs::path(toWide(jsonStringOr(row,"primaryExecutable")));
                if(!primary.is_absolute()||!samePath(path,primary))continue;
                if(saved)return std::nullopt;
                saved=&row;
            }
            if(!saved)return fs::path{};
            if(jsonBoolOr(*saved,"steamNative",false)||jsonStringOr(*saved,"contentType")!="game")return std::nullopt;
            const auto root=fs::path(toWide(jsonStringOr(*saved,"gameDirectory"))).lexically_normal();
            if(!root.is_absolute())return std::nullopt;
            const auto relative=fs::path(normalizedPathKey(path)).lexically_relative(normalizedPathKey(root));
            if(relative.empty()||relative.is_absolute()||*relative.begin()==L".."||relative==L".")return std::nullopt;
            return root;
        };
        const auto requireDirectoryMatch=[&](const console::Game& game,const std::optional<fs::path>& directory){
            if(game.requireSavedDirectory&&(!directory||directory->empty()||
                console::matchLocalGame(toUtf8(directory->filename().wstring()),toUtf8(path.stem().wstring()))!=&game))
                throw std::runtime_error("该视频需要已保存的游戏目录与独立启动程序同时匹配");
        };
        if(command=="mediaSearchConsoleVideos"){
            auto query=jsonStringOr(arguments,"query");
            if(query.size()>256)throw std::runtime_error("游戏名称过长");
            std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
            const auto root=savedDirectory();
            // A scraped display name can also match the wrong catalog game.
            // Only a saved directory and its own primary can override it.
            if(root&&!root->empty()&&jsonBoolOr(arguments,"useLocalTitleFallback",false)){
                if(const auto* local=console::matchLocalGame(toUtf8(root->filename().wstring()),toUtf8(path.stem().wstring()));
                   local&&console::match(query)!=local)
                    query=local->title;
            }
            auto result=console::candidates(query);
            const auto* game=console::match(query);
            Lock lock(g_dataRoot);
            currentPower();
            // A no-result publication retires the old offer through the same atomic gate.
            if(!game){atomicWrite(catalogPath,Json::object(),currentPower);return result;}
            if(!root)throw std::runtime_error("游戏库记录已移除或变更，请重新打开游戏卡片。");
            requireDirectoryMatch(*game,root);
            auto current=store.resolve(libraryTarget);
            requireLocal(current,*game);
            if(!current.value("bindingRevision",uint64_t{})){
                auto seed=libraryTarget;seed["name"]=game->title;
                current=store.registerEntry(seed,currentPower);
                requireLocal(current,*game);
            }
            result["source"]="console";result["searchToken"]=randomId();result["entryKey"]=key;
            result["bindingRevision"]=current["bindingRevision"];result["createdAt"]=now();
            auto ticket=result;
            ticket["nativePowerPublication"]=mediaPowerPublication;
            if(!root->empty())ticket["savedLibraryDirectory"]=toUtf8(root->wstring());
            atomicWrite(catalogPath,ticket,currentPower);
            result["entry"]=describeWorkspaceMediaEntry(store,current);
            return result;
        }
        // Explicit on-demand downloads share the existing artwork worker lane.
        // Do not queue native/console work on the Steam AppID inventory.
        static std::mutex consoleTransfer;
        std::unique_lock transfer(consoleTransfer,std::try_to_lock);
        if(!transfer)throw std::runtime_error("另一项主机壁纸正在下载，请稍后重试");
        // Expiry limits new selections, not the lifetime of an admitted transfer.
        const auto admittedAt=now();
        const auto authorize=[&](){
            currentPower();
            auto current=store.resolve(libraryTarget);
            const auto catalog=ymcc::media::read(catalogPath);
            const auto& offer=console::select(current,catalog,arguments,admittedAt);
            if(stringField(catalog,"nativePowerPublication")!=mediaPowerPublication)throw std::runtime_error("media-power-superseded");
            requireLocal(current,offer.game);
            const auto currentDirectory=savedDirectory();
            if(!currentDirectory)throw std::runtime_error("游戏库记录已移除或变更，请重新打开游戏卡片。");
            requireDirectoryMatch(offer.game,currentDirectory);
            if(catalog.contains("savedLibraryDirectory")){
                const auto expected=fs::path(toWide(jsonStringOr(catalog,"savedLibraryDirectory")));
                if(!expected.is_absolute()||currentDirectory->empty()||!samePath(expected,*currentDirectory))
                    throw std::runtime_error("游戏库记录已移除或变更，请重新打开游戏卡片。");
            }
            return std::pair{std::move(current),&offer};
        };
        const auto admitted=authorize();
        struct TemporaryVideo {
            fs::path path;
            ~TemporaryVideo(){std::error_code ec;fs::remove(custom_steam_library::ioPath(path),ec);}
        } staged{catalogPath.parent_path()/wide(randomId()+".mp4")};
        auto* activeProcess=backgroundJob?&backgroundJob->activeProcess:&g_activeProcess;
        requireSuccess(runWorkerBounded({L"--download-console-wallpaper",wide(std::string(admitted.second->id)),staged.path.wstring()},
                                        kArtworkWorkerTimeoutMs,cancelFlag,activeProcess,workerPowerCurrent));
        // Removal retires this exact executable's transfer under the same gate.
        // Take it before the media lock, and never hold it during network IO.
        std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
        Lock lock(g_dataRoot);
        auto latest=authorize();
        latest.first["demandConsumer"]="library";
        latest.first["slot"]="dynamic";
        return describeWorkspaceMediaEntry(store,store.publish(latest.first,staged.path,true,currentPower));
    }
    if(command=="mediaSearchVideos"){
        auto store=ymcc::media::Store(g_dataRoot);const auto entry=store.resolve(arguments);const auto app=entry.value("appId",int64_t{0});
        ymcc::media::requireVideoIdentity(store,entry,arguments);
        auto* cancelFlag=backgroundJob?&backgroundJob->cancelRequested:&g_cancelRequested;auto* activeProcess=backgroundJob?&backgroundJob->activeProcess:&g_activeProcess;
        const auto currentPower=[&]{
            if(cancelFlag->load())throw std::runtime_error("media-download-cancelled");
            if(mediaPowerPublication.empty()||!mediaPowerCurrent())throw std::runtime_error("media-power-superseded");
            return true;
        };
        currentPower();
        const auto response=runWorkerBounded({L"--search-wallpaper-videos",std::to_wstring(app)},30000,cancelFlag,activeProcess,workerPowerCurrent);requireSuccess(response);
        const std::string marker="VIDEO_SEARCH_JSON: ";const auto position=response.output.rfind(marker);if(position==std::string::npos)throw std::runtime_error("动态壁纸搜索没有返回结果，可稍后重试");
        auto result=json::parse(response.output.substr(position+marker.size()));if(result.value("appId",int64_t{0})!=app)throw std::runtime_error("动态壁纸游戏身份发生变化");
        ymcc::media::Lock mediaLock(g_dataRoot);
        currentPower();
        const auto current=store.resolve(arguments);ymcc::media::requireVideoIdentity(store,current,arguments);
        if(current.value("key",std::string{})!=entry.value("key",std::string{})||current.value("bindingRevision",uint64_t{0})!=entry.value("bindingRevision",uint64_t{0}))
            throw std::runtime_error("壁纸设置已更新，请重新搜索后选择");
        const auto token=ymcc::media::randomId();result["searchToken"]=token;result["entryKey"]=entry["key"];result["bindingRevision"]=entry["bindingRevision"];result["createdAt"]=ymcc::media::now();
        auto catalog=result;catalog["nativePowerPublication"]=mediaPowerPublication;
        ymcc::media::atomicWrite(g_dataRoot/L"cache"/L"jobs"/L"media-video-search"/ymcc::media::wide(entry["key"].get<std::string>()+".json"),catalog,currentPower);
        return result;
    }
    if(command=="mediaSelectVideo"){
        ymcc::media::Store store(g_dataRoot);
        return describeWorkspaceMediaEntry(store,ymcc::media::selectVideoForDownload(g_dataRoot,arguments,[&]{
            return backgroundJob?backgroundJob->cancelRequested.load():g_cancelRequested.load();
        },mediaPowerCurrent,mediaPowerPublication));
    }
    if (command == "searchArtwork") {
        custom_steam_library::rejectBuiltinExcludedSteamTool(arguments);
        const auto query = jsonStringOr(arguments, "query");
        const auto type = jsonStringOr(arguments, "type", "cover");
        const auto steamAppId = jsonStringOr(arguments, "steamAppId");
        if (query.empty()) throw std::runtime_error("搜索词不能为空");
        if (type != "cover" && type != "long" && type != "wallpaper") throw std::runtime_error("素材类型不受支持");
        std::vector<std::wstring> searchArgs = {L"--search-artwork", toWide(query), L"--type", toWide(type)};
        if (!steamAppId.empty()) { searchArgs.push_back(L"--steam-app-id"); searchArgs.push_back(toWide(steamAppId)); }
        auto* cancelFlag = backgroundJob ? &backgroundJob->cancelRequested : &g_cancelRequested;
        auto* activeProcess = backgroundJob ? &backgroundJob->activeProcess : &g_activeProcess;
        const auto result = runWorkerBounded(searchArgs, kArtworkWorkerTimeoutMs, cancelFlag, activeProcess,workerPowerCurrent);
        if (result.exitCode != 0) requireSuccess(result);
        const std::string marker = "ARTWORK_SEARCH_JSON: ";
        const auto position = result.output.rfind(marker);
        if (position == std::string::npos) throw std::runtime_error("素材搜索没有返回候选数据");
        auto payload = json::parse(result.output.substr(position + marker.size()));
        payload["opened"] = false;
        payload["sizeRule"] = artworkSizeRule(type);
        payload["filterInstruction"] = type == "wallpaper"
            ? "Steam 官方优先，Playnite-IGDB 次之，百度图片兜底；至少 800×250，1920×620 或更大优先。"
            : type == "long" ? "Steam 官方优先，Playnite-IGDB 次之，百度图片兜底；至少 300×140，1196×559 或更大优先。"
            : "Steam 官方优先，Playnite-IGDB 次之，百度图片兜底；至少 240×360，600×900 或更大优先。";
        if(!mediaPowerCurrent())throw std::runtime_error("media-power-superseded");
        return payload;
    }
    if (command == "downloadArtworkCandidate") {
        const auto executableText = jsonStringOr(arguments, "executable");
        const auto url = jsonStringOr(arguments, "url");
        const auto type = jsonStringOr(arguments, "type", "cover");
        if (url.empty()) throw std::runtime_error("缺少素材候选");
        if (type != "cover" && type != "long" && type != "wallpaper") throw std::runtime_error("素材类型不受支持");
        std::string cacheKey;
        if (arguments.contains("nativeSteamAppId")) {
            if (type == "wallpaper") throw std::runtime_error("此原生 Steam 入口只适用于封面");
            cacheKey = "native_" + std::to_string(nativeSteamAppIdFromRecord(requireNativeCoverRecord(arguments)));
        } else {
            const fs::path executable = fs::path(toWide(executableText));
            if (!fs::is_regular_file(executable)) throw std::runtime_error("游戏主程序不存在");
            cacheKey = artworkGameKey(executable);
        }
        const auto cache = g_dataRoot / L"cache" / L"artwork-search";
        const auto id = ymcc::media::randomId();
        const auto output = cache / toWide(cacheKey + "-" + type + "-" + id + ".jpg");
        const auto pending = cache / toWide(".pending-" + id);
        requireHostDataRootWrite(output);
        if(!mediaPowerCurrent())throw std::runtime_error("media-power-superseded");
        fs::create_directories(custom_steam_library::ioPath(cache));
        if(!fs::create_directory(custom_steam_library::ioPath(pending)))throw std::runtime_error("artwork-stage-unavailable");
        // Forced worker exit can leave its own atomic-write temporary inside this directory.
        struct PendingArtwork {
            const fs::path& dir;
            ~PendingArtwork() noexcept { try { std::error_code error; fs::remove_all(custom_steam_library::ioPath(dir),error); } catch (...) {} }
        } cleanup{pending};
        const auto staged = pending / L"candidate.jpg";
        auto* cancelFlag = backgroundJob ? &backgroundJob->cancelRequested : &g_cancelRequested;
        auto* activeProcess = backgroundJob ? &backgroundJob->activeProcess : &g_activeProcess;
        const auto result = runWorkerBounded({L"--download-artwork", L"--url", toWide(url), L"--type", toWide(type), L"--output", staged.wstring()}, kArtworkWorkerTimeoutMs, cancelFlag, activeProcess,workerPowerCurrent);
        if (result.exitCode != 0) requireSuccess(result);
        const std::string marker = "ARTWORK_DOWNLOAD_JSON: ";
        const auto position = result.output.rfind(marker);
        if (position == std::string::npos) throw std::runtime_error("候选图片下载没有返回结果");
        auto payload = json::parse(result.output.substr(position + marker.size()));
        const auto attributes=GetFileAttributesW(custom_steam_library::ioPath(staged).c_str());
        if(!samePath(fs::path(toWide(jsonStringOr(payload,"path"))),staged)||attributes==INVALID_FILE_ATTRIBUTES||
           (attributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT)))throw std::runtime_error("artwork-stage-mismatch");
        payload["path"] = toUtf8(output.wstring());
        payload["url"] = url;
        payload["type"] = type;
        requireHostDataRootWrite(output);
        if(cancelFlag->load()||g_shuttingDown.load())throw std::runtime_error("TASK_CANCELLED");
        if(!mediaPowerCurrent())throw std::runtime_error("media-power-superseded");
        if(!MoveFileExW(custom_steam_library::ioPath(staged).c_str(),custom_steam_library::ioPath(output).c_str(),MOVEFILE_WRITE_THROUGH))
            throw std::runtime_error("artwork-stage-publish-failed");
        return payload;
    }
    if (command == "pickArtwork" || command == "pickVideo") {
        wchar_t fileName[32768]{};
        OPENFILENAMEW dialog{};
        dialog.lStructSize = sizeof(dialog);
        dialog.hwndOwner = g_window;
        dialog.lpstrFile = fileName;
        dialog.nMaxFile = static_cast<DWORD>(std::size(fileName));
        dialog.lpstrFilter = command=="pickVideo"?L"视频文件\0*.mp4;*.webm\0所有文件\0*.*\0":L"图片文件\0*.jpg;*.jpeg;*.png;*.webp;*.bmp;*.ico\0所有文件\0*.*\0";
        dialog.nFilterIndex = 1;
        dialog.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;
        if (!GetOpenFileNameW(&dialog)) return json{{"cancelled", true}};
        return json{{"cancelled", false}, {"path", toUtf8(fileName)}};
    }
    if (command == "pickExecutable" || command == "pickLaunchFile") {
        wchar_t fileName[32768]{};
        OPENFILENAMEW dialog{};
        dialog.lStructSize = sizeof(dialog);
        dialog.hwndOwner = g_window;
        dialog.lpstrFile = fileName;
        dialog.nMaxFile = static_cast<DWORD>(std::size(fileName));
        dialog.lpstrFilter = command=="pickLaunchFile"?L"所有文件\0*.*\0可执行程序、脚本和快捷方式\0*.exe;*.com;*.bat;*.cmd;*.vbs;*.vbe;*.lnk\0":L"游戏主程序\0*.exe\0所有文件\0*.*\0";
        dialog.nFilterIndex = 1;
        const auto initial=fs::path(toWide(jsonStringOr(arguments,"gameDirectory")));
        if(command=="pickLaunchFile"&&workspaceLaunch::absolutePath(initial))dialog.lpstrInitialDir=initial.c_str();
        dialog.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;
        if(command=="pickLaunchFile")dialog.Flags |= OFN_NODEREFERENCELINKS;
        if (!GetOpenFileNameW(&dialog)) return json{{"cancelled", true}};
        return json{{"cancelled", false}, {"path", toUtf8(fileName)}};
    }
    if (command == "pickDirectory") {
        ComPtr<IFileOpenDialog> dialog;
        HRESULT initResult = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
        const bool uninitialize = SUCCEEDED(initResult);
        const HRESULT createResult = CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dialog));
        if (FAILED(createResult) || !dialog) {
            if (uninitialize) CoUninitialize();
            throw std::runtime_error("无法打开文件夹选择器");
        }
        FILEOPENDIALOGOPTIONS options{};
        dialog->GetOptions(&options);
        dialog->SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM);
        dialog->SetTitle(L"选择自定义游戏库文件夹");
        const auto suggested = jsonStringOr(arguments,"epicLocation");
        if (!suggested.empty()) {
            // A suggestion can only set the initial folder. The user's dialog
            // result still supplies the path and the existing write permission.
            const auto scan = readJson(g_dataRoot / L"state" / L"library-scan.json",json::object());
            const auto locations = jsonArrayOr(scan,"epicLocations");
            const fs::path path(toWide(suggested));
            if (std::find(locations.begin(),locations.end(),suggested)!=locations.end() &&
                path.is_absolute() && path.root_name().native().size()==2 &&
                GetDriveTypeW(path.root_path().c_str())==DRIVE_FIXED) {
                ComPtr<IShellItem> folder;
                if (SUCCEEDED(SHCreateItemFromParsingName(path.c_str(),nullptr,IID_PPV_ARGS(&folder))))
                    dialog->SetFolder(folder.Get());
            }
        }
        const HRESULT showResult = dialog->Show(g_window);
        if (showResult == HRESULT_FROM_WIN32(ERROR_CANCELLED)) {
            if (uninitialize) CoUninitialize();
            return json{{"cancelled", true}};
        }
        if (FAILED(showResult)) {
            if (uninitialize) CoUninitialize();
            throw std::runtime_error("无法打开文件夹选择器");
        }
        ComPtr<IShellItem> item;
        if (FAILED(dialog->GetResult(&item)) || !item) {
            if (uninitialize) CoUninitialize();
            throw std::runtime_error("未能读取所选文件夹");
        }
        PWSTR selectedPath = nullptr;
        const HRESULT pathResult = item->GetDisplayName(SIGDN_FILESYSPATH, &selectedPath);
        if (FAILED(pathResult) || !selectedPath) {
            if (uninitialize) CoUninitialize();
            throw std::runtime_error("未能读取所选文件夹");
        }
        const std::string path = toUtf8(selectedPath);
        CoTaskMemFree(selectedPath);
        if (uninitialize) CoUninitialize();
        return json{{"cancelled", false}, {"path", path}};
    }
    if (command == "saveArtworkOverride") {
        std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
        const auto executableText = jsonStringOr(arguments, "executable");
        const bool nativeCover = arguments.contains("nativeSteamAppId");
        const fs::path executable = fs::path(toWide(executableText));
        if (!nativeCover && !fs::is_regular_file(executable)) throw std::runtime_error("游戏主程序不存在");
        const auto coverPath = jsonStringOr(arguments, "coverPath");
        const auto longPath = jsonStringOr(arguments, "longPath");
        const auto wallpaperPath = jsonStringOr(arguments, "wallpaperPath");
        const bool clearCover = jsonBoolOr(arguments, "clearCover", false);
        const bool clearLong = jsonBoolOr(arguments, "clearLong", false);
        const bool clearWallpaper = jsonBoolOr(arguments, "clearWallpaper", false);
        if (coverPath.empty() && longPath.empty() && wallpaperPath.empty() && !clearCover && !clearLong && !clearWallpaper) {
            throw std::runtime_error("没有需要保存的素材变更");
        }
        if (nativeCover && (!wallpaperPath.empty() || clearWallpaper))
            throw std::runtime_error("此原生 Steam 入口只适用于封面");
        const auto expected=arguments.find("editorExpectedArtwork");
        const bool guarded=expected!=arguments.end();
        std::optional<HostDataTransaction> configTransaction;
        if(guarded)configTransaction.emplace();
        std::optional<json> nativeRecord;
        if(nativeCover){
            nativeRecord=requireNativeCoverRecord(arguments);
            if(guarded&&!jsonStringOr(*nativeRecord,"primaryExecutable").empty())throw std::runtime_error("原生 Steam 主程序已确认，请重新打开编辑后再保存");
        }
        else if(guarded){
            auto owner=requireWorkspaceEditorTarget(arguments,executable);
            if(isNativeSteamRecord(owner)){
                const auto appId=nativeSteamAppIdFromRecord(owner);
                if(appId<=0||!nativeSteamManifestMatches(owner,fs::path(toWide(jsonStringOr(owner,"gameDirectory"))),appId))
                    throw std::runtime_error("原生 Steam 安装清单已改变或未确认，请刷新游戏库");
                nativeRecord=std::move(owner);
            }
        }else nativeRecord=nativeSteamRecordForExecutable(executable);
        NativeSteamArtworkTarget nativeTarget;
        const bool isNativeSteam = nativeRecord.has_value();
        if (isNativeSteam) {
            if (hostSteamRunning()) {
                throw std::runtime_error("原生 Steam 素材写入需要先关闭 Steam；请先退出 Steam 后再保存编辑内容");
            }
            nativeTarget = locateNativeSteamArtworkTarget(*nativeRecord);
            if (nativeTarget.appId <= 0 || nativeTarget.grids.empty()) {
                throw std::runtime_error("未找到原生 Steam 的本地 grid 目录；请先登录 Steam 后重试");
            }
        }
        std::optional<ymcc::steamoffline::Guard> offline;
        if (isNativeSteam) {
            offline.emplace(0);
            if (!*offline) throw std::runtime_error("Steam 文件正在处理，请稍后重试（错误码：" + std::to_string(offline->error()) + "）");
        }
        const auto overridesPath = g_dataRoot / L"config" / L"manual-overrides.json";
        if(!guarded)configTransaction.emplace();

        namespace policy=custom_steam_library::config;
        std::optional<policy::Read> baseline;
        json overrides, requestedSlots=json::object();
        if(guarded){
            requireHostDataRootWrite(overridesPath);
            baseline=policy::read(overridesPath);
            if(baseline->unreadable||(baseline->exists&&(!baseline->document||!policy::structurallyValid(*baseline->document,false)))||
               (!baseline->exists&&!jsonRecoveryCandidates(overridesPath).empty()))throw std::runtime_error("当前素材配置不可写，已保留原文件。");
            bool repaired=false;
            overrides=baseline->document?policy::normalize(*baseline->document,false,&repaired):policy::defaults(false);
            if(repaired)throw std::runtime_error("当前素材配置不完整，已保留原文件。");
            if(clearCover||!coverPath.empty())requestedSlots["cover"]=true;
            if(clearLong||!longPath.empty())requestedSlots["long"]=true;
            if(clearWallpaper||!wallpaperPath.empty())requestedSlots["wallpaper"]=true;
            const auto targetAppId=isNativeSteam?std::to_string(nativeTarget.appId):std::string{};
            const auto observedAppId=arguments.find("editorArtworkTargetAppId");
            if(observedAppId==arguments.end()||*observedAppId!=targetAppId||
               *expected!=editorArtworkBaseline(overrides,executable,targetAppId,requestedSlots))
                throw std::runtime_error("素材已变化，请重新打开编辑后再保存");
        }else overrides=readJson(overridesPath,json{{"schemaVersion",1},{"items",json::object()}});
        if (!overrides.is_object()) overrides = json::object();
        overrides["schemaVersion"] = 1;
        if (!overrides.contains("items") || !overrides["items"].is_object()) overrides["items"] = json::object();
        const auto nativeKey = std::to_string(nativeTarget.appId);
        const auto key = nativeCover ? nativeKey : toUtf8(normalizedPathKey(executable));
        auto& items = overrides[nativeCover ? "nativeCovers" : "items"];
        if (!items.is_object()) items = json::object();
        const auto existing = items.find(key);
        if (existing == items.end() || !existing->is_object()) {
            // Materialize the previous record before changing only the requested slots.
            auto prior = nativeCover ? json::object() : manualArtworkOverrideForExecutable(overrides, executableText);
            // Leave legacy launch values to the conflict-aware launch resolver.
            prior.erase("launchConfiguration");
            items[key] = std::move(prior);
        }
        auto& item = items[key];
        const auto cacheKey = nativeCover ? "native_" + nativeKey : artworkGameKey(executable);
        auto& artworkProtection = item["artworkProtection"];
        if (!artworkProtection.is_object()) artworkProtection = json::object();
        // A failed bundle must never overwrite an image referenced by the old
        // configuration (or its backup). Each save owns fresh asset names.
        struct PendingArtworkAssets {
            std::vector<fs::path> paths;
            bool committed = false;
            ~PendingArtworkAssets() noexcept {
                if (committed) return;
                for (const auto& path : paths) {
                    try { std::error_code error; fs::remove(custom_steam_library::ioPath(path), error); }
                    catch (...) { }
                }
            }
        } pendingAssets;
        pendingAssets.paths.reserve(3);
        std::string artworkRevision;
        auto saveOne = [&](const std::string& type, const std::string& sourceText, bool clear) {
            // A fresh explicit wallpaper decision can reselect the same file or
            // delete an already absent slot; unrelated card saves do not change it.
            if(type=="wallpaper"&&(clear||!sourceText.empty()))item["wallpaperSourceRevision"]=ymcc::media::randomId();
            if (clear) {
                item.erase(type);
                // A manual deletion is also a durable user decision: automatic
                // scraping must not immediately recreate this artwork.
                artworkProtection[type] = "deleted";
                return;
            }
            if (sourceText.empty()) return;
            const auto sourcePath = fs::path(toWide(sourceText));
            const auto dimensions = inspectArtworkDimensions(sourcePath);
            const auto sizeRule = artworkSizeRule(type);
            if (artworkRevision.empty()) artworkRevision = ymcc::media::randomId();
            auto copied = copyArtworkToIsolation(sourcePath,cacheKey,type,artworkRevision,mediaPowerCurrent);
            pendingAssets.paths.push_back(std::move(copied));
            const auto& destination = pendingAssets.paths.back();
            artworkProtection[type] = "manual";
            item[type] = {
                {"source", "manual"},
                {"file", sourceText},
                {"portableFile", toUtf8(destination.wstring())},
                {"url", mappedDataUrl(destination)},
                {"width", dimensions.known ? dimensions.width : 0},
                {"height", dimensions.known ? dimensions.height : 0},
                {"sizeRule", sizeRule},
                {"updatedAt", unixTimeMsHost()}
            };
        };
        saveOne("cover", coverPath, clearCover);
        saveOne("long", longPath, clearLong);
        saveOne("wallpaper", wallpaperPath, clearWallpaper);
        // Only the explicit editor enters native grids. Reuse the immutable
        // isolated copies accepted above, across all slots and accounts.
        std::vector<NativeSteamArtworkEdit> nativeEdits;
        if (isNativeSteam) {
            const auto addNative = [&](const std::string& type, const std::string& source, bool clear) {
                if (source.empty() && !clear) return;
                nativeEdits.push_back({type, clear ? fs::path{} :
                    fs::path(toWide(jsonStringOr(jsonObjectOr(item, type.c_str()), "portableFile"))), clear});
            };
            addNative("cover", coverPath, clearCover);
            addNative("long", longPath, clearLong);
            addNative("wallpaper", wallpaperPath, clearWallpaper);
        }
        if (artworkProtection.empty()) item.erase("artworkProtection");
        if (item.empty()) items.erase(key);
        // If the same app later gets a primary EXE, an explicit save via the
        // legacy route supersedes only the affected AppID-based cover slots.
        if (isNativeSteam && !nativeCover) {
            const auto byAppId = overrides.find("nativeCovers");
            if (byAppId != overrides.end() && byAppId->is_object()) {
                const auto prior = byAppId->find(nativeKey);
                if (prior != byAppId->end() && prior->is_object()) {
                    for (const auto& edit : nativeEdits) if (edit.type == "cover" || edit.type == "long") {
                        prior->erase(edit.type);
                        auto policy = prior->find("artworkProtection");
                        if (policy != prior->end() && policy->is_object()) {
                            policy->erase(edit.type);
                            if (policy->empty()) prior->erase(policy);
                        }
                    }
                    if (prior->empty()) byAppId->erase(prior);
                }
            }
        }
        const bool configChanged=!guarded||!baseline->document||overrides!=*baseline->document;
        const auto persistArtwork = [&] {
            if(!isNativeSteam&&!configChanged)return;
            writeJsonWithLocalBackup(overridesPath,overrides,true,&pendingAssets.committed,baseline?&*baseline:nullptr,mediaPowerCurrent);
        };
        bool gridChanged=false;
        if (isNativeSteam) {
            NativeSteamArtworkWrite nativeWrite(nativeTarget,nativeEdits,&pendingAssets.committed,mediaPowerCurrent);
            nativeWrite.write(persistArtwork,mediaPowerCurrent);
            gridChanged=nativeWrite.changed();
        } else persistArtwork();

        configTransaction.reset();
        offline.reset();
        if((!wallpaperPath.empty()||clearWallpaper)&&mediaPowerCurrent()){try{ymcc::media::Store media(g_dataRoot);const auto identified=media.identity(toUtf8(executable.wstring()));json target={{"executable",toUtf8(executable.wstring())}};if(identified.value("verified",false))target["appId"]=identified.value("appId",int64_t{0});media.registerEntry(target,mediaPowerCurrent);}catch(const std::exception& e){if(mediaPowerCurrent())postPipelineEvent("game-media-sync-error",{{"error",e.what()}});}}
        if(!jsonBoolOr(arguments,"deferSnapshot",false))return workspaceSnapshot(false,json::object(),nullptr,isNativeSteam&&mediaPowerCurrent());
        json saved={{"saved",true}};
        if(guarded){
            auto slots=json::object();
            const auto row=jsonObjectOr(items,key.c_str());
            for(const auto* slot:editorArtworkSlots)if(requestedSlots.contains(slot))slots[slot]=editorArtworkSlot(row,slot);
            saved["editorArtworkChanged"]=(configChanged&&pendingAssets.committed)||gridChanged;
            saved["artworkSave"]={{"key",key},{"nativeAppId",isNativeSteam?nativeKey:""},{"nativeCover",nativeCover},{"slots",std::move(slots)}};
        }
        return saved;
    }
    if (command == "wakeNetwork") {
        const ScrapePower power{mediaPowerCurrent,workerPowerCurrent,mediaPowerPublication};
        requireSteamPlanPower(&power);
        const auto result = runWorkerBounded({L"--wake-network-retries",L"--reason",L"network-restored",
            L"--workspace-network-power",toWide(power.publication)},kWeakNetworkWorkerTimeoutMs,
            backgroundJob?&backgroundJob->cancelRequested:nullptr,backgroundJob?&backgroundJob->activeProcess:nullptr,power.worker);
        requireSteamPlanWorkerResult(&power,result);
        if (result.exitCode != 0 && result.output.find("NETWORK_RETRIES_SELECTED: 0") == std::string::npos) {
            requireSuccess(result);
        }
        return workspaceSnapshot(true,json::object(),backgroundJob,false,nullptr,&power);
    }
    if (command == "openFolder") {
        const auto path = toWide(jsonStringOr(arguments, "path"));
        if (path.empty()) throw std::runtime_error("Folder path is empty");
        requireWorkspaceWritePower(mediaPowerCurrent);
        ymcc::processEfficiency::shellExecute(g_window, L"open", L"explorer.exe", quoteArgument(path).c_str(), nullptr, SW_SHOWNORMAL);
        return json{{"opened", true}};
    }
    if (command == "openSteamWebsite") {
        static constexpr wchar_t kSteamAboutUrl[] = L"https://store.steampowered.com/about/";
        requireWorkspaceWritePower(mediaPowerCurrent);
        const auto result = ymcc::processEfficiency::shellExecute(g_window, L"open", kSteamAboutUrl, nullptr, nullptr, SW_SHOWNORMAL);
        if (reinterpret_cast<INT_PTR>(result) <= 32) throw std::runtime_error("无法打开 Steam 官方页面");
        return json{{"opened", true}, {"url", "https://store.steampowered.com/about/"}};
    }
    if (command == "activateWorkspace") {
        if (GetPropW(g_window, kStartupPendingProperty)) return json{{"activated", false}};
        // Controller polling is intentionally limited to the foreground
        // workspace window. Restore/activate it when a WebView modal is
        // opened by mouse input so the next XInput action reaches that modal.
        focusWorkspaceWindow();
        return json{{"activated", true}};
    }
    if (command == "keyboard") {
        wchar_t commonFiles[MAX_PATH]{};
        if (GetEnvironmentVariableW(L"CommonProgramFiles", commonFiles, MAX_PATH)) {
            const fs::path tabTip = fs::path(commonFiles) / L"microsoft shared" / L"ink" / L"TabTip.exe";
            // An explicit controller A is the only path that requests the
            // touch keyboard. Do not activate TabTip over the workspace:
            // stealing the foreground window here makes the next D-pad/A
            // event appear to be lost until the user clicks back.
            requireWorkspaceWritePower(mediaPowerCurrent);
            if (fs::is_regular_file(tabTip)) ymcc::processEfficiency::shellExecute(g_window, L"open", tabTip.c_str(), nullptr, nullptr, SW_SHOWNOACTIVATE);
        }
        return json{{"requested", true}};
    }
    throw std::runtime_error("Unknown workspace command");
}

struct AsyncResult {
    json message;
    uint64_t gameRemovalReply = 0;
    bool refreshWatchers = false;
    ULONGLONG steamPreflightDeadline = 0;
    std::shared_ptr<const ymcc::steaminfo::DeliveryWitness> steamReadWitness;
    std::shared_ptr<const custom_steam_library::workspacePower::CommandPermit> pickerPower;
    std::function<bool()> identitySearchPower;
    std::shared_ptr<const custom_steam_library::workspacePower::CommandPermit> artworkSearchPower;
};

static void settleIdentitySearchDelivery(AsyncResult& result) {
    if(!result.identitySearchPower||result.identitySearchPower())return;
    const auto& original=result.message;
    const bool progress=original.at("event")=="identity-search-started";
    if(progress){result.message=nullptr;return;}
    result.message={{"kind","event"},{"event","identity-search-failed"},
        {"executable",original.at("executable")},{"query",original.at("query")},
        {"jobId",original.at("jobId")},{"generation",original.at("generation")},
        {"error","media-power-superseded"},{"cancelled",true},{"retryable",false}};
}

static bool workspaceArtworkSearchReply(std::string_view command) noexcept {
    return command=="searchArtwork"||command=="mediaSearchVideos"||command=="mediaSearchConsoleVideos";
}

static void settleArtworkSearchDelivery(AsyncResult& result) {
    if(!result.artworkSearchPower)return;
    if(result.artworkSearchPower->current()){
        if(result.message.value("ok",false))result.message.at("result")["artworkSearchPower"]=result.artworkSearchPower->publicationKey();
        return;
    }
    const auto& original=result.message;
    result.message={{"kind","response"},{"id",original.at("id")},{"ok",false},
        {"error","media-power-superseded"},{"cancelled",true},
        {"jobId",original.at("jobId")},{"generation",original.at("generation")}};
}

static bool enqueueWorkspaceResult(std::unique_ptr<AsyncResult> result) noexcept {
    if (!result) return false;
    std::lock_guard<std::mutex> lock(g_resultPostMutex);
    const auto window = g_window.load();
    if (g_shuttingDown.load() || !window ||
        !PostMessageW(window, WM_WORKSPACE_RESULT, 0, reinterpret_cast<LPARAM>(result.get()))) return false;
    result.release();
    return true;
}

static void stopWorkspaceResultPosting(HWND window) noexcept {
    std::lock_guard<std::mutex> lock(g_resultPostMutex);
    g_shuttingDown = true;
    MSG message{};
    while (PeekMessageW(&message, window, WM_WORKSPACE_RESULT, WM_WORKSPACE_RESULT, PM_REMOVE))
        delete reinterpret_cast<AsyncResult*>(message.lParam);
}

struct HostBackgroundThread {
    std::thread thread;
    std::shared_ptr<std::atomic<bool>> finished;
};
static std::mutex g_hostThreadsMutex;
static std::vector<HostBackgroundThread> g_hostThreads;

static void launchHostBackgroundTask(std::function<void()> action) {
    std::lock_guard<std::mutex> lock(g_hostThreadsMutex);
    if (g_shuttingDown.load()) throw std::runtime_error("宿主正在关闭，未启动新后台任务");
    for (auto it = g_hostThreads.begin(); it != g_hostThreads.end();) {
        if (it->finished->load()) {
            if (it->thread.joinable()) it->thread.join();
            it = g_hostThreads.erase(it);
        } else ++it;
    }
    auto finished = std::make_shared<std::atomic<bool>>(false);
    // Allocate the bookkeeping entry before starting the thread: vector
    // allocation failure must not destroy a joinable temporary thread.
    g_hostThreads.push_back({std::thread{}, finished});
    try {
        g_hostThreads.back().thread = std::thread([action = std::move(action), finished] {
            try { action(); }
            catch (const std::exception& error) {
                try { appendUiError({{"kind", "background-task-unhandled"}, {"error", error.what()}}); } catch (...) {}
            }
            catch (...) { try { appendUiError({{"kind", "background-task-unhandled"}}); } catch (...) {} }
            finished->store(true);
        });
    } catch (...) { g_hostThreads.pop_back(); throw; }
}

static void joinHostBackgroundTasks() {
    std::vector<HostBackgroundThread> tasks;
    { std::lock_guard<std::mutex> lock(g_hostThreadsMutex); tasks.swap(g_hostThreads); }
    for (auto& task : tasks) if (task.thread.joinable()) task.thread.join();
}

// One delayed metadata pass per workspace session. No discovery/network worker
// or OPT installation work is started by this path.
static bool optiClientRunningForCatalogToolhelp() {
    HostIoHandle snapshot{CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)};
    if (snapshot.value == INVALID_HANDLE_VALUE) throw std::runtime_error("Cannot verify OPT client process state");
    PROCESSENTRY32W entry{sizeof(entry)};
    if (!Process32FirstW(snapshot.value, &entry)) {
        if (GetLastError() == ERROR_NO_MORE_FILES) return false;
        throw std::runtime_error("Cannot enumerate OPT client process state");
    }
    do {
        if (_wcsicmp(entry.szExeFile, L"OptiscalerClient.exe") == 0) return true;
    } while (Process32NextW(snapshot.value, &entry));
    if (GetLastError() != ERROR_NO_MORE_FILES) throw std::runtime_error("Incomplete OPT client process enumeration");
    return false;
}

static bool optiClientRunningForCatalog() {
    using namespace ymcc::processInventory;
    // Every check, including the write barriers, needs a fresh name census.
    const auto snapshot = read(resolveQuery(), currentTime, 0, false);
    if (snapshot && snapshot->status == Status::Unavailable) return optiClientRunningForCatalogToolhelp();
    if (!snapshot || snapshot->status != Status::Complete)
        throw std::runtime_error("Cannot verify OPT client process state");
    return std::any_of(snapshot->rows.begin(), snapshot->rows.end(), [](const Entry& row) {
        return _wcsicmp(row.name.c_str(), L"OptiscalerClient.exe") == 0;
    });
}

static std::string optiCatalogNewId() {
    GUID value{};
    if (FAILED(CoCreateGuid(&value))) throw std::runtime_error("Cannot create OPT catalog identity");
    wchar_t buffer[40]{};
    if (!StringFromGUID2(value, buffer, static_cast<int>(std::size(buffer))))
        throw std::runtime_error("Cannot format OPT catalog identity");
    std::string id = toUtf8(buffer);
    id.erase(std::remove_if(id.begin(), id.end(), [](char c) { return c == '{' || c == '}' || c == '-'; }), id.end());
    return id;
}

// Artwork is optional metadata. Read it only after matching an OPT row with a
// missing cover. One index per pass replaces one recursive search per game.
class OptiCatalogArtworkIndex {
    std::function<bool()> cancelled_;
    std::function<void()> checkpoint_;
    std::map<std::string,json> manual_, plan_, manifests_;
    json native_;
    bool scanned_=false;
    static std::string key(const std::string& path) { return custom_steam_library::opti_catalog::pathKey(path); }
    void check() const { if(checkpoint_)checkpoint_(); if(cancelled_()) throw std::runtime_error("OPT supplement cancelled"); }
    void scanManifests() {
        if(scanned_)return;scanned_=true;
        const auto root=g_dataRoot/L"artwork";
        std::error_code error;
        if(!fs::is_directory(root,error))return;
        size_t inspected=0;
        fs::recursive_directory_iterator it(root,fs::directory_options::skip_permission_denied,error),end;
        for(;!error&&it!=end&&++inspected<=20000;it.increment(error)) {
            check();
            if(inspected%32==0)Sleep(1);
            const auto path=it->path();const auto attributes=GetFileAttributesW(path.c_str());
            if(attributes!=INVALID_FILE_ATTRIBUTES&&(attributes&FILE_ATTRIBUTE_REPARSE_POINT)){it.disable_recursion_pending();continue;}
            if(path.filename()!=L"manifest.json"||!it->is_regular_file(error))continue;
            const auto manifest=readJson(path,json::object());const auto exe=key(jsonStringOr(manifest,"exe"));
            if(!exe.empty())manifests_.try_emplace(exe,manifest);
        }
    }
public:
    explicit OptiCatalogArtworkIndex(std::function<bool()> cancelled,std::function<void()> checkpoint={}):cancelled_(std::move(cancelled)),checkpoint_(std::move(checkpoint)) {
        check();const auto overrides=readArtworkOverrides();
        const auto overrideItems=jsonObjectOr(overrides,"items");
        for(const auto& [exe,item]:overrideItems.items()){
            check();const auto normalized=key(exe);
            if(exe==normalized)manual_.insert_or_assign(normalized,item);
            else manual_.try_emplace(normalized,item);
        }
        native_=jsonObjectOr(readJson(nativeSteamArtworkCachePath(),json::object()),"items");
        for(const auto& item:jsonArrayOr(newestCachedSteamPlan(true).document,"items")){
            check();plan_.try_emplace(key(jsonStringOr(item,"primaryExecutable")),item);}
    }
    std::string coverFor(const custom_steam_library::opti_catalog::Candidate& candidate) {
        check();const auto exe=key(candidate.executablePath);
        const auto manual=manual_.find(exe);const auto override=manual==manual_.end()?json::object():manual->second;
        const auto protection=jsonObjectOr(override,"artworkProtection");
        const auto isExportable = [&](const json& artwork, const char* type, bool preview) {
            return !jsonBoolOr(artwork, "previewOnlyManualFallback", false) &&
                (!artwork.contains("manualRecovery") || custom_steam_library::config::manualArtworkRecoveryMatchesSelection(artwork, override, type, preview));
        };
        // Preserve deliberate cover deletions; a local horizontal image is the
        // existing fallback and is considered only when its own slot permits it.
        for(const auto& [slot,type]:{std::pair{"cover","tall"},{"long","long"}}) {
            if(jsonStringOr(protection,slot)=="deleted")continue;
            auto source=hostManifestArtworkSource(jsonObjectOr(override,slot));
            if(!source.empty())return toUtf8(source.wstring());
            if(candidate.steamAppId>0) {
                const auto found=native_.find(std::to_string(candidate.steamAppId));
                if(found!=native_.end())source=hostManifestArtworkSource(jsonObjectOr(jsonObjectOr(*found,"artworkPreview"),type));
            } else {
                const auto record=plan_.find(exe);
                if(record!=plan_.end()) {
                    const auto preview=jsonObjectOr(jsonObjectOr(record->second,"artworkPreview"),type);
                    if(jsonStringOr(preview,"provider")!="steam-grid-existing" && isExportable(preview, type, true))source=hostManifestArtworkSource(preview);
                    const auto path=jsonStringOr(record->second,"artworkManifest");
                    if(!path.empty()&&!manifests_.contains(exe)) {
                        const auto manifest=readJson(fs::path(toWide(path)),json::object());
                        if(key(jsonStringOr(manifest,"exe"))==exe)manifests_.try_emplace(exe,manifest);
                    }
                }
                if(source.empty()&&record!=plan_.end()) {
                    const auto& item=record->second;
                    const auto shortId=joinedGridShortId(item);
                    const auto grid=fs::path(toWide(jsonStringOr(item,"gridDirectory")));
                    if(shortId&&grid.is_absolute()) {
                        // Use the current original without reading or rebuilding the preview cache.
                        if(const auto current=findJoinedGridArtwork(grid,shortId,type))source=current->first;
                    }
                }
                if(source.empty()) {
                    if(!manifests_.contains(exe))scanManifests();
                    const auto found=manifests_.find(exe);
                    if(found!=manifests_.end())for(const auto& art:jsonArrayOr(found->second,"artwork"))
                        if(jsonBoolOr(art,"ok",false)&&jsonStringOr(art,"type")==type && isExportable(art, type, false)) {
                            source=hostManifestArtworkSource(art);if(!source.empty())break;
                        }
                }
            }
            if(!source.empty())return toUtf8(source.wstring());
        }
        return {};
    }
};

static bool nativeSteamManifestMatches(const json& item, const fs::path& directory, int appId) {
    using custom_steam_library::opti_catalog::absolutePath;
    using custom_steam_library::opti_catalog::pathKey;
    const auto manifest = jsonStringOr(item, "nativeSteamManifestPath",
        jsonStringOr(jsonObjectOr(item, "nativeSteam"), "manifestPath"));
    if (!absolutePath(manifest)) return false;
    const auto common = directory.parent_path(), steamApps = common.parent_path();
    if (pathKey(toUtf8(common.filename().wstring())) != "common" ||
        pathKey(toUtf8(steamApps.filename().wstring())) != "steamapps" ||
        pathKey(manifest) != pathKey(toUtf8((steamApps / (L"appmanifest_" + std::to_wstring(appId) + L".acf")).wstring())))
        return false;
    try {
        const auto text = readText(fs::path(toWide(manifest)), 2u << 20);
        const auto roots = ymcc::steamdeck::Vdf(text).parse();
        const auto* app = ymcc::steamdeck::unique(roots, "AppState");
        if (!app || !app->object || ymcc::steamdeck::scalar(app->children, "appid") != std::to_string(appId)) return false;
        const auto install = ymcc::steamdeck::scalar(app->children, "installdir");
        return !install.empty() && install.find_first_of("/\\") == std::string::npos &&
            pathKey(install) == pathKey(toUtf8(directory.filename().wstring()));
    } catch (const std::runtime_error&) { return false; }
}

using OptiSteamFactsReader = std::function<ymcc::steaminfo::Facts(std::uint32_t)>;

// Cold explicit OPT opens may use current Steam installation facts, without
// starting library discovery or looking for executables anywhere on disk.
static std::vector<custom_steam_library::opti_catalog::Candidate> optiColdSteamCandidates(
    custom_steam_library::opti_catalog::WorkBudget& budget, const OptiSteamFactsReader& readFacts) {
    using namespace custom_steam_library::opti_catalog;
    namespace config = custom_steam_library::config;
    const auto policy = config::readRuntime(g_dataRoot/L"config"/L"library-config.json");
    if (policy.unreadable || (policy.exists && (!policy.document || !config::structurallyValid(*policy.document,true)))) return {};
    const auto& settings = policy.document.value_or(json::object());
    if (jsonBoolOr(settings,"scanRootsExplicitlyCleared",false)) return {};
    std::set<std::string> excluded;
    for (const auto& row : jsonArrayOr(settings,"excludedGameDirectories")) {
        budget.checkpoint();
        const auto key=pathKey(row.is_string()?row.get<std::string>():jsonStringOr(row,"path"));
        if (!key.empty()) excluded.insert(key);
    }
    const auto buckets=jsonObjectOr(settings,"manualBuckets");
    for (const auto& [key,row] : buckets.items()) {
        budget.checkpoint();
        if (jsonStringOr(row,"bucket")=="non-game") excluded.insert(pathKey(jsonStringOr(row,"gameDirectory",key)));
    }
    const auto local=[](const std::string& value) {
        if (!absolutePath(value)) return fs::path{};
        auto path=fs::path(toWide(value)).lexically_normal();
        if (path.filename().empty() && path!=path.root_path()) path=path.parent_path();
        if (GetDriveTypeW(path.root_path().c_str())!=DRIVE_FIXED || !hostRootPathInspectable(path)) return fs::path{};
        return path;
    };
    budget.checkpoint();
    const auto facts=readFacts(ymcc::steaminfo::Installations);
    if (!facts.available) return {};
    fs::path primary;
    for (const auto& fact : facts.installations) {
        budget.checkpoint();
        if (fact.error!=ERROR_SUCCESS) continue;
        auto root=local(fact.path);
        if (!root.empty() && hostRootPathInspectable(root/L"steam.exe") && hostRegularFile(root/L"steam.exe")) {
            primary=std::move(root); break;
        }
    }
    if (primary.empty()) return {};
    std::map<std::string,fs::path> roots;
    roots.emplace(pathKey(toUtf8(primary.wstring())),primary);
    const auto index=primary/L"steamapps"/L"libraryfolders.vdf";
    if (hostRootPathInspectable(index)) {
        try {
            const auto bytes=readText(index,2u<<20);
            if (!bytes.empty()) for (const auto& declared : ymcc::steamdeck::libraryPaths(bytes)) {
                budget.checkpoint();
                auto root=local(declared);
                if (!root.empty()) roots.try_emplace(pathKey(toUtf8(root.wstring())),std::move(root));
            }
        } catch (const custom_steam_library::opti_catalog::WorkLimit&) { throw; }
        catch (const std::runtime_error&) { budget.checkpoint(); }
    }
    constexpr size_t rootCap=16,entryCap=2048,manifestCap=512,aggregateCap=16u<<20,fileCap=512u<<10;
    if (roots.size()>rootCap) return {};
    const auto number=[](const std::string& value) -> unsigned {
        unsigned out=0;
        const auto parsed=std::from_chars(value.data(),value.data()+value.size(),out);
        return parsed.ec==std::errc{} && parsed.ptr==value.data()+value.size()?out:0;
    };
    std::map<std::string,std::vector<Candidate>> byDirectory;
    std::map<int,size_t> idCounts;
    size_t entries=0,manifests=0,bytesRead=0;
    for (const auto& [_,root] : roots) {
        budget.checkpoint();
        const auto apps=root/L"steamapps";
        if (!hostRootPathInspectable(apps)) continue;
        std::error_code error;
        for (fs::directory_iterator it(apps,error),end; !error && it!=end; it.increment(error)) {
            budget.checkpoint();
            if (++entries>entryCap) return {};
            const auto filename=pathKey(toUtf8(it->path().filename().wstring()));
            constexpr std::string_view prefix="appmanifest_",suffix=".acf";
            if (!filename.starts_with(prefix) || !filename.ends_with(suffix)) continue;
            const auto id=number(filename.substr(prefix.size(),filename.size()-prefix.size()-suffix.size()));
            if (!id || id>INT_MAX || !hostRootPathInspectable(it->path())) continue;
            if (++manifests>manifestCap || bytesRead>=aggregateCap) return {};
            std::string text;
            try { text=readText(it->path(),(std::min)(fileCap,aggregateCap-bytesRead)); }
            catch (const std::runtime_error&) { continue; }
            bytesRead+=text.size();
            if (text.empty() || text.find('\0')!=std::string::npos) continue;
            try {
                const auto nodes=ymcc::steamdeck::Vdf(text).parse();
                const auto* app=ymcc::steamdeck::unique(nodes,"AppState");
                if (!app || !app->object || ymcc::steamdeck::scalar(app->children,"appid")!=std::to_string(id)) continue;
                const auto dir=ymcc::steamdeck::scalar(app->children,"installdir");
                const auto flags=number(ymcc::steamdeck::scalar(app->children,"StateFlags"));
                constexpr unsigned installed=4, unusable=1|32|128|2048; // EAppState: uninstalled, files missing/corrupt, uninstalling
                if (!(flags&installed) || (flags&unusable) || dir.empty() || dir.back()=='.' || dir.back()==' ' ||
                    dir.find_first_of("/\\")!=std::string::npos) continue;
                const auto name=ymcc::steamdeck::scalar(app->children,"name");
                const auto directory=apps/L"common"/toWide(dir);
                Candidate item{toUtf8(directory.wstring()),{},name,{},static_cast<int>(id)};
                if (!valid(item) || !hostRootPathInspectable(directory)) continue;
                std::error_code directoryError;
                if (!fs::is_directory(directory,directoryError) || directoryError) continue;
                const auto key=pathKey(item.installPath);
                ++idCounts[item.steamAppId];
                auto& matches=byDirectory[key];
                const bool excludedPath=std::any_of(excluded.begin(),excluded.end(),[&](const auto& path){return key==path || key.starts_with(path+"\\");});
                if (name.empty() || excludedPath || custom_steam_library::builtinExcludedSteamToolName(name) ||
                    custom_steam_library::builtinExcludedSteamToolPath(item.installPath) || custom_steam_library::builtinExcludedSteamAppId(id))
                    item.name.clear();
                matches.push_back(std::move(item));
            } catch (const std::runtime_error&) { /* A changing or malformed manifest grants no candidate. */ }
        }
        if (error && error!=std::errc::no_such_file_or_directory) return {};
    }
    std::vector<Candidate> result;
    for (auto& [_,matches] : byDirectory) {
        budget.checkpoint();
        if (matches.size()==1 && !matches[0].name.empty() && idCounts[matches[0].steamAppId]==1)
            result.push_back(std::move(matches[0]));
    }
    return result;
}

static std::vector<custom_steam_library::opti_catalog::Candidate> optiCatalogCandidates(
    const std::function<bool()>& cancelled = [] { return g_shuttingDown.load(); }, bool includeCovers = true,
    bool* inventoryAvailable = nullptr) {
    using namespace custom_steam_library::opti_catalog;
    WorkBudget enumeration(cancelled,ymcc::optiStartup::workerBudgetMs);
    const auto library=readJson(g_dataRoot/L"state"/L"library-scan.json",json::object());
    const auto scanned=jsonArrayOr(library,"games");
    const auto games=custom_steam_library::uniqueExecutableInventory(scanned,pathKey);
    const auto cached=newestCachedSteamPlan(true);
    // Exact EXE + installation directory (or recorded current alias), same
    // library only. A store ID/title never grants non-Steam ownership.
    std::map<std::pair<std::string,std::string>,const json*> owned;
    std::vector<const json*> nativePlan;
    const bool allowNativePlan=library.contains("games")&&library["games"].is_array()&&
        !jsonBoolOr(library,"nativeSteamInstallationUnavailable",false)&&!library.contains("libraryScanRecovery");
    if(inventoryAvailable)*inventoryAvailable=allowNativePlan;
    if(isPlanForCurrentLibrary(cached.document)&&cached.document.contains("items")&&cached.document["items"].is_array())for(const auto& item:cached.document["items"]) {
        enumeration.checkpoint();
        if(!steamPlanItemAlreadyOwned(item))continue;
        if(allowNativePlan&&isNativeSteamRecord(item)&&jsonStringOr(item,"status")=="already-in-steam"&&
            !jsonBoolOr(item,"nativeSteamScanUnconfirmed",false)&&!jsonBoolOr(item,"unrecognizedTool",false)&&
            jsonStringOr(item,"contentType")!="non-game"&&!custom_steam_library::builtinExcludedSteamTool(item))
            nativePlan.push_back(&item);
        const auto exe=pathKey(jsonStringOr(item,"primaryExecutable")),dir=pathKey(jsonStringOr(item,"gameDirectory"));
        if(!exe.empty()&&!dir.empty())owned.try_emplace(std::make_pair(exe,dir),&item);
    }
    std::unique_ptr<OptiCatalogArtworkIndex> artwork;
    auto addCover=[&](Candidate& candidate) {
        if(!includeCovers)return;
        if(!artwork)artwork=std::make_unique<OptiCatalogArtworkIndex>(cancelled,[&]{enumeration.checkpoint();});
        candidate.coverPath=artwork->coverFor(candidate);
    };
    std::vector<Candidate> candidates;size_t inspected=0;
    for(const auto& game:games) {
        enumeration.checkpoint();
        if(cancelled())throw std::runtime_error("OPT supplement cancelled");
        if(++inspected%32==0)Sleep(1);
        const auto executable=jsonStringOr(game,"primaryExecutable"),directory=jsonStringOr(game,"gameDirectory");
        const bool native=jsonBoolOr(game,"steamNative",false)||jsonStringOr(game,"contentType")=="steam-native";
        const json* item=&game;
        if(!native) {
            auto found=owned.find({pathKey(executable),pathKey(directory)});
            if(found==owned.end())for(const auto& alias:jsonArrayOr(game,"alternateGameDirectories")) {
                if(!alias.is_string())continue;
                found=owned.find({pathKey(executable),pathKey(alias.get<std::string>())});if(found!=owned.end())break;
            }
            if(found==owned.end())continue;
            item=found->second;
        }
        Candidate candidate;
        candidate.installPath=jsonStringOr(*item,"gameDirectory");
        candidate.executablePath=jsonStringOr(*item,"primaryExecutable");
        candidate.name=jsonStringOr(*item,"formalName",jsonStringOr(*item,"directoryName",jsonStringOr(game,"directoryName")));
        if(native) {
            const auto id=nativeSteamAppIdFromRecord(game);if(id<=0||id>INT_MAX)continue;
            candidate.steamAppId=static_cast<int>(id);
        }
        if(!valid(candidate))continue;
        std::error_code error;
        if(!fs::is_directory(fs::path(toWide(candidate.installPath)),error)||error)continue;
        if(!candidate.executablePath.empty()&&(!fs::is_regular_file(fs::path(toWide(candidate.executablePath)),error)||error))continue;
        addCover(candidate);
        candidates.push_back(std::move(candidate));if(candidates.size()>=maxGames)break;
    }
    if(nativePlan.empty()||candidates.size()>=maxGames)return candidates;

    // The cached plan can include native installations outside the latest
    // scan. Never resurrect a directory the user or current scan excluded.
    std::unordered_set<std::string> blockedDirectories;
    std::unordered_set<int64_t> nativeIds;
    namespace config = custom_steam_library::config;
    const auto policy = config::readRuntime(g_dataRoot/L"config"/L"library-config.json");
    if (policy.unreadable || (policy.exists && (!policy.document || !config::structurallyValid(*policy.document,true))))
        return candidates;
    if (policy.document) {
        for (const auto& row : jsonArrayOr(*policy.document,"excludedGameDirectories")) {
            enumeration.checkpoint();
            const auto path = pathKey(row.is_string() ? row.get<std::string>() : jsonStringOr(row,"path"));
            if (!path.empty()) blockedDirectories.insert(path);
        }
        const auto buckets = jsonObjectOr(*policy.document,"manualBuckets");
        for (const auto& [key,row] : buckets.items()) {
            enumeration.checkpoint();
            if (jsonStringOr(row,"bucket")=="non-game")
                blockedDirectories.insert(pathKey(jsonStringOr(row,"gameDirectory",key)));
        }
    }
    for (const auto& row : jsonArrayOr(library,"skippedDirectories")) {
        enumeration.checkpoint();
        const auto directory = pathKey(jsonStringOr(row,"path"));
        if (!directory.empty()) blockedDirectories.insert(directory);
    }
    const auto reserveScanRow=[&](const json& row) {
        enumeration.checkpoint();
        const auto directory=pathKey(jsonStringOr(row,"gameDirectory"));
        if(!directory.empty())blockedDirectories.insert(directory);
        if(isNativeSteamRecord(row)) {
            const auto id=nativeSteamAppIdFromRecord(row);
            if(id>0)nativeIds.insert(id);
        }
    };
    for(const auto& row:scanned)reserveScanRow(row);
    std::unordered_set<std::string> weakMissingDirectories, weakMissingBindings;
    std::unordered_set<int64_t> weakMissingIds;
    for(const auto& row:jsonArrayOr(library,"missingGames")) {
        enumeration.checkpoint();
        const auto id=jsonIntegerOr(row,"nativeSteamAppId",0);
        const auto directory=jsonStringOr(row,"gameDirectory"),exe=jsonStringOr(row,"primaryExecutable");
        // Older custom scans could omit an entire native Steam library and
        // label its still-installed games "missing-or-filtered". Only the
        // exact retained native binding can be rechecked against disk below.
        if(id>0&&id<=INT_MAX&&isNativeSteamRecord(row)&&!jsonBoolOr(row,"nativeSteamScanUnconfirmed",false)&&
            !jsonBoolOr(row,"unrecognizedTool",false)&&!custom_steam_library::builtinExcludedSteamTool(row)&&
            jsonStringOr(row,"contentType")!="non-game"&&
            jsonStringOr(row,"lifecycleStatus")=="primary-executable-missing-or-filtered"&&!exe.empty()&&
            valid(Candidate{directory,exe,{},{},static_cast<int>(id)})) {
            weakMissingDirectories.insert(pathKey(directory));
            weakMissingIds.insert(id);
            weakMissingBindings.insert(candidateKey(Candidate{directory,exe,{},{},static_cast<int>(id)}));
        } else reserveScanRow(row);
    }
    for(const auto& row:jsonArrayOr(library,"unscannedGames")) {
        enumeration.checkpoint();
        if(jsonBoolOr(row,"nativeSteamScanUnconfirmed",false))reserveScanRow(row);
    }
    for(const auto* item:nativePlan) {
        enumeration.checkpoint();
        if(++inspected%32==0)Sleep(1);
        const auto id=jsonIntegerOr(*item,"nativeSteamAppId",0);
        if(id<=0||id>INT_MAX||nativeIds.contains(id))continue;
        Candidate candidate{jsonStringOr(*item,"gameDirectory"),jsonStringOr(*item,"primaryExecutable"),
            jsonStringOr(*item,"formalName",jsonStringOr(*item,"directoryName")),{},static_cast<int>(id)};
        const auto directoryKey=pathKey(candidate.installPath);
        if(blockedDirectories.contains(directoryKey)||!valid(candidate))continue;
        if((weakMissingIds.contains(id)||weakMissingDirectories.contains(directoryKey))&&
            !weakMissingBindings.contains(candidateKey(candidate)))continue;
        auto directory=fs::path(toWide(candidate.installPath)).lexically_normal();
        if(directory.filename().empty())directory=directory.parent_path();
        std::error_code error;
        if(!fs::is_directory(directory,error)||!nativeSteamManifestMatches(*item,directory,candidate.steamAppId))continue;
        if(!candidate.executablePath.empty()&&!fs::is_regular_file(fs::path(toWide(candidate.executablePath)),error))continue;
        addCover(candidate);
        nativeIds.insert(id);
        blockedDirectories.insert(directoryKey);
        candidates.push_back(std::move(candidate));if(candidates.size()>=maxGames)break;
    }
    return candidates;
}

static void writeOptiStartupBytesOnce(const fs::path& path, std::string_view bytes) {
    requireHostDataRootReady();
    fs::create_directories(custom_steam_library::ioPath(path.parent_path()));
    HostStagedFile temporary{hostTemporaryPath(path)};
    writeHostBytes(temporary.path, bytes);
    // The startup task has no retry policy, including locked-file activation.
    if (!MoveFileExW(custom_steam_library::ioPath(temporary.path).c_str(), custom_steam_library::ioPath(path).c_str(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
        throw std::runtime_error("OPT startup atomic replacement failed");
}

static json supplementOptiCatalog(const fs::path& clientRoot,
    const std::vector<custom_steam_library::opti_catalog::Candidate>& candidates,
    std::function<bool()> running = optiClientRunningForCatalog,
    std::function<bool()> cancelled = [] { return g_shuttingDown.load(); },
    std::function<bool()> permitted = [] { return true; },
    custom_steam_library::opti_catalog::WorkBudget* sharedBudget = nullptr) {
    requireHostDataRootReady();
    using namespace custom_steam_library::opti_catalog;
    WorkBudget localBudget(cancelled);
    auto& budget=sharedBudget?*sharedBudget:localBudget;
    const auto catalog = clientRoot / L"games.json";
    Ports ports;
    ports.read = [&]() -> std::optional<std::string> {
        if (!hostRegularFile(catalog)) return std::nullopt;
        return readText(catalog, maxCatalogBytes);
    };
    const auto requirePermission = [&] {
        if (cancelled() || !permitted()) throw std::runtime_error("OPT supplement owner revoked");
    };
    ports.backup = [&](const std::string& bytes) { requirePermission(); writeOptiStartupBytesOnce(clientRoot / L"games.json.ymcc.bak", bytes); };
    ports.commit = [&](const std::string& bytes) { requirePermission(); writeOptiStartupBytesOnce(catalog, bytes); };
    ports.clientRunning = std::move(running);
    ports.cancelled = cancelled;
    ports.pace = [&] { budget.item(); };
    ports.checkpoint = [&] { budget.checkpoint(); };
    ports.newId = optiCatalogNewId;
    std::unique_ptr<OptiCatalogArtworkIndex> artwork;
    ports.resolveCover = [&](const Candidate& item) {
        if (!artwork) artwork = std::make_unique<OptiCatalogArtworkIndex>(cancelled,[&]{budget.checkpoint();});
        return artwork->coverFor(item);
    };
    ports.copyCover = [&](const Candidate& item) -> std::string {
        requirePermission();
        const fs::path source(toWide(item.coverPath));
        if (!source.is_absolute() || !supportedArtworkFile(source)) throw std::runtime_error("Invalid OPT cover path");
        if (fs::file_size(source) > (25u << 20)) throw std::runtime_error("OPT cover exceeds limit");
        const auto covers = clientRoot / L"Covers";
        requireHostDataRootReady();
        fs::create_directories(covers);
        requirePermission();
        const auto destination = covers / (toWide("YMCC_" + optiCatalogNewId()) + source.extension().wstring());
        if (!CopyFileW(custom_steam_library::ioPath(source).c_str(), custom_steam_library::ioPath(destination).c_str(), TRUE))
            throw std::runtime_error("OPT cover copy failed");
        return toUtf8(destination.wstring());
    };
    return supplement(candidates, ports).document();
}

static fs::path optiCatalogClientRoot() {
    PWSTR roaming = nullptr;
    if (FAILED(SHGetKnownFolderPath(FOLDERID_RoamingAppData, KF_FLAG_DONT_VERIFY, nullptr, &roaming)))
        throw std::runtime_error("Cannot resolve Windows roaming profile");
    struct FreeRoaming { PWSTR value; ~FreeRoaming() { CoTaskMemFree(value); } } free{roaming};
    return fs::path(roaming) / L"OptiscalerClient";
}

struct OptiCatalogCostSample {
    ULONGLONG tick=GetTickCount64();
    uint64_t cpu=0;IO_COUNTERS io{};
    static uint64_t cpuTicks() noexcept {
        FILETIME created{},exited{},kernel{},user{};
        if(!GetProcessTimes(GetCurrentProcess(),&created,&exited,&kernel,&user))return 0;
        const auto ticks=[](FILETIME value){ULARGE_INTEGER n{};n.LowPart=value.dwLowDateTime;n.HighPart=value.dwHighDateTime;return n.QuadPart;};
        return ticks(kernel)+ticks(user);
    }
    OptiCatalogCostSample(){cpu=cpuTicks();GetProcessIoCounters(GetCurrentProcess(),&io);}
    json finish()const {
        IO_COUNTERS after{};const bool known=GetProcessIoCounters(GetCurrentProcess(),&after)!=FALSE;
        PROCESS_MEMORY_COUNTERS_EX memory{};memory.cb=sizeof(memory);
        const bool memoryKnown=K32GetProcessMemoryInfo(GetCurrentProcess(),reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&memory),sizeof(memory))!=FALSE;
        const auto afterCpu=cpuTicks();
        json result={{"elapsedMs",GetTickCount64()-tick},{"cpuMs",double(afterCpu>=cpu?afterCpu-cpu:0)/10000.0},
            {"scope","this one process pass; elapsed includes intentional pacing; peak memory is process lifetime"}};
        if(known){result["readBytes"]=after.ReadTransferCount-io.ReadTransferCount;result["writtenBytes"]=after.WriteTransferCount-io.WriteTransferCount;}
        if(memoryKnown){result["peakWorkingSetBytes"]=memory.PeakWorkingSetSize;result["privateBytes"]=memory.PrivateUsage;}
        return result;
    }
};

static bool optiCatalogClientInstalled() {
    return hostRegularFile(fs::path(L"C:/SOFT/OptiscalerClient/OptiscalerClient.exe"));
}

static json runOptiCatalogSupplement(const std::function<bool()>& cancelled,
    const std::function<bool()>& permitted, const std::string& trigger,
    const std::function<fs::path()>& clientRootFor = optiCatalogClientRoot,
    std::function<bool()> running = optiClientRunningForCatalog,
    const std::function<bool()>& installed = optiCatalogClientInstalled,
    const OptiSteamFactsReader& readFacts = [](std::uint32_t mask){return ymcc::steaminfo::read(mask);},
    const fs::path& selected = {}) {
    const OptiCatalogCostSample cost;
    const bool backgroundMode = SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN) != FALSE;
    if (!backgroundMode) SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_LOWEST);
    struct EndBackgroundMode {
        bool active;
        ~EndBackgroundMode() { if (active) SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_END); }
    } background{backgroundMode};
    json receipt;fs::path clientRoot;
    try {
        if (cancelled() || !permitted()) return {{"status", "cancelled"}};
        clientRoot = clientRootFor();
        std::error_code error;
        const bool configured=fs::is_directory(clientRoot,error)&&!error;
        if (!configured && trigger!="ymcc-client-open" && !installed()) {
            receipt = {{"status", "idle"}, {"reason", "client-not-configured"}};
        } else if (running()) {
            receipt = {{"status", "deferred"}, {"reason", "client-running"}};
        } else {
            if(!configured) {
                requireHostDataRootReady();
                if(cancelled()||!permitted())return {{"status","cancelled"}};
                fs::create_directories(clientRoot); // Installed first start and explicit open both seed missing data.
            }
            // A visible window and a media worker can coexist. Only one metadata
            // transaction owns this user's OPT catalog; the other skips its pass.
            const auto name = L"Local\\YMCC-OptiCatalog-" + ymcc::media::wide(
                ymcc::media::digestKey(toUtf8(normalizedPathKey(clientRoot))));
            HostIoHandle mutex{CreateMutexW(nullptr, FALSE, name.c_str())};
            if (mutex.value == nullptr || mutex.value == INVALID_HANDLE_VALUE)
                throw std::runtime_error("Cannot acquire OPT supplement ownership");
            const auto locked = WaitForSingleObject(mutex.value, 0);
            if (locked != WAIT_OBJECT_0 && locked != WAIT_ABANDONED) {
                receipt = {{"status", "deferred"}, {"reason", "supplement-already-running"}};
            } else {
                struct Release { HANDLE handle; ~Release() { ReleaseMutex(handle); } } release{mutex.value};
                using namespace custom_steam_library::opti_catalog;
                WorkBudget budget(cancelled);
                bool inventoryAvailable=false;
                std::vector<Candidate> candidates;
                if(selected.empty()) {
                    candidates=optiCatalogCandidates(cancelled, false, &inventoryAvailable);
                } else {
                    Candidate candidate{toUtf8(selected.parent_path().wstring()),toUtf8(selected.wstring()),
                        toUtf8(selected.stem().wstring()),{},0,true};
                    if(!valid(candidate)||!fs::is_regular_file(selected,error)||error)
                        return {{"status","error"},{"reason","invalid-selected-executable"}};
                    candidates.push_back(std::move(candidate));
                }
                bool coldSteam=false;
                if(trigger=="ymcc-client-open"&&!inventoryAvailable&&candidates.empty()) {
                    const auto scan=g_dataRoot/L"state"/L"library-scan.json";
                    const auto state=fs::symlink_status(scan,error);
                    if (state.type()==fs::file_type::not_found && (!error || error==std::errc::no_such_file_or_directory) &&
                        hostRootPathInspectable(scan)) {
                        candidates=optiColdSteamCandidates(budget,readFacts);
                        coldSteam=!candidates.empty();
                    }
                }
                const auto previous=selected.empty()?readJson(g_dataRoot/L"state"/L"last-opti-client-supplement.json",json::object()):json::object();
                // A cursor belongs to this exact client. Removed candidates simply
                // fall back to normal order; missing covers cannot starve the tail.
                const bool resumed=jsonStringOr(previous,"clientRoot")==toUtf8(normalizedPathKey(clientRoot)) &&
                    jsonBoolOr(previous,"workLimited",false) && resumeCandidates(candidates,jsonStringOr(previous,"nextCandidate"));
                receipt = supplementOptiCatalog(clientRoot, candidates,
                    std::move(running), cancelled, permitted, &budget);
                if(!selected.empty() && receipt.value("skipped",0)>0)
                    return {{"status","error"},{"reason","selected-catalog-identity-not-admitted"}};
                if(trigger=="ymcc-client-open"&&!inventoryAvailable&&candidates.empty()&&receipt["status"]=="idle") {
                    receipt["status"]="deferred";
                    receipt["reason"]="library-scan-unavailable";
                }
                if(coldSteam)receipt["inventorySource"]="steam-manifests";
                receipt["resumed"]=resumed;
                receipt["clientRoot"]=toUtf8(normalizedPathKey(clientRoot));
            }
        }
    } catch (const custom_steam_library::opti_catalog::WorkLimit&) {
        receipt={{"status","deferred"},{"reason","work-budget"},{"workLimited",true}};
    } catch (...) {
        // The single startup attempt ends here. No retry, receipt, renderer
        // event, notification or dialog is emitted on any error.
        return {{"status", cancelled() ? "cancelled" : "error"}};
    }
    // A skipped attempt must not erase the previous bounded pass's cursor.
    // This preserves queue fairness when OPT was open at the next YMCC start.
    if (!selected.empty()) return receipt; // Do not replace the automatic pass's resume cursor.
    if(receipt.value("status",std::string{})=="deferred"&&!receipt.contains("nextCandidate")&&!clientRoot.empty()) {
        const auto previous=readJson(g_dataRoot/L"state"/L"last-opti-client-supplement.json",json::object());
        if(jsonStringOr(previous,"clientRoot")==toUtf8(normalizedPathKey(clientRoot))&&jsonBoolOr(previous,"workLimited",false))
            for(const auto* field:{"clientRoot","workLimited","nextCandidate"})
                if(previous.contains(field))receipt[field]=previous[field];
    }
    receipt["cost"] = cost.finish();
    receipt["trigger"] = trigger;
    receipt["startupDelayMs"] = custom_steam_library::opti_catalog::startupDelayMs;
    receipt["itemDelayMs"] = custom_steam_library::opti_catalog::itemDelayMs;
    receipt["workBudgetMs"] = custom_steam_library::opti_catalog::workBudgetMs;
    receipt["ownerBudgetMs"] = ymcc::optiStartup::workerBudgetMs;
    receipt["recordedAt"] = unixTimeMsHost();
    if (!cancelled() && permitted()) {
        try { writeOptiStartupBytesOnce(g_dataRoot / L"state" / L"last-opti-client-supplement.json", receipt.dump(2) + '\n'); }
        catch (...) { return {{"status", "error"}}; }
    }
    return receipt;
}

// The renderer receives the child exit code via optiClient.prepareCatalog.
static int optiCatalogPreparationExitCode(const json& result) {
    if (jsonStringOr(result,"status") == "deferred") {
        const auto reason = jsonStringOr(result,"reason");
        return reason=="client-running"?20:reason=="library-scan-unavailable"?22:21;
    }
    // A bounded pass may commit a prefix but still have a continuation.
    if (jsonBoolOr(result,"workLimited",false)) return 21;
    return jsonStringOr(result,"inventorySource")=="steam-manifests"?23:0;
}

static std::optional<int> runLibraryOptiStartupEntrypoint(const fs::path& appRoot,
    const std::function<fs::path()>& clientRootFor = optiCatalogClientRoot,
    std::function<bool()> running = optiClientRunningForCatalog,
    const std::function<bool()>& installed = optiCatalogClientInstalled,
    const OptiSteamFactsReader& readFacts = [](std::uint32_t mask){return ymcc::steaminfo::read(mask);}) {
    bool explicitOpen=false;int preparationCode=0;fs::path selected;
    const auto admitted=ymcc::optiStartup::entrypoint(appRoot, [&](const std::function<bool()>& cancelled) {
        g_dataRoot = custom_steam_library::defaultDataRoot(appRoot);
        const HRESULT com = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
        struct EndCom { bool active; ~EndCom() { if (active) CoUninitialize(); } } endCom{SUCCEEDED(com)};
        const auto result = runOptiCatalogSupplement(cancelled, [&] { return !cancelled(); },
            !selected.empty()?"ymcc-selected-game":explicitOpen?"ymcc-client-open":"ymcc-startup-once",
            clientRootFor, std::move(running), installed, readFacts, selected);
        if (result.value("status", std::string{}) == "error") throw std::runtime_error("OPT startup supplement failed");
        if (explicitOpen) preparationCode = optiCatalogPreparationExitCode(result);
    }, &explicitOpen, &selected);
    return admitted&&*admitted==0?std::optional<int>{preparationCode}:admitted;
}

static json scrapeStateSnapshot() {
    std::lock_guard<std::mutex> lock(g_scrapeStateMutex);
    if (!g_scrapeState.is_object()) g_scrapeState = json::object();
    return g_scrapeState;
}

static int releaseYearFromValueHost(const json& value) {
    auto yearFromText = [](const std::string& raw) {
        for (size_t index = 0; index + 4 <= raw.size(); ++index) {
            if (!std::isdigit(static_cast<unsigned char>(raw[index])) ||
                !std::isdigit(static_cast<unsigned char>(raw[index + 1])) ||
                !std::isdigit(static_cast<unsigned char>(raw[index + 2])) ||
                !std::isdigit(static_cast<unsigned char>(raw[index + 3]))) continue;
            const int year = (raw[index] - '0') * 1000 + (raw[index + 1] - '0') * 100 +
                (raw[index + 2] - '0') * 10 + (raw[index + 3] - '0');
            if (year >= 1900 && year <= 2100) return year;
        }
        return 0;
    };
    if (value.is_number_integer() || value.is_number_unsigned()) {
        try {
            const auto number = value.get<int64_t>();
            if (number >= 1900 && number <= 2100) return static_cast<int>(number);
            if (number >= 946684800 && number <= 4102444800) {
                const std::time_t timestamp = static_cast<std::time_t>(number);
                const auto* utc = std::gmtime(&timestamp);
                if (utc && utc->tm_year >= 0) return utc->tm_year + 1900;
            }
            return 0;
        } catch (...) { return 0; }
    }
    if (value.is_string()) return yearFromText(value.get<std::string>());
    if (value.is_array()) {
        for (const auto& item : value) {
            const int year = releaseYearFromValueHost(item);
            if (year > 0) return year;
        }
        return 0;
    }
    if (!value.is_object()) return 0;
    for (const char* key : {"year", "releaseYear", "date", "display", "release_date", "releaseDate"}) {
        if (!value.contains(key)) continue;
        const int year = releaseYearFromValueHost(value[key]);
        if (year > 0) return year;
    }
    for (const auto& [_, item] : value.items()) {
        const int year = releaseYearFromValueHost(item);
        if (year > 0) return year;
    }
    return 0;
}

static std::string releaseDisplayFromValueHost(const json& value) {
    if (value.is_string()) return trimHost(value.get<std::string>());
    if (!value.is_object()) return {};
    for (const char* key : {"display", "date"}) {
        if (value.contains(key) && value[key].is_string()) return trimHost(value[key].get<std::string>());
    }
    for (const char* key : {"release_date", "releaseDate"}) {
        if (value.contains(key)) {
            const auto display = releaseDisplayFromValueHost(value[key]);
            if (!display.empty()) return display;
        }
    }
    return {};
}

static void mergeIdentityCandidateMetadata(json& target, const json& source) {
    // The same AppID is present in several audit layers: preliminary ranked
    // search entries and the later appdetails-verified entry. Keep the better
    // score, but never let the earlier entry erase a year found by the later
    // one.
    const int targetYear = releaseYearFromValueHost(target.value("year", json(nullptr)));
    if (targetYear <= 0) {
        int sourceYear = releaseYearFromValueHost(source.value("year", json(nullptr)));
        if (sourceYear <= 0) sourceYear = releaseYearFromValueHost(source.value("releaseYear", json(nullptr)));
        if (sourceYear <= 0) sourceYear = releaseYearFromValueHost(source.value("releaseDate", json(nullptr)));
        if (sourceYear > 0) {
            target["year"] = sourceYear;
            target["releaseYear"] = sourceYear;
        }
    }
    if (releaseDisplayFromValueHost(target.value("releaseDate", json(nullptr))).empty()) {
        const auto sourceDisplay = releaseDisplayFromValueHost(source.value("releaseDate", json(nullptr)));
        if (!sourceDisplay.empty()) target["releaseDate"] = sourceDisplay;
    }
}

static void collectIdentitySearchCandidates(const json& value, std::vector<json>& output, const std::string& providerHint) {
    if (value.is_array()) { for (const auto& item : value) collectIdentitySearchCandidates(item, output, providerHint); return; }
    if (!value.is_object()) return;
    const auto provider = jsonStringOr(value, "provider", providerHint);
    std::string candidateName = jsonStringOr(value, "name");
    if (candidateName.empty()) candidateName = jsonStringOr(value, "formalName");
    if (candidateName.empty()) candidateName = jsonStringOr(value, "displayName");
    if (!candidateName.empty()) {
        int releaseYear = 0;
        for (const char* key : {"year", "releaseYear", "releaseDate", "release_date"}) {
            if (!value.contains(key)) continue;
            releaseYear = releaseYearFromValueHost(value[key]);
            if (releaseYear > 0) break;
        }
        std::string releaseDisplay;
        for (const char* key : {"releaseDate", "release_date"}) {
            if (!value.contains(key)) continue;
            releaseDisplay = releaseDisplayFromValueHost(value[key]);
            if (!releaseDisplay.empty()) break;
        }
        if (value.contains("metadata") && value["metadata"].is_object()) {
            const auto& metadata = value["metadata"];
            for (const char* key : {"releaseYear", "year", "releaseDate", "release_date"}) {
                if (!metadata.contains(key)) continue;
                if (releaseYear <= 0) releaseYear = releaseYearFromValueHost(metadata[key]);
                if (releaseDisplay.empty()) releaseDisplay = releaseDisplayFromValueHost(metadata[key]);
                if (releaseYear > 0 && !releaseDisplay.empty()) break;
            }
        }
        json candidate = {
            {"name", trimHost(candidateName)},
            {"provider", provider.empty() ? "steam" : provider},
            {"score", (value.contains("score") && value["score"].is_number()) ? value["score"].get<double>() : 0.0},
            {"year", releaseYear > 0 ? json(releaseYear) : json(0)},
            {"preview", value.value("preview", json(nullptr))}
        };
        if (!releaseDisplay.empty()) candidate["releaseDate"] = releaseDisplay;
        const auto query = jsonStringOr(value, "query");
        if (!query.empty()) candidate["query"] = trimHost(query);
        if (value.contains("appId") && value["appId"].is_number_integer()) candidate["steamAppId"] = value["appId"];
        else if (value.contains("steamAppId") && value["steamAppId"].is_number_integer()) candidate["steamAppId"] = value["steamAppId"];
        else if (value.contains("canonicalAppId") && value["canonicalAppId"].is_number_integer()) candidate["steamAppId"] = value["canonicalAppId"];
        else if (value.contains("storefrontAppId") && value["storefrontAppId"].is_number_integer()) candidate["steamAppId"] = value["storefrontAppId"];
        if (value.contains("igdbId") && (value["igdbId"].is_number_integer() || value["igdbId"].is_number_unsigned())) candidate["igdbId"] = value["igdbId"];
        if (candidate.contains("igdbId") && !candidate.contains("steamAppId")) {
            // IGDB is displayed as secondary evidence in the editor only. It
            // is never a Steam identity assertion or an import-ready ID.
            candidate["secondaryOnly"] = true;
        }
        output.push_back(std::move(candidate));
    }
    for (const auto& [key, item] : value.items()) collectIdentitySearchCandidates(item, output, key == "steam" ? "steam" : (key == "playniteIgdb" ? "playnite-igdb" : provider));
}
static json identitySearchCandidatesFromDirectory(const fs::path& outputDirectory) {
    std::vector<json> candidates;
    // Always merge both sources: a failed network round can contain the
    // provider candidates that completed before the worker reported failure.
    const auto failed = outputDirectory / L"rounds-failed.json";
    if (fs::is_regular_file(failed)) collectIdentitySearchCandidates(readJson(failed, json::object()), candidates);
    std::error_code ec;
    for (const auto& entry : fs::recursive_directory_iterator(outputDirectory, ec)) {
        if (ec) break;
        if (!entry.is_regular_file(ec) || entry.path().filename() != L"rounds.json") continue;
        collectIdentitySearchCandidates(readJson(entry.path(), json::object()), candidates);
    }
    std::map<std::string, json> unique;
    for (auto& candidate : candidates) {
        const auto key = identitySearchKey(jsonStringOr(candidate, "name")) + "|" + jsonStringOr(candidate, "provider");
        if (key.empty()) continue;
        const auto it = unique.find(key);
        if (it == unique.end()) {
            unique[key] = std::move(candidate);
        } else if (candidate.value("score", 0.0) > it->second.value("score", 0.0)) {
            auto replacement = std::move(candidate);
            mergeIdentityCandidateMetadata(replacement, it->second);
            unique[key] = std::move(replacement);
        } else {
            mergeIdentityCandidateMetadata(it->second, candidate);
        }
    }
    candidates.clear();
    for (auto& [_, candidate] : unique) candidates.push_back(std::move(candidate));
    std::sort(candidates.begin(), candidates.end(), [](const json& left, const json& right) {
        const bool leftSteam = jsonStringOr(left, "provider") == "steam" || left.contains("steamAppId");
        const bool rightSteam = jsonStringOr(right, "provider") == "steam" || right.contains("steamAppId");
        if (leftSteam != rightSteam) return leftSteam > rightSteam;
        return left.value("score", 0.0) > right.value("score", 0.0);
    });
    if (candidates.size() > 20) candidates.resize(20);
    return candidates;
}

static json identitySearchCachedCandidates(const fs::path& executable, const std::string& query) {
    std::vector<json> candidates;
    const std::vector<fs::path> roots = {
        g_dataRoot / L"cache" / L"identity",
        workspaceJobsRoot() / L"workspace-identification",
        workspaceJobsRoot() / L"workspace-identity-search",
        workspaceJobsRoot() / L"library-batch-identification",
        // Keep reading results produced by the pre-separation build.
        g_labRoot / L"output" / L"workspace-identification",
        g_labRoot / L"output" / L"workspace-identity-search",
        g_labRoot / L"output" / L"library-batch-identification"
    };
    std::error_code ec;
    for (const auto& root : roots) {
        if (!fs::is_directory(root, ec)) { ec.clear(); continue; }
        for (const auto& entry : fs::recursive_directory_iterator(root, ec)) {
            if (ec) { ec.clear(); break; }
            if (!entry.is_regular_file(ec) || entry.path().filename() != L"manifest.json") { ec.clear(); continue; }
            const auto manifest = readJson(entry.path(), json::object());
            const auto manifestExe = jsonStringOr(manifest, "exe", jsonStringOr(manifest, "executable"));
            if (manifestExe.empty() || !samePath(fs::path(toWide(manifestExe)), executable)) continue;
            collectIdentitySearchCandidates(manifest, candidates);
            const auto rounds = entry.path().parent_path() / L"rounds.json";
            if (fs::is_regular_file(rounds)) collectIdentitySearchCandidates(readJson(rounds, json::object()), candidates);
        }
    }
    const auto queryKey = identitySearchKey(query);
    if (!queryKey.empty()) {
        candidates.erase(std::remove_if(candidates.begin(), candidates.end(), [&](const json& candidate) {
            const auto candidateQueryKey = identitySearchKey(jsonStringOr(candidate, "query"));
            const auto candidateKey = identitySearchKey(jsonStringOr(candidate, "name"));
            if (!candidateQueryKey.empty() && candidateQueryKey != queryKey) {
                // A result with explicit source query belongs to another
                // search round.  Do not show it as if it were a cache hit for
                // the current Chinese/English query.
                return true;
            }
            if (candidateKey.empty()) return true;
            return candidateKey.find(queryKey) == std::string::npos && queryKey.find(candidateKey) == std::string::npos;
        }), candidates.end());
    }
    std::map<std::string, json> unique;
    for (auto& candidate : candidates) {
        const auto key = identitySearchKey(jsonStringOr(candidate, "name")) + "|" + jsonStringOr(candidate, "provider");
        if (key.empty()) continue;
        const auto it = unique.find(key);
        if (it == unique.end()) {
            unique[key] = std::move(candidate);
        } else if (candidate.value("score", 0.0) > it->second.value("score", 0.0)) {
            auto replacement = std::move(candidate);
            mergeIdentityCandidateMetadata(replacement, it->second);
            unique[key] = std::move(replacement);
        } else {
            mergeIdentityCandidateMetadata(it->second, candidate);
        }
    }
    candidates.clear();
    for (auto& [_, candidate] : unique) candidates.push_back(std::move(candidate));
    std::sort(candidates.begin(), candidates.end(), [](const json& left, const json& right) {
        const bool leftSteam = jsonStringOr(left, "provider") == "steam" || left.contains("steamAppId");
        const bool rightSteam = jsonStringOr(right, "provider") == "steam" || right.contains("steamAppId");
        if (leftSteam != rightSteam) return leftSteam > rightSteam;
        return left.value("score", 0.0) > right.value("score", 0.0);
    });
    if (candidates.size() > 20) candidates.resize(20);
    return candidates;
}

static std::string safeSteamAccountToken(std::string value) {
    for (auto& ch : value) {
        if (!std::isalnum(static_cast<unsigned char>(ch)) && ch != '-' && ch != '_') ch = '_';
    }
    return value.empty() ? "account" : value;
}

static void requireSuccess(const ProcessResult& result);

static void attachSteamAccountReadWarning(json& result, const json& report) {
    const auto unavailable = jsonArrayOr(report,"unavailableAccounts");
    if (unavailable.empty()) return;
    result["unavailableAccounts"] = unavailable;
    result["partialSteamAccounts"] = true;
    result["accountReadWarning"] = "另有 " + std::to_string(unavailable.size()) +
        " 个 Steam 账户暂时无法读取，本次未处理这些账户，原始数据已保留。修复后可重新操作。";
}

static json steamAccountTargetsForWrite(json* discovery = nullptr,const ScrapePower* power=nullptr) {
    const auto report=readSteamAccounts(json::array(),nullptr,nullptr,power);
    if (jsonStringOr(report, "steamStatus") == "error") {
        throw std::runtime_error("Steam 账户检测未完成，请重新检测。\n" + jsonStringOr(report, "error"));
    }
    if (discovery) *discovery = report;
    return jsonArrayOr(report, "accounts");
}

static json commitToAllSteamAccounts(const json& requestedTarget,const ScrapePower* power,const std::function<void()>& beforeCommit) {
    json accountDiscovery;
    const auto accounts=steamAccountTargetsForWrite(&accountDiscovery,power);
    if (accounts.empty()) throw std::runtime_error("未发现可写入的 Steam 大屏用户");
    // Steam has normally been closed by the write gate. Keep the display
    // account instead of substituting the first write target.
    const auto displaySelection = steamTargetSnapshot();
    const auto displayTarget = defaultSteamPlanAccount(accountDiscovery, true);
    const auto selected = requestedTarget.value("selectedGameDirectories", json::array());
    json results = json::array();
    std::vector<std::pair<std::vector<std::wstring>, fs::path>> prepared;
    for (const auto& account : accounts) {
        const auto accountId = jsonStringOr(account, "accountId");
        const auto steamRoot = jsonStringOr(account, "steamRoot");
        if (accountId.empty()) continue;
        const auto token = safeSteamAccountToken(accountId);
        const auto planPath = g_dataRoot / L"state" / toWide("steam-add-plan-" + token + ".json");
        std::vector<std::wstring> common = {L"--account", toWide(accountId), L"--output", planPath.wstring()};
        if (!steamRoot.empty()) { common.insert(common.begin() + 2, {L"--steam-root", toWide(steamRoot)}); }
        const auto selectionMode = selected.empty() ? "all-ready" : "explicit-game-directories";
        common.insert(common.end() - 2, {L"--selection-mode", toWide(selectionMode)});
        for (const auto& directory : selected) {
            if (directory.is_string()) { common.insert(common.end() - 2, {L"--select-game", toWide(directory.get<std::string>())}); }
        }
        std::vector<std::wstring> planArgs = {L"--plan-add-library-to-steam"};
        planArgs.insert(planArgs.end(), common.begin(), common.end());
        requireSuccess(runSteamTransactionWorker(std::move(planArgs),power,false));
        prepared.push_back({common, planPath});
    }
    if (prepared.empty()) throw std::runtime_error("Steam 账户列表没有可用的账户目标");
    requireSteamPlanPower(power);
    if(beforeCommit)beforeCommit();
    json unconfirmedAccount;
    std::string commitError;
    bool cancelled=false;
    for (const auto& [common, planPath] : prepared) {
        std::vector<std::wstring> commitArgs = {L"--commit-add-library-to-steam", L"--confirm-steam-closed"};
        if(jsonBoolOr(requestedTarget,"updateVbsLaunch",false))commitArgs.push_back(L"--update-vbs-launch");
        commitArgs.insert(commitArgs.end(), common.begin(), common.end());
        json target;
        for (size_t i = 0; i + 1 < common.size(); ++i) {
            if (common[i] == L"--account") target["accountId"] = toUtf8(common[i+1]);
            if (common[i] == L"--steam-root") target["steamRoot"] = toUtf8(common[i+1]);
        }
        try {
            results.push_back(readSteamAddCompletion(runSteamTransactionWorker(std::move(commitArgs),power,true),planPath,target));
        } catch (const SteamPlanPowerRevoked&) {
            if(results.empty())throw;
            cancelled=true;
            break;
        } catch (const std::exception& error) {
            if (results.empty()) throw;
            // A missing readback may follow a real write. Do not retry or advance to another account.
            unconfirmedAccount = std::move(target);
            commitError = error.what();
            break;
        }
    }
    const auto display = std::find_if(results.cbegin(),results.cend(),[&](const auto& result){return steamPlanMatchesTarget(result,displayTarget);});
    const bool displayConfirmed = display != results.cend();
    json summary = displayConfirmed ? *display : json::object();
    rememberSteamPlanReadTarget(displayTarget,displaySelection);
    summary["mode"] = "steam-library-add-commit-all-accounts";
    summary["allSteamAccounts"] = true;
    summary["accountResults"] = results;
    attachSteamAccountReadWarning(summary, accountDiscovery);
    if (!displayConfirmed) {
        summary["displayAccountCompletionConfirmed"] = false;
        summary["accountCommitWarning"] = "当前账户没有可确认的完成结果；请刷新核对，勿重复加入。";
    }
    if (cancelled) {
        summary["partialSteamAccounts"]=true;
        summary["skippedAccountCount"]=prepared.size()-results.size();
        summary["accountCommitWarning"]="睡眠状态变化取消了后续账户；已确认的账户回执仍有效，请刷新核对，勿重复加入。";
    } else if (!unconfirmedAccount.is_null()) {
        const auto skipped = prepared.size() - results.size() - 1;
        summary["partialSteamAccounts"] = true;
        summary["unconfirmedAccount"] = std::move(unconfirmedAccount);
        summary["skippedAccountCount"] = skipped;
        summary["accountCommitWarning"] = "已确认 " + std::to_string(results.size()) +
            " 个账户处理完成，另有 1 个账户结果未确认。" +
            (skipped ? "后续 " + std::to_string(skipped) + " 个账户未处理。" : "") +
            (!displayConfirmed ? "当前账户结果未确认。" : "") +
            "请先刷新游戏库核对，勿直接重复加入。\n" + commitError;
    }
    if (displayConfirmed) {
        const auto path = g_dataRoot / L"state" / L"last-steam-add-all-accounts.json";
        try { writeJsonWithLocalBackup(path,summary); }
        catch (const std::exception&) {
            auto warning=jsonStringOr(summary,"accountCommitWarning");
            if(!warning.empty())warning+='\n';
            summary["accountCommitWarning"]=warning+"无法保存加入 Steam 的汇总，单账户回执仍有效。";
        }
    }
    return summary;
}

static json refreshArtworkForAllSteamAccounts(const json& requestedTarget, bool* allAccountsConfirmed,
    const ScrapePower* power) {
    json accountDiscovery;
    auto accounts = steamAccountTargetsForWrite(&accountDiscovery,power);
    const auto selected = requestedTarget.value("selectedGameDirectories", json::array());
    if (accounts.empty()) throw std::runtime_error("未发现可更新的 Steam 大屏用户");
    if (selected.empty()) throw std::runtime_error("请先在“已加入 Steam”页面选择要修复素材的游戏");
    const auto library = readJson(g_dataRoot / L"state" / L"library-scan.json", json::object());
    const auto libraryGames = jsonArrayOr(library, "games");
    std::vector<std::string> eligibleDirectories;
    for (const auto& directory : selected) {
        if (!directory.is_string() || directory.get<std::string>().empty()) continue;
        const auto wanted = fs::path(toWide(directory.get<std::string>()));
        const bool native = std::any_of(libraryGames.begin(), libraryGames.end(), [&](const auto& game) {
            return isNativeSteamRecord(game) &&
                samePath(fs::path(toWide(jsonStringOr(game, "gameDirectory"))), wanted);
        });
        // Native Steam entries are read-only for all automatic and batch
        // refresh paths.  Ignore them even if an old UI sends their directory.
        if (!native) eligibleDirectories.push_back(directory.get<std::string>());
    }
    if (eligibleDirectories.empty()) {
        throw std::runtime_error("原生 Steam 游戏不能执行批量 Steam 图标刷新");
    }
    // A failed historical account must not prevent the current card from
    // being repaired. Use the same fresh, installation-bound account as UI.
    const auto displayTarget = defaultSteamPlanAccount(accountDiscovery);
    const auto active = std::find_if(accounts.begin(),accounts.end(),[&](const auto& account) {
        return steamPlanMatchesTarget(account, displayTarget);
    });
    if (active != accounts.end()) std::rotate(accounts.begin(), active, std::next(active));
    json results = json::array();
    json unconfirmedAccount;
    std::string commitError;
    bool cancelled = false;
    for (const auto& account : accounts) {
        const auto accountId = jsonStringOr(account, "accountId");
        const auto steamRoot = jsonStringOr(account, "steamRoot");
        if (accountId.empty()) continue;
        const auto token = safeSteamAccountToken(accountId);
        const auto output = g_dataRoot / L"state" / toWide("steam-artwork-refresh-" + token + ".json");
        std::vector<std::wstring> args = {L"--commit-refresh-steam-artwork", L"--account", toWide(accountId), L"--confirm-steam-closed"};
        if (!steamRoot.empty()) { args.push_back(L"--steam-root"); args.push_back(toWide(steamRoot)); }
        for (const auto& directory : eligibleDirectories) {
            args.push_back(L"--select-game"); args.push_back(toWide(directory));
        }
        const auto expected = jsonStringOr(requestedTarget, "expectedPrimaryExecutable");
        if (!expected.empty()) { args.push_back(L"--expected-primary"); args.push_back(toWide(expected)); }
        for (const auto& row : jsonArrayOr(requestedTarget, "expectedArtworkPrimaries")) {
            args.insert(args.end(), {L"--expected-game-primary", toWide(jsonStringOr(row, "gameDirectory")),
                toWide(jsonStringOr(row, "primaryExecutable"))});
        }
        args.push_back(L"--output"); args.push_back(output.wstring());
        try {
            results.push_back(readSteamActionCompletion(runSteamTransactionWorker(std::move(args),power,true),output,account,true));
        } catch (const SteamPlanPowerRevoked&) {
            if (results.empty()) throw;
            cancelled = true;
            break;
        } catch (const std::exception& error) {
            if (results.empty()) throw;
            // A damaged receipt can follow a durable write. Do not replay it
            // or issue the next account's write under uncertain state.
            unconfirmedAccount = {{"accountId",accountId},{"shortcutsVdf",jsonStringOr(account,"shortcutsVdf")}};
            commitError = error.what();
            break;
        }
    }
    if (results.empty()) throw std::runtime_error("Steam 账户列表没有可用的账户目标");
    json summary = results.front();
    summary["mode"] = "steam-artwork-refresh-all-accounts";
    summary["allSteamAccounts"] = true;
    summary["accountResults"] = results;
    attachSteamAccountReadWarning(summary, accountDiscovery);
    if (cancelled) {
        summary["committed"] = false;
        summary["partialSteamAccounts"] = true;
        summary["skippedAccountCount"] = accounts.size() - results.size();
        summary["accountCommitWarning"] = "睡眠状态变化取消了后续账户；已确认的账户回执仍有效，请刷新核对。";
    } else if (!unconfirmedAccount.is_null()) {
        const auto skipped = accounts.size() - results.size() - 1;
        summary["committed"] = false;
        summary["partialSteamAccounts"] = true;
        summary["unconfirmedAccount"] = std::move(unconfirmedAccount);
        summary["skippedAccountCount"] = skipped;
        summary["accountCommitWarning"] = "已确认 " + std::to_string(results.size()) +
            " 个账户的结果，另有 1 个账户未能确认。" +
            (skipped ? "后续 " + std::to_string(skipped) + " 个账户未处理。" : "") +
            "请先刷新游戏库核对，勿直接重复修复。\n" + commitError;
    }
    if(allAccountsConfirmed)*allAccountsConfirmed=results.size()==accounts.size()&&!jsonBoolOr(summary,"partialSteamAccounts",false);
    try { writeJsonWithLocalBackup(g_dataRoot / L"state" / L"last-steam-artwork-refresh-all-accounts.json", summary); }
    catch (const std::exception&) {
        const auto prior = jsonStringOr(summary, "accountCommitWarning");
        summary["accountCommitWarning"] = (prior.empty() ? "" : prior + "\n") +
            "无法保存汇总记录，已确认的单账户回执仍有效。";
    }
    return summary;
}

// Worker validates the account and preflight selection before writing. Bind each
// completed row to the final UI consent before publishing the optional cue.
static bool steamRemovalFeedbackChanged(const json& summary,size_t accountCount,const json& request) {
    const auto selected=jsonArrayOr(request,"selectedGameDirectories");
    const auto batch=jsonArrayOr(request,"expectedDeletePrimaries");
    const auto primary=jsonStringOr(request,"expectedPrimaryExecutable");
    if(!accountCount||selected.empty()||jsonStringOr(summary,"mode")!="steam-library-delete-commit-all-accounts"||
       !jsonBoolOr(summary,"allSteamAccounts",false)||summary.value("partialSteamAccounts",json(false))!=false||
       !jsonArrayOr(summary,"unavailableAccounts").empty())return false;
    std::map<std::string,std::string> expected;
    if(!primary.empty()&&batch.empty()&&selected.size()==1&&selected[0].is_string()){
        expected.emplace(backgroundExecutableKey(selected[0].get_ref<const std::string&>()),backgroundExecutableKey(primary));
    }else if(primary.empty()&&batch.size()==selected.size()){
        for(const auto& row:batch){
            const auto directory=jsonStringOr(row,"gameDirectory"),executable=jsonStringOr(row,"primaryExecutable");
            if(directory.empty()||executable.empty()||!expected.emplace(backgroundExecutableKey(directory),backgroundExecutableKey(executable)).second)return false;
        }
    }else return false;
    std::set<std::string> selection;
    for(const auto& directory:selected){
        if(!directory.is_string()||directory.get_ref<const std::string&>().empty())return false;
        const auto key=backgroundExecutableKey(directory.get_ref<const std::string&>());
        if(!expected.count(key)||!selection.insert(key).second)return false;
    }
    const auto results=summary.find("accountResults");
    if(results==summary.end()||!results->is_array()||results->size()!=accountCount)return false;
    bool changed=false;
    std::set<std::string> targets;
    for(const auto& result:*results){
        const auto path=jsonStringOr(result,"shortcutsVdf");
        if(jsonStringOr(result,"mode")!="steam-library-delete-commit"||!jsonBoolOr(result,"committed",false)||
           jsonStringOr(result,"accountId").empty()||path.empty()||!targets.insert(backgroundExecutableKey(path)).second)return false;
        const auto unmatched=result.find("unmatchedSelections"), items=result.find("items");
        if(unmatched==result.end()||!unmatched->is_array()||!unmatched->empty()||
           items==result.end()||!items->is_array()||items->size()!=selection.size())return false;
        size_t removed=0;
        std::set<std::string> confirmed;
        for(const auto& item:*items){
            const auto directory=jsonStringOr(item,"gameDirectory"),executable=jsonStringOr(item,"primaryExecutable");
            if(directory.empty()||executable.empty())return false;
            const auto key=backgroundExecutableKey(directory);
            const auto match=expected.find(key);
            if(match==expected.end()||match->second!=backgroundExecutableKey(executable)||!confirmed.insert(key).second)return false;
            const auto status=jsonStringOr(item,"status");
            if(status=="ready-to-delete")++removed;
            else if(status!="already-absent")return false;
        }
        const auto count=result.find("deletedCount"), modified=result.find("shortcutsVdfModified");
        if(count==result.end()||!count->is_number_integer()||*count!=removed||
           modified==result.end()||!modified->is_boolean()||*modified!=(removed!=0))return false;
        changed=changed||removed!=0;
    }
    return changed;
}

static json deleteFromAllSteamAccounts(const json& requestedTarget, bool requireAllReadable,
    const std::function<void()>& beforeCommit, const std::function<void()>& steamRemovalCommitted,const ScrapePower* power) {
    json accountDiscovery;
    const auto accounts=steamAccountTargetsForWrite(&accountDiscovery,power);
    if (requireAllReadable && !jsonArrayOr(accountDiscovery, "unavailableAccounts").empty())
        throw std::runtime_error("部分 Steam 账户无法读取，本次未删除 Steam 快捷方式。");
    if (accounts.empty()) throw std::runtime_error("未发现可删除的 Steam 大屏用户");
    const auto selected = requestedTarget.value("selectedGameDirectories", json::array());
    if (selected.empty()) throw std::runtime_error("删除 Steam 快捷方式必须明确选择游戏");
    const auto expectedPrimary = jsonStringOr(requestedTarget, "expectedPrimaryExecutable");
    std::vector<std::wstring> batchPrimaryArguments;
    if (requestedTarget.contains("expectedDeletePrimaries")) {
        const auto captured = jsonArrayOr(requestedTarget, "expectedDeletePrimaries");
        if (!expectedPrimary.empty() || captured.size() != selected.size())
            throw std::runtime_error("无法确认批量移出的游戏主程序，请刷新后重试。");
        for (const auto& row : captured) {
            const auto directory = toWide(jsonStringOr(row, "gameDirectory"));
            const auto executable = toWide(jsonStringOr(row, "primaryExecutable"));
            if (!fs::path(directory).is_absolute() || !fs::path(executable).is_absolute())
                throw std::runtime_error("无法确认批量移出的游戏主程序，请刷新后重试。");
            batchPrimaryArguments.insert(batchPrimaryArguments.end(), {L"--expected-game-primary", directory, executable});
        }
    }
    json results = json::array();
    std::vector<std::pair<std::vector<std::wstring>, fs::path>> prepared;
    for (const auto& account : accounts) {
        const auto accountId = jsonStringOr(account, "accountId");
        const auto steamRoot = jsonStringOr(account, "steamRoot");
        if (accountId.empty()) continue;
        const auto token = safeSteamAccountToken(accountId);
        const auto planPath = g_dataRoot / L"state" / toWide("steam-delete-plan-" + token + ".json");
        std::vector<std::wstring> common = {L"--account", toWide(accountId),L"--allow-already-absent"};
        if (!steamRoot.empty()) { common.push_back(L"--steam-root"); common.push_back(toWide(steamRoot)); }
        for (const auto& directory : selected) {
            if (directory.is_string()) { common.push_back(L"--select-game"); common.push_back(toWide(directory.get<std::string>())); }
        }
        if (!expectedPrimary.empty()) { common.push_back(L"--expected-primary"); common.push_back(toWide(expectedPrimary)); }
        common.insert(common.end(), batchPrimaryArguments.begin(), batchPrimaryArguments.end());
        common.push_back(L"--output"); common.push_back(planPath.wstring());
        std::vector<std::wstring> planArgs = {L"--plan-delete-library-from-steam"};
        planArgs.insert(planArgs.end(), common.begin(), common.end());
        const auto reply=runSteamTransactionWorker(std::move(planArgs),power,false);
        requireSuccess(reply);
        constexpr std::string_view prefix = "STEAM_DELETE_SELECTION: ";
        std::istringstream lines(reply.output);
        std::string line, selection;
        while (std::getline(lines, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            if (!line.starts_with(prefix)) continue;
            if (!selection.empty()) throw std::runtime_error("Steam 删除计划回执重复，未删除。");
            selection = line.substr(prefix.size());
            if (selection.size() != 64 || selection.find_first_not_of("0123456789abcdef") != std::string::npos)
                throw std::runtime_error("Steam 删除计划回执无效，未删除。");
        }
        if (selection.empty() || reply.output.find("WORKER_OUTPUT_TRUNCATED") != std::string::npos)
            throw std::runtime_error("无法确认 Steam 删除计划，未删除。");
        common.insert(common.end(), {L"--expected-delete-selection", toWide(selection)});
        prepared.push_back({common, planPath});
    }
    if (prepared.empty()) throw std::runtime_error("Steam 账户列表没有可用的账户目标");
    requireSteamPlanPower(power);
    if (beforeCommit) beforeCommit();
    try {
    for (const auto& [common, planPath] : prepared) {
        std::vector<std::wstring> commitArgs = {L"--commit-delete-library-from-steam", L"--confirm-steam-closed"};
        commitArgs.insert(commitArgs.end(), common.begin(), common.end());
        json target;
        for(size_t i=0;i+1<common.size();++i){if(common[i]==L"--account")target["accountId"]=toUtf8(common[i+1]);if(common[i]==L"--steam-root")target["steamRoot"]=toUtf8(common[i+1]);}
        results.push_back(readSteamActionCompletion(runSteamTransactionWorker(std::move(commitArgs),power,true),planPath,target,false));
    }
    } catch(const std::exception& error) {
        if(!results.empty()){
            json partial={{"schemaVersion",1},{"mode","steam-library-delete-partial"},{"allSteamAccounts",true},{"committed",false},{"accountResults",results},{"completedAccountCount",results.size()},{"error",error.what()}};
            try{writeJsonWithLocalBackup(g_dataRoot/L"state"/L"last-steam-delete-all-accounts.json",partial);}catch(...){/* Keep the actual account failure primary. */}
            throw std::runtime_error(std::string(error.what())+"\n已确认完成 "+std::to_string(results.size())+" 个账户；已完成结果保留，修复后可再次删除其余账户。");
        }
        throw;
    }
    json summary = results.back();
    summary["mode"] = "steam-library-delete-commit-all-accounts";
    summary["allSteamAccounts"] = true;
    summary["accountResults"] = results;
    attachSteamAccountReadWarning(summary, accountDiscovery);
    if(steamRemovalCommitted&&!g_cancelRequested.load()){
        try{
            if(steamRemovalFeedbackChanged(summary,accounts.size(),requestedTarget))steamRemovalCommitted();
        }catch(...){ /* Feedback must not change committed account results. */ }
    }
    try { writeJsonWithLocalBackup(g_dataRoot / L"state" / L"last-steam-delete-all-accounts.json", summary); }
    catch (const std::exception&) {
        summary["accountCommitWarning"] = "无法保存删卡汇总记录，已确认的单账户回执仍有效。请勿重复移出。";
    }
    return summary;
}

static void updateScrapeState(const std::string& key, const json& value) {
    std::lock_guard<std::mutex> lock(g_scrapeStateMutex);
    if (!g_scrapeState.is_object()) g_scrapeState = json::object();
    g_scrapeState["items"][key] = value;
}

static void setScrapeQueueState(
    bool active, int current, int total, int limit, int concurrency = 1,
    int identityConcurrency = 1, int artworkConcurrency = 1) {
    std::lock_guard<std::mutex> lock(g_scrapeStateMutex);
    g_scrapeState["active"] = active;
    g_scrapeState["current"] = current;
    g_scrapeState["total"] = total;
    g_scrapeState["limit"] = limit;
    g_scrapeState["concurrency"] = concurrency;
    g_scrapeState["identityConcurrency"] = identityConcurrency;
    g_scrapeState["artworkConcurrency"] = artworkConcurrency;
    if (!g_scrapeState.contains("items") || !g_scrapeState["items"].is_object()) {
        g_scrapeState["items"] = json::object();
    }
}

static void postPipelineEvent(const std::string& event, json payload,
    const std::function<bool()>& identitySearchPower) noexcept {
    try {
        if (g_shuttingDown.load()) return;
        payload["kind"] = "event";
        payload["event"] = event;
        payload["scrape"] = scrapeStateSnapshot();
        auto result = std::make_unique<AsyncResult>();
        result->message = std::move(payload);
        result->identitySearchPower = identitySearchPower;
        enqueueWorkspaceResult(std::move(result));
    } catch (...) {
        // Progress is advisory. A WebView notification must not terminate a
        // recognition lane or the native host under memory/network pressure.
    }
}

// A background page only needs a dirty notice. Require a separate capability:
// older pages understand library advisories but still require full media progress.
static void postWorkspaceMediaProgress(const fs::path& root) noexcept {
    try {
        const auto window = g_window.load();
        if (g_shuttingDown.load() || !window || !IsWindow(window)) return;
        const auto epoch = g_refreshDocumentEpoch.load();
        const bool active = IsWindowVisible(window) && !IsIconic(window) && GetForegroundWindow() == window;
        if (!active && epoch != 0 && g_mediaProgressProtocolEpoch.load() == epoch) {
            auto result = std::make_unique<AsyncResult>();
            result->message = {{"kind", "event"}, {"event", "media-download-progress"},
                {"refreshRequested", true}, {"mediaProgressProtocol", 1}, {"refreshDocument", epoch}};
            enqueueWorkspaceResult(std::move(result));
        } else {
            postPipelineEvent("media-download-progress", {{"mediaDownloads", ymcc::media::downloads::Queue(root).snapshot()}});
        }
    } catch (...) {
        // Progress is advisory; the next current state read restores it.
    }
}

// Keep required worker/plan work outside this helper. The factory is only the
// display projection for a notification; legacy pages still receive it in full.
static void postWorkspaceRefreshNotice(const std::string& event,
    const std::function<json()>& snapshotFactory, json payload = json::object(),
    const BackgroundJob& job = nullptr,const ScrapePower* power=nullptr) {
    const auto cancelled=[&]{return g_shuttingDown.load()||(job&&job->cancelRequested.load());};
    if (cancelled()) return;
    requireSteamPlanPower(power);
    const auto epoch = g_refreshDocumentEpoch.load();
    if (epoch != 0 && g_refreshProtocolEpoch.load() == epoch && workspaceRefreshEvent(event)) {
        payload["refreshRequested"] = true;
        payload["refreshProtocol"] = 1;
        payload["refreshDocument"] = epoch;
    } else {
        payload["snapshot"] = snapshotFactory();
    }
    if (cancelled()) return;
    requireSteamPlanPower(power);
    postPipelineEvent(event, std::move(payload));
}

static void publishArtworkStageRefresh(const BackgroundJob& job, const std::string& executable) {
    postWorkspaceRefreshNotice("library-plan-refreshed", [&] {
        auto refreshedSnapshot = workspaceSnapshot(false, json::object(), job);
        refreshedSnapshot["steamPlan"] = buildLocalSteamPlanSnapshot(
            refreshedSnapshot, jsonObjectOr(refreshedSnapshot, "steamPlan"));
        refreshedSnapshot["steamPlanSource"] = "local-scrape-fallback";
        refreshedSnapshot["steamPlanError"] = nullptr;
        attachWorkspaceArtwork(refreshedSnapshot["steamPlan"], refreshedSnapshot["steamAccounts"]);
        return refreshedSnapshot;
    }, {{"source", "artwork-stage"}, {"executable", executable}}, job);
}

static int scrapeQueueLimit() {
    // The queue itself is intentionally not capped at the old 50-item batch
    // size. Identity work is now scheduled in 50 lanes, so a larger library
    // must not silently leave the tail of the ready set unprocessed. Keep a
    // high hard ceiling only as a safety valve for corrupted/huge snapshots.
    constexpr int kDefaultScrapeQueueLimit = 10000;
    constexpr int kMaxScrapeQueueLimit = 10000;
    const auto config = readJson(g_dataRoot / L"config" / L"library-config.json", json::object());
    const auto it = config.find("scrapeQueueLimit");
    if (it != config.end() && it->is_number_integer()) {
        return (std::max)(1, (std::min)(kMaxScrapeQueueLimit, it->get<int>()));
    }
    return kDefaultScrapeQueueLimit;
}

// Automatic opening and follow-up batches share the background budget.
// Artwork occupies an identity lane, it is not an additional worker pool.
struct ScrapeDispatchLimits {
    int identities;
    int artwork;
    int launchSpacingMs;
};
static constexpr ScrapeDispatchLimits scrapeDispatchLimits(bool manual) {
    return manual ? ScrapeDispatchLimits{50,4,0} : ScrapeDispatchLimits{4,2,250};
}

static bool startScrapeQueue(bool forceManual,bool continueAfterBusy,ScrapePower power) {
    if(!power.admitted()||!hostDataRootReadiness().ready)return false;
    {
    std::lock_guard<std::mutex> stateLock(g_scrapeQueueStateMutex);
    if(!power.admitted())return false;
    bool expected = false;
    if (!g_scrapeQueueRunning.compare_exchange_strong(expected, true)) {
        if (continueAfterBusy&&!forceManual) g_scrapeQueueFollowupRequested=power;
        // A manual refresh is an explicit retry request.  Do not leave it
        // behind an automatic weak-network batch whose item timeout can be
        // several minutes. Cancel the current batch at its next safe
        // boundary, retain all completed manifests, and let its single queue
        // owner start exactly one forced manual pass after cleanup. This
        // preserves the no-parallel-queue invariant without making the UI
        // wait for the automatic batch's long network timeout.
        if (forceManual) {
            g_scrapeQueueForceRequested=std::move(power);
            cancelBackgroundJobs(g_scrapeQueueJobs);
        }
        return false;
    }
    g_scrapeQueueFollowupRequested={};
    }
    BackgroundJob job;
    try {
        job = beginBackgroundJob(
            "scrape-queue", g_scrapeQueueJobs, g_scrapeQueueGenerations, "library");
        launchHostBackgroundTask([forceManual,job,power=std::move(power)] {
            fs::path failureHistoryPath;
            try {
            // Early cancellation or failure can post a terminal event before
            // the target list is ready. Bind it to this batch, not the last one.
            const auto batchId = std::string("scrape-") + std::to_string(GetCurrentProcessId()) + "-" +
                std::to_string(g_scrapeBatchSequence.fetch_add(1) + 1);
            const char* mode = forceManual ? "manual-refresh" : "automatic-first-pass";
            {
                std::lock_guard<std::mutex> lock(g_scrapeStateMutex);
                g_scrapeState = {{"batchId", batchId}, {"mode", mode}, {"active", false},
                    {"current", 0}, {"total", 0}, {"items", json::object()}};
            }
            // The queue is weak-network work.  It must not hold the task
            // boundary while each EXE spends up to its full network timeout in
            // the worker. Individual JSON mutations use only short locks.
            int limit = scrapeQueueLimit();
            const auto dispatchLimits = scrapeDispatchLimits(forceManual);
            const int identityConcurrency = dispatchLimits.identities;
            const int artworkConcurrency = dispatchLimits.artwork;
            std::atomic<int> completed{0};
            size_t total = 0;
            std::atomic<bool> cancelled{false};
            std::atomic<bool> failed{false};
            const int64_t batchStartedAt = unixTimeMsHost();
            size_t round1Total = 0;
            size_t round2Total = 0;
            std::string batchError;
            fs::path historyPath;
            std::mutex historyMutex;
            json history = {
                {"schemaVersion", 1},
                {"kind", "custom-steam-library-scrape-history"},
                {"status", "running"},
                {"startedAt", batchStartedAt},
                {"hostProcessId", GetCurrentProcessId()},
                {"mode", mode},
                {"applicationRoot", toUtf8(g_labRoot.wstring())},
                {"dataRoot", toUtf8(g_dataRoot.wstring())},
                {"worker", toUtf8(g_worker.wstring())},
                {"workerRuns", json::array()}
            };
            std::atomic<bool> firstWorkerStartRecorded{false};
            auto persistHistory = [&]() {
                try {
                    if (historyPath.empty()) return false;
                    json snapshot;
                    {
                        std::lock_guard<std::mutex> lock(historyMutex);
                        snapshot = history;
                    }
                    return writeScrapeHistoryRecord(historyPath, snapshot);
                } catch (...) {
                    return false;
                }
            };
            auto recordWorkerRun = [&](const std::string& executable, const std::string& stage,
                                       int roundNumber, const std::vector<std::wstring>& arguments,
                                       const fs::path& outputDirectory, const ProcessResult& result,
                                       int64_t startedAt, int64_t finishedAt, bool launched) {
                try {
                    json run = {
                        {"executable", executable},
                        {"stage", stage},
                        {"round", roundNumber},
                        {"startedAt", startedAt},
                        {"finishedAt", finishedAt},
                        {"elapsedMs", (std::max)(int64_t{0}, finishedAt - startedAt)},
                        {"launched", launched},
                        {"exitCode", static_cast<uint32_t>(result.exitCode)},
                        {"outputDirectory", toUtf8(outputDirectory.wstring())},
                        {"arguments", json::array()},
                        {"workerOutput", retainedDiagnosticOutput(
                            result.output, result.exitCode == 0 ? 2048 : 16384)},
                        {"artifact", scrapeArtifactSummary(outputDirectory, executable)}
                    };
                    for (const auto& argument : arguments) run["arguments"].push_back(toUtf8(argument));
                    std::lock_guard<std::mutex> lock(historyMutex);
                    history["workerRuns"].push_back(std::move(run));
                } catch (...) {
                    // Per-worker diagnostics are optional. A logging failure
                    // must never discard a completed recognition result.
                }
            };
            auto recordFirstWorkerStart = [&](const std::string& executable, const std::string& stage,
                                              int roundNumber, const fs::path& outputDirectory) {
                try {
                    std::lock_guard<std::mutex> lock(historyMutex);
                    history["firstWorker"] = {
                        {"startedAt", unixTimeMsHost()},
                        {"executable", executable},
                        {"stage", stage},
                        {"round", roundNumber},
                        {"outputDirectory", toUtf8(outputDirectory.wstring())}
                    };
                } catch (...) {
                    // The batch itself remains independent of diagnostics.
                }
            };
            try {
                // A previous process can leave a status=running document only
                // when it exits early. Seal it before creating this batch.
                markInterruptedScrapeHistory();
                historyPath = scrapeHistoryRoot() /
                    (L"round-" + std::to_wstring(batchStartedAt) + L"-" + toWide(batchId) + L".json");
                failureHistoryPath = historyPath;
                {
                    std::lock_guard<std::mutex> lock(historyMutex);
                    history["batchId"] = batchId;
                    history["historyPath"] = toUtf8(historyPath.wstring());
                }
                persistHistory();
                pruneScrapeHistory();
                // Start from the last local snapshot so queue assembly and the
                // first Worker launch are never gated by Steam/account/network
                // plan regeneration.  The identity stage refreshes the plan
                // after it has produced metadata, and the batch refreshes it
                // once more after artwork completes.
                auto current = workspaceSnapshot(false, json::object(), job);
                // A local fallback plan cannot tell whether an EXE is already
                // present in Steam's shortcuts.vdf. Before assembling the
                // automatic queue, obtain one authoritative plan when the
                // cached plan is unavailable. This prevents an already-added
                // shortcut from being mistaken for a new no-SteamID game.
                if (power.admitted()&&!job->cancelRequested.load() &&
                    jsonStringOr(current, "steamPlanSource") == "local-scrape-fallback") {
                    current=workspaceSnapshot(true,json::object(),job,false,nullptr,&power);
                }
                if (!power.admitted()||job->cancelRequested.load()) {
                    cancelled = true;
                } else {
                    struct ScrapeQueueTarget {
                        std::string executable;
                        bool hasVerifiedSteamId = false;
                        int steamAppId = 0;
                        uint64_t igdbId = 0;
                        bool artworkPending = false;
                        bool artworkComplete = false;
                        bool metadataGameSignal = false;
                        bool artworkFallbackEligible = false;
                        bool artworkFallbackPending = false;
                        int priority = 0;
                    };
                    std::vector<ScrapeQueueTarget> queue;
                    // Avoid chained value<json> temporaries here. A partially
                    // written snapshot/plan is valid weak-network state and
                    // must degrade to an empty queue.
                    const auto libraryNode = current.contains("library") && current["library"].is_object()
                        ? current["library"] : json::object();
                    const auto planNode = current.contains("steamPlan") && current["steamPlan"].is_object()
                        ? current["steamPlan"] : json::object();
                    const auto games = libraryNode.contains("games") && libraryNode["games"].is_array()
                        ? libraryNode["games"] : json::array();
                    const auto planItems = planNode.contains("items") && planNode["items"].is_array()
                        ? planNode["items"] : json::array();
                    const auto manualOverrides = current.contains("manualOverrides") && current["manualOverrides"].is_object()
                        ? current["manualOverrides"] : json::object();
                    for (const auto& game : games) {
                        if (static_cast<int>(queue.size()) >= limit || !game.is_object()) continue;
                        if (jsonStringOr(game, "status") != "ready") continue;
                        if (jsonBoolOr(game, "steamNative", false) ||
                            jsonStringOr(game, "contentType") == "steam-native") continue;
                        const auto executable = jsonStringOr(game, "primaryExecutable");
                        if (executable.empty()) continue;
                        // Old ready scans may predate local-program classification.
                        // Do not repeatedly guess game identities for emulator apps;
                        // explicit manual refresh retains its existing path.
                        if (!forceManual && custom_steam_library::libraryLocalProgramExecutable(toWide(executable))) continue;
                        bool pending = false;
                        bool hasVerifiedSteamId = false;
                        int steamAppId = 0;
                        uint64_t igdbId = 0;
                        bool artworkPending = false;
                        bool artworkComplete = false;
                        bool metadataGameSignal = false;
                        bool artworkFallbackEligible = false;
                        bool artworkFallbackPending = false;
                        bool planItemFound = false;
                        bool alreadyOwnedBySteam = false;
                        const auto executableKey = backgroundExecutableKey(executable);
                        for (const auto& item : planItems) {
                            if (!item.is_object()) continue;
                            const auto planExecutable = jsonStringOr(item, "primaryExecutable");
                            if (planExecutable.empty() || backgroundExecutableKey(planExecutable) != executableKey) continue;
                            planItemFound = true;
                            const auto status = jsonStringOr(item, "status");
                            // A shortcut already present in Steam is no longer
                            // a CustomSteamLibrary scrape target. Its SteamID
                            // is the shortcut's own stored identity, and an
                            // incomplete grid must never send the item back
                            // through identity/IGDB fallback.
                            alreadyOwnedBySteam = steamPlanItemAlreadyOwned(item);
                            if (alreadyOwnedBySteam) break;
                            const bool identityPending = status == "needs-identity-and-artwork" ||
                                status == "needs-identity-confirmation" || status == "needs-steam-verification" ||
                                status == "waiting-steam-verification";
                            metadataGameSignal = jsonBoolOr(item, "metadataGameSignal", false);
                            steamAppId = static_cast<int>(jsonIntegerOr(item, "steamStoreAppId",
                                jsonIntegerOr(item, "storefrontAppId", 0)));
                            hasVerifiedSteamId = steamAppId > 0 &&
                                jsonStringOr(item, "steamVerificationStatus") == "steam-verified";
                            igdbId = static_cast<uint64_t>((std::max)(int64_t{0},
                                jsonIntegerOr(item, "igdbId", 0)));
                            const auto artworkIt = item.find("artwork");
                            artworkComplete = artworkIt != item.end() && artworkIt->is_object() &&
                                jsonBoolOr(*artworkIt, "minimumComplete", false);
                            artworkComplete = artworkComplete || jsonBoolOr(item, "artworkFallbackComplete", false);
                            const bool longArtworkComplete = artworkIt != item.end() && artworkIt->is_object() &&
                                jsonBoolOr(*artworkIt, "long", false);
                            artworkPending = hasVerifiedSteamId &&
                                (status == "needs-minimum-artwork" || !artworkComplete || !longArtworkComplete);
                            // Every no-SteamID item with a missing image is a
                            // valid second-round fallback candidate. IGDB may
                            // enrich the artwork, but it never becomes a
                            // SteamID through this queue.
                            const bool automaticSlotsComplete = artworkIt != item.end() && artworkIt->is_object() && jsonBoolOr(*artworkIt, "automaticSlotsComplete", false);
                            artworkPending = artworkPending && !automaticSlotsComplete;
                            artworkFallbackEligible = !hasVerifiedSteamId && !automaticSlotsComplete && (!artworkComplete || !longArtworkComplete);
                            artworkFallbackPending = artworkFallbackEligible;
                            pending = identityPending || artworkPending || artworkFallbackPending;
                            break;
                        }
                        if (alreadyOwnedBySteam) continue;
                        // The local scan is authoritative for the existence
                        // of a ready primary EXE.  A missing/partial Steam
                        // plan must not turn manual refresh into a false
                        // instant completion, especially on a newly moved
                        // portable package before Steam accounts are visible.
                        // Force-manual means retry the whole ready set; the
                        // per-game manual-artwork guard above still protects
                        // user-owned artwork.
                        if (forceManual || !planItemFound) {
                            pending = true;
                            if (!planItemFound) {
                                hasVerifiedSteamId = false;
                                steamAppId = 0;
                                artworkComplete = false;
                                artworkPending = false;
                                artworkFallbackEligible = true;
                                artworkFallbackPending = true;
                            }
                        }
                        if (pending) {
                            const int priority = hasVerifiedSteamId && (artworkPending || artworkFallbackPending) ? 0 :
                                (hasVerifiedSteamId || artworkFallbackPending ? 1 : 2);
                            queue.push_back({executable, hasVerifiedSteamId, steamAppId, igdbId,
                                             artworkPending, artworkComplete, metadataGameSignal,
                                             artworkFallbackEligible, artworkFallbackPending, priority});
                        }
                    }
                    std::stable_sort(queue.begin(), queue.end(), [](const auto& left, const auto& right) {
                        return left.priority < right.priority;
                    });
                    total = queue.size();
                    round1Total = queue.size();
                    setScrapeQueueState(
                        true, 0, static_cast<int>(total), limit, artworkConcurrency,
                        identityConcurrency, artworkConcurrency);
                    {
                        std::lock_guard<std::mutex> lock(g_scrapeStateMutex);
                        g_scrapeState["round"] = 1;
                        g_scrapeState["roundLabel"] = "第一轮";
                        g_scrapeState["roundCurrent"] = 0;
                        g_scrapeState["roundTotal"] = round1Total;
                        g_scrapeState["items"] = json::object();
                        for (const auto& target : queue) {
                            g_scrapeState["items"][backgroundExecutableKey(target.executable)] = {
                                {"status", "queued"}, {"executable", target.executable},
                                {"priority", target.priority},
                                {"hasVerifiedSteamId", target.hasVerifiedSteamId},
                                {"steamAppId", target.steamAppId > 0 ? json(target.steamAppId) : json(nullptr)},
                                {"igdbId", target.igdbId > 0 ? json(target.igdbId) : json(nullptr)},
                                {"artworkPending", target.artworkPending},
                                {"artworkComplete", target.artworkComplete},
                                {"metadataGameSignal", target.metadataGameSignal},
                                {"artworkFallbackEligible", target.artworkFallbackEligible},
                                {"artworkFallbackPending", target.artworkFallbackPending}
                            };
                        }
                    }
                    postPipelineEvent("scrape-queue-started", {
                        {"batchId", batchId}, {"total", total}, {"limit", limit},
                        {"round", 1}, {"roundLabel", "第一轮"}, {"roundTotal", round1Total},
                        {"concurrency", artworkConcurrency},
                        {"identityConcurrency", identityConcurrency},
                        {"artworkConcurrency", artworkConcurrency}
                    });
                    const auto outputDirectory = workspaceJobsRoot() / L"library-batch-identification";
                    const auto batchOutputDirectory = outputDirectory / toWide(batchId);
                    requireHostDataRootReady();fs::create_directories(custom_steam_library::ioPath(batchOutputDirectory));
            {
                std::lock_guard<std::mutex> lock(historyMutex);
                history["queue"] = {
                    {"total", total}, {"limit", limit},
                    {"identityConcurrency", identityConcurrency},
                    {"artworkConcurrency", artworkConcurrency},
                    {"round1Total", round1Total},
                    {"perGameBudgetMs", kScrapePerGameBudgetMs},
                    {"identityWorkerTimeoutMs", kScrapeIdentityWorkerTimeoutMs},
                    {"artworkWorkerTimeoutMs", kScrapeArtworkWorkerTimeoutMs},
                    {"requeueRetryCount", kScrapeRetryCount},
                    {"requeueRetryDelaysMs", {kScrapeRetryDelayMs[0], kScrapeRetryDelayMs[1], kScrapeRetryDelayMs[2]}},
                    {"jobOutputDirectory", toUtf8(batchOutputDirectory.wstring())}
                };
            }
                    persistHistory();
                    std::mutex stageResultMutex;
                    std::set<std::string> identitySucceeded;
                    std::set<std::string> identityFailed;
                    std::set<std::string> identityCooldownSkipped;
                    std::set<std::string> identityNetworkRetryQueued;
                    std::set<std::string> deferredKeys;
                    std::set<std::string> completedKeys;
                    std::set<std::string> round1DoneKeys;
                    std::set<std::string> round2DoneKeys;
                    std::set<std::string> artworkFallbackPendingKeys;
                    std::set<std::string> artworkFallbackFailedKeys;
                    std::vector<ScrapeQueueTarget> artworkFallbackQueue;
                    std::unordered_map<std::string, int> identityRetryAttempts;
                    std::unordered_map<std::string, int> artworkRetryAttempts;
                    std::unordered_map<std::string, int> inlineFallbackRetryAttempts;
                    std::unordered_map<std::string, ScrapeGameTimeBudget> scrapeBudgets;
                    // Keep the verified ID in the current batch as soon as
                    // the identity worker writes it.  The persisted plan is
                    // intentionally refreshed less often than each worker;
                    // artwork must not wait for that refresh to discover the
                    // SteamID that this same batch just produced.
                    std::unordered_map<std::string, int> identityResolvedSteamIds;
                    std::unordered_map<std::string, uint64_t> identityResolvedIgdbIds;
                    std::mutex artworkPlanRefreshMutex;
                    std::mutex artworkFallbackQueueMutex;
                    // Identity resolution may run in 50 independent lanes,
                    // but artwork must remain at four active requests. This
                    // gate is global to the first-round per-game chains; the
                    // second-round artwork stage already uses the same
                    // four-worker stage limit.
                    std::mutex artworkLaneMutex;
                    std::condition_variable artworkLaneCv;
                    int activeArtworkLanes = 0;
                    auto pauseScrapeBudget = [&](const std::string& key) {
                        std::lock_guard<std::mutex> lock(stageResultMutex);
                        const auto found = scrapeBudgets.find(key);
                        if (found != scrapeBudgets.end()) found->second.suspend(std::chrono::steady_clock::now());
                    };
                    auto acquireArtworkLane = [&](const std::string& key) -> bool {
                        pauseScrapeBudget(key);
                        // runStage resumes the budget after the slot is acquired.
                        return acquireScrapeArtworkSlot(artworkLaneMutex, artworkLaneCv,
                            activeArtworkLanes, artworkConcurrency, cancelled, job->cancelRequested);
                    };
                    auto releaseArtworkLane = [&]() {
                        {
                            std::lock_guard<std::mutex> lock(artworkLaneMutex);
                            if (activeArtworkLanes > 0) --activeArtworkLanes;
                        }
                        artworkLaneCv.notify_one();
                    };

                    auto ensureScrapeDeadline = [&](const std::string& key) {
                        std::lock_guard<std::mutex> lock(stageResultMutex);
                        const auto now = std::chrono::steady_clock::now();
                        auto [found, inserted] = scrapeBudgets.try_emplace(key, now);
                        found->second.resume(now);
                    };
                    auto scrapeRemainingMs = [&](const std::string& key) -> DWORD {
                        std::lock_guard<std::mutex> lock(stageResultMutex);
                        const auto found = scrapeBudgets.find(key);
                        return found == scrapeBudgets.end() ? kScrapePerGameBudgetMs
                            : found->second.remaining(std::chrono::steady_clock::now());
                    };

                    struct PendingScrapeTarget {
                        ScrapeQueueTarget target;
                        size_t targetIndex = 0;
                        std::chrono::steady_clock::time_point due{};
                        uint64_t sequence = 0;
                    };
                    struct PendingScrapeTargetCompare {
                        bool operator()(const PendingScrapeTarget& left,
                                        const PendingScrapeTarget& right) const {
                            if (left.due != right.due) return left.due > right.due;
                            return left.sequence > right.sequence;
                        }
                    };
                    std::priority_queue<PendingScrapeTarget,
                        std::vector<PendingScrapeTarget>, PendingScrapeTargetCompare> pendingTargets;
                    std::mutex pendingTargetsMutex;
                    std::condition_variable pendingTargetsCv;
                    size_t activePendingTargets = 0;
                    uint64_t pendingTargetSequence = 0;

                    auto enqueuePendingTarget = [&](ScrapeQueueTarget target, size_t targetIndex,
                                                    std::chrono::steady_clock::time_point due) {
                        {
                            std::lock_guard<std::mutex> lock(pendingTargetsMutex);
                            pendingTargets.push({std::move(target), targetIndex, due, pendingTargetSequence++});
                        }
                        pendingTargetsCv.notify_one();
                    };

                    auto scheduleScrapeRetry = [&](const ScrapeQueueTarget& target, size_t targetIndex,
                                                   const std::string& stage, int retryAttempt) {
                        const auto delayIndex = (std::max)(0, (std::min)(retryAttempt - 1, kScrapeRetryCount - 1));
                        const auto delayMs = kScrapeRetryDelayMs[delayIndex];
                        updateScrapeState(backgroundExecutableKey(target.executable), {
                            {"status", "queued"}, {"stage", stage}, {"executable", target.executable},
                            {"retryAttempt", retryAttempt}, {"retryDelayMs", delayMs}
                        });
                        int roundCurrent = 0;
                        {
                            std::lock_guard<std::mutex> lock(stageResultMutex);
                            roundCurrent = static_cast<int>(round1DoneKeys.size());
                        }
                        postPipelineEvent("scrape-progress", {
                            {"batchId", batchId}, {"executable", target.executable},
                            {"status", "retry-queued"}, {"stage", stage},
                            {"retryAttempt", retryAttempt}, {"retryDelayMs", delayMs},
                            {"current", completed.load()}, {"total", total},
                            {"round", 1}, {"roundLabel", "第一轮"},
                            {"roundCurrent", roundCurrent},
                            {"roundTotal", round1Total}
                        });
                        enqueuePendingTarget(target, targetIndex,
                            std::chrono::steady_clock::now() + std::chrono::milliseconds(delayMs));
                    };

                    auto refreshPlanAfterArtwork = [&](const std::string& executable) {
                        std::lock_guard<std::mutex> refreshLock(artworkPlanRefreshMutex);
                        try {
                            // Do not rebuild Steam's complete add plan once per
                            // artwork item.  That path performs account
                            // discovery and a shortcuts.vdf plan worker (up to
                            // 2 minutes each), so 17 completed cards could
                            // serialize into a false "still scraping" state
                            // for tens of minutes.  The local snapshot already
                            // reads the newly written manifest and computes
                            // the waiting/ready status immediately.  The
                            // complete Steam plan is refreshed once after the
                            // stage/batch below.
                            publishArtworkStageRefresh(job, executable);
                        } catch (...) {
                            // The final batch refresh is still available if
                            // this per-item advisory refresh is unavailable.
                        }
                    };

                    auto reportRoundDone = [&](const ScrapeQueueTarget& target, int roundNumber) {
                        const auto key = backgroundExecutableKey(target.executable);
                        int roundCurrent = 0;
                        {
                            std::lock_guard<std::mutex> lock(stageResultMutex);
                            auto& done = roundNumber == 2 ? round2DoneKeys : round1DoneKeys;
                            if (!done.insert(key).second) return;
                            roundCurrent = static_cast<int>(done.size());
                        }
                        const size_t roundTotal = roundNumber == 2 ? round2Total : round1Total;
                        {
                            std::lock_guard<std::mutex> lock(g_scrapeStateMutex);
                            g_scrapeState["round"] = roundNumber;
                            g_scrapeState["roundLabel"] = roundNumber == 2 ? "第二轮" : "第一轮";
                            g_scrapeState["roundCurrent"] = roundCurrent;
                            g_scrapeState["roundTotal"] = roundTotal;
                        }
                        postPipelineEvent("scrape-progress", {
                            {"batchId", batchId}, {"executable", target.executable},
                            {"status", "round-complete"},
                            {"stage", roundNumber == 2 ? "round-2" : "round-1"},
                            {"round", roundNumber},
                            {"roundLabel", roundNumber == 2 ? "第二轮" : "第一轮"},
                            {"roundCurrent", roundCurrent}, {"roundTotal", roundTotal},
                            {"current", completed.load()}, {"total", total}
                        });
                    };

                    auto postCompleted = [&](const ScrapeQueueTarget& target,
                                              const std::string& status,
                                              const std::string& stage,
                                              json extra,
                                              int roundNumber = 1) {
                         const auto key = backgroundExecutableKey(target.executable);
                         {
                             std::lock_guard<std::mutex> lock(stageResultMutex);
                             if (!completedKeys.insert(key).second) return;
                             if (stage == "artwork") artworkFallbackPendingKeys.erase(key);
                         }
                         const int current = completed.fetch_add(1) + 1;
                         reportRoundDone(target, roundNumber);
                         int roundCurrent = 0;
                         {
                             std::lock_guard<std::mutex> lock(stageResultMutex);
                             const auto& done = roundNumber == 2 ? round2DoneKeys : round1DoneKeys;
                             roundCurrent = static_cast<int>(done.size());
                         }
                         json itemState = extra.is_object() ? extra : json::object();
                        itemState["status"] = status;
                        itemState["stage"] = stage;
                        itemState["executable"] = target.executable;
                        updateScrapeState(key, itemState);
                        json payload = {
                            {"batchId", batchId}, {"executable", target.executable},
                            {"status", status}, {"stage", stage},
                            {"current", current}, {"total", total},
                            {"round", roundNumber},
                            {"roundLabel", roundNumber == 2 ? "第二轮" : "第一轮"},
                            {"roundCurrent", roundCurrent},
                            {"roundTotal", roundNumber == 2 ? round2Total : round1Total}
                        };
                        if (extra.is_object()) {
                            for (const auto& [name, value] : extra.items()) payload[name] = value;
                        }
                        {
                            std::lock_guard<std::mutex> lock(g_scrapeStateMutex);
                            const int previous = g_scrapeState.value("current", 0);
                            g_scrapeState["current"] = (std::max)(previous, current);
                        }
                        postPipelineEvent("scrape-progress", std::move(payload));
                    };

                    auto runStage = [&](const std::vector<ScrapeQueueTarget>& stageQueue,
                                        const std::string& stage,
                                        int stageConcurrency,
                                        bool metadataOnly,
                                        const std::string& workerMode,
                                        int roundNumber,
                                        size_t outputIndexOffset = 0) {
                        std::atomic<size_t> nextIndex{0};
                        auto processOne = [&](size_t queueIndex) {
                            const auto& target = stageQueue[queueIndex];
                            const auto& executable = target.executable;
                            const auto key = backgroundExecutableKey(executable);
                            BackgroundJob itemJob;
                            std::optional<GameTaskLease> gameLease;
                            bool gameLeaseHeld = false;
                            auto releaseGameLease = [&]() {
                                if (gameLeaseHeld && gameLease) {
                                    releaseGameTask(*gameLease);
                                    gameLeaseHeld = false;
                                }
                            };
                            auto finishItem = [&]() {
                                releaseGameLease();
                                if (itemJob) {
                                    finishBackgroundJob(g_scrapeQueueJobs, itemJob);
                                    itemJob.reset();
                                }
                            };
                            auto postStageResult = [&](const std::string& status, bool success,
                                                        json extra) {
                                json itemState = extra.is_object() ? extra : json::object();
                                itemState["status"] = status;
                                itemState["stage"] = stage;
                                itemState["executable"] = executable;
                                updateScrapeState(key, itemState);
                                if (metadataOnly) {
                                    {
                                        std::lock_guard<std::mutex> lock(stageResultMutex);
                                        if (success) identitySucceeded.insert(key);
                                        else if (status == "identity-failed") {
                                            identityFailed.insert(key);
                                        }
                                    }
                                }
                                int roundCurrent = 0;
                                {
                                    std::lock_guard<std::mutex> lock(stageResultMutex);
                                    const auto& done = roundNumber == 2 ? round2DoneKeys : round1DoneKeys;
                                    roundCurrent = static_cast<int>(done.size());
                                }
                                const size_t roundTotal = roundNumber == 2 ? round2Total : round1Total;
                                {
                                    std::lock_guard<std::mutex> lock(g_scrapeStateMutex);
                                    g_scrapeState["round"] = roundNumber;
                                    g_scrapeState["roundLabel"] = roundNumber == 2 ? "第二轮" : "第一轮";
                                    g_scrapeState["roundCurrent"] = roundCurrent;
                                    g_scrapeState["roundTotal"] = roundTotal;
                                }
                                json payload = {
                                    {"batchId", batchId}, {"executable", executable},
                                    {"status", status}, {"stage", stage},
                                    {"current", completed.load()}, {"total", total},
                                    {"round", roundNumber},
                                    {"roundLabel", roundNumber == 2 ? "第二轮" : "第一轮"},
                                    {"roundCurrent", roundCurrent},
                                    {"roundTotal", roundTotal}
                                };
                                if (extra.is_object()) {
                                    for (const auto& [name, value] : extra.items()) payload[name] = value;
                                }
                                postPipelineEvent("scrape-progress", std::move(payload));
                            };
                            auto postDeferredManual = [&]() {
                                {
                                    std::lock_guard<std::mutex> lock(stageResultMutex);
                                    deferredKeys.insert(key);
                                }
                                postCompleted(target, "deferred-manual", stage, {
                                    {"reason", "manual-identify-active"}
                                }, roundNumber);
                            };
                            try {
                                {
                                std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
                                if (scrapeExecutableRemoved(job, key)) {
                                    postCompleted(target, "skipped-removed", stage, json::object(), roundNumber);
                                    return;
                                }
                                gameLease = tryAcquireScrapeGameTask(executable, stage);
                                if (!gameLease) {
                                    postDeferredManual();
                                    return;
                                }
                                gameLeaseHeld = true;
                                itemJob = beginBackgroundJob(
                                    "scrape-item", g_scrapeQueueJobs, g_scrapeQueueGenerations,
                                    "library-item|" + key);
                                }
                                if (!gameTaskLeaseIsCurrent(*gameLease)) {
                                    postDeferredManual();
                                    return;
                                }
                                ensureScrapeDeadline(key);
                                if (scrapeRemainingMs(key) < 1000u) {
                                    postCompleted(target, "failed", stage, {
                                        {"reason", "per-game-timeout"},
                                        {"timeoutMs", kScrapePerGameBudgetMs}
                                    }, roundNumber);
                                    finishItem();
                                    return;
                                }
                                updateScrapeState(key, {
                                    {"status", "loading"}, {"stage", stage}, {"executable", executable}
                                });
                                postPipelineEvent("scrape-progress", {
                                        {"batchId", batchId}, {"executable", executable},
                                        {"status", "loading"}, {"stage", stage},
                                        {"current", completed.load()}, {"total", total},
                                        {"round", roundNumber},
                                        {"roundLabel", roundNumber == 2 ? "第二轮" : "第一轮"},
                                        {"roundCurrent", static_cast<int>(queueIndex + 1)},
                                        {"roundTotal", stageQueue.size()}
                                    });

                                if (!power.admitted()||job->cancelRequested.load() || itemJob->cancelRequested.load()) {
                                    cancelled = true;
                                    updateScrapeState(key, {
                                        {"status", "paused"}, {"stage", stage}, {"executable", executable}
                                    });
                                    finishItem();
                                    return;
                                }
                                // This runs in up to 50 identity lanes. A full
                                // snapshot recursively reads historical jobs,
                                // which made the second cache-warm startup do
                                // the same expensive work once per game.
                                const auto latestOverrides = !metadataOnly ? readArtworkOverrides() : readJson(
                                    g_dataRoot / L"config" / L"manual-overrides.json",
                                    json{{"items", json::object()}});
                                bool retryingIdentityInCurrentBatch = false;
                                if (metadataOnly) {
                                    std::lock_guard<std::mutex> lock(stageResultMutex);
                                    retryingIdentityInCurrentBatch = identityRetryAttempts.count(key) != 0;
                                }
                                if (metadataOnly && !forceManual && !retryingIdentityInCurrentBatch &&
                                    automaticIdentityAttempted(latestOverrides, executable)) {
                                    {
                                        std::lock_guard<std::mutex> lock(stageResultMutex);
                                        identityCooldownSkipped.insert(key);
                                    }
                                    postStageResult("identity-failed", false, {
                                        {"reason", "automatic-retry-cooldown"}
                                    });
                                    finishItem();
                                    return;
                                }
                                if (!metadataOnly && manualArtworkProtected(latestOverrides, executable)) {
                                    if (metadataOnly) postStageResult("skipped-manual", false, json::object());
                                    else postCompleted(target, "skipped-manual", stage, json::object(), roundNumber);
                                    finishItem();
                                    return;
                                }
                                const auto itemCurrent=[&]{return power.admitted()&&!job->cancelRequested.load()&&
                                    !itemJob->cancelRequested.load()&&gameTaskLeaseIsCurrent(*gameLease);};
                                if (metadataOnly && !forceManual) markAutomaticIdentityAttempt(executable,itemJob,job,itemCurrent);
                                const auto itemOutputDirectory = batchOutputDirectory / toWide(stage) /
                                    (L"item-" + std::to_wstring(outputIndexOffset + queueIndex + 1));
                                requireHostDataRootReady();fs::create_directories(custom_steam_library::ioPath(itemOutputDirectory));
                                std::vector<std::wstring> workerArguments = {
                                    toWide(executable),itemOutputDirectory.wstring(),L"--platform",L"pc",
                                    L"--workspace-scrape-power",toWide(power.publication)
                                };
                                if (metadataOnly) workerArguments.push_back(L"--metadata-only");
                                const bool explicitArtworkWorkerMode = !metadataOnly &&
                                    (workerMode == "steam-artwork-only" || workerMode == "igdb-artwork-only");
                                if (!workerMode.empty() && !explicitArtworkWorkerMode) {
                                    // workerMode is an internal label such as
                                    // "steam-comprehensive-identity-only"; pass it as the
                                    // actual CLI option expected by the worker.
                                    workerArguments.push_back(std::wstring(L"--") + toWide(workerMode));
                                }
                                if (!metadataOnly && workerMode == "steam-artwork-only" && target.steamAppId > 0) {
                                    workerArguments.push_back(L"--steam-artwork-only");
                                    workerArguments.push_back(L"--steam-id");
                                    workerArguments.push_back(toWide(std::to_string(target.steamAppId)));
                                } else if (!metadataOnly && workerMode == "igdb-artwork-only") {
                                    workerArguments.push_back(L"--igdb-artwork-only");
                                    if (target.igdbId > 0) {
                                        workerArguments.push_back(L"--igdb-id");
                                        workerArguments.push_back(toWide(std::to_string(target.igdbId)));
                                    }
                                    if (target.hasVerifiedSteamId && target.steamAppId > 0) {
                                        workerArguments.push_back(L"--artwork-steam-id");
                                        workerArguments.push_back(toWide(std::to_string(target.steamAppId)));
                                    }
                                } else if (!metadataOnly && workerMode.empty() && target.steamAppId > 0) {
                                    workerArguments.push_back(L"--steam-id");
                                    workerArguments.push_back(toWide(std::to_string(target.steamAppId)));
                                }
                                ProcessResult result{};
                                int workerAttempts = 1;
                                const int64_t workerStartedAt = unixTimeMsHost();
                                bool workerLaunched = false;
                                // Provider retries belong to the shared queue:
                                // a failed game is released immediately and
                                // re-enters after 1s, 3s, then 5s. This keeps
                                // the other game lanes productive.
                                if (job->cancelRequested.load() || itemJob->cancelRequested.load() ||
                                    !gameTaskLeaseIsCurrent(*gameLease)) {
                                    result.exitCode = ERROR_CANCELLED;
                                } else {
                                    workerLaunched = true;
                                    if (!firstWorkerStartRecorded.exchange(true)) {
                                        recordFirstWorkerStart(executable, stage, roundNumber, itemOutputDirectory);
                                        persistHistory();
                                    }
                                    const auto remainingBudgetMs = scrapeRemainingMs(key);
                                    if (remainingBudgetMs < 1000u) {
                                        result.exitCode = ERROR_TIMEOUT;
                                        result.output = "\n错误：单个游戏刮削总时限已到";
                                    } else {
                                        const auto workerTimeoutMs = (std::min)(
                                            metadataOnly ? kScrapeIdentityWorkerTimeoutMs : kScrapeArtworkWorkerTimeoutMs,
                                            remainingBudgetMs);
                                    result = runWorkerBounded(
                                        workerArguments,
                                        workerTimeoutMs,
                                        &itemJob->cancelRequested,&itemJob->activeProcess,power.worker);
                                    }
                                }
                                const int64_t workerFinishedAt = unixTimeMsHost();
                                recordWorkerRun(
                                    executable, stage, roundNumber, workerArguments,
                                    itemOutputDirectory, result, workerStartedAt,
                                    workerFinishedAt, workerLaunched);
                                if(!power.admitted()||(result.exitCode==ERROR_CANCELLED&&result.output=="media-power-superseded")){
                                    cancelled=true;
                                    finishItem();
                                    return;
                                }
                                if (scrapeRemainingMs(key) == 0) {
                                    postCompleted(target, "failed", stage, {
                                        {"reason", "per-game-timeout"},
                                        {"timeoutMs", kScrapePerGameBudgetMs},
                                        {"workerAttempts", workerAttempts}
                                    }, roundNumber);
                                    finishItem();
                                    return;
                                }
                                if (scrapeExecutableRemoved(job, key)) {
                                    postCompleted(target, "skipped-removed", stage, json::object(), roundNumber);
                                    finishItem();
                                    return;
                                }
                                const bool leaseLost = !gameTaskLeaseIsCurrent(*gameLease);
                                if (leaseLost && !job->cancelRequested.load()) {
                                    // A manual edit took ownership.  This is a
                                    // per-game deferral, not a cancellation of
                                    // the rest of the global refresh queue.
                                    postDeferredManual();
                                    finishItem();
                                    return;
                                }
                                if (job->cancelRequested.load() || itemJob->cancelRequested.load() ||
                                    result.output.find("TASK_CANCELLED") != std::string::npos) {
                                    cancelled = true;
                                    updateScrapeState(key, {
                                        {"status", "paused"}, {"stage", stage}, {"executable", executable}
                                    });
                                    postPipelineEvent("scrape-progress", {
                                        {"batchId", batchId}, {"executable", executable},
                                        {"status", "paused"}, {"stage", stage},
                                        {"current", completed.load()}, {"total", total},
                                        {"round", roundNumber},
                                        {"roundLabel", roundNumber == 2 ? "第二轮" : "第一轮"},
                                        {"roundCurrent", static_cast<int>(queueIndex + 1)},
                                        {"roundTotal", stageQueue.size()}
                                    });
                                    finishItem();
                                    return;
                                }
                                json retryInfo = {
                                    {"attempts", workerAttempts},
                                    {"retryLimit", 1},
                                    {"requeueRetryLimit", kScrapeRetryCount}
                                };
                                const int verifiedSteamAppId = metadataOnly
                                    ? outputVerifiedSteamAppId(itemOutputDirectory, executable) : 0;
                                const uint64_t resolvedIgdbId = metadataOnly
                                    ? outputResolvedIgdbId(itemOutputDirectory, executable) : 0;
                                const bool identityVerified = !metadataOnly ||
                                    (result.exitCode == 0 && verifiedSteamAppId > 0);
                                if (metadataOnly) {
                                        // Persist the manifest for diagnostics and
                                        // for the next round, but only a verified
                                        // Steam AppID counts as first-round success.
                                        {
                                            std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
                                            if (jobIsCurrent(g_scrapeQueueGenerations, itemJob) &&
                                                !scrapeExecutableRemoved(job, key) && gameTaskLeaseIsCurrent(*gameLease))
                                                persistResolvedIdentityFromOutput(itemOutputDirectory,executable,json::object(),itemCurrent);
                                        }
                                        if (resolvedIgdbId > 0) {
                                            std::lock_guard<std::mutex> lock(stageResultMutex);
                                            identityResolvedIgdbIds[key] = resolvedIgdbId;
                                        }
                                }
                                if (result.exitCode == 0 && metadataOnly) {
                                    if (verifiedSteamAppId > 0) {
                                        std::lock_guard<std::mutex> lock(stageResultMutex);
                                        identityResolvedSteamIds[key] = verifiedSteamAppId;
                                    }
                                }
                                if (result.exitCode == 0 && identityVerified) {
                                    if (metadataOnly) {
                                        // The worker's manifest is the durable
                                        // identity result even when the
                                        // artwork stage has not started yet.
                                        // Promote it immediately so the next
                                        // plan sees the SteamID instead of
                                        // waiting for a later full refresh.
                                        if (!forceManual) recordAutomaticIdentityResult(executable,true,{},itemJob,job,itemCurrent);
                                        postStageResult("identity-ready", true, retryInfo);
                                } else {
                                        postCompleted(target,
                                            workerMode == "igdb-artwork-only" ? "artwork-fallback-ready" : "ready",
                                            stage, retryInfo, roundNumber);
                                    }
                                } else {
                                    std::string detail = result.output;
                                    if (detail.size() > 1200) detail = detail.substr(detail.size() - 1200);
                                    retryInfo["error"] = detail;
                                    if (metadataOnly) {
                                        if (result.exitCode == 0 && !identityVerified) {
                                            retryInfo["error"] = "worker returned metadata without a verified SteamID";
                                        }
                                        const auto identityError = retryInfo.contains("error") && retryInfo["error"].is_string()
                                            ? retryInfo["error"].get<std::string>() : detail;
                                        if (!forceManual) recordAutomaticIdentityResult(executable,false,identityError,itemJob,job,itemCurrent);
                                        if (!forceManual && identityWorkerQueuedNetworkRetry(result)) {
                                            std::lock_guard<std::mutex> lock(stageResultMutex);
                                            identityNetworkRetryQueued.insert(key);
                                        }
                                        postStageResult("identity-failed", false, retryInfo);
                                    } else {
                                        if (stage == "artwork" && workerMode == "steam-artwork-only") {
                                            // A verified SteamID with empty
                                            // CDN assets is still eligible for
                                            // the second-round IGDB artwork
                                            // fallback. Keep the item out of
                                            // completedKeys so the fallback
                                            // can publish the final status.
                                            {
                                                std::lock_guard<std::mutex> lock(stageResultMutex);
                                                artworkFallbackPendingKeys.insert(key);
                                            }
                                            postStageResult("artwork-failed-fallback-pending", false, retryInfo);
                                        } else if (stage == "artwork-fallback") {
                                            {
                                                std::lock_guard<std::mutex> lock(stageResultMutex);
                                                artworkFallbackFailedKeys.insert(key);
                                            }
                                            postStageResult("artwork-fallback-failed", false, retryInfo);
                                        } else {
                                            postCompleted(target, "failed", stage, retryInfo, roundNumber);
                                        }
                                    }
                                }
                                // Partial artwork is durable too. Show newly obtained
                                // backgrounds/long covers even if the portrait slot
                                // failed; do not hide them until the batch finishes.
                                if (!metadataOnly) refreshPlanAfterArtwork(executable);
                                finishItem();
                            } catch (const std::exception& error) {
                                if(!power.admitted()||std::string_view(error.what())=="media-power-superseded"){
                                    cancelled=true;finishItem();return;
                                }
                                if (metadataOnly) {
                                    if (!forceManual) recordAutomaticIdentityResult(executable,false,error.what(),itemJob,job,power.current);
                                    postStageResult("identity-failed", false, {{"error", error.what()}});
                                }
                                else {
                                    failed = true;
                                    postCompleted(target, "failed", stage, {{"error", error.what()}}, roundNumber);
                                }
                                finishItem();
                            } catch (...) {
                                if(!power.admitted()){cancelled=true;finishItem();return;}
                                if (metadataOnly) {
                                    if (!forceManual) recordAutomaticIdentityResult(executable,false,"身份识别发生未知异常",itemJob,job,power.current);
                                    postStageResult("identity-failed", false, {{"error", "身份识别发生未知异常"}});
                                }
                                else {
                                    failed = true;
                                    postCompleted(target, "failed", stage, {{"error", "素材识别发生未知异常"}}, roundNumber);
                                }
                                finishItem();
                            }
                        };
                        const int workerCount = (std::min)(stageConcurrency, static_cast<int>(stageQueue.size()));
                        std::vector<std::thread> workers;
                        workers.reserve(workerCount);
                        std::exception_ptr poolError;
                        std::exception_ptr workerError;
                        std::mutex workerErrorMutex;
                        try {
                            for (int workerIndex = 0; workerIndex < workerCount; ++workerIndex) {
                                workers.emplace_back([&] {
                                    try {
                                        while (!job->cancelRequested.load() && !cancelled.load()) {
                                            const auto queueIndex = nextIndex.fetch_add(1);
                                            if (queueIndex >= stageQueue.size()) break;
                                            processOne(queueIndex);
                                        }
                                    } catch (...) {
                                        // Never allow an unexpected exception
                                        // from an item or its error-reporting
                                        // path to escape a native thread.
                                        {
                                            std::lock_guard<std::mutex> errorLock(workerErrorMutex);
                                            if (!workerError) workerError = std::current_exception();
                                        }
                                        cancelled = true;
                                        job->cancelRequested = true;
                                    }
                                });
                            }
                        } catch (...) {
                            poolError = std::current_exception();
                            cancelled = true;
                            job->cancelRequested = true;
                        }
                        for (auto& worker : workers) {
                            if (worker.joinable()) worker.join();
                        }
                        if (poolError) std::rethrow_exception(poolError);
                        if (workerError) std::rethrow_exception(workerError);
                    };

                    // Do not put the whole identity queue behind a stage
                    // barrier.  A successful feature/community match must
                    // flow directly into Steam artwork for that same EXE;
                    // otherwise a later retry, plan refresh, or host exit can
                    // strand a valid SteamID with zero images.
                    auto processQueueTarget = [&](const ScrapeQueueTarget& target, size_t targetIndex) {
                        if (cancelled.load() || job->cancelRequested.load()) return;
                        const auto key = backgroundExecutableKey(target.executable);
                        if (scrapeExecutableRemoved(job, key)) {
                            postCompleted(target, "skipped-removed", "identity", json::object());
                            return;
                        }
                        bool retryingVisualFallback = false;
                        {
                            std::lock_guard<std::mutex> lock(stageResultMutex);
                            retryingVisualFallback = inlineFallbackRetryAttempts.count(key) != 0;
                        }
                        if (!target.hasVerifiedSteamId && !retryingVisualFallback) {
                            std::vector<ScrapeQueueTarget> oneTarget{target};
                            runStage(oneTarget, "identity", identityConcurrency, true,
                                "steam-comprehensive-identity-only", 1, targetIndex);
                        }
                        if (cancelled.load() || job->cancelRequested.load()) return;

                        if (scrapeExecutableRemoved(job, key)) return;
                        int resolvedSteamAppId = target.steamAppId;
                        uint64_t resolvedIgdbId = target.igdbId;
                        bool identityReady = target.hasVerifiedSteamId && resolvedSteamAppId > 0;
                        bool identityDidFail = false;
                        {
                            std::lock_guard<std::mutex> lock(stageResultMutex);
                            const auto resolved = identityResolvedSteamIds.find(key);
                            if (resolved != identityResolvedSteamIds.end() && resolved->second > 0) {
                                resolvedSteamAppId = resolved->second;
                                identityReady = true;
                            }
                            identityReady = identityReady || identitySucceeded.count(key) != 0;
                            identityDidFail = identityFailed.count(key) != 0;
                            const auto resolvedIgdb = identityResolvedIgdbIds.find(key);
                            if (resolvedIgdb != identityResolvedIgdbIds.end() && resolvedIgdb->second > 0) {
                                resolvedIgdbId = resolvedIgdb->second;
                            }
                        }
                        if (identityReady && resolvedSteamAppId > 0) {
                            auto artworkTarget = target;
                            artworkTarget.hasVerifiedSteamId = true;
                            artworkTarget.steamAppId = resolvedSteamAppId;
                            // A newly resolved identity has no artwork in its
                            // metadata-only manifest. Existing artwork state
                            // is still respected for already verified items.
                            const bool needsArtwork = !target.hasVerifiedSteamId ||
                                target.artworkPending || !target.artworkComplete;
                            if (needsArtwork) {
                                artworkTarget.artworkPending = true;
                                std::vector<ScrapeQueueTarget> oneTarget{artworkTarget};
                                if (!acquireArtworkLane(key)) return;
                                try {
                                    runStage(oneTarget, "artwork", artworkConcurrency, false,
                                        "steam-artwork-only", 1, targetIndex);
                                } catch (...) {
                                    releaseArtworkLane();
                                    throw;
                                }
                                releaseArtworkLane();
                                bool artworkNeedsFallback = false;
                                {
                                    std::lock_guard<std::mutex> lock(stageResultMutex);
                                    artworkNeedsFallback = artworkFallbackPendingKeys.count(key) != 0;
                                }
                                 if (artworkNeedsFallback) {
                                    auto fallbackTarget = artworkTarget;
                                    fallbackTarget.artworkFallbackEligible = true;
                                    fallbackTarget.artworkFallbackPending = true;
                                    int retryAttempt = 0;
                                    {
                                        std::lock_guard<std::mutex> lock(stageResultMutex);
                                        retryAttempt = ++artworkRetryAttempts[key];
                                    }
                                    if (retryAttempt <= kScrapeRetryCount) {
                                        scheduleScrapeRetry(fallbackTarget, targetIndex, "artwork", retryAttempt);
                                    } else {
                                        reportRoundDone(target, 1);
                                        pauseScrapeBudget(key);
                                 std::lock_guard<std::mutex> queueLock(artworkFallbackQueueMutex);
                                        artworkFallbackQueue.push_back(std::move(fallbackTarget));
                                    }
                                }
                            } else {
                                postCompleted(artworkTarget, "ready", "artwork", json::object(), 1);
                            }
                            return;
                        }

                         if (identityDidFail) {
                             const bool needsVisualFallback = target.artworkFallbackEligible ||
                                 (!target.artworkComplete && !target.hasVerifiedSteamId);
                             if (needsVisualFallback) {
                                 // Lack of a SteamID (including a definitive no-match)
                                 // must not block pictures behind identity retries or
                                 // the slowest game in the batch. Keep this per-game
                                 // chain bounded and respect the same manual lease.
                                 auto fallbackTarget = target;
                                 fallbackTarget.igdbId = resolvedIgdbId;
                                 fallbackTarget.artworkFallbackEligible = true;
                                 fallbackTarget.artworkFallbackPending = true;
                                 std::vector<ScrapeQueueTarget> oneTarget{fallbackTarget};
                                 {
                                     std::lock_guard<std::mutex> lock(stageResultMutex);
                                     artworkFallbackFailedKeys.erase(key);
                                 }
                                 if (!acquireArtworkLane(key)) return;
                                 try {
                                     runStage(oneTarget, "artwork-fallback", artworkConcurrency,
                                         false, "igdb-artwork-only", 1, targetIndex);
                                 } catch (...) {
                                     releaseArtworkLane();
                                     throw;
                                 }
                                 releaseArtworkLane();
                                 if (cancelled.load() || job->cancelRequested.load()) return;
                                 int retryAttempt = 0;
                                 {
                                     std::lock_guard<std::mutex> lock(stageResultMutex);
                                     if (completedKeys.count(key) || deferredKeys.count(key) ||
                                         !artworkFallbackFailedKeys.count(key)) return;
                                     retryAttempt = ++inlineFallbackRetryAttempts[key];
                                 }
                                 if (retryAttempt <= kScrapeRetryCount) {
                                     scheduleScrapeRetry(fallbackTarget, targetIndex, "artwork-fallback", retryAttempt);
                                 } else {
                                     postCompleted(fallbackTarget, "failed", "artwork-fallback", {
                                         {"reason", "artwork-fallback-retries-exhausted"},
                                         {"retryLimit", kScrapeRetryCount}
                                     }, 1);
                                 }
                                 return;
                             }
                             bool cooldownSkipped = false;
                             {
                                 std::lock_guard<std::mutex> lock(stageResultMutex);
                                 cooldownSkipped = identityCooldownSkipped.count(key) != 0;
                             }
                             if (cooldownSkipped) {
                                 // A skipped cooldown is not a new failed attempt.
                                 // Missing pictures already took the fallback above.
                                 postCompleted(target, "identity-failed", "identity", {
                                     {"reason", "automatic-retry-cooldown"}
                                 }, 1);
                                 return;
                             }
                             // A metadata-verified IGDB match is enough to
                             // start the explicitly non-Steam artwork fallback.
                             // Retrying Steam identity first only delays the
                             // promised second round for games absent from Steam.
                             if (resolvedIgdbId > 0) {
                                 reportRoundDone(target, 1);
                                 auto fallbackTarget = target;
                                 fallbackTarget.igdbId = resolvedIgdbId;
                                 fallbackTarget.artworkFallbackEligible = true;
                                 fallbackTarget.artworkFallbackPending = true;
                                 pauseScrapeBudget(key);
                                 std::lock_guard<std::mutex> queueLock(artworkFallbackQueueMutex);
                                 artworkFallbackQueue.push_back(std::move(fallbackTarget));
                                 return;
                             }
                             bool alreadyQueuedForNetwork = false;
                             {
                                 std::lock_guard<std::mutex> lock(stageResultMutex);
                                 alreadyQueuedForNetwork = identityNetworkRetryQueued.count(key) != 0;
                             }
                             if (alreadyQueuedForNetwork) {
                                 postCompleted(target, "identity-failed", "identity", {
                                     {"reason", "network-retry-queued"}
                                 }, 1);
                                 return;
                             }
                             int retryAttempt = 0;
                             {
                                 std::lock_guard<std::mutex> lock(stageResultMutex);
                                 retryAttempt = ++identityRetryAttempts[key];
                             }
                             if (retryAttempt <= kScrapeRetryCount) {
                                 scheduleScrapeRetry(target, targetIndex, "identity", retryAttempt);
                                 return;
                             }
                             reportRoundDone(target, 1);
                             // This is the second-round path only. IGDB (or a
                            // prior non-Steam match) may provide artwork, but
                            // it is deliberately never promoted to SteamID.
                            const bool artworkEligible = target.artworkFallbackEligible ||
                                (!target.artworkComplete && !target.hasVerifiedSteamId);
                            if (artworkEligible && (!target.artworkComplete || target.artworkFallbackPending)) {
                                auto fallbackTarget = target;
                                fallbackTarget.artworkFallbackEligible = true;
                                fallbackTarget.artworkFallbackPending = true;
                                pauseScrapeBudget(key);
                                std::lock_guard<std::mutex> queueLock(artworkFallbackQueueMutex);
                                artworkFallbackQueue.push_back(std::move(fallbackTarget));
                            } else {
                                reportRoundDone(target, 1);
                            }
                        }
                    };

                    const int laneCount = (std::min)(identityConcurrency, static_cast<int>(queue.size()));
                    int initialAdmissions = 0;
                    std::chrono::steady_clock::time_point nextAdmission{};
                    std::vector<std::thread> lanes;
                    std::exception_ptr laneError;
                    std::mutex laneErrorMutex;
                    for (size_t targetIndex = 0; targetIndex < queue.size(); ++targetIndex) {
                        enqueuePendingTarget(queue[targetIndex], targetIndex,
                            std::chrono::steady_clock::now());
                    }
                    {
                        std::lock_guard<std::mutex> lock(historyMutex);
                        history["dispatch"] = {
                            {"startedAt", unixTimeMsHost()},
                            {"identityLanes", laneCount},
                            {"initialSpacingMs", dispatchLimits.launchSpacingMs},
                            {"queueSize", queue.size()}
                        };
                    }
                    persistHistory();
                    try {
                        lanes.reserve(laneCount);
                        for (int lane = 0; lane < laneCount; ++lane) {
                            lanes.emplace_back([&] {
                                try {
                                    while (true) {
                                    std::optional<PendingScrapeTarget> pending;
                                    {
                                        std::unique_lock<std::mutex> lock(pendingTargetsMutex);
                                        while (!cancelled.load() && !job->cancelRequested.load()) {
                                            if (pendingTargets.empty()) {
                                                if (activePendingTargets == 0) return;
                                                pendingTargetsCv.wait(lock);
                                                continue;
                                            }
                                            // Space the first wave from actual dispatch, not
                                            // from queue construction or history persistence.
                                            const auto due = (std::max)(pendingTargets.top().due,nextAdmission);
                                            const auto now = std::chrono::steady_clock::now();
                                            if (due > now) {
                                                pendingTargetsCv.wait_until(lock, due);
                                                continue;
                                            }
                                            pending = pendingTargets.top();
                                            if (dispatchLimits.launchSpacingMs && ++initialAdmissions<laneCount)
                                                nextAdmission = now + std::chrono::milliseconds(dispatchLimits.launchSpacingMs);
                                            pendingTargets.pop();
                                            ++activePendingTargets;
                                            break;
                                        }
                                    }
                                    if (!pending) break;
                                    try {
                                        processQueueTarget(pending->target, pending->targetIndex);
                                    } catch (...) {
                                        std::lock_guard<std::mutex> errorLock(laneErrorMutex);
                                        if (!laneError) laneError = std::current_exception();
                                        cancelled = true;
                                        job->cancelRequested = true;
                                    }
                                    {
                                        std::lock_guard<std::mutex> lock(pendingTargetsMutex);
                                        if (activePendingTargets > 0) --activePendingTargets;
                                    }
                                    pendingTargetsCv.notify_all();
                                    if (cancelled.load() || job->cancelRequested.load()) break;
                                }
                                } catch (...) {
                                    // Queue acquisition/copying itself also
                                    // runs on a native thread. Convert any
                                    // unexpected scheduler exception into the
                                    // joined-lane error path.
                                    std::lock_guard<std::mutex> errorLock(laneErrorMutex);
                                    if (!laneError) laneError = std::current_exception();
                                    cancelled = true;
                                    job->cancelRequested = true;
                                    pendingTargetsCv.notify_all();
                                }
                            });
                        }
                    } catch (...) {
                        laneError = std::current_exception();
                        cancelled = true;
                        pendingTargetsCv.notify_all();
                    }
                    for (auto& lane : lanes) {
                        if (lane.joinable()) lane.join();
                    }
                    if (laneError) std::rethrow_exception(laneError);

                    // Refresh once after the first-round serial chain.  This
                    // enriches second-round fallback IDs and updates the UI,
                    // but it is no longer on the critical path between a
                    // verified SteamID and its artwork request.
                    if (!cancelled.load() && !job->cancelRequested.load()) {
                        try {
                            auto plannedSnapshot = workspaceSnapshot(false, json::object(), job);
                            plannedSnapshot["steamPlan"] = buildLocalSteamPlanSnapshot(
                                plannedSnapshot, jsonObjectOr(plannedSnapshot, "steamPlan"));
                            attachWorkspaceArtwork(plannedSnapshot["steamPlan"], plannedSnapshot["steamAccounts"]);
                            if (!job->cancelRequested.load()) {
                                postWorkspaceRefreshNotice("library-plan-refreshed", [&] { return plannedSnapshot; },
                                    {{"source", "identity-stage"}}, job);
                            }
                            const auto refreshedPlan = plannedSnapshot.contains("steamPlan") &&
                                plannedSnapshot["steamPlan"].is_object()
                                ? plannedSnapshot["steamPlan"] : json::object();
                            const auto refreshedItems = refreshedPlan.contains("items") &&
                                refreshedPlan["items"].is_array()
                                ? refreshedPlan["items"] : json::array();
                            for (auto& fallbackTarget : artworkFallbackQueue) {
                                for (const auto& item : refreshedItems) {
                                    if (!item.is_object() ||
                                        jsonStringOr(item, "primaryExecutable") != fallbackTarget.executable) continue;
                                    const auto refreshedIgdbId = jsonIntegerOr(item, "igdbId", 0);
                                    if (refreshedIgdbId > 0) {
                                        fallbackTarget.igdbId = static_cast<uint64_t>(refreshedIgdbId);
                                    }
                                    break;
                                }
                            }
                        } catch (...) {
                            // A plan/account refresh is advisory.  The Steam
                            // artwork requests above already ran, and the
                            // original fallback ID remains usable here.
                        }
                    }
                    round2Total = artworkFallbackQueue.size();
                        if (!artworkFallbackQueue.empty() && !cancelled.load() && !job->cancelRequested.load()) {
                            {
                                std::lock_guard<std::mutex> lock(g_scrapeStateMutex);
                                g_scrapeState["round"] = 2;
                                g_scrapeState["roundLabel"] = "第二轮";
                                g_scrapeState["roundCurrent"] = 0;
                                g_scrapeState["roundTotal"] = round2Total;
                            }
                            postPipelineEvent("scrape-round-started", {
                                {"batchId", batchId}, {"round", 2}, {"roundLabel", "第二轮"},
                                {"roundCurrent", 0}, {"roundTotal", round2Total},
                                {"current", completed.load()}, {"total", total}
                            });
                            std::vector<ScrapeQueueTarget> pendingFallbackTargets = artworkFallbackQueue;
                            for (int retryAttempt = 0;
                                 retryAttempt <= kScrapeRetryCount && !pendingFallbackTargets.empty();
                                 ++retryAttempt) {
                                if (retryAttempt > 0) {
                                    const auto delayMs = kScrapeRetryDelayMs[retryAttempt - 1];
                                    for (const auto& fallbackTarget : pendingFallbackTargets) {
                                        updateScrapeState(backgroundExecutableKey(fallbackTarget.executable), {
                                            {"status", "queued"}, {"stage", "artwork-fallback"},
                                            {"executable", fallbackTarget.executable},
                                            {"retryAttempt", retryAttempt}, {"retryDelayMs", delayMs}
                                        });
                                    }
                                    std::this_thread::sleep_for(std::chrono::milliseconds(delayMs));
                                }
                                {
                                    std::lock_guard<std::mutex> lock(stageResultMutex);
                                    artworkFallbackFailedKeys.clear();
                                }
                                runStage(pendingFallbackTargets, "artwork-fallback", artworkConcurrency,
                                    false, "igdb-artwork-only", 2);
                                if (cancelled.load() || job->cancelRequested.load()) break;
                                std::vector<ScrapeQueueTarget> failedFallbackTargets;
                                {
                                    std::lock_guard<std::mutex> lock(stageResultMutex);
                                    for (const auto& fallbackTarget : pendingFallbackTargets) {
                                        const auto fallbackKey = backgroundExecutableKey(fallbackTarget.executable);
                                        if (artworkFallbackFailedKeys.count(fallbackKey) &&
                                            !completedKeys.count(fallbackKey)) {
                                            failedFallbackTargets.push_back(fallbackTarget);
                                        }
                                    }
                                }
                                pendingFallbackTargets = std::move(failedFallbackTargets);
                            }
                            if (!cancelled.load() && !job->cancelRequested.load()) {
                                for (const auto& fallbackTarget : pendingFallbackTargets) {
                                    postCompleted(fallbackTarget, "failed", "artwork-fallback", {
                                        {"reason", "artwork-fallback-retries-exhausted"},
                                        {"retryLimit", kScrapeRetryCount}
                                    }, 2);
                                }
                            }
                        }
                        if (!cancelled.load() && !job->cancelRequested.load()) {
                            for (const auto& target : queue) {
                                const auto key = backgroundExecutableKey(target.executable);
                                {
                                    std::lock_guard<std::mutex> lock(stageResultMutex);
                                    if (deferredKeys.count(key) || completedKeys.count(key)) continue;
                                }
                                bool identityDidFail = false;
                                {
                                    std::lock_guard<std::mutex> lock(stageResultMutex);
                                    identityDidFail = identityFailed.count(key) != 0;
                                }
                                postCompleted(target, identityDidFail ? "identity-failed" : "not-ready", "final", {
                                    {"reason", "identity-or-artwork-still-pending"}
                                }, 1);
                            }
                        }
                }
            } catch (const SteamPlanPowerRevoked&) {
                cancelled = true;
                job->cancelRequested = true;
            } catch (const std::exception& error) {
                if (job->cancelRequested.load()) cancelled = true;
                else {
                    failed = true;
                    batchError = error.what();
                    postPipelineEvent("scrape-error", {{"error", error.what()}});
                }
            } catch (...) {
                if (job->cancelRequested.load()) cancelled = true;
                else {
                    failed = true;
                    batchError = "自动刮削队列发生未知异常";
                    postPipelineEvent("scrape-error", {{"error", "自动刮削队列发生未知异常"}});
                }
            }
            setScrapeQueueState(
                false, completed.load(), static_cast<int>(total), limit, artworkConcurrency,
                identityConcurrency, artworkConcurrency);
            try {
                const auto state = scrapeStateSnapshot();
                const bool wasCancelled = cancelled.load() || job->cancelRequested.load();
                std::lock_guard<std::mutex> lock(historyMutex);
                history["status"] = wasCancelled ? "paused" : (failed.load() ? "failed" : "completed");
                history["finishedAt"] = unixTimeMsHost();
                history["summary"] = {
                    {"total", total},
                    {"completed", completed.load()},
                    {"round1Total", round1Total},
                    {"round2Total", round2Total},
                    {"cancelled", wasCancelled},
                    {"failed", failed.load()}
                };
                if (!batchError.empty()) history["error"] = batchError;
                if (state.contains("items")) history["items"] = state["items"];
            } catch (...) {
                // The queue state is already available in the UI. Do not let
                // a diagnostic snapshot alter the scrape completion path.
            }
            if (!historyPath.empty() && !persistHistory()) {
                appendUiError({
                    {"type", "scrape-history-write-failed"},
                    {"historyPath", toUtf8(historyPath.wstring())}
                });
            }
            pruneScrapeHistory();
            if (cancelled.load()) {
                postPipelineEvent("scrape-paused", {{"batchId", batchId}, {"current", completed.load()}, {"total", total}, {"cancelled", true}});
            } else if (!failed.load()) {
                postPipelineEvent("scrape-complete", {{"batchId", batchId}, {"current", completed.load()}, {"total", total}});
            }
            // The worker updates manifests and the library scan atomically,
            // but the cached Steam add plan is intentionally not rebuilt for
            // every progress tick. Rebuild it once after the batch and push
            // the snapshot from this detached lane. That makes a verified
            // SteamID + complete artwork move to ready-to-add immediately
            // without turning the UI command lane into a blocking gate.
            if (!cancelled.load()&&power.admitted()&&!job->cancelRequested.load()) {
                try {
                    const auto plannedSnapshot=workspaceSnapshot(true,json::object(),job,false,nullptr,&power);
                    if (power.admitted()&&!job->cancelRequested.load()) {
                        postWorkspaceRefreshNotice("library-plan-refreshed", [&] { return plannedSnapshot; },
                            {{"source", "scrape-queue"}}, job);
                    }
                } catch (...) {
                    // The newest cached plan remains visible. A weak or
                    // damaged Steam installation must not turn a completed
                    // scrape into a foreground error.
                }
            }
            finishBackgroundJob(g_scrapeQueueJobs, job);
            ScrapePower rerunManual,rerunFollowup;
            {
                std::lock_guard<std::mutex> stateLock(g_scrapeQueueStateMutex);
                rerunManual=std::exchange(g_scrapeQueueForceRequested,{});
                rerunFollowup=std::exchange(g_scrapeQueueFollowupRequested,{});
                g_scrapeQueueRunning = false;
            }
            // Only a successfully finished batch may consume an automatic
            // followup; an explicit manual retry keeps its original priority.
            if(!g_shuttingDown.load()){
                if(rerunManual.admitted())startScrapeQueue(true,false,std::move(rerunManual));
                else if(rerunFollowup.admitted()&&!cancelled.load()&&!failed.load()&&!job->cancelRequested.load())
                    startScrapeQueue(false,true,std::move(rerunFollowup));
            }
            } catch (const std::exception& error) {
                markScrapeHistoryFailed(failureHistoryPath, error.what());
                appendUiError({
                    {"type", "scrape-queue-thread-error"},
                    {"error", error.what()}
                });
                postPipelineEvent("scrape-error", {
                    {"error", "自动刮削调度异常，已安全停止本轮"}
                });
                finishBackgroundJob(g_scrapeQueueJobs, job);
                {
                    std::lock_guard<std::mutex> stateLock(g_scrapeQueueStateMutex);
                    g_scrapeQueueForceRequested={};
                    g_scrapeQueueFollowupRequested={};
                    g_scrapeQueueRunning = false;
                }
            } catch (...) {
                markScrapeHistoryFailed(failureHistoryPath, "unknown exception");
                appendUiError({
                    {"type", "scrape-queue-thread-error"},
                    {"error", "unknown exception"}
                });
                postPipelineEvent("scrape-error", {
                    {"error", "自动刮削调度发生未知异常，已安全停止本轮"}
                });
                finishBackgroundJob(g_scrapeQueueJobs, job);
                {
                    std::lock_guard<std::mutex> stateLock(g_scrapeQueueStateMutex);
                    g_scrapeQueueForceRequested={};
                    g_scrapeQueueFollowupRequested={};
                    g_scrapeQueueRunning = false;
                }
            }
        });
    } catch (...) {
        finishBackgroundJob(g_scrapeQueueJobs, job);
        {
            std::lock_guard<std::mutex> stateLock(g_scrapeQueueStateMutex);
            g_scrapeQueueForceRequested={};
            g_scrapeQueueFollowupRequested={};
            g_scrapeQueueRunning = false;
        }
        throw;
    }
    return true;
}

static bool startManualIdentifyTask(const json& arguments,std::function<bool()> current,std::function<bool()> workerCurrent,std::string publication,json selection) {
    requireHostDataRootReady();
    custom_steam_library::rejectBuiltinExcludedSteamTool(arguments);
    if(!current||!workerCurrent||publication.empty())throw std::runtime_error("media-power-superseded");
    if(!current())return true; // The choice is already durable; only enrichment was retired.
    const fs::path outputId=toWide(jsonStringOr(selection,"manualIdentifyRequestId"));
    if(outputId.empty()||outputId!=outputId.filename()||outputId==L"."||outputId==L"..")
        throw std::runtime_error("manual-identify-output-unavailable");
    const auto executable = jsonStringOr(arguments, "executable");
    const auto manualName = trimHost(jsonStringOr(arguments, "manualName"));
    const auto steamId = trimHost(jsonStringOr(arguments, "steamId"));
    const auto igdbId = trimHost(jsonStringOr(arguments, "igdbId"));
    const auto key = backgroundExecutableKey(executable);
    const auto gameLease = reserveManualGameTask(executable);
    // A manual choice has priority over a batch item for this EXE.  Cancel
    // only that item's worker; other games in the batch remain available.
    cancelBackgroundJobs(g_scrapeQueueJobs, "library-item|" + key);
    BackgroundJob job;
    try {
        job = beginBackgroundJob(
            "manual-identify", g_manualIdentifyJobs, g_manualIdentifyGenerations, key);
    } catch (...) {
        releaseGameTask(gameLease);
        throw;
    }
    // Legacy history walks raw manifests. New enrichment becomes discoverable
    // only through the identity cache, without moving its referenced files.
    const auto outputDirectory = workspaceJobsRoot() / L"workspace-manual-enrichment" / outputId;
    postPipelineEvent("manual-identify-started", {
        {"executable", executable}, {"jobId", job->jobId},
        {"generation", job->generation}, {"retryLimit", 3}
    });
    try {
        launchHostBackgroundTask([executable,manualName,steamId,igdbId,outputDirectory,job,gameLease,
            current=std::move(current),workerCurrent=std::move(workerCurrent),publication=std::move(publication),selection=std::move(selection)]() mutable {
        bool requestArtworkFollowup = false;
        const auto overridesPath=g_dataRoot/L"config"/L"manual-overrides.json";
        const auto selectionKey=toUtf8(normalizedPathKey(fs::path(toWide(executable))));
        const auto ownsChoice=[&](const json& overrides){
            const auto items=jsonObjectOr(overrides,"items");
            const auto it=items.find(selectionKey);
            if(it==items.end()||!it->is_object()||jsonStringOr(selection,"manualIdentifyRequestId").empty())return false;
            for(const auto* field:{"manualIdentifyRequestId","steamId","igdbId","idCleared"})
                if(it->value(field,json{})!=selection.value(field,json{}))return false;
            if(steamId.empty()&&igdbId.empty()&&it->value("name",json{})!=selection.value("name",json{}))return false;
            return true;
        };
        const auto active=[&]{return jobIsCurrent(g_manualIdentifyGenerations,job)&&current();};
        // Manual enrichment is also weak-network work.  Keep the boundary
        // free while the worker retries; only its local state commits lock it.
        try {
            requireHostDataRootReady();requireWorkspaceWritePower(active);
            if(!hostRootOwnsPath(outputDirectory)||!hostRootPathInspectable(outputDirectory))
                throw std::runtime_error("manual-identify-output-unavailable");
            const auto ioOutput=custom_steam_library::ioPath(outputDirectory);
            fs::create_directories(ioOutput.parent_path());
            if(!fs::create_directory(ioOutput))throw std::runtime_error("manual-identify-output-unavailable");
            const auto retireUnpublishedOutput=[&]() noexcept {
                try {
                    if(!hostRootOwnsPath(outputDirectory)||!hostRootPathInspectable(outputDirectory))return;
                    std::error_code ec;
                    for(auto it=fs::recursive_directory_iterator(ioOutput,ec);!ec&&it!=fs::recursive_directory_iterator{};it.increment(ec)){
                        const auto attributes=GetFileAttributesW(it->path().c_str());
                        if(attributes==INVALID_FILE_ATTRIBUTES||(attributes&FILE_ATTRIBUTE_REPARSE_POINT))return;
                    }
                    if(!ec)fs::remove_all(ioOutput,ec);
                } catch (...) {}
            };
            std::vector<std::wstring> args = {toWide(executable), outputDirectory.wstring(), L"--platform", L"pc"};
            // identifyOne already committed the user's choice. Enrichment
            // queries with that choice without replaying it after later edits.
            if (!manualName.empty()) { args.push_back(L"--name"); args.push_back(toWide(manualName)); }
            if (!steamId.empty()) {
                args.push_back(L"--steam-id"); args.push_back(toWide(steamId));
            } else if (!igdbId.empty()) {
                args.push_back(L"--igdb-id"); args.push_back(toWide(igdbId));
            }
            // Match automatic scraping's protection rule: keep existing good
            // artwork and only fill missing/invalid fields during enrichment.
            args.push_back(L"--only-missing");
            args.push_back(L"--workspace-manual-identify-power");args.push_back(toWide(publication));
            ProcessResult result{};
            constexpr int maxAttempts = 3;
            constexpr DWORD manualAttemptTimeoutMs = 90u * 1000u;
            int attempts = 0;
            for (int attempt = 1; attempt <= maxAttempts; ++attempt) {
                attempts = attempt;
                requireWorkspaceWritePower(active);
                if(!ownsChoice(readJson(overridesPath,json::object())))throw std::runtime_error("manual-identify-choice-superseded");
                result = runWorkerBounded(args,manualAttemptTimeoutMs,&job->cancelRequested,&job->activeProcess,workerCurrent);
                if((result.exitCode==ERROR_CANCELLED&&result.output=="media-power-superseded")||!current()){
                    // This task has not published its manifest. Do not race a
                    // Worker whose exit is unknown.
                    if(result.workerExited)retireUnpublishedOutput();
                    throw std::runtime_error("media-power-superseded");
                }
                requireWorkspaceWritePower(active);
                if (result.exitCode == 0) break;
                if (job->cancelRequested.load()) break;
                std::this_thread::sleep_for(std::chrono::milliseconds(250 * attempt));
            }
            auto persistState = [&](const std::string& status, bool retryable, const std::string& error) {
                if (!jobIsCurrent(g_manualIdentifyGenerations, job)) return;
                std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
                if (!jobIsCurrent(g_manualIdentifyGenerations, job)) return;
                HostDataTransaction configTransaction;

                auto overrides = readJson(overridesPath, json{{"schemaVersion", 1}, {"items", json::object()}});
                if(!ownsChoice(overrides))throw std::runtime_error("manual-identify-choice-superseded");
                if (!overrides.is_object()) overrides = json::object();
                overrides["schemaVersion"] = 1;
                if (!overrides.contains("items") || !overrides["items"].is_object()) overrides["items"] = json::object();
                auto& item = overrides["items"][toUtf8(normalizedPathKey(fs::path(toWide(executable))))];
                if (!item.is_object()) item = json::object();
                item["identityStatus"] = status;
                item["retryable"] = retryable;
                item["attempts"] = attempts;
                item["lastError"] = error.empty() ? json(nullptr) : json(error);
                item["updatedAt"] = unixTimeMsHost();
                writeJsonWithLocalBackup(overridesPath,overrides,true,nullptr,nullptr,active);

                configTransaction.release();
            };
            const json identityRequest{{"steamId", steamId}, {"igdbId", igdbId}};
            if (result.exitCode == 0 && jobIsCurrent(g_manualIdentifyGenerations, job)) {
                bool matchingRequestResult = false, rejectedRequestResult = false;
                // Promote only a manifest belonging to this EXE.  This keeps a
                // previous game's partial output from becoming the new identity.
                std::error_code manifestError;
                std::string resolvedFormalName;
                int64_t resolvedSteamId = 0;
                int64_t resolvedIgdbId = 0;
                std::string resolvedSteamVerificationStatus;
                std::string resolvedMetadataVerificationStatus;
                int64_t resolvedSteamIdCandidate = 0;
                for (const auto& entry : fs::recursive_directory_iterator(outputDirectory, manifestError)) {
                    if (manifestError) { manifestError.clear(); break; }
                    if (!entry.is_regular_file(manifestError) || entry.path().filename() != L"manifest.json") { manifestError.clear(); continue; }
                    const auto document = readJson(entry.path(), json::object());
                    if (samePath(fs::path(toWide(jsonStringOr(document, "exe"))), fs::path(toWide(executable)))) {
                        const auto match = jsonObjectOr(document, "match");
                        if (!matchesManualIdentityRequest(match, identityRequest)) { rejectedRequestResult=true; continue; }
                        matchingRequestResult=true;
                        bool identityAcknowledged = false;
                        {
                            std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
                            HostDataTransaction transaction;
                            if(active()&&ownsChoice(readJson(overridesPath,json::object())))
                                identityAcknowledged=persistResolvedIdentityCache(entry.path(),identityRequest,active);
                        }
                        // A label or a refused cache write is not a verified
                        // identity receipt. Keep manual choice as a candidate.
                        const bool steamVerified = identityAcknowledged && custom_steam_library::verifiedSteamIdentityMatch(match);
                        resolvedFormalName = jsonStringOr(match, "formalName", jsonStringOr(match, "displayName"));
                        resolvedSteamId = steamVerified ? jsonIntegerOr(match, "storefrontAppId", jsonIntegerOr(match, "appId", 0)) : 0;
                        resolvedIgdbId = jsonIntegerOr(match, "igdbId", 0);
                        resolvedSteamVerificationStatus = jsonStringOr(match, "steamVerificationStatus");
                        if (!steamVerified && resolvedSteamVerificationStatus == "steam-verified")
                            resolvedSteamVerificationStatus = "needs-confirmation";
                        resolvedMetadataVerificationStatus = jsonStringOr(match, "metadataVerificationStatus");
                        resolvedSteamIdCandidate = jsonIntegerOr(match, "steamIdCandidate", 0);
                    }
                    manifestError.clear();
                }
                if (!resolvedFormalName.empty()) {
                    if (jobIsCurrent(g_manualIdentifyGenerations, job)) {
                        std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
                        if (jobIsCurrent(g_manualIdentifyGenerations, job)) {
                            HostDataTransaction configTransaction;

                            auto overrides = readJson(overridesPath, json{{"schemaVersion", 1}, {"items", json::object()}});
                            if(!ownsChoice(overrides))throw std::runtime_error("manual-identify-choice-superseded");
                            if (!overrides.is_object()) overrides = json::object();
                            if (!overrides.contains("items") || !overrides["items"].is_object()) overrides["items"] = json::object();
                            const auto currentKey = toUtf8(normalizedPathKey(fs::path(toWide(executable))));
                            const auto currentItem = overrides["items"].find(currentKey);
                            const bool clearWonRace = currentItem != overrides["items"].end() && currentItem->is_object()
                                && currentItem->value("idCleared", false);
                            overrides["schemaVersion"] = 1;
                            auto& item = overrides["items"][currentKey];
                            if (!item.is_object()) item = json::object();
                            // Formal metadata is independent of the current manual
                            // name, including its deliberate absence after clearing.
                            // Only the original explicit save owns that field.
                            item["formalName"] = resolvedFormalName;
                            const bool steamVerified = resolvedSteamId > 0 &&
                                resolvedSteamVerificationStatus == "steam-verified";
                            const bool metadataVerified = resolvedIgdbId > 0 &&
                                resolvedMetadataVerificationStatus == "metadata-verified";
                            if (!clearWonRace && steamVerified) item["steamId"] = resolvedSteamId;
                            if (!clearWonRace && metadataVerified) item["igdbId"] = resolvedIgdbId;
                            if (resolvedSteamVerificationStatus.empty()) {
                                resolvedSteamVerificationStatus = steamVerified
                                    ? "steam-verified" : "needs-confirmation";
                            }
                            if (resolvedMetadataVerificationStatus.empty()) {
                                resolvedMetadataVerificationStatus = metadataVerified
                                    ? "metadata-verified" : "not-available";
                            }
                            item["steamVerificationStatus"] = resolvedSteamVerificationStatus;
                            item["metadataVerificationStatus"] = resolvedMetadataVerificationStatus;
                            if (resolvedSteamIdCandidate > 0 && !steamVerified) {
                                item["steamIdCandidate"] = resolvedSteamIdCandidate;
                            }
                            const std::string finalIdentityStatus = steamVerified
                                ? "ready"
                                : (resolvedSteamVerificationStatus == "network-pending"
                                    ? "pending-network"
                                    : (metadataVerified ? "metadata-verified" : "needs-confirmation"));
                            item["identityStatus"] = finalIdentityStatus;
                            item["updatedAt"] = unixTimeMsHost();
                            writeJsonWithLocalBackup(overridesPath,overrides,true,nullptr,nullptr,active);
                            selection=item;

                            configTransaction.release();
                            resolvedSteamVerificationStatus = finalIdentityStatus;
                        }
                    }
                }
                const std::string reportedStatus = resolvedSteamVerificationStatus.empty()
                    ? "needs-confirmation" : resolvedSteamVerificationStatus;
                const bool rejectedRequest = rejectedRequestResult && !matchingRequestResult;
                persistState(reportedStatus, reportedStatus != "ready", rejectedRequest ? "后台返回的身份与本次选择不一致，已保留当前 ID。" : std::string{});
                if (jobIsCurrent(g_manualIdentifyGenerations, job)) {
                    requestArtworkFollowup = !rejectedRequest;
                    postPipelineEvent("manual-identify-complete", {
                        {"executable", executable}, {"jobId", job->jobId},
                        {"generation", job->generation}, {"attempts", attempts},
                        {"identityStatus", reportedStatus},
                        {"error", rejectedRequest ? json("后台返回的身份与本次选择不一致，已保留当前 ID。") : json(nullptr)},
                        {"outputDirectory", toUtf8(outputDirectory.wstring())}
                    });
                }
            } else {
                std::string detail = result.output;
                if (detail.size() > 1600) detail = detail.substr(detail.size() - 1600);
                const bool cancelled = job->cancelRequested.load() || detail.find("TASK_CANCELLED") != std::string::npos;
                bool partialManifest = false;
                if (!cancelled) {
                    try {
                        // Artwork can return a non-zero code after writing a
                        // valid identity and a partial tall/hero set.  Keep
                        // that identity and let the normal artwork queue
                        // retry only the missing slots.
                        std::lock_guard<std::mutex> boundaryLock(g_taskBoundaryMutex);
                        HostDataTransaction transaction;
                        if(active()&&ownsChoice(readJson(overridesPath,json::object())))
                            partialManifest=persistResolvedIdentityFromOutput(outputDirectory,executable,identityRequest,active);
                    } catch (...) {
                        partialManifest = false;
                    }
                }
                if (partialManifest && jobIsCurrent(g_manualIdentifyGenerations, job)) {
                    requestArtworkFollowup = true;
                }
                persistState("pending-network", true, detail);
                if (jobIsCurrent(g_manualIdentifyGenerations, job)) {
                    postPipelineEvent("manual-identify-failed", {
                        {"executable", executable}, {"jobId", job->jobId},
                        {"generation", job->generation}, {"error", detail},
                        {"retryable", true}, {"cancelled", cancelled}, {"attempts", attempts}
                    });
                }
            }
        } catch (const std::exception& error) {
            if (jobIsCurrent(g_manualIdentifyGenerations, job)) {
                postPipelineEvent("manual-identify-failed", {
                    {"executable", executable}, {"jobId", job->jobId},
                    {"generation", job->generation}, {"error", error.what()},
                    {"retryable", true}, {"attempts", 0}
                });
            }
        } catch (...) {
            if (jobIsCurrent(g_manualIdentifyGenerations, job)) {
                postPipelineEvent("manual-identify-failed", {
                    {"executable", executable}, {"jobId", job->jobId},
                    {"generation", job->generation}, {"error", "后台手动识别发生未知异常"},
                    {"retryable", true}
                });
            }
        }
            releaseGameTask(gameLease);
            // The identity worker may have completed before its plan was
            // regenerated.  A detached forced follow-up refreshes the plan
            // and fills any artwork slot that the manual worker could not
            // finish, without blocking the editor or creating a second
            // worker for the same EXE.
            if (requestArtworkFollowup && !g_shuttingDown.load() && active()) {
                // The manual worker already bypassed automatic suppression.
                // The follow-up is only a detached plan/artwork continuation;
                // keep it out of the UI's manual-refresh progress label.
                startScrapeQueue(false,true,{current,workerCurrent,publication});
            }
            finishBackgroundJob(g_manualIdentifyJobs, job);
        });
    } catch (...) {
        releaseGameTask(gameLease);
        finishBackgroundJob(g_manualIdentifyJobs, job);
        throw;
    }
    return true;
}

static json startIdentitySearchTask(const json& arguments,std::function<bool()> current,std::function<bool()> workerCurrent,std::string publication) {
    requireHostDataRootReady();
    custom_steam_library::rejectBuiltinExcludedSteamTool(arguments);
    if(!current||!workerCurrent||!current())throw std::runtime_error("media-power-superseded");
    const auto executable = jsonStringOr(arguments, "executable");
    const auto query = trimHost(jsonStringOr(arguments, "query"));
    const auto key = backgroundExecutableKey(executable);
    const auto job = beginBackgroundJob(
        "identity-search", g_identitySearchJobs, g_identitySearchGenerations, key);
    postPipelineEvent("identity-search-started", {
        {"executable", executable}, {"query", query},
        {"jobId", job->jobId}, {"generation", job->generation}
    },current);
    try {
    launchHostBackgroundTask([executable,query,job,current=std::move(current),workerCurrent=std::move(workerCurrent),publication] {
        try {
            requireHostDataRootReady();
            if(!current())throw std::runtime_error("media-power-superseded");
            const auto id=toWide(ymcc::media::randomId());
            const auto outputDirectory=workspaceJobsRoot()/L"workspace-identity-search"/id;
            const auto pending=workspaceJobsRoot()/L"workspace-identity-search-pending"/id;
            fs::create_directories(custom_steam_library::ioPath(pending.parent_path()));
            if(!fs::create_directory(custom_steam_library::ioPath(pending)))throw std::runtime_error("identity-search-stage-unavailable");
            struct PendingSearch {
                const fs::path& path;
                ~PendingSearch() noexcept {try{std::error_code error;fs::remove_all(custom_steam_library::ioPath(path),error);}catch(...) {}}
            } cleanup{pending};
            const std::vector<std::wstring> args = {
                toWide(executable), pending.wstring(), L"--platform", L"pc",
                L"--name", toWide(query), L"--metadata-only", L"--workspace-identity-search"
            };
            const auto result = runWorkerBounded(args,90u*1000u,&job->cancelRequested,&job->activeProcess,workerCurrent);
            if((result.exitCode==ERROR_CANCELLED&&result.output=="media-power-superseded")||!current())
                throw std::runtime_error("media-power-superseded");
            const auto candidates = identitySearchCandidatesFromDirectory(pending);
            const bool cancelled = job->cancelRequested.load();
            if (jobIsCurrent(g_identitySearchGenerations, job) && (result.exitCode == 0 || !candidates.empty())) {
                fs::create_directories(custom_steam_library::ioPath(outputDirectory.parent_path()));
                requireHostDataRootWrite(outputDirectory);
                if(!jobIsCurrent(g_identitySearchGenerations,job))throw std::runtime_error("TASK_CANCELLED");
                if(!current())throw std::runtime_error("media-power-superseded");
                if(!MoveFileExW(custom_steam_library::ioPath(pending).c_str(),custom_steam_library::ioPath(outputDirectory).c_str(),MOVEFILE_WRITE_THROUGH))
                    throw std::runtime_error("identity-search-publish-failed");
                postPipelineEvent("identity-search-complete", {
                    {"executable", executable}, {"query", query},
                    {"jobId", job->jobId}, {"generation", job->generation},
                    {"candidates", candidates}, {"workerExitCode", result.exitCode},
                    {"identitySearchPower", publication},
                    {"outputDirectory", toUtf8(outputDirectory.wstring())},
                    {"partial", result.exitCode != 0}
                },current);
            } else if (jobIsCurrent(g_identitySearchGenerations, job)) {
                std::string detail = result.output;
                if (detail.size() > 1600) detail = detail.substr(detail.size() - 1600);
                postPipelineEvent("identity-search-failed", {
                    {"executable", executable}, {"query", query},
                    {"jobId", job->jobId}, {"generation", job->generation},
                    {"error", detail}, {"retryable", !cancelled}, {"cancelled", cancelled}
                },current);
            }
        } catch (const std::exception& error) {
            if (jobIsCurrent(g_identitySearchGenerations, job)) postPipelineEvent("identity-search-failed", {
                {"executable", executable}, {"query", query},
                {"jobId", job->jobId}, {"generation", job->generation},
                {"error", error.what()}, {"retryable", true}
            },current);
        } catch (...) {
            if (jobIsCurrent(g_identitySearchGenerations, job)) postPipelineEvent("identity-search-failed", {
                {"executable", executable}, {"query", query},
                {"jobId", job->jobId}, {"generation", job->generation},
                {"error", "候选名称后台搜索发生未知异常"}, {"retryable", true}
            },current);
        }
        finishBackgroundJob(g_identitySearchJobs, job);
    });
    } catch (...) {
        finishBackgroundJob(g_identitySearchJobs, job);
        throw;
    }
    return {{"jobId", job->jobId}, {"generation", job->generation}, {"identitySearchPower", publication}};
}
static bool startLibraryPipeline(bool allowFirstRunDefaults,ScrapePower power) {
    if(g_shuttingDown.load()||!hostDataRootReadiness().ready||!power.admitted())return false;
    bool expected = false;
    if (!g_libraryPipelineRunning.compare_exchange_strong(expected, true)) return false;
    const bool firstRunDiscovery = allowFirstRunDefaults && firstRunDefaultScanPending();
    BackgroundJob job;
    try {
        job = beginBackgroundJob(
            "library-pipeline", g_libraryPipelineJobs, g_libraryPipelineGenerations, "library");
    } catch (...) {
        g_libraryPipelineRunning = false;
        throw;
    }
    postPipelineEvent("library-open-started");
    try {
        if (firstRunDiscovery) {
            postPipelineEvent("library-first-run-started", {
                {"automatic", true}, {"candidateSearchDepth", 2},
                {"drivePolicy", "fixed-only"}, {"autoAddToSteam", false}
            });
        }
        launchHostBackgroundTask([job, firstRunDiscovery,power=std::move(power)] {
        // Directory enumeration is local work and must not turn the later
        // weak-network scrape queue into a foreground input gate.
        bool cancelled = false,scanConfirmed=false;
        try {
            const auto result=runWorkspaceScan(firstRunDiscovery,job,power);
            if (result.exitCode != 0) {
                if (job->cancelRequested.load()) cancelled = true;
                else {
                    const auto error=result.output.empty()?std::string("目录扫描失败"):result.output;
                    if(firstRunDiscovery)postPipelineEvent("library-first-run-error",{{"error",error}});
                    postPipelineEvent("library-open-error",{{"error",error}});
                }
            } else scanConfirmed=true;
            // Publish only confirmed scan results. An ordinary scan failure
            // retains its error and cached inventory; it must not prevent the
            // independent, bounded read-only Steam membership refresh below.
            // Publish the local scan immediately.  Plan generation remains in
            // this detached pipeline, so a slow Steam install cannot delay the
            // visible library or any foreground input.
            if (scanConfirmed && !cancelled && !job->cancelRequested.load()) {
                const auto scanSnapshot = workspaceSnapshot(false, json::object(), job);
                postWorkspaceRefreshNotice("library-scan-complete", [&] { return scanSnapshot; }, {{"planPending", true}}, job,&power);
                if (firstRunDiscovery) {
                    const auto rootCount = jsonArrayOr(scanSnapshot.value("config", json::object()), "roots").size();
                    postWorkspaceRefreshNotice("library-first-run-scan-complete", [&] { return scanSnapshot; },
                        {{"rootCount", rootCount}, {"automatic", true}, {"autoAddToSteam", false}}, job,&power);
                }
                if (job->cancelRequested.load()) cancelled = true;
            }
            if (!cancelled && !job->cancelRequested.load()) {
                const auto plannedSnapshot=workspaceSnapshot(true,json::object(),job,false,nullptr,&power);
                if (job->cancelRequested.load()) cancelled = true;
                else postWorkspaceRefreshNotice("library-plan-refreshed", [&] { return plannedSnapshot; }, json::object(), job,&power);
            }
            // Opening the library is the explicit first-pass trigger.  The
            // persisted scraping switch controls whether that first pass is
            // allowed; directory maintenance remains separately disabled by
            // kAutomaticLibraryMaintenanceEnabled.
            if (scanConfirmed && !cancelled && !job->cancelRequested.load() && automaticScrapingEnabled()) {
                requireSteamPlanPower(&power);
                startScrapeQueue(false,false,power);
            }
        } catch (const SteamPlanPowerRevoked&) {
            cancelled=true;
        } catch (const std::exception& error) {
            if (job->cancelRequested.load()) cancelled = true;
            else {
                if (firstRunDiscovery) postPipelineEvent("library-first-run-error", {{"error", error.what()}});
                postPipelineEvent("library-open-error", {{"error", error.what()}});
            }
        } catch (...) {
            if (job->cancelRequested.load()) cancelled = true;
            else {
                if (firstRunDiscovery) postPipelineEvent("library-first-run-error", {{"error", "首次自动扫描未完成，可手动点击扫描游戏库重试。"}});
                postPipelineEvent("library-open-error", {{"error", "打开游戏库时发生未知异常"}});
            }
        }
        if (cancelled || job->cancelRequested.load()) {
            postPipelineEvent("library-open-cancelled", {{"cancelled", true}});
        }
        finishBackgroundJob(g_libraryPipelineJobs, job);
        g_libraryPipelineRunning = false;
        });
    } catch (...) {
        finishBackgroundJob(g_libraryPipelineJobs, job);
        g_libraryPipelineRunning = false;
        throw;
    }
    return true;
}

class SteamPreflightDeliveryCheck final : public Microsoft::WRL::RuntimeClass<
    Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>, IDispatch> {
    const uint64_t binding_;
public:
    explicit SteamPreflightDeliveryCheck(uint64_t binding) : binding_(binding) {}
    HRESULT STDMETHODCALLTYPE GetTypeInfoCount(UINT* count) override {
        if (!count) return E_POINTER;
        *count = 0;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetTypeInfo(UINT, LCID, ITypeInfo**) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE GetIDsOfNames(REFIID, LPOLESTR* names, UINT count, LCID, DISPID* ids) override {
        if (count != 1 || !names || !names[0] || !ids || wcscmp(names[0], L"consume") != 0)
            return DISP_E_UNKNOWNNAME;
        *ids = 1;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE Invoke(DISPID id, REFIID, LCID, WORD flags, DISPPARAMS* params,
        VARIANT* result, EXCEPINFO*, UINT*) override {
        if (id != 1 || !(flags & DISPATCH_METHOD)) return DISP_E_MEMBERNOTFOUND;
        if (!params || params->cArgs != 1 || params->cNamedArgs) return DISP_E_BADPARAMCOUNT;
        const auto& arg = params->rgvarg[0];
        if (arg.vt != VT_BSTR || !arg.bstrVal || SysStringLen(arg.bstrVal) > 20) return DISP_E_TYPEMISMATCH;
        if (!result) return E_POINTER;
        VariantInit(result);
        result->vt = VT_BOOL;
        result->boolVal = VARIANT_FALSE;
        if (binding_ != g_webviewBindingEpoch.load() || g_shuttingDown.load()) return S_OK;
        try {
            const auto key = std::wstring(arg.bstrVal, SysStringLen(arg.bstrVal));
            auto delivery = g_steamPreflightDeliveries.extract(key);
            if (delivery && GetTickCount64() < delivery.mapped().deadline && delivery.mapped().witness->current())
                result->boolVal = VARIANT_TRUE;
            return S_OK;
        } catch (...) { return E_FAIL; }
    }
};

static void postWebMessage(const json& message) {
    if (!workspaceRefreshMessageCurrent(message) || !g_webview) return;
    if(jsonStringOr(message,"kind")=="response"&&message.value("id",uint64_t{0})!=0){
        const auto browserId=consumeWorkspaceReply(message.value("id",uint64_t{0}));if(!browserId)return;
        auto response=message;response["id"]=*browserId;const auto text=toWide(response.dump());
        g_webview->PostWebMessageAsJson(text.c_str());return;
    }
    const auto text = toWide(message.dump());
    g_webview->PostWebMessageAsJson(text.c_str());
}

// UI notifications are best-effort.  A malformed/oversized snapshot or a
// WebView that is already closing must never let an exception escape the
// native window procedure and become CRT terminate/abort (0xC0000409).
static void postWebMessageNoThrow(const json& message) noexcept {
    try { postWebMessage(message); } catch (...) {}
}

static ScrapePower networkWakePower(std::shared_ptr<const custom_steam_library::workspacePower::CommandPermit> permit) {
    if (!permit) return {};
    return {[permit]{return permit->current();},[permit]{return permit->workerCurrent();},permit->publicationKey()};
}

static void startNetworkWakeTask(uint64_t id,ScrapePower power) {
    if(g_shuttingDown.load()||!hostDataRootReadiness().ready)return;
    if (!power.admitted()) {
        if(id)postWebMessageNoThrow({{"kind","response"},{"id",id},{"ok",false},{"error","media-power-superseded"}});
        return;
    }
    bool queued;
    {
        std::lock_guard lock(g_networkWakeMutex);
        queued=g_networkWakeRunning.exchange(true);
        if(queued)g_networkWakePending=std::move(power);
    }
    if (queued) {
        if (id != 0) {
            postWebMessageNoThrow({{"kind", "response"}, {"id", id}, {"ok", true},
                {"result", {{"queued", true}, {"alreadyRunning", true}}}});
        }
        return;
    }
    g_networkWakeCancelRequested = false;
    BackgroundJob job;
    try {
        job = beginBackgroundJob(
            "network-wake", g_networkWakeJobs, g_networkWakeGenerations, "network");
    } catch (const std::exception& error) {
        g_networkWakeRunning = false;
        postPipelineEvent("network-wake-error", {{"error", error.what()}});
        if (id != 0) postWebMessageNoThrow({{"kind", "response"}, {"id", id}, {"ok", false}, {"error", error.what()}});
        return;
    } catch (...) {
        g_networkWakeRunning = false;
        postPipelineEvent("network-wake-error", {{"error", "无法创建网络恢复后台任务"}});
        if (id != 0) postWebMessageNoThrow({{"kind", "response"}, {"id", id}, {"ok", false}, {"error", "无法创建网络恢复后台任务"}});
        return;
    }
    postPipelineEvent("network-wake-started");
    try {
    launchHostBackgroundTask([id, job, power=std::move(power)] {
        auto result = std::make_unique<AsyncResult>();
        bool cancelled = false;
        try {
            requireSteamPlanPower(&power);
            const auto worker = runWorkerBounded(
                {L"--wake-network-retries",L"--reason",L"network-restored",L"--workspace-network-power",toWide(power.publication)},
                kWeakNetworkWorkerTimeoutMs,
                &job->cancelRequested,
                &job->activeProcess,power.worker);
            requireSteamPlanWorkerResult(&power,worker);
            cancelled = job->cancelRequested.load() ||
                worker.output.find("TASK_CANCELLED") != std::string::npos;
            if (cancelled) {
                postPipelineEvent("network-wake-cancelled", {{"cancelled", true}});
                result->message = {{"kind", "response"}, {"id", id}, {"ok", true},
                    {"result", workspaceSnapshot(false, json::object(), job)}};
            } else {
            if (worker.exitCode != 0 &&
                worker.output.find("NETWORK_RETRIES_SELECTED: 0") == std::string::npos) {
                requireSuccess(worker);
            }
            // Return a local snapshot first.  Plan regeneration is a second
            // background phase, so a slow Steam install cannot delay the
            // user's ability to return to the library or close the window.
            const auto immediateSnapshot = workspaceSnapshot(false, json::object(), job);
            requireSteamPlanPower(&power);
            postPipelineEvent("network-wake-complete", {{"output", worker.output}, {"planPending", true}});
            result->message = {{"kind", "response"}, {"id", id}, {"ok", true},
                {"result", immediateSnapshot}};
            if (!job->cancelRequested.load()) {
                const auto refreshedSnapshot = workspaceSnapshot(true,json::object(),job,false,nullptr,&power);
                if (!job->cancelRequested.load()&&power.admitted()) {
                    postWorkspaceRefreshNotice("network-plan-refreshed", [&] { return refreshedSnapshot; }, json::object(), job);
                }
            }
            }
        } catch (const SteamPlanPowerRevoked&) {
            postPipelineEvent("network-wake-cancelled",{{"cancelled",true},{"reason","media-power-superseded"}});
            result->message={{"kind","response"},{"id",id},{"ok",false},{"error","media-power-superseded"}};
        } catch (const std::exception& error) {
            if (job->cancelRequested.load()) {
                cancelled = true;
                postPipelineEvent("network-wake-cancelled", {{"cancelled", true}});
                result->message = {{"kind", "response"}, {"id", id}, {"ok", true},
                    {"result", workspaceSnapshot(false, json::object(), job)}};
            } else {
                postPipelineEvent("network-wake-error", {{"error", error.what()}});
                result->message = {{"kind", "response"}, {"id", id}, {"ok", false}, {"error", error.what()}};
            }
        } catch (...) {
            if (job->cancelRequested.load()) {
                cancelled = true;
                postPipelineEvent("network-wake-cancelled", {{"cancelled", true}});
                result->message = {{"kind", "response"}, {"id", id}, {"ok", true},
                    {"result", workspaceSnapshot(false, json::object(), job)}};
            } else {
                postPipelineEvent("network-wake-error", {{"error", "网络恢复任务发生未知异常"}});
                result->message = {{"kind", "response"}, {"id", id}, {"ok", false}, {"error", "网络恢复任务发生未知异常"}};
            }
        }
        finishBackgroundJob(g_networkWakeJobs, job);
        // A network-restored event can arrive while the current wake batch is
        // still replaying.  Preserve that edge-triggered request and run one
        // follow-up batch instead of silently dropping it.
        ScrapePower rerun;
        {
            std::lock_guard lock(g_networkWakeMutex);
            rerun=std::exchange(g_networkWakePending,{});
            g_networkWakeCancelRequested=false;
            g_networkWakeRunning=false;
        }
        enqueueWorkspaceResult(std::move(result));
        if (rerun.admitted()) startNetworkWakeTask(0,std::move(rerun));
    });
    } catch (...) {
        finishBackgroundJob(g_networkWakeJobs, job);
        g_networkWakeRunning = false;
        throw;
    }
}

static void startArtworkTask(uint64_t id, std::string command, json arguments,
    std::shared_ptr<const custom_steam_library::workspacePower::CommandPermit> mediaPower) {
    requireHostDataRootReady();
    auto executable = jsonStringOr(arguments, "executable");
    auto key = backgroundExecutableKey(executable);
    if (key.empty()) key = "query:" + jsonStringOr(arguments, "query");
    const bool consoleDownload = command == "mediaDownloadConsoleVideo";
    key = consoleDownload ? consoleDownloadJobKey(key) : key + "|" + jsonStringOr(arguments, "type", "cover");
    const auto job = beginBackgroundJob("artwork", g_artworkJobs, g_artworkGenerations, key, consoleDownload);
    try {
    launchHostBackgroundTask([id, command = std::move(command), arguments = std::move(arguments), job, mediaPower=std::move(mediaPower)]() mutable {
        auto result = std::make_unique<AsyncResult>();
        if(workspaceArtworkSearchReply(command))result->artworkSearchPower=mediaPower;
        try {
            result->message = {{"kind", "response"}, {"id", id}, {"ok", true},
                {"result", executeWorkspaceCommand(command,arguments,job,nullptr,{},
                    [&]{return mediaPower&&mediaPower->current();},mediaPower?mediaPower->publicationKey():std::string{},
                    [&]{return mediaPower&&mediaPower->workerCurrent();})},
                {"jobId", job->jobId}, {"generation", job->generation}};
        } catch (const std::exception& error) {
            result->message = {{"kind", "response"}, {"id", id}, {"ok", false},
                {"error", error.what()}, {"jobId", job->jobId}, {"generation", job->generation}};
        } catch (...) {
            result->message = {{"kind", "response"}, {"id", id}, {"ok", false},
                {"error", "素材后台任务发生未知异常"}, {"jobId", job->jobId}, {"generation", job->generation}};
        }
        if (!jobIsCurrent(g_artworkGenerations, job)) {
            result->message = {{"kind", "response"}, {"id", id}, {"ok", false},
                {"cancelled", true}, {"error", "素材任务已取消或被新请求替代"},
                {"jobId", job->jobId}, {"generation", job->generation}};
        }
        finishBackgroundJob(g_artworkJobs, job);
        enqueueWorkspaceResult(std::move(result));
    });
    } catch (...) {
        finishBackgroundJob(g_artworkJobs, job);
        postWebMessageNoThrow({{"kind", "response"}, {"id", id}, {"ok", false},
            {"error", "无法创建素材后台任务"}});
    }
}

static bool requestTaskCancellation() {
    bool requested = false;
    if (g_taskRunning.load()) {
        g_cancelRequested = true;
        requested = true;
    }
    if (g_networkWakeRunning.load()) {
        g_networkWakeCancelRequested = true;
        requested = true;
    }
    requested = cancelAllBackgroundJobs() || requested;
    {
        std::lock_guard<std::mutex> lock(g_activeProcessMutex);
        if (g_activeProcess) {
            TerminateProcess(g_activeProcess, ERROR_CANCELLED);
            requested = true;
        }
    }
    return requested;
}

struct WorkspaceQueuedCommand {
    uint64_t id;std::string command;json arguments;ULONGLONG steamPreflightDeadline=0;
    std::shared_ptr<const custom_steam_library::workspacePower::CommandPermit> mediaPower;
    bool actionBound=false;
};
static std::mutex g_commandQueueMutex;
static std::queue<WorkspaceQueuedCommand> g_commandQueue;
static std::map<std::string,std::vector<uint64_t>> g_commitWaiters;
static std::string steamCommitRequestKey(json arguments,const std::string& publication){arguments.erase("_nativeSteamDeadlineTick");auto directories=jsonArrayOr(arguments,"selectedGameDirectories");std::sort(directories.begin(),directories.end());arguments["selectedGameDirectories"]=std::move(directories);return json::array({publication,std::move(arguments)}).dump();}
static std::atomic<unsigned> g_acceptedWrites{0};
static std::atomic<bool> g_closeAfterWrites{false};
static bool retainedWorkspaceWrite(const std::string& command){return shortcutLifetimeWrite(command)||command=="saveEditor"||command=="commit"||command=="deleteFromSteam"||command=="removeGame"||workspaceMediaRequiresPower(command)||workspaceEditorLocalWrite(command)||command=="mediaSelectVideo"||command=="saveLaunchConfiguration"||command=="createLaunchFile"||command=="updateLaunchFile"||command=="deleteLaunchFile";}
static void steamCommitProgress(const WorkspaceQueuedCommand& item,const char* phase,const std::string& error={},size_t position=0){
    if(item.command=="commit")postPipelineEvent("steam-commit-progress",{{"directories",jsonArrayOr(item.arguments,"selectedGameDirectories")},{"phase",phase},{"error",error},{"position",position}});
}

using WorkspacePowerPermit=std::shared_ptr<const custom_steam_library::workspacePower::CommandPermit>;

static bool workspacePowerPicker(std::string_view command) noexcept {
    return command=="pickDirectory"||command=="pickExecutable"||command=="pickArtwork"||
        command=="pickVideo"||command=="pickLaunchFile";
}

// UI thread only. The retained mapping cannot authorize a newer publication.
static WorkspacePowerPermit workspaceParentActionPermit() {
    static WorkspacePowerPermit cached;
    if(!parentInputModeEnabled())return {};
    if(!cached||!cached->current())
        cached=custom_steam_library::workspacePower::capture(g_launchOptions.parentPid,g_labRoot);
    return cached;
}

static WorkspacePowerPermit workspaceActionPermit() {
    return parentInputModeEnabled()?workspaceParentActionPermit():
        custom_steam_library::workspacePower::capture(g_launchOptions.parentPid,g_labRoot);
}

static void beginCommand(uint64_t id, std::string command, json arguments = json::object(), WorkspacePowerPermit actionPower = {}) {
    if(command=="checkArtworkSearchPower"||command=="checkIdentitySearchPower"){
        if(!actionPower||!actionPower->current())
            postWebMessageNoThrow({{"kind","response"},{"id",id},{"ok",false},{"error","media-power-superseded"}});
        else postWebMessageNoThrow({{"kind","response"},{"id",id},{"ok",true},
            {"result",{{command=="checkIdentitySearchPower"?"identitySearchPower":"artworkSearchPower",actionPower->publicationKey()}}}});
        return;
    }
    const auto mediaPower=actionPower?actionPower:(workspaceMediaCapturesPower(command,arguments)?
        custom_steam_library::workspacePower::capture(g_launchOptions.parentPid,g_labRoot):nullptr);
    if (command == "startup") acceptWorkspaceRefreshProtocol(arguments);
    try {
        if(auto diagnostic=admitHostDataRootCommand(command)){
            postWebMessageNoThrow({{"kind","response"},{"id",id},{"ok",true},{"result",*diagnostic}});return;
        }
    } catch(const std::exception& error){postWebMessageNoThrow({{"kind","response"},{"id",id},{"ok",false},{"error",error.what()}});return;}
    if((actionPower&&!actionPower->current())||(workspaceMediaNeedsAdmission(command)&&!mediaPower)){
        postWebMessageNoThrow({{"kind","response"},{"id",id},{"ok",false},{"error","media-power-superseded"}});return;
    }
    if (command == "uiError") {
        appendUiError(arguments);
        return;
    }
    if (command == "cancelArtwork") {
        // Gallery dismissal retires searches and image previews, not an accepted MP4 transfer.
        const bool requested = cancelBackgroundJobs(g_artworkJobs, {}, true);
        postWebMessageNoThrow({{"kind", "response"}, {"id", id}, {"ok", true}, {"result", {{"cancelled", requested}}}});
        return;
    }
    if (command == "cancelIdentitySearch") {
        const auto executable = jsonStringOr(arguments, "executable");
        const bool requested = cancelBackgroundJobs(
            g_identitySearchJobs, executable.empty() ? std::string{} : backgroundExecutableKey(executable));
        postWebMessageNoThrow({{"kind", "response"}, {"id", id}, {"ok", true}, {"result", {{"cancelled", requested}}}});
        return;
    }
    if (command == "searchArtwork" || command == "downloadArtworkCandidate" || command == "mediaSearchVideos" ||
        command == "mediaSearchConsoleVideos" || command == "mediaDownloadConsoleVideo") {
        startArtworkTask(id, std::move(command), std::move(arguments), mediaPower);
        return;
    }
    if (command == "wakeNetwork") {
        // Network recovery is event-driven background work. It must never
        // occupy the foreground command lane or make edit/save commands
        // return "已有任务正在运行" while the provider is unavailable.
        startNetworkWakeTask(id,networkWakePower(mediaPower));
        return;
    }
    if (command == "cancelTask") {
        const bool requested = requestTaskCancellation();
        postWebMessageNoThrow({{"kind", "response"}, {"id", id}, {"ok", true}, {"result", {{"cancelled", requested}}}});
        return;
    }
    if (command == "searchIdentity") {
        // Do not put automatic identity search behind the generic foreground
        // command flag.  The request only validates local inputs and starts a
        // bounded worker; its result arrives later as an identity-search event.
        try {
            postWebMessageNoThrow({{"kind", "response"}, {"id", id}, {"ok", true},
                {"result", startIdentitySearchRequest(arguments,[mediaPower]{return mediaPower&&mediaPower->current();},
                    [mediaPower]{return mediaPower&&mediaPower->workerCurrent();},mediaPower?mediaPower->publicationKey():std::string{})}});
        } catch (const std::exception& error) {
            postWebMessageNoThrow({{"kind", "response"}, {"id", id}, {"ok", false}, {"error", error.what()}});
        } catch (...) {
            postWebMessageNoThrow({{"kind", "response"}, {"id", id}, {"ok", false}, {"error", "无法创建自动识别后台任务"}});
        }
        return;
    }
    // This original request budget includes time spent waiting in this FIFO.
    // UI-supplied timestamps cannot extend it, and metadata never grants power.
    if(command=="closeSteam"||((command=="commit"||command=="refreshSteamArtwork"||command=="deleteFromSteam"||command=="removeGame")&&jsonBoolOr(arguments,"forceCloseSteam",false)))
        arguments["_nativeSteamDeadlineTick"]=GetTickCount64()+ymcc::steamaction::requestBudgetMs;
    const ULONGLONG preflightDeadline=command=="steamCommitPreflight" ? GetTickCount64()+kSteamPreflightBudgetMs : 0;
    // A single native FIFO owns foreground commands. Accepted edits and Steam
    // writes outlive the editor, and cannot race a second shortcuts writer.
    {
        std::lock_guard<std::mutex> queueLock(g_commandQueueMutex);
        if(g_closeAfterWrites.load()){
            postWebMessageNoThrow({{"kind","response"},{"id",id},{"ok",false},{"error","正在完成已提交的保存和加入任务，请稍后重新打开"}});return;
        }
        if(command=="commit"){auto [it,inserted]=g_commitWaiters.try_emplace(steamCommitRequestKey(arguments,mediaPower?mediaPower->publicationKey():std::string{}));it->second.push_back(id);if(!inserted)return;}
        g_commandQueue.push({id,std::move(command),std::move(arguments),preflightDeadline,mediaPower,bool(actionPower)});
        if(retainedWorkspaceWrite(g_commandQueue.back().command))++g_acceptedWrites;
        steamCommitProgress(g_commandQueue.back(),"queued",{},g_commandQueue.size());
        if(g_taskRunning.exchange(true))return;
    }
    try {
        launchHostBackgroundTask([] {
            for(;;){
                WorkspaceQueuedCommand item;
                {
                    std::lock_guard<std::mutex> queueLock(g_commandQueueMutex);
                    if(g_commandQueue.empty()){
                        g_taskRunning=false;
                        if(g_closeAfterWrites.load())PostMessageW(g_window,WM_WORKSPACE_WRITES_DRAINED,0,0);
                        return;
                    }
                    item=std::move(g_commandQueue.front());g_commandQueue.pop();
                }
                if (item.steamPreflightDeadline && GetTickCount64() >= item.steamPreflightDeadline) {
                    (void)consumeWorkspaceReply(item.id);
                    continue;
                }
                g_cancelRequested=false;
                steamCommitProgress(item,"running");
                auto result=std::make_unique<AsyncResult>();
                result->steamPreflightDeadline=item.steamPreflightDeadline;
                try{
                    if(item.actionBound&&(!item.mediaPower||!item.mediaPower->workerCurrent()))throw std::runtime_error("media-power-superseded");
                    std::function<void()> gameRemovalCommitted;
                    if((item.command=="removeGame"||item.command=="deleteFromSteam")&&item.id&&item.arguments.contains("feedbackSequence")){
                        gameRemovalCommitted=[&item]{
                            auto receipt=std::make_unique<AsyncResult>();
                            receipt->gameRemovalReply=item.id;
                            receipt->message={{"kind","event"},{"event","library-game-removal-committed"},
                                {"sequence",item.arguments.at("feedbackSequence")},{"dataRoot",toUtf8(g_dataRoot.wstring())}};
                            enqueueWorkspaceResult(std::move(receipt));
                        };
                    }
                    result->message={{"kind","response"},{"id",item.id},{"ok",true},{"result",executeWorkspaceCommand(item.command,item.arguments,nullptr,
                        item.steamPreflightDeadline ? &result->steamReadWitness : nullptr,gameRemovalCommitted,
                        [power=item.mediaPower]{return power&&power->current();},item.mediaPower?item.mediaPower->publicationKey():std::string{},
                        [power=item.mediaPower]{return power&&power->workerCurrent();})}};
                    if(item.actionBound&&workspacePowerPicker(item.command))result->pickerPower=item.mediaPower;
                    result->refreshWatchers=item.command=="startup"||item.command=="setEnabled"||
                        ((item.command=="addRoot"||item.command=="removeRoot")&&
                         jsonBoolOr(result->message["result"].at("scanRootChange"),"changed",false));
                    const auto writeWarning = item.command == "commit"
                        ? jsonStringOr(result->message["result"],"steamAccountWriteWarning") : std::string{};
                    steamCommitProgress(item,writeWarning.empty()?"completed":"partial",writeWarning);
                }catch(const std::exception& error){
                    result->message={{"kind","response"},{"id",item.id},{"ok",false},{"error",error.what()}};
                    steamCommitProgress(item,"failed",error.what());
                }catch(...){
                    result->message={{"kind","response"},{"id",item.id},{"ok",false},{"error","后台任务发生未知异常"}};
                    steamCommitProgress(item,"failed","后台任务发生未知异常");
                }
                if(item.command=="commit"){
                    std::vector<uint64_t> waiters;
                    {std::lock_guard<std::mutex> queueLock(g_commandQueueMutex);const auto key=steamCommitRequestKey(item.arguments,item.mediaPower?item.mediaPower->publicationKey():std::string{});waiters=std::move(g_commitWaiters.at(key));g_commitWaiters.erase(key);}
                    for(const auto waiter:waiters)if(waiter!=item.id){auto reply=std::make_unique<AsyncResult>();reply->message=result->message;reply->message["id"]=waiter;enqueueWorkspaceResult(std::move(reply));}
                }
                if(retainedWorkspaceWrite(item.command))--g_acceptedWrites;
                if (!enqueueWorkspaceResult(std::move(result)) && item.steamPreflightDeadline)
                    (void)consumeWorkspaceReply(item.id);
            }
        });
    }catch(const std::exception& error){
        std::lock_guard<std::mutex> queueLock(g_commandQueueMutex);
        while(!g_commandQueue.empty()){
            const auto& item=g_commandQueue.front();
            if(retainedWorkspaceWrite(item.command))--g_acceptedWrites;
            steamCommitProgress(item,"failed",error.what());
            auto waiters=std::vector<uint64_t>{item.id};
            if(item.command=="commit"){const auto key=steamCommitRequestKey(item.arguments,item.mediaPower?item.mediaPower->publicationKey():std::string{});waiters=std::move(g_commitWaiters.at(key));g_commitWaiters.erase(key);}
            for(const auto waiter:waiters)postWebMessageNoThrow({{"kind","response"},{"id",waiter},{"ok",false},{"error",error.what()}});g_commandQueue.pop();
        }
        g_taskRunning=false;
    }
}

struct DirectoryWatcher {
    HANDLE directory = INVALID_HANDLE_VALUE;
    std::atomic<bool> active{true};
    std::thread thread;
};
static std::vector<std::unique_ptr<DirectoryWatcher>> g_watchers;

static void stopDirectoryWatchers() {
    // Move ownership out first.  This keeps the backing DirectoryWatcher
    // object alive until its thread has definitely joined, even if a rare
    // system_error is raised by std::thread::join().
    auto watchers = std::move(g_watchers);
    g_watchers.clear();
    for (auto& watcher : watchers) {
        watcher->active = false;
        if (watcher->directory != INVALID_HANDLE_VALUE) CancelIoEx(watcher->directory, nullptr);
        if (watcher->thread.joinable()) CancelSynchronousIo(watcher->thread.native_handle());
    }
    for (auto& watcher : watchers) {
        if (watcher->thread.joinable()) {
            try {
                watcher->thread.join();
            } catch (...) {
                // Never allow a join failure to destroy a joinable thread and
                // invoke std::terminate from a window message handler.  Keep
                // the object alive until the orphaned thread exits.
                (void)watcher.release();
                continue;
            }
        }
        if (watcher->directory != INVALID_HANDLE_VALUE) CloseHandle(watcher->directory);
    }
}

static void refreshDirectoryWatchers() {
    stopDirectoryWatchers();
    if(!hostDataRootReadiness().ready)return;
    if (!kAutomaticLibraryMaintenanceEnabled) return;
    const auto config = readJson(g_dataRoot / L"config" / L"library-config.json", json::object());
    if (!jsonBoolOr(config, "enabled", true)) return;
    for (const auto& item : jsonArrayOr(config, "roots")) {
        if (!item.is_string()) continue;
        const fs::path root = toWide(item.get<std::string>());
        HANDLE directory = CreateFileW(
            root.c_str(), FILE_LIST_DIRECTORY,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
        if (directory == INVALID_HANDLE_VALUE) continue;
        auto watcher = std::make_unique<DirectoryWatcher>();
        watcher->directory = directory;
        auto* raw = watcher.get();
        try {
            watcher->thread = std::thread([raw]() {
                try {
                    std::vector<unsigned char> buffer(32u << 10);
                    while (raw->active) {
                        DWORD bytes = 0;
                        const BOOL ok = ReadDirectoryChangesW(
                            raw->directory, buffer.data(), static_cast<DWORD>(buffer.size()), TRUE,
                            FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME |
                            FILE_NOTIFY_CHANGE_SIZE | FILE_NOTIFY_CHANGE_LAST_WRITE | FILE_NOTIFY_CHANGE_CREATION,
                            &bytes, nullptr, nullptr);
                        if (!ok || !raw->active) break;
                        if (g_window) PostMessageW(g_window, WM_WORKSPACE_DIRECTORY_DIRTY, 0, 0);
                    }
                } catch (...) {
                    // A watcher is advisory; a failed watcher must not bring
                    // down the host or call std::terminate on its thread.
                }
            });
            g_watchers.push_back(std::move(watcher));
        } catch (...) {
            watcher->active = false;
            if (watcher->directory != INVALID_HANDLE_VALUE) CancelIoEx(watcher->directory, nullptr);
            if (watcher->thread.joinable()) {
                try { watcher->thread.join(); } catch (...) { (void)watcher.release(); }
            }
            if (watcher && watcher->directory != INVALID_HANDLE_VALUE) CloseHandle(watcher->directory);
            throw;
        }
    }
}

static VOID CALLBACK networkChanged(PVOID context, PMIB_IPINTERFACE_ROW row, MIB_NOTIFICATION_TYPE) {
    if (!row||!row->Connected||g_shuttingDown.load())return;
    try {
        auto power=networkWakePower(custom_steam_library::workspacePower::capture(g_launchOptions.parentPid,g_labRoot));
        if (!power.admitted())return;
        std::lock_guard lock(g_networkWakeMutex);
        g_networkWakeNotification=std::move(power);
        if(!PostMessageW(static_cast<HWND>(context),WM_WORKSPACE_NETWORK_RESTORED,0,0))g_networkWakeNotification={};
    } catch (...) {}
}

static void dispatchWorkspaceAction(const wchar_t* action, const WorkspacePowerPermit& power = {}) {
    if (!g_webview || !action || !*action) return;
    std::wstring script = L"window.dispatchEvent(new CustomEvent('workspace-action',{detail:'";
    script += action;
    script += L"'}))";
    if(power){
        const auto& key=power->publicationKey();
        script=L"(()=>{const e=new CustomEvent('workspace-action',{detail:'"+std::wstring(action)+
            L"'});e.ymccPower='"+std::wstring(key.begin(),key.end())+L"';window.dispatchEvent(e);})()";
        if(!power->current())return;
    }
    g_webview->ExecuteScript(script.c_str(), nullptr);
}

static std::uint64_t g_libraryFeedbackFocusEpoch=0, g_libraryFeedbackDocument=0;
static void advanceLibraryFeedbackFocus(HWND window) {
    ++g_libraryFeedbackFocusEpoch;
    if (window && parentInputModeEnabled() && !g_updateHealthOnly)
        ymcc::keyfeedback::publishWindowEpoch(window, g_libraryFeedbackFocusEpoch);
}

static bool libraryFeedbackCurrent(HWND window) {
    return window&&window==g_window.load()&&GetForegroundWindow()==window&&IsWindowVisible(window)&&
        !IsIconic(window)&&!g_updateHealthOnly&&!g_shuttingDown.load()&&!g_closeAfterWrites.load();
}

static HWND librarySaveFeedbackParent(const wchar_t* capabilityName) {
    if(!parentInputModeEnabled()||g_updateHealthOnly)return nullptr;
    for(HWND window=nullptr;(window=FindWindowExW(nullptr,window,L"QQ",nullptr))!=nullptr;){
        DWORD pid=0;GetWindowThreadProcessId(window,&pid);
        if(pid==g_launchOptions.parentPid&&GetPropW(window,capabilityName))return window;
    }
    return nullptr;
}

struct LibrarySaveFeedbackTicket {
    uint64_t sequence{}, ticket{}, binding{}, document{}, focus{}, started{};
    HWND parent{};
    ymcc::libraryfeedback::Action action{};
    uint64_t gameRemovalReply{};
    bool gameRemovalCommitted{};
};
static LibrarySaveFeedbackTicket g_libraryPlaybackFeedbackTicket;
static LibrarySaveFeedbackTicket g_libraryGameRemovalFeedbackTicket;
struct LibraryPathWriteTicket {
    uint64_t pickReply{}, writeReply{}, ticket{}, binding{}, document{}, focus{}, armedAt{};
    HWND parent{};
    bool directory{}, committed{};
    std::string path;
};
static LibraryPathWriteTicket g_libraryPathWriteTicket;
struct LibraryLaunchPickerTicket {
    enum class Focus { Original, InPicker, Returned } phase{};
    uint64_t reply{}, ticket{}, binding{}, document{}, focus{}, armedAt{};
    HWND parent{}, dialog{};
    DWORD dialogThread{};
    std::string path;
};
static LibraryLaunchPickerTicket g_libraryLaunchPickerTicket;

static bool libraryFeedbackDocumentCurrent(HWND window,uint64_t binding) {
    return libraryFeedbackCurrent(window)&&g_libraryFeedbackDocument&&g_libraryFeedbackDocument==g_webviewExpectedNavigationId.load()&&
        g_webviewMainDocumentReady.load()&&binding==g_webviewBindingEpoch.load();
}

static DWORD_PTR sendLibraryPathWriteFeedback(HWND parent,ULONG_PTR tag,void* payload,DWORD size) {
    COPYDATASTRUCT data{tag,size,payload};
    DWORD_PTR result=0;
    if(SendMessageTimeoutW(parent,WM_COPYDATA,reinterpret_cast<WPARAM>(g_window.load()),reinterpret_cast<LPARAM>(&data),
        SMTO_ABORTIFHUNG|SMTO_BLOCK,25,&result))return result;
    return 0;
}
static void beginLibraryLaunchPicker(uint64_t id,uint64_t binding,bool enabled) {
    using namespace ymcc::libraryfeedback;
    g_libraryLaunchPickerTicket={};
    if(!enabled||!id||!libraryFeedbackDocumentCurrent(g_window.load(),binding))return;
    const auto parent=librarySaveFeedbackParent(interactionCapability);
    if(!parent)return;
    const auto document=g_libraryFeedbackDocument,focus=g_libraryFeedbackFocusEpoch;
    Request request{0,Action::LaunchPicker};
    const auto ticket=sendLibraryPathWriteFeedback(parent,launchPickerBeginTag,&request,sizeof(request));
    if(ticket&&document==g_libraryFeedbackDocument&&focus==g_libraryFeedbackFocusEpoch)
        g_libraryLaunchPickerTicket={LibraryLaunchPickerTicket::Focus::Original,id,ticket,binding,document,focus,0,parent,nullptr,0,{}};
}
static void observeLibraryLaunchPickerActivation(HWND owner,bool active,HWND other) {
    using Focus=LibraryLaunchPickerTicket::Focus;
    auto& pending=g_libraryLaunchPickerTicket;
    if(!pending.ticket)return;
    if(pending.focus+1==g_libraryFeedbackFocusEpoch){
        if(!active&&pending.phase==Focus::Original&&other&&GetWindow(other,GW_OWNER)==owner){
            DWORD pid=0;const auto thread=GetWindowThreadProcessId(other,&pid);
            if(thread&&pid==GetCurrentProcessId()){
                pending.dialog=other;pending.dialogThread=thread;pending.focus=g_libraryFeedbackFocusEpoch;pending.phase=Focus::InPicker;return;
            }
        }
        if(active&&pending.phase==Focus::InPicker&&other==pending.dialog){
            pending.focus=g_libraryFeedbackFocusEpoch;pending.phase=Focus::Returned;return;
        }
    }
    pending={};
}
static void annotateLibraryLaunchPickerReply(json& message) {
    using namespace ymcc::libraryfeedback;
    auto& pending=g_libraryLaunchPickerTicket;
    if(!pending.ticket||message.value("id",uint64_t{0})!=pending.reply)return;
    const auto result=message.find("result");
    const auto window=g_window.load();
    if(pending.phase!=LibraryLaunchPickerTicket::Focus::Returned||!pending.path.empty()||!message.value("ok",false)||
       result==message.end()||!result->contains("cancelled")||(*result)["cancelled"]!=false||
       (pending.path=jsonStringOr(*result,"path")).empty()||pending.focus!=g_libraryFeedbackFocusEpoch||
       pending.document!=g_libraryFeedbackDocument||!libraryFeedbackDocumentCurrent(window,pending.binding)||
       librarySaveFeedbackParent(interactionCapability)!=pending.parent){pending={};return;}
    Request request{pending.ticket,Action::LaunchPicker};
    if(!sendLibraryPathWriteFeedback(pending.parent,launchPickerArmTag,&request,sizeof(request))){pending={};return;}
    pending.armedAt=GetTickCount64();
    (*result)["launchPickerFeedbackToken"]=std::to_string(pending.reply);
}
static void confirmLibraryLaunchPicker(uint64_t binding,const json& arguments) {
    using namespace ymcc::libraryfeedback;
    const auto& pending=g_libraryLaunchPickerTicket;
    if(pending.path.empty()||jsonStringOr(arguments,"launchPickerFeedbackToken")!=std::to_string(pending.reply)||
       jsonStringOr(arguments,"path")!=pending.path)return;
    const auto saved=std::exchange(g_libraryLaunchPickerTicket,{});
    if(binding!=saved.binding||saved.document!=g_libraryFeedbackDocument||saved.focus!=g_libraryFeedbackFocusEpoch||
       GetTickCount64()-saved.armedAt>receiptLifetime(Action::LaunchPicker)||!libraryFeedbackDocumentCurrent(g_window.load(),binding)||
       librarySaveFeedbackParent(interactionCapability)!=saved.parent)return;
    Receipt receipt{saved.ticket,Result::Confirm};
    (void)sendLibraryPathWriteFeedback(saved.parent,launchPickerResultTag,&receipt,sizeof(receipt));
}
static void beginLibraryPathWritePicker(uint64_t id,uint64_t binding,bool directory,bool enabled) {
    using namespace ymcc::libraryfeedback;
    g_libraryPathWriteTicket={};
    if(!enabled||!id||!libraryFeedbackDocumentCurrent(g_window.load(),binding))return;
    const auto parent=librarySaveFeedbackParent(interactionCapability);
    if(!parent)return;
    Request request{0,Action::PathWrite};
    const auto ticket=sendLibraryPathWriteFeedback(parent,pathWriteBeginTag,&request,sizeof(request));
    if(ticket)g_libraryPathWriteTicket={id,0,ticket,binding,g_libraryFeedbackDocument,0,0,parent,directory,false,{}};
}
static void armLibraryPathWrite(uint64_t id,uint64_t binding,bool directory,const json& arguments) {
    using namespace ymcc::libraryfeedback;
    auto& pending=g_libraryPathWriteTicket;
    if(!id||!pending.ticket||pending.writeReply||pending.directory!=directory||pending.path.empty()||
       jsonStringOr(arguments,"pickerFeedbackToken")!=std::to_string(pending.pickReply)||jsonStringOr(arguments,"path")!=pending.path)return;
    const auto window=g_window.load();
    const auto focus=g_libraryFeedbackFocusEpoch;
    const auto now=GetTickCount64();
    Request request{pending.ticket,Action::PathWrite};
    if(pending.document!=g_libraryFeedbackDocument||pending.binding!=binding||!libraryFeedbackDocumentCurrent(window,binding)||
       librarySaveFeedbackParent(interactionCapability)!=pending.parent||!sendLibraryPathWriteFeedback(pending.parent,pathWriteArmTag,&request,sizeof(request))){
        pending={};return;
    }
    pending.writeReply=id;
    pending.focus=focus;
    pending.armedAt=now;
}
static void annotateLibraryPathWriteReply(json& message) {
    auto& pending=g_libraryPathWriteTicket;
    if(!pending.ticket)return;
    const auto id=message.value("id",uint64_t{0});
    if(id!=pending.pickReply&&id!=pending.writeReply)return;
    const auto result=message.find("result");
    if(!message.value("ok",false)||result==message.end()||pending.document!=g_libraryFeedbackDocument){pending={};return;}
    if(id==pending.pickReply){
        if(!pending.path.empty()||!result->contains("cancelled")||(*result)["cancelled"]!=false||
           (pending.path=jsonStringOr(*result,"path")).empty()){pending={};return;}
        (*result)["pickerFeedbackToken"]=std::to_string(id);
        return;
    }
    const auto receipt=result->find(pending.directory?"scanRootChange":"manualGameChange");
    if(receipt==result->end()||jsonStringOr(*receipt,"operation")!="add"||!jsonBoolOr(*receipt,"changed",false)){pending={};return;}
    const auto path=pending.directory?jsonStringOr(*receipt,"path"):jsonStringOr(*result,"path");
    if(path!=pending.path||pending.focus!=g_libraryFeedbackFocusEpoch){pending={};return;}
    pending.committed=true;
}
static void confirmLibraryPathWrite(uint64_t binding,const json& arguments) {
    using namespace ymcc::libraryfeedback;
    const auto& pending=g_libraryPathWriteTicket;
    if(!pending.committed||jsonStringOr(arguments,"pickerFeedbackToken")!=std::to_string(pending.pickReply))return;
    const auto saved=std::exchange(g_libraryPathWriteTicket,{});
    if(binding!=saved.binding||saved.document!=g_libraryFeedbackDocument||saved.focus!=g_libraryFeedbackFocusEpoch||
       GetTickCount64()-saved.armedAt>receiptLifetime(Action::PathWrite)||!libraryFeedbackDocumentCurrent(g_window.load(),binding)||
       librarySaveFeedbackParent(interactionCapability)!=saved.parent)return;
    Receipt receipt{saved.ticket,Result::Confirm};
    (void)sendLibraryPathWriteFeedback(saved.parent,pathWriteResultTag,&receipt,sizeof(receipt));
}

static void handleLibraryLocalFeedback(uint64_t binding,ymcc::libraryfeedback::Action action) {
    using namespace ymcc::libraryfeedback;
    const auto window=g_window.load();
    if(!libraryFeedbackDocumentCurrent(window,binding))return;
    const auto parent=librarySaveFeedbackParent(interactionCapability);
    if(!parent)return;
    Request request{0,action};
    COPYDATASTRUCT data{localActionTag,sizeof(request),&request};
    DWORD_PTR ignored=0;
    (void)SendMessageTimeoutW(parent,WM_COPYDATA,reinterpret_cast<WPARAM>(window),reinterpret_cast<LPARAM>(&data),SMTO_ABORTIFHUNG|SMTO_BLOCK,25,&ignored);
}

static void handleLibrarySaveFeedback(const json& arguments,uint64_t binding,ymcc::libraryfeedback::Action action) {
    using namespace ymcc::libraryfeedback;
    if(!arguments.is_object()||!arguments.contains("sequence")||!arguments["sequence"].is_number_unsigned()||
       !arguments.contains("committed")||!arguments["committed"].is_boolean())return;
    const auto sequence=arguments["sequence"].get<uint64_t>();
    if(!sequence)return;
    const auto window=g_window.load();
    const auto document=g_libraryFeedbackDocument;
    const auto focus=g_libraryFeedbackFocusEpoch;
    const auto now=GetTickCount64();
    const bool editorSave=action==Action::EditorSave,launchFile=action==Action::LaunchFile;
    const bool scanRootRemoval=action==Action::ScanRootRemoval;
    const bool steamCardCommit=action==Action::SteamCardCommit,manualScan=action==Action::ManualScan;
    const bool gameRemoval=action==Action::GameRemoval;
    auto& pending=gameRemoval?g_libraryGameRemovalFeedbackTicket:g_libraryPlaybackFeedbackTicket;
    const auto capabilityName=(launchFile||scanRootRemoval||steamCardCommit||manualScan||gameRemoval)?interactionCapability:editorSave?editorSaveCapability:playbackCapability;
    const bool current=libraryFeedbackDocumentCurrent(window,binding);
    if(!arguments["committed"].get<bool>()){
        pending={};
        if(!current)return;
        const auto parent=librarySaveFeedbackParent(capabilityName);
        if(!parent)return;
        Request request{0,action};
        COPYDATASTRUCT data{gameRemoval?gameRemovalBeginTag:manualScan?manualScanBeginTag:steamCardCommit?steamCardCommitBeginTag:scanRootRemoval?scanRootRemovalBeginTag:launchFile?launchFileBeginTag:editorSave?editorSaveBeginTag:playbackBeginTag,sizeof(request),&request};
        DWORD_PTR ticket=0;
        if(SendMessageTimeoutW(parent,WM_COPYDATA,reinterpret_cast<WPARAM>(window),reinterpret_cast<LPARAM>(&data),
            SMTO_ABORTIFHUNG|SMTO_BLOCK,25,&ticket)&&ticket)
            pending={sequence,ticket,binding,document,focus,now,parent,action};
        return;
    }
    if(pending.sequence!=sequence||pending.action!=action||(gameRemoval&&!pending.gameRemovalCommitted))return;
    const auto saved=std::exchange(pending,{});
    if(!current||saved.binding!=binding||saved.document!=document||saved.focus!=focus||now-saved.started>receiptLifetime(action))return;
    DWORD pid=0;GetWindowThreadProcessId(saved.parent,&pid);
    if(!pid||pid!=g_launchOptions.parentPid||!GetPropW(saved.parent,capabilityName))return;
    Receipt receipt{saved.ticket,Result::Confirm};
    COPYDATASTRUCT data{gameRemoval?gameRemovalResultTag:manualScan?manualScanResultTag:steamCardCommit?steamCardCommitResultTag:scanRootRemoval?scanRootRemovalResultTag:launchFile?launchFileResultTag:editorSave?editorSaveResultTag:playbackResultTag,sizeof(receipt),&receipt};
    DWORD_PTR ignored=0;
    (void)SendMessageTimeoutW(saved.parent,WM_COPYDATA,reinterpret_cast<WPARAM>(window),reinterpret_cast<LPARAM>(&data),
        SMTO_ABORTIFHUNG|SMTO_BLOCK,25,&ignored);
}

static void bindGameRemovalFeedback(uint64_t id,uint64_t binding,json& arguments) {
    auto& pending=g_libraryGameRemovalFeedbackTicket;
    const auto sequence=arguments.find("feedbackSequence");
    if(sequence==arguments.end())return;
    if(id&&sequence->is_number_unsigned()&&*sequence==pending.sequence&&pending.ticket&&!pending.gameRemovalReply&&
       pending.binding==binding&&pending.document==g_libraryFeedbackDocument&&pending.focus==g_libraryFeedbackFocusEpoch&&
       libraryFeedbackDocumentCurrent(g_window.load(),binding))pending.gameRemovalReply=id;
    else arguments.erase(sequence);
}

static bool admitGameRemovalFeedback(const AsyncResult& result) {
    auto& pending=g_libraryGameRemovalFeedbackTicket;
    if(!result.gameRemovalReply||pending.gameRemovalReply!=result.gameRemovalReply||pending.gameRemovalCommitted||
       result.message.at("sequence")!=pending.sequence||pending.document!=g_libraryFeedbackDocument||
       pending.focus!=g_libraryFeedbackFocusEpoch||!libraryFeedbackDocumentCurrent(g_window.load(),pending.binding))return false;
    pending.gameRemovalCommitted=true;
    return true;
}

static void dispatchWorkspaceFeedback(HWND window,HWND parent,const ymcc::libraryfeedback::Request& request,
                                      const WorkspacePowerPermit& power) {
    using namespace ymcc::libraryfeedback;
    const auto actionName=name(request.action);
    const auto document=g_libraryFeedbackDocument;
    if(!g_webview||actionName.empty()||!libraryFeedbackCurrent(window))return;
    if(!document||document!=g_webviewExpectedNavigationId.load()){
        dispatchWorkspaceAction(actionName.data(),power);
        return;
    }
    const auto binding=g_webviewBindingEpoch.load(), focus=g_libraryFeedbackFocusEpoch, start=GetTickCount64();
    std::wstring script=L"(()=>{const e=new CustomEvent('workspace-action',{detail:'";
    script+=actionName;
    const auto& key=power->publicationKey();
    script+=L"'});e.ymccPower='"+std::wstring(key.begin(),key.end())+
        L"';e.ymccFeedback=0;window.dispatchEvent(e);return e.ymccFeedback;})()";
    if(!power->current())return;
    g_webview->ExecuteScript(script.c_str(),Callback<ICoreWebView2ExecuteScriptCompletedHandler>(
        [=](HRESULT status,LPCWSTR value)->HRESULT {
            if(FAILED(status)||!value||value[0]<L'1'||value[0]>L'5'||value[1]||GetTickCount64()-start>lifetimeMs||
                !power->current()||binding!=g_webviewBindingEpoch.load()||document!=g_libraryFeedbackDocument||
                document!=g_webviewExpectedNavigationId.load()||focus!=g_libraryFeedbackFocusEpoch||!libraryFeedbackCurrent(window))return S_OK;
            const auto result=static_cast<Result>(value[0]-L'0');
            if(cue(request.action,result).empty())return S_OK;
            DWORD pid=0;GetWindowThreadProcessId(parent,&pid);
            if(pid!=g_launchOptions.parentPid)return S_OK;
            Receipt receipt{request.id,result};
            COPYDATASTRUCT data{resultTag,sizeof(receipt),&receipt};
            DWORD_PTR ignored=0;
            (void)SendMessageTimeoutW(parent,WM_COPYDATA,reinterpret_cast<WPARAM>(window),
                reinterpret_cast<LPARAM>(&data),SMTO_ABORTIFHUNG|SMTO_BLOCK,25,&ignored);
            return S_OK;
        }).Get());
}

static void resetWorkspaceGamepadInput(){
    g_previousGamepadButtons=0;
    g_gamepadNavigationX=g_gamepadNavigationY=0;g_gamepadNavigationLastTick=0;
    g_gamepadShoulderPending=0;g_gamepadShoulderPendingTick=0;
    g_gamepadShoulderComboHeld=false;g_gamepadShoulderSuppressUntil=0;
    g_gamepadNeedsNeutral=true;
}
static void syncWorkspaceGamepadTimer(bool allow=true){
    const auto window=g_window.load();
    const bool active=allow&&g_launchOptions.inputOwner==L"host"&&!g_updateHealthOnly&&
        window&&IsWindow(window)&&IsWindowVisible(window)&&!IsIconic(window)&&GetForegroundWindow()==window;
    if(!active){
        // Also remove a timer left by a queued activation/resize message. A
        // background library must not wake every 70 ms just to return early.
        if(window)KillTimer(window,GAMEPAD_TIMER);
        g_gamepadTimerRunning=false;resetWorkspaceGamepadInput();return;
    }
    if(!g_gamepadTimerRunning){
        resetWorkspaceGamepadInput();
        g_gamepadTimerRunning=SetTimer(window,GAMEPAD_TIMER,70,nullptr)!=0;
    }
}
static void pollGamepad() {
    if (parentInputModeEnabled()) {
        // Parent semantic input never creates a second XInput owner, including
        // a timer message that was already posted before the ownership change.
        syncWorkspaceGamepadTimer(false);return;
    }
    if(g_launchOptions.inputOwner!=L"host"||g_updateHealthOnly||!g_window||
        !IsWindowVisible(g_window)||IsIconic(g_window)||GetForegroundWindow()!=g_window){
        syncWorkspaceGamepadTimer(false);return;
    }
    XINPUT_STATE state{};
    if(XInputGetState(0,&state)!=ERROR_SUCCESS){resetWorkspaceGamepadInput();return;}
    if(g_gamepadNeedsNeutral){
        const auto& pad=state.Gamepad;
        constexpr WORD buttons=XINPUT_GAMEPAD_DPAD_UP|XINPUT_GAMEPAD_DPAD_DOWN|XINPUT_GAMEPAD_DPAD_LEFT|XINPUT_GAMEPAD_DPAD_RIGHT|
            XINPUT_GAMEPAD_START|XINPUT_GAMEPAD_BACK|XINPUT_GAMEPAD_LEFT_THUMB|XINPUT_GAMEPAD_RIGHT_THUMB|
            XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER|XINPUT_GAMEPAD_A|XINPUT_GAMEPAD_B|XINPUT_GAMEPAD_X|XINPUT_GAMEPAD_Y;
        // Ignore reserved bits that the library never handles as actions.
        const bool neutral=(pad.wButtons&buttons)==0&&
            std::abs(static_cast<int>(pad.sThumbLX))<kGamepadThumbThreshold&&std::abs(static_cast<int>(pad.sThumbLY))<kGamepadThumbThreshold&&
            std::abs(static_cast<int>(pad.sThumbRX))<kGamepadThumbThreshold&&std::abs(static_cast<int>(pad.sThumbRY))<kGamepadThumbThreshold&&
            pad.bLeftTrigger<XINPUT_GAMEPAD_TRIGGER_THRESHOLD&&pad.bRightTrigger<XINPUT_GAMEPAD_TRIGGER_THRESHOLD;
        if(neutral)g_gamepadNeedsNeutral=false;
        return;
    }
    const ULONGLONG now = GetTickCount64();
    const WORD pressed = static_cast<WORD>(state.Gamepad.wButtons & ~g_previousGamepadButtons);
    g_previousGamepadButtons = state.Gamepad.wButtons;
    // Match the main program's one-action-per-tick semantic ownership: a
    // directional press/repeat wins over face buttons, and a diagonal move
    // emits horizontal first. The child itself still consumes only one
    // semantic action per timer tick, so no double navigation can leak.
    const bool up = (state.Gamepad.wButtons & XINPUT_GAMEPAD_DPAD_UP) != 0 ||
        state.Gamepad.sThumbLY >= kGamepadThumbThreshold;
    const bool down = (state.Gamepad.wButtons & XINPUT_GAMEPAD_DPAD_DOWN) != 0 ||
        state.Gamepad.sThumbLY <= -kGamepadThumbThreshold;
    const bool left = (state.Gamepad.wButtons & XINPUT_GAMEPAD_DPAD_LEFT) != 0 ||
        state.Gamepad.sThumbLX <= -kGamepadThumbThreshold;
    const bool right = (state.Gamepad.wButtons & XINPUT_GAMEPAD_DPAD_RIGHT) != 0 ||
        state.Gamepad.sThumbLX >= kGamepadThumbThreshold;
    const int navX = right ? 1 : left ? -1 : 0;
    const int navY = down ? 1 : up ? -1 : 0;
    if (navX == 0 && navY == 0) {
        g_gamepadNavigationX = g_gamepadNavigationY = 0;
    } else if (navX != g_gamepadNavigationX || navY != g_gamepadNavigationY ||
               now - g_gamepadNavigationLastTick >= kGamepadNavigationRepeatMs) {
        if (navX != 0) dispatchWorkspaceAction(navX > 0 ? L"navigate-right" : L"navigate-left");
        else dispatchWorkspaceAction(navY > 0 ? L"navigate-down" : L"navigate-up");
        g_gamepadNavigationX = navX;
        g_gamepadNavigationY = navY;
        g_gamepadNavigationLastTick = now;
        return;
    }

    // LB+RB is reserved as a main-program summon-style combination. In the
    // standalone child it has no action, but it must not become two page
    // changes. A single shoulder is decided after the same 50 ms window as
    // the parent engine, then has a short post-combination lockout.
    const bool lb = (state.Gamepad.wButtons & XINPUT_GAMEPAD_LEFT_SHOULDER) != 0;
    const bool rb = (state.Gamepad.wButtons & XINPUT_GAMEPAD_RIGHT_SHOULDER) != 0;
    if (lb && rb) {
        g_gamepadShoulderPending = 0;
        g_gamepadShoulderComboHeld = true;
    } else if (g_gamepadShoulderComboHeld) {
        if (!lb && !rb) {
            g_gamepadShoulderComboHeld = false;
            g_gamepadShoulderSuppressUntil = now + 450ULL;
        }
        g_gamepadShoulderPending = 0;
    } else if (now < g_gamepadShoulderSuppressUntil) {
        g_gamepadShoulderPending = 0;
    } else {
        if (g_gamepadShoulderPending != 0 &&
            now - g_gamepadShoulderPendingTick >= kGamepadShoulderDecisionMs) {
            dispatchWorkspaceAction(g_gamepadShoulderPending == XINPUT_GAMEPAD_LEFT_SHOULDER
                ? L"tab-previous" : L"tab-next");
            g_gamepadShoulderPending = 0;
        }
        if ((pressed & XINPUT_GAMEPAD_LEFT_SHOULDER) && !rb) {
            g_gamepadShoulderPending = XINPUT_GAMEPAD_LEFT_SHOULDER;
            g_gamepadShoulderPendingTick = now;
        }
        if ((pressed & XINPUT_GAMEPAD_RIGHT_SHOULDER) && !lb) {
            g_gamepadShoulderPending = XINPUT_GAMEPAD_RIGHT_SHOULDER;
            g_gamepadShoulderPendingTick = now;
        }
    }

    if (pressed & XINPUT_GAMEPAD_A) dispatchWorkspaceAction(L"accept");
    else if (pressed & XINPUT_GAMEPAD_B) dispatchWorkspaceAction(L"back");
    // X remains the standalone card-edit shortcut for compatibility with the
    // independent product UI. Parent mode translates the main program's X/Y
    // actions into semantic accept/edit before they reach this process.
    else if (pressed & (XINPUT_GAMEPAD_X | XINPUT_GAMEPAD_Y)) dispatchWorkspaceAction(L"edit");
}

static LRESULT CALLBACK titlebarButtonProcedure(HWND window, UINT message, WPARAM wParam, LPARAM lParam) {
    const auto action = static_cast<UINT_PTR>(GetWindowLongPtrW(window, GWLP_USERDATA));
    switch (message) {
        case WM_ERASEBKGND:
            return 1;
        case WM_PAINT: {
            PAINTSTRUCT paint{};
            HDC dc = BeginPaint(window, &paint);
            RECT bounds{};
            GetClientRect(window, &bounds);
            // Match the restrained GPT-style chrome: neutral black buttons,
            // thin gray glyphs, and no permanent red close block.
            const COLORREF background = RGB(12, 12, 12);
            HBRUSH backgroundBrush = CreateSolidBrush(background);
            FillRect(dc, &bounds, backgroundBrush);
            DeleteObject(backgroundBrush);
            SetBkMode(dc, TRANSPARENT);
            SetTextColor(dc, RGB(171, 171, 171));
            HFONT previous = g_titlebarButtonFont ? static_cast<HFONT>(SelectObject(dc, g_titlebarButtonFont)) : nullptr;
            const wchar_t* label = action == TITLEBAR_ACTION_MINIMIZE ? L"−" :
                action == TITLEBAR_ACTION_MAXIMIZE ? L"□" : L"×";
            DrawTextW(dc, label, -1, &bounds, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
            if (previous) SelectObject(dc, previous);
            EndPaint(window, &paint);
            return 0;
        }
        case WM_LBUTTONUP: {
            HWND titlebar = GetParent(window);
            HWND owner = titlebar ? GetParent(titlebar) : nullptr;
            if (owner) PostMessageW(owner, WM_WORKSPACE_TITLEBAR_ACTION, action, 0);
            return 0;
        }
        case WM_SETCURSOR:
            SetCursor(LoadCursorW(nullptr, IDC_ARROW));
            return TRUE;
    }
    return DefWindowProcW(window, message, wParam, lParam);
}

static LRESULT CALLBACK titlebarProcedure(HWND window, UINT message, WPARAM wParam, LPARAM lParam) {
    switch (message) {
        case WM_ERASEBKGND:
            return 1;
        case WM_PAINT: {
            PAINTSTRUCT paint{};
            HDC dc = BeginPaint(window, &paint);
            RECT bounds{};
            GetClientRect(window, &bounds);
            HBRUSH backgroundBrush = CreateSolidBrush(RGB(12, 12, 12));
            FillRect(dc, &bounds, backgroundBrush);
            DeleteObject(backgroundBrush);
            SetBkMode(dc, TRANSPARENT);
            SetTextColor(dc, RGB(160, 160, 160));
            HFONT previous = g_titlebarFont ? static_cast<HFONT>(SelectObject(dc, g_titlebarFont)) : nullptr;
            RECT textBounds = bounds;
            textBounds.left += 18;
            textBounds.top += 4;
            textBounds.bottom = textBounds.top + 20;
            DrawTextW(dc, L"Steam自定义游戏库", -1, &textBounds, DT_LEFT | DT_SINGLELINE | DT_NOPREFIX);
            if (g_titlebarSubtitleFont) {
                SelectObject(dc, g_titlebarSubtitleFont);
                SetTextColor(dc, RGB(130, 138, 148));
                RECT subtitleBounds = bounds;
                subtitleBounds.left += 18;
                subtitleBounds.top += 24;
                subtitleBounds.bottom = subtitleBounds.top + 16;
                DrawTextW(dc, L"YeManCC附带程序", -1, &subtitleBounds, DT_LEFT | DT_SINGLELINE | DT_NOPREFIX);
            }
            if (previous) SelectObject(dc, previous);
            RECT divider = bounds;
            divider.top = divider.bottom - 1;
            HBRUSH dividerBrush = CreateSolidBrush(RGB(42, 42, 42));
            FillRect(dc, &divider, dividerBrush);
            DeleteObject(dividerBrush);
            EndPaint(window, &paint);
            return 0;
        }
        case WM_LBUTTONDOWN:
            ReleaseCapture();
            SendMessageW(GetParent(window), WM_NCLBUTTONDOWN, HTCAPTION, 0);
            return 0;
        case WM_LBUTTONDBLCLK:
            SendMessageW(GetParent(window), WM_NCLBUTTONDBLCLK, HTCAPTION, 0);
            return 0;
        case WM_SETCURSOR:
            SetCursor(LoadCursorW(nullptr, IDC_ARROW));
            return TRUE;
    }
    return DefWindowProcW(window, message, wParam, lParam);
}

static void registerTitlebarClasses(HINSTANCE instance) {
    WNDCLASSEXW titlebarClass{sizeof(titlebarClass)};
    titlebarClass.hInstance = instance;
    titlebarClass.lpfnWndProc = titlebarProcedure;
    titlebarClass.lpszClassName = L"YeManSteamLibraryTitlebar";
    titlebarClass.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    titlebarClass.style = CS_HREDRAW | CS_DBLCLKS;
    RegisterClassExW(&titlebarClass);

    WNDCLASSEXW buttonClass{sizeof(buttonClass)};
    buttonClass.hInstance = instance;
    buttonClass.lpfnWndProc = titlebarButtonProcedure;
    buttonClass.lpszClassName = L"YeManSteamLibraryTitlebarButton";
    buttonClass.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    buttonClass.style = CS_HREDRAW;
    RegisterClassExW(&buttonClass);
}

static void createTitlebar(HINSTANCE instance) {
    g_titlebarFont = CreateFontW(-14, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE,
        DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
        DEFAULT_PITCH | FF_DONTCARE, L"Microsoft YaHei UI");
    g_titlebarSubtitleFont = CreateFontW(-10, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE,
        DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
        DEFAULT_PITCH | FF_DONTCARE, L"Microsoft YaHei UI");
    g_titlebarButtonFont = CreateFontW(-16, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE,
        DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
        DEFAULT_PITCH | FF_DONTCARE, L"Segoe UI Symbol");
    g_titlebar = CreateWindowExW(0, L"YeManSteamLibraryTitlebar", nullptr,
        WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN, 0, 0, 0, kWorkspaceTitlebarHeight,
        g_window, nullptr, instance, nullptr);
    auto createButton = [&](UINT_PTR action, const wchar_t* name) {
        HWND button = CreateWindowExW(0, L"YeManSteamLibraryTitlebarButton", name,
            WS_CHILD | WS_VISIBLE | WS_TABSTOP, 0, 0, 0, kWorkspaceTitlebarHeight,
            g_titlebar, nullptr, instance, nullptr);
        SetWindowLongPtrW(button, GWLP_USERDATA, static_cast<LONG_PTR>(action));
        return button;
    };
    g_minimizeButton = createButton(TITLEBAR_ACTION_MINIMIZE, L"最小化");
    g_maximizeButton = createButton(TITLEBAR_ACTION_MAXIMIZE, L"全屏");
    g_closeButton = createButton(TITLEBAR_ACTION_CLOSE, L"关闭");
}

static void layoutTitlebar() {
    if (!g_window || !g_titlebar) return;
    RECT client{};
    GetClientRect(g_window, &client);
    const int width = client.right - client.left;
    const int buttonWidth = 46;
    MoveWindow(g_titlebar, 0, 0, width, kWorkspaceTitlebarHeight, TRUE);
    MoveWindow(g_closeButton, width - buttonWidth, 0, buttonWidth, kWorkspaceTitlebarHeight, TRUE);
    MoveWindow(g_maximizeButton, width - buttonWidth * 2, 0, buttonWidth, kWorkspaceTitlebarHeight, TRUE);
    MoveWindow(g_minimizeButton, width - buttonWidth * 3, 0, buttonWidth, kWorkspaceTitlebarHeight, TRUE);
}

static void applyWindowChrome() {
    if (!g_window) return;
    constexpr DWORD kImmersiveDarkMode = 20;
    constexpr DWORD kWindowCornerPreference = 33;
    constexpr DWORD kBorderColor = 34;
    constexpr DWORD kSystemBackdropType = 38;
    const BOOL dark = TRUE;
    const int corner = 2; // DWMWCP_ROUND
    const COLORREF border = RGB(44, 73, 91);
    const int backdrop = 2; // DWMSBT_MAINWINDOW / Mica
    DwmSetWindowAttribute(g_window, kImmersiveDarkMode, &dark, sizeof(dark));
    DwmSetWindowAttribute(g_window, kWindowCornerPreference, &corner, sizeof(corner));
    DwmSetWindowAttribute(g_window, kBorderColor, &border, sizeof(border));
    DwmSetWindowAttribute(g_window, kSystemBackdropType, &backdrop, sizeof(backdrop));
}

static void resizeWebView() {
    if (!g_window) return;
    layoutTitlebar();
    if (!g_controller) return;
    // WebView2 must see host minimization/hiding so document visibility and
    // its event-driven background gates agree with the native window.
    g_controller->put_IsVisible(IsWindowVisible(g_window) && !IsIconic(g_window));
    RECT bounds{};
    GetClientRect(g_window, &bounds);
    bounds.top = kWorkspaceTitlebarHeight;
    g_controller->put_Bounds(bounds);
}

// ================================================================
//  YeManCC-identical native startup spinner
// ================================================================

static void releaseSplashSurface() {
    if (g_splashDc) {
        if (g_splashBitmap) SelectObject(g_splashDc, g_splashBitmap);
        DeleteDC(g_splashDc);
    }
    if (g_splashBitmap) DeleteObject(g_splashBitmap);
    g_splashDc = nullptr;
    g_splashBitmap = nullptr;
    g_splashBits = nullptr;
    g_splashSurfaceW = 0;
    g_splashSurfaceH = 0;
}

static bool ensureSplashSurface(int width, int height) {
    if (g_splashDc && g_splashBitmap &&
        g_splashSurfaceW == width && g_splashSurfaceH == height) return true;
    releaseSplashSurface();

    HDC screen = GetDC(nullptr);
    if (!screen) return false;
    g_splashDc = CreateCompatibleDC(screen);
    BITMAPINFO bmi{};
    bmi.bmiHeader.biSize = sizeof(bmi.bmiHeader);
    bmi.bmiHeader.biWidth = width;
    bmi.bmiHeader.biHeight = -height;
    bmi.bmiHeader.biPlanes = 1;
    bmi.bmiHeader.biBitCount = 32;
    bmi.bmiHeader.biCompression = BI_RGB;
    g_splashBitmap = CreateDIBSection(screen, &bmi, DIB_RGB_COLORS,
                                      &g_splashBits, nullptr, 0);
    ReleaseDC(nullptr, screen);
    if (!g_splashDc || !g_splashBitmap || !g_splashBits) {
        releaseSplashSurface();
        return false;
    }
    SelectObject(g_splashDc, g_splashBitmap);
    g_splashSurfaceW = width;
    g_splashSurfaceH = height;
    return true;
}

static void renderSplash() {
    if (!g_splash || !g_splashGdiplusToken) return;
    RECT client{};
    if (!GetClientRect(g_splash, &client)) return;
    const int width = client.right - client.left;
    const int height = client.bottom - client.top;
    if (width <= 0 || height <= 0 || !ensureSplashSurface(width, height)) return;

    using namespace Gdiplus;
    const int stride = width * 4;
    Bitmap bitmap(width, height, stride, PixelFormat32bppPARGB,
                  static_cast<BYTE*>(g_splashBits));
    Graphics graphics(&bitmap);
    graphics.SetCompositingMode(CompositingModeSourceCopy);
    graphics.Clear(Color(0, 0, 0, 0));
    graphics.SetCompositingMode(CompositingModeSourceOver);
    graphics.SetSmoothingMode(SmoothingModeAntiAlias);
    graphics.SetPixelOffsetMode(PixelOffsetModeHighQuality);
    graphics.SetCompositingQuality(CompositingQualityHighQuality);

    const float scale = static_cast<float>(GetDpiForWindow(g_splash)) / 96.0f;
    const float radius = 24.0f * scale;
    const float stroke = 4.5f * scale;
    const float cx = static_cast<float>(width) * 0.5f;
    const float cy = static_cast<float>(height) * 0.5f;
    RectF ring(cx - radius, cy - radius, radius * 2.0f, radius * 2.0f);
    const float angle = static_cast<float>(g_splashAngle) - 90.0f;
    const float arcWave = static_cast<float>(0.5 + 0.5 *
        std::sin(g_splashPhase * 0.82 + 0.7));
    const float sweep = 178.0f + 108.0f * arcWave;
    const BYTE alpha = static_cast<BYTE>(218.0f + 34.0f *
        static_cast<float>(0.5 + 0.5 * std::sin(g_splashPhase * 0.82 + 2.1)));
    Pen animatedPen(Color(alpha, 246, 248, 250), stroke);
    animatedPen.SetStartCap(LineCapRound);
    animatedPen.SetEndCap(LineCapRound);
    animatedPen.SetLineJoin(LineJoinRound);
    graphics.DrawArc(&animatedPen, ring, angle, sweep);

    POINT position{};
    RECT windowRect{};
    if (!GetWindowRect(g_splash, &windowRect)) return;
    position.x = windowRect.left;
    position.y = windowRect.top;
    SIZE size{width, height};
    POINT source{0, 0};
    BLENDFUNCTION blend{AC_SRC_OVER, 0, 255, AC_SRC_ALPHA};
    HDC screen = GetDC(nullptr);
    if (screen) {
        UpdateLayeredWindow(g_splash, screen, &position, &size, g_splashDc,
                            &source, 0, &blend, ULW_ALPHA);
        ReleaseDC(nullptr, screen);
    }
}

static void closeSplash();

static LRESULT CALLBACK splashProcedure(HWND window, UINT message,
                                        WPARAM wParam, LPARAM lParam) {
    switch (message) {
    case WM_CREATE:
        g_splashAngle = 0.0;
        g_splashPhase = 0.0;
        QueryPerformanceFrequency(&g_splashQpcFrequency);
        QueryPerformanceCounter(&g_splashLastQpc);
        SetTimer(window, SPLASH_ANIMATION_TIMER_ID, SPLASH_TIMER_INTERVAL_MS, nullptr);
        SetTimer(window, SPLASH_FALLBACK_TIMER_ID, SPLASH_FALLBACK_TIMEOUT_MS, nullptr);
        return 0;
    case WM_TIMER:
        if (wParam == SPLASH_FALLBACK_TIMER_ID) {
            // The spinner is only a startup overlay. A missed WebView2
            // navigation callback must never keep the actual workspace hidden.
            if (g_window && IsWindow(g_window) && IsWindowVisible(g_window) &&
                !IsIconic(g_window) && !g_shuttingDown.load() && !g_closeAfterWrites.load()) {
                UpdateWindow(g_window);
            }
            closeSplash();
            return 0;
        }
        if (wParam == SPLASH_ANIMATION_TIMER_ID) {
            LARGE_INTEGER now{};
            QueryPerformanceCounter(&now);
            double elapsedSeconds = SPLASH_TIMER_INTERVAL_MS / 1000.0;
            if (g_splashLastQpc.QuadPart > 0 && g_splashQpcFrequency.QuadPart > 0 &&
                now.QuadPart >= g_splashLastQpc.QuadPart) {
                elapsedSeconds = static_cast<double>(now.QuadPart - g_splashLastQpc.QuadPart) /
                    static_cast<double>(g_splashQpcFrequency.QuadPart);
            }
            elapsedSeconds = (std::max)(0.001, (std::min)(elapsedSeconds, 0.1));
            g_splashLastQpc = now;
            g_splashPhase += elapsedSeconds * 2.0 * 3.14159265358979323846 * 0.62;
            const double speedFactor = 0.58 + 0.82 *
                (0.5 + 0.5 * std::sin(g_splashPhase));
            g_splashAngle = std::fmod(
                g_splashAngle + SPLASH_ROTATION_DEGREES_PER_SECOND * speedFactor * elapsedSeconds,
                360.0);
            renderSplash();
            return 0;
        }
        break;
    case WM_ERASEBKGND:
        return 1;
    case WM_PAINT:
        ValidateRect(window, nullptr);
        return 0;
    case WM_NCHITTEST:
        return HTTRANSPARENT;
    case WM_DESTROY:
        KillTimer(window, SPLASH_ANIMATION_TIMER_ID);
        KillTimer(window, SPLASH_FALLBACK_TIMER_ID);
        return 0;
    }
    return DefWindowProcW(window, message, wParam, lParam);
}

static void showSplash(HINSTANCE instance) {
    if (g_splash) return;
    WNDCLASSEXW splashClass{sizeof(splashClass)};
    splashClass.lpfnWndProc = splashProcedure;
    splashClass.hInstance = instance;
    splashClass.lpszClassName = L"YeManSteamLibrarySplash";
    splashClass.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    RegisterClassExW(&splashClass);

    HMONITOR monitor = MonitorFromPoint({0, 0}, MONITOR_DEFAULTTONEAREST);
    MONITORINFO monitorInfo{sizeof(monitorInfo)};
    GetMonitorInfoW(monitor, &monitorInfo);
    const UINT dpi = GetDpiForSystem();
    const int width = MulDiv(120, static_cast<int>(dpi), 96);
    const int height = MulDiv(120, static_cast<int>(dpi), 96);
    const int x = monitorInfo.rcWork.left +
        (monitorInfo.rcWork.right - monitorInfo.rcWork.left - width) / 2;
    const int y = monitorInfo.rcWork.top +
        (monitorInfo.rcWork.bottom - monitorInfo.rcWork.top - height) / 2;

    g_splash = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED,
        splashClass.lpszClassName, L"", WS_POPUP, x, y, width, height,
        nullptr, nullptr, instance, nullptr);
    if (!g_splash) return;
    ShowWindow(g_splash, SW_SHOWNOACTIVATE);
    renderSplash();
}

static void closeSplash() {
    if (g_splash) {
        KillTimer(g_splash, SPLASH_ANIMATION_TIMER_ID);
        KillTimer(g_splash, SPLASH_FALLBACK_TIMER_ID);
        DestroyWindow(g_splash);
        g_splash = nullptr;
    }
    releaseSplashSurface();
}

static void shutdownSplashGraphics() {
    closeSplash();
    if (g_splashGdiplusToken) {
        Gdiplus::GdiplusShutdown(g_splashGdiplusToken);
        g_splashGdiplusToken = 0;
    }
}

static bool updateHealthHandshakeRequested() {
    return !g_launchOptions.updateHealthHandshakePath.empty() &&
        !g_launchOptions.updateHealthHandshakeToken.empty();
}

static bool probeUpdateHealthDataRoot(const fs::path& root) {
    if (!hostRootPathInspectable(root)) return false;
    GUID id{}; wchar_t token[40]{};
    if (FAILED(CoCreateGuid(&id)) || !StringFromGUID2(id,token,40)) return false;
    const auto probe = custom_steam_library::ioPath(root / (std::wstring(L".ymcc-health-") + token));
    const auto file = CreateFileW(probe.c_str(), GENERIC_WRITE | DELETE, 0, nullptr, CREATE_NEW,
        FILE_ATTRIBUTE_TEMPORARY | FILE_FLAG_DELETE_ON_CLOSE | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    const char check = '1'; DWORD written = 0;
    const bool ok = WriteFile(file, &check, sizeof(check), &written, nullptr) && written == sizeof(check);
    CloseHandle(file);
    return ok;
}

struct ScopedUpdateHealthProfile {
    fs::path path; // Set only after this process creates a fresh directory.
    ~ScopedUpdateHealthProfile() {
        try {
            if (!path.empty() && hostRootPathInspectable(path)) {
                std::error_code ignored;
                fs::remove_all(path,ignored);
            }
        } catch (...) { } // Browser shutdown can leave a short-lived file lock.
    }
};

static bool writeUpdateHealthMarker(const char* phase, const std::string& failure = {}) noexcept {
    if(std::string_view(phase)=="ready"&&!g_updateHealthDataRootWritable)return false;
    if (!updateHealthHandshakeRequested()) return false;
    try {
        const auto path = fs::absolute(fs::path(g_launchOptions.updateHealthHandshakePath));
        const auto parent = path.parent_path();
        if(!hostRootPathInspectable(path)||hostRootOwnsPath(path))return false;
        if (parent.empty()) return false;
        std::error_code error;
        fs::create_directories(parent, error);
        if (error) return false;

        const auto manifest = readJson(g_labRoot / L"package-manifest.json", json::object());
        json marker = {
            {"schemaVersion", 1},
            {"phase", phase},
            {"packageId", jsonStringOr(manifest, "packageId")},
            {"packageType", jsonStringOr(manifest, "packageType")},
            {"packageVersion", jsonStringOr(manifest, "packageVersion")},
            {"expectedPackageVersion", toUtf8(g_launchOptions.updateHealthPackageVersion)},
            {"token", toUtf8(g_launchOptions.updateHealthHandshakeToken)},
            {"pid", GetCurrentProcessId()},
            {"inputOwner", toUtf8(g_launchOptions.inputOwner)},
            {"parentPid", g_launchOptions.parentPid},
            {"healthOnly", g_launchOptions.updateHealthOnly},
            {"protocol", 1},
            {"window", g_window != nullptr && IsWindow(g_window)},
            {"worker", fs::is_regular_file(g_worker)},
            {"workspaceUi", fs::is_directory(custom_steam_library::workspaceUiPath(g_labRoot))},
            {"webview2", g_controller && g_webview},
            {"dataRootWritable", g_updateHealthDataRootWritable},
            {"dataRootKind", g_updateHealthLegacyWritableRoot.empty() ? "isolated" : "legacy-write-probe"},
            {"dataRoot", toUtf8((g_updateHealthLegacyWritableRoot.empty() ? g_dataRoot : g_updateHealthLegacyWritableRoot).wstring())}
        };
        if (!failure.empty()) marker["error"] = failure;

        const auto temporary = parent /
            (path.filename().wstring() + L".tmp-" + std::to_wstring(GetCurrentProcessId()));
        {
            std::ofstream output(custom_steam_library::ioPath(temporary), std::ios::binary | std::ios::trunc);
            if (!output) return false;
            output << marker.dump(-1, ' ', true) << '\n'; // WinPS 5.1 legacy readers default to ANSI.
            output.flush();
            if (!output.good()) return false;
        }
        if (!MoveFileExW(temporary.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
            DeleteFileW(temporary.c_str());
            return false;
        }
        return true;
    } catch (...) {
        return false;
    }
}

static void reportUpdateHealthFailure(const wchar_t* message, const char* kind = "update-health-failed");
static void initializeWebView(WorkspacePowerPermit startup = {});
static void navigateWorkspaceDocument();
static bool workspaceStartupCurrent(const WorkspacePowerPermit& startup) noexcept;
static HRESULT retireWorkspaceStartup(const char* reason = "workspace-launch-power-superseded");
static WorkspacePowerPermit g_pendingWorkspaceStartup;
static WorkspacePowerPermit g_workspaceFocusRetry;
static HWND g_workspaceLaunchForeground = nullptr;
static bool workspaceLaunchStillSelected() {
    // Continuous controller input updates GetLastInputInfo even while the
    // initiating surface remains foreground. Gate on the actual window.
    return parentInputModeEnabled() && g_workspaceLaunchForeground &&
        g_workspaceLaunchForeground != g_window.load() && GetForegroundWindow()==g_workspaceLaunchForeground;
}
static ULONGLONG g_workspaceStartupDeadline = 0;
static bool g_workspaceStartupRetiring = false;
static void recoverWorkspaceWebView(COREWEBVIEW2_PROCESS_FAILED_KIND kind, int exitCode);

static void setHostExitReason(std::string_view kind, std::string_view detail = {}) noexcept {
    try {
        std::lock_guard<std::mutex> lock(g_hostExitReasonMutex);
        if (g_hostExitKind != "wm-close") return;
        g_hostExitKind.assign(kind.data(), kind.size());
        g_hostExitDetail.assign(detail.data(), detail.size());
    } catch (...) {
    }
}

struct WorkspaceWebViewFailure {
    COREWEBVIEW2_PROCESS_FAILED_KIND kind = COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;
    int exitCode = 0;
    uint64_t binding = 0;
};

static bool isWorkspaceUiSource(const std::wstring& source) {
    if (source.empty()) return false;
    if (_wcsicmp(source.c_str(), L"about:blank") == 0) return false;
    auto startsWith = [&](const wchar_t* prefix) {
        const size_t length = wcslen(prefix);
        return source.size() >= length && _wcsnicmp(source.c_str(), prefix, length) == 0;
    };
    return startsWith(L"https://steam-library.localhost/") ||
        startsWith(L"https://steam-library.local/");
}

// Message ownership follows the document that actually sent it, not just
// the controller binding. A mapped media/data page is never a command UI.
static bool isWorkspaceWebMessageSource(ICoreWebView2WebMessageReceivedEventArgs* arguments) {
    if(!arguments)return false;
    LPWSTR raw=nullptr;const auto result=arguments->get_Source(&raw);
    const bool allowed=SUCCEEDED(result)&&raw&&isWorkspaceUiSource(raw);
    if(raw)CoTaskMemFree(raw);
    return allowed;
}

static void navigateWorkspaceDocument() {
    if (!g_webview || g_shuttingDown.load()) return;
    g_webview->Navigate(g_launchOptions.japaneseUi ? L"https://steam-library.localhost/index.html?lang=ja" :
        g_launchOptions.englishUi ? L"https://steam-library.localhost/index.html?lang=en" : kWorkspaceUiUrl);
}

static void finishWorkspaceNavigationPresentation() {
    const auto window = g_window.load();
    const bool current = window && IsWindow(window) && !g_shuttingDown.load() && !g_closeAfterWrites.load();
    if (g_splash) {
        if (current && IsWindowVisible(window) && !IsIconic(window)) UpdateWindow(window);
        closeSplash();
    }
    // Completion may arrive after the user minimizes, switches apps or closes.
    // The host was already presented at launch; only repair current UI focus.
    if (!g_updateHealthOnly && current && IsWindowVisible(window) && !IsIconic(window) &&
        GetForegroundWindow() == window) focusWorkspaceWindow();
}

static void handleWorkspaceNavigationCompleted(
    ICoreWebView2* sender, ICoreWebView2NavigationCompletedEventArgs* arguments) {
    if (!arguments) return;
    UINT64 navigationId = 0;
    arguments->get_NavigationId(&navigationId);
    const UINT64 expected = g_webviewExpectedNavigationId.load();
    if (navigationId == 0 || navigationId != expected) return;

    BOOL success = FALSE;
    COREWEBVIEW2_WEB_ERROR_STATUS status = COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN;
    arguments->get_IsSuccess(&success);
    arguments->get_WebErrorStatus(&status);

    LPWSTR sourceRaw = nullptr;
    std::wstring source;
    if (sender && SUCCEEDED(sender->get_Source(&sourceRaw)) && sourceRaw) {
        source = sourceRaw;
        CoTaskMemFree(sourceRaw);
    }
    if (!isWorkspaceUiSource(source)) return;
    const auto startup = g_pendingWorkspaceStartup;
    if (!workspaceStartupCurrent(startup)) { retireWorkspaceStartup(); return; }

    if (!success) {
        if (status == COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED) return;
        if (g_webviewMainDocumentReady.load()) return;
        const int retries = g_webviewNavigationRetries.fetch_add(1) + 1;
        if (retries <= kWebViewMaxNavigationRetries) {
            navigateWorkspaceDocument();
            return;
        }
        setHostExitReason("navigation-failed",
            std::string("webErrorStatus=") + std::to_string(static_cast<int>(status)));
        reportUpdateHealthFailure(L"Custom Steam Library workspace-ui 导航失败。", "navigation-failed");
        return;
    }

    if (startup) {
        if (!workspaceStartupCurrent(startup)) { retireWorkspaceStartup(); return; }
        ShowWindow(g_window, SW_MAXIMIZE);
        UpdateWindow(g_window);
        if (!workspaceStartupCurrent(startup)) { retireWorkspaceStartup(); return; }
        focusWorkspaceWindow();
        // The initiating surface can be Steam even for a parent-owned launch.
        if (workspaceLaunchStillSelected() && SetTimer(g_window, WORKSPACE_FOCUS_TIMER, 160, nullptr))
            g_workspaceFocusRetry = startup;
        KillTimer(g_window, WORKSPACE_STARTUP_TIMER);
        RemovePropW(g_window, kStartupPendingProperty);
        DWORD foregroundPid=0;
        if (workspaceLaunchStillSelected() && GetWindowThreadProcessId(g_workspaceLaunchForeground,&foregroundPid) &&
            foregroundPid==g_launchOptions.parentPid && workspaceStartupCurrent(startup))
            PostMessageW(g_workspaceLaunchForeground, WM_LIBRARY_FOCUS_READY, GetCurrentProcessId(), 0);
        g_pendingWorkspaceStartup.reset();
    }
    g_webviewMainDocumentReady = true;
    g_libraryFeedbackDocument = navigationId;
    g_libraryPlaybackFeedbackTicket = {};
    g_libraryPathWriteTicket = {};
    g_libraryLaunchPickerTicket = {};
    g_libraryGameRemovalFeedbackTicket = {};
    if(librarySaveFeedbackParent(ymcc::libraryfeedback::playbackCapability))postWebMessageNoThrow({{"kind","event"},{"event","library-playback-feedback"}});
    if(librarySaveFeedbackParent(ymcc::libraryfeedback::editorSaveCapability))postWebMessageNoThrow({{"kind","event"},{"event","library-editor-save-feedback"}});
    if(librarySaveFeedbackParent(ymcc::libraryfeedback::interactionCapability))postWebMessageNoThrow({{"kind","event"},{"event","library-interaction-feedback"}});
    g_webviewNavigationRetries = 0;
    if (const int recovered = g_webviewProcessRecoveries.exchange(0); recovered > 0) {
        writeHostWarningRecord("webview-recovery-navigation-ready", 0,
            "attempts=" + std::to_string(recovered) + " binding=" + std::to_string(g_webviewBindingEpoch.load()) +
            " navigationId=" + std::to_string(navigationId));
    }
    finishWorkspaceNavigationPresentation();
    if (g_updateHealthOnly) {
        if (writeUpdateHealthMarker("ready")) {
            setHostExitReason("update-health-ready-exit");
            SetTimer(g_window, UPDATE_HEALTH_EXIT_TIMER, 5000, nullptr);
        }
    }
}

static bool bindWorkspaceWebView(ICoreWebView2Controller* controller) {
    if (!controller) return false;
    g_controller = controller;
    g_webview.Reset();
    controller->get_CoreWebView2(&g_webview);
    if (!g_webview) return false;
    const auto binding=++g_webviewBindingEpoch;
    if (auto check = Microsoft::WRL::Make<SteamPreflightDeliveryCheck>(binding)) {
        VARIANT hostObject{};
        hostObject.vt = VT_DISPATCH;
        hostObject.pdispVal = check.Get();
        g_webview->AddHostObjectToScript(L"steamPreflightDelivery", &hostObject);
    }
    if (parentInputModeEnabled()) {
        g_webview->AddScriptToExecuteOnDocumentCreated(
            L"window.__customSteamLibraryParentMode=true;", nullptr);
    }
    resizeWebView();
    ComPtr<ICoreWebView2Settings> settings;
    g_webview->get_Settings(&settings);
    if (settings) {
        settings->put_IsScriptEnabled(TRUE);
        settings->put_AreDefaultContextMenusEnabled(FALSE);
        settings->put_AreDevToolsEnabled(FALSE);
        settings->put_IsZoomControlEnabled(FALSE);
        ComPtr<ICoreWebView2Settings5> settings5;
        if (SUCCEEDED(settings.As(&settings5))) settings5->put_IsPinchZoomEnabled(FALSE);
    }
    // Clear any persisted browser zoom; ordinary wheel input keeps native scroll.
    controller->put_ZoomFactor(1.0);

    ComPtr<ICoreWebView2_3> webview3;
    if (FAILED(g_webview.As(&webview3)) || !webview3) return false;
    const auto uiPath = custom_steam_library::workspaceUiPath(g_labRoot);
    webview3->SetVirtualHostNameToFolderMapping(
        kWorkspaceUiHost, uiPath.c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS);
    webview3->SetVirtualHostNameToFolderMapping(
        kWorkspaceUiHostLegacy, uiPath.c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS);
    webview3->SetVirtualHostNameToFolderMapping(
        kWorkspaceDataHost, g_dataRoot.c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS);
    webview3->SetVirtualHostNameToFolderMapping(
        kWorkspaceDataHostLegacy, g_dataRoot.c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS);

    EventRegistrationToken messageToken{};
    g_webview->add_WebMessageReceived(
        Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [binding](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                if(binding!=g_webviewBindingEpoch.load()||!isWorkspaceWebMessageSource(args))return S_OK;
                if (!workspaceStartupCurrent(g_pendingWorkspaceStartup)) return retireWorkspaceStartup();
                LPWSTR raw = nullptr;
                if (FAILED(args->get_WebMessageAsJson(&raw)) || !raw) return S_OK;
                const std::wstring text(raw);
                CoTaskMemFree(raw);
                if (!workspaceStartupCurrent(g_pendingWorkspaceStartup)) return retireWorkspaceStartup();
                uint64_t id=0;
                try {
                    const auto request = json::parse(toUtf8(text));
                    const auto command = request.value("command", std::string{});
                    auto arguments = request.value("arguments", json::object());
                    const auto browserId=request.value("id",uint64_t{0});
                    WorkspacePowerPermit actionPower;
                    const auto stamp=request.find("actionPower");
                    if(stamp!=request.end()||workspacePowerPicker(command)){
                        actionPower=workspaceActionPermit();
                        if(!actionPower||!actionPower->current()||
                           (stamp!=request.end()&&(!stamp->is_string()||*stamp!=actionPower->publicationKey()))){
                            if(browserId){
                                id=registerWorkspaceReply(browserId);
                                postWebMessageNoThrow({{"kind","response"},{"id",id},{"ok",false},{"error","media-power-superseded"}});
                            }
                            return S_OK;
                        }
                    }
                    if(!browserId&&command=="libraryManagementFeedback"){
                        handleLibraryLocalFeedback(binding,ymcc::libraryfeedback::Action::ManagementPage);
                        return S_OK;
                    }
                    if(!browserId&&command=="librarySelectionFeedback"){
                        handleLibraryLocalFeedback(binding,ymcc::libraryfeedback::Action::CardSelection);
                        return S_OK;
                    }
                    if(!browserId&&command=="libraryManualScanFeedback"){
                        handleLibrarySaveFeedback(arguments,binding,ymcc::libraryfeedback::Action::ManualScan);
                        return S_OK;
                    }
                    if(!browserId&&command=="libraryPathWriteFeedback"){
                        confirmLibraryPathWrite(binding,arguments);
                        return S_OK;
                    }
                    if(!browserId&&command=="libraryLaunchPickerFeedback"){
                        confirmLibraryLaunchPicker(binding,arguments);
                        return S_OK;
                    }
                    if(!browserId&&command=="libraryGameRemovalFeedback"){
                        handleLibrarySaveFeedback(arguments,binding,ymcc::libraryfeedback::Action::GameRemoval);
                        return S_OK;
                    }
                    if(!browserId&&(command=="libraryPlaybackFeedback"||command=="libraryEditorSaveFeedback"||command=="libraryLaunchFileFeedback"||command=="libraryScanRootRemovalFeedback"||command=="librarySteamCardCommitFeedback")){
                        using ymcc::libraryfeedback::Action;
                        handleLibrarySaveFeedback(arguments,binding,command=="librarySteamCardCommitFeedback"?Action::SteamCardCommit:command=="libraryScanRootRemovalFeedback"?Action::ScanRootRemoval:command=="libraryLaunchFileFeedback"?Action::LaunchFile:
                            command=="libraryEditorSaveFeedback"?Action::EditorSave:Action::Playback);
                        return S_OK;
                    }
                    id=registerWorkspaceReply(browserId);
                    if(command=="pickDirectory"||command=="pickExecutable")
                        beginLibraryPathWritePicker(id,binding,command=="pickDirectory",jsonBoolOr(arguments,"keyFeedback",false));
                    if(command=="pickLaunchFile")beginLibraryLaunchPicker(id,binding,jsonBoolOr(arguments,"keyFeedback",false));
                    if(command=="addRoot"||command=="addGame")armLibraryPathWrite(id,binding,command=="addRoot",arguments);
                    if(command=="removeGame"||command=="deleteFromSteam")bindGameRemovalFeedback(id,binding,arguments);
                    beginCommand(id, command, std::move(arguments), std::move(actionPower));
                } catch (const std::exception& error) {
                    if(id)postWebMessageNoThrow({{"kind","response"},{"id",id},{"ok",false},{"error",error.what()}});
                    else postWebMessageNoThrow({{"kind", "event"}, {"event", "host-error"}, {"error", error.what()}});
                }
                return S_OK;
            }).Get(), &messageToken);

    EventRegistrationToken startingToken{};
    g_webview->add_NavigationStarting(
        Callback<ICoreWebView2NavigationStartingEventHandler>(
            [binding](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                if (!args||binding!=g_webviewBindingEpoch.load()) return S_OK;
                LPWSTR uriRaw = nullptr;
                UINT64 navigationId = 0;
                args->get_Uri(&uriRaw);
                args->get_NavigationId(&navigationId);
                const std::wstring uri = uriRaw ? uriRaw : L"";
                if (uriRaw) CoTaskMemFree(uriRaw);
                if (!isWorkspaceUiSource(uri)) { args->put_Cancel(TRUE); return S_OK; }
                g_libraryFeedbackDocument=0;
                advanceLibraryFeedbackFocus(g_window.load());
                retireWorkspaceRefreshProtocol();
                g_webviewExpectedNavigationId = navigationId;
                return S_OK;
            }).Get(), &startingToken);

    EventRegistrationToken completedToken{};
    g_webview->add_NavigationCompleted(
        Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [binding](ICoreWebView2* sender, ICoreWebView2NavigationCompletedEventArgs* arguments) -> HRESULT {
                if(binding!=g_webviewBindingEpoch.load())return S_OK;
                handleWorkspaceNavigationCompleted(sender, arguments);
                return S_OK;
            }).Get(), &completedToken);

    g_webview->add_ProcessFailed(
        Callback<ICoreWebView2ProcessFailedEventHandler>(
            [binding](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
                if (!args || g_shuttingDown.load()||binding!=g_webviewBindingEpoch.load()) return S_OK;
                auto* failure = new (std::nothrow) WorkspaceWebViewFailure();
                if (!failure) return S_OK;
                failure->binding=binding;
                args->get_ProcessFailedKind(&failure->kind);
                ComPtr<ICoreWebView2ProcessFailedEventArgs2> args2;
                if (SUCCEEDED(args->QueryInterface(IID_PPV_ARGS(&args2))) && args2) {
                    args2->get_ExitCode(&failure->exitCode);
                }
                if (!g_window || !PostMessageW(g_window, WM_WEBVIEW_PROCESS_FAILED, 0,
                        reinterpret_cast<LPARAM>(failure))) {
                    delete failure;
                }
                return S_OK;
            }).Get(), nullptr);
    return true;
}

static bool workspaceStartupCurrent(const WorkspacePowerPermit& startup) noexcept {
    return !startup || (!g_workspaceStartupRetiring && !g_shuttingDown.load() && g_window &&
        GetTickCount64() < g_workspaceStartupDeadline && startup->current());
}

static HRESULT retireWorkspaceStartup(const char* reason) {
    if (g_workspaceStartupRetiring) return S_OK;
    g_workspaceStartupRetiring = true;
    g_webviewInitializeBusy = false;
    setHostExitReason(reason);
    if (g_window) PostMessageW(g_window, WM_CLOSE, 0, 0);
    return S_OK;
}

static HRESULT onWorkspaceControllerCreated(HRESULT controllerResult, ICoreWebView2Controller* controller,
                                             const WorkspacePowerPermit& startup) {
    if (!workspaceStartupCurrent(startup)) {
        if (controller) controller->Close();
        return retireWorkspaceStartup();
    }
    if (FAILED(controllerResult) || !controller) {
        g_webviewInitializeBusy = false;
        reportUpdateHealthFailure(L"WebView2 窗口初始化失败，无法打开 Custom Steam Library。", "webview-controller-failed");
        return controllerResult;
    }
    const bool bound = bindWorkspaceWebView(controller);
    if (!workspaceStartupCurrent(startup)) return retireWorkspaceStartup();
    if (!bound) {
        g_webviewInitializeBusy = false;
        reportUpdateHealthFailure(L"WebView2 窗口初始化失败，无法打开 Custom Steam Library。", "webview-controller-failed");
        return E_FAIL;
    }
    g_webviewInitializeBusy = false;
    navigateWorkspaceDocument();
    if (!workspaceStartupCurrent(startup)) return retireWorkspaceStartup();
    return S_OK;
}

static bool workspaceWebViewFailureNeedsRecovery(COREWEBVIEW2_PROCESS_FAILED_KIND kind) {
    // WebView2 recovers GPU/utility/frame subprocesses itself. Reloading the
    // whole editor for them loses draft state and can exhaust the retry limit.
    return kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED ||
        kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED ||
        kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE;
}

static void recoverWorkspaceWebView(COREWEBVIEW2_PROCESS_FAILED_KIND kind, int exitCode) {
    if (g_shuttingDown.load() || !g_window || !IsWindow(g_window)) return;
    const auto startup = g_pendingWorkspaceStartup;
    if (!workspaceStartupCurrent(startup)) { retireWorkspaceStartup(); return; }
    const auto detail = std::string("kind=") + std::to_string(static_cast<int>(kind)) + " exitCode=" + std::to_string(exitCode);
    if (!workspaceWebViewFailureNeedsRecovery(kind)) {
        writeHostWarningRecord("webview-resource-process-warning", static_cast<DWORD>(exitCode), detail);
        return;
    }
    const int attempt = g_webviewProcessRecoveries.fetch_add(1) + 1;
    writeHostWarningRecord("webview-main-process-recovery", static_cast<DWORD>(exitCode), detail +
        " attempt=" + std::to_string(attempt) + " binding=" + std::to_string(g_webviewBindingEpoch.load()));
    if (attempt > kWebViewMaxProcessRecoveries) {
        setHostExitReason("webview-process-failed",
            std::string("kind=") + std::to_string(static_cast<int>(kind)) +
            " exitCode=" + std::to_string(exitCode) + " attempts=" + std::to_string(attempt));
        reportUpdateHealthFailure(L"WebView2 进程反复失败，无法打开 Custom Steam Library。", "webview-process-failed");
        return;
    }
    g_webviewMainDocumentReady = false;
    retireWorkspaceRefreshProtocol();
    g_webviewExpectedNavigationId = 0;
    g_webviewNavigationRetries = 0;
    if (kind != COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED && g_webview) {
        if (SUCCEEDED(g_webview->Reload())) return;
    }
    // Retire callbacks before Close and the asynchronous controller creation.
    ++g_webviewBindingEpoch;
    if (g_controller) g_controller->Close();
    g_controller.Reset();
    g_webview.Reset();
    if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED) g_webviewEnvironment.Reset();
    g_webviewInitializeBusy = false;
    initializeWebView(startup);
}

static void reportUpdateHealthFailure(const wchar_t* message, const char* kind) {
    const auto failure = toUtf8(message ? std::wstring(message) : std::wstring(L"startup failed"));
    setHostExitReason(kind && *kind ? kind : "update-health-failed", failure);
    writeUpdateHealthMarker("failed", failure);
    if (!g_launchOptions.updateHealthOnly) {
        MessageBoxW(g_window, message, L"Steam自定义游戏库", MB_ICONERROR | MB_OK);
    }
    if (g_window && IsWindow(g_window)) PostMessageW(g_window, WM_CLOSE, 0, 0);
}

static void initializeWebView(WorkspacePowerPermit startup) {
    if (!workspaceStartupCurrent(startup)) { retireWorkspaceStartup(); return; }
    const auto userData = hostBrowserDataRoot(g_dataRoot);
    std::error_code error;
    if (!fs::is_directory(custom_steam_library::workspaceUiPath(g_labRoot), error)) {
        reportUpdateHealthFailure(L"Custom Steam Library 界面文件夹缺失：workspace-ui", "workspace-ui-missing");
        return;
    }
    error.clear();
    fs::create_directories(userData, error);
    if (error) {
        reportUpdateHealthFailure(L"无法创建 WebView2 缓存目录，请检查数据目录权限。", "webview-userdata-failed");
        return;
    }
    if (g_webviewInitializeBusy.exchange(true)) return;
    if (!workspaceStartupCurrent(startup)) { retireWorkspaceStartup(); return; }

    if (g_webviewEnvironment) {
        const HRESULT controllerCreation = g_webviewEnvironment->CreateCoreWebView2Controller(
            g_window,
            Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                [startup](HRESULT controllerResult, ICoreWebView2Controller* controller) -> HRESULT {
                    return onWorkspaceControllerCreated(controllerResult, controller, startup);
                }).Get());
        if (FAILED(controllerCreation)) {
            g_webviewInitializeBusy = false;
            reportUpdateHealthFailure(L"WebView2 窗口初始化失败，无法打开 Custom Steam Library。", "webview-controller-failed");
        }
        return;
    }

    const HRESULT environmentCreation = CreateCoreWebView2EnvironmentWithOptions(
        nullptr, userData.c_str(), nullptr,
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [startup](HRESULT environmentResult, ICoreWebView2Environment* environment) -> HRESULT {
                if (!workspaceStartupCurrent(startup)) return retireWorkspaceStartup();
                if (FAILED(environmentResult) || !environment) {
                    g_webviewInitializeBusy = false;
                    reportUpdateHealthFailure(L"未检测到可用的 WebView2 Runtime，无法打开 Custom Steam Library。", "webview-runtime-missing");
                    return environmentResult;
                }
                g_webviewEnvironment = environment;
                ymcc::processEfficiency::attachWebViewEfficiency(environment);
                if (!workspaceStartupCurrent(startup)) return retireWorkspaceStartup();
                const auto submitted = environment->CreateCoreWebView2Controller(
                    g_window,
                    Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                        [startup](HRESULT controllerResult, ICoreWebView2Controller* controller) -> HRESULT {
                            return onWorkspaceControllerCreated(controllerResult, controller, startup);
                        }).Get());
                if (FAILED(submitted)) {
                    g_webviewInitializeBusy = false;
                    reportUpdateHealthFailure(L"WebView2 窗口初始化失败，无法打开 Custom Steam Library。", "webview-controller-failed");
                }
                return submitted;
            }).Get());
    if (FAILED(environmentCreation)) {
        g_webviewInitializeBusy = false;
        reportUpdateHealthFailure(L"WebView2 环境初始化失败，无法打开 Custom Steam Library。", "webview-environment-failed");
    }
}

static LRESULT CALLBACK windowProcedure(HWND window, UINT message, WPARAM wParam, LPARAM lParam) {
    switch (message) {
        case WM_WINDOWPOSCHANGING: {
            const auto result = DefWindowProcW(window, message, wParam, lParam);
            auto& position = *reinterpret_cast<WINDOWPOS*>(lParam);
            constexpr UINT noGeometryChange = SWP_NOMOVE | SWP_NOSIZE;
            if (!IsZoomed(window) || IsIconic(window) || (position.flags & SWP_HIDEWINDOW) ||
                (position.flags & noGeometryChange) == noGeometryChange) return result;

            RECT current{};
            if (!GetWindowRect(window, &current)) return result;
            const LONG x = (position.flags & SWP_NOMOVE) ? current.left : position.x;
            const LONG y = (position.flags & SWP_NOMOVE) ? current.top : position.y;
            const LONG width = (position.flags & SWP_NOSIZE) ? current.right - current.left : position.cx;
            const LONG height = (position.flags & SWP_NOSIZE) ? current.bottom - current.top : position.cy;
            const RECT proposed{x, y, x + width, y + height};
            const auto monitor = MonitorFromRect(&proposed, MONITOR_DEFAULTTONEAREST);
            MONITORINFO info{sizeof(info)};
            if (!GetMonitorInfoW(monitor, &info)) return result;

            // This captionless popup can otherwise maximize across the full monitor.
            // Apply the work area in screen coordinates after Win32 adjusts the position.
            position.x = info.rcWork.left;
            position.y = info.rcWork.top;
            position.cx = info.rcWork.right - info.rcWork.left;
            position.cy = info.rcWork.bottom - info.rcWork.top;
            position.flags &= ~noGeometryChange;
            return result;
        }
        case WM_COPYDATA: {
            // Parent identity alone does not grant input to a background or
            // retired editor. The main process may have sent just before blur.
            const auto current=[&]{return window&&window==g_window.load()&&IsWindow(window)&&
                !g_updateHealthOnly&&!g_shuttingDown.load()&&IsWindowVisible(window)&&
                !IsIconic(window)&&GetForegroundWindow()==window;};
            if (!parentInputModeEnabled()||!current()) return FALSE;
            DWORD senderPid = 0;
            GetWindowThreadProcessId(reinterpret_cast<HWND>(wParam), &senderPid);
            if (senderPid != g_launchOptions.parentPid) return FALSE;
            const auto* data = reinterpret_cast<const COPYDATASTRUCT*>(lParam);
            ymcc::libraryfeedback::SemanticRequest request;
            if(!data||data->dwData!=ymcc::libraryfeedback::semanticTag||
               data->cbData!=sizeof(request)||!data->lpData)return FALSE;
            std::memcpy(&request,data->lpData,sizeof(request));
            if(!ymcc::libraryfeedback::validSemanticRequest(request))return FALSE;
            const auto power=workspaceParentActionPermit();
            if(!power||!current()||!power->matches(request.power,request.boundary))return FALSE;
            if(request.input.id)dispatchWorkspaceFeedback(window,reinterpret_cast<HWND>(wParam),request.input,power);
            else dispatchWorkspaceAction(ymcc::libraryfeedback::name(request.input.action).data(),power);
            return TRUE;
        }
        case WM_WORKSPACE_TITLEBAR_ACTION:
            if (wParam == TITLEBAR_ACTION_MINIMIZE) ShowWindow(window, SW_MINIMIZE);
            else if (wParam == TITLEBAR_ACTION_MAXIMIZE) ShowWindow(window, IsZoomed(window) ? SW_RESTORE : SW_MAXIMIZE);
            else if (wParam == TITLEBAR_ACTION_CLOSE) PostMessageW(window, WM_CLOSE, 0, 0);
            return 0;
        case WM_ACTIVATE:
            advanceLibraryFeedbackFocus(window);
            observeLibraryLaunchPickerActivation(window,LOWORD(wParam)!=WA_INACTIVE,reinterpret_cast<HWND>(lParam));
            syncWorkspaceGamepadTimer(LOWORD(wParam)!=WA_INACTIVE);
            break;
        case WM_SETFOCUS:
            if (g_controller) PostMessageW(window, WM_WORKSPACE_WEB_FOCUS, 0, 0);
            syncWorkspaceGamepadTimer();
            break;
        case WM_WORKSPACE_WEB_FOCUS:
            if (g_controller && GetForegroundWindow()==window && GetFocus()==window &&
                !g_shuttingDown.load() && !g_closeAfterWrites.load() && !IsIconic(window))
                g_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            return 0;
        case WM_ACTIVATEAPP:
            // The file picker runs on the command worker: even an owned dialog
            // can cause this message when it activates on another thread.
            if(!wParam&&g_libraryLaunchPickerTicket.ticket&&
               (g_libraryLaunchPickerTicket.phase!=LibraryLaunchPickerTicket::Focus::InPicker||
                static_cast<DWORD>(lParam)!=g_libraryLaunchPickerTicket.dialogThread))g_libraryLaunchPickerTicket={};
            syncWorkspaceGamepadTimer(wParam!=FALSE);
            ymcc::media::downloads::notifyOwner(g_dataRoot);
            break;
        case WM_SIZE:
            if(wParam==SIZE_MINIMIZED)advanceLibraryFeedbackFocus(window);
            syncWorkspaceGamepadTimer();
            if(g_controller)g_controller->put_IsVisible(IsWindowVisible(window)&&!IsIconic(window));
            resizeWebView();
            return 0;
        case WM_SHOWWINDOW:
            if(!wParam)advanceLibraryFeedbackFocus(window);
            // Explicitly showing a hidden retained-write host resumes its session.
            if(wParam && lParam==0 && !g_shuttingDown.load()) g_closeAfterWrites=false;
            syncWorkspaceGamepadTimer(wParam!=FALSE);
            if (g_controller) g_controller->put_IsVisible(wParam && !IsIconic(window));
            break;
        case WM_TIMER:
            if (wParam == WORKSPACE_FOCUS_TIMER) {
                KillTimer(window, WORKSPACE_FOCUS_TIMER);
                const auto retry = std::move(g_workspaceFocusRetry);
                if (retry && workspaceStartupCurrent(retry) && !g_closeAfterWrites.load() &&
                    IsWindowVisible(window) && !IsIconic(window) && workspaceLaunchStillSelected()) {
                    const DWORD caller = GetCurrentThreadId();
                    const DWORD owner = GetWindowThreadProcessId(g_workspaceLaunchForeground, nullptr);
                    // One activation only. Never leave the foreground queue
                    // attached during WebView focus, timers or input dispatch.
                    const bool attached=owner && owner!=caller && !IsHungAppWindow(g_workspaceLaunchForeground) &&
                        AttachThreadInput(caller,owner,TRUE);
                    const DWORD attachError=attached?0:GetLastError();
                    if (attached) {
                        if (workspaceLaunchStillSelected()) {
                            BringWindowToTop(window);
                            SetForegroundWindow(window);
                        }
                        AttachThreadInput(caller,owner,FALSE);
                    }
                    if (GetForegroundWindow()==window && workspaceStartupCurrent(retry)) focusWorkspaceWindow();
                    else if (workspaceLaunchStillSelected() && workspaceStartupCurrent(retry))
                        appendUiError({{"type","workspace-foreground-denied"},{"attached",attached},{"attachError",attachError}});
                }
                return 0;
            }
            if (wParam == WORKSPACE_STARTUP_TIMER) {
                KillTimer(window, WORKSPACE_STARTUP_TIMER);
                if (g_pendingWorkspaceStartup) retireWorkspaceStartup("workspace-launch-timeout");
                return 0;
            }
            if (wParam == DIRECTORY_DEBOUNCE_TIMER) {
                KillTimer(window, DIRECTORY_DEBOUNCE_TIMER);
                if (!kAutomaticLibraryMaintenanceEnabled) {
                    g_directoryDirty = false;
                    return 0;
                }
                if (g_taskRunning) {
                    SetTimer(window, DIRECTORY_DEBOUNCE_TIMER, 2000, nullptr);
                } else if (g_directoryDirty.exchange(false)) {
                    beginCommand(0, "scan");
                }
                return 0;
            }
            if (wParam == GAMEPAD_TIMER) {
                pollGamepad();
                return 0;
            }
            if (wParam == UPDATE_HEALTH_EXIT_TIMER) {
                KillTimer(window, UPDATE_HEALTH_EXIT_TIMER);
                if (g_updateHealthOnly) PostMessageW(window, WM_CLOSE, 0, 0);
                return 0;
            }
            break;
        case WM_WORKSPACE_RESULT: {
            std::unique_ptr<AsyncResult> result(reinterpret_cast<AsyncResult*>(lParam));
            try {
                if (result && result->refreshWatchers) refreshDirectoryWatchers();
                if (result) {
                    if (result->gameRemovalReply) {
                        if(admitGameRemovalFeedback(*result))postWebMessageNoThrow(result->message);
                        return 0;
                    }
                    if (result->steamPreflightDeadline && GetTickCount64() >= result->steamPreflightDeadline)
                        (void)consumeWorkspaceReply(result->message.at("id").get<uint64_t>());
                    else if (result->steamReadWitness && !result->steamReadWitness->current())
                        postWebMessageNoThrow({{"kind","response"},{"id",result->message.at("id")},{"ok",false},
                            {"error","电源状态已变化，请重新检测 Steam 状态。"}});
                    else if(result->pickerPower&&!result->pickerPower->current())
                        postWebMessageNoThrow({{"kind","response"},{"id",result->message.at("id")},{"ok",false},
                            {"error","media-power-superseded"}});
                    else {
                        if (result->steamReadWitness && result->message.value("ok", false)) {
                            const auto now = GetTickCount64();
                            std::erase_if(g_steamPreflightDeliveries, [now](const auto& item) { return now >= item.second.deadline; });
                            const auto token = std::to_wstring(result->message.at("id").get<uint64_t>());
                            if (g_steamPreflightDeliveries.size() < 32) {
                                g_steamPreflightDeliveries.emplace(token, SteamPreflightDelivery{
                                    result->steamPreflightDeadline, std::move(result->steamReadWitness)});
                                result->message["steamPreflightDelivery"] = toUtf8(token);
                            }
                        }
                        if(result->pickerPower)
                            result->message.at("result")["pickerPower"]=result->pickerPower->publicationKey();
                        annotateLibraryPathWriteReply(result->message);
                        annotateLibraryLaunchPickerReply(result->message);
                        settleIdentitySearchDelivery(*result);
                        settleArtworkSearchDelivery(*result);
                        if(!result->message.is_null())postWebMessageNoThrow(result->message);
                    }
                }
            } catch (const std::exception& error) {
                postWebMessageNoThrow({{"kind", "event"}, {"event", "host-error"}, {"error", error.what()}});
            } catch (...) {
                postWebMessageNoThrow({{"kind", "event"}, {"event", "host-error"}, {"error", "宿主刷新目录监视器时发生未知异常"}});
            }
            if (g_directoryDirty.load()) {
                SetTimer(window, DIRECTORY_DEBOUNCE_TIMER, 2000, nullptr);
            }
            return 0;
        }
        case WM_WORKSPACE_DIRECTORY_DIRTY:
            if (!kAutomaticLibraryMaintenanceEnabled) return 0;
            g_directoryDirty = true;
            SetTimer(window, DIRECTORY_DEBOUNCE_TIMER, 2000, nullptr);
            postWebMessageNoThrow({{"kind", "event"}, {"event", "directory-change-detected"}});
            return 0;
        case WM_WORKSPACE_NETWORK_RESTORED: {
            if (!kAutomaticLibraryMaintenanceEnabled) return 0;
            ScrapePower power;
            {std::lock_guard lock(g_networkWakeMutex);power=std::exchange(g_networkWakeNotification,{});}
            if (!power.admitted())return 0;
            startNetworkWakeTask(0,std::move(power));
            postWebMessageNoThrow({{"kind", "event"}, {"event", "network-restored"}});
            return 0;
        }
        case WM_WEBVIEW_PROCESS_FAILED: {
            std::unique_ptr<WorkspaceWebViewFailure> failure(
                reinterpret_cast<WorkspaceWebViewFailure*>(lParam));
            if (failure&&failure->binding==g_webviewBindingEpoch.load()) recoverWorkspaceWebView(failure->kind, failure->exitCode);
            return 0;
        }
        case WM_WORKSPACE_WRITES_DRAINED:
            // A queued completion cannot close a subsequently reopened window.
            if(g_closeAfterWrites.load() && !g_acceptedWrites.load())
                return windowProcedure(window,WM_CLOSE,0,0);
            return 0;
        case WM_CLOSE:
            if(g_acceptedWrites.load()){
                g_closeAfterWrites=true;
                ShowWindow(window,SW_HIDE);
                if(g_controller)g_controller->put_IsVisible(FALSE);
                ymcc::media::downloads::notifyOwner(g_dataRoot);
                if (!g_pendingWorkspaceStartup) restoreParentWindow();
                return 0;
            }
            stopWorkspaceResultPosting(window);
            writeHostExitRecord();
            {std::lock_guard lock(g_networkWakeMutex);g_networkWakePending={};g_networkWakeNotification={};}
            requestTaskCancellation();
            if (!g_pendingWorkspaceStartup) restoreParentWindow();
            DestroyWindow(window);
            return 0;
        case WM_DESTROY:
            stopWorkspaceResultPosting(window);
            requestTaskCancellation();
            g_window = nullptr;
            closeSplash();
            closeWorkerProcessJob();
            RemovePropW(window, kInputOwnerProperty);
            RemovePropW(window, kParentPidProperty);
            RemovePropW(window, kStartupPendingProperty);
            g_pendingWorkspaceStartup.reset();
            KillTimer(window, WORKSPACE_FOCUS_TIMER);
            g_workspaceFocusRetry.reset();
            KillTimer(window, WORKSPACE_STARTUP_TIMER);
            RemovePropW(window,ymcc::libraryfeedback::capability);
            ymcc::keyfeedback::publishWindowEpoch(window,0);
            KillTimer(window, DIRECTORY_DEBOUNCE_TIMER);
            KillTimer(window, GAMEPAD_TIMER);
            g_gamepadTimerRunning=false;resetWorkspaceGamepadInput();
            KillTimer(window, UPDATE_HEALTH_EXIT_TIMER);
            stopDirectoryWatchers();
            if (g_networkNotification) {
                CancelMibChangeNotify2(g_networkNotification);
                g_networkNotification = nullptr;
            }
            if (g_controller) g_controller->Close();
            g_webview.Reset();
            g_controller.Reset();
            g_webviewEnvironment.Reset();
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcW(window, message, wParam, lParam);
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int) {
    (void)ymcc::processEfficiency::applyCurrent();
    wchar_t mediaExecutable[32768]{};
    GetModuleFileNameW(nullptr,mediaExecutable,static_cast<DWORD>(std::size(mediaExecutable)));
    const auto mediaAppRoot = custom_steam_library::applicationRootFromExecutable(fs::path(mediaExecutable));
    if (const auto result = runLibraryOptiStartupEntrypoint(mediaAppRoot)) return *result;
    if (const auto result = ymcc::media::downloads::backgroundEntrypoint(mediaAppRoot)) return *result;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    g_launchOptions = parseLaunchOptions();
    g_updateHealthOnly = g_launchOptions.updateHealthOnly;
    ScopedUpdateHealthProfile healthProfile;
    if (g_launchOptions.updateHealthOnly && !updateHealthHandshakeRequested()) {
        reportUpdateHealthFailure(L"独立健康启动缺少握手路径或一次性令牌。", "update-health-failed");
        return 8;
    }
    if (g_launchOptions.inputOwner != L"host" && !parentInputModeEnabled()) {
        reportUpdateHealthFailure(L"手柄输入所有者参数无效。独立运行请使用 --input-owner=host；YeManCC 接入必须同时提供协议版本和父进程 PID。", "launch-options-invalid");
        return 6;
    }
    WorkspacePowerPermit startupPower;
    if (parentInputModeEnabled() && !g_updateHealthOnly) {
        startupPower = custom_steam_library::workspacePower::capture(g_launchOptions.parentPid, mediaAppRoot);
        if (!startupPower || !startupPower->matchesLaunchScope(toUtf8(g_launchOptions.launchPowerScope))) {
            setHostExitReason("workspace-launch-power-superseded", "parent power scope is unavailable or no longer matches");
            return 9;
        }
    }
    HANDLE singleInstance = CreateMutexW(nullptr, TRUE, g_updateHealthOnly ? nullptr : L"Local\\YeManSteamLibraryWorkspace");
    if (!singleInstance) {
        reportUpdateHealthFailure(L"无法创建 Custom Steam Library 单实例互斥体。", "single-instance-failed");
        return 2;
    }
    if (GetLastError() == ERROR_ALREADY_EXISTS) {
        HWND existing = FindWindowW(L"YeManSteamLibraryWorkspace", nullptr);
        const bool compatible = existing && (parentInputModeEnabled()
            ? (windowUsesParentInput(existing) && windowParentPid(existing) == g_launchOptions.parentPid)
            : !windowUsesParentInput(existing));
        const bool admitted = !startupPower || startupPower->current();
        if (admitted && compatible && !g_updateHealthOnly && !GetPropW(existing, kStartupPendingProperty)) {
            ShowWindow(existing, IsIconic(existing) ? SW_RESTORE : SW_SHOW);
            if (!startupPower || startupPower->current()) SetForegroundWindow(existing);
        }
        CloseHandle(singleInstance);
        // A second invocation with a different input owner must not activate
        // or attach to the existing process.  The caller can report the
        // conflict and keep its own input ownership unchanged.
        if (g_updateHealthOnly) {
            reportUpdateHealthFailure(compatible
                ? L"Custom Steam Library 健康启动被现有实例占用。"
                : L"Custom Steam Library 已有不兼容的实例正在运行。",
                "single-instance-conflict");
        }
        return !admitted ? 9 : compatible ? 0 : 7;
    }

    ymcc::powerSource::channel::Host powerSourceChannel;
    if (!g_updateHealthOnly) powerSourceChannel.start(parentInputModeEnabled() ? g_launchOptions.parentPid : 0);

    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    wchar_t executablePath[32768]{};
    GetModuleFileNameW(nullptr, executablePath, static_cast<DWORD>(std::size(executablePath)));
    g_labRoot = custom_steam_library::applicationRootFromExecutable(fs::path(executablePath));
    g_worker = custom_steam_library::workerPath(g_labRoot);
    if (!g_updateHealthOnly) g_dataRoot = custom_steam_library::defaultDataRoot(g_labRoot);
    // Install process-wide diagnostics only after the portable package root
    // is known, so remote-machine crashes leave a collectable record beside
    // the scrape history even when Windows cannot create a minidump.
    std::set_terminate(hostTerminateHandler);
    SetUnhandledExceptionFilter(hostUnhandledExceptionFilter);
    initializeWorkerProcessJob();
    const auto packageManifest = readJson(g_labRoot / L"package-manifest.json", json::object());
    const auto packageId = jsonStringOr(packageManifest, "packageId");
    const auto packageType = jsonStringOr(packageManifest, "packageType");
    const auto packageVersion = jsonStringOr(packageManifest, "packageVersion");
    if (g_updateHealthOnly && (packageId != "custom-steam-library" || packageType != "green-child" || packageVersion.empty())) {
        reportUpdateHealthFailure(L"Custom Steam Library package-manifest.json 身份或版本无效。", "package-manifest-invalid");
        CloseHandle(singleInstance);
        CoUninitialize();
        return 9;
    }
    if (g_updateHealthOnly && !g_launchOptions.updateHealthPackageVersion.empty() &&
        packageVersion != toUtf8(g_launchOptions.updateHealthPackageVersion)) {
        reportUpdateHealthFailure(L"Custom Steam Library 子包版本与升级清单不一致。", "package-version-mismatch");
        CloseHandle(singleInstance);
        CoUninitialize();
        return 10;
    }
    if (!fs::is_regular_file(g_worker)) {
        reportUpdateHealthFailure(L"Custom Steam Library Worker 缺失：SteamArtworkLab.exe", "worker-missing");
        CloseHandle(singleInstance);
        CoUninitialize();
        return 4;
    }
    if (!g_updateHealthOnly) {
        // A cancelled/timed-out worker may have been terminated before its
        // destructor could roll back.  Recover the durable Steam transaction
        // journal before opening the UI; failure is retained for a later pass
        // and must not prevent the workspace from starting.
        try {
            const auto cleanup = runStartupTransactionCleanup();
            if (cleanup.exitCode != 0) {
                writeHostWarningRecord("transaction-cleanup-warning", cleanup.exitCode, cleanup.output);
            }
        } catch (const std::exception& error) {
                writeHostWarningRecord("transaction-cleanup-warning", 0, error.what());
        } catch (...) {
                writeHostWarningRecord("transaction-cleanup-warning", 0, "事务清理启动失败");
        }
    }
    if (!fs::is_directory(custom_steam_library::workspaceUiPath(g_labRoot))) {
        reportUpdateHealthFailure(L"Custom Steam Library 界面文件夹缺失：workspace-ui", "workspace-ui-missing");
        CloseHandle(singleInstance);
        CoUninitialize();
        return 5;
    }
    if (g_updateHealthOnly) {
        const auto profile = fs::path(fs::absolute(g_launchOptions.updateHealthHandshakePath).wstring() + L".profile");
        std::error_code scratchError;
        if (hostRootPathInspectable(profile) && fs::create_directory(profile,scratchError)) healthProfile.path=profile;
        if (healthProfile.path.empty() || !probeUpdateHealthDataRoot(healthProfile.path)) {
            reportUpdateHealthFailure(L"无法建立升级健康检查临时目录。", "data-root-failed");
            CloseHandle(singleInstance);
            CoUninitialize();
            return 11;
        }
        g_dataRoot = profile;
        g_updateHealthDataRootWritable = true;
        // A 039-style helper only recognizes the install-local root (or its
        // inherited explicit root). Report it only after a real live write;
        // no records in that root are parsed and the browser stays isolated.
        if (!g_launchOptions.updateHealthIsolated) {
            const auto legacy = g_labRoot / L"data";
            std::error_code legacyError;
            if (hostRootPathInspectable(legacy)) {
                fs::create_directory(legacy,legacyError);
                if (!legacyError && probeUpdateHealthDataRoot(legacy)) g_updateHealthLegacyWritableRoot=legacy;
            }
            if (g_updateHealthLegacyWritableRoot.empty()) {
                const auto configured=custom_steam_library::configuredDataRoot();
                if (!configured.empty() && probeUpdateHealthDataRoot(configured)) g_updateHealthLegacyWritableRoot=configured;
            }
        }
    }

    WNDCLASSEXW windowClass{sizeof(windowClass)};
    windowClass.hInstance = instance;
    windowClass.lpfnWndProc = windowProcedure;
    windowClass.style = CS_HREDRAW | CS_VREDRAW | CS_DBLCLKS;
    windowClass.lpszClassName = L"YeManSteamLibraryWorkspace";
    windowClass.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    windowClass.hbrBackground = CreateSolidBrush(RGB(11, 14, 19));
    RegisterClassExW(&windowClass);

    MONITORINFO monitor{sizeof(monitor)};
    GetMonitorInfoW(MonitorFromPoint(POINT{0, 0}, MONITOR_DEFAULTTOPRIMARY), &monitor);
    const int workWidth = monitor.rcWork.right - monitor.rcWork.left;
    const int workHeight = monitor.rcWork.bottom - monitor.rcWork.top;
    const int windowMargin = 50;
    const int width = (std::max)(1100, workWidth - windowMargin * 2);
    const int height = (std::max)(620, workHeight - windowMargin * 2);
    const int x = monitor.rcWork.left + (workWidth - width) / 2;
    const int y = monitor.rcWork.top + (workHeight - height) / 2;
    g_window = CreateWindowExW(
        WS_EX_APPWINDOW, windowClass.lpszClassName, L"Steam自定义游戏库 - YeManCC附带程序",
        WS_POPUP | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU | WS_CLIPCHILDREN,
        x, y, width, height, nullptr, nullptr, instance, nullptr);
    if (!g_window) {
        reportUpdateHealthFailure(L"无法创建 Custom Steam Library 主窗口。", "window-create-failed");
        CloseHandle(singleInstance);
        CoUninitialize();
        return 3;
    }
    if (startupPower) {
        g_workspaceLaunchForeground=GetForegroundWindow();
        g_pendingWorkspaceStartup = startupPower;
        g_workspaceStartupDeadline = GetTickCount64() + WORKSPACE_STARTUP_TIMEOUT_MS;
        if (!SetPropW(g_window, kStartupPendingProperty, reinterpret_cast<HANDLE>(static_cast<ULONG_PTR>(1))) ||
            !SetTimer(g_window, WORKSPACE_STARTUP_TIMER, WORKSPACE_STARTUP_TIMEOUT_MS, nullptr)) {
            DestroyWindow(g_window);
            CloseHandle(singleInstance);
            CoUninitialize();
            return 9;
        }
    }
    SetPropW(g_window, kInputOwnerProperty,
        reinterpret_cast<HANDLE>(static_cast<ULONG_PTR>(parentInputModeEnabled()
            ? kParentInputOwnerMarker : kHostInputOwnerMarker)));
    SetPropW(g_window, kParentPidProperty,
        reinterpret_cast<HANDLE>(static_cast<ULONG_PTR>(parentInputModeEnabled()
            ? g_launchOptions.parentPid : 0)));
    if(parentInputModeEnabled()&&!g_updateHealthOnly)
        SetPropW(g_window,ymcc::libraryfeedback::capability,reinterpret_cast<HANDLE>(static_cast<ULONG_PTR>(1)));
    advanceLibraryFeedbackFocus(g_window.load());
    registerTitlebarClasses(instance);
    createTitlebar(instance);
    applyWindowChrome();
    if (!g_updateHealthOnly && !startupPower) {
        Gdiplus::GdiplusStartupInput splashGdiplusInput;
        if (Gdiplus::GdiplusStartup(&g_splashGdiplusToken,
                                    &splashGdiplusInput, nullptr) != Gdiplus::Ok) {
            g_splashGdiplusToken = 0;
        }
        if (g_splashGdiplusToken) showSplash(instance);
    }
    // Standalone keeps the immediate shell and spinner. Parent-owned launch
    // stays hidden until the original admission reaches its first document.
    if (!startupPower) {
        ShowWindow(g_window, g_updateHealthOnly ? SW_HIDE : SW_MAXIMIZE);
        if (!g_updateHealthOnly) UpdateWindow(g_window);
        if (!g_updateHealthOnly) focusWorkspaceWindow();
    }
    if (g_splash) {
        SetWindowPos(g_splash, HWND_TOP, 0, 0, 0, 0,
                     SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
    // Parent mode receives semantic WM_COPYDATA actions and must not start a
    // second XInput poller. Standalone mode keeps the existing host-owned path.
    syncWorkspaceGamepadTimer();
    if (kAutomaticLibraryMaintenanceEnabled && !g_updateHealthOnly) NotifyIpInterfaceChange(AF_UNSPEC, networkChanged, g_window, FALSE, &g_networkNotification);
    initializeWebView(std::move(startupPower));

    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    g_shuttingDown = true;
    requestTaskCancellation();
    closeWorkerProcessJob();
    joinHostBackgroundTasks();
    shutdownSplashGraphics();
    CloseHandle(singleInstance);
    CoUninitialize();
    return static_cast<int>(message.wParam);
}







