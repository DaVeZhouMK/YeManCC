// Only an owned synthetic fixture process/window is exercised. No real game,
// sleep, input injection, or driver operation is performed.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <atomic>
#include <functional>
#include <iostream>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <json.hpp>
#include "resume_focus.h"
#include "quick_pause_landing.h"

using json=nlohmann::json;
static HWND g_hwnd=nullptr, gameWindow=nullptr;
static DWORD ownedPid=0;
static std::atomic<bool> g_exitRequested{false};
static std::atomic<DWORD> g_manualPausedPid{0};
static std::atomic<std::uint64_t> g_quickGamePresentation{1};
static constexpr UINT WM_SG_RESUME_GAME_FOCUS=WM_USER+18;
static constexpr UINT_PTR QUICK_GAME_WINDOW_TIMER_ID=0xA219;
static ULONGLONG birthOf(HANDLE h){FILETIME c,e,k,u;return GetProcessTimes(h,&c,&e,&k,&u)?(ULONGLONG(c.dwHighDateTime)<<32)|c.dwLowDateTime:0;}
namespace GameProcessControl {
struct Handle {HANDLE value=nullptr;~Handle(){if(value)CloseHandle(value);}};
static bool heldIdentity(HANDLE h,ULONGLONG birth){return birthOf(h)==birth&&WaitForSingleObject(h,0)==WAIT_TIMEOUT;}
static bool identityArguments(const json& a,DWORD& pid,ULONGLONG& birth){pid=a.value("pid",0ul);birth=a.value("birth",0ull);return pid&&birth;}
static bool resumedIdentity(const json& a,const json&,DWORD& pid,ULONGLONG& birth){return identityArguments(a,pid,birth);}
}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& p){p={};p.generation=1;return true;}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& p){return p.generation==1;}
static json sgManualResumePowerStamp(const ymcc::sleeppower::SharedPowerV1& p){return p.generation;}
static bool focusPidIsManuallyPaused(DWORD pid){return g_manualPausedPid==pid;}
static HWND focusFindWindowForPid(DWORD pid){return pid==ownedPid?gameWindow:nullptr;}
static bool gameOverlayMainPresented(HWND h){return IsWindowVisible(h)&&!IsIconic(h);}
static HWND ownedCarrier=nullptr;
static struct {bool active()const{return ownedCarrier&&IsWindowVisible(ownedCarrier);}} g_gameOverlay;
static unsigned carrierStops=0;
static void gameOverlayStop(const char*){
    if(g_gameOverlay.active()){++carrierStops;ShowWindow(ownedCarrier,SW_HIDE);}
}
static void focusClearSession(){gameOverlayStop("focus-session-cleared");}
static std::string windowReceipt;
static void appendNativeLifecycleLog(const char*,const json& row){windowReceipt=row.value("gameWindow","");}
static unsigned focusCalls=0;
static bool testBoundedRestore=false;
static bool focusWhileMainMinimized=false;
static void focusQueueResumedGame(DWORD pid,ULONGLONG birth,const ymcc::sleeppower::SharedPowerV1&,
    UINT,std::optional<std::uint64_t>,std::uint64_t epoch,std::shared_ptr<const std::function<bool()>> admission){
    if(!admission||!(*admission)()) return;
    ++focusCalls;
    focusWhileMainMinimized=IsIconic(g_hwnd)&&g_quickGamePresentation==epoch;
    GameProcessControl::Handle process;
    process.value=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid);
    if(pid==ownedPid&&process.value&&GameProcessControl::heldIdentity(process.value,birth))
        ymcc::confirmQuickGameForeground(gameWindow,[&]{return IsIconic(g_hwnd)&&g_quickGamePresentation==epoch;});
}
static bool failQuickPost=false, failQuickTimer=false;
static unsigned rejectedQuickPosts=0, rejectedQuickTimers=0;
static BOOL postQuickFixture(HWND h,UINT m,WPARAM w,LPARAM l){
    if(failQuickPost&&m==WM_SG_RESUME_GAME_FOCUS&&w==1){++rejectedQuickPosts;return FALSE;}
    return PostMessageW(h,m,w,l);
}
static UINT_PTR setQuickFixtureTimer(HWND h,UINT_PTR id,UINT ms,TIMERPROC callback){
    if(failQuickTimer&&id==QUICK_GAME_WINDOW_TIMER_ID){++rejectedQuickTimers;return 0;}
    return SetTimer(h,id,ms,callback);
}
struct QuickGameHandoff;
static unsigned pauseLandingRequests=0;
static bool pauseLandingAfterHide=false;
static void sgQueueQuickPauseLanding(const QuickGameHandoff&) noexcept {
    ++pauseLandingRequests;
    pauseLandingAfterHide=!g_gameOverlay.active()&&!gameOverlayMainPresented(g_hwnd);
}
#define PostMessageW postQuickFixture
#define SetTimer setQuickFixtureTimer
#include "quick_game_handoff_extracted.h"
#undef SetTimer
#undef PostMessageW
static void queueQuickFixture(const json& args,const json& result,bool resume){
    ymcc::sleeppower::SharedPowerV1 power{};
    if(captureSharedPowerLifecycle(power))
        sgQueueQuickGameHandoff(args,result,resume,power,
            std::make_shared<const std::function<bool()>>([power]{return sharedPowerLifecycleCurrent(power);}));
}

