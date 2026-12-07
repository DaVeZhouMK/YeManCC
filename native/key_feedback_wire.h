#pragma once
#include <charconv>
#include <cstddef>
#include <cstdint>
#include <string_view>
#include <utility>
#include <json.hpp>
#include "sleep_power_state.h"

namespace ymcc::keyfeedback {
enum class Event { None, Sound, Settings, Confirm };

inline std::wstring_view radialPageCue(const nlohmann::json& payload, const nlohmann::json& frame,
                                      std::size_t& currentPage) {
    const auto page=payload.find("page");
    if(page==payload.end()||!page->is_number_unsigned()) return {};
    const auto next=page->get<std::uint64_t>();
    if(next==currentPage) return {};
    const auto settings=frame.find("settings");
    if(settings==frame.end()||!settings->is_object()) return {};
    const auto pages=settings->find("pages");
    if(pages==settings->end()||!pages->is_array()||next>=pages->size()) return {};
    currentPage=static_cast<std::size_t>(next);
    return L"PagedNavigation";
}

inline std::wstring_view radialActionCue(const nlohmann::json& payload) {
    const auto field=payload.find("cue");
    if(field==payload.end()||!field->is_string()) return {};
    const auto& cue=field->get_ref<const std::string&>();
    if(cue=="BasicNav") return L"BasicNav";
    if(cue=="SliderUp") return L"SliderUp";
    if(cue=="SliderDown") return L"SliderDown";
    if(cue=="ShowModal") return L"ShowModal";
    if(cue=="HideModal") return L"HideModal";
    return {};
}

// The startup snapshot can fill an unknown baseline, never replace the writer.
struct VibrationPolicy {
    static constexpr int defaultBase = 70;
    bool committedBase(const nlohmann::json& value, std::uint64_t order) {
        if (order <= baseCommitOrder_) return false;
        const int valid = parseBase(value);
        if (valid < 0) return false;
        baseCommitOrder_ = order;
        base_ = valid;
        return true;
    }
    void settings(const nlohmann::json& value) {
        if (base_ < 0) {
            if (const auto base = value.find("baseVibration"); base != value.end()) base_ = parseBase(*base);
        }
        scale_ = 0;
        const auto vibration = value.find("vibration"), intensity = value.find("intensity");
        if (vibration != value.end() && vibration->is_boolean() && vibration->get<bool>() &&
            intensity != value.end() && intensity->is_number_integer()) {
            const auto tier = intensity->get<std::int64_t>();
            if (tier >= 0 && tier <= 2) scale_ = 70 + 30 * static_cast<int>(tier);
        }
    }
    void retireDocument() { scale_ = 0; }
    int strength() const {
        const int scaled = ((base_ < 0 ? defaultBase : base_) * scale_ + 50) / 100;
        return scaled > 100 ? 100 : scaled;
    }
private:
    static int parseBase(const nlohmann::json& value) {
        if (!value.is_number_integer()) return -1;
        const auto base = value.get<std::int64_t>();
        return base >= 0 && base <= 100 ? static_cast<int>(base) : -1;
    }
    int base_ = -1;
    int scale_ = 0;
    std::uint64_t baseCommitOrder_ = 0;
};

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

// UI-thread only. A settings event may beat the render probe callback, but
// it must not enable output until the current document is bound.
class SettingsOrder {
public:
    template<class Apply>
    void offer(const nlohmann::json& policy, bool bound, int maxVolume, Apply apply) {
        const auto next = revision(policy);
        if (next <= revision_) return;
        const auto sound = policy.find("sound"), volume = policy.find("volume");
        if (sound == policy.end() || !sound->is_boolean() || volume == policy.end() || !volume->is_number_integer()) return;
        const auto level = volume->get<std::int64_t>();
        if (level < 0 || level > maxVolume) return;
        if (bound) apply(policy);
        else pending_ = policy;
        revision_ = next;
    }

    template<class Apply>
    void bind(const nlohmann::json* receipt, Apply apply) {
        auto pending = std::exchange(pending_, nlohmann::json());
        if (!pending.is_null() && (!receipt || revision(*receipt) < revision_)) {
            apply(pending);
        } else if (receipt) {
            apply(*receipt);
            revision_ = revision(*receipt);
        }
    }

    void retire() {
        pending_ = nullptr;
        revision_ = 0;
    }

private:
    static std::uint64_t revision(const nlohmann::json& policy) {
        const auto field = policy.find("revision");
        return field != policy.end() && field->is_number_unsigned() ? field->get<std::uint64_t>() : 0;
    }
    nlohmann::json pending_;
    std::uint64_t revision_ = 0;
};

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
