// Real USER/GDI windows on a private desktop. Never switches the visible
// desktop, loads controllers, runs the product, or sends system-wide input.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <string_view>
#include <utility>
static HWND simulatedForeground=nullptr;
static void (*onFirstPlacementCheck)() noexcept=nullptr;
static bool firstPlacementCheckPending=false;
static HWND testForeground() noexcept {
    if(std::exchange(firstPlacementCheckPending,false)&&onFirstPlacementCheck)
        std::exchange(onFirstPlacementCheck,nullptr)();
    return simulatedForeground;
}
static unsigned rejectLayeredSubmissions=0;
static HWND rejectStackRaise=nullptr;
static HWND overtakeStackRaise=nullptr;
static HWND hideMonitorDuringStackRaise=nullptr;
static bool stackRaiseOvertaken=false;
static bool overtakeFirstShow=false;
static bool firstShowOvertaken=false;
static HWND firstShowPeer=nullptr;
static bool firstShowPeerPromoted=false;
static void promoteDuringFirstSubmission(HWND display) noexcept {
    if(!firstShowPeer||IsWindowVisible(display))return;
    RECT r{};
    const auto peer=std::exchange(firstShowPeer,nullptr);
    if(!GetWindowRect(display,&r)||!SetWindowPos(peer,HWND_TOPMOST,r.left,r.top,r.right-r.left,r.bottom-r.top,
        SWP_NOACTIVATE|SWP_SHOWWINDOW))return;
    firstShowPeerPromoted=GetWindow(display,GW_HWNDPREV)==peer;
}
static BOOL testSetWindowPos(HWND window,HWND after,int x,int y,int w,int h,UINT flags){
    if(window==rejectStackRaise&&after==HWND_TOPMOST&&(flags&~SWP_SHOWWINDOW)==(SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE)){
        rejectStackRaise=nullptr;
        SetLastError(ERROR_ACCESS_DENIED);
        return FALSE;
    }
    const auto moved=SetWindowPos(window,after,x,y,w,h,flags);
    if(moved&&onFirstPlacementCheck&&after==HWND_TOPMOST&&flags==(SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_SHOWWINDOW)){
        wchar_t name[40]{};
        if(GetClassNameW(window,name,40)&&std::wstring_view(name)==L"YeManGamepadStatus")firstPlacementCheckPending=true;
    }
    if(moved&&overtakeFirstShow&&after==HWND_TOPMOST&&flags==(SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_SHOWWINDOW)){
        wchar_t name[40]{};
        if(GetClassNameW(window,name,40)&&std::wstring_view(name)==L"YeManGamepadStatus"){
            overtakeFirstShow=false;
            if(simulatedForeground&&SetWindowPos(simulatedForeground,HWND_TOPMOST,0,0,0,0,flags))
                firstShowOvertaken=GetWindow(window,GW_HWNDPREV)==simulatedForeground;
        }
    }
    if(moved&&window==overtakeStackRaise&&after==HWND_TOPMOST&&(flags&~SWP_SHOWWINDOW)==(SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE)){
        overtakeStackRaise=nullptr;
        if(const auto monitor=std::exchange(hideMonitorDuringStackRaise,nullptr))ShowWindow(monitor,SW_HIDE);
        if(simulatedForeground&&SetWindowPos(simulatedForeground,HWND_TOPMOST,0,0,0,0,flags))
            stackRaiseOvertaken=GetWindow(window,GW_HWNDPREV)==simulatedForeground;
    }
    if(moved&&firstShowPeer&&flags==(SWP_NOZORDER|SWP_NOACTIVATE)){
        wchar_t name[40]{};
        if(GetClassNameW(window,name,40)&&std::wstring_view(name)==L"YeManGamepadStatus")promoteDuringFirstSubmission(window);
    }
    return moved;
}
static BOOL testLayeredSubmission(HWND window,HDC destination,POINT* point,SIZE* size,HDC source,
    POINT* offset,COLORREF key,BLENDFUNCTION* blend,DWORD flags){
    if(rejectLayeredSubmissions){--rejectLayeredSubmissions;return FALSE;}
    const auto submitted=UpdateLayeredWindow(window,destination,point,size,source,offset,key,blend,flags);
    if(submitted)promoteDuringFirstSubmission(window);
    return submitted;
}
#define GetForegroundWindow testForeground
#define SetWindowPos testSetWindowPos
#define UpdateLayeredWindow testLayeredSubmission
#include "monitor_gamepad_overlay.h"
#undef UpdateLayeredWindow
#undef SetWindowPos
#undef GetForegroundWindow
#include <iostream>
#include <stdexcept>
#include <string>

