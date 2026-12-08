// Pure configuration/runtime selftest. No IPC, hardware or user settings access.
#include "../native/input_shortcut_toggle.h"
#include "../native/virtual_recovery_intent.h"
#include <iostream>
#include <stdexcept>
#include <vector>
using nlohmann::json;
int main() {
    int passed = 0;
    auto check = [&](bool condition, const std::string& name) {
        if (!condition) throw std::runtime_error(name);
        ++passed; std::cout << "PASS " << name << '\n';
    };
    try {
        const json base = {
            {"revision", 7},
            {"outputTarget", {{"persona", "disabled"}, {"buttonMappingEnabled", false},
                {"gyroEnabled", false}, {"futureTarget", 42}}},
            {"gyroMotion", {{"enabled", false}, {"preset", "custom"}, {"activePreset", "custom"},
                {"virtualPadLink", true}, {"gyroMultiplier", 2}, {"futureMotion", 81},
                {"presets", {{"fps", {{"motionMode", "suppress"}, {"motionTrigger", "LT"}, {"gyroMultiplier", 1.1}}},
                    {"racing", {{"motionMode", "on"}, {"gyroMultiplier", 1.8}}},
                    {"custom", {{"motionMode", "toggle"}, {"motionTrigger", "RT"}, {"gyroMultiplier", 2.3}}},
                    {"steam", {{"motionMode", "on"}, {"gyroMultiplier", 1.4}}}}}}},
            {"futureInput", {{"keep", true}}}
        };
        const json overlay = {
            {"identity", "101:1001:a.exe"}, {"sessionId", "owner-session"},
            {"outputTarget", {{"persona", "steamdeck"}, {"buttonMappingEnabled", true}, {"gyroEnabled", true}}},
            {"gyroMotion", {{"enabled", true}, {"gyroMultiplier", 99},
                {"presets", {{"fps", {{"gyroMultiplier", 99}}}}}}}
        };
        std::vector<json> overlays = {overlay, nullptr, false, 42, "legacy", json::array({overlay}), json::object()};
        {
            const std::string session = "owner-session";
            std::vector<json> inputs = {base, json::object(), { {"gyroMotion", {{"revision", 1}}} },
                { {"outputTarget", "malformed"}, {"gyroMotion", json::array()} }};
            unsigned comparisons = 0;
            for (const auto& seed : inputs) {
                ymcc::InputShortcutRuntime runtime;
                const auto on = runtime.toggle(seed, session, "input.virtualGamepadToggle", "steamdeck");
                if (!on.ok || !on.enabled) throw std::runtime_error("Could not arm Deck guard test");
                std::vector<json> probes = {seed, nullptr, json::array({seed}), base, json::object()};
                auto revision = seed;
                revision["revision"] = 99;
                probes.push_back(revision);
                auto withLegacyOwner = seed; withLegacyOwner["gameOverride"] = overlay;
                probes.push_back(withLegacyOwner);
                for (const char* section : {"outputTarget", "gyroMotion"}) {
                    auto changed = seed; changed.erase(section); probes.push_back(changed);
                    changed[section] = true; probes.push_back(changed);
                    changed[section] = { {"revision", { {"ignored", true} }} }; probes.push_back(changed);
                    changed[section]["newKey"] = json::array({1, "x"}); probes.push_back(changed);
                    changed = seed;
                    if (changed.contains(section) && changed[section].is_object()) {
                        changed[section]["revision"] = 3; probes.push_back(changed);
                        changed[section]["futureNested"] = {{"revision", 3}}; probes.push_back(changed);
                    }
                }
                auto numeric = base; numeric["gyroMotion"]["gyroMultiplier"] = 2.0; probes.push_back(numeric);
                auto owned = seed; owned["outputTarget"] = {{"persona", "steamdeck"}, {"gyroEnabled", true}};
                probes.push_back(owned);
                for (const auto& probe : probes) for (const auto& liveSession : {session, std::string("new-owner")}) {
                    const auto matches = ymcc::inputShortcutContext(seed, session) == ymcc::inputShortcutContext(probe, liveSession);
                    ymcc::InputShortcutRuntime inactive;
                    const bool expected = matches || inactive.steamDeckTargetEnabled(probe, liveSession);
                    if (runtime.steamDeckTargetEnabled(probe, liveSession) != expected || !runtime.active())
                        throw std::runtime_error("Borrowed Deck guard diverged from canonical context comparison");
                    auto materializer = runtime;
                    unsigned retired = 0;
                    const auto beforeClear = [&] {
                        if (!materializer.active()) throw std::runtime_error("Retirement hook ran after clearing state");
                        ++retired;
                    };
                    if (matches && !probe.is_object() && !probe.is_null()) {
                        // The canonical contexts can match but the output cannot
                        // accept named keys. Preserve the original JSON exception.
                        bool rejected = false;
                        try { (void)materializer.effective(probe, liveSession, beforeClear); }
                        catch (const json::type_error& error) { rejected = error.id == 305; }
                        if (!rejected || !materializer.active() || retired)
                            throw std::runtime_error("Malformed matching input changed the effective output failure boundary");
                        ++comparisons;
                        continue;
                    }
                    const auto effective = materializer.effective(probe, liveSession, beforeClear);
                    auto expectedEffective = ymcc::effectiveGameInput(probe, liveSession);
                    if (matches) {
                        expectedEffective["outputTarget"] = on.effective.at("outputTarget");
                        expectedEffective["gyroMotion"] = on.effective.at("gyroMotion");
                    }
                    if (effective != expectedEffective || materializer.active() != matches || retired != (matches ? 0u : 1u))
                        throw std::runtime_error("Runtime settings or retirement diverged from canonical context comparison");
                    ++comparisons;
                }
            }
            check(comparisons != 0, "Deck guard matches canonical comparison without retiring temporary ownership (" +
                std::to_string(comparisons) + " cases)");
            check(comparisons != 0, "Effective input matches canonical comparison and preserves retirement hook order (" +
                std::to_string(comparisons) + " cases)");
        }
        {
            ymcc::InputShortcutRuntime runtime;
            auto saved = base;
            saved["outputTarget"]["persona"] = "elite";
            saved["outputTarget"]["buttonMappingEnabled"] = true;
            saved["gyroMotion"].update({{"outputMode", "virtual-stick"}, {"motionMode", "toggle"}, {"motionTrigger", "RT"}});
            const auto expected = saved;
            const auto action = ymcc::kInputShortcutGyroPower;
            check(!runtime.toggle(base, "owner-session", action, "").ok && !runtime.active(), "gyro power cannot enable without output persona");
            check(!runtime.toggle(saved, "owner-session", action, "fps").ok, "gyro power does not take a preset");
            for (const char* preset : {"fps", "racing", "custom", "steam"}) {
                saved["gyroMotion"]["activePreset"] = saved["gyroMotion"]["preset"] = preset;
                const auto before = saved;
                const auto on = runtime.toggle(saved, "owner-session", action, "");
                const auto off = runtime.toggle(saved, "owner-session", action, "");
                auto expectedMotion = before["gyroMotion"];
                expectedMotion["enabled"] = true;
                check(on.ok && on.enabled && on.effective["gyroMotion"] == expectedMotion &&
                    on.effective["outputTarget"]["gyroEnabled"] == true, std::string(preset) + " gyro power keeps tuning and trigger");
                check(off.ok && !off.enabled && off.effective == before && saved == before, std::string(preset) + " gyro power round trip leaves settings unchanged");
            }
            const auto context = ymcc::inputShortcutContext(saved, "owner-session");
            check(!runtime.toggle(saved, "new-session", action, "", context).ok, "gyro power rejects stale owner context");
            check(expected["outputTarget"] == saved["outputTarget"], "gyro power keeps the saved virtual controller");
        }
        {
            ymcc::InputShortcutRuntime runtime;
            auto saved = base;
            saved["gameOverride"] = overlay;
            check(!runtime.steamDeckTargetEnabled(saved, "owner-session"), "mouse guard ignores retired game overlay");
            saved["outputTarget"] = {{"persona", "steamdeck"}, {"gyroEnabled", true}};
            check(runtime.steamDeckTargetEnabled(saved, "owner-session"), "gyro-only saved Deck target owns mouse");
            saved["outputTarget"]["gyroEnabled"] = "true";
            check(!runtime.steamDeckTargetEnabled(saved, "owner-session"), "malformed flags cannot claim mouse");
            check(!runtime.steamDeckTargetEnabled(json::array(), "owner-session"), "non-object settings cannot claim mouse");
            check(runtime.toggle(base, "owner-session", "input.virtualGamepadToggle", "steamdeck").ok &&
                runtime.steamDeckTargetEnabled(base, "owner-session"), "temporary Deck target owns mouse");
            auto revisionOnly = base; revisionOnly["revision"] = 8;
            check(runtime.steamDeckTargetEnabled(revisionOnly, "owner-session") && runtime.active(),
                "revision-only changes keep temporary ownership");
            revisionOnly["gyroMotion"]["virtualPadLink"] = false;
            check(!runtime.steamDeckTargetEnabled(revisionOnly, "owner-session") && runtime.active(),
                "read-only guard denies a changed motion context without retiring state");
            runtime.effective(revisionOnly, "owner-session");
            check(!runtime.active(), "effective evaluation retires changed motion context");
            check(runtime.toggle(base, "owner-session", "input.virtualGamepadToggle", "steamdeck").ok &&
                !runtime.steamDeckTargetEnabled(base, "new-owner") && runtime.active(),
                "read-only guard denies a changed session without retiring state");
            runtime.effective(base, "new-owner");
            check(!runtime.active(), "effective evaluation retires changed session");
        }
        auto malformed = overlay; malformed["identity"] = ""; overlays.push_back(malformed);
        malformed = overlay; malformed["gyroMotion"] = false; overlays.push_back(malformed);
        malformed = overlay; malformed["sessionId"] = ""; overlays.push_back(malformed);
        malformed = overlay; malformed["sessionId"] = 42; overlays.push_back(malformed);
        malformed = overlay; malformed["outputTarget"] = json::array(); overlays.push_back(malformed);

        for (const auto& persona : {"disabled", "steamdeck", "dualsense-edge", "elite"}) {
            auto global = base;
            global["outputTarget"]["persona"] = persona;
            global["outputTarget"]["buttonMappingEnabled"] = std::string(persona) != "disabled";
            check(ymcc::effectiveGameInput(global, "owner-session") == global,
                std::string(persona) + " base configuration passes through unchanged");
            ymcc::inputHost::VirtualRecoveryIntent recovery;
            recovery.configure(global, "owner-session", true, std::string(persona) != "disabled", persona);
            const auto revision = recovery.revision();
            unsigned index = 0;
            for (const auto& legacy : overlays) {
                auto input = global; input["gameOverride"] = legacy;
                const auto frozen = input.dump();
                for (const auto& session : {"owner-session", "restarted-owner", ""}) {
                    const auto effective = ymcc::effectiveGameInput(input, session);
                    check(!ymcc::gameInputOverrideActive(input, session) && effective == input && input.dump() == frozen,
                        std::string(persona) + " ignores overlay " + std::to_string(index) + " in session '" + session + "'");
                    check(effective["outputTarget"] == global["outputTarget"] && effective["gyroMotion"] == global["gyroMotion"],
                        "global persona, gyro and preset memory remain exact");
                    check(ymcc::inputShortcutContext(input, session) == ymcc::inputShortcutContext(global, session),
                        "legacy metadata never owns shortcut context");
                    recovery.configure(effective, session, true, std::string(persona) != "disabled", persona);
                    check(recovery.revision() == revision, "legacy metadata never renews recovery intent");
                }
                ++index;
            }
            auto edited = global; edited["gyroMotion"]["gyroMultiplier"] = 3.1;
            recovery.configure(edited, "owner-session", true, std::string(persona) != "disabled", persona);
            check(recovery.revision() != revision, "real global motion edits still renew recovery intent");
        }
        for (const auto& invalid : {json::array(), json(nullptr), json(false), json(42), json("legacy")}) {
            check(!ymcc::gameInputOverrideActive(invalid, "owner-session") &&
                ymcc::effectiveGameInput(invalid, "owner-session") == invalid, "non-object settings pass through without overlay access");
        }

        for (const auto& preset : {"fps", "racing", "custom", "steam"}) {
            auto input = base; input["gameOverride"] = overlay;
            const auto frozen = input.dump(); ymcc::InputShortcutRuntime runtime;
            const auto on = runtime.toggle(input, "owner-session", "input.gyroToggle", preset);
            check(on.ok && on.enabled && on.effective["gyroMotion"]["enabled"] == true &&
                on.effective["outputTarget"]["gyroEnabled"] == true && on.effective["gyroMotion"]["preset"] == preset &&
                on.effective["gyroMotion"]["gyroMultiplier"] == base["gyroMotion"]["presets"][preset]["gyroMultiplier"],
                std::string(preset) + " temporary gyro enable uses the global preset bank");
            auto changed = input; changed["gameOverride"] = {{"identity", "next-game"}, {"sessionId", "owner-session"}};
            check(runtime.effective(changed, "owner-session")["gyroMotion"] == on.effective["gyroMotion"] && runtime.active(),
                "changing game metadata preserves the live temporary toggle");
            changed.erase("gameOverride");
            check(runtime.effective(changed, "owner-session")["gyroMotion"] == on.effective["gyroMotion"],
                "removing game metadata preserves the live temporary toggle");
            const auto off = runtime.toggle(input, "owner-session", "input.gyroToggle", "steam");
            check(off.ok && !off.enabled && off.effective["gyroMotion"]["preset"] == preset &&
                off.effective["gyroMotion"]["enabled"] == false && off.effective["outputTarget"]["gyroEnabled"] == false &&
                off.effective["gyroMotion"]["presets"] == base["gyroMotion"]["presets"] && input.dump() == frozen,
                "temporary gyro disable preserves selected preset, durable settings and definitions");
        }
        for (const auto& persona : {"steamdeck", "dualsense-edge", "elite"}) {
            auto input = base; input["gameOverride"] = overlay;
            const auto frozen = input.dump(); ymcc::InputShortcutRuntime runtime;
            const auto on = runtime.toggle(input, "owner-session", "input.virtualGamepadToggle", persona);
            check(on.ok && on.enabled && on.effective["outputTarget"]["persona"] == persona &&
                on.effective["outputTarget"]["buttonMappingEnabled"] == true && on.effective["gyroMotion"]["enabled"] == true &&
                on.effective["gyroMotion"]["gyroMultiplier"] == 2.3 && on.effective["gyroMotion"]["activePreset"] == "custom",
                std::string(persona) + " temporary target enable links the selected global gyro preset");
            input["gameOverride"]["identity"] = "next-game";
            const auto off = runtime.toggle(input, "owner-session", "input.virtualGamepadToggle", "elite");
            check(off.ok && !off.enabled && off.effective["outputTarget"]["persona"] == "disabled" &&
                off.effective["outputTarget"]["buttonMappingEnabled"] == false && off.effective["gyroMotion"]["enabled"] == false,
                "temporary target disable survives metadata changes and stops linked gyro");
            input["gameOverride"]["identity"] = overlay["identity"];
            check(input.dump() == frozen, "temporary target switches never write durable settings");
        }
        auto input = base; input["gameOverride"] = overlay;
        ymcc::InputShortcutRuntime runtime;
        const auto queued = ymcc::inputShortcutContext(input, "owner-session");
        input["gameOverride"] = false;
        check(runtime.toggle(input, "owner-session", "input.gyroToggle", "fps", queued).ok,
            "queued global shortcut remains valid after legacy metadata changes");
        input["revision"] = 8; input["gyroMotion"]["revision"] = 8; input["outputTarget"]["revision"] = 8;
        check(runtime.effective(input, "owner-session")["gyroMotion"]["enabled"] == true,
            "revision-only acknowledgements preserve transient state");
        check(!runtime.toggle(input, "restarted-owner", "input.gyroToggle", "fps", queued).ok,
            "queued shortcut still rejects a changed native session");
        check(runtime.effective(input, "restarted-owner")["gyroMotion"]["enabled"] == false && !runtime.active(),
            "native session change clears transient state");
        runtime.toggle(input, "owner-session", "input.gyroToggle", "fps");
        input["gyroMotion"]["gyroMultiplier"] = 3.1;
        check(!runtime.toggle(input, "owner-session", "input.gyroToggle", "fps", queued).ok &&
            runtime.effective(input, "owner-session")["gyroMotion"]["gyroMultiplier"] == 3.1 && !runtime.active(),
            "explicit global motion edit rejects stale queue and clears transient state");
        runtime.toggle(input, "owner-session", "input.gyroToggle", "fps");
        check(ymcc::InputShortcutRuntime{}.effective(input, "owner-session") == input,
            "new runtime never restores temporary state from metadata");
        runtime.clear(); input["gyroMotion"]["virtualPadLink"] = false;
        check(runtime.toggle(input, "owner-session", "input.virtualGamepadToggle", "elite").effective["gyroMotion"]["enabled"] == false,
            "temporary target enable retains the global linkage-disabled preference");
        check(!runtime.toggle(input, "owner-session", "input.gyroToggle", "bogus").ok &&
            !runtime.toggle(input, "owner-session", "input.virtualGamepadToggle", "disabled").ok,
            "invalid temporary presets remain rejected");
        std::cout << "passed: " << passed << '\n';
    } catch (const std::exception& error) {
        std::cerr << "FAIL " << error.what() << '\n'; return 1;
    }
}
