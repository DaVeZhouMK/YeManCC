#include <fstream>
#include "../deps/json/json.hpp"
using json = nlohmann::json;
#include "../native/monitor_frame_output.h"

int main(int argc, char** argv) {
    if (argc != 2) return 2;
    json cases = json::array();
    bool ok = true;
    const auto check = [&](const char* name, bool passed) {
        cases.push_back({{"name", name}, {"ok", passed}});
        ok = ok && passed;
    };

    constexpr std::uint64_t poll = 1700000000ULL;
    constexpr std::uint64_t observed = poll * 1000ULL;
    constexpr std::uint64_t pid = 77;
    constexpr std::uint64_t fileTimeEpoch = 116444736000000000ULL;
    constexpr std::uint64_t birth = fileTimeEpoch + (observed - 10000) * 10000ULL;
    ymcc::monitorframe::Output output;
    output.bind(pid, birth, observed - 10000);

    output.hardware(poll, 0, 80, 45, 30, "game.exe", observed, 8.3, 2000);
    output.hardware(poll + 1, 120, 80, 45, 30, "game.exe", observed, 8.3, 2000);
    check("zero FPS and a future poll do not publish", output.packet(observed).is_null());

    output.hardware(poll, 120, 80, 45, 30, "game.exe", observed, 8.3, 2000);
    const auto accepted = output.packet(observed);
    check("fresh Presented receipt publishes the bound game and producer time",
          accepted.contains("frameTimes") && accepted["frameTimes"].size() == 1 &&
          accepted["fps"] == 120 && accepted["fps1"] == 80 &&
          accepted["fpsSource"] == "hwinfo-presented" && accepted["pid"] == pid &&
          accepted["processCreated"] == std::to_string(birth) && accepted["fpsObservedAt"] == observed);

    output.hardware(poll - 2, 121, 81, 46, 31, "game.exe", observed + 100, 8.4, 2000);
    const auto retained = output.packet(observed + 100);
    check("delayed older receipt cannot replace current proof", retained == accepted);

    output.hardware(poll, 125, 82, 48, 32, "game.exe", observed + 200, 8.0, 3000);
    const auto corrected = output.packet(observed + 200);
    std::string text = "stale frame";
    output.writePacketText(observed + 200, text);
    check("same-poll correction updates values without extending proof or appending history",
          corrected.contains("frameTimes") && corrected["frameTimes"].size() == 1 &&
          corrected["fps"] == 125 && corrected["fpsObservedAt"] == observed &&
          corrected["fpsValidUntil"] == observed + 5000 && corrected["fpsPollPeriodMs"] == 2000 &&
          corrected["fps1ValidUntil"] == observed + 5000 && corrected["frameTimeValidUntil"] == observed + 5000 &&
          json::parse(text, nullptr, false) == corrected);
    const bool presentBeforeDeadline = output.packet(observed + 4999).is_object();
    output.writePacketText(observed + 5000, text);
    check("original deadline withdraws the packet and clears reused text", presentBeforeDeadline && text.empty());

    output.hardware(poll + 6, 100, 70, 50, 35, "game.exe", observed + 6000, 10.0, 2000);
    const bool hadTarget = output.packet(observed + 6000).is_object();
    output.frameTargetUnconfirmed();
    output.hardwareMetrics(poll + 7, 51, 36, "game.exe", observed + 7000, 2000);
    const bool retiredTarget = output.packet(observed + 7000).is_null();
    output.hardware(poll + 8, 105, -1, 52, 37, "game.exe", observed + 8000, 9.5, 2000);
    const auto retargeted = output.packet(observed + 8000);
    check("target loss clears FPS and recovery starts a new curve and Low proof",
          hadTarget && retiredTarget && retargeted.contains("frameTimes") &&
          retargeted["frameTimes"].size() == 1 && retargeted["fps1"] == -1);

    output.hardwareUnavailable();
    const bool unavailable = output.packet(observed + 8100).is_null();
    output.hardwareMetrics(poll + 8, 52, 37, "game.exe", observed + 8100, 2000);
    output.hardware(poll + 8, 105, 75, 52, 37, "game.exe", observed + 8100, 9.5, 2000);
    const bool replayRejected = output.packet(observed + 8100).is_null();
    output.hardware(poll + 9, 110, -1, 53, 38, "game.exe", observed + 9000, 9.1, 2000);
    const auto resumed = output.packet(observed + 9000);
    check("producer outage rejects the retired poll and admits the next poll",
          unavailable && replayRejected && resumed.contains("frameTimes") &&
          resumed["frameTimes"].size() == 1 && resumed["fpsObservedAt"] == observed + 9000 && resumed["fps1"] == -1);

    constexpr auto reusedBirth = fileTimeEpoch + (observed + 10000) * 10000ULL;
    output.bind(pid, reusedBirth, observed + 9000);
    const bool oldGameGone = output.packet(observed + 10000).is_null();
    output.hardware(poll + 10, 110, 75, 53, 38, "new.exe", observed + 10000, 9.1, 2000);
    const bool birthPollRejected = output.packet(observed + 10000).is_null();
    output.hardware(poll + 11, 115, -1, 54, 39, "new.exe", observed + 11000, 8.7, 2000);
    const auto rebound = output.packet(observed + 11000);
    check("PID reuse rejects polls through the new process birth and resets the curve",
          oldGameGone && birthPollRejected && rebound.contains("frameTimes") &&
          rebound["frameTimes"].size() == 1 && rebound["pid"] == pid &&
          rebound["processCreated"] == std::to_string(reusedBirth) && rebound["game"] == "new.exe" && rebound["fps1"] == -1);

    std::ofstream(argv[1]) << json({{"ok", ok}, {"cases", cases},
        {"scope", "Production Output with synthetic HWiNFO receipts and game bindings"}}).dump(2);
    return ok ? 0 : 1;
}
