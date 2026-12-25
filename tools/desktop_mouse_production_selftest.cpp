#include "../native/mouse_mode_policy.h"
#include "../native/game_application_catalog.h"
#include "../native/game_original_rules_lease.h"
#include "../native/game_rule_literal.h"
#include "../native/monitor_identity.h"
#include "../native/sleep_power_state.h"
#include "../native/sleep_power_revocation.h"
#include "../native/recovery_power_boundary.h"
#include "../native/ymcc_desktop_mouse.h"
#include "../native/desktop_mouse_deck_proof.h"
#include "../native/desktop_mouse_diagnostics.h"
#include "../native/xinput_identity_refresh_policy.h"
#include "../native/controller_persona.h"
#include <bit>
#include <cstdlib>
#include <filesystem>
#include <iostream>
#include <latch>
#include <thread>

// Production function bodies are compiled unchanged. These leaves model
// foreground identity, the shared game's publication and the existing pool.
using ymcc::sleeppower::SharedPowerV1;
using ymcc::desktopMouse::Source;
using ymcc::desktopMouse::Frame;
namespace fspath=std::filesystem;
#include "../native/virtual_output_status.h"
namespace ymcc::neptune_source {
struct Sample {std::uint64_t tick{},power{},revision{};unsigned topology{},identity{};};
}
// This fixture models the physical reader; the full TU fixture exercises actual Sony ingress.
namespace ymcc::sonydual {
namespace desktop { inline bool allows(bool sony,std::uint64_t){return !sony;} }
struct Frame {XINPUT_GAMEPAD pad{};std::uint64_t tick{},revision{};};
inline Frame sample;
inline bool select(bool connected,bool priority,bool external,Frame& out) {
    if(!sample.revision || external || (connected&&!priority))return false;
    out=sample;return true;
}
inline bool currentReport(std::uint64_t revision,std::uint64_t tick,std::uint64_t now) {
    return sample.revision && revision==sample.revision && tick<=now && now-tick<=100;
}
}
static std::atomic<bool> g_externalPriorityPolicyEnabled{false};
static XINPUT_GAMEPAD inputCanonicalizeGamepad(const XINPUT_GAMEPAD& pad){return pad;}
struct MsiCanonicalReadProof {
    std::uint64_t sequence=0,startedTick=0,completedTick=0,power=0,mode=0,sourceRevision=0;
    unsigned topology=0;
};
enum class NativeGameDiscoveryState { Complete, Pending, Unavailable };
struct NativeGameValveSnapshot {
    std::uint64_t generation=1,qualificationObservedAt=100,qualificationRulesEpoch=11;
    std::uint64_t qualificationPower=21,qualificationInventory=31,rulesEpoch=0;
    NativeGameDiscoveryState discoveryState=NativeGameDiscoveryState::Complete;
    struct {DWORD pid=0;std::uint64_t processCreated=0;} game;
    double lastSeenEpoch=50;
};
namespace ymcc::gameInventory {
    inline constexpr ULONGLONG topologyIntervalMs=5000;
    inline std::atomic<unsigned long long> invalidation{31};
}
namespace ymcc::processInventory {
    static unsigned processInvalidations=0;
    static void invalidate(){++processInvalidations;}
}
static std::atomic<std::shared_ptr<const NativeGameValveSnapshot>> g_gameValveObservation;
static std::atomic<std::uint64_t> g_desktopMouseBoundary{1},g_desktopMouseSummonUntil{0},g_gameRulesEpoch{11};
static std::atomic<unsigned> g_desktopMouseGameLaunches{0};
static std::atomic<ULONGLONG> g_desktopMouseGameProofAfterLaunch{0};
static std::mutex g_gameRulesMx;
static bool g_gameRulesSnapshotInitialized=true,g_gameRulesEpochExhausted=false;
static std::shared_ptr<const NativeGameRulesSnapshot> g_gameRulesSnapshot;
static bool nativeMonitorExcluded(const std::wstring& name){return name==L"system-excluded";}
static std::atomic<std::uint64_t> g_desktopMouseCursorEpoch{1};
static std::atomic<bool> g_desktopMouseCursorEvents{true};
static std::atomic<std::uint64_t> g_desktopMouseSafety{1},g_desktopMouseFseScope{1};
static void desktopMouseBoundary(bool preserveFseObservation=false) noexcept;
struct DesktopMouseFocusResume {
    std::optional<ymcc::desktopMouse::Mapper::PointerContinuation> pointer;
    std::uint64_t safety=0,inventory=0,rules=0,deckToken=0,retiredAt=0;
    ymcc::desktopMouse::DeckProof::PowerStamp power;
};
static DesktopMouseFocusResume g_desktopMouseFocusResume;
static std::atomic<int> g_mousePolicyMode{2};
static std::atomic<bool> g_desktopMouseBackendSelected{true};
enum class PowerLifecycle {Ready,Suspending};
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static SharedPowerV1 g_desktopMousePower;
static ymcc::mousePolicy::Context g_desktopMouseContext;
static std::atomic<unsigned> g_xinputTopologyEpoch{71},g_xinputSlotIdentityEpoch{81};
static std::atomic<DWORD> g_xinputSlotReprobeMask{0};
static std::atomic<std::uint64_t> g_msiFeedbackModeGeneration{91},g_msiMainSourceRevision{92};
static std::array<ymcc::input::identityRefresh::Slot,4> g_xinputFeedbackIdentity;
static DWORD g_xinputSlotIdentityResolvedEpoch[4]{};
static std::array<XINPUT_GAMEPAD,4> g_xinputPads{};
static std::uint64_t modeledPower=21;
static std::uint64_t currentPowerGeneration(){return modeledPower;}
static constexpr ULONGLONG kXInputSlotDiscoveryIntervalMs=100;
static std::mutex g_inputCaptureGamepadSnapshotMx;
static struct SharedInputSnapshot {
    bool live=false;
    DWORD connectedMask=0;
    bool readContextStable=false;
    ULONGLONG readAttemptSequence=0,readStartedTick=0,readPowerGeneration=0,readMsiSourceRevision=0;
    unsigned readTopologyGeneration=0,readIdentityGeneration=0;
    SharedPowerV1 sharedPower;
} g_inputCaptureGamepadSnapshot;
static std::atomic<bool> g_desktopMouseFeeding{true};
static std::atomic<int> g_desktopMouseDeadzone{22};
static std::atomic<std::uint64_t> g_desktopMouseLastHeldSeen{0},g_desktopMouseFeedSession{1};
static std::mutex g_desktopMouseSampleMx;
static ymcc::desktopMouse::Inbox g_desktopMouseInbox;
static ymcc::desktopMouse::SourceFence g_desktopMouseSourceFence;
static ymcc::desktopMouse::Mapper g_desktopMouseMapper;
static const auto g_desktopMouseActiveProfile=ymcc::desktopMouse::defaults();
static std::atomic<bool> g_desktopMouseReleaseOwed{false};
static bool g_desktopMouseInputActive=false;
static std::atomic<std::uint64_t> g_desktopMouseArmedAt{100};
static struct Policy {
    unsigned samples=0,wakes=0;
    void desktopSampleReady(){++samples;}
    void wake(){++wakes;}
    void desktopProviderAvailable(){++wakes;}
    auto current() const {return static_cast<ymcc::mousePolicy::Mode>(g_mousePolicyMode.load());}
} g_mousePolicy;
static bool sleepCurrent=true,steam=false,poolReady=true;
static std::mutex g_inputHostPersonaMx;
static std::string g_inputHostBuildPersona,g_inputHostAttemptPersona,g_inputHostBoundPersona;
static struct {std::string virtualTargetPersona;} g_realStickTest;
static bool g_desktopMouseVirtualRequested=false;
static ymcc::mousePolicy::VirtualTakeover g_desktopMouseTakeover;
static void inputHostRefreshPersonaMatchLocked(){}
static std::string backend="ymcc";
static ULONGLONG modeledTick=100;
static unsigned motionClockReads=0;
static std::uint64_t desktopMouseMotionTime(){++motionClockReads;return modeledTick*1000;}
static double wall=50;
static std::uintptr_t observedWindow=10;
static DWORD observedPid=20;
static unsigned offers=0,scans=0;
static std::function<void()> queued;
static ymcc::sleeppower::RevocationMirrors g_sharedPowerRevocations;
static ymcc::sleeppower::RecoveryBoundaryMirror g_recoveryPowerBoundary;
static bool useNativePower=false;
static SharedPowerV1 publishedPower;
static int __cdecl readFixturePower(SharedPowerV1* value,std::uint32_t bytes){
    if(!value||bytes!=sizeof(*value))return 0;
    *value=publishedPower;return 1;
}
struct Cancellation {
    ymcc::sleeppower::RevocationMirrors::Registration real;
    explicit operator bool()const{return useNativePower?static_cast<bool>(real):sleepCurrent;}
    bool cancelled()const{return useNativePower?real.cancelled():!sleepCurrent;}
    void reset(){real.reset();}
};
static Cancellation g_desktopMousePowerCancellation;
static Cancellation observeSharedPowerRevocation(const SharedPowerV1& value){
    if(useNativePower)return {g_sharedPowerRevocations.observe(readFixturePower,value)};
    return {};
}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& value){
    return useNativePower?ymcc::sleeppower::powerCurrent(readFixturePower,value):sleepCurrent&&value.generation==21;
}
static bool mouseModeSteamDeckBlocked(){return steam;}
static std::string mouseModeSelectedBackend(){return backend;}
static ULONGLONG modelTick(){return modeledTick;}
static double sgNowEpoch(){return wall;}
static HWND hwnd(std::uintptr_t n){return reinterpret_cast<HWND>(n);}
static HWND modelForeground(){return hwnd(observedWindow);}
static HWND hit=hwnd(30),capture=nullptr,focus=hwnd(30),hitRoot=hwnd(10);
static HWND menuOwner=nullptr,activePopup=nullptr;
static DWORD guiFlags=0,cursorFlags=CURSOR_SHOWING;
static unsigned cursorInfoReads=0;
static POINT cursor{-100,30},hitPoint{};
static RECT modeledClip{-500,0,101,101};
static bool guiReady=true,hasMonitor=true,advancingCursor=false,revokeAtHit=false,remapAtHit=false;
static unsigned moves=0,cursorReads=0;
static constexpr DWORD unsafePid=42,shellPid=43;
static HWND shellWindow=hwnd(50),shellChildRoot=hwnd(51);
static DWORD modelWindowOwner(HWND window,DWORD* out){
    const auto pid=window==hwnd(99)||window==hwnd(56)?unsafePid:
         window>=hwnd(50)&&window<=hwnd(55)?shellPid:observedPid;
    if(out)*out=pid;
    return window&&pid?(window==hwnd(61)?2u:1u):0u;
}
static HWND modelRoot(HWND window,UINT){return window==hwnd(30)?hitRoot:window==hwnd(55)?shellChildRoot:window;}
static HWND modelShellWindow(){return shellWindow;}
static int modelClass(HWND window,wchar_t* out,int capacity){
    const std::wstring_view name=window==hwnd(60)||window==hwnd(61)?L"#32768":window==hwnd(51)||window==hwnd(56)?L"Shell_TrayWnd":
        window==hwnd(52)?L"Shell_SecondaryTrayWnd":window==hwnd(53)?L"WorkerW":L"CabinetWClass";
    if(static_cast<int>(name.size())>=capacity)return 0;
    name.copy(out,name.size());out[name.size()]=0;return static_cast<int>(name.size());
}
static unsigned guiReads=0;
static BOOL modelGui(DWORD,GUITHREADINFO* info){
    ++guiReads;
    info->hwndActive=activePopup?activePopup:modelForeground();info->hwndCapture=capture;info->hwndFocus=focus;
    info->hwndMenuOwner=menuOwner;info->flags=guiFlags;
    return guiReady&&info->cbSize==sizeof(*info);
}
static BOOL modelCursor(POINT* out){*out=cursor;if(advancingCursor&&++cursorReads>1)++out->x;return TRUE;}
static BOOL modelCursorInfo(CURSORINFO* out){
    ++cursorInfoReads;out->flags=cursorFlags;
    out->hCursor=(cursorFlags&CURSOR_SHOWING)?reinterpret_cast<HCURSOR>(1):nullptr;
    return out->cbSize==sizeof(*out);
}
static void (*onClip)()=nullptr;
static BOOL modelClip(RECT* out){
    if(onClip)std::exchange(onClip,nullptr)();
    *out=modeledClip;return TRUE;
}
static HMONITOR modelMonitor(POINT,DWORD){return hasMonitor?reinterpret_cast<HMONITOR>(1):nullptr;}
static HWND modelHit(POINT point){hitPoint=point;if(revokeAtHit)observedWindow=11;if(remapAtHit)++g_xinputSlotIdentityEpoch;return hit;}
static BOOL modelSetCursor(int x,int y){cursor={x,y};++moves;return TRUE;}
static unsigned cursorWakePackets=0,activationPackets=0;
static bool rejectActivation=false;
static int modelMetrics(int field){return field==SM_XVIRTUALSCREEN?-500:field==SM_CXVIRTUALSCREEN?601:field==SM_CYVIRTUALSCREEN?101:0;}
static UINT modelWake(UINT n,INPUT* input,int size){
    if(n!=1||size!=sizeof(INPUT)||input->type!=INPUT_MOUSE)return 0;
    constexpr DWORD motion=MOUSEEVENTF_MOVE|MOUSEEVENTF_ABSOLUTE|MOUSEEVENTF_VIRTUALDESK;
    if(input->mi.dwFlags==(motion|MOUSEEVENTF_MOVE_NOCOALESCE)){
        ++activationPackets;
        if(rejectActivation)return 0;
    }else if(input->mi.dwFlags!=motion)return 0;
    ++cursorWakePackets;
    cursor={-500+input->mi.dx*601/65536,input->mi.dy*101/65536};
    return 1;
}
static std::vector<ymcc::desktopMouse::Event> injected;
static unsigned rejectUps=0;
static int desktopMouseSend(const ymcc::desktopMouse::Event& event){
    if(rejectUps&&event.kind==ymcc::desktopMouse::Event::Up){--rejectUps;return 0;}
    injected.push_back(event);return 1;
}
static bool poolTrySubmitExisting(std::function<void()> work){
    ++offers;if(!poolReady)return false;queued=std::move(work);return true;
}
static struct Detection {
    void sample(const SharedPowerV1&,std::nullptr_t,const std::function<bool()>& current){if(current())++scans;}
} detection;
static Detection& nativeAutomaticGameDetection(){return detection;}
#define GetTickCount64 modelTick
#define GetForegroundWindow modelForeground
#define GetWindowThreadProcessId modelWindowOwner
#define GetAncestor modelRoot
#define GetShellWindow modelShellWindow
#define GetClassNameW modelClass
#define GetGUIThreadInfo modelGui
#define GetCursorPos modelCursor
#define GetCursorInfo modelCursorInfo
#define GetClipCursor modelClip
#define MonitorFromPoint modelMonitor
#define WindowFromPoint modelHit
#define SetCursorPos modelSetCursor
#define GetSystemMetrics modelMetrics
#define SendInput modelWake
#if !defined(YMCC_DESKTOP_GAME_PROOF_ONLY)
static ymcc::desktopMouse::DeckProof g_desktopMouseDeckProof;
static unsigned deckReads=0;
static bool retireDuringDeckRead=false;
static ymcc::desktopMouse::DeckState desktopMouseReadDeckState(){
    ++deckReads;
    if(retireDuringDeckRead)g_sharedPowerRevocations.revoke();
    return ymcc::desktopMouse::DeckState::Clear;
}
#endif
#if defined(YMCC_DESKTOP_DECK_PROOF_ONLY)
#include "desktop_mouse_production.inc"

