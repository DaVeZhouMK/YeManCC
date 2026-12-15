#ifndef NOMINMAX
#define NOMINMAX
#endif
#include "screen_touchpads.h"
#include "screen_touchpad_profile_store.h"
#include "boot_mode_preferences.h"
#include <iostream>
using namespace ymcc::screenpads;
int wmain(int argc,wchar_t** argv) {
    if(argc!=2)return 2;
    dryRun=true; // Production state machines only. No initialize(), HWNDs, or system input.
    Json cases=Json::array();bool passed=true;
    auto check=[&](const char* name,bool ok){passed=passed&&ok;cases.push_back({{"name",name},{"ok",ok}});};
    ProfileBank bank;Config parsed;
    {
        namespace boot = ymcc::bootPreferences;
        for (const char* mode : {"global", "xbox", "steam", "xbox-steam"}) {
            Json document=Json::object();
            document["sleep"]={{"mode","custom"},{"pauseGameOnSleep",false},{"retryOnSleepTimeout",true}};
            document["screenTouchpads"]=bank.json();
            auto& storedMode=document["extensions"]["bootModes"];
            storedMode={{"schema",1},{"revision",4},{"current",mode}};
            storedMode["global"]["sleep"]["config"]={{"mode","custom"},{"pauseGameOnSleep",false},{"retryOnSleepTimeout",true}};
            storedMode["global"]["touch"]["profiles"]=bank.json()["profiles"];
            storedMode["scenes"]["steam"]["overrides"]["sleep"]["config"]={{"pauseGameOnSleep",false}};
            const Json scenes = document["extensions"]["bootModes"]["scenes"];
            const Json originalMode=storedMode;
            Json prepared;
            check("ordinary-native-sleep-updates-only-shared-section",boot::prepareSection(prepared,document,"sleep",{{"pauseGameOnSleep",true}},boot::WriteOrigin::Ordinary) &&
                prepared["pauseGameOnSleep"]==true && prepared["mode"]=="custom" && document["extensions"]["bootModes"]==originalMode);
            check("ordinary-native-save-preserves-independent-scenes",document["extensions"]["bootModes"]["scenes"]==scenes);
            auto touch=bank.json();touch["profiles"]["elite"]["transparency"]=61;
            touch["profiles"]["disabled"]["scale"]=170;
            const Json intent={{"elite",{{"transparency",61}}}};
            check("ordinary-native-touch-updates-global-in-one-document",boot::rememberSection(document,"screenTouchpads",touch,intent) &&
                document["extensions"]["bootModes"]["global"]["touch"]["profiles"]["elite"]["transparency"]==61 &&
                document["extensions"]["bootModes"]["global"]["touch"]["profiles"]["disabled"]["scale"]==bank.json()["profiles"]["disabled"]["scale"] &&
                document["extensions"]["bootModes"]["revision"]==5);
            const auto original=document;
            check("native-noop-save-does-not-advance-mode-revision",boot::rememberSection(document,"screenTouchpads",touch,intent) && document==original);
            auto legacy=original;
            auto& raw=legacy["extensions"]["bootModes"];
            raw["global"].erase("touch");
            raw["unresolvedGlobal"]=Json::array({"monitor"});
            check("first-partial-touch-preserves-unknown-fields",boot::rememberSection(legacy,"screenTouchpads",touch,intent) &&
                raw["global"]["touch"]["profiles"]==intent && raw["unresolvedGlobal"]==Json::array({"monitor","touch"}) &&
                raw["scenes"]==scenes && raw["revision"]==6);
            const Json brightness={{"brightness",43}};
            check("first-brightness-is-not-a-complete-display",boot::rememberDisplay(legacy,brightness) &&
                raw["global"]["display"]==brightness && raw["unresolvedGlobal"]==Json::array({"monitor","touch","display"}) &&
                raw["revision"]==7);
            const auto first=legacy;
            check("partial-repeats-preserve-revision-and-markers",boot::rememberDisplay(legacy,brightness) &&
                boot::rememberSection(legacy,"screenTouchpads",touch,intent) && legacy==first);
            auto absent=original;
            auto& absentMode=absent["extensions"]["bootModes"];
            check("first-display-creates-missing-marker",boot::rememberDisplay(absent,brightness) &&
                absentMode["unresolvedGlobal"]==Json::array({"display"}));
            absentMode["global"].erase("display");
            check("recreated-module-preserves-single-marker",boot::rememberDisplay(absent,brightness) &&
                absentMode["unresolvedGlobal"]==Json::array({"display"}));
            auto saturated=original;
            saturated["extensions"]["bootModes"]["revision"]=9007199254740991LL;
            const auto saturatedBefore=saturated;
            check("failed-write-does-not-leak-new-marker",!boot::rememberDisplay(saturated,brightness) && saturated==saturatedBefore);
            auto bad=original;
            bad["extensions"]["bootModes"]["global"].erase("touch");
            bad["extensions"]["bootModes"]["unresolvedGlobal"]="invalid";
            const auto badBefore=bad;
            check("partial-edits-reject-broken-markers-without-mutation",!boot::rememberDisplay(bad,brightness) &&
                !boot::rememberSection(bad,"screenTouchpads",touch,intent) && bad==badBefore);
            document["extensions"]["bootModes"]["revision"]=9007199254740991LL;
            const auto overflow=document;
            check("native-invalid-mode-revision-does-not-reject-shared-sleep",boot::prepareSection(prepared,document,"sleep",{{"retryOnSleepTimeout",false}},boot::WriteOrigin::Ordinary) && prepared["retryOnSleepTimeout"]==false && document==overflow);
            auto malformed=overflow;malformed["extensions"]["bootModes"]["global"]=nullptr;
            const auto malformedBefore=malformed;
            check("native-malformed-mode-global-does-not-reject-shared-sleep",boot::prepareSection(prepared,malformed,"sleep",{{"autoWakeRecovery",true}},boot::WriteOrigin::Ordinary) && prepared["autoWakeRecovery"]==true && malformed==malformedBefore);
        }
    }
    {
        const auto saved = bank.json();
        Json patches = Json::object(), expected = Json::object();
        for (int i = 0; i < 4; ++i) {
            const auto name = profileName(i);
            patches[name] = {{"transparency", 65}};
            expected[name] = configJson(bank.slots[i]);
        }
        available = false; psAvailable = false;
        const auto staged = stageProfileSave(saved, patches, expected);
        check("profile-batch-stages-all-inactive-personas-without-device-availability", staged.ok && staged.changedMask == 15);
        check("profile-batch-staging-does-not-mutate-original-bank", bank.json() == saved);
        auto invalid = patches; invalid["steamdeck"]["transparency"] = -1;
        const auto rejected = stageProfileSave(saved, invalid, expected);
        check("profile-batch-invalid-late-persona-cannot-commit-earlier-personas", !rejected.ok && rejected.persona == "steamdeck" && bank.json() == saved);
        auto stale = expected; stale["elite"]["transparency"] = 17;
        const auto conflict = stageProfileSave(saved, patches, stale);
        check("profile-batch-compares-each-changed-field-before-commit", !conflict.ok && conflict.reason == "profile-settings-conflict" && bank.json() == saved);
        auto wrong = patches; wrong["elite"]["leftMode"] = "steamdeck";
        const auto wrongPersona = stageProfileSave(saved, wrong, expected);
        check("profile-batch-preserves-static-persona-mapping-restrictions", !wrongPersona.ok && wrongPersona.reason == "persona-mapping-not-supported");
    }
    for(int i=0;i<4;++i){
        auto cfg=profileDefault(i);
        check("all-four-personas-default-to-opposite-and-15s",cfg.summonPosition==SummonPosition::Opposite&&cfg.summonEnabled&&cfg.autoHideSeconds==15);
        summonWindowOnLeft=false;check("right-YMCC-resolves-opposite-left",effectiveSummonPosition(cfg)==SummonPosition::Left);
        summonWindowOnLeft=true;check("left-YMCC-resolves-opposite-right",effectiveSummonPosition(cfg)==SummonPosition::Right);
        cfg.summonPosition=SummonPosition::Same;check("left-YMCC-resolves-same-left",effectiveSummonPosition(cfg)==SummonPosition::Left);
        summonWindowOnLeft=false;check("right-YMCC-resolves-same-right",effectiveSummonPosition(cfg)==SummonPosition::Right);
    }
    for(const auto& legacyPosition:{"off","left","right"}){
        Json profiles=Json::object();for(int i=0;i<4;++i)profiles[profileName(i)]={{"summonPosition",legacyPosition},{"summonEnabled",false},{"scale",135}};
        const ProfileBank old(Json{{"profiles",profiles}});
        for(int i=0;i<4;++i)check("old-absolute-or-disabled-summon-migrates-only-its-position",old.slots[i].summonPosition==SummonPosition::Opposite&&old.slots[i].summonEnabled&&old.slots[i].scale==135);
        auto saved=old.json();for(int i=0;i<4;++i)saved["profiles"][profileName(i)]["summonPosition"]="same";
        const ProfileBank edited(saved);for(int i=0;i<4;++i)check("saved-same-choice-survives-profile-reload",edited.slots[i].summonPosition==SummonPosition::Same);
        for(int i=0;i<4;++i){saved["profiles"][profileName(i)]["summonPosition"]="off";saved["profiles"][profileName(i)]["summonEnabled"]=false;}
        const ProfileBank disabled(saved);for(int i=0;i<4;++i)check("saved-new-off-choice-is-not-remigrated",disabled.slots[i].summonPosition==SummonPosition::Off&&!disabled.slots[i].summonEnabled);
    }

    check("legacy-profiles-default-master-on",bank.slots[0].masterEnabled&&bank.slots[1].masterEnabled&&bank.slots[2].masterEnabled&&bank.slots[3].masterEnabled);
    const Json legacy={{"profiles",{{"steamdeck",{{"layout","dual"},{"leftMode","wasd"},{"rightMode","mouse"},{"specialMask",2},{"rearMask",5}}}}}};
    const ProfileBank migrated(legacy);
    check("legacy-values-preserved",migrated.slots[1].masterEnabled&&migrated.slots[1].left==Mode::Wasd&&migrated.slots[1].right==Mode::Mouse&&migrated.slots[1].specialMask==2&&migrated.slots[1].rearMask==5);
    Config deck=migrated.slots[1];deck.scale=135;deck.summonPosition=SummonPosition::Left;
    const Json before=configJson(deck);
    check("master-off-strict-parse",parseConfig({{"masterEnabled",false}},deck,parsed)&&!parsed.masterEnabled);
    Json expected=before;expected["masterEnabled"]=false;
    check("off-preserves-all-configured-values",configJson(parsed)==expected);
    for(const auto& invalid:Json::array({1,"false",nullptr,Json::object()}))check("nonboolean-master-rejected",!parseConfig({{"masterEnabled",invalid}},deck,parsed));
    parseConfig({{"masterEnabled",false}},deck,parsed);bank.slots[1]=parsed;
    const ProfileBank reloaded(bank.json());
    check("persona-bank-roundtrip-keeps-independent-master",!reloaded.slots[1].masterEnabled&&reloaded.slots[2].masterEnabled&&reloaded.slots[3].masterEnabled&&configJson(reloaded.slots[1])==configJson(parsed));
    Config restored;parseConfig({{"masterEnabled",true}},reloaded.slots[1],restored);
    check("reenable-restores-identical-settings",configJson(restored)==before);
    Core keyCore;keyCore.config=deck;
    check("keyboard-contact-before-off-is-held",keyCore.event(0,1,0,180,20,200,200,1).keys!=0);
    keyCore.config.masterEnabled=false;
    check("off-does-not-publish-held-keys-or-feedback",keyCore.current().keys==0&&keyCore.current().hapticContacts==0&&keyCore.event(0,2,0,30,30,200,200,2).keys==0);
    Core nativeCore;nativeCore.config=profileDefault(1);nativeCore.event(0,7,0,30,30,200,200,1);
    check("native-contact-before-off-is-present",nativeCore.snapshot(1).left.down);
    nativeCore.config.masterEnabled=false;
    check("off-does-not-publish-native-contacts",!nativeCore.snapshot(2).present);
    activeProfile.store(1);appliedProfile.store(1);controlTargetEnabled.store(true);
    deck.specialMask=3;deck.rearMask=15;
    check("configured-buttons-admitted-before-off",buttonPermitted(deck,0)&&buttonPermitted(deck,1)&&buttonPermitted(deck,3));
    deck.masterEnabled=false;
    bool blocked=true;for(int i=0;i<7;++i)blocked=blocked&&!buttonPermitted(deck,i);
    check("master-blocks-summon-special-and-rear-buttons",blocked);
    buttonEventAtHit(deck,1,3,0,true);
    check("master-blocks-button-input",screenButtonMask.load()==0&&buttonContacts[1]==0);
    Config live=profileDefault(1);live.left=Mode::Wasd;live.right=Mode::Mouse;configure(live,1);
    core.event(0,1,0,190,10,200,200,1);buttonEventAtHit(live,1,4,0,true);
    live.masterEnabled=false;const bool reset=configure(live,1);
    check("configure-off-releases-existing-contact-and-button",reset&&!core.pads[0].down&&screenButtonMask.load()==0&&buttonContacts[1]==0);
    check("configure-off-closes-runtime-admission",!enabled.load()&&!nativeMode.load()&&!getConfig().masterEnabled&&getConfig().enabled);
    check("off-retains-no-autohide-timer",autoHideVisibleMask(live)==0&&autoHide.timer==0);
    live.masterEnabled=true;configure(live,1);
    check("reenable-does-not-replay-held-input",enabled.load()&&!core.pads[0].down&&core.current().keys==0&&buttonSnapshot()==0);
    Config sony=profileDefault(2);sony.masterEnabled=false;configure(sony,2);
    check("off-closes-native-mapping-atomic",!enabled.load()&&!nativeMode.load());
    bool noWindows=true;for(HWND h:windows)noWindows=noWindows&&!h;for(HWND h:buttonWindows)noWindows=noWindows&&!h;
    check("no-real-window-or-owner-started",noWindows&&!initialized);
    std::ofstream out(std::filesystem::path(argv[1]),std::ios::binary);
    out<<Json{{"ok",passed},{"cases",cases},{"systemInputInjected",false},{"hardwareWrites",0},{"windowsCreated",false},{"nativeRuntimeStarted",false}}.dump(2);
    std::cout<<"SCREEN_TOUCHPAD_MASTER_OK="<<passed<<" checks="<<cases.size()<<"\n";
    return passed&&out.good()?0:3;
}
