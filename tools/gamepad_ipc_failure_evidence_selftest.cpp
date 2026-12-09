#include "../deps/json/json.hpp"
#include "../native/gamepad_ipc_failure_evidence.h"
#include "../native/log_snapshot_state.h"

int main() {
    using nlohmann::json;
    const std::string session = "37:92";
    const json data = {{"uiSeq", 12}, {"action", "nav-left"}, {"provenance", {{"session", session}}}};
    const auto project = [&](const json& input) {
        auto evidence = json::object();
        ymcc::logging::addGamepadIpcFailureAction(evidence, input, session);
        return evidence;
    };
    if (project(data) != json{{"gamepadUiActionFailureV1", json::array({session, 12, "nav-left"})}}) return 1;
    for (const json& invalid : {json(-1), json(0), json(2.5), json(std::uint64_t{1} << 53), json("12")}) {
        auto sample = data;
        sample["uiSeq"] = invalid;
        if (!project(sample).empty()) return 2;
    }
    auto invalid = data;
    invalid["provenance"]["session"] = "37:93";
    if (!project(invalid).empty()) return 3;
    invalid = data;
    invalid["action"] = "unexpected\nvalue";
    if (!project(invalid).empty() || !project(nullptr).empty()) return 4;
    ymcc::logging::IpcFailureLogState types;
    const char* event = "ipc-response-delivery-failed";
    json row = {{"childId", 0}, {"command", ""}, {"messageKind", "event"}, {"requestId", nullptr},
                {"requestIdPresent", false}, {"eventName", "gamepad.ui-input"}, {"eventNamePresent", true},
                {"eventNameOmitted", false}, {"hresult", -1}};
    auto first = types.observe(event, row);
    row.update(project(data));
    auto repeated = types.observe(event, row);
    if (!first.selected || repeated.selected || first.index != repeated.index ||
            types.snapshot().dump().find("gamepadUiActionFailureV1") != std::string::npos) return 5;
    row["gamepadUiActionFailureV1"][1] = 13;
    const auto recovery = types.observe(event, row, 1);
    if (!recovery.selected || recovery.index != first.index) return 6;
    const char* missingEvent = "ipc-response-gamepad-main-target-unavailable";
    auto missing = ymcc::logging::gamepadMainTargetUnavailableEvidence(data, session);
    auto missingFirst = types.observe(missingEvent, missing, 1);
    missing["gamepadUiActionFailureV1"][1] = 17;
    const auto missingRepeat = types.observe(missingEvent, missing, 1);
    const auto missingRecovery = types.observe(missingEvent, missing, 2);
    if (!missingFirst.selected || missingFirst.index == first.index || missingRepeat.selected ||
        missingRepeat.index != missingFirst.index || !missingRecovery.selected ||
        missingRecovery.index != missingFirst.index || missing.contains("hresult")) return 7;
    if (types.snapshot()["descriptors"][missingFirst.index]["event"] != missingEvent) return 8;
}
