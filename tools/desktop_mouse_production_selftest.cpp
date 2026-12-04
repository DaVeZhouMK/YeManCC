#include "../native/mouse_mode_policy.h"
#include "../native/game_original_rules_lease.h"
#include "../native/game_rule_literal.h"
#include "../native/monitor_identity.h"
#include "../native/sleep_power_state.h"
#include "../native/ymcc_desktop_mouse.h"
#include "../native/desktop_mouse_diagnostics.h"
#include "../native/desktop_mouse_deck_proof.h"
#include "../native/input_shortcut_toggle.h"
#include "../native/xinput_identity_refresh_policy.h"
#include "../native/steam_window_event_budget.h"
#include <shellapi.h>
#include <bit>
#include <cstdlib>
#include <filesystem>
#include <future>
#include <iostream>
#include <latch>
#include <thread>

// Production function bodies are compiled unchanged. These leaves model
// foreground identity, the shared game's publication and the existing pool.
using ymcc::sleeppower::SharedPowerV1;
using ymcc::desktopMouse::Source;
using ymcc::desktopMouse::Frame;
namespace fspath=std::filesystem;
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
static std::atomic<bool> g_desktopMouseCursorDemand{false};
static unsigned cursorHookReconciles=0;
static void desktopMouseScheduleCursorHook() noexcept {++cursorHookReconciles;}
static std::atomic<std::uint64_t> g_desktopMouseSafety{1};
static std::atomic<bool> g_domainLogEnabled[2]{};
static ymcc::desktopMouse::RouteFacts g_desktopMouseRouteFacts;
struct DesktopMouseFocusResume {
    std::optional<ymcc::desktopMouse::Mapper::PointerContinuation> pointer;
    ymcc::desktopMouse::DeckProof::PowerStamp power;
    std::uint64_t safety=0,inventory=0,rules=0,retiredAt=0,deckToken=0;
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
struct NativeDesktopMouseRequest {};
static std::atomic<std::shared_ptr<const NativeDesktopMouseRequest>> g_nativeDesktopMouseRequest;
static bool exclusiveDesktopSupported=false;
static bool nativeDesktopMouseSupported(){return exclusiveDesktopSupported;}
static bool nativeDesktopMouseClaimOutput(){return !exclusiveDesktopSupported;}
static void nativeDesktopMouseInputChanged(){}
static bool nativeDesktopMouseSameRoute(DWORD,unsigned,std::uint64_t,const NativeDesktopMouseRequest&){return false;}
static int nativeDesktopMouseState(){return 0;}
static std::atomic<std::uint64_t> g_desktopMouseFocusEpoch{1};
static std::optional<ULONGLONG> g_desktopMousePendingFocusSince;
static std::atomic<ymcc::desktopMouse::StickInterest> g_desktopMouseStickInterest{};
static std::atomic<std::uint64_t> g_desktopMouseLastHeldSeen{0},g_desktopMouseFeedSession{1};
static std::mutex g_desktopMouseSampleMx;
static ymcc::desktopMouse::Inbox g_desktopMouseInbox;
static ymcc::desktopMouse::SourceFence g_desktopMouseSourceFence;
static ymcc::desktopMouse::Mapper g_desktopMouseMapper;
static auto g_desktopMouseActiveProfile=ymcc::desktopMouse::defaults();
static bool g_desktopMouseReleaseOwed=false,g_desktopMouseInputActive=false;
static std::atomic<std::uint64_t> g_desktopMouseArmedAt{100};
static struct Policy {
    unsigned samples=0,wakes=0;
    auto current()const{return ymcc::mousePolicy::Mode::Auto;}
    void desktopSampleReady(){++samples;}
    void wake(){++wakes;}
} g_mousePolicy;
static bool sleepCurrent=true,steam=false,poolReady=true;
using ymcc::mousePolicy::FocusRebind;
static std::atomic<unsigned> providerAvailable{0};
static ymcc::mousePolicy::ProviderOperationLock g_mouseModeMx([]{++providerAvailable;});
static std::string backend="ymcc";
static ULONGLONG modeledTick=100;
static unsigned motionClockReads=0;
static std::uint64_t desktopMouseMotionTime(){++motionClockReads;return modeledTick*1000;}
static double wall=50;
static std::uintptr_t observedWindow=10;
static DWORD observedPid=20;
static bool foregroundOwnerUnavailable=false;
static unsigned offers=0,scans=0;
static std::function<void()> queued;
static std::optional<SharedPowerV1> modeledCoordinatorPower;
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& value){
    return sleepCurrent&&ymcc::sleeppower::samePowerRevocation(value,modeledCoordinatorPower.value_or(g_desktopMousePower));
}
struct Cancellation {
    std::optional<SharedPowerV1> captured;
    explicit operator bool()const{return sleepCurrent;}
    bool cancelled()const{return !sleepCurrent||(captured&&!sharedPowerLifecycleCurrent(*captured));}
    void reset(){captured.reset();}
};
static Cancellation g_desktopMousePowerCancellation;
static Cancellation observeSharedPowerRevocation(const SharedPowerV1& value){return {value};}
static bool captureSharedPowerLifecycle(SharedPowerV1& value){
    value=modeledCoordinatorPower.value_or(g_desktopMousePower);return sharedPowerLifecycleCurrent(value);
}
using ymcc::desktopMouse::DeckState;
using DesktopMouseDeckChange=ymcc::desktopMouse::DeckProof::Change;
static ymcc::desktopMouse::DeckProof g_desktopMouseDeckProof;
static std::mutex modeledSettingsMx,g_inputShortcutRuntimeMx,g_inputHostPersonaMx;
static ymcc::InputShortcutRuntime g_inputShortcutRuntime;
static std::string g_inputHostBuildPersona,g_inputHostAttemptPersona,g_inputHostBoundPersona;
static void inputHostRefreshPersonaMatchLocked() noexcept {}
static const std::string& gameInputOwnerSession(){static const std::string session="fixture";return session;}
using json=nlohmann::json;
static auto modeledInput=std::make_shared<json>(json::object());
static bool modeledPrimary=true;
static unsigned deckReads=0;
static std::function<void()> onceAtDeckRead;
static std::shared_ptr<const json> ymSettingsSectionView(const char*,bool* primary){
    ++deckReads;
    if(onceAtDeckRead)std::exchange(onceAtDeckRead,{})();
    std::lock_guard lock(modeledSettingsMx);*primary=modeledPrimary;return modeledInput;
}
static DeckState desktopMouseReadDeckState();
static bool mouseModeSteamDeckBlocked(){return steam||desktopMouseReadDeckState()==DeckState::Owned;}
static std::string mouseModeSelectedBackend(){return backend;}
static ULONGLONG modelTick(){return modeledTick;}
static double sgNowEpoch(){return wall;}
static HWND hwnd(std::uintptr_t n){return reinterpret_cast<HWND>(n);}
static HWND modelForeground(){return hwnd(observedWindow);}
static HWND hit=hwnd(30),capture=nullptr,focus=hwnd(30),hitRoot=hwnd(10);
static HWND menuOwner=nullptr,activePopup=nullptr;
static std::optional<HWND> hitAtStart;
static DWORD guiFlags=0,cursorFlags=CURSOR_SHOWING;
static unsigned cursorInfoReads=0;
static bool cursorInfoReady=true,cursorEventAtHit=false;
static POINT cursor{-100,30},hitPoint{};
static RECT modeledClip{-500,0,101,101};
static bool guiReady=true,activeMissing=false,hasMonitor=true,advancingCursor=false,revokeAtHit=false,remapAtHit=false;
static std::function<void()> onceAtHit,onceAtWake,onceAtCursorInfo,onceAtMetrics;
static unsigned moves=0,cursorReads=0,guiReads=0;
static bool positionSucceeds=true;
static constexpr DWORD unsafePid=42,shellPid=43;
static HWND shellWindow=hwnd(50),shellChildRoot=hwnd(51);
static DWORD modelWindowOwner(HWND window,DWORD* out){
    if(foregroundOwnerUnavailable&&window==modelForeground())return 0;
    const auto pid=window==hwnd(99)||window==hwnd(56)?unsafePid:
         (window>=hwnd(50)&&window<=hwnd(55))||(window>=hwnd(62)&&window<=hwnd(64))?shellPid:observedPid;
    if(out)*out=pid;
    return window&&pid?(window==hwnd(61)||window==hwnd(62)||window==hwnd(64)||window==hwnd(65)?2u:1u):0u;
}
static HWND modelRoot(HWND window,UINT){return window==hwnd(30)||window==hwnd(65)?hitRoot:window==hwnd(55)||window==hwnd(62)?shellChildRoot:window;}
static HWND modelShellWindow(){return shellWindow;}
static int modelClass(HWND window,wchar_t* out,int capacity){
    const std::wstring_view name=window==hwnd(60)||window==hwnd(61)||window==hwnd(63)||window==hwnd(64)?L"#32768":window==hwnd(51)||window==hwnd(56)?L"Shell_TrayWnd":
        window==hwnd(52)?L"Shell_SecondaryTrayWnd":window==hwnd(53)?L"WorkerW":window==hwnd(50)?L"Progman":L"CabinetWClass";
    if(static_cast<int>(name.size())>=capacity)return 0;
    name.copy(out,name.size());out[name.size()]=0;return static_cast<int>(name.size());
}
static BOOL modelGui(DWORD,GUITHREADINFO* info){
    ++guiReads;
    info->hwndActive=activeMissing?nullptr:activePopup?activePopup:modelForeground();info->hwndCapture=capture;info->hwndFocus=focus;
    info->hwndMenuOwner=menuOwner;info->flags=guiFlags;
    return guiReady&&info->cbSize==sizeof(*info);
}
static BOOL modelCursor(POINT* out){*out=cursor;if(advancingCursor&&++cursorReads>1)++out->x;return TRUE;}
static BOOL modelCursorInfo(CURSORINFO* out){
    ++cursorInfoReads;if(auto callback=std::exchange(onceAtCursorInfo,{}))callback();
    out->flags=cursorFlags;return cursorInfoReady&&out->cbSize==sizeof(*out);
}
static BOOL modelClip(RECT* out){*out=modeledClip;return TRUE;}
static HMONITOR modelMonitor(POINT,DWORD){return hasMonitor?reinterpret_cast<HMONITOR>(1):nullptr;}
static HWND modelHit(POINT point){
    hitPoint=point;if(revokeAtHit)observedWindow=11;if(remapAtHit)++g_xinputSlotIdentityEpoch;
    if(cursorEventAtHit)++g_desktopMouseCursorEpoch;
    if(auto callback=std::exchange(onceAtHit,{}))callback();
    return hitAtStart&&point.x==cursor.x&&point.y==cursor.y?*hitAtStart:hit;
}
static BOOL modelSetCursor(int x,int y){if(!positionSucceeds)return FALSE;cursor={x,y};++moves;return TRUE;}
static unsigned cursorWakePackets=0,cursorWakeAttempts=0;
static bool cursorWakeSucceeds=true;
static int modelMetrics(int field){
    if(auto callback=std::exchange(onceAtMetrics,{}))callback();
    return field==SM_XVIRTUALSCREEN?-500:field==SM_CXVIRTUALSCREEN?601:field==SM_CYVIRTUALSCREEN?101:0;
}
static UINT modelWake(UINT n,INPUT* input,int size){
    if(n!=1||size!=sizeof(INPUT)||input->type!=INPUT_MOUSE||
       input->mi.dwFlags!=(MOUSEEVENTF_MOVE|MOUSEEVENTF_ABSOLUTE|MOUSEEVENTF_VIRTUALDESK))return 0;
    ++cursorWakeAttempts;
    if(auto callback=std::exchange(onceAtWake,{}))callback();
    if(!cursorWakeSucceeds)return 0;
    ++cursorWakePackets;
    cursor={-500+input->mi.dx*601/65536,input->mi.dy*101/65536};
    return 1;
}
static std::vector<ymcc::desktopMouse::Event> injected;
static int desktopMouseSend(const ymcc::desktopMouse::Event& event){injected.push_back(event);return 1;}
static bool poolTrySubmitExisting(std::function<void()> work){
    ++offers;if(!poolReady)return false;queued=std::move(work);return true;
}
static struct Detection {
    unsigned calls=0;
    void sample(const SharedPowerV1&,std::nullptr_t,const std::function<bool()>& current){++calls;if(current())++scans;}
} detection;
static Detection& nativeAutomaticGameDetection(){return detection;}
static std::atomic<bool> g_exitRequested{false};
struct NativeDetectedGame { std::wstring path; std::uint64_t processCreated=0; };
enum class NativeOnePidResult { Ok, Rejected, NameUnavailable, Unavailable };
static NativeDetectedGame automaticCandidate;
static NativeOnePidResult automaticResult=NativeOnePidResult::Rejected;
static unsigned automaticQueries=0;
static std::function<void()> onceAtGameQuery;
static NativeOnePidResult nativeScanGameOnePid(DWORD,const std::wstring&,const std::vector<std::wstring>&,
    const std::vector<std::wstring>&,const std::vector<std::wstring>&,NativeDetectedGame* out) {
    ++automaticQueries;
    if(auto callback=std::exchange(onceAtGameQuery,{}))callback();
    *out=automaticCandidate;
    return automaticResult;
}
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
#include "desktop_mouse_production.inc"