int main(){
    using ymcc::desktopMouse::DeckState;
    using ymcc::desktopMouse::DeckProof;
    useNativePower=true;
    publishedPower.generation=21;
    publishedPower.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    const auto offer=[] {desktopMouseRefreshDeckProof(publishedPower);};
    const auto drain=[] {auto work=std::exchange(queued,{});if(work)work();};
    const auto advance=[] {modeledTick+=1000;};
    const auto state=[] {return g_desktopMouseDeckProof.state(modeledTick,desktopMouseDeckPower(publishedPower));};
    unsigned checks=0;
    const auto verify=[&](bool ok,const char* message){++checks;if(!ok){std::cerr<<message<<'\n';std::exit(1);}};
    offer();
    verify(offers==1&&queued,"current native registration admits Deck proof offer");
    g_sharedPowerRevocations.revoke();
    verify(sharedPowerLifecycleCurrent(publishedPower),"revocation leaves the public snapshot unchanged");
    drain();
    verify(deckReads==0&&state()==DeckState::Unknown&&g_mousePolicy.wakes==0,"revoked queued Deck proof must not read or publish");
    advance();offer();
    {DeckProof::Change change(g_desktopMouseDeckProof,true);}
    drain();
    verify(deckReads==0&&state()==DeckState::Unknown,"settings ABA retires the queued observation token");
    offer();++publishedPower.publicationRevision;drain();
    verify(offers==3&&deckReads==1&&state()==DeckState::Clear&&g_mousePolicy.wakes==1,"fresh offer uses new token and tolerates metadata refresh");
    offer();verify(offers==3,"same-token retries retain offer cadence");
    advance();poolReady=false;offer();
    verify(offers==4&&!queued,"busy pool does not run observation");
    advance();poolReady=true;offer();retireDuringDeckRead=true;
    {DeckProof::Change change(g_desktopMouseDeckProof,true);}
    // Rebind after the owner change, then revoke inside the read itself.
    drain();offer();drain();
    verify(offers==6&&deckReads==2&&state()==DeckState::Unknown&&g_mousePolicy.wakes==1,"in-flight revocation cannot publish Clear");
    std::cout<<"DESKTOP_DECK_PROOF_QUEUE_CHECKS="<<checks<<'\n';
}
#elif defined(YMCC_DESKTOP_GAME_PROOF_ONLY)
static bool nativeDesktopMouseSupported(){return true;}
#include "desktop_mouse_production.inc"

int main(){
    useNativePower=true;
    publishedPower.generation=21;
    publishedPower.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    auto context=ymcc::mousePolicy::Context{};
    context.desktopOnly=context.desktop=context.customRulesKnown=context.powerReady=true;
    context.customRule=0;
    context.desktopBoundary=g_desktopMouseBoundary.load();
    g_desktopMouseGameProofAfterLaunch=10;
    NativeGameValveSnapshot old;
    old.qualificationObservedAt=5;
    g_gameValveObservation.store(std::make_shared<const NativeGameValveSnapshot>(old));
    const auto offer=[&]{desktopMouseRefreshGameProof(context,nullptr,false,publishedPower);};
    const auto drain=[] {auto work=std::exchange(queued,{});if(work)work();};
    const auto advance=[] {modeledTick+=ymcc::gameInventory::topologyIntervalMs;};
    unsigned checks=0;
    const auto verify=[&](bool ok,const char* message){++checks;if(!ok){std::cerr<<message<<'\n';std::exit(1);}};
    const auto inventoryBefore=ymcc::gameInventory::invalidation.load();
    offer();
    verify(offers==1&&queued,"current native registration admits background offer");
    advance();offer();
    verify(offers==1,"queued work excludes a duplicate offer");
    g_sharedPowerRevocations.revoke();
    verify(sharedPowerLifecycleCurrent(publishedPower),"revocation leaves the public snapshot unchanged");
    drain();
    verify(scans==0&&ymcc::gameInventory::invalidation.load()==inventoryBefore&&ymcc::processInventory::processInvalidations==0,
        "same-snapshot revocation retires queued game proof before scanning or invalidation");
    offer();drain();
    verify(offers==2&&scans==1&&ymcc::gameInventory::invalidation.load()==inventoryBefore+1,
        "a new offer binds the same Ready snapshot and refreshes the stale proof");
    offer();
    verify(offers==2,"cadence remains bounded after a fresh scan");
    advance();poolReady=false;offer();
    verify(offers==3&&!queued,"existing pool rejection starts no work");
    advance();poolReady=true;offer();++g_desktopMouseBoundary;drain();
    verify(offers==4&&scans==1,"desktop boundary still retires a queued offer");
    advance();context.desktopBoundary=g_desktopMouseBoundary.load();offer();++publishedPower.publicationRevision;drain();
    verify(offers==5&&scans==2,"metadata-only publication does not revoke a current offer");
    g_mousePolicyMode=1;
    NativeGameValveSnapshot expired,fresh;
    expired.qualificationInventory=fresh.qualificationInventory=ymcc::gameInventory::invalidation.load();
    modeledTick=expired.qualificationObservedAt+ymcc::mousePolicy::DesktopGameProofMaxAgeMs;
    fresh.qualificationObservedAt=modeledTick;
    verify(desktopMouseGameProofRenewed(fresh,&expired),"fresh empty proof replaces an expired proof in Auto");
    --modeledTick;
    --fresh.qualificationObservedAt;
    verify(!desktopMouseGameProofRenewed(fresh,&expired),"renewal does not wake before expiry");
    ++modeledTick;
    ++fresh.qualificationObservedAt;
    g_desktopMouseGameProofAfterLaunch=modeledTick;
    verify(!desktopMouseGameProofRenewed(fresh,&expired),"same-tick proof cannot renew across a launch");
    std::cout<<"DESKTOP_GAME_PROOF_QUEUE_CHECKS="<<checks<<'\n';
}
#else
// Native/provider and platform leaves are modeled; the extracted consumer owns admission and routing.
using DesktopMouseDeckChange=ymcc::desktopMouse::DeckProof::Change;
static ymcc::desktopMouse::RouteFacts g_desktopMouseRouteFacts;
static std::atomic<bool> g_domainLogEnabled[2]{};
static std::atomic<bool> g_desktopMouseCursorDemand{false};
static std::atomic<std::uint64_t> g_desktopMouseFocusEpoch{1},g_desktopMouseDisplayRelight{0},g_desktopMouseBootProfileEpoch{0};
static std::uint64_t g_desktopMouseFeedBootProfileEpoch=0;
static std::optional<ULONGLONG> g_desktopMousePendingFocusSince;
static std::atomic<ymcc::desktopMouse::StickInterest> g_desktopMouseStickInterest{ymcc::desktopMouse::stickInterest(g_desktopMouseActiveProfile)};
static std::atomic<ymcc::desktopMouse::RepeatInterest> g_desktopMouseRepeatInterest{};
static std::mutex g_mouseModeMx;
struct NativeDesktopMouseRequest {
    static constexpr int kOutputClaimed=2;
    // Only accessed by the canonical sampler under g_gamepadReadMx.
    // The selected route is immutable after this request is published.
    struct RouteCheck { std::uint64_t episode=0; bool matches=false; };
    mutable std::array<RouteCheck,4> routeChecks{};
    std::wstring route,reader;
    std::uint64_t power=0;
    mutable std::atomic<int> input{0};
};
static std::atomic<std::shared_ptr<const NativeDesktopMouseRequest>> g_nativeDesktopMouseRequest,g_nativeDesktopMouseRefreshed;
static bool nativeDesktopMouseSupported(){return backend=="ymcc";}
static int nativeDesktopMouseState(){
    const auto request=g_nativeDesktopMouseRequest.load();
    return request?request->input.load():0;
}
static bool nativeDesktopMouseClaimOutput(){return nativeDesktopMouseState()==0||nativeDesktopMouseState()==2;}
static unsigned nativeReturns=0;
static void nativeDesktopMouseReturn(bool=false){++nativeReturns;g_nativeDesktopMouseRefreshed.store({});g_nativeDesktopMouseRequest.store({});}
static void nativeDesktopMouseInputChanged(){g_mousePolicy.wake();}
static void desktopMouseScheduleCursorHook() noexcept {}
static bool captureSharedPowerLifecycle(SharedPowerV1& power){
    power=useNativePower?publishedPower:g_desktopMousePower;
    return sharedPowerLifecycleCurrent(power);
}
static struct OverlayPort {
    struct Presentation {bool originalUiInput=false;HWND carrier=nullptr;};
    const Presentation* snapshot() const noexcept {return nullptr;}
} g_gameOverlay;
#include "desktop_mouse_production.inc"

static int sampleCost(bool routes=false){
    constexpr unsigned samples=1000000,rounds=9;
    constexpr const char* groups[]{"disabled","enabled_no_source","enabled_neutral_xbox"};
    constexpr const char* routeGroups[]{"neutral_unrestricted","neutral_route_miss","neutral_route_hit"};
    const std::string xinput="xinput";
    auto& slot=g_xinputFeedbackIdentity[1];
    (void)slot.observe({true,true,false,false,L"fixture-xbox",ymcc::input::identityRefresh::Kind::Physical,81,81,21,21});
    g_xinputSlotIdentityResolvedEpoch[1]=81;
    if(!slot.capture(81,21).valid)return 1;
    ULONGLONG tick=100;
    LARGE_INTEGER frequency{};
    if(!QueryPerformanceFrequency(&frequency)||frequency.QuadPart<=0)return 1;
    const HANDLE thread=GetCurrentThread();
    for(unsigned round=0;round<rounds;++round){
        for(unsigned n=0;n<3;++n){
            const unsigned group=(round+n)%3;
            const bool connected=routes||group==2;
            const DWORD mask=connected?2u:0u;
            if(routes){
                std::shared_ptr<NativeDesktopMouseRequest> request;
                if(group){
                    request=std::make_shared<NativeDesktopMouseRequest>();
                    request->power=21;
                    request->route=group==2?L"FIXTURE-XBOX":L"fixture-miss";
                }
                g_nativeDesktopMouseRequest.store(request);
            }
            g_desktopMouseFeedSession.fetch_add(2);
            g_desktopMouseFeeding=routes||group!=0;
            const auto sample=[&]{desktopMouseSampleCostBoundary(mask,connected,xinput,{}, {},tick++,true,21,71,81);};
            sample();
            const auto warm=g_desktopMouseInbox.take();
            const bool expectedLive=routes?group!=1:group==2;
            if(warm.size!=((routes||group)?1u:0u)||warm.interrupted||(warm.size&&warm.frames[0].live!=expectedLive))return 1;
            if(routes&&expectedLive&&(warm.frames[0].source.slot!=1||warm.frames[0].source.binding!=slot.capture(81,21).episode))return 1;
            for(unsigned i=0;i<512;++i)sample();
            const auto beforeWakes=g_mousePolicy.samples;
            LARGE_INTEGER begin{},end{};ULONG64 cyclesBefore=0,cyclesAfter=0;
            if(!QueryPerformanceCounter(&begin)||!QueryThreadCycleTime(thread,&cyclesBefore))return 1;
            for(unsigned i=0;i<samples;++i)sample();
            if(!QueryThreadCycleTime(thread,&cyclesAfter)||!QueryPerformanceCounter(&end)||
               cyclesAfter<cyclesBefore||end.QuadPart<=begin.QuadPart)return 1;
            if(g_mousePolicy.samples!=beforeWakes||g_desktopMouseInbox.take().size||!injected.empty())return 1;
            const auto elapsed=static_cast<double>(end.QuadPart-begin.QuadPart)*1e9/static_cast<double>(frequency.QuadPart);
            std::cout<<"{\"group\":\""<<(routes?routeGroups[group]:groups[group])<<"\",\"round\":"<<round<<",\"samples\":"<<samples
                <<",\"threadCycles\":"<<cyclesAfter-cyclesBefore<<",\"wallNs\":"<<elapsed<<",\"extraWakes\":0}\n";
        }
    }
    return 0;
}

