// Ports for unrelated startup/input work; the render-ready decision is extracted verbatim.
#include "startup_readiness.h"
static int g_firstShowCmd=SW_SHOWNORMAL;
static std::atomic<unsigned long long> g_webviewGeneration=7;
static unsigned long long g_webviewNavigationGeneration=7,g_webviewCompletedNavigationId=11,g_webviewNavigationId=11;
static unsigned long long g_webviewRenderReadyGeneration=0,g_webviewRenderReadyNavigationId=0;
static bool g_webviewNavigationReady=true,g_webviewRouteReady=true,g_gamepadStatePublished=true,g_webviewNeedsShowNudge=false;
static std::string g_webviewRouteStatus="route-ready";
static std::atomic<ymcc::StartupInputState> g_startupInputState=ymcc::StartupInputState::Ready;
static std::atomic<bool> g_emptyTelemetryHiddenHint=false;
static constexpr UINT WEBVIEW_RENDER_READY_TIMER_ID=31,WEBVIEW_POST_SHOW_NUDGE_TIMER_ID=32;
static unsigned regularReveals=0;
static void traceLog(const char*,...){}
static void gamepadDriverSetupRequestRead(){}
static void gamepadReadState(){}
static void signalUpdateHandshake(){}
static void appendWebViewDiagnostic(const json&){}
static void completeWebViewRecovery(){}
static void recordHealthyWebViewGpuBoot(){}
static bool focusLightMayRefocus(ULONGLONG){return true;}
static bool focusSummonRefocus(bool){return true;}
static struct {bool isolated=true;} g_aiFanMockSession;
static bool poolSubmit(std::function<void()>){throw std::logic_error("unselected browser probe");}
namespace ymcc::rtssguard {
static const char* browserHook(UINT32){return "not-probed";}
static bool loaded(){return false;}
static bool enabled(){return false;}
}
static struct {std::uint64_t ticket=0;std::optional<std::uint64_t> suspend;} g_desktopMouseDeferredSummon;
static void showWindowAnimated(HWND window,int cmd,bool,const std::function<bool()>*,bool*,std::uint64_t,std::optional<std::uint64_t>){++regularReveals;ShowWindow(window,cmd);g_ctrl->put_IsVisible(TRUE);}
static constexpr bool g_webviewRecoveryInProgress=false;
static unsigned long long g_webviewExplicitHideRevision=0;
static bool runtimeWebViewDocumentCurrent(unsigned long long,UINT64){throw std::logic_error("runtime document owned by dedicated fixture");}
struct RuntimeWebViewReveal {unsigned long long generation, navigationId, hideRevision;};
static std::shared_ptr<RuntimeWebViewReveal> g_runtimeWebViewReveal;
static void reconcileRuntimeWebViewReveal(){throw std::logic_error("runtime reveal owned by dedicated fixture");}
static void scheduleWebViewPostShowNudge(UINT interval){SetTimer(g_hwnd,WEBVIEW_POST_SHOW_NUDGE_TIMER_ID,interval,nullptr);}
#include "finalize-consumer.inc"

static void prepareRecovery(bool firstShow,int showCmd=SW_SHOWNORMAL){
    ShowWindow(g_hwnd,SW_RESTORE);ShowWindow(g_hwnd,SW_HIDE);
    g_webviewReady=false;g_deferFirstShow=firstShow;g_firstShowCmd=showCmd;
    g_webviewNeedsShowNudge=false;controller.visible=false;regularReveals=0;
    KillTimer(g_hwnd,WEBVIEW_POST_SHOW_NUDGE_TIMER_ID);
    g_mainWindowWasMaximized=false;refuseRoute=false;ordinaryRoute=false;
    summonForeground=g_hwnd;summonTick=200;shortcutSummonClearRenderWait();
}
static const FocusTargetSnapshot currentTarget(){return {g_hwnd,GetCurrentProcessId(),true};}
static void ready(){finalizeWebViewRenderReady(7,11,"fixture-render-ready");}
static bool ownsVisibleController(){return g_gameOverlay.active()&&g_gameOverlay.inputReady()&&g_gameOverlaySurface&&IsWindowVisible(g_gameOverlaySurface)&&GetParent(child)==g_gameOverlaySurface&&controller.visible;}
static bool occupiesWorkArea(){RECT actual{},wanted{};return g_gameOverlaySurface&&GetWindowRect(g_gameOverlaySurface,&actual)&&ymcc::windowlayout::safeMonitorArea(MonitorFromWindow(g_gameOverlaySurface,MONITOR_DEFAULTTONEAREST),wanted)&&EqualRect(&actual,&wanted);}

