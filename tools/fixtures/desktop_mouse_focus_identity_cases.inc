#include "desktop_mouse_deck_proof.h"
#include "game_original_rules_lease.h"
#include "mouse_mode_application_rules.h"
#include "sleep_power_state.h"

// The production identity observer runs with a manually scheduled slot. No
// window queries or input are sent to the OS in this fixture.
namespace focusIdentityFixture {
using HWND=void*;
using DWORD=unsigned long;
using ULONGLONG=unsigned long long;
static int windowA,windowB;
static HWND foreground=&windowA;
static DWORD foregroundPid=12;
static std::uint64_t foregroundBirth=100;
static std::string foregroundImage="C:\\Windows\\explorer.exe";
static bool foregroundExplorer=true;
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
struct GameObservation {
    struct {DWORD pid=0;std::uint64_t processCreated=0;std::wstring path;} game;
    std::uint64_t identityGeneration=0,qualificationObservedAt=0;
    NativeGameDiscoveryState discoveryState=NativeGameDiscoveryState::Pending;
    std::uint64_t generation=1,rulesEpoch=3;
};
static std::atomic<std::shared_ptr<const GameObservation>> g_gameValveObservation;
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
        if(readable){
            context.created=foregroundBirth;
            context.foregroundImage=foregroundImage;
            context.desktop=context.explorer=foregroundExplorer;
        }
        return context;
    }
};
#include "desktop_mouse_focus_identity_consumer.inc"

using ymcc::sleeppower::SharedPowerV1;
using ymcc::desktopMouse::DeckState;
static const auto& g_gameRulesEpoch=::g_gameRulesEpoch;
static std::mutex g_gameRulesMx;
static const auto g_gameRulesSnapshot=std::make_shared<const NativeGameRulesSnapshot>(
    NativeGameRulesSnapshot{{},{},{},{},true});
static struct { AutoOverrides overrides; } mouseAutoRules;
static std::atomic<const decltype(mouseAutoRules)*> g_mouseAutoRules{&mouseAutoRules};
static std::atomic<std::uint64_t> g_desktopMouseSafety{1},g_desktopMouseSummonUntil{0};
static int simulatedLeaseState=1;
static bool nativeDesktopMouseSupported(){return true;}
static bool mouseModeSteamDeckBlocked(){return false;}
static bool desktopMousePhysicalDeck(){return false;}
static bool captureSharedPowerLifecycle(SharedPowerV1& power){power.generation=2;return true;}
static std::uint64_t desktopMouseDeckPower(const SharedPowerV1& power){return power.generation;}
static bool desktopMouseYmccPresentation(){return false;}
static bool desktopMouseYmccForeground(){return false;}
static bool desktopMouseFocusCurrent(const Context& context){return context.window==reinterpret_cast<std::uintptr_t>(foreground);}
static auto nativeDesktopMouseState(){return simulatedLeaseState;}
static std::string inputHostConfiguredPersona(){return "disabled";}
static const struct { std::uint64_t ticket=10; } source;
static auto nativeDesktopMouseCandidate(std::uint64_t){return &source;}
static struct {
    DeckState state(ULONGLONG,std::uint64_t,std::uint64_t* token)const{*token=1;return DeckState::Clear;}
} g_desktopMouseDeckProof;
static void desktopMouseRefreshDeckProof(const SharedPowerV1&){}
static void desktopMouseObserveFocusVerdict(const Context&){}
static bool desktopMouseGameClear(const GameObservation*,ULONGLONG,std::uint64_t,std::uint64_t,std::uint64_t){return false;}
static bool desktopMouseStartMenuSurface(const std::wstring&,bool){return false;}
static void desktopMouseRefreshGameProof(const Context&,const GameObservation*,bool,const SharedPowerV1&){}
static const char* nativeGameDiscoveryStateName(NativeGameDiscoveryState state){
    return state==NativeGameDiscoveryState::Complete?"complete":"pending";
}
static auto observeForeground(bool steam,bool){Context result;result.steam=steam;return result;}
static auto lower(std::wstring image){
    std::transform(image.begin(),image.end(),image.begin(),[](wchar_t ch){return static_cast<wchar_t>(std::towlower(ch));});
    return image;
}
#include "desktop_mouse_foreground_consumer.inc"

