#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cwchar>
#include <iostream>
#include <optional>
#include <string>
#include "desktop_mouse_diagnostics.h"
#include "json.hpp"

namespace ymcc::desktopMouse {
constexpr std::uint64_t InputSilenceLimitMs=400;
enum Action { LeftClick, RightClick, MiddleClick };
struct Event {enum Kind { Move, Wheel, Down, Up }; Kind kind; Action action; int x,y; bool positionOnly;};
struct Frame {std::uint64_t tick=0;bool fresh(ULONGLONG)const{return true;}};
}
namespace ymcc::mousePolicy { constexpr unsigned ForegroundTransientGraceMs=250; }
using namespace ymcc::desktopMouse;

static HWND window(unsigned n){return reinterpret_cast<HWND>(static_cast<UINT_PTR>(n));}
static ULONGLONG now=1000;
static DWORD flags=CURSOR_SHOWING,guiFlags=0;
static bool demand=false,gameClear=true,sourceCurrent=true,cursorKnown=true,shape=true,failSubmit=false;
static bool menuAtSubmission=false,loseFocusAtSubmission=false,moveFocusAtSubmission=false,foregroundMatches=true;
static unsigned reads=0,positions=0,wakes=0,firstWakes=0,guiReads=0,focusReads=0;
static bool ymccOnClip=false,ymccOnHit=false;
static unsigned ymccForegroundReads=0;
static unsigned buttonOutputs=0;
static POINT pos{20,20};
static HWND active=window(1),targetWindow=window(1),originWindow=window(1),capture=nullptr,foreground=window(1);
static std::atomic<int> g_mousePolicyMode{1};
static std::atomic<bool> g_domainLogEnabled[2]{false,true};
static RouteFacts g_desktopMouseRouteFacts;
static std::atomic<bool> g_desktopMouseCursorEvents{true};
static std::atomic<std::uint64_t> g_desktopMouseCursorEpoch{1};
static std::optional<ULONGLONG> g_desktopMousePendingFocusSince;
static bool g_desktopMouseInputActive=false;
static std::atomic<bool> g_desktopMouseFeeding{true};
static std::atomic<std::uint64_t> g_desktopMouseLastHeldSeen{0};
static struct Context {bool desktop=true,pointerOnly=false,explorer=true; DWORD pid=42;
    UINT_PTR window=1; std::string foregroundClass="CabinetWClass"; unsigned desktopFocusEpoch=1;
} g_desktopMouseContext;
static struct Takeover { Takeover view() const{return *this;} bool owned()const{return false;} } g_desktopMouseTakeover;
static Event mappedEvent{Event::Move,LeftClick,2,0,true};
static bool mappedPointerOnly=false;
static struct Mapper {
    bool pointerContinuation()const{return true;} bool pointerButtonHeld()const{return false;}
    template<class Send> bool frame(const Frame&,int,bool pointerOnly,Send send) const {
        mappedPointerOnly=pointerOnly;return send(mappedEvent)==1;
    }
} g_desktopMouseMapper;

static void desktopMouseRecordRouteFact(RouteFact fact){if(fact==RouteFact::FirstMoveWakeSubmitted)++firstWakes;}
static bool desktopMouseSetCursorDemand(bool wanted){const auto old=demand;demand=wanted;return old!=wanted;}
static bool desktopMouseYmccForeground(){++ymccForegroundReads;return foreground==window(9);}
static bool desktopMouseCurrent(){return gameClear&&!desktopMouseYmccForeground();}
static bool desktopMouseSourceCurrent(const Frame&){return sourceCurrent;}
static bool desktopMouseFocusCurrent(const Context&){++focusReads;return foregroundMatches;}
static bool desktopMouseAuthorityCurrent(){return gameClear;}
static int desktopMouseSend(const Event&){++buttonOutputs;return 1;}

