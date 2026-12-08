#pragma once
#include "game_input_override.h"
#include "controller_persona.h"
#include <string>
#include <utility>

namespace ymcc {
using InputShortcutJson = nlohmann::json;
inline bool inputShortcutGyroPreset(const std::string& preset) {
    return preset == "fps" || preset == "racing" || preset == "custom" || preset == "steam";
}
inline bool inputShortcutPadPreset(const std::string& preset) {
    // Match the reachable controller-page personas; do not re-expose legacy targets.
    return controllerPersona::currentOutput(preset);
}
inline constexpr char kInputShortcutGyroPower[] = "input.gyroPower";
inline bool inputShortcutGyroAction(const std::string& action) {
    return action == "input.gyroToggle" || action == kInputShortcutGyroPower;
}
inline bool inputShortcutAction(const std::string& action) {
    return inputShortcutGyroAction(action) || action == "input.virtualGamepadToggle";
}
inline bool inputShortcutPreset(const std::string& action, const std::string& preset) {
    return (action == kInputShortcutGyroPower && preset.empty()) ||
        (action == "input.gyroToggle" && inputShortcutGyroPreset(preset)) ||
        (action == "input.virtualGamepadToggle" && inputShortcutPadPreset(preset));
}
inline InputShortcutJson inputShortcutObject(const InputShortcutJson& input, const char* key) {
    const auto item = input.is_object() ? input.find(key) : input.end();
    return item != input.end() && item->is_object() ? *item : InputShortcutJson::object();
}
inline bool inputShortcutBool(const InputShortcutJson& input, const char* key, bool fallback = false) {
    const auto item = input.is_object() ? input.find(key) : input.end();
    return item != input.end() && item->is_boolean() ? item->get<bool>() : fallback;
}
inline std::string inputShortcutString(const InputShortcutJson& input, const char* key, const char* fallback = "") {
    const auto item = input.is_object() ? input.find(key) : input.end();
    return item != input.end() && item->is_string() ? item->get<std::string>() : fallback;
}
// A rule-only revision/ACK is not a new owner. Explicit target/motion edits,
// game A -> B, dedicated-profile changes, or exit to global clear the temporary switch.
inline InputShortcutJson inputShortcutContext(const InputShortcutJson& input, const std::string& session) {
    const auto& base = effectiveGameInputView(input, session);
    auto target = inputShortcutObject(base, "outputTarget");
    auto motion = inputShortcutObject(base, "gyroMotion");
    target.erase("revision"); motion.erase("revision");
    return {{"session", session}, {"owner", gameInputOverrideActive(input, session)
        ? input.at("gameOverride").at("identity").get<std::string>() : "global"},
        {"outputTarget", target}, {"gyroMotion", motion}};
}
inline InputShortcutJson inputShortcutGyroParams(const InputShortcutJson& motion, const std::string& preset) {
    auto presets = inputShortcutObject(motion, "presets");
    auto stored = presets.find(preset);
    auto params = stored != presets.end() && stored->is_object() ? *stored : InputShortcutJson::object();
    if (stored == presets.end() || !stored->is_object()) {
        // Same defining defaults as the gyro page and dedicated-game overlay.
        params = {{"motionMode", "on"}, {"motionTrigger", ""}, {"innerDeadzone", 1},
            {"antiDeadzone", 20}, {"autoCalibrate", true}};
        if (preset == "fps") {
            params["outputStick"] = "right"; params["outputAxis"] = "xy";
            params["motionInput"] = "local-space"; params["aimingSightsTrigger"] = "";
            params["motionMode"] = "off"; params["motionTrigger"] = "LT";
            params["gyroWeight"] = 1.3;
        } else if (preset == "racing") {
            params["outputStick"] = "left"; params["outputAxis"] = "x";
            params["motionInput"] = "joystick-steering";
        } else if (preset == "steam") params["motionInput"] = "local-space";
    }
    const auto mode = inputShortcutString(params, "motionMode", "on");
    const auto trigger = inputShortcutString(params, "motionTrigger");
    params.erase("gyroMode");
    params["motionMode"] = mode == "suppress" ? "on" : mode;
    params["motionTrigger"] = mode == "on" ? InputShortcutJson(nullptr) : InputShortcutJson(trigger.empty() ? "LT" : trigger);
    if (preset == "steam") {
        params["motionMode"] = "off";
        params["motionTrigger"] = nullptr;
        params["aimingSightsTrigger"] = nullptr;
    }
    return params;
}
// Explicit linked opening shares the gyro page's selected-preset transaction.
// A valid legacy top-level trigger is preserved when no preset bank exists.
inline InputShortcutJson inputShortcutLinkedGyroMotion(InputShortcutJson motion) {
    auto preset = inputShortcutString(motion, "activePreset");
    if (!inputShortcutGyroPreset(preset)) preset = inputShortcutString(motion, "preset");
    if (!inputShortcutGyroPreset(preset)) preset = "fps";
    const auto presets = inputShortcutObject(motion, "presets");
    const auto stored = presets.find(preset);
    const auto mode = inputShortcutString(motion, "motionMode");
    const auto trigger = inputShortcutString(motion, "motionTrigger");
    const bool configured = mode == "on" || ((mode == "off" || mode == "toggle") &&
        trigger.find_first_not_of(" \t\r\n") != std::string::npos);
    if ((stored != presets.end() && stored->is_object()) || !configured)
        motion.update(inputShortcutGyroParams(motion, preset));
    if (preset == "steam") {
        motion["motionMode"] = "off";
        motion["motionTrigger"] = nullptr;
        motion["aimingSightsTrigger"] = nullptr;
    }
    motion["preset"] = preset; motion["activePreset"] = preset;
    motion["enabled"] = true; motion["outputMode"] = "virtual-stick";
    return motion;
}
struct InputShortcutToggleResult {
    bool ok = false;
    bool enabled = false;
    std::string reason;
    InputShortcutJson effective = InputShortcutJson::object();
};
// In-process intent only. Never writes settings, remembered presets, startup
// intent, or gameOverride. The host's existing neutral/persona transition path
// consumes effective(), exactly as it consumes the dedicated-game overlay.
class InputShortcutRuntime {
    InputShortcutJson context_ = nullptr;
    InputShortcutJson target_ = nullptr;
    InputShortcutJson motion_ = nullptr;
    // context_ owns canonical objects from inputShortcutContext. Compare the
    // live object as if its top-level revision were erased, without cloning it.
    static bool sectionMatches(const InputShortcutJson& saved, const InputShortcutJson& base, const char* key) {
        const auto live = base.find(key);
        if (live == base.end() || !live->is_object()) return saved.empty();
        auto expected = saved.begin();
        for (auto field = live->begin(); field != live->end(); ++field) {
            if (field.key() == "revision") continue;
            if (expected == saved.end() || expected.key() != field.key() || !(*expected == *field)) return false;
            ++expected;
        }
        return expected == saved.end();
    }
    bool contextMatches(const InputShortcutJson& input, const InputShortcutJson& base, const std::string& session) const {
        const auto& storedOwner = context_.at("owner").get_ref<const std::string&>();
        if (context_.at("session").get_ref<const std::string&>() != session) return false;
        if (gameInputOverrideActive(input, session)) {
            if (storedOwner != input.at("gameOverride").at("identity").get_ref<const std::string&>()) return false;
        } else if (storedOwner != "global") return false;
        return sectionMatches(context_.at("outputTarget"), base, "outputTarget") &&
            sectionMatches(context_.at("gyroMotion"), base, "gyroMotion");
    }
    template<class BeforeClear>
    bool revalidate(const InputShortcutJson& input, const InputShortcutJson& base,
                    const std::string& session, BeforeClear beforeClear) {
        if (active() && !contextMatches(input, base, session)) {beforeClear();clear();}
        return active();
    }
public:
    bool active() const { return !context_.is_null(); }
    void clear() { context_ = nullptr; target_ = nullptr; motion_ = nullptr; }
    template<class BeforeClear=void(*)()>
    InputShortcutJson effective(const InputShortcutJson& input, const std::string& session,
                                BeforeClear beforeClear=+[]{}) {
        const auto& base = effectiveGameInputView(input, session);
        auto result = base;
        if (revalidate(input, base, session, beforeClear)) {
            result["outputTarget"] = target_;
            result["gyroMotion"] = motion_;
        }
        return result;
    }
    bool steamDeckTargetEnabled(const InputShortcutJson& input, const std::string& session) const {
        const auto& base = effectiveGameInputView(input, session);
        const auto saved = base.find("outputTarget");
        const auto* target = active() && contextMatches(input, base, session) ? &target_ :
            (saved != base.end() ? &*saved : nullptr);
        if (!target || !target->is_object()) return false;
        const auto persona = target->find("persona");
        return persona != target->end() && persona->is_string() &&
            persona->get_ref<const std::string&>() == "steamdeck" &&
            (inputShortcutBool(*target, "buttonMappingEnabled") || inputShortcutBool(*target, "gyroEnabled"));
    }
    InputShortcutToggleResult toggle(const InputShortcutJson& input, const std::string& session,
        const std::string& action, const std::string& preset, const InputShortcutJson& expectedContext = nullptr) {
        if (!inputShortcutPreset(action, preset)) return {false, false, "invalid-action-or-preset", {}};
        const auto context = inputShortcutContext(input, session);
        // A queued key from an old game/configuration must not switch the next owner.
        if (!expectedContext.is_null() && context != expectedContext) return {false, false, "owner-or-config-changed", {}};
        auto current = effective(input, session);
        auto target = inputShortcutObject(current, "outputTarget");
        auto motion = inputShortcutObject(current, "gyroMotion");
        bool enable = false;
        if (inputShortcutGyroAction(action)) {
            enable = !(inputShortcutBool(target, "gyroEnabled") && inputShortcutBool(motion, "enabled"));
            if (enable) {
                const auto persona = inputShortcutString(target, "persona", "disabled");
                if (action == kInputShortcutGyroPower && !controllerPersona::currentOutput(persona))
                    return {false, false, "gyro-output-persona-required", {}};
                if (!controllerPersona::current(persona)) return {false, false, "invalid-output-persona", {}};
                if (action != kInputShortcutGyroPower) {
                    motion.update(inputShortcutGyroParams(motion, preset));
                    motion["preset"] = preset; motion["activePreset"] = preset;
                }
                motion["outputMode"] = "virtual-stick";
            }
            target["gyroEnabled"] = enable; motion["enabled"] = enable;
        } else {
            enable = !(controllerPersona::currentOutput(inputShortcutString(target, "persona", "disabled")) &&
                (inputShortcutBool(target, "buttonMappingEnabled") || inputShortcutBool(target, "gyroEnabled")));
            const std::string nextPersona = enable ? preset : "disabled";
            if (inputShortcutString(target, "persona", "disabled") != nextPersona) target["descriptorHash"] = nullptr;
            target["persona"] = nextPersona;
            target["buttonMappingEnabled"] = enable;
            // Closing the target always stops gyro, matching the controller page.
            // Opening respects the user's existing virtualPadLink preference.
            if (!enable || inputShortcutBool(motion, "virtualPadLink", true)) {
                target["gyroEnabled"] = enable; motion["enabled"] = enable;
                if (enable) motion = inputShortcutLinkedGyroMotion(std::move(motion));
            }
        }
        context_ = context; target_ = std::move(target); motion_ = std::move(motion);
        current["outputTarget"] = target_; current["gyroMotion"] = motion_;
        return {true, enable, "runtime-only", std::move(current)};
    }
};
}
