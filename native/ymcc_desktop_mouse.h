#pragma once
#include <windows.h>
#include <xinput.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <bit>
#include <bitset>
#include <cmath>
#include <cstdint>
#include <optional>
#include "json.hpp"

namespace ymcc::desktopMouse {
using Json = nlohmann::json;
enum Action { None, LeftClick, RightClick, MiddleClick, WheelUp, WheelDown, Enter, Backspace, Space,
    PageUp, PageDown, Up, Down, Left, Right, Ctrl, Alt, Shift, Tab, Esc, Win, Keyboard, Layer, ActionCount };
enum Stick { Disabled, Pointer, Scroll, Arrows, StickCount };
enum Button { A, B, X, Y, LB, RB, LT, RT, View, Menu, LS, RS, DUp, DDown, DLeft, DRight, ButtonCount };
inline constexpr std::array<WORD,ButtonCount> buttonMasks{XINPUT_GAMEPAD_A,XINPUT_GAMEPAD_B,
    XINPUT_GAMEPAD_X,XINPUT_GAMEPAD_Y,XINPUT_GAMEPAD_LEFT_SHOULDER,XINPUT_GAMEPAD_RIGHT_SHOULDER,0,0,
    XINPUT_GAMEPAD_BACK,XINPUT_GAMEPAD_START,XINPUT_GAMEPAD_LEFT_THUMB,XINPUT_GAMEPAD_RIGHT_THUMB,
    XINPUT_GAMEPAD_DPAD_UP,XINPUT_GAMEPAD_DPAD_DOWN,XINPUT_GAMEPAD_DPAD_LEFT,XINPUT_GAMEPAD_DPAD_RIGHT};
inline constexpr std::array<WORD,ActionCount> keys{0,0,0,0,0,0,VK_RETURN,VK_BACK,VK_SPACE,VK_PRIOR,
    VK_NEXT,VK_UP,VK_DOWN,VK_LEFT,VK_RIGHT,VK_CONTROL,VK_MENU,VK_SHIFT,VK_TAB,VK_ESCAPE,VK_LWIN,0,0};
inline constexpr bool arrowAction(int a) noexcept {return a>=Up&&a<=Right;}
inline constexpr std::uint32_t buttonBit(unsigned k) noexcept {return k==LT?0x10000u:k==RT?0x20000u:buttonMasks[k];}
struct Profile {
    std::array<int,ButtonCount> buttons{},alternate{};
    int left=Pointer,right=Scroll,speed=100,deadzone=22,preset=0; // stock 0-1, custom slots 2-3
    int arrowRepeat=2; // off, slow, normal, fast
    bool operator==(const Profile&)const=default;
};
inline Profile defaults(int preset=0) {
    Profile p;
    p.preset=preset;
    if(preset==1){
        // Desktop mappings for shared controls in Valve's desktop_neptune.vdf.
        p.left=Arrows;p.right=Pointer;
        p.buttons={Enter,Esc,Keyboard,Space,Ctrl,Alt,RightClick,LeftClick,Tab,Esc,None,LeftClick,Up,Down,Left,Right};
    }else{
        p.buttons={LeftClick,Backspace,RightClick,Enter,WheelUp,WheelDown,MiddleClick,MiddleClick,Layer,Enter,Keyboard,Win,Up,Down,Left,Right};
    }
    p.alternate=p.buttons;
    if(preset!=1){p.alternate[A]=Enter;p.alternate[B]=Esc;p.alternate[X]=Space;p.alternate[Y]=Tab;}
    for(auto& a:p.alternate)if(a==Layer)a=None;
    return p;
}
inline Json encode(const Profile& p){return {{"version",1},{"preset",p.preset},{"buttons",p.buttons},
    {"alternate",p.alternate},{"left",p.left},{"right",p.right},{"speed",p.speed},{"deadzone",p.deadzone},
    {"arrowRepeat",p.arrowRepeat}};}
inline bool decode(const Json& value,Profile& out){
    if(!value.is_object()||(value.size()!=8&&value.size()!=9))return false;
    auto number=[](const Json& j,int min,int max,int& target){
        if(!j.is_number_integer()||j<min||j>max)return false;
        target=j.get<int>();return true;
    };
    Profile p;int version=0;
    auto field=[&](const char* name,int min,int max,int& target){const auto i=value.find(name);return i!=value.end()&&number(*i,min,max,target);};
    auto bank=[&](const char* name,auto& target,int max){
        const auto i=value.find(name);if(i==value.end()||!i->is_array()||i->size()!=target.size())return false;
        for(size_t k=0;k<target.size();++k)if(!number((*i)[k],0,max,target[k]))return false;
        return true;
    };
    if(!field("version",1,1,version)||!field("preset",0,3,p.preset)||!field("left",0,StickCount-1,p.left)||
       !field("right",0,StickCount-1,p.right)||!field("speed",25,250,p.speed)||!field("deadzone",12,45,p.deadzone)||
       !bank("buttons",p.buttons,ActionCount-1)||!bank("alternate",p.alternate,Keyboard))return false;
    if(value.size()==9&&!field("arrowRepeat",0,3,p.arrowRepeat))return false;
    out=p;return true;
}
inline std::uint32_t digital(const XINPUT_GAMEPAD& p){
    return (p.wButtons&0xf3ffu)|(p.bLeftTrigger>=XINPUT_GAMEPAD_TRIGGER_THRESHOLD?buttonBit(LT):0u)|
        (p.bRightTrigger>=XINPUT_GAMEPAD_TRIGGER_THRESHOLD?buttonBit(RT):0u);
}
struct RepeatInterest {std::uint32_t buttons=0;};
inline constexpr RepeatInterest repeatInterest(const Profile& p) noexcept {
    RepeatInterest interest;
    if(p.arrowRepeat>0&&p.arrowRepeat<=3)
        for(unsigned k=0;k<ButtonCount;++k)
            if(arrowAction(p.buttons[k])||arrowAction(p.alternate[k]))interest.buttons|=buttonBit(k);
    return interest;
}
inline bool outside(SHORT x,SHORT y,int deadzone){
    const int d=32767*deadzone/100;
    return static_cast<std::int64_t>(x)*x+static_cast<std::int64_t>(y)*y>static_cast<std::int64_t>(d)*d;
}
struct StickInterest {
    std::uint8_t deadzone=22,modes=7; // low two bits: enabled; next two: pointer
    unsigned activeMask(const XINPUT_GAMEPAD& p) const noexcept {
        return ((modes&1u)&&outside(p.sThumbLX,p.sThumbLY,deadzone)?1u:0u)|
            ((modes&2u)&&outside(p.sThumbRX,p.sThumbRY,deadzone)?2u:0u);
    }
    bool pointing(unsigned active) const noexcept {return ((modes>>2)&active)!=0;}
};
inline constexpr StickInterest stickInterest(const Profile& p) noexcept {
    return {static_cast<std::uint8_t>(p.deadzone),static_cast<std::uint8_t>((p.left!=Disabled?1u:0u)|(p.right!=Disabled?2u:0u)|
        (p.left==Pointer?4u:0u)|(p.right==Pointer?8u:0u))};
}
enum SourceKind : unsigned { Xbox=1, MsiDinput=2, NeptuneHid=3, SonyDualHid=4 };
struct Source {
    std::uint64_t topology=0;unsigned slot=0,kind=0;
    std::uint64_t identity=0,power=0,binding=0,mode=0;
    bool operator==(const Source&)const=default;
};
inline constexpr std::uint64_t InputSilenceLimitMs=400;
struct Frame {
    XINPUT_GAMEPAD pad{};Source source{};
    std::uint64_t tick=0,lease=0;bool live=false;std::uint64_t sourceSerial=0,motionUs=0;
    bool repeatEligible=true;
    bool neutralXboxHandoff=false;
    std::uint64_t motionTime() const noexcept {return motionUs?motionUs:tick*1000;}
    bool fresh(std::uint64_t now) const noexcept {return now>=tick&&now-tick<=100;}
};
// The existing XInput sampler owns selection. Keep one whole pad at a time
// so a layer button or drag on one device cannot modify another's input.
class XboxMouseSelection {
    std::array<Source,4> sources_{};
    unsigned neutralMask_=0,owner_=4;
    std::uint64_t session_=0;
public:
    struct Choice {unsigned slot;bool neutralHandoff;};
    void clear() noexcept {
        if(!session_)return;
        session_=0;neutralMask_=0;owner_=4;sources_={};
    }
    Choice sample(std::uint64_t session,unsigned anchor,const std::array<Source,4>& sources,
                  const std::array<XINPUT_GAMEPAD,4>& pads,StickInterest interest) noexcept {
        if(session_!=session){clear();session_=session;}
        unsigned activeMask=0;
        for(unsigned slot=0;slot<sources.size();++slot){
            const auto bit=1u<<slot;
            if(sources_[slot]!=sources[slot]){
                neutralMask_&=~bit;
                sources_[slot]=sources[slot];
                if(owner_==slot)owner_=4;
            }
            if(!sources[slot].binding)continue;
            if(digital(pads[slot])||interest.activeMask(pads[slot]))activeMask|=bit;
            else neutralMask_|=bit;
        }
        if(owner_==4)owner_=anchor;
        const auto ready=activeMask&neutralMask_;
        if((activeMask&(1u<<owner_))||!ready)return {owner_,false};
        owner_=static_cast<unsigned>(std::countr_zero(ready));
        return {owner_,true};
    }
};

struct Event { enum Kind { Down, Up, Move, Wheel, OpenKeyboard, Pulse } kind; int action=0,x=0,y=0; bool positionOnly=false; };

// The serialized sampler owns identity; the consumer sees revocation even
// while its previous batch is already outside the mailbox lock.
class SourceFence {
    Source last_{};
    bool live_=false;
    std::atomic<std::uint64_t> serial_{1};
public:
    bool xboxExcluded(DWORD mask) const noexcept {
        return live_&&last_.kind==Xbox&&last_.slot<4&&!(mask&(1u<<last_.slot));
    }
    bool xboxBindingLost(unsigned slot,std::uint64_t binding) const noexcept {
        return live_&&last_.kind==Xbox&&last_.slot==slot&&last_.binding!=binding;
    }
    std::uint64_t publish(const Source& source,bool live) noexcept {
        if(live_==live&&last_==source)return serial_.load(std::memory_order_relaxed);
        last_=source;live_=live;
        return serial_.fetch_add(1,std::memory_order_release)+1;
    }
    bool current(std::uint64_t serial)const noexcept {
        return serial&&serial==serial_.load(std::memory_order_acquire);
    }
};

struct SampleCadence {
    static constexpr std::uint64_t analogIntervalUs=15000;
    static constexpr std::uint64_t repeatSampleIntervalMs=40;
    struct Admission {bool edge=false,queue=false,active=false;unsigned activeSticks=0;std::uint32_t buttons=0;};
    template<class MotionClock>
    Admission inspect(Frame& f,std::uint64_t session,StickInterest interest,MotionClock readMotion,
                      RepeatInterest repeats={}) const noexcept {
        const auto buttons=f.live?digital(f.pad):0;
        const auto sticks=f.live?interest.activeMask(f.pad):0;
        const bool edge=session!=session_||f.lease!=lease_||f.live!=live_||f.source!=source_||
            f.sourceSerial!=sourceSerial_||buttons!=buttons_||sticks!=sticks_;
        const bool repeatDue=!edge&&(buttons&repeats.buttons)&&f.tick>=frameTick_&&f.tick-frameTick_>=repeatSampleIntervalMs;
        // Repeat-only samples use the coarse clock for admission and read the motion clock only when queued.
        f.motionUs=f.live&&(edge||sticks||repeatDue)?readMotion():0;
        const auto time=f.motionTime();
        return {edge,edge||repeatDue||(sticks&&time>=motionTick_&&time-motionTick_>=analogIntervalUs),buttons!=0||sticks!=0,sticks,buttons};
    }
    void accepted(const Frame& f,std::uint64_t session,const Admission& admission) noexcept {
        session_=session;lease_=f.lease;frameTick_=f.tick;motionTick_=f.motionTime();source_=f.source;sourceSerial_=f.sourceSerial;live_=f.live;
        buttons_=admission.buttons;sticks_=admission.activeSticks;
    }
private:
    std::uint64_t session_=0,lease_=0,frameTick_=0,motionTick_=0,sourceSerial_=0;
    Source source_{};
    std::uint32_t buttons_=0;
    unsigned sticks_=0;
    bool live_=false;
};

// The sampler and policy worker share the mailbox lock. Preserve digital,
// source and neutral transitions; coalesce steady samples.
class Inbox {
public:
    struct Batch {std::array<Frame,16> frames{};size_t size=0;bool interrupted=false;};
    bool push(const Frame& f,bool transition){
        const bool wake=pending_.size==0;
        if(!transition&&replaceable_){pending_.frames[pending_.size-1]=f;return false;}
        if(pending_.size==pending_.frames.size()){
            pending_.size=0;pending_.interrupted=true;
        }
        pending_.frames[pending_.size++]=f;
        replaceable_=!transition;
        return wake;
    }
    Batch take(){
        auto batch=pending_;clear();
        // Older frames still deliver edges, but must not replay typematic downs.
        for(size_t i=1;i<batch.size;++i)batch.frames[i-1].repeatEligible=false;
        return batch;
    }
    void clear(){pending_.size=0;pending_.interrupted=false;replaceable_=false;}
private:
    Batch pending_;
    bool replaceable_=false;
};

// Retain ownership only of successfully submitted downs, including a partial pulse.
class Mapper {
    enum class Arm : std::uint8_t { Waiting, PointerOnly, Full };
    struct ArrowHold {std::uint64_t since=0;unsigned delay=0;};
    struct RepeatTiming {unsigned initial,interval;};
    static constexpr std::array<RepeatTiming,4> repeatTimings_{{{0,0},{450,150},{330,90},{250,55}}};
    std::bitset<ActionCount> held_,previous_;
    Source source_{};
    Arm arm_=Arm::Waiting;
    bool haveSource_=false,failed_=false,pointerProven_=false,awaitDigitalNeutral_=false;
    std::array<bool,2> awaitStickNeutral_{};
    std::uint64_t tick_=0,sourceSerial_=0;
    std::optional<std::uint64_t> handoffStartedAt_;
    std::array<double,3> remainder_{};
    std::array<ArrowHold,Right-Up+1> arrowHolds_{};
    int arrowRepeat_=0;
    bool alternate_=false;
    static bool pointerAction(int a){return a>=LeftClick&&a<=WheelDown;}
    static bool pointerButtons(const std::bitset<ActionCount>& actions) noexcept {
        return actions[LeftClick]||actions[RightClick]||actions[MiddleClick];
    }
    static bool momentary(int a){return a==Win||a==Keyboard||a==WheelUp||a==WheelDown;}
public:
    struct PointerContinuation {Source source;std::uint64_t serial;std::optional<std::uint64_t> handoffStartedAt;};
    std::optional<PointerContinuation> pointerContinuation() const noexcept {
        if(arm_!=Arm::Full||!pointerProven_||failed_||!haveSource_)return {};
        return PointerContinuation{source_,sourceSerial_,handoffStartedAt_};
    }
    // Only motion survives a qualified interruption. Held actions wait for
    // a fresh neutral observation before they can act again.
    void resumePointer(const PointerContinuation& continuation,std::uint64_t handoffStartedAt) noexcept {
        source_=continuation.source;sourceSerial_=continuation.serial;
        arm_=Arm::Full;haveSource_=awaitDigitalNeutral_=true;failed_=false;
        pointerProven_=true;handoffStartedAt_=handoffStartedAt;
        awaitStickNeutral_.fill(true);
    }
    bool hasHeldInputs() const noexcept {return held_.any();}
    bool pointerButtonHeld() const noexcept {return pointerButtons(held_);}
    template<class Send> bool reset(Send&& send){
        arm_=Arm::Waiting;haveSource_=pointerProven_=awaitDigitalNeutral_=false;
        awaitStickNeutral_={};previous_.reset();handoffStartedAt_.reset();tick_=0;remainder_={};
        arrowHolds_={};arrowRepeat_=0;alternate_=false;
        for(int a=1;a<ActionCount;++a)if(held_[a]&&send({Event::Up,a})!=0)held_.reset(a);
        return held_.none();
    }
    template<class Send> bool frame(const Frame& f,const Profile& p,bool pointerOnly,Send&& send,bool allowPointerArm=false){
        if(!f.live)return reset(send);
        if(!haveSource_||f.source!=source_||f.sourceSerial!=sourceSerial_||failed_){
            if(!reset(send))return false;
            source_=f.source;sourceSerial_=f.sourceSerial;haveSource_=true;failed_=false;
            if(f.neutralXboxHandoff&&f.source.kind==Xbox)arm_=Arm::Full;
        }
        const auto raw=digital(f.pad);
        if(!raw)awaitDigitalNeutral_=false;
        auto d=awaitDigitalNeutral_?0:raw;
        const auto time=f.motionTime();
        const bool pointerArm=arm_!=Arm::Full;
        if(pointerArm){
            if(!allowPointerArm){
                if(!d&&!stickInterest(p).activeMask(f.pad))arm_=Arm::Full;
                tick_=time;return true;
            }
            const auto interest=stickInterest(p);
            const auto active=interest.activeMask(f.pad);
            if(!d&&!active){arm_=Arm::Full;tick_=time;remainder_={};pointerProven_=false;return true;}
            // Only a fresh neutral of every pointer stick can open this path.
            // Other actions and focus continuation still require full neutral.
            if(!interest.pointing(active)){
                if(interest.modes>>2)arm_=Arm::PointerOnly;
                tick_=time;remainder_={};return true;
            }
            if(arm_==Arm::Waiting){tick_=time;return true;}
            d=0;
        }
        const auto dt=static_cast<double>(std::min<std::uint64_t>(tick_&&time>tick_?time-tick_:0,32000))*.001;tick_=time;
        std::bitset<ActionCount> desired;
        bool alternate=false;
        if(d){
            static constexpr auto buttonForBit=[] {
                std::array<unsigned,18> indexes{};
                for(unsigned k=0;k<ButtonCount;++k)indexes[std::countr_zero(buttonBit(k))]=k;
                return indexes;
            }();
            auto layer=d;
            while(layer){
                const auto k=buttonForBit[std::countr_zero(layer)];
                if(p.buttons[k]==Layer){alternate=true;break;}
                layer&=layer-1;
            }
            for(auto bits=d;bits;bits&=bits-1){
                const auto k=buttonForBit[std::countr_zero(bits)];
                const int a=alternate?p.alternate[k]:p.buttons[k];
                if(p.buttons[k]!=Layer&&a>None&&a<Layer&&(!pointerOnly||pointerAction(a)))desired.set(a);
            }
        }
        double dx=0,dy=0,wheel=0;
        bool pointing=false;
        const int stickDeadzone=32767*p.deadzone/100;
        const auto stickDeadzoneSquared=static_cast<std::int64_t>(stickDeadzone)*stickDeadzone;
        auto stick=[&](unsigned i,int mode,SHORT x,SHORT y){
            const auto xx=static_cast<std::int64_t>(x)*x;
            const auto yy=static_cast<std::int64_t>(y)*y;
            const auto radiusSquared=xx+yy;
            if(radiusSquared<=stickDeadzoneSquared){awaitStickNeutral_[i]=false;return;}
            if(mode==Disabled||(mode!=Pointer&&(pointerArm||awaitStickNeutral_[i])))return;
            if(mode==Arrows){
                // The pointer-only route still releases arrows without classifying them.
                if(pointerOnly)return;
                // For a normalized axis > 0.45, compare squared integer magnitudes.
                const auto thresholdSquared=81*radiusSquared;
                if(x>0&&400*xx>thresholdSquared)desired.set(Right);
                if(x<0&&400*xx>thresholdSquared)desired.set(Left);
                if(y>0&&400*yy>thresholdSquared)desired.set(Up);
                if(y<0&&400*yy>thresholdSquared)desired.set(Down);
                return;
            }
            const double radius=std::hypot(static_cast<double>(x),static_cast<double>(y));
            const double dz=p.deadzone*.01;
            const double strength=std::clamp((radius/32767.0-dz)/(1-dz),0.0,1.0);
            const double nx=x/radius,ny=y/radius;
            if(mode==Pointer){pointing=true;const double distance=dt*p.speed*.012*strength*strength;dx+=nx*distance;dy-=ny*distance;}
            else if(mode==Scroll)wheel+=ny*strength*dt*.010;
            else{if(nx>.45)desired.set(Right);if(nx<-.45)desired.set(Left);if(ny>.45)desired.set(Up);if(ny<-.45)desired.set(Down);}
        };
        stick(0,p.left,f.pad.sThumbLX,f.pad.sThumbLY);stick(1,p.right,f.pad.sThumbRX,f.pad.sThumbRY);
        // Movement runs between button-up and button-down dispatch. A click
        // frame must stay position-only even if Windows has not reported capture.
        const bool clickMotion=pointerButtons(held_|previous_|desired);
        auto emit=[&](const Event& e,int expected){const int n=send(e);if(n!=expected)failed_=true;return n;};
        static_assert(ActionCount<=32);
        for(auto up=(held_&~desired).to_ulong()&~1ul;up;up&=up-1){
            const int a=std::countr_zero(up);
            if(emit({Event::Up,a},1)==1)held_.reset(a);
        }
        if(failed_)return false;
        if(dx==0&&dy==0){remainder_[0]=0;remainder_[1]=0;}
        if(wheel==0)remainder_[2]=0;
        auto accumulate=[&](unsigned i,double amount){remainder_[i]+=amount;const int n=static_cast<int>(remainder_[i]);remainder_[i]-=n;return n;};
        const int mx=accumulate(0,dx),my=accumulate(1,dy),mw=accumulate(2,wheel);
        // A rejected step never reaches an unsafe target. Keep the proof of
        // earlier motion until this gesture ends so a checked shell handoff
        // can resume it without requiring the stick to return to center.
        if(!pointing){pointerProven_=false;handoffStartedAt_.reset();}
        if(mx||my){
            if(send({Event::Move,0,mx,my,clickMotion})==1){pointerProven_=true;handoffStartedAt_.reset();}
            else remainder_[0]=remainder_[1]=0;
        }
        // Wheel packets own no held input. A rejected wheel route must not
        // reset otherwise valid cursor motion or release an unrelated button.
        if(mw&&send({Event::Wheel,0,0,mw})!=1)remainder_[2]=0;
        const int repeat=p.arrowRepeat>0&&p.arrowRepeat<=3?p.arrowRepeat:0;
        const auto timing=repeatTimings_[repeat];
        const bool restartRepeat=alternate!=alternate_||repeat!=arrowRepeat_;
        for(auto down=desired.to_ulong()&~1ul;down&&!failed_;down&=down-1){
            const int a=std::countr_zero(down);
            if(a>=LeftClick&&a<=MiddleClick){
                // A denied click must not latch the stick or replay a down on
                // a different hit target while the physical button is held.
                if(!held_[a]&&!previous_[a]&&send({Event::Down,a})==1)held_.set(a);
            }else if(!momentary(a)){
                if(!held_[a]){
                    if(emit({Event::Down,a},1)==1){
                        held_.set(a);
                        if(repeat&&arrowAction(a))arrowHolds_[a-Up]={f.tick,timing.initial};
                    }
                }else if(repeat&&arrowAction(a)){
                    auto& hold=arrowHolds_[a-Up];
                    if(restartRepeat)hold={f.tick,timing.initial};
                    else if(f.repeatEligible&&f.tick>=hold.since&&f.tick-hold.since>=hold.delay){
                        // Keep the original down owned; schedule from this sample, not a missed deadline.
                        if(emit({Event::Down,a},1)==1)hold={f.tick,timing.interval};
                    }
                }
            }else if(!previous_[a]){
                if(a==Win){if(emit({Event::Pulse,a},2)==1)held_.set(a);}
                else if(a==Keyboard)emit({Event::OpenKeyboard,a},1);
                else send({Event::Wheel,a,0,a==WheelUp?1:-1});
            }
        }
        previous_=desired;
        alternate_=alternate;arrowRepeat_=repeat;
        return !failed_;
    }
};
}
