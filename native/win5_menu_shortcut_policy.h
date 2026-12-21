#pragma once

#include <cstdint>
#include <string_view>

namespace ymcc::win5Menu {

// Bits 0-17 remain controller buttons/triggers, 20-63 remain existing OEM IDs.
inline constexpr std::uint64_t shortcutBit = 1ull << 19;
inline constexpr const char* keyId = "gpd-menu";
inline constexpr const char* label = "GPD Menu";
inline constexpr const char* rogKey = "rog-xbox-guide";
inline constexpr const char* oneXKey = "onex-xbox-guide";
inline constexpr bool guideCode(std::string_view code) noexcept {
    return code == keyId || code == rogKey || code == oneXKey;
}
enum class Route { None, Gpd, XboxAlly, OneX2 };
constexpr const char* codeFor(Route route) noexcept {
    switch (route) {
    case Route::Gpd: return keyId;
    case Route::OneX2: return oneXKey;
    case Route::XboxAlly: return rogKey;
    default: return "";
    }
}
struct UsbId {
    unsigned vid{}, pid{};
    constexpr bool matches(unsigned vendor, unsigned product) const noexcept {
        return vid && pid && vid == vendor && pid == product;
    }
};
// Root comes from the selected physical slot's interface, normalized uppercase.
// Membership here still requires the independent internal-port proof.
inline constexpr UsbId usbId(Route route, std::string_view root) noexcept {
    if (route == Route::XboxAlly) {
        if (root.starts_with("USB\\VID_0B05&PID_1B4C\\")) return {0x0b05,0x1b4c};
        if (root.starts_with("USB\\VID_0B05&PID_1ABE\\")) return {0x0b05,0x1abe};
    }
    if ((route == Route::Gpd || route == Route::OneX2) && root.starts_with("USB\\VID_045E&PID_028E\\"))
        return {0x045e,0x028e};
    return {};
}

enum class Legacy { None, Win3, Win4, Mini, Max2Intel, Max2 };
inline constexpr Legacy legacySeries(std::string_view model) noexcept {
    if (!model.starts_with("HandheldCompanion.Devices.")) return Legacy::None;
    model.remove_prefix(std::string_view("HandheldCompanion.Devices.").size());
    if (model == "GPDWin3") return Legacy::Win3;
    if (model == "GPDWin4" || model == "GPDWin4_2023" || model == "GPDWin4_2023_7640U" ||
        model == "GPDWin4_2024" || model == "GPDWin4_2024_8640U" || model == "GPDWin4_2024_HX370") return Legacy::Win4;
    if (model == "GPDWinMini" || model == "GPDWinMini_7640U" ||
        model == "GPDWinMini_8840U" || model == "GPDWinMini_HX370") return Legacy::Mini;
    if (model == "GPDWinMax2Intel") return Legacy::Max2Intel;
    if (model == "GPDWinMax2" || model == "GPDWinMax2_2022_6800U" || model == "GPDWinMax2_2023_7640U" ||
        model == "GPDWinMax2_2023_7840U" || model == "GPDWinMax2_2024_8640U" ||
        model == "GPDWinMax2_2024_8840U" || model == "GPDWinMax2_2024_HX370") return Legacy::Max2;
    return Legacy::None;
}
inline constexpr bool legacyModel(std::string_view model) noexcept { return legacySeries(model) != Legacy::None; }

// Only recognized GPD chassis with an internal Guide route. Do not give a
// generic USB pad, a lookalike board or a mouse chord a dedicated Menu.
inline constexpr bool menuBoard(std::string_view manufacturer, std::string_view board,
                                std::string_view model) noexcept {
    if (manufacturer != "GPD") return false;
    if (model == "YeManCC.SourceDevices.GPDWinMax3") return board == "G1638-01";
    if (model == "HandheldCompanion.Devices.GPDWin5") return board == "G1618-05";
    switch (legacySeries(model)) {
    case Legacy::Win4: return board == "G1618-04";
    case Legacy::Win3: return board == "G1618-03";
    case Legacy::Mini: return board == "G1617-01" || board == "G1617-02" || board == "G1617-02-L";
    case Legacy::Max2Intel: return board == "G1619-03";
    case Legacy::Max2: return board == "G1619-04" || board == "G1619-05";
    default: return false;
    }
}

struct Source {
    std::uint64_t power = 0, topology = 0, identity = 0, intent = 0, episode = 0;
    unsigned slot = 4;
    std::uint64_t suspendSerial = 0, notificationSequence = 0;

    bool matchesPower(std::uint64_t generation, std::uint64_t suspend, std::uint64_t notification) const noexcept {
        return power == generation && suspendSerial == suspend && notificationSequence == notification;
    }
    bool operator==(const Source&) const = default;
    bool valid() const noexcept { return power && topology && identity && episode && slot < 4; }
};

struct Session {
    Source source;
    std::uint64_t ruleEpoch = 0;
    std::uintptr_t foreground = 0;
    bool recording = false, fse = false;
    bool operator==(const Session&) const = default;
};

enum class Reading { Unavailable, Up, Down };

// Common HID replaces the basic controls of the same admitted pad. The
// ordinal Guide still comes from the selected XInput slot. Require the
// matching receipt before treating the mixed frame as a single device.
inline constexpr bool rogGuideReadEligible(std::string_view source, bool commonHid,
        std::uint64_t sequence, bool physicalReader, unsigned primary, unsigned selected) noexcept {
    if (primary >= 4 || primary != selected || (commonHid && physicalReader)) return false;
    if (commonHid) return source == "xinput-hid" && sequence != 0;
    if (physicalReader) return source == "rog-medium-xinput";
    return source == "xinput" || source == "xinput-any-connected";
}

// A bound built-in Guide remains visible to the recorder and gesture recognizer.
// Suppress only its physical copy in the virtual output. A deliberate frontend
// pulse is applied separately after frame composition.
inline bool ownsRogGuide(Route route, bool bound, const Source& verified, const Source& read) noexcept {
    return route == Route::XboxAlly && bound && verified.valid() && read == verified;
}
inline constexpr std::uint16_t physicalButtons(std::uint16_t buttons, bool guide, bool neutral,
                                                bool owned) noexcept {
    constexpr std::uint16_t bit = 0x0400;
    if (owned) return static_cast<std::uint16_t>(buttons & ~bit);
    return static_cast<std::uint16_t>(buttons | (guide && !neutral ? bit : 0));
}

// A callback may arrive between UI samples. Never turn a missing UP, a
// detached device, or an old foreground's release into a new click.
struct GuideEdges {
    Session session{};
    std::uint64_t down = 0, up = 0, last = 0;
    bool invalid = false;

