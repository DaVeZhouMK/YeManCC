#include "ymcc_desktop_mouse.h"
#include "settings_baseline.h"
#include "controller_persona_settings.h"
#include "shortcut_settings_sync.h"
#include <cstdlib>
#include <functional>
#include <iostream>
#include <map>
#include <mutex>

using json = ymcc::desktopMouse::Json;
using ymcc::desktopMouse::defaults;
using ymcc::desktopMouse::encode;

static const std::wstring YM_SETTINGS_FILE = L"settings.json", YM_SETTINGS_BACKUP_FILE = L"settings.bak";
static std::map<std::wstring, std::string> files;
static unsigned locks = 0, writes = 0, backups = 0, boundaries = 0, wakes = 0, reads = 0;
static bool failWrite = false;
static unsigned shortcutPublications = 0;
static void require(bool condition, const char* why) {
    if (!condition) { std::cerr << why << '\n'; std::exit(2); }
}
struct SettingsFileGuard {
    SettingsFileGuard() { require(locks == 0, "nested lock"); ++locks; }
    ~SettingsFileGuard() { --locks; }
};
namespace fspath { static bool exists(const std::wstring& path) { return files.contains(path); } }
static std::string ymSettingsReadRaw(const std::wstring& path) {
    require(locks == 1, "read outside lock"); ++reads;
    const auto it = files.find(path); return it == files.end() ? std::string{} : it->second;
}
static void ymSettingsPreserveCleanupHistory(json&, const json&, bool) {}
static bool ymSettingsPreserveMainBeforeWrite(const std::string&) { ++backups; return true; }
static json gamepadSerialActionRuleSnapshot(const json&) { return json::object(); }
static bool gamepadSerialActionRulesDiffer(const json&, const json&) { return false; }
namespace GamepadSerialEvent {
struct ConfigurationWrite { explicit ConfigurationWrite(bool changed) { if(changed) { require(locks==1, "publish outside settings lock"); ++shortcutPublications; } } };
static void rulesPublished() {}
}
static bool sgWriteFileAtomic(const std::wstring& path, const std::string& value) {
    require(locks == 1, "write outside lock");
    if (failWrite) return false;
    ++writes; files[path] = value; return true;
}
static void ymSettingsBootOwnerCommitted(const json&, const json&) {}
static std::mutex g_mouseModeMx;
static auto g_desktopMouseProfile = defaults();
static bool g_desktopMouseProfileLoaded = false;
static bool mouseModeSteamDeckBlocked() { return false; }
static json mouseModeSteamDeckState(bool) { return {{"ok", false}}; }
static bool desktopMousePhysicalDeck() { return false; }
static json desktopMouseDeckRejection() { return {{"ok", false}}; }
static std::string mouseModeSelectedBackend() { return "ymcc"; }
static void desktopMouseBoundary() { ++boundaries; }
static struct MousePolicy { void wake() { ++wakes; } } g_mousePolicy;

#include "production.inc"

static std::mutex g_gamepadSettingsMx;
static bool g_summonEnabled, g_bDoubleMinimize, g_tdpShortcut, g_fpsShortcut, g_killGame, g_openKeyboard,
    g_returnDesktop, g_mouseToggle = true, g_startDoubleF7 = true;
static const std::string g_mouseBackend = "ymcc";
static std::function<json(const json&)> shortcutHandler;
static void ipc_on(const char* name, std::function<json(const json&)> handler) {
    require(std::string(name)=="summon.syncShortcutRules", "wrong handler");
    shortcutHandler = std::move(handler);
}
static void registerShortcut() {
#include "shortcut-registration.inc"
}

static json readProfile() { return desktopMouseProfileIPC(json::object(), false); }
static json saveProfile(const json& next, const json& expected) {
    return desktopMouseProfileIPC({{"profile", next}, {"expected", expected}}, true);
}
static json document(const json& profile) {
    return {{"schemaVersion", 1}, {"baselineId", "fixture"},
        {"gamepad", {{"desktopMouseProfile", profile}, {"untouched", 83}}}, {"ui", {{"theme", "unchanged"}}}};
}
static void seed(const json& value) {
    files = {{YM_SETTINGS_FILE, value.dump()}};
    writes = backups = boundaries = wakes = reads = 0; failWrite = false;
}

