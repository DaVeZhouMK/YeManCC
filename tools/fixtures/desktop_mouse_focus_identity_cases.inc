// The production identity observer runs with a manually scheduled slot. No
// window queries or input are sent to the OS in this fixture.
namespace focusIdentityFixture {
using HWND=void*;
using DWORD=unsigned long;
using ULONGLONG=unsigned long long;
static int windowA,windowB;
static HWND foreground=&windowA;
static DWORD foregroundPid=12;
static ULONGLONG tick=100;
static DWORD GetCurrentProcessId(){return 1;}
static HWND GetForegroundWindow(){return foreground;}
static DWORD GetWindowThreadProcessId(HWND window,DWORD* pid){
    if(window!=foreground)return 0;
    *pid=foregroundPid;return 1;
}
static ULONGLONG GetTickCount64(){return tick;}
static std::atomic<std::uint64_t> g_desktopMouseFocusEpoch{1},g_desktopMouseBoundary{1};
static std::atomic<bool> g_desktopMouseBackendSelected{true},g_desktopMouseFeeding{false};
#include "desktop_mouse_focus_identity_type.inc"
static std::atomic<std::shared_ptr<const DesktopMouseFocusIdentity>> g_desktopMouseFocusIdentity;
static struct Policy {
    Mode selected=Mode::Auto;
    unsigned wakes=0,invalidations=0;
    Mode current() const{return selected;}
    void desktopProviderAvailable(){++wakes;}
    void foregroundChanged(){++invalidations;}
} g_mousePolicy;
static struct Executor {
    std::function<void()> read,done;
    bool post(std::function<void()> attempt,std::function<void()> complete){
        if(read)return false;
        read=std::move(attempt);done=std::move(complete);return true;
    }
    std::function<void()> finishRead(){
        auto run=std::exchange(read,{});
        auto completion=std::exchange(done,{});
        run();return completion;
    }
} g_mouseFocusReads;
static unsigned reads=0;
static bool readable=false;
struct ForegroundObserver {
    Context observe(bool){
        ++reads;
        Context context;
        context.window=reinterpret_cast<std::uintptr_t>(foreground);
        context.pid=foregroundPid;
        context.identityKnown=readable;
        return context;
    }
};
#include "desktop_mouse_focus_identity_consumer.inc"

static void test(){
    const auto reset=[] {
        g_desktopMouseFocusEpoch=1;g_desktopMouseBoundary=1;g_desktopMouseFocusIdentity.store({});
        g_mousePolicy={};g_desktopMouseBackendSelected=true;foreground=&windowA;tick=100;reads=0;readable=false;
    };
    const auto observe=[] {return desktopMouseObserveIdentity(g_desktopMouseFocusEpoch,g_desktopMouseBoundary,
        g_desktopMouseBackendSelected,g_mousePolicy.current());};
    for(bool recovered:{false,true}){
        reset();
        need(observe().foregroundPending&&g_mouseFocusReads.read&&reads==0,"initial identity read is asynchronous");
        g_mouseFocusReads.finishRead()();
        need(reads==2&&g_mousePolicy.wakes==1&&g_mousePolicy.invalidations==0,"first negative observation wakes without rotating the focus fence");
        tick=1099;
        need(observe().foregroundPending&&!g_mouseFocusReads.read,"negative receipt creates no immediate retry");
        tick=1100;readable=recovered;
        need(observe().foregroundPending&&g_mouseFocusReads.read&&reads==2,"same foreground can request its single delayed retry");
        g_mouseFocusReads.finishRead()();
        tick=5000;
        const auto result=observe();
        need(result.identityKnown==recovered&&result.foregroundPending!=recovered&&reads==3&&!g_mouseFocusReads.read,
            "delayed retry either recovers the same focus or exhausts its budget");
    }

    for(bool recovered:{false,true}){
        reset();g_desktopMouseBackendSelected=false;
        need(observe().foregroundPending&&g_mouseFocusReads.read,"JoyXoff identity starts on the asynchronous slot");
        g_mouseFocusReads.finishRead()();
        const auto retry=100+static_cast<ULONGLONG>(JoyForegroundRetryMs);
        const auto waiting=observe();
        need(waiting.foregroundPending&&waiting.foregroundRetryAt==retry&&!g_mouseFocusReads.read,
            "JoyXoff exposes exactly one early deadline after a completed negative read");
        tick=retry;readable=recovered;
        need(observe().foregroundPending&&g_mouseFocusReads.read,"JoyXoff posts the retry at its deadline");
        g_mouseFocusReads.finishRead()();
        tick=5000;
        const auto result=observe();
        need(result.identityKnown==recovered&&result.foregroundPending!=recovered&&!result.foregroundRetryAt&&
            reads==3&&!g_mouseFocusReads.read,"the early retry cannot create another retry");
    }

    reset();
    observe();
    foreground=&windowB;++g_desktopMouseFocusEpoch;
    need(observe().foregroundPending&&g_mouseFocusReads.read,"new foreground waits for the busy slot");
    g_mouseFocusReads.finishRead()();
    need(!reads&&!g_desktopMouseFocusIdentity.load()&&g_mousePolicy.wakes==1,"obsolete read does not publish but wakes the waiting foreground");
    readable=true;observe();
    const auto oldCompletion=g_mouseFocusReads.finishRead();
    g_mousePolicy.selected=Mode::On;
    need(observe().foregroundPending&&g_mouseFocusReads.read,"On does not use the old Auto identity");
    g_mouseFocusReads.finishRead()();
    oldCompletion();
    need(observe().identityKnown&&g_mousePolicy.wakes==3&&!g_mousePolicy.invalidations&&reads==2,
        "late Auto completion does not invalidate an already qualified On decision");
}
}
