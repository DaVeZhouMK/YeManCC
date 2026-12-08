#pragma once
#include <shellapi.h>
#include <wtsapi32.h>
#include "system_logon_worker_exchange.h"
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "wtsapi32.lib")

namespace ymcc::systemlogon {
namespace detail {
inline DWORD soleActiveLogonSession() noexcept {
    WTS_SESSION_INFOW* sessions = nullptr;
    DWORD count = 0;
    if (!WTSEnumerateSessionsW(WTS_CURRENT_SERVER_HANDLE, 0, 1, &sessions, &count)) return 0;
    DWORD chosen = 0;
    for (DWORD i = 0; i < count; ++i) {
        const auto& session = sessions[i];
        if (session.State != WTSActive || !session.SessionId || session.SessionId == MAXDWORD) continue;
        if (chosen) {
            chosen = 0;
            break;
        }
        chosen = session.SessionId;
    }
    WTSFreeMemory(sessions);
    return chosen;
}

struct LogonTokenUser {
    alignas(TOKEN_USER) unsigned char bytes[sizeof(TOKEN_USER) + SECURITY_MAX_SID_SIZE]{};

    bool read(HANDLE token) noexcept {
        DWORD size = 0;
        return GetTokenInformation(token, TokenUser, bytes, sizeof bytes, &size) && size >= sizeof(TOKEN_USER);
    }

    PSID sid() const noexcept { return reinterpret_cast<const TOKEN_USER*>(bytes)->User.Sid; }
};

inline bool verifiedInteractiveOwner(HANDLE process, DWORD session, PSID expectedUser) noexcept {
    MemoryHandle token(nullptr);
    if (!OpenProcessToken(process, TOKEN_QUERY, &token.value)) return false;
    DWORD tokenSession = MAXDWORD;
    DWORD size = 0;
    if (!GetTokenInformation(token.value, TokenSessionId, &tokenSession, sizeof tokenSession, &size) ||
        tokenSession != session) return false;
    TOKEN_ELEVATION elevation{};
    LogonTokenUser user;
    return GetTokenInformation(token.value, TokenElevation, &elevation, sizeof elevation, &size) &&
        elevation.TokenIsElevated && user.read(token.value) && EqualSid(user.sid(), expectedUser);
}
} // namespace detail

// Commands select a fixed action. The worker derives all paths and identity locally.
template<class VerifyImage, class RunMemory>
bool trySystemLogonWorker(const wchar_t* commandLine, ymcc::rtsslogon::Clock submitted,
        VerifyImage verifyImage, RunMemory runMemory, int& result) noexcept {
    int count = 0;
    auto args = CommandLineToArgvW(commandLine, &count);
    if (!args) return false;
    const std::wstring_view option = count >= 2 ? args[1] : L"";
    const bool desktop = option == L"--system-logon-desktop";
    const bool memory = option == L"--system-logon-memory";
    LocalFree(args);
    if (!desktop && !memory) return false;
    if (count != 2) {
        result = ERROR_INVALID_PARAMETER;
        return true;
    }
    result = ERROR_ACCESS_DENIED;
    if (!isSessionZeroSystemWorker(GetCurrentProcess()) || !verifyImage(GetCurrentProcess())) return true;

    const DWORD session = detail::soleActiveLogonSession();
    detail::MemoryHandle interactiveUser(nullptr);
    detail::LogonTokenUser selected;
    if (!session || !WTSQueryUserToken(session, &interactiveUser.value) || !selected.read(interactiveUser.value)) return true;
    detail::MemoryHandle stop(CreateEventW(nullptr, TRUE, FALSE, nullptr));
    if (!stop.value) {
        result = static_cast<int>(GetLastError());
        return true;
    }

    result = ERROR_CANCELLED;
    const auto requested = desktop ? Action::DesktopMode : Action::MemoryCleanup;
    (void)useWorkerEndpoint(session, stop.value, requested, submitted,
        [&](HANDLE owner, const auto&) noexcept {
            return detail::verifiedInteractiveOwner(owner, session, selected.sid()) && verifyImage(owner);
        }, [&](BorrowedWorkerAction& action, auto&& confirm) noexcept {
            const auto stillAuthorized = [&] {
                if (detail::soleActiveLogonSession() != session) return false;
                detail::MemoryHandle currentUser(nullptr);
                detail::LogonTokenUser current;
                return WTSQueryUserToken(session, &currentUser.value) && current.read(currentUser.value) &&
                    EqualSid(current.sid(), selected.sid()) && confirm();
            };
            if (requested == Action::DesktopMode) {
                result = static_cast<int>(action.applyDesktop(stillAuthorized).win32);
            } else {
                result = static_cast<int>(runMemory(action, stillAuthorized));
            }
        });
    return true;
}
} // namespace ymcc::systemlogon