// The cache edge itself is covered by the identity fixture. Here the edge
// crosses an already queued physical frame and an outstanding mouse down.
static void checkFsePumpBoundary(const auto& arm,const auto& sample,const auto& verify){
    using namespace ymcc::desktopMouse;
    enum class Entry { Manual, Queued, DuringMove, FastExit, ReleaseFailure, PowerRevoked };
    for(const auto entry:{Entry::Manual,Entry::Queued,Entry::DuringMove,Entry::FastExit,
                          Entry::ReleaseFailure,Entry::PowerRevoked}){
        const bool manual=entry==Entry::Manual;
        g_mousePolicyMode=manual?2:1;
        ++modeledTick;
        arm();
        const auto session=g_desktopMouseFeedSession.load();
        const auto start=injected.size();
        sample(session,0);sample(session,XINPUT_GAMEPAD_A);
        verify(injected.size()==start+1&&injected.back().kind==Event::Down,"FSE fixture needs a held button");
        const auto boundary=g_desktopMouseBoundary.load();
        const auto beforeMoves=moves,beforeWake=cursorWakePackets;
        XINPUT_GAMEPAD pad{};pad.wButtons=XINPUT_GAMEPAD_A;pad.sThumbLX=31000;
        ++modeledTick;
        desktopMousePhysicalFrame(pad,{71,1,Xbox,81,modeledPower,1},true,modeledTick,session);
        if(entry==Entry::DuringMove){
            onClip=[]{desktopMouseFseChanged(true);};
            desktopMousePump();
            verify(!onClip&&!desktopMouseCurrent(),"FSE must invalidate a movement being prepared");
        }else{
            if(entry==Entry::PowerRevoked)revokeSharedPowerMirrors();
            desktopMouseFseChanged(true);
        }
        if(entry==Entry::FastExit)desktopMouseFseChanged(false);
        if(entry==Entry::ReleaseFailure)rejectUps=3;
        desktopMousePump();
        if(manual){
            verify(g_desktopMouseFeeding&&g_desktopMouseBoundary==boundary&&moves>beforeMoves,
                "manual On keeps the queued movement during FSE");
            desktopMouseFseChanged(false);
            verify(desktopMouseDisarm(),"manual control must release its button");
            continue;
        }
        verify(!g_desktopMouseFeeding&&moves==beforeMoves&&cursorWakePackets==beforeWake,
            "FSE must retire Auto without sending queued motion or a cursor wake");
        if(entry==Entry::ReleaseFailure){
            for(unsigned remaining=3;remaining;--remaining){
                verify(g_desktopMouseReleaseOwed&&rejectUps==remaining-1&&injected.size()==start+1,
                    "failed release must remain pending for the next pump");
                verify(desktopMouseDeadline()==std::chrono::steady_clock::time_point::max(),
                    "release debt must not start a high frequency deadline");
                modeledTick+=1000;
                desktopMousePump();
            }
        }
        sample(session,XINPUT_GAMEPAD_A);
        verify(!g_desktopMouseReleaseOwed&&injected.size()==start+2&&injected.back().kind==Event::Up&&
               injected.back().action==injected[start].action,"FSE must release the held button exactly once");
        if(entry!=Entry::FastExit)desktopMouseFseChanged(false);
        verify(!g_desktopMouseFeeding,"FSE exit cannot arm input by itself");
        if(entry==Entry::PowerRevoked){
            ++publishedPower.generation;++publishedPower.publicationRevision;
            modeledPower=publishedPower.generation;
        }
        ++modeledTick;arm();
        const auto fresh=g_desktopMouseFeedSession.load();
        sample(session,0);sample(fresh,XINPUT_GAMEPAD_A);
        verify(injected.size()==start+2,"a stale neutral after FSE cannot arm a held press");
        sample(fresh,0);sample(fresh,XINPUT_GAMEPAD_A);
        verify(injected.size()==start+3&&injected.back().kind==Event::Down,"fresh press must work after FSE");
        verify(desktopMouseDisarm()&&injected.size()==start+4&&injected.back().kind==Event::Up,
            "desktop rearm must leave no button held");
    }
}

static int sharedPowerBoundaryTest(){
    using namespace ymcc::desktopMouse;
    using namespace ymcc::sleeppower;
    unsigned checks=0;
    const auto verify=[&](bool ok,const char* message){++checks;if(!ok){std::cerr<<message<<'\n';std::exit(1);}};
    useNativePower=true;
    publishedPower.generation=21;publishedPower.publicationRevision=1;publishedPower.flags=kKnown|kHardwareAllowed;
    const auto oldPower=publishedPower;
    auto witness=g_sharedPowerRevocations.observe(readFixturePower,oldPower);
    verify(witness&&WaitForSingleObject(witness.event(),0)==WAIT_TIMEOUT,"old mirror has a real unsignalled event");
    const auto arm=[&] {
        NativeGameValveSnapshot noGame;
        noGame.qualificationObservedAt=modeledTick;noGame.qualificationPower=publishedPower.generation;
        g_gameValveObservation.store(std::make_shared<const NativeGameValveSnapshot>(noGame));
        g_desktopMouseContext={};g_desktopMouseContext.desktop=true;g_desktopMouseContext.pointerOnly=true;
        g_desktopMouseContext.identityKnown=true;g_desktopMouseContext.classificationKnown=true;
        g_desktopMouseContext.window=observedWindow;g_desktopMouseContext.pid=observedPid;
        g_desktopMouseContext.desktopInventory=31;g_desktopMouseContext.rulesEpoch=11;
        g_desktopMouseContext.desktopBoundary=g_desktopMouseBoundary.load();
        g_desktopMouseContext.desktopSafety=g_desktopMouseSafety.load();
        g_desktopMouseContext.desktopFocusEpoch=g_desktopMouseFocusEpoch.load();
        g_desktopMousePower=publishedPower;
        const auto token=g_desktopMouseDeckProof.readToken();
        verify(g_desktopMouseDeckProof.publish(token,DeckState::Clear,modeledTick,desktopMouseDeckPower(publishedPower)),
            "a fresh Deck proof binds the selected power publication");
        g_desktopMouseContext.desktopDeckToken=token;
        g_desktopMousePowerCancellation=observeSharedPowerRevocation(publishedPower);
        g_desktopMouseArmedAt=modeledTick;
        g_desktopMouseFeedSession.fetch_add(2);g_desktopMouseFeeding=true;
    };
    const auto sample=[](std::uint64_t session,DWORD buttons) {
        XINPUT_GAMEPAD pad{};pad.wButtons=static_cast<WORD>(buttons);
        desktopMousePhysicalFrame(pad,{71,1,Xbox,81,modeledPower,1},true,modeledTick,session);
        desktopMousePump();
    };
    arm();
    const auto oldSession=g_desktopMouseFeedSession.load();
    verify(g_desktopMousePowerCancellation&&desktopMouseCurrent(),"old real mirror admits output");
    sample(oldSession,0);sample(oldSession,XINPUT_GAMEPAD_A);
    verify(injected.size()==1&&injected.back().kind==Event::Down,"old session owns a held button");
    const auto previousBoundary=g_desktopMouseBoundary.load();
    const auto beforeWake=g_mousePolicy.samples;
    revokeSharedPowerMirrors();
    verify(WaitForSingleObject(witness.event(),0)==WAIT_OBJECT_0&&g_desktopMousePowerCancellation.cancelled(),
        "production revocation hook signals both real registrations before new power publication");
    verify(g_mousePolicy.samples==beforeWake+1&&g_desktopMouseBoundary==previousBoundary+1&&!desktopMouseCurrent(),
        "same hook retires the desktop session before delayed power publication");
    desktopMousePump();
    verify(!g_desktopMouseFeeding&&injected.size()==2&&injected.back().kind==Event::Up,
        "cancelled session releases the button on the next worker pump");
    publishedPower.phase=3;publishedPower.flags=kKnown;++publishedPower.generation;
    ++publishedPower.publicationRevision;++publishedPower.suspendSerial;++publishedPower.observedNotificationSequence;
    verify(!g_sharedPowerRevocations.observe(readFixturePower,publishedPower),"resuming is not Ready");
    publishedPower.phase=0;publishedPower.flags=kKnown|kHardwareAllowed;++publishedPower.publicationRevision;
    modeledPower=publishedPower.generation;++modeledTick;
    verify(!g_sharedPowerRevocations.observe(readFixturePower,oldPower)&&witness.cancelled(),"Ready cannot resurrect the previous generation");
    arm();
    const auto session=g_desktopMouseFeedSession.load();
    verify(session!=oldSession&&g_desktopMousePowerCancellation&&!g_desktopMousePowerCancellation.cancelled(),"Ready supplies a new registration and feed");
    sample(oldSession,0);sample(session,XINPUT_GAMEPAD_A);
    verify(injected.size()==2,"retired neutral and newly held input cannot re-arm the mapper");
    sample(session,0);sample(session,XINPUT_GAMEPAD_A);
    verify(injected.size()==3&&injected.back().kind==Event::Down,"fresh neutral arms the fresh press");
    verify(desktopMouseDisarm()&&injected.size()==4&&injected.back().kind==Event::Up,"fixture ends with every held button released");
    // Production cadence, pump, power, mapper and dispatch; only the Win32
    // input/desktop leaves are modeled. No real cursor movement or clicks.
    const auto beginFeed=[&](bool exclusive=false){
        ++modeledTick;arm();
        auto& c=g_desktopMouseContext;
        c.desktopOnly=true;c.pointerOnly=false;c.exclusiveDesktop=exclusive;
        return g_desktopMouseFeedSession.load();
    };
    const auto moveStick=[](std::uint64_t id){
        modeledTick+=20;
        XINPUT_GAMEPAD pad{};pad.sThumbLX=31000;
        desktopMousePhysicalFrame(pad,{71,1,Xbox,81,modeledPower,1},true,modeledTick,id);
        desktopMousePump();
    };
    g_domainLogEnabled[1]=true;
    const auto priorKeys=injected.size();
    for(bool exclusive:{false,true})for(int mode:{1,2})for(DWORD flags:{DWORD(CURSOR_SHOWING),DWORD(CURSOR_SUPPRESSED),DWORD(0)}){
        g_mousePolicyMode=mode;cursorFlags=flags;
        const auto start=cursor;
        const auto before=activationPackets,reads=cursorInfoReads,positions=moves;
        const auto id=beginFeed(exclusive);
        desktopMousePump();sample(id-2,0);
        verify(activationPackets==before,"no activation without a current frame");
        sample(id,0);
        verify(activationPackets==before+1&&cursor.x==start.x&&cursor.y==start.y&&moves==positions&&
            !g_desktopMouseCursorDemand&&cursorInfoReads==reads,"one exact-pixel activation independent of cursor flags");
        const auto gui=guiReads;
        g_desktopMouseFeedSession.fetch_xor(1);
        sample(id^1,0);
        ++g_desktopMouseFocusEpoch;g_desktopMouseContext.desktopFocusEpoch=g_desktopMouseFocusEpoch;
        for(unsigned i=0;i<1000;++i)desktopMousePump();
        verify(activationPackets==before+1&&cursorInfoReads==reads&&guiReads==gui&&
            desktopMouseDeadline()==std::chrono::steady_clock::time_point::max(),"idle, cadence retry and focus cannot repeat activation");
        moveStick(id^1);moveStick(id^1);
        verify(activationPackets==before+1&&cursor.x!=start.x&&injected.size()==priorKeys,"real motion remains independent of activation");
        verify(desktopMouseDisarm(),"release activation fixture");
        cursor=start;
    }
    cursorFlags=CURSOR_SHOWING;g_mousePolicyMode=1;
    for(int obstacle=0;obstacle<12;++obstacle){
        const auto id=beginFeed();
        auto& c=g_desktopMouseContext;
        const auto before=activationPackets;
        switch(obstacle){
            case 0:capture=hit;break;
            case 1:menuOwner=hit;break;
            case 2:guiFlags=GUI_INMOVESIZE;break;
            case 3:hit=hwnd(99);break;
            case 4:c.xboxFseActive=true;break;
            case 5:c.customRule=-1;break;
            case 6:c.pointerOnly=true;break;
            case 7:c.foregroundPending=true;break;
            case 8:revokeAtHit=true;break;
            case 9:advancingCursor=true;cursorReads=0;break;
            case 10:c.virtualController=true;break;
            case 11:c.gameLibrary=true;break;
        }
        sample(id,0);
        verify(activationPackets==before,"unsettled or excluded desktop cannot receive an activation");
        capture=menuOwner=nullptr;guiFlags=0;hit=hwnd(30);revokeAtHit=advancingCursor=false;observedWindow=10;
        if(obstacle==0){
            moveStick(id);moveStick(id);
            verify(activationPackets==before+1&&injected.size()==priorKeys,"first eligible motion carries exactly one deferred wake");
        }
        verify(desktopMouseDisarm(),"deferred wake retires with its feed");
    }
    const auto before=activationPackets;
    const auto id=beginFeed();
    rejectActivation=true;sample(id,0);rejectActivation=false;
    moveStick(id);moveStick(id);
    verify(activationPackets==before+1&&injected.size()==priorKeys,"rejected activation cannot loop or inject a click");
    verify(desktopMouseDisarm(),"rejection releases normally");
    const auto counts=g_desktopMouseRouteFacts.snapshot<nlohmann::json>();
    verify(counts.at("activationWakeRejected")==1&&counts.at("activationWakeDeferred")==12&&
        counts.at("activationWakeSubmitted")==13,"activation receipts distinguish deferral, rejection and submission");
    g_domainLogEnabled[1]=false;
    // Exercise both the ordinary Win5 desktop and the bound Start menu route.
    for(const bool bound:{false,true}){
        const auto armRoute=[&]{
            arm();
            g_desktopMouseContext.exclusiveDesktop=true;
            g_desktopMouseContext.pointerOnly=bound;
        };
        checkFsePumpBoundary(armRoute,sample,verify);
    }
    std::cout<<"{\"status\":\"PASS\",\"checks\":"<<checks<<",\"realWin32Events\":true,\"simulatedPowerPublication\":true,\"realInputInjected\":false}\n";
    return 0;
}