int main() {
    json cases = json::array();
    const auto base = encode(defaults());
    auto first = base, stale = base;
    first["preset"] = stale["preset"] = 2;
    first["speed"] = 140; stale["deadzone"] = 39;
    seed(document(base));
    const auto viewA = readProfile(), viewB = readProfile();
    require(viewA.at("profile") == base && viewB.at("profile") == base && reads == 2, "healthy GETs read only main");
    require(saveProfile(first, viewA.at("profile")).at("profile") == first, "first write rejected");
    const auto refused = saveProfile(stale, viewB.at("profile"));
    require(refused.at("ok") == false && refused.at("reason") == "desktop-mouse-profile-conflict" && refused.at("profile") == first, "stale writer not refused");
    const auto after = json::parse(files.at(YM_SETTINGS_FILE));
    require(after == document(first) && writes == 1 && backups == 1 && boundaries == 1 && wakes == 1, "conflict changed storage or runtime");
    cases.push_back("two views: stale whole-profile edit does not erase earlier save");

    auto external = first; external["speed"] = 170;
    files[YM_SETTINGS_FILE] = document(external).dump();
    require(g_desktopMouseProfileLoaded && g_desktopMouseProfile.speed == 140 && readProfile().at("profile") == external, "GET borrowed cached runtime input");
    cases.push_back("GET validates the saved profile independently of runtime cache");

    seed(document(base));
    require(desktopMouseProfileIPC({{"profile", first}}, true).at("ok") == false && writes == 0 && backups == 0, "old caller bypassed baseline");
    require(saveProfile(first, nullptr).at("ok") == false && writes == 0, "invalid baseline accepted");
    cases.push_back("legacy or malformed save request cannot bypass conflict check");

    seed(document(base)); files.clear();
    require(readProfile().at("profile") == base && saveProfile(first, base).at("ok") == true, "first clean save broken");
    cases.push_back("absent file uses original defaults and permits first save");

    seed(document(base)); files[YM_SETTINGS_FILE] = "{broken"; files[YM_SETTINGS_BACKUP_FILE] = document(first).dump();
    require(readProfile().at("profile") == first && reads == 2, "GET did not use compatible backup");
    require(saveProfile(stale, base).at("profile") == first && writes == 0 && backups == 0, "backup didn't protect stale write");
    require(saveProfile(external, first).at("ok") == true && writes == 1 && backups == 1 && boundaries == 1 && wakes == 1, "recovered baseline cannot save");
    cases.push_back("compatible backup seeds both reads and serialized writes");

    for (int scenario = 0; scenario < 3; ++scenario) {
        seed(document(base));
        if (scenario == 0) files[YM_SETTINGS_FILE] = "";
        if (scenario == 1) files[YM_SETTINGS_FILE] = R"({"schemaVersion":99})";
        if (scenario == 2) files[YM_SETTINGS_FILE] = document(nullptr).dump();
        if (scenario != 0) files[YM_SETTINGS_BACKUP_FILE] = document(first).dump();
        const auto original = files;
        require(readProfile().at("ok") == false && saveProfile(stale, base).at("ok") == false, "confirmed an unwritable settings baseline");
        require(original == files && writes == 0 && backups == 0 && boundaries == 0 && wakes == 0, "broken settings side effect");
    }
    cases.push_back("empty, future-schema and malformed profile documents are not defaults");

    seed(document(base)); failWrite = true;
    require(saveProfile(first, base).at("ok") == false && writes == 0 && boundaries == 0 && wakes == 0, "failed IO updated runtime");
    cases.push_back("failed persistence cannot change runtime or return success");
    json shortcutCases = json::array();
    registerShortcut();
    const auto table = json::array({{{"origin","native-default"},{"defaultKey","enabled"},
        {"enabled",true},{"actionId","window.summon"}}});
    auto shortcutDoc = document(base);
    shortcutDoc["input"] = {{"revision",7},{"buttonMapping",{{"rules",{{"shortcutRules",table}}}}}};
    const json request = {{"expectedRules",table}};
    auto newer = shortcutDoc;
    newer["input"]["buttonMapping"]["rules"]["shortcutRules"][0]["enabled"] = false;
    seed(newer);
    require(shortcutHandler(request).at("reason")=="rule-conflict" && files.at(YM_SETTINGS_FILE)==newer.dump() &&
        reads==1 && !writes && !backups && !shortcutPublications && !g_summonEnabled && g_mouseToggle,
        "stale shortcut request reached write or publish");
    shortcutCases.push_back("same-revision remote table wins; conflict does not write, back up, or publish");
    require(shortcutHandler({{"expectedRules",table},{"enabled",true}}).at("reason")=="invalid-request" && reads==1,
        "request attempting direct bool override entered the setting lock");
    shortcutCases.push_back("direct switch injection cannot enter the guarded path");
    seed(shortcutDoc); files[YM_SETTINGS_BACKUP_FILE] = shortcutDoc.dump(); files[YM_SETTINGS_FILE] = "{broken";
    require(shortcutHandler(request).at("reason")=="settings-unavailable" && reads==1 && !writes && !backups && !shortcutPublications,
        "missing primary reused backup to publish runtime");
    shortcutCases.push_back("invalid primary is rejected even with a matching backup");
    seed(shortcutDoc); failWrite = true;
    require(shortcutHandler(request).at("reason")=="write-failed" && !writes && !shortcutPublications && !g_summonEnabled && g_mouseToggle,
        "failed write changed runtime state or claimed success");
    shortcutCases.push_back("durable write failure leaves runtime untouched");
    seed(shortcutDoc); const auto applied=shortcutHandler(request);
    auto committed = json::parse(files.at(YM_SETTINGS_FILE));
    require(applied.at("ok")==true && applied.at("settings").at("enabled")==true && g_summonEnabled && !g_mouseToggle &&
        readProfile().at("profile")==base && committed.at("input")==shortcutDoc.at("input") &&
        committed.at("gamepad").at("untouched")==83 && writes==1 && backups==1 && shortcutPublications==1,
        "accepted shortcut changed unrelated data or false native readback");
    shortcutCases.push_back("one write and publication leave the input revision, mouse profile, and unrelated fields intact");
    g_summonEnabled=false;
    require(shortcutHandler(request).at("ok")==true && g_summonEnabled && writes==1 && backups==1 && shortcutPublications==2,
        "runtime-only reconciliation repeated disk write");
    require(shortcutHandler(request).at("ok")==true && writes==1 && backups==1 && shortcutPublications==2,
        "idempotent sync wrote or published twice");
    shortcutCases.push_back("matching persisted flags repair memory without disk rotation; complete repeat is a no-op");
    std::cout << json{{"cases", cases}, {"shortcutCases", shortcutCases}, {"platform", "extracted production handlers with in-memory settings and runtime ports"}}.dump() << '\n';
}
