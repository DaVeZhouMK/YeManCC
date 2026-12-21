#include <algorithm>
#include <iostream>
#include <stdexcept>
#include <vector>
using json=nlohmann::json;
#ifdef YMCC_MENU_POPUP_CONTINUATION_NATIVE_TAIL
static constexpr bool menuNativeOriginalTail=true;
#else
static constexpr bool menuNativeOriginalTail=false;
#endif
struct MenuNativeState {
    bool power=true,process=true,session=true,host=true,foreground=true,firstComplete=false;
    bool throwCurrent=false,throwSecond=false;std::uint64_t tick=100;
    std::uint64_t gestureEnd=0;
    unsigned firstCalls=0,keyCount=0,secondCalls=0,secondDispatched=0;
    std::vector<DWORD> pauses;
    std::function<void(MenuNativeState&)> duringPause;
    json first,second,lastSecond;
    std::function<void(MenuNativeState&)> afterFirst,beforeSecond,afterSecond,onCurrent;
};
static MenuNativeState* menuNativeState=nullptr;
static ULONGLONG menuNativeTick(){return menuNativeState->tick;}
[[maybe_unused]] static void menuNativePause(DWORD ms){
    auto& s=*menuNativeState;s.pauses.push_back(ms);s.tick+=ms;if(s.duringPause)s.duringPause(s);
}
static json steamLiveRequest(DWORD,const json& request,const std::function<bool()>& admitted,
    const std::function<bool()>& ownerCurrent={},std::nullptr_t=nullptr,DWORD heldBudget=0){
    auto& s=*menuNativeState;
    if(menuNativeOriginalTail&&!ownerCurrent)throw std::runtime_error("pure-feature-owner-not-forwarded");
    const auto current=[&]{return !ownerCurrent||ownerCurrent();};
    if(request.value("operation",json())==json("menu.button")){
        if(heldBudget)throw std::runtime_error("unexpected-button-wait");
        ++s.firstCalls;if(!current()||!admitted()||!current())return {{"ok",false},{"mutated",false},{"requestDispatched",false}};
        ++s.keyCount;s.firstComplete=true;if(s.afterFirst)s.afterFirst(s);return s.first;
    }
    if(menuNativeOriginalTail&&heldBudget!=25)throw std::runtime_error("missing-held-popup-wait");
    ++s.secondCalls;s.lastSecond=request;if(s.beforeSecond)s.beforeSecond(s);
    if(!current()||!admitted()||!current())return {{"ok",false},{"mutated",false},{"requestDispatched",false}};
    ++s.secondDispatched;if(s.throwSecond)throw std::runtime_error("controlled-send-exception");
    if(s.afterSecond)s.afterSecond(s);return s.second;
}
struct MenuNativeLease {bool current()const{return menuNativeState->host;}};
struct MenuNativeHost {std::shared_ptr<MenuNativeLease> hostLease=std::make_shared<MenuNativeLease>();};
#define GetTickCount64 menuNativeTick
#define Sleep menuNativePause
static json menuNativeExercise(json request,MenuNativeState& state){
    menuNativeState=&state;DWORD account=42;std::optional<MenuNativeHost> host{MenuNativeHost{}};
    [[maybe_unused]] constexpr bool existingOnly=false;
    const auto canHintWake=[] {return false;}; // No game identity in popup-only cases.
    const auto hintWake=[]()->const char* {throw std::logic_error("unexpected wake hint");};
    const auto stoppedShortcut=[] {return false;};
    struct Process {struct Client {DWORD pid;ULONGLONG created;};Client steamWitness()const{return {};}} lease;
    const auto* process=&lease;
    const Process::Client game{};
    const struct {DWORD appid=0;} tracker;
    constexpr ULONGLONG power=0,recoveryEpoch=0;
    const auto refreshCapturedShortcut=[](auto&&...)->const char* {throw std::logic_error("unexpected card refresh");};
    std::optional<ymcc::menupopup::GestureWindow> popupGestureWindow;
    if(state.gestureEnd>=state.tick)popupGestureWindow=ymcc::menupopup::GestureWindow{state.tick,state.gestureEnd-state.tick};
    const auto current=[&]{if(state.firstComplete&&state.onCurrent){const auto callback=std::move(state.onCurrent);state.onCurrent={};callback(state);}if(state.firstComplete&&state.throwCurrent)throw std::runtime_error("controlled-current-exception");return state.power&&state.process&&state.session&&state.foreground&&(!state.gestureEnd||state.tick<=state.gestureEnd);};
    const auto cancelled=[] {return json{{"ok",false},{"reason","controlled-native-cancelled"},{"mutated",false}};};
    const auto finishWithContext=[](json value){return value;};
#ifdef YMCC_MENU_POPUP_CONTINUATION_NATIVE_TAIL
#ifdef YMCC_MENU_POPUP_CONTINUATION_BEFORE
#include "before-tail.inc"
#else
#include "candidate-tail.inc"
#endif
#else
    const auto admitted=[&]{return current()&&host->hostLease->current();};
    const auto started=menuNativeTick();auto initial=steamLiveRequest(account,request,admitted);
    return ymcc::menupopup::continueAfterButton(request,std::move(initial),started,admitted,
        [&](const json& continuation,const std::function<bool()>& gate){return steamLiveRequest(account,continuation,gate);},
        []{return menuNativeTick();},menuNativePause,popupGestureWindow);
#endif
}
#undef GetTickCount64
#undef Sleep
static int menuNativeContinuationFixture(int argc,char**argv){
    const bool selected=argc==5&&std::string(argv[3])=="--case";
    if((argc!=3&&!selected)||!argv[1][0]||std::string(argv[2])!="--menu-popup-continuation")return 2;
    const std::string selectedCase=selected?argv[4]:"";
    if(selected&&(selectedCase!="opened-pending-one-followup"&&selectedCase!="cancelled-at-second-dispatch"&&selectedCase!="await-native-activation"))return 2;
    const HANDLE output=CreateFileA(argv[1],GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);if(output==INVALID_HANDLE_VALUE)return 2;
    struct Owner{HANDLE h;~Owner(){if(h!=INVALID_HANDLE_VALUE)::CloseHandle(h);}}owner{output};
    DWORD handlesBefore=0,handlesAfter=0;if(!GetProcessHandleCount(GetCurrentProcess(),&handlesBefore))return 3;
    const json identity={{"version",1},{"appid",4064044731u},{"gameid64","17454939209159671808"},{"account",42u},
        {"gamePid",500u},{"gameCreated","123456789"},{"steamPid",600u},{"steamCreated","223456789"},
        {"hostPid",700u},{"hostCreated","323456789"},{"browserId",12u},{"registeredAppid",3958459u},{"registeredGameid64","4064044731"}};
    const json request={{"operation","menu.button"},{"menu","quick-access"},{"menuGame",identity}};
    const json pending={{"schema",1},{"scope","held-active-qam-popup-original-activation"},{"status","pending-browser-task"},
        {"callbackSubmitted",false},{"inputCapabilityGranted",false},{"physicalInputProven",false},{"ticket","Qam:1-abc._"}};
    const json completed={{"schema",1},{"scope","held-active-qam-popup-original-activation"},{"status","original-popup-tree-activation-submitted"},
        {"callbackSubmitted",true},{"inputCapabilityGranted",false},{"physicalInputProven",false},{"activationPhase","native-followup"},{"treeId","QuickAccess-NA"}};
    const json original={{"ok",true},{"keyDelivered",true},{"runtimeAccepted",true},{"before",0},{"menu",2},{"mutated",true},
        {"originalMarker","keep-exact"},{"menuTarget",{{"other",17},{"windowFocus",{{"other",19},{"menuTreeActivation",pending}}}}}};
    json raw={{"selection","native-menu-popup-continuation"},{"cases",json::array()},{"caseIds",json::array()},
        {"actualNativeFinalSuffix",menuNativeOriginalTail},{"defaultSuiteExecuted",false},{"realSteamOperations",0},{"systemInputInjected",false},{"physicalInputProven",false}};
    unsigned checks=0;bool failed=false;json* active=nullptr;
    const auto check=[&](bool ok,const char* name){++checks;(*active)["checks"].push_back({{"name",name},{"passed",ok}});if(!ok)throw std::runtime_error(name);};
    const auto leaf=[](const json& value)->const json&{return value.at("menuTarget").at("windowFocus").at("menuTreeActivation");};
    const auto prepare=[&]{MenuNativeState s;s.first=original;s.second={{"ok",true},{"mutated",true},{"menuPopupActivation",completed}};return s;};
    const auto run=[&](const char* id,const std::function<void(MenuNativeState&)>& setup,unsigned expectedCalls,unsigned expectedDispatched,const char* expectedStatus,
        DWORD expectedPause=0,bool locked=false,json expectedMark=nullptr){
        const bool activationCase=std::string_view(id).starts_with("activation-");
        if(failed||(!selectedCase.empty()&&selectedCase!=id&&!(selectedCase=="await-native-activation"&&activationCase)))return;
        raw["caseIds"].push_back(id);raw["cases"].push_back({{"id",id},{"checks",json::array()},{"passed",false}});active=&raw["cases"].back();auto state=prepare();setup(state);
        try{
            auto wire=request;if(locked)wire["qamRoute"]="game";
            const auto result=menuNativeExercise(std::move(wire),state);(*active)["receipt"]=result;
            check(state.firstCalls==1&&state.keyCount==1,"exactly-one-original-button");
            check(state.pauses==(expectedPause?std::vector<DWORD>{expectedPause}:std::vector<DWORD>{}),"activation-settle-duration-and-count");
            check(leaf(result).value("nativeActivationSettleMs",DWORD{0})==expectedPause,"activation-settle-receipt");
            check(expectedMark.is_null()?!leaf(result).contains("activationBeforeCallback"):
                leaf(result).value("activationBeforeCallback",json())==expectedMark,"original-callback-activation-timing-only");
            check(state.secondCalls==expectedCalls&&state.secondDispatched==expectedDispatched,"exact-native-followup-counts-no-retry");
            check(leaf(result).value("status",std::string{})==expectedStatus,"exact-activation-result-classification");
            auto expected=state.first;expected["menuTarget"]["windowFocus"]["menuTreeActivation"]=leaf(result);
            check(result==expected,"only-activation-leaf-changes-original-key-and-state-preserved");
            if(expectedCalls){check(state.lastSecond.size()==4&&state.lastSecond.at("operation")=="menu.qam.observe"&&state.lastSecond.at("menu")=="quick-access","second-call-is-observe-only-not-another-button");check(state.lastSecond.at("menuGame")==identity&&state.lastSecond.at("menuGamePopupActivation")==pending.at("ticket"),"exact-original-thirteen-field-identity-and-ticket");}
            if(std::string(expectedStatus)=="followup-unconfirmed")check(leaf(result).at("inputCapabilityGranted")==false&&leaf(result).at("physicalInputProven")==false&&leaf(result).at("callbackSubmitted")== (expectedCalls?json(nullptr):json(false)),"uncertain-followup-never-claims-input-or-callback-ack");
            (*active)["passed"]=true;
        }catch(const std::exception& e){(*active)["error"]=e.what();failed=true;}
        (*active)["firstCalls"]=state.firstCalls;(*active)["keyCount"]=state.keyCount;(*active)["secondCalls"]=state.secondCalls;(*active)["secondDispatched"]=state.secondDispatched;menuNativeState=nullptr;
    };
    run("opened-pending-one-followup",[](auto&){},1,1,"original-popup-tree-activation-submitted");
    run("already-activated-no-followup",[&](auto&s){s.first["menuTarget"]["windowFocus"]["menuTreeActivation"]=completed;},0,0,"original-popup-tree-activation-submitted");
    run("closing-no-followup",[](auto&s){s.first["before"]=2;s.first["menu"]=0;},0,0,"pending-browser-task");
    run("unknown-before-no-followup",[](auto&s){s.first["before"]=-1;},0,0,"pending-browser-task");
    run("failed-first-no-followup",[](auto&s){s.first["ok"]=false;},0,0,"pending-browser-task");
    run("invalid-ticket-no-followup",[](auto&s){s.first["menuTarget"]["windowFocus"]["menuTreeActivation"]["ticket"]="../private";},0,0,"pending-browser-task");
    run("power-revoked-after-first",[](auto&s){s.afterFirst=[](auto&v){v.power=false;};},0,0,"followup-unconfirmed");
    run("process-revoked-after-first",[](auto&s){s.afterFirst=[](auto&v){v.process=false;};},0,0,"followup-unconfirmed");
    run("session-revoked-after-first",[](auto&s){s.afterFirst=[](auto&v){v.session=false;};},0,0,"followup-unconfirmed");
    run("host-revoked-after-first",[](auto&s){s.afterFirst=[](auto&v){v.host=false;};},0,0,"followup-unconfirmed");
    run("foreground-changed-after-first",[](auto&s){s.afterFirst=[](auto&v){v.foreground=false;};},0,0,"followup-unconfirmed");
    run("original-four-seconds-exhausted",[](auto&s){s.afterFirst=[](auto&v){v.tick+=4000;};},0,0,"followup-unconfirmed");
    run("native-clock-backward",[](auto&s){s.afterFirst=[](auto&v){v.tick=99;};},0,0,"followup-unconfirmed");
    run("current-callback-crosses-deadline",[](auto&s){s.afterFirst=[](auto&v){v.tick+=3999;};s.onCurrent=[](auto&v){++v.tick;};},0,0,"followup-unconfirmed");
    run("cancelled-at-second-dispatch",[](auto&s){s.beforeSecond=[](auto&v){v.power=false;};},1,0,"followup-unconfirmed");
    run("owner-ends-after-second",[](auto&s){s.afterSecond=[](auto&v){v.session=false;};},1,1,"followup-unconfirmed");
    run("uncertain-second-not-retried",[](auto&s){s.second={{"ok",false},{"mutated",true},{"requestDispatched",true}};},1,1,"followup-unconfirmed");
    run("malformed-second-leaf",[](auto&s){s.second["menuPopupActivation"]=json::array();},1,1,"followup-unconfirmed");
    run("throwing-second-not-retried",[](auto&s){s.throwSecond=true;},1,1,"followup-unconfirmed");
    run("throwing-current-stops-suffix",[](auto&s){s.afterFirst=[](auto&v){v.throwCurrent=true;};},0,0,"followup-unconfirmed");
    run("second-cannot-grant-physical-input",[](auto&s){s.second["menuPopupActivation"]["physicalInputProven"]=true;},1,1,"followup-unconfirmed");
    run("same-budget-post-reply-expiry",[](auto&s){s.afterSecond=[](auto&v){v.tick+=4000;};},1,1,"followup-unconfirmed");
    const auto observing=[](MenuNativeState& s)->json&{
        auto& v=s.first["menuTarget"]["inputTrace"]["nativeRoute"]["activation"];
        v={{"schema",1},{"diagnosticOnly",true},{"source","steam-native-overlay-activation-subscription"},{"status","observing"},
            {"attempted",true},{"matchingCallbackReceived",false},{"observedWindowMs",49.1}};
        return v;
    };
    const auto event=[](unsigned ordinal,json active,unsigned pid=700,unsigned appid=3958459u){
        return json{{"ordinal",ordinal},{"elapsedMs",45.1},{"pid",pid},{"appid",appid},{"active",std::move(active)}};
    };
    const auto notified=[&](MenuNativeState& s,json events)->json&{
        auto& v=observing(s);v["matchingCallbackReceived"]=true;v["eventCount"]=events.size();v["events"]=std::move(events);return v;
    };
    run("activation-waits-before-existing-observe",[&](auto&s){observing(s);},1,1,"original-popup-tree-activation-submitted",40,true);
    run("activation-keeps-expiring-gesture-for-the-original-observe",[&](auto&s){observing(s);s.gestureEnd=125;},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-does-not-spend-the-last-gesture-millisecond",[&](auto&s){observing(s);s.gestureEnd=140;},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-subtracts-time-spent-in-the-original-send",[&](auto&s){observing(s);s.gestureEnd=160;s.afterFirst=[](auto&v){v.tick+=35;};},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-can-settle-with-real-gesture-headroom",[&](auto&s){observing(s);s.gestureEnd=200;},1,1,"original-popup-tree-activation-submitted",40,true);
    run("activation-owner-revoked-during-wait",[&](auto&s){observing(s);s.duringPause=[](auto&v){v.foreground=false;};},0,0,"followup-unconfirmed",40,true);
    run("activation-wait-does-not-renew-deadline",[&](auto&s){observing(s);s.duringPause=[](auto&v){v.tick+=4000;};},0,0,"followup-unconfirmed",40,true);
    run("activation-already-received",[&](auto&s){notified(s,json::array({event(1,true)}));},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-deactivation-is-not-opening",[&](auto&s){notified(s,json::array({event(1,false)}));},1,1,"original-popup-tree-activation-submitted",40,true);
    run("activation-latest-deactivation-supersedes-open",[&](auto&s){notified(s,json::array({event(1,true),event(2,false)}));},1,1,"original-popup-tree-activation-submitted",40,true);
    run("activation-latest-opening-is-ready",[&](auto&s){notified(s,json::array({event(1,false),event(2,true)}));},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-missing-payload-cannot-trigger-wait",[&](auto&s){observing(s)["matchingCallbackReceived"]=true;},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-unknown-event-cannot-trigger-wait",[&](auto&s){notified(s,json::array({event(1,nullptr)}));},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-foreign-host-cannot-trigger-wait",[&](auto&s){notified(s,json::array({event(1,false,701)}));},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-foreign-app-cannot-trigger-wait",[&](auto&s){notified(s,json::array({event(1,false,700,769)}));},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-inconsistent-event-count-cannot-trigger-wait",[&](auto&s){notified(s,json::array({event(1,false)}))["eventCount"]=2;},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-unknown-observation",[&](auto&s){observing(s)["attempted"]=nullptr;},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-stale-browser-observation",[&](auto&s){observing(s)["observedWindowMs"]=200;},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-malformed-observation-clock",[&](auto&s){observing(s)["observedWindowMs"]="49.1";},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-stale-original-receipt",[&](auto&s){observing(s);s.afterFirst=[](auto&v){v.tick+=250;};},1,1,"original-popup-tree-activation-submitted",0,true);
    run("activation-no-pause-for-legacy-entry",[&](auto&s){observing(s);},1,1,"original-popup-tree-activation-submitted");
    run("activation-no-pause-without-eligible-ticket",[&](auto&s){observing(s);s.first["before"]=2;s.first["menu"]=0;},0,0,"pending-browser-task",0,true);
    run("activation-followup-cannot-claim-local-settle",[](auto&s){s.second["menuPopupActivation"]["nativeActivationSettleMs"]=40;},1,1,"followup-unconfirmed",0,true);
    const json mark={{"state","active"},{"sampleMs",79},{"eventMs",74}};
    run("activation-callback-timing-with-native-settle",[&](auto&s){
        observing(s);s.second["menuPopupActivation"]["activationBeforeCallback"]=mark;
    },1,1,"original-popup-tree-activation-submitted",40,true,mark);
    const auto boundedMark=[&](auto&s,std::size_t fields,std::size_t bytes){
        auto& v=s.second["menuPopupActivation"];v["activationBeforeCallback"]=mark;
        v["padding"]="";
        while(v.size()<fields)v["extra"+std::to_string(v.size())]=false;
        v["padding"]=std::string(bytes-v.dump().size(),'x');
    };
    run("activation-callback-timing-at-wire-limit",[&](auto&s){boundedMark(s,16,4096);},
        1,1,"original-popup-tree-activation-submitted",0,true,mark);
    run("activation-callback-timing-over-field-limit",[&](auto&s){boundedMark(s,17,4096);},
        1,1,"followup-unconfirmed",0,true);
    run("activation-callback-timing-over-byte-limit",[&](auto&s){boundedMark(s,16,4097);},
        1,1,"followup-unconfirmed",0,true);
    if(!GetProcessHandleCount(GetCurrentProcess(),&handlesAfter))return 3;
    raw["selectedCase"]=selectedCase;raw["pureOwnerForwardingRequired"]=menuNativeOriginalTail;
    raw["beforeHandles"]=handlesBefore;raw["afterHandles"]=handlesAfter;raw["checkCount"]=checks;raw["ok"]=!failed&&handlesBefore==handlesAfter;raw["helperProcesses"]=0;
    const auto bytes=raw.dump(2);DWORD written=0;if(!WriteFile(owner.h,bytes.data(),static_cast<DWORD>(bytes.size()),&written,nullptr)||written!=bytes.size()||!FlushFileBuffers(owner.h))return 3;
    if(!CloseHandle(owner.h))return 3;owner.h=INVALID_HANDLE_VALUE;std::cout<<json{{"ok",raw["ok"]},{"cases",raw["caseIds"].size()},{"checks",checks}}.dump()<<'\n';return raw["ok"]==true?0:1;
}