static WindowKeyIntent prepareFeedbackRecovery(){
    prepareRecovery(false);
    feedbackTickets.clear();
    sharedPower.flags|=ymcc::sleeppower::kHardwareAllowed;
    auto& sample=g_inputCaptureGamepadSnapshot;
    sample={true,true,10,summonTick,sharedPower,{ymcc::touchhaptic::Backend::XInput,7,8,sharedPower.generation,0,9}};
    const auto key=WindowKeyIntent{windowKeySource(&sample),summonTick,35};
    need(key.current(),"fixture starts with a valid physical haptic intent");
    return key;
}

template<class Test>static void runReadinessCases(Test test){
    test("deferred summon haptic belongs to actual render-ready presentation",[]{
        const auto key=prepareFeedbackRecovery();
        auto& sample=g_inputCaptureGamepadSnapshot;
        need(nativeYmccShortcutSummon(currentTarget(),false,nullptr,key)&&g_pendingShortcutSummon&&feedbackTickets.empty(),"wait does not pulse");
        summonTick+=2300;sample.readCompletedTick=summonTick;ready();ready();
        need(ownsVisibleController()&&feedbackTickets.size()==1,"one haptic on the actual delayed presentation");
        const auto& ticket=feedbackTickets.front();
        need(ticket.issued==summonTick&&ticket.source==key.input.source&&ticket.presentation==g_keyFeedbackPresentationRevision,"fresh time only, no replacement of source or edge");
    });
    for(const char* cause:{"replacement device","stale sample","unstable sample","input discontinuity","strength change","suspend serial"}){
        test(cause,[cause]{
            const auto key=prepareFeedbackRecovery();
            auto& sample=g_inputCaptureGamepadSnapshot;
            need(nativeYmccShortcutSummon(currentTarget(),false,nullptr,key)&&g_pendingShortcutSummon,"input queued");
            summonTick+=2300;
            const std::string_view reason=cause;
            if(reason!="stale sample")sample.readCompletedTick=summonTick;
            if(reason=="replacement device")++sample.feedbackSource.identity;
            if(reason=="unstable sample")sample.readContextStable=false;
            if(reason=="input discontinuity")++sample.readContinuityGeneration;
            if(reason=="strength change")++g_keyFeedbackStrengthRevision;
            if(reason=="suspend serial"){++sharedPower.suspendSerial;sample.sharedPower=sharedPower;}
            ready();
            need(feedbackTickets.empty(),"retired physical scope cannot pulse");
            need(ownsVisibleController()==(reason!="suspend serial"),"only sleep also retires the pending window operation");
        });
    }
    test("expired input at admission cannot borrow a later sample",[]{
        const auto key=prepareFeedbackRecovery();
        auto& sample=g_inputCaptureGamepadSnapshot;
        summonTick+=201;sample.readCompletedTick=summonTick;
        need(!key.current(),"only the original input intent is stale");
        need(nativeYmccShortcutSummon(currentTarget(),false,nullptr,key)&&g_pendingShortcutSummon,"stale haptic does not veto the window");
        ready();
        need(ownsVisibleController()&&feedbackTickets.empty(),"presentation cannot revive an intent already stale at queue time");
    });
    test("failed delayed surface attachment cannot pulse",[]{
        const auto key=prepareFeedbackRecovery();
        need(nativeYmccShortcutSummon(currentTarget(),false,nullptr,key)&&g_pendingShortcutSummon,"valid input queued");
        summonTick+=2300;g_inputCaptureGamepadSnapshot.readCompletedTick=summonTick;
        attachFailures=1;ready();
        need(!ownsVisibleController()&&feedbackTickets.empty(),"failed presentation owns no haptic");
    });
    test("explicit floating summon and minimize each own one ticket",[]{
        const auto key=prepareFeedbackRecovery();
        g_webviewReady=true;
        need(nativeYmccShortcutSummon(currentTarget(),false,nullptr,key)&&ownsVisibleController()&&feedbackTickets.size()==1,"open owns one ticket");
        need(nativeYmccShortcutSummon(currentTarget(),false,nullptr,key)&&!g_gameOverlay.active()&&feedbackTickets.size()==2,"hide owns one distinct ticket");
        need(feedbackTickets[1].presentation>feedbackTickets[0].presentation,"hide invalidates the open ticket");
    });
    test("hidden-main-does-not-hide-controller-after-replay",[]{
        prepareRecovery(false);
        need(nativeYmccShortcutSummon(currentTarget(),true)&&g_pendingShortcutSummon,"accepted while renderer blocked");
        summonTick+=2300;ready();
        need(g_gameOverlay.active()&&occupiesWorkArea(),"actual maximize replay reached native surface");
        need(ownsVisibleController()&&!gameOverlayMainPresented(g_hwnd)&&regularReveals==0&&!g_webviewNeedsShowNudge,"hidden main must not hide overlay controller or schedule ordinary nudge");
    });
    test("deferred-first-show-follows-accepted-overlay",[]{
        prepareRecovery(true,SW_MAXIMIZE);
        need(nativeYmccShortcutSummon(currentTarget())&&g_pendingShortcutSummon,"pending action before scheduled startup show");
        summonTick+=1200;ready();
        need(ownsVisibleController()&&occupiesWorkArea()&&!gameOverlayMainPresented(g_hwnd)&&regularReveals==0,"one maximized floating owner retains startup geometry");
    });
    test("matching-minimized-maximized-recovery-keeps-main-iconic",[]{
        prepareRecovery(false);
        ShowWindow(g_hwnd,SW_SHOWMINNOACTIVE);g_mainWindowWasMaximized=true;
        need(IsIconic(g_hwnd)&&nativeYmccShortcutSummon(currentTarget())&&g_pendingShortcutSummon->maximize,"iconic HWND captures original maximize");
        ready();ready();
        need(ownsVisibleController()&&occupiesWorkArea()&&IsIconic(g_hwnd)&&!g_pendingShortcutSummon,"single recovery retains maximum layout without restoring main");
        need(nativeYmccShortcutSummon(currentTarget())&&!g_gameOverlay.active()&&IsIconic(g_hwnd)&&GetParent(child)==g_hwnd,"same input returns the borrowed controller without raising main");
    });
    test("normal-first-show-unchanged-without-request",[]{
        prepareRecovery(true);
        ready();
        need(gameOverlayMainPresented(g_hwnd)&&!g_gameOverlay.active()&&regularReveals==1&&controller.visible&&g_webviewNeedsShowNudge,"standalone startup unchanged");
    });
    test("expired-request-does-not-replace-startup",[]{
        prepareRecovery(true);
        const auto failures=summonFailedNotices;
        need(nativeYmccShortcutSummon(currentTarget()),"request accepted temporarily");
        summonTick+=ymcc::kSummonIntentLifetimeMs+1;ready();
        need(gameOverlayMainPresented(g_hwnd)&&!g_gameOverlay.active()&&regularReveals==1&&!g_pendingShortcutSummon,"expired queued request must not present");
        need(summonFailedNotices==failures,"expired render request must not present a stale notice");
    });
    test("refused-surface-returns-to-scheduled-startup",[]{
        prepareRecovery(true);
        const auto failures=summonFailedNotices;
        need(nativeYmccShortcutSummon(currentTarget()),"request accepted before fault");
        attachFailures=1;ready();
        need(gameOverlayMainPresented(g_hwnd)&&!g_gameOverlay.active()&&regularReveals==1&&!g_gameOverlaySurface&&GetParent(child)==g_hwnd,"no leaked owner on failed attachment; scheduled desktop fallback remains");
        need(summonFailedNotices==failures+1,"refused current render request emits exactly one failure");
    });
    test("ordinary-summon-with-overlay-off-reveals-only-once",[]{
        prepareRecovery(true,SW_MAXIMIZE);ordinaryRoute=true;
        need(nativeYmccShortcutSummon(currentTarget()),"request queued in independent-window mode");
        const auto shows=ordinaryShows;ready();
        need(gameOverlayMainPresented(g_hwnd)&&IsZoomed(g_hwnd)&&!g_gameOverlay.active(),"independent window remains available and maximized");
        need(ordinaryShows+regularReveals==shows+1&&controller.visible,"one ordinary reveal and a visible controller");
    });
    test("wrong-navigation-does-not-consume-request",[]{
        prepareRecovery(false);
        need(nativeYmccShortcutSummon(currentTarget()),"request queued in matching navigation");
        finalizeWebViewRenderReady(6,11,"wrong-generation");
        finalizeWebViewRenderReady(7,10,"wrong-navigation");
        need(g_pendingShortcutSummon&&!g_webviewReady&&!g_gameOverlay.active(),"wrong generation and navigation cannot consume request");
        shortcutSummonClearRenderWait();ready();
        need(!gameOverlayMainPresented(g_hwnd)&&!g_gameOverlay.active()&&!controller.visible,"explicit close still cancels a pending request");
    });
}
