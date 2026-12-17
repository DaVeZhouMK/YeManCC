#ifdef YMCC_STEAM_MENU_POPUP_CONTINUATION_ONLY
#ifndef NOMINMAX
#define NOMINMAX
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include "steam_menu_popup_continuation.h"
#include <functional>
#include <memory>
#include <optional>
#include <string>
#ifdef YMCC_MENU_PAGE_PRESENTATION_TAIL
#include "fixtures/steam_menu_native_page_cases.inc"
int main(int argc,char**argv){return menuNativePageFixture(argc,argv);}
#else
#include "fixtures/steam_menu_native_continuation_cases.inc"
int main(int argc,char**argv){return menuNativeContinuationFixture(argc,argv);}
#endif
#else
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
namespace screenPressFixture {
static bool active=false;
static HWND foreground=nullptr;
static const HWND a=reinterpret_cast<HWND>(101),b=reinterpret_cast<HWND>(102),
    steam=reinterpret_cast<HWND>(103),button=reinterpret_cast<HWND>(104);
static DWORD aPid=201;
static HWND foregroundWindow(){return active?foreground:GetForegroundWindow();}
static DWORD windowThread(HWND window,DWORD* pid){
    if(!active)return GetWindowThreadProcessId(window,pid);
    if(window==a){*pid=aPid;return 301;}
    if(window==b){*pid=202;return 302;}
    if(window==steam){*pid=203;return 303;}
    if(window==button){*pid=GetCurrentProcessId();return 304;}
    *pid=0;return 0;
}
}
#define GetForegroundWindow screenPressFixture::foregroundWindow
#define GetWindowThreadProcessId screenPressFixture::windowThread
#include "steam_qam_origin.h"
#undef GetWindowThreadProcessId
#undef GetForegroundWindow
#include "screen_touchpads.h"
#include "screen_special_actions.h"
#include <iostream>
using namespace ymcc::screenpads;
static void pump() {
    MSG message{};while(PeekMessageW(&message,nullptr,0,0,PM_REMOVE))DispatchMessageW(&message);
}
static std::vector<StandaloneAction> dispatched;
static bool deferAction=false,acceptAction=true;
static UINT_PTR deferredGeneration=0;
static bool recordAction(StandaloneAction action,UINT_PTR generation,const ScreenQuickAccessPress*) {
    dispatched.push_back(action);deferredGeneration=generation;
    if(acceptAction && !deferAction)standaloneFinish(generation,StandaloneStatus::Accepted);
    return acceptAction;
}
#include "steam_qam_followup.h"

