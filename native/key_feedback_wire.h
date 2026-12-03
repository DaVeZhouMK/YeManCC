#pragma once
#include <charconv>
#include <string_view>
#include <json.hpp>
#include "sleep_power_state.h"

namespace ymcc::keyfeedback {
enum class Event { None, Sound, Settings, Confirm };

inline Event eventKind(const nlohmann::json& request) {
    const auto event=request.find("event");
    if(event==request.end() || !event->is_string()) return Event::None;
    const auto& name=event->get_ref<const std::string&>();
    if(name=="keyFeedback.sound") return Event::Sound;
    if(name=="keyFeedback.settings") return Event::Settings;
    if(name=="keyFeedback.confirm") return Event::Confirm;
    return Event::None;
}

inline const nlohmann::json* currentPayload(const nlohmann::json& request, std::string_view currentDocument) {
    if(currentDocument.empty()) return nullptr;
    const auto data=request.find("data");
    if(data==request.end() || !data->is_object()) return nullptr;
    const auto document=data->find("document");
    return document!=data->end() && document->is_string() &&
        document->get_ref<const std::string&>()==currentDocument ? &*data : nullptr;
}

inline bool matchesNonzeroId(const nlohmann::json& value, std::uint64_t expected) {
    if(!expected || !value.is_string()) return false;
    const auto& stamp=value.get_ref<const std::string&>();
    if(stamp.empty() || stamp.size()>20 || stamp.front()=='0') return false;
    std::uint64_t number=0;
    const auto end=stamp.data()+stamp.size();
    const auto parsed=std::from_chars(stamp.data(),end,number);
    return parsed.ec==std::errc{} && parsed.ptr==end && number==expected;
}

inline bool matchesPresentation(const nlohmann::json& payload, bool mainVisible, std::uint64_t overlaySession) {
    const auto overlay=payload.find("overlay");
    if(overlay==payload.end()) return mainVisible && !overlaySession;
    return !mainVisible && matchesNonzeroId(*overlay,overlaySession);
}

inline bool matchesWindowEpoch(const nlohmann::json& payload, std::uint64_t epoch) {
    const auto stamp=payload.find("windowEpoch");
    return stamp!=payload.end() && matchesNonzeroId(*stamp,epoch);
}

inline bool matchesPower(const nlohmann::json& payload, const sleeppower::SharedPowerV1& scope) {
    const auto stamp=payload.find("power");
    return sleeppower::powerAdmitted(scope) && stamp!=payload.end() && stamp->is_array() && stamp->size()==3 &&
        (*stamp)[0].is_number_unsigned() && (*stamp)[0].get<std::uint64_t>()==scope.generation &&
        (*stamp)[1].is_number_unsigned() && (*stamp)[1].get<std::uint64_t>()==scope.suspendSerial &&
        (*stamp)[2].is_number_unsigned() && (*stamp)[2].get<std::uint64_t>()==scope.observedNotificationSequence;
}
}
