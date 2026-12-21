#include "desktop_mouse_deck_proof.h"
#include "game_original_rules_lease.h"
#include "mouse_mode_application_rules.h"
#include "mouse_mode_foreground_rules.h"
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
static std::string foregroundClassName;
static ULONGLONG tick=100;
struct FILETIME { DWORD dwLowDateTime=0,dwHighDateTime=0; };
static std::uint64_t wallTick=134415233280277041ull;
static unsigned wallReads=0;
static void GetSystemTimeAsFileTime(FILETIME* time){
    ++wallReads;
    time->dwLowDateTime=static_cast<DWORD>(wallTick);
    time->dwHighDateTime=static_cast<DWORD>(wallTick>>32);
}
static unsigned foregroundReadsUntilHook=0;
static std::function<void()> foregroundReadHook;
static DWORD GetCurrentProcessId(){return 1;}
static HWND GetForegroundWindow(){
    if(foregroundReadsUntilHook&&!--foregroundReadsUntilHook)
        std::exchange(foregroundReadHook,{})();
    return foreground;
}
static DWORD GetWindowThreadProcessId(HWND window,DWORD* pid){
    if(window!=foreground)return 0;
    *pid=foregroundPid;return 1;
}
static ULONGLONG GetTickCount64(){return tick;}
static std::atomic<std::uint64_t> g_desktopMouseFocusEpoch{1},g_desktopMouseBoundary{1},g_desktopMouseSafety{1};
static std::atomic<std::uint64_t> g_desktopMouseFseRetrySpent{0},g_desktopMouseCursorEpoch{0};
static std::atomic<std::uint64_t> g_desktopMouseDisplayRelight{0};
static std::atomic<std::uint64_t> g_desktopMouseFseScope{1};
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
    Runtime* runtime=nullptr;
    Mode current() const{return selected;}
    void desktopProviderAvailable(){++wakes;if(runtime)runtime->desktopProviderAvailable();}
    void foregroundChanged(){++invalidations;}
} g_mousePolicy;
static struct Executor {
    std::function<void()> read,done;
    template<class Read,class Done> bool postCallable(Read&& attempt,Done&& complete){
        if(read)return false;
        read=std::forward<Read>(attempt);done=std::forward<Done>(complete);return true;
    }
    std::function<void()> finishRead(){
        auto run=std::exchange(read,{});
        auto completion=std::exchange(done,{});
        run();return completion;
    }
} g_mouseFocusReads;
static unsigned reads=0;
static bool readable=false;
static bool reuseInputPresent=false;
struct ObservedGameImage { DWORD pid{}; std::uint64_t created{}; std::wstring_view path; };
struct ForegroundObserver {
    std::shared_ptr<const ForegroundImageIdentity> image;
    Context observe(bool,bool,HWND expectedWindow,DWORD expectedPid,
        const std::shared_ptr<const ForegroundImageIdentity>& previous, ObservedGameImage = {}){
        Context context;
        context.window=reinterpret_cast<std::uintptr_t>(foreground);
        context.pid=foregroundPid;
        if(foreground!=expectedWindow||foregroundPid!=expectedPid)return context;
        ++reads;
        reuseInputPresent=static_cast<bool>(previous);
        context.identityKnown=readable;
        if(readable){
            auto decoded=U2W(foregroundImage);
            std::transform(decoded.begin(),decoded.end(),decoded.begin(),autoOverrideLower);
            image=std::make_shared<const ForegroundImageIdentity>(ForegroundImageIdentity{std::move(decoded)});
            context.created=foregroundBirth;
            context.foregroundImage=foregroundImage;
            context.desktop=context.explorer=foregroundExplorer;
            context.foregroundClass=foregroundClassName;
        }
        else image.reset();
        return context;
    }
    std::shared_ptr<const ForegroundImageIdentity> imageIdentity()const{return image;}
};
static unsigned startMenuChecks=0;
static bool desktopMouseStartMenuSurface(const std::wstring& image,bool windowsShell){
    ++startMenuChecks;
    return startMenuPointerSurface(image,windowsShell,L"c:\\program files",L"c:\\program files (x86)");
}
using ymcc::sleeppower::SharedPowerV1;
static bool isolationSupported=true;
static bool nativeDesktopMouseSupported(){return isolationSupported;}
static std::uint64_t powerSuspendSerial=0;
static bool captureSharedPowerLifecycle(SharedPowerV1& power){power.generation=2;power.suspendSerial=powerSuspendSerial;return true;}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& power){return power.generation==2&&power.suspendSerial==powerSuspendSerial;}
static unsigned fseReads=0,fseReoffers=0,fseExitReceipts=0;
static std::string fseExitProbe;
static std::optional<bool> fseActive=false;
static bool interruptFseRead=false;
static bool summonDuringFseRead=false;
}
namespace ymcc::bootmode {
static unsigned policyReads=0;
static std::optional<bool> readInputActive(){
    ++policyReads;
    return focusIdentityFixture::fseActive;
}
static std::optional<bool> readActive(){
    ++focusIdentityFixture::fseReads;
    if(std::exchange(focusIdentityFixture::interruptFseRead,false))++focusIdentityFixture::g_desktopMouseFocusEpoch;
    if(std::exchange(focusIdentityFixture::summonDuringFseRead,false)){
        ++focusIdentityFixture::g_desktopMouseBoundary;
        ++focusIdentityFixture::g_desktopMouseSafety;
    }
    return focusIdentityFixture::fseActive;
}
}
namespace focusIdentityFixture {
namespace ymccBackgroundUi {
#include "mouse_fse_cache.inc"
}
static void nativeDesktopMouseReofferAfterReturn(const NativeDesktopMouseRequest*){++fseReoffers;}
static void appendNativeLifecycleLog(const char* event,const json& detail){
    if(std::string_view(event)=="desktop-mouse-fse-recovery"&&detail.value("stage",std::string{})=="exit-observed"){
        ++fseExitReceipts;
        fseExitProbe=detail.value("probe",std::string{});
    }
}
#include "desktop_mouse_focus_identity_consumer.inc"

using ymcc::desktopMouse::DeckState;
static const auto& g_gameRulesEpoch=::g_gameRulesEpoch;
static std::mutex g_gameRulesMx;
static const auto g_gameRulesSnapshot=std::make_shared<const NativeGameRulesSnapshot>(
    NativeGameRulesSnapshot{{},{},{},{},true});
static struct { AutoOverrides overrides; } mouseAutoRules;
static std::atomic<const decltype(mouseAutoRules)*> g_mouseAutoRules{&mouseAutoRules};
static std::atomic<std::uint64_t> g_desktopMouseSummonUntil{0};
static int simulatedLeaseState=1;
static bool mouseModeSteamDeckBlocked(){return false;}
static bool physicalDeckSteamMouse(){return false;}
static bool desktopMouseDeckUnsupported(bool=true){return false;}
static std::uint64_t desktopMouseDeckPower(const SharedPowerV1& power){return power.generation;}
static bool desktopMouseYmccPresentation(){return false;}
static bool desktopMouseYmccForeground(){return false;}
static bool desktopMouseFocusCurrent(const Context& context){return context.window==reinterpret_cast<std::uintptr_t>(foreground);}
static auto nativeDesktopMouseState(std::shared_ptr<const NativeDesktopMouseRequest>* observed=nullptr){
    if(observed)*observed=g_nativeDesktopMouseRequest.load();
    return simulatedLeaseState;
}
static std::string inputHostConfiguredPersona(){return "disabled";}
static auto nativeDesktopMouseCandidate(std::uint64_t,const std::wstring* =nullptr,unsigned=0,bool=false){
    static const auto source=std::make_shared<const NativeDesktopMouseCandidate>(L"selected",2,1,10,4,3,true,0,0);
    return source;
}
static struct {
    DeckState state(ULONGLONG,std::uint64_t,std::uint64_t* token)const{*token=1;return DeckState::Clear;}
} g_desktopMouseDeckProof;
static void desktopMouseRefreshDeckProof(const SharedPowerV1&){}
static Context g_desktopMouseContext;
static std::optional<ULONGLONG> g_desktopMousePendingFocusSince;
static bool desktopMouseDisarm(){g_desktopMouseFeeding=false;return ::desktopMouseDisarm();}
#include "desktop_mouse_focus_verdict.inc"
static bool desktopMouseGameClear(const GameObservation*,ULONGLONG,std::uint64_t,std::uint64_t,std::uint64_t){return false;}
static void desktopMouseRefreshGameProof(const Context&,const GameObservation*,bool,const SharedPowerV1&){}
static const char* nativeGameDiscoveryStateName(NativeGameDiscoveryState state){
    return state==NativeGameDiscoveryState::Complete?"complete":"pending";
}
static auto observeForeground(bool steam,bool){Context result;result.steam=steam;return result;}
static auto lower(std::wstring image){
    std::transform(image.begin(),image.end(),image.begin(),[](wchar_t ch){return static_cast<wchar_t>(std::towlower(ch));});
    return image;
}
static std::atomic<bool> g_externalPriorityVirtualSuspended{false};
static std::atomic<bool> g_externalPriorityPolicyEnabled{false};
static std::atomic<DWORD> g_externalPrioritySourceMask{0};
static std::atomic<std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan>> g_externalPriorityDesktopMouseLoan;
#include "desktop_mouse_foreground_consumer.inc"

static void testStartMenuPointerPolicy(){
    for(const auto mode:{Mode::On,Mode::Auto})for(const bool builtIn:{true,false})for(int surface:{0,1,2,3,4}){
        g_desktopMouseFocusIdentity.store({});g_gameValveObservation.store({});
        ++g_desktopMouseFocusEpoch;g_desktopMouseBackendSelected=builtIn;g_mousePolicy={mode};
        foreground=&windowA;foregroundPid=12;foregroundBirth=100;foregroundExplorer=surface==4;
        foregroundImage=surface==0?"c:\\program files\\stardock\\start11\\start11_64.exe":
            surface==1?"c:\\program files (x86)\\stardock\\start11\\start11.exe":
            surface==2?"c:\\games\\stardock\\start11\\start11_64.exe":
            surface==3?"c:\\games\\title.exe":
                       "c:\\windows\\systemapps\\microsoft.windows.startmenuexperiencehost_cw5n1h2txyewy\\startmenuexperiencehost.exe";
        readable=true;reads=0;startMenuChecks=0;
        const auto pending=mouseModeObserveForeground();
        need(pending.foregroundPending&&!pending.pointerOnly&&!reads&&!startMenuChecks&&g_mouseFocusReads.read,
            "start-menu identity is read asynchronously");
        g_mouseFocusReads.finishRead()();
        const bool pointerOnly=builtIn&&(surface<=1||surface==4);
        for(int wake=0;wake<3;++wake){
            const auto c=mouseModeObserveForeground();
            need(c.identityKnown&&c.pointerOnly==pointerOnly&&(!pointerOnly||c.desktop)&&decide(mode,c).on,
                "both YMCC modes keep verified Start surfaces pointer-only without stopping the mouse");
        }
        need(reads==1&&startMenuChecks==(builtIn?1u:0u)&&!g_mouseFocusReads.read,
            "the cached foreground identity does not rerun start-menu classification");
    }
    foregroundImage="C:\\Windows\\explorer.exe";foregroundExplorer=true;
}

static void testBlacklistObservationDoesNotDisarm(){
    mouseAutoRules.overrides.blacklist={L"excluded.exe"};
    for(const auto mode:{Mode::Auto,Mode::On}){
        g_desktopMouseFocusIdentity.store({});g_gameValveObservation.store({});
        ++g_desktopMouseFocusEpoch;g_desktopMouseBackendSelected=true;g_mousePolicy={mode};
        foreground=&windowA;foregroundPid=12;foregroundBirth=100;foregroundExplorer=false;
        foregroundImage="c:\\apps\\excluded.exe";readable=true;simulatedLeaseState=2;
        g_desktopMouseFeeding=true;
        const auto pending=mouseModeObserveForeground();
        need(pending.foregroundPending&&g_mouseFocusReads.read&&g_desktopMouseFeeding&&decide(mode,pending).on,
            "an unresolved blacklist candidate does not stop the active feed");
        g_mouseFocusReads.finishRead()();
        const auto excluded=mouseModeObserveForeground();
        need(std::string_view(decide(mode,excluded).reason)=="mouse_blacklist_foreground"&&
            g_desktopMouseFeeding,"a confirmed blacklist is a policy stop, not an observer-side disarm");
    }
    g_desktopMouseFeeding=false;simulatedLeaseState=1;mouseAutoRules.overrides.blacklist.clear();
    foregroundImage="C:\\Windows\\explorer.exe";foregroundExplorer=true;
}

using NativeGameValveSnapshot=GameObservation;
static std::atomic<int> g_mousePolicyMode{1};
#include "mouse_fse_edge.inc"
// Empty-inventory renewal has its own fixture; this round trip uses a positive target.
static bool desktopMouseGameProofRenewed(const GameObservation&,const GameObservation*)noexcept{return false;}
#include "desktop_mouse_game_publisher.inc"

static void testLateGamePublicationWithoutFocusEvent(bool builtIn,bool leaveBeforeStop=false){
    std::mutex stateMx;
    std::atomic<unsigned> starts{0},stops{0},observed{0};
    std::atomic<bool> on{false};
    std::atomic<bool> stopEntered{false},feedAtStop{false};
    const auto returnsBefore=observedReturns.load();
    const auto claim=std::make_shared<NativeDesktopMouseRequest>();
    claim->input=NativeDesktopMouseRequest::kOutputClaimed;
    Runtime runtime;
    g_mousePolicy={Mode::Auto,0,0,&runtime};
    g_desktopMouseBackendSelected=builtIn;g_desktopMouseFocusIdentity.store({});g_gameValveObservation.store({});
    foreground=&windowA;foregroundPid=12;foregroundBirth=100;foregroundImage="C:\\Windows\\explorer.exe";
    ++g_desktopMouseFocusEpoch;foregroundExplorer=true;readable=true;tick=100;reads=0;simulatedLeaseState=2;
    const auto hasJob=[&]{std::lock_guard hold(stateMx);return !!g_mouseFocusReads.read;};
    const auto finish=[&]{
        std::lock_guard hold(stateMx);
        need(!!g_mouseFocusReads.read,"a scheduled identity read is available");
        g_mouseFocusReads.finishRead()();
    };
    const auto focus=[&](bool explorer){
        std::lock_guard hold(stateMx);
        foregroundExplorer=explorer;readable=explorer;foreground=explorer?&windowA:&windowB;
        foregroundPid=explorer?12:19;foregroundBirth=explorer?100:500;
        foregroundImage=explorer?"C:\\Windows\\explorer.exe":"C:\\Games\\title.exe";
        ++g_desktopMouseFocusEpoch;runtime.foregroundChanged();
    };
    Deps deps;
    deps.observe=[&]{std::lock_guard hold(stateMx);auto context=mouseModeObserveForeground();++observed;return context;};
    deps.apply=[&](bool enable,const auto& valid){
        if(!enable&&on&&leaveBeforeStop&&!stopEntered.exchange(true)){
            feedAtStop=g_desktopMouseFeeding&&ymccEmitting&&ymccHeld;
            focus(true);
        }
        const bool current=valid();
        if(current&&on.exchange(enable)!=enable){
            ++(enable?starts:stops);
            if(builtIn&&enable){
                g_desktopMouseFeeding=ymccEmitting=ymccHeld=true;
                g_nativeDesktopMouseRequest=claim;
            }else if(builtIn){
                g_desktopMouseFeeding=false;
                desktopMouseStopAndReturn(true);
            }
        }
        return Json{{"ok",current},{"stateKnown",true},{"on",on.load()},{"controlAllowed",true},
            {"backend",builtIn?"ymcc":"joyxoff"},{"provider","ymcc"}};
    };
    deps.retainConfirmedState=[](const Json&){return true;};
    runtime.start(std::move(deps),Mode::Auto);
    need(until(hasJob),"desktop identity is dispatched by the real policy worker");
    finish();
    need(until([&]{return runtime.state().value("on",false);})&&starts==1,"one live provider before focus changes");
    focus(false);
    need(until(hasJob),"unknown new foreground schedules an asynchronous read");
    unsigned base=observed;
    finish();
    need(until([&]{return observed>base;}),"first failure completion is observed by policy");
    {
        std::lock_guard hold(stateMx);
        tick+=ForegroundIdentityRetryMs;
        runtime.desktopProviderAvailable();
    }
    need(until(hasJob),"existing bounded retry is made available");
    base=observed;finish();
    need(until([&]{return observed>base;}),"early negative identity read leaves the provider running");
    const auto originalFocus=g_desktopMouseFocusEpoch.load();
    std::shared_ptr<const GameObservation> publication;
    {
        std::lock_guard hold(stateMx);
        GameObservation target{{19,500,L"C:\\Games\\title.exe"},9,tick,NativeGameDiscoveryState::Pending};
        const auto wakes=g_mousePolicy.wakes;
        nativeValveStoreObservation(target,nullptr);
        need(g_mousePolicy.wakes==wakes&&!g_mouseFocusReads.read&&reads==4&&on&&!stops,
            "an incomplete game selection cannot revoke the existing provider or start another read");
        const auto pending=g_gameValveObservation.load();
        target.discoveryState=NativeGameDiscoveryState::Complete;++target.generation;
        readable=true;
        nativeValveStoreObservation(target,pending.get());
        publication=g_gameValveObservation.load();
        need(g_mousePolicy.wakes==wakes+1&&g_desktopMouseFocusEpoch.load()==originalFocus,
            "the confirmed game publication wakes Auto without another foreground event");
    }
    need(until(hasJob)&&on&&!stops,"a newly qualified game uses the final read without waiting for its deadline");
    finish();
    if(leaveBeforeStop){
        need(until([&]{return stopEntered.load()&&hasJob();}),"a confirmed game stop loses focus at the provider action check");
        finish();
        need(until([&]{return runtime.state().value("on",false)&&
            runtime.state().value("policyReason",std::string{})=="desktop_foreground";}),"Explorer is allowed again");
        runtime.stop();g_mousePolicy.runtime=nullptr;
        need(feedAtStop&&g_desktopMouseFeeding&&ymccEmitting&&ymccHeld&&starts==1&&!stops,
            "reading a confirmed game must not disarm the running mapper before the fenced stop");
        need(g_nativeDesktopMouseRequest.load()==claim&&claim->input==NativeDesktopMouseRequest::kOutputClaimed&&
            observedReturns==returnsBefore,"a rejected game stop leaves the same physical claim and does not queue return");
        g_nativeDesktopMouseRequest={};g_desktopMouseFeeding=ymccEmitting=ymccHeld=false;
        return;
    }
    need(until([&]{return runtime.state().value("policyReason",std::string{})=="game_foreground";})&&
        g_desktopMouseFocusEpoch.load()==originalFocus&&stops==1&&!on,
        "the confirmed game stops the active route exactly once on the original foreground");
    if(builtIn)need(!g_desktopMouseFeeding&&!ymccEmitting&&!ymccHeld&&observedReturns==returnsBefore+1,
        "a stable game stops output and submits physical return once");
    focus(true);
    need(until(hasJob),"return to Explorer dispatches its own identity read");
    finish();
    need(until([&]{return runtime.state().value("on",false);})&&starts==2&&stops==1&&g_gameValveObservation.load()==publication,
        "Explorer resumes the route without retiring the running game observation");
    runtime.stop();g_mousePolicy.runtime=nullptr;
    if(builtIn){g_nativeDesktopMouseRequest={};g_desktopMouseFeeding=ymccEmitting=ymccHeld=false;}
}

static void testFseRevisitOnExistingWorkerWake(Mode mode,bool sameFocus=false,bool stillActive=false){
    std::mutex stateMx;
    unsigned observations=0;
    Runtime runtime;
    g_mousePolicy={mode,0,0,&runtime};
    g_desktopMouseBackendSelected=true;
    g_desktopMouseFocusIdentity.store({});g_gameValveObservation.store({});
    ++g_desktopMouseFseScope;++g_desktopMouseSafety;++g_desktopMouseFocusEpoch;
    g_desktopMouseFseRetrySpent=0;
    foreground=&windowA;foregroundPid=12;foregroundBirth=100;foregroundImage="C:\\Windows\\explorer.exe";
    foregroundExplorer=true;readable=true;tick=100;reads=0;simulatedLeaseState=2;
    fseActive=true;fseReads=fseReoffers=fseExitReceipts=0;
    const auto hasJob=[&]{std::lock_guard hold(stateMx);return !!g_mouseFocusReads.read;};
    const auto finish=[&]{
        std::lock_guard hold(stateMx);
        need(!!g_mouseFocusReads.read,"existing policy worker queued the expected read");
        g_mouseFocusReads.finishRead()();
    };
    const auto changeFocus=[&](bool active){
        {
            std::lock_guard hold(stateMx);
            ++tick;++g_desktopMouseFocusEpoch;fseActive=active;
            foreground=foreground==&windowA?&windowB:&windowA;
            runtime.foregroundChanged();
        }
        need(until(hasJob),"a foreground event queues the existing identity work");
        finish();
    };
    Deps deps;
    deps.observe=[&]{std::lock_guard hold(stateMx);++observations;return mouseModeObserveForeground();};
    deps.apply=[](bool enable,const auto& current){
        return Json{{"ok",current()},{"stateKnown",true},{"on",enable},{"controlAllowed",true},
            {"backend","ymcc"},{"provider","ymcc"}};
    };
    deps.retainConfirmedState=[](const Json&){return true;};
    runtime.start(std::move(deps),mode);
    need(until(hasJob),"initial observation uses the existing policy worker");
    finish();
    changeFocus(true);
    if(!sameFocus)changeFocus(false);
    const auto lastFocus=g_desktopMouseFocusEpoch.load();
    {
        std::lock_guard hold(stateMx);
        const auto deferred=g_desktopMouseFocusIdentity.load();
        need(fseReads==2&&reads==(sameFocus?2u:3u)&&fseReoffers==0&&deferred->fseRevisitAt==1101,
            "desktop focus remains deferred after the fast check still found FSE active");
        if(sameFocus){
            need(deferred->fse.sampled(lastFocus,2,0,g_desktopMouseSafety),
                "the already sampled desktop focus gets one settle check without another event");
            fseActive=stillActive;
        }
        tick=deferred->fseRevisitAt; // No notification: only the worker's original deadline can run next.
    }
    need(until(hasJob),"existing worker wait services a due exit even without another event");
    unsigned beforeIdle=0;
    {
        std::lock_guard hold(stateMx);
        g_mouseFocusReads.finishRead()();
        need(fseReads==3&&reads==(sameFocus?2u:3u)&&fseReoffers==(stillActive?0u:1u)&&fseExitReceipts==fseReoffers&&
            g_desktopMouseFocusEpoch==lastFocus&&
            g_desktopMouseFocusIdentity.load()->fseRevisitAt==(stillActive?tick+3000:0),
            "settle either confirms exit or reserves one slower terminal check");
        beforeIdle=observations;
        tick+=5000;
    }
    if(stillActive){
        need(until(hasJob),"existing worker services the slow terminal check without a notification");
        finish();
        std::lock_guard hold(stateMx);
        need(fseReads==4&&!g_desktopMouseFocusIdentity.load()->fseRevisitAt,
            "still active terminal check consumes the final allowance");
        beforeIdle=observations;tick+=5000;
    }
    need(until([&]{std::lock_guard hold(stateMx);return observations>=beforeIdle+3;}),
        "observe the completion wake and at least two more existing idle observations");
    runtime.stop();g_mousePolicy.runtime=nullptr;
    need(fseReads==(stillActive?4u:3u)&&reads==(sameFocus?2u:3u)&&fseReoffers==(stillActive?0u:1u)&&
        !g_mouseFocusReads.read&&g_desktopMouseFocusEpoch==lastFocus,
        "existing idle wakes never repeat a settled FSE query or enqueue additional work");
}

static void testFseFirstObservationOnDesktop(Mode mode,int firstAnswer,bool remainsActive){
    g_mousePolicy={mode,0,0,nullptr};
    g_desktopMouseBackendSelected=true;
    g_desktopMouseFocusIdentity.store({});g_gameValveObservation.store({});
    ++g_desktopMouseFseScope;++g_desktopMouseSafety;++g_desktopMouseFocusEpoch;
    g_desktopMouseFseRetrySpent=0;
    foreground=&windowA;foregroundPid=12;foregroundBirth=100;
    foregroundImage="C:\\Windows\\explorer.exe";foregroundExplorer=true;readable=true;
    tick=100;reads=0;simulatedLeaseState=2;
    fseActive=firstAnswer<0?std::nullopt:std::optional<bool>{firstAnswer!=0};
    fseReads=fseReoffers=fseExitReceipts=0;
    const auto focus=g_desktopMouseFocusEpoch.load();
    const auto complete=[] {
        (void)mouseModeObserveForeground();
        need(!!g_mouseFocusReads.read,"the desktop exit check uses the existing foreground reader");
        g_mouseFocusReads.finishRead()();
    };
    complete();
    const auto first=g_desktopMouseFocusIdentity.load();
    need(first->context.identityKnown&&first->context.desktop&&fseReads==1&&reads==1,
        "the first valid foreground observation may already be Explorer");
    if(firstAnswer==1){
        const auto due=tick+ymcc::desktopMouse::FseQuietProbeGapMs;
        need(first->fseDesktopSettle&&first->fseRevisitAt==due,
            "the first active FSE sample on desktop reserves a settle without a focus event");
        tick=due-1;(void)mouseModeObserveForeground();
        need(!g_mouseFocusReads.read&&fseReads==1,"desktop settle observes the existing quiet gap");
        tick=due;fseActive=remainsActive;complete();
        need(fseReads==2&&reads==1&&fseReoffers==(remainsActive?0u:1u),
            "settle reuses Explorer identity and reoffers only on an observed exit");
        if(remainsActive){
            tick+=ymcc::desktopMouse::FseFinalProbeGapMs;
            complete();
            need(fseReads==3&&reads==1&&!fseReoffers,"active desktop spends one terminal check");
        }
    }
    const auto queries=fseReads;
    for(unsigned i=0;i<4;++i){
        tick+=3000;(void)mouseModeObserveForeground();
        need(!g_mouseFocusReads.read&&fseReads==queries&&reads==1&&g_desktopMouseFocusEpoch==focus&&
            !g_desktopMouseFocusIdentity.load()->fseRevisitAt,
            "inactive, unknown, and spent desktop samples never turn into recurring FSE queries");
    }
}

static void testFseDesktopIdentityResolvesWithoutFocusChange(){
    g_mousePolicy={Mode::Auto,0,0,nullptr};
    g_desktopMouseBackendSelected=true;
    g_desktopMouseFocusIdentity.store({});g_gameValveObservation.store({});
    ++g_desktopMouseFseScope;++g_desktopMouseSafety;
    const auto focus=++g_desktopMouseFocusEpoch;
    g_desktopMouseFseRetrySpent=0;
    foreground=&windowA;foregroundPid=12;foregroundBirth=100;
    foregroundImage="C:\\Windows\\explorer.exe";foregroundExplorer=true;readable=false;
    tick=100;reads=0;simulatedLeaseState=1;
    fseActive=true;fseReads=fseReoffers=fseExitReceipts=0;
    (void)mouseModeObserveForeground();
    need(!!g_mouseFocusReads.read,"unresolved desktop starts a foreground identity read");
    g_mouseFocusReads.finishRead()();
    const auto unresolved=g_desktopMouseFocusIdentity.load();
    need(!unresolved->context.identityKnown&&fseReads==1&&!unresolved->fseRevisitAt,
        "unresolved identity cannot arm a desktop settle probe");
    const auto unresolvedReads=reads;
    tick=unresolved->retryAfter;readable=true;
    (void)mouseModeObserveForeground();
    need(!!g_mouseFocusReads.read,"the existing identity retry revisits the same window");
    g_mouseFocusReads.finishRead()();
    const auto desktop=g_desktopMouseFocusIdentity.load();
    need(desktop->context.desktop&&reads==unresolvedReads+1&&fseReads==1&&desktop->fseRevisitAt==1100,
        "late desktop identity arms one quiet FSE check on the same focus");
    tick=1099;fseActive=false;
    (void)mouseModeObserveForeground();
    need(!g_mouseFocusReads.read,"the quiet FSE check waits until due");
    ++tick;(void)mouseModeObserveForeground();
    need(!!g_mouseFocusReads.read,"the due settle check uses the existing worker");
    g_mouseFocusReads.finishRead()();
    need(fseReads==2&&reads==unresolvedReads+1&&fseReoffers==1&&fseExitReceipts==1&&g_desktopMouseFocusEpoch==focus,
        "same window exit is confirmed without another process identity read");
    tick+=5000;(void)mouseModeObserveForeground();
    need(!g_mouseFocusReads.read&&fseReads==2,"the settle check does not repeat on idle wakes");
}

static void testFseDesktopSettleSurvivesFocusDetour(bool stillActive){
    g_mousePolicy={Mode::Auto,0,0,nullptr};
    g_desktopMouseBackendSelected=true;
    g_desktopMouseFocusIdentity.store({});g_gameValveObservation.store({});
    ++g_desktopMouseFseScope;++g_desktopMouseSafety;++g_desktopMouseFocusEpoch;
    g_desktopMouseFseRetrySpent=0;
    tick=99;reads=0;simulatedLeaseState=2;readable=true;
    fseActive=true;fseReads=fseReoffers=fseExitReceipts=0;
    const auto complete=[] {
        (void)mouseModeObserveForeground();
        need(!!g_mouseFocusReads.read,"foreground queues existing identity worker");
        g_mouseFocusReads.finishRead()();
    };
    const auto focus=[&](bool desktop){
        ++tick;++g_desktopMouseFocusEpoch;
        foreground=desktop?&windowB:&windowA;
        foregroundPid=desktop?13:12;foregroundBirth=desktop?101:100;
        foregroundImage=desktop?"C:\\Windows\\explorer.exe":"C:\\Xbox\\XboxPcApp.exe";
        foregroundExplorer=desktop;
        complete();
    };
    focus(false);focus(true);
    const auto originalDue=g_desktopMouseFocusIdentity.load()->fseRevisitAt;
    need(originalDue==1101&&fseReads==2,"desktop schedules a settle while FSE is still active");
    focus(false);focus(true);
    need(fseReads==2&&g_desktopMouseFocusIdentity.load()->fseRevisitAt==originalDue,
        "focus detour shares the original quiet interval");
    tick=originalDue;complete();
    const auto desktop=g_desktopMouseFocusIdentity.load();
    need(fseReads==3&&desktop->fseRevisitAt==originalDue+ymcc::desktopMouse::FseQuietProbeGapMs,
        "an abandoned desktop settle cannot spend the replacement desktop's one-shot");
    const auto imageReads=reads;
    fseActive=stillActive;tick=desktop->fseRevisitAt;complete();
    need(fseReads==4&&reads==imageReads&&fseReoffers==(stillActive?0u:1u)&&fseExitReceipts==fseReoffers,
        "replacement desktop settles once without reopening the process");
    if(stillActive){
        const auto slow=g_desktopMouseFocusIdentity.load()->fseRevisitAt;
        need(slow==tick+3000,"active replacement desktop reserves its final slower check");
        tick=slow;complete();
    }
    tick+=5000;(void)mouseModeObserveForeground();
    need(fseReads==(stillActive?5u:4u)&&!g_mouseFocusReads.read&&!g_desktopMouseFocusIdentity.load()->fseRevisitAt,
        "an executed final settle does not repeat on idle observations");
}

static void testFseLateDesktopIdentity(Mode mode,bool missingEvent,bool unknown,bool stillActive,bool pointerOnly=false,bool direct=false,bool crossSuspend=false){
    g_mousePolicy={mode,0,0,nullptr};
    g_desktopMouseBackendSelected=true;
    g_desktopMouseFocusIdentity.store({});g_gameValveObservation.store({});
    ++g_desktopMouseFseScope;++g_desktopMouseSafety;++g_desktopMouseFocusEpoch;
    g_desktopMouseFseRetrySpent=0;
    foreground=&windowA;foregroundPid=12;foregroundBirth=100;
    foregroundImage="C:\\Xbox\\XboxPcApp.exe";foregroundExplorer=false;readable=true;
    tick=100;reads=0;simulatedLeaseState=2;
    fseActive=true;fseReads=fseReoffers=fseExitReceipts=0;fseExitProbe.clear();
    const auto complete=[&]{
        (void)mouseModeObserveForeground();
        need(!!g_mouseFocusReads.read,"qualified foreground queues one async operation");
        g_mouseFocusReads.finishRead()();
    };
    complete();
    need(fseReads==1&&reads==1&&g_desktopMouseFocusIdentity.load()->fse.wasActive,
        "the Xbox foreground confirms an active FSE session");
    if(!missingEvent){
        ++tick;++g_desktopMouseFocusEpoch;foreground=&windowB;
        complete();
        need(fseReads==2&&reads==2&&!g_desktopMouseFocusIdentity.load()->fseRevisitAt,
            "an intervening non-desktop focus uses the fast edge but does not schedule a settle");
        ++g_desktopMouseFocusEpoch;
    }
    const auto focus=g_desktopMouseFocusEpoch.load();
    foreground=foreground==&windowA?&windowB:&windowA;
    foregroundPid=13;foregroundBirth=101;foregroundExplorer=true;
    foregroundImage=pointerOnly?"C:\\Windows\\SystemApps\\Microsoft.Windows.StartMenuExperienceHost_cw5n1h2txyewy\\StartMenuExperienceHost.exe":
        "C:\\Windows\\explorer.exe";
    ++tick;
    fseActive=unknown?std::nullopt:std::optional<bool>{!direct};
    complete();
    const auto first=g_desktopMouseFocusIdentity.load();
    need(first->context.identityKnown&&first->context.desktop&&first->context.pointerOnly==pointerOnly,
        "the replacement foreground is a known desktop or pointer-only menu");
    if(direct){
        need(fseReads==2&&reads==2&&fseReoffers==1&&fseExitReceipts==1&&fseExitProbe=="window-change"&&
            g_desktopMouseFocusEpoch==focus&&!first->fseRevisitAt,
            "a fresh inactive result recovers directly without scheduling a settle read");
        return;
    }
    if(missingEvent&&pointerOnly){
        tick+=5000;(void)mouseModeObserveForeground();
        need(fseReads==1&&reads==2&&!first->fseRevisitAt&&!g_mouseFocusReads.read&&fseReoffers==0,
            "a pointer-only menu without a focus event does not spend the desktop recovery budget");
        return;
    }
    const auto imageReads=reads;
    if(!missingEvent){
        need(fseReads==2&&first->fseRevisitAt==1101,"the late desktop observation shares the existing quiet interval");
        tick=first->fseRevisitAt;
        complete();
    }
    const auto deferred=g_desktopMouseFocusIdentity.load();
    need(fseReads==(missingEvent?2u:3u)&&reads==imageReads&&fseReoffers==0&&
        deferred->fseRevisitAt==tick+ymcc::desktopMouse::FseQuietProbeGapMs,
        "a desktop observation that cannot yet confirm exit gets one settle check");
    tick=deferred->fseRevisitAt-1;
    (void)mouseModeObserveForeground();
    need(!g_mouseFocusReads.read,"no probe is queued before the quiet deadline");
    ++tick;fseActive=stillActive;
    if(crossSuspend){
        (void)mouseModeObserveForeground();
        need(!!g_mouseFocusReads.read,"a due FSE revisit is queued before suspend");
        const auto suspend=powerSuspendSerial++;
        const auto beforeReads=fseReads;
        g_mouseFocusReads.finishRead()();
        need(fseReads==beforeReads&&reads==imageReads&&fseReoffers==0&&fseExitReceipts==0&&
            g_desktopMouseFocusIdentity.load()==deferred,
            "a queued FSE revisit cannot read or publish after its suspend serial changes");
        // Resume can retain the same HWND, PID and foreground event counter.
        complete();
        const auto resumed=g_desktopMouseFocusIdentity.load();
        need(fseReads==beforeReads+1&&reads==imageReads+1&&fseReoffers==0&&fseExitReceipts==0&&
            resumed->fse.inactiveKnown&&!resumed->fse.exitFocus&&!resumed->fseRevisitAt&&
            resumed->fse.sampled(g_desktopMouseFocusEpoch,2,powerSuspendSerial,g_desktopMouseSafety),
            "a fresh scope samples FSE once without inheriting the prior active session");
        for(unsigned i=0;i<3;++i){
            tick+=1000;(void)mouseModeObserveForeground();
        }
        need(fseReads==beforeReads+1&&!g_mouseFocusReads.read,
            "unchanged foreground wakes reuse the new power scope");
        powerSuspendSerial=suspend;
        return;
    }
    complete();
    if(stillActive){
        const auto slow=g_desktopMouseFocusIdentity.load()->fseRevisitAt;
        need(slow==tick+3000,"late desktop still active gets one slower final check");
        tick=slow;complete();
    }
    for(unsigned i=0;i<4;++i){
        tick+=1000;(void)mouseModeObserveForeground();
        need(!g_mouseFocusReads.read,"later idle wakes never rearm the one-shot FSE recovery");
    }
    need(fseReads==(missingEvent?3u:4u)+(stillActive?1u:0u)&&reads==imageReads&&fseReoffers==(stillActive?0u:1u)&&
        fseExitReceipts==fseReoffers&&(stillActive||fseExitProbe=="deferred")&&
        g_desktopMouseFocusEpoch==focus&&!g_desktopMouseFocusIdentity.load()->fseRevisitAt,
        "FSE exit recovers once without another focus event, process read, or mode toggle");
    if(stillActive){
        ++g_desktopMouseFocusEpoch;foreground=foreground==&windowA?&windowB:&windowA;
        complete();
        need(fseReads==6&&reads==imageReads+1&&!g_desktopMouseFocusIdentity.load()->fseRevisitAt&&!fseReoffers,
            "a later desktop focus does not renew the settle allowance while FSE is still active");
    }
}

// Exercise the actual asynchronous identity consumer, not a model of its plan.
static void testFseUnknownFinalSettle(Mode mode,int finalAnswer,bool retirePower=false,bool unknownSettle=true,bool interruptSettle=false){
    g_mousePolicy={mode,0,0,nullptr};
    g_desktopMouseBackendSelected=true;
    g_desktopMouseFocusIdentity.store({});g_gameValveObservation.store({});
    ++g_desktopMouseFseScope;++g_desktopMouseSafety;++g_desktopMouseFocusEpoch;
    g_desktopMouseFseRetrySpent=0;
    foreground=&windowA;foregroundPid=12;foregroundBirth=100;
    foregroundImage="C:\\Xbox\\XboxPcApp.exe";foregroundExplorer=false;readable=true;
    tick=100;reads=0;simulatedLeaseState=2;
    fseActive=true;fseReads=fseReoffers=fseExitReceipts=0;
    const auto complete=[&]{
        (void)mouseModeObserveForeground();
        need(!!g_mouseFocusReads.read,"FSE unknown recovery queues one existing asynchronous operation");
        g_mouseFocusReads.finishRead()();
    };
    complete();
    ++g_desktopMouseFocusEpoch;++tick;
    foreground=&windowB;foregroundPid=13;foregroundBirth=101;
    foregroundImage="C:\\Windows\\explorer.exe";foregroundExplorer=true;
    complete();
    tick=g_desktopMouseFocusIdentity.load()->fseRevisitAt;
    need(tick==1101,"desktop reserves its ordinary settle first");
    fseActive=unknownSettle?std::nullopt:std::optional<bool>{true};
    if(interruptSettle){
        const auto before=g_desktopMouseFocusIdentity.load();
        interruptFseRead=true;
        complete();
        need(g_desktopMouseFocusIdentity.load()==before&&!fseExitReceipts,
            "a focus event during settle discards the sample");
        complete();
        const auto deferred=g_desktopMouseFocusIdentity.load();
        need(deferred->fseDesktopSettle&&deferred->fseRevisitAt==tick+ymcc::desktopMouse::FseQuietProbeGapMs,
            "replacement desktop keeps the interrupted settle on the existing paced wake");
        tick=deferred->fseRevisitAt;
    }
    complete();
    const auto unknown=g_desktopMouseFocusIdentity.load();
    const unsigned settledFseReads=interruptSettle?4:3;
    const unsigned settledImageReads=interruptSettle?3:2;
    need(fseReads==settledFseReads&&reads==settledImageReads&&!fseReoffers&&!fseExitReceipts&&
        unknown->fseRevisitAt==tick+3000,
        "active or unknown settle reserves exactly one slower retry instead of freezing active evidence");
    const auto focus=g_desktopMouseFocusEpoch.load();
    for(unsigned i=0;i<3;++i){
        tick+=999;(void)mouseModeObserveForeground();
        need(!g_mouseFocusReads.read&&fseReads==settledFseReads,"unknown recovery cannot run before its quiet deadline");
    }
    tick=unknown->fseRevisitAt;
    fseActive=finalAnswer<0?std::nullopt:std::optional<bool>{finalAnswer!=0};
    if(retirePower){
        (void)mouseModeObserveForeground();
        need(!!g_mouseFocusReads.read,"final slow read can queue before suspend");
        ++powerSuspendSerial;
        g_mouseFocusReads.finishRead()();
        need(fseReads==settledFseReads&&reads==settledImageReads&&!fseReoffers&&g_desktopMouseFocusIdentity.load()==unknown,
            "old slow recovery cannot read or publish after suspend");
        complete();
        need(fseReads==settledFseReads+1&&reads==settledImageReads+1&&!fseReoffers&&!g_desktopMouseFocusIdentity.load()->fse.exitFocus,
            "new power scope cannot inherit the unknown recovery exit");
        --powerSuspendSerial;
        return;
    }
    complete();
    need(fseReads==settledFseReads+1&&reads==settledImageReads&&fseReoffers==(finalAnswer==0?1u:0u)&&fseExitReceipts==fseReoffers&&
        g_desktopMouseFocusEpoch==focus&&!g_desktopMouseFocusIdentity.load()->fseRevisitAt,
        "only confirmed exit recovers; active or unknown never creates an exit or another retry");
    for(unsigned i=0;i<8;++i){
        tick+=3000;(void)mouseModeObserveForeground();
        need(!g_mouseFocusReads.read&&fseReads==settledFseReads+1&&reads==settledImageReads,
            "spent unknown retry never becomes idle polling");
    }
}

// A focus detour may replace the cached identity, but not renew or erase
// the slow terminal allowance belonging to the same observed FSE session.
static void testFseFinalReservationAfterFocus(Mode mode,int detour,bool late,bool finalActive,bool nearDeadline=false,unsigned interrupts=0,bool summon=false){
    g_mousePolicy={mode,0,0,nullptr};g_desktopMouseBackendSelected=true;
    g_desktopMouseFocusIdentity.store({});g_gameValveObservation.store({});
    ++g_desktopMouseFseScope;++g_desktopMouseSafety;++g_desktopMouseFocusEpoch;g_desktopMouseFseRetrySpent=0;
    foreground=&windowA;foregroundPid=12;foregroundBirth=100;
    foregroundImage="C:\\Xbox\\XboxPcApp.exe";foregroundExplorer=false;readable=true;
    tick=100;reads=0;simulatedLeaseState=2;
    fseActive=true;fseReads=fseReoffers=fseExitReceipts=0;
    const auto complete=[] {
        (void)mouseModeObserveForeground();
        need(!!g_mouseFocusReads.read,"focus detour uses the existing asynchronous identity slot");
        g_mouseFocusReads.finishRead()();
    };
    complete();
    ++tick;++g_desktopMouseFocusEpoch;
    foreground=&windowB;foregroundPid=13;foregroundBirth=101;
    foregroundImage="C:\\Windows\\explorer.exe";foregroundExplorer=true;
    complete();tick=g_desktopMouseFocusIdentity.load()->fseRevisitAt;complete();
    const auto due=g_desktopMouseFocusIdentity.load()->fseRevisitAt;
    need(due==4101&&fseReads==3&&!fseReoffers,"ordinary settle reserves the one slow final check");
    tick=nearDeadline?3901:late?2501:1201;
    if(detour==1){
        ++g_desktopMouseFocusEpoch;foreground=&windowA;foregroundPid=12;foregroundBirth=100;
        foregroundImage="C:\\Xbox\\XboxPcApp.exe";foregroundExplorer=false;
        complete();tick+=100;
    }else if(detour==3){
        // The real summon advances both provider fences before showing YMCC.
        ++g_desktopMouseBoundary;++g_desktopMouseSafety;
        ++g_desktopMouseFocusEpoch;foreground=&windowA;foregroundPid=1;
        const auto ymcc=mouseModeObserveForeground();
        need(ymcc.ymcc&&!g_mouseFocusReads.read,"YMCC detour neither queries FSE nor changes its reservation");
        tick+=100;
    }
    if(detour!=2)++g_desktopMouseFocusEpoch;
    foreground=&windowA;foregroundPid=14;foregroundBirth=102;
    foregroundImage="C:\\Windows\\explorer.exe";foregroundExplorer=true;
    complete();
    const auto returned=g_desktopMouseFocusIdentity.load();
    const auto terminalAt=std::max(due,returned->fse.observedAt+ymcc::desktopMouse::FseQuietProbeGapMs);
    need(returned->context.identityKnown&&returned->context.desktop&&returned->fse.desktopFinalRetryAt==due&&
        !returned->fse.desktopFinalRetrySpent&&returned->fseRevisitAt==terminalAt,
        "a desktop focus replacement preserves the original reservation and shares the existing quiet gap");
    const auto oldFse=fseReads,oldImage=reads;
    const auto finalFocus=g_desktopMouseFocusEpoch.load();
    tick=terminalAt-1;(void)mouseModeObserveForeground();
    need(!g_mouseFocusReads.read&&fseReads==oldFse,"a focus detour cannot accelerate the terminal FSE query");
    if(interrupts){
        tick=terminalAt;fseActive=false;interruptFseRead=true;summonDuringFseRead=summon;complete();
        if(summon){
            const auto desktopPid=foregroundPid;
            foregroundPid=1;
            need(mouseModeObserveForeground().ymcc&&!g_mouseFocusReads.read,
                "the YMCC presentation pauses mouse without querying FSE");
            foregroundPid=desktopPid;
            ++g_desktopMouseFocusEpoch;
        }
        need(fseReads==oldFse+1 && fseExitReceipts==0 && g_desktopMouseFocusIdentity.load()==returned,
            "a terminal sample on departed focus cannot authorize recovery");
        // A natural read on the replacement desktop can still observe FSE active.
        // The terminal reservation must survive even after that ordinary read.
        tick+=ymcc::desktopMouse::FseQuietProbeGapMs+1;fseActive=true;complete();
        const auto replacement=g_desktopMouseFocusIdentity.load();
        need(fseReads==oldFse+2 && replacement->fseRevisitAt==terminalAt+ymcc::desktopMouse::FseFinalProbeGapMs,
            "the interrupted terminal sample preserves one paced recovery opportunity on the new focus");
        tick=replacement->fseRevisitAt-1;(void)mouseModeObserveForeground();
        need(!g_mouseFocusReads.read && fseReads==oldFse+2,"the replacement cannot query before the quiet gap");
        tick=replacement->fseRevisitAt;fseActive=false;interruptFseRead=interrupts>1;complete();
        need(fseReads==oldFse+3 && fseExitReceipts==(interrupts==1?1u:0u) && fseReoffers==fseExitReceipts,
            "only a current replacement sample may reoffer recovery");
        if(interrupts==1)need(!g_desktopMouseFocusIdentity.load()->fseRevisitAt,"exit retires the wake");
        // On a second interruption, let the next identity publish while the quiet gap still applies.
        if(interrupts>1){
            complete();
            need(!g_desktopMouseFocusIdentity.load()->fse.desktopFinalRetryAt,
                "a second interruption cannot restore the terminal allowance again");
        }
        return;
    }
    tick=terminalAt;fseActive=finalActive;complete();
    need(fseReads==oldFse+1&&reads==oldImage&&g_desktopMouseFocusEpoch==finalFocus&&
        fseReoffers==(finalActive?0u:1u)&&fseExitReceipts==fseReoffers&&
        !g_desktopMouseFocusIdentity.load()->fseRevisitAt,
        "the original deadline checks only FSE and only confirmed inactive reoffers recovery");
    for(unsigned i=0;i<4;++i){
        tick+=3000;(void)mouseModeObserveForeground();
        need(!g_mouseFocusReads.read&&fseReads==oldFse+1&&reads==oldImage,
            "a transferred final reservation does not become periodic discovery");
    }
}

static void testColdForegroundStartup(){
    const auto savedWall=wallTick;
    g_desktopMouseBackendSelected=true;
    g_mousePolicy.selected=Mode::Auto;
    g_desktopMouseFeeding=false;
    simulatedLeaseState=1;
    readable=true;
    foreground=&windowA;foregroundPid=8256;foregroundBirth=134415233199077041ull;
    foregroundExplorer=false;foregroundImage="D:\\GAME\\Pokopia\\runtime\\pkp.exe";
    g_gameValveObservation.store({});
    tick=1000;wallTick=foregroundBirth+8120000;
    const auto before=wallReads;
    const auto resolve=[] {
        ++g_desktopMouseFocusEpoch;
        (void)mouseModeObserveForeground();
        need(g_mouseFocusReads.read!=nullptr,"foreground event queues its existing identity read");
        g_mouseFocusReads.finishRead()();
        return mouseModeObserveForeground();
    };
    const auto initial=resolve();
    need(initial.identityKnown&&initial.desktopColdStartAt==5188&&wallReads==before+1&&
        !decide(Mode::Auto,initial).on,"Win5 holds the new app before a game verdict arrives");
    tick=2000;wallTick+=10000000;
    foreground=&windowB;
    const auto moved=resolve();
    need(moved.desktopColdStartAt==initial.desktopColdStartAt&&wallReads==before+1,
        "switching windows within the same process reuses its original deadline");
    tick=initial.desktopColdStartAt;
    const auto expired=mouseModeObserveForeground();
    need(!expired.desktopColdStartAt&&decide(Mode::Auto,expired).on&&wallReads==before+1&&!g_mouseFocusReads.read,
        "ordinary app resumes on the existing policy wake without another process or wall-clock read");
    // ROG 8704, 20:45:06.181: the Unity foreground preceded game qualification by 6073 ms.
    isolationSupported=false;
    foreground=&windowA;foregroundPid=13448;foregroundBirth=134422443038901761ull;
    foregroundExplorer=false;foregroundImage="D:\\GAME\\LittleKittyBigCity\\Little Kitty, Big City.exe";
    foregroundClassName="UnityWndClass";
    tick=10000;wallTick=foregroundBirth+22920000;
    const auto unity=resolve();
    need(unity.identityKnown&&!unity.exclusiveDesktop&&!unity.game&&unity.desktopColdStartAt==17708&&
         !decide(Mode::Auto,unity).on&&decide(Mode::On,unity).on,"new Unity player waits for existing game owner on shared desktop");
    const auto seenWall=wallReads,seenReads=reads;
    tick+=6073;wallTick+=60730000;
    const auto waiting=mouseModeObserveForeground();
    need(!decide(Mode::Auto,waiting).on&&!g_mouseFocusReads.read&&seenReads==reads&&seenWall==wallReads,
         "Unity startup guard spans the observed delay without rereading identity");
    auto allowed=waiting;allowed.customRulesKnown=true;allowed.customRule=1;
    need(decide(Mode::Auto,allowed).on,"explicit mouse allow for non-game Unity utility");
    foreground=&windowB;
    need(resolve().desktopColdStartAt==unity.desktopColdStartAt&&seenWall==wallReads,
         "same process window switch does not restart Unity hold");
    g_gameValveObservation.store(std::make_shared<const GameObservation>(GameObservation{
        {13448,134422443038901761ull,L"D:\\GAME\\LittleKittyBigCity\\Little Kitty, Big City.exe"},
        9,100,NativeGameDiscoveryState::Complete,1,::g_gameRulesEpoch.load()}));
    const auto confirmed=mouseModeObserveForeground();
    need(confirmed.game&&!decide(Mode::Auto,confirmed).on&&seenWall==wallReads,
         "exact game target takes over from provisional Unity hold");
    tick=17708;wallTick=foregroundBirth+100000000;
    const auto stillGame=mouseModeObserveForeground();
    need(!stillGame.desktopColdStartAt&&stillGame.game&&!decide(Mode::Auto,stillGame).on,
         "expiry cannot enable mouse in the qualified game");
    g_gameValveObservation.store({});
    const auto released=mouseModeObserveForeground();
    need(!released.desktopColdStartAt&&decide(Mode::Auto,released).on&&!g_mouseFocusReads.read&&seenWall==wallReads,
         "unconfirmed Unity utility resumes at process deadline");
    // Older player still focused after wake while the valve is between scans.
    ++g_desktopMouseBoundary;
    g_gameValveObservation.store(std::make_shared<const GameObservation>());
    const auto resume=resolve();
    need(resume.desktopColdStartAt==tick+ForegroundTransientGraceMs&&!decide(Mode::Auto,resume).on,
         "Unity wake holds once for the unfinished game observation");
    tick+=8;
    need(!decide(Mode::Auto,mouseModeObserveForeground()).on&&!g_mouseFocusReads.read,
         "pending eight millisecond wake interval cannot reopen the provider");
    tick=resume.desktopColdStartAt;
    need(decide(Mode::Auto,mouseModeObserveForeground()).on&&!g_mouseFocusReads.read,
         "pending discovery cannot renew the grace indefinitely");
    g_gameValveObservation.store({});
    const auto afterResumeWall=wallReads;
    foregroundClassName="OtherUnityWndClass";foregroundBirth+=99000000;
    const auto ordinary=resolve();
    need(!ordinary.desktopColdStartAt&&decide(Mode::Auto,ordinary).on&&afterResumeWall==wallReads,
         "unrelated shared desktop app remains available with no added wall clock read");
    foregroundClassName="UnityWndClass";foregroundBirth+=500000;
    need(!decide(Mode::Auto,resolve()).on,"new process birth gets independent protection");
    foregroundClassName="Shell_TrayWnd";foregroundExplorer=true;
    foreground=&windowA;foregroundPid=12;foregroundBirth=100;foregroundImage="C:\\Windows\\explorer.exe";
    const auto back=resolve();
    need(back.explorer&&!back.desktopColdStartAt&&decide(Mode::Auto,back).on,
         "switching away from starting Unity process immediately releases the desktop");
    foregroundClassName.clear();isolationSupported=true;
    wallTick=savedWall;
}

static void testWin5GameSwitcher(){
    const auto game=std::make_shared<const GameObservation>(GameObservation{
        {1520,134420431377452920ull,L"D:\\Steam\\prospi-Win64-Shipping.exe"},9,100,NativeGameDiscoveryState::Complete,1,::g_gameRulesEpoch.load()});
    g_mousePolicy={Mode::Auto};readable=true;simulatedLeaseState=1;
    foregroundPid=7956;foregroundBirth=134420430087216021ull;
    foregroundImage="C:\\Windows\\explorer.exe";foregroundExplorer=true;foreground=&windowA;
    g_desktopMouseBackendSelected=true;g_gameValveObservation.store(game);
    const auto enter=[&](const char* cls,std::optional<bool> active,Mode mode=Mode::Auto){
        foregroundClassName=cls;fseActive=active;g_mousePolicy.selected=mode;
        ++g_desktopMouseFocusEpoch;++g_desktopMouseFseScope;tick+=1500;
        const auto pending=mouseModeObserveForeground();
        need(pending.foregroundPending&&g_mouseFocusReads.read,"switcher waits for the current foreground identity");
        g_mouseFocusReads.finishRead()();
        return mouseModeObserveForeground();
    };
    const char* xaml="XamlExplorerHostIslandWindow";
    using Request=NativeDesktopMouseRequest;
    const auto failed=[]{
        auto r=std::make_shared<Request>();r->mode=1;r->power=2;r->route=L"old-external";
        r->visibilityStarted=true;r->input=-1;r->reconnect=Request::kSourceDisconnected;
        return r;
    };
    const auto edge=g_msiNativeForegroundEdge.load();
    const auto visibility=g_nativeDesktopMouseVisibilityEpoch.load();
    need(!(visibility&1),"fixture starts without pending visibility work");
    simulatedLeaseState=-1;
    auto old=failed();
    g_nativeDesktopMouseRequest=old;
    old->reconnect|=Request::kLeaseReturned;
    need(!decide(Mode::Auto,enter(xaml,false)).on&&g_nativeDesktopMouseRequest.load()==old,
        "without FSE a different pad cannot claim an old disconnect retry");
    old->reconnect=Request::kSourceDisconnected;
    need(!decide(Mode::Auto,enter(xaml,true)).on&&g_nativeDesktopMouseRequest.load()==old,
        "FSE entry preserves a disconnect still awaiting physical return");
    need(!decide(Mode::Auto,enter(xaml,false)).on&&g_nativeDesktopMouseRequest.load()==old,
        "FSE exit cannot skip a pending physical return");
    g_nativeDesktopMouseVisibilityEpoch=visibility+1;
    old->reconnect|=Request::kLeaseReturned;
    need(!decide(Mode::Auto,mouseModeObserveForeground()).on&&g_nativeDesktopMouseRequest.load()==old,
        "visibility debt fences a late physical return");
    g_nativeDesktopMouseVisibilityEpoch=visibility+2;
    const auto recovered=mouseModeObserveForeground();
    need(!g_nativeDesktopMouseRequest.load()&&g_msiNativeForegroundEdge==edge+1&&
         decide(Mode::Auto,recovered).on&&recovered.exclusiveSource,
        "after full return, FSE exit lets the current pad make a fresh desktop request");
    g_nativeDesktopMouseVisibilityEpoch=visibility;
    old=failed();g_nativeDesktopMouseRequest=old;
    (void)enter(xaml,true);
    auto replacement=failed();replacement->reconnect|=Request::kLeaseReturned;
    g_nativeDesktopMouseRequest=replacement;
    need(!decide(Mode::Auto,enter(xaml,false)).on&&g_nativeDesktopMouseRequest.load()==replacement,
        "a different failed request never inherits the prior FSE session");
    for(unsigned guard=0;guard<5;++guard){
        auto protectedRequest=failed();
        protectedRequest->reconnect|=Request::kLeaseReturned;
        if(guard==0)protectedRequest->mode=2;
        if(guard==1)protectedRequest->reconnect=Request::kLeaseReturned;
        if(guard==2)protectedRequest->input=Request::kOutputClaimed;
        if(guard==3)protectedRequest->reader=L"JoyXoff.exe";
        if(guard==4)protectedRequest->input=ExclusiveInputStopping;
        g_nativeDesktopMouseRequest=protectedRequest;
        need(!decide(Mode::Auto,enter(xaml,true)).on&&g_nativeDesktopMouseRequest.load()==protectedRequest&&
             g_msiNativeForegroundEdge==edge+1,"FSE preserves other owners and incomplete failures");
    }
    auto terminal=failed();terminal->reconnect|=Request::kLeaseReturned;
    g_nativeDesktopMouseRequest=terminal;
    const auto blocked=enter(xaml,true);
    need(!decide(Mode::Auto,blocked).on&&!g_nativeDesktopMouseRequest.load()&&g_desktopMouseFseParked&&
         !blocked.exclusiveSource&&g_msiNativeForegroundEdge==edge+2,
         "a return completed inside FSE parks the sampler without selecting another pad");
    // A priority grant may arrive after a failed builtin request was returned.
    // It must start a new transaction, never take over the old retry.
    using Loan=ymcc::externalpad::DesktopMouseLoan;
    const auto evidence=[](){return g_desktopPriorityEvidence.load()+g_desktopPriorityBinding.load();};
    (void)enter(xaml,false); // settle the desktop before the grant, no new focus event
    g_externalPriorityPolicyEnabled=true;
    g_externalPriorityVirtualSuspended=true;
    for(int i=0;i<10;++i){
        auto prior=failed();prior->route=L"builtin";prior->reconnect=Request::kLeaseReturned;
        auto grant=std::make_shared<Loan>("external","usb-port",L"selected",prior->power,prior->suspend);
        if(i==0)prior->reconnect=0;
        if(i==1)grant->revoked=true;
        if(i==2)++grant->power;
        if(i==3)++grant->suspend;
        if(i==4)grant->route=L"other";
        if(i==5)prior->externalLoan=grant;
        if(i==6)prior->mode=2;
        if(i==7)g_nativeDesktopMouseVisibilityEpoch=visibility+3;
        if(i==8)prior->input=Request::kOutputClaimed;
        g_nativeDesktopMouseRequest=prior;
        if(i==9){
            g_externalPriorityDesktopMouseLoan={};
            (void)mouseModeObserveForeground();
            need(prior->priorityMiss==evidence() && g_nativeDesktopMouseRequest.load()==prior,
                "missing grant parks only the failed request");
            const auto parked=prior->priorityMiss.load();
            g_externalPriorityDesktopMouseLoan=grant;
            ::externalPriorityNativeMouseReoffer();
            need(parked!=evidence(),"grant publication invalidates the old negative result");
        }else g_externalPriorityDesktopMouseLoan=grant;
        const auto next=mouseModeObserveForeground();
        if(i==4)need(prior->priorityMiss==evidence(),
            "confirmed wrong route parks until a new binding or grant");
        if(i==9){
            need(!g_nativeDesktopMouseRequest.load()&&g_msiNativeForegroundEdge==edge+3&&
                 decide(Mode::Auto,next).on&&next.exclusiveSource,
                 "verified priority grant retires only the returned builtin retry");
        }else need(g_nativeDesktopMouseRequest.load()==prior&&g_msiNativeForegroundEdge==edge+2,
            "no priority handoff for incomplete return, stale grant, other route or protected owner");
        g_nativeDesktopMouseVisibilityEpoch=visibility+2;
    }
    g_externalPriorityDesktopMouseLoan={};g_externalPriorityPolicyEnabled=false;
    g_externalPriorityVirtualSuspended=false;
    simulatedLeaseState=1;
    const auto shell=enter(xaml,true);
    need(g_desktopMouseFseParked&&shell.explorer&&shell.xboxFseActive&&!shell.gameTargetPid&&!shell.game&&!decide(Mode::Auto,shell).on&&
         hasConfirmedFocusRelease(Mode::Auto,shell),"FSE swipe while playing must not claim the controller as a desktop mouse");
    const auto before=fseReads;
    const auto policyBefore=ymcc::bootmode::policyReads;
    for(unsigned i=0;i<5;++i){
        foreground=(i%2)?&windowA:&windowB;++g_desktopMouseFocusEpoch;tick+=80;
        (void)mouseModeObserveForeground();g_mouseFocusReads.finishRead()();
        const auto next=mouseModeObserveForeground();
        need(!decide(Mode::Auto,next).on&&sameConfirmedFocusRelease(Mode::Auto,shell,next),
            "FSE switching windows keep the same release route");
    }
    need(fseReads<=before+1&&ymcc::bootmode::policyReads==policyBefore,"XAML window churn shares existing FSE probe cadence");
    need(!decide(Mode::Auto,enter("GamingFallbackWindow",true)).on,"FSE fallback also keeps the game controller");
    need(decide(Mode::Auto,enter(xaml,false)).on,"desktop XAML retains the normal policy after exiting FSE");
    need(decide(Mode::Auto,enter(xaml,std::nullopt)).on,"unknown platform alone does not grant a switcher verdict");
    need(!decide(Mode::Auto,enter("CabinetWClass",true)).on,"FSE includes File Explorer");
    need(decide(Mode::Auto,enter("CabinetWClass",false)).on,"desktop File Explorer remains usable with a background game");
    need(!decide(Mode::Auto,enter("Progman",true)).on,"FSE covers desktop surfaces too");
    need(decide(Mode::On,enter(xaml,true,Mode::On)).on,"explicit mouse On is retained");
    foregroundExplorer=false;foregroundImage="D:\\Other\\explorer.exe";
    need(!decide(Mode::Auto,enter(xaml,true)).on,"FSE is independent of Explorer identity");
    foregroundExplorer=true;foregroundImage="C:\\Windows\\explorer.exe";g_gameValveObservation.store({});
    need(!decide(Mode::Auto,enter(xaml,true)).on,"FSE home without a game cannot start Auto");
    g_gameValveObservation.store(game);
    need(!decide(Mode::Auto,mouseModeObserveForeground()).on,"late game proof preserves the FSE verdict");
    g_gameValveObservation.store({});
    need(!decide(Mode::Auto,mouseModeObserveForeground()).on,"removing the game cannot restore Auto in FSE");
    auto ordinary=mouseModeObserveForeground();
    ordinary.exclusiveDesktop=false;ordinary.customRulesKnown=true;ordinary.customRule=1;
    need(!decide(Mode::Auto,ordinary).on&&!decide(Mode::Off,ordinary).on,"FSE overrides whitelists without exclusive input");
    fseActive=false;tick+=5000;
    need(decide(Mode::Auto,mouseModeObserveForeground()).on&&!g_desktopMouseFseParked,"same HWND exit restores normal Auto");
    if(g_mouseFocusReads.read)g_mouseFocusReads.finishRead()();
    fseActive=true;
    need(ymccBackgroundUi::queryFseActive(true)&&!ymccBackgroundUi::freshInactiveFse(tick)&&
         !decide(Mode::Auto,mouseModeObserveForeground()).on,"admission supersedes a recent desktop reading");
    fseActive=false;tick+=1000;
    need(decide(Mode::Auto,mouseModeObserveForeground()).on,"desktop returns after cache expiry");
    fseActive=true;tick+=1000;
    need(!decide(Mode::Auto,mouseModeObserveForeground()).on,"same HWND reentry stops Auto");
    if(g_mouseFocusReads.read)g_mouseFocusReads.finishRead()();
    g_gameValveObservation.store(game);
    g_desktopMouseBackendSelected=false;
    need(!decide(Mode::Auto,enter(xaml,true)).on,"FSE also stops JoyXoff");
    need(decide(Mode::Auto,enter(xaml,false)).on,"JoyXoff follows normal rules after FSE exit");
    fseActive=std::nullopt;tick+=1500;
    const auto missing=ymcc::bootmode::policyReads;
    for(unsigned second=0;second<60;++second){
        need(!ymccBackgroundUi::queryFseActive(false,true),"missing platform keeps desktop rules");
        tick+=1000;
    }
    need(ymcc::bootmode::policyReads==missing+2,"absent API retries twice per idle minute");
    fseActive=true;tick-=500;
    need(ymccBackgroundUi::fseActive()&&ymcc::bootmode::policyReads==missing+3,
         "UI refresh is independent of mouse-only backoff");
    fseActive=std::nullopt;tick+=1500;
    need(!ymccBackgroundUi::queryFseActive(false,true),"missing API may recover");
    fseActive=true;++tick;
    need(ymccBackgroundUi::queryFseActive(true)&&ymccBackgroundUi::queryFseActive(false,true),
         "admission bypasses idle backoff and shares the fresh denial");
    fseActive=false;tick+=1500;
    need(!ymccBackgroundUi::fseActive(),"desktop returns after the shared cache expires");
    {
        const auto previousMode=g_mousePolicyMode.exchange(1);
        const auto previousBackend=g_desktopMouseBackendSelected.exchange(true);
        const auto initialBoundary=g_desktopMouseBoundary.load();
        const auto initialWakes=g_mousePolicy.wakes;
        ymccBackgroundUi::mouseFseChanged.store(desktopMouseFseChanged);
        fseActive=true;tick+=1000;
        need(ymccBackgroundUi::fseActive()&&g_desktopMouseBoundary==initialBoundary+1&&
             g_mousePolicy.wakes==initialWakes+1,"UI FSE entry revokes automatic input before the next pump");
        const auto priorReads=ymcc::bootmode::policyReads;
        for(int i=0;i<250;++i)(void)ymccBackgroundUi::queryFseActive(false,true);
        need(ymcc::bootmode::policyReads==priorReads&&g_mousePolicy.wakes==initialWakes+1,
             "cached reads cannot wake the worker or refresh FSE");
        need(ymccBackgroundUi::queryFseActive(true)&&g_mousePolicy.wakes==initialWakes+1&&
             g_desktopMouseBoundary==initialBoundary+1,"repeated active admissions cannot revoke twice");
        fseActive=false;
        need(!ymccBackgroundUi::queryFseActive(true)&&g_mousePolicy.wakes==initialWakes+2&&
             g_desktopMouseBoundary==initialBoundary+1,"exit only asks for a new decision");
        for(int mode:{0,2}){
            g_mousePolicyMode=mode;
            fseActive=true;(void)ymccBackgroundUi::queryFseActive(true);
            fseActive=false;(void)ymccBackgroundUi::queryFseActive(true);
            need(g_mousePolicy.wakes==initialWakes+2&&g_desktopMouseBoundary==initialBoundary+1,
                 "manual modes do not receive automatic FSE invalidations");
        }
        g_mousePolicyMode=1;g_desktopMouseBackendSelected=false;
        fseActive=true;(void)ymccBackgroundUi::queryFseActive(true);
        fseActive=false;(void)ymccBackgroundUi::queryFseActive(true);
        need(g_mousePolicy.wakes==initialWakes+4&&g_desktopMouseBoundary==initialBoundary+1,
             "JoyXoff receives both edges without changing YMCC lease");
        ymccBackgroundUi::mouseFseChanged.store(nullptr);
        g_mousePolicyMode=previousMode;g_desktopMouseBackendSelected=previousBackend;
    }
    g_desktopMouseBackendSelected=true;foregroundClassName.clear();g_gameValveObservation.store({});
    fseActive=false;++g_desktopMouseFseScope;++g_desktopMouseFocusEpoch;
    g_desktopMouseFocusIdentity.store({});g_mousePolicy={};
}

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
        for(auto mode:{Mode::Auto,Mode::On}){
            g_mousePolicy.selected=mode;
            for(auto image:{"C:/Program Files/ASUS/Armoury Crate SE Service/GamepadCustomizePlugin/ExternalControllerHelper.exe",
                            "C:/ROG/CommandCenter.exe","C:/ROG/ArmouryCrateSE.exe","C:/MSI/MSI Center M.EXE",
                            "C:/AYA/AYASpace.exe","C:/GPD/GPD WinControls.exe","C:/OneX/OneXConsole.exe"}){
                simulatedLeaseState=2;
                focus(&windowA,31,600,false,image);
                const auto frontend=completeIdentity();
                need(frontend.identityKnown&&frontend.gameLibrary&&!frontend.game&&!decide(mode,frontend).on&&
                    hasConfirmedFocusRelease(mode,frontend),"a confirmed OEM foreground releases either active mouse provider");
                const auto before=reads;
                for(int i=0;i<10;++i)need(!decide(mode,mouseModeObserveForeground()).on,"cached OEM focus remains blocked");
                need(reads==before&&!g_mouseFocusReads.read,"stable OEM focus does not request another process read");
                simulatedLeaseState=1;
                focus(&windowB,12,100,true,"C:\\Windows\\explorer.exe");
                const auto returnedDesktop=completeIdentity();
                need(returnedDesktop.explorer&&decide(mode,returnedDesktop).on,"leaving OEM focus restores desktop mouse");
            }
        }
        g_mousePolicy.selected=Mode::Auto;
    }
}

