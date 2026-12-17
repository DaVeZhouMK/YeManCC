#include "ymcc_desktop_mouse.h"
#include "settings_baseline.h"
#include "controller_persona_settings.h"
#include "desktop_mouse_deck_proof.h"
#include "shortcut_settings_sync.h"
#include "mouse_mode_foreground.h"
#include "mouse_mode_application_rules.h"
#include "mouse_mode_policy.h"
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
static bool failWrite = false, retireBeforeCommit = false, retireAfterCommit = false;
static std::atomic<bool> powerLive{true};
static unsigned shortcutPublications = 0;
static bool checkingBackendCommand = false;
static unsigned backendConfigurationScopes = 0;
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
static bool ymSettingsPreserveMainBeforeWrite(const std::string&, const json* = nullptr,
        const std::function<bool()>& current = {}) {
    if (current && !current()) return false;
    ++backups;
    return true;
}
static json gamepadSerialActionRuleSnapshot(const json&) { return json::object(); }
static bool gamepadSerialActionRulesDiffer(const json&, const json&) { return false; }
namespace GamepadSerialEvent {
struct ConfigurationWrite {
    explicit ConfigurationWrite(bool changed) {
        if(!changed)return;
        if(checkingBackendCommand) { require(locks==0,"backend command scope entered under file lock"); ++backendConfigurationScopes; }
        else { require(locks==1,"publish outside settings lock"); ++shortcutPublications; }
    }
};
static void rulesPublished() {}
}
static bool sgWriteFileAtomic(const std::wstring& path, const std::string& value) {
    require(locks == 1, "write outside lock");
    if (failWrite) return false;
    ++writes; files[path] = value; return true;
}
static bool sgWriteFileAtomicFlags(const std::wstring& path, const std::string& value, bool, std::nullptr_t,
        const std::function<bool()>& current) {
    if (retireBeforeCommit) powerLive = false;
    if (!current()) return false;
    const bool committed = sgWriteFileAtomic(path, value);
    if (committed && retireAfterCommit) powerLive = false;
    return committed;
}
static void ymSettingsBootOwnerCommitted(const json&, const json&) {}
using DesktopMouseDeckChange = ymcc::desktopMouse::DeckProof::Change;
static ymcc::desktopMouse::DeckProof g_desktopMouseDeckProof;
static std::mutex g_mouseModeMx;
static auto g_desktopMouseProfile = defaults();
static bool g_desktopMouseProfileLoaded = false;
static bool mouseModeSteamDeckBlocked() { return false; }
static json mouseModeSteamDeckState(bool) { return {{"ok", false}}; }
static bool desktopMouseDeckUnsupported(bool=true) { return false; }
static json desktopMouseDeckRejection() { return {{"ok", false}}; }
static std::string mouseModeSelectedBackend() { return "ymcc"; }
static void desktopMouseBoundary() { require(locks == 0, "runtime published under file lock"); ++boundaries; }
static struct MousePolicy : ymcc::mousePolicy::Runtime {
    unsigned refreshes=0;
    void wake() { ++wakes; }
    json refresh(const std::function<bool()>& owner) { ++refreshes; return {{"ok",owner()}, {"fixtureRefresh",true}}; }
} g_mousePolicy;
static std::mutex g_gamepadSettingsMx;
struct MouseAutoRulesState {
    json data={{"blacklist",json::array()},{"whitelist",json::array()}};
    ymcc::mousePolicy::AutoOverrides overrides;
    std::string error;
};
static std::atomic<std::shared_ptr<const MouseAutoRulesState>> g_mouseAutoRules{std::make_shared<MouseAutoRulesState>()};
static std::wstring U2W(const std::string& s) { return {s.begin(),s.end()}; }
static std::string W2U(const std::wstring& s) {
    std::string out; for (const auto ch:s) out.push_back(static_cast<char>(ch)); return out;
}

