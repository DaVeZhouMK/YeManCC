#include "../native/ymcc_desktop_mouse.h"
#include "../native/mouse_mode_policy.h"
#include "../native/mouse_mode_application_rules.h"
#include "../native/mouse_mode_foreground_rules.h"
#include <cstdlib>
#include <iostream>
#include <utility>
#include <vector>

using namespace ymcc::desktopMouse;
using E=Event;
int main(int argc,char** argv){
    const auto mode=argc==2?std::string_view(argv[1]):std::string_view{};
    if(mode=="--presets"){
        std::cout<<Json::array({encode(defaults()),encode(defaults(1))}).dump()<<'\n';return 0;
    }
    unsigned checks=0;
    auto verify=[&](bool value,const char* what){++checks;if(!value){std::cerr<<what<<'\n';std::exit(1);}};
    auto joy=defaults();const auto steam=defaults(1);
    verify(joy.buttons[A]==LeftClick&&joy.left==Pointer&&joy.right==Scroll&&joy.buttons[View]==Layer,"JoyXoff preset");
    verify(steam.buttons==std::array<int,ButtonCount>{Enter,Esc,Keyboard,Space,Ctrl,Alt,RightClick,LeftClick,Tab,Esc,None,LeftClick,Up,Down,Left,Right}&&
        steam.alternate==steam.buttons&&steam.left==Arrows&&steam.right==Pointer,"Steam Deck desktop preset shared controls");
    Profile decoded;
    verify(decode(encode(steam),decoded)&&encode(steam)==encode(decoded),"profile round trip");
    for(int preset=0;preset<=3;++preset)for(int rate=0;rate<=3;++rate){
        auto p=defaults(preset);p.arrowRepeat=rate;const auto wire=encode(p);
        verify(wire.size()==9&&wire.at("version")==1&&wire.at("arrowRepeat")==rate&&decode(wire,decoded)&&decoded==p,
            "v1 round trip for both stock presets, both custom slots, and all repeat rates");
    }
    auto legacy=encode(defaults(2));legacy.erase("arrowRepeat");decoded.arrowRepeat=0;
    verify(legacy.size()==8&&decode(legacy,decoded)&&decoded==defaults(2)&&decoded.arrowRepeat==2,
        "legacy v1 custom slot retains identity and defaults to normal repeat");
    auto bad=encode(joy);bad["speed"]=99999;verify(!decode(bad,decoded),"bounded speed");
    bad=encode(joy);bad["alternate"][A]=Layer;verify(!decode(bad,decoded),"no nested layer");
    bad=encode(joy);bad["buttons"][A]=1.5;verify(!decode(bad,decoded),"integer wire actions");
    for(const auto& rate:{Json(-1),Json(4),Json(2.0),Json(true),Json("2"),Json(nullptr)}){
        bad=encode(joy);bad["arrowRepeat"]=rate;
        verify(!decode(bad,decoded)&&decoded==defaults(2),"invalid repeat rate leaves destination unchanged");
    }
    bad=encode(joy);bad["preset"]=4;verify(!decode(bad,decoded),"bounded preset slots");
    bad=encode(joy);bad["extra"]=0;verify(!decode(bad,decoded),"reject tenth field");
    bad=legacy;bad["extra"]=0;verify(!decode(bad,decoded),"ninth field must be arrowRepeat");
    bad=legacy;bad.erase("speed");bad["extra"]=0;verify(!decode(bad,decoded),"eighth field cannot replace a legacy field");
    bad=encode(joy);bad.erase("speed");bad["extra"]=0;verify(!decode(bad,decoded),"ninth field cannot replace a required field");

    SampleCadence cadence;
    Frame input{{},{12,1,1},100,1,true};
    unsigned motionReads=0;
    const auto readMotion=[&]{++motionReads;return input.tick*1000;};
    const auto sticks=stickInterest(joy);
    auto accept=[&](std::uint64_t session,RepeatInterest repeats={}){const auto a=cadence.inspect(input,session,sticks,readMotion,repeats);
        if(a.queue)cadence.accepted(input,session,a);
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
    verify(heldSamples==0&&cadence.inspect(input,1,sticks,readMotion).active&&motionReads==2,
        "held digital stays live without waking worker or reading motion clock");
    input.pad.wButtons=0;
    verify(accept(1).edge&&motionReads==3,"button release timestamps and queues even in same tick");
    input.pad.sThumbLX=26000;
    verify(accept(1).edge,"analog activation queues immediately");
    unsigned moves=0;
    for(unsigned i=0;i<125;++i){input.tick+=8;const auto a=accept(1);if(a.queue&&!a.edge)++moves;}
    verify(moves==62&&motionReads==129,"steady analog still reads the clock and is paced to 16 ms per sample");
    SampleCadence precise;
    auto sameTick=input;
    std::uint64_t preciseTime=300000;
    const auto readPrecise=[&]{return preciseTime;};
    const auto firstPrecise=precise.inspect(sameTick,1,sticks,readPrecise);
    precise.accepted(sameTick,1,firstPrecise);
    preciseTime+=8000;
    verify(!precise.inspect(sameTick,1,sticks,readPrecise).queue,"8 ms within the analog budget does not wake the worker");
    preciseTime+=8000;
    verify(precise.inspect(sameTick,1,sticks,readPrecise).queue&&sameTick.motionUs==preciseTime,
        "analog step arrives in 16 ms on the same clock even if the coarse tick does not advance");
    input.pad.sThumbLX=0;
    verify(accept(1).edge&&accept(2).edge,"analog neutral and renewed session both queue");
    ++input.lease;
    verify(accept(2).edge,"new boundary cannot use old neutral");
    input.live=false;
    const auto beforeDisconnect=motionReads;
    verify(accept(2).edge&&!accept(2).active&&motionReads==beforeDisconnect,
        "disconnect queues once without reporting held input or reading motion clock");
    Profile bindings;bindings.buttons[DUp]=Up;bindings.buttons[LT]=Left;
    bindings.alternate[A]=Right;bindings.alternate[RT]=Down;
    const auto repeats=repeatInterest(bindings);
    verify(repeats.buttons==(XINPUT_GAMEPAD_DPAD_UP|XINPUT_GAMEPAD_A|0x30000u),"repeat mask includes both banks and both triggers");
    bindings.arrowRepeat=0;verify(repeatInterest(bindings).buttons==0,"repeat off publishes zero mask");
    input.live=true;input.pad.wButtons=XINPUT_GAMEPAD_B;
    verify(accept(2,repeats).edge,"non-arrow press is an edge even with the mask enabled");
    input.tick+=100;const auto nonArrow=accept(2,repeats);
    verify(nonArrow.active&&!nonArrow.queue&&input.motionUs==0,"non-arrow steady hold remains active without queueing");
    input.pad.bRightTrigger=XINPUT_GAMEPAD_TRIGGER_THRESHOLD;
    verify(accept(2,repeats).edge,"alternate-only trigger queues its initial edge");
    const auto beforeRepeat=motionReads;
    input.tick+=39;const auto waiting=accept(2,repeats);
    verify(waiting.active&&!waiting.queue&&motionReads==beforeRepeat,"steady arrow hold reads no clock before cadence");
    ++input.tick;const auto periodic=accept(2,repeats);
    verify(periodic.active&&periodic.queue&&!periodic.edge&&motionReads==beforeRepeat+1,"steady arrow queues at 40 ms as a coalescible sample");
    verify(!accept(2,repeats).queue,"same-tick snapshots cannot queue another repeat sample");
    input.tick+=400;verify(!accept(2).queue,"optional mask omitted leaves a steady arrow edge-only");
    verify(accept(2,repeats).queue&&!accept(2,repeats).queue,"late sample queues once without backfill");
    input.pad={};verify(accept(2,repeats).edge&&!accept(2,repeats).active,"arrow release immediately queues and ends held status");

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

    Mapper arrowMapper;Profile arrowProfile=defaults();Frame arrowFrame{{},{12,1,Xbox},0,1,true};
    using KeyEvent=std::pair<E::Kind,int>;
    std::vector<KeyEvent> trace;
    const auto record=[&](const Event& e){trace.emplace_back(e.kind,e.action);return 1;};
    const auto step=[&](std::uint64_t tick,bool pointerOnly=false){
        trace.clear();arrowFrame.tick=tick;arrowFrame.motionUs+=1000000;
        verify(arrowMapper.frame(arrowFrame,arrowProfile,pointerOnly,record),"arrow frame dispatch succeeds");
    };
    const auto key=[&](E::Kind kind,int action){return trace==std::vector<KeyEvent>{{kind,action}};};
    const auto arrowRightAt=[&](SHORT x,SHORT y){
        Mapper mapper;Profile profile=defaults();profile.left=Arrows;profile.right=Disabled;
        Frame frame{{},{12,1,Xbox},0,1,true};std::vector<int> actions;
        const auto send=[&](const Event& event){if(event.kind==E::Down)actions.push_back(event.action);return 1;};
        verify(mapper.frame(frame,profile,false,send),"arrow threshold neutral arm");
        frame.tick=1;frame.pad.sThumbLX=x;frame.pad.sThumbLY=y;
        verify(mapper.frame(frame,profile,false,send),"arrow threshold sample");
        return std::find(actions.begin(),actions.end(),Right)!=actions.end();
    };
    verify(arrowRightAt(3292,6533),"arrow threshold just above 0.45 remains active");
    verify(!arrowRightAt(3292,6534),"arrow threshold just below 0.45 remains inactive");
    constexpr std::array<unsigned,4> initial{0,450,330,250},interval{0,150,90,55};
    for(int rate=0;rate<=3;++rate){
        arrowProfile.arrowRepeat=rate;
        const auto start=static_cast<std::uint64_t>(rate)*10000;
        step(start);arrowFrame.pad.wButtons=XINPUT_GAMEPAD_DPAD_UP;
        const auto downAt=start+1;
        step(downAt);verify(key(E::Down,Up),"first arrow down is immediate at every rate");
        if(rate){
            auto due=downAt+initial[rate];
            step(due-1);verify(trace.empty(),"no repeat before initial deadline, regardless of motion clock");
            step(due);verify(key(E::Down,Up),"first repeat is a down only");
            due+=interval[rate];step(due-1);verify(trace.empty(),"repeat interval not elapsed");
            step(due);verify(key(E::Down,Up),"next repeat is exactly at the configured interval");
            const auto late=due+1000;step(late);verify(key(E::Down,Up),"large tick jump emits just one down");
            step(late-1);verify(trace.empty(),"backward sample cannot underflow the deadline");
            step(late+interval[rate]-1);verify(trace.empty(),"late repeat schedules the next one from its actual sample");
        }else{step(downAt+1000);verify(trace.empty(),"off holds without repeats");}
        arrowFrame.pad={};step(start+2000);verify(key(E::Up,Up)&&!arrowMapper.hasHeldInputs(),"one up ends the original owned hold");
        step(start+2001);verify(trace.empty(),"neutral does not repeat or send another up");
    }

    arrowProfile.left=Arrows;arrowProfile.right=Disabled;
    arrowProfile.buttons[LT]=Left;arrowProfile.alternate[LT]=Left;arrowProfile.alternate[A]=Down;
    arrowFrame.pad.bLeftTrigger=255;step(40000);verify(key(E::Down,Left),"trigger arrow presses immediately");
    arrowFrame.pad.wButtons=XINPUT_GAMEPAD_BACK|XINPUT_GAMEPAD_A;step(40250);
    verify(key(E::Down,Down),"entering layer starts its new arrow but suppresses a due surviving arrow");
    arrowFrame.pad.sThumbLX=26000;step(40300);verify(key(E::Down,Right),"stick arrow presses immediately with other arrows held");
    step(40500);verify(trace==std::vector<KeyEvent>{{E::Down,Down},{E::Down,Left}},"trigger and alternate arrows repeat on their own deadline");
    step(40550);verify(key(E::Down,Right),"stick repeats on its independent deadline");
    arrowFrame.pad.wButtons=0;step(40605);verify(key(E::Up,Down),"leaving layer releases only its removed arrow and restarts surviving arrows");
    step(40854);verify(trace.empty(),"no surviving arrow repeat before the restarted delay");
    step(40855);verify(trace==std::vector<KeyEvent>{{E::Down,Left},{E::Down,Right}},"both surviving arrows repeat after the fresh delay");
    arrowFrame.pad.bLeftTrigger=0;arrowFrame.pad.wButtons=XINPUT_GAMEPAD_DPAD_LEFT;
    step(40910);verify(trace==std::vector<KeyEvent>{{E::Down,Left},{E::Down,Right}},"changing physical origin retains the held arrow action");
    step(40965,true);verify(trace==std::vector<KeyEvent>{{E::Up,Left},{E::Up,Right}},"pointer-only policy releases arrows without a due repeat");
    arrowFrame.pad={};step(41000);
    arrowProfile.buttons[A]=Enter;arrowProfile.buttons[LB]=PageUp;arrowProfile.buttons[RB]=Ctrl;
    arrowFrame.pad.wButtons=XINPUT_GAMEPAD_A|XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER;
    step(41100);verify(trace==std::vector<KeyEvent>{{E::Down,Enter},{E::Down,PageUp},{E::Down,Ctrl}},"non-arrow keys still get their initial downs");
    step(42100);verify(trace.empty(),"non-arrow keys do not repeat");
    arrowFrame.pad={};step(42200);
    arrowFrame.pad.wButtons=XINPUT_GAMEPAD_DPAD_UP;step(42300);
    ++arrowFrame.sourceSerial;step(42550);verify(key(E::Up,Up),"source serial change releases instead of repeating");
    step(43000);verify(trace.empty(),"new source must observe neutral before generating any arrow event");
    arrowFrame.pad={};step(43001);arrowFrame.pad.wButtons=XINPUT_GAMEPAD_DPAD_UP;
    step(43002);verify(key(E::Down,Up),"fresh press after source change starts a new hold");
    step(43251);verify(trace.empty(),"source change discarded the old due time");
    trace.clear();arrowFrame.tick=43252;
    verify(!arrowMapper.frame(arrowFrame,arrowProfile,false,[&](Event e){record(e);return 0;})&&key(E::Down,Up),
        "rejected repeat follows existing dispatch failure handling without pulsing up");
    trace.clear();verify(arrowMapper.reset(record)&&key(E::Up,Up),"reset after failed repeat releases the original owned down once");
    step(43500);verify(trace.empty(),"held input cannot re-arm after explicit reset");

    arrowProfile.buttons[Y]=None; // Preserve a digital edge without adding a mapped action.
    arrowFrame.pad={};step(43600);
    arrowFrame.pad.wButtons=XINPUT_GAMEPAD_DPAD_UP;step(43700);
    const auto queueHeld=[&](std::uint64_t tick,bool edge){arrowFrame.tick=tick;inbox.push(arrowFrame,edge);};
    const auto drainHeld=[&]{
        trace.clear();const auto batch=inbox.take();
        for(size_t i=0;i<batch.size;++i)verify(arrowMapper.frame(batch.frames[i],arrowProfile,false,record),"queued arrow frame succeeds");
    };
    queueHeld(43950,false);arrowFrame.pad.wButtons|=XINPUT_GAMEPAD_Y;queueHeld(43955,true);queueHeld(44030,false);
    drainHeld();verify(key(E::Down,Up),"only newest frame in a batch can emit a repeat, even across preserved edges");
    queueHeld(44085,false);arrowFrame.pad={};queueHeld(44090,true);
    drainHeld();verify(key(E::Up,Up),"newer release prevents replay of an older held repeat");

    using ymcc::mousePolicy::startMenuPointerSurface;
    constexpr auto start11=L"c:\\program files (x86)\\stardock\\start11\\start11_64.exe";
    constexpr auto windowsStart=L"c:\\windows\\systemapps\\microsoft.windows.startmenuexperiencehost_cw5n1h2txyewy\\startmenuexperiencehost.exe";
    verify(startMenuPointerSurface(start11,false,L"c:\\program files",L"c:\\program files (x86)"),"local Start11 image");
    verify(startMenuPointerSurface(windowsStart,true)&&!startMenuPointerSurface(windowsStart,false),"Windows Start requires verified shell identity");
    verify(!startMenuPointerSurface(L"c:\\games\\stardock\\start11\\start11_64.exe",false,L"c:\\program files",L"c:\\program files (x86)"),"an arbitrary tree with the same suffix is not Start11");

    const std::vector<std::wstring> suffixes={L"\\explorer.exe",
        L"\\systemapps\\microsoft.windows.startmenuexperiencehost_cw5n1h2txyewy\\startmenuexperiencehost.exe",
        L"\\systemapps\\microsoftwindows.client.cbs_cw5n1h2txyewy\\searchhost.exe",
        L"\\systemapps\\microsoft.windows.shellexperiencehost_cw5n1h2txyewy\\shellexperiencehost.exe"};
    const std::vector<std::wstring> roots={L"",L"c:\\windows",L"c:\\windows\\",L"d:\\nondefault-\u6d4b\u8bd5",L"C:\\WINDOWS"};
    std::vector<std::wstring> paths={L"",L"c:\\games\\explorer.exe",L"explorer.exe",L"c:\\windows\\EXPLORER.EXE",
        L"c:\\windows.old\\explorer.exe",L"c:/windows/explorer.exe",L"c:\\windows\\explorer.exe ",start11,windowsStart};
    for(const auto& root:roots)for(const auto& suffix:suffixes){
        paths.push_back(root+suffix);
        paths.push_back(root+suffix+L".bak");
        paths.push_back(root+suffix+std::wstring(1,L'\0'));
    }
    for(const auto& root:roots)for(const auto* suffix:{L"\\stardock\\start11\\start11_64.exe",L"\\stardock\\start11\\start11.exe"}){
        paths.push_back(root+suffix);
        paths.push_back(root+suffix+L".bak");
        paths.push_back(root+suffix+std::wstring(1,L'\0'));
    }
    for(const auto& root:roots)for(const auto& path:paths){
        const bool legacyDesktop=!root.empty()&&!path.empty()&&std::any_of(suffixes.begin(),suffixes.end(),
            [&](const auto& suffix){return path==root+suffix;});
        verify(ymcc::mousePolicy::desktopSurface(path,root,L"UnusedClass")==legacyDesktop,"desktop path comparison matches original");
        const auto surface=ymcc::mousePolicy::classifyDesktopSurface(path,root);
        verify((surface==ymcc::mousePolicy::DesktopSurface::Explorer)==(legacyDesktop&&path==root+suffixes.front()),
            "desktop and Explorer share one classification without changing Explorer admission");
        for(const auto& suffix:suffixes)
            verify(ymcc::mousePolicy::exactForegroundPath(path,root,suffix)==(path==root+suffix),"exact joined path equality");
        for(const auto& x86:roots)for(const bool shell:{false,true}){
            const auto oldStart11=[&](const std::wstring& r){return !r.empty()&&
                (path==r+L"\\stardock\\start11\\start11_64.exe"||path==r+L"\\stardock\\start11\\start11.exe");};
            const bool old=(shell&&path.ends_with(L"\\startmenuexperiencehost.exe"))||oldStart11(root)||oldStart11(x86);
            verify(startMenuPointerSurface(path,shell,root,x86)==old,"Start menu path comparison matches original");
            int rootsRead=0;
            const bool withRoots=ymcc::mousePolicy::startMenuPointerSurfaceWithRoots(path,shell,[&]{
                ++rootsRead;return std::pair{std::wstring_view(root),std::wstring_view(x86)};
            });
            const bool requireRoots=!(shell&&path.ends_with(L"\\startmenuexperiencehost.exe"))&&
                (path.ends_with(L"\\stardock\\start11\\start11_64.exe")||path.ends_with(L"\\stardock\\start11\\start11.exe"));
            verify(withRoots==old&&rootsRead==int(requireRoots),"Start11 resolves roots once after suffix admission only");
        }
    }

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
        mapper.resumePointer(*continuation,frame.tick);
        sample(button,24000);
        verify(events.empty(),"fresh foreground cannot replay the held click or accumulate old motion time");
        sample(button,24000);
        verify(one(E::Move,0),"fresh foreground picks up the same stick gesture without requiring neutral");
        sample();
        verify(!mapper.pointerContinuation(),"returning to center ends the continuous pointer gesture");
        sample(0,24000,0,false,2,false);
        verify(!mapper.pointerContinuation(),"a never-delivered gesture does not earn continuation");
        mapper.reset([](Event){return 1;});
    }
    if(mode=="--arrow-repeat-only"){
        std::cout<<"DESKTOP_MOUSE_ARROW_REPEAT_CHECKS="<<checks<<'\n';return 0;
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
    {
        using namespace ymcc::gameApplications;
        const auto verifyEmulator=[&](std::wstring_view name){
            const auto& rules=emulators();
            const bool expected=std::any_of(rules.begin(),rules.end(),[&](const auto& rule){return patternMatches(name,rule);});
            verify(ymcc::mousePolicy::matchesMouseEmulator(name)==expected,"mouse emulator candidates match full catalog");
        };
        for(const auto& pattern:emulators()){
            verifyEmulator(pattern);
            verifyEmulator(pattern+L".exe");
            if(pattern.ends_with(L"*"))verifyEmulator(pattern.substr(0,pattern.size()-1)+L"suffix");
            for(std::size_t i=0;i<pattern.size();++i){
                verifyEmulator(std::wstring_view(pattern).substr(0,i));
                auto other=pattern;other[i]=L'X';verifyEmulator(other);
            }
        }
        for(wchar_t c:{L'?',L'*',L'\0',L'\x7f',L'\x80',L'\uffff'})verifyEmulator(std::wstring(1,c)+L"emu");
        verifyEmulator(L"");
        const auto& catalog=gameLibraries();
        verify(std::equal(catalog.begin(),catalog.end(),kGameLibraryRules.begin(),kGameLibraryRules.end()),
            "library catalog order and values remain unchanged for non-Auto consumers");
        const auto compare=[&](std::wstring_view name){
            const bool legacy=std::any_of(catalog.begin(),catalog.end(),[&](const auto& rule){return patternMatches(name,rule);});
            verify(matchesGameLibraryName(name)==legacy,"indexed game library agrees with the linear matcher");
        };
        for(const auto& name:catalog){
            compare(name);compare(name+L".exe");compare(L"?"+name);compare(L"*"+name);
            for(std::size_t n=0;n<name.size();++n){
                auto changed=name;changed[n]=L'X';compare(changed);
                compare(std::wstring_view(name).substr(0,n));
            }
        }
        compare(L"");compare(L"STEAM");compare(L"ordinary-browser");compare(L"äbc");
        constexpr auto patternCatalog=std::to_array<std::wstring_view>({L"steam",L"launch-*",L"s?ell",L"",L"*helper"});
        constexpr auto patternIndex=makeGameLibraryIndex(patternCatalog);
        for(const std::wstring_view name:{L"",L"steam",L"ste",L"launch-",L"launch-game",L"launch",L"shell",L"sXell",L"sell",L"webhelper",L"helperx"}){
            const auto expected=std::any_of(patternCatalog.begin(),patternCatalog.end(),[&](auto rule){return patternMatches(name,rule);});
            verify(matchesIndexedGameLibraryName(name,patternIndex)==expected,"index keeps wildcard and literal rules equivalent");
        }
    }
    const std::wstring title=L"c:\\games\\title.exe";
    GameContextRules target;
    target.targetPid=40;target.targetCreated=500;target.targetPath=L"C:\\GAMES\\Title.EXE";target.observation="selected";
    {
        Context known;known.identityKnown=true;
        GameContextRules patterns;patterns.configured={L"custom-*"};
        const auto longPath=L"c:\\"+std::wstring(320,L'x')+L"/CUSTOM-tool.ExE";
        verify(classifyApplications(known,longPath,patterns).game,"rules match a mixed-case executable name after a long mixed-separator path");
        verify(classifyApplications(known,L"CUSTOM-tool.EXE",patterns).game,"rules match the same filename without a directory");
        verify(!classifyApplications(known,L"c:/custom-tool.exe/",patterns).game,"trailing path separator leaves an empty filename");
    }
    Context c;c.desktopOnly=true;c.window=10;c.pid=40;c.created=500;
    c.identityKnown=c.desktop=c.explorer=true;c.foregroundImage="c:\\windows\\explorer.exe";
    for(bool builtin:{false,true}){
        auto shell=c;shell.desktopOnly=builtin;shell.pid=41;
        shell.exclusiveDesktop=builtin;shell.exclusiveInput=builtin?2:0;
        const auto explorer=classifyApplications(shell,L"c:\\windows\\explorer.exe",target);
        verify(!explorer.game&&!explorer.classificationKnown&&decide(Mode::Auto,explorer).on,
            "a background game or an unsettled game inventory cannot stop either backend on Explorer");
        auto foreground=shell;
        foreground.desktop=foreground.explorer=false;foreground.pid=40;foreground.foregroundImage="c:\\games\\title.exe";
        auto pending=foreground;pending.identityKnown=false;pending.foregroundPending=true;
        pending.foregroundImage.clear();
        verify(!classifyApplications(pending,title,target).game,"a matching PID without identity is not a game verdict");
        verify(builtin?decide(Mode::Auto,pending).on:awaitForeground(Mode::Auto,pending),
            "unresolved focus admits the YMCC feed or permits retention of running JoyXoff");
        auto reused=foreground;reused.created=501;
        auto notGame=classifyApplications(reused,title,target);
        verify(!notGame.game&&decide(Mode::Auto,notGame).on,"same PID and path with a different birth do not yield");
        notGame=classifyApplications(foreground,L"d:\\games\\title.exe",target);
        verify(!notGame.game&&decide(Mode::Auto,notGame).on,"same PID and birth with a different full path do not yield");
        const auto observed=classifyApplications(foreground,title,target);
        verify(observed.game&&!decide(Mode::Auto,observed).on,"matching PID, birth and CRT-folded target path yield without a whitelist");
        verify(!matchesGameTarget(foreground,L"c:/games/title.exe",target),"target comparison does not normalize separators");
        auto noBirth=foreground;noBirth.created=0;
        auto noBirthTarget=target;noBirthTarget.targetCreated=0;
        verify(!classifyApplications(noBirth,title,noBirthTarget).game,"matching zero births do not qualify as a game");
        AutoOverrides mouseRules;mouseRules.whitelist={title};
        const auto game=classifyApplications(applyAutoOverrides(foreground,title,mouseRules),title,target);
        verify(game.game&&game.customRule==1&&!decide(Mode::Auto,game).on&&decide(Mode::On,game).on,
            "only Auto yields to the confirmed foreground game even when the mouse whitelist matches");
        verify(!decide(Mode::Off,game).on,"explicit Off wins even when whitelisted");
        mouseRules.whitelist.clear();mouseRules.blacklist={L"explorer.exe"};
        const auto blocked=applyAutoOverrides(explorer,L"c:\\windows\\explorer.exe",mouseRules);
        verify(!decide(Mode::Auto,blocked).on&&decide(Mode::On,blocked).on!=builtin,
            "Auto obeys the mouse blacklist and manual YMCC keeps its blacklist boundary");
        auto steamForeground=shell;steamForeground.desktop=steamForeground.explorer=false;
        steamForeground.foregroundImage="c:\\steam\\steam.exe";
        const auto platform=classifyApplications(steamForeground,L"c:\\steam\\steam.exe",target);
        verify(platform.gameLibrary&&!decide(Mode::Auto,platform).on&&!decide(Mode::On,platform).on,
            "confirmed platform yields in both modes");
        for(auto policy:{Mode::Auto,Mode::On}){
            for(auto reason:{&Context::ymcc,&Context::virtualController,&Context::physicalDeck,&Context::steam}){
                auto hard=pending;hard.*reason=true;
                verify(!decide(policy,hard).on&&!awaitForeground(policy,hard),"hard ownership fences preempt unresolved focus");
            }
            auto suspended=pending;suspended.powerReady=false;
            verify(!decide(policy,suspended).on&&!awaitForeground(policy,suspended),"sleep preempts unresolved focus");
        }
    }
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
