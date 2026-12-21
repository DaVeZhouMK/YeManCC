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
#include "desktop_mouse_fse_recovery.h"
#include "json.hpp"

namespace ymcc::desktopMouse {
constexpr std::uint64_t InputSilenceLimitMs=400;
#include "events.inc"
constexpr unsigned Xbox=1;
struct Frame {std::uint64_t tick=0;struct {std::uint64_t power=91;unsigned kind=Xbox;} source;bool fresh(ULONGLONG)const{return true;}};
}
namespace ymcc::mousePolicy { constexpr unsigned ForegroundTransientGraceMs=250; }
using namespace ymcc::desktopMouse;

static HWND window(unsigned n){return reinterpret_cast<HWND>(static_cast<UINT_PTR>(n));}
static ULONGLONG now=1000;
static DWORD flags=CURSOR_SHOWING,guiFlags=0;
static bool gameClear=true,sourceCurrent=true,cursorKnown=true,shape=true,failSubmit=false;
static bool menuAtSubmission=false,loseFocusAtSubmission=false,moveFocusAtSubmission=false,foregroundMatches=true;
static bool advanceCursorFocusAtSubmission=false;
static bool advanceCursorDisplayAtSubmission=false,win5Board=false;
static unsigned reads=0,positions=0,wakes=0,firstWakes=0,guiReads=0,focusReads=0;
static bool ymccOnClip=false,ymccOnHit=false;
static unsigned ymccForegroundReads=0;
static unsigned buttonOutputs=0;
static std::array<DWORD,4> clickPackets{};
static POINT pos{20,20};
static HWND active=window(1),targetWindow=window(1),originWindow=window(1),capture=nullptr,foreground=window(1);
static std::atomic<int> g_mousePolicyMode{1};
static std::atomic<bool> g_domainLogEnabled[2]{false,true};
static RouteFacts g_desktopMouseRouteFacts;
static std::atomic<bool> g_desktopMouseCursorEvents{true};
static std::atomic<bool> g_desktopMouseCursorDemand{false},g_desktopMouseBackendSelected{true},g_exitRequested{false};
static std::atomic<HWND> g_desktopMouseCursorHookWindow{nullptr};
static HWINEVENTHOOK g_mouseCursorHook=nullptr;
static constexpr UINT WM_MOUSE_CURSOR_HOOK_RECONCILE=WM_USER+36;
static unsigned queuedHookMessages=0,hookInstalls=0,hookRemovals=0;
static bool hookInstallAllowed=true;
static std::atomic<std::uint64_t> g_desktopMouseCursorEpoch{1};
[[maybe_unused]] static std::atomic<std::uint64_t> g_desktopMouseDisplayRelight{0};
[[maybe_unused]] static std::atomic<std::uint64_t> g_desktopMouseFocusEpoch{1};
static std::optional<ULONGLONG> g_desktopMousePendingFocusSince;
static bool g_desktopMouseInputActive=false;
static std::atomic<bool> g_desktopMouseFeeding{true};
static std::atomic<std::uint64_t> g_desktopMouseLastHeldSeen{0};
static struct Context {bool desktop=true,pointerOnly=false,explorer=true; DWORD pid=42;
    UINT_PTR window=1; std::string foregroundClass="CabinetWClass"; unsigned desktopFocusEpoch=1;
    bool exclusiveDesktop=false;
} g_desktopMouseContext;
static struct Takeover { Takeover view() const{return *this;} bool owned()const{return false;} } g_desktopMouseTakeover;
static Event mappedEvent{Event::Move,LeftClick,2,0,true};
static bool mappedPointerOnly=false;
static struct Mapper {
    bool pointerContinuation()const{return true;} bool pointerButtonHeld()const{return false;}
    template<class Send> bool frame(const Frame&,int,bool pointerOnly,Send send,bool=false) const {
        mappedPointerOnly=pointerOnly;return send(mappedEvent)==1;
    }
} g_desktopMouseMapper;

