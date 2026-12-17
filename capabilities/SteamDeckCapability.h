#pragma once
#include <string_view>

namespace ymcc::capabilities::deck {
enum class Model { Unknown, Lcd, Oled, Conflict };

// Normalized SMBIOS strings. The controller VID/PID is shared by virtual devices.
constexpr Model variant(std::string_view product) noexcept {
    return product == "JUPITER" ? Model::Lcd :
           product == "GALILEO" ? Model::Oled : Model::Unknown;
}
constexpr Model identify(std::string_view manufacturer, std::string_view board,
                         std::string_view system) noexcept {
    if (manufacturer != "VALVE" || board == "FREMONT") return Model::Unknown;
    const auto b = variant(board), s = variant(system);
    if (b != Model::Unknown && s != Model::Unknown && b != s) return Model::Conflict;
    return b == Model::Unknown ? s : b;
}
constexpr bool supported(Model m) noexcept { return m == Model::Lcd || m == Model::Oled; }
// Physical Neptune only. This never authorizes a virtual target as input.
constexpr bool nativeSixAxis(Model m) noexcept { return supported(m); }
inline constexpr char motionProvider[] = "neptune-hid";
// Bit order of the session evidence mask, independent of XInput button indices.
inline constexpr const char* nativeButtonNames[] = {"Steam","QAM","L5","R5","L4","R4"};
constexpr const char* label(Model m) noexcept {
    return m == Model::Lcd ? "Steam Deck LCD" : m == Model::Oled ? "Steam Deck OLED" : "";
}

// Windows Deck uses 4..16 W by request. This is a scheduling domain, not a
// detected firmware maximum or a substitute for the helper's CPU dispatch.
inline constexpr int minimumWatts = 4, maximumWatts = 16;
} // namespace ymcc::capabilities::deck