// Deliver stale results after a second press. Exercise the real ticket state
// with simulated power transitions and no Steam, hardware, or OS timer.
template<class Check> static void checkQuickAccessTicketRaces(Check check) {
    namespace q=ymcc::qamfollowup;
    using namespace ymcc::sleeppower;
    using Source=NativeSteamQamOrigin::Source;
    static SharedPowerV1 power;
    static unsigned submissions=0;
    power={};power.generation=1;power.flags=kKnown|kHardwareAllowed;
    q::admitted=[](const q::Ticket& ticket){return samePowerRevocation(ticket.powerScope,power);};
    q::submit=[](const q::Ticket&,const char*,bool){++submissions;return true;};
    for(auto source:{Source::Foreground,Source::SteamMain,Source::YmccGame,Source::YmccIdle})
    for(bool deck:{false,true})for(unsigned wakes=0;wakes<=2;++wakes)
    for(const std::string action:{"abandon","busy","delivered","retry"}){
        NativeSteamQamOrigin origin{};
        origin.source=source;origin.edgeTime=10000;origin.edgeTick=GetTickCount64();
        q::begin(nullptr,deck,power.generation,&power,origin);
        const auto old=q::snapshot();
        bool ok=q::valid(old)&&!q::timerOwner;
        for(unsigned i=0;i<wakes;++i){
            ++power.generation;++power.suspendSerial;++power.observedNotificationSequence;
            ok=ok&&!q::valid(old);
        }
        q::begin(nullptr,deck,power.generation,&power,origin);
        const auto current=q::snapshot();
        ok=ok&&current.generation!=old.generation&&!q::valid(old);
        if(action=="abandon")q::abandon(old);
        else if(action=="busy")q::complete(old,{{"ok",false},{"reason","live-busy"},{"mutated",false}},true);
        else if(action=="delivered")q::complete(old,{{"ok",true},{"keyDelivered",true}},true);
        else q::launch(old,"menu.qam.retry",true);
        ok=ok&&q::valid(current)&&!q::pending.load();
        q::launch(current,"menu.qam.retry",true);
        ok=ok&&!q::pending.load()&&!submissions&&!q::timerOwner;
        q::complete(current,{{"ok",false},{"mutated",false},{"reason","steam-qam-main-edge-expired"}},true);
        check(std::string("qam-ticket-")+origin.sourceName()+(deck?"-deck-":"-touch-")+
            std::to_string(wakes)+"-wakes-"+action,ok&&!q::valid(current)&&!q::pending.load());
    }
    q::cancel();q::admitted=nullptr;q::submit=nullptr;
}
template<class Check> static void checkQuickAccessPress(const Config& cfg,Check check) {
    using namespace screenPressFixture;
    using namespace ymcc::sleeppower;
    static SharedPowerV1 power;
    static unsigned captures=0,submits=0,qualified=0;
    static ScreenQuickAccessPress submitted;
    power.generation=17;power.flags=kKnown|kHardwareAllowed;
    captures=submits=qualified=0;active=true;aPid=201;foreground=a;
    standaloneCancel();
    quickAccessCapture=[](ScreenQuickAccessPress& press,const QuickAccessActivation& activation) noexcept {
        ++captures;press.power=power;
        press.origin.window=foreground;press.origin.edgeTick=GetTickCount64();press.origin.edgeTime=100;
        if(activation.button && activation.button==foreground){
            press.origin.window=activation.previous;
            press.origin.touchButton=activation.button;press.origin.touchButtonPid=GetCurrentProcessId();
            press.origin.touchButtonActivated=activation.tick;press.origin.touchButtonLimit=kMenuSignalMaxMs;
        }
        press.origin.windowThread=windowThread(press.origin.window,&press.origin.windowPid);
    };
    standaloneSubmit=[](StandaloneAction action,UINT_PTR generation,const ScreenQuickAccessPress* press){
        ++submits;
        if(press){
            submitted=*press;
            if(action==StandaloneAction::SteamQuickAccess&&press->origin.current()&&samePowerRevocation(press->power,power))++qualified;
        }
        standaloneFinish(generation,StandaloneStatus::Accepted);return true;
    };
    const auto edge=[&](UINT32 id,int phase,bool inside=true,bool canceled=false){buttonEventAtHit(cfg,2,id,phase,inside,canceled);};
    edge(801,0);const auto down=quickAccessPress.origin.edgeTick;
    edge(801,1);edge(899,2);
    check("qam-down-origin-capture-once-before-release",captures==1&&submits==0&&buttonContacts[2]==801&&quickAccessPress.origin.window==a);
    edge(801,2);edge(801,2);
    check("qam-down-origin-matching-up-once",captures==1&&submits==1&&qualified==1&&submitted.origin.edgeTick==down&&submitted.origin.window==a&&!quickAccessPress.generation);
    for(auto next:{b,steam}){
        foreground=a;const auto prior=submits;
        edge(802,0);foreground=next;
        // A later activation record must not replace the admitted DOWN target.
        quickAccessActivation={button,next,0,0,GetTickCount64(),101};edge(802,2);
        check(next==b?"qam-down-origin-no-retarget-to-game-b":"qam-down-origin-no-retarget-to-steam",
            submits==prior+1&&qualified==1&&submitted.origin.window==a&&submitted.origin.windowPid==201);
    }
    foreground=a;edge(803,0);aPid=999;edge(803,2);
    check("qam-down-origin-reused-hwnd-rejected",qualified==1&&submitted.origin.windowPid==201);aPid=201;
    foreground=button;quickAccessActivation={button,a,201,301,GetTickCount64(),100};edge(804,0);edge(804,2);
    check("qam-down-origin-same-activation-handoff",qualified==2&&submitted.origin.window==a&&submitted.origin.touchButton==button);
    foreground=a;edge(805,0);++power.suspendSerial;edge(805,2);
    check("qam-down-origin-power-not-recaptured",qualified==2&&submitted.power.suspendSerial!=power.suspendSerial);
    const auto prior=submits;
    edge(806,0);edge(806,2,true,true);edge(806,2);
    check("qam-down-origin-cancel-retires-contact",submits==prior&&!quickAccessPress.generation);
    edge(807,0);handleButtonCaptureLoss(2,807);edge(807,2);
    check("qam-down-origin-capture-loss-retires-contact",submits==prior&&!quickAccessPress.generation);
    edge(808,0);edge(808,1,false);edge(808,2,false);
    check("qam-down-origin-release-outside-retires-contact",submits==prior&&!quickAccessPress.generation);
    edge(809,0);standaloneCancel();edge(809,2);
    check("qam-down-origin-generation-change-refuses-up",submits==prior&&!quickAccessPress.generation);
    edge(810,0);menuSignalExpires[1].store(GetTickCount64());edge(810,2);
    check("qam-down-origin-expired-up-refused",submits==prior&&!quickAccessPress.generation);
    edge(811,0);menuSignalExpires[1].store(GetTickCount64());foreground=b;edge(812,0);edge(811,2);
    check("qam-down-origin-expired-contact-does-not-poison-next",submits==prior&&quickAccessPress.origin.window==b&&buttonContacts[2]==812);
    edge(812,2);
    check("qam-down-origin-reclaimed-current-up-once",submits==prior+1&&qualified==3&&submitted.origin.window==b&&!quickAccessPress.generation);
    const auto oldButton=buttonWindows[2];buttonWindows[2]=button;
    const auto late=[&](UINT32 id,QuickAccessActivation notice,bool expected){
        foreground=a;edge(id,0);
        const auto captured=quickAccessPress.origin;
        const auto count=qualified;
        foreground=button;notice.tick=GetTickCount64();quickAccessActivation=notice;edge(id,2);
        return qualified==count+unsigned(expected)&&submitted.origin.window==a&&
            submitted.origin.edgeTick==captured.edgeTick&&submitted.origin.edgeTime==captured.edgeTime&&
            submitted.origin.touchButton==(expected?button:nullptr)&&!quickAccessActivation.button;
    };
    check("qam-button-activation-after-down",late(813,{button,a,201,301,0,101},true));
    check("qam-late-button-wrong-thread",late(814,{button,a,201,302,0,101},false));
    check("qam-late-button-wrong-process",late(815,{button,a,202,301,0,101},false));
    check("qam-late-button-wrong-window",late(816,{button,b,202,302,0,101},false));
    check("qam-late-button-old-edge",late(817,{button,a,201,301,0,99},false));
    check("qam-late-button-other-button",late(818,{steam,a,201,301,0,101},false));
    const auto reclaim=[&](UINT32 id,int offset,bool expected){
        foreground=b;edge(id,0);
        const auto expiry=GetTickCount64()-10;
        menuSignalExpires[1].store(expiry);
        foreground=button;quickAccessActivation={button,a,201,301,expiry+offset,101};
        const auto priorSubmits=submits;
        edge(id+1,0);edge(id,2);
        const bool retained=buttonContacts[2]==id+1&&submits==priorSubmits;
        edge(id+1,2);
        return retained&&submits==priorSubmits+1&&!quickAccessActivation.button&&
            submitted.origin.window==(expected?a:button)&&submitted.origin.touchButton==(expected?button:nullptr);
    };
    check("qam-reclaim-preserves-new-activation",reclaim(820,1,true));
    check("qam-reclaim-discards-old-activation",reclaim(822,-1,false));
    check("qam-reclaim-discards-ambiguous-tick",reclaim(824,0,false));
    for(UINT32 id:{826u,827u,828u}){
        foreground=b;edge(id,0);
        const auto before=submits;
        menuSignalExpires[1].store(GetTickCount64()-10);
        quickAccessActivation={button,a,201,301,GetTickCount64(),101};
        if(id==826)handleButtonCaptureLoss(2,id);
        else if(id==827)handleButtonCaptureLoss(2,0,true);
        else edge(id,2,true,true);
        check(id==826?"qam-expired-capture-loss-clears-activation":
              id==827?"qam-expired-cancel-all-clears-activation":"qam-expired-cancel-up-clears-activation",
              before==submits&&!quickAccessActivation.button&&!buttonContacts[2]&&!quickAccessPress.generation);
    }
    buttonWindows[2]=oldButton;
    quickAccessCapture=nullptr;standaloneSubmit=recordAction;active=false;
}
template<class Check> static void checkStandalonePowerPress(Check check) {
    using namespace ymcc::sleeppower;
    static SharedPowerV1 power;
    static unsigned captures=0,submits=0,actions=0;
    static ScreenQuickAccessPress submitted;
    power={};power.generation=17;power.flags=kKnown|kHardwareAllowed;
    captures=submits=actions=0;
    standaloneCancel();
    quickAccessCapture=[](ScreenQuickAccessPress& press,const QuickAccessActivation&) noexcept {++captures;press.power=power;};
    standaloneSubmit=[](StandaloneAction action,UINT_PTR generation,const ScreenQuickAccessPress* press){
        ++submits;
        const bool current=press&&press->generation==generation&&press->action==action&&samePowerRevocation(press->power,power);
        if(press)submitted=*press;
        if(current)++actions;
        standaloneFinish(generation,current?StandaloneStatus::Accepted:StandaloneStatus::PowerBlocked);return true;
    };
    auto cfg=profileDefault(0);cfg.standaloneSpecialMode=StandaloneSpecialMode::PS5;activeProfile=appliedProfile=0;
    {std::lock_guard<std::mutex> lock(mutex);core.config=cfg;}
    for(const int index:{1,2}){
        const auto action=index==1?StandaloneAction::SteamMainMenu:StandaloneAction::MicrophoneMute;
        const std::string label=index==1?"standalone-main":"standalone-mute";
        const auto captured=power;const auto down=captures,queued=submits,ran=actions;
        buttonEventAtHit(cfg,index,901,0,true);
        ++power.observedNotificationSequence;
        buttonEventAtHit(cfg,index,901,2,true);
        check(label+"-late-up-keeps-original-power",captures==down+1&&submits==queued+1&&actions==ran&&
            submitted.action==action&&submitted.power.observedNotificationSequence==captured.observedNotificationSequence);
        buttonEventAtHit(cfg,index,902,0,true);buttonEventAtHit(cfg,index,902,2,true);
        check(label+"-fresh-down-after-ready",captures==down+2&&submits==queued+2&&actions==ran+1);
        buttonEventAtHit(cfg,index,903,0,true);handleButtonCaptureLoss(index,903);buttonEventAtHit(cfg,index,903,2,true);
        check(label+"-capture-loss-retires-scope",submits==queued+2&&!standaloneButtonPress(index).generation);
    }
    const auto queued=submits;
    buttonEventAtHit(cfg,2,904,0,true);
    cfg.standaloneSpecialMode=StandaloneSpecialMode::SteamDeck;
    {std::lock_guard<std::mutex> lock(mutex);core.config=cfg;}
    buttonEventAtHit(cfg,2,904,2,true);
    check("standalone-action-cannot-change-between-down-and-up",submits==queued);
    quickAccessCapture=nullptr;standaloneSubmit=recordAction;
}
static UINT batchAccepted=4;
template<class Check> static void checkSummonPowerPress(Check check) {
    using namespace ymcc::sleeppower;
    static SharedPowerV1 current;
    current={};current.generation=19;current.flags=kKnown|kHardwareAllowed;
    ownerPowerCapture=[](SharedPowerV1& out){out=current;return powerAdmitted(out);};
    ownerPowerCurrent=[](const SharedPowerV1& captured){return samePowerRevocation(captured,current);};
    auto cfg=profileDefault(0);cfg.summonPosition=SummonPosition::Right;
    {std::lock_guard<std::mutex> lock(mutex);core.config=cfg;}
    const bool wasDryRun=dryRun;dryRun=false;
    const auto down=[&](UINT32 id){buttonEventAtHit(cfg,0,id,0,true);};
    const auto up=[&](UINT32 id){UINT_PTR token=0;buttonEventAtHit(cfg,0,id,2,true,false,&token);return token;};
    SharedPowerV1 consumed;
    down(920);++current.observedNotificationSequence;
    check("summon-stale-up-cannot-post",up(920)==0);
    down(921);const auto queued=up(921);++current.suspendSerial;
    check("summon-queued-click-retires-after-suspend",queued&&!takeSummonClick(queued,consumed));
    down(922);const auto old=up(922);down(923);const auto fresh=up(923);
    check("summon-old-message-cannot-consume-fresh-click",old&&fresh&&old!=fresh&&!takeSummonClick(old,consumed));
    check("summon-fresh-click-delivers-original-scope-once",takeSummonClick(fresh,consumed)&&
        samePowerRevocation(consumed,current)&&!takeSummonClick(fresh,consumed));
    down(924);const auto cancelled=up(924);buttonsReleaseMapped();
    check("summon-withdrawal-clears-queued-click",cancelled&&!takeSummonClick(cancelled,consumed));
    down(925);handleButtonCaptureLoss(0,925);
    check("summon-capture-loss-clears-down-scope",!summonDownPower.generation&&!up(925));
    ownerPowerCapture=nullptr;ownerPowerCurrent=nullptr;dryRun=wasDryRun;
}
static std::vector<std::vector<INPUT>> inputBatches;
static UINT WINAPI recordInput(UINT count,LPINPUT inputs,int size) {
    if(size!=sizeof(INPUT))return 0;
    inputBatches.emplace_back(inputs,inputs+count);
    return inputBatches.size()==1?batchAccepted:count;
}
struct MicrophoneFixture {
    BOOL muted=FALSE;bool rejectRead=false,rejectSet=false,ignoreSet=false;int reads=0,writes=0;
    HRESULT GetMute(BOOL* value){++reads;if(rejectRead)return E_FAIL;*value=muted;return S_OK;}
    HRESULT SetMute(BOOL value,LPCGUID){++writes;if(rejectSet)return E_FAIL;if(!ignoreSet)muted=value;return S_OK;}
};
int main(int argc,char** argv) {
    if(argc==3 && std::string(argv[2])=="--steam-all-profiles") {
        Json result={{"scope","steam-all-profiles"},{"systemInputInjected",false},{"virtualTargetStarted",false},{"cases",Json::array()},{"presetViews",Json::array()}};
        auto check=[&](const std::string& name,bool ok){result["cases"].push_back({{"name",name},{"ok",ok}});};
        dryRun=true;standaloneSubmit=recordAction;
        for(int profile=0;profile<4;++profile){
            const std::string name=profileName(profile);Config cfg=profileDefault(profile);
            const Json partial={{"summonPosition","opposite"},{"summonPlacementVersion",1},{"summonEnabled",true},{"autoHideSeconds",15}};
            const std::vector<std::pair<std::string,Json>> variants={
                {"missing",Json::object()},
                {"explicit-off",{{"standaloneSpecialMode","off"},{"specialMask",0},{"specialEnabled",false}}},
                {"mask-off",{{"specialMask",0}}},
                {"flag-off",{{"specialEnabled",false}}},
                {"Steam-zero",{{"standaloneSpecialMode","steamdeck"},{"specialMask",0},{"specialEnabled",false}}},
                {"disabled-and-zero",{{"masterEnabled",false},{"standaloneSpecialMode","off"},{"specialMask",0},{"specialEnabled",false},{"autoHideSeconds",0},{"transparency",0},{"summonPosition","off"},{"summonEnabled",false}}},
                {"native-choice",profile==0?Json{{"standaloneSpecialMode","ps5"}}:Json{{"standaloneSpecialMode","off"},{"specialMask",profile==1?1:profile==2?3:1},{"specialEnabled",true}}},
                {"legacy-enabled",{{"enabled",true}}}
            };
            for(const auto& [variant,patch]:variants){
                Json saved=partial;saved.update(patch);const ProfileBank bank({{"profiles",{{name,saved}}}});
                result["presetViews"].push_back({{"persona",name},{"variant",variant},{"saved",saved},{"effective",configJson(bank.slots[profile])}});
            }
            activeProfile=profile;appliedProfile=profile;controlTargetEnabled=false;available=false;psAvailable=false;controlEdgeEnabled=false;
            {std::lock_guard<std::mutex> lock(mutex);core.config=cfg;}
            check(name+"-default-Steam-pair-and-opposite-summon",cfg.standaloneSpecialMode==StandaloneSpecialMode::SteamDeck && cfg.summonPosition==SummonPosition::Opposite);
            check(name+"-Steam-pair-needs-no-virtual-target",buttonPermitted(cfg,1)&&buttonPermitted(cfg,2)&&directSpecialButton(cfg,1)&&directSpecialButton(cfg,2));
            for(int index:{1,2}){
                const auto count=dispatched.size();const auto id=static_cast<UINT32>(100+profile*10+index);
                buttonEventAtHit(cfg,index,id,0,true);buttonEventAtHit(cfg,index,id,1,true);
                check(name+"-press-does-not-send-virtual-or-menu-"+std::to_string(index),screenButtonMask.load()==0&&dispatched.size()==count);
                buttonEventAtHit(cfg,index,id,2,true);
                check(name+"-release-sends-one-correct-Steam-action-"+std::to_string(index),dispatched.size()==count+1&&dispatched.back()==(index==1?StandaloneAction::SteamMainMenu:StandaloneAction::SteamQuickAccess)&&!standalonePending.load()&&!screenButtonMask.load()&&!buttonContacts[index]);
            }
            for(int index:{1,2}){
                const std::string key=name+"-contact-"+std::to_string(index);
                const auto count=dispatched.size();const UINT32 oldId=200+profile*10+index,newId=300+profile*10+index;
                buttonEventAtHit(cfg,index,oldId,0,true);
                check(key+"-arms-existing-deadline",menuSignalExpires[index-1].load()>GetTickCount64());
                menuSignalExpires[index-1]=GetTickCount64()+60000;
                buttonEventAtHit(cfg,index,newId,0,true);buttonEventAtHit(cfg,index,newId,2,true);
                check(key+"-unexpired-contact-keeps-its-owner",buttonContacts[index]==oldId&&dispatched.size()==count);
                autoHide.specialContacts[index-1]=oldId;buttonFeedbackContacts[index]=oldId;buttonFeedbackPressed[index]=true;
                menuSignalExpires[index-1]=1;buttonEventAtHit(cfg,index,newId,0,true);
                check(key+"-new-DOWN-reclaims-expired-contact",buttonContacts[index]==newId&&buttonArmed[index]&&dispatched.size()==count&&!screenButtonMask.load());
                check(key+"-reclaim-clears-old-feedback-and-hide-contact",!buttonFeedbackContacts[index]&&!buttonFeedbackPressed[index]&&!autoHide.specialContacts[index-1]);
                buttonEventAtHit(cfg,index,oldId,2,true);
                check(key+"-old-UP-cannot-clear-or-trigger-new-contact",buttonContacts[index]==newId&&dispatched.size()==count);
                buttonEventAtHit(cfg,index,newId,2,true);buttonEventAtHit(cfg,index,oldId,2,true);
                check(key+"-new-UP-delivers-exactly-once",dispatched.size()==count+1&&!buttonContacts[index]&&!screenButtonMask.load());
                buttonEventAtHit(cfg,index,newId,0,true);buttonEventAtHit(cfg,index,newId,2,true,true);
                check(key+"-cancelled-UP-never-delivers",dispatched.size()==count+1&&!buttonContacts[index]);
                buttonEventAtHit(cfg,index,newId,0,true);handleButtonCaptureLoss(index,newId);buttonEventAtHit(cfg,index,newId,2,true);
                check(key+"-capture-loss-rejects-late-UP",dispatched.size()==count+1&&!buttonContacts[index]&&!standalonePending.load());
            }
            cfg.masterEnabled=false;check(name+"-master-OFF-still-blocks-buttons",!buttonPermitted(cfg,1)&&!buttonPermitted(cfg,2));cfg.masterEnabled=true;
            controlTargetEnabled=true;screenButtonMask=3;check(name+"-stale-menu-bits-never-enter-report",buttonSnapshot()==0);screenButtonMask=0;
            const auto roundtrip=ProfileBank(ProfileBank().json());check(name+"-four-profile-default-roundtrip",roundtrip.slots[profile].standaloneSpecialMode==StandaloneSpecialMode::SteamDeck);
            if(profile==2||profile==3){
                cfg.standaloneSpecialMode=StandaloneSpecialMode::Off;cfg.specialMask=profile==2?3u:1u;cfg.specialEnabled=true;
                {std::lock_guard<std::mutex> lock(mutex);core.config=cfg;}
                check(name+"-legacy-native-option-still-selectable",buttonPermitted(cfg,1)&&!directSpecialButton(cfg,1)&&(profile==2?buttonPermitted(cfg,2):!buttonPermitted(cfg,2)));
                menuSignalExpires[0]=0;buttonEventAtHit(cfg,1,500+profile,0,true);check(name+"-native-option-uses-original-report-bit",buttonSnapshot()==1);
                check(name+"-native-long-press-has-no-Steam-deadline",menuSignalExpires[0].load()==0);
                menuSignalExpires[0]=1;buttonEventAtHit(cfg,1,600+profile,0,true);
                check(name+"-native-long-press-not-reclaimed-by-Steam-rule",buttonContacts[1]==static_cast<UINT32>(500+profile)&&buttonSnapshot()==1);
                buttonEventAtHit(cfg,1,500+profile,2,true);check(name+"-native-UP-clears-report",buttonSnapshot()==0);
                Json saved={{"profiles",{{name,configJson(cfg)}}}};ProfileBank restored(saved);check(name+"-saved-native-choice-preserved",restored.slots[profile].standaloneSpecialMode==StandaloneSpecialMode::Off);
                saved["profiles"][name].erase("standaloneSpecialMode");check(name+"-old-mask-only-choice-preserved",ProfileBank(saved).slots[profile].standaloneSpecialMode==StandaloneSpecialMode::Off);
            }
        }
        {
            Config cfg=profileDefault(0);cfg.standaloneSpecialMode=StandaloneSpecialMode::PS5;activeProfile=appliedProfile=0;
            {std::lock_guard<std::mutex> lock(mutex);core.config=cfg;}
            const auto count=dispatched.size();menuSignalExpires[1]=0;buttonEventAtHit(cfg,2,701,0,true);
            check("no-output-PS-pair-keeps-original-long-press",menuSignalExpires[1].load()==0);
            menuSignalExpires[1]=1;buttonEventAtHit(cfg,2,702,0,true);check("no-output-Mute-contact-not-reclaimed-as-Steam",buttonContacts[2]==701&&dispatched.size()==count);
            buttonEventAtHit(cfg,2,701,2,true);check("no-output-PS-pair-still-dispatches-Mute",dispatched.size()==count+1&&dispatched.back()==StandaloneAction::MicrophoneMute);
        }
        Config cfg=profileDefault(3);activeProfile=appliedProfile=3;{std::lock_guard<std::mutex> lock(mutex);core.config=cfg;}
        deferAction=true;buttonEventAtHit(cfg,2,777,0,true);buttonEventAtHit(cfg,2,777,2,true);const auto stale=deferredGeneration;
        standaloneCancel();standaloneFinish(stale,StandaloneStatus::Accepted);check("cancel-rejects-late-action-receipt",!standaloneCurrent(stale)&&!standalonePending.load());
        checkQuickAccessPress(cfg,check);
        checkStandalonePowerPress(check);
        checkSummonPowerPress(check);
        standaloneSubmit=nullptr;result["ok"]=std::all_of(result["cases"].begin(),result["cases"].end(),[](const Json& row){return row["ok"]==true;});
        std::ofstream out(argv[1]);out<<result.dump(2);std::cout<<result.dump()<<'\n';return result["ok"]==true?0:1;
    }
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    dryRun=true;
    Json result=selfTest();auto& cases=result["cases"];
    auto check=[&](const std::string& name,bool ok){cases.push_back({{"name",name},{"ok",ok}});};
    checkQuickAccessTicketRaces(check);
    const DWORD gdiBefore=GetGuiResources(GetCurrentProcess(),GR_GDIOBJECTS);
    Config cfg=profileDefault(0);dryRun=true;setContext("disabled",false);
    initialize(GetModuleHandleW(nullptr),nullptr,cfg,0);refresh();pump();
    auto visibleKey=[](int i){return buttonWindows[i]&&IsWindowVisible(buttonWindows[i]);};
    check("default-steam-pair-and-independent-summon",visibleKey(0)&&visibleKey(1)&&visibleKey(2));
    cfg.standaloneSpecialMode=StandaloneSpecialMode::Off;configure(cfg,0);pump();
    check("off-hides-special-pair-and-keeps-summon",visibleKey(0)&&!visibleKey(1)&&!visibleKey(2));
    for(auto mode:{StandaloneSpecialMode::SteamDeck,StandaloneSpecialMode::PS5}) {
        const std::string name=standaloneSpecialName(mode);
        cfg.standaloneSpecialMode=mode;configure(cfg,0);pump();
        check(name+"-pair-uses-real-visible-input-and-artwork-windows",buttonWindows[1] && buttonWindows[2] &&
            IsWindowVisible(buttonWindows[1]) && IsWindowVisible(buttonWindows[2]) &&
            IsWindowVisible(buttonOutlines[1]) && IsWindowVisible(buttonOutlines[2]));
        check(name+"-pair-has-white-alpha-artwork",buttonUploads[1].ready && buttonUploads[2].ready &&
            buttonUploads[1].hasIcon && buttonUploads[2].hasIcon && buttonUploads[1].whiteIcon && buttonUploads[2].whiteIcon);
        check(name+"-artwork-resolves-matching-preset",buttonGlyph(standaloneSpecialProfile(cfg),1)==(mode==StandaloneSpecialMode::SteamDeck?glyphs::steam:glyphs::ps) &&
            buttonGlyph(standaloneSpecialProfile(cfg),2)==(mode==StandaloneSpecialMode::SteamDeck?glyphs::dots:glyphs::mute));
        bool noRear=true;for(int i=3;i<7;i++)noRear=noRear && (!buttonWindows[i] || !IsWindowVisible(buttonWindows[i]));
        check(name+"-separate-rear-keys-remain-off",noRear);
        RECT r{};GetWindowRect(buttonWindows[1],&r);buttonEvent(1,100,0,(r.right-r.left)/2.f,(r.bottom-r.top)/2.f,r.right-r.left,r.bottom-r.top);
        check(name+"-disabled-target-remains-disabled-with-no-BUS-report",activeProfile.load()==0 && !controlTargetEnabled.load() && !available.load() && !psAvailable.load() && !snapshot().present && buttonSnapshot()==0);
        check(name+"-readback-preserves-selection",state()["standaloneSpecialMode"]==name && profileState(cfg,0)["standaloneSpecialMode"]==name);
        Config other=profileDefault(3);setContext("elite",true);configure(other,3);pump();
        check(name+"-switch-profile-clears-held-special",screenButtonMask.load()==0);
        setContext("disabled",false);configure(cfg,0);pump();
        cfg.standaloneSpecialMode=StandaloneSpecialMode::Off;configure(cfg,0);pump();
        check(name+"-select-off-hides-both-pairs-and-clears-contact",visibleKey(0) && !visibleKey(1) && !visibleKey(2) && screenButtonMask.load()==0 && !buttonContacts[1] && !buttonContacts[2]);
    }
    standaloneSubmit=recordAction;
    auto click=[&](int index,UINT32 id=301) {buttonEvent(index,id,0,20,20,80,60);buttonEvent(index,id,2,20,20,80,60);};
    static_assert(kStandaloneResultMessage!=kCursorSyncMessage);
    for(auto mode:{StandaloneSpecialMode::SteamDeck,StandaloneSpecialMode::PS5}) {
        cfg=profileDefault(0);cfg.standaloneSpecialMode=mode;setContext("disabled",false);configure(cfg,0);pump();
        const std::string name=standaloneSpecialName(mode);
        for(int index:{1,2}) {
            const auto before=dispatched.size();
            buttonEvent(index,300+index,0,20,20,80,60);
            buttonEvent(index,300+index,1,21,21,80,60);
            check(name+"-down-and-move-do-not-trigger-action-"+std::to_string(index),dispatched.size()==before && screenButtonMask.load()==0 && buttonSnapshot()==0);
            buttonEvent(index,300+index,2,20,20,80,60);
            const auto expected=index==1?StandaloneAction::SteamMainMenu:mode==StandaloneSpecialMode::SteamDeck?StandaloneAction::SteamQuickAccess:StandaloneAction::MicrophoneMute;
            check(name+"-release-dispatches-correct-direct-action-"+std::to_string(index),dispatched.size()==before+1 && dispatched.back()==expected && standalonePending.load()==0 && state()["standaloneSpecialStatus"]=="accepted");
            buttonEvent(index,300+index,2,20,20,80,60);
            check(name+"-duplicate-up-does-not-repeat-"+std::to_string(index),dispatched.size()==before+1);
            buttonEvent(index,400+index,0,20,20,80,60);buttonEvent(index,400+index,2,20,20,80,60,true);
            check(name+"-cancel-does-not-dispatch-"+std::to_string(index),dispatched.size()==before+1 && !buttonContacts[index]);
            buttonEvent(index,500+index,0,20,20,80,60);buttonEvent(index,500+index,1,100,100,80,60);buttonEvent(index,500+index,2,100,100,80,60);
            check(name+"-release-outside-does-not-dispatch-"+std::to_string(index),dispatched.size()==before+1);
            buttonEvent(index,600+index,0,20,20,80,60);buttonEvent(index,700+index,2,20,20,80,60);
            check(name+"-other-finger-up-ignored-"+std::to_string(index),dispatched.size()==before+1 && buttonContacts[index]==600+index);
            buttonEvent(index,600+index,2,20,20,80,60);
            check(name+"-correct-finger-up-dispatches-once-"+std::to_string(index),dispatched.size()==before+2);
            buttonEvent(index,800+index,0,20,20,80,60);SendMessageW(buttonWindows[index],WM_CANCELMODE,0,0);buttonEvent(index,800+index,2,20,20,80,60);
            check(name+"-window-cancel-clears-contact-without-action-"+std::to_string(index),dispatched.size()==before+2 && !buttonContacts[index]);
        }
        const auto before=dispatched.size();deferAction=true;click(1);const auto stale=deferredGeneration;
        click(1);click(2);
        check(name+"-pending-request-does-not-queue-toggle-storm",dispatched.size()==before+1 && standalonePending.load()==stale);
        cfg.standaloneSpecialMode=StandaloneSpecialMode::Off;configure(cfg,0);pump();standaloneFinish(stale,StandaloneStatus::Accepted);
        check(name+"-off-invalidates-queued-action-and-late-receipt",!standaloneCurrent(stale) && standalonePending.load()==0 && standaloneStatus.load()==StandaloneStatus::Idle);
        cfg.standaloneSpecialMode=mode;configure(cfg,0);click(1);const auto profileStale=deferredGeneration;
        setContext("steamdeck",true);standaloneFinish(profileStale,StandaloneStatus::Accepted);
        check(name+"-profile-change-blocks-queued-action-before-refresh",!standaloneCurrent(profileStale) && standalonePending.load()==0 && standaloneStatus.load()==StandaloneStatus::Idle);
        setContext("disabled",false);configure(cfg,0);pump();deferAction=false;
        acceptAction=false;click(1);acceptAction=true;
        check(name+"-queue-failure-visible-without-virtual-output",state()["standaloneSpecialStatus"]=="action-queue-unavailable" && state()["ok"]==true && buttonSnapshot()==0 && !snapshot().present);
        click(1);check(name+"-next-success-clears-previous-action-error",standaloneStatus.load()==StandaloneStatus::Accepted);
    }
    for(const char* persona:{"steamdeck","dualsense-edge"}) for(bool useDefault:{true,false}) {
        const int profile=profileIndex(persona);setContext(persona,true);
        auto selected=profileDefault(profile);
        if(!useDefault)selected.standaloneSpecialMode=StandaloneSpecialMode::PS5;
        configure(selected,profile);pump();
        const auto route=std::string(persona)+(useDefault?"-default":"-ps5");
        for(int index:{1,2}) {
            const auto before=dispatched.size();buttonEvent(index,901,0,20,20,80,60);
            const bool direct=useDefault||profile==1;
            check(route+"-menu-DOWN-uses-selected-route-"+std::to_string(index),buttonSnapshot()==(direct?0u:(1u<<(index-1))));
            buttonEvent(index,901,2,20,20,80,60);
            check(route+"-menu-UP-uses-selected-route-"+std::to_string(index),buttonSnapshot()==0 && dispatched.size()==before+(direct?1u:0u)&&
                (!direct||dispatched.back()==(index==1?StandaloneAction::SteamMainMenu:StandaloneAction::SteamQuickAccess)));
        }
    }
    for(bool quick:{false,true})for(UINT accepted=0;accepted<=4;accepted++) {
        inputBatches.clear();batchAccepted=accepted;
        const bool ok=ymcc::screenactions::sendMenuBatch(quick,kInjectedTag,recordInput);
        const auto& batch=inputBatches.front();
        bool edges=batch.size()==4 && batch[0].ki.wVk==VK_LCONTROL && batch[1].ki.wVk==(quick?'2':'1') &&
            batch[2].ki.wVk==batch[1].ki.wVk && batch[3].ki.wVk==VK_LCONTROL && !(batch[0].ki.dwFlags&KEYEVENTF_KEYUP) &&
            !(batch[1].ki.dwFlags&KEYEVENTF_KEYUP) && (batch[2].ki.dwFlags&KEYEVENTF_KEYUP) && (batch[3].ki.dwFlags&KEYEVENTF_KEYUP);
        for(const auto& input:batch)edges=edges && input.type==INPUT_KEYBOARD && input.ki.dwExtraInfo==kInjectedTag;
        const bool partial=accepted>0 && accepted<4;
        bool cleanup=inputBatches.size()==(partial?2u:1u);
        if(partial)cleanup=cleanup && inputBatches[1].size()==2 && (inputBatches[1][0].ki.dwFlags&KEYEVENTF_KEYUP) && (inputBatches[1][1].ki.dwFlags&KEYEVENTF_KEYUP);
        check(std::string(quick?"quick":"main")+"-tagged-complete-edges-and-partial-cleanup-"+std::to_string(accepted),edges && cleanup && ok==(accepted==4));
    }
    MicrophoneFixture mic;
    check("microphone-toggle-on-verified-by-readback",ymcc::screenactions::toggleMicrophoneEndpoint(&mic) && mic.muted && mic.writes==1 && mic.reads==2);
    check("microphone-toggle-off-verified-by-readback",ymcc::screenactions::toggleMicrophoneEndpoint(&mic) && !mic.muted && mic.writes==2 && mic.reads==4);
    MicrophoneFixture cancelled;check("microphone-cancel-after-read-never-writes",!ymcc::screenactions::toggleMicrophoneEndpoint(&cancelled,[]{return false;}) && cancelled.reads==1 && cancelled.writes==0);
    MicrophoneFixture noRead;noRead.rejectRead=true;check("microphone-read-failure-never-writes",!ymcc::screenactions::toggleMicrophoneEndpoint(&noRead) && noRead.writes==0);
    MicrophoneFixture noSet;noSet.rejectSet=true;check("microphone-write-failure-not-success",!ymcc::screenactions::toggleMicrophoneEndpoint(&noSet) && noSet.writes==1);
    MicrophoneFixture clamp;clamp.ignoreSet=true;check("microphone-rejected-value-not-success",!ymcc::screenactions::toggleMicrophoneEndpoint(&clamp) && clamp.writes==1);
    check("missing-microphone-not-success",!ymcc::screenactions::toggleMicrophoneEndpoint<MicrophoneFixture>(nullptr));
    standaloneSubmit=nullptr;buttonsRelease();
    check("standalone-dispatch-receipts-without-virtual-target",standaloneRequests.load()>0 && standaloneCompleted.load()>0 && injectedCount==0);
    check("visual-fixture-injects-no-system-input",dryRun && injectedCount==0 && inputError==0 && windowError==0);
    shutdown();pump();
    const DWORD gdiAfter=GetGuiResources(GetCurrentProcess(),GR_GDIOBJECTS);
    check("fixture-releases-all-GDI-resources",gdiAfter<=gdiBefore+2);
    bool ok=true;for(const auto& c:cases){ok=ok && c["ok"].get<bool>();if(!c["ok"].get<bool>())std::cout<<c["name"]<<"\n";}
    result["ok"]=ok;result["virtualTargetStarted"]=false;result["systemInputInjected"]=false;
    result["realSteamOrPSConsumptionVerified"]=false;result["gdiBefore"]=gdiBefore;result["gdiAfter"]=gdiAfter;
    const char* path=argc>1?argv[1]:"standalone-special-selftest.json";
    std::ofstream out(path);out<<result.dump(2);std::cout<<(ok?"PASS ":"FAIL ")<<cases.size()<<" standalone/core cases\n";return ok?0:1;
}

#endif // YMCC_STEAM_MENU_POPUP_CONTINUATION_ONLY