int main(){
    unsigned checks=0;
    auto verify=[&](bool value,const char* what){++checks;if(!value){std::cerr<<what<<'\n';std::exit(1);}};
    auto deliver=[] {auto work=std::exchange(queued,{});if(work)work();};
    auto publish=[](const NativeGameValveSnapshot& value){g_gameValveObservation.store(std::make_shared<const NativeGameValveSnapshot>(value));};
    const auto deckProof=[](DeckState state,ULONGLONG at){return g_desktopMouseDeckProof.publish(
        g_desktopMouseDeckProof.readToken(),state,at,desktopMouseDeckPower(g_desktopMousePower));};
    const auto observeDeck=[](ymcc::mousePolicy::Context& c){
        c.desktopDeckKnown=g_desktopMouseDeckProof.state(modeledTick,desktopMouseDeckPower(g_desktopMousePower),
            &c.desktopDeckToken)!=DeckState::Unknown;
    };
    NativeGameValveSnapshot noGame;
    g_desktopMousePower.generation=21;
    g_desktopMousePower.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    g_desktopMouseContext.window=observedWindow;g_desktopMouseContext.pid=observedPid;
    g_desktopMouseContext.desktopBoundary=1;g_desktopMouseContext.desktopInventory=31;
    g_desktopMouseContext.desktopSafety=g_desktopMouseSafety.load();
    g_desktopMouseContext.rulesEpoch=11;
    g_desktopMouseContext.identityKnown=true;g_desktopMouseContext.classificationKnown=true;
    verify(!desktopMouseCurrent(),"no snapshot denies ordinary output");
    g_desktopMouseContext.desktop=true;g_desktopMouseContext.pointerOnly=true;
    verify(!desktopMouseCurrent(),"no snapshot denies Start11 output");
    publish(noGame);
    verify(!desktopMouseCurrent(),"missing Deck proof denies otherwise qualified desktop");
    desktopMouseRefreshDeckProof(g_desktopMousePower);
    verify(offers==1&&queued,"Deck proof queues on the existing pool");
    desktopMouseRefreshDeckProof(g_desktopMousePower);verify(offers==1,"focus wakes share one pending Deck proof");
    deliver();offers=0;
    observeDeck(g_desktopMouseContext);
    verify(desktopMouseCurrent(),"empty proof uses qualification rules, not positive target rules");
    g_desktopMouseContext.desktop=false;
    verify(!desktopMouseCurrent(),"stable same-process but unclassified new app denied despite fresh proof");
    g_desktopMouseContext.desktop=true;
    auto value=noGame;value.discoveryState=NativeGameDiscoveryState::Pending;publish(value);
    verify(!desktopMouseCurrent(),"pending proof retires active lease");
    value=noGame;value.game.pid=55;publish(value);
    verify(!desktopMouseCurrent(),"game in background blocks desktop even if other fields match");
    publish(noGame);observedWindow=11;verify(!desktopMouseCurrent(),"new foreground cannot receive old output");observedWindow=10;
    observedPid=21;verify(!desktopMouseCurrent(),"reused window with different owner rejects old output");observedPid=20;
    sleepCurrent=false;verify(!desktopMouseCurrent(),"sleep cancels output");sleepCurrent=true;
    inputHostBeginBuildPersona("steamdeck");
    verify(!desktopMouseCurrent()&&desktopMouseReadDeckState()==DeckState::Owned,"Steam Deck build revokes output immediately");
    inputHostSetBoundPersona("steamdeck");inputHostEndBuildPersona();
    verify(!desktopMouseCurrent()&&desktopMouseReadDeckState()==DeckState::Owned,"still-bound Deck denies after build ends");
    inputHostClearBoundPersona();
    verify(!desktopMouseCurrent()&&desktopMouseReadDeckState()==DeckState::Clear,"Deck teardown cannot revive a pre-transition proof");
    verify(deckProof(DeckState::Clear,modeledTick),"fresh Deck clearance can restore the qualified desktop");
    verify(!desktopMouseCurrent(),"returning to Clear cannot revive a desktop lease from before the Steam Deck handoff");
    observeDeck(g_desktopMouseContext);
    g_desktopMouseSummonUntil=101;verify(!desktopMouseCurrent(),"summon fences output before presentation");g_desktopMouseSummonUntil=0;
    g_desktopMouseBoundary=2;verify(!desktopMouseCurrent(),"obsolete lease cannot emit");g_desktopMouseBoundary=1;
    ++g_gameRulesEpoch;verify(!desktopMouseCurrent(),"new rules retire old admission");--g_gameRulesEpoch;
    ++ymcc::gameInventory::invalidation;value=noGame;++value.qualificationInventory;publish(value);
    verify(!desktopMouseCurrent(),"new inventory proof cannot revive an old input session");
    --ymcc::gameInventory::invalidation;publish(noGame);
    modeledTick=30100;verify(!desktopMouseCurrent(),"old observation expires without another read");modeledTick=100;

    using namespace ymcc::desktopMouse;
    const Source xbox{71,0,Xbox,81,21,1};
    const auto xboxSerial=g_desktopMouseSourceFence.publish(xbox,true);
    const Frame xboxFrame{{},xbox,100,1,true,xboxSerial};
    const auto dispatch=[&](const Event& event){return desktopMouseDispatch(event,xboxFrame);};
    const Event move{Event::Move,0,12,1},click{Event::Down,LeftClick},scroll{Event::Wheel,0,0,1},key{Event::Down,Backspace};
    const auto routeFacts=[] {return g_desktopMouseRouteFacts.snapshot<json>();};
    const auto fact=[&](const char* name){return routeFacts().at(name).get<unsigned>();};
    {
        const auto empty=routeFacts();
        guiReady=false;
        verify(!dispatch(move)&&routeFacts()==empty,"detailed mouse facts default off even for a denied move");
        g_domainLogEnabled[1]=true;
        verify(!dispatch(click)&&routeFacts()==empty,"the routed-movement diagnostic does not record buttons");
        verify(!dispatch(move)&&fact("guiUnavailable")==1&&fact("activeWindow")==0,
            "a failed GUI read is distinct from a mismatched active window");
        guiReady=true;activePopup=hwnd(99);
        verify(!dispatch(move)&&fact("activeWindow")==1,"diagnostic attributes an active-window mismatch");
        activePopup=nullptr;capture=hwnd(99);
        verify(!dispatch(move)&&fact("capture")==1,"diagnostic attributes a foreign capture");
        capture=nullptr;hasMonitor=false;
        verify(!dispatch(move)&&fact("destination")==1,"diagnostic attributes a denied target without storing the point");
        hasMonitor=true;revokeAtHit=true;
        verify(!dispatch(move)&&fact("contextRevoked")==1,"diagnostic attributes context revocation after hit testing");
        revokeAtHit=false;observedWindow=10;
        remapAtHit=true;
        verify(!dispatch(move)&&fact("sourceChanged")==1,"diagnostic attributes source revocation separately");
        remapAtHit=false;--g_xinputSlotIdentityEpoch;
        activeMissing=true;onceAtHit=[]{capture=hwnd(99);};
        verify(!dispatch(move)&&fact("guiChangedAtHit")==1,"late recapture is distinguishable from initial capture");
        activeMissing=false;capture=nullptr;
        const auto point=cursor;
        const auto positions=moves;
        const auto attempts=fact("moveDispatch");
        positionSucceeds=false;
        verify(!dispatch(move)&&fact("positionRejected")==1&&fact("positionSubmitted")==0,
            "Windows positioning refusal is not a successful submission");
        positionSucceeds=true;
        verify(dispatch(move)&&fact("positionSubmitted")==1&&fact("moveDispatch")==attempts+2,
            "normal positioning success is counted independently of movement dispatch");
        cursor={modeledClip.right-1,modeledClip.bottom-1};
        verify(dispatch(move)&&moves==positions+1&&fact("positionNoop")==1&&fact("positionSubmitted")==1,
            "clipped no-op movement never counts as a Windows submission");
        cursor=point;moves=positions;
        g_domainLogEnabled[1]=false;
        const auto retained=routeFacts();
        guiReady=false;
        verify(!dispatch(move)&&routeFacts()==retained,"closing detail stops collection without clearing prior evidence");
        guiReady=true;
        const auto receipt=g_desktopMouseRouteFacts.exportSnapshot<json>(101, "134395000000000001", false, modeledTick);
        const auto parsed=json::parse(receipt.dump());
        verify(parsed.at("schemaVersion")==2&&parsed.at("writerPid")==101&&parsed.at("writerProcessCreation100ns")=="134395000000000001"&&
            parsed.at("capturedAtTickMs")==modeledTick&&parsed.at("counts")==retained&&
            parsed.at("detailEnabledAtSnapshot")==false&&parsed.at("snapshotAtomicWithLogFiles")==false,
            "serialized diagnostic binds counters and opt-in state to an exact process lifetime");
    }
    {
        std::unique_lock settings(modeledSettingsMx);
        std::unique_lock shortcut(g_inputShortcutRuntimeMx);
        std::unique_lock host(g_inputHostPersonaMx);
        // A return while the locks are still held, not an elapsed-time guess.
        auto dispatchWhileLocked=std::async(std::launch::async,[&]{return dispatch(move);});
        const bool ready=dispatchWhileLocked.wait_for(std::chrono::seconds(2))==std::future_status::ready;
        host.unlock();shortcut.unlock();settings.unlock();
        verify(ready&&dispatchWhileLocked.get()==1,"qualified movement must dispatch without waiting for Settings, shortcuts, or Host");
        cursor.x-=move.x;cursor.y-=move.y;--moves;
    }
    {
        const auto old=g_desktopMouseDeckProof.readToken();
        DesktopMouseDeckChange settings(g_desktopMouseDeckProof,true);
        verify(dispatch(click)==0,"an in-flight intent commit denies a new down");
        verify(!g_desktopMouseDeckProof.publish(old,DeckState::Clear,modeledTick,desktopMouseDeckPower(g_desktopMousePower)),
            "an overlapping observation cannot revive a retired receipt");
        verify(dispatch({Event::Up,LeftClick})==1&&!injected.empty()&&injected.back().kind==Event::Up,
            "revoked admission still settles owed ups");
        injected.clear();
    }
    verify(!desktopMouseCurrent(),"commit completion does not validate old Deck evidence");
    verify(deckProof(DeckState::Clear,modeledTick),"fresh receipt restores movement after a settled write");
    observeDeck(g_desktopMouseContext);
    {
        const auto originalTick=modeledTick;
        modeledTick+=ymcc::desktopMouse::DeckProof::MaxAgeMs;
        verify(!desktopMouseCurrent(),"Deck proof expires even without a background response");
        modeledPrimary=false;
        desktopMouseRefreshDeckProof(g_desktopMousePower);deliver();
        verify(!desktopMouseCurrent(),"a missing primary settings snapshot does not grant output");
        modeledPrimary=true;
        modeledTick+=1000;
        *modeledInput={{"outputTarget",{{"persona","steamdeck"},{"buttonMappingEnabled",true}}}};
        desktopMouseRefreshDeckProof(g_desktopMousePower);deliver();
        verify(g_desktopMouseDeckProof.state(modeledTick,desktopMouseDeckPower(g_desktopMousePower))==DeckState::Owned&&!desktopMouseCurrent(),
            "effective stored Deck intent denies before Host build");
        modeledInput->clear();
        modeledTick=originalTick;offers=0;
        verify(deckProof(DeckState::Clear,modeledTick),"restore independently qualified desktop proof for remaining controls");
    }
    verify(dispatch(move)==1&&moves==1&&injected.empty()&&cursor.x==-88&&hitPoint.x==cursor.x,
        "Start11 movement positions cursor at the checked destination without SendInput");
    verify(!dispatch(key)&&injected.empty(),"Start11 never receives mapped Backspace");
    verify(dispatch(click)==1&&dispatch(scroll)==1&&injected.size()==2,
        "Start11 may still receive intentional click and wheel");
    verify(cursorInfoReads==0,"Start11 positioning, clicks and wheel never query cursor visibility");
    verify(!g_desktopMouseCursorDemand&&cursorHookReconciles==0,"Start11 never asks for the global cursor subscription");
    cursorFlags=CURSOR_SHOWING|CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
    hit=hwnd(99);
    verify(!dispatch(move)&&cursorWakePackets==0,"touch suppression cannot route a wake packet to a foreign game window");
    hit=hwnd(30);
    verify(dispatch(move)&&moves==2&&cursorWakePackets==0&&cursor.x==hitPoint.x&&cursor.y==hitPoint.y,
        "Start11 suppressed cursor still moves without a synthetic wake packet");
    verify(dispatch(move)&&dispatch(move)&&moves==4&&cursorWakePackets==0&&cursorInfoReads==0,
        "continued Start11 suppression keeps positioning without visibility reads");
    cursorFlags=0;++g_desktopMouseCursorEpoch;
    verify(dispatch(move)&&moves==5&&cursorWakePackets==0,"Start11 hidden movement preserves its SetCursorPos path");
    cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
    verify(dispatch(move)&&moves==6&&cursorInfoReads==0,"show event does not add a visibility query to Start11 positioning");
    {
        activeMissing=true;cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
        const auto beforeMoves=moves,beforeActions=static_cast<unsigned>(injected.size()),beforeWake=cursorWakeAttempts;
        verify(dispatch(move)&&moves==beforeMoves+1&&cursorWakeAttempts==beforeWake&&cursorInfoReads==0,
            "Start menu with a current foreground keeps positioning when active is temporarily null");
        verify(!dispatch(click)&&!dispatch(scroll)&&injected.size()==beforeActions,"Start activation gap does not inject a click or wheel");
        hit=hwnd(51);
        verify(!dispatch(move),"Start activation gap cannot extend to taskbar chrome");
        hit=hwnd(30);hitAtStart=hwnd(99);
        verify(!dispatch(move),"Start activation gap cannot pull movement from another root");
        hitAtStart.reset();capture=hwnd(30);
        verify(!dispatch(move),"Start activation gap cannot authorize capture");
        capture=nullptr;guiReady=false;
        verify(!dispatch(move),"Start activation gap needs a successful GUI observation");
        guiReady=true;onceAtHit=[]{capture=hwnd(99);};
        verify(!dispatch(move),"Start activation gap cannot position after capture changes during hit testing");
        capture=nullptr;revokeAtHit=true;
        verify(!dispatch(move),"Start activation gap cannot outlive its foreground lease");
        observedWindow=10;revokeAtHit=false;activeMissing=false;cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
    }
    moves=1;
    guiFlags=GUI_INMENUMODE|GUI_POPUPMENUMODE;menuOwner=hwnd(10);activePopup=capture=hit=hwnd(60);
    verify(dispatch(move)&&moves==2,"verified same-thread Win32 popup continues receiving movement");
    guiFlags=GUI_POPUPMENUMODE;
    verify(dispatch(move)&&moves==3,"a same-thread popup alone can carry menu mode");
    activePopup=capture=hit=hwnd(61);
    verify(!dispatch(move)&&moves==3,"same-process popup in another thread is not trusted");
    activePopup=capture=hit=hwnd(60);menuOwner=hwnd(99);
    verify(!dispatch(move)&&moves==3,"foreign menu owner does not override active window validation");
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
    activeMissing=true;hit=hwnd(30);cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
    const auto heldGapMoves=moves,heldGapWake=cursorWakeAttempts;
    verify(dispatch(move)&&moves==heldGapMoves+1&&cursorWakeAttempts==heldGapWake&&cursorInfoReads==0,
        "Start menu keeps positioning within its own root with an owed button during an activation gap");
    hit=hwnd(55);
    verify(!dispatch(move)&&!dispatch(click)&&!dispatch(scroll),"held Start activation gap cannot route into the taskbar or inject new actions");
    activeMissing=false;cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
    verify(g_desktopMouseMapper.reset(fakeSend)&&!g_desktopMouseMapper.pointerButtonHeld(),"releasing the owned button restores unheld movement");
    revokeAtHit=true;verify(!dispatch(move),"approach cannot bypass a changed foreground");revokeAtHit=false;observedWindow=10;
    value=noGame;value.game.pid=55;publish(value);
    verify(!dispatch(move),"approach cannot bypass positive game proof");publish(noGame);
    g_desktopMouseContext.pointerOnly=false;verify(!dispatch(move),"ordinary desktop mode does not inherit the menu approach");
    g_desktopMouseContext.explorer=true;hit=hwnd(51);
    verify(dispatch(move)&&dispatch(click)&&!dispatch(scroll),"verified Explorer folder can reach and click the taskbar in another process");
    hit=hwnd(54);verify(!dispatch(move)&&!dispatch(click),"Explorer bridge does not authorize other-process file windows");
    activeMissing=true;hit=hwnd(30);cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
    const auto transitionWakeAttempts=cursorWakeAttempts;
    verify(dispatch(move)&&cursorWakeAttempts==transitionWakeAttempts,
        "Explorer moves on its own surface during an active-window gap without a cursor wake packet");
    verify(!dispatch(click)&&!dispatch(scroll)&&!dispatch(key),"missing active window does not authorize actions");
    capture=hwnd(99);verify(!dispatch(move),"unknown activation never admits foreign capture");capture=nullptr;
    capture=hwnd(30);
    verify(dispatch(move)&&cursorWakeAttempts==transitionWakeAttempts,
        "same-root Explorer capture can move inside the confirmed foreground without waking the cursor");
    hitAtStart=hwnd(51);
    verify(!dispatch(move),"captured Explorer cannot pull the pointer in from another root during an activation gap");
    hitAtStart.reset();onceAtHit=[]{capture=hwnd(99);};
    verify(!dispatch(move),"Explorer activation gap rejects a changed capture during hit testing");
    capture=nullptr;
    hit=hwnd(99);verify(!dispatch(move),"unknown activation still denies a foreign destination");
    hit=hwnd(30);revokeAtHit=true;verify(!dispatch(move),"active-window gap cannot hide a real foreground change");
    observedWindow=10;revokeAtHit=false;
    activeMissing=false;cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
    const auto beforeOwnerPopupTick=modeledTick;
    for(const bool startMenu:{false,true}){
        g_desktopMouseContext.pointerOnly=startMenu;
        g_desktopMouseContext.explorer=!startMenu;
        auto profile=defaults();profile.buttons[X]=RightClick;
        auto frame=xboxFrame;frame.pad={};frame.tick=modeledTick;
        hit=hwnd(30);cursor={-100,30};
        const auto wakeBefore=cursorWakeAttempts,readsBefore=cursorInfoReads;
        const auto step=[&]{
            const bool success=g_desktopMouseMapper.frame(frame,profile,startMenu,
                [&](const Event& e){return desktopMouseDispatch(e,frame);});
            frame.tick+=16;modeledTick+=16;
            return success;
        };
        verify(step(),"neutral arms the mouse before opening an owner-root popup");
        const auto actionsBefore=injected.size();
        frame.pad.sThumbLX=32767;frame.pad.wButtons=XINPUT_GAMEPAD_X;
        verify(step()&&injected.size()==actionsBefore+1&&injected.back().action==RightClick,
            "intentional right-click opens the popup while the stick is moving");
        auto before=moves;
        activePopup=hit=hwnd(60);menuOwner=hwnd(10);hitAtStart=hwnd(30);
        verify(step()&&moves==++before,"existing stick reaches its exact owner's popup before Windows sets menu flags");
        hitAtStart=hwnd(60);capture=hwnd(60);
        frame.pad.wButtons=0;
        verify(step()&&moves==++before&&injected.size()==actionsBefore+2&&injected.back().kind==Event::Up,
            "new popup capture does not interrupt movement or suppress right-button up");
        verify(!desktopMouseDispatch(click,frame)&&!desktopMouseDispatch(scroll,frame)&&!desktopMouseDispatch(key,frame),
            "early popup grants movement only");
        hit=hwnd(30);
        verify(step()&&moves==before,"early popup cannot carry a fast move back out across its boundary");
        hit=hwnd(60);hitAtStart=hwnd(99);
        verify(step()&&moves==before,"early popup cannot pull the pointer from a foreign window");
        hitAtStart=hwnd(60);menuOwner=hwnd(65);
        verify(step()&&moves==before,"same-process menu owner on another GUI thread cannot grant positioning");
        menuOwner=hwnd(10);activePopup=hwnd(61);
        verify(step()&&moves==before,"same-process active popup on another GUI thread cannot grant positioning");
        activePopup=hwnd(60);onceAtHit=[]{capture=hwnd(99);};
        verify(step()&&moves==before,"early popup revalidates capture after hit testing");
        capture=hwnd(60);onceAtHit=[]{menuOwner=hwnd(99);};
        verify(step()&&moves==before,"early popup revalidates owner after hit testing");
        menuOwner=hwnd(10);onceAtHit=[]{hit=hwnd(99);};
        verify(step()&&moves==before,"early popup revalidates the destination after hit testing");
        hit=hwnd(60);revokeAtHit=true;
        verify(step()&&moves==before,"early popup never outlives the foreground lease");
        observedWindow=10;revokeAtHit=false;
        frame.pad.sThumbLX=0;
        verify(step(),"centering ends the existing pointer gesture");
        frame.pad.sThumbLX=32767;
        verify(step()&&moves==before,"early popup cannot start a fresh pointer gesture");
        guiFlags=GUI_POPUPMENUMODE;
        verify(step()&&moves==++before,"normal popup routing resumes when menu mode is reported");
        verify(cursorWakeAttempts==wakeBefore&&cursorInfoReads==readsBefore&&injected.size()==actionsBefore+2,
            "popup transition performs no synthetic wake, visibility polling or extra click");
        g_desktopMouseMapper.reset(fakeSend);
        guiFlags=0;activePopup=menuOwner=capture=nullptr;hitAtStart.reset();
    }
    modeledTick=beforeOwnerPopupTick;
    g_desktopMouseContext.pointerOnly=false;g_desktopMouseContext.explorer=true;
    for(const auto button:{XINPUT_GAMEPAD_A,XINPUT_GAMEPAD_X}){
        const auto action=button==XINPUT_GAMEPAD_A?LeftClick:RightClick;
        auto profile=defaults();
        profile.buttons[A]=LeftClick;profile.buttons[X]=RightClick;
        auto frame=xboxFrame;frame.pad={};
        hit=hwnd(55);hitAtStart=hwnd(51);cursor={-100,30};
        const auto beforeMoves=moves;
        const auto beforeActions=injected.size();
        const auto step=[&]{
            const bool success=g_desktopMouseMapper.frame(frame,profile,false,
                [&](const Event& e){return desktopMouseDispatch(e,frame);});
            frame.tick+=16;modeledTick+=16;
            return success;
        };
        verify(step(),"neutral arms the Explorer mouse");
        frame.pad.sThumbLX=32767;frame.pad.wButtons=static_cast<WORD>(button);
        verify(step()&&moves==beforeMoves+1&&injected.size()==beforeActions+1&&injected.back().action==action,
            "a deliberate click on the separate taskbar process is submitted once");
        verify(step()&&moves==beforeMoves+2&&injected.size()==beforeActions+1,
            "holding a taskbar button does not freeze movement inside the same taskbar root");
        hitAtStart=hwnd(30);
        verify(step()&&moves==beforeMoves+2,"held input cannot enter a different shell root");
        hit=hwnd(52);hitAtStart=hwnd(51);
        verify(step()&&moves==beforeMoves+2,"held input cannot cross between taskbars");
        hit=hwnd(55);capture=hwnd(30);
        verify(step()&&moves==beforeMoves+2,"Explorer capture cannot move on separate taskbar chrome");
        capture=hwnd(55);
        verify(step()&&moves==beforeMoves+3&&injected.size()==beforeActions+1,
            "own held click keeps moving while the verified taskbar root holds capture");
        verify(!desktopMouseDispatch(click,frame)&&!desktopMouseDispatch(scroll,frame)&&injected.size()==beforeActions+1,
            "taskbar capture cannot authorize extra clicks or wheel events");
        hit=hwnd(52);
        verify(step()&&moves==beforeMoves+3,"captured taskbar movement cannot enter another root");
        hit=hwnd(55);hitAtStart=hwnd(30);
        verify(step()&&moves==beforeMoves+3,"capture is not permission to move in from another window");
        hit=hwnd(53);capture=hwnd(53);hitAtStart=hwnd(53);
        verify(step()&&moves==beforeMoves+3,"capture exception is not inherited by the desktop host");
        hit=hwnd(55);
        hitAtStart=hwnd(51);
        {
            const auto priorMoves=moves,priorWake=cursorWakeAttempts,priorInfo=cursorInfoReads;
            const auto priorCursor=cursor;
            const auto onlyPositioning=[&]{return cursorWakeAttempts==priorWake&&cursorInfoReads==priorInfo&&
                injected.size()==beforeActions+1;};
            capture=hwnd(55);activePopup=hwnd(51);
            verify(step()&&moves==priorMoves+1&&onlyPositioning(),
                "held A or X keeps positioning when the captured taskbar becomes active before foreground changes");
            verify(!desktopMouseDispatch(click,frame)&&!desktopMouseDispatch(scroll,frame)&&onlyPositioning(),
                "active captured taskbar does not authorize another click or wheel");
            activePopup=hwnd(52);
            verify(step()&&moves==priorMoves+1,"an active secondary taskbar cannot borrow the primary taskbar's capture");
            activePopup=hwnd(51);capture=hwnd(62);
            verify(step()&&moves==priorMoves+1,"active taskbar must be on the same thread as its capture");
            capture=hwnd(55);hit=hwnd(52);
            verify(step()&&moves==priorMoves+1,"active capture cannot cross into another taskbar");
            hit=hwnd(55);hitAtStart=hwnd(30);
            verify(step()&&moves==priorMoves+1,"active capture cannot pull the pointer from a folder");
            hitAtStart=hwnd(51);onceAtHit=[]{activePopup=hwnd(52);};
            verify(step()&&moves==priorMoves+1,"active taskbar handoff rejects a change of active window during hit testing");
            activePopup=hwnd(51);onceAtHit=[]{capture=hwnd(99);};
            verify(step()&&moves==priorMoves+1,"active taskbar handoff rejects a change of capture during hit testing");
            capture=hwnd(55);revokeAtHit=true;
            verify(step()&&moves==priorMoves+1&&onlyPositioning(),"active capture cannot outlive the exact foreground proof");
            observedWindow=10;revokeAtHit=false;activePopup=nullptr;cursor=priorCursor;
        }
        {
            const auto priorMoves=moves,priorWake=cursorWakeAttempts,priorReads=cursorInfoReads;
            const auto priorCursor=cursor;
            activePopup=hwnd(51);capture=nullptr;
            const auto onlyPositioning=[&]{return cursorWakeAttempts==priorWake&&cursorInfoReads==priorReads&&
                injected.size()==beforeActions+1;};
            verify(step()&&moves==priorMoves+1&&onlyPositioning(),
                "held A or X keeps moving when the taskbar activates without capture or menu ownership");
            verify(!desktopMouseDispatch(click,frame)&&!desktopMouseDispatch(scroll,frame)&&onlyPositioning(),
                "the uncaptured held handoff never issues another click or wheel");
            hit=hwnd(62);
            verify(step()&&moves==priorMoves+1,"an uncaptured held handoff stays on the active GUI thread");
            hit=hwnd(55);hitAtStart=hwnd(30);
            verify(step()&&moves==priorMoves+1,"an uncaptured held handoff cannot pull a drag out of the folder");
            hitAtStart=hwnd(51);onceAtHit=[]{capture=hwnd(99);};
            verify(step()&&moves==priorMoves+1&&onlyPositioning(),
                "an uncaptured held handoff rejects foreign capture acquired during hit testing");
            capture=nullptr;menuOwner=hwnd(51);
            verify(step()&&moves==priorMoves+2&&onlyPositioning(),
                "held A or X keeps positioning when the active taskbar publishes its menu owner before its menu flags");
            menuOwner=nullptr;
            activePopup=capture=nullptr;cursor=priorCursor;
        }
        const auto beforeCapturedGap=moves, beforeCapturedGapWake=cursorWakeAttempts;
        const auto beforeCapturedCursor=cursor;
        capture=hwnd(55);activeMissing=true;
        verify(step()&&moves==beforeCapturedGap+1&&cursorWakeAttempts==beforeCapturedGapWake&&injected.size()==beforeActions+1,
            "held A or X keeps moving inside the captured taskbar when the exact foreground has no active GUI window");
        onceAtHit=[]{capture=hwnd(99);};
        verify(step()&&moves==beforeCapturedGap+1,"captured taskbar activation gap stops when capture moves to a foreign window");
        capture=hwnd(55);hit=hwnd(52);
        verify(step()&&moves==beforeCapturedGap+1,"captured taskbar activation gap cannot cross taskbar roots");
        hit=hwnd(55);
        verify(!desktopMouseDispatch(click,frame)&&!desktopMouseDispatch(scroll,frame)&&injected.size()==beforeActions+1,
            "captured taskbar activation gap does not authorize a new click or wheel");
        cursor=beforeCapturedCursor; // Keep the remaining trace away from the clip edge.
        capture=nullptr;activeMissing=true;
        verify(step()&&moves==beforeCapturedGap+2,"same taskbar can move through a transient active-window gap");
        frame.pad.wButtons=0;
        verify(step()&&moves==beforeCapturedGap+3&&injected.size()==beforeActions+2&&
            injected.back().kind==Event::Up&&injected.back().action==action,
            "taskbar release settles exactly once without forcing the stick to center");
        {
            const auto beforeHandoff=moves,beforeWake=cursorWakeAttempts,beforeVisibility=cursorInfoReads;
            const auto beforeCursor=cursor;
            activeMissing=false;activePopup=hwnd(51);
            cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
            const auto onlyPositioning=[&]{return cursorWakeAttempts==beforeWake&&cursorInfoReads==beforeVisibility&&
                injected.size()==beforeActions+2;};
            verify(step()&&moves==beforeHandoff+1&&onlyPositioning(),
                "after A or X release the active taskbar can keep moving before menu ownership and foreground settle");
            verify(!desktopMouseDispatch(click,frame)&&!desktopMouseDispatch(scroll,frame)&&onlyPositioning(),
                "an uncaptured activation handoff does not authorize clicks or scroll");
            hit=hwnd(52);
            verify(step()&&moves==beforeHandoff+1,"uncaptured taskbar handoff cannot cross onto another taskbar");
            hit=hwnd(62);
            verify(step()&&moves==beforeHandoff+1,"uncaptured taskbar handoff cannot cross into another GUI thread");
            hit=hwnd(55);hitAtStart=hwnd(30);
            verify(step()&&moves==beforeHandoff+1,"uncaptured taskbar handoff cannot pull a pointer in from the folder");
            hitAtStart=hwnd(51);onceAtHit=[]{capture=hwnd(99);};
            verify(step()&&moves==beforeHandoff+1,"uncaptured taskbar handoff stops on newly observed capture");
            capture=nullptr;onceAtHit=[]{guiFlags=GUI_POPUPMENUMODE;};
            verify(step()&&moves==beforeHandoff+1,"uncaptured taskbar handoff stops on newly observed menu mode");
            guiFlags=0;onceAtHit=[]{activePopup=hwnd(52);};
            verify(step()&&moves==beforeHandoff+1,"uncaptured taskbar handoff rechecks the exact active window");
            activePopup=hwnd(51);revokeAtHit=true;
            verify(step()&&moves==beforeHandoff+1&&onlyPositioning(),"uncaptured taskbar handoff cannot outlive the desktop lease");
            observedWindow=10;revokeAtHit=false;
            menuOwner=hwnd(62);
            verify(step()&&moves==beforeHandoff+1,"a menu owner on another GUI thread cannot qualify the handoff");
            menuOwner=hwnd(52);
            verify(step()&&moves==beforeHandoff+1,"a different taskbar cannot lend its menu owner to the handoff");
            menuOwner=hwnd(51);onceAtHit=[]{menuOwner=hwnd(99);};
            verify(step()&&moves==beforeHandoff+1,"a foreign menu owner arriving during hit testing stops the handoff");
            menuOwner=nullptr;onceAtHit=[]{menuOwner=hwnd(51);};
            verify(step()&&moves==beforeHandoff+2&&onlyPositioning(),
                "a late matching menu owner without menu flags does not interrupt released A or X positioning");
            verify(!desktopMouseDispatch(click,frame)&&!desktopMouseDispatch(scroll,frame)&&onlyPositioning(),
                "an early menu owner does not authorize clicks or scroll");
            frame.pad.sThumbLX=0;
            verify(step(),"centering ends the old pointer gesture");
            frame.pad.sThumbLX=32767;
            verify(step()&&moves==beforeHandoff+2,"an early menu owner cannot start a new pointer gesture");
            activePopup=menuOwner=nullptr;cursor=beforeCursor;
        }
        activeMissing=false;capture=hwnd(55);menuOwner=hwnd(51);guiFlags=GUI_INMENUMODE|GUI_POPUPMENUMODE;
        const auto afterRelease=moves,afterReleasePackets=cursorWakeAttempts;
        cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
        verify(step()&&moves==afterRelease+1&&injected.size()==beforeActions+2&&cursorWakeAttempts==afterReleasePackets,
            "released click keeps the stick moving inside the same captured taskbar menu without injecting input");
        verify(!desktopMouseDispatch(click,frame)&&!desktopMouseDispatch(scroll,frame)&&injected.size()==beforeActions+2,
            "unheld taskbar menu capture cannot authorize clicks or wheel events");
        menuOwner=hwnd(52);
        verify(step()&&moves==afterRelease+1,"a different taskbar cannot authorize unheld capture");
        menuOwner=hwnd(30);
        verify(step()&&moves==afterRelease+1,"Explorer cannot authorize a separate taskbar capture");
        menuOwner=hwnd(62);
        verify(step()&&moves==afterRelease+1,"another thread in the same taskbar cannot authorize capture");
        menuOwner=hwnd(51);guiFlags=0;
        verify(step()&&moves==afterRelease+1,"unheld taskbar capture without menu mode remains blocked");
        guiFlags=GUI_INMENUMODE|GUI_POPUPMENUMODE;hitAtStart=hwnd(30);
        verify(step()&&moves==afterRelease+1,"unheld capture cannot pull the pointer in from Explorer");
        hitAtStart=hwnd(51);hit=hwnd(52);
        verify(step()&&moves==afterRelease+1,"unheld capture cannot move across taskbars");
        hit=hwnd(55);revokeAtHit=true;
        verify(step()&&moves==afterRelease+1,"unheld capture cannot outrun a foreground change");
        observedWindow=10;revokeAtHit=false;
        const auto popupMoveCount=moves;
        guiFlags=GUI_POPUPMENUMODE;menuOwner=hwnd(51);capture=hit=hwnd(63);
        verify(step()&&moves==popupMoveCount+1,"unheld stick can move from the taskbar into its actual popup capture");
        hitAtStart=activePopup=hwnd(63);
        verify(step()&&moves==popupMoveCount+2,"movement continues when the tracked popup is active and captured");
        capture=nullptr;
        verify(step()&&moves==popupMoveCount+3,"movement continues inside the active tracked popup after capture ends");
        verify(!desktopMouseDispatch(click,frame)&&!desktopMouseDispatch(scroll,frame)&&injected.size()==beforeActions+2,
            "cross-process popup positioning does not open a click or wheel route");
        capture=hwnd(63);hit=hwnd(64);
        verify(step()&&moves==popupMoveCount+3,"another shell thread's popup is not part of this menu");
        hit=hwnd(52);
        verify(step()&&moves==popupMoveCount+3,"tracked popup cannot move into a different taskbar");
        hit=hwnd(63);menuOwner=hwnd(99);
        verify(step()&&moves==popupMoveCount+3,"foreign menu owner cannot qualify a shell popup");
        menuOwner=hwnd(51);hitAtStart=hwnd(99);
        verify(step()&&moves==popupMoveCount+3,"tracked popup cannot pull a pointer from a game window");
        hitAtStart=hwnd(63);revokeAtHit=true;
        verify(step()&&moves==popupMoveCount+3,"tracked popup does not survive a foreground change during hit testing");
        observedWindow=10;revokeAtHit=false;
        const auto trackedGapMoves=moves,trackedGapPackets=cursorWakeAttempts;
        const auto trackedGapCursor=cursor;
        activeMissing=true;
        verify(step()&&moves==trackedGapMoves+1&&cursorWakeAttempts==trackedGapPackets,
            "the tracked taskbar popup keeps moving through an activation gap after the click is released");
        onceAtHit=[]{menuOwner=hwnd(99);};
        verify(step()&&moves==trackedGapMoves+1,"the captured popup activation gap stops when the menu owner changes");
        menuOwner=hwnd(51);activeMissing=false;cursor=trackedGapCursor;
        const auto ownerMoves=moves,ownerPackets=cursorWakeAttempts;
        activePopup=hwnd(51);
        verify(step()&&moves==ownerMoves+1&&cursorWakeAttempts==ownerPackets,
            "the active taskbar owner can position inside its captured popup without waking the cursor");
        verify(!desktopMouseDispatch(click,frame)&&!desktopMouseDispatch(scroll,frame)&&injected.size()==beforeActions+2,
            "the active taskbar owner cannot authorize new click or wheel events");
        capture=nullptr;hit=hwnd(51);
        verify(step()&&moves==ownerMoves+2&&cursorWakeAttempts==ownerPackets,
            "the active taskbar owner can position after capture ends while its menu remains active");
        hit=hwnd(63);capture=hwnd(62);
        verify(step()&&moves==ownerMoves+2,"the active taskbar owner cannot accept another thread's capture");
        capture=hwnd(30);
        verify(step()&&moves==ownerMoves+2,"the active taskbar owner cannot accept capture in the foreground folder");
        capture=hwnd(63);hit=hwnd(52);
        verify(step()&&moves==ownerMoves+2,"the active taskbar owner cannot move to a different taskbar");
        hit=hwnd(63);guiFlags=0;
        verify(step()&&moves==ownerMoves+2,"the active taskbar owner needs an actual menu binding");
        guiFlags=GUI_POPUPMENUMODE;revokeAtHit=true;
        verify(step()&&moves==ownerMoves+2,"the active taskbar owner cannot outlive the foreground lease");
        observedWindow=10;revokeAtHit=false;activePopup=nullptr;
        capture=nullptr;hitAtStart=hwnd(63);cursor={-100,30};
        verify(step()&&moves==ownerMoves+3&&cursorWakeAttempts==ownerPackets,
            "the verified taskbar popup keeps moving after capture ends while the Explorer folder is active");
        verify(!desktopMouseDispatch(click,frame)&&!desktopMouseDispatch(scroll,frame)&&injected.size()==beforeActions+2,
            "the Explorer-active popup route authorizes positioning only");
        capture=hwnd(30);
        verify(step()&&moves==ownerMoves+3,"Explorer capture does not authorize motion in a separate taskbar popup");
        capture=nullptr;
        hit=hwnd(30);
        g_desktopMouseContext.foregroundClass="CabinetWClass";
        hitRoot=hwnd(31);
        verify(step()&&moves==ownerMoves+3,"leaving a released popup cannot target any other same-process root");
        hitRoot=hwnd(10);capture=hwnd(63);
        verify(step()&&moves==ownerMoves+3,"leaving a popup cannot bypass capture");
        capture=nullptr;activePopup=hwnd(51);
        verify(step()&&moves==ownerMoves+3,"leaving a popup requires the folder to be active");
        activePopup=nullptr;hit=hwnd(99);
        verify(step()&&moves==ownerMoves+3,"leaving a released popup cannot move onto a game");
        hit=hwnd(30);
        onceAtHit=[]{capture=hwnd(63);};
        verify(step()&&moves==ownerMoves+3,"leaving a popup is cancelled if the menu recaptures during hit testing");
        capture=nullptr;onceAtHit=[]{menuOwner=hwnd(99);};
        verify(step()&&moves==ownerMoves+3,"leaving a popup is cancelled if the menu owner changes during hit testing");
        menuOwner=hwnd(51);
        verify(step()&&moves==ownerMoves+4&&cursorWakeAttempts==ownerPackets&&injected.size()==beforeActions+2,
            "a released taskbar popup can position back into the exact active Explorer folder without injecting input");
        hit=hwnd(63);hitAtStart=hwnd(99);
        verify(step()&&moves==ownerMoves+4,"the Explorer-active popup cannot pull the pointer in from a foreign window");
        capture=menuOwner=nullptr;guiFlags=0;cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
        g_desktopMouseContext.foregroundClass.clear();
        hitAtStart.reset();
        verify(g_desktopMouseMapper.reset(desktopMouseSend),"no taskbar input remains held");
        modeledTick=xboxFrame.tick;
    }
    injected.resize(outputCount+1); // Keep subsequent controls independent of the trace actions.
    g_desktopMouseContext.explorer=false;
    g_desktopMouseContext.pointerOnly=true;hit=hwnd(30);
    --modeledClip.right;cursor.x=98;
    verify(dispatch(move)==1&&cursor.x==99&&hitPoint.x==99,"clipped coordinates are checked before moving");
    g_desktopMouseContext.pointerOnly=false;
    {
        auto edgeFrame=xboxFrame;
        edgeFrame.tick=modeledTick=225;
        const Event towardEdge{Event::Move,0,12,0};
        const auto edge=[&]{return desktopMouseDispatch(towardEdge,edgeFrame);};
        const auto beforeWake=cursorWakePackets,beforeMove=moves;
        const auto beforeRequests=cursorHookReconciles;
        desktopMouseSetCursorDemand(false);
        g_desktopMouseCursorEvents=false; // The UI message may still be pending.
        cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
        hit=hwnd(99);
        verify(!edge()&&cursorWakePackets==beforeWake,"a foreign window at the clip edge still receives no wake");
        hit=hwnd(30);
        verify(edge()&&cursorWakePackets==beforeWake+1&&moves==beforeMove&&cursor.x==99&&hitPoint.x==99&&cursor.y==hitPoint.y,
            "a clipped suppressed cursor gets a wake at the checked pixel even with no position change");
        verify(edge()&&edge()&&cursorWakePackets==beforeWake+1&&moves==beforeMove,
            "a held stick against the clip edge shares the existing wake rate limit without redundant positioning");
        verify(g_desktopMouseCursorDemand&&cursorHookReconciles==beforeRequests+1,
            "first eligible movement wakes the cursor without an installed observer and posts only once");
        g_desktopMouseCursorEvents=true;
        cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
        verify(edge()&&cursorWakePackets==beforeWake+1&&moves==beforeMove,"a visible clipped cursor remains an output no-op");
        modeledTick=xboxFrame.tick;
    }
    {
        auto hiddenFrame=xboxFrame;
        hiddenFrame.tick=modeledTick=1100;
        const auto step=[&]{return desktopMouseDispatch(move,hiddenFrame);};
        const auto before=cursorWakeAttempts,beforeReads=cursorInfoReads;
        cursor={-100,30};cursorFlags=0;++g_desktopMouseCursorEpoch;
        hit=hwnd(99);
        verify(!step()&&cursorWakeAttempts==before,"ordinary hiding does not allow output over another window");
        hit=hwnd(30);capture=hwnd(30);
        verify(step()&&cursorWakeAttempts==before,"ordinary hidden drag positions only; it does not emit a wake packet");
        capture=nullptr;guiFlags=GUI_INMENUMODE;
        verify(step()&&cursorWakeAttempts==before,"ordinary hidden menu keeps the original positioning path");
        guiFlags=0;hit=hwnd(51);g_desktopMouseContext.explorer=true;
        verify(step()&&cursorWakeAttempts==before,"approach-only shell chrome does not receive additional wake packets");
        const auto restorePid=observedPid;
        observedPid=g_desktopMouseContext.pid=shellPid;
        g_desktopMouseContext.foregroundClass="CabinetWClass";
        // Start replacements can surface in Explorer without native menu flags.
        verify(step()&&cursorWakeAttempts==before,"same-process taskbar chrome positions without waking a hidden cursor");
        hit=hwnd(30);
        g_desktopMouseContext.foregroundClass="PrivateShellSurface";
        const auto beforePrivateMove=moves;
        verify(step()&&moves==beforePrivateMove+1&&cursorWakeAttempts==before,
            "Explorer-hosted custom Start surface without menu flags positions only");
        cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
        verify(step()&&moves==beforePrivateMove+2&&cursorWakeAttempts==before,
            "Explorer-hosted custom Start surface never wakes touch suppression");
        cursorFlags=0;++g_desktopMouseCursorEpoch;
        g_desktopMouseContext.foregroundClass="CabinetWClass";
        hit=hwnd(54);
        verify(step()&&cursorWakeAttempts==before,"same PID cannot wake a different top-level Explorer root");
        verify(cursorInfoReads==beforeReads,"menus, capture, foreign hits and custom shell surfaces do not sample visibility");
        hit=hwnd(30);hitAtStart=hwnd(51);
        verify(step()&&cursorWakeAttempts==before,"motion leaving shell chrome does not inject a hidden-cursor wake");
        hit=hwnd(30);hitAtStart=hwnd(54);
        verify(step()&&cursorWakeAttempts==before,"Explorer folder cannot wake while departing a different root");
        hitAtStart.reset();observedPid=g_desktopMouseContext.pid=restorePid;
        const POINT expectedWake{cursor.x+move.x,cursor.y+move.y};
        verify(step()&&cursorWakeAttempts==before+1&&cursor.x==expectedWake.x&&cursor.y==expectedWake.y,
            "verified Explorer folder can still wake a hidden cursor within the same root");
        g_desktopMouseContext.explorer=false;g_desktopMouseContext.foregroundClass.clear();
        const auto afterWake=moves;
        verify(step()&&step()&&cursorWakeAttempts==before+1&&moves==afterWake+2,
            "a persistently hidden cursor still moves without repeated wake attempts");
        const auto afterMove=moves;
        cursorWakeSucceeds=false;hiddenFrame.tick=modeledTick+=126;
        verify(step()&&step()&&cursorWakeAttempts==before+2&&moves==afterMove+2,
            "a later gesture may try once and continues positioning if the wake is refused");
        cursorWakeSucceeds=true;
        cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
        verify(step()&&cursorWakeAttempts==before+2,"visible gesture never emits the extra input packet");
        modeledTick=xboxFrame.tick;
    }
    {
        auto shellFrame=xboxFrame;
        shellFrame.tick=modeledTick=1600;
        const auto step=[&]{return desktopMouseDispatch(move,shellFrame);};
        const auto originalContext=g_desktopMouseContext;
        const auto originalPid=observedPid;
        auto& context=g_desktopMouseContext;
        observedWindow=context.window=50;observedPid=context.pid=shellPid;
        context.explorer=true;context.foregroundClass="Progman";
        hit=hwnd(50);cursor={-400,30};cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
        const auto beforeWake=cursorWakeAttempts,beforeRead=cursorInfoReads;
        const auto positionOnly=[&](const char* detail){
            const auto beforeMove=moves;
            verify(step()&&moves==beforeMove+1&&cursorWakeAttempts==beforeWake,detail);
        };
        guiFlags=GUI_POPUPMENUMODE;positionOnly("a menu on the exact shell desktop still never wakes the cursor");
        guiFlags=0;menuOwner=hwnd(51);
        positionOnly("a desktop menu owner without menu flags prevents cursor wake without stopping movement");
        menuOwner=nullptr;capture=hwnd(50);positionOnly("desktop capture keeps its position-only path");
        capture=nullptr;hit=hwnd(51);positionOnly("a different taskbar root cannot inherit the desktop wake grant");
        context.pointerOnly=true;hit=hwnd(50);positionOnly("a pointer-only surface never inherits the shell desktop wake grant");
        context.pointerOnly=false;
        observedWindow=context.window=53;context.foregroundClass="WorkerW";hit=hwnd(53);
        positionOnly("a different same-process WorkerW is not the exact system shell window");
        verify(cursorInfoReads==beforeRead,"excluded routes never read the cursor for wake");
        observedWindow=context.window=50;context.foregroundClass="Progman";hit=hwnd(50);
        hitAtStart=hwnd(51);positionOnly("leaving the taskbar for the shell desktop does not wake the cursor");
        hitAtStart.reset();
        verify(step()&&cursorWakeAttempts==beforeWake+1,"the exact shell desktop can wake a touch-suppressed cursor");
        shellFrame.tick=modeledTick+=126;
        onceAtCursorInfo=[] {hit=hwnd(54);};++g_desktopMouseCursorEpoch;
        const auto beforeRaceMove=moves;
        verify(!step()&&cursorWakeAttempts==beforeWake+1&&moves==beforeRaceMove,
            "a replacement surface under the cursor during observation cancels the pending wake");
        hit=hwnd(50);
        verify(step()&&cursorWakeAttempts==beforeWake+2,"the next checked desktop frame can still recover the cursor");
        g_desktopMouseContext=originalContext;observedPid=originalPid;observedWindow=originalContext.window;
        hit=hwnd(30);cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
        modeledTick=xboxFrame.tick;
    }
    {
        auto visibilityFrame=xboxFrame;
        visibilityFrame.tick=modeledTick=2000;
        cursor={-400,30};hit=hwnd(30);
        const auto step=[&](ULONGLONG elapsed=0){visibilityFrame.tick=modeledTick+=elapsed;return desktopMouseDispatch(move,visibilityFrame);};
        const auto before=cursorWakeAttempts;
        cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
        verify(step()&&cursorWakeAttempts==before+1,"suppression starts the shared wake cooldown");
        cursorFlags=0;++g_desktopMouseCursorEpoch;
        const auto whileCooling=moves;
        verify(step(16)&&step(64)&&cursorWakeAttempts==before+1&&moves==whileCooling+2,
            "hidden transition during cooldown keeps positioning without spending a packet");
        verify(step(45)&&cursorWakeAttempts==before+2,
            "the same hidden gesture can still wake on its first allowed step");
        verify(step(16)&&cursorWakeAttempts==before+2,"a real attempt still spends the hidden episode");
        // A failed or invalidated visibility observation is not a routing failure.
        const auto beforeMove=moves;
        cursorInfoReady=false;++g_desktopMouseCursorEpoch;
        verify(step(16)&&moves==beforeMove+1&&cursorWakeAttempts==before+2,
            "unavailable visibility keeps a checked move without injecting a wake");
        hit=hwnd(99);
        verify(!step(16)&&moves==beforeMove+1,"unknown visibility never admits a foreign hit");
        cursorInfoReady=true;cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
        hit=hwnd(30);verify(step(0),"observe a visible cursor before the late event control");
        cursorFlags=CURSOR_SUPPRESSED;cursorEventAtHit=true;++g_desktopMouseCursorEpoch;
        verify(step(125)&&moves==beforeMove+3&&cursorWakeAttempts==before+2,
            "late visibility event skips only the wake packet, not the checked move");
        revokeAtHit=true;
        verify(!step(16)&&moves==beforeMove+3,"foreground revocation still denies the checked move");
        cursorEventAtHit=revokeAtHit=false;observedWindow=10;
        cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
        modeledTick=xboxFrame.tick;
    }
    {
        auto suppressed=xboxFrame;
        suppressed.tick=modeledTick=2500;
        cursor={-400,30};cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
        const auto moveWithoutWake=[&](const char* detail){
            const auto beforeMove=moves,beforeWake=cursorWakeAttempts;
            verify(desktopMouseDispatch(move,suppressed)==1&&moves==beforeMove+1&&cursorWakeAttempts==beforeWake,detail);
        };
        for(DWORD flags:{GUI_INMENUMODE,GUI_POPUPMENUMODE,GUI_SYSTEMMENUMODE,GUI_INMOVESIZE}){
            guiFlags=flags;
            moveWithoutWake("suppression in a menu or move-size loop permits checked positioning only");
        }
        guiFlags=GUI_INMENUMODE|GUI_POPUPMENUMODE;
        menuOwner=hwnd(10);activePopup=capture=hit=hwnd(60);
        moveWithoutWake("verified popup moves without a suppression wake");
        activePopup=menuOwner=nullptr;guiFlags=0;capture=hit=hwnd(30);
        moveWithoutWake("owned capture moves without a suppression wake");
        capture=nullptr;
        auto drag=suppressed;
        g_desktopMouseMapper.frame(drag,defaults(),false,fakeSend);
        drag.pad.wButtons=XINPUT_GAMEPAD_X;++drag.tick;
        g_desktopMouseMapper.frame(drag,defaults(),false,fakeSend);
        verify(g_desktopMouseMapper.pointerButtonHeld(),"right button is held before Windows publishes capture");
        moveWithoutWake("held right button moves without a suppression wake before capture");
        verify(g_desktopMouseMapper.reset(fakeSend),"settle the modeled right button");
        const auto beforeWake=cursorWakeAttempts;
        verify(desktopMouseDispatch(move,suppressed)==1&&cursorWakeAttempts==beforeWake+1&&cursor.x==hitPoint.x,
            "ordinary desktop can wake the cursor immediately after capture and held input end");
        cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
        modeledTick=xboxFrame.tick;
    }
    {
        auto retry=xboxFrame;
        verify(deckProof(DeckState::Clear,2630),"renew qualification for the visibility retry case");
        retry.tick=modeledTick=2630;
        cursor={-400,30};cursorFlags=0;++g_desktopMouseCursorEpoch;
        const auto step=[&](ULONGLONG elapsed=0){retry.tick=modeledTick+=elapsed;return desktopMouseDispatch(move,retry);};
        const auto before=cursorWakeAttempts;
        verify(step()&&cursorWakeAttempts==before+1,"first hidden wake submits");
        const auto reads=cursorInfoReads;
        verify(step(64)&&step(60)&&cursorWakeAttempts==before+1,"a second hidden wake must wait for the cooldown");
        const auto confirmationReads=cursorInfoReads;
        const auto beforeMenu=moves;
        onceAtHit=[] {guiFlags=GUI_INMENUMODE;};
        verify(!step(1)&&cursorWakeAttempts==before+1&&moves==beforeMenu,
            "a menu that opens during hit testing cancels both the pending wake and the stale position");
        verify(step(16)&&cursorWakeAttempts==before+1&&moves==beforeMenu+1,
            "the next frame positions normally in the now-observed menu without a wake");
        guiFlags=0;
        verify(step(16)&&cursorWakeAttempts==before+2&&cursorInfoReads==confirmationReads+1,
            "a successful send that leaves the cursor hidden gets one bounded retry after a fresh observation");
        verify(confirmationReads==reads,"hidden wake confirmation waits without polling during the gesture");
        verify(step(64)&&step(64)&&step(64)&&cursorWakeAttempts==before+2,"a hidden cursor gets no third wake in the same episode");

        cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
        verify(step(16)&&cursorWakeAttempts==before+2,"show event re-arms a later episode without sending a wake");
        cursorFlags=0;++g_desktopMouseCursorEpoch;
        verify(step(16)&&cursorWakeAttempts==before+3,"new hidden episode gets an initial wake");
        verify(step(64)&&cursorWakeAttempts==before+3,"new episode is still awaiting confirmation");
        cursorFlags=CURSOR_SHOWING; // No event: confirmation must actually read the cursor.
        verify(step(61)&&cursorWakeAttempts==before+3,"a now-visible cursor does not receive a retry without a hook event");
    }
    {
        auto retry=xboxFrame;
        retry.tick=modeledTick=3400;
        cursor={-400,30};cursorFlags=0;++g_desktopMouseCursorEpoch;
        const auto step=[&](ULONGLONG elapsed=0){retry.tick=modeledTick+=elapsed;return desktopMouseDispatch(move,retry);};
        const auto attempts=cursorWakeAttempts,packets=cursorWakePackets;
        auto beforeMove=moves;
        cursorWakeSucceeds=false;
        auto beforeGui=guiReads;
        g_domainLogEnabled[1]=true;
        verify(step()&&moves==beforeMove+1&&cursorWakeAttempts==attempts+1&&cursorWakePackets==packets&&guiReads==beforeGui+3,
            "failed hidden wake rechecks routing and still positions on the unchanged hit");
        verify(fact("cursorHidden")==1&&fact("wakeRejected")==1&&fact("wakeSubmitted")==0,
            "visibility observation and Windows refusal are counted separately from a submitted wake");
        cursorWakeSucceeds=true;
        beforeGui=guiReads;
        verify(step(16)&&cursorWakeAttempts==attempts+1&&guiReads==beforeGui+1,
            "cooldown does not retry the failed wake or add a routing query");
        guiFlags=GUI_INMENUMODE;
        verify(step(109)&&cursorWakeAttempts==attempts+1,"a pending retry cannot emit a packet into a menu");
        guiFlags=0;
        beforeMove=moves;
        verify(step(16)&&moves==beforeMove&&cursorWakeAttempts==attempts+2&&cursorWakePackets==packets+1,
            "ordinary hidden cursor can retry after a failed request without restarting the gesture");
        verify(fact("wakeRejected")==1&&fact("wakeSubmitted")==1,"a successful submission never increments Windows refusal");
        g_domainLogEnabled[1]=false;
        verify(step(64)&&step(64)&&cursorWakeAttempts==attempts+2,"successful retry ends wake requests for this hidden episode");

        cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
        verify(step(16)&&cursorWakeAttempts==attempts+2,"visibility change does not emit a wake packet");
        cursorFlags=0;++g_desktopMouseCursorEpoch;cursorWakeSucceeds=false;
        beforeMove=moves;
        verify(step(16)&&step(64)&&step(61)&&cursorWakeAttempts==attempts+4&&moves==beforeMove+3,
            "next hidden episode may make two attempts while preserving checked position on failure");
        verify(step(64)&&step(61)&&cursorWakeAttempts==attempts+4&&cursorWakePackets==packets+1&&moves==beforeMove+5,
            "unchanged ordinary hiding stops after two failures even when the cooldown elapses");
        const auto nextSuppression=[&]{
            cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
            verify(step(0),"observe visibility to start an independent failure control");
            cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
        };
        for(auto boundary:{"game","summon","power"}){
            nextSuppression();
            onceAtWake=[&]{
                if(std::string_view(boundary)=="game"){auto game=noGame;game.game.pid=55;publish(game);}
                else if(std::string_view(boundary)=="summon")g_desktopMouseSummonUntil=modeledTick+100;
                else sleepCurrent=false;
            };
            const auto beforeFallback=moves,beforeAttempt=cursorWakeAttempts;
            const auto label=std::string("failed visibility wake cannot position after ")+boundary+" revokes admission";
            verify(!step(125)&&moves==beforeFallback&&cursorWakeAttempts==beforeAttempt+1,
                label.c_str());
            publish(noGame);g_desktopMouseSummonUntil=0;sleepCurrent=true;
        }
        for(const auto change:{"hit","root","capture","menu","active","cursor"}){
            nextSuppression();
            const auto priorCursor=cursor;
            const auto priorHit=hit,priorRoot=hitRoot,priorCapture=capture;
            const auto priorFlags=guiFlags;
            const auto priorActiveMissing=activeMissing;
            onceAtWake=[&]{
                if(std::string_view(change)=="hit")hit=hwnd(99);
                else if(std::string_view(change)=="root")hitRoot=hwnd(99);
                else if(std::string_view(change)=="capture")capture=hwnd(99);
                else if(std::string_view(change)=="menu")guiFlags=GUI_INMENUMODE;
                else if(std::string_view(change)=="active")activeMissing=true;
                else ++cursor.x;
            };
            const auto beforeFallback=moves,beforeAttempt=cursorWakeAttempts;
            const auto label=std::string("failed visibility wake cannot use old routing after a change to ")+change;
            verify(!step(125)&&moves==beforeFallback&&cursorWakeAttempts==beforeAttempt+1,label.c_str());
            hit=priorHit;hitRoot=priorRoot;capture=priorCapture;cursor=priorCursor;
            guiFlags=priorFlags;activeMissing=priorActiveMissing;
        }
        cursorWakeSucceeds=true;cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
        modeledTick=xboxFrame.tick;
        verify(deckProof(DeckState::Clear,modeledTick),"restore qualification after the visibility retry case");
    }
    {
        auto retry=xboxFrame;
        retry.tick=modeledTick=6000;
        verify(deckProof(DeckState::Clear,modeledTick),"renew qualification for persistent touch suppression");
        cursor={-400,30};cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
        const auto step=[&](ULONGLONG elapsed=0){retry.tick=modeledTick+=elapsed;return desktopMouseDispatch(move,retry);};
        const auto before=cursorWakeAttempts,reads=cursorInfoReads;
        verify(step()&&cursorWakeAttempts==before+1,"first suppressed wake submits");
        verify(step(64)&&step(61)&&cursorWakeAttempts==before+2,"suppressed wake gets one confirmed retry");
        const auto afterRetry=moves;
        verify(step(64)&&step(61)&&step(16)&&cursorWakeAttempts==before+2&&moves==afterRetry+3,
            "held stick with persistent touch suppression stops injecting after two wakes but still positions");
        verify(cursorInfoReads==reads+2,"suppressed attempts read only on first motion and at the retry deadline");

        cursorInfoReady=false;++g_desktopMouseCursorEpoch;
        verify(step(16)&&cursorWakeAttempts==before+2,"unknown visibility cannot replenish a spent wake budget");
        cursorInfoReady=true;cursorFlags=0;++g_desktopMouseCursorEpoch;
        verify(step(16)&&cursorWakeAttempts==before+2,"hidden and suppressed share one wake budget until visible");
        cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
        verify(step(16)&&cursorWakeAttempts==before+2,"confirmed visibility restores a later episode without waking now");
        cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
        verify(step(16)&&cursorWakeAttempts==before+3,"later suppression can wake again after seeing visible");
        cursorFlags=CURSOR_SHOWING;
        verify(step(64)&&step(61)&&cursorWakeAttempts==before+3,"suppressed retry reads afresh and cancels if visible without a hook event");
        modeledTick=xboxFrame.tick;
        verify(deckProof(DeckState::Clear,modeledTick),"restore qualification after persistent touch suppression");
    }
    {
        auto frame=xboxFrame;
        modeledTick=6600;
        verify(deckProof(DeckState::Clear,modeledTick),"qualify the late wake routing cases");
        cursor={-400,30};cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
        enum Late { Game, Summon, Sleep, Menu, Hit, Source, Foreground, Stale };
        for(const auto change:{Game,Summon,Sleep,Menu,Hit,Source,Foreground,Stale}){
            frame.tick=modeledTick;
            const auto pointer=cursor;
            const auto startMoves=moves,startWakes=cursorWakeAttempts;
            onceAtMetrics=[&]{
                if(change==Game){auto game=noGame;game.game.pid=55;publish(game);}
                if(change==Summon)g_desktopMouseSummonUntil=modeledTick+100;
                if(change==Sleep)sleepCurrent=false;
                if(change==Menu)guiFlags=GUI_INMENUMODE;
                if(change==Hit)hit=hwnd(99);
                if(change==Source)++g_xinputSlotIdentityEpoch;
                if(change==Foreground)observedWindow=11;
                if(change==Stale)modeledTick+=101;
            };
            verify(!desktopMouseDispatch(move,frame)&&!onceAtMetrics&&cursorWakeAttempts==startWakes&&moves==startMoves&&
                cursor.x==pointer.x&&cursor.y==pointer.y,"late revocation during wake preparation cannot submit or position");
            publish(noGame);g_desktopMouseSummonUntil=0;sleepCurrent=true;guiFlags=0;hit=hwnd(30);observedWindow=10;
            if(change==Source)--g_xinputSlotIdentityEpoch;
            modeledTick+=16;
        }
        frame.tick=modeledTick;
        const auto wakes=cursorWakeAttempts;
        const auto positions=moves;
        onceAtMetrics=[]{++g_desktopMouseCursorEpoch;};
        verify(desktopMouseDispatch(move,frame)==1&&!onceAtMetrics&&cursorWakeAttempts==wakes&&moves==positions+1,
            "a visibility-only race cancels wake injection without dropping checked pointer movement");
        onceAtMetrics=[]{menuOwner=hwnd(10);};
        verify(desktopMouseDispatch(move,frame)==1&&!onceAtMetrics&&cursorWakeAttempts==wakes&&moves==positions+2,
            "late menu ownership without menu flags cancels wake injection but preserves positioning");
        menuOwner=nullptr;
        onceAtMetrics=[]{menuOwner=hwnd(10);sleepCurrent=false;};
        verify(!desktopMouseDispatch(move,frame)&&!onceAtMetrics&&cursorWakeAttempts==wakes&&moves==positions+2,
            "late menu ownership does not authorize positioning after shared sleep revokes the route");
        menuOwner=nullptr;sleepCurrent=true;
        verify(desktopMouseDispatch(move,frame)==1&&cursorWakeAttempts==wakes+1,
            "revocations and menu or visibility guards do not spend the next valid wake attempt");
        cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;modeledTick=xboxFrame.tick;
        verify(deckProof(DeckState::Clear,modeledTick),"restore qualification after late wake routing cases");
    }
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
    // Stable connected-neutral samples never notify the policy worker repeatedly.
    desktopMouseSetCursorDemand(true);
    const auto beforeNeutralReconcile=cursorHookReconciles;
    g_xinputPads[1].wButtons=0;read(3);desktopMousePump();
    verify(!g_desktopMouseCursorDemand&&cursorHookReconciles==beforeNeutralReconcile+1&&g_desktopMouseFeeding,
        "the existing neutral edge withdraws the visibility observer without retiring desktop routing");
    const auto beforeIdle=g_mousePolicy.samples;
    const auto beforeIdleClock=motionClockReads;
    const auto beforeIdleFacts=routeFacts();
    g_domainLogEnabled[1]=true;
    for(unsigned i=0;i<10000;++i)read(3);
    verify(g_mousePolicy.samples==beforeIdle&&motionClockReads==beforeIdleClock,
        "qualified neutral sampler adds neither a wake nor a high-resolution clock read over 10000 frames");
    verify(routeFacts()==beforeIdleFacts,"detail records nothing for 10000 neutral frames");
    verify(cursorHookReconciles==beforeNeutralReconcile+1,"10000 neutral frames do not post additional cursor reconciles");
    g_domainLogEnabled[1]=false;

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
    ++g_desktopMouseFeedSession;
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

    hit=hwnd(99);g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;read(3);
    g_xinputPads[1].wButtons=0;read(3);desktopMousePump();
    verify(injected.size()==8,"blocked target receives no queued click");
    hit=hwnd(30);g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;read(3);desktopMousePump();
    verify(injected.size()==9&&injected.back().kind==Event::Down,"neutral later in the rejected batch re-arms the next valid press");
    verify(desktopMouseDeadline()!=std::chrono::steady_clock::time_point::max(),"active source supplies a worker deadline");
    modeledTick+=399;desktopMousePump();
    verify(injected.size()==9&&desktopMouseSilenceRemainingMs()==1,"silence cannot release before the deadline");
    g_domainLogEnabled[1]=true;
    ++modeledTick;desktopMousePump();
    verify(injected.size()==10&&injected.back().kind==Event::Up&&!g_desktopMouseFeeding,
        "input silence at 400 ms releases the button and closes the feed");
    verify(fact("feedSilence")==1&&fact("feedGameProof")==0,"feed retirement due to silence is not reported as missing game proof");
    g_domainLogEnabled[1]=false;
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
    ++g_desktopMouseFeedSession;
    g_desktopMouseFeeding.store(true);
    g_xinputPads[1]={};read(2);desktopMousePump();
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;read(2);desktopMousePump();
    verify(injected.size()==11&&injected.back().kind==Event::Down,"held input before pending publication");
    const auto boundary=g_desktopMouseBoundary.load();
    const auto samples=g_mousePolicy.samples;
    value=noGame;++value.generation;store(value);
    verify(g_desktopMouseBoundary==boundary&&g_mousePolicy.samples==samples,"empty heartbeat keeps desktop admission");
    value.discoveryState=NativeGameDiscoveryState::Pending;value.qualificationObservedAt=0;store(value);
    verify(g_desktopMouseBoundary==boundary+1&&g_mousePolicy.samples==samples+1&&!desktopMouseCurrent(),
        "same-generation pending publication immediately schedules release");
    store(value);
    verify(g_desktopMouseBoundary==boundary+1&&g_mousePolicy.samples==samples+1,"repeat pending does not wake again");
    desktopMousePump();
    verify(injected.size()==12&&injected.back().kind==Event::Up&&!g_desktopMouseFeeding,
        "first worker sample after lost shared proof releases the held input");
    publish(noGame);g_desktopMouseFeeding.store(true);
    value=noGame;value.game.pid=55;store(value);
    verify(g_desktopMouseBoundary==boundary+2,"positive game publication retires the feed before disk I/O");
    publish(noGame);value=noGame;++value.qualificationInventory;store(value);
    verify(g_desktopMouseBoundary==boundary+3,"changed proof inventory retires the feed");
    desktopMousePump();publish(noGame);store(value);
    verify(g_desktopMouseBoundary==boundary+3,"closed feed ignores game publication");
    g_mousePolicyMode=1;
    const auto beforeConfirmedGame=g_mousePolicy.wakes;
    value=noGame;value.game.pid=55;value.game.processCreated=77;store(value);
    verify(g_mousePolicy.wakes==beforeConfirmedGame+1,"confirmed game wakes Auto even without a live native mouse feed");
    store(value);
    verify(g_mousePolicy.wakes==beforeConfirmedGame+1,"same confirmed game heartbeat does not wake Auto again");
    g_mousePolicyMode=2;

    publish(noGame);
    const auto armFocusCase=[&](bool pointerOnly){
        g_desktopMouseContext=previousContext;
        g_desktopMouseContext.pointerOnly=pointerOnly;
        g_desktopMouseContext.desktopBoundary=g_desktopMouseBoundary.load();
        g_desktopMouseContext.desktopSafety=g_desktopMouseSafety.load();
        g_desktopMouseContext.window=observedWindow;g_desktopMouseContext.pid=observedPid;
        observeDeck(g_desktopMouseContext);
        g_desktopMouseArmedAt.store(modeledTick);
        ++g_desktopMouseFeedSession;
        g_desktopMouseFeeding.store(true);
    };
    {
        const auto savedTick=modeledTick;
        armFocusCase(false);
        const auto source=Source{71,1,Xbox,81,21,desktopMouseXboxSampleBinding(1,81,21)};
        const auto feed=g_desktopMouseFeedSession.load();
        auto offer=[&](const XINPUT_GAMEPAD& pad){desktopMousePhysicalFrame(pad,source,true,modeledTick,feed);};
        XINPUT_GAMEPAD pad{};
        const auto off=routeFacts();
        offer(pad);desktopMousePump();
        verify(routeFacts()==off,"sampler and mapper counters are off by default even when handing off a frame");
        g_domainLogEnabled[1]=true;
        const auto queued=fact("producerQueuedFrames"),consumed=fact("consumerFrames");
        const auto queuedPointer=fact("producerQueuedPointerFrames"),consumedPointer=fact("consumerPointerFrames");
        const auto positions=fact("positionSubmitted");
        pad.sThumbLX=32767;
        modeledTick+=16;offer(pad);
        modeledTick+=16;offer(pad);
        modeledTick+=16;offer(pad);
        verify(fact("producerQueuedFrames")==queued+3&&fact("producerQueuedPointerFrames")==queuedPointer+3&&
            fact("consumerFrames")==consumed,"queued pointer frames are visible before the policy worker consumes them");
        desktopMousePump();
        verify(fact("consumerFrames")==consumed+2&&fact("consumerPointerFrames")==consumedPointer+2&&
            fact("positionSubmitted")==positions+2,"coalesced samples, fresh mapper arrivals and Windows submissions stay distinct");
        pad={};pad.sThumbRX=32767;
        modeledTick+=16;offer(pad);desktopMousePump();
        verify(fact("consumerFrames")==consumed+3&&fact("producerQueuedFrames")==queued+4&&
            fact("producerQueuedPointerFrames")==queuedPointer+3&&fact("consumerPointerFrames")==consumedPointer+2,
            "scroll-only frames are not classified as pointer deflection");
        const auto rejected=fact("consumerLeaseRejected");
        const Frame retired{pad,source,modeledTick,g_desktopMouseContext.desktopBoundary-1,true};
        g_desktopMouseInbox.push(retired,true);desktopMousePump();
        verify(fact("consumerLeaseRejected")==rejected+1&&fact("consumerFrames")==consumed+3,
            "retired inbox entries are counted separately and never passed to the mapper");
        g_domainLogEnabled[1]=false;
        desktopMouseDisarm();modeledTick=savedTick;
    }
    {
        const auto normal=g_desktopMouseActiveProfile;
        const auto setRight=[&](int mode){
            g_desktopMouseActiveProfile.right=mode;
            g_desktopMouseStickInterest.store(stickInterest(g_desktopMouseActiveProfile));
        };
        setRight(Disabled);
        g_xinputPads[1]={};g_xinputPads[1].sThumbRX=32767;
        armFocusCase(false);read(2);desktopMousePump();
        const auto idleWake=g_mousePolicy.samples,idleClock=motionClockReads;
        const auto idleOutput=injected.size();
        verify(!g_desktopMouseInputActive,"a disabled deflected stick is idle on the production worker");
        for(unsigned i=0;i<10000;++i){
            g_xinputPads[1].sThumbRX=i&1?32767:0;
            read(2);
        }
        verify(g_mousePolicy.samples==idleWake&&motionClockReads==idleClock&&injected.size()==idleOutput,
            "10000 disabled stick changes do not queue, wake or consult the motion clock");
        g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;read(2);desktopMousePump();
        verify(injected.size()==idleOutput+1&&injected.back().kind==Event::Down&&injected.back().action==LeftClick,
            "a configured click works while the unconfigured stick stays deflected");
        g_xinputPads[1].wButtons=0;read(2);desktopMousePump();
        verify(injected.size()==idleOutput+2&&injected.back().kind==Event::Up&&!g_desktopMouseInputActive,
            "the last configured release returns the worker to idle");
        const auto beforeMove=moves;
        g_xinputPads[1].sThumbLX=32767;cursor={-300,30};
        modeledTick+=16;read(2);desktopMousePump();
        verify(moves==beforeMove+1&&g_desktopMouseInputActive,"the enabled stick still moves the cursor");
        desktopMouseDisarm();
        setRight(Pointer);
        g_xinputPads[1].sThumbLX=0;
        armFocusCase(false);read(2);desktopMousePump();
        g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;read(2);desktopMousePump();
        verify(moves==beforeMove+1&&injected.size()==idleOutput+2,
            "a newly enabled held stick and button cannot replay on admission");
        desktopMouseDisarm();g_xinputPads[1]={};
        g_desktopMouseActiveProfile=normal;
        g_desktopMouseStickInterest.store(stickInterest(g_desktopMouseActiveProfile));
    }
    {
        armFocusCase(false);cursor={-300,30};
        slot(0,Kind::Virtual,true);slot(1,Kind::Physical,true);
        g_xinputPads[0]={};g_xinputPads[1]={};
        const auto session=g_desktopMouseFeedSession.load();
        const auto offer=[&](DWORD unbound){
            desktopMouseOfferInput(3,false,{}, {},modeledTick,true,21,71,81,session,unbound);
            desktopMousePump();
        };
        const auto prior=desktopMouseXboxSampleBinding(0,81,21);
        verify(prior==0,"pre-probe virtual slot has no physical sample binding");
        desktopMouseObserveXboxIdentity(0,{true,false,false,false,L"physical-replacement",Kind::Physical,81,81,21,21},modeledTick,session);
        const auto replacement=desktopMouseXboxSampleBinding(0,81,21);
        verify(replacement&&replacement!=prior,"the probe resolves a new physical binding after the input read");
        const auto before=injected.size();
        const auto beforeMove=moves;
        offer(prior!=replacement?1u:0u); // Old virtual neutral + new physical path.
        g_xinputPads[0].wButtons=XINPUT_GAMEPAD_A;g_xinputPads[0].sThumbLX=32767;
        g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;
        modeledTick+=16;offer(0);
        verify(injected.size()==before&&moves==beforeMove,"virtual neutral cannot arm the replacement physical Xbox or promote a lower-priority pad");
        g_xinputPads[0]={};modeledTick+=16;offer(0);
        g_xinputPads[0].wButtons=XINPUT_GAMEPAD_A;g_xinputPads[0].sThumbLX=32767;
        modeledTick+=16;offer(0);
        verify(injected.size()==before+1&&moves==beforeMove+1&&injected.back().action==LeftClick,
            "verified physical neutral restores movement and the next A, not the other slot's X");
        desktopMouseObserveXboxIdentity(0,{true,false,false,false,L"PHYSICAL-REPLACEMENT",Kind::Physical,81,81,21,21},modeledTick,session);
        verify(desktopMouseXboxSampleBinding(0,81,21)==replacement,"an unchanged path keeps the same binding on re-observation");
        const auto clear=g_desktopMouseMapper.pointerContinuation();
        verify(clear&&clear->source.slot==0&&clear->source.binding==replacement,"delivered motion names the same verified physical slot and binding");
        desktopMouseDisarm();g_xinputPads[0]={};g_xinputPads[1]={};slot(0,Kind::Virtual,true);
    }
    for(const unsigned reason:{0u,1u,2u,3u}){
        // Unknown, a different physical path, virtual reclassification, or an
        // excluded slot. Keep the global epochs unchanged for these transitions.
        slot(1,Kind::Physical,true);g_xinputPads[1]={};cursor={-300,30};
        armFocusCase(false);read(2);desktopMousePump();
        const auto before=injected.size();
        g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;g_xinputPads[1].sThumbLX=32767;
        modeledTick+=16;read(2);desktopMousePump();
        const auto pointer=g_desktopMouseMapper.pointerContinuation();
        verify(pointer&&injected.size()==before+1&&injected.back().kind==Event::Down,"old Xbox owns A and the pointer");
        const auto session=g_desktopMouseFeedSession.load();
        const auto probe=[&](unsigned index,Kind kind,std::wstring_view path){
            desktopMouseObserveXboxIdentity(index,{true,false,false,false,path,kind,81,81,21,21},modeledTick,session);
        };
        const auto samplesBeforeProbes=g_mousePolicy.samples;
        probe(0,Kind::Virtual,L"unrelated-virtual");
        for(unsigned i=0;i<10000;++i)probe(1,Kind::Physical,L"KNOWN-ENDPOINT");
        desktopMouseRetireExcludedXbox(2,modeledTick,session);
        verify(g_desktopMouseSourceFence.current(pointer->serial)&&g_mousePolicy.samples==samplesBeforeProbes,
            "stable verified Xbox and changes to another slot cannot retire the selected Xbox");
        modeledTick+=16;g_xinputPads[1].wButtons|=XINPUT_GAMEPAD_X;read(2);
        const auto beforeRetireMove=moves;
        const auto retire=[&]{
            if(reason==0)probe(1,Kind::Unknown,L"");
            else if(reason==1)probe(1,Kind::Physical,L"replacement-endpoint");
            else if(reason==2)probe(1,Kind::Virtual,L"virtual-endpoint");
            else desktopMouseRetireExcludedXbox(0,modeledTick,session);
        };
        // Exercise retirement both before take() and during dispatch, after
        // the worker already removed the batch from the mailbox.
        if(reason==1||reason==2)onceAtHit=retire;else retire();
        desktopMousePump();desktopMousePump();
        verify(!onceAtHit&&!g_desktopMouseSourceFence.current(pointer->serial)&&moves==beforeRetireMove&&
            injected.size()==before+2&&injected.back().kind==Event::Up&&injected.back().action==LeftClick,
            "before the next offer, retire queued or in-flight movement and X; release A exactly once");
        // Unknown can recover with the SAME per-slot binding episode.
        // A physical replacement or a recovered source still needs neutral.
        if(reason==0)probe(1,Kind::Physical,L"known-endpoint");
        if(reason==2)probe(1,Kind::Physical,L"replacement-endpoint");
        modeledTick+=16;read(2);desktopMousePump();
        verify(moves==beforeRetireMove&&injected.size()==before+2,"a recovered or replaced Xbox cannot replay held input");
        g_xinputPads[1]={};modeledTick+=16;read(2);desktopMousePump();
        g_xinputPads[1].sThumbLX=32767;g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;
        modeledTick+=16;read(2);desktopMousePump();
        verify(moves==beforeRetireMove+1&&injected.size()==before+3&&injected.back().kind==Event::Down&&
            injected.back().action==RightClick,"fresh neutral restores stick motion and the next X press");
        desktopMouseDisarm();
    }
    slot(1,Kind::Physical,true);g_xinputPads[1]={};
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
        const auto oldWakes=g_mousePolicy.wakes;
        // The old empty inventory is still valid and no foreground callback has run.
        if(mouse)observedWindow=11;else observedPid=21;
        read(2);desktopMousePump();
        verify(injected.size()==before+2&&injected.back().kind==Event::Up&&injected.back().action==action&&
            !g_desktopMouseFeeding&&g_desktopMouseBoundary==oldBoundary+1&&g_mousePolicy.wakes==oldWakes+1,
            "live foreground handoff releases the hold without waiting for an event or game scan");
        observedWindow=10;observedPid=20;
        armFocusCase(mouse);read(2);desktopMousePump();
        verify(injected.size()==before+2,"a still-held physical input cannot replay after returning to desktop");
        g_xinputPads[1].wButtons=0;read(2);desktopMousePump();
        g_xinputPads[1].wButtons=button;read(2);desktopMousePump();
        verify(injected.size()==before+3&&injected.back().kind==Event::Down&&injected.back().action==action,
            "neutral followed by a new press re-arms desktop input");
        desktopMouseDisarm();
    }

    {
        const auto savedTick=modeledTick;
        g_xinputPads[1]={};hit=hwnd(30);cursor={-200,30};
        armFocusCase(false);
        g_desktopMouseContext.desktopFocusEpoch=g_desktopMouseFocusEpoch.load();
        const auto feed=g_desktopMouseFeedSession.load(),boundary=g_desktopMouseBoundary.load();
        const auto step=[&]{modeledTick+=16;read(2);desktopMousePump();};
        step();
        g_xinputPads[1].sThumbLX=32767;step();
        observedWindow=11;hitRoot=hwnd(11);desktopMouseNoteForeground();
        g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;
        auto before=moves;const auto outputs=injected.size(),info=static_cast<size_t>(cursorInfoReads);
        guiReady=false; // The provisional route never waits on the GUI thread.
        foregroundOwnerUnavailable=true;
        step();
        verify(moves==++before&&injected.size()==outputs+1&&injected.back().action==RightClick&&
            g_desktopMouseFeeding&&g_desktopMouseFeedSession==feed&&g_desktopMouseBoundary==boundary,
            "transient foreground owner loss continues held stick and right-click without rearming or GUI observation");
        foregroundOwnerUnavailable=false;
        g_xinputPads[1].wButtons=0;step();
        verify(moves==++before&&injected.size()==outputs+2&&injected.back().kind==Event::Up&&cursorInfoReads==info,
            "pending focus preserves right-button up without waking a hidden cursor");
        auto known=g_desktopMouseContext;known.window=11;known.desktopFocusEpoch=g_desktopMouseFocusEpoch.load();
        auto stale=known;--stale.desktopFocusEpoch;stale.game=true;
        desktopMouseObserveFocusVerdict(stale);
        verify(g_desktopMouseFeeding,"late negative verdict cannot stop a newer focus");
        guiReady=true;
        verify(desktopMouseRebindFocus(known,[]{return true;})==FocusRebind::Rebound&&
            !g_desktopMousePendingFocusSince&&g_desktopMouseFeedSession==feed,
            "confirmed desktop adopts the new window without clearing the live feed");
        step();verify(moves==++before,"the same stick continues through the settled verdict");
        observedWindow=10;hitRoot=hwnd(10);desktopMouseNoteForeground();step();
        auto game=known;game.window=10;game.desktopFocusEpoch=g_desktopMouseFocusEpoch.load();game.game=true;
        desktopMouseObserveFocusVerdict(game);
        before=moves;step();
        verify(!g_desktopMouseFeeding&&moves==before,"a current game verdict stops before any further mapped input");

        g_xinputPads[1]={};armFocusCase(false);
        g_desktopMouseContext.desktopFocusEpoch=g_desktopMouseFocusEpoch.load();step();
        g_xinputPads[1].sThumbLX=32767;step();
        observedWindow=0;desktopMouseNoteForeground();step();
        verify(g_desktopMousePendingFocusSince.has_value(),"temporary null foreground starts the bounded grace");
        const auto began=*g_desktopMousePendingFocusSince;
        observedWindow=11;hitRoot=hwnd(11);desktopMouseNoteForeground();step();
        verify(g_desktopMousePendingFocusSince==began,"focus churn does not renew the grace period");
        modeledTick=began+ymcc::mousePolicy::ForegroundTransientGraceMs-16;
        before=moves;step();
        verify(!g_desktopMouseFeeding&&moves==before,"the grace expires even while the stick remains held");
        desktopMouseDisarm();observedWindow=10;hitRoot=hwnd(10);g_xinputPads[1]={};modeledTick=savedTick;
    }

    for(const bool gameConfirmed:{false,true}){
        const auto savedTick=modeledTick;
        g_xinputPads[1]={};hit=hwnd(30);cursor={-200,30};
        armFocusCase(false);g_desktopMouseContext.desktopFocusEpoch=g_desktopMouseFocusEpoch.load();
        const auto step=[&]{modeledTick+=16;read(2);desktopMousePump();};
        step();g_xinputPads[1].sThumbLX=32767;step();
        const auto before=injected.size();
        const auto changeAtClick=[&]{
            observedWindow=11;hitRoot=hwnd(11);desktopMouseNoteForeground();
            if(gameConfirmed){auto game=noGame;game.game.pid=observedPid;publish(game);}
        };
        onceAtHit=[&]{onceAtHit=changeAtClick;};
        g_xinputPads[1].wButtons=gameConfirmed?XINPUT_GAMEPAD_A:XINPUT_GAMEPAD_X;step();
        verify(!onceAtHit&&injected.size()==before+(gameConfirmed?0:1),
            "click hit testing reroutes across ordinary focus but never into a confirmed game");
        if(!gameConfirmed)verify(injected.back().kind==Event::Down&&injected.back().action==RightClick,
            "focus transition submits one right-button down");
        g_xinputPads[1].wButtons=0;step();
        if(!gameConfirmed)verify(injected.size()==before+2&&injected.back().kind==Event::Up&&injected.back().action==RightClick,
            "focus transition submits one corresponding right-button up");
        publish(noGame);desktopMouseDisarm();observedWindow=10;hitRoot=hwnd(10);g_xinputPads[1]={};modeledTick=savedTick;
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
        verify(!desktopMouseFocusGap(g_desktopMouseContext),"a live desktop feed cannot use activation-gap deferral");
        const auto beforeGap=g_desktopMouseContext;
        observedWindow=0;desktopMouseFocusBoundary();desktopMousePump();
        verify(injected.size()==beforeFocus+1&&injected.back().kind==Event::Up&&!g_desktopMouseFeeding&&desktopMouseFocusGap(beforeGap),
            "null foreground releases the held button before deferring pointer state");
        const auto duringGap=injected.size();
        const auto gapMoves=moves;
        step();step();
        verify(desktopMouseFocusGap(beforeGap)&&injected.size()==duringGap&&moves==gapMoves,
            "the activation gap never sends new motion or downs");
        sleepCurrent=false;verify(!desktopMouseFocusGap(beforeGap),"revoked power aborts an activation gap");sleepCurrent=true;
        auto activeGame=noGame;activeGame.game.pid=55;publish(activeGame);
        verify(!desktopMouseFocusGap(beforeGap),"a positive game aborts an activation gap");publish(noGame);
        g_desktopMouseSummonUntil=modeledTick+100;
        verify(!desktopMouseFocusGap(beforeGap),"summon aborts an activation gap");g_desktopMouseSummonUntil=0;
        observedWindow=11;hitRoot=hwnd(11);desktopMouseFocusBoundary();desktopMousePump();
        verify(injected.size()==duringGap&&!g_desktopMouseFeeding&&!desktopMouseFocusGap(beforeGap),
            "a real foreground exits deferral without replaying the old click");
        auto next=previousContext;
        next.window=observedWindow;next.pid=observedPid;
        next.desktopBoundary=g_desktopMouseBoundary.load();next.desktopSafety=g_desktopMouseSafety.load();
        const auto previousSession=g_desktopMouseFeedSession.load();
        const auto current=[] {return true;};
        verify(desktopMouseRebindFocus(next,[]{return false;})==FocusRebind::Rejected&&!g_desktopMouseFeeding,
            "a superseding policy request prevents fast focus rebind");
        sleepCurrent=false;
        verify(desktopMouseRebindFocus(next,current)==FocusRebind::Rejected&&!g_desktopMouseFeeding,"a revoked power receipt prevents fast focus rebind");
        sleepCurrent=true;
        modeledCoordinatorPower=g_desktopMousePower;++modeledCoordinatorPower->observedNotificationSequence;
        verify(!desktopMouseFocusCanResume(g_desktopMouseFocusResume,next,desktopMouseDeckPower(*modeledCoordinatorPower),modeledTick)&&
            desktopMouseRebindFocus(next,current)==FocusRebind::Rejected&&!g_desktopMouseFeeding,
            "a same-generation notification prevents replay of the previous pointer continuation");
        modeledCoordinatorPower.reset();
        auto changedRules=next;++changedRules.rulesEpoch;
        verify(desktopMouseRebindFocus(changedRules,current)==FocusRebind::Rejected&&!g_desktopMouseFeeding,"a rule epoch change cannot reuse the old stick proof");
        if(button==XINPUT_GAMEPAD_A){
            std::latch acquired(1),release(1);
            std::jthread owner([&]{std::lock_guard lock(g_mouseModeMx);acquired.count_down();release.wait();});
            acquired.wait();
            const auto refused=desktopMouseRebindFocus(next,current)==FocusRebind::Busy&&!g_desktopMouseFeeding;
            const auto refusedUnsafe=desktopMouseRebindFocus(changedRules,current)==FocusRebind::Rejected;
            release.count_down();owner.join();
            verify(refused&&refusedUnsafe,"only a qualified fast rebind defers on the provider operation mutex");
            verify(providerAvailable==1,"releasing the mutex signals exactly one interested worker");
        }
        verify(desktopMouseRebindFocus(next,current)==FocusRebind::Rebound&&g_desktopMouseFeeding&&g_desktopMouseFeedSession==previousSession+1,
            "verified Explorer handoff rebinds immediately with a fresh input session");
        const auto afterFocus=moves;
        step();
        verify(moves==afterFocus,"first rebound sample does not move with stale frame timing");
        observedWindow=10;hitRoot=hwnd(10);desktopMouseFocusBoundary();desktopMousePump();
        next.window=observedWindow;next.desktopBoundary=g_desktopMouseBoundary.load();
        verify(desktopMouseRebindFocus(next,current)==FocusRebind::Rebound&&g_desktopMouseFeedSession==previousSession+2,
            "a second confirmed shell handoff before the first new move preserves the pushed stick");
        step();step();
        verify(moves==afterFocus+1&&injected.size()==beforeFocus+1,
            "the second shell window resumes the pushed stick but never replays the held click");
        g_xinputPads[1].wButtons=0;step();
        g_xinputPads[1].wButtons=button;step();
        verify(injected.size()==beforeFocus+2&&injected.back().kind==Event::Down&&injected.back().action==action,
            "the next intentional click works without re-centering the stick");
        desktopMouseDisarm();observedWindow=10;hitRoot=hwnd(10);
    }

    {
        g_xinputPads[1]={};cursor={-200,30};
        armFocusCase(false);
        g_desktopMouseContext.explorer=true;
        g_desktopMouseContext.foregroundClass="CabinetWClass";
        read(2);desktopMousePump();
        const auto step=[&]{modeledTick+=16;read(2);desktopMousePump();};
        const auto beforeClick=injected.size();
        g_xinputPads[1].sThumbLX=32767;g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;
        step();
        verify(injected.size()==beforeClick+1&&injected.back().kind==Event::Down&&injected.back().action==RightClick,
            "Explorer owns X before the captured popup activation gap");

        activeMissing=true;guiFlags=GUI_POPUPMENUMODE;menuOwner=modelForeground();
        capture=hwnd(60);hitAtStart=hit=hwnd(30);
        cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
        const auto beforeMove=moves,beforeWake=cursorWakeAttempts,beforeVisibility=cursorInfoReads;
        const auto noExtraInput=[&]{return injected.size()==beforeClick+2&&
            cursorWakeAttempts==beforeWake&&cursorInfoReads==beforeVisibility;};
        g_xinputPads[1].wButtons=0;
        step();
        verify(noExtraInput()&&injected.back().kind==Event::Up&&injected.back().action==RightClick&&
            !g_desktopMouseMapper.pointerButtonHeld(),"captured Explorer popup settles X once without a wake");
        verify(moves==beforeMove+1,"X release keeps moving toward an offset captured popup inside its original Explorer root");
        hit=hwnd(60);
        step();
        verify(moves==beforeMove+2&&noExtraInput(),"held stick can enter the exact captured popup from its original Explorer root");
        hitAtStart=hwnd(60);
        g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A|XINPUT_GAMEPAD_LEFT_SHOULDER;
        step();
        verify(moves==beforeMove+3&&noExtraInput(),"captured Explorer popup allows only positioning during the activation gap");
        g_xinputPads[1].wButtons=0;

        const auto denyMove=[&](const char* detail){
            const auto prior=moves;step();verify(moves==prior&&noExtraInput(),detail);
        };
        hitAtStart=hwnd(11);
        denyMove("captured Explorer popup cannot pull the pointer in from another same-process root");
        hitAtStart=hwnd(99);
        denyMove("captured Explorer popup cannot pull the pointer in from a foreign window");
        hitAtStart=hwnd(65);
        denyMove("another thread in the same Explorer root cannot approach the captured popup");
        hitAtStart=hwnd(30);hit=hwnd(11);
        denyMove("approach cannot enter another same-process root");
        hit=hwnd(99);
        denyMove("approach cannot enter a foreign window");
        hit=hwnd(60);
        onceAtHit=[]{onceAtHit=[]{hit=hwnd(99);};};
        denyMove("a late hit replacement invalidates the approach to the captured popup");
        hit=hwnd(60);
        onceAtHit=[]{onceAtHit=[]{onceAtHit=[]{capture=hwnd(99);};};};
        denyMove("recapture during the second approach hit check still stops movement");
        hitAtStart=hwnd(60);hit=hwnd(30);
        denyMove("captured Explorer popup cannot move out to the folder");
        hitAtStart=capture=hit=hwnd(61);
        denyMove("same-process popup on another thread cannot qualify during the gap");
        hitAtStart=hit=hwnd(60);capture=hwnd(99);
        denyMove("foreign capture cannot qualify as the foreground Explorer popup");
        capture=hwnd(60);menuOwner=hwnd(11);
        denyMove("another same-process root cannot lend its menu owner to the foreground");
        menuOwner=modelForeground();onceAtHit=[]{capture=hwnd(99);};
        denyMove("captured Explorer popup rejects changed capture during hit testing");
        capture=hwnd(60);onceAtHit=[]{menuOwner=hwnd(99);};
        denyMove("captured Explorer popup rejects changed menu owner during hit testing");
        menuOwner=modelForeground();onceAtHit=[]{guiFlags=0;};
        denyMove("captured Explorer popup rejects lost menu mode during hit testing");
        guiFlags=GUI_POPUPMENUMODE;revokeAtHit=true;
        denyMove("captured Explorer popup cannot outlive its exact foreground lease");
        observedWindow=10;revokeAtHit=false;

        activeMissing=false;guiFlags=0;menuOwner=capture=nullptr;
        hitAtStart.reset();hit=hwnd(30);cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
        desktopMouseDisarm();
    }

    // Earlier synthetic visibility cases use a later clock epoch.
    // Do not inherit their absolute wake deadline when the model rewinds.
    modeledTick=std::max<ULONGLONG>(modeledTick,8000);
    const auto beforePointerDemand=modeledTick;
    for(const unsigned preset:{0u,1u}){
        const auto previousProfile=g_desktopMouseActiveProfile;
        const auto previousCursor=cursor;
        g_desktopMouseActiveProfile=defaults(static_cast<int>(preset));
        g_desktopMouseStickInterest.store(stickInterest(g_desktopMouseActiveProfile));
        g_xinputPads[1]={};cursor={-200,30};
        verify(deckProof(DeckState::Clear,modeledTick),"refresh Deck proof for pointer observer demand");
        armFocusCase(false);read(2);desktopMousePump();
        const auto step=[&]{modeledTick+=16;read(2);desktopMousePump();};
        const auto hookRequests=cursorHookReconciles;
        const auto button=defaults(static_cast<int>(preset)).buttons[A];
        auto& pad=g_xinputPads[1];
        auto& pointer=preset==0?pad.sThumbLX:pad.sThumbRX;
        auto& nonPointer=preset==0?pad.sThumbRY:pad.sThumbLY;
        pointer=32767;
        step();
        verify(g_desktopMouseCursorDemand&&cursorHookReconciles==hookRequests+1,
            "a qualified pointer gesture requests the observer in either preset");
        const auto beforeClick=injected.size();
        pad.wButtons=XINPUT_GAMEPAD_A;
        step();
        verify(g_desktopMouseCursorDemand&&injected.size()==beforeClick+1&&
            injected.back().kind==Event::Down&&injected.back().action==button,
            "pressing a mapped button while pointing retains the observer and owns the requested down");
        pointer=0;
        const auto visibilityReads=cursorInfoReads;
        step();
        verify(!g_desktopMouseCursorDemand&&cursorHookReconciles==hookRequests+2&&g_desktopMouseInputActive&&g_desktopMouseFeeding,
            "a held button alone releases cursor observation without retiring desktop input");
        nonPointer=32767;
        for(int i=0;i<8;++i)step();
        verify(!g_desktopMouseCursorDemand&&cursorHookReconciles==hookRequests+2&&cursorInfoReads==visibilityReads,
            "non-pointer stick and button input do not resubscribe or read visibility");
        verify(std::any_of(injected.begin()+beforeClick,injected.end(),[&](const Event& e){
            return preset==0?e.kind==Event::Wheel:e.kind==Event::Down&&e.action==Up;
        }),"the other stick can still scroll or navigate while the cursor observer is closed");
        pad.wButtons=0;
        step();
        verify(std::count_if(injected.begin()+beforeClick,injected.end(),[&](const Event& e){return e.kind==Event::Up&&e.action==button;})==1,
            "the held button releases once after the observer is closed");
        verify(g_desktopMouseInputActive&&!g_desktopMouseCursorDemand&&cursorHookReconciles==hookRequests+2,
            "non-pointer stick alone does not keep the observer alive");
        nonPointer=0;
        step();
        pointer=32767;
        step();
        verify(g_desktopMouseCursorDemand&&cursorHookReconciles==hookRequests+3&&cursorInfoReads==visibilityReads+1,
            "the next pointer gesture resubscribes and samples visibility without waiting for a hook event");
        desktopMouseDisarm();cursor=previousCursor;
        g_desktopMouseActiveProfile=previousProfile;
        g_desktopMouseStickInterest.store(stickInterest(previousProfile));
        g_xinputPads[1]={};
    }
    modeledTick=beforePointerDemand;
    verify(deckProof(DeckState::Clear,modeledTick),"restore the original fixture clock and Deck proof after pointer demand tests");
    for(const WORD button:std::array<WORD,2>{XINPUT_GAMEPAD_A,XINPUT_GAMEPAD_X}){
        const auto action=button==XINPUT_GAMEPAD_A?LeftClick:RightClick;
        for(bool hideOnRelease:{false,true}){
            modeledTick+=160;
            verify(deckProof(DeckState::Clear,modeledTick),"refresh Deck proof for the mouse button edge");
            g_xinputPads[1]={};cursor={-200,30};
            armFocusCase(false);
            g_desktopMouseContext.explorer=true;
            g_desktopMouseContext.foregroundClass="CabinetWClass";
            read(2);desktopMousePump();
            const auto step=[&]{modeledTick+=16;read(2);desktopMousePump();};
            const auto beforeClick=injected.size();
            if(hideOnRelease){
                g_xinputPads[1].wButtons=button;step();
                verify(injected.size()==beforeClick+1&&injected.back().kind==Event::Down&&injected.back().action==action,
                    "Explorer owns the click before the hidden release edge");
            }
            cursorFlags=CURSOR_SUPPRESSED;++g_desktopMouseCursorEpoch;
            const auto beforeMove=moves,beforeWake=cursorWakeAttempts,beforeRead=cursorInfoReads;
            g_xinputPads[1].sThumbLX=32767;g_xinputPads[1].wButtons=hideOnRelease?0:button;step();
            verify(injected.size()==beforeClick+(hideOnRelease?2u:1u)&&injected.back().action==action&&
                injected.back().kind==(hideOnRelease?Event::Up:Event::Down),"button edges retain exactly one intended click event");
            verify(moves==beforeMove+1&&cursorWakeAttempts==beforeWake&&cursorInfoReads==beforeRead,
                hideOnRelease?"hidden click release positions without sending a cursor wake before the menu state arrives":
                    "hidden click press positions without sending a cursor wake before the button down");
            g_xinputPads[1].wButtons=0;
            if(!hideOnRelease)step();
            step();
            verify(injected.size()==beforeClick+2&&cursorWakeAttempts==beforeWake+1&&cursorInfoReads==beforeRead+1,
                "ordinary movement can wake the hidden cursor after click processing ends");
            desktopMouseDisarm();cursorFlags=CURSOR_SHOWING;++g_desktopMouseCursorEpoch;
        }
    }

    g_xinputPads[1]={};cursor={-200,30};
    armFocusCase(false);read(2);desktopMousePump();
    g_xinputPads[1].sThumbLX=32767;modeledTick+=16;read(2);desktopMousePump();
    const auto firstRetirement=modeledTick;
    observedWindow=11;hitRoot=hwnd(11);desktopMouseFocusBoundary();desktopMousePump();
    auto nextShell=previousContext;
    nextShell.window=observedWindow;nextShell.desktopBoundary=g_desktopMouseBoundary.load();
    nextShell.desktopSafety=g_desktopMouseSafety.load();
    const auto current=[] {return true;};
    modeledTick=firstRetirement+740;
    verify(desktopMouseRebindFocus(nextShell,current)==FocusRebind::Rebound,"first shell rebind is still within its original handoff allowance");
    ++modeledTick;read(2);desktopMousePump(); // zero-delta sample, no new delivered motion
    observedWindow=10;hitRoot=hwnd(10);desktopMouseFocusBoundary();desktopMousePump();
    nextShell.window=observedWindow;nextShell.desktopBoundary=g_desktopMouseBoundary.load();
    verify(g_desktopMouseFocusResume.retiredAt==firstRetirement,"rebinding without new movement never extends the handoff age");
    modeledTick=firstRetirement+751;
    verify(desktopMouseRebindFocus(nextShell,current)==FocusRebind::Rejected&&!g_desktopMouseFeeding,
        "the second shell rebind cannot renew stale movement from the first window");
    desktopMouseDisarm();

    g_xinputPads[1]={};cursor={-200,30};
    armFocusCase(false);read(2);desktopMousePump();
    g_xinputPads[1].sThumbLX=32767;modeledTick+=16;read(2);desktopMousePump();
    const auto beforeDenied=injected.size(),beforeDeniedMove=static_cast<std::size_t>(moves);
    hit=hwnd(99);g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;modeledTick+=16;read(2);desktopMousePump();
    hit=hwnd(30);modeledTick+=16;read(2);desktopMousePump();
    verify(injected.size()==beforeDenied&&moves==beforeDeniedMove+1,
        "a denied right-click never retries on a different target or latches a pushed stick");
    observedWindow=11;hitRoot=hwnd(11);desktopMouseFocusBoundary();desktopMousePump();
    const auto deniedResume=g_desktopMouseFocusResume;
    desktopMouseBoundary();armFocusCase(false);desktopMouseResumePointer(deniedResume,modeledTick);
    const auto afterHardBoundary=moves;
    for(int i=0;i<2;++i){modeledTick+=16;read(2);desktopMousePump();}
    verify(moves==afterHardBoundary,"a safety boundary prevents motion continuation even after fresh desktop admission");
    desktopMouseDisarm();g_xinputPads[1]={};observedWindow=10;hitRoot=hwnd(10);

    // Delay the policy consumer, not the sampler or foreground. A queued
    // edge must not turn a short stall into a mandatory stick recenter.
    {
        const auto savedTick=modeledTick;
        const auto savedProof=*g_gameValveObservation.load();
        enum Gap { SameSource, Neutral, Remap, Silence, Revoked, Repeated };
        for(const auto gap:{SameSource,Neutral,Remap,Silence,Revoked,Repeated}){
            modeledTick=savedTick;
            auto proof=savedProof;proof.qualificationObservedAt=modeledTick;publish(proof);
            verify(deckProof(DeckState::Clear,modeledTick),"refresh Deck proof before the sample-gap case");
            g_xinputPads[1]={};cursor={-300,30};armFocusCase(false);
            const auto step=[&]{modeledTick+=16;read(2);desktopMousePump();};
            step();
            g_xinputPads[1].sThumbLX=32767;step();
            g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;step();
            const auto delivered=injected.size();const auto beforeGap=moves;
            verify(injected.back().kind==Event::Down&&injected.back().action==RightClick&&
                g_desktopMouseMapper.pointerContinuation().has_value(),"pointer moved and X is owned before the consumer gap");

            // A stale edge requests an additional wheel action. It must
            // never be dispatched, nor can fresh held actions replay it.
            modeledTick+=16;
            g_xinputPads[1].wButtons|=XINPUT_GAMEPAD_LEFT_SHOULDER;
            g_xinputPads[1].sThumbRY=32767;
            if(gap==Neutral)g_xinputPads[1]={};
            read(2);
            modeledTick+=gap==Silence?400:125;
            if(gap==Remap){
                // Simulate loss and republication of the same slot.
                read(0);++modeledTick;read(2);
            }
            if(gap==Revoked)desktopMouseBoundary();
            desktopMousePump();
            verify(moves==beforeGap&&injected.size()==delivered+1&&injected.back().kind==Event::Up&&
                injected.back().action==RightClick,"stale samples emit only the owed X release");

            if(gap==Repeated){
                // Keep publishing live held input but offer no fresh frame
                // to the worker. Stale samples cannot renew the allowance.
                for(int i=0;i<3;++i){modeledTick+=16;read(2);modeledTick+=125;desktopMousePump();}
            }
            if(gap==Silence||gap==Revoked){
                verify(!g_desktopMouseFeeding,"the existing watchdog and safety boundary retire the old feed");
                armFocusCase(false);
            }
            g_xinputPads[1].sThumbLX=32767;
            g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X|XINPUT_GAMEPAD_LEFT_SHOULDER;
            g_xinputPads[1].sThumbRY=32767;
            for(int i=0;i<10;++i)step();
            verify((gap==SameSource?moves>beforeGap:moves==beforeGap)&&injected.size()==delivered+1,
                gap==SameSource?"fresh held stick resumes after a stale sample without replaying click or wheel":
                "a stale neutral, remap, expired allowance or safety revocation cannot carry the gesture");
            if(gap==SameSource){
                // Center the scroll stick while the pointer stick is still
                // moving. Both edges arrive before the next paced sample.
                g_xinputPads[1].sThumbRY=0;modeledTick+=4;read(2);
                g_xinputPads[1].sThumbRY=32767;modeledTick+=4;read(2);
                desktopMousePump();
                for(int i=0;i<10;++i)step();
                verify(injected.size()>delivered+1&&std::all_of(injected.begin()+delivered+1,injected.end(),
                    [](const Event& e){return e.kind==Event::Wheel&&e.action==0;}),
                    "a short scroll-stick neutral re-arms scroll without re-centering the pointer stick or replaying buttons");
                const auto beforeNewClick=injected.size();
                g_xinputPads[1].wButtons=0;g_xinputPads[1].sThumbRY=0;step();
                g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;step();
                verify(injected.size()==beforeNewClick+1&&injected.back().kind==Event::Down&&injected.back().action==RightClick,
                    "a new click works once X has been physically released, without centering the pointer stick");
            }
            desktopMouseDisarm();
        }
        modeledTick=savedTick;publish(savedProof);
        verify(deckProof(DeckState::Clear,modeledTick),"restore the modeled Deck proof after the gap cases");
        g_xinputPads[1]={};
    }

    cursor={-300,30};armFocusCase(false);read(2);desktopMousePump();
    const auto scrollStep=[&]{modeledTick+=16;read(2);desktopMousePump();};
    auto& scrollPad=g_xinputPads[1];
    scrollPad.sThumbLX=32767;scrollStep();
    const auto scrollStart=injected.size();
    scrollPad.wButtons=XINPUT_GAMEPAD_X;scrollStep();
    verify(injected.size()==scrollStart+1&&injected.back().kind==Event::Down&&injected.back().action==RightClick,
        "right click is held before a temporary denial of the wheel route");
    auto beforeWheelMoves=moves;
    focus=hwnd(99);scrollPad.sThumbRY=32767;
    for(int i=0;i<8;++i)scrollStep();
    verify(injected.size()==scrollStart+1&&moves==beforeWheelMoves+8&&g_desktopMouseMapper.pointerButtonHeld(),
        "blocked analog wheel must not release the right button or latch the left stick");
    scrollPad.sThumbRY=0;
    beforeWheelMoves=moves;
    scrollPad.wButtons|=XINPUT_GAMEPAD_LEFT_SHOULDER;scrollStep();
    focus=hwnd(30);scrollStep();
    verify(injected.size()==scrollStart+1&&moves==beforeWheelMoves+2&&g_desktopMouseMapper.pointerButtonHeld(),
        "a denied wheel-button edge does not latch motion or replay when focus returns");
    scrollPad.wButtons=0;scrollStep();
    verify(injected.size()==scrollStart+2&&injected.back().kind==Event::Up&&injected.back().action==RightClick,
        "physical release still settles the original right button after wheel denial");
    scrollPad.wButtons=XINPUT_GAMEPAD_LEFT_SHOULDER;scrollStep();
    verify(injected.size()==scrollStart+3&&injected.back().kind==Event::Wheel&&injected.back().action==WheelUp,
        "a fresh wheel-button edge works once focus is qualified without centering the left stick");
    desktopMouseDisarm();scrollPad={};

    const auto beforeExpiryTick=modeledTick;
    const auto expiryTick=noGame.qualificationObservedAt+ymcc::mousePolicy::DesktopGameProofMaxAgeMs;
    modeledTick=expiryTick-1;
    verify(deckProof(DeckState::Clear,modeledTick),"qualify Deck owner independently for the game expiry check");
    armFocusCase(true);
    g_xinputPads[1].wButtons=0;read(2);desktopMousePump();
    using DeadlineClock=std::chrono::steady_clock;
    verify(desktopMouseDeadline()==DeadlineClock::time_point::max(),"an expiring proof alone adds no neutral or idle deadline");
    const auto beforeExpiry=injected.size();
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;read(2);desktopMousePump();
    verify(injected.size()==beforeExpiry+1&&injected.back().kind==Event::Down&&injected.back().action==RightClick,
        "right button is admitted just before proof expiry");
    const auto expiryDeadline=desktopMouseDeadline();
    verify(expiryDeadline<=DeadlineClock::now()+std::chrono::milliseconds(1),
        "a held button caps the existing worker wait at no-game proof expiry");
    const auto expiryWakes=g_mousePolicy.samples;
    ++modeledTick;read(2);
    verify(g_mousePolicy.samples==expiryWakes,"continued physical hold adds no mailbox wake at proof expiry");
    g_domainLogEnabled[1]=true;
    desktopMousePump();
    verify(injected.size()==beforeExpiry+2&&injected.back().kind==Event::Up&&injected.back().action==RightClick&&
        !g_desktopMouseFeeding,"proof expiry releases the right button without a focus change, game event or physical release");
    verify(fact("feedGameProof")==1&&fact("feedSilence")==1,"game proof retirement leaves the old input-silence count unchanged");
    g_domainLogEnabled[1]=false;
    auto renewed=noGame;renewed.qualificationObservedAt=modeledTick;publish(renewed);
    armFocusCase(true);read(2);desktopMousePump();
    verify(injected.size()==beforeExpiry+2,"fresh proof cannot replay a still-held physical button");
    g_xinputPads[1].wButtons=0;read(2);desktopMousePump();
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;read(2);desktopMousePump();
    verify(injected.size()==beforeExpiry+3&&injected.back().kind==Event::Down,"neutral and a new press restore right click");
    desktopMouseDisarm();
    modeledTick=beforeExpiryTick;publish(noGame);
    verify(deckProof(DeckState::Clear,modeledTick),"restore the modeled clock and its Deck proof");

    {
        const auto deckRoundTrip=[&]{
            inputHostBeginBuildPersona("steamdeck");
            inputHostSetBoundPersona("steamdeck");
            inputHostEndBuildPersona();
            inputHostClearBoundPersona();
            verify(deckProof(DeckState::Clear,modeledTick),"Deck returned ownership before desktop pump could observe it");
        };
        const auto step=[&]{modeledTick+=16;read(2);desktopMousePump();};
        const auto before=injected.size();
        const auto beforeMoves=moves;
        armFocusCase(false);g_xinputPads[1]={};cursor={-300,30};step();
        g_xinputPads[1].wButtons=XINPUT_GAMEPAD_A;g_xinputPads[1].sThumbLX=32767;step();
        verify(injected.size()==before+1&&moves==beforeMoves+1,"desktop holds A and motion before a Deck round trip");
        verify(deckProof(DeckState::Clear,modeledTick)&&desktopMouseCurrent(),"same-owner renewal does not retire a desktop lease");
        g_xinputPads[1].wButtons|=XINPUT_GAMEPAD_X;modeledTick+=16;read(2);
        deckRoundTrip();
        desktopMousePump();
        verify(!g_desktopMouseFeeding&&moves==beforeMoves+1&&injected.size()==before+2&&injected.back().kind==Event::Up&&
            injected.back().action==LeftClick,"round trip drops queued movement and X, and settles only the old A");
        armFocusCase(false);step();
        verify(injected.size()==before+2&&moves==beforeMoves+1,"held controls do not replay after new Deck clearance");
        g_xinputPads[1]={};step();g_xinputPads[1].sThumbLX=32767;step();
        verify(moves==beforeMoves+2,"fresh neutral permits physical stick motion again");

        const auto prior=g_desktopMouseContext;
        observedWindow=0;desktopMouseFocusBoundary();desktopMousePump();
        verify(desktopMouseFocusGap(prior),"same Deck lease can bridge a temporary empty foreground");
        deckRoundTrip();
        verify(!desktopMouseFocusGap(prior),"a Deck round trip ends the previous empty-foreground grace");
        auto next=prior;
        observedWindow=10;next.desktopBoundary=g_desktopMouseBoundary.load();observeDeck(next);
        verify(desktopMouseRebindFocus(next,[]{return true;})==FocusRebind::Rejected&&
            !g_desktopMouseFeeding,"a fresh Deck lease cannot reuse the retired pointer continuation");
        desktopMouseDisarm();g_xinputPads[1]={};
    }

    // Renew the Deck receipt between a pump retirement and the next policy
    // observation. The policy must not keep the now-dead confirmed ON state.
    {
        using namespace ymcc::mousePolicy;
        armFocusCase(false);
        auto sameWindow=g_desktopMouseContext;
        sameWindow.desktopOnly=true;
        desktopMouseDisarm();
        Runtime runtime;
        std::atomic<bool> loseAndRenew{false};
        std::atomic<unsigned> observations{0},enabled{0};
        const auto receipt=[](bool on){return Json{{"ok",true},{"stateKnown",true},{"controlAllowed",true},
            {"on",on},{"backend","ymcc"},{"provider","ymcc"}};};
        const auto observe=[&]{
            auto c=sameWindow;
            c.desktopBoundary=g_desktopMouseBoundary.load();
            c.desktopSafety=g_desktopMouseSafety.load();
            observeDeck(c);
            ++observations;
            return c;
        };
        runtime.start({observe,[&](bool on,const auto& valid){
            verify(valid(),"unchanged desktop allows the current provider request");
            desktopMouseDisarm();
            if(on){
                g_desktopMouseContext=observe();
                g_desktopMouseFeeding=true;
                ++enabled;
            }
            return receipt(on);
        },[&]{desktopMouseDisarm();return receipt(false);},{},[](const auto& state){
            return !state.value("on",false)||g_desktopMouseFeeding.load();
        },{},[&]{
            if(!loseAndRenew.exchange(false))return;
            verify(deckProof(DeckState::Unknown,modeledTick),"Deck read became unknown");
            desktopMousePump();
            verify(!g_desktopMouseFeeding,"unknown Deck ownership retires output");
            verify(deckProof(DeckState::Clear,modeledTick),"renewal completes before policy observation");
            runtime.wake(); // Relay the native fixture's modeled wake to the real worker.
        }},Mode::On);
        const auto initial=runtime.set(Mode::On);
        verify(initial.value("on",false)&&enabled==1,"same-window Deck recovery control starts live");
        const auto sequence=initial.at("sequence").get<std::uint64_t>();
        const auto before=observations.load();
        loseAndRenew=true;
        runtime.desktopSampleReady();
        const auto deadline=DeadlineClock::now()+std::chrono::seconds(2);
        const auto recovered=[&]{
            const auto state=runtime.state();
            return state.value("sequence",std::uint64_t{})>sequence&&state.value("on",false);
        };
        while(!recovered()&&DeadlineClock::now()<deadline)std::this_thread::sleep_for(std::chrono::milliseconds(2));
        runtime.stop();
        verify(observations>before&&enabled==2&&g_desktopMouseFeeding,
            "same-window Deck renewal re-arms a retired feed without a mode or focus change");
        desktopMouseDisarm();
    }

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
    desktopMouseGameStartupHint(11,true);
    desktopMouseGameStartupHint(11,true);
    verify(!desktopMouseCurrent()&&ymcc::processInventory::processInvalidations==1&&g_mousePolicy.wakes==launchWakes+1,
        "recognized background launch retires an otherwise valid empty receipt once");
    desktopMousePump();
    verify(injected.size()==launchOutputs+1&&injected.back().kind==Event::Up&&injected.back().action==RightClick&&
        !g_desktopMouseFeeding,"known launch releases held right button without a foreground change");
    armFocusCase(true);
    verify(!desktopMouseCurrent(),"new desktop session cannot reuse the pre-launch proof");
    auto postLaunch=noGame;++postLaunch.qualificationInventory;
    g_desktopMouseContext.desktopInventory=postLaunch.qualificationInventory;
    publish(postLaunch);
    verify(desktopMouseCurrent(),"only a post-launch empty proof can restore desktop eligibility");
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
        g_mousePolicy.wakes==pausedWakes+1&&g_desktopMouseBoundary==pausedBoundary+1,
        "recognized game launched during pause retires the old proof exactly once");
    armFocusCase(true);
    verify(!desktopMouseCurrent(),"returning from a pause cannot re-arm using the pre-launch proof");
    desktopMouseDisarm();
    ymcc::gameInventory::invalidation=noGame.qualificationInventory;publish(noGame);
    g_mousePolicyMode=2;

    {
        using ymcc::steamsession::WindowProcessCache;
        const auto originalTick=modeledTick;
        const DWORD pid=GetCurrentProcessId(); // Real cache witness; only the GameValve result is modeled.
        auto rules=std::make_shared<NativeGameRulesSnapshot>();rules->known=true;
        WindowProcessCache cache;
        const auto seed=[&]{
            cache.clear();cache.classify(pid,modeledTick,[](const auto&){return 0u;});
            verify(!cache.offerDesktopGameCreate(pid,modeledTick,[&](auto birth,const auto& image){
                automaticCandidate={image,birth};return false;
            })&&automaticCandidate.processCreated&&!automaticCandidate.path.empty(),"a declined offer does not spend the live process witness");
        };
        const auto offer=[&]{desktopMouseOfferAutomaticGame(cache,pid,rules,11);};
        auto proof=noGame;proof.qualificationObservedAt=modeledTick;publish(proof);
        armFocusCase(true);g_xinputPads[1]={};read(2);desktopMousePump();
        g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;read(2);desktopMousePump();
        const auto before=injected.size();
        const auto gameOffers=offers;
        const auto inv=ymcc::gameInventory::invalidation.load();
        const auto gameWakes=g_mousePolicy.wakes;
        seed();g_mousePolicyMode=0;offer();g_mousePolicyMode=2;
        g_desktopMouseBackendSelected=false;offer();g_desktopMouseBackendSelected=true;
        verify(offers==gameOffers&&!queued,"Off and standalone JoyXoff do not queue automatic probes");
        poolReady=false;offer();poolReady=true;
        verify(offers==gameOffers+1&&!queued&&desktopMouseCurrent(),"pool rejection neither spends the witness nor pauses input");
        modeledTick+=250;offer();offer();
        verify(offers==gameOffers+2&&queued&&!automaticQueries&&desktopMouseCurrent(),"ordinary CREATE only queues one asynchronous check");
        deliver();desktopMousePump();
        verify(automaticQueries==1&&injected.size()==before&&desktopMouseCurrent(),"below-threshold process preserves the held right click");
        modeledTick+=749;offer();
        verify(!queued,"same live process is throttled independently of the global limit");
        ++modeledTick;offer();deliver();
        verify(automaticQueries==2&&desktopMouseCurrent(),"later CREATE can recheck the same loading process once");
        modeledTick+=750;offer();verify(!queued,"third CREATE does not start a third probe");
        for(const auto rejection:{0,1,2,3,4,5}){
            // Keep the neutral watchdog alive while the held button is exercised.
            seed();modeledTick+=250;read(2);
            verify(deckProof(DeckState::Clear,modeledTick),"renew the unrelated Deck proof while advancing the probe clock");
            offer();
            verify(queued!=nullptr,"fresh candidate entered existing worker queue");
            automaticResult=rejection==0?NativeOnePidResult::Unavailable:NativeOnePidResult::Ok;
            if(rejection==1)++automaticCandidate.processCreated;
            if(rejection==2)automaticCandidate.path+=L".different";
            if(rejection==3)onceAtGameQuery=[] {sleepCurrent=false;};
            if(rejection==4)++g_gameRulesEpoch;
            if(rejection==5)g_desktopMouseBackendSelected=false;
            deliver();sleepCurrent=true;g_gameRulesEpoch=11;g_desktopMouseBackendSelected=true;
            verify(ymcc::gameInventory::invalidation==inv&&g_mousePolicy.wakes==gameWakes&&desktopMouseCurrent(),
                "unavailable, reused PID, different image, revoked power, stale rules or a switched backend cannot retire desktop proof");
        }
        seed();modeledTick+=250;offer();
        verify(queued!=nullptr&&desktopMouseCurrent(),"confirmed process still needs the asynchronous completion");
        read(2);deliver();desktopMousePump();desktopMousePump();
        verify(ymcc::gameInventory::invalidation==inv+1&&g_mousePolicy.wakes==gameWakes+1&&injected.size()==before+1&&
            injected.back().kind==Event::Up&&injected.back().action==RightClick&&!g_desktopMouseFeeding,
            "confirmed same-instance game retires proof and releases the held right click exactly once");
        ymcc::gameInventory::invalidation=inv;modeledTick=originalTick;publish(noGame);
        offers=gameOffers;
        verify(deckProof(DeckState::Clear,modeledTick),"restore the Deck proof for subsequent cases");
    }

    auto launchRules=std::make_shared<NativeGameRulesSnapshot>();
    launchRules->known=true;
    launchRules->configured={L"test-game",L"excluded",L"system-excluded"};
    launchRules->excludes={L"excluded",L"explicit-game"};
    launchRules->whitelist={L"explicit-*"};
    g_gameRulesSnapshot=launchRules;
    const auto launchBoundary=g_desktopMouseBoundary.load();
    const auto launchResult=[]() -> INT_PTR {return 33;};
    const auto launchRefused=[]() -> INT_PTR {return 32;};
    for(const auto path:{L"C:\\tools\\ordinary.exe",L"C:\\games\\excluded.exe",L"C:\\games\\system-excluded.exe",L"C:\\games\\test-game.zip"})
        verify(desktopMouseWithExecutableLaunch(path,launchResult)==33&&g_desktopMouseBoundary==launchBoundary,
            "ordinary and excluded executable launches and non-executables keep the desktop session");
    g_desktopMouseBackendSelected=false;
    for(const auto provider:{"joyxoff","steamdeck"}){
        backend=provider;
        verify(desktopMouseWithExecutableLaunch(L"Test-Game.exe",launchRefused)==32&&g_desktopMouseBoundary==launchBoundary,
            "non-YMCC provider is unaffected by the executable launch guard");
    }
    backend="ymcc";g_desktopMouseBackendSelected=true;
    const auto launchTestTick=modeledTick;
    armFocusCase(true);
    g_xinputPads[1].wButtons=0;read(2);desktopMousePump();
    g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;read(2);desktopMousePump();
    const auto beforeDirectLaunch=injected.size();
    verify(beforeDirectLaunch&&injected.back().kind==Event::Down&&injected.back().action==RightClick,
        "right button is owned before the shell dispatch");
    verify(desktopMouseWithExecutableLaunch(L"C:\\Games\\Test-Game.Exe",[&]() -> INT_PTR {
        verify(g_desktopMouseGameLaunches==1&&!desktopMouseCurrent(),"configured game retires desktop permission before shell dispatch");
        desktopMousePump();
        verify(!g_desktopMouseFeeding&&injected.size()==beforeDirectLaunch+1&&injected.back().kind==Event::Up&&
            injected.back().action==RightClick,"pending shell dispatch releases the held right button");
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
    armFocusCase(true);
    verify(!desktopMouseCurrent(),"successful inner dispatch requires proof newer than its return");
    auto directProof=noGame;directProof.qualificationObservedAt=modeledTick-1;publish(directProof);
    verify(!desktopMouseCurrent(),"same-tick proof cannot establish post-dispatch absence");
    directProof.qualificationObservedAt=modeledTick;publish(directProof);
    verify(!desktopMouseCurrent(),"game launch does not rearm on an immediate empty snapshot before the process appears");
    const auto duringStartupOffers=offers;
    auto desktop=g_desktopMouseContext;
    desktop.desktopOnly=true;desktop.desktop=true;desktop.powerReady=true;
    desktopMouseRefreshGameProof(desktop,&directProof,false,g_desktopMousePower);
    verify(offers==duringStartupOffers,"the optional reader does not scan for an empty proof that is too early to use");
    const auto launchInterval=ymcc::gameInventory::topologyIntervalMs;
    const auto afterLaunch=[&](NativeGameValveSnapshot& proof){
        modeledTick=g_desktopMouseGameProofAfterLaunch.load()+1;
        proof.qualificationObservedAt=modeledTick;publish(proof);
        verify(deckProof(DeckState::Clear,modeledTick),"Deck proof may refresh independently while the desktop defers");
        armFocusCase(true);
    };
    const auto firstCutoff=g_desktopMouseGameProofAfterLaunch.load();
    verify(firstCutoff==modeledTick-1+launchInterval,"successful inner dispatch requires a full inventory interval after its submission");
    verify(!desktopMouseGameClear(&directProof,firstCutoff+1,g_gameRulesEpoch,g_desktopMousePower.generation,ymcc::gameInventory::invalidation),
        "the early empty proof stays invalid even after the startup interval expires");
    auto exactCutoff=directProof;exactCutoff.qualificationObservedAt=firstCutoff;
    verify(!desktopMouseGameClear(&exactCutoff,firstCutoff+1,g_gameRulesEpoch,g_desktopMousePower.generation,ymcc::gameInventory::invalidation),
        "an observation at the deadline itself cannot rearm the desktop");
    auto positive=directProof;positive.game.pid=88;
    afterLaunch(positive);
    verify(!desktopMouseCurrent(),"a game seen after the interval still blocks desktop input");
    afterLaunch(directProof);
    verify(desktopMouseCurrent(),"only a fresh empty proof made after the startup interval can restore the desktop");
    try{
        desktopMouseWithExecutableLaunch(L"Test-Game.exe",[]() -> INT_PTR {throw std::runtime_error("fixture dispatch error");});
        verify(false,"dispatch exception must propagate");
    }catch(const std::runtime_error&){
        armFocusCase(true);
        verify(!g_desktopMouseGameLaunches&&desktopMouseCurrent(),"throwing dispatch leaves neither an in-flight gate nor a new cutoff");
    }
    {
        constexpr auto explicitGame=DesktopMouseLaunchIntent::GameExecutable;
        const auto before=g_desktopMouseBoundary.load();
        const auto cutoff=g_desktopMouseGameProofAfterLaunch.load();
        const auto picked=L"C:\\Games\\Unlisted-Game.Exe";
        verify(desktopMouseWithExecutableLaunch(picked,launchResult)==33&&g_desktopMouseBoundary==before,
            "the generic launch of an unlisted exe is not treated as confirmed game intent");
        verify(desktopMouseWithExecutableLaunch(L"unlisted-game.zip",launchResult,explicitGame)==33&&g_desktopMouseBoundary==before,
            "an explicit game hint on a non-exe does not acquire executable launch authority");
        desktopMouseDisarm();g_desktopMouseBackendSelected=false;
        for(const auto provider:{"joyxoff","steamdeck"}){
            backend=provider;
            verify(desktopMouseWithExecutableLaunch(picked,launchRefused,explicitGame)==32&&g_desktopMouseBoundary==before,
                "an explicit game launch does not retire another provider");
        }
        backend="ymcc";g_desktopMouseBackendSelected=true;armFocusCase(true);
        verify(desktopMouseWithExecutableLaunch(picked,[&]()->INT_PTR{
            verify(g_desktopMouseGameLaunches==1&&!desktopMouseCurrent(),"a user-selected unlisted game fences desktop input before shell dispatch");
            return 32;
        },explicitGame)==32&&!g_desktopMouseGameLaunches&&g_desktopMouseGameProofAfterLaunch==cutoff,
            "a refused explicit game launch releases the gate without changing the proof cutoff");
        armFocusCase(true);
        verify(desktopMouseCurrent(),"refused game launch can recover on the prior empty proof");
        verify(desktopMouseWithExecutableLaunch(picked,launchResult,explicitGame)==33&&!g_desktopMouseGameLaunches&&
            g_desktopMouseGameProofAfterLaunch==modeledTick+launchInterval,"accepted explicit game launch requires a later shared empty proof");
        armFocusCase(true);
        verify(!desktopMouseCurrent(),"the pre-dispatch observation cannot re-arm after an explicit game launch");
        afterLaunch(directProof);
        verify(desktopMouseCurrent(),"a fresh empty proof can re-arm after the explicit game launch");
    }
    {
        const auto before=g_desktopMouseBoundary.load();
        for(const auto target:{L"steam://open/library",L"steam://store/440",L"steam://run/",L"steam://run/0",L"steam://run/test",
                L"https://example.invalid/steam://rungameid/440",L"steam://rungameid/440extra",
                L"steam://launch/",L"steam://launch/0/Dialog",L"steam://launch/440extra/Dialog",L"steam://launchoptions/440/Dialog"})
            verify(desktopMouseWithSteamGameLaunch(target,launchResult)==33&&g_desktopMouseBoundary==before,
                "ordinary and malformed protocol requests do not retire desktop routing");
        for(const char* target:{"https://example.invalid/Test-Game.exe","mailto:Test-Game.exe","file:///C:/Test-Game.exe%00"})
            verify(desktopMouseShellOpenLaunchPath(target).empty(),"a non-file or embedded NUL cannot acquire executable classification");
        verify(desktopMouseShellOpenLaunchPath("file:///C:/My%20Games/Test-Game.Exe") == L"///C:/My Games/Test-Game.Exe",
            "file URL decoding is confined to executable classification");
        desktopMouseDisarm();g_desktopMouseBackendSelected=false;
        for(const auto provider:{"joyxoff","steamdeck"}){
            backend=provider;
            for(const auto target:{L"steam://rungameid/440",L"steam://launch/440/Dialog"})
                verify(desktopMouseWithSteamGameLaunch(target,launchRefused)==32&&g_desktopMouseBoundary==before,
                    "Steam game dispatch does not alter non-YMCC ownership");
        }
        backend="ymcc";g_desktopMouseBackendSelected=true;
        for(const auto parameters:{L"-silent",L"-applaunch",L"-applaunch 0",L"-applaunch 440x",L"-applaunch \"440 next\"",
                L"-name \"-applaunch 440\"",L"--applaunch 440",L"-- -applaunch 440"})
            verify(desktopMouseWithSteamGameLaunch(L"C:\\Steam\\Steam.exe",launchResult,parameters)==33&&g_desktopMouseBoundary==before,
                "ordinary or malformed Steam arguments do not retire desktop routing");
        verify(desktopMouseWithSteamGameLaunch(L"steam://open/library",launchResult,L"-applaunch 440")==33&&g_desktopMouseBoundary==before,
            "an ordinary Steam URI does not inherit Steam executable argument handling");
        g_desktopMouseBackendSelected=false;
        for(const auto provider:{"joyxoff","steamdeck"}){
            backend=provider;
            verify(desktopMouseWithSteamGameLaunch(L"Steam.exe",launchRefused,L"-applaunch 440")==32&&g_desktopMouseBoundary==before,
                "Steam command-line game launch does not alter non-YMCC ownership");
        }
        backend="ymcc";g_desktopMouseBackendSelected=true;
        armFocusCase(true);
        verify(desktopMouseCurrent(),"desktop owns the route before the Steam CLI request");
        const auto cliCutoff=g_desktopMouseGameProofAfterLaunch.load();
        verify(desktopMouseWithSteamGameLaunch(L"C:\\Program Files\\Steam\\Steam.exe",[&]()->INT_PTR{
            verify(g_desktopMouseGameLaunches==1&&!desktopMouseCurrent(),"Steam command-line game launch retires desktop routing before shell dispatch");
            return 32;
        },L"-silent \"-APPLAUNCH\" \"440\" -windowed")==32&&!g_desktopMouseGameLaunches&&
            g_desktopMouseGameProofAfterLaunch==cliCutoff,"failed Steam command-line launch leaves no cutoff or hold");
        for(const auto target:{"C:\\Games\\Test-Game.Exe","file:///C:/My%20Games/Test-Game.Exe"}){
            const auto cutoff=g_desktopMouseGameProofAfterLaunch.load();
            verify(desktopMouseWithExecutableLaunch(desktopMouseShellOpenLaunchPath(target),[&]()->INT_PTR{
                verify(g_desktopMouseGameLaunches==1&&!desktopMouseCurrent(),"shell.open retires a known executable before submission");
                return 32;
            })==32&&!g_desktopMouseGameLaunches&&g_desktopMouseGameProofAfterLaunch==cutoff,
                "failed shell.open leaves no launch hold or proof cutoff");
        }
        armFocusCase(true);
        g_xinputPads[1].wButtons=0;read(2);desktopMousePump();
        g_xinputPads[1].wButtons=XINPUT_GAMEPAD_X;read(2);desktopMousePump();
        const auto held=injected.size();
        verify(held&&injected.back().kind==Event::Down&&injected.back().action==RightClick,"right button is owned before Steam launch");
        verify(desktopMouseWithSteamGameLaunch(L" STEAM://rungameid/18446744073709551615 ",[&]()->INT_PTR{
            verify(g_desktopMouseGameLaunches==1&&!desktopMouseCurrent(),"explicit Steam game URL retires desktop permission before submission");
            desktopMousePump();
            verify(injected.size()==held+1&&injected.back().kind==Event::Up&&injected.back().action==RightClick&&
                !g_desktopMouseFeeding,"Steam launch settles only the previously owned button");
            verify(desktopMouseWithSteamGameLaunch(L"steam://run/440//",[&]()->INT_PTR{
                verify(g_desktopMouseGameLaunches==2,"overlapping Steam game launches share ownership");
                return 32;
            })==32&&g_desktopMouseGameLaunches==1,"failed inner URL launch cannot release the outer gate");
            verify(desktopMouseWithSteamGameLaunch(L"\"STEAM://launch/440/Dialog\"",[&]()->INT_PTR{
                verify(g_desktopMouseGameLaunches==2&&!desktopMouseCurrent(),
                    "Steam launch dialog URL fences desktop input before shell dispatch");
                return 32;
            })==32&&g_desktopMouseGameLaunches==1,"failed launch dialog cannot release the outer gate");
            return 33;
        })==33&&!g_desktopMouseGameLaunches,"accepted launch retains a proof cutoff, not an in-flight hold");
        armFocusCase(true);
        verify(!desktopMouseCurrent()&&g_desktopMouseGameProofAfterLaunch==modeledTick+launchInterval,
            "post-dispatch routing cannot use the previous empty-game proof");
        auto afterUri=noGame;afterLaunch(afterUri);
        verify(desktopMouseCurrent(),"new empty proof retires the earlier URI launch cutoff");
        verify(desktopMouseWithSteamGameLaunch(L"steam://launch/440/Dialog",[&]()->INT_PTR{
            verify(g_desktopMouseGameLaunches==1&&!desktopMouseCurrent(),"launch dialog is already protected before shell submission");
            return 33;
        })==33&&!g_desktopMouseGameLaunches&&g_desktopMouseGameProofAfterLaunch==modeledTick+launchInterval,
            "accepted launch dialog retires old proofs even when its UI has not appeared yet");
        armFocusCase(true);
        verify(!desktopMouseCurrent(),"old proof cannot rearm input while Steam resolves the launch dialog");
        afterLaunch(afterUri);
        verify(desktopMouseCurrent(),"a later empty proof clears the launch dialog cutoff");
        verify(desktopMouseWithSteamGameLaunch(L"Steam.exe",[&]()->INT_PTR{
            verify(g_desktopMouseGameLaunches==1&&!desktopMouseCurrent(),"accepted CLI launch has the same in-flight fence as a URI");
            ++modeledTick;return 33;
        },L"-applaunch 440")==33&&!g_desktopMouseGameLaunches&&g_desktopMouseGameProofAfterLaunch==modeledTick+launchInterval,
            "accepted CLI launch retires pre-launch observations after Shell returns");
        armFocusCase(true);
        verify(!desktopMouseCurrent(),"a previously fresh empty proof cannot re-arm after the CLI launch");
    }
    for(const auto provider:{"joyxoff","steamdeck"}){
        auto preLaunch=noGame;afterLaunch(preLaunch);desktopMouseDisarm();
        backend=provider;g_desktopMouseBackendSelected=false;
        const auto before=g_desktopMouseBoundary.load(),cutoff=g_desktopMouseGameProofAfterLaunch.load();
        const auto launchPolicyWakes=g_mousePolicy.wakes,launchPolicySamples=g_mousePolicy.samples;
        verify(desktopMouseWithSteamGameLaunch(L"steam://rungameid/440",[&]()->INT_PTR{
            verify(g_desktopMouseGameLaunches==1&&!desktopMouseGameClear(&preLaunch,modeledTick,g_gameRulesEpoch,
                g_desktopMousePower.generation,ymcc::gameInventory::invalidation),
                "an in-flight launch started under another provider invalidates the proof a new YMCC selection would use");
            verify(g_mousePolicy.wakes==launchPolicyWakes&&g_mousePolicy.samples==launchPolicySamples&&g_desktopMouseBoundary==before,
                "tracking a game launch does not wake or retire the other provider");
            return 32;
        })==32&&g_desktopMouseGameLaunches==0&&g_desktopMouseGameProofAfterLaunch==cutoff&&g_mousePolicy.wakes==launchPolicyWakes,
            "a refused launch under another provider releases the hold without publishing a new cutoff or waking policy");
        verify(desktopMouseWithExecutableLaunch(L"Test-Game.exe",launchResult)==33&&
            g_desktopMouseGameProofAfterLaunch==modeledTick+launchInterval&&g_desktopMouseBoundary==before&&
            g_mousePolicy.wakes==launchPolicyWakes&&g_mousePolicy.samples==launchPolicySamples,
            "a successful launch under another provider records a cutoff without changing that provider");
        backend="ymcc";g_desktopMouseBackendSelected=true;armFocusCase(true);
        verify(!desktopMouseCurrent(),"switching to YMCC after launch acceptance cannot use the pre-launch proof");
        afterLaunch(preLaunch);
        verify(desktopMouseCurrent(),"the new YMCC provider can use a later empty proof after the shared startup interval");
    }
    desktopMouseDisarm();
    g_desktopMouseGameProofAfterLaunch=0;
    modeledTick=launchTestTick;
    verify(deckProof(DeckState::Clear,modeledTick),"restore the independent refresh fixtures' initial epoch");
    publish(noGame);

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

    const auto refreshedWhileQueued=[&](const char* control,const auto& update,bool expectCall){
        next();source.live=true; // A connected-neutral source cannot prove absence.
        constexpr auto refreshAge=2*ymcc::gameInventory::topologyIntervalMs;
        auto stale=noGame;
        stale.qualificationObservedAt=modeledTick-refreshAge;
        stale.qualificationRulesEpoch=g_gameRulesEpoch.load();
        stale.qualificationPower=g_desktopMousePower.generation;
        stale.qualificationInventory=ymcc::gameInventory::invalidation.load();
        publish(stale);
        const auto priorCalls=detection.calls,priorOffers=offers;
        const auto priorInput=injected.size();
        refresh(&stale,true);
        verify(offers==priorOffers+1&&queued,"aging no-game proof queues one optional refresh");
        auto latest=stale;
        latest.qualificationObservedAt=modeledTick;
        update(latest,stale);
        publish(latest);
        deliver();
        verify(detection.calls==priorCalls+static_cast<unsigned>(expectCall)&&injected.size()==priorInput,control);
    };
    refreshedWhileQueued("new current no-game proof prevents a redundant game-owner call",[](auto&,const auto&){},false);
    refreshedWhileQueued("age boundary still lets the queued refresh reach the game owner",[](auto& next,const auto& stale){
        next.qualificationObservedAt=stale.qualificationObservedAt;
    },true);
    refreshedWhileQueued("a future proof timestamp cannot cancel the queued refresh",[](auto& next,const auto&){++next.qualificationObservedAt;},true);
    refreshedWhileQueued("wrong rules cannot cancel the queued refresh",[](auto& next,const auto&){++next.qualificationRulesEpoch;},true);
    refreshedWhileQueued("wrong power cannot cancel the queued refresh",[](auto& next,const auto&){++next.qualificationPower;},true);
    refreshedWhileQueued("wrong inventory cannot cancel the queued refresh",[](auto& next,const auto&){++next.qualificationInventory;},true);
    refreshedWhileQueued("pending discovery cannot cancel the queued refresh",[](auto& next,const auto&){next.discoveryState=NativeGameDiscoveryState::Pending;},true);
    refreshedWhileQueued("a positive game preserves the original queued observation path",[](auto& next,const auto&){next.game.pid=88;},true);
    const auto beforeStaleLaunchInventory=ymcc::gameInventory::invalidation.load();
    const auto beforeStaleLaunchInvalidations=ymcc::processInventory::processInvalidations;
    refreshedWhileQueued("a pre-launch proof does not cancel the queued refresh",[](auto& next,const auto&){
        --next.qualificationObservedAt;
        g_desktopMouseGameProofAfterLaunch=next.qualificationObservedAt;
    },true);
    verify(ymcc::gameInventory::invalidation==beforeStaleLaunchInventory+1&&
        ymcc::processInventory::processInvalidations==beforeStaleLaunchInvalidations+1,
        "an expired launch interval with a cached empty result requests one fresh inventory");
    refreshedWhileQueued("the same cutoff still uses the ordinary reader when a fresh proof was not produced",[](auto& next,const auto&){
        next.qualificationObservedAt=g_desktopMouseGameProofAfterLaunch.load();
    },true);
    verify(ymcc::gameInventory::invalidation==beforeStaleLaunchInventory+1&&
        ymcc::processInventory::processInvalidations==beforeStaleLaunchInvalidations+1,
        "the same launch cutoff cannot repeatedly invalidate the shared inventory");
    g_desktopMouseGameProofAfterLaunch=0;

    {
        refreshContext.desktop=false;
        refreshContext.identityKnown=true;
        refreshContext.classificationKnown=false;
        refreshContext.foregroundImage="c:\\apps\\desktop-app.exe";
        refreshContext.window=10;
        refreshContext.desktopOnly=false;
        backend="joyxoff";g_desktopMouseBackendSelected=false;g_mousePolicyMode=1;
        publish(NativeGameValveSnapshot{});
        next();source.live=true;
        const auto before=offers;
        refresh(nullptr,false);
        verify(offers==before&&!queued,"ordinary JoyXoff does not borrow the desktop game-proof reader");
        refreshContext.exclusiveDesktop=true;exclusiveDesktopSupported=true;
        expectScan("exclusive JoyXoff can renew missing game proof in an identified ordinary application");
        next();source.live=true;
        auto fresh=noGame;fresh.qualificationObservedAt=modeledTick;
        const auto freshOffers=offers;
        refresh(&fresh,true);
        verify(offers==freshOffers&&!queued,"exclusive JoyXoff does not rescan a fresh shared proof");
        refreshContext.game=true;
        skip("an identified game does not request optional desktop proof");
        refreshContext.game=false;
        refreshContext.customRule=-1;
        skip("a blocked application does not request optional desktop proof");
        refreshContext.customRule=0;
        refreshContext.identityKnown=false;
        skip("unidentified foreground does not request optional desktop proof");
        refreshContext.identityKnown=true;
        const auto beforeSwitch=detection.calls;
        refresh(nullptr,false);
        verify(!!queued,"exclusive JoyXoff queues through the existing pool");
        backend="ymcc";g_desktopMouseBackendSelected=true;
        deliver();
        verify(detection.calls==beforeSwitch,"a queued JoyXoff renewal does not outlive its backend");
        next();source.live=true;
        refreshContext.desktopOnly=true;refreshContext.exclusiveDesktop=false;exclusiveDesktopSupported=false;
        expectScan("YMCC can also renew missing game proof before an ordinary application is classified as desktop");
        g_mousePolicyMode=2;
    }

    const auto oldPower=g_desktopMousePower;
    verify(deckProof(DeckState::Clear,modeledTick),"seed a still-fresh Deck receipt before suspension");
    modeledCoordinatorPower=oldPower;
    const auto stateFor=[&](const SharedPowerV1& power){
        return g_desktopMouseDeckProof.state(modeledTick,desktopMouseDeckPower(power));
    };
    desktopMouseRefreshDeckProof(oldPower);
    verify(!!queued,"previously Ready Deck observation queued");
    const auto beforeSleepReads=deckReads;
    modeledCoordinatorPower->phase=1;
    deliver();
    verify(deckReads==beforeSleepReads,"revocation before pool dispatch prevents a settings read");

    modeledCoordinatorPower->phase=0;
    ++modeledCoordinatorPower->suspendSerial;
    verify(stateFor(*modeledCoordinatorPower)==DeckState::Unknown,"same-generation Ready cannot reuse the previous suspend serial's proof");
    const auto duringReadPower=*modeledCoordinatorPower;
    desktopMouseRefreshDeckProof(duringReadPower);
    verify(!!queued,"Ready with a changed suspend serial bypasses the old offer throttle");
    onceAtDeckRead=[] {++modeledCoordinatorPower->observedNotificationSequence;};
    deliver();
    verify(deckReads==beforeSleepReads+1&&stateFor(duringReadPower)==DeckState::Unknown&&
        stateFor(*modeledCoordinatorPower)==DeckState::Unknown,"revocation during the read publishes neither an old nor a new receipt");
    desktopMouseRefreshDeckProof(*modeledCoordinatorPower);deliver();
    verify(deckReads==beforeSleepReads+2&&stateFor(*modeledCoordinatorPower)==DeckState::Clear,
        "new Ready notification gets its own read without waiting on the retired throttle");
    verify(stateFor(duringReadPower)==DeckState::Unknown,"notification sequence independently binds the new result");
    const auto wakeBeforeRenewal=g_mousePolicy.wakes;
    modeledTick+=1000;desktopMouseRefreshDeckProof(*modeledCoordinatorPower);deliver();
    verify(deckReads==beforeSleepReads+3&&stateFor(*modeledCoordinatorPower)==DeckState::Clear&&
        g_mousePolicy.wakes==wakeBeforeRenewal,"a stable Deck renewal does not wake or retire input");
    const auto readyPower=*modeledCoordinatorPower;
    ++modeledTick;
    {
        DesktopMouseDeckChange inProgress(g_desktopMouseDeckProof,true);
        desktopMouseRefreshDeckProof(readyPower);
        verify(!queued&&stateFor(readyPower)==DeckState::Unknown,"a Deck writer retires Clear and suppresses futile reads while open");
    }
    inputHostBeginBuildPersona("steamdeck");
    desktopMouseRefreshDeckProof(readyPower);
    verify(!!queued,"a settled Deck ownership change bypasses the old offer throttle");
    deliver();
    verify(stateFor(readyPower)==DeckState::Owned,"a new Deck build is observed on the first policy check");
    inputHostEndBuildPersona();
    ++modeledTick;desktopMouseRefreshDeckProof(readyPower);
    verify(!!queued,"Deck teardown renews even when the previous job just ran");
    deliver();
    verify(stateFor(readyPower)==DeckState::Clear,"desktop permission returns only after a fresh Deck read");
    std::cout<<"DESKTOP_MOUSE_PRODUCTION_CHECKS="<<checks<<'\n';
}
