#include "ymcc_desktop_mouse.h"
#include "settings_baseline.h"
#include "controller_persona_settings.h"
#include "desktop_mouse_deck_proof.h"
#include "shortcut_settings_sync.h"
#include <atomic>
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
using DesktopMouseDeckChange = ymcc::desktopMouse::DeckProof::Change;
static ymcc::desktopMouse::DeckProof g_desktopMouseDeckProof;
static std::mutex g_mouseModeMx;
static auto g_desktopMouseProfile = defaults();
static bool g_desktopMouseProfileLoaded = false;
static bool mouseModeSteamDeckBlocked() { return false; }
static json mouseModeSteamDeckState(bool) { return {{"ok", false}}; }
static bool desktopMousePhysicalDeck() { return false; }
static json desktopMouseDeckRejection() { return {{"ok", false}}; }
static std::string mouseModeSelectedBackend() { return "ymcc"; }
static void desktopMouseBoundary() { require(locks == 0, "runtime published under file lock"); ++boundaries; }
static struct MousePolicy { void wake() { ++wakes; } } g_mousePolicy;

#include "production.inc"

static std::mutex g_gamepadSettingsMx;
static bool g_summonEnabled, g_bDoubleMinimize, g_tdpShortcut, g_fpsShortcut, g_killGame, g_openKeyboard,
    g_returnDesktop, g_mouseToggle = true, g_startDoubleF7 = true;
static std::string g_mouseBackend = "ymcc";
static std::atomic<int> g_mousePolicyMode{0},g_desktopMouseBootPreset{-1};
static bool g_mousePolicyStarted=false;
static std::string fixtureWindowsBoot;
static const std::string& bootModeStartupIdentity() {return fixtureWindowsBoot;}
static void selectMouseBackendLocked(const std::string& backend) {g_mouseBackend=backend;}
static struct {
    unsigned calls=0;
    int preset=-1,policy=0;
    std::string backend;
    void resume() {++calls;preset=g_desktopMouseBootPreset.load();policy=g_mousePolicyMode.load();backend=g_mouseBackend;}
} g_mouseFocusReads;
#include "startup-admission.inc"
static std::function<json(const json&)> shortcutHandler;
static void ipc_on(const char* name, std::function<json(const json&)> handler) {
    require(std::string(name)=="summon.syncShortcutRules", "wrong handler");
    shortcutHandler = std::move(handler);
}
static void registerShortcut() {
#include "shortcut-registration.inc"
}

static json readProfile() { return desktopMouseProfileIPC(json::object(), false); }
static json saveProfile(const json& next, const json& baseline) {
    return desktopMouseProfileIPC({{"profile", next}, {"expected", baseline.at("profile")},
        {"expectedCustom", baseline.at("custom")}}, true);
}
static json document(const json& profile, const json& slots = nullptr) {
    json result = {{"schemaVersion", 1}, {"baselineId", "fixture"},
        {"gamepad", {{"desktopMouseProfile", profile}, {"untouched", 83}}}, {"ui", {{"theme", "unchanged"}}}};
    if (!slots.is_null()) result["gamepad"]["desktopMouseCustomProfiles"] = slots;
    return result;
}
static void seed(const json& value) {
    files = {{YM_SETTINGS_FILE, value.dump()}};
    writes = backups = boundaries = wakes = reads = 0; failWrite = false;
}

