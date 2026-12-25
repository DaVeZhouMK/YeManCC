#include "../native/ymcc_desktop_mouse.h"
#include "../native/virtual_output_status.h"
#include <cstdlib>
#include <iostream>
#include <mutex>
#include <vector>

// The production sampler, source fence and pump run with modeled policy and output leaves.
using namespace ymcc::desktopMouse;
using ULONGLONG = unsigned long long;
// Pointer-only fixture has no Sony device.
namespace ymcc::sonydual {
namespace desktop { inline bool allows(bool sony,std::uint64_t){return !sony;} }
inline bool currentReport(std::uint64_t,std::uint64_t,std::uint64_t){return false;}
}
struct FixtureContext {
    std::uint64_t desktopSafety=1,desktopBoundary=1,desktopDeckToken=1,desktopFocusEpoch=0;
    bool exclusiveDesktop=true,pointerOnly=false;
};
static FixtureContext g_desktopMouseContext;
static struct {std::uint64_t generation=21;} g_desktopMousePower;
static std::atomic<unsigned> g_xinputTopologyEpoch{71},g_xinputSlotIdentityEpoch{81};
static std::atomic<DWORD> g_xinputSlotReprobeMask{0};
static std::atomic<std::uint64_t> g_msiFeedbackModeGeneration{1},g_msiMainSourceRevision{1};
static std::atomic<std::uint64_t> g_desktopMouseSafety{1},g_desktopMouseBoundary{1},g_desktopMouseArmedAt{100};
static std::atomic<std::uint64_t> g_desktopMouseFeedSession{1},g_desktopMouseLastHeldSeen{0};
static std::atomic<bool> g_desktopMouseFeeding{true},g_desktopMouseCursorDemand{false};
static std::atomic<bool> g_domainLogEnabled[2]{};
static std::atomic<int> g_mousePolicyMode{1};
static std::mutex g_desktopMouseSampleMx;
static std::optional<ULONGLONG> g_desktopMousePendingFocusSince;
static bool g_desktopMouseInputActive=false,g_desktopMouseReleaseOwed=false,revoked=false;
static Profile g_desktopMouseActiveProfile=defaults();
static std::atomic<StickInterest> g_desktopMouseStickInterest{stickInterest(g_desktopMouseActiveProfile)};
static std::atomic<RepeatInterest> g_desktopMouseRepeatInterest{repeatInterest(g_desktopMouseActiveProfile)};
static SourceFence g_desktopMouseSourceFence;
static Inbox g_desktopMouseInbox;
static Mapper g_desktopMouseMapper;
static ULONGLONG fixtureTick=100;
static unsigned wakes=0,motionReads=0,checks=0,failures=0;
static std::vector<Event> events;
static struct {
    static void desktopSampleReady(){++wakes;}
    static void wake(){}
} g_mousePolicy;
static struct {static bool cancelled(){return revoked;}} g_desktopMousePowerCancellation;
static struct Takeover {
    static Takeover view(){return {};}
    static bool owned(){return false;}
} g_desktopMouseTakeover;
enum class RouteFact { FeedSafety,FeedDeckProof,FeedRelease,FeedSilence,FeedOverflow,ConsumerLeaseRejected,
    StaleFrame,SourceChanged,ConsumerFrames,ConsumerPointerFrames,MapperReset,ActivationWakeDeferred };
