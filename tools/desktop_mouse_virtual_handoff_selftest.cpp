#include "mouse_mode_policy.h"
#include <algorithm>
#include <deque>
#include <iostream>
#include <optional>

using namespace ymcc::mousePolicy;
using json=Json;
static VirtualTakeover g_desktopMouseTakeover;
struct FakeConfig { bool virtualTargetEnabled=true; } g_realStickTest;
static std::string inputHostConfiguredPersona(){return "xbox";}
static bool inputHostExitFenceRaised(){return false;}
static std::atomic<bool> g_exitRequested{false},g_inputHostLifecycleWorkRequested{false};
static void appendNativeLifecycleLog(const char*,const json&){}
static bool inputHostSleepRepairWork(const std::string& reason)noexcept{return reason=="sleep-repair";}
struct InputHostLifecycleWork {
    std::string reason;
    std::shared_ptr<int> sleepRepairPower;
    std::optional<int> foregroundReady;
    std::uint64_t desktopMouseOwner=0;
    bool operator==(const std::string& value)const noexcept{return reason==value;}
};
static std::mutex g_inputHostLifecycleWorkMx,g_mouseModeMx;
static std::deque<InputHostLifecycleWork> g_inputHostLifecycleWorkQueue,g_inputHostMouseDeferred;
static std::atomic<bool> ymccHeld{false},joyRunning{false},failUp{false},failStop{false};
static std::atomic<unsigned> attempts{0},observedReturns{0};
static bool desktopMouseDisarm(){if(failUp.load())return false;ymccHeld=false;return true;}
static void nativeDesktopMouseReturn(){++observedReturns;}
static bool retireLegacyGamebarMouse(){return true;}
static const char* JOYXOFF_EXE="test leaf";
namespace ymcc::processEfficiency {static void createProcess(){}}
namespace ymcc::mouseProcess {
struct Result {bool ok;};
static Result set(const char*,bool on,void(*)()){
    if(on||failStop.load())return {false};joyRunning=false;return {true};
}
}
static json mouseModeStateLocked(){return {{"on",ymccHeld.load()||joyRunning.load()},
    {"stateKnown",!g_desktopMouseTakeover.view().pending()}, {"controlAllowed",false}, {"backend","ymcc"}};}
struct NativeDesktopMouseRequest {
    std::wstring reader;
    mutable std::atomic<int> input{0};
    mutable std::atomic<std::uint64_t> refreshedAt{0};
};
static struct {
    std::shared_ptr<const NativeDesktopMouseRequest> desktopMouse;
    std::vector<std::string> desktopHiddenTargets;
} g_msiNativeForegroundLease;
static std::atomic<std::shared_ptr<const NativeDesktopMouseRequest>> g_nativeDesktopMouseRefreshed;
struct HidHideVisibilitySnapshot {
    bool valid=true,cloaking=true;
    std::string inverseRaw="off";
    std::vector<std::wstring> applications{L"YMCC.exe",L"JoyXoff.exe"},hidden{L"HID",L"XUSB"};
};
static HidHideVisibilitySnapshot observedConfig;
static bool snapshotOk=true,ownerCurrent=true,retireDuringSnapshot=false;
static unsigned configReads=0,restoreCalls=0;
static std::string restoreReason;
static bool nativeDesktopMouseRequestCurrent(const NativeDesktopMouseRequest&){return ownerCurrent;}
static bool nativeDesktopMouseRequestMatches(const NativeDesktopMouseRequest&){return true;}
static bool msiNativeForegroundLeaseCurrent(){return ownerCurrent;}
static bool msiNativeForegroundSnapshot(HidHideVisibilitySnapshot& out){
    ++configReads;out=observedConfig;if(retireDuringSnapshot)ownerCurrent=false;return snapshotOk;
}
static void msiNativeForegroundReceipt(const char*,const char*){}
static bool msiNativeForegroundRestoreLocked(const char* reason){++restoreCalls;restoreReason=reason;return true;}
static std::wstring hidHideCurrentModulePath(){return L"YMCC.exe";}
static std::string W2U(const std::wstring& path){return {path.begin(),path.end()};}
static bool hidHideContainsPath(const std::vector<std::wstring>& list,const std::string& path){
    return std::find(list.begin(),list.end(),std::wstring(path.begin(),path.end()))!=list.end();
}
static std::string hidHideInverseApplicationListState(const std::string& raw){return raw;}
static std::uint64_t GetTickCount64(){return 900;}
struct NativeGameValveSnapshot {
    unsigned qualificationObservedAt=1,qualificationPower=2,qualificationRulesEpoch=3,qualificationInventory=4;
};
static std::atomic<std::shared_ptr<const NativeGameValveSnapshot>> g_gameValveObservation,g_focusLightFallbackObservation;
static std::atomic<int> g_mousePolicyMode{0};
static std::atomic<bool> g_focusIsolationPrepared{false},g_msiNativeForegroundWaitingForLight{false},g_msiNativeForegroundDesiredUi{false};
static struct {std::string deviceClass;} g_machineIdentity;
static bool radialOwns=false,libraryOwns=false,overlayOwns=false,steamFallback=false,qualified=false;
static bool radialHasInputOwner(){return radialOwns;}
static bool customSteamLibraryInputSuppressed(){return libraryOwns;}
static bool gameOverlayOutputOwns(){return overlayOwns;}
static bool steamLightGamepadFallbackRequired(){return steamFallback;}
static bool focusLightNoGameQualified(std::uint64_t){return qualified;}
static unsigned queued=0;
static void msiNativeForegroundQueue(){++queued;}
#include "desktop_mouse_virtual_handoff_consumer.inc"

