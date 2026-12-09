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
    HANDLE process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid);
    if(!process)return {};
    FILETIME c{},e{},k{},u{};
    const auto birth=[&]{return (std::uint64_t(c.dwHighDateTime)<<32)|c.dwLowDateTime;};
    const bool sameGame=GetProcessTimes(process,&c,&e,&k,&u)&&birth()==gameBirth;
    CloseHandle(process);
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
    RECT gameRect{},outputRect{};
    if(!GetWindowRect(game,&gameRect)||!GetWindowRect(output,&outputRect))return {};
    const POINT center{gameRect.left+(gameRect.right-gameRect.left)/2,gameRect.top+(gameRect.bottom-gameRect.top)/2};
    if(!PtInRect(&outputRect,center)||!GetWindowThreadProcessId(output,&pid)||!pid||pid==gamePid)return {};
    process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid);
    if(!process)return {};
    wchar_t path[1024];DWORD count=1024;
    const bool identified=QueryFullProcessImageNameW(process,0,path,&count)&&GetProcessTimes(process,&c,&e,&k,&u)&&
        WaitForSingleObject(process,0)==WAIT_TIMEOUT;
    CloseHandle(process);
    if(!identified)return {};
    auto image=std::wstring_view(path,count);
    const auto slash=image.find_last_of(L"/\\");if(slash!=image.npos)image.remove_prefix(slash+1);
    constexpr std::uint64_t epoch=116444736000000000ULL;
    DWORD finalPid=0;
    constexpr std::wstring_view executable=L"LosslessScaling.exe";
    if(image.size()!=executable.size()||CompareStringOrdinal(image.data(),int(image.size()),executable.data(),int(executable.size()),TRUE)!=CSTR_EQUAL||
       birth()<=epoch||poll<=(birth()-epoch)/10000000ULL||GetForegroundWindow()!=game||
       !IsWindowVisible(output)||!GetWindowThreadProcessId(output,&finalPid)||finalPid!=pid)return {};
    return {reinterpret_cast<std::uintptr_t>(output),pid,birth()};
}
}
