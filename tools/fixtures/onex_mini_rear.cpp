#include "../../capabilities/OneXRearRoute.h"
#include "../../native/onex_x2_protocol.h"
#include <cassert>
#include <thread>

int main() {
    using namespace ymcc::onex_x2;
    using namespace ymcc::capabilities::oem::onex;
    using R = MiniRearRoute;
    for (auto model : {Model::X2, Model::X2MiniPro, Model::OneXPlayer3}) {
        const bool mini = model == Model::X2MiniPro;
        const bool op3 = model == Model::OneXPlayer3;
        const Button expected[] = {Button::Turbo, mini ? Button::Keyboard : Button::Home,
            Button::L4, Button::R4, model == Model::X2 ? Button::Keyboard : Button::Home,
            op3 ? Button::GKey : Button::None};
        for (unsigned i = 0; i < 6; ++i) for (unsigned down : {0u, 1u}) {
            std::uint8_t bytes[64]{};
            bytes[0] = 0xb2;
            bytes[1] = bytes[62] = 0x3f;
            bytes[6] = static_cast<std::uint8_t>(0x20 + i);
            bytes[12] = static_cast<std::uint8_t>(down);
            const auto frame = decodeLogicalFrame(model, bytes, sizeof bytes);
            assert(frame && frame->button == expected[i] && frame->pressed == (down != 0));
            assert(clickOnly(model, frame->button) == (i == 0 || (!op3 && (i == 1 || i == 4))));
            bytes[62] = 0;
            assert(!decodeLogicalFrame(model, bytes, sizeof bytes));
        }
    }
    for (unsigned vendor = 0; vendor <= 3; ++vendor) {
        MiniRearPair routes;
        assert(routes.left.accept(vendor & 1 ? R::Vendor : R::Keyboard, true));
        assert(routes.right.accept(vendor & 2 ? R::Vendor : R::Keyboard, true));
        for (unsigned held = 0; held <= 3; ++held)
            assert(routes.vendorMask(held) == (vendor & held));
    }
    static_assert(mapButton(Model::X2MiniPro, 0x22) == Button::L4);
    static_assert(mapButton(Model::X2MiniPro, 0x23) == Button::R4);
    static_assert(mapButton(Model::X2MiniPro, 0x24) == Button::Home);
    MiniRearSelector pair;
    MiniRearEvidence evidence;
    assert(evidence.load() == 0);
    evidence.keyboard(1);
    evidence.vendor(2);
    evidence.deck(false, 3, 0, 0, true);
    assert(evidence.load() == 0x011042u);
    evidence.deck(true, 3, 1, 1, false);
    assert(evidence.load() == 0x213842u);
    evidence.deck(true, 2, 2, 2, true);
    assert(evidence.load() == 0x257c42u);
    for (unsigned bits = 0; bits < 4; ++bits) {
        evidence.keyboard(bits);
        evidence.vendor(bits);
        evidence.deck(true, bits, bits, bits, true);
        evidence.deck(true, bits, bits, bits, false);
    }
    assert(evidence.load() == 0xffffffu);
    assert(!pair.accept(R::Vendor, false));
    assert(pair.accept(R::Keyboard, true));
    assert(!pair.accept(R::Vendor, true));
    pair.revoke(true);
    assert(pair.accept(R::Keyboard, false));
    pair.revoke(false);
    assert(pair.accept(R::Vendor, true));
    assert(!pair.accept(R::Keyboard, true));
    assert(pair.accept(R::Vendor, false));
    for (int i = 0; i < 1000; ++i) {
        pair.revoke(false);
        bool keyboard = false;
        std::thread hook([&] { keyboard = pair.accept(R::Keyboard, true); });
        const bool vendor = pair.accept(R::Vendor, true);
        hook.join();
        assert(keyboard != vendor);
        assert(pair.accept(R::Keyboard, false) == keyboard);
        assert(pair.accept(R::Vendor, false) == vendor);
    }
}
