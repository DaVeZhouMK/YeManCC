#pragma once
#include <windows.h>
#include <memory>

// The admitted gesture's window, not the foreground at worker dispatch.
struct NativeSteamQamOrigin {
    enum class Source { Foreground, SteamMain, YmccGame, YmccIdle, YmccUnknown, NeptuneIdle };
    HWND window=nullptr;
    DWORD windowPid=0, windowThread=0, gamePid=0;
    ULONGLONG edgeTime=0, edgeTick=0, steamBirth=0, gameBirth=0, selection=0;
    ULONGLONG rules=0, power=0, noGameEpoch=0;
    Source source=Source::Foreground;
    const char* capture="foreground-window";
    std::shared_ptr<void> steamMainProcess;
    HWND touchButton=nullptr;
    DWORD touchButtonPid=0;
    ULONGLONG touchButtonActivated=0,touchButtonLimit=0;
    ULONGLONG pageQuickAccessTick=0;

    const char* sourceName() const noexcept {
        switch(source){
        case Source::NeptuneIdle:return "neptune-confirmed-idle";
        case Source::SteamMain:return "steam-foreground-main";
        case Source::YmccGame:return "ymcc-selected-game";
        case Source::YmccIdle:return "ymcc-confirmed-idle";
        case Source::YmccUnknown:return "ymcc-target-unconfirmed";
        default:return "foreground-window";
        }
    }

    bool matchesGameInstance(DWORD pid,ULONGLONG birth) const noexcept {
        return pid&&birth&&(gamePid?(pid==gamePid&&birth==gameBirth):
            (pid==windowPid&&edgeTime&&birth<=edgeTime));
    }

    bool current() const noexcept {
        if(!window||!windowPid||!windowThread)return false;
        const HWND foreground=GetForegroundWindow();
        if(foreground!=window){
            DWORD buttonPid=0;
            const auto now=GetTickCount64();
            if(!touchButton||foreground!=touchButton||now<touchButtonActivated||
                now-touchButtonActivated>touchButtonLimit||
                !GetWindowThreadProcessId(touchButton,&buttonPid)||buttonPid!=touchButtonPid)return false;
        }
        DWORD pid=0;
        return GetWindowThreadProcessId(window,&pid)==windowThread&&pid==windowPid;
    }
};
