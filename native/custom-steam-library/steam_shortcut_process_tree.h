#pragma once

#include <windows.h>
#include <shellapi.h>
#include <array>
#include <cstddef>
#include <cstring>
#include <filesystem>
#include <memory>
#include <string>
#include <string_view>
#include <utility>

namespace custom_steam_library::process_tree {
struct Handle {
    HANDLE value;
    explicit Handle(HANDLE h = nullptr) : value(h) {}
    ~Handle() { if (value) CloseHandle(value); }
    Handle(Handle&& rhs) noexcept : value(std::exchange(rhs.value, nullptr)) {}
    Handle(const Handle&) = delete;
    explicit operator bool() const { return value != nullptr; }
};

inline std::wstring quote(std::wstring_view arg) {
    std::wstring result = L"\"";
    size_t slashes = 0;
    for (auto c : arg) {
        if (c == L'\\') { ++slashes; continue; }
        result.append(c == L'"' ? 2 * slashes + 1 : slashes, L'\\');
        result += c;
        slashes = 0;
    }
    result.append(2 * slashes, L'\\');
    return result + L'"';
}

using Trace = void (*)(const char*, DWORD, DWORD);
enum class LauncherExit { Preserve, StopOwnedTree };

inline bool setStopOnClose(HANDLE job, bool enabled) {
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    if (enabled) limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    return SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits)) != FALSE;
}

inline DWORD abandonObservation(HANDLE job, LauncherExit onExit, DWORD error) {
    // A local observation error is not a stop request.
    if (onExit == LauncherExit::StopOwnedTree && !setStopOnClose(job, false)) return GetLastError();
    return error;
}

inline DWORD waitForDrain(HANDLE job, Trace trace) {
    using List = JOBOBJECT_BASIC_PROCESS_ID_LIST;
    constexpr DWORD capacity = 1024;
    constexpr size_t listOffset = offsetof(List, ProcessIdList);
    alignas(List) std::array<unsigned char, listOffset + capacity * sizeof(ULONG_PTR)> bytes{};
    for (;;) {
        bool observedExit = false;
        // Reconcile on exit only; another handoff can race a membership read.
        for (unsigned attempt = 0; attempt < 4 && !observedExit; ++attempt) {
            JOBOBJECT_BASIC_ACCOUNTING_INFORMATION accounting{};
            if (!QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &accounting, sizeof(accounting), nullptr))
                return GetLastError();
            if (accounting.ActiveProcesses == 0) return ERROR_SUCCESS;
            if (!QueryInformationJobObject(job, JobObjectBasicProcessIdList, bytes.data(), static_cast<DWORD>(bytes.size()), nullptr))
                return GetLastError();
            DWORD assigned = 0, count = 0;
            std::memcpy(&assigned, bytes.data() + offsetof(List, NumberOfAssignedProcesses), sizeof(assigned));
            std::memcpy(&count, bytes.data() + offsetof(List, NumberOfProcessIdsInList), sizeof(count));
            if (count > capacity || assigned != count) return ERROR_MORE_DATA;
            for (DWORD i = 0; i < count; ++i) {
                ULONG_PTR entry = 0;
                std::memcpy(&entry, bytes.data() + listOffset + i * sizeof(entry), sizeof(entry));
                if (entry == 0 || entry > MAXDWORD) continue;
                const auto pid = static_cast<DWORD>(entry);
                const Handle member(OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid));
                BOOL sameJob = FALSE;
                if (!member || !IsProcessInJob(member.value, job, &sameJob) || !sameJob ||
                    WaitForSingleObject(member.value, 0) != WAIT_TIMEOUT) continue;
                if (trace) trace("member-live", pid, accounting.ActiveProcesses);
                if (WaitForSingleObject(member.value, INFINITE) != WAIT_OBJECT_0) return GetLastError();
                if (trace) trace("member-exit", pid, 0);
                observedExit = true;
                break;
            }
        }
        if (!observedExit) return ERROR_RETRY;
    }
}

inline bool ordinaryAbsolute(std::wstring_view value) {
    return !value.starts_with(L"\\\\?\\") && !value.starts_with(L"\\\\.\\") &&
        value.find_first_of(std::wstring_view(L"\0\"\r\n", 4)) == std::wstring_view::npos &&
        std::filesystem::path(value).is_absolute();
}

inline constexpr wchar_t launcherFileName[] = L"YeManSteamShortcut.exe";

inline bool sameOrdinal(std::wstring_view a, std::wstring_view b) {
    return !a.empty() && a.size() == b.size() &&
        CompareStringOrdinal(a.data(), static_cast<int>(a.size()), b.data(), static_cast<int>(b.size()), TRUE) == CSTR_EQUAL;
}

inline std::wstring_view unquotedField(std::wstring_view field) {
    if (field.size() >= 2 && field.front() == L'"' && field.back() == L'"') return field.substr(1, field.size() - 2);
    return field;
}

