// Real USER/GDI windows on a private desktop. Never switches the visible
// desktop, loads controllers, runs the product, or sends system-wide input.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "monitor_gamepad_overlay.h"
#include <iostream>
#include <stdexcept>
#include <string>

namespace {
using namespace ymcc::monitorgamepad;
using ymcc::huddrag::Position;
unsigned checks=0, posts=0, timerMessages=0, commits=0;
Overlay* active=nullptr;
PowerScope admitted{3,4,5};
Position saved{};
std::uint64_t prior=0;

void check(bool pass,const char* label){
    ++checks;
    if(!pass)throw std::runtime_error(std::string(label)+" (Win32 "+std::to_string(GetLastError())+")");
}
bool current(const PowerScope& scope) noexcept {return scope==admitted;}
void commit(const Position& p,std::uint64_t from,const PowerScope& scope){check(scope==admitted,"real HWND drag lost its admitted scope");saved=p;prior=from;++commits;}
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
void run(App& app){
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
    SendMessageW(drag,WM_LBUTTONDBLCLK,MK_LBUTTON,MAKELPARAM(40,40));
    SendMessageW(drag,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(82,74));
    const RECT moved=rectangle(display),movedDrag=rectangle(drag);
    check(moved.left==start.left+42&&moved.top==start.top+34&&EqualRect(&moved,&movedDrag)&&!commits,"drag preview moved both native surfaces without saving");
    SendMessageW(drag,WM_LBUTTONUP,0,MAKELPARAM(40,40));
    check(commits==1&&saved.placed&&saved.revision>prior&&prior==locked.revision&&!GetCapture(),"button-up committed the new position once without capturing mouse");
    saved.locked=true;
    overlay.configure(app.owner,true,saved,commit,current);pump();
    check(!IsWindow(drag)&&visual()==display&&WindowFromPoint(filledButton(moved))==app.owner,"relocking retires input, keeps the float, and restores hit-through");
    quietBetweenUpdates();

    const auto beforeDisconnect=posts;
    overlay.offer(app.owner,{},admitted);pump();
    check(posts==beforeDisconnect+1&&visual()==display&&IsWindowVisible(display)&&!input(),
        "disconnect must clear input highlights without closing the locked display");
    quietBetweenUpdates();
    overlay.offer(app.owner,frame,admitted);pump();
    const auto restored=rectangle(visual());
    check(visual()==display&&EqualRect(&restored,&moved),"reconnect must retain the same window and committed placement");
    pad.wButtons=XINPUT_GAMEPAD_X;
    overlay.offer(app.owner,project(true,pad,false,0),admitted);
    ++admitted[2];pump();
    check(!visual()&&!input(),"stale queued frame cannot survive a power scope advance");
    overlay.offer(app.owner,frame,admitted);pump();
    check(visual()!=nullptr,"fresh power scope can show again");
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
    overlay.setEnabled(false);pump();
    check(!visual()&&!input(),"closing cold idle mapping did not release the display");
    check(!timerMessages,"native gamepad status owns no timer messages");
}
}
int main(){
    Desktop desktop;
    try{
        desktop.open();
        {App app;app.open();run(app);}
        check(desktop.retire(),"cleanly restore the test thread and close its desktop");
        std::cout<<"PASS "<<checks<<" checks: real layered HWNDs, private desktop, synthetic controller state and local window messages only\n";
    }catch(const std::exception& e){std::cerr<<"FAIL: "<<e.what()<<'\n';return 1;}
}
