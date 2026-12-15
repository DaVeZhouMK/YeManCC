// Production projection, surface lifetime and paint admission. GDI+ draws only
// to in-memory pixels; no real HWND, controller, hooks or input are opened.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <objidl.h>
#include <gdiplus.h>
#include <dcomp.h>
#include <algorithm>
#include <iostream>
#include <stdexcept>
#include <array>
#include <string_view>
#include <vector>
#include "monitor_gamepad_artwork.generated.h"
namespace art=ymcc::monitorgamepad::artwork;
static constexpr int fixtureWidth=180,fixtureHeight=(fixtureWidth*art::height+art::width/2)/art::width;

static unsigned checks=0;
static int expectedWidth=fixtureWidth;
static int expectedArtHeight=art::height;
static void check(bool ok,const char* why){++checks;if(!ok)throw std::runtime_error(why);}
static auto fixtureOwner=reinterpret_cast<HWND>(1),surface=reinterpret_cast<HWND>(2),inputSurface=reinterpret_cast<HWND>(3);
static unsigned posts=0,creates=0,closes=0,paints=0,shows=0,inputUploads=0;
static bool visible=false,postAllowed=true,paintAllowed=true,inputLive=false,inputVisible=false,inputEnabled=false;
static void (*onLayeredSubmission)()=nullptr;
static void (*onDisplayShow)()=nullptr;
static WNDPROC windowProc=nullptr,inputProc=nullptr;
static HDC lastDib=nullptr;
static std::array<DWORD,fixtureWidth*fixtureHeight> lastPixels{};
static HWND capture=nullptr;
static POINT displayPosition{},inputPosition{};
static SIZE inputSize{};
static LONG_PTR inputStyle=0,inputData=0;
static BOOL post(HWND h,UINT m,WPARAM,LPARAM){check(h==fixtureOwner&&m==WM_APP+983,"unexpected paint post");++posts;return postAllowed;}
static HWND foreground(){return fixtureOwner;}
static HMONITOR fixtureMonitor(HWND h,DWORD){check(h==fixtureOwner||h==surface,"wrong display owner");return reinterpret_cast<HMONITOR>(1);}
static BOOL info(HMONITOR m,LPMONITORINFO v){check(m&&v->cbSize==sizeof(*v),"bad monitor info");v->rcWork={-1000,0,0,800};return TRUE;}
static LONG_PTR windowLong(HWND h,int index){
    if(h==fixtureOwner&&index==GWLP_HINSTANCE)return 1;
    check(h==inputSurface&&(index==GWL_EXSTYLE||index==GWLP_USERDATA),"bad window data read");return index==GWL_EXSTYLE?inputStyle:inputData;
}
static LONG_PTR setWindowLong(HWND h,int index,LONG_PTR value){const auto previous=windowLong(h,index);(index==GWL_EXSTYLE?inputStyle:inputData)=value;return previous;}
static ATOM reg(const WNDCLASSW* c){(c->hCursor?inputProc:windowProc)=c->lpfnWndProc;return 1;}
static LRESULT defaultProc(HWND,UINT,WPARAM,LPARAM){return 0;}
static HCURSOR cursor(HINSTANCE,LPCWSTR){return reinterpret_cast<HCURSOR>(1);}
static HWND create(DWORD ex,LPCWSTR name,LPCWSTR,DWORD style,int x,int y,int w,int h,HWND,HMENU,HINSTANCE,LPVOID arg){
    constexpr DWORD base=WS_EX_TOPMOST|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE|WS_EX_LAYERED;
    if(!arg){check(ex==(base|WS_EX_TRANSPARENT)&&style==(WS_POPUP|WS_DISABLED)&&std::wstring_view(name)==L"YeManGamepadStatus","display must be passive and layered");++creates;return surface;}
    check(!inputLive&&ex==base&&style==WS_POPUP&&std::wstring_view(name)==L"YeManGamepadStatusDrag","drag input window must be separate and nonactivating");
    inputLive=inputEnabled=true;inputStyle=ex;inputPosition={x,y};inputSize={w,h};
    CREATESTRUCTW cs{};cs.lpCreateParams=arg;inputProc(inputSurface,WM_NCCREATE,0,reinterpret_cast<LPARAM>(&cs));return inputSurface;
}
static UINT fixtureDpi(HWND h){check(h==surface,"wrong DPI surface");return 144;}
static BOOL destroy(HWND h){
    if(h==surface){check(!inputLive,"display retired before drag surface");++closes;visible=false;return TRUE;}
    check(h==inputSurface&&inputLive&&!inputVisible&&!inputEnabled&&capture!=h,"drag surface not quiesced before destruction");inputLive=false;inputData=0;return TRUE;
}
static BOOL update(HWND h,HDC,const POINT* dest,const SIZE* size,HDC source,const POINT*,COLORREF,const BLENDFUNCTION* blend,DWORD flags){
    const int expectedHeight=MulDiv(expectedWidth,expectedArtHeight,art::width);
    check(source&&size->cx==expectedWidth&&size->cy==expectedHeight,"wrong layered geometry");
    check(blend->AlphaFormat==AC_SRC_ALPHA&&flags==ULW_ALPHA,"wrong layered alpha");
    if(h==inputSurface){check(inputLive&&dest->x==inputPosition.x&&dest->y==inputPosition.y,"input upload not aligned");++inputUploads;return TRUE;}
    check(h==surface&&dest->x>=-1000&&dest->y>=0&&dest->x+size->cx<=0&&dest->y+size->cy<=800,"display out of work area");
    DIBSECTION dib{};
    check(GetObjectW(GetCurrentObject(source,OBJ_BITMAP),sizeof(dib),&dib)==sizeof(dib)&&dib.dsBm.bmBits,"display did not submit a DIB");
    const auto pixels=static_cast<const DWORD*>(dib.dsBm.bmBits);
    const auto count=expectedWidth*expectedHeight;
    const auto opaque=std::count_if(pixels,pixels+count,[](DWORD pixel){return (pixel>>24)!=0;});
    check(opaque>100&&opaque<count,"decoded artwork did not produce a translucent silhouette");
    if(expectedWidth==fixtureWidth)std::copy_n(pixels,count,lastPixels.begin());
    displayPosition=*dest;lastDib=source;++paints;
    if(auto callback=std::exchange(onLayeredSubmission,nullptr))callback();
    return paintAllowed;
}
static BOOL isVisible(HWND h){return h==surface?visible:inputVisible;}
static BOOL show(HWND h,int cmd){
    if(h==inputSurface){check(cmd==SW_HIDE,"unexpected input show route");inputVisible=false;return TRUE;}
    check(h==surface&&(cmd==SW_SHOWNOACTIVATE||cmd==SW_HIDE),"overlay must never activate");
    visible=cmd!=SW_HIDE;
    if(visible){++shows;if(auto callback=std::exchange(onDisplayShow,nullptr))callback();}
    return TRUE;
}
static bool failInputShow=false,failInputResize=false,failInputMove=false;
static BOOL positionWindow(HWND h,HWND after,int x,int y,int w,int height,UINT flags){
    if(h==inputSurface){
        if(failInputShow&&(flags&SWP_SHOWWINDOW)){failInputShow=false;return FALSE;}
        if(failInputResize&&!(flags&SWP_NOSIZE)){failInputResize=false;return FALSE;}
        if(failInputMove&&!(flags&SWP_NOMOVE)&&(flags&SWP_NOSIZE)){failInputMove=false;return FALSE;}
    }
    check((flags&SWP_NOACTIVATE)!=0,"placement activated a window");
    if(!(flags&SWP_NOMOVE))(h==surface?displayPosition:inputPosition)={x,y};
    if(h==surface&&(flags&SWP_SHOWWINDOW)){
        check(after==HWND_TOPMOST,"desktop mapping first show must take TOPMOST");
        ++shows;visible=true;
    }
    if(h==inputSurface){if(!(flags&SWP_NOSIZE))inputSize={w,height};if(flags&SWP_SHOWWINDOW)inputVisible=true;}
    return TRUE;
}
static BOOL windowRect(HWND h,LPRECT r){check(h==inputSurface&&inputLive,"unexpected input rectangle");*r={inputPosition.x,inputPosition.y,inputPosition.x+inputSize.cx,inputPosition.y+inputSize.cy};return TRUE;}
static BOOL clientRect(HWND h,LPRECT r){check(h==inputSurface&&inputLive,"unexpected input client rectangle");*r={0,0,inputSize.cx,inputSize.cy};return TRUE;}
static BOOL clientScreen(HWND h,LPPOINT p){check(h==inputSurface,"wrong drag coordinates");p->x+=inputPosition.x;p->y+=inputPosition.y;return TRUE;}
static DWORD windowThread(HWND h,LPDWORD pid){check(h==inputSurface&&inputLive,"wrong input thread owner");*pid=GetCurrentProcessId();return GetCurrentThreadId();}
static BOOL liveWindow(HWND h){return h==inputSurface&&inputLive;}
static BOOL enabledWindow(HWND h){return h==inputSurface&&inputEnabled;}
static BOOL enableWindow(HWND h,BOOL value){check(h==inputSurface,"unexpected input enable");inputEnabled=value!=FALSE;return TRUE;}
static BOOL registerTouch(HWND h,ULONG flags){check((h==inputSurface||h==surface)&&flags==TOUCH_HIT_TESTING_CLIENT,"wrong touch registration");return TRUE;}
static bool trackingAllowed=true;
static BOOL trackMouse(LPTRACKMOUSEEVENT t){check(t->hwndTrack==inputSurface,"wrong tracking owner");return (t->dwFlags&TME_CANCEL)||trackingAllowed;}
static HWND getCapture(){return capture;}
static LPARAM extraInfo=0;
static LPARAM messageExtraInfo(){return extraInfo;}
static BOOL pointerType(UINT id,POINTER_INPUT_TYPE* type){
    if(id==70)return FALSE;
    *type=id==71?PT_TOUCH:id==72?PT_PEN:PT_MOUSE;return TRUE;
}
static BOOL releaseCapture(){const HWND old=capture;capture=nullptr;if(old)inputProc(old,WM_CAPTURECHANGED,0,0);return TRUE;}
static BOOL layeredAttributes(HWND,COLORREF*,BYTE*,DWORD*){return FALSE;}
#define PostMessageW post
#define GetForegroundWindow foreground
#define MonitorFromWindow fixtureMonitor
#define GetMonitorInfoW info
#undef GetWindowLongPtrW
#define GetWindowLongPtrW windowLong
#undef SetWindowLongPtrW
#define SetWindowLongPtrW setWindowLong
#define DefWindowProcW defaultProc
#define LoadCursorW cursor
#define RegisterClassW reg
#define CreateWindowExW create
#define GetDpiForWindow fixtureDpi
#define DestroyWindow destroy
#define UpdateLayeredWindow update
#define IsWindowVisible isVisible
#define ShowWindow show
#define SetWindowPos positionWindow
#define GetWindowRect windowRect
#define GetClientRect clientRect
#define ClientToScreen clientScreen
#define GetWindowThreadProcessId windowThread
#define IsWindow liveWindow
#define IsWindowEnabled enabledWindow
#define EnableWindow enableWindow
#define RegisterTouchHitTestingWindow registerTouch
#define TrackMouseEvent trackMouse
#define GetCapture getCapture
#define GetMessageExtraInfo messageExtraInfo
#define GetPointerType pointerType
#define ReleaseCapture releaseCapture
#define GetLayeredWindowAttributes layeredAttributes
#include "monitor_gamepad_overlay.h"

