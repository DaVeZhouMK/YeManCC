#pragma once
#include <array>
#include <new>
#include <string>
#include <string_view>
#include <utility>
#include "json.hpp"

namespace ymcc::logging {
inline constexpr char touchpadScopeDefaultsField[] = "touchpadScopeDefaultsV1";
inline constexpr char touchpadScopeEvent[] = "screen-touchpads-state";
inline constexpr char touchpadScopeCallSite[] = "screenTouchpads.get";
struct TouchpadScopeDefault {
    unsigned bit;
    const char* key;
    const char* child;
    const char* scope;
};
inline constexpr std::array<TouchpadScopeDefault, 4> touchpadScopeDefaults{{
    {1, "cursorVisibilityContext", nullptr, "Sequential current-window reads at first active Deck SHOWING/hidden pair only; WindowFromPoint is context, not hardware hit delivery, cursor owner/API caller, historical process identity, or an atomic snapshot"},
    {2, "cursorVisibilityObserver", "eventTrace", "WinEvent payload thread only; not hidden-API caller identity or a binding to later GetCursorInfo samples"},
    {4, "cursorVisibilityObserver", "sourceOwnerObservations", "First source-TID delivery per hook generation, owner queried on existing dispatch. TID reuse/delivery delay remain possible; later events referencing this observation do not prove unchanged ownership."},
    {8, "exitInputRelease", nullptr, "Touchpad sender-owned signals, controlled sources and original window handles only"},
}};

inline void compactTouchpadScopeDefaults(const char* event, nlohmann::json& detail) {
    if (!event || event[0] != 's' || std::string_view(event) != touchpadScopeEvent || !detail.is_object() ||
        detail.contains(touchpadScopeDefaultsField)) return;
    const auto site = detail.find("callSite"), state = detail.find("state");
    if (site == detail.end() || !site->is_string() || site->get_ref<const std::string&>() != touchpadScopeCallSite ||
        state == detail.end() || !state->is_object()) return;

    std::array<nlohmann::json*, touchpadScopeDefaults.size()> found{};
    unsigned mask = 0;
    for (std::size_t i = 0; i < touchpadScopeDefaults.size(); ++i) {
        const auto& field = touchpadScopeDefaults[i];
        const auto node = state->find(field.key);
        if (node == state->end() || !node->is_object()) continue;
        auto* target = &*node;
        if (field.child) {
            const auto child = target->find(field.child);
            if (child == target->end() || !child->is_object()) continue;
            target = &*child;
        }
        const auto scope = target->find("scope");
        if (scope == target->end() || !scope->is_string() || scope->get_ref<const std::string&>() != field.scope) continue;
        mask |= field.bit;
        found[i] = target;
    }
    if (!mask) return;
    try { detail.emplace(touchpadScopeDefaultsField, mask); }
    catch (const std::bad_alloc&) { return; }
    for (auto* target : found) if (target) target->erase(target->find("scope"));
}

inline nlohmann::json touchpadScopeDefaultsGuide() {
    auto defaults = nlohmann::json::array();
    for (const auto& field : touchpadScopeDefaults) {
        auto path = nlohmann::json::array({"state", field.key});
        if (field.child) path.push_back(field.child);
        path.push_back("scope");
        defaults.push_back({{"bit", field.bit}, {"path", std::move(path)}, {"value", field.scope}});
    }
    return {{"event", touchpadScopeEvent}, {"callSite", touchpadScopeCallSite}, {"field", touchpadScopeDefaultsField},
            {"defaults", std::move(defaults)},
            {"read", "Integer mask 1..15. Validate all selected parent objects and absence of each selected scope. Restore the exact selected text and remove the mask. On conflict keep the original row. No defaults on unmarked rows."}};
}

inline constexpr char touchpadIdleCursorObserverField[] = "touchpadIdleCursorObserverV1";
inline const nlohmann::json& touchpadIdleCursorObserver() {
    using Json = nlohmann::json;
    static const Json observer = [] {
        Json result = {{"eventTrace", {{"capacity", 64}, {"entries", Json::array()}, {"total", 0},
            {"version", 2}, {"scope", touchpadScopeDefaults[1].scope}}},
            {"sourceOwnerObservations", {{"capacity", 16}, {"cursorApiCallerProven", false},
             {"entries", Json::array()}, {"historicalEventProcessProven", false}, {"limitHits", 0},
             {"perGenerationThreadLimit", 8}, {"queriesPending", false}, {"total", 0},
             {"version", 1}, {"scope", touchpadScopeDefaults[2].scope}}}};
        for (auto key : {"attempted", "cleanupPending", "pending", "registered"}) result[key] = false;
        for (auto key : {"coalesced", "edgeUpdates", "error", "generation", "hiddenQueryDeferrals", "lastEvent",
                         "lastEventTick", "lastUnhookError", "notifications", "positionDeferrals", "posts", "queries",
                         "stale", "unchanged", "unhookFailures"}) result[key] = 0;
        return result;
    }();
    return observer;
}

inline bool touchpadObserverMatches(const nlohmann::json& actual, const nlohmann::json& expected) {
    if (expected.is_number_integer()) return actual.is_number_integer() && actual == expected;
    if (actual.type() != expected.type()) return false;
    if (!expected.is_object()) return actual == expected;
    if (actual.size() != expected.size()) return false;
    auto found = actual.begin();
    for (auto field = expected.begin(); field != expected.end(); ++field, ++found)
        if (found.key() != field.key() || !touchpadObserverMatches(*found, *field)) return false;
    return true;
}

inline void compactTouchpadIdleCursorObserver(const char* event, nlohmann::json& detail) {
    if (!event || event[0] != 's' || std::string_view(event) != touchpadScopeEvent || !detail.is_object() ||
        detail.contains(touchpadIdleCursorObserverField) || detail.contains(touchpadScopeDefaultsField)) return;
    const auto site = detail.find("callSite"), state = detail.find("state");
    if (site == detail.end() || *site != touchpadScopeCallSite || state == detail.end() || !state->is_object()) return;
    const auto observer = state->find("cursorVisibilityObserver");
    if (observer == state->end()) return;
    try {
        if (!touchpadObserverMatches(*observer, touchpadIdleCursorObserver())) return;
        detail.emplace(touchpadIdleCursorObserverField, 1);
    } catch (const std::bad_alloc&) { return; }
    state->erase(observer);
}

inline nlohmann::json touchpadIdleCursorObserverGuide() {
    return {{"event", touchpadScopeEvent}, {"callSite", touchpadScopeCallSite}, {"field", touchpadIdleCursorObserverField},
            {"path", {"state", "cursorVisibilityObserver"}}, {"value", touchpadIdleCursorObserver()},
            {"read", "Integer marker 1 replaces the exact observer object. An inline observer or scope mask bit 2 or 4 conflicts. No physical cursor or input conclusion."}};
}

inline constexpr char touchpadIdleExitReleaseField[] = "touchpadIdleExitReleaseV1";

inline const nlohmann::json& touchpadIdleExitRelease() {
    static const nlohmann::json value = {{"version", 1}, {"terminalAdmissionClosed", false},
        {"rounds", 0}, {"requiredConsecutiveCleanRounds", 3}, {"verified", false},
        {"checks", nlohmann::json::array()}, {"scope", touchpadScopeDefaults[3].scope},
        {"driverReceiptProven", false}, {"downstreamConsumptionProven", false}};
    return value;
}

inline void compactTouchpadInitialObject(const char* event, nlohmann::json& detail, const char* marker,
        const char* key, const nlohmann::json& (*initial)()) {
    if (!event || event[0] != 's' || std::string_view(event) != touchpadScopeEvent || !detail.is_object() ||
        detail.contains(marker) || detail.contains(touchpadScopeDefaultsField)) return;
    const auto site = detail.find("callSite"), state = detail.find("state");
    if (site == detail.end() || *site != touchpadScopeCallSite || state == detail.end() || !state->is_object()) return;
    const auto object = state->find(key);
    if (object == state->end()) return;
    try {
        if (!touchpadObserverMatches(*object, initial())) return;
        detail.emplace(marker, 1);
    } catch (const std::bad_alloc&) { return; }
    state->erase(object);
}

inline void compactTouchpadIdleExitRelease(const char* event, nlohmann::json& detail) {
    compactTouchpadInitialObject(event, detail, touchpadIdleExitReleaseField, "exitInputRelease", touchpadIdleExitRelease);
}

inline constexpr char touchpadIdleCursorContextField[] = "touchpadIdleCursorContextV1";

inline const nlohmann::json& touchpadIdleCursorContext() {
    static const nlohmann::json value = {{"version", 1}, {"capacity", 16}, {"total", 0}, {"gestures", 0},
        {"maxCapturesPerGesture", 2}, {"entries", nlohmann::json::array()}, {"scope", touchpadScopeDefaults[0].scope},
        {"cursorApiCallerProven", false}, {"windowIdentityHistorical", false}, {"windowTextRetained", false}};
    return value;
}

inline void compactTouchpadIdleCursorContext(const char* event, nlohmann::json& detail) {
    compactTouchpadInitialObject(event, detail, touchpadIdleCursorContextField, "cursorVisibilityContext", touchpadIdleCursorContext);
}

inline nlohmann::json touchpadIdleCursorContextGuide() {
    return {{"event", touchpadScopeEvent}, {"callSite", touchpadScopeCallSite}, {"field", touchpadIdleCursorContextField},
            {"path", {"state", "cursorVisibilityContext"}}, {"value", touchpadIdleCursorContext()},
            {"read", "Integer marker 1 replaces the exact initial object. Inline cursorVisibilityContext or scope mask bit 1 conflicts. No physical cursor or input conclusion."}};
}

inline nlohmann::json touchpadIdleExitReleaseGuide() {
    return {{"event", touchpadScopeEvent}, {"callSite", touchpadScopeCallSite}, {"field", touchpadIdleExitReleaseField},
            {"path", {"state", "exitInputRelease"}}, {"value", touchpadIdleExitRelease()},
            {"read", "Integer marker 1 replaces the exact initial object. Inline exitInputRelease or scope mask bit 8 conflicts. This is not an exit or release result."}};
}

inline constexpr char touchpadCursorPolicyField[] = "touchpadCursorPolicyV1";
inline constexpr unsigned touchpadCursorPolicyVersion = 19;
inline constexpr const char* touchpadCursorFalseDefaults[] = {
    "cursorDeckSoftwareCursorEnabled", "cursorDeckForceVisibleEnabled", "cursorDeckContactShapeBridgeEnabled"
};
inline constexpr std::pair<const char*, unsigned> touchpadCursorIntegerDefaults[] = {
    {"cursorDeckForceVisibleVersion", 3}, {"cursorDeckContactShapeBridgeVersion", 2},
    {"cursorDeckMoveSubmitOrderVersion", 1}, {"cursorDeckMotionGateVersion", 1},
    {"cursorHiddenQueryBudgetVersion", 1}, {"cursorSubmitOrderVersion", 1}, {"cursorDeckHandoffGraceMs", 0}
};

inline void compactTouchpadCursorPolicy(const char* event, nlohmann::json& detail) {
    if (!event || event[0] != 's' || std::string_view(event) != touchpadScopeEvent || !detail.is_object() ||
        detail.contains(touchpadCursorPolicyField)) return;
    const auto site = detail.find("callSite"), state = detail.find("state");
    if (site == detail.end() || !site->is_string() || site->get_ref<const std::string&>() != touchpadScopeCallSite ||
        state == detail.end() || !state->is_object()) return;
    const auto integerMatches = [&](const char* key, unsigned value) {
        const auto it = state->find(key);
        return it != state->end() && it->is_number_integer() && *it == value;
    };
    if (!integerMatches("cursorPolicyVersion", touchpadCursorPolicyVersion)) return;
    for (const auto* key : touchpadCursorFalseDefaults) {
        const auto it = state->find(key);
        if (it == state->end() || !it->is_boolean() || *it != false) return;
    }
    for (const auto& [key, value] : touchpadCursorIntegerDefaults) if (!integerMatches(key, value)) return;
    try { detail.emplace(touchpadCursorPolicyField, 1); }
    catch (const std::bad_alloc&) { return; }
    for (const auto* key : touchpadCursorFalseDefaults) state->erase(state->find(key));
    for (const auto& [key, value] : touchpadCursorIntegerDefaults) state->erase(state->find(key));
}

inline nlohmann::json touchpadCursorPolicyGuide() {
    auto defaults = nlohmann::json::object();
    for (const auto* key : touchpadCursorFalseDefaults) defaults[key] = false;
    for (const auto& [key, value] : touchpadCursorIntegerDefaults) defaults[key] = value;
    return {{"event", touchpadScopeEvent}, {"callSite", touchpadScopeCallSite}, {"field", touchpadCursorPolicyField},
            {"versionInState", touchpadCursorPolicyVersion}, {"defaultsInState", std::move(defaults)},
            {"read", "For integer marker 1 and state.cursorPolicyVersion integer 19, restore all defaults only if all omitted field names are absent in state. Missing marker or conflict leaves the original state untouched."}};
}
inline constexpr char touchpadEmptyCursorTraceField[] = "touchpadEmptyCursorTraceV1";
inline constexpr char touchpadCursorTraceKey[] = "cursorTransitionTrace";
inline constexpr std::array<const char*, 8> touchpadEmptyCursorPlacements{{
    "deckRaises", "lastRaisePredecessor", "lastRaiseTick", "setWindowPos", "setWindowPosFailures",
    "stackRaiseFailures", "stackRaises", "unchanged"
}};

inline void compactTouchpadEmptyCursorTrace(const char* event, nlohmann::json& detail) {
    if (!event || event[0] != 's' || std::string_view(event) != touchpadScopeEvent || !detail.is_object() ||
        detail.contains(touchpadEmptyCursorTraceField)) return;
    const auto site = detail.find("callSite"), state = detail.find("state");
    if (site == detail.end() || !site->is_string() || site->get_ref<const std::string&>() != touchpadScopeCallSite ||
        state == detail.end() || !state->is_object()) return;
    const auto trace = state->find(touchpadCursorTraceKey);
    if (trace == state->end() || !trace->is_object() || trace->size() != 5) return;
    const auto integerMatches = [](const nlohmann::json& node, const char* key, unsigned value) {
        const auto it = node.find(key);
        return it != node.end() && it->is_number_integer() && *it == value;
    };
    const auto entries = trace->find("entries"), placements = trace->find("placements");
    if (!integerMatches(*trace, "capacity", 64) || !integerMatches(*trace, "total", 0) ||
        !integerMatches(*trace, "evidenceVersion", 1) || entries == trace->end() || !entries->is_array() ||
        !entries->empty() || placements == trace->end() || !placements->is_object() ||
        placements->size() != touchpadEmptyCursorPlacements.size()) return;
    for (const auto* key : touchpadEmptyCursorPlacements) if (!integerMatches(*placements, key, 0)) return;
    try { detail.emplace(touchpadEmptyCursorTraceField, 1); }
    catch (const std::bad_alloc&) { return; }
    state->erase(trace);
}

inline nlohmann::json touchpadEmptyCursorTraceGuide() {
    auto placements = nlohmann::json::object();
    for (const auto* key : touchpadEmptyCursorPlacements) placements[key] = 0;
    return {{"event", touchpadScopeEvent}, {"callSite", touchpadScopeCallSite}, {"field", touchpadEmptyCursorTraceField},
            {"path", nlohmann::json::array({"state", touchpadCursorTraceKey})},
            {"value", {{"capacity", 64}, {"total", 0}, {"entries", nlohmann::json::array()},
                       {"evidenceVersion", 1}, {"placements", std::move(placements)}}},
            {"read", "For integer marker 1 and a state object without cursorTransitionTrace, restore the exact value at path and remove the marker. Missing marker or conflict leaves the original row unchanged. An empty trace does not prove that no cursor activity occurred."}};
}
} // namespace ymcc::logging
