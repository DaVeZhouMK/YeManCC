#pragma once
#include <windows.h>
#include <xinput.h>
#include <array>
#include <cstdint>

namespace ymcc::monitorgamepad {
using PowerScope=std::array<std::uint64_t,3>;
// Same canonical order as gamepad.state and the controller diagrams. Rear/OEM keys
// are kept in the existing native mask; the status overlay never remaps input.
enum Button { A, B, X, Y, LB, RB, LT, RT, Back, Start, LS, RS, Up, Down, Left, Right, Count };
inline std::uint16_t buttons(const XINPUT_GAMEPAD& pad) noexcept {
    constexpr std::array<WORD,Count> bits{XINPUT_GAMEPAD_A,XINPUT_GAMEPAD_B,XINPUT_GAMEPAD_X,XINPUT_GAMEPAD_Y,
        XINPUT_GAMEPAD_LEFT_SHOULDER,XINPUT_GAMEPAD_RIGHT_SHOULDER,0,0,XINPUT_GAMEPAD_BACK,XINPUT_GAMEPAD_START,
        XINPUT_GAMEPAD_LEFT_THUMB,XINPUT_GAMEPAD_RIGHT_THUMB,XINPUT_GAMEPAD_DPAD_UP,XINPUT_GAMEPAD_DPAD_DOWN,
        XINPUT_GAMEPAD_DPAD_LEFT,XINPUT_GAMEPAD_DPAD_RIGHT};
    std::uint16_t pressed=0;
    for (unsigned i=0;i<bits.size();++i) if (pad.wButtons&bits[i]) pressed|=std::uint16_t(1u<<i);
    if (pad.bLeftTrigger>=XINPUT_GAMEPAD_TRIGGER_THRESHOLD) pressed|=1u<<LT;
    if (pad.bRightTrigger>=XINPUT_GAMEPAD_TRIGGER_THRESHOLD) pressed|=1u<<RT;
    return pressed;
}
inline int stickPixel(int value) noexcept {return (value*9+(value<0?-16383:16383))/32767;}
struct Frame {
    bool connected=false,guide=false;
    std::uint16_t pressed=0;
    std::array<int,4> sticks{};
    std::uint64_t oem=0;
    bool operator==(const Frame& f) const noexcept {
        return connected==f.connected&&guide==f.guide&&pressed==f.pressed&&sticks==f.sticks&&oem==f.oem;
    }
};
inline Frame project(bool connected,const XINPUT_GAMEPAD& pad,bool guide,std::uint64_t oem) noexcept {
    if(!connected)return {};
    return {true,guide,buttons(pad),{stickPixel(pad.sThumbLX),-stickPixel(pad.sThumbLY),stickPixel(pad.sThumbRX),-stickPixel(pad.sThumbRY)},oem};
}

// The display can follow either controller while UI navigation and virtual
// output continue to use their existing canonical source. Keep one entire
// pad and its own Guide bit so simultaneous inputs cannot form a hybrid pad.
template<class Canonicalize, class Active>
inline Frame projectDisplayInput(bool connected, const XINPUT_GAMEPAD& primary, bool primaryGuide,
    std::uint64_t oem, DWORD admitted, DWORD primarySlot, bool externalPriority,
    const std::array<XINPUT_GAMEPAD,4>& pads, const std::array<bool,4>& guides,
    Canonicalize canonicalize, Active active) noexcept {
    if (connected && !externalPriority && primarySlot < pads.size() &&
        (admitted & (admitted - 1u)) && !primaryGuide && !active(primary)) {
        const DWORD alternate = admitted & ~(1u << primarySlot);
        for (DWORD slot=0; slot<pads.size(); ++slot) {
            if (!(alternate & (1u << slot))) continue;
            const auto pad=canonicalize(pads[slot]);
            if (guides[slot] || active(pad)) return project(true,pad,guides[slot],oem);
        }
    }
    return project(connected,primary,primaryGuide,oem);
}

struct InputEpoch {
    unsigned topology=0,identity=0;
    bool operator==(const InputEpoch&) const noexcept=default;
};

struct PadMark {
    std::uint8_t x=0,y=0;
    bool down=false,click=false;
    bool operator==(const PadMark&) const noexcept=default;
};
inline PadMark padMark(bool down,bool click,short x,short y) noexcept {
    if(!down)return {0,0,false,click};
    return {std::uint8_t((int(x)+32768)>>10),std::uint8_t((32767-int(y))>>10),true,click};
}
struct Accessories {
    std::array<PadMark,2> pads{};
    std::uint8_t keys=0; // Steam/PS, then Quick Access/Mute.
    bool operator==(const Accessories&) const noexcept=default;
};

struct AccessorySource {
    PowerScope scope{};
    std::uint64_t demand=0,intent=0,host=0;
    bool operator==(const AccessorySource&) const noexcept=default;
};

// Serialized by the caller. Retain short click edges, not old positions.
struct AccessorySample {
    AccessorySource source{};
    Accessories latest{};
    std::uint64_t until=0,edgeUntil=0;
    std::uint8_t clicks=0,keys=0;
    void update(AccessorySource next,Accessories value,std::uint64_t now) noexcept {
        if(!next.scope[0]){*this={};return;}
        if(next!=source||now>=until){*this={};source=next;}
        if(now>=edgeUntil){clicks=keys=0;}
        std::uint8_t pressed=0;
        for(unsigned i=0;i<latest.pads.size();++i)
            if(value.pads[i].click&&!latest.pads[i].click)pressed|=std::uint8_t(1u<<i);
        const auto keyDown=std::uint8_t(value.keys&~latest.keys);
        if(pressed||keyDown){clicks|=pressed;keys|=keyDown;edgeUntil=now+100;}
        latest=value;until=now+240;
    }
    Accessories take(AccessorySource expected,std::uint64_t now) noexcept {
        if(expected!=source||now>=until){*this={};return {};}
        auto value=latest;
        if(now<edgeUntil){
            for(unsigned i=0;i<value.pads.size();++i)if(clicks&(1u<<i))value.pads[i].click=true;
            value.keys|=keys;
        }
        clicks=keys=0;
        return value;
    }
};
}
