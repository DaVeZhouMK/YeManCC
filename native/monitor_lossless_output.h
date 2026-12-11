#pragma once
#include <windows.h>
#include <array>
#include <cstdint>
#include <string_view>

namespace ymcc::monitorlossless {
using Output = std::array<std::uint64_t,3>; // HWND, PID, process creation FILETIME

inline Output findOutput(DWORD gamePid,std::uint64_t gameBirth,std::uint64_t poll) noexcept {
    if(!gamePid||!gameBirth||!poll)return {};
    const auto game=GetForegroundWindow();DWORD pid=0;
    if(!game||!GetWindowThreadProcessId(game,&pid)||pid!=gamePid||IsIconic(game))return {};
    // Keep the exact game instance from the birth check through the final
    // window proof. A last-seen HWND/PID pair alone is not liveness evidence.
    struct HeldProcess {
        HANDLE value;
        ~HeldProcess(){if(value)CloseHandle(value);}
    } gameProcess{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid)};
    if(!gameProcess.value)return {};
    FILETIME c{},e{},k{},u{};
    const auto birth=[&]{return (std::uint64_t(c.dwHighDateTime)<<32)|c.dwLowDateTime;};
    const bool sameGame=GetProcessTimes(gameProcess.value,&c,&e,&k,&u)&&birth()==gameBirth;
    if(!sameGame)return {};

    // The main/settings window exists while idle. Only the dedicated render
    // window is present during scaling. HWiNFO names the EXE, not the PID.
    HWND output=nullptr,window=nullptr;
    while((window=FindWindowExW(nullptr,window,L"LosslessScaling",nullptr))!=nullptr){
        if(!IsWindowVisible(window)||IsIconic(window))continue;
        if(output)return {};
        output=window;
    }
    if(!output)return {};
    if(!GetWindowThreadProcessId(output,&pid)||!pid||pid==gamePid)return {};
    const HANDLE process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid);
    if(!process)return {};
    wchar_t path[1024];DWORD count=1024;
    const bool identified=QueryFullProcessImageNameW(process,0,path,&count)&&GetProcessTimes(process,&c,&e,&k,&u);
    const auto current=[&] {
        if(!identified)return false;
        auto image=std::wstring_view(path,count);
        const auto slash=image.find_last_of(L"/\\");if(slash!=image.npos)image.remove_prefix(slash+1);
        constexpr std::uint64_t epoch=116444736000000000ULL;
        constexpr std::wstring_view executable=L"LosslessScaling.exe";
        if(image.size()!=executable.size()||CompareStringOrdinal(image.data(),int(image.size()),executable.data(),int(executable.size()),TRUE)!=CSTR_EQUAL||
           birth()<=epoch||poll<=(birth()-epoch)/10000000ULL)return false;
        // Certify the two windows after the process query, not from geometry
        // sampled before a minimize, move, or foreground/owner change.
        DWORD finalGamePid=0,finalOutputPid=0;
        RECT gameRect{},outputRect{};
        if(IsIconic(game)||IsIconic(output)||!IsWindowVisible(output)||
           !GetWindowRect(game,&gameRect)||!GetWindowRect(output,&outputRect)||
           gameRect.right<=gameRect.left||gameRect.bottom<=gameRect.top||
           !GetWindowThreadProcessId(game,&finalGamePid)||finalGamePid!=gamePid||
           !GetWindowThreadProcessId(output,&finalOutputPid)||finalOutputPid!=pid)return false;
        const POINT center{static_cast<LONG>(std::int64_t(gameRect.left)+(std::int64_t(gameRect.right)-gameRect.left)/2),
            static_cast<LONG>(std::int64_t(gameRect.top)+(std::int64_t(gameRect.bottom)-gameRect.top)/2)};
        return PtInRect(&outputRect,center)&&GetForegroundWindow()==game&&
            WaitForSingleObject(process,0)==WAIT_TIMEOUT&&WaitForSingleObject(gameProcess.value,0)==WAIT_TIMEOUT;
    }();
    CloseHandle(process);
    if(!current)return {};
    return {reinterpret_cast<std::uintptr_t>(output),pid,birth()};
}
}
