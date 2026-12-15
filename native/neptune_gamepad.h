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
// The only output here is classic rumble, including the zero pair for stop.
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
