// Private lifecycle experiment; not installed or linked into the Steam layer.
#define NOMINMAX
#include "../../native/custom-steam-library/steam_shortcut_process_tree.h"
#include <cstdio>

namespace {
using custom_steam_library::process_tree::Handle;
using custom_steam_library::process_tree::quote;

void receipt(const char* stage, DWORD pid, DWORD data) {
    std::printf("%llu %s pid=%lu data=%lu\n", GetTickCount64(), stage, pid, data);
    std::fflush(stdout);
}

std::wstring self() {
    wchar_t buffer[32768]{};
    const auto length = GetModuleFileNameW(nullptr, buffer, static_cast<DWORD>(std::size(buffer)));
    return length && length < std::size(buffer) ? std::wstring(buffer, length) : L"";
}

Handle spawnImage(const std::wstring& exe, std::wstring_view args, DWORD flags = 0, const wchar_t* cwd = nullptr) {
    auto command = quote(exe) + L' ' + std::wstring(args);
    STARTUPINFOW info{};
    info.cb = sizeof(info);
    PROCESS_INFORMATION proc{};
    if (!CreateProcessW(exe.c_str(), command.data(), nullptr, nullptr, FALSE,
            flags, nullptr, cwd, &info, &proc)) return Handle{};
    CloseHandle(proc.hThread);
    return Handle(proc.hProcess);
}

Handle spawn(std::wstring_view args, DWORD flags = 0) { return spawnImage(self(), args, flags); }

std::wstring eventName(const std::wstring& key, const wchar_t* suffix) {
    return L"Local\\YMCCShortcutLifecycleFixture-" + key + L'-' + suffix;
}

constexpr std::wstring_view testArg = L"literal %TEMP% \u6e2c\u8a66 \"quote\" \\";

int fixtureNode(int argc, wchar_t** argv) {
    const std::wstring_view mode = argv[1];
    if (mode == L"--fail") return 27;
    if (mode == L"--breakaway") {
        const auto child = spawn(L"--fail", CREATE_BREAKAWAY_FROM_JOB);
        return !child && GetLastError() == ERROR_ACCESS_DENIED ? 0 : 36;
    }
    if (mode == L"--nested") {
        Handle childJob(CreateJobObjectW(nullptr, nullptr));
        return childJob && AssignProcessToJobObject(childJob.value, GetCurrentProcess()) ? 0 : 37;
    }
    if (argc != 5) return 30;
    const std::wstring key = argv[2];
    if (mode == L"--root" || mode == L"--relay") {
        const auto next = mode == L"--root" ? L"--relay" : L"--leaf";
        return spawn(std::wstring(next) + L' ' + quote(key) + L' ' + quote(argv[3]) + L' ' + quote(argv[4])) ? 0 : 31;
    }
    if (mode != L"--leaf" || std::wstring_view(argv[4]) != testArg ||
        std::filesystem::current_path() != std::filesystem::path(argv[3])) return 32;
    wchar_t env[32]{};
    if (!GetEnvironmentVariableW(L"YMCC_LIFETIME_FIXTURE", env, static_cast<DWORD>(std::size(env))) ||
        std::wstring_view(env) != L"inherited") return 33;
    if (GetEnvironmentVariableW(L"YMCC_LIFETIME_FIXTURE_WINDOWLESS", nullptr, 0) != 0 && GetConsoleWindow()) return 38;
    Handle ready(OpenEventW(EVENT_MODIFY_STATE, FALSE, eventName(key, L"ready").c_str()));
    Handle release(OpenEventW(SYNCHRONIZE, FALSE, eventName(key, L"release").c_str()));
    const Handle identity(OpenFileMappingW(FILE_MAP_WRITE, FALSE, eventName(key, L"identity").c_str()));
    if (identity) {
        auto* pid = static_cast<DWORD*>(MapViewOfFile(identity.value, FILE_MAP_WRITE, 0, 0, sizeof(DWORD)));
        if (!pid) return 39;
        *pid = GetCurrentProcessId();
        UnmapViewOfFile(pid);
    }
    if (!ready || !release || !SetEvent(ready.value)) return 34;
    if (WaitForSingleObject(release.value, 15000) != WAIT_OBJECT_0) return 35;
    Handle done(OpenEventW(EVENT_MODIFY_STATE, FALSE, eventName(key, L"done").c_str()));
    if (done) SetEvent(done.value);
    return 0;
}

bool exited(const Handle& process, DWORD expected) {
    DWORD exitCode = 0;
    return process && WaitForSingleObject(process.value, 5000) == WAIT_OBJECT_0 &&
        GetExitCodeProcess(process.value, &exitCode) && exitCode == expected;
}

int test(const std::wstring& cwd, const std::wstring& wrapper, const std::wstring& target, bool windowless) {
    const auto key = std::to_wstring(GetCurrentProcessId()) + L'-' + std::to_wstring(GetTickCount64());
    const auto runner = quote(cwd) + L' ' + quote(target) + L' ';
    const auto launch = [&](std::wstring_view args, bool ownStop = false) {
        return spawnImage(wrapper, (ownStop ? L"--run-owned " : L"--run ") + runner + quote(args));
    };
    unsigned passed = 0, failed = 0;
    const auto check = [&](bool ok, const char* label) {
        std::printf("%s %s\n", ok ? "PASS" : "FAIL", label);
        std::fflush(stdout);
        ok ? ++passed : ++failed;
    };
    check(SetEnvironmentVariableW(L"YMCC_LIFETIME_FIXTURE", L"inherited") != FALSE, "fixture-env");
    if (windowless) check(SetEnvironmentVariableW(L"YMCC_LIFETIME_FIXTURE_WINDOWLESS", L"1") != FALSE, "check-child-has-no-console");
    check(exited(launch(L"--fail"), 27), "root-exit-code-no-descendant");
    check(exited(spawnImage(wrapper, L"--run " + quote(cwd) + L' ' + quote(cwd + L"\\absent.exe")), ERROR_FILE_NOT_FOUND), "create-failure-no-relaunch");
    check(exited(launch(L"--breakaway"), 0), "explicit-breakaway-denied-known-compatibility-limit");
    check(exited(launch(L"--nested"), 0), "child-can-join-compatible-nested-job");
    Handle ready(CreateEventW(nullptr, TRUE, FALSE, eventName(key, L"ready").c_str()));
    Handle release(CreateEventW(nullptr, TRUE, FALSE, eventName(key, L"release").c_str()));
    const auto args = [&](const std::wstring& k) { return L' ' + quote(k) + L' ' + quote(cwd) + L' ' + quote(testArg); };
    const auto otherKey = key + L"b";
    Handle otherReady(CreateEventW(nullptr, TRUE, FALSE, eventName(otherKey, L"ready").c_str()));
    Handle otherRelease(CreateEventW(nullptr, TRUE, FALSE, eventName(otherKey, L"release").c_str()));
    const auto other = launch(L"--leaf" + args(otherKey));
    const auto chain = launch(L"--root" + args(key));
    check(other && otherReady && WaitForSingleObject(otherReady.value, 5000) == WAIT_OBJECT_0, "unrelated-child-ready");
    check(chain && ready && WaitForSingleObject(ready.value, 5000) == WAIT_OBJECT_0, "multi-hop-leaf-ready-arguments-environment-and-cwd-exact");
    check(chain && WaitForSingleObject(chain.value, 500) == WAIT_TIMEOUT, "wrapper-remains-during-handoff");
    if (release) SetEvent(release.value);
    check(exited(chain, 0), "wrapper-clears-after-last-member-natural-exit");
    check(other && WaitForSingleObject(other.value, 0) == WAIT_TIMEOUT, "unrelated-same-exe-not-tracked");
    if (otherRelease) SetEvent(otherRelease.value);
    check(exited(other, 0), "control-process-natural-exit");

    if (windowless) {
        const auto cutKey = key + L"c";
        Handle cutReady(CreateEventW(nullptr, TRUE, FALSE, eventName(cutKey, L"ready").c_str()));
        Handle cutRelease(CreateEventW(nullptr, TRUE, FALSE, eventName(cutKey, L"release").c_str()));
        Handle cutDone(CreateEventW(nullptr, TRUE, FALSE, eventName(cutKey, L"done").c_str()));
        const auto cut = launch(L"--root" + args(cutKey));
        const bool readyBeforeCut = cut && cutReady && WaitForSingleObject(cutReady.value, 5000) == WAIT_OBJECT_0;
        check(readyBeforeCut && TerminateProcess(cut.value, 201) && exited(cut, 201), "fixture-ends-only-the-owned-wrapper");
        if (cutRelease) SetEvent(cutRelease.value);
        check(readyBeforeCut && cutDone && WaitForSingleObject(cutDone.value, 5000) == WAIT_OBJECT_0,
            "wrapper-termination-does-not-kill-game-descendant");

        const auto stopKey = key + L"d", controlKey = key + L"e";
        const Handle stopReady(CreateEventW(nullptr, TRUE, FALSE, eventName(stopKey, L"ready").c_str()));
        const Handle stopRelease(CreateEventW(nullptr, TRUE, FALSE, eventName(stopKey, L"release").c_str()));
        const Handle stopDone(CreateEventW(nullptr, TRUE, FALSE, eventName(stopKey, L"done").c_str()));
        const Handle identity(CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0,
            sizeof(DWORD), eventName(stopKey, L"identity").c_str()));
        const Handle controlReady(CreateEventW(nullptr, TRUE, FALSE, eventName(controlKey, L"ready").c_str()));
        const Handle controlRelease(CreateEventW(nullptr, TRUE, FALSE, eventName(controlKey, L"release").c_str()));
        const auto control = launch(L"--leaf" + args(controlKey), true);
        const auto stop = launch(L"--root" + args(stopKey), true);
        const bool good = stop && stopReady && identity && WaitForSingleObject(stopReady.value, 5000) == WAIT_OBJECT_0;
        const auto* view = good ? static_cast<const DWORD*>(MapViewOfFile(identity.value, FILE_MAP_READ, 0, 0, sizeof(DWORD))) : nullptr;
        const Handle leaf(view ? OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, *view) : nullptr);
        if (view) UnmapViewOfFile(view);
        const bool running = stop && leaf && WaitForSingleObject(leaf.value, 0) == WAIT_TIMEOUT &&
            WaitForSingleObject(stop.value, 250) == WAIT_TIMEOUT;
        check(running, "owned-stop-holds-exact-live-descendant-after-handoff");
        check(control && controlReady && WaitForSingleObject(controlReady.value, 5000) == WAIT_OBJECT_0,
            "separate-owned-launch-ready");
        const bool ended = running && TerminateProcess(stop.value, 202) && exited(stop, 202);
        check(ended, "owned-stop-model-ends-only-the-tracked-wrapper");
        check(ended && WaitForSingleObject(leaf.value, 5000) == WAIT_OBJECT_0 &&
            stopDone && WaitForSingleObject(stopDone.value, 0) == WAIT_TIMEOUT,
            "owned-stop-ends-exact-descendant-before-fixture-release");
        check(control && WaitForSingleObject(control.value, 0) == WAIT_TIMEOUT, "owned-stop-does-not-touch-same-image-other-launch");
        if (stopRelease) SetEvent(stopRelease.value);
        if (controlRelease) SetEvent(controlRelease.value);
        check(exited(control, 0), "owned-stop-mode-still-completes-naturally");
        check(exited(launch(L"--fail", true), 27), "owned-stop-preserves-original-root-exit-code");