using namespace ymcc::monitorgamepad;
static PowerScope admittedScope{};
static ymcc::sleeppower::RevocationMirrors dragRevocations;
static int readDragPower(ymcc::sleeppower::SharedPowerV1* power,std::uint32_t bytes){
    if(bytes!=sizeof(*power)||!admittedScope[0])return 0;
    *power={};power->generation=admittedScope[0];power->suspendSerial=admittedScope[1];
    power->observedNotificationSequence=admittedScope[2];
    power->flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;return 1;
}
static DragPowerPermit observeDrag(const PowerScope& scope) noexcept {
    ymcc::sleeppower::SharedPowerV1 power;
    if(scope!=admittedScope||!ymcc::sleeppower::capturePower(readDragPower,power))return {};
    return {dragRevocations.observe(readDragPower,power),power.publicationRevision};
}
static unsigned powerChecks=0,expireAfter=0;
static bool current(const PowerScope& scope) noexcept {return scope==admittedScope&&++powerChecks!=expireAfter;}
static void run(){
    XINPUT_GAMEPAD pad{};pad.wButtons=XINPUT_GAMEPAD_A|XINPUT_GAMEPAD_DPAD_LEFT;pad.bLeftTrigger=29;pad.bRightTrigger=30;
    pad.sThumbLX=-32768;pad.sThumbLY=32767;
    auto first=project(true,pad,true,0x100000);
    check(first.pressed==((1u<<A)|(1u<<Left)|(1u<<RT))&&first.guide&&first.oem==0x100000,"wrong mask or trigger threshold");
    check(first.sticks==std::array{-9,-9,0,0},"wrong axis projection");
    check(project(false,pad,true,0x100000)==Frame{},"disconnect must be neutral");
    Overlay overlay;const PowerScope old{1,2,3},fresh{1,2,4};admittedScope=old;unsigned labels=0;

    auto names=[&](std::uint64_t mask,Appearance){check(mask==0x200000,"coalesced paint did not use newest frame");++labels;return std::uint8_t{1};};
    overlay.offer(fixtureOwner,first,old);check(!posts&&!creates,"disabled overlay posted");
    overlay.configure(fixtureOwner,true,{0,0,false,true,0},nullptr,current);overlay.offer(fixtureOwner,first,old);auto last=first;last.oem=0x200000;overlay.offer(fixtureOwner,last,old);
    check(posts==1&&!creates,"high-rate input should coalesce without painting inline");
    overlay.present(fixtureOwner,names);check(labels==1&&creates==1&&paints==1&&shows==1,"first paint lifecycle mismatch");
    check(windowProc(surface,WM_NCHITTEST,0,0)==HTTRANSPARENT&&windowProc(surface,WM_MOUSEACTIVATE,0,0)==MA_NOACTIVATE,"surface owns input");
    for(int i=0;i<200;++i)overlay.offer(fixtureOwner,last,old);
    check(posts==1&&paints==1,"stationary input churned the surface");
    const auto originalDib=lastDib;
    overlay.displayChanged(fixtureOwner);overlay.present(fixtureOwner,names);
    check(posts==2&&creates==1&&paints==2&&lastDib==originalDib&&labels==1,"display refresh should reuse the backing image and OEM slot");
    last.guide=false;overlay.offer(fixtureOwner,last,old);admittedScope=fresh;overlay.present(fixtureOwner,names);
    check(posts==3&&paints==2&&closes==1,"stale publication painted or retained its surface");
    overlay.offer(fixtureOwner,last,fresh);powerChecks=0;expireAfter=2;
    overlay.present(fixtureOwner,names);expireAfter=0;
    check(powerChecks==2&&creates==2&&closes==2&&paints==2,"second power check failed to suppress the finished paint");
    overlay.offer(fixtureOwner,last,fresh);overlay.present(fixtureOwner,names);
    overlay.offer(fixtureOwner,Frame{},fresh);overlay.present(fixtureOwner,names);
    check(visible&&creates==3&&paints==4&&closes==2,"disconnect did not clear the highlights on the existing surface");
    postAllowed=false;overlay.offer(fixtureOwner,last,fresh);const auto failedPost=posts;
    postAllowed=true;overlay.offer(fixtureOwner,last,fresh);check(posts==failedPost+1,"failed post permanently suppressed a new offer");
    overlay.setEnabled(false);overlay.present(fixtureOwner,names);check(creates==3&&paints==4,"queued old paint reopened after disable");
    overlay.setEnabled(true);overlay.offer(fixtureOwner,last,fresh);paintAllowed=false;overlay.present(fixtureOwner,names);
    const auto failedPaint=posts;overlay.offer(fixtureOwner,last,fresh);check(posts==failedPaint,"paint failure retried every input tick");
    paintAllowed=true;overlay.displayChanged(fixtureOwner);overlay.present(fixtureOwner,names);
    check(creates==5&&paints==6&&shows==3&&closes==4,"display change did not recover the failed surface");
    overlay.setEnabled(false);check(closes==5&&!visible,"disable leaked a surface");
}
static DWORD at(int x,int y){return lastPixels.at(size_t(y)*fixtureWidth+x);}
static unsigned blueCount(int sprite,int xShift=0,const art::Sprite* sprites=art::sprites){
    const auto& s=sprites[sprite];unsigned found=0;
    const auto height=MulDiv(fixtureWidth,expectedArtHeight,art::width);
    const auto xAt=[](int i){return MulDiv(i,fixtureWidth,art::width);};
    const auto yAt=[&](int i){return MulDiv(i,height,expectedArtHeight);};
    for(int y=(std::max)(0,yAt(s.y));y<(std::min)(height,yAt(s.y+s.h));++y)
        for(int x=(std::max)(0,xAt(s.x+xShift));x<(std::min)(fixtureWidth,xAt(s.x+xShift+s.w));++x){
            const auto p=at(x,y);const auto red=(p>>16)&255,blue=p&255;
            if((p>>24)>64&&blue>red+55)++found;
        }
    return found;
}
static void runArtPixels(){
    Overlay overlay;const PowerScope live{8,9,10};admittedScope=live;
    overlay.configure(fixtureOwner,true,{0,0,false,true,0},nullptr,current);
    XINPUT_GAMEPAD pad{};
    const auto paint=[&](bool guide=false,std::uint64_t oem=0){
        overlay.offer(fixtureOwner,project(true,pad,guide,oem),live);
        overlay.present(fixtureOwner,[](std::uint64_t,Appearance){return std::uint8_t{1};});
    };
    paint();
    check(at(0,0)==0&&at(fixtureWidth-1,fixtureHeight-1)==0&&blueCount(A)==0&&blueCount(art::rear)==0,
        "neutral frame is not alpha-only or lights unpressed controls");
    pad.wButtons=XINPUT_GAMEPAD_A|XINPUT_GAMEPAD_LEFT_THUMB|XINPUT_GAMEPAD_DPAD_UP;pad.sThumbLX=32767;pad.bLeftTrigger=255;
    const auto level=paints;
    paint(true,1ULL<<21);
    check(paints==level+1&&blueCount(A)>5&&blueCount(B)==0&&blueCount(Up)>3&&blueCount(LB)>6&&
        blueCount(art::guide)>5&&blueCount(art::rear)>5&&blueCount(art::rear+1)==0,
        "the original atlas did not light the admitted face, direction, trigger, guide and rear positions");
    const auto left=blueCount(LS);
    check(blueCount(LS,7)>left,"pressed stick art did not translate with its existing axis");
    pad.bLeftTrigger=0;pad.wButtons|=XINPUT_GAMEPAD_LEFT_SHOULDER;
    paint(true,1ULL<<21);
    check(paints==level+1,"equivalent shoulder artwork uploaded another frame");
    paint(true,1ULL<<22);
    check(paints==level+1,"equivalent OEM artwork uploaded another frame");
    pad={};paint();
    check(blueCount(A)==0&&blueCount(Up)==0&&blueCount(LB)==0&&blueCount(art::guide)==0&&blueCount(art::rear)==0,
        "release did not clear the active fills");
    overlay.setEnabled(false);
}
static ymcc::huddrag::Position savedPosition{};
static unsigned commits=0;
static std::uint64_t priorRevision=0;
static bool commitPosition(const ymcc::huddrag::Position& p,std::uint64_t prior,const PowerScope& scope,
    const DragPowerPermit& permit){
    check(scope==admittedScope&&!permit.cancelled(),"placement did not retain its admitted power scope");
    savedPosition=p;priorRevision=prior;++commits;return true;
}
static void mouseMessage(UINT msg,short screenX,short screenY){
    check(inputLive,"mouse delivered to retired input port");
    inputProc(inputSurface,msg,msg==WM_LBUTTONUP?0:MK_LBUTTON,MAKELPARAM(screenX-inputPosition.x,screenY-inputPosition.y));
}
static void runDrag(){
    Overlay overlay{observeDrag};
    const PowerScope live{2,4,6};admittedScope=live;
    const ymcc::huddrag::Position initial{.10,.20,true,false,17};
    overlay.configure(fixtureOwner,true,initial,commitPosition,current);
    XINPUT_GAMEPAD pad{};overlay.offer(fixtureOwner,project(true,pad,false,0),live);
    overlay.present(fixtureOwner,[](std::uint64_t,Appearance){return std::uint8_t{0};});
    check(inputLive&&inputVisible&&inputUploads==1&&inputProc(inputSurface,WM_MOUSEACTIVATE,0,0)==MA_NOACTIVATE,"unlocked drag port is not independently visible and nonactivating");
    check(inputPosition.x==-900&&inputPosition.y==160&&displayPosition.x==inputPosition.x&&displayPosition.y==inputPosition.y,"saved placement not restored on both windows");
    trackingAllowed=false;
    mouseMessage(WM_LBUTTONDOWN,-890,170);mouseMessage(WM_MOUSEMOVE,-790,270);
    check(!overlay.hasPointerContact()&&!capture&&displayPosition.x==-900&&inputPosition.x==-900&&commits==0,"failed mouse leave tracking left an active drag");
    trackingAllowed=true;
    mouseMessage(WM_LBUTTONDOWN,-890,170);check(overlay.hasPointerContact()&&!capture,"bounded mouse drag must not capture the desktop");
    mouseMessage(WM_MOUSEMOVE,-888,171);check(displayPosition.x==-900&&commits==0,"below-slop move changed placement");
    mouseMessage(WM_MOUSEMOVE,-790,270);
    check(displayPosition.x==-800&&displayPosition.y==260&&inputPosition.x==displayPosition.x&&inputPosition.y==displayPosition.y&&commits==0,"preview did not move both windows without saving");
    mouseMessage(WM_LBUTTONUP,-790,270);
    check(commits==1&&priorRevision==17&&savedPosition.revision>17&&savedPosition.x==.20&&savedPosition.y==.325&&!capture,"drag release did not commit one versioned placement");
    const auto rejected=savedPosition.revision;
    overlay.configure(fixtureOwner,true,initial,commitPosition,current,rejected-1);
    overlay.configure(fixtureOwner,true,savedPosition,commitPosition,current,rejected);
    check(displayPosition.x==-800&&inputPosition.x==-800&&commits==1,"stale rollback or nonolder replacement moved the current placement");
    overlay.configure(fixtureOwner,true,initial,commitPosition,current,rejected);
    check(displayPosition.x==-900&&displayPosition.y==160&&inputPosition.x==-900&&inputPosition.y==160&&commits==1,"matching rollback did not restore both windows without re-saving");
    mouseMessage(WM_LBUTTONDOWN,-890,170);mouseMessage(WM_MOUSEMOVE,-790,270);mouseMessage(WM_LBUTTONUP,-790,270);
    check(commits==2&&priorRevision==17&&savedPosition.x==.20&&savedPosition.y==.325,"drag after rollback did not use the restored base revision");
    overlay.configure(fixtureOwner,true,savedPosition,commitPosition,current);
    // The shared coordinator can cancel work before the window sees its notice.
    mouseMessage(WM_LBUTTONDOWN,-790,270);mouseMessage(WM_MOUSEMOVE,-690,370);
    dragRevocations.revoke();
    mouseMessage(WM_LBUTTONUP,-690,370);
    check(commits==2&&!overlay.hasPointerContact()&&displayPosition.x==-800&&displayPosition.y==260,
        "late release committed a revoked drag with unchanged Ready scope");
    mouseMessage(WM_LBUTTONDOWN,-790,270);
    check(overlay.hasPointerContact(),"fresh drag did not reacquire admitted power");
    mouseMessage(WM_MOUSEMOVE,-690,370);
    inputProc(inputSurface,WM_CANCELMODE,0,0);
    check(commits==2&&!capture&&displayPosition.x==-800&&displayPosition.y==260,"cancel did not roll back both windows and release capture");
    mouseMessage(WM_LBUTTONDOWN,-790,270);mouseMessage(WM_MOUSEMOVE,-690,370);
    admittedScope={2,4,7};mouseMessage(WM_LBUTTONUP,-690,370);
    check(commits==2&&!capture&&displayPosition.x==-800&&displayPosition.y==260,"revoked drag committed or retained its preview");
    admittedScope=live;
    overlay.revoke();check(!inputLive&&!visible,"revoke left a hit-test window");
    auto locked=savedPosition;locked.locked=true;
    overlay.configure(fixtureOwner,true,locked,commitPosition,current);
    overlay.offer(fixtureOwner,project(true,pad,false,0),admittedScope);
    overlay.present(fixtureOwner,[](std::uint64_t,Appearance){return std::uint8_t{0};});
    check(visible&&!inputLive&&inputUploads==1,"locked overlay still owns an input surface");
    overlay.setEnabled(false);
}
static void runInputWindowFailures(){
    Overlay overlay{observeDrag};const PowerScope live{11,12,13};admittedScope=live;
    const auto initialCommits=commits;
    const ymcc::huddrag::Position initial{.10,.20,true,false,81};
    overlay.configure(fixtureOwner,true,initial,commitPosition,current);
    XINPUT_GAMEPAD pad{};overlay.offer(fixtureOwner,project(true,pad,false,0),live);
    const auto present=[&](){overlay.present(fixtureOwner,[](std::uint64_t,Appearance){return std::uint8_t{0};});};
    const auto refresh=[&](){overlay.displayChanged(fixtureOwner);present();};
    failInputShow=true;present();
    check(visible&&!inputLive&&!overlay.ownsInputWindow(inputSurface),"failed show retained an invisible input window");
    refresh();check(inputLive&&inputVisible,"display refresh could not recreate the input window");
    failInputResize=true;refresh();
    check(visible&&!inputLive&&!overlay.ownsInputWindow(inputSurface),"failed resize retained a stale input window");
    refresh();check(inputLive&&inputVisible,"display refresh could not recover after resize failure");
    mouseMessage(WM_LBUTTONDOWN,-890,170);failInputMove=true;mouseMessage(WM_MOUSEMOVE,-790,270);
    check(visible&&!inputLive&&!capture&&!overlay.hasPointerContact()&&displayPosition.x==-900&&displayPosition.y==160&&commits==initialCommits,
        "failed input move left a stale hit window, drag or uncommitted placement");
    refresh();check(inputLive&&inputVisible&&inputPosition.x==displayPosition.x&&inputPosition.y==displayPosition.y,"render refresh did not restore aligned drag window");
    overlay.setEnabled(false);
}
static void pointerMessage(UINT msg,UINT id,short x,short y,UINT flags=0){
    check(inputLive,"pointer delivered to retired input port");
    if((msg==WM_POINTERDOWN||msg==WM_POINTERUPDATE)&&!flags)flags=POINTER_MESSAGE_FLAG_INCONTACT;
    inputProc(inputSurface,msg,MAKEWPARAM(id,flags),MAKELPARAM(x,y));
}
#ifdef YMCC_GAMEPAD_IPC_PROJECTION
static bool rawRadialBlocked(const Overlay&);
static bool promotedRadialBlocked(const Overlay&,HWND);
#endif
static void runPointerDrag(){
    Overlay overlay{observeDrag};const PowerScope live{7,8,9};admittedScope=live;
    const auto initialCommits=commits;
    const ymcc::huddrag::Position initial{.10,.20,true,false,27};
    overlay.configure(fixtureOwner,true,initial,commitPosition,current);
    XINPUT_GAMEPAD pad{};overlay.offer(fixtureOwner,project(true,pad,false,0),live);
    overlay.present(fixtureOwner,[](std::uint64_t,Appearance){return std::uint8_t{0};});
    const auto at=[&](long x,long y){return inputPosition.x==x&&displayPosition.x==x&&inputPosition.y==y&&displayPosition.y==y;};
#ifdef YMCC_GAMEPAD_IPC_PROJECTION
    check(promotedRadialBlocked(overlay,inputSurface)&&!promotedRadialBlocked(overlay,surface)&&!promotedRadialBlocked(overlay,nullptr),
        "drag input root did not block promoted radial hold");
    check(!rawRadialBlocked(overlay),"idle status window blocked unrelated raw radial hold");
#endif
    for(UINT id:{70u,73u}){
        pointerMessage(WM_POINTERDOWN,id,-890,170);pointerMessage(WM_POINTERUPDATE,id,-790,270);pointerMessage(WM_POINTERUP,id,-790,270);
    }
    check(at(-900,160)&&commits==initialCommits,"unknown pointer or PT_MOUSE entered touch route");
    for(LPARAM tag:{0xFF515780LL,0xFF5157F7LL,0xFF515705LL}){
        extraInfo=tag;
        mouseMessage(WM_LBUTTONDOWN,-890,170);mouseMessage(WM_MOUSEMOVE,-790,270);mouseMessage(WM_LBUTTONUP,-790,270);
        extraInfo=0;
        check(at(-900,160)&&!capture&&commits==initialCommits,"promoted touch or pen started duplicate drag");
    }
    pointerMessage(WM_POINTERDOWN,71,-890,170);pointerMessage(WM_POINTERUPDATE,71,-790,270);
    check(at(-800,260)&&!capture,"touch preview did not move both windows without mouse capture");
#ifdef YMCC_GAMEPAD_IPC_PROJECTION
    check(rawRadialBlocked(overlay),"active drag contact did not block raw radial hold");
#endif
    pointerMessage(WM_POINTERDOWN,72,-790,270);pointerMessage(WM_POINTERUPDATE,72,-690,370);
    pointerMessage(WM_POINTERCAPTURECHANGED,72,-690,370);pointerMessage(WM_POINTERUP,72,-690,370);
    check(at(-800,260)&&commits==initialCommits,"foreign pen disturbed the active touch owner");
    pointerMessage(WM_POINTERUPDATE,71,-790,270,POINTER_MESSAGE_FLAG_CANCELED);pointerMessage(WM_POINTERUP,71,-790,270);
    check(at(-900,160)&&commits==initialCommits,"canceled touch did not roll back or later committed");
#ifdef YMCC_GAMEPAD_IPC_PROJECTION
    check(!rawRadialBlocked(overlay),"canceled contact retained radial ownership");
#endif
    pointerMessage(WM_POINTERDOWN,72,-890,170);pointerMessage(WM_POINTERUPDATE,72,-790,270);
    pointerMessage(WM_POINTERCAPTURECHANGED,72,-790,270);
    check(at(-900,160)&&commits==initialCommits,"pen capture-loss did not roll back");
    pointerMessage(WM_POINTERDOWN,72,-890,170);pointerMessage(WM_POINTERUPDATE,72,-790,270);pointerMessage(WM_POINTERUP,72,-790,270);
    check(at(-800,260)&&commits==initialCommits+1&&priorRevision==27&&!capture,"fresh pen gesture failed after cancellation");
#ifdef YMCC_GAMEPAD_IPC_PROJECTION
    check(!rawRadialBlocked(overlay),"completed pen gesture retained radial ownership");
    auto locked=savedPosition;locked.locked=true;
    overlay.configure(fixtureOwner,true,locked,commitPosition,current);
    check(!promotedRadialBlocked(overlay,inputSurface)&&!rawRadialBlocked(overlay),"locked window retained radial ownership");
#endif
    overlay.setEnabled(false);
}
#ifdef YMCC_GAMEPAD_IPC_PROJECTION
#include <atomic>
#include "json.hpp"
#include "sleep_power_revocation.h"
#include <optional>
#include <functional>
using json=nlohmann::json;
using ymcc::sleeppower::SharedPowerV1;
static SharedPowerV1 livePower;
static int readFixturePower(SharedPowerV1* out,std::uint32_t count){if(count!=sizeof(*out))return 0;*out=livePower;return 1;}
static bool captureSharedPowerLifecycle(SharedPowerV1& power) noexcept {return ymcc::sleeppower::capturePower(readFixturePower,power);}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& power) noexcept {return ymcc::sleeppower::powerCurrent(readFixturePower,power);}
static ymcc::sleeppower::RevocationMirrors revocations;
static auto observeSharedPowerRevocation(const SharedPowerV1& power) noexcept {return revocations.observe(readFixturePower,power);}
static std::atomic<bool> g_exitRequested{false};
static DragPowerPermit observeGamepadStatusDragPower(const PowerScope&) noexcept;
static Overlay g_gamepadStatusOverlay{observeGamepadStatusDragPower};
static HWND g_hwnd=fixtureOwner;
static XINPUT_GAMEPAD g_publishedPad{};
static int mainViewToken,childViewToken;
static struct {void* Get()const{return &mainViewToken;}} g_view;
static json reply;
static unsigned handlerCalls=0;
[[maybe_unused]] static std::atomic<unsigned long long> g_webviewGeneration{1};
static unsigned long long g_webviewNavigationId=1;
static json placementWire;
static std::function<void()> onPlacementConvert;
static bool rejectPlacement=false;
static unsigned placementPosts=0,deliveryFailures=0;
static void appendNativeLifecycleLog(const char*,const json&){++deliveryFailures;}
static int gamepadUiSessionKey(){return 0;}
static void logGamepadMainTargetUnavailable(const json&){}
namespace ymcc::logging { static void addGamepadIpcFailureAction(json&,const json&,int){} }
static std::wstring U2W(const std::string& utf8){
    if(auto hook=std::exchange(onPlacementConvert,{}))hook();
    return {utf8.begin(),utf8.end()};
}
struct FixtureBrowser {
    bool main;
    HRESULT PostWebMessageAsJson(const wchar_t* wire){
        const std::wstring text(wire);
        std::string bytes;
        for(const auto ch:text)bytes.push_back(static_cast<char>(ch));
        const auto msg=json::parse(bytes);
        if(!main){reply=msg;return S_OK;}
        check(msg.at("event")=="monitor.gamepadStatus.placement","unexpected event route");
        ++placementPosts;
        if(rejectPlacement)return E_FAIL;
        placementWire=msg.at("data");return S_OK;
    }
};
static FixtureBrowser rootBrowser{true},childBrowser{false};
static FixtureBrowser* ipc_view_for_child(int id){
    check(id==0||id==7,"unexpected status fixture route");return id==0?&rootBrowser:&childBrowser;
}
#include "gamepad_status_ipc_projection.h"
static void runIpc(){
    const auto initialPosts=posts,initialPaints=paints;
    const json enable={{"enabled",true},{"locked",true},{"powerScope",{4,5,6}},{"powerPublicationRevision",10u}},disable={{"enabled",false}};
    for(void* view:{static_cast<void*>(&childViewToken),static_cast<void*>(nullptr)})
        check(dispatchStatus(view,enable)==false&&handlerCalls==0&&!g_gamepadStatusOverlay.enabled(),"foreign renderer entered status handler");
    check(dispatchStatus(g_view.Get(),json::object())==false&&dispatchStatus(g_view.Get(),{{"enabled",1}})==false,
          "malformed request changed opt-in");
    g_exitRequested=true;
    check(dispatchStatus(g_view.Get(),enable)==false&&!g_gamepadStatusOverlay.enabled(),"exiting host accepted a new opt-in");
    g_exitRequested=false;
    livePower.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    livePower.generation=4;livePower.suspendSerial=5;livePower.observedNotificationSequence=6;livePower.publicationRevision=10;
    check(dispatchStatus(g_view.Get(),{{"enabled",true}})==false,"missing shared power permit opened status");
    // The RTSS/performance route is not involved: a cold opt-in must paint without
    // any connected pad or gamepad.state publication, not wait for input.
    check(dispatchStatus(g_view.Get(),enable)==true,"cold mapping opt-in denied");
    g_gamepadStatusOverlay.present(g_hwnd,[](auto,Appearance){return std::uint8_t{};});
    check(visible&&posts==initialPosts+1&&paints==initialPaints+1,"cold mapping opt-in left no visible controller diagram");
    const auto neutralPixels=lastPixels;
    const auto readyScope=PowerScope{4,5,6};
    auto neutral=[&](auto,Appearance){check(false,"unadmitted OEM mask reached a neutral paint");return std::uint8_t{};};
    for(int i=0;i<512;++i)g_gamepadStatusOverlay.offer(g_hwnd,{},readyScope);
    check(posts==initialPosts+1&&lastPixels==neutralPixels,"neutral idle reports posted unnecessary work");
    g_gamepadStatusOverlay.offer(g_hwnd,{},{});
    check(posts==initialPosts+2,"power denial did not schedule neutral surface withdrawal");
    g_gamepadStatusOverlay.present(g_hwnd,neutral);
    check(!visible,"an invalid scope retained the neutral surface");
    check(dispatchStatus(g_view.Get(),enable)==true&&posts==initialPosts+3,"ready did not re-prime the neutral surface");
    g_gamepadStatusOverlay.present(g_hwnd,neutral);
    check(visible&&lastPixels==neutralPixels,"ready re-prime rendered something other than a neutral image");
    dispatchStatus(g_view.Get(),disable);

    auto stale=enable;stale["powerPublicationRevision"]=9u;
    check(dispatchStatus(g_view.Get(),stale)==false,"old Ready publication enabled status in a newer snapshot");
    g_publishedPad.wButtons=XINPUT_GAMEPAD_A;
    for(const auto& scope:{PowerScope{0,5,6},PowerScope{3,5,6},PowerScope{4,4,6},PowerScope{4,5,5}}){
        g_gamepadStatusOverlay.offer(g_hwnd,project(true,g_publishedPad,true,1ULL<<21),scope,{1,1});
        const auto before=posts;
        check(dispatchStatus(g_view.Get(),enable)==true&&posts==before+1,"stale controller snapshot blocked the neutral first paint");
        g_gamepadStatusOverlay.present(g_hwnd,neutral);
        check(visible&&lastPixels==neutralPixels,"stale controller snapshot lit buttons on first paint");
        dispatchStatus(g_view.Get(),disable);
    }
    const auto nPosts=posts,nPaints=paints,nCloses=closes;
    livePower.flags|=ymcc::sleeppower::kNotificationPending;
    check(dispatchStatus(g_view.Get(),enable)==false&&posts==nPosts,"pending sleep publication was offered");
    dispatchStatus(g_view.Get(),disable);livePower.flags&=~ymcc::sleeppower::kNotificationPending;
    check(dispatchStatus(g_view.Get(),enable)==true&&posts==nPosts+1&&paints==nPaints,"fresh opt-in did not defer exactly one paint");
    check(dispatchStatus(g_view.Get(),enable)==true&&posts==nPosts+1,"unchanged opt-in reposted");
    check(seedGamepadStatusFrame(readyScope)==Frame{},"re-enable reused input captured before opt-out");
    const auto freshFrame=project(true,g_publishedPad,true,1ULL<<21);
    g_gamepadStatusOverlay.offer(g_hwnd,freshFrame,readyScope);
    unsigned labelCalls=0;
    auto names=[&](std::uint64_t mask,Appearance){check(mask==(1ULL<<21),"ordinary input bits leaked into OEM slot projection");++labelCalls;return std::uint8_t{1};};
    g_gamepadStatusOverlay.present(g_hwnd,names);
    check(posts==nPosts+1&&paints==nPaints+1&&labelCalls==1&&lastPixels!=neutralPixels,"root opt-in did not coalesce the newly admitted input into first paint");
    check(dispatchStatus(&childViewToken,disable)==false&&g_gamepadStatusOverlay.enabled()&&closes==nCloses,"foreign renderer retired the owned surface");
    check(dispatchStatus(g_view.Get(),disable)==true&&closes==nCloses+1&&!visible,"root opt-out did not close surface");
    check(dispatchStatus(g_view.Get(),enable)==true&&posts==nPosts+2,"fresh re-enable did not post");
    ++livePower.observedNotificationSequence;
    g_gamepadStatusOverlay.present(g_hwnd,names);
    check(paints==nPaints+1&&!visible,"queued paint outlived its notification scope");
    dispatchStatus(g_view.Get(),disable);
    const json placed={{"enabled",true},{"powerScope",{4,5,7}},{"powerPublicationRevision",10u},{"position",{{"x",.10},{"y",.20},{"revision",19}}}};
    auto taggedPlacement=placed;
    for(const auto& badOwner:json::array({0,-1,1.5,"2",9007199254740992ULL})){
        taggedPlacement["placementOwner"]=badOwner;
        check(dispatchStatus(g_view.Get(),taggedPlacement)==false,"invalid placement owner admitted");
    }
    taggedPlacement["placementOwner"]=41;
    check(dispatchStatus(g_view.Get(),taggedPlacement)==true,"fresh placed unlock denied");
    g_gamepadStatusOverlay.present(g_hwnd,names);
    const auto postsBeforeOwnerChange=placementPosts;
    mouseMessage(WM_LBUTTONDOWN,-890,170);mouseMessage(WM_MOUSEMOVE,-790,270);
    check(g_gamepadStatusOverlay.hasPointerContact(),"placement-owner test did not start a contact");
    taggedPlacement["placementOwner"]=42;
    check(dispatchStatus(g_view.Get(),taggedPlacement)==true,"new placement owner denied");
    mouseMessage(WM_LBUTTONUP,-790,270);
    check(!g_gamepadStatusOverlay.hasPointerContact()&&displayPosition.x==-900&&placementPosts==postsBeforeOwnerChange,
        "a retired owner kept contact or emitted its drag under an identical power stamp");
    mouseMessage(WM_LBUTTONDOWN,-890,170);mouseMessage(WM_MOUSEMOVE,-790,270);mouseMessage(WM_LBUTTONUP,-790,270);
    check(placementWire.at("powerScope")==json::array({4,5,7})&&placementWire.at("powerPublicationRevision")==10&&placementWire.at("priorRevision")==19&&placementWire.at("x")==.20&&placementWire.at("placementOwner")==42,
        "production placement event did not serialize its original power scope");
    const auto wire=placementWire;
    mouseMessage(WM_LBUTTONDOWN,-790,270);mouseMessage(WM_MOUSEMOVE,-690,370);
    revocations.revoke(); // The published tuple and revision have not advanced yet.
    mouseMessage(WM_LBUTTONUP,-690,370);
    check(!g_gamepadStatusOverlay.hasPointerContact()&&displayPosition.x==-800&&placementWire==wire,
        "production IPC emitted placement after the original drag was revoked");
    mouseMessage(WM_LBUTTONDOWN,-790,270);
    check(!g_gamepadStatusOverlay.hasPointerContact()&&displayPosition.x==-900&&placementWire==wire,
        "production IPC drag reused the revoked placement before lifecycle delivery");
    g_gamepadStatusOverlay.present(g_hwnd,names);
    mouseMessage(WM_LBUTTONDOWN,-890,170);mouseMessage(WM_MOUSEMOVE,-790,270);
    check(g_gamepadStatusOverlay.hasPointerContact(),"fresh press at the confirmed anchor did not start a drag");
    ++livePower.observedNotificationSequence;const auto beforeScopePost=posts;
    g_gamepadStatusOverlay.offer(g_hwnd,project(true,g_publishedPad,false,0),{4,5,8});
    check(posts==beforeScopePost+1,"identical fresh frame did not post old-contact cancellation");
    g_gamepadStatusOverlay.present(g_hwnd,names);
    check(!capture&&!g_gamepadStatusOverlay.hasPointerContact()&&displayPosition.x==-900&&placementWire==wire,
        "fresh-frame paint failed to restore confirmed placement and retire old contact without a write");
    dispatchStatus(g_view.Get(),disable);

    auto resize=placed;resize["powerScope"]=json::array({4,5,8});
    const auto beforeResize=posts;
    for(const auto& invalid:{json(49),json(201),json(100.5),json("150"),json(nullptr),json(UINT64_MAX)}){
        resize["scale"]=invalid;
        check(dispatchStatus(g_view.Get(),resize)==false&&!g_gamepadStatusOverlay.enabled()&&posts==beforeResize,
            "invalid IPC scale mutated the overlay");
    }
    resize["scale"]=200;
    for(const auto& invalid:{json(1),json(nullptr),json("elite"),json("xbox-custom")}){
        resize["appearance"]=invalid;
        check(dispatchStatus(g_view.Get(),resize)==false&&!g_gamepadStatusOverlay.enabled()&&posts==beforeResize,
            "invalid IPC appearance mutated the overlay");
    }
    resize["appearance"]="steamdeck";expectedArtHeight=art::steamdeck::height;
    check(dispatchStatus(g_view.Get(),resize)==true&&posts==beforeResize+1,"valid scale failed to schedule paint");
    expectedWidth=fixtureWidth*2;
    g_gamepadStatusOverlay.present(g_hwnd,names);
    check(inputSize.cx==expectedWidth,"drag width did not match the scaled surface");
    resize["appearance"]="legion-go-s";expectedArtHeight=art::legion_go_s::height;
    check(dispatchStatus(g_view.Get(),resize)==true&&posts==beforeResize+2,"explicit Go S IPC appearance was rejected");
    g_gamepadStatusOverlay.present(g_hwnd,names);
    auto rollback=resize;rollback.erase("scale");rollback["appearance"]="not-a-template";rollback["rejectedRevision"]=19;rollback.erase("position");
    check(dispatchStatus(g_view.Get(),rollback)==true&&posts==beforeResize+2&&inputSize.cx==expectedWidth,
        "placement rollback reset the scale");
    check(inputSize.cy==MulDiv(expectedWidth,art::legion_go_s::height,art::legion_go_s::width),"placement rollback reset the Go S template");
    dispatchStatus(g_view.Get(),disable);expectedWidth=fixtureWidth;expectedArtHeight=art::height;

    auto sameScope=placed;sameScope["powerScope"]=json::array({4,5,8});
    check(dispatchStatus(g_view.Get(),sameScope)==true,"same-scope drag setup failed");
    g_gamepadStatusOverlay.present(g_hwnd,names);
    const POINT initial=displayPosition;
    mouseMessage(WM_LBUTTONDOWN,short(initial.x+10),short(initial.y+10));
    mouseMessage(WM_MOUSEMOVE,short(initial.x+110),short(initial.y+110));
    check(g_gamepadStatusOverlay.hasPointerContact()&&displayPosition.x!=initial.x,"drag preview did not start");
    ++livePower.publicationRevision; // Republish without revoking the hardware scope.
    mouseMessage(WM_LBUTTONUP,short(initial.x+110),short(initial.y+110));
    const bool discarded=!g_gamepadStatusOverlay.hasPointerContact()&&displayPosition.x==initial.x&&displayPosition.y==initial.y&&placementWire==wire;
    if(!discarded)dispatchStatus(g_view.Get(),disable);
    check(discarded,
        "same-scope republish authorized an old gesture or retained its preview");
    mouseMessage(WM_LBUTTONDOWN,short(initial.x+10),short(initial.y+10));
    mouseMessage(WM_MOUSEMOVE,short(initial.x+110),short(initial.y+110));
    mouseMessage(WM_LBUTTONUP,short(initial.x+110),short(initial.y+110));
    check(placementWire!=wire&&placementWire.at("powerScope")==json::array({4,5,8})&&
        placementWire.at("powerPublicationRevision")==livePower.publicationRevision,"a fresh gesture did not commit under the new publication");
    dispatchStatus(g_view.Get(),disable);
    sameScope["powerPublicationRevision"]=livePower.publicationRevision;
    auto prepareDrag=[&]{
        check(dispatchStatus(g_view.Get(),sameScope)==true,"late delivery setup failed");
        g_gamepadStatusOverlay.present(g_hwnd,names);
        mouseMessage(WM_LBUTTONDOWN,short(initial.x+10),short(initial.y+10));
        mouseMessage(WM_MOUSEMOVE,short(initial.x+110),short(initial.y+110));
        check(g_gamepadStatusOverlay.hasPointerContact()&&displayPosition.x!=initial.x,"late delivery preview did not start");
    };
    const auto priorWire=placementWire;
    auto finish=[&]{mouseMessage(WM_LBUTTONUP,short(initial.x+110),short(initial.y+110));};
    auto restored=[&]{return !g_gamepadStatusOverlay.hasPointerContact()&&displayPosition.x==initial.x&&
        displayPosition.y==initial.y&&placementWire==priorWire;};
    prepareDrag();auto beforeLate=placementPosts;const auto beforeLogs=deliveryFailures;
    onPlacementConvert=[] { revocations.revoke(); };
    finish();
    const bool sleptCleanly=placementPosts==beforeLate&&restored()&&deliveryFailures==beforeLogs;
    if(!sleptCleanly)dispatchStatus(g_view.Get(),disable);
    check(sleptCleanly,"conversion-time sleep revocation posted placement or retained drag preview");
    prepareDrag();beforeLate=placementPosts;
    onPlacementConvert=[] { ++livePower.publicationRevision; };
    finish();check(placementPosts==beforeLate&&restored(),"conversion-time republish posted stale placement");
    sameScope["powerPublicationRevision"]=livePower.publicationRevision;
    prepareDrag();beforeLate=placementPosts;
    onPlacementConvert=[] { ++g_webviewNavigationId; };
    finish();check(placementPosts==beforeLate&&restored(),"navigated main document received an old drag");
    prepareDrag();beforeLate=placementPosts;rejectPlacement=true;
    finish();rejectPlacement=false;
    check(placementPosts==beforeLate+1&&restored()&&deliveryFailures==beforeLogs+1,
        "failed COM placement did not log and restore the prior placement");
    prepareDrag();beforeLate=placementPosts;finish();
    check(placementPosts==beforeLate+1&&placementWire.at("priorRevision")==19&&
        placementWire.at("powerPublicationRevision")==livePower.publicationRevision,
        "fresh placement did not recover using the confirmed revision");
    dispatchStatus(g_view.Get(),disable);
}
#endif
static void runAppearance(){
    check(personaAppearance("disabled",false)==Appearance::LegionGoS,"monitor follow must use Go S when virtual output is explicitly disabled");
    check(personaAppearance("disabled",true)==Appearance::Xbox&&personaAppearance("unknown",false)==Appearance::Xbox&&
        personaAppearance("elite",true)==Appearance::Xbox&&personaAppearance("elite",false)==Appearance::Xbox&&
        personaAppearance("steamdeck",true)==Appearance::SteamDeck&&personaAppearance("steamdeck",false)==Appearance::Xbox&&
        personaAppearance("dualsense-edge",true)==Appearance::Ps5&&personaAppearance("dualsense-edge",false)==Appearance::Xbox,
        "monitor follow changed an active virtual appearance or a non-disabled fallback");
    Overlay overlay;const PowerScope live{8,10,12};admittedScope=live;
    const ymcc::huddrag::Position position{.15,.20,true,false,21};
    overlay.configure(fixtureOwner,true,position,nullptr,current);
    overlay.offer(fixtureOwner,Frame{},live);
    unsigned labels=0;
    const auto slots=[&](std::uint64_t,Appearance appearance){++labels;return static_cast<std::uint8_t>(appearance==Appearance::SteamDeck?36:72);};
    const auto paint=[&](Appearance automatic,int height){expectedArtHeight=height;overlay.present(fixtureOwner,slots,automatic);};
    const auto before=paints;
    paint(Appearance::SteamDeck,art::steamdeck::height);
    check(paints==before+1&&displayPosition.x==-850&&displayPosition.y==160&&inputSize.cy==60,"neutral follow did not use Deck geometry or moved placement");
    paint(Appearance::Ps5,art::ps5::height);
    check(paints==before+2&&inputSize.cy==MulDiv(fixtureWidth,art::ps5::height,art::width),"idle persona switch did not update the existing HWND");
    paint(personaAppearance("disabled",false),art::legion_go_s::height);
    check(paints==before+3&&inputSize.cy==MulDiv(fixtureWidth,art::legion_go_s::height,art::legion_go_s::width),"idle monitor follow after OFF did not use Go S artwork");
    paint(personaAppearance("disabled",false),art::legion_go_s::height);
    check(paints==before+3,"unchanged Go S appearance repainted without new input");
    paint(personaAppearance("elite",true),art::height);
    check(paints==before+4,"monitor follow did not return to virtual Xbox without waiting for input");
    const auto choose=[&](Appearance appearance){overlay.configure(fixtureOwner,true,position,nullptr,current,0,100,appearance);};
    choose(Appearance::LegionGoS);paint(personaAppearance("elite",true),art::legion_go_s::height);
    check(paints==before+5&&inputSize.cy==MulDiv(fixtureWidth,art::legion_go_s::height,art::legion_go_s::width),"monitor lost the explicit Go S option");
    choose(Appearance::SteamDeck);paint(Appearance::Ps5,art::steamdeck::height);
    check(paints==before+6&&inputSize.cy==60,"fixed Deck was not applied");
    paint(personaAppearance("disabled",false),art::steamdeck::height);
    check(paints==before+6,"virtual OFF redrew a fixed template");
    XINPUT_GAMEPAD pad{};pad.wButtons=XINPUT_GAMEPAD_A|XINPUT_GAMEPAD_DPAD_RIGHT|XINPUT_GAMEPAD_LEFT_THUMB;
    pad.sThumbLX=32767;pad.bLeftTrigger=255;
    overlay.offer(fixtureOwner,project(true,pad,true,1u<<21),live);
    paint(Appearance::Xbox,art::steamdeck::height);
    const auto deck=art::steamdeck::sprites;
    check(labels==1&&blueCount(A,0,deck)>2&&blueCount(Up,0,deck)>5&&blueCount(LT,0,deck)>3&&
        blueCount(art::guide,0,deck)>2&&blueCount(art::rear+2,0,deck)>3&&blueCount(art::steamdeck::extra[1],0,deck)>2,
        "Deck template omitted existing active artwork");
    choose(Appearance::Follow);paint(Appearance::Ps5,art::ps5::height);
    const auto ps=art::ps5::sprites;
    check(labels==2&&blueCount(A,0,ps)>5&&blueCount(art::guide,0,ps)>5&&
        blueCount(art::rear+3,0,ps)>5&&blueCount(art::ps5::extra[2],0,ps)>5,"template switch reused the old OEM projection or missed PS5 artwork");
    const auto staticPosts=posts,staticPaints=paints;
    for(int i=0;i<200;++i)overlay.offer(fixtureOwner,project(true,pad,true,1u<<21),live);
    check(posts==staticPosts&&paints==staticPaints,"fixed input on PS5 churned the overlay");
    admittedScope={8,10,13};paint(Appearance::Xbox,art::height);
    check(paints==staticPaints&&!visible&&!inputLive,"late appearance update bypassed retirement");
}
static void runAccessories(){
    const auto low=padMark(true,false,-32768,32767),high=padMark(true,true,32767,-32768);
    check(low==PadMark{0,0,true,false}&&high==PadMark{63,63,true,true}&&
        padMark(false,false,32767,-32768)==PadMark{},"normalize accessory coordinates and ignore stale inactive axes");
    AccessorySample sample;
    const AccessorySource source{{17,2,3},5,10,20};
    const Accessories pressed{{high,low},3};
    sample.update(source,pressed,1);
    sample.update(source,{},9);
    const auto caught=sample.take(source,50);
    check(caught.pads[0].click&&!caught.pads[0].down&&!caught.pads[1].down&&caught.keys==3,
        "admitted short click and key edges survive one tick without leaving touch dots");
    check(sample.take(source,100)==Accessories{},"an already delivered edge cannot repeat");
    sample.update(source,pressed,110);
    check(sample.take(source,150)==pressed&&sample.take(source,200)==pressed,"held state remains steady across ticks");
    sample.update(source,{},210);
    check(sample.take(source,250)==Accessories{},"release of a displayed press does not replay it");
    sample.update(source,pressed,260);
    check(sample.take(source,500)==Accessories{},"stalled producer cannot hold a stale contact");
    for(const auto rejected:{AccessorySource{{18,2,3},5,10,20},AccessorySource{{17,2,4},5,10,20},
          AccessorySource{{17,2,3},9,10,20},AccessorySource{{17,2,3},5,11,20},AccessorySource{{17,2,3},5,10,21}}){
        sample.update(source,pressed,600);
        check(sample.take(rejected,601)==Accessories{}&&sample.take(source,602)==Accessories{},
            "sleep, display, intent or Host changes discard pending input");
    }
    sample.update(source,pressed,610);
    sample.update({}, {}, 620);
    check(sample.take(source,650)==Accessories{},"a rejected or forced-neutral frame cancels pending input");
    sample.update(source,pressed,700);
    sample.update(source,{},705);
    check(sample.take(source,810)==Accessories{},"a delayed refresh cannot replay an old tap");
    for(const auto selected:{Appearance::SteamDeck,Appearance::Ps5}){
        Overlay overlay;
        const bool deck=selected==Appearance::SteamDeck;
        auto scope=PowerScope{17,2,3};admittedScope=scope;
        expectedArtHeight=deck?art::steamdeck::height:art::ps5::height;
        overlay.configure(fixtureOwner,true,{0,0,false,true,0},nullptr,current,0,100,selected);
        const auto demand=overlay.setAccessoryDemand(deck?1:2);
        const auto slots=[](auto,Appearance){return std::uint8_t{};};
        const auto paint=[&](Accessories a,PowerScope source){
            overlay.offerAccessories(fixtureOwner,a,source,selected);
            overlay.present(fixtureOwner,slots);
        };
        const auto dots=[] {return std::count(lastPixels.begin(),lastPixels.end(),DWORD{0xffe8faff});};
        overlay.offer(fixtureOwner,{},scope);paint({},scope);
        const auto neutral=lastPixels;
        const auto idle=posts;
        for(int i=0;i<512;++i)paint({},scope);
        check(posts==idle&&lastPixels==neutral,"idle accessories do not submit or post paint");
        Accessories accessory;accessory.pads={low,PadMark{63,63,true,false}};
        paint(accessory,scope);
        check(dots()>=2,"Deck/PS5 both touch coordinates appear");
        const auto swipe=lastPixels;
        accessory.pads[0].x=40;accessory.pads[0].y=31;paint(accessory,scope);
        check(lastPixels!=swipe&&dots()>=2,"touch motion moves the dot");
        if(!deck){accessory.pads[1]=accessory.pads[0];paint(accessory,scope);}
        const auto sprites=deck?art::steamdeck::sprites:art::ps5::sprites;
        const auto rightBefore=deck?blueCount(art::steamdeck::touch[1][0],0,sprites):0;
        accessory.pads[0].click=true;accessory.keys=3;paint(accessory,scope);
        const auto pad=deck?art::steamdeck::touch[0][0]:art::ps5::touch[0][0];
        const auto special=deck?art::steamdeck::extra[1]:art::ps5::extra[3];
        check(blueCount(pad,0,sprites)>5&&blueCount(art::guide,0,sprites)>1&&blueCount(special,0,sprites)>1,
            "pad click, Guide and Quick Access/Mute have independent sprites");
        if(deck)check(blueCount(art::steamdeck::touch[1][0],0,sprites)==rightBefore,"Deck left click does not light the right pad");
        paint({},scope);check(lastPixels==neutral,"release (including overlapping contacts) restores exact neutral pixels");
        paint(accessory,scope);
        const auto heldPixels=lastPixels;
        const auto stale=scope;++scope[2];admittedScope=scope;
        overlay.reconcilePower(fixtureOwner,scope,[](auto){return Frame{};});
        paint(accessory,stale);check(lastPixels==neutral,"old power scope cannot relight touch or special keys");
        overlay.offer(fixtureOwner,{},scope);
        overlay.offerAccessories(fixtureOwner,accessory,scope,selected);
        const auto beforeLateOffer=paints;
        Frame oldFrame{};oldFrame.guide=true;
        overlay.offer(fixtureOwner,oldFrame,stale);
        overlay.offerAccessories(fixtureOwner,{},stale,selected);
        overlay.reconcilePower(fixtureOwner,stale,[](auto){return Frame{};});
        overlay.present(fixtureOwner,slots);
        check(visible&&paints==beforeLateOffer+1&&lastPixels==heldPixels,"late old frame must not evict queued current accessories or surface");
        overlay.offer(fixtureOwner,Frame{.oem=0x200000},scope);
        const auto beforeReentry=paints;
        overlay.present(fixtureOwner,[&](auto,Appearance){
            ++scope[2];admittedScope=scope;
            overlay.offer(fixtureOwner,{},scope);
            return std::uint8_t{1};
        });
        check(paints==beforeReentry,"old paint submitted after a successor frame arrived during drawing");
        overlay.present(fixtureOwner,slots);
        check(visible&&paints==beforeReentry+1&&lastPixels==neutral,"successor must draw without old accessory pixels after reentry");
        overlay.setEnabled(false);
        check((overlay.accessoryDemand()&3u)==0&&overlay.accessoryDemand()!=demand,"opt-out retires the accessory generation");
    }
    expectedArtHeight=art::height;
}
static void runDeckStickAlpha(){
    Overlay overlay;const PowerScope live{9,10,12};admittedScope=live;
    overlay.configure(fixtureOwner,true,{0,0,false,true,0},nullptr,current,0,100,Appearance::SteamDeck);
    expectedArtHeight=art::steamdeck::height;
    XINPUT_GAMEPAD pad{};
    const auto paint=[&](){
        overlay.offer(fixtureOwner,project(true,pad,false,0),live);
        overlay.present(fixtureOwner,[](auto,Appearance){return std::uint8_t{};});
    };
    const auto samples=[&](int dx){
        std::array<DWORD,2> centers{};
        for(int i=0;i<2;++i){
            const auto& s=art::steamdeck::sprites[art::neutralStick+i];
            centers[i]=at(MulDiv(s.x+s.w/2,fixtureWidth,art::width)+(i==0?dx:-dx),MulDiv(s.y+s.h/2,fixtureWidth,art::width));
        }
        return centers;
    };
    const auto transparent=[](auto centers){return (centers[0]>>24)==0&&(centers[1]>>24)==0;};
    paint();check(transparent(samples(0)),"idle Deck stick centers were not transparent");
    pad.sThumbLX=32767;pad.sThumbRX=-32767;
    paint();
    // The moving cap can overlap an antialiased line from the fixed artwork.
    for(const auto pixel:samples(2))check((pixel>>24)<64,"moved Deck stick centers retained an opaque fill");
    pad.wButtons=XINPUT_GAMEPAD_LEFT_THUMB|XINPUT_GAMEPAD_RIGHT_THUMB;
    paint();
    for(const auto pixel:samples(2))check((pixel>>24)>200&&(pixel&255)>((pixel>>16)&255)+55,"pressed Deck stick center lost the live highlight");
    pad={};paint();check(transparent(samples(0)),"Deck stick centers did not clear on release");
    overlay.setEnabled(false);expectedArtHeight=art::height;
}
static void runLegionGoS(){
    namespace gos=art::legion_go_s;
    Overlay overlay;const PowerScope live{8,10,12};admittedScope=live;
    overlay.configure(fixtureOwner,true,{0,0,false,true,0},nullptr,current,0,100,Appearance::Follow);
    expectedArtHeight=gos::height;
    const auto slots=[](std::uint64_t mask,Appearance selected){
        check(selected==Appearance::LegionGoS,"virtual OFF did not use the Go S slot projection");
        return static_cast<std::uint8_t>(mask);
    };
    const auto render=[&](const XINPUT_GAMEPAD& pad={},bool guide=false,std::uint64_t oem=0,bool connected=true){
        overlay.offer(fixtureOwner,project(connected,pad,guide,oem),live);
        overlay.present(fixtureOwner,slots,personaAppearance("disabled",false));
    };
    render();const auto idle=lastPixels;
    check(visible&&at(0,expectedArtHeight/2-1)==0,"Go S did not paint a transparent surface");
    constexpr std::array<WORD,Count> xinput{XINPUT_GAMEPAD_A,XINPUT_GAMEPAD_B,XINPUT_GAMEPAD_X,XINPUT_GAMEPAD_Y,
        XINPUT_GAMEPAD_LEFT_SHOULDER,XINPUT_GAMEPAD_RIGHT_SHOULDER,0,0,XINPUT_GAMEPAD_BACK,XINPUT_GAMEPAD_START,
        XINPUT_GAMEPAD_LEFT_THUMB,XINPUT_GAMEPAD_RIGHT_THUMB,XINPUT_GAMEPAD_DPAD_UP,XINPUT_GAMEPAD_DPAD_DOWN,
        XINPUT_GAMEPAD_DPAD_LEFT,XINPUT_GAMEPAD_DPAD_RIGHT};
    std::vector<decltype(lastPixels)> pressedFrames(Count);
    for(int i=0;i<Count;++i){
        XINPUT_GAMEPAD pad{};pad.wButtons=xinput[i];
        if(i==LT)pad.bLeftTrigger=XINPUT_GAMEPAD_TRIGGER_THRESHOLD;
        if(i==RT)pad.bRightTrigger=XINPUT_GAMEPAD_TRIGGER_THRESHOLD;
        render(pad);pressedFrames[i]=lastPixels;
        check(blueCount(i,0,gos::sprites)>0,"Go S standard input did not light its sprite");
        for(int j=0;j<i;++j)check(pressedFrames[i]!=pressedFrames[j],"Go S inputs lit indistinguishable frames");
        render();check(lastPixels==idle,"Go S button release did not restore the neutral frame");
    }
    for(unsigned i=0;i<4;++i){
        const auto slot=art::rear+i;
        render({},false,1ULL<<i);check(blueCount(slot,0,gos::sprites)>0,"Go S rear slot did not light");
        for(unsigned j=0;j<4;++j){
            if(i!=j)check(blueCount(art::rear+j,0,gos::sprites)==0,"Go S rear slot lit its neighbor");
        }
        render();check(lastPixels==idle,"Go S OEM release did not clear the highlight");
    }
    for(int slot:gos::extra)check(slot<0,"Go S artwork still has an extra OEM indicator");
    const auto alphaAt=[&](int x,int y){
        return at(MulDiv(x,fixtureWidth,gos::width),MulDiv(y,fixtureWidth,gos::width))>>24;
    };
    check(alphaAt(66,22)==0&&alphaAt(294,22)==0,"Go S still has a front shortcut outline");
    check(alphaAt(305,101)==0&&alphaAt(305,113)==0,"Go S still has a touchpad outline");
    for(unsigned i=4;i<8;++i){
        render({},false,1ULL<<i);check(lastPixels==idle,"Go S displayed a hidden OEM indicator");
    }
    render({},true);check(lastPixels==idle,"Go S displayed the hidden Guide indicator");render();
    XINPUT_GAMEPAD moving{};moving.sThumbLX=32767;moving.sThumbLY=-32767;
    moving.sThumbRX=-32767;moving.sThumbRY=32767;
    render(moving);check(lastPixels!=idle&&blueCount(LS,0,gos::sprites)==0&&blueCount(RS,0,gos::sprites)==0,
        "Go S stick movement did not remain unpressed");
    moving.wButtons=XINPUT_GAMEPAD_LEFT_THUMB|XINPUT_GAMEPAD_RIGHT_THUMB;
    render(moving);
    const auto blueAt=[&](int stick,int dx,int dy){
        const auto& tile=gos::sprites[stick];
        const auto pixel=at(MulDiv(tile.x+tile.w/2+dx,fixtureWidth,gos::width),
            MulDiv(tile.y+tile.h/2+dy,fixtureWidth,gos::width));
        return (pixel>>24)>160&&(pixel&255)>((pixel>>16)&255)+50;
    };
    check(blueAt(LS,7,7)&&blueAt(RS,-7,-7),"Go S pressed sticks did not follow both live axes");
    render(moving,true,255,false);check(lastPixels==idle,"Go S disconnect retained stale input");
    overlay.setEnabled(false);expectedArtHeight=art::height;
}
static void runEquivalentOffers(){
    Overlay overlay;const PowerScope live{11,12,13};admittedScope=live;
    const ymcc::huddrag::Position pos{0,0,false,true,0};
    overlay.configure(fixtureOwner,true,pos,nullptr,current);
    const auto slots=[](auto,Appearance){return std::uint8_t{};};
    const auto offer=[&](const Frame& frame){overlay.offer(fixtureOwner,frame,live);};
    const auto paint=[&](Appearance appearance,int height){expectedArtHeight=height;overlay.present(fixtureOwner,slots,appearance);};
    XINPUT_GAMEPAD pad{};pad.wButtons=XINPUT_GAMEPAD_LEFT_SHOULDER;
    offer(project(true,pad,false,0));paint(Appearance::Xbox,art::height);
    const auto beforePosts=posts,beforePaints=paints;
    for(int i=0;i<200;++i){
        pad.wButtons=(i&1)?0:XINPUT_GAMEPAD_LEFT_SHOULDER;
        pad.bLeftTrigger=(i&1)?255:0;
        offer(project(true,pad,false,0));
    }
    check(posts==beforePosts&&paints==beforePaints,"equivalent Xbox shoulder input queued a paint");
    const auto& g=art::legion_go_s::sprites;
    paint(Appearance::LegionGoS,art::legion_go_s::height);
    const auto switched=lastPixels;
    check(blueCount(LT,0,g)>0,"appearance switch lost the latest raw trigger");
    pad.wButtons=XINPUT_GAMEPAD_LEFT_SHOULDER;pad.bLeftTrigger=0;
    offer(project(true,pad,false,0));paint(Appearance::LegionGoS,art::legion_go_s::height);
    check(lastPixels!=switched,"Go S must distinguish trigger and bumper artwork");
    pad.wButtons=0;pad.bLeftTrigger=255;
    offer(project(true,pad,false,0));paint(Appearance::LegionGoS,art::legion_go_s::height);
    check(lastPixels==switched,"appearance switch did not match the direct trigger frame");
    offer(Frame{});paint(Appearance::LegionGoS,art::legion_go_s::height);
    check(blueCount(LT,0,g)==0,"disconnect did not clear a visible button");
    const auto stillPosts=posts,stillPaints=paints;
    offer(Frame{true});offer(Frame{true,true});
    check(posts==stillPosts&&paints==stillPaints,"invisible connection or Go S Guide edge queued a paint");
    paint(Appearance::Xbox,art::height);
    check(blueCount(art::guide)>0,"switch lost the latest raw Guide input");
    offer(Frame{});paint(Appearance::Xbox,art::height);
    check(blueCount(art::guide)==0,"disconnect left the visible Guide input active");
}
static void runNeutralFrameReuse(){
    namespace gos=art::legion_go_s;
    Overlay overlay;const PowerScope first{21,22,23},next{21,22,24};admittedScope=first;
    const ymcc::huddrag::Position pos{0,0,false,true,0};
    const auto show=[&](const Frame& frame,Appearance appearance=Appearance::LegionGoS){
        expectedArtHeight=artworkFor(appearance).height;
        overlay.offer(fixtureOwner,frame,admittedScope);
        overlay.present(fixtureOwner,[](auto mask,Appearance){return static_cast<std::uint8_t>(mask);},appearance);
    };
    overlay.configure(fixtureOwner,true,pos,nullptr,current);
    Frame neutral{};neutral.connected=true;
    show(neutral);const auto idle=lastPixels;
    Frame moving=neutral;moving.sticks={9,-9,-9,9};
    show(moving);const auto moved=lastPixels;
    check(moved!=idle,"moving stick fixture did not change pixels");
    Frame held=neutral;held.pressed=(1u<<LT)|(1u<<RS);held.oem=2;
    show(held);const auto active=lastPixels;
    check(blueCount(LT,0,gos::sprites)>0&&blueCount(art::rear+1,0,gos::sprites)>0,
        "cache fixture did not render its button and rear highlights");
    show(neutral);check(lastPixels==idle,"release did not restore the exact neutral pixels");
    show(held);check(lastPixels==active,"replayed neutral pixels changed a repeated held frame");
    show(neutral);
    show(moving);check(lastPixels==moved,"stick-only movement after neutral replay used a stale digital layer");
    show({});check(lastPixels==idle,"disconnect from movement did not restore neutral pixels");
    show(neutral,Appearance::Xbox);
    check(lastPixels!=idle,"appearance switch reused pixels from the Go S cache");
    show(neutral);check(lastPixels==idle,"switching back from Xbox changed the neutral Go S pixels");
    overlay.configure(fixtureOwner,true,pos,nullptr,current,0,50);
    expectedWidth=fixtureWidth/2;show(neutral);show(held);show(neutral);
    overlay.configure(fixtureOwner,true,pos,nullptr,current);
    expectedWidth=fixtureWidth;show(neutral);
    check(lastPixels==idle,"resizing after a cache hit used a stale pixel buffer");
    show(held);show(neutral);
    admittedScope=next;show(moving);
    check(lastPixels==moved,"first frame of a new power scope reused a stale button layer");
    show(neutral);check(lastPixels==idle,"new scope did not restore neutral pixels");
    overlay.setEnabled(false);expectedArtHeight=art::height;
}
static void runSingleStickReuse(){
    Overlay overlay;admittedScope={25,26,27};
    expectedArtHeight=art::legion_go_s::height;
    overlay.configure(fixtureOwner,true,{0,0,false,true,0},nullptr,current);
    const auto paint=[&]{overlay.present(fixtureOwner,[](auto,Appearance){return std::uint8_t{};},Appearance::LegionGoS);};
    const auto show=[&](const Frame& frame){overlay.offer(fixtureOwner,frame,admittedScope);paint();};
    const auto compareFull=[&](const char* error){
        const auto incremental=lastPixels;
        overlay.displayChanged(fixtureOwner);paint();
        check(lastPixels==incremental,error);
    };
    Frame moving{true};moving.sticks={8,-9,-8,9};moving.pressed=1u<<RS;
    show(moving);
    moving.sticks[0]=-8;moving.sticks[1]=9;show(moving);
    compareFull("left stick reused the wrong pixels or cleared the held right stick");
    moving.pressed|=1u<<LS;show(moving);
    moving.sticks[2]=8;moving.sticks[3]=-9;show(moving);
    compareFull("right stick reused the wrong pixels or cleared the held left stick");

    const Frame neutral{true};
    show(neutral);
    Frame held=neutral;held.pressed=1u<<A;held.sticks[0]=9;
    show(held);const auto active=lastPixels;
    show(neutral);show(held);
    check(lastPixels==active,"neutral replay reused a half missing the held button");
    compareFull("single-stick warm frame differs from a full redraw");
    overlay.setEnabled(false);expectedArtHeight=art::height;
}
static InputEpoch liveInputEpoch{1,1};
static InputEpoch readInputEpoch() noexcept {return liveInputEpoch;}
static void runInputEpoch(){
    Overlay overlay{nullptr,DisplayPath::Layered,nullptr,nullptr,readInputEpoch};
    admittedScope={7,6,5};
    const auto scope=admittedScope;
    overlay.configure(fixtureOwner,true,{0,0,false,true,0},nullptr,current);
    const auto plain=[](auto,Appearance){return std::uint8_t{};};
    overlay.offer(fixtureOwner,{},scope);
    overlay.present(fixtureOwner,plain);
    const auto neutral=lastPixels;
    XINPUT_GAMEPAD pad{};pad.wButtons=XINPUT_GAMEPAD_B;pad.sThumbRX=32767;
    const auto external=project(true,pad,true,0);
    const auto before=paints;
    overlay.offer(fixtureOwner,external,scope,liveInputEpoch);
    ++liveInputEpoch.topology;
    overlay.present(fixtureOwner,plain);
    check(paints==before&&lastPixels==neutral,"unplug after enqueue must not submit an old external frame");
    overlay.offer(fixtureOwner,external,scope,liveInputEpoch);
    overlay.present(fixtureOwner,plain);
    check(paints==before+1&&lastPixels!=neutral,"a fresh sample after topology change must light its controller");
    ++liveInputEpoch.identity;
    overlay.displayChanged(fixtureOwner);
    overlay.present(fixtureOwner,plain);
    check(paints==before+2&&lastPixels==neutral,"a same-slot replacement must clear the last painted old state on existing window work");

    auto old=external;old.oem=1ULL<<21;
    overlay.offer(fixtureOwner,old,scope,liveInputEpoch);
    const auto beforeResolve=posts;
    overlay.present(fixtureOwner,[&](auto,Appearance){++liveInputEpoch.topology;return std::uint8_t{1};});
    check(posts==beforeResolve+1&&paints==before+2&&lastPixels==neutral,
        "topology changing during OEM artwork resolution must defer before carrier submission");
    overlay.present(fixtureOwner,plain);
    check(lastPixels==neutral,"deferred frame must render neutral until a new sample arrives");

    const auto beforeReplacement=paints;
    overlay.offer(fixtureOwner,old,scope,liveInputEpoch);
    overlay.present(fixtureOwner,[&](auto,Appearance){
        overlay.offer(fixtureOwner,{},scope);
        return std::uint8_t{1};
    });
    check(paints==beforeReplacement&&lastPixels==neutral,"release received during paint must supersede the queued held frame");
    overlay.present(fixtureOwner,plain);
    const auto quietPosts=posts;
    for(int i=0;i<128;++i)overlay.offer(fixtureOwner,{},scope);
    check(posts==quietPosts&&lastPixels==neutral,"retired input must settle without further presentation work");

    overlay.offer(fixtureOwner,external,scope,liveInputEpoch);
    onLayeredSubmission=[]{++liveInputEpoch.identity;};
    overlay.present(fixtureOwner,plain);
    check(!visible&&lastPixels!=neutral,"submission-time identity change must hide already submitted stale input");
    overlay.present(fixtureOwner,plain);
    check(visible&&lastPixels==neutral,"the queued repaint must restore neutral on the same admitted scope");
    overlay.setEnabled(false);

    overlay.configure(fixtureOwner,true,{0,0,false,true,0},nullptr,current);
    overlay.offer(fixtureOwner,external,scope,liveInputEpoch);
    onDisplayShow=[]{++liveInputEpoch.topology;};
    overlay.present(fixtureOwner,plain);
    check(!visible,"show-time topology change must withdraw the obsolete first picture");
    overlay.present(fixtureOwner,plain);
    check(visible&&lastPixels==neutral,"show-time invalidation must recover without another hardware sample");
    overlay.setEnabled(false);
}
int main(){
    ULONG_PTR token=0;Gdiplus::GdiplusStartupInput input;
    if(Gdiplus::GdiplusStartup(&token,&input,nullptr)!=Gdiplus::Ok)return 2;
    int code=0;try{run();runArtPixels();runDrag();runPointerDrag();runInputWindowFailures();
#ifdef YMCC_GAMEPAD_IPC_PROJECTION
    runIpc();
#endif
    runAppearance();runAccessories();runDeckStickAlpha();runLegionGoS();runEquivalentOffers();runNeutralFrameReuse();runSingleStickReuse();runInputEpoch();
    std::cout<<"PASS "<<checks<<" checks\n";}catch(const std::exception& e){std::cerr<<"FAIL: "<<e.what()<<'\n';code=1;}
    Gdiplus::GdiplusShutdown(token);return code;
}