static void testGameQualificationAfterRuleChange(){
    const auto originalRules=::g_gameRulesEpoch.load();
    const auto revision=originalRules+1;
    for(const bool builtIn:{false,true}){
        g_desktopMouseBackendSelected=builtIn;g_mousePolicy.selected=Mode::Auto;
        g_desktopMouseFocusIdentity.store({});simulatedLeaseState=2;readable=true;
        foreground=&windowB;foregroundPid=19;foregroundBirth=500;
        foregroundExplorer=false;foregroundImage="C:\\Games\\title.exe";
        ++g_desktopMouseFocusEpoch;
        ::g_gameRulesEpoch.store(revision);
        GameObservation game{{19,500,L"C:\\Games\\title.exe"},9,100,NativeGameDiscoveryState::Complete};
        const auto publish=[&]{g_gameValveObservation.store(std::make_shared<const GameObservation>(game));};
        game.rulesEpoch=originalRules;publish();
        need(mouseModeObserveForeground().foregroundPending&&g_mouseFocusReads.read,
            "after a rule change both backends still read foreground identity asynchronously");
        g_mouseFocusReads.finishRead()();
        const auto old=mouseModeObserveForeground();
        need(old.identityKnown&&!old.game&&!old.gameTargetPid&&decide(Mode::Auto,old).on,
            "a previously qualified game from old rules cannot stop Auto");
        game.rulesEpoch=revision;game.qualificationObservedAt=0;publish();
        const auto unqualified=mouseModeObserveForeground();
        need(!unqualified.game&&!unqualified.gameTargetPid&&decide(Mode::Auto,unqualified).on,
            "a snapshot with revoked qualification cannot stop either backend");
        game.qualificationObservedAt=101;game.discoveryState=NativeGameDiscoveryState::Pending;publish();
        const auto pending=mouseModeObserveForeground();
        need(!pending.game&&!pending.gameTargetPid&&decide(Mode::Auto,pending).on,
            "a pending observation is not a game stop even when its process identity matches");
        game.discoveryState=NativeGameDiscoveryState::Complete;publish();
        const auto verified=mouseModeObserveForeground();
        need(verified.game&&hasConfirmedFocusRelease(Mode::Auto,verified)&&!decide(Mode::Auto,verified).on&&
            !g_mouseFocusReads.read,"current game qualification yields without another window event or identity read");
    }
    ::g_gameRulesEpoch.store(originalRules);
    g_gameValveObservation.store({});
}