static void testBackgroundGameRoundTrip(){
    const auto completeIdentity=[] {
        need(g_mouseFocusReads.read!=nullptr,"foreground classification waits for the scheduled identity read");
        g_mouseFocusReads.finishRead()();
        return mouseModeObserveForeground();
    };
    const auto focus=[](HWND window,DWORD pid,std::uint64_t birth,bool explorer,const char* image){
        foreground=window;foregroundPid=pid;foregroundBirth=birth;foregroundExplorer=explorer;foregroundImage=image;
        ++g_desktopMouseFocusEpoch;
        return mouseModeObserveForeground();
    };
    for(bool builtIn:{false,true}){
        const auto game=std::make_shared<const GameObservation>(GameObservation{
            {19,500,L"C:\\Games\\title.exe"},9,100,NativeGameDiscoveryState::Complete});
        g_gameValveObservation.store(game);g_desktopMouseBackendSelected=builtIn;
        g_mousePolicy.selected=Mode::Auto;readable=true;simulatedLeaseState=1;
        auto pending=focus(&windowA,12,100,true,"C:\\Windows\\explorer.exe");
        need(pending.foregroundPending&&!pending.game,"a background game cannot preempt unresolved Explorer focus");
        const auto desktop=completeIdentity();
        need(desktop.explorer&&desktop.gameTargetPid==19&&!desktop.game&&decide(Mode::Auto,desktop).on,
            "the production classifier admits Explorer while a confirmed game is running");
        need(desktop.exclusiveDesktop==builtIn&&desktop.exclusiveInput==(builtIn?1:0),
            "only the built-in route requires an isolation lease");
        simulatedLeaseState=2;
        pending=focus(&windowB,19,500,false,"C:\\Games\\title.exe");
        need(pending.foregroundPending&&!pending.game&&
            (builtIn?decide(Mode::Auto,pending).on:awaitForeground(Mode::Auto,pending)),
            "an already active Auto backend keeps its route while game identity is unresolved");
        auto focused=completeIdentity();
        need(focused.game&&hasConfirmedFocusRelease(Mode::Auto,focused)&&!decide(Mode::Auto,focused).on,
            "matching foreground PID, birth and path yield to the game in Auto");
        simulatedLeaseState=1;
        pending=focus(&windowA,12,100,true,"C:\\Windows\\explorer.exe");
        need(pending.foregroundPending&&!pending.game,"return to Explorer cannot inherit the game verdict");
        const auto returned=completeIdentity();
        need(g_gameValveObservation.load()==game&&returned.gameTargetPid==19&&returned.explorer&&
            !returned.game&&decide(Mode::Auto,returned).on&&returned.exclusiveInput==(builtIn?1:0),
            "return to Explorer reopens the selected route without retiring the game observation");
        focus(&windowB,19,501,false,"C:\\Games\\title.exe");
        focused=completeIdentity();
        need(focused.identityKnown&&focused.pid==19&&focused.created==501&&!focused.game&&decide(Mode::Auto,focused).on,
            "a reused foreground PID is not the running game");
        focus(&windowB,19,500,false,"C:\\Other\\title.exe");
        focused=completeIdentity();
        need(focused.identityKnown&&focused.pid==19&&focused.created==500&&!focused.game&&decide(Mode::Auto,focused).on,
            "matching PID, birth and executable name do not substitute for the full game path");
    }
}

