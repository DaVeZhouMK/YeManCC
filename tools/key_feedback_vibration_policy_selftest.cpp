#include "../native/key_feedback_wire.h"
#include <cassert>
#include <cstdio>

int main() {
    using ymcc::keyfeedback::SettingsOrder;
    using ymcc::keyfeedback::VibrationPolicy;
    using nlohmann::json;
    const auto enable = [](int tier) { return json{{"vibration",true},{"intensity",tier}}; };

    VibrationPolicy base;
    assert(base.strength() == 0);
    base.settings(enable(1));
    assert(base.strength() == 70);
    base.settings({{"vibration",true},{"intensity",1},{"baseVibration",43}});
    assert(base.strength() == 43);
    base.settings(enable(0));
    assert(base.strength() == 30);
    base.settings(enable(2));
    assert(base.strength() == 56);
    base.committedBase(0);
    assert(base.strength() == 0);
    base.settings({{"vibration",true},{"intensity",2},{"baseVibration",77}});
    assert(base.strength() == 0);
    base.committedBase(90);
    assert(base.strength() == 100);
    base.retireDocument();
    assert(base.strength() == 0);
    base.settings({{"vibration",true},{"intensity",1},{"baseVibration",75}});
    assert(base.strength() == 90);
    base.settings(enable(3));
    assert(base.strength() == 0);

    VibrationPolicy fresh;
    fresh.settings({{"vibration",true},{"intensity",1},{"baseVibration",false}});
    assert(fresh.strength() == 70);
    fresh.settings({{"vibration",true},{"intensity",1},{"baseVibration",-1}});
    assert(fresh.strength() == 70);
    fresh.settings({{"vibration",true},{"intensity",1},{"baseVibration",0}});
    assert(fresh.strength() == 0);
    std::puts("KEY_FEEDBACK_VIBRATION_POLICY_PASS (14 checks; no hardware)");

    const auto policy = [](std::uint64_t revision, bool sound, int volume) {
        return json{{"revision",revision},{"sound",sound},{"volume",volume},
                    {"vibration",true},{"intensity",2},{"baseVibration",43}};
    };
    const auto startup = policy(0, false, 100), recovered = policy(1, true, 40), off = policy(2, false, 40);
    SettingsOrder order;
    json applied;
    int count = 0;
    const auto apply = [&](const json& value) { applied = value; ++count; };
    order.offer(recovered, false, 130, apply);
    assert(count == 0);
    order.bind(&startup, apply);
    assert(count == 1 && applied == recovered);
    order.offer(off, true, 130, apply);
    order.offer(recovered, true, 130, apply);
    assert(count == 2 && applied == off);

    order.retire();
    order.offer(recovered, false, 130, apply);
    order.bind(&off, apply);
    order.offer(recovered, true, 130, apply);
    order.offer(off, true, 130, apply);
    assert(count == 3 && applied == off);

    order.retire();
    order.offer(off, false, 130, apply);
    order.offer(policy(3, true, 131), false, 130, apply);
    order.offer(policy(3, true, -1), false, 130, apply);
    order.offer({{"revision",std::uint64_t{3}},{"sound",true}}, false, 130, apply);
    order.bind(&startup, apply);
    assert(count == 4 && applied == off);

    order.retire();
    order.offer(recovered, false, 130, apply);
    order.retire(); // Reload before the queued policy can bind.
    order.bind(&startup, apply);
    assert(count == 5 && applied == startup);
    order.offer(recovered, true, 130, apply);
    assert(count == 6 && applied == recovered);
    std::puts("KEY_FEEDBACK_SETTINGS_ORDER_PASS (7 checks; no hardware)");
}