int main(int argc,char** argv){
    if(argc==2&&std::string_view(argv[1])=="--sample-cost")return sampleCost();
    if(argc==2&&std::string_view(argv[1])=="--route-sample-cost")return sampleCost(true);
    if(argc==2&&std::string_view(argv[1])=="--shared-power-boundary")return sharedPowerBoundaryTest();
    if(argc!=1&&(argc!=2||std::string_view(argv[1])!="--virtual-handoff"))return 2;
    unsigned checks=0;
    auto verify=[&](bool value,const char* what){++checks;if(!value){std::cerr<<what<<'\n';std::exit(1);}};
    // An episode is not the slot number. A retained hit or miss must
    // never survive replacement, loss of proof, or a new mouse request.
    {
        using ProbeKind=ymcc::input::identityRefresh::Kind;
        auto& slot=g_xinputFeedbackIdentity[3];
        g_xinputSlotIdentityResolvedEpoch[3]=81;
        const auto bind=[&](std::wstring_view route,ProbeKind kind=ProbeKind::Physical,bool available=true){
            (void)slot.observe({available,false,false,false,route,kind,81,81,21,21});
        };
        NativeDesktopMouseRequest original,other;
        original.route=L"mouse-A";original.power=21;
        other.route=L"mouse-B";other.power=21;
        const auto matches=[&]{return nativeDesktopMouseSameRoute(3,81,21,original);};
        bind(L"mouse-a");
        verify(matches() && matches() && !nativeDesktopMouseSameRoute(3,81,21,other),"route hit is case insensitive and request local");
        verify(!nativeDesktopMouseSameRoute(4,81,21,original) && !nativeDesktopMouseSameRoute(3,82,21,original) &&
            !nativeDesktopMouseSameRoute(3,81,22,original),"invalid slot, identity and power cannot use prior route");
        g_xinputSlotIdentityResolvedEpoch[3]=80;
        verify(!matches(),"stale slot resolution cannot reuse a hit");
        g_xinputSlotIdentityResolvedEpoch[3]=81;
        bind(L"",ProbeKind::Unknown);
        verify(!matches(),"unknown binding never reuses a positive check");
        bind(L"mouse-a");verify(matches(),"proved same route can recover");
        bind(L"mouse-b");
        verify(!matches() && !matches() && nativeDesktopMouseSameRoute(3,81,21,other),"new occupant invalidates cached positive and negative");
        bind(L"mouse-a",ProbeKind::Virtual);verify(!matches(),"virtual endpoint cannot inherit physical route");
        bind(L"",ProbeKind::Physical,false);verify(!matches(),"legacy fallback cannot inherit a physical binding");
        bind(L"mouse-a");verify(matches(),"rebound physical route succeeds");
        slot.disconnect();verify(!matches(),"disconnected route cannot use prior check");
        g_xinputSlotIdentityResolvedEpoch[3]=0;
    }
    auto deliver=[] {auto work=std::exchange(queued,{});if(work)work();};
    auto publish=[](const NativeGameValveSnapshot& value){g_gameValveObservation.store(std::make_shared<const NativeGameValveSnapshot>(value));};
    NativeGameValveSnapshot noGame;
    g_desktopMousePower.generation=21;
    g_desktopMousePower.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    g_desktopMouseContext.window=observedWindow;g_desktopMouseContext.pid=observedPid;
    g_desktopMouseContext.desktopBoundary=1;g_desktopMouseContext.desktopInventory=31;
    g_desktopMouseContext.desktopSafety=g_desktopMouseSafety.load();
    g_desktopMouseContext.rulesEpoch=11;
    g_desktopMouseContext.identityKnown=true;g_desktopMouseContext.classificationKnown=true;
    const auto gameClear=[&]{
        const auto proof=g_gameValveObservation.load();
        return desktopMouseGameClear(proof.get(),modeledTick,g_desktopMouseContext.rulesEpoch,
            g_desktopMousePower.generation,g_desktopMouseContext.desktopInventory);
    };
    verify(!gameClear(),"no snapshot cannot qualify an empty game inventory");
    g_desktopMouseContext.desktop=true;g_desktopMouseContext.pointerOnly=true;
    verify(!desktopMouseCurrent(),"no Deck proof denies even a bound Start menu route");
    const auto deckToken=g_desktopMouseDeckProof.readToken();
    const auto deckPower=desktopMouseDeckPower(g_desktopMousePower);
    verify(g_desktopMouseDeckProof.publish(deckToken,ymcc::desktopMouse::DeckState::Clear,modeledTick,deckPower),
        "a fresh Deck proof can bind the current desktop context");
    g_desktopMouseContext.desktopDeckToken=deckToken;
    publish(noGame);
    verify(gameClear(),"empty proof uses qualification rules, not positive target rules");
    verify(desktopMouseCurrent(),"fresh Deck proof admits output for the bound context");
    auto unclassified=g_desktopMouseContext;
    unclassified.desktop=false;unclassified.classificationKnown=false;unclassified.compatibilityDesktop=true;
    verify(!ymcc::mousePolicy::decide(ymcc::mousePolicy::Mode::Auto,unclassified).on,
        "an unclassified new desktop app cannot start Auto despite fresh inventory");
    auto value=noGame;value.discoveryState=NativeGameDiscoveryState::Pending;publish(value);
    verify(!gameClear(),"pending proof cannot establish an empty inventory");
    value=noGame;value.game.pid=55;publish(value);
    verify(!gameClear(),"a background game invalidates the empty proof even if other fields match");
    publish(noGame);observedWindow=11;verify(!desktopMouseFocusCurrent(g_desktopMouseContext),"new foreground cannot use the old bound route");observedWindow=10;
    observedPid=21;verify(!desktopMouseFocusCurrent(g_desktopMouseContext),"reused window with different owner rejects the old bound route");observedPid=20;
    sleepCurrent=false;verify(!desktopMouseCurrent(),"sleep cancels output");sleepCurrent=true;
    {
        const DesktopMouseDeckChange change(g_desktopMouseDeckProof,true);
        verify(!desktopMouseCurrent(),"Steam Deck ownership transition cancels output");
    }
    g_desktopMouseContext.desktopDeckToken=g_desktopMouseDeckProof.readToken();
    verify(g_desktopMouseDeckProof.publish(g_desktopMouseContext.desktopDeckToken,ymcc::desktopMouse::DeckState::Clear,modeledTick,deckPower),
        "a new Deck proof does not reuse the retired token");
    g_desktopMouseSummonUntil=101;verify(!desktopMouseCurrent(),"summon fences output before presentation");g_desktopMouseSummonUntil=0;
    g_desktopMouseBoundary=2;verify(!desktopMouseCurrent(),"obsolete lease cannot emit");g_desktopMouseBoundary=1;
    ++g_desktopMouseContext.rulesEpoch;verify(!gameClear(),"new rules invalidate the old empty proof");--g_desktopMouseContext.rulesEpoch;
    ++ymcc::gameInventory::invalidation;value=noGame;++value.qualificationInventory;publish(value);
    verify(!gameClear(),"new inventory proof cannot qualify the old inventory epoch");
    --ymcc::gameInventory::invalidation;publish(noGame);
    modeledTick=30100;verify(!gameClear(),"old game observation expires without another read");modeledTick=100;

    using namespace ymcc::desktopMouse;
    const Source xbox{71,0,Xbox,81,21,1};
    const auto xboxSerial=g_desktopMouseSourceFence.publish(xbox,true);
    const Frame xboxFrame{{},xbox,100,1,true,xboxSerial};
    const auto dispatch=[&](const Event& event){return desktopMouseDispatch(event,xboxFrame);};
    const Event move{Event::Move,0,12,1},click{Event::Down,LeftClick},scroll{Event::Wheel,0,0,1},key{Event::Down,Backspace};
    if(argc>1){
        verify(argc==2&&std::string_view(argv[1])=="--virtual-handoff","known fixture selection");
        for(const auto action:{LeftClick,RightClick}){
            g_desktopMouseContext.desktopBoundary=g_desktopMouseBoundary.load();
            g_desktopMouseContext.desktopSafety=g_desktopMouseSafety.load();
            g_desktopMouseFeeding.store(true);
            Mapper mapper;
            auto profile=ymcc::desktopMouse::defaults();profile.buttons[0]=action;
            auto frame=xboxFrame;
            const auto before=injected.size();
            verify(mapper.frame(frame,profile,false,dispatch),"neutral physical source arms desktop mapper");
            frame.pad.wButtons=XINPUT_GAMEPAD_A;
            verify(mapper.frame(frame,profile,false,dispatch)&&injected.size()==before+1&&injected.back().action==action,
                   "physical press has one mouse down before handoff");
            inputHostBeginBuildPersona("elite");
            verify(g_desktopMouseTakeover.view().owned()&&!desktopMouseCurrent(),"Xbox build revokes live desktop lease");
            verify(!dispatch(click)&&!dispatch(move)&&!dispatch(scroll)&&injected.size()==before+1,
                   "revoked lease emits no additional down, move or wheel");
            verify(mapper.reset(dispatch)&&mapper.reset(dispatch)&&injected.size()==before+2&&
                   injected.back().kind==Event::Up&&injected.back().action==action,"one matching up survives revocation");
            inputHostSetBoundPersona("elite");inputHostEndBuildPersona();
            verify(g_desktopMouseTakeover.view().owned()&&!desktopMouseCurrent(),"bound Xbox owns stream after build ends");
            inputHostClearBoundPersona();
            verify(!g_desktopMouseTakeover.view().owned()&&!desktopMouseCurrent()&&!dispatch(click),"unbinding does not rearm the lease");
        }
        // SD 1011908: the configured target may be off while Elite is still bound.
        g_desktopMouseContext.desktopBoundary=g_desktopMouseBoundary.load();
        g_desktopMouseContext.desktopSafety=g_desktopMouseSafety.load();
        g_desktopMouseContext.pointerOnly=false;
        hit=hwnd(30);
        ymcc::neptune_source::publishedRevision=111;
        const Source deckSource{71,4,NeptuneHid,81,21,111};
        const auto serial=g_desktopMouseSourceFence.publish(deckSource,true);
        const Frame deckFrame{{},deckSource,modeledTick,g_desktopMouseBoundary.load(),true,serial};
        verify(desktopMouseSourceCurrent(deckFrame)&&desktopMouseCurrent(),"physical Deck starts with current proofs");
        const auto wakes=g_mousePolicy.wakes;
        inputHostBeginBuildPersona("dualsense-edge");
        inputHostSetBoundPersona("dualsense-edge");inputHostEndBuildPersona();
        inputHostBeginBuildPersona("elite");inputHostClearBoundPersona();
        verify(g_desktopMouseTakeover.view().owned()&&!desktopMouseDispatch(click,deckFrame),
            "building Elite keeps Neptune fenced when PS unbinds");
        inputHostSetBoundPersona("elite");inputHostEndBuildPersona();
        g_desktopMouseVirtualRequested=false;
        for(unsigned i=0;i<4096;++i)desktopMouseUpdateVirtualOwnerLocked();
        verify(g_desktopMouseTakeover.view().owned()&&!desktopMouseDispatch(move,deckFrame)&&g_mousePolicy.wakes==wakes+1,
            "disabled setting cannot release retained Elite or repeat wakes");
        inputHostClearBoundPersona();
        verify(!g_desktopMouseTakeover.view().owned()&&g_mousePolicy.wakes==wakes+2&&!desktopMouseCurrent(),
            "final unbind wakes policy once without restoring obsolete context");
        inputHostClearBoundPersona();
        verify(g_mousePolicy.wakes==wakes+2,"duplicate unbind stays quiet");
        ymcc::neptune_source::publishedRevision=112;
        verify(!desktopMouseSourceCurrent(deckFrame),"old physical revision cannot drive resumed mouse");
        // Model policy successfully requalifying the foreground after unbind.
        g_desktopMouseContext.desktopBoundary=g_desktopMouseBoundary.load();
        g_desktopMouseContext.desktopSafety=g_desktopMouseSafety.load();
        g_desktopMouseFeeding=true;
        g_desktopMouseFeedSession.fetch_add(2);
        g_desktopMouseArmedAt=++modeledTick;
        const auto resumed=[&](WORD buttons,std::uint64_t revision){
            ymcc::neptune_source::Sample sample{++modeledTick,21,revision,71,81};
            desktopMouseSampleCostBoundary(0,true,"neptune-hid",XINPUT_GAMEPAD{buttons},{},modeledTick,true,
                21,71,81,0,false,false,sample);
            desktopMousePump();
        };
        const auto beforeResume=injected.size();
        resumed(XINPUT_GAMEPAD_A,111);resumed(XINPUT_GAMEPAD_A,112);
        verify(injected.size()==beforeResume,"retired or held press does not replay across handoff");
        resumed(0,112);resumed(XINPUT_GAMEPAD_A,112);resumed(0,112);
        verify(injected.size()==beforeResume+2 && injected[beforeResume].kind==Event::Down &&
               injected.back().kind==Event::Up,"new neutral and press after handoff yield one complete click");
        std::cout<<"DESKTOP_MOUSE_VIRTUAL_HANDOFF_CHECKS="<<checks<<'\n';return 0;
    }
    verify(dispatch(move)==1&&moves==1&&injected.empty()&&cursor.x==-88&&hitPoint.x==cursor.x,
        "Start11 movement positions cursor at the checked destination without SendInput");
    verify(!dispatch(key)&&injected.empty(),"Start11 never receives mapped Backspace");
    verify(dispatch(click)==1&&dispatch(scroll)==1&&injected.size()==2,
        "Start11 may still receive intentional click and wheel");
    verify(cursorInfoReads==0&&cursorWakePackets==0,"Start11 position, click and wheel do not sample or wake the cursor");
    g_desktopMouseContext.pointerOnly=false;
    cursorFlags=CURSOR_SHOWING|CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
    hit=hwnd(99);
    verify(!dispatch(move)&&cursorWakePackets==0,"touch suppression cannot route a wake packet to a foreign game window");
    hit=hwnd(30);
    const POINT wakeTarget{cursor.x+move.x,cursor.y+move.y};
    const auto wokeSuppressed=dispatch(move);
    if(!wokeSuppressed||cursorWakePackets!=1||cursor.x!=wakeTarget.x||cursor.y!=wakeTarget.y){
        std::cerr<<"suppressed dispatch="<<wokeSuppressed<<" reads="<<cursorInfoReads<<" wakes="<<cursorWakePackets
            <<" moves="<<moves<<" cursor="<<cursor.x<<','<<cursor.y<<" target="<<wakeTarget.x<<','<<wakeTarget.y<<'\n';
    }
    verify(wokeSuppressed&&cursorWakePackets==1&&cursor.x==wakeTarget.x&&cursor.y==wakeTarget.y,
        "suppressed cursor gets a bounded mouse wake at the exact checked pixel on the left monitor");
    verify(dispatch(move)&&dispatch(move)&&moves==3&&cursorWakePackets==1&&cursorInfoReads==1,
        "continued suppression allows checked positioning without repeat wake or visibility reads");
    cursorFlags=0;++g_desktopMouseCursorEpoch;
    verify(dispatch(move)&&moves==4&&cursorWakePackets==1,"known hidden cursor can move while wake confirmation is pending");
    cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
    verify(dispatch(move)&&moves==5&&cursorInfoReads==3,"show event restores ordinary movement");
    g_desktopMouseContext.pointerOnly=true;
    moves=1;
    guiFlags=GUI_INMENUMODE|GUI_POPUPMENUMODE;menuOwner=hwnd(10);activePopup=capture=hit=hwnd(60);
    verify(dispatch(move)&&moves==2,"verified same-thread Win32 popup continues receiving movement");
    activePopup=capture=hit=hwnd(61);
    verify(!dispatch(move)&&moves==2,"same-process popup in another thread is not trusted");
    activePopup=capture=hit=hwnd(60);menuOwner=hwnd(99);
    verify(!dispatch(move)&&moves==2,"foreign menu owner does not override active window validation");
    activePopup=capture=menuOwner=nullptr;guiFlags=0;moves=1;
    hit=hwnd(99);
    verify(!dispatch(move)&&!dispatch(click)&&!dispatch(scroll)&&moves==1&&injected.size()==2,
        "hovered unclassified game gets no move, click or wheel with shell still foreground");
    hit=hwnd(30);hitRoot=hwnd(99);
    verify(!dispatch(click),"shell-owned child embedded in unsafe root cannot be clicked");hitRoot=hwnd(10);
    focus=hwnd(99);
    verify(!dispatch(scroll),"wheel denied if alternative focus route is unsafe");focus=hwnd(30);
    capture=hwnd(99);
    verify(!dispatch(click)&&!dispatch(move),"foreign capture cannot receive click or drag");capture=hwnd(30);
    hit=hwnd(99);
    verify(!dispatch(move),"shell capture does not allow a drag across the game");
    hit=hwnd(30);capture=nullptr;
    hasMonitor=false;verify(!dispatch(move),"display gaps do not receive movement");hasMonitor=true;
    advancingCursor=true;verify(!dispatch(click),"moving physical cursor cancels stale click");advancingCursor=false;
    guiReady=false;verify(!dispatch(click),"unavailable routing receipt fails closed");guiReady=true;
    revokeAtHit=true;verify(!dispatch(click),"new foreground between hit test and dispatch fails closed");
    observedWindow=10;revokeAtHit=false;
    remapAtHit=true;verify(!dispatch(click),"late remap after the hit test revokes physical-source authorization");
    remapAtHit=false;--g_xinputSlotIdentityEpoch;
    const auto outputCount=injected.size();
    for(const unsigned id:{50u,51u,52u,53u,55u}){
        cursor={-100,30};hit=hwnd(id);
        verify(dispatch(move)==1&&cursor.x==-88&&injected.size()==outputCount,
            "Start menu approach can position the cursor over verified desktop chrome without SendInput");
        verify(!dispatch(click)&&!dispatch(scroll)&&injected.size()==outputCount,
            "desktop chrome approach never routes clicks or wheel away from the Start menu");
    }
    hit=hwnd(54);verify(!dispatch(move),"Explorer file windows are not Start menu approach surfaces");
    hit=hwnd(56);verify(!dispatch(move),"a taskbar class owned by another process is not trusted");
    hit=hwnd(55);shellChildRoot=hwnd(56);verify(!dispatch(move),"foreign root invalidates a shell-owned child");
    shellChildRoot=hwnd(51);shellWindow=nullptr;verify(!dispatch(move),"no shell owner denies the approach");shellWindow=hwnd(50);
    capture=hwnd(30);verify(!dispatch(move),"menu capture denies moving across the shell");capture=nullptr;
    const auto fakeSend=[](const Event&){return 1;};
    auto heldFrame=xboxFrame;
    g_desktopMouseMapper.frame(heldFrame,defaults(),true,fakeSend);
    heldFrame.pad.wButtons=XINPUT_GAMEPAD_A;++heldFrame.tick;
    g_desktopMouseMapper.frame(heldFrame,defaults(),true,fakeSend);
    verify(g_desktopMouseMapper.pointerButtonHeld()&&!dispatch(move),"owned button down denies a drag across shell chrome");
    verify(g_desktopMouseMapper.reset(fakeSend)&&!g_desktopMouseMapper.pointerButtonHeld(),"releasing the owned button restores unheld movement");
    revokeAtHit=true;verify(!dispatch(move),"approach cannot bypass a changed foreground");revokeAtHit=false;observedWindow=10;
    value=noGame;value.game.pid=55;value.game.processCreated=123;
    g_mousePolicyMode=1;
    const auto wakesBeforeGame=g_mousePolicy.wakes;
    nativeValveStoreObservation(value,&noGame);
    verify(g_mousePolicy.wakes==wakesBeforeGame+1&&!gameClear(),"confirmed game wakes Auto and invalidates the empty proof");
    auto gameFocus=g_desktopMouseContext;
    gameFocus.desktopOnly=true;gameFocus.game=true;gameFocus.desktop=false;
    verify(ymcc::mousePolicy::hasConfirmedFocusRelease(ymcc::mousePolicy::Mode::Auto,gameFocus)&&
        !ymcc::mousePolicy::decide(ymcc::mousePolicy::Mode::Auto,gameFocus).on,
        "the focused game cannot acquire a desktop route");
    const auto oldFocus=g_desktopMouseFocusEpoch.load();
    g_desktopMouseContext.desktopFocusEpoch=oldFocus;
    desktopMouseNoteForeground();
    verify(!desktopMouseFocusCurrent(g_desktopMouseContext)&&!dispatch(click),
        "a stale bound desktop route cannot click after foreground changes");
    g_desktopMouseContext.desktopFocusEpoch=g_desktopMouseFocusEpoch.load();
    g_desktopMousePendingFocusSince.reset();
    g_mousePolicyMode=2;publish(noGame);
    g_desktopMouseContext.pointerOnly=false;verify(!dispatch(move),"ordinary desktop mode does not inherit the menu approach");
    g_desktopMouseContext.explorer=true;hit=hwnd(51);
    verify(dispatch(move)&&dispatch(click)&&!dispatch(scroll),"verified Explorer folder can reach and click the taskbar in another process");
    hit=hwnd(54);verify(!dispatch(move)&&!dispatch(click),"Explorer bridge does not authorize other-process file windows");
    g_desktopMouseContext.explorer=false;
    g_desktopMouseContext.pointerOnly=true;hit=hwnd(30);
    --modeledClip.right;cursor.x=98;
    verify(dispatch(move)==1&&cursor.x==99&&hitPoint.x==99,"clipped coordinates are checked before moving");
    g_desktopMouseContext.pointerOnly=false;
    verify(dispatch(key)==1&&injected.back().action==Backspace,"known shell focus receives configured keys");
    ++g_desktopMouseBoundary;
    verify(!dispatch(click)&&dispatch({Event::Up,LeftClick})==1&&injected.back().kind==Event::Up,
        "revocation rejects new input but not owed button release");
    --g_desktopMouseBoundary;
    Mapper mapper;
    Frame frame{{},{1,0,1},100,1,true};const auto profile=defaults();
    verify(mapper.frame(frame,profile,false,dispatch),"neutral arms the production distributor");
    frame.pad.wButtons=XINPUT_GAMEPAD_A;frame.tick+=16;
    verify(mapper.frame(frame,profile,false,dispatch)&&injected.back().kind==Event::Down,"stable shell allows drag start");
    frame.pad.sThumbLY=-32767;frame.tick+=16;hit=hwnd(99);capture=hwnd(30);
    const auto beforeBlockedDrag=moves;
    verify(mapper.frame(frame,profile,false,dispatch)&&moves==beforeBlockedDrag&&mapper.pointerButtonHeld(),
        "unsafe movement is dropped without disarming a held stick or its button release");
    frame.pad.wButtons=0;frame.tick+=16;hit=hwnd(30);
    verify(mapper.frame(frame,profile,false,dispatch)&&moves==beforeBlockedDrag+1&&injected.back().kind==Event::Up,
        "first safe movement and button release proceed without re-centering");

    using ymcc::input::identityRefresh::Kind;
    const auto slot=[&](unsigned number,Kind kind,bool pathProvider){
        auto& entry=g_xinputFeedbackIdentity[number];entry.disconnect();
        (void)entry.observe({pathProvider,true,false,false,pathProvider?L"known-endpoint":L"",kind,81,81,21,21});
        g_xinputSlotIdentityResolvedEpoch[number]=81;
    };
    const auto read=[&](DWORD mask,bool powerKnown=true,unsigned identity=81){
        desktopMouseOfferInput(mask,false,{}, {},modeledTick,powerKnown,21,71,identity,g_desktopMouseFeedSession.load());
    };
    injected.clear();capture=nullptr;hit=hwnd(30);
    slot(0,Kind::Physical,false);read(1);desktopMousePump();
    g_xinputPads[0].wButtons=XINPUT_GAMEPAD_A;read(1);desktopMousePump();
    verify(injected.empty()&&!g_desktopMouseInputActive,"compatibility-only pathless fallback cannot drive the mapper");
    slot(0,Kind::Virtual,true);slot(1,Kind::Physical,true);read(3);desktopMousePump();
    read(3);desktopMousePump();verify(injected.empty(),"held input on a virtual lower slot is never used");
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;read(3);desktopMousePump();
    verify(injected.size()==1&&injected.back().kind==Event::Down,"positive physical Xbox slot wins over a virtual one");
    read(0);read(3);desktopMousePump();
    verify(injected.size()==2&&injected.back().kind==Event::Up,"disconnect and same-slot reconnect release old hold without replay");
    g_xinputPads[1].wButtons=0;read(3);desktopMousePump();
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;read(3);
    ++g_xinputSlotIdentityEpoch;desktopMousePump();
    verify(injected.size()==2,"queued click retired by remap without waiting for the next sample");
    --g_xinputSlotIdentityEpoch;
    g_xinputPads[1].wButtons=0;read(3);desktopMousePump();
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;read(3);
    read(3,false);desktopMousePump();
    verify(injected.size()==2,"unknown power read retires pending input");
    read(3,true,80);desktopMousePump();verify(injected.size()==2,"read started on stale mapping is not restamped with new mapping");
    MsiCanonicalReadProof msi{1,modeledTick,modeledTick,21,91,92,71};
    const XINPUT_GAMEPAD msiPad{XINPUT_GAMEPAD_A};
    desktopMouseOfferInput(0,true,{},msi,modeledTick,true,21,71,81,g_desktopMouseFeedSession.load());desktopMousePump();
    desktopMouseOfferInput(0,true,msiPad,msi,modeledTick,true,21,71,81,g_desktopMouseFeedSession.load());desktopMousePump();
    verify(injected.size()==3&&injected.back().kind==Event::Down,"existing qualified MSI source can drive desktop without Xbox");
    ++g_msiMainSourceRevision;
    desktopMouseOfferInput(0,true,msiPad,msi,modeledTick,true,21,71,81,g_desktopMouseFeedSession.load());desktopMousePump();
    verify(injected.size()==4&&injected.back().kind==Event::Up,"MSI binding retirement pays owned release without stale down");
    --g_msiMainSourceRevision;
    {
        using namespace ymcc::neptune_source;
        Sample deck{modeledTick,21,111,71,81};
        publishedRevision=111;
        const auto sendDeck=[&](const XINPUT_GAMEPAD& input,bool virt=false,bool priority=false){
            desktopMouseSampleCostBoundary(0,true,"neptune-hid",input,{},modeledTick,true,21,71,81,0,priority,virt,deck);
            desktopMousePump();
        };
        const auto baseline=injected.size();
        sendDeck({});sendDeck(msiPad);
        verify(injected.size()==baseline+1&&injected.back().kind==Event::Down,"native Neptune click without XInput");
        publishedRevision=0;sendDeck(msiPad);
        verify(injected.size()==baseline+2&&injected.back().kind==Event::Up,"retired Neptune releases held click");
        publishedRevision=111;
        sendDeck({},true);sendDeck(msiPad,true);
        sendDeck({},false,true);sendDeck(msiPad,false,true);
        deck.tick=modeledTick-51;sendDeck({});sendDeck(msiPad);
        deck.tick=modeledTick;deck.power=20;sendDeck({});sendDeck(msiPad);
        deck.power=21;deck.identity=80;sendDeck({});sendDeck(msiPad);
        deck.identity=81;deck.topology=70;sendDeck({});sendDeck(msiPad);
        verify(injected.size()==baseline+2,"virtual, external priority, expired and previous generation Neptune samples rejected");
        deck.topology=71;sendDeck({});
        const auto quiet=g_mousePolicy.samples,clockBefore=motionClockReads;
        for(unsigned i=0;i<10000;++i)
            desktopMouseSampleCostBoundary(0,true,"neptune-hid",{}, {},modeledTick,true,21,71,81,0,false,false,deck);
        verify(g_mousePolicy.samples==quiet&&motionClockReads==clockBefore,
            "neutral Neptune cache adds no policy wake or high resolution clock read");
        const auto oldCursor=cursor;const auto oldMoves=moves;cursor.x=0;
        XINPUT_GAMEPAD stick{};stick.sThumbLX=28000;
        sendDeck(stick);
        modeledTick+=16;deck.tick=modeledTick;sendDeck(stick);
        verify(moves>oldMoves&&cursor.x>0,"built-in Neptune left stick drives pointer without Xbox");
        sendDeck({});publishedRevision=0;sendDeck({});
        cursor=oldCursor;modeledTick-=16;injected.resize(baseline);
    }
    {
        const auto baseline=injected.size();
        auto dual=[&](XINPUT_GAMEPAD input,unsigned revision,bool external=false){
            ymcc::sonydual::sample={input,modeledTick,revision};
            desktopMouseSampleCostBoundary(0,false,"none",{}, {},modeledTick,true,21,71,81,0,external);
            desktopMousePump();
        };
        dual({},32);dual(msiPad,32);
        verify(injected.size()==baseline+1&&injected.back().kind==Event::Down,"Sony Dual click without XInput");
        dual(msiPad,0);
        verify(injected.size()==baseline+2&&injected.back().kind==Event::Up,"Sony Dual disconnect pays held release");
        dual({},33,true);dual(msiPad,33,true);dual({},0);
        verify(injected.size()==baseline+2,"Sony Dual cannot steal another external source");
        injected.resize(baseline);
    }
    // Stable connected-neutral samples never notify the policy worker repeatedly.
    g_xinputPads[1].wButtons=0;read(3);desktopMousePump();
    const auto beforeIdle=g_mousePolicy.samples;
    const auto beforeIdleClock=motionClockReads;
    for(unsigned i=0;i<10000;++i)read(3);
    verify(g_mousePolicy.samples==beforeIdle&&motionClockReads==beforeIdleClock,
        "qualified neutral sampler adds neither a wake nor a high-resolution clock read over 10000 frames");

    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;
    read(3);desktopMousePump();
    verify(injected.size()==5&&injected.back().kind==Event::Down,"armed source owns a button before the power boundary");
    const auto oldSession=g_desktopMouseFeedSession.load();
    const auto previousContext=g_desktopMouseContext;
    sleepCurrent=false;desktopMouseBoundary();desktopMousePump();
    verify(!g_desktopMouseFeeding&&injected.size()==6&&injected.back().kind==Event::Up,
        "power cancellation closes the feed and releases an owned button");
    sleepCurrent=true;
    g_desktopMouseContext=previousContext;
    g_desktopMouseContext.desktopBoundary=g_desktopMouseBoundary.load();
    g_desktopMouseContext.desktopSafety=g_desktopMouseSafety.load();
    g_desktopMouseArmedAt=modeledTick;
    g_desktopMouseFeedSession.fetch_add(2);
    g_desktopMouseFeeding=true;
    g_xinputPads[1].wButtons=0;
    const auto wakeAtResume=g_mousePolicy.samples;
    desktopMouseOfferInput(3,false,{}, {},modeledTick,true,21,71,81,oldSession);
    desktopMouseOfferInput(3,false,{}, {},modeledTick,true,21,71,81,0);
    verify(g_mousePolicy.samples==wakeAtResume,"late reads from the retired or disabled session cannot queue even at the same tick");
    --modeledTick;read(3);++modeledTick;
    verify(g_mousePolicy.samples==wakeAtResume,"cached neutral preceding the arm time cannot consume the new session's first edge");
    read(3);desktopMousePump();
    verify(g_mousePolicy.samples==wakeAtResume+1,"a fresh identical neutral queues exactly once");
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;read(3);desktopMousePump();
    verify(injected.size()==7&&injected.back().kind==Event::Down,"first fresh press after neutral survives resume");
    g_xinputPads[1].wButtons=0;read(3);desktopMousePump();
    verify(injected.size()==8&&injected.back().kind==Event::Up,"first fresh release settles the press");

    const auto unboundContext=g_desktopMouseContext;
    g_desktopMouseContext.pointerOnly=true;
    g_desktopMouseContext.desktopFocusEpoch=g_desktopMouseFocusEpoch.load();
    hit=hwnd(99);g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;read(3);
    g_xinputPads[1].wButtons=0;read(3);desktopMousePump();
    verify(injected.size()==8,"blocked target receives no queued click");
    hit=hwnd(30);g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;read(3);desktopMousePump();
    verify(injected.size()==9&&injected.back().kind==Event::Down,"neutral later in the rejected batch re-arms the next valid press");
    g_desktopMouseContext=unboundContext;
    verify(desktopMouseDeadline()!=std::chrono::steady_clock::time_point::max(),"active source supplies a worker deadline");
    modeledTick+=399;desktopMousePump();
    verify(injected.size()==9&&desktopMouseSilenceRemainingMs()==1,"silence cannot release before the deadline");
    ++modeledTick;desktopMousePump();
    verify(injected.size()==10&&injected.back().kind==Event::Up&&!g_desktopMouseFeeding,
        "input silence at 400 ms releases the button and closes the feed");
    verify(desktopMouseDeadline()==std::chrono::steady_clock::time_point::max(),"inactive feed provides no watchdog deadline");
    modeledTick=100;

    const auto store=[](const NativeGameValveSnapshot& next){
        const auto previous=g_gameValveObservation.load();nativeValveStoreObservation(next,previous.get());
    };
    publish(noGame);
    g_desktopMouseContext=previousContext;
    g_desktopMouseContext.desktopBoundary=g_desktopMouseBoundary.load();
    g_desktopMouseContext.desktopSafety=g_desktopMouseSafety.load();
    g_desktopMouseArmedAt.store(100);
    g_desktopMouseFeedSession.fetch_add(2);
    g_desktopMouseFeeding.store(true);
    g_xinputPads[1]={};read(2);desktopMousePump();
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;read(2);desktopMousePump();
    verify(injected.size()==11&&injected.back().kind==Event::Down,"held input before pending publication");
    const auto boundary=g_desktopMouseBoundary.load();
    const auto samples=g_mousePolicy.samples;
    const auto publicationWakes=g_mousePolicy.wakes;
    value=noGame;++value.generation;store(value);
    verify(g_desktopMouseBoundary==boundary&&g_mousePolicy.samples==samples,"empty heartbeat keeps desktop admission");
    value.discoveryState=NativeGameDiscoveryState::Pending;value.qualificationObservedAt=0;store(value);
    verify(g_desktopMouseBoundary==boundary&&g_mousePolicy.samples==samples&&!gameClear(),
        "same-generation pending cannot qualify empty inventory or impersonate a hard boundary");
    store(value);
    verify(g_mousePolicy.wakes==publicationWakes,"repeat pending is not a confirmed-game wake");
    desktopMouseBoundary();
    desktopMousePump();
    verify(g_desktopMouseBoundary==boundary+1&&injected.size()==12&&injected.back().kind==Event::Up&&!g_desktopMouseFeeding,
        "a real hard boundary with pending inventory releases the held input");
    publish(noGame);g_mousePolicyMode=1;
    const auto beforePositive=g_mousePolicy.wakes;
    value=noGame;value.game.pid=55;value.game.processCreated=123;store(value);
    verify(g_mousePolicy.wakes==beforePositive+1&&g_desktopMouseBoundary==boundary+1,
        "confirmed game wakes Auto without publishing a synthetic hard boundary");
    store(value);
    verify(g_mousePolicy.wakes==beforePositive+1,"repeated confirmed game identity does not duplicate the wake");
    publish(noGame);value=noGame;++value.qualificationInventory;store(value);
    verify(!desktopMouseGameClear(&value,modeledTick,11,21,31)&&g_desktopMouseBoundary==boundary+1,
        "changed inventory cannot qualify the old epoch or impersonate retirement");
    desktopMousePump();publish(noGame);store(value);
    verify(!g_desktopMouseFeeding&&g_desktopMouseBoundary==boundary+1,"publication alone cannot reopen a closed feed");
    g_mousePolicyMode=2;

    publish(noGame);
    const auto armFocusCase=[&](bool pointerOnly){
        g_desktopMouseContext=previousContext;
        g_desktopMouseContext.pointerOnly=pointerOnly;
        g_desktopMouseContext.desktopBoundary=g_desktopMouseBoundary.load();
        g_desktopMouseContext.desktopSafety=g_desktopMouseSafety.load();
        g_desktopMouseContext.desktopFocusEpoch=g_desktopMouseFocusEpoch.load();
        g_desktopMouseContext.window=observedWindow;g_desktopMouseContext.pid=observedPid;
        g_desktopMouseArmedAt.store(modeledTick);
        g_desktopMouseFeedSession.fetch_add(2);
        g_desktopMouseFeeding.store(true);
    };
    for(const bool mouse:{true,false}){
        const WORD button=mouse?XINPUT_GAMEPAD_A:XINPUT_GAMEPAD_B;
        const auto action=mouse?LeftClick:Backspace;
        armFocusCase(mouse);
        const auto before=injected.size();
        g_xinputPads[1].wButtons=0;read(2);desktopMousePump();
        g_xinputPads[1].wButtons=button;read(2);desktopMousePump();
        verify(injected.size()==before+1&&injected.back().kind==Event::Down&&injected.back().action==action,
            "desktop owns a mapped mouse or keyboard hold");
        const auto oldBoundary=g_desktopMouseBoundary.load();
        const auto oldReturns=nativeReturns;
        if(mouse)observedWindow=11;else observedPid=21;
        desktopMouseNoteForeground();
        auto excluded=g_desktopMouseContext;
        excluded.window=observedWindow;excluded.pid=observedPid;
        excluded.desktopFocusEpoch=g_desktopMouseFocusEpoch.load();
        excluded.desktopOnly=true;excluded.desktop=false;excluded.game=true;
        g_mousePolicyMode=1;
        desktopMouseObserveFocusVerdict(excluded);
        verify(ymcc::mousePolicy::hasConfirmedFocusRelease(g_mousePolicy.current(),excluded)&&
            g_desktopMouseFeeding&&injected.size()==before+1&&nativeReturns==oldReturns,
            "confirmed game observation leaves release to the provider action");
        verify(desktopMouseStopAndReturn(true)&&injected.size()==before+2&&injected.back().kind==Event::Up&&
            injected.back().action==action&&!g_desktopMouseFeeding&&g_desktopMouseBoundary==oldBoundary&&nativeReturns==oldReturns+1,
            "provider stop settles the held input and returns the lease exactly once");
        g_mousePolicyMode=2;
        observedWindow=10;observedPid=20;
        armFocusCase(mouse);read(2);desktopMousePump();
        verify(injected.size()==before+2,"a still-held physical input cannot replay after returning to desktop");
        g_xinputPads[1].wButtons=0;read(2);desktopMousePump();
        g_xinputPads[1].wButtons=button;read(2);desktopMousePump();
        verify(injected.size()==before+3&&injected.back().kind==Event::Down&&injected.back().action==action,
            "neutral followed by a new press re-arms desktop input");
        desktopMouseDisarm();
    }

    for(const WORD button:std::array<WORD,2>{XINPUT_GAMEPAD_A,XINPUT_GAMEPAD_X}){
        const auto action=button==XINPUT_GAMEPAD_A?LeftClick:RightClick;
        g_xinputPads[1]={};cursor={-200,30};
        armFocusCase(false);read(2);desktopMousePump();
        const auto step=[&]{modeledTick+=16;read(2);desktopMousePump();};
        g_xinputPads[1].sThumbLX=32767;
        const auto initialMoves=moves;
        step();verify(moves==initialMoves+1,"JoyXoff starts left-stick motion before the click");
        const auto outputs=injected.size();
        g_xinputPads[1].wButtons=button;step();
        verify(injected.size()==outputs+1&&injected.back().kind==Event::Down&&injected.back().action==action,
            "the selected click is down while the stick remains pushed");
        if(button==XINPUT_GAMEPAD_X){
            // A same-thread context menu becomes active after right-click.
            g_xinputPads[1].wButtons=0;step();
            guiFlags=GUI_INMENUMODE|GUI_POPUPMENUMODE;menuOwner=hwnd(10);activePopup=capture=hit=hwnd(60);
            const auto popupMoves=moves;step();
            verify(moves==popupMoves+1&&injected.size()==outputs+2&&injected.back().kind==Event::Up&&
                injected.back().action==RightClick,"right-up settles and an active context menu still accepts the pushed stick");
            guiFlags=0;menuOwner=activePopup=capture=nullptr;hit=hwnd(30);
            g_xinputPads[1].wButtons=button;step();
        }
        const auto beforeFocus=injected.size();
        observedWindow=11;hitRoot=hwnd(11);desktopMouseNoteForeground();
        auto next=g_desktopMouseContext;
        next.window=observedWindow;next.desktopFocusEpoch=g_desktopMouseFocusEpoch.load();
        const auto session=g_desktopMouseFeedSession.load();
        using ymcc::mousePolicy::FocusRebind;
        verify(desktopMouseRebindFocus(next,[]{return false;})==FocusRebind::Rejected&&g_desktopMouseContext.window==10,
            "retired foreground verdict cannot replace the current route");
        verify(desktopMouseRebindFocus(next,[]{return true;})==FocusRebind::Rebound&&g_desktopMouseContext.window==11&&
            g_desktopMouseFeeding&&g_desktopMouseFeedSession==session&&injected.size()==beforeFocus,
            "allowed Explorer foreground rebind preserves the feed and the held click");
        const auto afterFocus=moves;
        step();step();
        verify(moves>afterFocus&&injected.size()==beforeFocus,
            "fresh Explorer context continues the pushed stick without replaying the held click");
        g_xinputPads[1].wButtons=0;step();
        verify(injected.size()==beforeFocus+1&&injected.back().kind==Event::Up&&injected.back().action==action,
            "physical neutral releases the existing click after a warm rebind");
        g_xinputPads[1].wButtons=button;step();
        verify(injected.size()==beforeFocus+2&&injected.back().kind==Event::Down&&injected.back().action==action,
            "the next intentional click works without re-centering the stick");
        desktopMouseDisarm();observedWindow=10;hitRoot=hwnd(10);
    }

    g_xinputPads[1]={};cursor={-200,30};
    armFocusCase(true);read(2);desktopMousePump();
    g_xinputPads[1].sThumbLX=32767;modeledTick+=16;read(2);desktopMousePump();
    const auto beforeDenied=injected.size(),beforeDeniedMove=static_cast<std::size_t>(moves);
    hit=hwnd(99);g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;modeledTick+=16;read(2);desktopMousePump();
    hit=hwnd(30);modeledTick+=16;read(2);desktopMousePump();
    verify(injected.size()==beforeDenied&&moves==beforeDeniedMove+1,
        "a denied right-click never retries on a different target or latches a pushed stick");
    DesktopMouseFocusResume deniedResume;
    deniedResume.pointer=g_desktopMouseMapper.pointerContinuation();
    deniedResume.safety=g_desktopMouseContext.desktopSafety;
    deniedResume.inventory=g_desktopMouseContext.desktopInventory;
    deniedResume.rules=g_desktopMouseContext.rulesEpoch;
    deniedResume.deckToken=g_desktopMouseContext.desktopDeckToken;
    deniedResume.power=desktopMouseDeckPower(g_desktopMousePower);
    deniedResume.retiredAt=modeledTick;
    verify(desktopMouseFocusCanResume(deniedResume,g_desktopMouseContext,deniedResume.power,modeledTick),
        "delivered pointer motion is eligible for continuation before the safety boundary");
    observedWindow=11;hitRoot=hwnd(11);desktopMouseNoteForeground();
    desktopMouseBoundary();desktopMousePump();armFocusCase(true);
    verify(!desktopMouseFocusCanResume(deniedResume,g_desktopMouseContext,deniedResume.power,modeledTick),
        "a hard boundary rejects the otherwise eligible continuation");
    desktopMouseResumePointer(deniedResume,modeledTick);
    const auto afterHardBoundary=moves;
    for(int i=0;i<2;++i){modeledTick+=16;read(2);desktopMousePump();}
    verify(moves==afterHardBoundary,"a safety boundary prevents motion continuation even after fresh desktop admission");
    desktopMouseDisarm();g_xinputPads[1]={};observedWindow=10;hitRoot=hwnd(10);

    const auto beforeExpiryTick=modeledTick;
    const auto expiryTick=noGame.qualificationObservedAt+ymcc::mousePolicy::DesktopGameProofMaxAgeMs;
    modeledTick=expiryTick-1;
    armFocusCase(true);
    const auto publishDeckClear=[&](ULONGLONG at){
        const auto token=g_desktopMouseDeckProof.readToken();
        verify(g_desktopMouseDeckProof.publish(token,DeckState::Clear,at,desktopMouseDeckPower(g_desktopMousePower)),
            "fixture publishes a current Deck proof");
    };
    publishDeckClear(modeledTick);
    g_xinputPads[1].wButtons=0;read(2);desktopMousePump();
    using DeadlineClock=std::chrono::steady_clock;
    verify(desktopMouseDeadline()==DeadlineClock::time_point::max(),"an expiring proof alone adds no neutral or idle deadline");
    const auto beforeExpiry=injected.size();
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;read(2);desktopMousePump();
    verify(injected.size()==beforeExpiry+1&&injected.back().kind==Event::Down&&injected.back().action==RightClick,
        "right button is admitted just before proof expiry");
    verify(desktopMouseDeadline()>DeadlineClock::now()+std::chrono::milliseconds(1),
        "the worker waits for input silence, not empty game proof expiry");
    const auto expiryWakes=g_mousePolicy.samples;
    ++modeledTick;read(2);
    verify(g_mousePolicy.samples==expiryWakes,"continued physical hold adds no mailbox wake at proof expiry");
    desktopMousePump();
    verify(!gameClear()&&g_desktopMouseFeeding&&injected.size()==beforeExpiry+1,
        "empty game proof expiry does not itself revoke output authority");
    const auto deckExpiry=modeledTick+DeckProof::MaxAgeMs;
    publishDeckClear(modeledTick);
    for(;modeledTick<deckExpiry;){
        modeledTick+=std::min<ULONGLONG>(100,deckExpiry-modeledTick);
        read(2);desktopMousePump();
    }
    verify(injected.size()==beforeExpiry+2&&injected.back().kind==Event::Up&&injected.back().action==RightClick&&
        !g_desktopMouseFeeding,"Deck output proof expiry releases the held button despite continuous input");
    auto renewed=noGame;renewed.qualificationObservedAt=modeledTick;publish(renewed);
    publishDeckClear(modeledTick);
    armFocusCase(true);read(2);desktopMousePump();
    verify(injected.size()==beforeExpiry+2,"fresh proof cannot replay a still-held physical button");
    g_xinputPads[1].wButtons=0;read(2);desktopMousePump();
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;read(2);desktopMousePump();
    verify(injected.size()==beforeExpiry+3&&injected.back().kind==Event::Down,"neutral and a new press restore right click");
    desktopMouseDisarm();
    modeledTick=beforeExpiryTick;publish(noGame);publishDeckClear(modeledTick);

    armFocusCase(true);
    g_xinputPads[1].wButtons=0;read(2);desktopMousePump();
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;read(2);desktopMousePump();
    const auto launchOutputs=injected.size();
    verify(injected.back().kind==Event::Down&&injected.back().action==RightClick,"right button is held before a background launch");
    const auto launchWakes=g_mousePolicy.wakes;
    g_mousePolicyMode=0;desktopMouseGameStartupHint(11,true);g_mousePolicyMode=2;
    desktopMouseGameStartupHint(11,false);
    desktopMouseGameStartupHint(12,true);
    verify(desktopMouseCurrent()&&!ymcc::processInventory::processInvalidations&&g_mousePolicy.wakes==launchWakes,
        "off mode, ordinary windows and retired game rules do not start a new game refresh");
    const auto startupGameClear=[&]{
        const auto proof=g_gameValveObservation.load();
        return desktopMouseGameClear(proof.get(),modeledTick,11,21,ymcc::gameInventory::invalidation.load());
    };
    g_mousePolicyMode=1;
    desktopMouseGameStartupHint(11,true);
    desktopMouseGameStartupHint(11,true);
    verify(!startupGameClear()&&desktopMouseCurrent()&&ymcc::processInventory::processInvalidations==1&&g_mousePolicy.wakes==launchWakes+1,
        "recognized background launch retires an otherwise valid empty receipt once");
    verify(desktopMouseStopAndReturn(true),"the provider stop settles the launch scenario");
    verify(injected.size()==launchOutputs+1&&injected.back().kind==Event::Up&&injected.back().action==RightClick&&
        !g_desktopMouseFeeding,"the provider stop releases the held right button");
    verify(!startupGameClear(),"the pre-launch proof cannot qualify the new inventory");
    auto postLaunch=noGame;++postLaunch.qualificationInventory;
    publish(postLaunch);
    verify(startupGameClear(),"a post-launch empty proof qualifies the new inventory");
    verify(!ymcc::gameInventory::invalidateIfCurrent(noGame.qualificationInventory)&&
        !ymcc::gameInventory::invalidateIfCurrent((std::numeric_limits<unsigned long long>::max)())&&
        ymcc::processInventory::processInvalidations==1,"stale or exhausted ticket cannot re-invalidate the shared inventory");
    desktopMouseDisarm();
    ymcc::gameInventory::invalidation=noGame.qualificationInventory;
    publish(noGame);

    const auto pausedInventory=ymcc::gameInventory::invalidation.load();
    const auto pausedWakes=g_mousePolicy.wakes;
    const auto pausedBoundary=g_desktopMouseBoundary.load();
    g_desktopMouseBackendSelected=false;
    verify(!desktopMouseWantsStartupWindowFact(),"another provider does not request mouse-only startup facts");
    desktopMouseGameStartupHint(11,true);
    g_desktopMouseBackendSelected=true;g_powerLifecycle=PowerLifecycle::Suspending;
    verify(!desktopMouseWantsStartupWindowFact(),"suspending does not request desktop startup facts");
    desktopMouseGameStartupHint(11,true);
    g_powerLifecycle=PowerLifecycle::Ready;g_mousePolicyMode=0;
    verify(!desktopMouseWantsStartupWindowFact(),"off mode does not request desktop startup facts");
    desktopMouseGameStartupHint(11,true);
    verify(ymcc::gameInventory::invalidation==pausedInventory&&g_mousePolicy.wakes==pausedWakes,
        "disabled intake does not invalidate an otherwise valid game proof");
    g_mousePolicyMode=1;
    verify(!g_desktopMouseFeeding&&desktopMouseWantsStartupWindowFact(),
        "paused YMCC mouse still requests startup facts before it can re-arm");
    desktopMouseGameStartupHint(11,false);
    verify(ymcc::gameInventory::invalidation==pausedInventory,"ordinary paused-window creation does not retire proof");
    desktopMouseGameStartupHint(11,true);
    desktopMouseGameStartupHint(11,true);
    verify(!g_desktopMouseFeeding&&ymcc::gameInventory::invalidation==pausedInventory+1&&
        g_mousePolicy.wakes==pausedWakes+1&&g_desktopMouseBoundary==pausedBoundary,
        "recognized game launched during pause retires the old proof exactly once");
    verify(!startupGameClear(),"returning from a pause cannot qualify the old inventory proof");
    desktopMouseDisarm();
    ymcc::gameInventory::invalidation=noGame.qualificationInventory;publish(noGame);
    g_mousePolicyMode=2;

    auto launchRules=std::make_shared<NativeGameRulesSnapshot>();
    launchRules->known=true;
    launchRules->configured={L"test-game",L"excluded",L"system-excluded"};
    launchRules->excludes={L"excluded",L"explicit-game"};
    launchRules->whitelist={L"explicit-*"};
    g_gameRulesSnapshot=launchRules;
    const auto launchBoundary=g_desktopMouseBoundary.load();
    const auto launchResult=[]() -> INT_PTR {return 33;};
    for(const auto path:{L"C:\\tools\\ordinary.exe",L"C:\\games\\excluded.exe",L"C:\\games\\system-excluded.exe",L"C:\\games\\test-game.zip"})
        verify(desktopMouseWithExecutableLaunch(path,launchResult)==33&&g_desktopMouseBoundary==launchBoundary,
            "ordinary and excluded executable launches and non-executables keep the desktop session");
    for(const auto provider:{"joyxoff","steamdeck"}){
        backend=provider;
        verify(desktopMouseWithExecutableLaunch(L"Test-Game.exe",launchResult)==33&&g_desktopMouseBoundary==launchBoundary,
            "non-YMCC provider is unaffected by the executable launch guard");
    }
    backend="ymcc";
    armFocusCase(true);
    g_xinputPads[1].wButtons=0;read(2);desktopMousePump();
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;read(2);desktopMousePump();
    const auto beforeDirectLaunch=injected.size();
    verify(beforeDirectLaunch&&injected.back().kind==Event::Down&&injected.back().action==RightClick,
        "right button is owned before the shell dispatch");
    verify(desktopMouseWithExecutableLaunch(L"C:\\Games\\Test-Game.Exe",[&]() -> INT_PTR {
        verify(g_desktopMouseGameLaunches==1&&!startupGameClear(),"configured game blocks empty proof before shell dispatch");
        desktopMousePump();
        verify(g_desktopMouseFeeding&&injected.size()==beforeDirectLaunch,"launch tracking does not fabricate a provider stop");
        const auto captureOffers=offers;
        auto desktop=g_desktopMouseContext;desktop.desktopOnly=true;desktop.desktop=true;desktop.powerReady=true;
        desktopMouseRefreshGameProof(desktop,&noGame,false,g_desktopMousePower);
        verify(offers==captureOffers,"pending launch does not enqueue a game scan");
        verify(desktopMouseWithExecutableLaunch(L"Explicit-Game.exe",[&]() -> INT_PTR {
            verify(g_desktopMouseGameLaunches==2,"whitelist takes priority and overlapping launches both count");
            ++modeledTick;return 33;
        })==33&&g_desktopMouseGameLaunches==1,"inner completion cannot lift the outer launch hold");
        ++modeledTick;return 32;
    })==32&&g_desktopMouseGameLaunches==0,"failed outer dispatch does not leak the gate");
    const auto cutoff=g_desktopMouseGameProofAfterLaunch.load();
    verify(cutoff==modeledTick-1+ymcc::gameInventory::topologyIntervalMs&&!startupGameClear(),
        "successful inner dispatch preserves its whole inventory settling interval");
    modeledTick=cutoff;
    auto directProof=noGame;directProof.qualificationObservedAt=cutoff;publish(directProof);
    verify(!startupGameClear(),"proof at the cutoff cannot establish post-dispatch absence");
    directProof.qualificationObservedAt=++modeledTick;publish(directProof);
    verify(startupGameClear(),"only a new empty proof after the cutoff qualifies the inventory");
    try{
        desktopMouseWithExecutableLaunch(L"Test-Game.exe",[]() -> INT_PTR {throw std::runtime_error("fixture dispatch error");});
        verify(false,"dispatch exception must propagate");
    }catch(const std::runtime_error&){
        verify(!g_desktopMouseGameLaunches&&g_desktopMouseGameProofAfterLaunch==cutoff&&startupGameClear(),
            "throwing dispatch leaves neither an in-flight gate nor a new cutoff");
    }
    desktopMouseDisarm();
    g_desktopMouseGameProofAfterLaunch=0;
    publish(noGame);

    armFocusCase(false);
    publishDeckClear(modeledTick);
    hit=hwnd(30);capture=nullptr;cursor={-200,30};
    g_desktopMouseContext.exclusiveDesktop=true;
    auto dualRequest=std::make_shared<NativeDesktopMouseRequest>();
    dualRequest->route=L"known-endpoint";dualRequest->power=21;dualRequest->input=2;
    g_nativeDesktopMouseRequest.store(dualRequest);
    slot(0,Kind::Physical,true);
    auto& outsidePad=g_xinputFeedbackIdentity[1];outsidePad.disconnect();
    (void)outsidePad.observe({true,true,false,false,L"external-endpoint",Kind::Physical,81,81,21,21});
    g_xinputPads={};
    const auto dualSample=[&](DWORD mask=3,bool priority=false,DWORD unbound=0){
        modeledTick+=16;
        desktopMouseOfferInput(mask,false,{}, {},modeledTick,true,21,71,81,
            g_desktopMouseFeedSession.load(),unbound,priority);
        desktopMousePump();
    };
    const auto dualEvents=injected.size();
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;dualSample();
    verify(injected.size()==dualEvents,"already-held external button cannot arm on a new feed");
    g_xinputPads[1]={};dualSample();
    const auto idleWakes=g_mousePolicy.samples;
    const auto idleClock=motionClockReads;
    for(unsigned i=0;i<10000;++i)read(3);
    verify(g_mousePolicy.samples==idleWakes&&motionClockReads==idleClock,"dual neutral has no repeated worker wake or motion-clock read");
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;dualSample();
    verify(injected.size()==dualEvents+1&&injected.back().kind==Event::Down&&injected.back().action==LeftClick,
        "external pad sends its first click while the isolated pad remains neutral");
    g_xinputPads[0].wButtons=XINPUT_GAMEPAD_X;dualSample();
    verify(injected.size()==dualEvents+1,"the active external drag retains ownership when the other pad presses");
    g_xinputPads[1]={};dualSample();
    verify(injected.size()==dualEvents+3&&injected[dualEvents+1].kind==Event::Up&&
        injected.back().kind==Event::Down&&injected.back().action==RightClick,
        "handoff releases the old pad before applying the new pad's button");
    g_xinputPads[0]={};dualSample();
    const auto beforeExternalMove=moves;
    g_xinputPads[1].sThumbLY=-25000;dualSample();dualSample();dualSample();
    verify(moves>beforeExternalMove,"external stick moves the pointer via the canonical sampler");
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;dualSample();
    const auto beforeUnplug=injected.size();
    dualSample(1);
    verify(injected.size()==beforeUnplug+1&&injected.back().kind==Event::Up,"external unplug releases the owned button");
    g_xinputPads[0].wButtons=XINPUT_GAMEPAD_A;dualSample(1);
    verify(injected.back().kind==Event::Down,"built-in pad continues after external unplug");
    g_xinputPads={};dualSample();
    const auto beforeRestrict=injected.size();
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;dualSample(3,true);dualSample(3,false,2);
    verify(injected.size()==beforeRestrict,"external priority and unbound reads cannot bypass source admission");
    dualRequest->reader=L"joyxoff.exe";dualSample();
    verify(injected.size()==beforeRestrict,"JoyXoff request remains tied to its original pad");
    g_nativeDesktopMouseRequest.store({});g_xinputPads={};
    desktopMouseDisarm();

    auto refreshContext=g_desktopMouseContext;
    refreshContext.desktopOnly=true;refreshContext.desktop=false;
    const auto refresh=[&](const NativeGameValveSnapshot* snapshot,bool clear){
        refreshContext.desktopBoundary=g_desktopMouseBoundary.load();
        desktopMouseRefreshGameProof(refreshContext,snapshot,clear,g_desktopMousePower);
    };
    refresh(nullptr,false);
    verify(offers==0,"non-desktop foreground never submits an inventory refresh");
    refreshContext.desktop=true;refreshContext.physicalDeck=true;refresh(nullptr,false);
    refreshContext.physicalDeck=false;refreshContext.powerReady=false;refresh(nullptr,false);
    verify(offers==0,"Deck and suspended observations never submit an inventory refresh");
    refreshContext.powerReady=true;
    refresh(&noGame,true);
    verify(offers==0,"fresh shared proof never schedules duplicate scan");
    refresh(nullptr,false);
    verify(offers==1&&queued,"missing proof offers at most one task to existing pool");
    modeledTick+=10000;refresh(nullptr,false);
    verify(offers==1,"in-flight task prevents another offer even after delay");
    g_mousePolicyMode=0;deliver();verify(scans==0,"disabled while queued does not scan");g_mousePolicyMode=2;
    refresh(nullptr,false);deliver();verify(scans==1,"pending proof uses existing game owner");
    refresh(nullptr,false);
    verify(offers==2,"repeat observations do not bypass offer spacing");
    modeledTick+=5000;refresh(nullptr,false);steam=true;deliver();steam=false;
    verify(offers==3&&scans==1,"Steam Deck ownership retires a queued scan");
    modeledTick+=5000;refresh(nullptr,false);backend="joyxoff";deliver();backend="ymcc";
    verify(offers==4&&scans==1,"changing to JoyXoff retires a queued scan");
    modeledTick+=5000;refresh(nullptr,false);sleepCurrent=false;deliver();sleepCurrent=true;
    verify(offers==5&&scans==1,"sleep retires work before reaching the game owner");
    modeledTick+=5000;poolReady=false;refresh(nullptr,false);
    verify(offers==6&&!queued,"busy or absent pool leaves state unconfirmed and starts no thread");
    modeledTick+=5000;poolReady=true;refresh(nullptr,false);deliver();
    verify(offers==7&&scans==2,"a dropped offer does not strand in-flight admission");
    modeledTick+=5000;refresh(nullptr,false);desktopMouseBoundary();deliver();
    verify(offers==8&&scans==2,"a queued refresh stops when its desktop boundary changes");

    auto& source=g_inputCaptureGamepadSnapshot;
    const auto recordAbsence=[&]{
        source={};
        source.readContextStable=true;
        source.readAttemptSequence=1;
        source.readStartedTick=modeledTick;
        source.readPowerGeneration=currentPowerGeneration();
        source.readTopologyGeneration=g_xinputTopologyEpoch.load();
        source.readIdentityGeneration=g_xinputSlotIdentityEpoch.load();
        source.readMsiSourceRevision=g_msiMainSourceRevision.load();
        source.sharedPower=g_desktopMousePower;
    };
    const auto next=[&]{modeledTick+=ymcc::gameInventory::topologyIntervalMs;recordAbsence();};
    const auto skip=[&](const char* what){
        const auto before=offers;
        refresh(nullptr,false);
        verify(offers==before&&!queued,what);
    };
    for(unsigned i=0;i<4;++i){
        next();
        skip("fresh source absence prevents the optional game refresh offer");
    }
    modeledTick+=2*kXInputSlotDiscoveryIntervalMs;
    skip("source absence remains valid at the freshness boundary");
    const auto expectScan=[&](const char* what){
        const auto beforeOffers=offers,beforeScans=scans;
        refresh(nullptr,false);
        deliver();
        verify(offers==beforeOffers+1&&scans==beforeScans+1,what);
    };
    ++modeledTick;
    expectScan("stale source absence does not suppress game proof refresh");
    next();source.live=true;
    expectScan("live source preserves the refresh path");
    next();source.connectedMask=1;
    expectScan("connected source preserves the refresh path even before a live read");
    next();source.readAttemptSequence=0;
    expectScan("missing read does not count as absence");
    next();source.readContextStable=false;
    expectScan("unstable read does not count as absence");
    next();++source.readStartedTick;
    expectScan("a read observed after the caller clock sample takes the existing path");
    next();++g_desktopMousePower.observedNotificationSequence;
    expectScan("a new sleep notification retires source absence");
    next();++modeledPower;
    expectScan("changed legacy power generation retires source absence");
    --modeledPower;
    next();++g_xinputTopologyEpoch;
    expectScan("changed topology retires source absence");
    next();++g_xinputSlotIdentityEpoch;
    expectScan("changed slot identity retires source absence");
    next();++g_msiMainSourceRevision;
    expectScan("changed MSI source revision retires source absence");
    next();
    std::latch locked(1),unlock(1);
    std::thread holder([&]{
        std::lock_guard lock(g_inputCaptureGamepadSnapshotMx);
        locked.count_down();unlock.wait();
    });
    locked.wait();
    expectScan("contended snapshot takes the original nonblocking refresh path");
    unlock.count_down();holder.join();
    next();source.live=true;
    const auto beforeOffers=offers,beforeScans=scans;
    refresh(nullptr,false);
    verify(offers==beforeOffers+1&&queued,"live source can queue a refresh before unplug");
    recordAbsence();deliver();
    verify(scans==beforeScans,"fresh absence after queue admission avoids scanning");
    next();source.live=true;
    expectScan("reconnecting preserves the original cadence after cancellation");
    std::cout<<"DESKTOP_MOUSE_PRODUCTION_CHECKS="<<checks<<'\n';
}
#endif
