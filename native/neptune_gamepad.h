#pragma once
#include "neptune_input_protocol.h"
#include <array>
#include <cstdint>

namespace ymcc::neptune_input {

// Win32 HID unnumbered input carries one zero report ID ahead of Valve's
// 64-byte input. Never retry a malformed frame at alternate offsets.
inline Result decodeWindowsInput(const std::uint8_t* bytes, std::size_t available,
                                 std::size_t received) noexcept {
    if (!bytes || received != 65 || received > available || bytes[0] != 0)
        return {Error::InvalidActualBytes, {}};
    return decode(bytes + 1, available - 1, received - 1, BufferKind::LogicalNCInput);
}

// Evidence only, carried with the exact decoded tail. Never used for
// admission, motion processing, pad state or feedback.
enum class ZeroTailBatch : std::uint8_t { Unknown, Single, EarlierZero, EarlierMotion, EarlierInvalid, EarlierMotionInvalid };
inline const char* zeroTailBatchLabel(ZeroTailBatch batch) noexcept {
    switch (batch) {
    case ZeroTailBatch::Single: return "single";
    case ZeroTailBatch::EarlierZero: return "earlier-zero";
    case ZeroTailBatch::EarlierMotion: return "earlier-motion";
    case ZeroTailBatch::EarlierInvalid: return "earlier-invalid";
    case ZeroTailBatch::EarlierMotionInvalid: return "earlier-motion-invalid";
    default: return nullptr;
    }
}

// HC NeptuneController.UpdateInputs: body axes in degrees/s and g.
struct Motion {
    std::array<float,3> gyro, accel;
    std::uint32_t sequence;
    bool observed;
    ZeroTailBatch zeroTailBatch=ZeroTailBatch::Unknown;
};
inline Motion motion(const Input& in) noexcept {
    const auto g=in.rawGyro();
    const auto a=in.rawAccel();
    const auto dps=[](int v){return float(v)/32767.f*2000.f;};
    const auto gravity=[](int v){return float(v)/32767.f*2.f;};
    return {{dps(g.pitch),dps(g.roll),dps(-g.yaw)},
            {gravity(a.x),gravity(a.z),gravity(-a.y)},in.seq,
            bool(a.x || a.y || a.z || g.pitch || g.roll || g.yaw)};
}

// Keep the native pad surface independent of the XInput projection.
struct Pads { Pad left{}, right{}; };
inline Pads trackpads(const Input& in) noexcept {
    auto contact=[](Pad pad) {
        if (!pad.touch) return Pad{};
        if (pad.pressure < 0) pad.pressure=0;
        return pad;
    };
    return {contact(in.leftPad()),contact(in.rightPad())};
}
template<class Snapshot>
inline void mergePads(Snapshot& out,const Pads& pads) noexcept {
    const auto merge=[&](auto& dst,const Pad& src) {
        if (!src.touch || dst.down) return;
        dst={true,src.press,src.x,src.y,static_cast<unsigned short>(src.pressure)};
        out.present=true;
    };
    merge(out.left,pads.left);
    merge(out.right,pads.right);
}

enum class PadCue : std::uint8_t { None, Contact, Press, Release };
inline PadCue padEdge(const Pad& prev,const Pad& now) noexcept {
    if (now.press && !prev.press) return PadCue::Press;
    if (prev.press && !now.press) return PadCue::Release;
    if (now.touch && !prev.touch) return PadCue::Contact;
    return PadCue::None;
}
// Neptune SetHaptic2 has a report-ID prefix and two aligned 32-bit ticks.
// The controller swaps SteamController.GetMotorForButton's motor index.
inline std::array<std::uint8_t,65> padHaptic(bool right,PadCue cue,std::uint32_t tick) noexcept {
    std::array<std::uint8_t,65> bytes{};
    if (cue==PadCue::None) return bytes;
    bytes[1]=0xEA; bytes[2]=13; bytes[3]=right?1:0;
    bytes[4]=cue==PadCue::Contact?1:2;
    bytes[6]=static_cast<std::uint8_t>(cue==PadCue::Contact?-7:cue==PadCue::Press?-1:-4);
    bytes[7]=4;
    for (unsigned i=0;i<4;++i) bytes[9+i]=bytes[13+i]=static_cast<std::uint8_t>(tick>>(8*i));
    return bytes;
}

// HC Controllers/Steam/NeptuneController.cs. Keep Deck rear bits outside XInput.
// Neither capacitive contact nor force/click is a stick, trigger or motor command.
struct Gamepad {
    std::uint16_t buttons{};
    std::uint8_t lt{}, rt{};
    std::int16_t lx{}, ly{}, rx{}, ry{};
    bool guide{};
    bool quickAccess{};
    std::uint8_t rear{};
};
inline Gamepad standardGamepad(const Input& in) noexcept {
    using B = Button;
    static constexpr B buttons[] = {
        B::BtnDpadUp, B::BtnDpadDown, B::BtnDpadLeft, B::BtnDpadRight,
        B::BtnOptions, B::BtnMenu, B::BtnLStickPress, B::BtnRStickPress,
        B::BtnL1, B::BtnR1, B{}, B{}, B::BtnA, B::BtnB, B::BtnX, B::BtnY
    };
    Gamepad pad;
    for (unsigned i = 0; i < 16; ++i)
        if (in.button(buttons[i])) pad.buttons |= static_cast<std::uint16_t>(1u << i);
    const auto trigger = [](int raw) { return static_cast<std::uint8_t>(raw > 0 ? raw * 255 / 32767 : 0); };
    pad.lt = trigger(in.leftTrigger());
    pad.rt = trigger(in.rightTrigger());
    pad.lx = in.leftStick().x;
    pad.ly = in.leftStick().y;
    pad.rx = in.rightStick().x;
    pad.ry = in.rightStick().y;
    pad.guide = in.button(B::BtnSteam);
    pad.quickAccess = in.button(B::BtnQuickAccess);
    pad.rear = (in.button(B::BtnL5) ? 1 : 0) | (in.button(B::BtnR5) ? 2 : 0) |
               (in.button(B::BtnL4) ? 4 : 0) | (in.button(B::BtnR4) ? 8 : 0);
    return pad;
}

// Linux v6.15 drivers/hid/hid-steam.c: steam_haptic_rumble_cb, and SDL
// release-3.2.0 SDL_hidapi_steamdeck.c. Report ID 0, type 0, system intensity.
// Classic game rumble uses a separate zero pair for stop.
constexpr std::array<std::uint8_t, 65> classicRumble(std::uint8_t strong, std::uint8_t weak) noexcept {
    std::array<std::uint8_t, 65> data{};
    data[1] = 0xEB;
    data[2] = 9;
    data[6] = data[7] = strong; // byte * 257, little endian
    data[8] = data[9] = weak;
    data[10] = 2;
    return data;
}
} // namespace ymcc::neptune_input