inline std::filesystem::path shortcutModuleDirectory() {
    std::array<wchar_t, 32768> module{};
    const auto length = GetModuleFileNameW(nullptr, module.data(), static_cast<DWORD>(module.size()));
    if (!length || length >= module.size()) return {};
    return std::filesystem::path(std::wstring_view(module.data(), length)).parent_path();
}

inline bool launcherNamed(std::wstring_view field) {
    return sameOrdinal(std::filesystem::path(unquotedField(field)).filename().native(), launcherFileName);
}

inline std::wstring shortcutLaunchOptions(std::wstring_view cwd, std::wstring_view exe, std::wstring_view tail) {
    return L"--run " + quote(cwd) + L' ' + quote(exe) + L' ' + quote(tail);
}

// Read-only interpretation of the fields written by the launch transaction.
// A matching basename or arbitrary launcher command is not a game binding.
inline std::filesystem::path shortcutPrimary(const std::filesystem::path& expectedLauncher,
    std::wstring_view target, std::wstring_view startIn, std::wstring_view options, std::wstring* originalOptions = nullptr) {
    const auto path = unquotedField(target);
    const auto cwd = unquotedField(startIn);
    if (!expectedLauncher.is_absolute() || !sameOrdinal(path, expectedLauncher.native()) ||
        !ordinaryAbsolute(cwd) || !options.starts_with(L"--run ") ||
        options.find_first_of(std::wstring_view(L"\0\r\n", 3)) != std::wstring_view::npos) return {};
    const auto command = quote(path) + L' ' + std::wstring(options);
    if (command.size() >= 32767) return {};
    int count = 0;
    const std::unique_ptr<wchar_t*, decltype(&LocalFree)> argv(CommandLineToArgvW(command.c_str(), &count), &LocalFree);
    if (!argv || count != 5) return {};
    const auto args = argv.get();
    const std::filesystem::path exe(args[3]);
    if (!sameOrdinal(cwd, args[2]) || !ordinaryAbsolute(args[3]) ||
        !sameOrdinal(exe.extension().native(), L".exe") || launcherNamed(exe.native()) ||
        shortcutLaunchOptions(args[2], args[3], args[4]) != options) return {};
    if (originalOptions) *originalOptions = args[4];
    return exe;
}

inline DWORD run(const std::wstring& cwd, const std::wstring& exe, std::wstring_view tail, Trace trace = nullptr,
                 LauncherExit onExit = LauncherExit::Preserve) {
    const auto ext = std::filesystem::path(exe).extension().native();
    if (!ordinaryAbsolute(cwd) || !ordinaryAbsolute(exe) ||
        CompareStringOrdinal(ext.c_str(), -1, L".exe", -1, TRUE) != CSTR_EQUAL ||
        tail.find(L'\0') != std::wstring_view::npos) return ERROR_INVALID_PARAMETER;

    auto command = quote(exe);
    if (!tail.empty()) command += L' ' + std::wstring(tail);
    if (command.size() >= 32767) return ERROR_FILENAME_EXCED_RANGE;
    HANDLE jobHandle = CreateJobObjectW(nullptr, nullptr);
    const Handle job(jobHandle);
    if (!job) return GetLastError();
    if (onExit == LauncherExit::StopOwnedTree && !setStopOnClose(job.value, true)) return GetLastError();

    SIZE_T size = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
    if (!size) return GetLastError();
    const auto storage = LocalAlloc(LMEM_FIXED, size);
    if (!storage) return GetLastError();
    const auto list = static_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(storage);
    if (!InitializeProcThreadAttributeList(list, 1, 0, &size)) {
        const auto error = GetLastError();
        LocalFree(storage);
        return error;
    }

    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = sizeof(startup);
    startup.lpAttributeList = list;
    PROCESS_INFORMATION child{};
    // Only processes created for this launch enter the private, non-breakaway job.
    const bool launched = UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST,
        &jobHandle, sizeof(jobHandle), nullptr, nullptr) && CreateProcessW(exe.c_str(), command.data(),
        nullptr, nullptr, FALSE, EXTENDED_STARTUPINFO_PRESENT, nullptr, cwd.c_str(), &startup.StartupInfo, &child);
    const auto error = launched ? ERROR_SUCCESS : GetLastError();
    DeleteProcThreadAttributeList(list);
    LocalFree(storage);
    if (!launched) {
        if (trace) trace("start-failed", 0, error);
        return error;
    }

    const Handle first(child.hProcess);
    CloseHandle(child.hThread);
    if (trace) trace("root-start", child.dwProcessId, 0);
    DWORD rootExit = 0;
    if (WaitForSingleObject(first.value, INFINITE) != WAIT_OBJECT_0 || !GetExitCodeProcess(first.value, &rootExit))
        return abandonObservation(job.value, onExit, GetLastError());
    if (trace) trace("root-exit", child.dwProcessId, rootExit);
    const auto drain = waitForDrain(job.value, trace);
    if (trace) trace(drain == ERROR_SUCCESS ? "job-drained" : "job-unknown", child.dwProcessId, drain);
    return drain == ERROR_SUCCESS ? rootExit : abandonObservation(job.value, onExit, drain);
}
} // namespace custom_steam_library::process_tree
