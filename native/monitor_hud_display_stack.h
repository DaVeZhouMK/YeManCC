#pragma once
#include <windows.h>
#include <array>
#include <utility>
#include "monitor_hud_placement.h"

namespace ymcc::hudstack {
inline HWND overlappingForeground(HWND display,HWND foreground) noexcept {
    if(!display||!foreground||foreground==display)return nullptr;
    const HWND root=GetAncestor(foreground,GA_ROOT);
    if(!root||root==display||!IsWindowVisible(root)||IsIconic(root))return nullptr;
    RECT hud{},game{},intersection{};
    return GetWindowRect(display,&hud)&&GetWindowRect(root,&game)&&IntersectRect(&intersection,&hud,&game)?root:nullptr;
}
inline bool foregroundOccludes(HWND display,HWND foreground) noexcept {
    const HWND root=overlappingForeground(display,foreground);
    if(!root)return false;
    // An ordinary foreground window can cover the HUD if it lost its topmost style.
    if(!(GetWindowLongPtrW(root,GWL_EXSTYLE)&WS_EX_TOPMOST)&&
        (GetWindowLongPtrW(display,GWL_EXSTYLE)&WS_EX_TOPMOST))return false;
    HWND before=GetWindow(display,GW_HWNDPREV);
    for(int count=0;before&&count<128;++count,before=GetWindow(before,GW_HWNDPREV))if(before==root)return true;
    return false;
}

inline bool raise(HWND display,bool show=true) noexcept {
    return SetWindowPos(display,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|(show?SWP_SHOWWINDOW:0))!=FALSE;
}

// UI-thread only. Callbacks may enqueue work on their current HWND, not enter
// window code synchronously or mutate the subscription list during delivery.
class Watch {
public:
    using Notify=void (*)(void*,DWORD,HWND,HWND,HWND) noexcept;
private:
    inline static thread_local Watch* first_=nullptr;
    inline static thread_local std::array<HWINEVENTHOOK,6> hooks_{};
    Watch* next_=nullptr;
    Notify notify_=nullptr;
    void* owner_=nullptr;
    static void CALLBACK observed(HWINEVENTHOOK source,DWORD event,HWND window,LONG object,LONG child,DWORD,DWORD){
        if(!window||object!=OBJID_WINDOW||child!=CHILDID_SELF)return;
        // A late callback from a retired hook must not target a new list.
        bool live=false;for(auto hook:hooks_)if(hook==source&&hook){live=true;break;}
        if(!live)return;
        const HWND focused=event==EVENT_SYSTEM_FOREGROUND?window:GetForegroundWindow();
        const HWND root=focused?GetAncestor(focused,GA_ROOT):nullptr;
        for(auto p=first_;p;p=p->next_)p->notify_(p->owner_,event,window,focused,root);
    }
    static void unhook() noexcept {
        for(auto& hook:hooks_)if(hook){const auto old=std::exchange(hook,nullptr);UnhookWinEvent(old);}
    }
public:
    Watch()=default;
    Watch(const Watch&)=delete;
    Watch& operator=(const Watch&)=delete;
    ~Watch(){reset();}
    bool start(void* owner,Notify notify) noexcept {
        if(notify_)return true;
        if(!first_){
            constexpr std::pair<DWORD,DWORD> ranges[]={{EVENT_SYSTEM_FOREGROUND,EVENT_SYSTEM_FOREGROUND},
                {EVENT_SYSTEM_MINIMIZESTART,EVENT_SYSTEM_MINIMIZEEND},{EVENT_OBJECT_DESTROY,EVENT_OBJECT_DESTROY},
                {EVENT_OBJECT_SHOW,EVENT_OBJECT_SHOW},{EVENT_OBJECT_REORDER,EVENT_OBJECT_REORDER},
                {EVENT_OBJECT_LOCATIONCHANGE,EVENT_OBJECT_LOCATIONCHANGE}};
            for(size_t i=0;i<hooks_.size();++i){
                hooks_[i]=SetWinEventHook(ranges[i].first,ranges[i].second,nullptr,observed,0,0,WINEVENT_OUTOFCONTEXT|WINEVENT_SKIPOWNPROCESS);
                if(!hooks_[i]){unhook();return false;}
            }
        }
        notify_=notify;owner_=owner;next_=first_;first_=this;return true;
    }
    void reset() noexcept {
        if(!notify_)return;
        for(auto p=&first_;*p;p=&(*p)->next_)if(*p==this){*p=next_;break;}
        notify_=nullptr;owner_=nullptr;next_=nullptr;
        if(!first_)unhook();
    }
};

inline bool raiseEvent(DWORD event) noexcept {
    return event==EVENT_SYSTEM_FOREGROUND||event==EVENT_OBJECT_SHOW||event==EVENT_OBJECT_REORDER||event==EVENT_SYSTEM_MINIMIZEEND;
}
}