static bool testQuickPauseLandingPolicy() {
    using ymcc::QuickPauseLanding;
    struct Case { bool fse,steam,xbox,revoked,revokedBySteam,fseExited,xboxCalls; QuickPauseLanding result; };
    const Case cases[]={
        {false,true,true,false,false,false,false,QuickPauseLanding::NotApplicable},
        {true,true,true,false,false,false,false,QuickPauseLanding::Steam},
        {true,false,true,false,false,false,true,QuickPauseLanding::Xbox},
        {true,false,false,false,false,false,true,QuickPauseLanding::Unavailable},
        {true,true,true,true,false,false,false,QuickPauseLanding::Revoked},
        {true,false,true,false,true,false,false,QuickPauseLanding::Revoked},
        {true,false,true,false,false,true,false,QuickPauseLanding::Revoked},
    };
    for (const auto& c : cases) {
        bool current=!c.revoked;
        unsigned steam=0,xbox=0,fullscreen=0;
        const auto result=ymcc::tryQuickPauseLanding([&] { return current; },
            [&] { return c.fse && (++fullscreen==1 || !c.fseExited); },
            [&] { ++steam;if(c.revokedBySteam)current=false;return c.steam; },
            [&] { ++xbox;return c.xbox; });
        if(result!=c.result||steam!=unsigned(c.fse&&!c.revoked)||xbox!=unsigned(c.xboxCalls))return false;
    }
    std::cout<<"PASS pause landing: desktop, Steam, Xbox fallback, unavailable, stale, reopened, FSE exit\n";
    return true;
}

