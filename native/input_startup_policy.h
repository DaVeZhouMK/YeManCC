#pragma once
#include "controller_persona_settings.h"
#include <charconv>
#include <cmath>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <string_view>

namespace ymcc {
// Cold-start intent is independent of the input buttons' persisted live state.
inline nlohmann::json normalizeInputStartupPreferences(const nlohmann::json& raw) {
    std::string persona = "disabled", preset = "off";
    if (raw.is_object() && raw.contains("virtualGamepadPersona") && raw.at("virtualGamepadPersona").is_string()) {
        const auto value = raw.at("virtualGamepadPersona").get<std::string>();
        persona = controllerPersona::saved(value);
    }
    if (persona != "disabled" && raw.is_object() && raw.contains("gyroPreset") && raw.at("gyroPreset").is_string()) {
        const auto value = raw.at("gyroPreset").get<std::string>();
        if (value == "fps" || value == "racing" || value == "custom" || value == "steam") preset = value;
    }
    return {{"virtualGamepadPersona", persona}, {"gyroPreset", preset}};
}

// Same UI-snapshot -> durable-motion conversion as GyroMotionView.saveNow and
// gameInputOverride.gyroMotionParamsForPreset. Do not delete independent tuning.
inline nlohmann::json startupGyroPresetParams(const std::string& preset, const nlohmann::json& presets) {
    using nlohmann::json;
    json params;
    if (presets.is_object() && presets.contains(preset) && presets.at(preset).is_object()) {
        params = presets.at(preset);
    } else {
        params = {{"motionMode", "on"}, {"motionTrigger", ""}, {"innerDeadzone", 1},
                  {"antiDeadzone", 20}, {"autoCalibrate", true}};
        if (preset == "fps") {
            params.update(json{{"outputStick", "right"}, {"outputAxis", "xy"},
                               {"motionInput", "local-space"}, {"aimingSightsTrigger", ""}, {"gyroWeight", 1.3},
                               {"motionMode", "off"}, {"motionTrigger", "LT"}});
        } else if (preset == "racing") {
            params.update(json{{"outputStick", "left"}, {"outputAxis", "x"}, {"motionInput", "joystick-steering"}});
        } else if (preset == "steam") {
            params["motionInput"] = "local-space";
        }
    }
    const std::string mode = params.contains("motionMode") && params.at("motionMode").is_string()
        ? params.at("motionMode").get<std::string>() : "on";
    std::string trigger = params.contains("motionTrigger") && params.at("motionTrigger").is_string()
        ? params.at("motionTrigger").get<std::string>() : "";
    const auto start = trigger.find_first_not_of(" \t\r\n");
    trigger = start == std::string::npos ? "" : trigger.substr(start, trigger.find_last_not_of(" \t\r\n") - start + 1);
    // Preset tuning cannot replace the physical sensor or its calibration on first boot.
    for (const auto* key : {"gyroMode", "provider", "calibrationId", "calibration", "controllerSensorIndex",
                            "closure", "revision", "schemaVersion", "unit", "presets", "virtualPadLink"})
        params.erase(key);
    params["motionMode"] = mode == "suppress" ? "on" : mode;
    params["motionTrigger"] = mode == "on" ? json(nullptr) : json(trigger.empty() ? "LT" : trigger);
    if (preset == "steam") {
        params["motionMode"] = "off";
        params["motionTrigger"] = nullptr;
        params["aimingSightsTrigger"] = nullptr;
    }
    return params;
}

// Pure transaction preparation: caller owns the settings mutex and durable write.
// Same-session calls are no-ops (renderer reload/wake must not replay boot intent).
inline nlohmann::json initializeInputStartup(const nlohmann::json& savedInput,
                                             const nlohmann::json& startup,
                                             const std::string& session,
                                             bool applyPreferences = true) {
    using nlohmann::json;
    if (session.empty()) throw std::runtime_error("startup-input-session-empty");
    auto input = savedInput.is_object() ? savedInput : json::object();
    controllerPersona::migrateSavedInput(input);
    if (input.contains("startupAppliedSession") && input.at("startupAppliedSession") == session) return input;
    long long revision = 0;
    if (input.contains("revision")) {
        const auto& value = input.at("revision");
        if (!value.is_number_integer() || value < 0 || value >= 9007199254740991LL)
            throw std::runtime_error("startup-input-revision-invalid");
        revision = value.get<long long>();
    }
    if (applyPreferences) {
        const auto preferences = normalizeInputStartupPreferences(startup);
        const auto persona = preferences.at("virtualGamepadPersona").get<std::string>();
        const auto preset = preferences.at("gyroPreset").get<std::string>();
        const bool padEnabled = persona != "disabled", gyroEnabled = padEnabled && preset != "off";
        auto target = input.contains("outputTarget") && input.at("outputTarget").is_object()
            ? input.at("outputTarget") : json::object();
        auto motion = input.contains("gyroMotion") && input.at("gyroMotion").is_object()
            ? input.at("gyroMotion") : json::object();
        if (gyroEnabled) {
            const auto presets = motion.contains("presets") ? motion.at("presets") : json(nullptr);
            motion.update(startupGyroPresetParams(preset, presets));
            // A stored preset is parameter memory, never a second boot authority.
            if (!presets.is_null()) motion["presets"] = presets;
            motion["preset"] = preset;
            motion["activePreset"] = preset;
            motion["outputMode"] = "virtual-stick";
        }
        motion["enabled"] = gyroEnabled;
        motion.erase("gyroMode");
        if (!target.contains("persona") || target["persona"] != persona) target["descriptorHash"] = nullptr;
        target["persona"] = persona;
        target["buttonMappingEnabled"] = padEnabled;
        target["gyroEnabled"] = gyroEnabled;
        input["outputTarget"] = target;
        input["gyroMotion"] = motion;
    }
    input["gameOverride"] = nullptr; // previous native session cannot own this baseline
    input["startupAppliedSession"] = session;
    input["schemaVersion"] = 1;
    input["revision"] = revision + 1;
    // Cold-start initialization is NOT a Host ACK/T10 proof. A later frontend CAS
    // computes its canonical hash; never keep stale applied/acknowledged claims.
    for (const auto* field : {"appliedRevision", "appliedConfigHash", "pendingConfigHash",
                              "hostAcknowledgedRevision", "hostAcknowledgedConfigHash"}) input[field] = nullptr;
    input["applyStatus"] = "unknown";
    return input;
}

// Resolve the saved scene before the first native input consumer. startupDesired
// is only the materialized next-boot cache when a four-mode document exists.
// In particular, v1's exact factory SD recipe must not run once before the
// renderer retires it under v2. User-edited modules and future versions survive.
// Only validate fields consumed before the renderer starts. An invalid intent
// must not quietly fall through to an older startupDesired/persona cache.
inline void validateBootModeInputStartup(const nlohmann::json& modes) {
    using nlohmann::json;
    if (modes.is_null() || (modes.is_object() && modes.empty())) return;
    const auto reject = [] { throw std::runtime_error("boot-mode-startup-data-invalid"); };
    if (!modes.is_object() || modes.value("schema", json(nullptr)) != 1) reject();
    const auto objectAt = [&](const json& value, const char* key) -> json {
        if (!value.contains(key)) return json::object();
        if (!value.at(key).is_object()) reject();
        return value.at(key);
    };
    if (modes.contains("bootEnabled") && !modes.at("bootEnabled").is_boolean()) reject();
    for (const auto* field : {"boot", "current"}) {
        const auto id = modes.value(field, json("global"));
        if (id != "global" && id != "xbox" && id != "steam" && id != "xbox-steam") reject();
    }
    const auto checkedRevision = [&](const json& revision) {
        if (!revision.is_number()) reject();
        const double value = revision.get<double>();
        if (!std::isfinite(value) || value < 0 || std::floor(value) != value || value > 9007199254740991.0) reject();
        return value;
    };
    const auto revision = checkedRevision(modes.value("revision", json(0)));
    // Preparation may describe an older revision after a template save, but
    // it must still identify the selected mode and enable state.
    if (modes.contains("preparation")) {
        const auto& preparation = modes.at("preparation");
        if (!preparation.is_object() || preparation.value("schema", json(nullptr)) != 1 ||
            !modes.contains("boot") || preparation.value("mode", json(nullptr)) != modes.at("boot") ||
            preparation.value("enabled", json(nullptr)) != modes.value("bootEnabled", json(true)) ||
            checkedRevision(preparation.value("revision", json(nullptr))) > revision) reject();
        // Keep receipt admission aligned with the renderer before applying boot input.
        const auto status = preparation.value("status", json(nullptr));
        if (status != "preparing" && status != "prepared" && status != "partial") reject();
        if (!preparation.contains("observedBoot")) reject();
        const auto& boot = preparation.at("observedBoot");
        if (!boot.is_null()) {
            if (!boot.is_string()) reject();
            const auto& text = boot.get_ref<const std::string&>();
            size_t utf16Length = 0;
            for (unsigned char byte : text) {
                if ((byte & 0xc0) != 0x80) ++utf16Length;
                if ((byte & 0xf8) == 0xf0) ++utf16Length;
            }
            if (utf16Length == 0 || utf16Length > 500) reject();
        }
        const auto steps = objectAt(preparation, "steps");
        if (steps.size() != 5) reject();
        const bool global = modes.at("boot") == "global";
        const bool enabled = preparation.at("enabled") == true;
        for (const auto* step : {"legacyMouse", "windows", "steam", "audioStartup", "frameStartup"}) {
            const auto row = objectAt(steps, step);
            const auto state = row.value("state", json(nullptr));
            const std::string name(step);
            if (state != "waiting" && state != "requested" && state != "confirmed" && state != "failed" && state != "skipped") reject();
            if ((row.contains("detail") && !row.at("detail").is_string()) ||
                (row.contains("observed") && !row.at("observed").is_object()) ||
                (state == "skipped" && (!global || name == "steam")) ||
                (status == "prepared" && state != "confirmed" && state != "skipped")) reject();
            if (state != "confirmed") continue;
            const auto observed = objectAt(row, "observed");
            if (observed.empty()) reject();
            if (name == "legacyMouse") {
                const auto state = observed.value("legacyJoyxoff", json(nullptr));
                if (state != "removed" && state != "not-present-or-unrelated-preserved") reject();
            } else if (name == "windows") {
                const bool xbox = enabled && (modes.at("boot") == "xbox" || modes.at("boot") == "xbox-steam");
                if (global || observed.value("startupValue", json(nullptr)) != (xbox ? 1 : 0) ||
                    observed.value("homeApp", json(nullptr)) != (xbox ? "Microsoft.GamingApp_8wekyb3d8bbwe!Microsoft.Xbox.App" : "") ||
                    !observed.contains("deviceForm")) reject();
                const auto& deviceForm = observed.at("deviceForm");
                if ((!deviceForm.is_null() && checkedRevision(deviceForm) > 0xffffffffu) || (enabled && deviceForm != 46)) reject();
            } else if (name == "steam") {
                const bool on = enabled && (modes.at("boot") == "steam" || modes.at("boot") == "xbox-steam");
                const auto service = objectAt(observed, "service");
                const auto file = objectAt(observed, "file");
                if (observed.value("known", json(nullptr)) != true || observed.value("enabled", json(nullptr)) != on ||
                    observed.value("conflict", json(nullptr)) != false ||
                    observed.value("command", json(nullptr)) != (on ? "recognized" : "empty-or-absent") ||
                    file.value("known", json(nullptr)) != true || file.value("exists", json(nullptr)) != on ||
                    file.value("canonical", json(nullptr)) != on ||
                    ((checkedRevision(file.value("bytes", json(nullptr))) != 0) != on) ||
                    (on && file.value("encoding", json(nullptr)) != "utf-8")) reject();
                for (const auto* flag : {"known", "installed", "automatic", "running"}) {
                    const auto value = service.value(flag, json(nullptr));
                    if (!value.is_boolean() || (on && value != true)) reject();
                }
            } else if (name == "frameStartup" && observed.value("verification", json(nullptr)) == "common-startup-readback") {
                if (!observed.value("enabled", json(nullptr)).is_boolean()) reject();
            } else if (observed.value("enabled", json(nullptr)) != false ||
                observed.value("verification", json(nullptr)) != (name == "audioStartup" ? "startup-shortcut-readback" : "startup-file-readback")) reject();
        }
    }
    const auto validate = [&](const json& snapshot) {
        const auto input = objectAt(snapshot, "input");
        if (input.contains("persona")) {
            const auto& persona = input.at("persona");
            if (persona != "disabled" && persona != "elite" && persona != "steamdeck" && persona != "dualsense-edge") reject();
        }
        const auto motion = objectAt(objectAt(snapshot, "gyro"), "motion");
        if (motion.contains("enabled") && !motion.at("enabled").is_boolean() && !motion.at("enabled").is_null()) reject();
        for (const auto* key : {"preset", "activePreset"}) if (motion.contains(key) && !motion.at(key).is_null()) {
            const auto& preset = motion.at(key);
            if (preset != "fps" && preset != "racing" && preset != "custom" && preset != "steam" && preset != "off") reject();
        }
    };
    validate(objectAt(modes, "global"));
    const auto scenes = objectAt(modes, "scenes");
    for (const auto* id : {"xbox", "steam", "xbox-steam"}) validate(objectAt(objectAt(scenes, id), "overrides"));
}
inline nlohmann::json bootModeInputStartupPreferences(const nlohmann::json& modes) {
    using nlohmann::json;
    validateBootModeInputStartup(modes);
    if (!modes.is_object() || modes.value("schema", json(nullptr)) != 1)
        return normalizeInputStartupPreferences(json::object());
    const auto objectAt = [](const json& value, const char* key) -> json {
        const auto it = value.is_object() ? value.find(key) : value.end();
        return it != value.end() && it->is_object() ? *it : json::object();
    };
    const auto global = objectAt(modes, "global");
    // Missing intent defaults to physical input, never a previous mode's mirror.
    auto input = json{{"persona", "disabled"}};
    auto motion = json{{"enabled", false}};
    input.update(objectAt(global, "input"), true);
    motion.update(objectAt(objectAt(global, "gyro"), "motion"), true);
    const auto selected = modes.value("bootEnabled", json(nullptr)) == false ? json("global") : modes.value("boot", json(nullptr));
    if (selected == "xbox" || selected == "steam" || selected == "xbox-steam") {
        const auto scene = objectAt(objectAt(modes, "scenes"), selected.get<std::string>().c_str());
        const auto own = objectAt(scene, "overrides");
        const auto ownInput = objectAt(own, "input");
        const auto version = modes.value("controllerDefaultsVersion", json(nullptr));
        const auto number = version.is_number() ? version.get<double>() : 0.0;
        const bool legacy = !std::isfinite(number) || std::floor(number) != number || number < 2 || number > 9007199254740991.0;
        const json oldFactory = {{"persona", "steamdeck"}, {"mouse", "steamdeck"},
            {"outputTarget", {{"persona", "steamdeck"}, {"buttonMappingEnabled", true}}}};
        if (!(legacy && ownInput == oldFactory)) input.update(ownInput, true);
        motion.update(objectAt(objectAt(own, "gyro"), "motion"), true);
    }
    const auto persona = input.value("persona", json("disabled"));
    const bool gyro = motion.value("enabled", json(nullptr)) == true;
    auto preset = motion.value("activePreset", json(nullptr));
    if (preset.is_null()) preset = motion.value("preset", json(nullptr));
    if (preset.is_null()) preset = "custom";
    return normalizeInputStartupPreferences({{"virtualGamepadPersona", persona},
        {"gyroPreset", gyro ? preset : json("off")}});
}

inline bool isLegacyInputStartupBoot(const nlohmann::json& value) {
    if (!value.is_string()) return false;
    std::string_view identity = value.get_ref<const std::string&>();
    constexpr std::string_view prefix = "windows-loader-v1|";
    if (!identity.starts_with(prefix)) return false;
    identity.remove_prefix(prefix.size());
    if (identity.size() < 40 || identity.size() > 49 ||
        identity[0] != '{' || identity[37] != '}' || identity[38] != '|') return false;
    for (std::size_t i = 1; i < 37; ++i) {
        const char c = identity[i];
        if (i == 9 || i == 14 || i == 19 || i == 24) {
            if (c != '-') return false;
        } else if (!((c >= '0' && c <= '9') || (c >= 'A' && c <= 'F') || (c >= 'a' && c <= 'f'))) return false;
    }
    std::uint32_t sequence = 0;
    const auto end = identity.data() + identity.size();
    const auto parsed = std::from_chars(identity.data() + 39, end, sequence);
    return parsed.ec == std::errc{} && parsed.ptr == end;
}

// The process identity still retires dead game/Host owners. Only a new confirmed
// Windows boot may consume the next scene's input preferences. Never infer that
// boundary from a PID, wall clock, renderer reload, wake, or unknown identity.
inline nlohmann::json initializeBootModeInputStartup(nlohmann::json document,
                                                    const std::string& session,
                                                    const std::string& boot,
                                                    nlohmann::json* decision = nullptr) {
    using nlohmann::json;
    if (!document.is_object()) throw std::runtime_error("startup-settings-invalid");
    const auto input = document.value("input", json::object());
    auto startup = document.value("startupDesired", json::object());
    if (!startup.is_object()) startup = json::object();
    auto extensions = document.value("extensions", json::object());
    if (!extensions.is_object()) extensions = json::object();
    const auto modes = extensions.value("bootModes", json::object());
    const bool configured = modes.is_object() && modes.value("schema", json(nullptr)) == 1;
    const auto preferences = bootModeInputStartupPreferences(modes);
    const bool reconciled = normalizeInputStartupPreferences(startup) != preferences;
    if (configured) {
        startup.update(preferences);
        document["startupDesired"] = startup;
    }
    const auto previousBoot = input.is_object() ? input.value("startupAppliedBoot", json(nullptr)) : json(nullptr);
    const auto previousSession = input.is_object() ? input.value("startupAppliedSession", json(nullptr)) : json(nullptr);
    // An explicit scene save records the Windows boot where it was selected.
    // That receipt is already a boundary: the next boot must consume its input
    // even if an older native build never wrote input.startupAppliedBoot.
    const auto selectionBoot = extensions.value("bootModesAppliedBoot", json(nullptr));
    const bool haveSelectionBoot = selectionBoot.is_string() && !selectionBoot.get_ref<const std::string&>().empty();
    // A v1 loader tuple cannot prove which boot an old draft belongs to. Anchor
    // once on upgrade, keeping output off. Explicit selection in this build
    // records v2; the very next reboot must consume that configured preset.
    // Native v1 could persist input startup before the renderer claimed the scene.
    // A known selection takes precedence over that earlier input observation.
    const auto& migrationSource = haveSelectionBoot ? selectionBoot : previousBoot;
    const bool identityUpgrade = configured && boot.rfind("windows-volatile-v2|", 0) == 0 &&
        (haveSelectionBoot ? selectionBoot.get_ref<const std::string&>().rfind("windows-loader-v1|", 0) == 0
                           : isLegacyInputStartupBoot(previousBoot));
    if (identityUpgrade) {
        extensions["bootModesIdentityMigration"] = {{"from", migrationSource}, {"to", boot}, {"policy", "preserve-current-until-next-boot"}};
        extensions["bootModesAppliedBoot"] = boot;
    }
    // Anchor only truly unobserved legacy installs, not a known next-boot choice.
    const bool migration = configured && !haveSelectionBoot && (!previousBoot.is_string() || previousBoot.get<std::string>().empty()) && previousSession.is_string() &&
        !previousSession.get<std::string>().empty();
    const bool claimed = !boot.empty() && extensions.value("bootModesAppliedBoot", json(nullptr)) == boot;
    // Only an unconsumed Windows boot may select a saved controller. A new
    // process must not inherit the previous process's live output, even when
    // the renderer did not finish claiming the scene before it exited.
    const bool resetRuntime = configured && (boot.empty() || migration || previousBoot == boot || claimed);
    if (decision) {
        try {
            const auto selected = configured ? modes.value("boot", json(nullptr)) : json(nullptr);
            const bool validMode = selected == "global" || selected == "xbox" || selected == "steam" || selected == "xbox-steam";
            *decision = {{"schema", 1}, {"configured", configured},
                {"source", configured ? "four-mode-startup" : "physical-default"},
                {"selectedMode", validMode ? selected : json(nullptr)},
                {"effectiveMode", configured && modes.value("bootEnabled", json(true)) != false && validMode ? selected : json("global")},
                {"bootEnabled", configured && (!modes.contains("bootEnabled") || modes.at("bootEnabled").is_boolean()) ? modes.value("bootEnabled", json(true)) : json(nullptr)},
                {"revision", configured && modes.contains("revision") && modes.at("revision").is_number_integer() ? modes.at("revision") : json(nullptr)},
                {"requestedPersona", preferences.at("virtualGamepadPersona")},
                {"requestedGyroPreset", preferences.at("gyroPreset")},
                {"startupPreferencesReconciled", reconciled},
                {"selectionBootMatchesObserved", claimed}, {"inputBootMatchesObserved", !boot.empty() && previousBoot == boot},
                {"identityUpgrade", identityUpgrade}, {"legacyAnchor", migration},
                {"action", previousSession == session ? "preserve-same-process" :
                    resetRuntime ? "reset-runtime-output" : "apply-startup-preferences"},
                {"scope", "settings-decision-only;not-host-start-or-game-consumption-proof"}};
        } catch (...) { /* Optional evidence must never change startup behavior. */ }
    }
    auto next = initializeInputStartup(input, resetRuntime ? json::object() : preferences, session);
    if (previousSession != session) {
        if (resetRuntime) next["startupRuntimeOff"] = true;
        else next.erase("startupRuntimeOff");
    }
    if (!boot.empty()) next["startupAppliedBoot"] = boot;
    // Unknown observations must not make a previous boot's result look current.
    next["startupObservedBoot"] = boot.empty() ? json(nullptr) : json(boot);
    document["input"] = std::move(next);
    if ((migration || identityUpgrade) && !boot.empty()) {
        extensions["bootModesAppliedBoot"] = boot;
        // The renderer must not repair this deliberate anchor as an old disabled-scene claim.
        extensions["bootModesDeferredBoot"] = boot;
        document["extensions"] = std::move(extensions);
    }
    return document;
}
}
