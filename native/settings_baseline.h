#pragma once
#include "json.hpp"
#include <cmath>
#include <limits>
#include <string_view>
#include <utility>

// Constants are checked against PowerControl/settings-baseline.json at build time.
namespace ymcc::settingsBaseline {
using Json = nlohmann::json;
inline constexpr const char* kId = "ymcc-settings";
inline constexpr long long kRevision = 1;
// A durable ordinary mouse change takes precedence over an already applied
// scene on process reopen. Retire only the runtime preset, not the scene draft.
inline void retireBootMousePresetOnPreferenceChange(const Json& before, Json& after) {
    using Pointer = Json::json_pointer;
    static const Pointer preset("/extensions/bootModes/activeSnapshot/input/desktopMousePreset");
    static const Pointer input("/extensions/bootModes/activeSnapshot/input");
    static const Pointer mode("/gamepad/mouseMode"), backend("/gamepad/mouseBackend");
    if (!after.contains(preset)) return;
    // Compare the startup-effective preference, not the disk representation.
    // Missing values inherit the defaults; malformed values and retired aliases
    // use the same safety fallbacks as summonLoad and the settings repository.
    const auto preference = [&](const Json& doc) {
        const auto* savedMode = doc.contains(mode) ? &doc.at(mode) : nullptr;
        const auto* savedBackend = doc.contains(backend) ? &doc.at(backend) : nullptr;
        const bool steam = savedBackend && *savedBackend == "steam";
        const int policy = steam ? 0 : (!savedMode || *savedMode == "auto") ? 1 : *savedMode == "on" ? 2 : 0;
        const bool ymcc = !savedBackend || *savedBackend == "ymcc" || *savedBackend == "gamebar";
        return std::pair{policy, ymcc};
    };
    if (preference(before) != preference(after)) after.at(input).erase("desktopMousePreset");
}
inline bool integer(const Json& value) {
    if (!value.is_number()) return false;
    const auto number = value.get<double>();
    return std::isfinite(number) && std::floor(number) == number;
}
// A malformed persisted revision is never an implicit JSON number conversion.
// Expected-revision CAS still rejects malformed disk revisions separately.
inline long long integerOr(const Json& object,const char* key,long long fallback) noexcept {
    try {
        if(!object.is_object())return fallback;
        const auto it=object.find(key);if(it==object.end())return fallback;
        if(it->is_number_unsigned()){
            const auto value=it->get<unsigned long long>();
            return value<=static_cast<unsigned long long>((std::numeric_limits<long long>::max)())?static_cast<long long>(value):fallback;
        }
        return it->is_number_integer()?it->get<long long>():fallback;
    }catch(...){return fallback;}
}
inline Json parseDocument(const std::string& raw, int destinationDepth = 0) noexcept {
    // Abort before building a recursive value that cannot be safely normalized,
    // copied or serialized. The caller still owns the untouched raw preimage.
    struct DepthLimit {};
    if (destinationDepth < 0 || destinationDepth > 64) return Json(Json::value_t::discarded);
    // The JSON lexer treats a raw NUL as end-of-input, even with trailing bytes.
    // Reject it before parsing; escaped \u0000 inside strings is still valid.
    if (raw.find('\0') != std::string::npos) return Json(Json::value_t::discarded);
    const int maxDepth = 64 - destinationDepth;
    try {
        return Json::parse(raw,[maxDepth](int depth,Json::parse_event_t,Json&){
            if (depth > maxDepth) throw DepthLimit{};
            return true;
        },false);
    }catch(...){return Json(Json::value_t::discarded);}
}
namespace readSnapshotDetail {
class BoundedDom final : public nlohmann::detail::json_sax_dom_parser<Json> {
    using Base = nlohmann::detail::json_sax_dom_parser<Json>;
    unsigned depth_ = 0;
public:
    using Base::Base;
    bool null() { return depth_ <= 64 && Base::null(); }
    bool boolean(bool v) { return depth_ <= 64 && Base::boolean(v); }
    bool number_integer(number_integer_t v) { return depth_ <= 64 && Base::number_integer(v); }
    bool number_unsigned(number_unsigned_t v) { return depth_ <= 64 && Base::number_unsigned(v); }
    bool number_float(number_float_t v, const string_t& raw) { return depth_ <= 64 && Base::number_float(v, raw); }
    bool string(string_t& v) { return depth_ <= 64 && Base::string(v); }
    bool binary(binary_t& v) { return depth_ <= 64 && Base::binary(v); }
    bool key(string_t& v) { return depth_ <= 64 && Base::key(v); }
    bool start_object(std::size_t n) { return depth_++ <= 64 && Base::start_object(n); }
    bool start_array(std::size_t n) { return depth_++ <= 64 && Base::start_array(n); }
    bool end_object() { --depth_; return Base::end_object(); }
    bool end_array() { --depth_; return Base::end_array(); }
};
}
// Keep the storage parser's depth limit while skipping per-node callbacks on IPC reads.
inline Json parseReadSnapshotDocument(const std::string& raw) noexcept {
    if (raw.find('\0') != std::string::npos) return Json(Json::value_t::discarded);
    try {
        Json result;
        readSnapshotDetail::BoundedDom dom(result, false);
        if (Json::sax_parse(raw, &dom)) return result;
    } catch (...) {}
    return Json(Json::value_t::discarded);
}
inline const Json* quickAppList(const Json& document) {
    if (!document.is_object()) return nullptr;
    const auto section = document.find("quickApps");
    if (section == document.end() || !section->is_object()) return nullptr;
    const auto list = section->find("apps");
    return list == section->end() ? nullptr : &*list;
}
// The caller holds the settings write lock. Start from the disk document so
// neither a racing sibling nor another field in the submitted snapshot is replayed.
inline bool mergeControllerLightingWrite(const Json& disk, const Json& baseline, Json& next, const char* field) {
    const auto member = [](const Json& parent, const char* key) -> const Json& {
        static const Json missing;
        if (!parent.is_object()) return missing;
        const auto found = parent.find(key);
        return found == parent.end() ? missing : *found;
    };
    const auto lighting = [&](const Json& root) -> const Json& {
        return member(member(member(root, "gamepad"), "feedback"), "lighting");
    };
    const auto& current = lighting(disk);
    const auto& before = lighting(baseline);
    const auto& proposed = member(lighting(next), field);
    if (!current.is_object() || !before.is_object() || !integer(proposed) || proposed < 0 || proposed > 100 ||
        member(current, "enabled") != true || member(before, "enabled") != true) return false;
    const auto allowsYmcc = [&](const Json& light) {
        const auto it = light.find("ownership");
        return it == light.end() || *it == "ymcc";
    };
    if (!allowsYmcc(current) || !allowsYmcc(before)) return false;
    const bool brightness = std::string_view(field) == "brightness";
    if (brightness) {
        const auto lit = [](const Json& light) {
            const auto it = light.find("off");
            return it == light.end() || *it == false;
        };
        if (!lit(current) || !lit(before)) return false;
    } else {
        if (std::string_view(field) != "speed") return false;
        const auto& mode = member(current, "mode");
        if (mode != member(before, "mode") || (mode != "breathing" && mode != "rainbow" && mode != "wheel" && mode != "gradient")) return false;
    }
    const Json fallback = brightness ? 65 : 55;
    const auto live = current.find(field), expected = before.find(field);
    if ((live == current.end() ? fallback : *live) != (expected == before.end() ? fallback : *expected)) return false;
    auto value = proposed;
    next = disk;
    next["gamepad"]["feedback"]["lighting"][field] = std::move(value);
    return true;
}
// Match restoredHudMirror: older flat records can hold only shared controls.
// Adding an image to such a mirror would hide the rest of the selected bank.
inline bool monitorUsesBankAppearance(const Json& flat, const Json& bank) {
    if (flat.is_null()) return true;
    if (!flat.is_object() || !bank.is_object()) return false;
    const auto lock = flat.find("dragLocked");
    if (!flat.contains("visibility") && (lock == flat.end() || !lock->is_boolean())) return false;
    for (auto it = flat.cbegin(); it != flat.cend(); ++it)
        if (it.key() != "visibility" && it.key() != "dragLocked") return false;
    return true;
}

inline bool mergeMonitorUnderlayWrite(const Json& disk, const Json& baseline, Json& next) {
    const auto field = [](const Json& parent, const char* key) -> const Json& {
        static const Json missing;
        if (!parent.is_object()) return missing;
        const auto found = parent.find(key);
        return found == parent.end() ? missing : *found;
    };
    const auto monitor = [&](const Json& root) -> const Json& { return field(field(root, "rtss"), "monitorOutput"); };
    const auto bank = [&](const Json& output) { return field(output, "ymccTemplate") == "A" ? "A" : "B"; };
    const auto active = [&](const Json& output) -> const Json& {
        const auto& flat = field(output, "ymcc");
        const auto& selected = field(field(output, "ymccTemplates"), bank(output));
        return monitorUsesBankAppearance(flat, selected) ? selected : flat;
    };
    const auto raster = [](const Json& image) {
        if (!image.is_string()) return false;
        const std::string_view url = image.get_ref<const std::string&>();
        if (url.size() > 45000 || !(url.starts_with("data:image/webp;base64,") ||
                url.starts_with("data:image/png;base64,") || url.starts_with("data:image/jpeg;base64,"))) return false;
        const auto data = url.substr(url.find(',') + 1);
        const auto end = data.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/");
        return !data.empty() && (end == data.npos || (end != 0 && (data.substr(end) == "=" || data.substr(end) == "==")));
    };
    const auto custom = [&](const Json& appearance) {
        const auto known = [](const Json& mode) {
            return mode == "none" || mode == "tifa" || mode == "ac8-pink" || mode == "game-logo" || mode == "custom";
        };
        const auto& preset = field(appearance, "underlayPreset");
        if (known(preset)) return preset == "custom";
        const auto& legacy = field(appearance, "underlay");
        return known(legacy) ? legacy == "custom" : raster(field(appearance, "underlayImage"));
    };
    const auto& live = monitor(disk);
    const auto& prior = monitor(baseline);
    const auto& proposed = monitor(next);
    if (!live.is_object() || !prior.is_object() || field(live, "output") == "rtss" ||
        field(proposed, "output") != "ymcc" || std::string_view(bank(live)) != bank(proposed)) return false;
    for (const auto* key : {"output", "ymccCarrier", "ymccTemplate", "ymccTemplateRevision"})
        if (field(live, key) != field(prior, key)) return false;
    const auto* selected = bank(live);
    if (field(field(live, "ymccTemplateResets"), selected) != field(field(prior, "ymccTemplateResets"), selected)) return false;
    const auto& liveBanks = field(live, "ymccTemplates");
    const auto& liveBank = field(liveBanks, selected);
    if ((!liveBanks.is_null() && !liveBanks.is_object()) || (!liveBank.is_null() && !liveBank.is_object())) return false;
    const auto& current = active(live);
    const auto& incoming = active(proposed);
    const auto& image = field(incoming, "underlayImage");
    if (!current.is_object() || !custom(current) || field(incoming, "underlayPreset") != "custom" ||
        field(incoming, "underlay") != "custom" || !raster(image) || image == field(current, "underlayImage")) return false;
    for (const auto* key : {"underlayPreset", "underlay", "underlayImage"}) {
        if (field(current, key) != field(active(prior), key) ||
            field(liveBank, key) != field(field(field(prior, "ymccTemplates"), selected), key)) return false;
    }
    const auto replacement = image;
    const auto apply = [&](Json& appearance) {
        appearance["underlayPreset"] = "custom";
        appearance["underlay"] = "custom";
        appearance["underlayImage"] = replacement;
    };
    // Keep legacy documents in their existing shape. An absent flat appearance
    // reads from the active bank; an absent bank reads from the flat appearance.
    next = disk;
    auto& target = next["rtss"]["monitorOutput"];
    if (!monitorUsesBankAppearance(field(live, "ymcc"), liveBank)) apply(target["ymcc"]);
    if (liveBank.is_object()) apply(target["ymccTemplates"][selected]);

    // This scoped import bypasses the ordinary preference merge. Project only
    // the selected image into the locked global document, never a whole scene.
    const auto& modes = field(field(disk, "extensions"), "bootModes");
    const auto& beforeModes = field(field(baseline, "extensions"), "bootModes");
    if (modes.is_null() && beforeModes.is_null()) return true;
    if (field(modes, "schema") != 1 || field(beforeModes, "schema") != 1) return false;
    const auto globalPrefs = [&](const Json& doc) -> const Json& {
        return field(field(field(doc, "global"), "monitor"), "preferences");
    };
    const auto& global = globalPrefs(modes);
    const auto& beforeGlobal = globalPrefs(beforeModes);
    if (global.is_null() && beforeGlobal.is_null()) return true;
    if (!global.is_object() || !beforeGlobal.is_object() ||
        field(global, "ymccTemplate") != field(beforeGlobal, "ymccTemplate") ||
        field(field(global, "ymccTemplateResets"), selected) != field(field(beforeGlobal, "ymccTemplateResets"), selected)) return false;
    const bool activeBank = std::string_view(bank(global)) == selected;
    if (activeBank && global.contains("ymcc") != beforeGlobal.contains("ymcc")) return false;
    auto& updatedModes = next["extensions"]["bootModes"];
    auto& prefs = updatedModes["global"]["monitor"]["preferences"];
    bool changed = false;
    const auto updateImage = [&](const Json& actual, const Json& expected, Json& output) {
        if (!actual.is_object() || !expected.is_object()) return false;
        for (const auto* key : {"underlayPreset", "underlay", "underlayImage"})
            if (field(actual, key) != field(expected, key)) return false;
        if (field(actual, "underlayImage") != replacement) {
            if (custom(actual)) apply(output);
            else output["underlayImage"] = replacement;
            changed = true;
        }
        return true;
    };
    const auto& banks = field(global, "ymccTemplates");
    const auto& beforeBanks = field(beforeGlobal, "ymccTemplates");
    if (activeBank && global.contains("ymcc")) {
        if (!global["ymcc"].is_object() || !field(beforeGlobal, "ymcc").is_object()) return false;
        const bool fromBank = monitorUsesBankAppearance(global["ymcc"], field(banks, selected));
        if (fromBank != monitorUsesBankAppearance(field(beforeGlobal, "ymcc"), field(beforeBanks, selected))) return false;
        if (!fromBank && !updateImage(global["ymcc"], field(beforeGlobal, "ymcc"), prefs["ymcc"])) return false;
    }
    if ((!banks.is_null() && !banks.is_object()) || (!beforeBanks.is_null() && !beforeBanks.is_object())) return false;
    if (banks.contains(selected) != beforeBanks.contains(selected)) return false;
    if (banks.contains(selected) &&
        !updateImage(banks[selected], beforeBanks[selected], prefs["ymccTemplates"][selected])) return false;
    if (!changed) return true;
    const auto& revision = field(modes, "revision");
    if (!revision.is_number_integer() || revision < 0 || revision >= 9007199254740991LL) return false;
    updatedModes["revision"] = revision.get<long long>() + 1;
    return true;
}
// Compare only the preimages the regular recursive merge will publish. Missing
// nodes are distinct from null, including an object first created by a peer.
inline bool monitorEditDeltaMatches(const Json& live, const Json& before, const Json& next) {
    if (before == next) return true;
    if (!before.is_object() || !next.is_object() || !live.is_object()) return live == before;
    for (auto it = before.cbegin(); it != before.cend(); ++it) {
        const auto desired = next.find(it.key());
        if (desired != next.end() && *desired == *it) continue;
        const auto actual = live.find(it.key());
        if (actual == live.end() || (desired == next.end() ? *actual != *it : !monitorEditDeltaMatches(*actual, *it, *desired))) return false;
    }
    for (auto it = next.cbegin(); it != next.cend(); ++it)
        if (!before.contains(it.key()) && live.contains(it.key())) return false;
    return true;
}

// Runs under SettingsFileGuard, before the existing boot guard and delta merge.
inline bool monitorEditorWriteMatches(const Json& disk, const Json& baseline, const Json& proposed) {
    const auto field = [](const Json& doc, const char* key) -> const Json& {
        static const Json missing;
        if (!doc.is_object()) return missing;
        const auto it = doc.find(key);
        return it == doc.end() ? missing : *it;
    };
    const auto monitor = [&](const Json& root) -> const Json& { return field(field(root, "rtss"), "monitorOutput"); };
    const auto& live = monitor(disk);
    const auto& before = monitor(baseline);
    const auto& next = monitor(proposed);
    if (!next.is_object()) return false;
    if (before == next) {
        // The user can reconfirm the live timing to repair a stale boot snapshot.
        const auto& timing = field(next, "ymccVisibility");
        if (live != before || field(next, "output") != "ymcc" ||
            (timing != "always" && timing != "game-running" && timing != "game-focused") ||
            field(field(next, "ymcc"), "visibility") != timing) return false;
        const auto& modes = field(field(baseline, "extensions"), "bootModes");
        const auto& revision = field(modes, "revision");
        if (field(modes, "schema") != 1 || !revision.is_number_integer() ||
            revision < 0 || revision >= 9007199254740991LL ||
            field(field(disk, "extensions"), "bootModes") != modes) return false;
        const auto& global = field(modes, "global");
        const auto& monitorModule = field(global, "monitor");
        const auto& prefs = field(monitorModule, "preferences");
        if (!global.is_object() || (global.contains("monitor") && !monitorModule.is_object()) ||
            (monitorModule.contains("preferences") && !prefs.is_object())) return false;
        Json expected = baseline;
        auto& updated = expected["extensions"]["bootModes"];
        if (!global.contains("monitor")) {
            // Match withGlobalEdits: a new partial module still inherits its appearance.
            if (!updated.contains("unresolvedGlobal")) updated["unresolvedGlobal"] = Json::array();
            auto& missing = updated["unresolvedGlobal"];
            if (!missing.is_array()) return false;
            bool listed = false;
            for (const auto& key : missing) if (key == "monitor") listed = true;
            if (!listed) missing.push_back("monitor");
        }
        auto& target = updated["global"]["monitor"]["preferences"];
        target["ymccVisibility"] = timing;
        if (field(target, "ymcc").is_object()) target["ymcc"]["visibility"] = timing;
        if (field(target, "ymccTemplates").is_object()) {
            for (const auto* id : {"A", "B"})
                if (field(target["ymccTemplates"], id).is_object()) target["ymccTemplates"][id].erase("visibility");
        }
        if (target == prefs) return false;
        updated["revision"] = revision.get<long long>() + 1;
        return proposed == expected;
    }
    for (const auto* key : {"output", "ymccCarrier", "ymccTemplate", "ymccTemplateRevision"})
        if (field(live, key) != field(before, key)) return false;
    // A passive gamepad drag consumes the entire prior position and the
    // active drag permission, even if its edit changed only one coordinate.
    if (field(before, "gamepadStatusPosition") != field(next, "gamepadStatusPosition")) {
        const auto bankName = field(before, "ymccTemplate") == "A" ? "A" : "B";
        const auto locked = [&](const Json& preferences) {
            const auto& flat = field(preferences, "ymcc");
            const auto& explicitLock = field(flat, "dragLocked");
            if (explicitLock.is_boolean()) return explicitLock == true;
            const auto& selected = field(field(preferences, "ymccTemplates"), bankName);
            return monitorUsesBankAppearance(flat, selected) && field(selected, "dragLocked") == true;
        };
        if (field(before, "gamepadStatusEnabled") != true || field(live, "gamepadStatusEnabled") != true ||
            locked(before) || locked(live) ||
            field(live, "gamepadStatusPosition") != field(before, "gamepadStatusPosition")) return false;
    }
    // Switching/resetting consumes both banks, not just the changed leaves.
    for (const auto* key : {"ymccTemplate", "ymccTemplateRevision", "ymccTemplateResets"})
        if (field(before, key) != field(next, key)) return live == before;
    const auto* bank = field(before, "ymccTemplate") == "A" ? "A" : "B";
    if (field(field(live, "ymccTemplateResets"), bank) != field(field(before, "ymccTemplateResets"), bank)) return false;
    const auto appearanceMatches = [&](const Json& actual, const Json& prior, const Json& desired) {
        // A legacy flat/mirror materialization must not copy old defaults or
        // an old image across a newer sibling in the source appearance.
        if (actual.is_object() != prior.is_object() || desired.is_object() != prior.is_object()) return false;
        const auto changed = [&](const char* key) { return field(prior, key) != field(desired, key); };
        const auto current = [&](const char* key) { return field(prior, key) == field(actual, key); };
        if (changed("fields") || changed("dataPresetFields") || changed("dataPreset") || changed("dataPresetVersion")) {
            if (!current("dataPreset") || !current("dataPresetVersion")) return false;
            if ((changed("dataPreset") || field(prior, "dataPresetVersion") != 1 || !field(prior, "dataPreset").is_string()) &&
                (!current("fields") || !current("dataPresetFields"))) return false;
        }
        if ((changed("underlayPreset") || changed("underlay")) && !current("underlayImage")) return false;
        if (changed("dragX") || changed("dragY") || changed("dragLocked") || changed("dragRevision")) {
            if (field(live, "enabled") != field(before, "enabled")) return false;
            for (const auto* key : {"dragX", "dragY", "dragLocked", "dragRevision", "position"})
                if (!current(key)) return false;
        }
        return true;
    };
    const auto& priorFlat = field(before, "ymcc");
    const auto& nextFlat = field(next, "ymcc");
    const auto& priorBank = field(field(before, "ymccTemplates"), bank);
    const auto& nextBank = field(field(next, "ymccTemplates"), bank);
    if (priorFlat.is_object() != nextFlat.is_object() || priorBank.is_object() != nextBank.is_object()) return live == before;
    return appearanceMatches(field(live, "ymcc"), priorFlat, nextFlat) &&
        appearanceMatches(field(field(live, "ymccTemplates"), bank), priorBank, nextBank) &&
        monitorEditDeltaMatches(live, before, next);
}

// A preset write may change the active pair and, for edits only, one curve.
enum class FanPresetWrite { None, Select, Edit };
inline bool mergeFanPresetWrite(const Json& old, const Json& baseline, Json& next, FanPresetWrite scope) {
    const auto field = [](const Json& value, const std::string& key) -> const Json& {
        static const Json missing;
        if (!value.is_object()) return missing;
        const auto it = value.find(key);
        return it == value.end() ? missing : *it;
    };
    const auto known = [](const std::string& preset) { return preset == "soft" || preset == "balanced" || preset == "aggressive"; };
    const auto active = [&](const Json& fan) -> std::string {
        const auto& value = field(fan, "preset");
        auto name = value.is_string() ? value.get<std::string>() : std::string{};
        return known(name) ? name : "balanced";
    };
    const auto& proposed = field(next, "fan");
    const auto& before = field(baseline, "fan");
    const auto& current = field(old, "fan");
    const auto preset = active(proposed), previous = active(current);
    const auto& nodes = field(proposed, "nodes");
    if (!old.is_object() || (!current.is_null() && !current.is_object()) ||
        field(proposed, "preset") != preset || !nodes.is_array() || previous != active(before)) return false;
    const auto& table = field(current, "presetCurves");
    const auto& expected = field(before, "presetCurves");
    if ((!table.is_null() && !table.is_object()) || field(table, preset) != field(expected, preset)) return false;
    const auto& legacy = field(current, "nodes");
    const auto& former = field(table, previous);
    if ((previous == preset || former.is_null()) && legacy != field(before, "nodes")) return false;
    Json merged = old;
    auto& fan = merged["fan"];
    if (previous != preset && former.is_null() && legacy.is_array())
        fan["presetCurves"][previous] = legacy;
    if (scope == FanPresetWrite::Edit) fan["presetCurves"][preset] = nodes;
    fan["preset"] = preset;
    fan["nodes"] = nodes;
    next = std::move(merged);
    return true;
}
inline bool supported(const Json& document) {
    if (!document.is_object()) return false;
    const auto schema = document.find("schemaVersion");
    if (schema != document.end()) {
        if (!integer(*schema) || *schema < 0 || *schema > 1) return false;
    }
    const auto stamp = document.find("configurationBaseline");
    if (stamp == document.end()) return true;
    if (!stamp->is_object()) return false;
    const auto id = stamp->find("id"), revision = stamp->find("revision"), imported = stamp->find("legacyImported");
    return id != stamp->end() && *id == kId && revision != stamp->end() && integer(*revision) &&
        *revision >= 1 && *revision <= kRevision && imported != stamp->end() && *imported == true;
}
// Native recovery history is opaque to ordinary settings writers. Combining
// conflicting copies cannot select a ticket and accidentally grant a refund.
inline Json cleanupHistoryUnconfirmed() {
    return {{"schemaVersion", 1}, {"history", "unconfirmed"}};
}
inline void preserveNativeCleanupHistory(Json& next, const Json& primary,
    const Json& backup, bool unconfirmed = false) {
    for(const char* key:{"deckyContextCleanup","deckyBigPictureRecovery"}){
        const auto left = primary.find(key);
        const auto right = backup.find(key);
        const auto unknown = cleanupHistoryUnconfirmed();
        if (unconfirmed) { next[key] = unknown; continue; }
        if (left != primary.end() && right != backup.end() && *left != *right) {
            next[key] = unknown;
        } else if (left != primary.end()) {
            next[key] = *left;
        } else if (right != backup.end()) {
            next[key] = *right;
        } else {
            next.erase(key);
        }
    }
}
// A damaged document has no proof of applied hardware or automatic ownership.
inline Json& recoveryObject(Json& parent,const char* key) {
    if(!parent.is_object())parent=Json::object();
    auto& value=parent[key];if(!value.is_object())value=Json::object();return value;
}
// Backup reads and full recovery share only this native monitor receipt downgrade.
inline void deactivateRecoveredSteamMonitor(Json& next) {
    const auto monitor=next.find("steamMonitor");
    if(monitor!=next.end()&&monitor->is_object()){
        (*monitor)["pending"]=false;(*monitor)["restartRequired"]=false;
        (*monitor)["via"]="unknown";(*monitor)["reason"]="recovered-state-unconfirmed";
        monitor->erase("livePid");monitor->erase("liveValues");
    }
}
inline void deactivateRecoveredState(Json& next) {
    deactivateRecoveredSteamMonitor(next);
    // Only safe-stop recovery: an upgrade backup or a stale initialization
    // payload must not re-arm a mode after hardware intent was deactivated.
    auto& extensions=recoveryObject(next,"extensions");
    for(const auto* key:{"bootModes","bootModesAppliedBoot","bootModesActiveBoot","bootModesStartupResult",
        "bootModesClaimWriteId","bootModesDeferredBoot","bootModesGlobalClaimBoot","bootModesIdentityMigration"})
        extensions.erase(key);
    next["deckyContextCleanup"] = cleanupHistoryUnconfirmed();
    next["deckyBigPictureRecovery"] = cleanupHistoryUnconfirmed();
    auto& startup=recoveryObject(next,"startupDesired");
    startup["virtualGamepadPersona"]="disabled";startup["gyroPreset"]="off";
    for(const auto* key:{"steamOverlayOnBoot","fanControl","rtss","energyStar","memoryCleanup","steamCommunity"})startup[key]=false;
    auto& schedule=recoveryObject(next,"performanceSchedule");
    schedule["enabled"]=false;
    // A configured manual bank can restore with enabled=false.
    schedule["suspended"]=true;
    // The global per-game SMT lease is independent of the suspended TDP/CPU bank.
    if(schedule.contains("hyperThreadPolicy")&&schedule["hyperThreadPolicy"]=="off")
        schedule["hyperThreadPolicy"]="default";
    auto& tdp=recoveryObject(next,"tdp");recoveryObject(tdp,"autoApply")={{"boot",false},{"wake",false}};
    auto& cpu=recoveryObject(next,"cpu");recoveryObject(cpu,"autoEnable")["mode"]="off";
    // Safe-stop recovery must disarm the current CCD startup preference too.
    cpu.erase("ccdMode");
    // Even a disabled saved trial requests a zero offset. Safe-stop must issue no request.
    cpu.erase("undervolt");
    auto& autostart=recoveryObject(cpu,"autostart");recoveryObject(autostart,"ccd")["enabled"]=false;recoveryObject(autostart,"uv")["enabled"]=false;
    auto& fan=recoveryObject(next,"fan");fan["featureEnabled"]=false;fan["motionEnabled"]=false;
    auto& sleep=recoveryObject(next,"sleep");for(const auto* key:{"autoWakeRecovery","staticWakeAutoScanEnabled","sleepPowerPlanOptimizationEnabled"})sleep[key]=false;
    auto& input=recoveryObject(next,"input");auto& target=recoveryObject(input,"outputTarget");
    target["persona"]="disabled";target["buttonMappingEnabled"]=false;target["gyroEnabled"]=false;target["descriptorHash"]=nullptr;target["closure"]="UNENCLOSED";
    auto& gyro=recoveryObject(input,"gyroMotion");gyro["enabled"]=false;gyro["outputMode"]="disabled";gyro["motionMode"]="off";
    for(const auto* key:{"appliedRevision","appliedConfigHash","pendingConfigHash","hostAcknowledgedRevision","hostAcknowledgedConfigHash"})input[key]=nullptr;
    input["applyStatus"]="safe-stop";
}
// Disk commit and runtime refresh have different outcomes. A failed consumer
// cannot retract a durable transaction or prevent independent consumers running.
template<class Consumer>
inline void attemptRefresh(Json& warnings,const char* name,Consumer&& consumer) noexcept {
    try {consumer();}catch(...) {try {warnings.push_back(name);}catch(...) {}}
}
inline void preserveReceipt(Json& next, const Json& current) {
    if (current.is_object() && current.contains("configurationBaseline") && !next.contains("configurationBaseline"))
        next["configurationBaseline"] = current["configurationBaseline"];
}
}
