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
static ULONGLONG tick=100;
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
struct ForegroundObserver {
    std::shared_ptr<const ForegroundImageIdentity> image;
    Context observe(bool,bool,HWND expectedWindow,DWORD expectedPid,
        const std::shared_ptr<const ForegroundImageIdentity>& previous){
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
static bool nativeDesktopMouseSupported(){return true;}
static bool captureSharedPowerLifecycle(SharedPowerV1& power){power.generation=2;return true;}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& power){return power.generation==2;}
static unsigned fseReads=0,fseReoffers=0,fseExitReceipts=0;
static std::string fseExitProbe;
static std::optional<bool> fseActive=false;
static bool interruptFseRead=false;
}
namespace ymcc::bootmode {
static std::optional<bool> readActive(){
    ++focusIdentityFixture::fseReads;
    if(std::exchange(focusIdentityFixture::interruptFseRead,false))++focusIdentityFixture::g_desktopMouseFocusEpoch;
    return focusIdentityFixture::fseActive;
}
}
namespace focusIdentityFixture {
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
static bool desktopMousePhysicalDeck(){return false;}
static std::uint64_t desktopMouseDeckPower(const SharedPowerV1& power){return power.generation;}
static bool desktopMouseYmccPresentation(){return false;}
static bool desktopMouseYmccForeground(){return false;}
static bool desktopMouseFocusCurrent(const Context& context){return context.window==reinterpret_cast<std::uintptr_t>(foreground);}
static auto nativeDesktopMouseState(){return simulatedLeaseState;}
static std::string inputHostConfiguredPersona(){return "disabled";}
static auto nativeDesktopMouseCandidate(std::uint64_t,const std::wstring* =nullptr,unsigned=0){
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
    ++g_desktopMouseSafety;++g_desktopMouseFocusEpoch;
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
            g_desktopMouseFocusEpoch==lastFocus&&!g_desktopMouseFocusIdentity.load()->fseRevisitAt,
            "only one FSE read is needed, without a new foreground or process read");
        beforeIdle=observations;
        tick+=5000;
    }
    need(until([&]{std::lock_guard hold(stateMx);return observations>=beforeIdle+3;}),
        "observe the completion wake and at least two more existing idle observations");
    runtime.stop();g_mousePolicy.runtime=nullptr;
    need(fseReads==3&&reads==(sameFocus?2u:3u)&&fseReoffers==(stillActive?0u:1u)&&
        !g_mouseFocusReads.read&&g_desktopMouseFocusEpoch==lastFocus,
        "existing idle wakes never repeat a settled FSE query or enqueue additional work");
}

static void testFseLateDesktopIdentity(Mode mode,bool missingEvent,bool unknown,bool stillActive,bool pointerOnly=false,bool direct=false){
    g_mousePolicy={mode,0,0,nullptr};
    g_desktopMouseBackendSelected=true;
    g_desktopMouseFocusIdentity.store({});g_gameValveObservation.store({});
    ++g_desktopMouseSafety;++g_desktopMouseFocusEpoch;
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
    complete();
    for(unsigned i=0;i<4;++i){
        tick+=1000;(void)mouseModeObserveForeground();
        need(!g_mouseFocusReads.read,"later idle wakes never rearm the one-shot FSE recovery");
    }
    need(fseReads==(missingEvent?3u:4u)&&reads==imageReads&&fseReoffers==(stillActive?0u:1u)&&
        fseExitReceipts==fseReoffers&&(stillActive||fseExitProbe=="deferred")&&
        g_desktopMouseFocusEpoch==focus&&!g_desktopMouseFocusIdentity.load()->fseRevisitAt,
        "FSE exit recovers once without another focus event, process read, or mode toggle");
    if(stillActive){
        ++g_desktopMouseFocusEpoch;foreground=foreground==&windowA?&windowB:&windowA;
        complete();
        need(fseReads==5&&reads==imageReads+1&&!g_desktopMouseFocusIdentity.load()->fseRevisitAt&&!fseReoffers,
            "a later desktop focus does not renew the settle allowance while FSE is still active");
    }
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
    reset();readable=true;++g_desktopMouseSafety;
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
    ++g_desktopMouseSafety;fseFocus(1);
    need(fseReads==5&&!g_desktopMouseFocusIdentity.load()->fse.exitFocus,"a new scope does not inherit exit evidence");
    g_desktopMouseFseRetrySpent=0;
    reset();readable=true;++g_desktopMouseSafety;
    fseReads=fseReoffers=fseExitReceipts=0;fseActive=true;
    fseFocus(0);fseFocus(1);
    for(unsigned i=0;i<25;++i)fseFocus(10);
    const auto activeDeferred=g_desktopMouseFocusIdentity.load();
    need(fseReads==2&&activeDeferred->fseRevisitAt==1101&&fseReoffers==0,
        "a still-active fast edge spends the fast budget and coalesces subsequent foreground churn");
    fseActive=false;tick=activeDeferred->fseRevisitAt;
    need(observe().identityKnown&&g_mouseFocusReads.read,"deferred latest active edge does not require another foreground event");
    g_mouseFocusReads.finishRead()();
    need(fseReads==3&&fseExitReceipts==1&&fseReoffers==1,"the lone deferred exit is observed and reoffered once");
    fseFocus(1);
    const auto cancelDeferred=g_desktopMouseFocusIdentity.load();
    tick=cancelDeferred->fseRevisitAt;
    need(observe().identityKnown&&g_mouseFocusReads.read,"an unspent exit can queue a revisit on the current focus");
    ++g_desktopMouseSafety;
    g_mouseFocusReads.finishRead()();
    need(fseReads==3&&fseExitReceipts==1&&g_desktopMouseFocusIdentity.load()==cancelDeferred&&
        observe().identityKnown&&!g_mouseFocusReads.read,"a queued revisit cannot read or republish a crossed safety scope");
    reset();readable=true;++g_desktopMouseSafety;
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
    fseActive=false;++g_desktopMouseSafety;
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
    testBackgroundGameRoundTrip();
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
    testFseLateDesktopIdentity(Mode::Auto,true,false,false);
    testFseLateDesktopIdentity(Mode::On,true,true,false);
    testFseLateDesktopIdentity(Mode::Auto,false,false,false);
    testFseLateDesktopIdentity(Mode::On,false,true,false);
    testFseLateDesktopIdentity(Mode::Auto,false,false,true);
    testFseLateDesktopIdentity(Mode::Auto,true,false,false,true);
    testFseLateDesktopIdentity(Mode::Auto,true,false,false,false,true);
}
}