static void desktopMouseRecordRouteFact(RouteFact fact){
    if(fact==RouteFact::FirstMoveWakeSubmitted)++firstWakes;
    if(g_domainLogEnabled[1])g_desktopMouseRouteFacts.record(fact);
}
static bool desktopMouseYmccForeground(){++ymccForegroundReads;return foreground==window(9);}
static bool desktopMouseCurrent(){return gameClear&&!desktopMouseYmccForeground();}
static bool desktopMouseSourceCurrent(const Frame&){return sourceCurrent;}
static bool desktopMouseFocusCurrent(const Context&){++focusReads;return foregroundMatches;}
// Direct gesture cases start after the activation edge (covered by the production pump fixture).
static bool activationOnMove=false;
static bool desktopMouseActivationCurrent(){return false;}
static bool desktopMouseAuthorityCurrent(){return gameClear;}
static bool nativeDesktopMouseSupported() noexcept {return win5Board;}
static bool desktopMouseQueueTouchKeyboard(){return false;}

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
static void desktopMouseNoteDisplayRelit(int previous,DWORD state) noexcept;
static BOOL gui(DWORD,GUITHREADINFO* out){
    ++guiReads;out->hwndActive=active;out->hwndCapture=capture;out->flags=guiFlags;
    if(menuAtSubmission&&guiReads==2)out->hwndMenuOwner=active;
    if(loseFocusAtSubmission&&guiReads==2)gameClear=false;
    if(moveFocusAtSubmission&&guiReads==2){foreground=window(8);foregroundMatches=false;}
    if(advanceCursorFocusAtSubmission&&guiReads==2)++g_desktopMouseFocusEpoch;
    if(advanceCursorDisplayAtSubmission&&guiReads==2)desktopMouseNoteDisplayRelit(0,1);
    return TRUE;
}
static int metrics(int index){return index==SM_CXVIRTUALSCREEN?1000:index==SM_CYVIRTUALSCREEN?800:0;}
static HMONITOR monitor(POINT,DWORD){return reinterpret_cast<HMONITOR>(1);}
static BOOL postHook(HWND window,UINT message,WPARAM,LPARAM){
    if(window!=g_desktopMouseCursorHookWindow||message!=WM_MOUSE_CURSOR_HOOK_RECONCILE)return FALSE;
    ++queuedHookMessages;return TRUE;
}
static HWINEVENTHOOK installHook(DWORD,DWORD,HMODULE,WINEVENTPROC,DWORD,DWORD,DWORD){
    ++hookInstalls;
    return hookInstallAllowed?reinterpret_cast<HWINEVENTHOOK>(static_cast<UINT_PTR>(hookInstalls)):nullptr;
}
static BOOL removeHook(HWINEVENTHOOK){++hookRemovals;return TRUE;}
static UINT send(UINT count,INPUT* input,int size){
    if(count!=1||size!=sizeof(INPUT)||input->type!=INPUT_MOUSE)return 0;
    if(input->mi.dwFlags!=(MOUSEEVENTF_MOVE|MOUSEEVENTF_ABSOLUTE|MOUSEEVENTF_VIRTUALDESK)){
        if(buttonOutputs>=clickPackets.size())return 0;
        clickPackets[buttonOutputs++]=input->mi.dwFlags;
        return 1;
    }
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
#define PostMessageW ::postHook
#define SetWinEventHook ::installHook
#define UnhookWinEvent ::removeHook
#include "consumer.inc"

// Run the real exit block against the same cursor cache and packet sink as movement.
static std::atomic<std::uint64_t> g_desktopMouseSafety{1};
static unsigned reoffers=0,exits=0;
static void nativeDesktopMouseReofferAfterReturn(std::nullptr_t){++reoffers;}
static void appendNativeLifecycleLog(const char*,const nlohmann::json& detail){
    if(detail.at("stage")=="exit-observed")++exits;
}
static void observeXbox(FseExitObservation& fse,std::optional<bool> xboxActive,bool sameFocus=true,bool samePower=true){
    const struct Power {std::uint64_t generation=91,suspendSerial=1;} power;
    const auto epoch=g_desktopMouseFocusEpoch.load(),safety=g_desktopMouseSafety.load();
    const bool fseOnly=true,windowChangedWithoutEvent=false;
    const auto current=[&]{return sameFocus;};
    const auto sharedPowerLifecycleCurrent=[&](Power){return samePower;};
    const bool freshFseExit=fse.observe(epoch,power.generation,power.suspendSerial,1,now,
        xboxActive.has_value(),xboxActive.value_or(false),true);
#include "exit.inc"
}

int main(int argc,char** argv){
    unsigned total=0,failed=0;
    const auto check=[&](bool ok,const char* name){++total;if(!ok)++failed;std::cout<<(ok?"PASS ":"FAIL ")<<name<<'\n';};
    const auto reset=[&](unsigned n,const char* name){
        now+=1000;g_desktopMouseContext={true,false,true,n==8?99UL:42UL,n,name,1};
        active=targetWindow=originWindow=foreground=window(n);capture=nullptr;guiFlags=0;pos={20,20};
        flags=CURSOR_SHOWING;g_desktopMouseCursorDemand=false;gameClear=sourceCurrent=cursorKnown=shape=true;
        failSubmit=menuAtSubmission=loseFocusAtSubmission=moveFocusAtSubmission=advanceCursorFocusAtSubmission=false;
        advanceCursorDisplayAtSubmission=win5Board=false;
        foregroundMatches=true;
        g_desktopMouseFeeding=true;
        g_desktopMouseBackendSelected=true;
        g_desktopMousePendingFocusSince.reset();g_mousePolicyMode=1;
        g_desktopMouseCursorEvents=true;
        g_desktopMouseCursorHookWindow=nullptr;g_mouseCursorHook=nullptr;
        queuedHookMessages=hookInstalls=hookRemovals=0;hookInstallAllowed=true;
        reads=positions=wakes=firstWakes=guiReads=focusReads=buttonOutputs=0;
        clickPackets={};reoffers=exits=0;
        ymccOnClip=ymccOnHit=false;ymccForegroundReads=0;
    };
    const auto move=[](bool positionOnly=false){guiReads=0;return desktopMouseDispatch({Event::Move,LeftClick,2,0,positionOnly},{});};
    const auto atPower=[](std::uint64_t power,bool positionOnly=false,int dx=2){
        return desktopMouseDispatchUnbound({Event::Move,LeftClick,dx,0,positionOnly},{now,{power}});
    };
    // Mirror the cursor invalidation at disarm, without assuming a display notice.
    const auto disarmForWake=[] {
        g_desktopMouseFeeding=false;desktopMouseSetCursorDemand(false);++g_desktopMouseCursorEpoch;
    };
    if(argc==2&&std::string_view(argv[1])=="--cadence"){
        constexpr unsigned frames=7500;
        nlohmann::ordered_json rows=nlohmann::ordered_json::object();
        const auto start=[&](bool hooked=true){
            reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
            g_desktopMouseCursorEvents=hooked;g_desktopMouseInputActive=false;
        };
        unsigned accepted=0;
        const auto tick=[&](bool positionOnly=false){
            now+=8;
            const int dx=pos.x<100?2:-2;
            accepted+=desktopMouseDispatchUnbound({Event::Move,LeftClick,dx,0,positionOnly},{})==1;
        };
        const auto clearCounts=[&]{reads=positions=wakes=guiReads=accepted=0;};
        const auto warm=[&]{for(unsigned i=0;i<20;++i)tick();clearCounts();};
        const auto sample=[&](const char* name,bool idleDeadline=false){
            rows[name]={{"cursorReads",reads},{"guiReads",guiReads},{"wakeAttempts",wakes},
                {"positions",positions},{"accepted",accepted},{"idleDeadlineInfinite",idleDeadline}};
        };
        start();clearCounts();
        desktopMouseNoteDisplayRelit(0,1);now+=60000;
        sample("idle-relight",desktopMouseDeadline()==std::chrono::steady_clock::time_point::max());
        start();warm();
        for(unsigned i=0;i<frames;++i)tick();
        sample("steady-hooked");
        start(false);warm();
        for(unsigned i=0;i<frames;++i)tick();
        sample("steady-no-hook");
        start();warm();
        for(unsigned i=0;i<frames;++i){++g_desktopMouseCursorEpoch;tick();}
        sample("event-storm");
        for(const bool released:{false,true}){
            start();clearCounts();flags=CURSOR_SUPPRESSED;capture=window(1);
            for(unsigned i=0;i<frames;++i){
                if(i==1){flags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;}
                if(i==33){flags=CURSOR_SUPPRESSED;if(released)capture=nullptr;}
                if(released&&wakes)flags=CURSOR_SHOWING;
                tick();
            }
            sample(released?"notified-gui-hold-released":"notified-gui-hold-persistent");
        }
        for(const auto name:{"visible-relight","late-suppression","failed-confirm-recover","failed-confirm-persistent","relight-position-only"}){
            const std::string_view scenario{name};
            start();warm();
            desktopMouseNoteDisplayRelit(0,1);
            for(unsigned i=0;i<frames;++i){
                if(i==1&&scenario=="late-suppression")flags=CURSOR_SUPPRESSED;
                if(i==16&&scenario.starts_with("failed-confirm"))cursorKnown=false;
                if(i==17&&scenario=="failed-confirm-recover"){cursorKnown=true;flags=CURSOR_SUPPRESSED;}
                tick(scenario=="relight-position-only");
            }
            sample(name);
        }
        const auto wake=[&](bool changedPower,bool positionOnly,const char* name){
            start();warm();disarmForWake();now+=60000;g_desktopMouseFeeding=true;
            for(unsigned i=0;i<frames;++i){
                now+=8;
                if(i==1&&changedPower)flags=CURSOR_SUPPRESSED;
                if(i>16&&wakes)flags=CURSOR_SHOWING;
                accepted+=atPower(changedPower?92:91,positionOnly,pos.x<100?2:-2)==1;
            }
            sample(name);
        };
        wake(false,false,"same-power-rearm");
        wake(true,true,"new-power-position-only");
        wake(true,false,"new-power-late-suppression");
        for(const bool relieved:{false,true}){
            start();warm();disarmForWake();now+=60000;g_desktopMouseFeeding=true;
            cursorKnown=false;
            for(unsigned i=0;i<frames;++i){
                now+=8;
                if(relieved&&i==1){cursorKnown=true;flags=CURSOR_SUPPRESSED;}
                if(relieved&&i==17)flags=CURSOR_SHOWING;
                accepted+=atPower(92,false,pos.x<100?2:-2)==1;
            }
            sample(relieved?"new-power-first-unknown-then-suppressed":"new-power-first-unknown-persistent");
        }
        const auto readCount=[&](const char* name){return rows[name]["cursorReads"].get<unsigned>();};
        const auto noWake=[&](const char* name){return rows[name]["guiReads"]==0&&rows[name]["wakeAttempts"]==0;};
        bool budgetOk=rows["idle-relight"]["idleDeadlineInfinite"]==true;
        for(const auto* name:{"idle-relight","steady-hooked","relight-position-only"})
            budgetOk=budgetOk&&readCount(name)==0&&noWake(name);
        budgetOk=budgetOk&&readCount("steady-no-hook")<=40&&noWake("steady-no-hook")&&
            readCount("event-storm")<=235&&noWake("event-storm");
        for(const auto* name:{"visible-relight","late-suppression","failed-confirm-recover","failed-confirm-persistent"})
            budgetOk=budgetOk&&readCount(name)<=3&&rows[name]["wakeAttempts"].get<unsigned>()<=1;
        budgetOk=budgetOk&&readCount("same-power-rearm")==1&&noWake("same-power-rearm")&&
            readCount("new-power-position-only")==0&&noWake("new-power-position-only")&&
            readCount("new-power-late-suppression")==3&&rows["new-power-late-suppression"]["wakeAttempts"]==1;
        for(const auto& row:rows.items())
            budgetOk=budgetOk&&row.value()["accepted"]==(row.key()=="idle-relight"?0:frames);
        std::cout<<rows.dump()<<'\n';
        if(!budgetOk){std::cerr<<"A cursor scenario exceeded the check budget or dropped movement\n";return 1;}
        return 0;
    }
    if(argc!=1)return 2;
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
    reset(1,"CabinetWClass");g_desktopMouseContext.exclusiveDesktop=true;flags=CURSOR_SUPPRESSED;
    check(unboundMove()&&wakes==1,"Win5 starts with its normal cursor prime");
    flags=CURSOR_SHOWING;
    for(unsigned i=0;i<20;++i){now+=8;unboundMove();}
    check(reads==2&&wakes==1,"Win5 confirms the first move without reading on each frame");
    flags=CURSOR_SUPPRESSED; // Missing cursor event while the hook is installed.
    for(unsigned i=0;i<750;++i){now+=8;unboundMove();}
    check(reads==2&&wakes==1,"Win5 steady motion adds no visibility polling with a live cursor hook");
    ++g_desktopMouseFocusEpoch;
    for(unsigned i=0;i<70;++i){now+=8;unboundMove(true);}
    check(reads==2&&wakes==1,"Win5 held click defers focus invalidation without touching visibility");
    now+=8;
    check(unboundMove()&&wakes==2&&reads==3,"Win5 focus change recovers a missed cursor event on eligible motion");
    flags=CURSOR_SHOWING;
    for(unsigned i=0;i<45;++i){now+=8;unboundMove();}
    check(wakes==2&&reads==4,"visible Win5 cursor needs no extra wake");
    flags=CURSOR_SUPPRESSED;
    now+=150;
    check(unboundMove()&&wakes==3&&reads==5,"Win5 fresh gesture recovers when both focus and cursor events are absent");
    reset(1,"CabinetWClass");g_desktopMouseContext.exclusiveDesktop=true;flags=CURSOR_SUPPRESSED;
    advanceCursorFocusAtSubmission=true;
    check(unboundMove()&&!wakes&&positions==1&&reads==1,"Win5 focus change during preparation discards stale wake but still positions");
    advanceCursorFocusAtSubmission=false;
    now+=8;
    check(unboundMove()&&wakes==1&&reads==2,"Win5 next eligible move consumes the current focus episode");
    reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
    check(unboundMove()&&reads==1&&!wakes,"Win5 caches the visible cursor before display power changes");
    flags=CURSOR_SUPPRESSED;
    const auto beforeRelit=g_desktopMouseCursorEpoch.load();
    desktopMouseNoteDisplayRelit(-1,1);
    desktopMouseNoteDisplayRelit(1,1);
    desktopMouseNoteDisplayRelit(1,2);
    desktopMouseNoteDisplayRelit(2,0);
    check(g_desktopMouseCursorEpoch==beforeRelit,"initial, duplicate, dim and off events do not invalidate the cache");
    g_desktopMouseBackendSelected=false;g_desktopMouseFeeding=false;
    desktopMouseNoteDisplayRelit(0,1);
    g_desktopMouseBackendSelected=true;g_mousePolicyMode=0;
    desktopMouseNoteDisplayRelit(0,1);
    g_mousePolicyMode=1;g_desktopMouseFeeding=true;win5Board=false;
    desktopMouseNoteDisplayRelit(0,1);
    check(g_desktopMouseCursorEpoch==beforeRelit,"disabled mode, other backend and non-Win5 relight do not invalidate the cache");
    win5Board=true;
    desktopMouseNoteDisplayRelit(0,1);
    desktopMouseNoteDisplayRelit(1,1);
    check(reads==1 && !wakes && g_desktopMouseCursorEpoch==beforeRelit+1,"confirmed display-only relight invalidates once without reading or injecting");
    now+=8;
    check(unboundMove(true)&&reads==1&&!wakes,"held click across relight preserves position-only movement");
    now+=8;
    check(unboundMove()&&reads==2&&wakes==1,"first eligible move recovers suppression after relight without a focus or cursor event");
    flags=CURSOR_SHOWING;
    for(unsigned i=0;i<750;++i){now+=8;unboundMove();}
    check(reads==3&&wakes==1,"relight recovery restores zero steady-motion visibility polling with a live hook");
    flags=CURSOR_SUPPRESSED;
    desktopMouseNoteDisplayRelit(2,1);
    now+=8;
    check(unboundMove()&&reads==4&&wakes==2,"a real dim-to-on edge also refreshes on movement");
    reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
    flags=CURSOR_SUPPRESSED;failSubmit=true;
    unboundMove();
    for(unsigned i=0;i<32;++i){now+=8;unboundMove();}
    check(wakes==2&&reads==3,"Win5 spends at most two failed wakes before relight");
    ++g_desktopMouseCursorEpoch;now+=8;
    check(unboundMove()&&wakes==2&&reads==3,"an ordinary cursor notification cannot immediately reread the spent wake");
    for(unsigned i=0;i<31;++i){now+=8;unboundMove();}
    check(unboundMove()&&wakes==2&&reads==4,"ordinary cursor notification cannot refill exhausted wake attempts");
    failSubmit=false;
    desktopMouseNoteDisplayRelit(0,1);
    now+=8;
    check(unboundMove()&&wakes==3&&reads==5&&!firstWakes,"a confirmed relight renews an exhausted wake without a new gesture");
    for(unsigned i=0;i<32;++i){now+=8;unboundMove();}
    check(wakes==4&&reads==7,"a relight episode still has at most two attempts");
    for(unsigned i=0;i<250;++i){now+=8;unboundMove();}
    check(wakes==4&&reads==7,"exhausted relight does not check or retry on elapsed time with a live hook");
    for(const auto button:{LeftClick,RightClick}){
        reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
        FseExitObservation fse;
        observeXbox(fse,true);
        flags=CURSOR_SUPPRESSED;failSubmit=true;
        for(unsigned i=0;i<128;++i){now+=8;unboundMove();}
        check(wakes==2&&reads==3&&!exits,"Xbox continuous motion exhausts both rejected wakes before exit");
        const auto priorEpoch=g_desktopMouseCursorEpoch.load();
        for(unsigned i=0;i<3;++i){
            auto stale=fse;
            if(i==0)observeXbox(stale,std::nullopt);
            else observeXbox(stale,false,i!=1,i!=2);
        }
        check(!reoffers&&!exits&&priorEpoch==g_desktopMouseCursorEpoch,
            "unconfirmed, focus-stale and power-stale Xbox exits do not rearm");
        failSubmit=false;
        observeXbox(fse,false);
        observeXbox(fse,false);
        check(reoffers==1&&exits==1&&reads==3&&wakes==2&&g_desktopMouseCursorEpoch==priorEpoch+1,
            "verified Xbox exit only schedules once and never reads or injects at idle");
        now+=8;
        check(unboundMove(true)&&reads==3&&wakes==2,"position-only motion keeps the Xbox recovery available");
        const auto x=pos.x;
        now+=8;
        check(unboundMove()&&wakes==3&&reads==4&&pos.x==x+2,
            "same-focus Xbox exit restores the next eligible movement without releasing the stick");
        flags=CURSOR_SHOWING;
        for(unsigned i=0;i<256;++i){now+=8;unboundMove();}
        check(wakes==3&&reads==5,"recovered Xbox motion stops checking after its confirmation");
        const auto click=[&](Event::Kind kind){return desktopMouseDispatchUnbound({kind,button,0,0,false},{});};
        const DWORD down=button==LeftClick?MOUSEEVENTF_LEFTDOWN:MOUSEEVENTF_RIGHTDOWN;
        const DWORD up=button==LeftClick?MOUSEEVENTF_LEFTUP:MOUSEEVENTF_RIGHTUP;
        check(click(Event::Down)&&buttonOutputs==1&&clickPackets[0]==down,
            "recovered Xbox feed submits the requested mouse button down");
        sourceCurrent=false;
        check(click(Event::Up)&&!click(Event::Down)&&buttonOutputs==2&&clickPackets[1]==up,
            "retiring the Xbox source delivers the matching up and blocks new downs");
    }
    reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
    const auto noiseStarted=now;
    check(unboundMove()&&reads==1&&!wakes,"Win5 observes the first movement before cursor event bursts");
    for(unsigned i=0;i<125;++i){++g_desktopMouseCursorEpoch;now+=8;unboundMove();}
    check(now-noiseStarted==1000&&reads==4&&positions==126&&!wakes,
        "Win5 coalesces 125 cursor events into three visibility reads without dropping position");
    flags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
    for(unsigned i=0;i<2;++i){now+=8;unboundMove();}
    check(reads==4&&!wakes,"a pending ordinary cursor event remains position-only before its limit");
    now+=8;
    check(unboundMove()&&reads==5&&wakes==1,"a solitary cursor event survives the limit and wakes on continuing motion");
    flags=CURSOR_SHOWING;
    for(unsigned i=0;i<16;++i){now+=8;unboundMove();}
    check(reads==6&&wakes==1,"due wake confirmation is not delayed by the cursor event limit");
    flags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;now+=8;
    unboundMove();
    const auto readsBeforeRelight=reads,wakesBeforeRelight=wakes;
    desktopMouseNoteDisplayRelit(0,1);now+=8;
    check(unboundMove()&&reads==readsBeforeRelight+1&&wakes==wakesBeforeRelight+1,
        "real Win5 relight bypasses the limit even with an ordinary event pending");
    const auto startHeldWin5Gesture=[&]{
        reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
        flags=CURSOR_SUPPRESSED;unboundMove();flags=CURSOR_SHOWING;
        for(unsigned i=0;i<16;++i){now+=8;unboundMove();}
    };
    startHeldWin5Gesture();
    desktopMouseNoteDisplayRelit(0,1);cursorKnown=false;now+=8;
    check(unboundMove()&&reads==3&&wakes==1,"unknown Win5 relight visibility moves without injecting");
    cursorKnown=true;flags=CURSOR_SUPPRESSED;
    for(unsigned i=0;i<24;++i){now+=8;unboundMove(true);}
    check(reads==3&&wakes==1,"expired relight retry does not check during position-only movement");
    now+=8;
    check(unboundMove()&&reads==4&&wakes==2&&firstWakes==1,
        "Win5 recovers after one failed relight observation without requiring a new gesture");
    for(unsigned i=0;i<65;++i){now+=8;unboundMove();}
    check(reads==5&&wakes==2,"relight retry and its confirmation fit the existing three-read budget");
    startHeldWin5Gesture();
    desktopMouseNoteDisplayRelit(0,1);cursorKnown=false;now+=8;unboundMove();
    for(unsigned i=0;i<15;++i){now+=8;unboundMove();}
    check(reads==3&&wakes==1,"a failed relight observation waits for the existing confirmation interval");
    for(unsigned i=0;i<125;++i){now+=8;unboundMove();}
    check(reads==4&&wakes==1,"persistent unknown visibility gets one relight retry and stops");
    startHeldWin5Gesture();
    desktopMouseNoteDisplayRelit(0,1);now+=8;
    check(unboundMove()&&reads==3&&wakes==1,"visible relight read positions without a blind wake");
    flags=CURSOR_SUPPRESSED;
    for(unsigned i=0;i<15;++i){now+=8;unboundMove();}
    check(reads==3&&wakes==1,"visible relight read does not poll for late suppression");
    now+=8;
    check(unboundMove(true)&&reads==3&&wakes==1,"position-only movement cannot spend visible relight confirmation");
    now+=8;
    check(unboundMove()&&reads==4&&wakes==2,"one visible relight confirmation recovers late suppression without a cursor event");
    flags=CURSOR_SHOWING;
    for(unsigned i=0;i<250;++i){now+=8;unboundMove();}
    check(reads==5&&wakes==2,"late suppression still has only the existing post-wake observation");
    startHeldWin5Gesture();
    desktopMouseNoteDisplayRelit(0,1);now+=8;unboundMove();
    for(unsigned i=0;i<250;++i){now+=8;unboundMove();}
    check(reads==4&&wakes==1,"a stable visible relight gets one confirmation and no wake or ongoing checks");
    reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
    desktopMouseNoteDisplayRelit(0,1);unboundMove();
    cursorKnown=false;
    for(unsigned i=0;i<250;++i){now+=8;unboundMove();}
    check(reads==3&&!wakes,"an initially visible relight with persistent unknown visibility stops after the bounded retry");
    startHeldWin5Gesture();
    desktopMouseNoteDisplayRelit(0,1);now+=8;unboundMove();
    cursorKnown=false;
    for(unsigned i=0;i<16;++i){now+=8;unboundMove();}
    check(reads==4&&wakes==1,"a failed visible relight confirmation does not blindly inject");
    cursorKnown=true;flags=CURSOR_SUPPRESSED;
    for(unsigned i=0;i<20;++i){now+=8;unboundMove(true);}
    check(reads==4&&wakes==1,"position-only movement cannot spend the final relight read");
    now+=8;
    check(unboundMove()&&reads==5&&wakes==2,"the final relight read can recover suppression without a cursor or focus event");
    for(unsigned i=0;i<250;++i){now+=8;unboundMove();}
    check(reads==5&&wakes==2,"using the last relight read leaves no extra confirmation or steady-motion queries");
    reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;flags=CURSOR_SUPPRESSED;
    advanceCursorDisplayAtSubmission=true;
    check(unboundMove()&&positions==1&&!wakes&&reads==1,"relight during wake preparation discards the stale injection packet");
    advanceCursorDisplayAtSubmission=false;
    reset(1,"CabinetWClass");g_desktopMouseContext.exclusiveDesktop=true;g_desktopMouseCursorEvents=false;
    check(unboundMove()&&reads==1&&!wakes,"Win5 without a hook still observes the initial gesture once");
    flags=CURSOR_SUPPRESSED;
    for(unsigned i=0;i<187;++i){now+=8;unboundMove();}
    check(reads==1&&!wakes,"Win5 without a hook leaves steady motion alone until the slow fallback is due");
    now+=4;
    check(unboundMove()&&reads==2&&wakes==1,"Win5 slow fallback without a hook still recovers suppression");
    reset(1,"CabinetWClass");flags=CURSOR_SUPPRESSED;targetWindow=window(9);
    check(unboundMove()&&!wakes&&positions==1,"cursor wake does not inject on a YMCC window");
    reset(1,"GameWindow");flags=CURSOR_SUPPRESSED;guiFlags=GUI_POPUPMENUMODE;
    check(unboundMove()&&positions==1&&!wakes,"manual route moves without injecting a wake across a menu");
    for(unsigned i=0;i<60;++i){now+=8;unboundMove();}
    check(positions==61&&!wakes&&guiReads==2&&reads==3,"menu capture does not lead to per-frame wake probes");
    for(const bool lateMenu:{false,true}){
        reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
        flags=CURSOR_SUPPRESSED;
        if(lateMenu)menuAtSubmission=true;else capture=window(1);
        const unsigned blockedReads=lateMenu?2u:1u;
        check(unboundMove()&&positions==1&&!wakes&&guiReads==blockedReads&&reads==1,
            "Win5 GUI ownership blocks the wake but permits positioning");
        if(lateMenu)capture=window(1);
        for(unsigned i=1;i<=30;++i){now+=8;unboundMove();}
        check(!wakes&&guiReads==blockedReads&&reads==1&&positions==31,
            "Win5 does not spend the remaining wake while the transient GUI block settles");
        capture=nullptr;menuAtSubmission=false;
        for(unsigned i=31;i<50;++i){now+=8;unboundMove();}
        check(!wakes&&guiReads==blockedReads&&reads==1&&positions==50,
            "release alone schedules no extra Win5 motion work");
        now+=8;
        check(unboundMove()&&wakes==1&&guiReads==blockedReads+2&&reads==2,
            "continuous Win5 movement safely wakes after GUI ownership ends");
        flags=CURSOR_SHOWING;
        for(unsigned i=0;i<256;++i){now+=8;unboundMove();}
        check(wakes==1&&guiReads==blockedReads+2&&reads==3,
            "Win5 finishes the confirmation without ongoing GUI or visibility queries");
    }
    reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
    flags=CURSOR_SUPPRESSED;capture=window(1);
    unboundMove();
    for(unsigned i=0;i<512;++i){now+=8;unboundMove();}
    check(!wakes&&guiReads==3&&reads==3,
        "Win5 uses three quick checks before the long capture backoff");
    const auto startWin5GuiHold=[&]{
        reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
        flags=CURSOR_SUPPRESSED;capture=window(1);unboundMove();
    };
    const auto stepWin5GuiHold=[&](unsigned frames,bool positionOnly=false){
        for(unsigned i=0;i<frames;++i){now+=8;unboundMove(positionOnly);}
    };
    // No cursor event is guaranteed when moving off YMCC or when activation settles.
    for(const bool lateRelight:{false,true})for(unsigned obstacle=0;obstacle<5;++obstacle){
        reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
        if(lateRelight){
            desktopMouseNoteDisplayRelit(0,1);unboundMove();
            cursorKnown=false;stepWin5GuiHold(16);
            check(reads==2&&!guiReads&&!wakes,"visible relight followed by a failed confirmation cannot wake");
            cursorKnown=true;
        }
        if(obstacle==0)originWindow=window(9);
        if(obstacle==1)targetWindow=window(9);
        if(obstacle==2)active=window(8);
        if(obstacle==3)capture=window(1);
        if(obstacle==4)guiFlags=GUI_INMENUMODE;
        const auto reason=obstacle<2?"wakeBlockedYmcc":obstacle==2?"wakeBlockedActive":"wakeBlockedCapture";
        const auto count=[&]{return g_desktopMouseRouteFacts.snapshot<nlohmann::json>().at(reason).get<unsigned>();};
        const auto prior=count();
        flags=CURSOR_SUPPRESSED;
        stepWin5GuiHold(375);
        check(count()==prior+guiReads&&guiReads,"Win5 blocked wake diagnostic matches the actual GUI obstacle");
        check(!wakes&&positions>=375&&guiReads<=3,"a confirmed Win5 GUI obstacle permits only positioning and bounded checks");
        originWindow=targetWindow=active=window(1);capture=nullptr;guiFlags=0;
        const auto blockedReads=reads;
        stepWin5GuiHold(800,true);
        check(!wakes&&reads==blockedReads,"position-only movement cannot consume the deferred Win5 retry");
        stepWin5GuiHold(1);
        check(wakes==1&&reads==blockedReads+1,"continued movement off the GUI obstacle rechecks suppression before waking");
        stepWin5GuiHold(1000);
        check(wakes==1&&reads==blockedReads+1,"an accepted deferred wake ends Win5 GUI retries");
    }
    reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
    active=nullptr;flags=CURSOR_SUPPRESSED;
    const auto unavailable=[] {return g_desktopMouseRouteFacts.snapshot<nlohmann::json>().at("wakeGuiUnavailable").get<unsigned>();};
    const auto oldUnavailable=unavailable();
    stepWin5GuiHold(2000);
    check(!wakes&&reads==3&&guiReads==3&&unavailable()==oldUnavailable+3,
        "missing active window is diagnosed but cannot sustain Win5 GUI retries");
    reset(1,"CabinetWClass");flags=CURSOR_SUPPRESSED;targetWindow=window(9);
    g_domainLogEnabled[1]=false;
    const auto prior=g_desktopMouseRouteFacts.snapshot<nlohmann::json>();
    stepWin5GuiHold(2000);
    check(!wakes&&reads==3&&guiReads==2&&prior==g_desktopMouseRouteFacts.snapshot<nlohmann::json>(),
        "ordinary unbound YMCC hit has no Win5 backoff or disabled diagnostic writes");
    g_domainLogEnabled[1]=true;
    for(const bool released:{false,true}){
        startWin5GuiHold();
        flags=CURSOR_SHOWING;
        ++g_desktopMouseCursorEpoch;
        stepWin5GuiHold(32);
        check(reads==1&&guiReads==1&&!wakes&&positions==33,
            "Win5 coalesces a cursor notification while GUI ownership settles");
        flags=CURSOR_SUPPRESSED;
        if(released)capture=nullptr;
        stepWin5GuiHold(17);
        check(reads==1&&guiReads==1&&!wakes&&positions==50,
            "an interim visible state cannot refill the pending Win5 wake budget");
        stepWin5GuiHold(1);
        check(reads==2&&guiReads==(released?3u:2u)&&wakes==(released?1u:0u),
            "Win5 uses one fresh observation and the remaining attempt after GUI settling");
        if(released)flags=CURSOR_SHOWING;
        stepWin5GuiHold(120);
        check(reads==3&&guiReads==3&&wakes==(released?1u:0u),
            "cursor notifications during a Win5 GUI hold cannot add a fourth probe");
    }
    for(unsigned outcome=0;outcome<4;++outcome){
        startWin5GuiHold();
        stepWin5GuiHold(90);
        check(!wakes&&reads==2&&guiReads==2,"two blocked probes reserve the final confirmation");
        capture=nullptr;
        if(outcome==1)flags=CURSOR_SHOWING;
        if(outcome==2)cursorKnown=false;
        if(outcome==3)flags=0;
        stepWin5GuiHold(72);
        check(!wakes&&reads==2,"no polling before late GUI settle");
        stepWin5GuiHold(1);
        check(wakes==(outcome==0?1u:0u)&&reads==3&&guiReads==(outcome==0?4u:2u),
            "late GUI release only wakes freshly suppressed motion");
        stepWin5GuiHold(512);
        check(reads==3&&wakes==(outcome==0?1u:0u),"last GUI wake never rearms during held motion");
    }
    for(unsigned scenario=0;scenario<7;++scenario){
        startWin5GuiHold();
        stepWin5GuiHold(200); // Still captured at 1.3 seconds.
        check(reads==3&&guiReads==3&&!wakes,"long capture blocks all quick wakes");
        if(scenario!=1)capture=nullptr;
        if(scenario==2)flags=CURSOR_SHOWING;
        if(scenario==3)flags=0;
        if(scenario==4)cursorKnown=false;
        if(scenario==5)guiFlags=GUI_INMENUMODE;
        ++g_desktopMouseCursorEpoch;
        stepWin5GuiHold(337);
        check(reads==3&&guiReads==3&&!wakes,"notification cannot accelerate the long capture check");
        stepWin5GuiHold(1,scenario==6);
        if(scenario==6){
            check(reads==3&&!wakes,"drag does not spend the deferred check");
            stepWin5GuiHold(1);
        }
        const bool held=scenario==1||scenario==5;
        const bool ready=scenario==0||scenario==6;
        check(reads==4&&wakes==(ready?1u:0u),"only freshly confirmed suppression after capture may wake");
        capture=nullptr;guiFlags=0;
        stepWin5GuiHold(749);
        check(reads==4,"continued capture backs off six seconds");
        stepWin5GuiHold(1);
        check(reads==(held?5u:4u)&&wakes==((ready||held)?1u:0u),
            "release without another cursor event recovers during continued motion");
        stepWin5GuiHold(1000);
        check(reads==(held?5u:4u),"success, hidden, visible and unknown all end capture checks");
    }
    startWin5GuiHold();
    stepWin5GuiHold(48,true);
    capture=nullptr;cursorKnown=false;++g_desktopMouseCursorEpoch;
    stepWin5GuiHold(4,true);
    check(reads==1&&positions==53&&guiReads==1&&!wakes,
        "Win5 position-only motion leaves due GUI settling unconsumed");
    stepWin5GuiHold(1);
    check(reads==2&&positions==54&&guiReads==1&&!wakes,
        "unavailable due visibility does not wake from stale suppression");
    cursorKnown=true;
    stepWin5GuiHold(60);
    check(reads==2&&guiReads==1&&!wakes,
        "an unavailable GUI settle read does not add a periodic retry");
    ++g_desktopMouseCursorEpoch;
    stepWin5GuiHold(1);
    check(reads==3&&guiReads==3&&wakes==1,
        "a subsequent genuine cursor notification can still recover known suppression");
    for(const bool relight:{false,true}){
        startWin5GuiHold();
        ++g_desktopMouseCursorEpoch;
        stepWin5GuiHold(10);
        capture=nullptr;
        if(relight)desktopMouseNoteDisplayRelit(0,1);else ++g_desktopMouseFocusEpoch;
        stepWin5GuiHold(1);
        check(reads==2&&guiReads==3&&wakes==1,
            "a real Win5 relight or focus change takes precedence over GUI settling");
    }
    startWin5GuiHold();
    g_desktopMouseInputActive=false;
    capture=nullptr;++g_desktopMouseCursorEpoch;now+=60000;
    check(reads==1&&guiReads==1&&!wakes&&desktopMouseDeadline()==std::chrono::steady_clock::time_point::max(),
        "a Win5 GUI hold needs no idle worker wakeup after motion stops");
    check(unboundMove()&&reads==2&&guiReads==3&&wakes==1,
        "renewed Win5 motion recovers after an idle GUI hold");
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
    const auto arm=[] {g_desktopMouseRouteFacts.armFirstMove(now-20,now-10,now,91);};
    const auto unbound=[&](int dx,bool positionOnly){return desktopMouseDispatchUnbound({Event::Move,LeftClick,dx,0,positionOnly},{now});};
    reset(1,"CabinetWClass");arm();pos.x=999;flags=CURSOR_SUPPRESSED;
    check(unbound(2,false)&&rows().empty(),"clipped no-op does not become first distinct-point submission");
    pos.x=20;sourceCurrent=false;
    check(!unbound(2,true)&&rows().empty(),"refused physical source publishes nothing");
    sourceCurrent=true;now+=8;
    check(unbound(2,true)&&unbound(2,true)&&rows().size()==1&&rows()[0]["submittedTickMs"]==now&&
        rows()[0]["requestTickMs"]==now-28&&rows()[0]["api"]=="SetCursorPos",
        "only the first accepted position publishes its startup and output clocks");
    check(rows()[0]["requestPowerGeneration"]==91,"first submission preserves the original request power");
    reset(1,"CabinetWClass");g_desktopMouseRouteFacts.armFirstMove(now-20,now-10,now,91,true);
    check(desktopMouseDispatch({Event::Move,LeftClick,2,0,false},{now})&&rows().size()==2&&rows()[1]["api"]=="SendInput",
        "accepted wake can be the first distinct-point submission");
    check(rows()[0]["requestMode"]=="auto"&&rows()[1]["requestMode"]=="on",
        "first submissions preserve the original automatic and manual request modes");
    reset(1,"CabinetWClass");arm();g_desktopMouseRouteFacts.cancelFirstMove();
    check(unbound(2,true)&&rows().size()==2,"stopped feed cannot publish a first move");
    arm();g_domainLogEnabled[1]=false;
    check(unbound(2,true),"output still works with detail disabled");
    g_domainLogEnabled[1]=true;
    check(unbound(2,true)&&rows().size()==2,"later diagnostic opt-in does not relabel the first move");
    unsigned clockReads=0;
    RouteFacts bounded;
    const auto clock=[&]{++clockReads;return now;};
    bounded.armFirstMove(now-20,0,now,91);
    bounded.recordMove(RouteFact::PositionSubmitted,true,true,now,91,clock);
    check(clockReads==0,"missing refresh proof does not arm first move diagnostics");
    bounded.armFirstMove(now-20,now-10,now,0);
    bounded.recordMove(RouteFact::PositionSubmitted,true,true,now,0,clock);
    check(clockReads==0,"missing request power does not arm first move diagnostics");
    bounded.armFirstMove(now-20,now-10,now,91);
    bounded.recordMove(RouteFact::PositionSubmitted,true,true,now,92,clock);
    check(clockReads==0&&bounded.firstMoveSnapshot<nlohmann::json>(now)["rows"].empty(),
        "other-power frame cannot borrow the request clocks or sample the clock");
    for(unsigned i=0;i<20;++i){
        bounded.armFirstMove(now-20,now-10,now,91);
        bounded.recordMove(RouteFact::PositionSubmitted,true,true,now-1,91,clock);
        bounded.recordMove(RouteFact::PositionSubmitted,true,true,now,91,clock);
        bounded.recordMove(RouteFact::PositionSubmitted,true,true,now,91,clock);
    }
    check(clockReads==16&&bounded.firstMoveSnapshot<nlohmann::json>(now)["rows"].size()==16&&
        bounded.firstMoveSnapshot<nlohmann::json>(now-1)["rows"].empty(),
        "bounded snapshot takes no clocks on steady motion and hides unpublished-at-cutoff rows");

    reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
    check(atPower(91)&&reads==1&&!wakes,"Win5 pre-suspend visible cursor just moves");
    disarmForWake();now+=60000;
    check(reads==1&&!wakes&&!g_desktopMouseFeeding,"inactive relight does no cursor work");
    g_desktopMouseFeeding=true;
    check(atPower(92,true)&&reads==1&&!wakes,"first position-only frame cannot consume the new power check");
    now+=8;
    check(atPower(92)&&reads==2&&!wakes,"fresh post-sleep frame starts from visible and does not inject blindly");
    flags=CURSOR_SUPPRESSED;
    for(unsigned i=0;i<15;++i){now+=8;atPower(92);}
    check(reads==2&&!wakes,"post-sleep check waits for the existing confirmation delay");
    now+=8;
    check(atPower(92)&&reads==3&&wakes==1,"Win5 recovers late suppression after cold rearm without a cursor or relight event");
    for(unsigned i=0;i<512;++i){now+=8;atPower(92);}
    check(reads==4&&wakes==1,"post-sleep recovery does not keep polling with the same power and an active hook");

    reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
    atPower(92);disarmForWake();now+=1000;g_desktopMouseFeeding=true;atPower(92);
    for(unsigned i=0;i<48;++i){now+=8;atPower(92);}
    check(reads==2&&!wakes,"same-generation stop and rearm does not add a visibility confirmation");

    reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
    check(atPower(92)&&reads==1&&!wakes,"visible cursor before same-generation disarm and display relight");
    disarmForWake();now+=60000;
    const auto pausedEpoch=g_desktopMouseCursorEpoch.load();
    desktopMouseNoteDisplayRelit(0,1);desktopMouseNoteDisplayRelit(1,1);
    check(g_desktopMouseCursorEpoch==pausedEpoch+1&&reads==1&&!wakes&&!g_desktopMouseCursorDemand,
        "one relight while paused records evidence with no cursor work or hook demand");
    g_desktopMouseFeeding=true; // UI reconciliation can still be queued during the first movement.
    check(atPower(92,true)&&reads==1&&!wakes,"position-only movement cannot consume the retained relight");
    check(atPower(92)&&reads==2&&!wakes,"same-generation rearm sees visible cursor without a blind wake");
    flags=CURSOR_SUPPRESSED;
    for(unsigned i=0;i<15;++i){now+=8;atPower(92,false,pos.x<100?2:-2);}
    check(reads==2&&!wakes,"paused relight confirmation waits for the existing delay");
    now+=8;
    check(atPower(92)&&reads==3&&wakes==1,"retained same-generation relight recovers late suppression even without a cursor event");
    flags=CURSOR_SHOWING;
    for(unsigned i=0;i<512;++i){now+=8;atPower(92,false,pos.x<100?2:-2);}
    check(reads==4&&wakes==1,"paused relight confirmation ends with zero steady-motion polling");

    const auto drainHook=[] {
        while(queuedHookMessages){--queuedHookMessages;desktopMouseReconcileCursorHook();}
    };
    std::uint64_t power=92;
    const auto activeFrame=[&](unsigned ms=8,bool positionOnly=false){
        now+=ms;return atPower(power,positionOnly,pos.x<100?2:-2);
    };
    const auto rapidFocusPair=[&]{
        reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
        activeFrame();
        ++g_desktopMouseFocusEpoch;activeFrame(16);
        ++g_desktopMouseFocusEpoch;activeFrame(78);
        check(reads==3&&!wakes,"both sides of a short Win5 focus switch read immediately");
    };
    rapidFocusPair();
    flags=CURSOR_SUPPRESSED;
    for(unsigned i=0;i<31;++i){
        ++g_desktopMouseFocusEpoch;++g_desktopMouseCursorEpoch;
        activeFrame();
    }
    check(reads==3&&!wakes&&!guiReads&&positions==34,
        "repeated foreground and cursor changes cannot probe or wake before the interval");
    activeFrame(8,true);
    check(reads==3&&!wakes,"drag cannot consume the latest deferred foreground");
    check(activeFrame()&&reads==4&&wakes==1,"eligible movement recovers the last foreground without another event");
    flags=CURSOR_SHOWING;
    for(unsigned i=0;i<128;++i)activeFrame();
    check(reads==5&&wakes==1,"deferred foreground recovery ends after confirmation");
    for(unsigned scenario=0;scenario<4;++scenario){
        rapidFocusPair();
        flags=CURSOR_SUPPRESSED;
        ++g_desktopMouseFocusEpoch;
        activeFrame();
        check(reads==3&&!wakes,"Win5 third rapid foreground waits without returning stale visibility");
        if(scenario==0)desktopMouseNoteDisplayRelit(0,1);
        if(scenario==1)++power;
        if(scenario==2)desktopMouseSetCursorDemand(false);
        check(activeFrame(scenario==3?130:8)&&reads==4&&wakes==1,
            "relight, power, renewed demand and a new gesture bypass the foreground limit");
    }
    rapidFocusPair();
    flags=CURSOR_SUPPRESSED;capture=window(1);
    for(unsigned i=0;i<7500;++i){
        ++g_desktopMouseFocusEpoch;
        activeFrame();
    }
    check(reads<=243&&guiReads<=240&&!wakes&&positions==7503,
        "continuous foreground invalidation cannot turn a Win5 capture into per-frame queries");
    capture=nullptr;
    for(unsigned i=0;i<33;++i)activeFrame();
    check(wakes==1,"last deferred Win5 focus survives a long burst and wakes only after release");
    flags=CURSOR_SHOWING;
    for(const bool relight:{false,true})for(const bool hooked:{false,true})for(const int outcome:{0,1,2}){
        reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
        g_desktopMouseCursorEvents=hooked;
        check(activeFrame()&&reads==1&&positions==1&&!wakes,"visible Win5 movement before the new display/power episode");
        if(relight){
            now+=150; // a new gesture coincides with the display-only edge
            desktopMouseNoteDisplayRelit(0,1);
        }else{
            disarmForWake();now+=60000;++power;g_desktopMouseFeeding=true;
        }
        cursorKnown=false;
        check(activeFrame()&&reads==2&&positions==2&&!wakes&&!guiReads,
            "first eligible move after a Win5 power or display edge never wakes on an unavailable observation");
        cursorKnown=outcome!=0;flags=outcome==1?CURSOR_SUPPRESSED:CURSOR_SHOWING;
        for(unsigned i=0;i<15;++i)activeFrame();
        check(reads==2&&!wakes&&!guiReads,"no visibility reads before the existing confirmation delay");
        for(unsigned i=0;i<16;++i)activeFrame(8,true);
        check(reads==2&&!wakes&&!guiReads,"position-only motion cannot consume a due confirmation");
        check(activeFrame()&&reads==3&&wakes==(outcome==1?1u:0u)&&!firstWakes,
            "only confirmed suppression after an unavailable first read issues a safe wake");
        flags=CURSOR_SHOWING;
        for(unsigned i=0;i<128;++i)activeFrame();
        check(reads==(outcome==1?4u:3u)&&wakes==(outcome==1?1u:0u),
            "failure, visible recovery and successful waking all stop the fast confirmation checks");
    }
    const auto realHookColdRearm=[&](bool displayOnly=false) {
        reset(1,"CabinetWClass");win5Board=true;g_desktopMouseContext.exclusiveDesktop=true;
        g_desktopMouseCursorEvents=false;g_desktopMouseCursorHookWindow=window(10);
        check(activeFrame()&&reads==1&&queuedHookMessages==1&&!hookInstalls,"first move registers demand without waiting for hook installation");
        drainHook();
        const auto oldHook=g_mouseCursorHook;
        check(hookInstalls==1&&g_desktopMouseCursorEvents,"UI reconciliation installs one cursor hook");
        disarmForWake();drainHook();
        const auto quietEpoch=g_desktopMouseCursorEpoch.load();
        desktopMouseCursorEvent(oldHook,EVENT_OBJECT_HIDE,nullptr,OBJID_CURSOR,CHILDID_SELF,0,0);
        now+=60000;
        check(hookRemovals==1&&!g_desktopMouseCursorEvents&&reads==1&&g_desktopMouseCursorEpoch==quietEpoch,
            "sleep disarm retires hook and ignores delayed old events without a read");
        if(displayOnly)desktopMouseNoteDisplayRelit(0,1);
        else ++power;
        g_desktopMouseFeeding=true;
        check(activeFrame()&&reads==2&&!wakes&&queuedHookMessages==1&&!g_desktopMouseCursorEvents,
            "first move after a display or power edge is visible before the UI reinstalls its hook");
    };
    for(const bool displayOnly:{false,true})for(const int scenario:{0,1,2}){
        realHookColdRearm(displayOnly);drainHook();
        check(hookInstalls==2&&g_desktopMouseCursorEvents&&reads==2,
            "hook reinstall invalidates without a cursor read");
        cursorKnown=scenario==0;
        for(unsigned i=0;i<31;++i)activeFrame();
        check(reads==2&&!wakes,"hook reinstallation waits for the existing notification interval");
        check(activeFrame()&&reads==3&&!wakes,"first existing hook read moves without waking on visible or unknown");
        if(scenario==1){cursorKnown=true;flags=CURSOR_SUPPRESSED;}
        for(unsigned i=0;i<16;++i)activeFrame(8,true);
        check(reads==3&&!wakes,"held click cannot spend hook handoff confirmation");
        check(activeFrame()&&reads==(scenario?4u:3u)&&wakes==(scenario==1?1u:0u),
            "only an unavailable hook handoff read gets a bounded retry on eligible motion");
        for(unsigned i=0;i<512;++i)activeFrame();
        check(reads==(scenario?4u:3u)&&wakes==(scenario==1?1u:0u)&&hookInstalls==2&&!queuedHookMessages,
            "stable success or persistent unknown does not poll or reinstall the hook");
    }
    realHookColdRearm();hookInstallAllowed=false;drainHook();flags=CURSOR_SUPPRESSED;
    for(unsigned i=0;i<187;++i)activeFrame();
    check(hookInstalls==2&&!g_desktopMouseCursorEvents&&reads==2&&!wakes,
        "failed hook reinstall leaves the original slow fallback, not a retry loop");
    check(activeFrame(4)&&reads==3&&wakes==1,"existing unhooked fallback still recovers confirmed suppression");
    std::cout<<total<<" checks, "<<failed<<" failed\n";
    return failed?1:0;
}
