#include <windows.h>
#include <atomic>
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>

static std::atomic<HWND> g_desktopMouseCursorHookWindow{nullptr};
static HWINEVENTHOOK g_mouseCursorHook=nullptr;
static std::string g_mouseBackend="joyxoff";
static std::atomic<bool> g_desktopMouseBackendSelected{false},g_desktopMouseCursorEvents{false},g_desktopMouseCursorDemand{false};
static std::atomic<bool> g_exitRequested{false},g_desktopMouseFeeding{false};
static std::atomic<std::uint64_t> g_desktopMouseCursorEpoch{1};
static std::atomic<int> g_mousePolicyMode{0};

#include "desktop_mouse_cursor_hook.inc"

static LRESULT CALLBACK windowProc(HWND h,UINT msg,WPARAM w,LPARAM l){
    return route(h,msg)?0:DefWindowProcW(h,msg,w,l);
}
static void pump(){
    MSG msg{};
    while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE))DispatchMessageW(&msg);
}
static bool waitCursorEpoch(std::uint64_t before){
    const auto start=GetTickCount64();
    do{
        pump();
        if(g_desktopMouseCursorEpoch!=before)return true;
        MsgWaitForMultipleObjects(0,nullptr,FALSE,10,QS_ALLINPUT);
    }while(GetTickCount64()-start<400);
    return false;
}