struct Shared { volatile LONG_PTR window; };
static HANDLE enteredEvent=nullptr, releaseEvent=nullptr;
static std::atomic<int> heartbeats{0};
static LRESULT CALLBACK fixtureProc(HWND h,UINT m,WPARAM w,LPARAM l) {
    if(m==WM_APP+1) { SetEvent(enteredEvent); WaitForSingleObject(releaseEvent,12000); return 0; }
    if(m==WM_DESTROY) { PostQuitMessage(0); return 0; }
    return DefWindowProcW(h,m,w,l);
}
static LRESULT CALLBACK heartbeatProc(HWND h,UINT m,WPARAM w,LPARAM l) {
    if(h==g_hwnd&&(g_quickGamePostDeferred||g_quickGameWindowRetryAt))sgQuickGameContinueOnWindowMessage(m);
    if(m==WM_SG_RESUME_GAME_FOCUS&&w==1){sgQuickGameHandoffOnUi();return 0;}
    if(m==WM_TIMER&&w==QUICK_GAME_WINDOW_TIMER_ID){sgQuickGameWindowTick();return 0;}
    if(m==WM_TIMER){heartbeats.fetch_add(1);return 0;}
    return DefWindowProcW(h,m,w,l);
}
static void pump() {
    if(failQuickPost&&g_hwnd)PostMessageW(g_hwnd,WM_NULL,0,0);
    MSG msg;while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessageW(&msg);}
}
static int fixture(const std::wstring& name,bool maximized) {
    HANDLE mapping=OpenFileMappingW(FILE_MAP_ALL_ACCESS,FALSE,name.c_str());
    auto* shared=static_cast<Shared*>(MapViewOfFile(mapping,FILE_MAP_ALL_ACCESS,0,0,sizeof(Shared)));
    enteredEvent=OpenEventW(EVENT_MODIFY_STATE,FALSE,(name+L"-entered").c_str());
    releaseEvent=OpenEventW(SYNCHRONIZE,FALSE,(name+L"-release").c_str());
    if(!shared||!enteredEvent||!releaseEvent)return 2;
    WNDCLASSW cls{};cls.hInstance=GetModuleHandleW(nullptr);cls.lpfnWndProc=fixtureProc;cls.lpszClassName=L"YmccResumeFocusOwnedFixture";
    RegisterClassW(&cls);
    // A normal top-level window, shown without activating it.
    HWND h=CreateWindowExW(0,cls.lpszClassName,L"YMCC focus fixture",
        WS_OVERLAPPEDWINDOW,16,16,160,120,nullptr,nullptr,cls.hInstance,nullptr);
    ShowWindow(h,maximized?SW_SHOWMAXIMIZED:SW_SHOWNOACTIVATE);
    InterlockedExchangePointer(reinterpret_cast<void* volatile*>(&shared->window),h);
    MSG msg;while(GetMessageW(&msg,nullptr,0,0)>0){TranslateMessage(&msg);DispatchMessageW(&msg);}
    UnmapViewOfFile(shared);CloseHandle(mapping);CloseHandle(enteredEvent);CloseHandle(releaseEvent);return 0;
}
int wmain(int argc,wchar_t** argv) {
    if(argc==3&&(std::wstring(argv[1])==L"--fixture"||std::wstring(argv[1])==L"--fixture-maximized"))
        return fixture(argv[2],std::wstring(argv[1])==L"--fixture-maximized");
    if(!testQuickPauseLandingPolicy())return 1;
    const bool forceOnly=argc==2&&std::wstring(argv[1])==L"--force-only";
    const bool maximized=argc==2&&(std::wstring(argv[1])==L"--maximized"||std::wstring(argv[1])==L"--bounded-restore-maximized");
    const bool deferred=argc==2&&std::wstring(argv[1])==L"--deferred-handoff";
    const std::wstring mode=argc==2?argv[1]:L"";
    testBoundedRestore=mode==L"--bounded-restore"||mode==L"--bounded-restore-maximized";
    const bool placement=mode==L"--observe-late-placement";
    const bool lateRestore=mode==L"--observe-late-restore"||placement;
    const bool retiredCarrier=mode==L"--retired-carrier";
    const bool retiredResumeCarrier=mode==L"--retired-resume-carrier";
    const bool floating=deferred||retiredCarrier||mode==L"--floating";
    failQuickPost=failQuickTimer=deferred;
    const std::wstring name=L"Local\\YMCC-Focus-SelfTest-"+std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetTickCount64());
    HANDLE mapping=CreateFileMappingW(INVALID_HANDLE_VALUE,nullptr,PAGE_READWRITE,0,sizeof(Shared),name.c_str());
    auto* shared=static_cast<Shared*>(MapViewOfFile(mapping,FILE_MAP_ALL_ACCESS,0,0,sizeof(Shared)));
    enteredEvent=CreateEventW(nullptr,TRUE,FALSE,(name+L"-entered").c_str());
    releaseEvent=CreateEventW(nullptr,TRUE,FALSE,(name+L"-release").c_str());
    if(!shared||!enteredEvent||!releaseEvent)return 2;
    wchar_t executable[MAX_PATH]{};GetModuleFileNameW(nullptr,executable,MAX_PATH);
    std::wstring command=L"\""+std::wstring(executable)+(maximized?L"\" --fixture-maximized \"":L"\" --fixture \"")+name+L"\"";
    STARTUPINFOW si{sizeof(si)};PROCESS_INFORMATION pi{};
    if(!CreateProcessW(executable,command.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,nullptr,nullptr,&si,&pi))return 3;
    const ULONGLONG start=GetTickCount64();
    while(!shared->window&&GetTickCount64()-start<3000)Sleep(10);
    HWND target=reinterpret_cast<HWND>(shared->window);
    gameWindow=target;ownedPid=pi.dwProcessId;
    bool ok=target!=nullptr;
    WNDCLASSW cls{};cls.hInstance=GetModuleHandleW(nullptr);cls.lpfnWndProc=heartbeatProc;cls.lpszClassName=L"YmccResumeFocusHeartbeat";RegisterClassW(&cls);
    HWND ui=CreateWindowExW(0,cls.lpszClassName,L"",0,0,0,0,0,HWND_MESSAGE,nullptr,cls.hInstance,nullptr);
    SetTimer(ui,1,20,nullptr);
    auto bounded=[&](bool activate,bool expectedResponsive,const char* label){
        std::atomic<bool> done{false};bool responsive=false;ULONGLONG elapsed=0;
        const int before=heartbeats.load();
        std::thread worker([&]{const auto tick=GetTickCount64();
            responsive=ymcc::resumeWindowResponds(target);
            if(activate)ymcc::requestWindowForegroundAsync(target);
            elapsed=GetTickCount64()-tick;done.store(true,std::memory_order_release);
        });
        const auto tick=GetTickCount64();
        while(!done.load(std::memory_order_acquire)&&GetTickCount64()-tick<1000){pump();Sleep(5);}
        const bool boundedCompletion=done.load(std::memory_order_acquire);
        if(!boundedCompletion)SetEvent(releaseEvent); // only release our own synthetic window
        worker.join();pump();
        const int ticks=heartbeats.load()-before;
        const bool pass=boundedCompletion&&elapsed<1000&&responsive==expectedResponsive&&(!expectedResponsive?ticks>0:true);
        std::cout<<(pass?"PASS ":"FAIL ")<<label<<" elapsedMs="<<elapsed<<" uiHeartbeatTicks="<<ticks<<" responsive="<<responsive<<"\n";
        ok=ok&&pass;
    };
    if(ok){
        bounded(false,true,"responsive fixture probe");
        PostMessageW(target,WM_APP+1,0,0);
        ok=ok&&WaitForSingleObject(enteredEvent,2000)==WAIT_OBJECT_0;
        bounded(false,false,"hung fixture times out while UI keeps pumping");
        // Stress the shared helper directly, even though production does NOT
        // activate failed probes. Foreign show/z-order/foreground stay async.
        bounded(true,false,"async focus on hung fixture cannot couple UI queues");
        SetEvent(releaseEvent);Sleep(30);
        bounded(false,true,"fixture responsive again after owned release");
        using ProcessOperation=LONG (NTAPI*)(HANDLE);
        const HMODULE ntdll=GetModuleHandleW(L"ntdll.dll");
        const auto suspend=reinterpret_cast<ProcessOperation>(GetProcAddress(ntdll,"NtSuspendProcess"));
        const auto resume=reinterpret_cast<ProcessOperation>(GetProcAddress(ntdll,"NtResumeProcess"));
        g_hwnd=CreateWindowExW(0,cls.lpszClassName,L"YMCC owned handoff fixture",WS_OVERLAPPEDWINDOW,
            190,16,180,120,nullptr,nullptr,cls.hInstance,nullptr);
        if(g_hwnd)ShowWindow(g_hwnd,floating?SW_SHOWMINNOACTIVE:SW_SHOWNOACTIVATE);
        if(floating){
            ownedCarrier=CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE,cls.lpszClassName,L"YMCC carrier fixture",
                WS_POPUP,190,16,180,120,nullptr,nullptr,cls.hInstance,nullptr);
            if(ownedCarrier)ShowWindow(ownedCarrier,SW_SHOWNOACTIVATE);
        }
        ok=ok&&(!floating||(g_gameOverlay.active()&&IsIconic(g_hwnd)));
        json args{{"pid",ownedPid},{"birth",birthOf(pi.hProcess)},{"_nativeQuickGamePresentation",1},{"_nativeManualResumePower",1}};
        if(g_hwnd&&!forceOnly){
            queueQuickFixture(args,{{"paused",false}},false);
            pump();
            const bool failureStayedOpen=!IsIconic(target)&&!g_quickGameMinimizeThread&&!pauseLandingRequests&&
                (floating?g_gameOverlay.active():gameOverlayMainPresented(g_hwnd));
            std::cout<<(failureStayedOpen?"PASS ":"FAIL ")<<"failed pause cannot minimize either window\n";
            ok=ok&&failureStayedOpen;
        }
        const bool frozen=g_hwnd&&(IsZoomed(target)!=FALSE)==maximized&&suspend&&resume&&suspend(pi.hProcess)>=0;
        // Consume any first-ShowWindow startup hint on our own hidden window.
        ShowWindow(ui,SW_HIDE);
        const auto minimizeAt=GetTickCount64();
        BOOL previousVisible=FALSE;
        std::atomic<bool> completed{false};
        std::thread force;
        if(frozen&&forceOnly)force=std::thread([&]{previousVisible=ShowWindow(target,SW_FORCEMINIMIZE);completed=true;});
        if(frozen&&!forceOnly){
            g_manualPausedPid=ownedPid;
            queueQuickFixture(args,{{"paused",true}},false);
            if(retiredCarrier){
                focusClearSession();
                ok=ok&&!g_gameOverlay.active()&&IsIconic(g_hwnd)&&!IsIconic(target);
            }
            if(deferred){
                sgQuickGameContinueOnWindowMessage(WM_POWERBROADCAST);
                ok=ok&&g_quickGamePostDeferred&&!g_quickGameMinimizeThread&&g_gameOverlay.active();
            }
        }
        while(frozen&&!(IsIconic(target)&&(forceOnly||(IsIconic(g_hwnd)&&!g_gameOverlay.active()&&
            windowReceipt=="minimized")))&&GetTickCount64()-minimizeAt<1800){pump();Sleep(10);}
        const auto minimizeElapsed=GetTickCount64()-minimizeAt;
        const bool minimized=frozen&&IsIconic(target)&&(forceOnly||(IsIconic(g_hwnd)&&windowReceipt=="minimized"&&
            !g_gameOverlay.active()&&carrierStops==(floating?1u:0u)&&pauseLandingRequests==1&&pauseLandingAfterHide));
        if(floating&&!retiredCarrier)std::cout<<(minimized?"PASS ":"FAIL ")<<"pause retires the visible carrier without raising its already minimized owner\n";
        if(retiredCarrier)std::cout<<(minimized?"PASS ":"FAIL ")<<"automatically retired carrier does not drop the game minimize\n";
        const bool completedWhileFrozen=forceOnly?completed.load():!sgQuickGameMinimizeStillRunning();
        if(!forceOnly&&g_hwnd){
            ShowWindow(g_hwnd,SW_RESTORE);
            const bool keptPaused=gameOverlayMainPresented(g_hwnd)&&IsIconic(target)&&GetForegroundWindow()==g_hwnd;
            std::cout<<(keptPaused?"PASS ":"FAIL ")<<"owner can reopen in foreground while frozen game stays minimized\n";
            ok=ok&&keptPaused;
            ++g_quickGamePresentation;
            queueQuickFixture(args,{{"paused",true}},false); // old presentation must not hide the newly reopened owner
            pump();
            ok=ok&&gameOverlayMainPresented(g_hwnd)&&IsIconic(target);
            args["_nativeQuickGamePresentation"]=g_quickGamePresentation.load();
            args["pids"]={{"pid",ownedPid},{"birth",birthOf(pi.hProcess)}};
            queueQuickFixture(args,{{"resumed",0},{"failedPids",json::array({ownedPid})}},true);
            pump();
            const bool failureStayedOpen=gameOverlayMainPresented(g_hwnd)&&IsIconic(target)&&!focusCalls;
            std::cout<<(failureStayedOpen?"PASS ":"FAIL ")<<"failed resume leaves the reopened owner visible and the game minimized\n";
            ok=ok&&failureStayedOpen;
        }
        const bool thawed=frozen&&resume(pi.hProcess)>=0;
        if(frozen&&!thawed)TerminateProcess(pi.hProcess,10);
        if(force.joinable())force.join();
        std::cout<<(minimized?"PASS ":"FAIL ")<<(forceOnly?"SW_FORCEMINIMIZE":"CloseWindow")
            <<" after actual process suspend elapsedMs="<<minimizeElapsed<<" returnedWhileFrozen="<<completedWhileFrozen
            <<" frozen="<<frozen<<" thawed="<<thawed<<" result="<<previousVisible<<"\n";
        ok=ok&&minimized&&thawed;
        const bool restoreWasMinimized=IsIconic(target);
        if(forceOnly)ymcc::requestWindowForegroundAsync(target);
        else if(thawed){
            if(retiredResumeCarrier){
                ownedCarrier=CreateWindowExW(WS_EX_TOOLWINDOW,cls.lpszClassName,L"YMCC resume carrier fixture",
                    WS_OVERLAPPEDWINDOW,240,16,160,120,nullptr,nullptr,cls.hInstance,nullptr);
                ShowWindow(g_hwnd,SW_MINIMIZE);
                if(ownedCarrier)ShowWindow(ownedCarrier,SW_SHOWNOACTIVATE);
                ok=ok&&g_gameOverlay.active()&&IsIconic(g_hwnd)&&IsIconic(target);
            }
            g_manualPausedPid=0;
            queueQuickFixture(args,{{"resumed",1}},true);
            if(retiredResumeCarrier){
                focusClearSession();
                ok=ok&&!g_gameOverlay.active()&&IsIconic(g_hwnd)&&IsIconic(target)&&!focusCalls;
            }
        }
        const auto restoreAt=GetTickCount64();
        while((IsIconic(target)||GetForegroundWindow()!=target)&&GetTickCount64()-restoreAt<1000){pump();Sleep(10);}
        const bool targetMinimized=IsIconic(target)!=FALSE;
        const bool targetMaximized=IsZoomed(target)!=FALSE;
        const bool targetForeground=GetForegroundWindow()==target;
        const bool restored=restoreWasMinimized&&!targetMinimized&&targetMaximized==maximized&&(forceOnly||
            (focusCalls==1&&pauseLandingRequests==1&&focusWhileMainMinimized&&targetForeground));
        std::cout<<(restored?"PASS ":"FAIL ")<<"resume handoff hides its owner before restoring the minimized owned window"
            <<" foreground="<<targetForeground<<"\n";
        if(!restored)std::cout<<"RESUME_HANDOFF_STATE wasMinimized="<<restoreWasMinimized
            <<" targetMinimized="<<targetMinimized<<" targetMaximized="<<targetMaximized
            <<" expectedMaximized="<<maximized<<" focusCalls="<<focusCalls
            <<" pauseLandingRequests="<<pauseLandingRequests<<" focusWhileMainMinimized="<<focusWhileMainMinimized
            <<" rejectedPosts="<<rejectedQuickPosts<<" rejectedTimers="<<rejectedQuickTimers
            <<" postDeferred="<<g_quickGamePostDeferred<<" retryAt="<<g_quickGameWindowRetryAt<<"\n";
        ok=ok&&restored;
        if(retiredResumeCarrier)
            std::cout<<(restored?"PASS ":"FAIL ")<<"automatically retired carrier does not drop resume focus\n";
        if((lateRestore||testBoundedRestore)&&restored){
            ShowWindowAsync(target,SW_MINIMIZE);
            auto until=[&](auto predicate){
                const auto end=GetTickCount64()+1000;
                do {pump();if(predicate())return true;Sleep(5);}while(GetTickCount64()<end);
                return false;
            };
            const bool iconic=until([&]{return IsIconic(target)&&IsWindowVisible(target);});
            ResetEvent(enteredEvent);ResetEvent(releaseEvent);
            const bool blocked=iconic&&PostMessageW(target,WM_APP+1,0,0)&&
                WaitForSingleObject(enteredEvent,1000)==WAIT_OBJECT_0;
            unsigned checks=0;
            bool reopened=false;
            if(blocked){
                auto reopen=[&]{
                    ShowWindow(g_hwnd,SW_RESTORE);
                    SetForegroundWindow(g_hwnd);
                    ++g_quickGamePresentation;
                    reopened=GetForegroundWindow()==g_hwnd&&IsIconic(target);
                };
                if(testBoundedRestore){
                    bool delivered=true;
                    const auto epoch=g_quickGamePresentation.load();
                    // Wait until the production restore reaches its last guard,
                    // then reopen before the blocked game can process the send.
                    std::atomic<unsigned> guards{0};
                    std::thread send([&]{delivered=ymcc::confirmQuickGameForeground(target,[&]{
                        const bool current=g_quickGamePresentation==epoch;
                        ++guards;
                        return current;
                    });});
                    const bool attempted=until([&]{return guards>=2;});
                    reopen();
                    send.join();
                    checks=attempted&&!delivered?2:0;
                }else if(placement){
                    WINDOWPLACEMENT wp{sizeof(wp)};
                    if(GetWindowPlacement(target,&wp)){
                        wp.flags|=WPF_ASYNCWINDOWPLACEMENT;
                        wp.showCmd=SW_SHOWNOACTIVATE;
                        if(SetWindowPlacement(target,&wp)) checks=2;
                        reopen();
                    }
                }else{
                    // The second guard runs after SW_RESTORE was submitted and
                    // before either z-order or explicit foreground is requested.
                    (void)ymcc::requestWindowForegroundAsync(target,[&]{
                        if(++checks==1)return true;
                        reopen();
                        return false;
                    });
                }
            }
            SetEvent(releaseEvent);
            const bool processed=until([&]{return !IsIconic(target);});
            const bool stole=processed&&until([&]{return GetForegroundWindow()==target;});
            const bool observed=blocked&&checks==2&&reopened&&(testBoundedRestore?!processed&&!stole:processed);
            std::cout<<"LATE_RESTORE_OBSERVATION placement="<<placement<<" bounded="<<testBoundedRestore<<" observed="<<observed
                <<" foregroundStolen="<<stole<<"\n";
            ok=ok&&observed;
        }
        if(deferred){
            const bool recovered=rejectedQuickPosts==2&&rejectedQuickTimers>=1&&!g_quickGamePostDeferred&&
                !g_quickGameWindowRetryAt&&restored&&minimized;
            std::cout<<(recovered?"PASS ":"FAIL ")<<"rejected post and timer use ordinary window delivery, not the power message\n";
            ok=ok&&recovered;
        }
        if(ownedCarrier){DestroyWindow(ownedCarrier);ownedCarrier=nullptr;}
        if(g_hwnd)DestroyWindow(g_hwnd);
    }
    SetEvent(releaseEvent);if(target)PostMessageW(target,WM_CLOSE,0,0);
    DWORD exitWait=WaitForSingleObject(pi.hProcess,3000);
    if(exitWait!=WAIT_OBJECT_0){TerminateProcess(pi.hProcess,9);ok=false;} // exclusively the child created above
    // The window handle is now invalid; the same shared production probe fails safely.
    if(ymcc::resumeWindowResponds(target)){std::cout<<"FAIL exited fixture probe\n";ok=false;}
    else std::cout<<"PASS exited fixture window is skipped\n";
    KillTimer(ui,1);DestroyWindow(ui);CloseHandle(pi.hThread);CloseHandle(pi.hProcess);
    UnmapViewOfFile(shared);CloseHandle(mapping);CloseHandle(enteredEvent);CloseHandle(releaseEvent);
    std::cout<<"owned Win32 resume-focus fixture: "<<(ok?"PASS":"FAIL")<<" (no sleep/real game touched)\n";
    return ok?0:1;
}
