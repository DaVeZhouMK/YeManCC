#pragma once
#include "input_idle_diagnostics.h"
#include "input_idle_scope.h"
#include "input_idle_windows.h"
#include "json.hpp"
namespace ymcc::idle {
inline nlohmann::json environmentJson(const Environment& e, bool includeScope = true) {
    DWORD dimSec=0,offSec=0;
    const bool dimOk=selectedTimeout(e,true,dimSec),offOk=selectedTimeout(e,false,offSec);
    nlohmann::json result=nlohmann::json::object();
    result.emplace("lastInputInfoOk",e.lastInputOk);
    result.emplace("lastInputTick32",e.lastInputTick);
    result.emplace("lastInputError",e.lastInputError);
    result.emplace("sessionInputIdleValid",e.idleValid);
    result.emplace("sessionInputIdleMs",e.idleMs);
    result.emplace("acLineStatus",e.acLineStatus);
    result.emplace("powerSourceKnown",e.sourceKnown);
    result.emplace("activePlanStatus",e.activePlanStatus);
    result.emplace("acDimReadStatus",e.acDimStatus);
    result.emplace("dcDimReadStatus",e.dcDimStatus);
    result.emplace("acOffReadStatus",e.acOffStatus);
    result.emplace("dcOffReadStatus",e.dcOffStatus);
    result.emplace("acDimTimeoutSec",e.acDimSec);
    result.emplace("dcDimTimeoutSec",e.dcDimSec);
    result.emplace("acOffTimeoutSec",e.acOffSec);
    result.emplace("dcOffTimeoutSec",e.dcOffSec);
    result.emplace("selectedDimTimeoutKnown",dimOk);
    result.emplace("selectedDimTimeoutSec",dimSec);
    result.emplace("selectedOffTimeoutKnown",offOk);
    result.emplace("selectedOffTimeoutSec",offSec);
    result.emplace("dimTimeoutComparedWithSessionInput",timeoutElapsed(e.idleValid,e.idleMs,dimOk,dimSec));
    result.emplace("offTimeoutComparedWithSessionInput",timeoutElapsed(e.idleValid,e.idleMs,offOk,offSec));
    result.emplace("executionStateStatus",e.executionStatus);
    result.emplace("executionStateKnown",e.executionStatus==0);
    result.emplace("executionStateFlags",e.executionStatus==0?nlohmann::json(e.executionFlags):nlohmann::json(nullptr));
    result.emplace("displayRequired",e.executionStatus==0?nlohmann::json((e.executionFlags&ES_DISPLAY_REQUIRED)!=0):nlohmann::json(nullptr));
    result.emplace("systemRequired",e.executionStatus==0?nlohmann::json((e.executionFlags&ES_SYSTEM_REQUIRED)!=0):nlohmann::json(nullptr));
    if (includeScope) result.emplace("scope", EnvironmentScope);
    return result;
}
inline nlohmann::json padJson(const Pad& p) {
    nlohmann::json result=nlohmann::json::object();
    result.emplace("buttons",p.buttons);
    result.emplace("back",p.back);
    result.emplace("screen",p.screen);
    result.emplace("sticks",p.sticks);
    result.emplace("triggers",p.triggers);
    return result;
}
inline nlohmann::json channelJson(const Channel& c,uint64_t now) {
    nlohmann::json result=nlohmann::json::object();
    result.emplace("samples",c.samples);
    result.emplace("contentChanges",c.changes);
    result.emplace("rawActiveFrames",c.rawActiveFrames);
    result.emplace("meaningfulFrames",c.meaningfulFrames);
    result.emplace("smallAnalogOnlyFrames",c.smallAnalogOnlyFrames);
    result.emplace("lastMeaningfulAgeMs",c.lastMeaningfulTick?nlohmann::json(now>=c.lastMeaningfulTick?now-c.lastMeaningfulTick:0):nlohmann::json(nullptr));
    result.emplace("haveLast",c.haveLast);
    result.emplace("lastContent",c.haveLast?padJson(c.last):nlohmann::json(nullptr));
    return result;
}

inline bool isEmptyIdleChannel(const nlohmann::json& value) {
    if (!value.is_object() || value.size() != 8) return false;
    for (const char* k : {"samples", "contentChanges", "rawActiveFrames", "meaningfulFrames", "smallAnalogOnlyFrames"}) {
        const auto it = value.find(k);
        if (it == value.end() || !it->is_number_integer() || *it != 0) return false;
    }
    const auto last = value.find("haveLast");
    const auto content = value.find("lastContent");
    const auto age = value.find("lastMeaningfulAgeMs");
    return last != value.end() && last->is_boolean() && !last->get<bool>() &&
           content != value.end() && content->is_null() && age != value.end() && age->is_null();
}

inline bool idleChannelShape(const nlohmann::json& value) {
    if (!value.is_object()) return false;
    for (const char* k : {"samples", "contentChanges", "rawActiveFrames", "meaningfulFrames",
                         "smallAnalogOnlyFrames", "haveLast", "lastContent", "lastMeaningfulAgeMs"})
        if (!value.contains(k)) return false;
    return true;
}

// Only the periodic append sees the compact form. Correlation/transition consumers
// reuse the same full objects, in the original order, without copying the window.
template<class Emit> void emitCompactIdleChannels(nlohmann::json& row, Emit&& emit) {
    using Json = nlohmann::json;
    struct Restore {
        Json& row;
        Json::iterator marker;
        std::array<Json*, 3> channels{};
        std::array<Json, 3> originals{};
        bool active = false;
        ~Restore() {
            if (!active) return;
            for (unsigned i = 0; i < channels.size(); ++i)
                if (channels[i]) channels[i]->swap(originals[i]);
            row.erase(marker);
        }
    } restore{row, row.end()};

    unsigned mask = 0;
    try {
        if (!row.contains(EmptyChannelMaskField)) {
            for (unsigned i = 0; i < restore.channels.size(); ++i) {
                const auto it = row.find(IdleChannelFields[i]);
                if (it == row.end() || !idleChannelShape(*it)) { mask = 0; break; }
                if (!isEmptyIdleChannel(*it)) continue;
                restore.originals[i] = {{"samples", 0}};
                restore.channels[i] = &*it;
                mask |= 1u << i;
            }
            if (mask) {
                restore.marker = row.emplace(EmptyChannelMaskField, mask).first;
                for (unsigned i = 0; i < restore.channels.size(); ++i)
                    if (restore.channels[i]) restore.channels[i]->swap(restore.originals[i]);
                restore.active = true;
            }
        }
    } catch (...) {} // Preparation failure emits the original row.
    emit();
}
} // namespace ymcc::idle