int main(){
    unsigned checks=0;
    const auto check=[&](bool ok,const char* name){if(!ok)throw std::runtime_error(name);++checks;};
    const auto name=L"YmccCursorEventTest-"+std::to_wstring(GetCurrentProcessId());
    const HDESK original=GetThreadDesktop(GetCurrentThreadId());
    const HDESK desktop=CreateDesktopW(name.c_str(),nullptr,nullptr,0,GENERIC_ALL,nullptr);
    HWND window=nullptr;
    int rc=0;
    try{
        check(desktop&&SetThreadDesktop(desktop),"non-input desktop available");
        WNDCLASSW cls{};cls.hInstance=GetModuleHandleW(nullptr);cls.lpszClassName=name.c_str();cls.lpfnWndProc=windowProc;
        check(RegisterClassW(&cls)!=0,"register fixture window");
        window=CreateWindowExW(0,name.c_str(),L"",WS_POPUP,0,0,10,10,nullptr,nullptr,cls.hInstance,nullptr);
        check(window&&!IsWindowVisible(window),"private hidden window available without focus change");
        g_desktopMouseCursorHookWindow=window;
        desktopMouseReconcileCursorHook();
        check(!g_mouseCursorHook&&!g_desktopMouseCursorEvents,"startup off does not subscribe");
        g_mousePolicyMode=2;desktopMouseScheduleCursorHook();pump();
        check(!g_mouseCursorHook&&!g_desktopMouseCursorEvents,"JoyXoff On does not subscribe");
        selectMouseBackendLocked("ymcc");
        check(!g_mouseCursorHook,"provider change posts instead of installing inline");
        pump();
        check(!g_mouseCursorHook&&!g_desktopMouseCursorEvents,"YMCC On without a desktop feed does not subscribe");
        g_desktopMouseFeeding=true;
        desktopMouseScheduleCursorHook();pump();
        check(!g_mouseCursorHook&&!g_desktopMouseCursorEvents,"an armed neutral desktop does not subscribe");
        check(desktopMouseSetCursorDemand(true)&&!g_mouseCursorHook,"eligible motion requests the hook off the callback path");
        check(!desktopMouseSetCursorDemand(true),"unchanged motion demand does not request the hook again");
        pump();
        check(g_mouseCursorHook&&g_desktopMouseCursorEvents,"motion installs the WinEvent hook on the UI thread");
        const auto sameHook=g_mouseCursorHook;
        const auto installedEpoch=g_desktopMouseCursorEpoch.load();
        g_mousePolicyMode=1;desktopMouseScheduleCursorHook();pump();
        check(g_mouseCursorHook==sameHook&&g_desktopMouseCursorEpoch==installedEpoch,"Auto reuses the hook");
        NotifyWinEvent(EVENT_OBJECT_SHOW,window,OBJID_WINDOW,CHILDID_SELF);
        check(!waitCursorEpoch(installedEpoch),"non-cursor messages do not invalidate the cache");
        NotifyWinEvent(EVENT_OBJECT_HIDE,window,OBJID_CURSOR,CHILDID_SELF);
        check(waitCursorEpoch(installedEpoch),"real WinEvent notification invalidates cursor visibility");
        const auto hiddenEpoch=g_desktopMouseCursorEpoch.load();
        NotifyWinEvent(EVENT_OBJECT_SHOW,window,OBJID_CURSOR,CHILDID_SELF);
        check(waitCursorEpoch(hiddenEpoch),"real WinEvent show notification invalidates visibility again");
        const auto beforeNeutral=g_desktopMouseCursorEpoch.load();
        check(desktopMouseSetCursorDemand(false)&&g_mouseCursorHook,"motion retirement posts instead of unhooking inline");
        desktopMouseCursorEvent(g_mouseCursorHook,EVENT_OBJECT_SHOW,window,OBJID_CURSOR,CHILDID_SELF,0,0);
        check(g_desktopMouseCursorEpoch==beforeNeutral,"a cursor notification already queued at neutral cannot invalidate the cache");
        pump();
        check(!g_mouseCursorHook&&!g_desktopMouseCursorEvents&&g_desktopMouseFeeding,"neutral withdraws subscription while the desktop feed stays armed");
        desktopMouseSetCursorDemand(true);pump();
        check(g_mouseCursorHook&&g_desktopMouseCursorEvents,"a new gesture subscribes again");
        g_desktopMouseFeeding=false;
        desktopMouseScheduleCursorHook();pump();
        check(!g_mouseCursorHook&&!g_desktopMouseCursorEvents,"a retired feed cannot retain even a previously requested hook");
        g_desktopMouseFeeding=true;desktopMouseScheduleCursorHook();pump();
        g_mousePolicyMode=0;desktopMouseScheduleCursorHook();pump();
        check(!g_mouseCursorHook&&!g_desktopMouseCursorEvents,"Off unregisters the hook");
        const auto offEpoch=g_desktopMouseCursorEpoch.load();
        NotifyWinEvent(EVENT_OBJECT_HIDE,window,OBJID_CURSOR,CHILDID_SELF);
        check(!waitCursorEpoch(offEpoch),"Off no longer receives cursor events even with feed flag set");
        g_mousePolicyMode=2;desktopMouseScheduleCursorHook();pump();
        check(g_mouseCursorHook&&g_desktopMouseCursorEvents,"On with an active gesture can install again");
        selectMouseBackendLocked("joyxoff");pump();
        check(!g_mouseCursorHook&&!g_desktopMouseCursorEvents,"JoyXoff switch withdraws the subscription");
        selectMouseBackendLocked("ymcc");selectMouseBackendLocked("joyxoff");pump();
        check(!g_mouseCursorHook&&!g_desktopMouseCursorEvents,"queued stale requests cannot re-enable the hook");
        selectMouseBackendLocked("ymcc");pump();
        desktopMouseScheduleCursorHook();g_exitRequested=true;
        g_desktopMouseCursorHookWindow=nullptr;desktopMouseReconcileCursorHook();pump();
        check(!g_mouseCursorHook&&!g_desktopMouseCursorEvents,"shutdown and late message leave no hook");
    }catch(const std::exception& e){std::cerr<<e.what()<<'\n';rc=1;}
    g_desktopMouseCursorHookWindow=nullptr;desktopMouseReconcileCursorHook();
    if(window)DestroyWindow(window);
    if(desktop){
        if(!SetThreadDesktop(original)||!CloseDesktop(desktop)){
            std::cerr<<"private desktop teardown failed\n";rc=1;
        }
    }
    if(!rc)std::cout<<"DESKTOP_MOUSE_CURSOR_HOOK_CHECKS="<<checks<<"\n";
    return rc;
}
