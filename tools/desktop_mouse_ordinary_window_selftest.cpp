#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <Windows.h>
#include <atomic>
#include <chrono>
#include <cstdlib>
#include <iostream>
#include <utility>
#include "mouse_mode_policy.h"
namespace ymcc::sleeppower {struct SharedPowerV1 {};}
static HWND g_hwnd=nullptr,g_gameOverlaySurface=nullptr;
static bool g_customTouchEditorWindowTransfer=false,g_webviewReady=true,g_webviewRecoveryInProgress=false;
static bool g_webviewNeedsShowNudge=false;
static std::atomic<bool> g_desktopMouseBackendSelected=true,g_exitRequested=false,g_desktopMouseFeeding=false;
static std::atomic<int> g_mousePolicyMode=1,g_nativeDesktopMouseRequest=0;
static std::atomic<std::uint64_t> g_sharedPowerSuspendSerial{1};
static std::atomic<ULONGLONG> g_desktopMouseSummonUntil=0;
static std::uint64_t g_desktopMouseSummonTicket=0;
static void desktopMouseDesktopReturn() noexcept;
static bool desktopMouseYmccPresentation() noexcept{return false;}
static void desktopMouseBoundary(bool) noexcept{}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1&){return true;}
static unsigned shownEdges=0,hiddenEdges=0,placementMessages=0,checks=0;
static void keyFeedbackOrdinaryWindowChanged(bool visible,ymcc::sleeppower::SharedPowerV1,bool){(visible?shownEdges:hiddenEdges)++;}
static void scheduleWebViewPostShowNudge(int){}
static ymcc::mousePolicy::Runtime g_mousePolicy;
static void desktopMouseDesktopReturn() noexcept{g_mousePolicy.desktopResumed();}
#include "runtime-notify.inc"
#include "summon-boundary.inc"
#include "helper.inc"
static DesktopMouseOrdinarySummon g_desktopMouseDeferredSummon;
static unsigned placementDepth=0;
static bool summonDuringNestedSize=false;
static std::uint64_t nestedTicket=0;
static ULONGLONG nestedDeadline=0;
static LRESULT CALLBACK WindowProc(HWND h,UINT m,WPARAM w,LPARAM l){
    const bool placement=h==g_hwnd&&m==WM_WINDOWPOSCHANGED;
    if(placement)++placementMessages;
    struct PlacementScope {
        bool active;
        explicit PlacementScope(bool enter):active(enter){if(active)++placementDepth;}
        ~PlacementScope(){if(active)--placementDepth;}
    } nestedPlacement(placement);
    if(h==g_hwnd&&m==WM_SIZE&&placementDepth&&std::exchange(summonDuringNestedSize,false)){
        nestedTicket=desktopMouseSummonBoundary();
        nestedDeadline=g_desktopMouseSummonUntil.load();
    }
    switch(m){
#include "windowpos.inc"
    default:return DefWindowProcW(h,m,w,l);
    }
}
static void deferShown(HWND hwnd,std::uint64_t mouseSummonTicket,std::uint64_t mouseSuspend){
#include "show-defer.inc"
}
static void confirmShown(HWND hwnd,std::uint64_t mouseSummonTicket,std::uint64_t mouseSuspend){
    constexpr bool isMinimize=false;
#include "show-confirm.inc"
}
static void need(bool value,const char* why){++checks;if(!value){std::cerr<<"FAIL "<<why<<" LastError="<<GetLastError()<<"\n";std::exit(1);}}
int main(){
    using namespace ymcc::mousePolicy;
    using namespace std::chrono_literals;
    const auto process=GetCurrentProcessId();
    const auto privateName=L"YMCC-mouse-test-"+std::to_wstring(process);
    const auto original=GetThreadDesktop(GetCurrentThreadId());
    const auto test=CreateDesktopW(privateName.c_str(),nullptr,nullptr,0,DESKTOP_READOBJECTS|DESKTOP_WRITEOBJECTS|DESKTOP_CREATEWINDOW|DESKTOP_ENUMERATE,nullptr);
    need(original&&test&&SetThreadDesktop(test),"bind owned thread to private desktop; no SwitchDesktop");
    const auto instance=GetModuleHandleW(nullptr);
    WNDCLASSW wc{};wc.lpfnWndProc=WindowProc;wc.hInstance=instance;wc.lpszClassName=L"YMCC-ordinary-recovery-test";
    need(RegisterClassW(&wc)!=0,"register owned HWND class");
    g_hwnd=CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE,wc.lpszClassName,L"YMCC private recovery test",
                          WS_OVERLAPPEDWINDOW,20,20,320,180,nullptr,nullptr,instance,nullptr);
    need(g_hwnd&&!IsWindowVisible(g_hwnd),"owned main HWND initially hidden");
    const auto deferredSuspend=g_sharedPowerSuspendSerial.load();
    const auto staleDeferred=desktopMouseSummonBoundary();
    const auto deferred=desktopMouseSummonBoundary();
    deferShown(g_hwnd,deferred,deferredSuspend);
    deferShown(g_hwnd,staleDeferred,deferredSuspend);
    const auto reveal=std::exchange(g_desktopMouseDeferredSummon,{});
    need(reveal.ticket==deferred&&reveal.suspend==deferredSuspend&&!IsWindowVisible(g_hwnd),
         "deferred show retains current ticket without presenting the window");
    ShowWindow(g_hwnd,SW_SHOWNOACTIVATE);
    confirmShown(g_hwnd,reveal.ticket,reveal.suspend);
    need(g_desktopMouseOrdinarySummon.ticket==deferred,"render-ready show records the deferred ticket");
    ShowWindow(g_hwnd,SW_HIDE);
    need(!g_desktopMouseSummonUntil&&!g_desktopMouseOrdinarySummon.ticket,
         "quick hide after deferred presentation clears the original fence");

    const auto deferredBeforeSleep=desktopMouseSummonBoundary();
    deferShown(g_hwnd,deferredBeforeSleep,deferredSuspend);
    g_sharedPowerSuspendSerial.store(deferredSuspend+1);
    const auto lateReveal=std::exchange(g_desktopMouseDeferredSummon,{});
    ShowWindow(g_hwnd,SW_SHOWNOACTIVATE);
    confirmShown(g_hwnd,lateReveal.ticket,lateReveal.suspend);
    need(!g_desktopMouseOrdinarySummon.ticket,"render-ready callback cannot stamp an old summon with new power");
    ShowWindow(g_hwnd,SW_HIDE);

    // Real close can signal the worker, but an older presentation must not
    // retire a new summon still waiting to present.
    const auto old=desktopMouseSummonBoundary();
    ShowWindow(g_hwnd,SW_SHOWNOACTIVATE);
    confirmShown(g_hwnd,old,g_sharedPowerSuspendSerial.load());
    need(g_desktopMouseOrdinarySummon.ticket==old,"record previous presentation");
    const auto newer=desktopMouseSummonBoundary();
    const auto newerDeadline=g_desktopMouseSummonUntil.load();
    const auto beforeStale=hiddenEdges;
    ShowWindow(g_hwnd,SW_HIDE);
    need(!IsWindowVisible(g_hwnd)&&hiddenEdges==beforeStale+1&&newer!=old&&
         g_desktopMouseSummonUntil==newerDeadline,"old real hide cannot clear a newer unpresented ticket");

    // DefWindowProc can deliver WM_SIZE while the old placement notification
    // is still on the stack. A summon started in that callback is newer even
    // though the outer handler has not yet emitted its hide notification.
    const auto previous=desktopMouseSummonBoundary();
    ShowWindow(g_hwnd,SW_SHOWNOACTIVATE);
    confirmShown(g_hwnd,previous,g_sharedPowerSuspendSerial.load());
    RECT beforePosition{};
    need(GetWindowRect(g_hwnd,&beforePosition)!=FALSE&&g_desktopMouseOrdinarySummon.ticket==previous,
         "record visible presentation before reentrant resize-and-hide");
    const auto beforeReentrantHide=hiddenEdges;
    summonDuringNestedSize=true;
    need(SetWindowPos(g_hwnd,nullptr,0,0,(beforePosition.right-beforePosition.left)+40,
                      (beforePosition.bottom-beforePosition.top)+40,
                      SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE|SWP_HIDEWINDOW)!=FALSE,
         "real Win32 resize-and-hide delivers nested size");
    need(!summonDuringNestedSize&&nestedTicket>previous&&nestedDeadline&&placementDepth==0,
         "fresh summon ran inside WM_SIZE reentrancy, not after the close");
    need(!IsWindowVisible(g_hwnd)&&hiddenEdges==beforeReentrantHide+1&&
         g_desktopMouseSummonUntil==nestedDeadline,"outer placement cannot clear the nested summon fence");
    ShowWindow(g_hwnd,SW_SHOWNOACTIVATE);
    confirmShown(g_hwnd,nestedTicket,g_sharedPowerSuspendSerial.load());
    const auto beforeNestedClose=hiddenEdges;
    need(IsWindowVisible(g_hwnd)&&g_desktopMouseOrdinarySummon.ticket==nestedTicket,
         "new summon acquires its own confirmed presentation after the stale close");
    ShowWindow(g_hwnd,SW_HIDE);
    need(!IsWindowVisible(g_hwnd)&&hiddenEdges==beforeNestedClose+1&&
         !g_desktopMouseSummonUntil&&!g_desktopMouseOrdinarySummon.ticket,
         "later matching close consumes the new fence once, without waiting for its deadline");

    // A close from the previous suspend generation may notify, but cannot
    // cancel the current fence or make an old release authorize new input.
    const auto beforeSleep=g_sharedPowerSuspendSerial.load();
    const auto beforeSuspendTicket=desktopMouseSummonBoundary();
    ShowWindow(g_hwnd,SW_SHOWNOACTIVATE);
    confirmShown(g_hwnd,beforeSuspendTicket,beforeSleep);
    need(g_desktopMouseOrdinarySummon.ticket==beforeSuspendTicket &&
         g_desktopMouseOrdinarySummon.suspend==beforeSleep,"record previous suspend presentation");
    g_sharedPowerSuspendSerial.store(beforeSleep+1);
    const auto sleepGuard=g_desktopMouseSummonUntil.load();
    const auto beforeSleepHide=hiddenEdges;
    ShowWindow(g_hwnd,SW_HIDE);
    need(!IsWindowVisible(g_hwnd)&&hiddenEdges==beforeSleepHide+1&&
         g_desktopMouseSummonUntil==sleepGuard,"actual hide cannot clear a stale suspend-generation ticket");

    // A real HWND hide while the game overlay owns presentation is not the
    // ordinary-window return edge. Nothing should spend that summon fence.
    const auto overlayTicket=desktopMouseSummonBoundary();
    ShowWindow(g_hwnd,SW_SHOWNOACTIVATE);
    confirmShown(g_hwnd,overlayTicket,g_sharedPowerSuspendSerial.load());
    need(g_desktopMouseOrdinarySummon.ticket==overlayTicket,"record ordinary presentation before overlay takes over");
    g_gameOverlaySurface=CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE,wc.lpszClassName,L"YMCC private overlay test",
                                         WS_OVERLAPPEDWINDOW,30,30,320,180,nullptr,nullptr,instance,nullptr);
    need(g_gameOverlaySurface&&g_gameOverlaySurface!=g_hwnd,"own a distinct overlay HWND");
    const auto overlayGuard=g_desktopMouseSummonUntil.load();
    const auto beforeOverlayHide=hiddenEdges;
    ShowWindow(g_hwnd,SW_HIDE);
    need(!IsWindowVisible(g_hwnd)&&hiddenEdges==beforeOverlayHide&&
         g_desktopMouseSummonUntil==overlayGuard,"ordinary hide must not retire the active overlay's fence");
    const auto overlay=g_gameOverlaySurface;
    g_gameOverlaySurface=nullptr;
    need(DestroyWindow(overlay),"destroy owned overlay HWND");

    for(const auto mode:{Mode::Auto,Mode::On})for(bool minimize:{false,true}){
        g_mousePolicyMode=mode==Mode::Auto?1:2;
        std::mutex mx; std::condition_variable cv; std::atomic<bool> ordinaryActive=true,lateObserved=false;
        bool paused=false; unsigned attempts=0,guardedHidden=0; ULONGLONG started=0;
        auto observe=[&]{Context c;c.desktopOnly=true;c.desktop=true;c.window=100;c.pid=50;c.powerReady=true;
            c.identityKnown=true;c.classificationKnown=true;const bool enabled=true;
#include "summon-observer.inc"
            const auto present=ordinaryActive.load();c.ymcc=summon||present;
            // First wake can still see YMCC before the shell commits. No hook follows.
            if(!present&&minimize&&mode==Mode::Auto&&!lateObserved.exchange(true))c.ymcc=true;
            if(summon&&!present){std::lock_guard lock(mx);++guardedHidden;}
            return c;};
        auto publish=[&](const Json& v){std::lock_guard lock(mx);
            if(v.value("policyReason",std::string{})=="ymcc_foreground_paused")paused=true;cv.notify_all();};
        auto apply=[&](bool on,const std::function<bool()>& valid)->Json{
            if(!valid())return {{"on",false},{"ok",false},{"stateKnown",false}};
            if(on){std::lock_guard lock(mx);if(!attempts)started=GetTickCount64();++attempts;cv.notify_all();}
            return {{"on",on},{"ok",true},{"stateKnown",true},{"controlAllowed",true},{"backend","ymcc"}};};
        const auto beforeShown=shownEdges,beforeHidden=hiddenEdges;
        const auto ticket=desktopMouseSummonBoundary();
        const auto guard=g_desktopMouseSummonUntil.load();
        ShowWindow(g_hwnd,SW_SHOWNOACTIVATE); // synchronous WM_WINDOWPOSCHANGED for the private HWND
        confirmShown(g_hwnd,ticket,g_sharedPowerSuspendSerial.load());
        need(IsWindowVisible(g_hwnd)&&!IsIconic(g_hwnd)&&shownEdges==beforeShown+1&&g_desktopMouseOrdinarySummon.ticket==ticket,
             "actual visible main-window transition and confirmed ticket");
        Deps io{};io.observe=observe;io.publish=publish;io.apply=apply;io.release=[&]{return apply(false,[]{return true;});};
        g_mousePolicy.desktopProviderAvailable();g_mousePolicy.start(std::move(io),mode);
        {std::unique_lock lock(mx);need(cv.wait_for(lock,500ms,[&]{return paused;}),"policy pauses on current presentation");}
        const auto close=GetTickCount64(); need(close<guard,"quick close precedes original fence deadline");
        ordinaryActive=false;
        ShowWindow(g_hwnd,minimize?SW_SHOWMINNOACTIVE:SW_HIDE);
        const auto vis=IsWindowVisible(g_hwnd),icon=IsIconic(g_hwnd);
        need((minimize?(vis&&icon):!vis)&&hiddenEdges==beforeHidden+1,"real hide/minimize emits one ordinary edge");
        need(!g_desktopMouseSummonUntil&&g_desktopMouseOrdinarySummon.ticket==0,"real HWND boundary clears exact guard");
        {std::unique_lock lock(mx);need(cv.wait_for(lock,500ms,[&]{return attempts>0;})&&attempts==1&&started>=close&&started<guard&&guardedHidden==0,
                  "no foreground event needed for early simulated provider");
         std::cout<<"mode="<<name(mode)<<" close="<<(minimize?"minimize":"hide")<<" visible="<<vis<<" iconic="<<icon
                  <<" providerMs="<<(started-close)<<" ordinaryHideEdges=1\n";}
        if(minimize&&mode==Mode::Auto)need(lateObserved&&started>=close+100,"late foreground settles without the 1 s poll");
        g_mousePolicy.stop();
        const auto alreadyHidden=hiddenEdges;
        const auto beforeDuplicates=placementMessages;
        for(int i=0;i<8;++i)
            if(!SetWindowPos(g_hwnd,nullptr,0,0,0,0,SWP_FRAMECHANGED|SWP_NOSIZE|SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE))
                need(false,"send real duplicate placement");
        need(placementMessages>=beforeDuplicates+8&&hiddenEdges==alreadyHidden,
             "real duplicate placement messages cannot report another close edge");
        ShowWindow(g_hwnd,SW_HIDE);
        if(minimize){ShowWindow(g_hwnd,SW_SHOWNOACTIVATE);ShowWindow(g_hwnd,SW_HIDE);} // normalize native show state for next trial
    }
    need(DestroyWindow(g_hwnd)&&UnregisterClassW(wc.lpszClassName,instance),"destroy owned HWND and class");
    need(SetThreadDesktop(original)&&CloseDesktop(test),"restore fixture thread desktop and close private desktop");
    std::cout<<"PASS checks="<<checks<<" actualWin32Hwnd=true privateDesktop=true policyWorker=true provider=simulated hardware=false\n";
}
