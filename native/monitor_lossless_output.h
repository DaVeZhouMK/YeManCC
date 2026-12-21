#pragma once
#include <windows.h>
#include <array>
#include <cstdint>
#include <string_view>
#include <optional>

namespace ymcc::monitorlossless {
using Output = std::array<std::uint64_t,3>; // HWND, PID, process creation FILETIME

namespace detail {
// A display repair proves live window ownership only. Frame attribution also
// requires a producer poll newer than the render process.
template<class PowerCurrent>
inline Output verifyOutput(DWORD gamePid, std::uint64_t gameBirth, std::optional<std::uint64_t> poll,
                         PowerCurrent powerCurrent, const char** evidence=nullptr) noexcept {
    const auto reject=[evidence](const char* reason) -> Output {
        if(evidence)*evidence=reason;
        return {};
    };
    if (!gamePid || !gameBirth || (poll && !*poll)) return reject("missing-identity-or-poll");
    if (!powerCurrent()) return reject("power-scope-retired");
    const auto game=GetForegroundWindow();DWORD pid=0;
    if(!game||!GetWindowThreadProcessId(game,&pid)||pid!=gamePid||IsIconic(game))return reject("game-not-foreground");
    // Keep the exact game instance from the birth check through the final
    // window proof. A last-seen HWND/PID pair alone is not liveness evidence.
    struct HeldProcess {
        HANDLE value;
        ~HeldProcess(){if(value)CloseHandle(value);}
    } gameProcess{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid)};
    if(!gameProcess.value)return reject("game-process-unavailable");
    FILETIME c{},e{},k{},u{};
    const auto birth=[&]{return (std::uint64_t(c.dwHighDateTime)<<32)|c.dwLowDateTime;};
    const bool sameGame=GetProcessTimes(gameProcess.value,&c,&e,&k,&u)&&birth()==gameBirth;
    if(!sameGame)return reject("game-birth-unconfirmed");

    // The main/settings window exists while idle. Only the dedicated render
    // window is present during scaling. HWiNFO names the EXE, not the PID.
    HWND output=nullptr,window=nullptr;
    while((window=FindWindowExW(nullptr,window,L"LosslessScaling",nullptr))!=nullptr){
        if(!IsWindowVisible(window)||IsIconic(window))continue;
        if(output)return reject("render-window-ambiguous");
        output=window;
    }
    if(!output)return reject("render-window-absent");
    if(!GetWindowThreadProcessId(output,&pid)||!pid||pid==gamePid)return reject("render-owner-unconfirmed");
    if(!powerCurrent())return reject("power-scope-retired");
    const HANDLE process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid);
    if(!process)return reject("render-process-unavailable");
    wchar_t path[1024];DWORD count=1024;
    const bool identified=QueryFullProcessImageNameW(process,0,path,&count)&&GetProcessTimes(process,&c,&e,&k,&u);
    const auto rejection=[&]() -> const char* {
        if(!identified)return "render-process-identity-unavailable";
        if(!powerCurrent())return "power-scope-retired";
        auto image=std::wstring_view(path,count);
        const auto slash=image.find_last_of(L"/\\");if(slash!=image.npos)image.remove_prefix(slash+1);
        constexpr std::uint64_t epoch=116444736000000000ULL;
        constexpr std::wstring_view executable=L"LosslessScaling.exe";
        if(image.size()!=executable.size()||CompareStringOrdinal(image.data(),int(image.size()),executable.data(),int(executable.size()),TRUE)!=CSTR_EQUAL)
            return "render-image-mismatch";
        if(birth()<=epoch||(poll && *poll<=(birth()-epoch)/10000000ULL))return "poll-not-newer-than-render-process";
        // Certify the two windows after the process query, not from geometry
        // sampled before a minimize, move, or foreground/owner change.
        DWORD finalGamePid=0,finalOutputPid=0;
        RECT gameRect{},outputRect{};
        if(IsIconic(game)||IsIconic(output)||!IsWindowVisible(output)||
           !GetWindowRect(game,&gameRect)||!GetWindowRect(output,&outputRect)||
           gameRect.right<=gameRect.left||gameRect.bottom<=gameRect.top||
           !GetWindowThreadProcessId(game,&finalGamePid)||finalGamePid!=gamePid||
           !GetWindowThreadProcessId(output,&finalOutputPid)||finalOutputPid!=pid)return "window-changed-or-invalid";
        const POINT center{static_cast<LONG>(std::int64_t(gameRect.left)+(std::int64_t(gameRect.right)-gameRect.left)/2),
            static_cast<LONG>(std::int64_t(gameRect.top)+(std::int64_t(gameRect.bottom)-gameRect.top)/2)};
        if(!PtInRect(&outputRect,center))return "render-window-does-not-cover-game";
        if(GetForegroundWindow()!=game)return "game-lost-foreground";
        if(WaitForSingleObject(process,0)!=WAIT_TIMEOUT)return "render-process-liveness-unconfirmed";
        if(WaitForSingleObject(gameProcess.value,0)!=WAIT_TIMEOUT)return "game-process-liveness-unconfirmed";
        return nullptr;
    }();
    CloseHandle(process);
    if(rejection)return reject(rejection);
    if(!powerCurrent())return reject("power-scope-retired");
    if(evidence)*evidence="confirmed";
    return {reinterpret_cast<std::uintptr_t>(output),pid,birth()};
}
} // namespace detail

template<class PowerCurrent>
inline Output findOutput(DWORD gamePid, std::uint64_t gameBirth, std::uint64_t poll,
                         PowerCurrent powerCurrent, const char** evidence=nullptr) noexcept {
    return detail::verifyOutput(gamePid,gameBirth,poll,powerCurrent,evidence);
}

// No process opens on a clear display. Reprove the unique renderer and its
// position after the process queries, even when the HUD has no FPS field.
template<class Current,class Covers>
inline HWND coveringOutput(HWND foreground,DWORD gamePid,std::uint64_t gameBirth,
                           Current current,Covers covers) noexcept {
    if(!foreground||!gamePid||!gameBirth||!current())return nullptr;
    DWORD pid=0;
    if(!GetWindowThreadProcessId(foreground,&pid)||pid!=gamePid)return nullptr;
    HWND candidate=nullptr;
    while((candidate=FindWindowExW(nullptr,candidate,L"LosslessScaling",nullptr))!=nullptr){
        if(IsWindowVisible(candidate)&&!IsIconic(candidate))break;
    }
    if(!candidate||!covers(candidate)||GetForegroundWindow()!=foreground)return nullptr;
    const auto verified=detail::verifyOutput(gamePid,gameBirth,std::nullopt,current);
    if(verified[0]!=reinterpret_cast<std::uintptr_t>(candidate)||!covers(candidate))return nullptr;
    return GetForegroundWindow()==foreground&&current()?candidate:nullptr;
}
}