static struct {
    static void recordProducerQueue(bool){}
    static void record(RouteFact){}
} g_desktopMouseRouteFacts;
static void desktopMouseRecordRouteFact(RouteFact){}
static std::uint64_t currentPowerGeneration(){return g_desktopMousePower.generation;}
static ULONGLONG modelTick(){return fixtureTick;}
#define GetTickCount64 modelTick
static std::uint64_t desktopMouseMotionTime(){++motionReads;return fixtureTick*1000;}
static bool desktopMouseRetireUnselectedLease(){return false;}
static bool desktopMouseYmccForeground(){return false;}
static bool desktopMouseDeckCurrent(std::uint64_t,std::uint64_t,ULONGLONG){return true;}
static std::uint64_t desktopMouseDeckPower(decltype(g_desktopMousePower) p){return p.generation;}
static bool desktopMouseFocusCurrent(const FixtureContext&){return false;}
static bool desktopMouseCurrent(){return !revoked;}
static unsigned desktopMouseSilenceRemainingMs(){
    const auto held=g_desktopMouseLastHeldSeen.load(std::memory_order_relaxed);
    return static_cast<unsigned>(InputSilenceLimitMs-std::min(InputSilenceLimitMs,fixtureTick>=held?fixtureTick-held:0));
}
static void desktopMouseBoundary(){++g_desktopMouseBoundary;}
static void desktopMouseSetCursorDemand(bool value){g_desktopMouseCursorDemand=value;}
static int desktopMouseSend(const Event& e){events.push_back(e);return e.kind==Event::Pulse?2:1;}
static bool desktopMouseDisarm(){
    g_desktopMouseFeeding=false;g_desktopMouseInputActive=false;g_desktopMouseInbox.clear();
    return g_desktopMouseMapper.reset(desktopMouseSend);
}
static int desktopMouseDispatch(const Event& e,const Frame&){return desktopMouseSend(e);}
static bool desktopMouseActivationCurrent(){return false;}
static bool desktopMousePrimeCursor(const Frame&){return false;}
static int desktopMouseDispatchUnbound(const Event& e,const Frame&,bool=false){return desktopMouseSend(e);}
static void desktopMousePhysicalFrame(const XINPUT_GAMEPAD&,Source,bool,ULONGLONG,std::uint64_t,bool=false) noexcept;
#include "desktop_mouse_pointer_rearm_consumer.inc"

static void check(bool ok,const char* label){++checks;if(!ok){++failures;std::cerr<<label<<'\n';}}
static void arm(bool exclusive=true,Profile profile=defaults(),bool newBoundary=true){
    desktopMouseDisarm();events.clear();revoked=false;
    if(newBoundary)desktopMouseBoundary();
    g_desktopMouseContext={};g_desktopMouseContext.exclusiveDesktop=exclusive;
    g_desktopMouseContext.desktopBoundary=g_desktopMouseBoundary;
    g_desktopMouseActiveProfile=profile;
    g_desktopMouseStickInterest=stickInterest(profile);g_desktopMouseRepeatInterest=repeatInterest(profile);
    g_desktopMouseArmedAt=fixtureTick;g_desktopMouseFeedSession.fetch_add(2);g_desktopMouseFeeding=true;
}
static void sample(WORD buttons=0,SHORT lx=0,SHORT ry=0,std::uint64_t session=0,std::uint64_t binding=1,bool pump=true){
    fixtureTick+=16;XINPUT_GAMEPAD pad{};pad.wButtons=buttons;pad.sThumbLX=lx;pad.sThumbRY=ry;
    const Source source{g_xinputTopologyEpoch,1,Xbox,g_xinputSlotIdentityEpoch,currentPowerGeneration(),binding};
    desktopMousePhysicalFrame(pad,source,true,fixtureTick,session?session:g_desktopMouseFeedSession.load());
    if(pump)desktopMousePump();
}
static bool one(Event::Kind kind,int action=0){
    return events.size()==1&&events[0].kind==kind&&events[0].action==action;
}

