#pragma once
#include <windows.h>
#include <optional>

namespace ymcc::update_helper {
enum class JournalState { pending, ready, terminal };
enum class Status { ready, terminal, exited, observation_failed, timed_out };
struct Result { Status status; DWORD detail = 0; };
constexpr DWORD relayObservationUnknown = 0x594D01;
constexpr DWORD ownershipWaitMs = 90000;
constexpr DWORD launcherLeaseMs = ownershipWaitMs + 30000;

// These are CreateProcess errors, not child-process exit codes.
constexpr bool launchBlockedByAntivirus(DWORD error) noexcept {
    return error == ERROR_VIRUS_INFECTED || error == ERROR_VIRUS_DELETED;
}

template<class ProbeJournal>
Result awaitOwnership(HANDLE process, DWORD budgetMs, ProbeJournal probeJournal) {
    const auto started = GetTickCount64();
    std::optional<Result> processFailure;
    for (;;) {
        switch (probeJournal()) {
        case JournalState::ready: return {Status::ready};
        case JournalState::terminal: return {Status::terminal};
        case JournalState::pending: break;
        }
        if (processFailure) return *processFailure;
        const auto elapsed = GetTickCount64() - started;
        if (elapsed >= budgetMs) return {Status::timed_out};
        const auto remaining = budgetMs - elapsed;
        const DWORD slice = remaining < 100 ? static_cast<DWORD>(remaining) : 100;
        if (!process) { Sleep(slice); continue; }
        const DWORD wait = WaitForSingleObject(process, slice);
        if (wait == WAIT_TIMEOUT) continue;
        if (wait == WAIT_OBJECT_0) {
            DWORD code = 0;
            if (!GetExitCodeProcess(process, &code)) processFailure = Result{Status::observation_failed, GetLastError()};
            else if (code == relayObservationUnknown) process = nullptr; // An elevated child may still own the stage.
            else processFailure = Result{Status::exited, code};
        } else {
            processFailure = Result{Status::observation_failed, wait == WAIT_FAILED ? GetLastError() : ERROR_GEN_FAILURE};
        }
        // Re-read the protected journal before acting on the launcher's exit.
    }
}
} // namespace ymcc::update_helper