int main() {
    json cases = json::array();
    const auto base = encode(defaults(0)), alternate = encode(defaults(1));
    const auto presets = json::array({base, alternate});
    auto slot1 = base, slot2 = alternate;
    slot1["preset"] = 2; slot2["preset"] = 3;
    const auto initialSlots = json::array({slot1, slot2});
    const auto snapshot = [&](const json& active, const json& slots) {
        return json{{"ok", true}, {"profile", active}, {"presets", presets}, {"custom", slots}};
    };
    const auto conflict = [&](const json& reply, const json& active, const json& slots) {
        return reply.at("ok") == false && reply.at("reason") == "desktop-mouse-profile-conflict" &&
            reply.at("profile") == active && reply.at("presets") == presets && reply.at("custom") == slots;
    };
    auto first = slot1, second = slot2, stale = slot1;
    first["speed"] = 140; first["arrowRepeat"] = 3;
    second["speed"] = 180; second["arrowRepeat"] = 0;
    stale["deadzone"] = 39;
    const auto firstSlots = json::array({first, slot2}), bothSlots = json::array({first, second});
    seed(document(base));
    const auto viewA = readProfile(), viewB = readProfile();
    require(viewA == snapshot(base, initialSlots) && viewB == viewA && reads == 2 && !writes && !backups,
        "healthy GETs must supply both defaults without migrating disk");
    const auto savedFirst = saveProfile(first, viewA);
    require(savedFirst == snapshot(first, firstSlots), "first write rejected or changed custom 2");
    require(conflict(saveProfile(stale, viewB), first, firstSlots), "stale writer not refused");
    require(json::parse(files.at(YM_SETTINGS_FILE)) == document(first, firstSlots) && writes == 1 && backups == 1 &&
        boundaries == 1 && wakes == 1, "conflict changed storage or runtime");
    cases.push_back("stale active and custom snapshot receives both current slots without a write");

    const auto savedSecond = saveProfile(second, savedFirst);
    require(savedSecond == snapshot(second, bothSlots) && json::parse(files.at(YM_SETTINGS_FILE)) == document(second, bothSlots) &&
        g_desktopMouseProfileLoaded && encode(g_desktopMouseProfile) == second && writes == 2 && backups == 2 &&
        boundaries == 2 && wakes == 2, "custom 2 and active must commit in one write without changing custom 1");
    const auto switched = saveProfile(alternate, savedSecond);
    require(switched == snapshot(alternate, bothSlots) && json::parse(files.at(YM_SETTINGS_FILE)) == document(alternate, bothSlots) &&
        conflict(saveProfile(base, savedSecond), alternate, bothSlots) && writes == 3 && backups == 3 && boundaries == 3 && wakes == 3,
        "builtin switch changed slots or accepted a stale active-only baseline");
    require(saveProfile(first, switched) == snapshot(first, bothSlots) && readProfile() == snapshot(first, bothSlots),
        "custom 1 could not be reselected after switching to a builtin");
    cases.push_back("custom slots persist independently and builtin selection preserves both");

    seed(document(base, bothSlots));
    const auto staleSlotsView = readProfile();
    auto externalSlots = bothSlots; externalSlots[1]["arrowRepeat"] = 1;
    const auto external = document(base, externalSlots).dump();
    files[YM_SETTINGS_FILE] = external;
    require(conflict(saveProfile(first, staleSlotsView), base, externalSlots) && files.at(YM_SETTINGS_FILE) == external &&
        !writes && !backups && !boundaries && !wakes, "stale inactive slot or arrowRepeat bypassed CAS");
    require(encode(g_desktopMouseProfile) == first && readProfile() == snapshot(base, externalSlots), "GET borrowed cached runtime input");
    cases.push_back("a change only to an inactive slot's arrowRepeat conflicts and is read from disk");

    seed(document(base));
    require(desktopMouseProfileIPC({{"profile", first}, {"expected", base}}, true).at("ok") == false,
        "old caller bypassed custom baseline");
    require(saveProfile(first, snapshot(nullptr, initialSlots)).at("ok") == false, "invalid active baseline accepted");
    auto invalidRepeat = first; invalidRepeat["arrowRepeat"] = 1.5;
    require(saveProfile(invalidRepeat, snapshot(base, initialSlots)).at("ok") == false, "noninteger arrowRepeat accepted");
    for (const auto& invalid : {json(nullptr), json::array({slot1}), json::array({slot2, slot1}), json::array({slot1, slot1})})
        require(saveProfile(first, snapshot(base, invalid)).at("ok") == false, "invalid custom baseline accepted");
    require(!reads && !writes && !backups && !boundaries && !wakes, "invalid request entered the settings transaction");
    cases.push_back("both baselines are required and slot identities and arrowRepeat are validated");

    auto legacy = first; legacy.erase("arrowRepeat");
    auto migrated = first; migrated["arrowRepeat"] = base.at("arrowRepeat");
    const auto migratedSlots = json::array({migrated, slot2});
    seed(document(legacy));
    const auto legacyView = readProfile();
    require(legacyView == snapshot(migrated, migratedSlots) && !writes && !backups && !boundaries && !wakes,
        "legacy GET did not project the stored custom without writing");
    require(saveProfile(alternate, legacyView) == snapshot(alternate, migratedSlots) &&
        json::parse(files.at(YM_SETTINGS_FILE)) == document(alternate, migratedSlots) && writes == 1 && backups == 1,
        "builtin activation discarded the legacy custom");
    cases.push_back("legacy preset 2 migrates into custom 1 before builtin activation; missing arrowRepeat gets the codec default");
    ymcc::desktopMouse::Profile resolved;
    const auto sceneGamepad=document(alternate,firstSlots).at("gamepad");
    require(desktopMouseResolveBootPreset(sceneGamepad,2,resolved)&&ymcc::desktopMouse::encode(resolved)==firstSlots.at(0),"scene did not resolve custom 1");
    require(desktopMouseResolveBootPreset(sceneGamepad,3,resolved)&&ymcc::desktopMouse::encode(resolved)==firstSlots.at(1),"scene did not resolve custom 2");
    require(desktopMouseResolveBootPreset(document(legacy).at("gamepad"),2,resolved)&&ymcc::desktopMouse::encode(resolved)==migrated,"scene discarded a legacy custom profile");
    require(desktopMouseResolveBootPreset(document(slot2).at("gamepad"),3,resolved)&&ymcc::desktopMouse::encode(resolved)==slot2,"scene discarded custom 2 when its slot array was absent");
    require(!desktopMouseResolveBootPreset(sceneGamepad,4,resolved),"scene accepted an invalid preset number");
    cases.push_back("boot preset resolver reads both independent slots and legacy profiles");
    auto sameBoot=document(alternate,bothSlots);
    sameBoot["input"]={{"startupObservedBoot","boot-1"},{"outputTarget",{{"persona","disabled"}}}};
    auto& extensions=sameBoot["extensions"];
    extensions={{"bootModesAppliedBoot","boot-1"},{"bootModesActiveBoot","boot-1"},
        {"bootModes",{{"schema",1},{"current","xbox"},{"boot","steam"},
            {"activeSnapshot",{{"input",{{"persona","disabled"},{"mouse","auto"},
                {"mouseBackend","ymcc"},{"desktopMousePreset",3}}}}}}}};
    seed(sameBoot);
    int policy=0;
    require(desktopMouseReadSameBootPreset("boot-1",policy)==3&&policy==1&&!writes,
        "reopen did not select the confirmed slot without changing global settings");
    require(desktopMouseReadSameBootPreset("boot-2",policy)==-1,"new Windows boot replayed the previous template");
    const auto rejected=[&](const char* pointer,const json& value) {
        auto changed=sameBoot;
        changed[json::json_pointer(pointer)]=value;
        seed(changed);
        int unused=0;
        require(desktopMouseReadSameBootPreset("boot-1",unused)==-1&&!writes&&!unused,pointer);
    };
    rejected("/extensions/bootModesActiveBoot",nullptr);
    rejected("/extensions/bootModesAppliedBoot","boot-2");
    rejected("/extensions/bootModes/current","global");
    rejected("/extensions/bootModes/activeSnapshot/input/mouse",nullptr);
    rejected("/extensions/bootModes/activeSnapshot/input/mouseBackend","joyxoff");
    rejected("/extensions/bootModes/activeSnapshot/input/desktopMousePreset",4);
    rejected("/extensions/bootModes/activeSnapshot/input/desktopMousePreset",nullptr);
    rejected("/input/outputTarget/persona","steamdeck");
    cases.push_back("same-boot scene reopen reads the applied snapshot, not the next-boot draft");
    const auto start=[&](const json& settings,const char* boot,int preset,int mode,const char* backend) {
        seed(settings);
        fixtureWindowsBoot=boot;
        g_mousePolicyStarted=false;
        g_mousePolicyMode=2;
        g_desktopMouseBootPreset=-1;
        g_mouseBackend="joyxoff";
        g_mouseFocusReads={};
        const auto before=files;
        mousePolicyStart();
        mousePolicyStart();
        require(g_mouseFocusReads.calls==1&&g_mouseFocusReads.preset==preset&&
            g_mouseFocusReads.policy==mode&&g_mouseFocusReads.backend==backend,
            "startup did not publish the expected config before starting mouse focus reads");
        require(!writes&&files==before,"mouse startup rewrote persistent preferences");
        g_mouseBackend="ymcc";
    };
    start(sameBoot,"boot-1",3,1,"ymcc");
    start(sameBoot,"boot-2",-1,2,"joyxoff");
    auto incomplete=sameBoot;
    incomplete["extensions"].erase("bootModesActiveBoot");
    start(incomplete,"boot-1",-1,2,"joyxoff");
    auto modeOn=sameBoot;
    modeOn["extensions"]["bootModes"]["activeSnapshot"]["input"]["mouse"]="ymcc";
    start(modeOn,"boot-1",3,2,"ymcc");
    cases.push_back("native startup admission publishes the selected backend, policy, and template before focus initialization");

    seed(document(base)); files.clear();
    const auto clean = readProfile();
    require(clean == snapshot(base, initialSlots) && saveProfile(second, clean) == snapshot(second, json::array({slot1, second})),
        "first clean save broken");
    cases.push_back("absent file uses original defaults and permits first save");

    seed(document(base)); files[YM_SETTINGS_FILE] = "{broken"; files[YM_SETTINGS_BACKUP_FILE] = document(first, bothSlots).dump();
    const auto recovered = readProfile();
    require(recovered == snapshot(first, bothSlots) && reads == 2, "GET did not use compatible backup");
    require(conflict(saveProfile(stale, snapshot(first, firstSlots)), first, bothSlots) && !writes && !backups,
        "backup did not protect a stale slot");
    require(saveProfile(stale, recovered) == snapshot(stale, json::array({stale, second})) && writes == 1 && backups == 1 &&
        boundaries == 1 && wakes == 1, "recovered baseline cannot save");
    cases.push_back("compatible backup seeds both reads and serialized writes");

    for (int scenario = 0; scenario < 6; ++scenario) {
        seed(document(base));
        if (scenario == 0) files[YM_SETTINGS_FILE] = "";
        if (scenario == 1) files[YM_SETTINGS_FILE] = R"({"schemaVersion":99})";
        if (scenario == 2) files[YM_SETTINGS_FILE] = document(nullptr).dump();
        if (scenario == 3) files[YM_SETTINGS_FILE] = document(base, json::array({slot2, slot1})).dump();
        if (scenario == 4) files[YM_SETTINGS_FILE] = document(base, json::array({slot1, nullptr})).dump();
        if (scenario == 5) files[YM_SETTINGS_FILE] = R"({"schemaVersion":1,"gamepad":false})";
        if (scenario != 0) files[YM_SETTINGS_BACKUP_FILE] = document(first, bothSlots).dump();
        const auto original = files;
        require(readProfile().at("ok") == false && saveProfile(stale, snapshot(base, initialSlots)).at("ok") == false,
            "confirmed an unwritable settings baseline");
        require(original == files && writes == 0 && backups == 0 && boundaries == 0 && wakes == 0, "broken settings side effect");
    }
    cases.push_back("empty, future-schema and malformed active or slot data are not defaults");

    seed(document(base, bothSlots)); failWrite = true;
    const auto beforeFailure = files;
    const auto runtimeBeforeFailure = g_desktopMouseProfile;
    require(saveProfile(stale, snapshot(base, bothSlots)).at("ok") == false && files == beforeFailure &&
        g_desktopMouseProfile == runtimeBeforeFailure && !writes && !boundaries && !wakes, "failed IO updated runtime");
    cases.push_back("failed persistence cannot change runtime or return success");
    json shortcutCases = json::array();
    registerShortcut();
    const auto table = json::array({{{"origin","native-default"},{"defaultKey","enabled"},
        {"enabled",true},{"actionId","window.summon"}}});
    auto shortcutDoc = document(base, bothSlots);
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
        readProfile()==snapshot(base,bothSlots) && committed.at("input")==shortcutDoc.at("input") &&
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