#include "production.inc"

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
static std::function<json(const json&)> shortcutHandler, backendHandler, policyHandler;
static void ipc_on(const char* name, std::function<json(const json&)> handler) {
    if(std::string_view(name)=="mouseMode.setBackend") { backendHandler=std::move(handler); return; }
    if(std::string_view(name)=="mouseMode.setPolicy") { policyHandler=std::move(handler); return; }
    require(std::string(name)=="summon.syncShortcutRules", "wrong handler");
    shortcutHandler = std::move(handler);
}
static json readProfile() { return desktopMouseProfileIPC(json::object(), false); }
static json saveProfile(const json& next, const json& baseline, const std::function<bool()>& current = {}) {
    return desktopMouseProfileIPC({{"profile", next}, {"expected", baseline.at("profile")},
        {"expectedCustom", baseline.at("custom")}}, true, current);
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

#include "boot-owner.inc"

// Isolate the process and power leaves; keep the actual backend admission and IPC wrapper.
static const std::wstring JOYXOFF_EXE = L"fixture-Joyxoff.exe";
static bool g_desktopMouseOwnsJoyHandoff=false;
static std::function<void()> atLegacyCheck;
static bool retireLegacyGamebarMouse(const std::function<bool()>& current) {
    if(atLegacyCheck)atLegacyCheck();
    return !current||current();
}
static json mouseModeStateLocked() { return {{"ok",true}}; }
struct PowerWriteAdmissionRejected : std::runtime_error {using std::runtime_error::runtime_error;};
struct PowerPolicyWriteScope {
    explicit PowerPolicyWriteScope(const json& args) {
        if(args.at("powerPublicationRevision")!=1)throw PowerWriteAdmissionRejected("fixture power retired");
    }
    bool publicationCurrent() const { return powerLive; }
};
static void registerShortcut() {
#include "shortcut-registration.inc"
}
#include "boot-backend.inc"
static std::atomic<std::uint64_t> g_desktopMouseBootProfileEpoch{0},g_desktopMouseFocusEpoch{0};
static void desktopMouseScheduleCursorHook() {}
#include "boot-policy.inc"
static void registerBootBackend() {
#include "boot-backend-registration.inc"
}

static json checkBootBackendOwners(const json& configured) {
    registerBootBackend();
    json cases=json::array();
    for(const char* mode : {"global","xbox","steam","xbox-steam"}) {
        auto saved=configured;
        saved["input"]={{"revision",7},{"startupObservedBoot","boot-a"}};
        saved["extensions"]={{"bootModes",{{"schema",1},{"revision",3},{"boot",mode}}},{"bootModesClaimWriteId","claim-a"}};
        const json request={{"bootContext",{{"input",saved.at("input")},{"extensions",saved.at("extensions")}}},
            {"backend","ymcc"},{"powerScope",{0,0,0}},{"powerPublicationRevision",1}};
        for(const std::string_view kind : {"current","stale-before-dispatch","stale-at-legacy-check","power-at-legacy-check","missing-power"}) {
            seed(saved); powerLive=true; g_mouseBackend="joyxoff"; g_desktopMouseOwnsJoyHandoff=false; g_mousePolicy.refreshes=0;
            auto wire=request;
            auto revised=saved; revised["extensions"]["bootModesClaimWriteId"]="claim-b";
            if(kind=="stale-before-dispatch") files[YM_SETTINGS_FILE]=revised.dump();
            if(kind=="stale-at-legacy-check") atLegacyCheck=[&]{ files[YM_SETTINGS_FILE]=revised.dump(); };
            if(kind=="power-at-legacy-check") atLegacyCheck=[] { powerLive=false; };
            if(kind=="missing-power") wire.erase("powerScope");
            backendConfigurationScopes=0;
            checkingBackendCommand=true;
            const auto reply=backendHandler(wire);
            checkingBackendCommand=false;
            atLegacyCheck={};
            require(backendConfigurationScopes==(kind=="missing-power"?0u:1u),"incorrect backend configuration scope admission");
            if(kind=="current") {
                require(reply.at("ok")==true && g_mouseBackend=="ymcc" && g_desktopMouseOwnsJoyHandoff &&
                    boundaries==1 && g_mousePolicy.refreshes==1 && !reply.contains("savedBackend"),"current boot backend did not apply once as transient selection");
            } else {
                const auto reason=kind=="missing-power"||kind=="power-at-legacy-check"?"power-transition":"boot_request_expired";
                require(reply.at("ok")==false && reply.at("reason")==reason && g_mouseBackend=="joyxoff" &&
                    !g_desktopMouseOwnsJoyHandoff && !boundaries && !g_mousePolicy.refreshes,"obsolete IPC switched backend or refreshed provider");
                if(kind=="missing-power") require(!reads,"missing power entered settings read");
            }
            require(!writes && !backups && !locks && files.at(YM_SETTINGS_FILE)==
                (kind.starts_with("stale-")?revised:saved).dump(),"boot IPC changed ordinary settings");
            cases.push_back({{"mode",mode},{"kind",kind}});
        }
    }
    powerLive=true;
    return cases;
}

static json checkBootPolicyOwners(const json& configured) {
    using namespace ymcc::mousePolicy;
    json cases=json::array();
    for(const char* mode : {"global","xbox","steam","xbox-steam"}) {
        auto saved=configured;
        saved["gamepad"]["mouseMode"]="off";
        saved["gamepad"]["mouseBackend"]="ymcc";
        saved["input"]={{"revision",7},{"startupObservedBoot","boot-a"}};
        saved["extensions"]={{"bootModes",{{"schema",1},{"revision",3},{"boot",mode}}},{"bootModesClaimWriteId","claim-a"}};
        const json request={{"bootContext",{{"input",saved.at("input")},{"extensions",saved.at("extensions")}}},
            {"mode","auto"},{"desktopMousePreset",2},{"powerScope",{0,0,0}},{"powerPublicationRevision",1}};
        for(const std::string_view kind : {"current-auto","stale-claim","invalid-preset","expired-power",
                "claim-retired-in-worker","power-retired-in-worker","claim-retired-after-joy-launch",
                "claim-retired-with-existing-joy","claim-retired-with-pending-desktop-lease",
                "claim-retired-after-desktop-feed"}) {
            auto current=saved,wire=request;
            const bool submitted=kind=="claim-retired-after-joy-launch";
            const bool existing=kind=="claim-retired-with-existing-joy";
            const bool pendingDesktop=kind=="claim-retired-with-pending-desktop-lease";
            const bool startedDesktop=kind=="claim-retired-after-desktop-feed";
            const bool exclusive=pendingDesktop||startedDesktop;
            if(submitted||existing) {
                current["gamepad"]["mouseBackend"]="joyxoff";
                wire.erase("desktopMousePreset");
            }
            auto newer=current;
            newer["extensions"]["bootModesClaimWriteId"]="claim-b";
            if(kind=="stale-claim") current["extensions"]["bootModesClaimWriteId"]="claim-b";
            if(kind=="invalid-preset") wire["desktopMousePreset"]=-1;
            seed(current); powerLive=kind!="expired-power";
            g_desktopMouseBootPreset=-1; g_mousePolicyMode=0;
            const auto priorEpoch=g_desktopMouseBootProfileEpoch.load();
            std::atomic<unsigned> starts{0};
            unsigned releases=0;
            bool providerRunning=existing;
            bool leaseAcquired=false, leaseHeld=false;
            bool retiredInWorker=false;
            auto state=[](bool on) -> json { return {{"ok",true},{"on",on},{"stateKnown",true},
                {"controlAllowed",true},{"provider","ymcc"},{"backend","ymcc"},{"desktopMousePreset",g_desktopMouseBootPreset.load()}}; };
            Runtime& worker=g_mousePolicy;
            const bool late=kind.ends_with("-in-worker");
            const bool runWorker=kind=="current-auto"||late||submitted||existing||exclusive;
            if(runWorker) {
                Deps deps;
                deps.observe=[&] {
                    if(late&&!retiredInWorker&&worker.current()==Mode::Auto) {
                        retiredInWorker=true;
                        if(kind=="claim-retired-in-worker") {
                            SettingsFileGuard guard;
                            files[YM_SETTINGS_FILE]=newer.dump();
                        } else powerLive=false;
                    }
                    Context context{1,10,100,true,false,false};
                    if(exclusive&&worker.current()==Mode::Auto) {
                        context.desktopOnly=context.exclusiveDesktop=true;
                        context.exclusiveInput=pendingDesktop?1:2;
                        if(!leaseAcquired) { leaseAcquired=true; leaseHeld=true; }
                        if(pendingDesktop&&!retiredInWorker) {
                            retiredInWorker=true;
                            SettingsFileGuard guard;
                            files[YM_SETTINGS_FILE]=newer.dump();
                        }
                    }
                    return context;
                };
                deps.apply=[&](bool on,const std::function<bool()>& owner) {
                    if(on) {
                        require(!late,"retired boot request reached provider dispatch");
                        require(owner&&owner(),"worker lost the current boot owner");
                        require(!pendingDesktop,"expired pending lease reached the provider");
                        if(startedDesktop) {
                            require(leaseHeld&&!providerRunning,"exclusive feed started without its lease or more than once");
                            ++starts; providerRunning=true;
                            SettingsFileGuard guard;
                            files[YM_SETTINGS_FILE]=newer.dump();
                            auto result=state(true);
                            result["exclusiveFeedStarted"]=true;
                            return result;
                        }
                        if(submitted||existing) {
                            if(submitted) { require(!providerRunning,"JoyXoff start was submitted twice"); ++starts; providerRunning=true; }
                            SettingsFileGuard guard;
                            files[YM_SETTINGS_FILE]=newer.dump();
                            auto result=state(true);
                            result["backend"]="joyxoff";
                            result[submitted?"joyLaunchSubmitted":"joyEnableUnchanged"]=true;
                            return result;
                        }
                        ++starts;
                    }
                    return state(on);
                };
                deps.release=[&]{
                    require(!exclusive||leaseHeld,"released exclusive input without a lease");
                    ++releases;providerRunning=false;leaseHeld=false;return state(false);
                };
                worker.start(std::move(deps),Mode::Off);
                require(worker.set(Mode::Off).value("stateKnown",false),"policy worker warmup did not settle");
            }
            checkingBackendCommand=true;
            const auto reply=policyHandler(wire);
            checkingBackendCommand=false;
            if(runWorker) worker.stop();
            if(kind=="current-auto") {
                require(reply.at("ok")==true && reply.at("mode")=="auto" && reply.at("desktopMousePreset")==2 &&
                    reply.at("on")==true && starts==1 && g_mousePolicyMode==1 &&
                    g_desktopMouseBootProfileEpoch==priorEpoch+1,"current boot AUTO did not reach worker with its preset");
            } else if(exclusive) {
                require(reply.at("ok")==false && reply.at("reason")=="boot_request_expired" &&
                    reply.value("superseded",false) && reply.at("on")==false && starts==(startedDesktop?1u:0u) &&
                    releases==1 && !providerRunning && !leaseHeld && !reply.contains("exclusiveFeedStarted"),
                    "retired desktop request did not return its pending or started lease exactly once");
                current=newer;
            } else if(submitted||existing) {
                require(reply.at("ok")==false && reply.at("reason")=="boot_request_expired" &&
                    reply.value("superseded",false) && starts==(submitted?1u:0u) &&
                    releases==(submitted?1u:0u) && providerRunning==existing &&
                    !reply.contains("joyLaunchSubmitted") && !reply.contains("joyEnableUnchanged"),
                    "retired outcome must release only the JoyXoff start it submitted");
                current=newer;
            } else if(late) {
                const auto reason=kind=="power-retired-in-worker"?"power-transition":"boot_request_expired";
                require(retiredInWorker && reply.at("ok")==false && reply.at("reason")==reason &&
                    reply.value("superseded",false) && !reply.value("backendReadbackFresh",false) && !starts &&
                    g_desktopMouseBootProfileEpoch==priorEpoch+1,"late retirement failed to reject an already admitted request");
                if(kind=="claim-retired-in-worker") current=newer;
            } else {
                require(reply.at("ok")==false && g_mousePolicyMode==0 && g_desktopMouseBootPreset==-1 &&
                    g_desktopMouseBootProfileEpoch==priorEpoch && !starts,"rejected boot policy mutated runtime intent");
                if(kind=="stale-claim") require(reply.at("reason")=="boot_request_expired","stale policy lost ownership rejection");
                if(kind=="expired-power") require(reply.at("reason")=="power-transition" && !reads,"expired power reached settings");
                if(kind=="invalid-preset") require(!reads,"invalid preset reached settings");
            }
            require(!writes && !backups && !locks && files.at(YM_SETTINGS_FILE)==current.dump(),"boot policy changed ordinary settings");
            cases.push_back({{"mode",mode},{"kind",kind}});
        }
    }
    return cases;
}

static json checkBootPresetOwners(const json& configured) {
    json cases = json::array();
    for (const char* mode : {"global", "xbox", "steam", "xbox-steam"}) {
        auto saved = configured;
        saved["input"] = {{"revision",7},{"startupObservedBoot","boot-a"}};
        saved["extensions"] = {{"bootModes",{{"schema",1},{"revision",3},{"boot",mode},{"current",mode}}},
            {"bootModesAppliedBoot","boot-a"},{"bootModesClaimWriteId","claim-a"}};
        const json expected = {{"input",saved.at("input")},{"extensions",saved.at("extensions")}};
        const json wire = {{"bootContext",expected}};
        const int preset = 2;
        auto record = [&](const char* kind) {
            require(!writes && !backups && !locks, "boot preset admission wrote settings or held a lock");
            cases.push_back({{"mode",mode},{"kind",kind}});
        };
        auto ack = saved;
        ack["input"]["hostAcknowledgedRevision"] = 7;
        ack["extensions"]["unrelated"] = true;
        seed(ack); g_desktopMouseBootPreset = -1;
        require(mouseModeBootOwnerCheck(wire)() && mouseModeAuthorizeBootIntent(expected,&preset).at("ok") == true &&
            g_desktopMouseBootPreset == preset, "current claim with ACK did not publish preset");
        record("current-with-ack");

        for (const char* pointer : {"/input/revision", "/input/startupObservedBoot", "/extensions/bootModes/revision",
                "/extensions/bootModesClaimWriteId", "/extensions/bootModesStartupResult"}) {
            auto newer = saved;
            newer[json::json_pointer(pointer)] = 99;
            seed(saved); g_desktopMouseBootPreset = -1;
            const auto owner = mouseModeBootOwnerCheck(wire);
            require(owner(), "initial owner unexpectedly expired");
            files[YM_SETTINGS_FILE] = newer.dump();
            require(!owner() && mouseModeAuthorizeBootIntent(expected,&preset).at("reason") == "boot_request_expired" &&
                g_desktopMouseBootPreset == -1, "newer settings allowed obsolete preset publication");
            files[YM_SETTINGS_FILE] = saved.dump();
            const auto readsBefore = reads;
            require(!owner() && reads == readsBefore && mouseModeBootOwnerCheck(wire)(), "retired owner revived or kept reading");
            record(pointer);
        }

        seed(saved); g_desktopMouseBootPreset = -1;
        unsigned powerChecks = 0;
        const auto result = mouseModeAuthorizeBootIntent(expected,&preset,[&]{return ++powerChecks == 1;});
        require(result.at("reason") == "power-transition" && powerChecks == 2 && g_desktopMouseBootPreset == -1,
            "expired power permitted preset publication");
        record("power-retired-before-publication");

        seed(saved); g_desktopMouseBootPreset = -1;
        const int invalidPreset = 4;
        require(mouseModeAuthorizeBootIntent(expected,&invalidPreset).at("ok") == false && g_desktopMouseBootPreset == -1,
            "invalid custom preset was published");
        record("invalid-custom-preset");

        seed(saved); g_desktopMouseBootPreset = -1;
        files[YM_SETTINGS_BACKUP_FILE] = saved.dump();
        files[YM_SETTINGS_FILE] = "{broken";
        require(!mouseModeBootOwnerCheck(wire)() &&
            mouseModeAuthorizeBootIntent(expected,&preset).at("reason") == "boot_request_expired" &&
            g_desktopMouseBootPreset == -1, "matching backup admitted obsolete preset despite broken primary");
        record("invalid-primary-with-matching-backup");

        seed(saved);
        auto invalidWire = wire;
        invalidWire["bootContext"]["extensions"]["unknown"] = true;
        bool rejected = false;
        try { (void)mouseModeBootOwnerCheck(invalidWire); }
        catch (const std::runtime_error& error) { rejected = std::string_view(error.what()) == "INVALID_BOOT_MOUSE_CONTEXT"; }
        require(rejected && !reads, "invalid context entered settings read");
        record("invalid-context-before-read");
    }
    return cases;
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

    const auto current = [] { return powerLive.load(); };
    unsigned admissionChecks = 0;
    const auto readsBefore = reads;
    require(desktopMouseProfileIPC(json::object(), false, [&]{return ++admissionChecks < 2;}).at("reason") == "power-transition" &&
        reads == readsBefore, "retired profile GET reached settings disk after lock");
    admissionChecks = 0;
    require(desktopMouseProfileIPC(json::object(), false, [&]{return ++admissionChecks < 3;}).at("reason") == "power-transition" &&
        reads == readsBefore + 1 && writes == 1 && wakes == 1, "retired profile GET exposed the disk result");
    require(desktopMouseProfileIPC(json::object(), false, []{return true;}) == savedFirst,
        "current profile GET did not return the committed value");
    cases.push_back("profile GET rejects retirement under settings lock or after disk read");
    powerLive = false;
    require(saveProfile(second, savedFirst, current).at("reason") == "power-transition" && writes == 1 && wakes == 1,
        "retired request changed profile or runtime at lock admission");
    powerLive = true; retireBeforeCommit = true;
    require(saveProfile(second, savedFirst, current).at("reason") == "power-transition" && writes == 1 && wakes == 1,
        "retired request changed profile or runtime before atomic replacement");
    --backups; // Only the simulated backup was refreshed, not the primary.
    powerLive = true; retireBeforeCommit = false; retireAfterCommit = true;

    const auto savedSecond = saveProfile(second, savedFirst, current);
    require(savedSecond == snapshot(second, bothSlots) && json::parse(files.at(YM_SETTINGS_FILE)) == document(second, bothSlots) &&
        !powerLive && g_desktopMouseProfileLoaded && encode(g_desktopMouseProfile) == second && writes == 2 && backups == 2 &&
        boundaries == 2 && wakes == 2, "custom 2 and active must commit in one write without changing custom 1");
    retireAfterCommit = false;
    cases.push_back("retired profile is denied at lock and replacement, but committed profile is published");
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
    require(ymSettingsPatchSection("gamepad",{{"untouched",84}}),"unrelated preference write failed");
    require(desktopMouseReadSameBootPreset("boot-1",policy)==3&&policy==1,"unrelated save retired the scene template");
    for(const auto* scene:{"xbox","steam","xbox-steam"}){
        auto active=sameBoot;
        active["extensions"]["bootModes"]["current"]=scene;
        active["extensions"]["bootModes"]["scenes"][scene]["overrides"]["input"]["desktopMousePreset"]=3;
        for(const auto& patch:{json{{"mouseMode","off"}},json{{"mouseBackend","joyxoff"}}}){
            seed(active);
            failWrite=true;
            require(!ymSettingsPatchSection("gamepad",patch)&&json::parse(files.at(YM_SETTINGS_FILE))==active,
                "failed ordinary preference write changed the active snapshot");
            failWrite=false;
            require(desktopMouseReadSameBootPreset("boot-1",policy)==3&&policy==1,"failed save retired a valid template");
            require(ymSettingsPatchSection("gamepad",patch),"ordinary mouse preference write failed");
            int ordinaryPolicy=0;
            require(desktopMouseReadSameBootPreset("boot-1",ordinaryPolicy)==-1&&!ordinaryPolicy,
                "reopening restored a scene mouse template over a newer ordinary preference");
            auto intended=active;
            intended["gamepad"].update(patch);
            intended["extensions"]["bootModes"]["activeSnapshot"]["input"].erase("desktopMousePreset");
            require(json::parse(files.at(YM_SETTINGS_FILE))==intended,
                "ordinary preference save changed fields outside the patch and active preset");
        }
    }
    cases.push_back("ordinary mouse mode/backend saves retire same-boot template without disturbing boot claim; unrelated save preserves it");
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
    const json request = {{"expectedRules",table},{"powerScope",{1,1,1}},{"powerPublicationRevision",1}};
    seed(shortcutDoc);
    require(shortcutHandler({{"expectedRules",table}}).at("reason")=="invalid-request"&&!reads&&!writes,
        "unscoped shortcut request reached settings read");
    const auto priorPublications=shortcutPublications;
    powerLive=false;
    require(shortcutHandler(request).at("reason")=="power-transition"&&!reads&&!writes&&shortcutPublications==priorPublications,
        "power retired before settings read still entered sync");
    powerLive=true; retireBeforeCommit=true;
    require(shortcutHandler(request).at("reason")=="power-transition"&&!writes&&shortcutPublications==priorPublications,
        "power retired at replacement still wrote or published");
    powerLive=true; retireBeforeCommit=false; retireAfterCommit=true;
    require(shortcutHandler(request).at("reason")=="power-transition"&&writes==1&&shortcutPublications==priorPublications,
        "power retired after durable write still published runtime");
    retireAfterCommit=false; powerLive=true;
    shortcutCases.push_back("missing permit and expiry before read, at replace or after durable write cannot publish");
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
    json ruleCases = json::array();
    seed(document(base));
    const auto blankRules = g_mouseAutoRules.load();
    const auto ruleRequest = json{{"blacklist",{"example.exe"}},{"expected",blankRules->data}};
    powerLive = false;
    require(mouseAutoRulesSet(ruleRequest,current).at("reason") == "power-transition" && !writes && !wakes,
        "retired rule request reached persistence");
    ruleCases.push_back("retired before serialization");
    powerLive = true; retireBeforeCommit = true;
    require(mouseAutoRulesSet(ruleRequest,current).at("reason") == "power-transition" && !writes && !wakes &&
        g_mouseAutoRules.load() == blankRules, "retired rule request published or committed");
    ruleCases.push_back("retired at replacement preserves runtime");
    powerLive = true; retireBeforeCommit = false; retireAfterCommit = true;
    require(mouseAutoRulesSet(ruleRequest,current).at("ok") == true && !powerLive && writes == 1 && wakes == 1 &&
        json::parse(files.at(YM_SETTINGS_FILE))["gamepad"]["mouseAutoRules"] == g_mouseAutoRules.load()->data,
        "committed rules not published after late retirement");
    ruleCases.push_back("committed rule receipt retained");
    const auto bootOwnerCases = checkBootPresetOwners(document(base,bothSlots));
    const auto bootBackendCases = checkBootBackendOwners(document(base,bothSlots));
    std::cout << json{{"cases", cases}, {"shortcutCases", shortcutCases}, {"ruleCases", ruleCases}, {"bootOwnerCases", bootOwnerCases},
        {"bootBackendCases", bootBackendCases},
        {"bootPolicyCases", checkBootPolicyOwners(document(base,bothSlots))},
        {"platform", "extracted production handlers with in-memory settings and runtime ports"}}.dump() << '\n';
}
