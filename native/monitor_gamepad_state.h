#pragma once
#include <windows.h>
#include <xinput.h>
#include <array>
#include <cstdint>

namespace ymcc::monitorgamepad {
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
}
