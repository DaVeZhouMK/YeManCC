#pragma once
#include "json.hpp"
#include <array>
#include <charconv>
#include <cstdint>
#include <limits>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>

// Evidence from the already-subscribed Kernel-Power 507, after standby exit.
// This is OS accounting, not a live hardware sensor or an automatic repair gate.
namespace ymcc::sleep_residency {
using json = nlohmann::json;
struct EventData {
    std::map<std::string, std::string> values;
    std::set<std::string> duplicates;
    bool truncated = false;
};
inline bool space(char c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n'; }
inline std::string_view trim(std::string_view v) {
    while (!v.empty() && space(v.front())) v.remove_prefix(1);
    while (!v.empty() && space(v.back())) v.remove_suffix(1);
    return v;
}
// EvtRenderEventXml emits unprefixed EventData/Data and a Name attribute.
// Keep the reader bounded to EventData; malformed/duplicate values fail closed.
inline EventData readEventData(const std::string& xml) {
    EventData result;
    const auto section = xml.find("<EventData");
    if (section == std::string::npos) return result;
    const auto begin = xml.find('>', section);
    const auto end = xml.find("</EventData>", begin);
    if (begin == std::string::npos || end == std::string::npos) return result;
    std::size_t pos = begin + 1;
    while ((pos = xml.find("<Data", pos)) != std::string::npos && pos < end) {
        const auto tagEnd = xml.find('>', pos + 5);
        if (tagEnd == std::string::npos || tagEnd >= end) { result.truncated = true; break; }
        const bool empty = xml[tagEnd - 1] == '/';
        const auto valueEnd = empty ? tagEnd : xml.find("</Data>", tagEnd + 1);
        if (valueEnd == std::string::npos || valueEnd >= end) { result.truncated = true; break; }
        const auto namePos = xml.find("Name", pos + 5);
        if (space(xml[pos + 5]) && namePos != std::string::npos && namePos < tagEnd && space(xml[namePos - 1])) {
            std::size_t cursor = namePos + 4;
            while (cursor < tagEnd && space(xml[cursor])) ++cursor;
            if (cursor < tagEnd && xml[cursor++] == '=') {
                while (cursor < tagEnd && space(xml[cursor])) ++cursor;
                if (cursor < tagEnd && (xml[cursor] == '\'' || xml[cursor] == '"')) {
                    const char quote = xml[cursor++];
                    const auto nameEnd = xml.find(quote, cursor);
                    if (nameEnd != std::string::npos && nameEnd < tagEnd) {
                        const auto name = xml.substr(cursor, nameEnd - cursor);
                        if (!result.values.emplace(name, empty ? std::string{} : xml.substr(tagEnd + 1, valueEnd - tagEnd - 1)).second)
                            result.duplicates.insert(name);
                    }
                }
            }
        }
        pos = valueEnd + (empty ? 1 : 7);
    }
    return result;
}
inline std::optional<std::uint64_t> unsignedValue(const std::string& text) {
    const auto v = trim(text);
    if (v.empty() || v.front() < '0' || v.front() > '9') return std::nullopt;
    std::uint64_t value = 0;
    const auto parsed = std::from_chars(v.data(), v.data() + v.size(), value);
    if (parsed.ec != std::errc{} || parsed.ptr != v.data() + v.size() || value == (std::numeric_limits<std::uint64_t>::max)())
        return std::nullopt;
    return value;
}

enum class ClassicResume107 { Unknown, S3, S4 };
// This classifies an already-received 107; it does not prove a button press.
// Keep legacy S4 compatibility when an older record omits EffectiveState.
inline ClassicResume107 reportedClassicResume107(const std::string& xml) noexcept {
    try {
        const auto data = readEventData(xml);
        // A partial record cannot establish that the legacy field was absent.
        if (data.truncated) return ClassicResume107::Unknown;
        if (data.duplicates.count("TargetState") || data.duplicates.count("EffectiveState") ||
            data.duplicates.count("WakeFromState")) return ClassicResume107::Unknown;
        const auto target = data.values.find("TargetState");
        if (target == data.values.end()) return ClassicResume107::Unknown;
        const auto wanted = unsignedValue(target->second);
        const auto wake = data.values.find("WakeFromState");
        if (wake != data.values.end() && unsignedValue(wake->second) != wanted) return ClassicResume107::Unknown;
        const auto effective = data.values.find("EffectiveState");
        const auto actual = effective == data.values.end() ? std::nullopt : unsignedValue(effective->second);
        if (wanted == 5 && (effective == data.values.end() || actual == 5)) return ClassicResume107::S4;
        if (wanted == 4 && actual == 4) return ClassicResume107::S3;
    } catch (...) {}
    return ClassicResume107::Unknown;
}
// Live diagnostic only. No action, duration or wake-source authority.
struct ClassicPairObserver {
    struct Edge { std::uint64_t rid=0, at=0, generation=0; };
    Edge pending{};
    std::uint64_t high=0;
    Edge observe(int id,const std::string& xml,std::uint64_t at,std::uint64_t generation) {
        const auto previous=pending;
        pending={};
        constexpr std::string_view tag="<EventRecordID>";
        const auto pos=xml.find(tag),end=xml.find("</EventRecordID>");
        if(pos==std::string::npos || end==std::string::npos || end<=pos+tag.size() ||
           xml.find(tag,pos+1)!=std::string::npos)return {};
        const auto rid=unsignedValue(xml.substr(pos+tag.size(),end-pos-tag.size())).value_or(0);
        if(rid<=high)return {};
        high=rid;
        if(!at||!generation||(id!=42&&id!=107))return {};
        const auto data=readEventData(xml);
        const auto state=[&](const char* key){
            const auto i=data.values.find(key);
            return i!=data.values.end()&&!data.duplicates.count(key)&&unsignedValue(i->second)==4;
        };
        if(data.truncated||!state("TargetState")||!state("EffectiveState"))return {};
        if(id==42){pending={rid,at,generation};return {};}
        if(previous.generation!=generation||previous.at>=at||
           reportedClassicResume107(xml)!=ClassicResume107::S3)return {};
        return previous;
    }
};
inline bool isHibernateResume107(const std::string& xml) noexcept {
    return reportedClassicResume107(xml) == ClassicResume107::S4;
}
inline json makeEvidence(const std::string& xml) {
    const auto data = readEventData(xml);
    json raw = json::object(), values = json::object(), invalid = json::array();
    constexpr std::array fields{
        "DurationInUs", "DripsResidencyInUs", "HwDripsResidencyInUs", "DripsTransitions", "FirstDripsEntryInUs",
        "ActiveResidencyInUs", "NonDripsTimeActivatedInUs", "NonActivatedCpuInUs", "NonAttributedCpuInUs",
        "ScenarioInstanceId", "ScenarioInstanceIdV2", "BootId",
        "EnergyDrain", "NonResiliencyTimeInUs", "ResiliencyDripsTimeInUs", "ResiliencyHwDripsTimeInUs",
        "ScreenOffDurationInUs", "SleepDurationInUs", "ScreenOffSwDripsResidencyInUs", "ScreenOffHwDripsResidencyInUs",
        "SleepSwDripsResidencyInUs", "SleepHwDripsResidencyInUs", "GdiOnTime", "DwmSyncFlushTime", "MonitorPowerOnTime",
        "BatteryRemainingCapacityOnExit", "BatteryFullChargeCapacityOnExit",
        "ScreenOffEnergyCapacityAtStart", "ScreenOffEnergyCapacityAtEnd",
        "SleepEnergyCapacityAtStart", "SleepEnergyCapacityAtEnd",
        "ScreenOffFullEnergyCapacityAtStart", "ScreenOffFullEnergyCapacityAtEnd",
        "SleepFullEnergyCapacityAtStart", "SleepFullEnergyCapacityAtEnd"
    };
    for (const auto field : fields) {
        const auto it = data.values.find(field);
        if (it == data.values.end()) continue; // Missing must never become zero.
        raw[field] = it->second;
        const auto parsed = unsignedValue(it->second);
        if (!parsed || data.duplicates.count(field)) invalid.push_back(field);
        else values[field] = *parsed;
    }
    std::optional<bool> entered;
    for (const auto field : {"SleepEntered", "IsCsSessionInProgressOnExit", "PowerStateAc"}) {
        const auto it = data.values.find(field);
        if (it == data.values.end()) continue;
        raw[field] = it->second;
        const auto text = trim(it->second);
        std::optional<bool> flag;
        if (!data.duplicates.count(field)) {
            if (text == "true" || text == "1") flag = true;
            else if (text == "false" || text == "0") flag = false;
        }
        if (flag.has_value()) values[field] = *flag;
        else invalid.push_back(field);
        if (std::string_view(field) == "SleepEntered") entered = flag;
    }
    const auto number = [&](const char* key) -> std::optional<std::uint64_t> {
        if (!values.contains(key)) return std::nullopt;
        return values[key].get<std::uint64_t>();
    };
    const auto duration = number("DurationInUs"), sw = number("DripsResidencyInUs"), hw = number("HwDripsResidencyInUs");
    const auto sleep = number("SleepDurationInUs");
    const char* entryOutcome = "unknown";
    if (entered.has_value() && sleep.has_value()) {
        if (!*entered && *sleep == 0) entryOutcome = "not-entered";
        else if (*entered && *sleep > 0 && duration && *sleep <= *duration) entryOutcome = "entered";
    }
    const auto transitions = number("DripsTransitions");
    constexpr std::uint64_t minimumObservationUs = 120000000ULL;
    json result = {
        {"schemaVersion", 1}, {"source", "Microsoft-Windows-Kernel-Power/507"},
        {"timing", "after-standby-exit"}, {"units", "residency-and-duration-InUs-fields:microseconds;other-fields:Windows-schema"},
        {"raw", std::move(raw)}, {"values", std::move(values)}, {"invalidFields", std::move(invalid)},
        {"windowsSleepStage", entered.has_value() ? (*entered ? "entered" : "not-entered") : "unavailable"},
        {"windowsEntryOutcome", entryOutcome},
        {"minimumObservationUs", minimumObservationUs}, {"qualityHintThresholdPercent", 80},
        {"policy", "diagnostic-only;120s-is-not-a-Windows-entry-deadline"},
        {"hardwareZeroIsConclusive", false}, {"automaticRepairAuthorized", false}
    };
    const bool validDuration = duration && *duration != 0;
    const bool consistent = validDuration && (!sw || *sw <= *duration) && (!hw || *hw <= *duration);
    if (consistent && sw) result["softwareDripsPercent"] = 100.0 * static_cast<double>(*sw) / static_cast<double>(*duration);
    if (consistent && hw) result["hardwareDripsPercent"] = 100.0 * static_cast<double>(*hw) / static_cast<double>(*duration);
    std::string assessment = "insufficient-evidence";
    if (validDuration && !consistent) assessment = "inconsistent-counters";
    else if (validDuration && *duration < minimumObservationUs) assessment = "short-session";
    else if (consistent && sw) {
        if (*sw == 0 && ((transitions && *transitions > 0) || (hw && *hw > 0))) assessment = "inconsistent-counters";
        else if (*sw == 0) assessment = "no-software-drips-recorded";
        else if (hw && *hw == 0) assessment = "hardware-zero-validity-unverified";
        else if (hw) assessment = static_cast<double>(*hw) / static_cast<double>(*duration) < 0.8
            ? "low-recorded-hardware-residency" : "hardware-residency-recorded";
        else assessment = "software-residency-only";
    }
    result["assessment"] = assessment;
    // Audio accounting is an independent clue, not a blocker or a Sleep verdict.
    json audio = json::object();
    if (const auto it = data.values.find("AudioPlaying");
        it != data.values.end() && !data.duplicates.count(it->first)) {
        const auto flag = trim(it->second);
        if (flag == "true" || flag == "1") audio["playing"] = true;
        else if (flag == "false" || flag == "0") audio["playing"] = false;
    }
    if (const auto it = data.values.find("AudioPlaybackInUs");
        it != data.values.end() && !data.duplicates.count(it->first) && validDuration) {
        const auto playback = unsignedValue(it->second);
        if (playback && *playback <= *duration) audio["playbackUs"] = *playback;
    }
    if (!audio.empty()) result["windowsAudio"] = std::move(audio);
    // Optional Windows exit counters stay outside the action/validity fields.
    // Use the existing parse only. Missing, duplicate and truncated data stay unknown.
    if (!data.truncated) try {
        json exitCounters;
        for (const auto field : {"ExitLatencyInUs", "ModernSleepEnabledActionsBitmask", "ModernSleepAppliedActionsBitmask"}) {
            const auto it = data.values.find(field);
            if (it == data.values.end() || data.duplicates.count(it->first)) continue;
            if (const auto value = unsignedValue(it->second)) exitCounters[field] = *value;
        }
        if (!exitCounters.empty()) result["windowsExit"] = std::move(exitCounters);
    } catch (...) {} // Optional diagnostics cannot discard the completed-session evidence.
    return result;
}

inline std::optional<bool> sessionInProgressOnExit(const json& evidence) noexcept {
    const auto values = evidence.find("values");
    if (values == evidence.end() || !values->is_object()) return std::nullopt;
    const auto continuing = values->find("IsCsSessionInProgressOnExit");
    if (continuing == values->end() || !continuing->is_boolean()) return std::nullopt;
    return continuing->get<bool>();
}
inline bool noPositiveDrips(const json& evidence) {
    const auto& raw=evidence.at("raw");
    const auto& values=evidence.at("values");
    for (const auto* name : {"HwDripsResidencyInUs", "DripsResidencyInUs", "DripsTransitions",
                            "FirstDripsEntryInUs", "ResiliencyDripsTimeInUs", "ResiliencyHwDripsTimeInUs",
                            "ScreenOffSwDripsResidencyInUs", "ScreenOffHwDripsResidencyInUs",
                            "SleepSwDripsResidencyInUs", "SleepHwDripsResidencyInUs"}) {
        if (!raw.contains(name)) continue;
        const auto value=values.find(name);
        if (value==values.end() || !value->is_number_unsigned() || value->get<std::uint64_t>()!=0)
            return false;
    }
    return true;
}
inline bool reportedPowerSource(const json& evidence,bool ac) noexcept {
    const auto values=evidence.find("values");
    if(values==evidence.end()||!values->is_object())return false;
    const auto source=values->find("PowerStateAc");
    return source!=values->end()&&source->is_boolean()&&source->get<bool>()==ac;
}
struct ScreenOffWithoutSleep { std::uint64_t totalUs=0,screenOffUs=0; };
inline ScreenOffWithoutSleep longScreenOffWithoutSleep(const json& evidence,std::uint64_t minimumUs,
                                                     bool continuingAcSegment=false) {
    if(sessionInProgressOnExit(evidence)!=continuingAcSegment)return {};
    const auto& values=evidence.at("values");
    if(continuingAcSegment){
        const auto ac=values.find("PowerStateAc");
        if(ac==values.end()||*ac!=true)return {};
    }
    const auto number=[&](const char* key)->std::optional<std::uint64_t>{
        const auto field=values.find(key);
        if(field==values.end()||!field->is_number_unsigned())return std::nullopt;
        return field->get<std::uint64_t>();
    };
    const auto entered=values.find("SleepEntered");
    const auto sleep=number("SleepDurationInUs"),total=number("DurationInUs"),off=number("ScreenOffDurationInUs");
    if(entered==values.end()||*entered!=false||sleep!=0||!total||!off||
       *off<minimumUs||*off>*total||*total-*off>5000000)return {};
    if (!continuingAcSegment && !noPositiveDrips(evidence)) return {};
    return {*total,*off};
}
// A display-only exit uses the same closed-session accounting, without a long-session threshold.
inline ScreenOffWithoutSleep confirmedIdleDisplayWithoutSleep(const json& evidence) {
    return longScreenOffWithoutSleep(evidence, 1);
}
// A power-source split can leave the DC screen-off counter slightly above
// Duration. Keep the raw values and require independent full-active accounting
// on both segments. Neither half is a display-only decision by itself.
inline std::uint64_t splitDisplayDuration(const json& evidence,bool ac) noexcept {
    try {
        if(sessionInProgressOnExit(evidence)!=ac)return 0;
        const auto& v=evidence.at("values");
        if(v.at("PowerStateAc")!=ac||v.at("SleepEntered")!=false||v.at("SleepDurationInUs")!=0||
           v.at("DripsTransitions")!=0||v.at("DripsResidencyInUs")!=0||v.at("HwDripsResidencyInUs")!=0||
           !noPositiveDrips(evidence))return 0;
        const auto total=v.at("DurationInUs").get<std::uint64_t>();
        const auto off=v.at("ScreenOffDurationInUs").get<std::uint64_t>();
        if(!total||v.at("ActiveResidencyInUs")!=total||v.at("NonResiliencyTimeInUs")!=total)return 0;
        if(ac)return off&&off<=total&&total-off<=5000000?total:0;
        constexpr std::uint64_t maxExcessUs=16000;
        return off>total&&off-total<=maxExcessUs?total:0;
    } catch(...) {return 0;}
}
inline bool isContinuingTransition(const json& evidence, int reason) noexcept {
    // Keep the explicit human veto and Windows hibernate handoff intact.
    return reason != 1 && reason != 20 && sessionInProgressOnExit(evidence).value_or(false);
}
} // namespace ymcc::sleep_residency