namespace {
using namespace ymcc::monitorgamepad;
using ymcc::huddrag::Position;
unsigned checks=0, posts=0, timerMessages=0, commits=0;
struct Receipt {DisplayReceipt stage;PowerScope scope;DisplayPath path;};
std::array<Receipt,128> receipts{};
size_t receiptCount=0;
PowerScope admitted{3,4,5};
std::uint64_t dragPublicationRevision=0;
bool revokeOnShowFailure=false;
void recordDisplay(DisplayReceipt stage,const PowerScope& scope,DisplayPath path) noexcept {
    if(receiptCount<receipts.size())receipts[receiptCount++]={stage,scope,path};
    if(stage==DisplayReceipt::ShowFailed&&std::exchange(revokeOnShowFailure,false))++admitted[1];
}
Overlay* active=nullptr;
Position saved{};
std::uint64_t prior=0;

void check(bool pass,const char* label){
    ++checks;
    if(!pass)throw std::runtime_error(std::string(label)+" (Win32 "+std::to_string(GetLastError())+")");
}
bool current(const PowerScope& scope) noexcept {return scope==admitted;}
ymcc::sleeppower::RevocationMirrors dragRevocations;
int readDragPower(ymcc::sleeppower::SharedPowerV1* power,std::uint32_t bytes){
    if(bytes!=sizeof(*power)||!admitted[0])return 0;
    *power={};power->generation=admitted[0];power->suspendSerial=admitted[1];power->observedNotificationSequence=admitted[2];
    power->publicationRevision=dragPublicationRevision;
    power->flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;return 1;
}
DragPowerPermit observeDrag(const PowerScope& scope) noexcept {
    ymcc::sleeppower::SharedPowerV1 power;
    if(!current(scope)||!ymcc::sleeppower::capturePower(readDragPower,power))return {};
    return {dragRevocations.observe(readDragPower,power),power.publicationRevision};
}
bool commit(const Position& p,std::uint64_t from,const PowerScope& scope,const DragPowerPermit& permit){
    check(scope==admitted&&!permit.cancelled(),"real HWND drag lost its admitted scope");saved=p;prior=from;++commits;return true;
}
bool dragCurrent(const PowerScope& scope,const DragPowerPermit& permit) noexcept {
    return current(scope)&&permit.currentFor(dragPublicationRevision);
}
LRESULT CALLBACK ownerProc(HWND hwnd,UINT msg,WPARAM w,LPARAM l){
    if(msg==kPaintMessage){++posts;if(active)active->present(hwnd,[](auto,Appearance){return std::uint8_t{};});return 0;}
    if(msg==WM_TIMER){++timerMessages;return 0;}
    return DefWindowProcW(hwnd,msg,w,l);
}

struct Desktop {
    HDESK old=GetThreadDesktop(GetCurrentThreadId()),desk=nullptr;
    void open(){
        const auto name=L"YMCC_GamepadStatusTest_"+std::to_wstring(GetCurrentProcessId());
        desk=CreateDesktopW(name.c_str(),nullptr,nullptr,0,GENERIC_ALL,nullptr);
        check(desk&&desk!=old&&SetThreadDesktop(desk)!=FALSE,"attach only this thread to the hidden desktop");
    }
    bool retire() noexcept {
        if(!desk)return true;
        const bool restored=GetThreadDesktop(GetCurrentThreadId())==old||SetThreadDesktop(old)!=FALSE;
        const bool closed=CloseDesktop(desk)!=FALSE;
        desk=nullptr;return restored&&closed;
    }
    ~Desktop(){retire();}
};
struct App {
    HWND owner=nullptr;
    ULONG_PTR gdiplus=0;
    Overlay overlay;
    const bool expectComposition;
    App(DisplayPath path,bool expect):overlay(observeDrag,path,recordDisplay,dragCurrent),expectComposition(expect){}
    ~App(){overlay.setEnabled(false);active=nullptr;if(owner)DestroyWindow(owner);if(gdiplus)Gdiplus::GdiplusShutdown(gdiplus);}
    void open(){
        Gdiplus::GdiplusStartupInput input;
        check(Gdiplus::GdiplusStartup(&gdiplus,&input,nullptr)==Gdiplus::Ok,"GDI+ startup");
        const auto monitor=MonitorFromPoint(POINT{},MONITOR_DEFAULTTOPRIMARY);
        MONITORINFO info{sizeof(info),{},{},0};
        check(GetMonitorInfoW(monitor,&info)!=FALSE,"work area on hidden desktop");
        const RECT r=info.rcWork;
        WNDCLASSW cls{};cls.hInstance=GetModuleHandleW(nullptr);cls.lpszClassName=L"YMCC_GamepadStatusTestOwner";cls.lpfnWndProc=ownerProc;
        check(RegisterClassW(&cls)!=0,"register test owner");
        owner=CreateWindowExW(WS_EX_NOACTIVATE,cls.lpszClassName,L"test target",WS_POPUP,
            r.left,r.top,r.right-r.left,r.bottom-r.top,nullptr,nullptr,cls.hInstance,nullptr);
        check(owner!=nullptr,"create test owner");
        active=&overlay;ShowWindow(owner,SW_SHOWNOACTIVATE);
    }
};
void pump(){
    MSG msg{};unsigned handled=0;
    while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)){
        if(++handled>512||msg.message==WM_QUIT)throw std::runtime_error("unexpected private desktop message flood/quit");
        if(msg.message==WM_TIMER)++timerMessages;
        DispatchMessageW(&msg);
    }
}
HWND window(const wchar_t* cls){
    const HWND h=FindWindowW(cls,nullptr);
    if(h){DWORD pid=0;GetWindowThreadProcessId(h,&pid);check(pid==GetCurrentProcessId(),"exact private owner identity");}
    return h;
}
HWND visual(){return window(L"YeManGamepadStatus");}
HWND input(){return window(L"YeManGamepadStatusDrag");}
RECT rectangle(HWND hwnd){RECT r{};check(hwnd&&GetWindowRect(hwnd,&r)!=FALSE,"read real HWND rectangle");return r;}
POINT filledButton(const RECT& r){
    const auto& tile=artwork::sprites[A];
    return {r.left+MulDiv(tile.x+tile.w/2,r.right-r.left,artwork::width),r.top+MulDiv(tile.y+tile.h/2,r.bottom-r.top,artwork::height)};
}
void quietBetweenUpdates(){
    const auto count=posts;
    const auto waited=MsgWaitForMultipleObjectsEx(0,nullptr,300,QS_ALLINPUT,MWMO_INPUTAVAILABLE);
    check(waited==WAIT_TIMEOUT,"stationary private window woke without input");
    check(posts==count&&timerMessages==0,"stationary private window queued a timer or present");
}
[[maybe_unused]] unsigned seeds=0;
[[maybe_unused]] Frame seedGamepadStatusFrame(const PowerScope&) noexcept {++seeds;return {};}
#ifdef YMCC_GAMEPAD_STATUS_POWER_PROJECTION
#include "gamepad_status_power_projection.h"
#else
static void projectOverlayPower(Overlay& overlay,HWND owner,const PowerScope& scope,std::uint64_t revision=0){overlay.reconcilePower(owner,scope,seedGamepadStatusFrame,revision);}
#endif
struct LateGame {
    HWND window=CreateWindowExW(WS_EX_NOACTIVATE,L"STATIC",L"test late game",WS_POPUP,0,0,1,1,
        nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);
    ~LateGame(){simulatedForeground=nullptr;if(window)DestroyWindow(window);}
    void promote(const RECT& r){
        check(window&&SetWindowPos(window,HWND_TOPMOST,r.left,r.top,r.right-r.left,r.bottom-r.top,
            SWP_NOACTIVATE|SWP_SHOWWINDOW),"promote private peer without activation");
    }
};
constexpr wchar_t peerClass[]=L"YMCC_GamepadStackTestPeer";
constexpr UINT peerReorder=WM_APP+17;
std::wstring desktopName(){
    wchar_t name[128]{};
    if(!GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()),UOI_NAME,name,sizeof(name),nullptr))return {};
    return name;
}
LRESULT CALLBACK peerProc(HWND h,UINT msg,WPARAM w,LPARAM l){
    if(msg==peerReorder){
        if(!SetWindowPos(h,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_SHOWWINDOW))return 0;
        NotifyWinEvent(EVENT_OBJECT_SHOW,h,OBJID_WINDOW,CHILDID_SELF);return 1;
    }
    if(msg==WM_DESTROY){PostQuitMessage(0);return 0;}
    return DefWindowProcW(h,msg,w,l);
}
int runStackPeer(){
    const auto name=desktopName();
    if(!name.starts_with(L"YMCC_GamepadStatusTest_")||name==L"YMCC_GamepadStatusTest_"+std::to_wstring(GetCurrentProcessId()))return 2;
    WNDCLASSW cls{};cls.hInstance=GetModuleHandleW(nullptr);cls.lpszClassName=peerClass;cls.lpfnWndProc=peerProc;
    if(!RegisterClassW(&cls)||!CreateWindowExW(WS_EX_NOACTIVATE,peerClass,L"test peer",WS_POPUP,
        0,0,1,1,nullptr,nullptr,cls.hInstance,nullptr))return 3;
    MSG msg{};BOOL rc=0;while((rc=GetMessageW(&msg,nullptr,0,0))>0)DispatchMessageW(&msg);
    return rc<0?4:0;
}
struct EventPeer {
    HANDLE process=nullptr;
    HWND window=nullptr;
    ~EventPeer(){
        simulatedForeground=nullptr;
        if(!process)return;
        if(window)PostMessageW(window,WM_CLOSE,0,0);
        if(WaitForSingleObject(process,1000)==WAIT_TIMEOUT){TerminateProcess(process,90);WaitForSingleObject(process,1000);}
        CloseHandle(process);
    }
    void open(const RECT& bounds){
        auto desk=desktopName();check(desk.starts_with(L"YMCC_GamepadStatusTest_"),"only spawn peer on the private test desktop");
        wchar_t exe[32768]{};const auto length=GetModuleFileNameW(nullptr,exe,32768);
        check(length&&length<32768,"resolve fixture binary for peer");
        auto command=L"\""+std::wstring(exe)+L"\" --stack-event-peer";
        STARTUPINFOW start{};start.cb=sizeof(start);start.lpDesktop=desk.data();PROCESS_INFORMATION info{};
        check(CreateProcessW(exe,command.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,nullptr,nullptr,&start,&info),"launch private event peer");
        process=info.hProcess;CloseHandle(info.hThread);
        const auto deadline=GetTickCount64()+2000;
        while(GetTickCount64()<deadline&&WaitForSingleObject(process,10)==WAIT_TIMEOUT){
            const auto candidate=FindWindowW(peerClass,nullptr);DWORD pid=0;
            if(candidate&&GetWindowThreadProcessId(candidate,&pid)&&pid==info.dwProcessId){window=candidate;break;}
        }
        check(window&&SetWindowPos(window,nullptr,bounds.left,bounds.top,bounds.right-bounds.left,bounds.bottom-bounds.top,
            SWP_NOZORDER|SWP_NOACTIVATE),"bind exact peer HWND and overlap");
    }
    void retire(){
        check(PostMessageW(window,WM_CLOSE,0,0)&&WaitForSingleObject(process,2000)==WAIT_OBJECT_0,"cross-process event peer must exit naturally");
        DWORD status=1;check(GetExitCodeProcess(process,&status)&&status==0,"peer normal exit");
        CloseHandle(process);process=nullptr;window=nullptr;simulatedForeground=nullptr;
    }
};
void checkEventRecovery(HWND display,const RECT& bounds){
    EventPeer peer;peer.open(bounds);simulatedForeground=peer.window;
    const auto before=posts;
    DWORD_PTR receipt=0;
    check(SendMessageTimeoutW(peer.window,peerReorder,0,0,SMTO_ABORTIFHUNG,1000,&receipt)&&receipt==1,"peer submitted the show/reorder event");
    check(ymcc::hudstack::overlappingForeground(display,peer.window)==peer.window,"peer must overlap the stationary mapping");
    const auto deadline=GetTickCount64()+1000;
    while(posts==before&&GetTickCount64()<deadline){MsgWaitForMultipleObjectsEx(0,nullptr,20,QS_ALLINPUT,MWMO_INPUTAVAILABLE);pump();}
    check(posts>before&&!ymcc::hudstack::foregroundOccludes(display,peer.window),
        "real cross-process WinEvent must trigger display maintenance without a monitor frame or input");
    peer.retire();pump();
}
void runStack(App& app){
    namespace stack=ymcc::hudstack;
    auto& overlay=app.overlay;
    overlay.useDesktopStack();
    overlay.configure(app.owner,true,{.18,.22,true,false,40},commit,current);
    LateGame game;
    const HWND previousFocus=GetForegroundWindow();
    const auto retiredScope=admitted;
    const auto beforePlacement=receiptCount;
    onFirstPlacementCheck=[]() noexcept {++admitted[1];};
    projectOverlayPower(overlay,app.owner,retiredScope);pump();
    check(!onFirstPlacementCheck&&admitted!=retiredScope,"the suspend serial changed during first placement confirmation");
    check(!visual()&&!input(),"first placement must retire both windows when its power scope expires");
    for(auto i=beforePlacement;i<receiptCount;++i)
        check(receipts[i].stage!=DisplayReceipt::FirstFrame,"revoked placement must not report a first frame");
    firstShowPeer=simulatedForeground=game.window;
    firstShowPeerPromoted=false;
    projectOverlayPower(overlay,app.owner,admitted);pump();
    const HWND display=visual(),drag=input();
    check(display&&drag,"current Ready must draw the neutral mapping without input");
    check(firstShowPeerPromoted&&!firstShowPeer,"test peer must take TOPMOST during hidden submission");
    check(!stack::foregroundOccludes(display,game.window)&&GetWindow(display,GW_HWNDPREV)==drag&&
        GetForegroundWindow()==previousFocus,"first visible mapping must take TOPMOST without changing focus");
    const RECT bounds=rectangle(display);
    simulatedForeground=nullptr;game.promote(bounds);
    check(stack::foregroundOccludes(display,game.window),"test baseline: promoted game must actually occlude the display");
    const auto before=posts;
    overlay.checkDesktopStack();pump();
    check(posts==before&&stack::foregroundOccludes(display,game.window),"an unrelated TOPMOST window must not trigger maintenance");
    simulatedForeground=game.window;
    game.promote({bounds.right+20,bounds.top,bounds.right+40,bounds.bottom});
    overlay.checkDesktopStack();pump();
    check(posts==before,"non-overlapping foreground must not trigger maintenance");
    game.promote(bounds);
    for(int i=0;i<100;++i)overlay.checkDesktopStack();
    pump();
    check(posts==before+1&&!stack::foregroundOccludes(display,game.window)&&visual()==display&&input()==drag&&
        IsWindowVisible(display),"stationary controller must repair late TOPMOST occlusion exactly once");
    check(GetForegroundWindow()==previousFocus&&GetWindow(display,GW_HWNDPREV)==drag,
        "repair must leave game focus unchanged and the drag window above the display");
    overlay.checkDesktopStack();pump();
    check(posts==before+1,"healthy Z-order must not keep posting on the monitor cadence");
    checkEventRecovery(display,bounds);
    simulatedForeground=game.window;
    quietBetweenUpdates();
    SendMessageW(drag,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(20,20));
    check(overlay.hasPointerContact(),"sleep test must start with an active drag");
    game.promote(bounds);overlay.checkDesktopStack();
    const auto savedCount=commits;
    projectOverlayPower(overlay,app.owner,{});pump();
    check(!visual()&&!input()&&!overlay.hasPointerContact()&&commits==savedCount,
        "sleep must retire queued repair and the previous drag without saving");
    ++admitted[1];projectOverlayPower(overlay,app.owner,admitted);pump();
    check(visual()&&input(),"post-sleep Ready must recover neutral mapping while the controller is stationary");
    game.promote(rectangle(visual()));overlay.checkDesktopStack();
    overlay.setEnabled(false);pump();overlay.checkDesktopStack();pump();
    check(!visual()&&!input()&&!timerMessages,"turning off must retire queued repair and leave no timer");
}
void runCompositionVisibilityLoss(App& app){
    auto& overlay=app.overlay;
    LateGame monitor;monitor.promote({0,0,32,32});
    overlay.configure(app.owner,true,{.18,.22,true,true,40},commit,current);
    projectOverlayPower(overlay,app.owner,admitted);pump();
    const auto isComposition=[](HWND h){return h&&IsWindowVisible(h)&&
        (GetWindowLongPtrW(h,GWL_EXSTYLE)&WS_EX_NOREDIRECTIONBITMAP);};
    const auto display=visual();
    check(isComposition(display),"visibility selftest requires the real composition surface");
    check(DestroyWindow(display)&&!IsWindow(display),"destroy a composition HWND without input");
    const auto lostPosts=posts;
    overlay.checkDesktopStack(monitor.window);pump();
    check(isComposition(visual())&&posts==lostPosts+1,"lost composition HWND must recover in one monitor placement");

    ++admitted[1];projectOverlayPower(overlay,app.owner,admitted);pump();
    const auto next=visual();
    check(isComposition(next),"fresh scope must re-arm the composition surface");
    ShowWindow(next,SW_HIDE);
    const auto beforeRevocation=posts;
    revokeOnShowFailure=true;
    overlay.checkDesktopStack(monitor.window);pump();
    check(!revokeOnShowFailure&&!visual()&&posts==beforeRevocation,
        "permit superseded during loss cleanup must not queue a replacement frame");
    projectOverlayPower(overlay,app.owner,admitted);pump();
    check(isComposition(visual()),"new Ready must recover after the rejected old placement");
    overlay.setEnabled(false);pump();
}
void runFallback(App& app){
    auto& overlay=app.overlay;
    overlay.useDesktopStack();
    overlay.configure(app.owner,true,{.18,.22,true,false,40},commit,current);
    LateGame game;
    const auto expectFallback=[&]{
        const HWND h=visual();
        check(h&&input()&&IsWindowVisible(h)&&!(GetWindowLongPtrW(h,GWL_EXSTYLE)&WS_EX_NOREDIRECTIONBITMAP),
            "failed composition must retire its HWND and show the layered bitmap");
    };
    projectOverlayPower(overlay,app.owner,admitted);pump();
    expectFallback();
    check(posts==2,"composition failure may queue only one retry for the current frame");
    quietBetweenUpdates();
    projectOverlayPower(overlay,app.owner,{});pump();
    check(!visual()&&!input(),"sleep must retire the fallback display and drag HWND");
    firstShowPeer=simulatedForeground=game.window;
    firstShowPeerPromoted=false;
    ++admitted[1];projectOverlayPower(overlay,app.owner,admitted);pump();
    expectFallback();
    check(firstShowPeerPromoted&&!firstShowPeer,"post-sleep peer must take TOPMOST during fallback submission");
    check(!ymcc::hudstack::foregroundOccludes(visual(),game.window)&&GetWindow(visual(),GW_HWNDPREV)==input(),
        "post-sleep fallback must take TOPMOST on its first visible frame");
    check(posts==4,"new ready scope gets a new composition attempt, with one fallback");
    overlay.setEnabled(false);pump();
    check(!visual()&&!input(),"OFF must retire all fallback windows");
}
void runDesktopRecovery(App& app){
    auto& overlay=app.overlay;
    LateGame monitor;monitor.promote({0,0,32,32});
    const auto start=receiptCount;
    const auto failedPosts=posts;
    rejectLayeredSubmissions=1;
    overlay.configure(app.owner,true,{.18,.22,true,false,40},commit,current);
    projectOverlayPower(overlay,app.owner,admitted);pump();
    check(posts==failedPosts+2&&overlay.needsDesktopRecovery()&&!visual()&&!input(),"two failed carriers leave a bounded desktop recovery pending");
    check(receiptCount==start+3&&receipts[start].stage==DisplayReceipt::Admitted&&
        receipts[start+1].stage==DisplayReceipt::CompositionFallback&&receipts[start+1].path==DisplayPath::DesktopComposition&&
        receipts[start+2].stage==DisplayReceipt::SubmitFailed&&receipts[start+2].path==DisplayPath::Layered,
        "failure receipts must distinguish composition and layered submission");
    overlay.checkDesktopStack();overlay.offer(app.owner,Frame{true,false,1},admitted);pump();
    check(posts==failedPosts+2&&!visual(),"hidden monitor and ordinary input must not restart failed mapping");
    overlay.checkDesktopStack(monitor.window);overlay.checkDesktopStack(monitor.window);pump();
    check(posts==failedPosts+3&&visual()&&input()&&!overlay.needsDesktopRecovery(),"visible monitor must retry and restore the failed mapping exactly once");
    check(receiptCount==start+5&&receipts[start+3].stage==DisplayReceipt::DesktopRetry&&
        receipts[start+4].stage==DisplayReceipt::FirstFrame&&receipts[start+4].scope==admitted&&
        receipts[start+4].path==DisplayPath::Layered,"first-frame receipt must use the successful retry scope and carrier");
    projectOverlayPower(overlay,app.owner,{});pump();
    check(receiptCount==start+6&&receipts[start+5].stage==DisplayReceipt::Withdrawn&&receipts[start+5].scope==admitted&&
        !visual()&&!input(),"withdrawal receipt must name the retired scope after its windows close");

    ++admitted[1];rejectLayeredSubmissions=2;
    projectOverlayPower(overlay,app.owner,admitted);pump();
    check(overlay.needsDesktopRecovery(),"new Ready must allow a new bounded retry");
    overlay.checkDesktopStack(monitor.window);pump();
    const auto terminalPosts=posts;
    for(int i=0;i<6;++i){overlay.checkDesktopStack(monitor.window);pump();}
    check(posts==terminalPosts&&!visual()&&!input()&&!overlay.needsDesktopRecovery(),"persistent failure must exhaust the one-retry budget");

    ++admitted[1];rejectLayeredSubmissions=1;
    projectOverlayPower(overlay,app.owner,admitted);pump();
    const auto stalePosts=posts;
    ++admitted[1];overlay.checkDesktopStack(monitor.window);pump();
    check(posts==stalePosts&&!visual()&&!input(),"visible monitor must not retry a revoked scope");
    rejectLayeredSubmissions=1;projectOverlayPower(overlay,app.owner,admitted);pump();
    overlay.checkDesktopStack(monitor.window);overlay.setEnabled(false);pump();
    check(!visual()&&!input()&&!timerMessages,"OFF must suppress an already queued desktop retry");
}
void run(App& app){
#ifdef YMCC_GAMEPAD_STATUS_POWER_PROJECTION
    {
        struct Sink {
            unsigned frames=0;
            bool enabled() const noexcept{return true;}
            Frame last{};
            InputEpoch epoch{};
            void offer(HWND,const Frame& value,const PowerScope&,InputEpoch source){last=value;epoch=source;++frames;}
        } sink;
        using namespace ymcc::sleeppower;
        SharedPowerV1 original;
        original.generation=11;original.suspendSerial=4;original.observedNotificationSequence=8;
        original.publicationRevision=19;original.flags=kKnown|kHardwareAllowed;
        auto live=original;
        std::array<XINPUT_GAMEPAD,4> pads{};
        std::array<bool,4> guides{};
        pads[0].wButtons=XINPUT_GAMEPAD_A;
        const auto project=[&](bool known=true,DWORD mask=1,DWORD primary=0,bool priority=false,bool stable=true){
            const auto [scope, publication] = projectReadReceipt(sink,nullptr,known,original,
                [&](const auto& p){return samePowerRevocation(p,live);},pads,guides,mask,primary,priority,stable);
            check(publication==(scope[0]?original.publicationRevision:0),
                "sample receipt must carry its originating publication or zero when retired");
            return scope;
        };
        ++live.publicationRevision;
        check(project()==PowerScope{11,4,8}&&sink.frames==1&&sink.last.pressed==(1u<<A),"publication metadata must not retire a current sample");
        ++live.suspendSerial;
        check(project()==PowerScope{}&&sink.frames==1,"old read must not publish across Ready-to-Ready suspend serial change");
        live=original;++live.observedNotificationSequence;
        check(project()==PowerScope{}&&sink.frames==1,"old read must not publish across notification ingress");
        live=original;live.flags|=kNotificationPending;
        check(project()==PowerScope{}&&sink.frames==1,"pending power must reject the completed read");
        live=original;
        check(project(false)==PowerScope{}&&sink.frames==1,"unknown start must not borrow current Ready");

        pads[0]={};pads[1].wButtons=XINPUT_GAMEPAD_B;
        pads[1].bLeftTrigger=127;pads[1].sThumbRX=32767;guides[1]=true;
        project(true,3);
        const auto external=Frame{true,true,(1u<<B)|(1u<<LT),{0,0,9,0},0};
        const auto idle=Frame{true,false,0,{},0};
        check(sink.last==external,"dual-controller mode must display the active second slot as one complete frame");
        check(sink.epoch==InputEpoch{9,4},"queued frame must carry the actual controller topology and slot identity from the read");
        project(true,3,0,true);
        check(sink.last==idle,"external priority must preserve the existing selected route");
        project(true,2,1,true);
        check(sink.last==external,"an already selected external-priority route must still show its own input");
        pads[0].wButtons=XINPUT_GAMEPAD_A;
        project(true,3);
        check(sink.last.pressed==(1u<<A)&&!sink.last.guide&&sink.last.sticks==std::array<int,4>{},"simultaneous activity must retain the primary frame without mixing sources");
        pads[0]={};pads[1].wButtons=0;guides[1]=false;
        project(true,3);
        check(sink.last.pressed==(1u<<LT)&&sink.last.sticks[2]==9,"an external axis or trigger must select the secondary slot without a digital button");
        pads[1].bLeftTrigger=0;pads[1].sThumbRX=0;guides[1]=true;
        project(true,3);
        check(sink.last.guide&&sink.last.pressed==0,"Guide alone must select its originating slot");
        project(true,1);
        check(sink.last==idle,"disconnect or exclusion must clear the secondary slot even if its old state is still held");
        project(true,3,0,false,false);
        check(sink.last==Frame{}&&sink.epoch==InputEpoch{},"topology changing during a read must clear the retired frame");
        project(true,0);
        check(sink.last==Frame{},"neither controller available must leave a neutral frame");
    }
#endif
    auto& overlay=app.overlay;
    XINPUT_GAMEPAD pad{};pad.wButtons=XINPUT_GAMEPAD_A;
    const auto frame=project(true,pad,false,0);
    const Position locked{.18,.22,true,true,7};
    overlay.offer(app.owner,frame,admitted);pump();
    check(!posts&&!visual()&&!input(),"opt-out did not stay invisible");
    overlay.configure(app.owner,true,locked,commit,current);
    for(int i=0;i<300;++i)overlay.offer(app.owner,frame,admitted);
    pump();
    const HWND display=visual();
    check(posts==1&&display&&IsWindowVisible(display)&&!input(),"coalesced first frame creates only the locked display");
    check(!IsWindowEnabled(display)&&(GetWindowLongPtrW(display,GWL_EXSTYLE)&
        (WS_EX_LAYERED|WS_EX_NOACTIVATE|WS_EX_TRANSPARENT|WS_EX_TOPMOST))==
        (WS_EX_LAYERED|WS_EX_NOACTIVATE|WS_EX_TRANSPARENT|WS_EX_TOPMOST),"locked display is disabled, passive, layered and topmost");
    BYTE alpha=0;DWORD flags=0;
    check(bool(GetWindowLongPtrW(display,GWL_EXSTYLE)&WS_EX_NOREDIRECTIONBITMAP)==app.expectComposition&&
        (app.expectComposition?(GetLayeredWindowAttributes(display,nullptr,&alpha,&flags)&&alpha==255&&flags==LWA_ALPHA):
            !GetLayeredWindowAttributes(display,nullptr,&alpha,&flags)),"first frame must use the expected presentation carrier");
    const RECT start=rectangle(display);const POINT button=filledButton(start);
    check(WindowFromPoint(button)==app.owner,"hit target behind a lit controller button while locked");
    check(SendMessageW(display,WM_POINTERACTIVATE,0,0)==PA_NOACTIVATE,"display rejects pointer activation");
    TOUCH_HIT_TESTING_INPUT touch{};touch.pointerId=1;touch.point=button;
    touch.boundingBox={button.x-8,button.y-8,button.x+8,button.y+8};touch.nonOccludedBoundingBox=touch.boundingBox;
    const TOUCH_HIT_TESTING_PROXIMITY_EVALUATION skip{TOUCH_HIT_TESTING_PROXIMITY_FARTHEST,button};
    check(SendMessageW(display,WM_TOUCHHITTESTING,0,reinterpret_cast<LPARAM>(&touch))==PackTouchHitTestingProximityEvaluation(&touch,&skip),
        "display rejects touch proximity targeting, even on a lit pixel");
    for(int i=0;i<2048;++i)overlay.offer(app.owner,frame,admitted);
    pump();check(posts==1,"unchanged input posted another paint");
    quietBetweenUpdates();

    Position unlocked=locked;unlocked.locked=false;
    overlay.configure(app.owner,true,unlocked,commit,current);pump();
    const HWND drag=input();
    check(drag&&IsWindowVisible(drag)&&visual()==display&&WindowFromPoint(button)==drag,"unlock enables exactly the bounded drag window");
    check(SendMessageW(drag,WM_POINTERACTIVATE,0,0)==PA_NOACTIVATE,"drag window cannot take activation");
    SendMessageW(drag,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(-1,40));
    check(!overlay.hasPointerContact(),"out-of-bounds press started a drag");
    SendMessageW(drag,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(40,40));
    check(overlay.hasPointerContact()&&!GetCapture(),"same bounded mouse contact as the monitor; never captures USER mouse");
    SendMessageW(drag,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(61,60));
    SendMessageW(drag,WM_MOUSEMOVE,0,MAKELPARAM(40,40));
    const RECT canceled=rectangle(display);
    check(!overlay.hasPointerContact()&&EqualRect(&canceled,&start)&&!commits,"lost button-up rolls the preview back");
    SendMessageW(drag,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(40,40));
    SendMessageW(drag,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(61,60));
    check(overlay.hasPointerContact(),"revocation control must begin with an active contact");
    dragRevocations.revoke();
    SendMessageW(drag,WM_LBUTTONUP,0,MAKELPARAM(40,40));
    const RECT revoked=rectangle(display),revokedInput=rectangle(drag);
    check(!overlay.hasPointerContact()&&EqualRect(&revoked,&start)&&EqualRect(&revokedInput,&start)&&!commits,
        "late same-scope release saved or retained a revoked preview");
    SendMessageW(drag,WM_LBUTTONDBLCLK,MK_LBUTTON,MAKELPARAM(40,40));
    SendMessageW(drag,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(82,74));
    const RECT moved=rectangle(display),movedDrag=rectangle(drag);
    check(moved.left==start.left+42&&moved.top==start.top+34&&EqualRect(&moved,&movedDrag)&&!commits,"drag preview moved both native surfaces without saving");
    SendMessageW(drag,WM_LBUTTONUP,0,MAKELPARAM(45,47));
    const RECT released=rectangle(display),releasedDrag=rectangle(drag);
    check(released.left==moved.left+5&&released.top==moved.top+7&&EqualRect(&released,&releasedDrag),
        "last coalesced movement on UP must move both native surfaces");
    check(commits==1&&saved.placed&&saved.revision>prior&&prior==locked.revision&&!GetCapture(),"button-up committed the new position once without capturing mouse");
    saved.locked=true;
    overlay.configure(app.owner,true,saved,commit,current);pump();
    check(!IsWindow(drag)&&visual()==display&&WindowFromPoint(filledButton(released))==app.owner,"relocking retires input, keeps the float, and restores hit-through");
    quietBetweenUpdates();

    const auto beforeDisconnect=posts;
    overlay.offer(app.owner,{},admitted);pump();
    check(posts==beforeDisconnect+1&&visual()==display&&IsWindowVisible(display)&&!input(),
        "disconnect must clear input highlights without closing the locked display");
    quietBetweenUpdates();
    overlay.offer(app.owner,frame,admitted);pump();
    const auto restored=rectangle(visual());
    check(visual()==display&&EqualRect(&restored,&released),"reconnect must retain the same window and committed placement");
    pad.wButtons=XINPUT_GAMEPAD_X;
    overlay.offer(app.owner,project(true,pad,false,0),admitted);
    ++admitted[2];pump();
    check(!visual()&&!input(),"stale queued frame cannot survive a power scope advance");
    overlay.offer(app.owner,{},admitted);pump();
    const HWND refreshed=visual();
    check(refreshed!=nullptr,"fresh power scope can show a neutral frame without new input");
    const auto beforeLateReady=posts;
    projectOverlayPower(overlay,app.owner,admitted);pump();
    check(visual()==refreshed&&IsWindowVisible(refreshed)&&posts==beforeLateReady,
        "late delivery of current Ready wiped an already-current neutral overlay");
    Position refreshedPlacement=saved;refreshedPlacement.locked=false;
    overlay.configure(app.owner,true,refreshedPlacement,commit,current);pump();
    const HWND refreshedDrag=input();
    check(refreshedDrag!=nullptr,"current Ready has a matching drag window");
    const auto beforeLateReadyCommit=commits;
    SendMessageW(refreshedDrag,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(20,20));
    check(overlay.hasPointerContact(),"current Ready drag starts before the late projection");
    projectOverlayPower(overlay,app.owner,admitted);
    check(overlay.hasPointerContact()&&input()==refreshedDrag&&visual()==refreshed&&commits==beforeLateReadyCommit,
        "late matching Ready changed the current contact or its windows");
    projectOverlayPower(overlay,app.owner,{});pump();
    check(!visual()&&!input()&&!overlay.hasPointerContact()&&commits==beforeLateReadyCommit,
        "denied projection must close window and contact without committing placement");
    overlay.offer(app.owner,{},admitted);pump();
    check(visual()&&input(),"fresh input window can be recreated for the next boundary check");
    auto following=admitted;++following[1];
    const auto beforeSeed=seeds;
    admitted=following;projectOverlayPower(overlay,app.owner,following);
    check(!visual()&&!input(),"a newer admitted suspend serial must first retire the old overlay");
    pump();
    check(visual()&&input()&&seeds==beforeSeed+1,"current Ready must seed a neutral overlay without waiting for input");
    overlay.offer(app.owner,frame,admitted);pump();
    check(visual()&&input(),"fresh frame visible before the next queued epoch");
    SendMessageW(input(),WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(20,20));
    check(overlay.hasPointerContact(),"old drag is active before offering the new epoch");
    ++admitted[2];
    overlay.offer(app.owner,frame,admitted); // Even identical pixels need a new frame receipt.
    projectOverlayPower(overlay,app.owner,admitted);
    check(!visual()&&!input()&&!overlay.hasPointerContact()&&commits==beforeLateReadyCommit,
        "queued current frame must not carry the previous pixels or drag through Ready");
    pump();
    check(visual()&&input(),"current queued frame survives old pixel retirement without more input");
    SendMessageW(input(),WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(20,20));
    check(overlay.hasPointerContact(),"old drag exists before paint wins the race with Ready");
    const auto beforePresentFirst=posts;
    ++admitted[2];
    overlay.offer(app.owner,frame,admitted);pump();
    check(visual()&&input()&&posts==beforePresentFirst+1&&!overlay.hasPointerContact()&&commits==beforeLateReadyCommit,
        "present must advance identical pixels to the current scope and drop stale contact before Ready delivery");
    projectOverlayPower(overlay,app.owner,admitted);pump();
    check(visual()&&input()&&posts==beforePresentFirst+1,"late Ready after the new paint must not requeue or retire it");
    overlay.setEnabled(false);pump();
    check(!visual()&&!input()&&!GetCapture(),"opt-out releases windows and capture");

    // Hide the test main window. The independent float still displays and accepts
    // the production frame projection; no second controller source is involved.
    ShowWindow(app.owner,SW_HIDE);
    overlay.configure(app.owner,true,saved,commit,current);
    overlay.offer(app.owner,frame,admitted);pump();
    check(!IsWindowVisible(app.owner)&&IsWindowVisible(visual()),"hidden owner suppressed the desk float");
    const auto beforeHiddenInput=posts;
    pad.wButtons=XINPUT_GAMEPAD_X;pad.sThumbLX=21000;
    const auto motion=project(true,pad,false,0);
    overlay.offer(app.owner,motion,admitted);pump();
    check(posts==beforeHiddenInput+1&&IsWindowVisible(visual()),"button and stick changes did not repaint after hiding the owner");
    ShowWindow(app.owner,SW_SHOWNOACTIVATE);

    Position draggable=saved;draggable.locked=false;
    overlay.configure(app.owner,true,draggable,commit,current);pump();
    const auto normal=rectangle(visual());
    const auto beforeResize=posts,beforeResizeCommit=commits;
    SendMessageW(input(),WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(40,40));
    SendMessageW(input(),WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(65,55));
    check(overlay.hasPointerContact(),"test resize did not start from a contact");
    overlay.configure(app.owner,true,draggable,commit,current,0,50);
    overlay.configure(app.owner,true,draggable,commit,current,0,150);
    overlay.configure(app.owner,true,draggable,commit,current,0,50);pump();
    const auto smaller=rectangle(visual()),smallerInput=rectangle(input());
    const int half=MulDiv(normal.right-normal.left,50,100);
    check(smaller.right-smaller.left==half&&smaller.bottom-smaller.top==MulDiv(half,artwork::height,artwork::width)&&
        EqualRect(&smaller,&smallerInput)&&posts==beforeResize+1,"idle resize did not coalesce updated pixels and hit bounds");
    check(!overlay.hasPointerContact()&&commits==beforeResizeCommit&&smaller.left==normal.left&&smaller.top==normal.top,
        "resize changed the saved placement or retained a stale drag");
    overlay.configure(app.owner,true,saved,commit,current,0,50);pump();
    check(!input()&&WindowFromPoint(filledButton(smaller))==app.owner&&posts==beforeResize+1,
        "same scale lock repainted or failed to restore hit-through");
    quietBetweenUpdates();
    overlay.configure(app.owner,true,saved,commit,current,0,100);pump();
    const auto returned=rectangle(visual());
    check(EqualRect(&normal,&returned)&&!input(),"returning to 100% did not restore original dimensions and placement");
    overlay.setEnabled(false);pump();

    const auto gdi=GetGuiResources(GetCurrentProcess(),GR_GDIOBJECTS);
    const auto user=GetGuiResources(GetCurrentProcess(),GR_USEROBJECTS);
    for(int i=0;i<12;++i){
        overlay.configure(app.owner,true,unlocked,commit,current);overlay.offer(app.owner,frame,admitted);pump();
        check(visual()&&input(),"each reconnect recreates both windows while unlocked");
        overlay.setEnabled(false);pump();
    }
    check(!visual()&&!input()&&GetGuiResources(GetCurrentProcess(),GR_GDIOBJECTS)==gdi&&
        GetGuiResources(GetCurrentProcess(),GR_USEROBJECTS)==user,"repeated enable/disable returns native window/GDI object counts to the warm baseline");
    // Cold opt-in with no published button state still draws the artwork at
    // the bottom-left of the work area while the independent owner is hidden.
    ShowWindow(app.owner,SW_HIDE);
    Position origin{};origin.locked=true;
    overlay.configure(app.owner,true,origin,commit,current);
    overlay.offer(app.owner,{},admitted);pump();
    const HWND idle=visual();
    const auto idleRect=rectangle(idle);
    MONITORINFO monitor{sizeof(monitor),{},{},0};
    check(!IsWindowVisible(app.owner)&&IsWindowVisible(idle)&&!input()&&
        GetMonitorInfoW(MonitorFromWindow(idle,MONITOR_DEFAULTTOPRIMARY),&monitor)&&
        idleRect.left==monitor.rcWork.left+12&&idleRect.bottom==monitor.rcWork.bottom-12,
        "cold neutral diagram is missing from its default screen position");
    overlay.configure(app.owner,true,origin,commit,current,0,50);pump();
    const auto idleSmall=rectangle(idle);
    check(visual()==idle&&idleSmall.right-idleSmall.left==MulDiv(idleRect.right-idleRect.left,50,100)&&
        idleSmall.bottom==idleRect.bottom,"neutral diagram did not resize at the bottom-left anchor");
    quietBetweenUpdates();
    origin.locked=false;
    overlay.configure(app.owner,true,origin,commit,current,0,50);pump();
    const HWND neutralDrag=input();
    const auto beforeNeutralDrag=commits;
    check(neutralDrag!=nullptr,"unlocked neutral display has no drag target");
    SendMessageW(neutralDrag,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(20,20));
    check(overlay.hasPointerContact(),"no controller report prevented neutral drag admission");
    SendMessageW(neutralDrag,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(40,9));
    SendMessageW(neutralDrag,WM_LBUTTONUP,0,MAKELPARAM(20,20));
    check(commits==beforeNeutralDrag+1&&saved.placed&&!overlay.hasPointerContact(),"neutral desktop drag did not commit once");
    auto unconfirmed=rectangle(visual());
    check(unconfirmed.left!=idleSmall.left||unconfirmed.top!=idleSmall.top,"unconfirmed position must differ from the saved anchor");
    // An input frame for the next Ready can beat the lifecycle UI message.
    ++admitted[2];overlay.offer(app.owner,{},admitted);pump();
    const auto directReady=rectangle(visual());
    check(EqualRect(&directReady,&idleSmall),"new-scope frame kept the previous scope's unconfirmed placement");
    const HWND again=input();
    SendMessageW(again,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(20,20));
    SendMessageW(again,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(40,9));
    SendMessageW(again,WM_LBUTTONUP,0,MAKELPARAM(20,20));
    check(commits==beforeNeutralDrag+2&&prior==origin.revision,"fresh drag did not use the last confirmed revision");
    projectOverlayPower(overlay,app.owner,{});pump();
    ++admitted[1];projectOverlayPower(overlay,app.owner,admitted);pump();
    const auto seededReady=rectangle(visual());
    check(EqualRect(&seededReady,&idleSmall),"suspend/Ready carried an unconfirmed position into the seed frame");
    const HWND fresh=input();
    SendMessageW(fresh,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(20,20));
    SendMessageW(fresh,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(40,9));
    SendMessageW(fresh,WM_LBUTTONUP,0,MAKELPARAM(20,20));
    overlay.configure(app.owner,true,saved,commit,current,0,50);pump();
    const auto confirmed=rectangle(visual());
    projectOverlayPower(overlay,app.owner,{});pump();
    ++admitted[1];projectOverlayPower(overlay,app.owner,admitted);pump();
    const auto confirmedReady=rectangle(visual());
    check(commits==beforeNeutralDrag+3&&EqualRect(&confirmedReady,&confirmed)&&!EqualRect(&confirmedReady,&idleSmall),
        "a confirmed placement must survive the next sleep boundary");
    const auto confirmedRevision=saved.revision;
    const HWND currentVisual=visual(), lateDrag=input();
    const auto beforeLateDrag=commits;
    SendMessageW(lateDrag,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(20,20));
    SendMessageW(lateDrag,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(40,29));
    SendMessageW(lateDrag,WM_LBUTTONUP,0,MAKELPARAM(20,20));
    const auto optimistic=rectangle(currentVisual);
    check(commits==beforeLateDrag+1&&!EqualRect(&optimistic,&confirmedReady),"control must have an unsettled placement");
    projectOverlayPower(overlay,app.owner,admitted,1);pump();
    const auto rolledBack=rectangle(visual());
    check(visual()==currentVisual&&EqualRect(&rolledBack,&confirmedReady),"new publication left an unconfirmed position or recreated the current surface");
    const HWND nextDrag=input();
    SendMessageW(nextDrag,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(20,20));
    SendMessageW(nextDrag,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(40,29));
    SendMessageW(nextDrag,WM_LBUTTONUP,0,MAKELPARAM(20,20));
    check(commits==beforeLateDrag+2&&prior==confirmedRevision,"next drag must use the confirmed revision after publication changes");
    overlay.configure(app.owner,true,saved,commit,current,0,50);pump();
    const auto beforeDelayedPublication=rectangle(visual());
    const auto delayed=input();
    const auto beforeDelayedCommit=commits;
    SendMessageW(delayed,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(20,20));
    SendMessageW(delayed,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(40,29));
    const auto preview=rectangle(visual());
    check(overlay.hasPointerContact()&&!EqualRect(&preview,&beforeDelayedPublication),"control must preview the active drag");
    ++dragPublicationRevision; // Do not deliver the coordinator's window notification yet.
    SendMessageW(delayed,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(50,28));
    const auto cancelled=rectangle(visual());
    check(!overlay.hasPointerContact()&&EqualRect(&cancelled,&beforeDelayedPublication),"retired drag moved before window power delivery");
    SendMessageW(delayed,WM_LBUTTONUP,0,MAKELPARAM(20,20));
    check(commits==beforeDelayedCommit,"late UP must not commit the retired drag");
    projectOverlayPower(overlay,app.owner,admitted,dragPublicationRevision);pump();
    const auto anchorRevision=saved.revision;
    SendMessageW(input(),WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(20,20));
    SendMessageW(input(),WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(40,29));
    SendMessageW(input(),WM_LBUTTONUP,0,MAKELPARAM(20,20));
    const auto pending=rectangle(visual());
    check(commits==beforeDelayedCommit+1&&!EqualRect(&pending,&beforeDelayedPublication),"control must post an unconfirmed placement");
    ++dragPublicationRevision; // The next press arrives before the window notification.
    SendMessageW(input(),WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(20,20));
    const auto restoredAnchor=rectangle(visual());
    check(!overlay.hasPointerContact()&&EqualRect(&restoredAnchor,&beforeDelayedPublication),"new press reused a retired unconfirmed placement");
    SendMessageW(input(),WM_LBUTTONUP,0,MAKELPARAM(20,20));
    check(commits==beforeDelayedCommit+1,"UP on the retired hit target must not commit");
    SendMessageW(input(),WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(20,20));
    SendMessageW(input(),WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(40,29));
    SendMessageW(input(),WM_LBUTTONUP,0,MAKELPARAM(20,20));
    check(commits==beforeDelayedCommit+2&&prior==anchorRevision,"fresh drag must start from the confirmed placement before notification");
    projectOverlayPower(overlay,app.owner,admitted,dragPublicationRevision);pump();
    overlay.setEnabled(false);pump();
    check(!visual()&&!input(),"closing cold idle mapping did not release the display");
    check(!timerMessages,"native gamepad status owns no timer messages");
}
}
int wmain(int argc,wchar_t** argv){
    if(argc==2&&std::wstring_view(argv[1])==L"--stack-event-peer")return runStackPeer();
    const bool composition=argc==2&&std::wstring_view(argv[1])==L"--composition";
    const bool fallback=argc==2&&std::wstring_view(argv[1])==L"--expect-layered-fallback";
    if(argc!=1&&!composition&&!fallback)return 2;
    Desktop desktop;
    try{
        desktop.open();
        {App app(composition||fallback?DisplayPath::DesktopComposition:DisplayPath::Layered,composition);app.open();
         if(fallback){runFallback(app);runDesktopRecovery(app);}else{run(app);runStack(app);if(composition)runCompositionVisibilityLoss(app);}}
        check(desktop.retire(),"cleanly restore the test thread and close its desktop");
        std::cout<<"PASS "<<checks<<" checks: "<<(composition?"DirectComposition":fallback?"layered fallback":"layered")
            <<" carrier, private desktop, synthetic controller state and local window messages only\n";
    }catch(const std::exception& e){std::cerr<<"FAIL: "<<e.what()<<'\n';return 1;}
}
