#pragma once
#include "boot_mode_shortcuts.h"

namespace ymcc::shortcutSettingsSync {
using json = nlohmann::json;
inline constexpr const char* Keys[] = {"enabled", "bDoubleMinimize", "tdpShortcut", "fpsShortcut",
    "killGame", "openKeyboard", "returnDesktop", "mouseToggle"};

// Compare the raw owned table, not a reconstructed UI list, a cached backup,
// or an input revision that an unrelated editing surface can advance.
inline json plan(const json& document, const json& expected) {
    if (!expected.is_array() || !document.is_object()) return nullptr;
    const auto input = document.find("input");
    if (input == document.end() || !input->is_object()) return nullptr;
    const auto mapping = input->find("buttonMapping");
    if (mapping == input->end() || !mapping->is_object()) return nullptr;
    const auto container = mapping->find("rules");
    if (container == mapping->end() || !container->is_object()) return nullptr;
    const auto table = container->find("shortcutRules");
    // effectiveRules can return a synthetic empty table for damaged data.
    if (table == container->end() || !table->is_array() || bootModeShortcuts::effectiveRules(*input) != &*table ||
        *table != expected) return nullptr;

    auto flags = json::object();
    for (const auto* key : Keys) flags[key] = false;
    for (const auto& rule : *table) {
        if (!rule.is_object()) continue;
        const auto origin = rule.find("origin"), action = rule.find("actionId"), key = rule.find("defaultKey");
        if (origin == rule.end() || *origin != "native-default" || action == rule.end() ||
            !action->is_string() || action->get_ref<const std::string&>().empty() || key == rule.end() || !key->is_string()) continue;
        const auto flag = flags.find(key->get_ref<const std::string&>());
        const auto enabled = rule.find("enabled");
        if (flag == flags.end()) continue;
        if (enabled != rule.end() && !enabled->is_boolean()) return nullptr;
        if (enabled == rule.end() || *enabled == true) *flag = true;
    }
    return flags;
}

// Both callbacks run under the caller's settings lock. No state publication
// occurs for a conflict or a failed write. A retry may repair memory alone.
template <class Save, class Publish>
json sync(const json& document, const json& expected, Save save, Publish publish) {
    const auto flags = plan(document, expected);
    if (flags.is_null()) return {{"ok",false},{"reason","rule-conflict"}};
    const auto stored = document.find("gamepad");
    bool matches = stored != document.end() && stored->is_object();
    if (matches) for (auto it = flags.begin(); it != flags.end(); ++it) {
        const auto saved = stored->find(it.key());
        if (saved == stored->end() || *saved != it.value()) { matches = false; break; }
    }
    if (!matches && !save(flags)) return {{"ok",false},{"reason","write-failed"}};
    return {{"ok",true},{"settings",publish(flags)}};
}
}
