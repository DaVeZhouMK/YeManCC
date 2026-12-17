#pragma once
#include <atomic>
#include <cstdint>

namespace ymcc::capabilities::oem::onex {
// HC f2e58468 OneXPlayerX2MiniPro.cs: M1/M2 are both OEMChords
// and MapVendorButton entries. Select one producer per side and binding.
enum class MiniRearRoute : unsigned { Unknown, Keyboard, Vendor };
// 0.0.47 field trace: WM_INPUT, zero device handle, VK_F15/F16, scans 102/103.
// Not proof of sender identity. The caller also requires the exact Mini Pro profile.
constexpr unsigned miniRawSide(bool hasDevice, unsigned vk, unsigned scan,
                               unsigned message, unsigned flags, unsigned extra) noexcept {
    if (hasDevice || extra || !((message == 0x100 && flags == 0) ||
                                (message == 0x101 && flags == 1))) return 0;
    return vk == 0x7e && scan == 102 ? 1u : vk == 0x7f && scan == 103 ? 2u : 0u;
}
// Process-lifetime witnesses, not counts or proof that Steam consumed a frame.
// Each nibble records observed states 0, left, right, both respectively.
class MiniRearEvidence {
    std::atomic<std::uint32_t> seen{0};
    static constexpr unsigned mark(unsigned state) noexcept { return 1u << (state & 3u); }
    void note(unsigned bits) noexcept {
        if ((seen.load(std::memory_order_relaxed) & bits) != bits)
            seen.fetch_or(bits, std::memory_order_relaxed);
    }
public:
    unsigned snapshot() const noexcept { return seen.load(std::memory_order_relaxed); }
    unsigned load() const noexcept { return snapshot() & 0xffffffu; }
    void keyboard(unsigned state) noexcept { note(mark(state)); }
    void vendor(unsigned state) noexcept { note(mark(state) << 4); }
    void deck(bool sampled, unsigned mapped, unsigned frame, unsigned effective, bool accepted) noexcept {
        // Upper byte relates stages of this submission only. Each pair is
        // a slot mask. Never infer an originating physical key from a slot.
        const unsigned selected = sampled ? (mapped & 3u) : 0u;
        const unsigned emitted = selected & frame & effective;
        note((sampled ? mark(mapped) << 8 : 0u) | (mark(frame) << 12) |
             (mark(effective) << (accepted ? 16 : 20)) |
             ((selected & ~frame) << 24) | ((selected & frame & ~effective) << 26) |
             (emitted << (accepted ? 28 : 30)));
    }
};
class MiniRearSelector {
    std::atomic<MiniRearRoute> selected{MiniRearRoute::Unknown};
public:
    MiniRearRoute load() const noexcept { return selected.load(); }
    bool accept(MiniRearRoute route, bool down) noexcept {
        if (route == MiniRearRoute::Unknown) return false;
        auto current = MiniRearRoute::Unknown;
        if (down && selected.compare_exchange_strong(current, route)) return true;
        return (down ? current : load()) == route;
    }
    void revoke(bool keyboardHeld) noexcept {
        if (!keyboardHeld) selected.store(MiniRearRoute::Unknown);
    }
};
struct MiniRearPair {
    MiniRearSelector left, right;
    unsigned vendorMask(unsigned bits) const noexcept {
        return bits & ((left.load() == MiniRearRoute::Vendor ? 1u : 0u) |
                       (right.load() == MiniRearRoute::Vendor ? 2u : 0u));
    }
};
}