static void testReconnect(){
    arm();sample();sample(XINPUT_GAMEPAD_A);
    check(one(Event::Down,LeftClick),"the disconnect test starts with an owned click");
    events.clear();sample(XINPUT_GAMEPAD_A,32767,0,0,1,false);
    const auto session=g_desktopMouseFeedSession.load();
    desktopMouseRetireExcludedXbox(0,++fixtureTick,session);
    desktopMousePump();
    check(one(Event::Up,LeftClick),"slot exclusion alone rejects queued old movement and releases the old click");
    events.clear();
    ++g_xinputTopologyEpoch;++g_xinputSlotIdentityEpoch;
    sample(XINPUT_GAMEPAD_A,32767,0,0,2);sample(XINPUT_GAMEPAD_A,32767,0,0,2);
    check(events.empty(),"a held successor cannot inherit the previous pad's click or motion arm");
    sample(0,0,0,0,2);
    const auto idleWakes=wakes,idleReads=motionReads;
    for(unsigned i=0;i<256;++i)sample(0,0,0,0,2,false);
    check(events.empty()&&wakes==idleWakes&&motionReads==idleReads,
        "stable neutral on the reconnected source adds no wake or motion-clock read");
    sample(0,32767,0,0,2);
    check(one(Event::Move)&&!events[0].positionOnly,"first successor deflection moves after a current neutral");
    events.clear();sample(0,0,0,0,2);sample(XINPUT_GAMEPAD_A,0,0,0,2);
    check(one(Event::Down,LeftClick),"the reconnected source can click after neutral");
    events.clear();sample(0,0,0,0,2);
    check(one(Event::Up,LeftClick),"the reconnected source releases its own click");

    arm();sample(0,0,0,0,1,false);fixtureTick+=101;
    const auto beforeRetry=g_desktopMouseFeedSession.load();
    desktopMousePump();
    const auto afterRetry=g_desktopMouseFeedSession.load();
    check(afterRetry==(beforeRetry^1),"the retiring feed has used its one neutral retry");
    ++g_desktopMousePower.generation;++g_xinputTopologyEpoch;++g_xinputSlotIdentityEpoch;
    arm();
    const auto rejectedWakes=wakes,rejectedReads=motionReads;
    // Use the new source and an otherwise eligible timestamp to isolate the session check.
    sample(0,0,0,beforeRetry,2,false);sample(0,0,0,afterRetry,2,false);
    desktopMousePump();
    check(events.empty()&&wakes==rejectedWakes&&motionReads==rejectedReads,
        "neither old session parity may queue or read a motion clock after a full rearm");
    sample(0,32767,0,0,2);sample(0,32767,0,0,2);
    check(events.empty(),"only a new feed's neutral can arm a held successor");
    sample(0,0,0,0,2);sample(0,32767,0,0,2);
    check(one(Event::Move)&&!events[0].positionOnly,"fresh input still restores the first move after a full rearm");
}