static void testGameQualificationChangesDuringClassification(){
    for(const bool builtIn:{false,true}){
        g_desktopMouseBackendSelected=builtIn;g_mousePolicy.selected=Mode::Auto;
        g_desktopMouseFocusIdentity.store({});simulatedLeaseState=2;readable=true;
        foreground=&windowB;foregroundPid=19;foregroundBirth=500;
        foregroundExplorer=false;foregroundImage="C:\\Games\\title.exe";
        ++g_desktopMouseFocusEpoch;
        GameObservation game{{19,500,L"C:\\Games\\title.exe"},9,100,NativeGameDiscoveryState::Complete};
        game.rulesEpoch=::g_gameRulesEpoch.load();
        const auto publish=[](const GameObservation& value){
            g_gameValveObservation.store(std::make_shared<const GameObservation>(value));
        };
        publish(game);
        need(mouseModeObserveForeground().foregroundPending&&g_mouseFocusReads.read,
            "foreground game identity is acquired asynchronously before the race");
        g_mouseFocusReads.finishRead()();
        const auto replaceDuringClassification=[&](const GameObservation& replacement){
            publish(game);
            // With identity cached, the second HWND read is the final window check.
            foregroundReadsUntilHook=2;
            foregroundReadHook=[&]{publish(replacement);};
            const auto c=mouseModeObserveForeground();
            need(!foregroundReadHook&&!g_mouseFocusReads.read,"replacement crossed the final check without more identity IO");
            return c;
        };
        auto replacement=game;
        ++replacement.generation;++replacement.qualificationObservedAt;
        const auto heartbeat=replaceDuringClassification(replacement);
        need(hasConfirmedFocusRelease(Mode::Auto,heartbeat),"a qualification heartbeat cannot revoke a focused game");
        replacement.qualificationObservedAt=0;
        const auto revoked=replaceDuringClassification(replacement);
        need(revoked.foregroundPending&&!hasConfirmedFocusRelease(Mode::Auto,revoked),
            "qualification revoked during classification cannot stop the active Auto provider");
        const auto afterRevocation=mouseModeObserveForeground();
        need(decide(Mode::Auto,afterRevocation).on,"both Auto providers allow the foreground once revocation is observed");
        replacement.qualificationObservedAt=102;++replacement.game.processCreated;
        const auto reselected=replaceDuringClassification(replacement);
        need(reselected.foregroundPending&&!hasConfirmedFocusRelease(Mode::Auto,reselected),
            "the old game verdict cannot survive a reselected process under the same rules");
        const auto afterReselection=mouseModeObserveForeground();
        need(decide(Mode::Auto,afterReselection).on,"reselection does not classify the previous foreground as a game");
    }
    g_gameValveObservation.store({});
}