    void edge(const Session& current, bool pressed, std::uint64_t tick) noexcept {
        if (current != session) *this = {current};
        if (!tick || tick < last) { invalid = true; return; }
        last = tick;
        if (pressed) {
            if (down && !up) return;
            down = tick;
            up = 0;
        } else if (down && !up) up = tick;
    }
};

class ShortPress {
    Session session_{};
    std::uint64_t downAt_ = 0, lastAt_ = 0;
    bool neutral_ = false;
public:
    static constexpr std::uint64_t maximumHoldMs = 500;
    static constexpr std::uint64_t maximumSampleGapMs = 125;

    void reset() noexcept { *this = {}; }

    bool observe(const Session& session, Reading reading, std::uint64_t now) noexcept {
        if (!session.source.valid() || !session.ruleEpoch || !session.foreground ||
            !now || reading == Reading::Unavailable) {
            reset();
            return false;
        }
        if (session != session_ || now < lastAt_ || now - lastAt_ > maximumSampleGapMs) {
            reset();
            session_ = session;
        }
        lastAt_ = now;
        if (reading == Reading::Down) {
            if (neutral_ && !downAt_) downAt_ = now;
            neutral_ = false;
            return false;
        }
        const bool complete = downAt_ && now > downAt_ && now - downAt_ <= maximumHoldMs;
        downAt_ = 0;
        neutral_ = true;
        return complete;
    }
};

// Both APIs observe the same physical switch. Merge levels before detecting
// edges, not two independently dispatched gestures.
class MenuGesture {
    ShortPress press_;
    Session session_{};
    std::uint64_t last_ = 0, releasedThrough_ = 0;
    bool callbackHeld_ = false;
    std::uint64_t callbackOnlySince_ = 0;
public:
    void reset() noexcept { *this = {}; }
    bool observe(const Session& session, Reading ordinal, GuideEdges edges, std::uint64_t now) noexcept {
        if (session != session_ || now < last_ || now - last_ > ShortPress::maximumSampleGapMs) {
            reset();
            session_ = session;
        }
        const auto previous = last_;
        last_ = now;
        if (!session.fse) return press_.observe(session, ordinal, now);
        if (edges.session != session) edges = {};
        if (ordinal == Reading::Unavailable) {
            // Canonical slot and device proof remain valid. Losing the optional
            // ordinal alone is never UP. Require a whole, current callback tap.
            press_.reset();
            callbackHeld_ = false;
            if (!callbackOnlySince_ || edges.invalid || edges.last > now) {
                callbackOnlySince_ = now;
                return false;
            }
            if (!session.source.valid() || !session.ruleEpoch || !session.foreground ||
                !edges.down || edges.down < callbackOnlySince_ || edges.down <= releasedThrough_ ||
                edges.up <= edges.down || edges.up > now || edges.up - edges.down > ShortPress::maximumHoldMs ||
                now - edges.up > ShortPress::maximumSampleGapMs) return false;
            releasedThrough_ = now;
            return true;
        }
        if (callbackOnlySince_) {
            callbackOnlySince_ = 0;
            releasedThrough_ = now;
            edges = {};
        }
        if (edges.invalid || edges.last > now || (callbackHeld_ && !edges.down)) {
            reset();
            return false;
        }
        // Compare the actual event time, not its delivery time. In particular
        // a late DOWN by itself must not arm a second release.
        if (edges.down && edges.down <= releasedThrough_) edges = {};
        const bool callbackDown = edges.down && !edges.up;
        const bool tooLong = edges.down && now >= edges.down &&
            (edges.up ? edges.up : now) - edges.down > ShortPress::maximumHoldMs;
        if (tooLong) press_.reset();
        // Both edges since the last neutral sample. Do not replay a late
        // callback pair if the sampled path already consumed the same press.
        if (!tooLong && !callbackHeld_ && previous && edges.down >= previous && edges.up &&
            edges.up > edges.down) {
            press_.observe(session, Reading::Down, edges.down);
        }
        callbackHeld_ = callbackDown;
        const bool fired = press_.observe(session, callbackDown ? Reading::Down : ordinal, now);
        if (fired) releasedThrough_ = now;
        return fired;
    }
};

inline bool qualifies(bool exactBoard, bool exactPhysicalPath, bool current,
                      bool admitted, bool virtualEndpoint, bool identityUnknown,
                      int usbPortKind) noexcept {
    return exactBoard && exactPhysicalPath && current && admitted && !virtualEndpoint &&
        !identityUnknown && usbPortKind == 0;
}

} // namespace ymcc::win5Menu