int main(){
    arm();sample();sample(XINPUT_GAMEPAD_A);
    check(one(Event::Down,LeftClick),"old power has a real mapper-owned click");
    const auto oldSession=g_desktopMouseFeedSession.load();revoked=true;desktopMousePump();
    check(!g_desktopMouseFeeding&&events.size()==2&&events.back().kind==Event::Up,"power revocation releases old click");
    ++g_desktopMousePower.generation;arm();
    sample(0,0,0,oldSession);sample(XINPUT_GAMEPAD_A,32767,32767);sample(XINPUT_GAMEPAD_A,32767,32767);
    check(events.empty(),"old-session neutral or a stick already held at feed arm cannot start motion");
    sample(XINPUT_GAMEPAD_A,0,32767); // A and the scroll stick stay held.
    check(events.empty(),"new neutral pointer with a held button and scroll stick produces no output");
    sample(XINPUT_GAMEPAD_A,32767,32767);
    check(one(Event::Move)&&events[0].x>0&&!events[0].positionOnly,"after fresh pointer neutral, first deflection moves and can wake the cursor");
    check(!g_desktopMouseMapper.pointerContinuation(),"partial arm does not authorize focus continuation");
    events.clear();sample(XINPUT_GAMEPAD_A|XINPUT_GAMEPAD_LEFT_THUMB,32767,32767);
    check(one(Event::Move),"partial arm cannot click, scroll, or launch the keyboard");
    events.clear();sample(0,32767,32767);
    check(one(Event::Move),"releasing only the held buttons does not arm other actions");
    events.clear();sample(XINPUT_GAMEPAD_A,32767,32767);
    check(one(Event::Move),"even a new click waits for full neutral during partial arm");
    events.clear();sample();check(events.empty(),"full neutral allows ordinary mapping without output");
    sample(XINPUT_GAMEPAD_A);check(one(Event::Down,LeftClick),"a post-neutral click works");
    events.clear();sample();check(one(Event::Up,LeftClick),"the fresh click releases normally");

    arm();sample(XINPUT_GAMEPAD_A,0,0,0,1,false);fixtureTick+=101;desktopMousePump();
    sample(XINPUT_GAMEPAD_A,32767);sample(XINPUT_GAMEPAD_A,32767);
    check(events.empty(),"a stale pointer-neutral frame never grants motion");
    sample(XINPUT_GAMEPAD_A);sample(XINPUT_GAMEPAD_A,32767);
    check(one(Event::Move),"a new current-source neutral still permits movement after stale frame rejection");
    events.clear();sample(XINPUT_GAMEPAD_A,32767,0,0,2);sample(XINPUT_GAMEPAD_A,32767,0,0,2);
    check(events.empty(),"new binding cannot inherit the previous source's partial arm");

    arm();sample(0,0,0,0,1,false);fixtureTick+=101;
    const auto expiredWakes=wakes,expiredMotionReads=motionReads;
    desktopMousePump();
    check(events.empty()&&wakes==expiredWakes&&motionReads==expiredMotionReads,
        "discarding the sole late neutral does not arm, read a clock, or wake the sampler");
    sample();
    check(events.empty()&&wakes==expiredWakes+1,"the existing next current neutral read is offered once without output");
    sample(0,32767);
    check(one(Event::Move),"the first deflection after the recovered fresh neutral moves");
    events.clear();sample();sample(XINPUT_GAMEPAD_A);
    check(one(Event::Down,LeftClick),"the same recovered feed still clicks after full neutral");

    for(const bool click:{false,true}){
        arm();sample();
        if(click)sample(XINPUT_GAMEPAD_A);else sample(0,32767);
        check(g_desktopMouseInputActive&&one(click?Event::Down:Event::Move,click?LeftClick:0),
            "the old gesture actually submitted motion or an owned click");
        events.clear();sample(0,0,0,0,1,false);fixtureTick+=101;
        check(fixtureTick-g_desktopMouseLastHeldSeen.load()<InputSilenceLimitMs,
            "the late return is outside frame freshness but inside the silence limit");
        const auto expiredSession=g_desktopMouseFeedSession.load();
        const auto beforeWakes=wakes,beforeReads=motionReads;
        desktopMousePump();
        check(!g_desktopMouseInputActive&&wakes==beforeWakes&&motionReads==beforeReads&&
            (click?one(Event::Up,LeftClick):events.empty()),
            "the late return releases ownership without replaying a frame or waking the reader");
        check(g_desktopMouseFeedSession==(expiredSession^1),"one cadence rekey is available after a late active-to-neutral edge");
        events.clear();sample();
        check(events.empty()&&wakes==beforeWakes+1&&motionReads==beforeReads+1,
            "the next existing read offers exactly one fresh neutral after an active-to-neutral expiry");
        const auto settledWakes=wakes,settledReads=motionReads;
        const auto settledSession=g_desktopMouseFeedSession.load();
        for(unsigned i=0;i<256;++i)sample();
        check(events.empty()&&wakes==settledWakes&&motionReads==settledReads,
            "idle samples after recovery do not add wakes or motion-clock reads");
        sample(0,32767);
        check(one(Event::Move),"the first deflection after the fresh return moves without another neutral edge");
        events.clear();sample();sample(XINPUT_GAMEPAD_A);
        check(one(Event::Down,LeftClick),"a new click works after recovering the late active-to-neutral edge");
        events.clear();sample(0,0,0,0,1,false);fixtureTick+=101;desktopMousePump();
        check(g_desktopMouseFeedSession==settledSession,"a second active-to-neutral expiry cannot replenish the same lease budget");
    }
    arm(false);sample();sample(0,32767);
    check(one(Event::Move),"ordinary desktop is also active before the late-neutral control");
    events.clear();sample(0,0,0,0,1,false);fixtureTick+=101;
    const auto ordinaryActiveSession=g_desktopMouseFeedSession.load();
    desktopMousePump();sample();sample(0,32767);
    check(g_desktopMouseFeedSession==ordinaryActiveSession&&events.empty(),
        "ordinary desktop keeps the original stale active-to-neutral behavior");

    arm();sample(0,0,0,0,1,false);fixtureTick+=101;
    const auto inFlightSession=g_desktopMouseFeedSession.load();
    const auto started=fixtureTick-8;
    const auto inFlightWakes=wakes;
    desktopMousePump();
    const Source source{g_xinputTopologyEpoch,1,Xbox,g_xinputSlotIdentityEpoch,currentPowerGeneration(),1};
    desktopMousePhysicalFrame({},source,true,started,inFlightSession);
    desktopMousePump();
    check(events.empty()&&wakes==inFlightWakes+1,"same-feed read started before the retry can offer its fresh neutral once");
    sample(0,32767);
    check(one(Event::Move),"first deflection still moves when the only available fresh neutral was in flight");

    arm();sample(0,0,0,0,1,false);fixtureTick+=101;
    const auto beforeReoffer=wakes;
    desktopMousePump();
    sample(0,32767);sample(0,32767);
    check(wakes>beforeReoffer&&events.empty(),"a new active sample after reoffer cannot qualify as neutral");

    arm();sample(0,0,0,0,1,false);fixtureTick+=101;desktopMousePump();
    const auto afterFirstExpiry=g_desktopMouseFeedSession.load();
    sample(0,0,0,0,1,false);fixtureTick+=101;desktopMousePump();
    check(g_desktopMouseFeedSession==afterFirstExpiry&&events.empty(),"repeated expiry cannot turn neutral refresh into a loop");
    sample(0,32767);sample(0,32767);
    check(events.empty(),"without a usable neutral sample a held stick still cannot arm");

    // A new arm can start within the same desktop boundary.
    const auto sameBoundary=g_desktopMouseBoundary.load();
    arm(true,defaults(),false);
    const auto newSession=g_desktopMouseFeedSession.load();
    sample(0,0,0,0,1,false);fixtureTick+=101;desktopMousePump();
    check(g_desktopMouseBoundary==sameBoundary&&g_desktopMouseFeedSession==(newSession^1),
        "a new feed on the same desktop has its own neutral retry");
    const auto newFeedWakes=wakes;
    sample();
    check(wakes==newFeedWakes+1&&events.empty(),"the next existing read supplies fresh neutral to the new feed");
    sample(XINPUT_GAMEPAD_A);
    check(one(Event::Down,LeftClick),"the first press on the new feed works after its fresh neutral");

    arm(false);sample(0,0,0,0,1,false);fixtureTick+=101;
    const auto ordinarySession=g_desktopMouseFeedSession.load();
    desktopMousePump();
    check(g_desktopMouseFeedSession==ordinarySession,"ordinary desktop does not request an extra neutral offer");

    arm();sample(0,0,0,0,1,false);fixtureTick+=101;
    const auto revokedSession=g_desktopMouseFeedSession.load();
    ++g_xinputSlotIdentityEpoch;
    desktopMousePump();sample(0,32767);
    check(g_desktopMouseFeedSession==revokedSession&&events.empty(),"invalidated identity cannot request or inherit a neutral reoffer");

    arm();sample(0,0,0,0,1,false);fixtureTick+=101;
    const auto newerSession=g_desktopMouseFeedSession.load();
    sample(0,32767);
    check(g_desktopMouseFeedSession==newerSession&&events.empty(),"late neutral ahead of a newer frame cannot rekey the cadence or arm it");
    sample();sample(0,32767);
    check(one(Event::Move),"the next genuine neutral edge still recovers normal movement without a reoffer");

    arm(false);sample(XINPUT_GAMEPAD_A);sample(XINPUT_GAMEPAD_A,32767);
    check(events.empty(),"non-exclusive desktop keeps its original full-neutral requirement");
    auto dual=defaults();dual.right=Pointer;arm(true,dual);
    sample(XINPUT_GAMEPAD_A,0,32767);sample(XINPUT_GAMEPAD_A,32767,32767);
    check(events.empty(),"two pointer sticks both need to be inside the deadzone before partial arm");
    sample(XINPUT_GAMEPAD_A);sample(XINPUT_GAMEPAD_A,0,32767);
    check(one(Event::Move)&&events[0].y<0,"the second pointer stick also works after observed neutral");

    testReconnect();
    arm();sample();
    const auto beforeWakes=wakes,beforeReads=motionReads;
    for(unsigned i=0;i<10000;++i)sample(0,0,0,0,1,false);
    check(wakes==beforeWakes&&motionReads==beforeReads&&events.empty(),"stable neutral adds no wakes, clock reads, or output");
    std::cout<<"checks="<<checks<<" failures="<<failures<<" idleWakes="<<wakes-beforeWakes
             <<" idleMotionReads="<<motionReads-beforeReads<<'\n';
    return failures?1:0;
}