static void test(){
    testStartMenuPointerPolicy();
    testBlacklistObservationDoesNotDisarm();
    const auto reset=[] {
        g_desktopMouseFocusEpoch=1;g_desktopMouseBoundary=1;g_desktopMouseFocusIdentity.store({});
        g_gameValveObservation.store({});g_mousePolicy={};g_desktopMouseBackendSelected=true;
        foreground=&windowA;foregroundPid=12;tick=100;reads=0;readable=false;
    };
    const auto observe=[] {
        std::shared_ptr<const ForegroundImageIdentity> image;
        SharedPowerV1 power{};captureSharedPowerLifecycle(power);
        return desktopMouseObserveIdentity(g_desktopMouseFocusEpoch,g_desktopMouseBoundary,
            g_desktopMouseBackendSelected,g_mousePolicy.current(),image,power,g_desktopMouseSafety);
    };
    reset();readable=true;++g_desktopMouseFseScope;++g_desktopMouseSafety;
    fseReads=fseReoffers=fseExitReceipts=0;fseActive=false;
    const auto fseFocus=[&](ULONGLONG advance){
        tick+=advance;++g_desktopMouseFocusEpoch;
        need(observe().foregroundPending&&g_mouseFocusReads.read,"changed foreground uses the existing identity queue");
        g_mouseFocusReads.finishRead()();
    };
    fseFocus(0);
    for(unsigned i=0;i<25;++i)fseFocus(10);
    need(fseReads==1&&!fseExitReceipts,"ordinary foreground churn coalesces full-screen queries without faking exits");
    fseActive=true;fseFocus(750);
    fseActive=false;fseFocus(1);
    const auto exit=g_desktopMouseFocusIdentity.load()->fse.exitFocus;
    need(fseReads==3&&fseReoffers==1&&fseExitReceipts==1&&exit==g_desktopMouseFocusEpoch,
        "a verified exit observes and reoffers immediately inside the quiet window");
    fseFocus(1);
    for(unsigned i=0;i<24;++i)fseFocus(10);
    const auto exitDeferred=g_desktopMouseFocusIdentity.load();
    need(fseReads==3&&exitDeferred->fseRevisitAt==tick+759&&
        !exitDeferred->fse.sampled(g_desktopMouseFocusEpoch,2,0,g_desktopMouseSafety),
        "live unspent exit coalesces 25 new foreground epochs without borrowing proof for the latest focus");
    const auto oldReads=reads;
    tick=exitDeferred->fseRevisitAt-1;
    need(observe().identityKnown&&!g_mouseFocusReads.read,"cached identity remains available before the FSE revisit");
    ++tick;
    need(observe().identityKnown&&g_mouseFocusReads.read,"existing policy wake revisits the last foreground with no new event");
    g_mouseFocusReads.finishRead()();
    const auto exitConfirmed=g_desktopMouseFocusIdentity.load();
    need(fseReads==4&&reads==oldReads&&fseReoffers==1&&!exitConfirmed->fseRevisitAt&&
        exitConfirmed->fse.sampled(g_desktopMouseFocusEpoch,2,0,g_desktopMouseSafety)&&exitConfirmed->fse.exitFocus==exit,
        "revisit reads only FSE, restores current-focus proof and neither duplicates nor extends the exit");
    need(observe().identityKnown&&!g_mouseFocusReads.read,"quiet wakes cannot re-arm a completed revisit");
    fseFocus(1);
    const auto spentDue=g_desktopMouseFocusIdentity.load()->fseRevisitAt;
    g_desktopMouseFseRetrySpent=exit;tick=spentDue;
    need(observe().identityKnown&&!g_mouseFocusReads.read&&fseReads==4&&fseReoffers==1,
        "spending the exit before the next policy wake cancels its deferred check");
    ++g_desktopMouseFseScope;++g_desktopMouseSafety;fseFocus(1);
    need(fseReads==5&&!g_desktopMouseFocusIdentity.load()->fse.exitFocus,"a new scope does not inherit exit evidence");
    g_desktopMouseFseRetrySpent=0;
    reset();readable=true;++g_desktopMouseFseScope;++g_desktopMouseSafety;
    fseReads=fseReoffers=fseExitReceipts=0;fseActive=true;
    fseFocus(0);fseFocus(1);
    for(unsigned i=0;i<25;++i)fseFocus(10);
    const auto activeDeferred=g_desktopMouseFocusIdentity.load();
    need(fseReads==2&&activeDeferred->fseRevisitAt==1101&&fseReoffers==0,
        "a still-active fast edge spends the fast budget and coalesces subsequent foreground churn");
    fseActive=false;tick=activeDeferred->fseRevisitAt;
    g_desktopMouseFeeding=true;
    const auto priorCursorRecovery=g_desktopMouseDisplayRelight.load();
    need(observe().identityKnown&&g_mouseFocusReads.read,"deferred latest active edge does not require another foreground event");
    g_mouseFocusReads.finishRead()();
    need(fseReads==3&&fseExitReceipts==1&&fseReoffers==1,"the lone deferred exit is observed and reoffered once");
    need(g_desktopMouseDisplayRelight==priorCursorRecovery+1,
        "a deferred Xbox exit must rearm an exhausted cursor wake on the existing feed");
    g_desktopMouseFeeding=false;
    fseFocus(1);
    const auto cancelDeferred=g_desktopMouseFocusIdentity.load();
    tick=cancelDeferred->fseRevisitAt;
    need(observe().identityKnown&&g_mouseFocusReads.read,"an unspent exit can queue a revisit on the current focus");
    ++g_desktopMouseFseScope;++g_desktopMouseSafety;
    g_mouseFocusReads.finishRead()();
    need(fseReads==3&&fseExitReceipts==1&&g_desktopMouseFocusIdentity.load()==cancelDeferred&&
        observe().identityKnown&&!g_mouseFocusReads.read,"a queued revisit cannot read or republish a crossed safety scope");
    need(g_desktopMouseDisplayRelight==priorCursorRecovery+1,"an obsolete revisit cannot renew cursor wake attempts");
    reset();readable=true;++g_desktopMouseFseScope;++g_desktopMouseSafety;
    fseReads=fseReoffers=fseExitReceipts=0;fseActive=true;
    fseFocus(0);
    const auto beforeInterrupted=g_desktopMouseFocusIdentity.load();
    fseActive=false;interruptFseRead=true;
    fseFocus(1);
    need(fseReads==2&&fseExitReceipts==0&&g_desktopMouseFocusIdentity.load()==beforeInterrupted,
        "a fast read invalidated during the OS call cannot publish an exit");
    fseFocus(1);
    need(fseReads==2&&g_desktopMouseFocusIdentity.load()->fseRevisitAt==1101,
        "a discarded active-edge read still spends the fast check and coalesces the latest focus");
    tick=1101;
    need(observe().identityKnown&&g_mouseFocusReads.read,"the paced wake can replace the discarded active-edge result");
    g_mouseFocusReads.finishRead()();
    need(fseReads==3&&fseExitReceipts==1&&fseReoffers==1,"the discarded read cannot lose or duplicate the later settled exit");
    need(g_desktopMouseDisplayRelight==priorCursorRecovery+1,"a cold feed retains normal first-move behavior after Xbox exit");
    fseActive=false;++g_desktopMouseFseScope;++g_desktopMouseSafety;
    reset();readable=true;
    observe();g_mouseFocusReads.finishRead()();
    need(!reuseInputPresent&&g_desktopMouseFocusIdentity.load()->imageIdentity,"first queued observation publishes the image fact");
    foreground=&windowB;++g_desktopMouseFocusEpoch;g_mousePolicy.selected=Mode::On;
    observe();g_mouseFocusReads.finishRead()();
    need(reuseInputPresent,"a new window and mode still receive the prior image fact for birth validation");
    ++g_desktopMouseBoundary;
    observe();g_mouseFocusReads.finishRead()();
    need(!reuseInputPresent,"a changed safety boundary does not lend the prior image fact");
    for(const bool desktopOnly:{false,true}){
        reset();g_desktopMouseBackendSelected=desktopOnly;
        const auto originalFocus=g_desktopMouseFocusEpoch.load();
        observe();g_mouseFocusReads.finishRead()();
        tick+=ForegroundIdentityRetryMs;observe();g_mouseFocusReads.finishRead()();
        const auto waiting=observe();
        need(waiting.foregroundPending&&waiting.foregroundRetryAt==100+ForegroundTransientGraceMs&&!g_mouseFocusReads.read&&reads==3,
            "Auto offers a final asynchronous read after transient early failures on the same Explorer window");
        tick=waiting.foregroundRetryAt;readable=true;
        need(observe().foregroundPending&&g_mouseFocusReads.read&&reads==3,
            "recovery does not read synchronously or need a new focus event");
        g_mouseFocusReads.finishRead()();
        const auto resolved=mouseModeObserveForeground();
        need(resolved.explorer&&decide(Mode::Auto,resolved).on&&reads==4&&
            g_desktopMouseFocusEpoch.load()==originalFocus&&!g_mouseFocusReads.read,
            "either Auto backend can resume on the original Explorer window");
    }
    for(Mode mode:{Mode::Auto,Mode::On})for(bool desktopOnly:{false,true})for(bool recovered:{false,true}){
        reset();
        g_desktopMouseBackendSelected=desktopOnly;g_mousePolicy.selected=mode;
        const unsigned initialReads=mode==Mode::Auto?2:1;
        need(observe().foregroundPending&&g_mouseFocusReads.read&&reads==0,"initial identity read is asynchronous");
        g_mouseFocusReads.finishRead()();
        need(reads==initialReads&&g_mousePolicy.wakes==1&&g_mousePolicy.invalidations==0,"first negative observation wakes without rotating the focus fence");
        const auto retry=100+static_cast<ULONGLONG>(ForegroundIdentityRetryMs);
        tick=retry-1;
        const auto waiting=observe();
        need(waiting.foregroundPending&&waiting.foregroundRetryAt==retry&&!g_mouseFocusReads.read,
            "both enabled modes publish the same early deadline without another immediate retry");
        tick=retry;readable=recovered;
        need(observe().foregroundPending&&g_mouseFocusReads.read&&reads==initialReads,"same foreground can request its early delayed retry");
        g_mouseFocusReads.finishRead()();
        const bool finalRetry=mode==Mode::Auto&&!recovered;
        if(finalRetry){
            tick=100+ForegroundTransientGraceMs-1;
            need(observe().foregroundRetryAt==tick+1&&!g_mouseFocusReads.read,"the final read waits without polling");
            ++tick;
            need(observe().foregroundPending&&g_mouseFocusReads.read,"the existing worker deadline admits one final read");
            g_mouseFocusReads.finishRead()();
        }
        tick=5000;
        const auto result=observe();
        need(result.identityKnown==recovered&&result.foregroundPending!=recovered&&!result.foregroundRetryAt&&
            reads==initialReads+1+finalRetry&&!g_mouseFocusReads.read,
            "success or exhaustion stops scheduling reads for the same window");
    }

    for(bool desktopOnly:{false,true})for(bool platform:{false,true}){
        reset();g_mousePolicy.selected=Mode::On;g_desktopMouseBackendSelected=desktopOnly;
        mouseAutoRules.overrides.blacklist={L"blocked.exe"};
        foregroundExplorer=false;
        foregroundImage=platform?"C:\\Steam\\steam.exe":"C:\\Tools\\blocked.exe";
        const auto pending=mouseModeObserveForeground();
        need(pending.foregroundPending&&decide(Mode::On,pending).on,
            "On keeps input available while it identifies a platform or a listed process");
        g_mouseFocusReads.finishRead()();
        const auto waiting=mouseModeObserveForeground();
        need(waiting.foregroundRetryAt==tick+ForegroundIdentityRetryMs&&decide(Mode::On,waiting).on,
            "unavailable process identity does not block On while its retry waits");
        tick=waiting.foregroundRetryAt;readable=true;
        mouseModeObserveForeground();g_mouseFocusReads.finishRead()();
        const auto known=mouseModeObserveForeground();
        const auto decision=decide(Mode::On,known);
        need(known.identityKnown&&reads==2&&decision.on==(!platform&&!desktopOnly)&&
            (platform?std::string_view(decision.reason)=="game_library_foreground":
                !desktopOnly||std::string_view(decision.reason)=="mouse_blacklist_foreground"),
            "recovered On identity honors the platform boundary and the built-in mouse blacklist");
    }
    mouseAutoRules.overrides.blacklist.clear();
    foregroundExplorer=true;foregroundImage="C:\\Windows\\explorer.exe";

    for(bool desktopOnly:{false,true})for(bool recovered:{false,true})for(bool obsolete:{false,true}){
        if(obsolete&&!recovered)continue;
        reset();g_desktopMouseBackendSelected=desktopOnly;observe();g_mouseFocusReads.finishRead()();
        tick+=ForegroundIdentityRetryMs;observe();g_mouseFocusReads.finishRead()();
        tick=100+ForegroundTransientGraceMs;observe();g_mouseFocusReads.finishRead()();
        tick=5000;
        need(observe().foregroundPending&&!g_mouseFocusReads.read&&reads==4,"same focus exhausts its scheduled identity reads");
        GameObservation game{{13,500,L"C:\\Games\\title.exe"},7,tick,NativeGameDiscoveryState::Complete};
        const auto publish=[&]{g_gameValveObservation.store(std::make_shared<const GameObservation>(game));};
        publish();observe();
        need(!g_mouseFocusReads.read,"a newly selected background game cannot requeue the foreground identity read");
        game.game.pid=foregroundPid;game.discoveryState=NativeGameDiscoveryState::Pending;publish();observe();
        need(!g_mouseFocusReads.read,"an incomplete selection cannot requeue the foreground identity read");
        game.discoveryState=NativeGameDiscoveryState::Complete;publish();readable=recovered;
        const auto pending=observe();
        need(pending.foregroundPending&&!pending.identityKnown&&!pending.game&&g_mouseFocusReads.read&&reads==4,
            "a newly qualified game with the same foreground PID requeues one asynchronous read without a game verdict");
        if(obsolete){
            const auto prior=g_desktopMouseFocusIdentity.load();
            const auto wakes=g_mousePolicy.wakes;
            foreground=&windowB;foregroundPid=13;++g_desktopMouseFocusEpoch;
            need(observe().foregroundPending&&g_mouseFocusReads.read,"replacement focus does not wait synchronously for the game hint read");
            g_mouseFocusReads.finishRead()();
            need(reads==4&&g_desktopMouseFocusIdentity.load()==prior&&g_mousePolicy.wakes==wakes+1,
                "obsolete game hint cannot publish a foreground identity and wakes the replacement");
            need(observe().foregroundPending&&g_mouseFocusReads.read,"replacement focus can schedule its own read");
            g_mouseFocusReads.finishRead()();
            const auto replacement=observe();
            need(replacement.identityKnown&&replacement.pid==13&&!replacement.game&&reads==5&&!g_mouseFocusReads.read,
                "replacement identity is not classified as the old game");
            continue;
        }
        g_mouseFocusReads.finishRead()();
        ++game.qualificationObservedAt;publish();tick=8000;
        const auto result=observe();
        need(result.identityKnown==recovered&&result.foregroundPending!=recovered&&!result.game&&
            !result.foregroundRetryAt&&!g_mouseFocusReads.read&&reads==5,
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
    testColdForegroundStartup();
    testBackgroundGameRoundTrip();
    testWin5GameSwitcher();
    testGameQualificationAfterRuleChange();
    testGameQualificationChangesDuringClassification();
    testLateGamePublicationWithoutFocusEvent(false);
    testLateGamePublicationWithoutFocusEvent(true,true);
    testLateGamePublicationWithoutFocusEvent(true);
    testFseRevisitOnExistingWorkerWake(Mode::Auto);
    testFseRevisitOnExistingWorkerWake(Mode::On);
    testFseRevisitOnExistingWorkerWake(Mode::Auto,true);
    testFseRevisitOnExistingWorkerWake(Mode::On,true);
    testFseRevisitOnExistingWorkerWake(Mode::Auto,true,true);
    for(const auto mode:{Mode::Auto,Mode::On})
        for(const auto answer:{-1,0,1})
            for(const bool unknown:{false,true})testFseUnknownFinalSettle(mode,answer,false,unknown);
    testFseUnknownFinalSettle(Mode::Auto,0,false,true,true);
    testFseUnknownFinalSettle(Mode::On,0,false,false,true);
    testFseUnknownFinalSettle(Mode::Auto,0,true);
    testFseUnknownFinalSettle(Mode::On,0,true,false);
    for(const auto mode:{Mode::Auto,Mode::On})
        for(const auto detour:{0,1,2,3})
            for(const bool late:{false,true})
                for(const bool active:{false,true})testFseFinalReservationAfterFocus(mode,detour,late,active);
    for(const auto mode:{Mode::Auto,Mode::On})
        for(const auto detour:{0,1,2,3})
            for(const bool active:{false,true})testFseFinalReservationAfterFocus(mode,detour,true,active,true);
    for(const auto mode:{Mode::Auto,Mode::On}){
        testFseFinalReservationAfterFocus(mode,0,true,false,false,1);
        testFseFinalReservationAfterFocus(mode,0,true,false,false,2);
        testFseFinalReservationAfterFocus(mode,0,true,false,false,1,true);
        testFseFirstObservationOnDesktop(mode,1,false);
        testFseFirstObservationOnDesktop(mode,1,true);
        testFseFirstObservationOnDesktop(mode,0,false);
        testFseFirstObservationOnDesktop(mode,-1,false);
    }
    testFseDesktopIdentityResolvesWithoutFocusChange();
    testFseDesktopSettleSurvivesFocusDetour(false);
    testFseDesktopSettleSurvivesFocusDetour(true);
    testFseLateDesktopIdentity(Mode::Auto,true,false,false);
    testFseLateDesktopIdentity(Mode::On,true,true,false);
    testFseLateDesktopIdentity(Mode::Auto,false,false,false);
    testFseLateDesktopIdentity(Mode::On,false,true,false);
    testFseLateDesktopIdentity(Mode::Auto,false,false,true);
    testFseLateDesktopIdentity(Mode::Auto,true,false,false,true);
    testFseLateDesktopIdentity(Mode::Auto,true,false,false,false,true);
    testFseLateDesktopIdentity(Mode::Auto,true,false,false,false,false,true);
}
}
