#pragma once

#include <algorithm>
#include <cstdint>
#include <string>

namespace ymcc::logging {

template<class Json>
void addGamepadIpcFailureAction(Json& evidence, const Json& data, const std::string& expectedSession) {
    if (!data.is_object()) return;
    const auto action = data.find("action"), seq = data.find("uiSeq"), provenance = data.find("provenance");
    if (action == data.end() || !action->is_string() || seq == data.end() || !seq->is_number_integer() ||
        provenance == data.end() || !provenance->is_object()) return;
    const auto session = provenance->find("session");
    if (session == provenance->end() || !session->is_string() || *session != expectedSession) return;
    const auto& name = action->template get_ref<const std::string&>();
    if (name.empty() || name.size() > 32 || name.front() < 'a' || name.front() > 'z' ||
        !std::all_of(name.begin(), name.end(), [](char c) { return (c >= 'a' && c <= 'z') || c == '-'; })) return;
    const auto number = seq->template get<std::uint64_t>();
    if (!number || number >= (std::uint64_t{1} << 53)) return;
    evidence["gamepadUiActionFailureV1"] = Json::array({expectedSession, number, name});
}

template<class Json>
Json gamepadMainTargetUnavailableEvidence(const Json& data, const std::string& expectedSession) {
    Json evidence{{"childId",0},{"command",""},{"messageKind","event"},{"requestId",nullptr},
        {"requestIdPresent",false},{"eventName","gamepad.ui-input"},{"eventNamePresent",true},
        {"eventNameOmitted",false}};
    addGamepadIpcFailureAction(evidence,data,expectedSession);
    return evidence;
}

} // namespace ymcc::logging
