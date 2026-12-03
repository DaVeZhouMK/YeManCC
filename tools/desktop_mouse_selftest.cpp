#include "../native/ymcc_desktop_mouse.h"
#include "../native/mouse_mode_policy.h"
#include "../native/mouse_mode_foreground_rules.h"
#include <cstdlib>
#include <iostream>
#include <vector>

using namespace ymcc::desktopMouse;
using E=Event;
int main(int argc,char** argv){
    if(argc==2&&std::string_view(argv[1])=="--presets"){
        std::cout<<Json::array({encode(defaults()),encode(defaults(1))}).dump()<<'\n';return 0;
    }
    unsigned checks=0;
    auto verify=[&](bool value,const char* what){++checks;if(!value){std::cerr<<what<<'\n';std::exit(1);}};
    auto joy=defaults();const auto steam=defaults(1);
    verify(joy.buttons[A]==LeftClick&&joy.left==Pointer&&joy.right==Scroll&&joy.buttons[View]==Layer,"JoyXoff preset");
    verify(steam.buttons[RT]==LeftClick&&steam.buttons[LT]==RightClick&&steam.buttons[A]==Enter&&steam.right==Pointer,"Steam Xbox preset");
    Profile decoded;
    verify(decode(encode(steam),decoded)&&encode(steam)==encode(decoded),"profile round trip");
    auto bad=encode(joy);bad["speed"]=99999;verify(!decode(bad,decoded),"bounded speed");
    bad=encode(joy);bad["alternate"][A]=Layer;verify(!decode(bad,decoded),"no nested layer");
    bad=encode(joy);bad["buttons"][A]=1.5;verify(!decode(bad,decoded),"integer wire actions");

    for(const auto disableLeft:{false,true}){
        auto p=joy;
        (disableLeft?p.left:p.right)=Disabled;
        Frame drift{{},{12,1,Xbox},90,1,true};
        (disableLeft?drift.pad.sThumbLX:drift.pad.sThumbRX)=26000;
        Mapper m;
        std::vector<Event::Kind> clicks;
        const auto step=[&](WORD buttons){
            drift.pad.wButtons=buttons;drift.tick+=16;
            return m.frame(drift,p,false,[&](const Event& event){clicks.push_back(event.kind);return 1;});
        };
        verify(step(XINPUT_GAMEPAD_A)&&clicks.empty(),"a physical button held on admission still requires release");
        verify(step(0)&&step(XINPUT_GAMEPAD_A)&&step(0)&&clicks==std::vector<E::Kind>{E::Down,E::Up},
            "a disabled deflected stick cannot prevent a new click after digital neutral");
    }

    SampleCadence cadence;
    const auto joySticks=stickInterest(joy);
    Frame input{{},{12,1,1},100,1,true};
    unsigned motionReads=0;
    const auto readMotion=[&]{++motionReads;return input.tick*1000;};
    auto accept=[&](std::uint64_t session){const auto a=cadence.inspect(input,session,joySticks,readMotion);
        if(a.queue)cadence.accepted(input,session,joySticks);
        return a;
    };
    verify(accept(1).edge&&motionReads==1,"first neutral sampled and timestamped for arm");
    unsigned idleSamples=0;
    for(unsigned i=0;i<10000;++i){input.tick+=8;if(accept(1).queue)++idleSamples;}
    verify(idleSamples==0&&motionReads==1,"10000 stable neutral samples use neither mailbox nor motion clock");
    input.pad.wButtons=XINPUT_GAMEPAD_A;
    verify(accept(1).edge&&motionReads==2,"button down timestamps and queues immediately");
    unsigned heldSamples=0;
    for(unsigned i=0;i<125;++i){input.tick+=8;const auto a=accept(1);if(a.queue)++heldSamples;}
    verify(heldSamples==0&&cadence.inspect(input,1,joySticks,readMotion).active&&motionReads==2,
        "held digital stays live without waking worker or reading motion clock");
    input.pad.wButtons=0;
    verify(accept(1).edge&&motionReads==3,"button release timestamps and queues even in same tick");
    input.pad.sThumbLX=26000;
    verify(accept(1).edge,"analog activation queues immediately");
    unsigned moves=0;
    for(unsigned i=0;i<125;++i){input.tick+=8;const auto a=accept(1);if(a.queue&&!a.edge)++moves;}
    verify(moves==62&&motionReads==129,"steady analog still reads the clock and is paced to 16 ms per sample");
    SampleCadence precise;
    auto sameTick=input;sameTick.motionUs=300000;
    precise.accepted(sameTick,1,joySticks);
    std::uint64_t preciseTime=308000;
    const auto readPrecise=[&]{return preciseTime;};
    verify(!precise.inspect(sameTick,1,joySticks,readPrecise).queue,"8 ms within the analog budget does not wake the worker");
    preciseTime+=8000;
    verify(precise.inspect(sameTick,1,joySticks,readPrecise).queue&&sameTick.motionUs==preciseTime,
        "analog step arrives in 16 ms on the same clock even if the coarse tick does not advance");
    for(const auto centering:{&XINPUT_GAMEPAD::sThumbLX,&XINPUT_GAMEPAD::sThumbRX}){
        SampleCadence dual;
        Frame sample{{},{12,1,Xbox},200,1,true};
        sample.pad.sThumbLX=sample.pad.sThumbRX=25000;
        const auto clock=[&]{return sample.tick*1000;};
        verify(dual.inspect(sample,1,joySticks,clock).edge,"two deflected sticks establish the initial edges");
        dual.accepted(sample,1,joySticks);
        sample.tick+=4;sample.pad.*centering=0;
        const auto neutral=dual.inspect(sample,1,joySticks,clock);
        verify(neutral.edge&&neutral.queue&&neutral.active,"a single stick centers even while the other stays active");
        dual.accepted(sample,1,joySticks);
        sample.tick+=4;sample.pad.*centering=25000;
        verify(dual.inspect(sample,1,joySticks,clock).edge,"the same stick reactivates within the pacing interval");
    }
    input.pad.sThumbLX=0;
    verify(accept(1).edge&&accept(2).edge,"analog neutral and renewed session both queue");
    ++input.lease;
    verify(accept(2).edge,"new boundary cannot use old neutral");
    input.live=false;
    const auto beforeDisconnect=motionReads;
    verify(accept(2).edge&&!accept(2).active&&motionReads==beforeDisconnect,
        "disconnect queues once without reporting held input or reading motion clock");

    Inbox inbox;
    Frame tap{{},{12,1,1},80,1,true};
    verify(inbox.push(tap,true),"wake on first queued sample");
    tap.pad.wButtons=XINPUT_GAMEPAD_A;
    verify(!inbox.push(tap,true),"no extra wake while edge awaits drain");
    tap.pad.wButtons=0;
    inbox.push(tap,true);
    const auto edges=inbox.take();
    Mapper tapMapper;
    std::vector<E::Kind> clicks;
    for(size_t i=0;i<edges.size;++i)tapMapper.frame(edges.frames[i],joy,false,[&](Event e){
        clicks.push_back(e.kind);return 1;
    });
    verify(!edges.interrupted&&clicks==std::vector<E::Kind>{E::Down,E::Up},"short tap survives same-tick frames");
    tap.pad.sThumbLX=23000;inbox.push(tap,true);
    for(int x=23001;x<=23020;++x){tap.pad.sThumbLX=static_cast<SHORT>(x);inbox.push(tap,false);}
    const auto motion=inbox.take();
    verify(!motion.interrupted&&motion.size==2&&motion.frames[0].pad.sThumbLX==23000&&
        motion.frames[1].pad.sThumbLX==23020,"coalesce steady motion, never overwrite an edge");
    for(int i=0;i<20;++i)inbox.push(tap,true);
    verify(inbox.take().interrupted&&inbox.take().size==0,"overflow marks discontinuity; drain clears it");

    using ymcc::mousePolicy::startMenuPointerSurface;
    constexpr auto start11=L"c:\\program files (x86)\\stardock\\start11\\start11_64.exe";
    constexpr auto windowsStart=L"c:\\windows\\systemapps\\microsoft.windows.startmenuexperiencehost_cw5n1h2txyewy\\startmenuexperiencehost.exe";
    verify(startMenuPointerSurface(start11,false,L"c:\\program files",L"c:\\program files (x86)"),"local Start11 image");
    verify(startMenuPointerSurface(windowsStart,true)&&!startMenuPointerSurface(windowsStart,false),"Windows Start requires verified shell identity");
    verify(!startMenuPointerSurface(L"c:\\games\\stardock\\start11\\start11_64.exe",false,L"c:\\program files",L"c:\\program files (x86)"),"an arbitrary tree with the same suffix is not Start11");

    Mapper mapper;std::vector<Event> events;Frame frame{{},{12,1,1},100,1,true};
    auto sample=[&](WORD buttons=0,SHORT x=0,int triggers=0,bool start=false,int pulseCount=2,bool accept=true){
        frame.pad={};frame.pad.wButtons=buttons;frame.pad.sThumbLX=x;
        frame.pad.bLeftTrigger=(triggers&1)?255:0;frame.pad.bRightTrigger=(triggers&2)?255:0;
        frame.tick+=16;events.clear();
        return mapper.frame(frame,joy,start,[&](const Event& e){events.push_back(e);return !accept?0:e.kind==E::Pulse?pulseCount:1;});
    };
    auto one=[&](E::Kind kind,int action){return events.size()==1&&events[0].kind==kind&&events[0].action==action;};
    sample(XINPUT_GAMEPAD_A);verify(events.empty(),"held button cannot arm");
    sample(0,6000);verify(events.empty(),"drift inside deadzone");
    sample(XINPUT_GAMEPAD_A);verify(one(E::Down,LeftClick),"A presses left");
    sample(XINPUT_GAMEPAD_A,24000);verify(one(E::Move,0)&&events[0].x>0,"moving while dragging");
    sample();verify(one(E::Up,LeftClick),"drag release");
    sample(0,0,3);verify(one(E::Down,MiddleClick),"two trigger bindings share one owned down");
    sample(0,0,1);verify(events.empty(),"one trigger still owns middle");
    sample();verify(one(E::Up,MiddleClick),"last middle release");
    sample(XINPUT_GAMEPAD_BACK|XINPUT_GAMEPAD_A);verify(one(E::Down,Enter),"secondary layer");
    sample();verify(one(E::Up,Enter),"secondary layer released");
    sample(XINPUT_GAMEPAD_RIGHT_THUMB);verify(one(E::Pulse,Win),"Win is one down/up packet");
    sample(XINPUT_GAMEPAD_RIGHT_THUMB,0,0,true);verify(events.empty(),"Start menu blocks keyboard actions");
    sample(XINPUT_GAMEPAD_A|XINPUT_GAMEPAD_B,24000,0,true);
    verify(events.size()==2&&events[0].kind==E::Move&&events[1].kind==E::Down&&events[1].action==LeftClick,"Start menu keeps pointer and left click, no Backspace");
    ++frame.source.topology;sample(XINPUT_GAMEPAD_A);verify(one(E::Up,LeftClick),"source change releases and does not re-press held input");
    sample();sample(XINPUT_GAMEPAD_A);frame.live=false;sample();verify(one(E::Up,LeftClick),"disconnect releases");
    frame.live=true;sample();
    verify(!sample(XINPUT_GAMEPAD_RIGHT_THUMB,0,0,false,1),"partial Win pulse is failure");
    events.clear();verify(!mapper.reset([&](Event e){events.push_back(e);return 0;})&&one(E::Up,Win),"failed release retains debt");
    events.clear();verify(mapper.reset([&](Event e){events.push_back(e);return 1;})&&one(E::Up,Win),"release debt is retried");

    for(const WORD button:std::array<WORD,2>{XINPUT_GAMEPAD_A,XINPUT_GAMEPAD_X}){
        const auto action=button==XINPUT_GAMEPAD_A?LeftClick:RightClick;
        sample();sample(0,24000);
        verify(one(E::Move,0)&&mapper.pointerContinuation().has_value(),"delivery proves the active pointer gesture");
        sample(button,24000);
        verify(events.size()==2&&events.back().kind==E::Down&&events.back().action==action,"owned click while the stick remains held");
        verify(sample(button,24000,0,false,2,false)&&one(E::Move,0),"temporary dispatch rejection drops only the move");
        const auto continuation=mapper.pointerContinuation();
        verify(continuation.has_value(),"temporary target rejection before shell handoff must not erase the continuous gesture");
        events.clear();
        verify(mapper.reset([&](Event e){events.push_back(e);return 1;})&&one(E::Up,action),"handoff releases the old click");
        ++frame.lease;
        mapper.resumePointer(*continuation,42);
        sample(button,24000);
        verify(events.empty(),"fresh foreground cannot replay the held click or accumulate old motion time");
        const auto beforeFirstMove=mapper.pointerContinuation();
        verify(beforeFirstMove&&beforeFirstMove->handoffStartedAt==42,"the first zero-delta frame retains the original handoff age");
        sample(button,24000);
        verify(one(E::Move,0),"fresh foreground picks up the same stick gesture without requiring neutral");
        const auto afterFirstMove=mapper.pointerContinuation();
        verify(afterFirstMove&&!afterFirstMove->handoffStartedAt,"successful delivery ends the inherited handoff age");
        sample();
        verify(!mapper.pointerContinuation(),"returning to center ends the continuous pointer gesture");
        sample(0,24000,0,false,2,false);
        verify(!mapper.pointerContinuation(),"a never-delivered gesture does not earn continuation");
        mapper.reset([](Event){return 1;});
    }

    using namespace ymcc::mousePolicy;
    using ymcc::mousePolicy::EmptyGameProof;
    const EmptyGameProof noGame{1,100,11,21,31,true,false};
    auto qualified=[](const auto& p){return p.current(100,11,21,31);};
    verify(qualified(noGame),"current exhausted game inventory authorizes desktop");
    verify(!qualified(EmptyGameProof{}),"missing game proof does not authorize desktop");
    auto damaged=noGame;damaged.complete=false;
    verify(!qualified(damaged),"pending discovery does not authorize desktop");
    damaged=noGame;damaged.hasGame=true;
    verify(!qualified(damaged),"positive game owner overrides an empty proof");
    damaged=noGame;damaged.observedAt=0;
    verify(!qualified(damaged),"publication without a qualification timestamp is not proof");
    verify(!noGame.current(99,11,21,31)&&!noGame.current(30100,11,21,31),"future and expired observations fail closed");
    verify(!noGame.current(100,12,21,31)&&!noGame.current(100,11,22,31)&&!noGame.current(100,11,21,32),
        "rules, power and inventory independently revoke game absence");
    Context c{};c.desktopOnly=true;c.window=10;c.pid=40;c.identityKnown=true;c.classificationKnown=true;c.foregroundImage="explorer.exe";
    for(auto policy:{Mode::Auto,Mode::On}){
        c.customRule=1;
        verify(!decide(policy,c).on,"unknown new app cannot borrow an empty receipt or mouse whitelist");
        c.desktop=true;c.customRule=0;
        verify(decide(policy,c).on,"known desktop surface");
        c.customRule=1;c.game=true;verify(!decide(policy,c).on,"whitelist never overrides a game");c.game=false;
        c.gameRunning=true;verify(!decide(policy,c).on,"game running behind foreground");c.gameRunning=false;
        c.ymcc=true;verify(!decide(policy,c).on,"summon/foreground");c.ymcc=false;
        c.powerReady=false;verify(!decide(policy,c).on,"sleep");c.powerReady=true;
        c.physicalDeck=true;verify(!decide(policy,c).on,"physical Steam Deck");c.physicalDeck=false;
        c.steam=true;verify(!decide(policy,c).on,"Steam Deck persona");c.steam=false;
        c.classificationKnown=false;verify(!decide(policy,c).on,"unknown application is not admitted");c.classificationKnown=true;
        c.desktop=true;c.pointerOnly=true;c.classificationKnown=false;
        verify(!decide(policy,c).on,"desktop and Start11 do not bypass pending game proof");
        c.classificationKnown=true;
        verify(decide(policy,c).on,"Start11 admitted on current no-game proof");
        c.identityKnown=false;verify(!decide(policy,c).on,"shell hint cannot replace foreground identity");
        c.desktop=false;c.pointerOnly=false;c.identityKnown=true;
    }
    verify(!decide(Mode::Off,c).on,"off blocks even when whitelisted");
    c.desktopOnly=false;c.game=true;c.customRule=0;
    verify(decide(Mode::On,c).on&&!decide(Mode::Auto,c).on,"JoyXoff policy unchanged");
    c.desktopOnly=true;c.game=false;c.desktop=true;c.pointerOnly=true;
    std::atomic<bool> sleeping{false},steamOwner{false};
    std::atomic<unsigned> pumps{0},steamReleases{0};
    std::atomic<unsigned> foregroundReads{0};
    std::atomic<bool> requestWatchdog{false};
    using Clock=std::chrono::steady_clock;
    auto watchdogDeadline=Clock::time_point::max();
    unsigned readsWhenArmed=0;
    bool checkNextPump=false;
    std::mutex watchdogMutex;
    std::condition_variable watchdogSettled;
    bool watchdogRan=false,watchdogSkippedForegroundRead=false;
    Runtime worker;
    const auto receipt=[](bool on){return Json{{"ok",true},{"stateKnown",true},{"controlAllowed",true},{"on",on}};};
    worker.start({[&]{++foregroundReads;auto observed=c;observed.powerReady=!sleeping;observed.steam=steamOwner;return observed;},
        [&](bool on,const auto& valid){return receipt(on&&valid());},
        [&]{++steamReleases;return receipt(false);},{},{},{},[&]{
            ++pumps;
            if(requestWatchdog.exchange(false)){
                readsWhenArmed=foregroundReads.load();
                watchdogDeadline=Clock::now()+std::chrono::milliseconds(40);
            }else if(checkNextPump){
                std::lock_guard lock(watchdogMutex);
                watchdogSkippedForegroundRead=foregroundReads.load()==readsWhenArmed;
                watchdogRan=true;checkNextPump=false;
                watchdogSettled.notify_one();
            }else if(Clock::now()>=watchdogDeadline){
                watchdogDeadline=Clock::time_point::max();
                checkNextPump=true;
                worker.desktopSampleReady();
            }
        },[&]{return watchdogDeadline;}},Mode::Off);
    verify(worker.set(Mode::On).value("on",false),"worker enables confirmed desktop provider");
    const auto beforeSample=pumps.load();worker.desktopSampleReady();
    const auto sampleDeadline=std::chrono::steady_clock::now()+std::chrono::milliseconds(250);
    while(pumps.load()==beforeSample&&std::chrono::steady_clock::now()<sampleDeadline)
        std::this_thread::sleep_for(std::chrono::milliseconds(2));
    verify(pumps.load()>beforeSample,"desktop sample wakes the existing worker");
    requestWatchdog=true;worker.desktopSampleReady();
    {
        std::unique_lock lock(watchdogMutex);
        verify(watchdogSettled.wait_for(lock,std::chrono::milliseconds(650),[&]{return watchdogRan;}),
            "active watchdog wakes the worker before the periodic observation");
        verify(watchdogSkippedForegroundRead,"deadline-only wake skips the foreground observation");
    }
    sleeping=true;
    verify(!worker.refresh().value("on",true),"shared-power readiness withdraws worker admission");
    steamOwner=true;
    verify(!worker.refresh().value("on",true)&&steamReleases.load()>0,"Steam persona uses the release-only route");
    worker.stop();
    std::cout<<"DESKTOP_MOUSE_CHECKS="<<checks<<'\n';
}
