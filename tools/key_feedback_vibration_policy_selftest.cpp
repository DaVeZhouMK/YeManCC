#include "../native/key_feedback_wire.h"
#include <cassert>
#include <cstdio>

int main() {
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
}
