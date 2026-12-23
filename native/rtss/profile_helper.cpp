// Third-party RTSSHooks is confined to this disposable helper process.
// YMCC must never LoadLibrary/FreeLibrary RTSSHooks (WebView2 hook lifetime).
#include <windows.h>
#include "../process_efficiency.h"
#include "profile_power.h"
#include <cwchar>
#include <vector>
#include <string>
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "version.lib")
using LoadProfileFn = void (*)(LPCSTR);
using UpdateProfilesFn = void (*)();
static DWORD invokeSdk(LoadProfileFn load, UpdateProfilesFn update,const ymcc::rtss::ProfilePower& power) {
    __try {
        if(!power.current())return ERROR_CANCELLED;
        load("");
        if(!power.current())return ERROR_CANCELLED;
        update();
        return ERROR_SUCCESS;
    }
    __except (EXCEPTION_EXECUTE_HANDLER) {
        const DWORD code = GetExceptionCode();
        // Only the post-dispatch path may emit the helper's receipt codes.
        return code == ymcc::rtss::kProfileDispatchedUiRetired ||
            code == ymcc::rtss::kProfileDispatchedUiNotAttempted ||
            code == ymcc::rtss::kProfileDispatchedUiSendIncomplete ? ERROR_UNHANDLED_EXCEPTION : code;
    }
}
// UpdateProfiles notifies hooked applications, not the host's profile UI.
// On RTSS 7.3.8.28315, SDK SaveProfile also sends a profile-saved notification
// to the host (WM_COPYDATA / PSAV). The receiver reloads the named profile;
// the NUL-only payload denotes Global. Send just that notification: calling
// SaveProfile would serialize the whole profile, not merely refresh the UI.
// This packet is not a published SDK protocol. Use only the verified build.
static bool supportsGlobalProfileNotification(const std::wstring& exe) {
    DWORD unused = 0;
    const auto length = GetFileVersionInfoSizeW(exe.c_str(), &unused);
    if (!length || length > 256 * 1024) return false;
    std::vector<BYTE> version(length);
    if (!GetFileVersionInfoW(exe.c_str(), 0, length, version.data())) return false;
    void* value = nullptr;
    UINT size = 0;
    if (!VerQueryValueW(version.data(), L"\\", &value, &size) || !value || size < sizeof(VS_FIXEDFILEINFO)) return false;
    const auto& fixed = *static_cast<const VS_FIXEDFILEINFO*>(value);
    return fixed.dwSignature == VS_FFI_SIGNATURE &&
        fixed.dwFileVersionMS == MAKELONG(3, 7) && fixed.dwFileVersionLS == MAKELONG(28315, 8);
}
struct GlobalProfileNotification {
    const std::wstring& exe;
    const ymcc::rtss::ProfilePower& power;
    bool attempted = false;
    bool sendCompleted = false;
};
static BOOL CALLBACK notifyMatchingRtss(HWND hwnd, LPARAM cookie) {
    auto& request = *reinterpret_cast<GlobalProfileNotification*>(cookie);
    if (!request.power.current()) return FALSE;
    // The hidden name is the same SDK endpoint used by SaveProfile.
    wchar_t title[64]{};
    if (!GetWindowTextW(hwnd, title, 64) || std::wcscmp(title, L"RTSS")) return TRUE;
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, pid);
    if (!process) return TRUE;
    wchar_t image[32768];
    DWORD length = ARRAYSIZE(image);
    const bool matches = QueryFullProcessImageNameW(process, 0, image, &length) &&
        length == request.exe.size() && !_wcsicmp(image, request.exe.c_str());
    DWORD currentPid = 0;
    if (matches && request.power.current() && WaitForSingleObject(process, 0) == WAIT_TIMEOUT &&
            GetWindowThreadProcessId(hwnd, &currentPid) && pid == currentPid && request.power.current()) {
        char globalProfile = '\0';
        COPYDATASTRUCT data{0x50534156u, sizeof(globalProfile), &globalProfile};
        DWORD_PTR ignored = 0;
        // Delivery is best-effort, never an acknowledgement of rendered FPS.
        request.attempted = true;
        request.sendCompleted = SendMessageTimeoutW(hwnd, WM_COPYDATA, 0, reinterpret_cast<LPARAM>(&data),
            SMTO_ABORTIFHUNG | SMTO_BLOCK, 500, &ignored) != 0;
    }
    CloseHandle(process);
    return matches ? FALSE : TRUE;
}
// No profile reload, SaveProfile or limiter changes on the startup OSD path.
static DWORD hideOsd(HMODULE dll,const ymcc::rtss::ProfilePower& power) {
    using SetFlagsFn=DWORD (*)(DWORD,DWORD);
    auto flags=reinterpret_cast<SetFlagsFn>(GetProcAddress(dll,"SetFlags"));
    if(!flags)return ERROR_PROC_NOT_FOUND;
    __try {
        constexpr DWORD visible=1;
        if(!power.current())return ERROR_CANCELLED;
        if(flags(MAXDWORD,0)&visible){
            if(!power.current())return ERROR_CANCELLED;
            flags(~visible,0);
        }
        if(!power.current())return ERROR_CANCELLED;
        return (flags(MAXDWORD,0)&visible)?ERROR_WRITE_FAULT:ERROR_SUCCESS;
    } __except(EXCEPTION_EXECUTE_HANDLER) {return ERROR_UNHANDLED_EXCEPTION;}
}
int wmain(int argc, wchar_t** argv) {
    (void)ymcc::processEfficiency::applyCurrent();
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
    if(argc<2)return ERROR_INVALID_PARAMETER;
    int next=2;
    const bool requireGui=next<argc&&!std::wcscmp(argv[next],L"--require-frame-limit-ui");
    const bool refreshGui=requireGui||(next<argc&&!std::wcscmp(argv[next],L"--refresh-frame-limit-ui"));
    const bool hideOnly=next<argc&&!std::wcscmp(argv[next],L"--hide-osd");
    if(refreshGui||hideOnly)++next;
    if(hideOnly&&next==argc)return ERROR_INVALID_PARAMETER;
    ymcc::rtss::ProfilePower power;
    if(next<argc){
        if(argc-next!=3||std::wcscmp(argv[next],ymcc::rtss::kProfileScopeArgument))return ERROR_INVALID_PARAMETER;
        if(!power.bind(argv[next+1],argv[next+2]))return ERROR_CANCELLED;
    }
    const std::wstring path = argv[1];
    const auto slash = path.find_last_of(L"\\/");
    if (slash == std::wstring::npos || _wcsicmp(path.c_str() + slash + 1, L"RTSSHooks64.dll"))
        return ERROR_INVALID_PARAMETER;
    const auto rtssExe = path.substr(0, slash + 1) + L"RTSS.exe";
    if (GetFileAttributesW(rtssExe.c_str()) == INVALID_FILE_ATTRIBUTES)
        return ERROR_FILE_NOT_FOUND;
    if(!power.current())return ERROR_CANCELLED;
    HMODULE dll = LoadLibraryExW(path.c_str(), nullptr,
        LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
    if (!dll) return static_cast<int>(GetLastError());
    if(hideOnly)return static_cast<int>(hideOsd(dll,power));
    auto load = reinterpret_cast<LoadProfileFn>(GetProcAddress(dll, "LoadProfile"));
    auto update = reinterpret_cast<UpdateProfilesFn>(GetProcAddress(dll, "UpdateProfiles"));
    if (!load || !update) return ERROR_PROC_NOT_FOUND;
    const DWORD result = invokeSdk(load, update,power);
    // Do not repeatedly unload/reload hook DLLs in a long-lived process.
    // Process teardown reclaims the entire helper after a single SDK call.
    if (result != ERROR_SUCCESS || !refreshGui) return static_cast<int>(result);
    if (!power.current()) return static_cast<int>(ymcc::rtss::kProfileDispatchedUiRetired);
    GlobalProfileNotification request{rtssExe, power};
    if (supportsGlobalProfileNotification(rtssExe)) {
        EnumWindows(notifyMatchingRtss, reinterpret_cast<LPARAM>(&request));
    }
    if (!power.current()) return static_cast<int>(ymcc::rtss::kProfileDispatchedUiRetired);
    if (!request.attempted) return static_cast<int>(ymcc::rtss::kProfileDispatchedUiNotAttempted);
    return request.sendCompleted ? ERROR_SUCCESS : static_cast<int>(ymcc::rtss::kProfileDispatchedUiSendIncomplete);
}

