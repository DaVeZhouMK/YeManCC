#include "../deps/json/json.hpp"
#include "../native/input_callback_cost.h"
#include <iostream>
#include <string>

// JSONL replay for the isolated producer codec. No timers or application startup.
int main() {
    using Json = nlohmann::json;
    using namespace ymcc::input::callbackCost;
    const auto guide = windowScopeGuide<Json>();
    const auto& keys = guide.at("zeroReasonMaps").at("reasonKeys");
    if (!keys.is_array() || keys.size() != 9) return 2;
    std::string line;
    while (std::getline(std::cin, line)) {
        auto row = Json::parse(line);
        if (row.at("event") == "input-capture-tick-cost") compactZeroTickReasons(row);
        std::cout << row.dump() << '\n';
    }
    return std::cin.eof() && std::cout ? 0 : 1;
}