static void test(){
    const auto reset=[] {
        g_desktopMouseFocusEpoch=1;g_desktopMouseBoundary=1;g_desktopMouseFocusIdentity.store({});
        g_gameValveObservation.store({});g_mousePolicy={};g_desktopMouseBackendSelected=true;
        foreground=&windowA;foregroundPid=12;tick=100;reads=0;readable=false;
    };
    const auto observe=[] {return desktopMouseObserveIdentity(g_desktopMouseFocusEpoch,g_desktopMouseBoundary,
        g_desktopMouseBackendSelected,g_mousePolicy.current());};
    for(bool desktopOnly:{false,true})for(bool recovered:{false,true}){
        reset();
        g_desktopMouseBackendSelected=desktopOnly;
        need(observe().foregroundPending&&g_mouseFocusReads.read&&reads==0,"initial identity read is asynchronous");
        g_mouseFocusReads.finishRead()();
        need(reads==2&&g_mousePolicy.wakes==1&&g_mousePolicy.invalidations==0,"first negative observation wakes without rotating the focus fence");
        const auto retry=100+static_cast<ULONGLONG>(ForegroundIdentityRetryMs);
        tick=retry-1;
        const auto waiting=observe();
        need(waiting.foregroundPending&&waiting.foregroundRetryAt==retry&&!g_mouseFocusReads.read,
            "both providers publish the same early deadline without an immediate retry");
        tick=retry;readable=recovered;
        need(observe().foregroundPending&&g_mouseFocusReads.read&&reads==2,"same foreground can request its single delayed retry");
        g_mouseFocusReads.finishRead()();
        tick=5000;
        const auto result=observe();
        need(result.identityKnown==recovered&&result.foregroundPending!=recovered&&!result.foregroundRetryAt&&
            reads==3&&!g_mouseFocusReads.read,
            "delayed retry either recovers the same focus or exhausts its budget");
    }

    for(bool desktopOnly:{false,true})for(bool recovered:{false,true})for(bool obsolete:{false,true}){
        if(obsolete&&!recovered)continue;
        reset();g_desktopMouseBackendSelected=desktopOnly;observe();g_mouseFocusReads.finishRead()();
        tick+=ForegroundIdentityRetryMs;observe();g_mouseFocusReads.finishRead()();
        tick=5000;
        need(observe().foregroundPending&&!g_mouseFocusReads.read&&reads==3,"same focus exhausts its original identity reads");
        GameObservation game{{13,500,L"C:\\Games\\title.exe"},7,tick,NativeGameDiscoveryState::Complete};
        const auto publish=[&]{g_gameValveObservation.store(std::make_shared<const GameObservation>(game));};
        publish();observe();
        need(!g_mouseFocusReads.read,"a newly selected background game cannot requeue the foreground identity read");
        game.game.pid=foregroundPid;game.discoveryState=NativeGameDiscoveryState::Pending;publish();observe();
        need(!g_mouseFocusReads.read,"an incomplete selection cannot requeue the foreground identity read");
        game.discoveryState=NativeGameDiscoveryState::Complete;publish();readable=recovered;
        const auto pending=observe();
        need(pending.foregroundPending&&!pending.identityKnown&&!pending.game&&g_mouseFocusReads.read&&reads==3,
            "a newly qualified game with the same foreground PID requeues one asynchronous read without a game verdict");
        if(obsolete){
            const auto prior=g_desktopMouseFocusIdentity.load();
            const auto wakes=g_mousePolicy.wakes;
            foreground=&windowB;foregroundPid=13;++g_desktopMouseFocusEpoch;
            need(observe().foregroundPending&&g_mouseFocusReads.read,"replacement focus does not wait synchronously for the game hint read");
            g_mouseFocusReads.finishRead()();
            need(reads==3&&g_desktopMouseFocusIdentity.load()==prior&&g_mousePolicy.wakes==wakes+1,
                "obsolete game hint cannot publish a foreground identity and wakes the replacement");
            need(observe().foregroundPending&&g_mouseFocusReads.read,"replacement focus can schedule its own read");
            g_mouseFocusReads.finishRead()();
            const auto replacement=observe();
            need(replacement.identityKnown&&replacement.pid==13&&!replacement.game&&reads==4&&!g_mouseFocusReads.read,
                "replacement identity is not classified as the old game");
            continue;
        }
        g_mouseFocusReads.finishRead()();
        ++game.qualificationObservedAt;publish();tick=8000;
        const auto result=observe();
        need(result.identityKnown==recovered&&result.foregroundPending!=recovered&&!result.game&&
            !result.foregroundRetryAt&&!g_mouseFocusReads.read&&reads==4,
            "the extra read does not confer game identity or retry on a heartbeat");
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
    testBackgroundGameRoundTrip();
}
}
