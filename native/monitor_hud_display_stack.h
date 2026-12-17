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

// Out-of-context location callbacks run on their registering UI thread.
// Share only the identical global subscription. The two consumers still
// decide relevance, foreground and current display state independently.
class LocationWatch {
    struct Entry { WINEVENTPROC proc; ULONGLONG since; bool joined; };
    inline static thread_local std::array<Entry,2> clients_{};
    inline static thread_local HWINEVENTHOOK handle_=nullptr;
    static void CALLBACK deliver(HWINEVENTHOOK source,DWORD event,HWND w,LONG object,LONG child,DWORD thread,DWORD time) {
        if(!source||source!=handle_||event!=EVENT_OBJECT_LOCATIONCHANGE||
           !w||object!=OBJID_WINDOW||child!=CHILDID_SELF)return;
        for(auto& client:clients_){
            if(!client.proc)continue;
            // A new subscriber must not see older queued location changes.
            if(client.joined&&GetTickCount64()-client.since<0x80000000ULL&&
               static_cast<LONG>(time-static_cast<DWORD>(client.since))<0)continue;
            client.joined=false;
            client.proc(source,event,w,object,child,thread,time);
        }
    }
public:
    static HWINEVENTHOOK attach(WINEVENTPROC proc) noexcept {
        if(!proc)return nullptr;
        for(const auto& client:clients_)if(client.proc==proc)return handle_;
        for(auto& client:clients_)if(!client.proc){
            const bool joined=handle_!=nullptr;
            if(!handle_)handle_=SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE,EVENT_OBJECT_LOCATIONCHANGE,
                nullptr,deliver,0,0,WINEVENT_OUTOFCONTEXT|WINEVENT_SKIPOWNPROCESS);
            if(!handle_)return nullptr;
            client={proc,GetTickCount64(),joined};
            return handle_;
        }
        return nullptr;
    }
    static void detach(HWINEVENTHOOK source,WINEVENTPROC proc) noexcept {
        if(!source||source!=handle_)return;
        for(auto& client:clients_)if(client.proc==proc)client={};
        for(const auto& client:clients_)if(client.proc)return;
        UnhookWinEvent(std::exchange(handle_,nullptr));
    }
};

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
        if(hooks_.back())LocationWatch::detach(std::exchange(hooks_.back(),nullptr),observed);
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
                hooks_[i]=ranges[i].first==EVENT_OBJECT_LOCATIONCHANGE ? LocationWatch::attach(observed) :
                    SetWinEventHook(ranges[i].first,ranges[i].second,nullptr,observed,0,0,WINEVENT_OUTOFCONTEXT|WINEVENT_SKIPOWNPROCESS);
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
