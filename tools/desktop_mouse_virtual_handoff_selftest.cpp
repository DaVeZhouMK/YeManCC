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
#include "desktop_mouse_virtual_handoff_consumer.inc"

static int checks=0;
static void need(bool value,const char* label){if(!value)throw std::runtime_error(label);++checks;}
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
    testRelease(false,false);testRelease(true,true);
    std::cout<<json{{"status","PASS"},{"checks",checks},{"hardware","NOT_TOUCHED"}}.dump()<<'\n';return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