static int checks=0;
static void need(bool value,const char* label){if(!value)throw std::runtime_error(label);++checks;}
static void testLightChoice(){
    g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
    const auto proof=std::make_shared<const NativeGameValveSnapshot>();
    g_gameValveObservation.store(proof);g_focusIsolationPrepared=true;qualified=true;
    need(!msiNativeForegroundWaitForLightDecision(),"mouse off retains prior admission");
    g_mousePolicyMode=1;
    need(msiNativeForegroundWaitForLightDecision(),"qualified Win5 summon parks ordinary acquisition");
    g_msiNativeForegroundDesiredUi=true;
    msiNativeForegroundResumeAfterLightDecision();
    need(queued==0&&g_msiNativeForegroundWaitingForLight,"unsettled choice does not wake the owner");
    g_msiNativeForegroundDesiredUi=false;
    msiNativeForegroundResumeAfterLightDecision();
    need(queued==0&&!g_msiNativeForegroundWaitingForLight,"light chosen retires wait without native refresh");
    g_mousePolicyMode=2;
    need(msiNativeForegroundWaitForLightDecision(),"manual mouse gets the same summon ordering");
    g_msiNativeForegroundDesiredUi=true;g_focusLightFallbackObservation.store(proof);
    msiNativeForegroundResumeAfterLightDecision();msiNativeForegroundResumeAfterLightDecision();
    need(queued==1&&!g_msiNativeForegroundWaitingForLight,"matching fallback reoffers exactly once");
    need(!msiNativeForegroundWaitForLightDecision(),"matching fallback lets ordinary acquire");
    auto next=std::make_shared<NativeGameValveSnapshot>(*proof);++next->qualificationInventory;
    g_gameValveObservation.store(next);
    need(msiNativeForegroundLightOwnsFirstChoice(),"old fallback cannot overrule a new proof");
    steamFallback=true;
    need(!msiNativeForegroundLightOwnsFirstChoice(),"Steam failure keeps ordinary fallback");
    steamFallback=false;
    for(auto* owner:{&radialOwns,&libraryOwns,&overlayOwns}){
        *owner=true;need(!msiNativeForegroundLightOwnsFirstChoice(),"independent UI consumers keep their route");*owner=false;
    }
    qualified=false;
    need(!msiNativeForegroundLightOwnsFirstChoice(),"unknown or game scene keeps ordinary isolation");
    qualified=true;g_machineIdentity.deviceClass="other";
    need(!msiNativeForegroundLightOwnsFirstChoice(),"other models keep prior admission");
}
static bool until(auto test){
    const auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(4);
    while(std::chrono::steady_clock::now()<deadline){if(test())return true;std::this_thread::sleep_for(std::chrono::milliseconds(2));}
    return false;
}
static Context observation(bool steam){
    Context value;
    const auto view=g_desktopMouseTakeover.view();
    value.steam=steam;value.virtualController=view.owned();
    value.virtualStopPending=view.pending()?view.owner():0;
    return value;
}
static void testRefreshReadback(){
    need(nativeDesktopMouseCompleteRefreshLocked()&&configReads==0,"ordinary isolation has no extra read");
    const auto reset=[](bool joy=true){
        auto request=std::make_shared<NativeDesktopMouseRequest>();
        if(joy)request->reader=L"JoyXoff.exe";
        g_msiNativeForegroundLease={request,{"HID","XUSB"}};
        g_nativeDesktopMouseRefreshed.store({});
        observedConfig={};snapshotOk=ownerCurrent=true;retireDuringSnapshot=false;
        restoreCalls=configReads=0;restoreReason.clear();
        return request;
    };
    const auto reject=[&](const char* reason,unsigned reads){
        need(!nativeDesktopMouseCompleteRefreshLocked()&&!g_nativeDesktopMouseRefreshed.load()&&
            !g_msiNativeForegroundLease.desktopMouse->refreshedAt.load()&&restoreCalls==1&&
            restoreReason==reason&&configReads==reads,reason);
    };
    auto request=reset();
    need(nativeDesktopMouseCompleteRefreshLocked()&&configReads==1&&restoreCalls==0&&
        g_nativeDesktopMouseRefreshed.load()==request&&request->refreshedAt==900&&request->input==0,
        "verified config publishes refresh without admitting a controller sample");
    reset(false);observedConfig.applications={L"YMCC.exe"};
    need(nativeDesktopMouseCompleteRefreshLocked(),"YMCC does not require a JoyXoff exemption");
    reset();observedConfig.applications={L"YMCC.exe",L"JoyXoff.exe.other"};reject("desktop-refresh-reader-not-exempt",1);
    reset();observedConfig.applications={L"JoyXoff.exe"};reject("desktop-refresh-reader-not-exempt",1);
    reset();observedConfig.hidden={L"HID"};reject("desktop-refresh-path-not-hidden",1);
    reset();observedConfig.cloaking=false;reject("desktop-refresh-filter-not-active",1);
    reset();observedConfig.inverseRaw="on";reject("desktop-refresh-filter-not-active",1);
    reset();snapshotOk=false;reject("desktop-refresh-visibility-unverified",1);
    reset();observedConfig.valid=false;reject("desktop-refresh-visibility-unverified",1);
    reset();ownerCurrent=false;reject("desktop-refresh-owner-retired",0);
    reset();retireDuringSnapshot=true;reject("desktop-refresh-owner-retired",1);
}
static void testRelease(bool joy,bool steam){
    const auto originalReturns=observedReturns.load();attempts=0;
    Runtime worker;
    std::atomic<unsigned> applied{0};
    std::atomic<bool> expired{false},failureSeen{false};
    std::atomic<std::int64_t> time{0};
    // Simulated input and process leaves; use the real policy worker, release,
    // queue admission and completion functions with no HID or device actions.
    worker.start({[&]{return observation(steam&&g_desktopMouseTakeover.view().owned());},
        [&](bool,const std::function<bool()>&){++applied;return json{{"ok",true},{"stateKnown",true},{"on",false}};},
        [&]{++attempts;return mousePolicyRelease();},
        [&](const json& receipt){if(receipt.value("reason",std::string{})=="boot_request_expired")expired=true;
            if(receipt.value("reason",std::string{})=="policy_release_failed")failureSeen=true;}, {},
        [&]{return std::chrono::steady_clock::time_point{}+std::chrono::milliseconds(100+time.load());}},Mode::Auto);
    worker.request(Mode::Auto,[]{return false;});
    need(until([&]{return expired.load();}),"expired boot guard fixture");
    ymccHeld=!joy;joyRunning=joy;failUp=!joy;failStop=joy;
    need(g_desktopMouseTakeover.setOwned(true),"virtual ownership starts");
    const auto owner=g_desktopMouseTakeover.view();
    constexpr auto wire="player-start:91:8:1900:xbox:persona-transition";
    need(inputHostDeferForDesktopMouse("persona-transition",wire),"park original virtual work");
    need(inputHostDeferForDesktopMouse("persona-transition",wire)&&g_inputHostMouseDeferred.size()==1,"coalesce repeated work");
    need(!inputHostDeferForDesktopMouse("virtual-target-disabled","off")&&
         !inputHostDeferForDesktopMouse("msi-native-foreground","return")&&
         !inputHostDeferForDesktopMouse("power-suspend-no-write","sleep"),"cleanup and sleep remain live");
    const auto appliedBefore=applied.load();worker.wake();
    need(until([&]{return failureSeen.load();}),"failed provider release observed despite expired boot guard");
    need(g_desktopMouseTakeover.view().pending()&&g_inputHostLifecycleWorkQueue.empty()&&
         attempts.load()==1&&applied.load()==appliedBefore&&observedReturns.load()==originalReturns,"no handoff on failure");
    failUp=false;failStop=false;time=2000;worker.desktopProviderAvailable();
    need(until([&]{return g_inputHostLifecycleWorkRequested.load();}),"completion wakes queue");
    worker.stop();
    need(!ymccHeld.load()&&!joyRunning.load()&&!g_desktopMouseTakeover.view().pending()&&
         observedReturns.load()==originalReturns+1,"release both backends before handoff");
    need(g_inputHostLifecycleWorkQueue.size()==1&&g_inputHostMouseDeferred.empty()&&
         g_inputHostLifecycleWorkQueue.front().reason==wire&&
         g_inputHostLifecycleWorkQueue.front().desktopMouseOwner==owner.owner(),"exact original request replayed once");
    need(!g_desktopMouseTakeover.setOwned(true)&&!g_desktopMouseTakeover.view().pending(),"virtual-to-virtual retains stop proof");
    need(g_desktopMouseTakeover.setOwned(false)&&g_desktopMouseTakeover.setOwned(true),"new period after physical return");
    inputHostDesktopMouseStopped(owner);
    need(g_desktopMouseTakeover.view().pending()&&g_desktopMouseTakeover.view().owner()!=owner.owner(),"old stop cannot admit new virtual period");
    g_desktopMouseTakeover.setOwned(false);g_inputHostLifecycleWorkQueue.clear();g_inputHostLifecycleWorkRequested=false;
}
int main(){try{
    testRelease(false,false);testRelease(true,true);testRefreshReadback();testLightChoice();
    std::cout<<json{{"status","PASS"},{"checks",checks},{"hardware","NOT_TOUCHED"}}.dump()<<'\n';return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