static BOOL cursorInfo(CURSORINFO* out){++reads;out->flags=flags;out->hCursor=shape?reinterpret_cast<HCURSOR>(1):nullptr;return cursorKnown;}
static BOOL cursorPos(POINT* out){*out=pos;return TRUE;}
static BOOL clip(RECT* out){if(ymccOnClip)foreground=window(9);*out={0,0,1000,800};return TRUE;}
static BOOL position(int x,int y){++positions;pos={x,y};return TRUE;}
static HWND hit(POINT pt){if(ymccOnHit)foreground=window(9);return pt.x==pos.x&&pt.y==pos.y?originWindow:targetWindow;}
static DWORD owner(HWND h,LPDWORD pid){if(pid)*pid=h==window(8)?99:h==window(9)?777:42;return h?6:0;}
static HWND root(HWND h,UINT){return h;}
static HWND shell(){return window(2);}
static int className(HWND h,LPWSTR out,int n){
    const auto* name=h==window(2)?L"Progman":h==window(3)||h==window(8)?L"Shell_TrayWnd":L"CabinetWClass";
    return wcscpy_s(out,static_cast<size_t>(n),name)==0?static_cast<int>(std::wcslen(out)):0;
}
static BOOL gui(DWORD,GUITHREADINFO* out){
    ++guiReads;out->hwndActive=active;out->hwndCapture=capture;out->flags=guiFlags;
    if(menuAtSubmission&&guiReads==2)out->hwndMenuOwner=active;
    if(loseFocusAtSubmission&&guiReads==2)gameClear=false;
    if(moveFocusAtSubmission&&guiReads==2){foreground=window(8);foregroundMatches=false;}
    return TRUE;
}
static int metrics(int index){return index==SM_CXVIRTUALSCREEN?1000:index==SM_CYVIRTUALSCREEN?800:0;}
static HMONITOR monitor(POINT,DWORD){return reinterpret_cast<HMONITOR>(1);}
static UINT send(UINT count,INPUT* input,int size){
    if(count!=1||size!=sizeof(INPUT)||input->type!=INPUT_MOUSE||input->mi.dwFlags!=
       (MOUSEEVENTF_MOVE|MOUSEEVENTF_ABSOLUTE|MOUSEEVENTF_VIRTUALDESK))return 0;
    ++wakes;
    if(failSubmit)return 0;
    pos={input->mi.dx*1000/65536,input->mi.dy*800/65536};return 1;
}
#define GetTickCount64() ::now
#define GetCursorInfo ::cursorInfo
#define GetCursorPos ::cursorPos
#define GetClipCursor ::clip
#define SetCursorPos ::position
#define WindowFromPoint ::hit
#define GetWindowThreadProcessId ::owner
#define GetForegroundWindow() ::foreground
#define GetCurrentProcessId() 777UL
#define GetAncestor ::root
#define GetShellWindow ::shell
#define GetClassNameW ::className
#define GetGUIThreadInfo ::gui
#define GetSystemMetrics ::metrics
#define MonitorFromPoint ::monitor
#define SendInput ::send
#include "consumer.inc"