        const auto faultKey = key + L"f";
        const Handle faultReady(CreateEventW(nullptr, TRUE, FALSE, eventName(faultKey, L"ready").c_str()));
        const Handle faultRelease(CreateEventW(nullptr, TRUE, FALSE, eventName(faultKey, L"release").c_str()));
        const auto faultLeaf = spawnImage(target, L"--leaf" + args(faultKey), 0, cwd.c_str());
        bool disarmed = false;
        {
            using namespace custom_steam_library::process_tree;
            const Handle job(CreateJobObjectW(nullptr, nullptr));
            const bool attached = job && faultLeaf && faultReady && WaitForSingleObject(faultReady.value, 5000) == WAIT_OBJECT_0 &&
                setStopOnClose(job.value, true) && AssignProcessToJobObject(job.value, faultLeaf.value);
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
            disarmed = attached && abandonObservation(job.value, LauncherExit::StopOwnedTree, ERROR_RETRY) == ERROR_RETRY &&
                QueryInformationJobObject(job.value, JobObjectExtendedLimitInformation, &limits, sizeof(limits), nullptr) &&
                !(limits.BasicLimitInformation.LimitFlags & JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE);
        }
        check(disarmed && WaitForSingleObject(faultLeaf.value, 250) == WAIT_TIMEOUT,
            "observation-error-disarms-stop-and-preserves-owned-game");
        if (faultRelease) SetEvent(faultRelease.value);
        check(exited(faultLeaf, 0), "preserved-game-can-exit-naturally-after-observation-error");
    }
    std::printf("%u passed, %u failed\n", passed, failed);
    return failed ? 1 : 0;
}
} // namespace

int wmain(int argc, wchar_t** argv) {
    if (argc >= 2 && std::wstring_view(argv[1]) == L"--run" && (argc == 4 || argc == 5))
        return static_cast<int>(custom_steam_library::process_tree::run(argv[2], argv[3], argc == 5 ? argv[4] : L"", receipt));
    if (argc == 3 && std::wstring_view(argv[1]) == L"--test") return test(argv[2], self(), self(), false);
    if (argc == 5 && std::wstring_view(argv[1]) == L"--test-windowless") return test(argv[2], argv[3], argv[4], true);
    return argc >= 2 ? fixtureNode(argc, argv) : ERROR_INVALID_PARAMETER;
}