int main(){
    unsigned total=0,failed=0;
    const auto check=[&](bool ok,const char* name){++total;if(!ok)++failed;std::cout<<(ok?"PASS ":"FAIL ")<<name<<'\n';};
    const auto reset=[&](unsigned n,const char* name){
        now+=1000;g_desktopMouseContext={true,false,true,n==8?99UL:42UL,n,name,1};
        active=targetWindow=originWindow=foreground=window(n);capture=nullptr;guiFlags=0;pos={20,20};
        flags=CURSOR_SHOWING;demand=false;gameClear=sourceCurrent=cursorKnown=shape=true;
        failSubmit=menuAtSubmission=loseFocusAtSubmission=moveFocusAtSubmission=false;foregroundMatches=true;
        g_desktopMousePendingFocusSince.reset();g_mousePolicyMode=1;
        g_desktopMouseCursorEvents=true;
        reads=positions=wakes=firstWakes=guiReads=focusReads=buttonOutputs=0;
        ymccOnClip=ymccOnHit=false;ymccForegroundReads=0;
    };
    const auto move=[](bool positionOnly=false){guiReads=0;return desktopMouseDispatch({Event::Move,LeftClick,2,0,positionOnly},{});};
    reset(1,"CabinetWClass");
    check(move()&&wakes==1&&firstWakes==1&&reads==1&&pos.x==22,"Explorer first thrust primes even when reported visible");
    for(unsigned i=0;i<60;++i){now+=8;move();}
    check(wakes==1&&reads==2,"visible steady motion stays position-only with one confirmation");
    reset(2,"Progman");flags=CURSOR_SUPPRESSED;
    check(move()&&wakes==1&&reads==1,"suppressed desktop wakes without touch");
    now+=120;move();now+=5;move();now+=120;move();now+=5;move();
    check(wakes==2&&reads==3,"unresolved suppression retries once and confirms on active motion");
    reset(3,"Shell_TrayWnd");
    check(move()&&wakes==1&&firstWakes==1,"genuine active taskbar primes");
    reset(8,"Shell_TrayWnd");
    check(move()&&!wakes&&positions==1,"taskbar class without real shell ownership cannot prime");
    reset(1,"CabinetWClass");originWindow=window(2);
    check(move()&&!wakes&&positions==1,"cross-root positioning does not inject a wake");
    reset(1,"CabinetWClass");g_desktopMouseContext.pointerOnly=true;flags=0;
    check(move()&&!reads&&!wakes&&positions==1,"Start11 pointer-only does not inject or read visibility");
    reset(1,"CabinetWClass");capture=window(1);
    check(move()&&!reads&&!wakes&&positions==1,"capture stays position-only");
    reset(1,"CabinetWClass");menuAtSubmission=true;
    check(move()&&reads==1&&!wakes&&positions==1,"late menu ownership cancels first injection, not positioning");
    reset(1,"CabinetWClass");loseFocusAtSubmission=true;
    check(!move()&&reads==1&&!wakes&&!positions,"late foreground revocation prevents output");
    reset(1,"CabinetWClass");g_desktopMousePendingFocusSince=now;
    check(move()&&!reads&&!wakes&&positions==1,"unknown focus grace stays position-only");
    reset(1,"CabinetWClass");sourceCurrent=false;
    check(!move()&&!wakes&&!positions,"stale physical source cannot prime");
    reset(1,"CabinetWClass");failSubmit=true;
    check(move()&&wakes==1&&firstWakes==0&&positions==1,"rejected wake falls back to positioning");
    reset(1,"OtherDesktopApp");g_desktopMouseContext.explorer=false;shape=false;
    check(move()&&wakes==1,"showing without a cursor handle is not visible");
    reset(1,"OtherDesktopApp");g_desktopMouseContext.explorer=false;
    check(move()&&wakes==1&&firstWakes==1&&reads==1,"ordinary app first thrust primes even when reported visible");
    for(unsigned i=0;i<60;++i){now+=8;move();}
    check(wakes==1&&reads==2,"ordinary app steady motion needs no extra injection");
    reset(1,"OtherDesktopApp");g_desktopMouseContext.explorer=false;cursorKnown=false;
    check(move()&&wakes==1&&firstWakes==1,"unknown visibility still primes an eligible first thrust");
    reset(1,"OtherDesktopApp");g_desktopMouseContext.explorer=false;originWindow=window(5);
    check(move()&&!wakes&&positions==1,"same process across roots only positions");
    reset(1,"OtherDesktopApp");g_desktopMouseContext.explorer=false;targetWindow=window(5);flags=CURSOR_SUPPRESSED;
    check(move()&&!wakes&&!reads&&positions==1,"foreign root does not request a visibility read or wake");
    reset(1,"OtherDesktopApp");g_desktopMouseContext.explorer=false;
    check(move(true)&&!reads&&!wakes&&positions==1,"position-only gesture does not spend its first wake");
    now+=8;
    check(move()&&firstWakes==1&&reads==1,"first safe movement after position-only motion can prime");
    const auto focusChangesTo=[](unsigned n){active=foreground=window(n);foregroundMatches=false;};
    reset(1,"CabinetWClass");focusChangesTo(8);
    check(move()&&!reads&&!wakes&&positions==1&&g_desktopMousePendingFocusSince==now,
        "Auto movement within the click batch bridges an early foreground change without waking the cursor");
    const auto original=now;now+=249;focusChangesTo(5);
    check(move()&&positions==2&&g_desktopMousePendingFocusSince==original,"another foreground change does not renew the movement grace");
    ++now;
    check(!move()&&positions==2&&!wakes,"unknown foreground motion ends at the original grace deadline");
    using Clock=std::chrono::steady_clock;
    check(desktopMouseDeadline()==Clock::time_point::max(),"spent foreground grace cannot spin the idle mouse worker");
    g_desktopMouseInputActive=true;
    g_desktopMouseLastHeldSeen.store(now);
    const auto earliestSilenceDeadline=Clock::now()+std::chrono::milliseconds(InputSilenceLimitMs);
    const auto deadline=desktopMouseDeadline();
    check(deadline>=earliestSilenceDeadline&&deadline!=Clock::time_point::max(),
        "spent foreground grace keeps the real active-input watchdog deadline");
    g_desktopMouseInputActive=false;
    reset(1,"CabinetWClass");moveFocusAtSubmission=true;
    check(move()&&positions==1&&!wakes&&g_desktopMousePendingFocusSince==now,
        "foreground movement during cursor wake preparation becomes position-only");
    reset(1,"CabinetWClass");focusChangesTo(8);gameClear=false;
    check(!move()&&!positions&&!wakes,"confirmed game cannot enter the movement grace");
    reset(1,"CabinetWClass");focusChangesTo(9);
    check(!move()&&!positions&&!wakes,"YMCC foreground does not receive bridged motion");
    reset(1,"CabinetWClass");focusChangesTo(8);sourceCurrent=false;
    check(!move()&&!positions&&!wakes,"pending motion must still come from the current hand controller");
    reset(1,"CabinetWClass");active=window(8);
    check(!move()&&!positions&&!wakes&&!g_desktopMousePendingFocusSince,"different GUI active window alone cannot open a foreground grace");
    reset(1,"CabinetWClass");focusChangesTo(8);g_mousePolicyMode=2;
    check(!move()&&!positions&&!wakes&&!g_desktopMousePendingFocusSince,"manual mode keeps its existing in-batch movement routing");
    const auto unboundMove=[](bool positionOnly=false){return desktopMouseDispatchUnbound({Event::Move,LeftClick,2,0,positionOnly},{});};
    const auto rightClick=[] {return desktopMouseDispatchUnbound({Event::Down,RightClick,0,0,false},{});};
    reset(1,"CabinetWClass");active=foreground=window(8);flags=CURSOR_SUPPRESSED;
    check(unboundMove(true)&&positions==1&&!reads&&!guiReads&&!wakes,
        "unbound click-frame motion moves without cursor wake or GUI probes before capture arrives");
    check(rightClick()&&buttonOutputs==1,"right click still reaches Windows during the unbound move");
    for(unsigned i=0;i<20;++i){now+=8;unboundMove(true);}
    check(positions==21&&!reads&&!guiReads&&!wakes,"held click motion does not wake the cursor across foreground rebinding");
    now+=8;
    check(unboundMove()&&wakes==1&&firstWakes==1&&reads==1,
        "the first eligible move after the click can still wake a suppressed cursor");
    reset(1,"CabinetWClass");foreground=window(8);active=window(5);capture=window(2);
    check(unboundMove()&&positions==1&&!wakes,"folder popup capture does not stop positioning");
    check(rightClick()&&buttonOutputs==1,"right click does not require a bound active window");
    now+=600;foreground=nullptr;
    check(unboundMove()&&positions==2,"unresolved focus does not stop mapping after the legacy grace");
    originWindow=window(9);
    check(!rightClick()&&buttonOutputs==1,"click through the fallback still cannot target YMCC");
    reset(1,"GameWindow");flags=CURSOR_SUPPRESSED;
    check(unboundMove()&&wakes==1&&firstWakes==1,"manual route wakes a suppressed pointer in the active root");
    reset(1,"CabinetWClass");flags=CURSOR_SUPPRESSED;originWindow=window(2);targetWindow=window(3);
    check(unboundMove()&&wakes==1&&firstWakes==1&&reads==1,"first suppressed movement wakes across Explorer and taskbar roots");
    flags=CURSOR_SHOWING;
    for(unsigned i=0;i<128;++i){now+=8;unboundMove();}
    check(wakes==1&&reads==2,"hooked motion does not periodically recheck cursor visibility");
    flags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;now+=8;
    check(unboundMove()&&wakes==2&&reads==3,"cursor event starts a new bounded wake");
    reset(1,"CabinetWClass");flags=CURSOR_SUPPRESSED;targetWindow=window(9);
    check(unboundMove()&&!wakes&&positions==1,"cursor wake does not inject on a YMCC window");
    reset(1,"GameWindow");flags=CURSOR_SUPPRESSED;guiFlags=GUI_POPUPMENUMODE;
    check(unboundMove()&&positions==1&&!wakes,"manual route moves without injecting a wake across a menu");
    for(unsigned i=0;i<60;++i){now+=8;unboundMove();}
    check(positions==61&&!wakes&&guiReads==2&&reads==3,"menu capture does not lead to per-frame wake probes");
    reset(1,"CabinetWClass");sourceCurrent=false;
    check(!unboundMove()&&!rightClick()&&!positions&&!buttonOutputs,"fallback rejects a revoked physical input source");

    reset(1,"CabinetWClass");
    check(unboundMove()&&positions==1&&ymccForegroundReads==1,"ordinary visible movement checks YMCC foreground only at submission");
    ymccForegroundReads=0;
    check(rightClick()&&buttonOutputs==1&&ymccForegroundReads==1,"ordinary right click checks YMCC foreground only at submission");
    reset(1,"CabinetWClass");ymccOnClip=true;
    check(!unboundMove(true)&&!positions&&!wakes,"YMCC becoming foreground during pointer calculation prevents movement");
    reset(1,"CabinetWClass");ymccOnHit=true;
    check(!rightClick()&&!buttonOutputs,"YMCC becoming foreground during the click hit test prevents submission");
    reset(1,"CabinetWClass");flags=CURSOR_SUPPRESSED;foreground=window(9);
    check(!unboundMove()&&!wakes&&!positions,"hidden cursor cannot wake while YMCC owns the foreground");
    foreground=window(1);
    check(unboundMove()&&wakes==1&&firstWakes==1,"revoked motion did not spend the first cursor wake");

    for(const int mode:{1,2}){
        reset(1,"CabinetWClass");g_mousePolicyMode=mode;flags=CURSOR_SUPPRESSED;
        capture=window(8);guiFlags=GUI_POPUPMENUMODE;
        mappedEvent={Event::Move,LeftClick,2,0,true};
        check(mapFrame({})&&!mappedPointerOnly&&positions==1&&!focusReads&&!guiReads&&!reads&&!wakes,
            "ordinary click-frame motion skips foreground and menu routing in both enabled modes");
        mappedEvent={Event::Down,RightClick,0,0,false};
        check(mapFrame({})&&buttonOutputs==1&&!focusReads&&!guiReads,
            "ordinary right click follows Windows capture without running the bound route");
        mappedEvent={Event::Move,LeftClick,2,0,true};foregroundMatches=false;foreground=nullptr;
        for(unsigned i=0;i<32;++i){now+=8;mapFrame({});}
        check(positions==33&&!focusReads&&!guiReads,"unresolved ordinary focus does not interrupt held-stick movement");
        foreground=window(9);
        check(!mapFrame({})&&positions==33,"live YMCC foreground still blocks ordinary dispatch");
        foreground=window(1);gameClear=false;
        check(!mapFrame({})&&positions==33,"revoked output authority still blocks ordinary dispatch");
    }
    reset(1,"Start11");g_desktopMouseContext.pointerOnly=true;flags=CURSOR_SUPPRESSED;
    mappedEvent={Event::Move,LeftClick,2,0,false};
    check(mapFrame({})&&mappedPointerOnly&&positions==1&&focusReads&&guiReads&&!wakes,
        "resolved Start11 keeps bound pointer-only routing and does not inject a wake");

    const auto rows=[] {return g_desktopMouseRouteFacts.firstMoveSnapshot<nlohmann::json>(now)["rows"];};
    const auto arm=[] {g_desktopMouseRouteFacts.armFirstMove(now-20,now-10,now);};
    const auto unbound=[&](int dx,bool positionOnly){return desktopMouseDispatchUnbound({Event::Move,LeftClick,dx,0,positionOnly},{now});};
    reset(1,"CabinetWClass");arm();pos.x=999;flags=CURSOR_SUPPRESSED;
    check(unbound(2,false)&&rows().empty(),"clipped no-op does not become first distinct-point submission");
    pos.x=20;sourceCurrent=false;
    check(!unbound(2,true)&&rows().empty(),"refused physical source publishes nothing");
    sourceCurrent=true;now+=8;
    check(unbound(2,true)&&unbound(2,true)&&rows().size()==1&&rows()[0]["submittedTickMs"]==now&&
        rows()[0]["requestTickMs"]==now-28&&rows()[0]["api"]=="SetCursorPos",
        "only the first accepted position publishes its startup and output clocks");
    reset(1,"CabinetWClass");arm();
    check(desktopMouseDispatch({Event::Move,LeftClick,2,0,false},{now})&&rows().size()==2&&rows()[1]["api"]=="SendInput",
        "accepted wake can be the first distinct-point submission");
    reset(1,"CabinetWClass");arm();g_desktopMouseRouteFacts.cancelFirstMove();
    check(unbound(2,true)&&rows().size()==2,"stopped feed cannot publish a first move");
    arm();g_domainLogEnabled[1]=false;
    check(unbound(2,true),"output still works with detail disabled");
    g_domainLogEnabled[1]=true;
    check(unbound(2,true)&&rows().size()==2,"later diagnostic opt-in does not relabel the first move");
    unsigned clockReads=0;
    RouteFacts bounded;
    const auto clock=[&]{++clockReads;return now;};
    bounded.armFirstMove(now-20,0,now);
    bounded.recordMove(RouteFact::PositionSubmitted,true,true,now,clock);
    check(clockReads==0,"missing refresh proof does not arm first move diagnostics");
    for(unsigned i=0;i<20;++i){
        bounded.armFirstMove(now-20,now-10,now);
        bounded.recordMove(RouteFact::PositionSubmitted,true,true,now-1,clock);
        bounded.recordMove(RouteFact::PositionSubmitted,true,true,now,clock);
        bounded.recordMove(RouteFact::PositionSubmitted,true,true,now,clock);
    }
    check(clockReads==16&&bounded.firstMoveSnapshot<nlohmann::json>(now)["rows"].size()==16&&
        bounded.firstMoveSnapshot<nlohmann::json>(now-1)["rows"].empty(),
        "bounded snapshot takes no clocks on steady motion and hides unpublished-at-cutoff rows");
    std::cout<<total<<" checks, "<<failed<<" failed\n";
    return failed?1:0;
}
