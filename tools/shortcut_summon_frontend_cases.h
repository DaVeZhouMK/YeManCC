// Feed a recorded key through the owner's hook and UI drain, not a sampled held key.
static void shortcutFrontendRecordedKey(const json& keyboard) {
    resetRoute(json::array({keyboard}));
    tick(0,10000);
#if defined(YMCC_OEM_CONSUME_SOURCE) && defined(YMCC_SHORTCUT_EDGE_SOURCE)
    oemBackMappingReconcileOnUi();
    tick(0,10001);
    KBDLLHOOKSTRUCT key{};key.vkCode='K';key.scanCode='K';
    ++fixtureTick;oemBackHookProc(HC_ACTION,WM_KEYDOWN,reinterpret_cast<LPARAM>(&key));
    key.flags=LLKHF_UP;
    ++fixtureTick;oemBackHookProc(HC_ACTION,WM_KEYUP,reinterpret_cast<LPARAM>(&key));
    deliverPhysicalReceipts();nativeDesktopFunctionDrain();
#else
    fixtureDesktopDown.insert('K');tick(0,10020);
#endif
    flushJobs();
}

// Original frontend consumer, extended for the common touch/shortcut transport.
static void shortcutSteamMenuCases() {
    // The serial worker can retire the whole job before the Steam sender runs.
    {
        resetRoute(json::array());
        const auto sequence=fixtureNotificationSequence;
        const auto scope=json::array({fixturePowerGeneration,fixtureSuspendSerial,sequence});
        check(nativeYmccShortcutEmit("input.frontendButton",5),"QAM queued before power change");
        ++fixtureNotificationSequence;flushJobs();
        check(!fixtureSteamAttempts&&fixtureSteamRequests.empty()&&std::any_of(fixtureLogs.begin(),fixtureLogs.end(),[&](const json& row){
            return row.value("event","")=="oem-shortcut-edge-delivery" && row.value("reason","")=="queued-power-scope-retired" &&
                row.value("actionPowerScope",json())==scope;
        }),"serial retirement retains original QAM scope without entering Steam");
        fixtureNotificationSequence=sequence;
    }
    for(bool afterSend:{false,true}) {
        resetRoute(json::array());
        const auto sequence=fixtureNotificationSequence;
        const auto scope=json::array({fixturePowerGeneration,fixtureSuspendSerial,sequence});
        check(nativeYmccShortcutEmit("input.frontendButton",5),"QAM captures the original shared scope before queueing");
        if(afterSend) fixtureSteamAfterSend=[] {++fixtureNotificationSequence;};
        else fixtureSteamBeforeSend=[] {++fixtureNotificationSequence;};
        flushJobs();
        check(fixtureSteamRequests.size()==(afterSend?1u:0u),"same-generation notification advance blocks only undispatched QAM");
        check(std::any_of(fixtureLogs.begin(),fixtureLogs.end(),[&](const json& row){
            return row.value("event","")=="shortcut-frontend-button" && row.value("button",0)==5 &&
                row.value("powerScope",json())==scope;
        }),"QAM receipt preserves the original scope across retirement");
        fixtureNotificationSequence=sequence;
    }
    for(int button:{1,5})for(const auto* persona:{"disabled","steamdeck","dualsense-edge","elite"})for(bool prepared:{false,true}) {
        auto r=rule("input.frontendButton","");r["params"]={{"button",button==1?"steam":"steamQuickAccess"}};
        resetRoute(json::array({r}),dedicated(baseInput()));fixtureFrontendPersona=persona;g_inputHostBoundPersona="elite";
        g_inputHostPrepared=prepared;g_inputHostEpochMirror=0;if(!prepared)g_inputHostProcess=nullptr;
        const auto before=fixtureInput.dump();tick(0,10000);tick(XINPUT_GAMEPAD_A,10020);flushJobs();
        tick(XINPUT_GAMEPAD_A,10100);flushJobs();
        check(fixtureSteamAttempts==1 && fixtureSteamRequests.size()==1,"held controller action dispatches exactly one native Steam key for every virtual mode");
        check(fixtureDeckyRefreshes==1&&fixtureDeckyChecks==1&&
            fixtureDeckyMenuDiagnostic.value("source","")== (button==1?"ymcc-steam-button":"ymcc-quick-access"),
            "each delivered Steam key queues one shared Decky health check even with no attached frontend");
        const auto& request=fixtureSteamRequests[0];
        check(request.value("operation","")=="menu.button" && request.value("menu","")==(button==1?"main":"quick-access") && !request.contains("qamFollowup"),"controller selects exact shared main/QAM request without touch recovery ticket");
        check(!g_frontendButtonPulse.pending() && fixtureSendInputs.empty() && fixtureOwnActions.empty(),"Steam sends no Guide, Ctrl shortcut, focus mutation or second route");
        check(fixtureInput.dump()==before && fixtureRefreshes==0,"Steam menu never changes global or dedicated settings");
        check(std::any_of(fixtureLogs.begin(),fixtureLogs.end(),[button](const json& row){return row.value("event","")=="shortcut-frontend-button" && row.value("button",0)==button && row.value("ok",false) && row.value("signal","")=="steam-native-button" && row.value("keyDelivered",false) && !row.value("runtimeAccepted",true);}),"receipt distinguishes key delivery from visible menu response");
    }
    for(int button:{1,5}) {
        for(bool newerTouch:{false,true}) {
            resetRoute(json::array());
            {
                std::lock_guard<std::mutex> lock(ymcc::qamfollowup::mutex);
                ymcc::qamfollowup::current.generation=++ymcc::qamfollowup::generation;
                ymcc::qamfollowup::done=false;ymcc::qamfollowup::pending=true;
            }
            nativeYmccShortcutEmit("input.frontendButton",button);
            if(newerTouch) {
                std::lock_guard<std::mutex> lock(ymcc::qamfollowup::mutex);
                ymcc::qamfollowup::current.generation=++ymcc::qamfollowup::generation;
            }
            flushJobs();
            check(ymcc::qamfollowup::done.load()!=newerTouch && ymcc::qamfollowup::pending.load()==newerTouch,
                "new controller menu cancels captured touch recovery but preserves a later touch ticket");
        }
        resetRoute(json::array());fixtureWindowForeground=true;fixtureDesktopDown={VK_SHIFT,VK_LCONTROL,VK_MENU};
        check(nativeYmccShortcutEmit("input.frontendButton",button),"Steam accepts direct route without physical modifier or virtual target gate");flushJobs();
        check(fixtureSteamRequests.size()==1 && fixtureOwnActions.empty() && fixtureWindowForeground,"Steam menu leaves foreground ownership unchanged");
        resetRoute(json::array());fixtureJobAccept=false;
        check(!nativeYmccShortcutEmit("input.frontendButton",button) && fixtureSteamAttempts==0,"queue rejection never sends or falls back");
        for(int gate=0;gate<7;++gate)for(bool during:{false,true}) {
            resetRoute(json::array());
            const auto invalidate=[gate] {
                if(gate==0)g_shortcutRecordingActive=true;
                if(gate==1)g_exitRequested=true;
                if(gate==2)g_inputReady=false;
                if(gate==3)fixtureWriterAllowed=false;
                if(gate==4)++fixturePowerGeneration;
                if(gate==5)++g_oemShortcutEdgeEpoch;
                if(gate==6)++GamepadSerialEvent::ConfigurationRevision;
            };
            check(nativeYmccShortcutEmit("input.frontendButton",button),"Steam request accepted before lifecycle transition");
            if(during)fixtureSteamBeforeSend=invalidate;else invalidate();
            flushJobs();check(fixtureSteamRequests.empty() && fixtureSendInputs.empty() && !g_frontendButtonPulse.pending(),"stale recording/exit/input/power/source/config cancels before final send");
        }
        for(int fault=0;fault<6;++fault) {
            resetRoute(json::array());
            if(fault==0)fixtureSteamResult={{"ok",false},{"mutated",false},{"reason","live-api-unavailable"}};
            if(fault==1)fixtureSteamResult={{"ok",false},{"mutated",true},{"reason","timeout"}};
            if(fault==2)fixtureSteamResult=nullptr;
            if(fault==3)fixtureSteamResult={{"ok","true"}};
            if(fault==4)fixtureSteamResult={{"ok",true},{"mutated","false"}};
            if(fault==5)fixtureSteamThrows=true;
            nativeYmccShortcutEmit("input.frontendButton",button);flushJobs();
            check(fixtureSteamAttempts==1 && fixtureSteamRequests.size()==1 && fixtureSendInputs.empty() && !g_frontendButtonPulse.pending(),"failure/malformed/uncertain transport has one attempt and no fallback");
            check(!fixtureDeckyRefreshes&&!fixtureDeckyChecks,"undelivered or uncertain key does not queue a completed-menu health check");
            const std::string reason=fault==0?"steam-menu-unavailable":"steam-menu-result-uncertain";
            check(std::any_of(fixtureLogs.begin(),fixtureLogs.end(),[&](const json& row){return row.value("event","")=="shortcut-frontend-button" && !row.value("ok",true) && row.value("reason","")==reason;}),"Steam failure settles through existing frontend receipt");
        }
    }
#if defined(YMCC_STEAM_MENU_DIRECT_SOURCE)
    for(bool quick:{false,true}) {
        resetRoute(json::array());const json ticket=quick?json{{"id","original-touch"},{"startedAt",1000}}:json();
        const auto result=nativeSteamMenuButton(quick,[]{return true;},ticket);
        check(result.value("ok",false) && fixtureSteamRequests.size()==1 && fixtureSteamRequests[0].value("operation","")=="menu.button","touch-style call executes the same actual native sender");
        check(quick?fixtureSteamRequests[0]["qamFollowup"]==ticket:!fixtureSteamRequests[0].contains("qamFollowup"),"touch recovery ticket is preserved exactly and only for QAM");
        check(fixtureDeckyRefreshes==1&&fixtureDeckyChecks==1,"touch shares the same once-per-key health completion");
        fixtureSteamRequests.clear();nativeSteamMenuButton(quick,[]{return false;},ticket);
        check(fixtureSteamRequests.empty(),"shared sender rejects invalid touch lifecycle before entering transport");
    }
    for(bool quick:{false,true})for(int scenario=0;scenario<8;++scenario){
        resetRoute(json::array());
        fixtureTick=10100;fixtureMenuRetryAt=0;
        const int target=quick?2:1;
        fixtureSteamResult["before"]=scenario==2||scenario==3?target:0;
        fixtureSteamResult["menu"]=scenario==0||scenario==3?target:0;
        fixtureSteamResult["runtimeAccepted"]=scenario==0||scenario==2;
        if(scenario==4)fixtureSteamResult["keyDelivered"]=false;
        if(scenario==5)fixtureSteamResult["ok"]=false;
        if(scenario==6)fixtureSteamResult["before"]=nullptr;
        if(scenario==7)fixtureSteamResult["before"]=quick?1:2;
        const auto reply=nativeSteamMenuButton(quick,[]{return true;});
#if defined(YMCC_SCREEN_MENU_RECEIPT_SOURCE)
        enum class StandaloneStatus { Accepted, SteamUncertain, SteamUnavailable };
        json signal=json::object();
        unsigned finishes=0;
        StandaloneStatus outcome{};
        const auto finish=[&](StandaloneStatus status){++finishes;outcome=status;};
        const auto& result=reply;
        [&]{
            /* production screen receipt */
        }();
        check(finishes==1&&outcome==((scenario==0||scenario==2)?StandaloneStatus::Accepted:StandaloneStatus::SteamUncertain)&&
            signal.at("keyDelivered")==result.at("keyDelivered")&&signal.at("menuStateVerified")==result.at("runtimeAccepted")&&
            signal.at("menuBefore")==result.at("before")&&signal.at("menuAfter")==result.at("menu"),
            "touch status consumes delivery and confirmation from the same single button receipt");
#endif
        const bool read=scenario<4||scenario>=6;
        check(reply==fixtureSteamResult&&fixtureSteamRequests.size()==1&&
            fixtureDeckyRefreshes==unsigned(read)&&fixtureDeckyChecks==unsigned(read&&!(quick&&scenario==2))&&
            (fixtureMenuRetryAt!=0)==(scenario<2||scenario==7),"only a delivered opening gesture may nudge exhausted recovery once");
    }
    for(bool quick:{false,true})for(int boundary=0;boundary<6;++boundary) {
        resetRoute(json::array());
        fixtureSteamAfterSend=[boundary]{
            if(boundary==0)++fixtureSteamSession.created; // PID reuse after dispatch.
            if(boundary==1)++fixturePowerGeneration;
            if(boundary==2)fixtureDeckyEnabled=false;
            if(boundary==3)fixtureDeckyFenced=true;
            if(boundary==4)fixtureDeckyModeDemand=false;
            if(boundary==5)g_aiFanMockSession.isolated=true;
        };
        const auto result=nativeSteamMenuButton(quick,[]{return true;});
        check(result==fixtureSteamResult&&fixtureSteamRequests.size()==1&&!fixtureDeckyRefreshes&&!fixtureDeckyChecks,
            "stale or disabled health demand cannot change a delivered QAM receipt or repeat the key");
    }
#endif
    for (unsigned variant=0;variant<5;++variant) {
        resetRoute(json::array());
        const bool quick=variant!=4;
        fixtureSteamResult["runtimeAccepted"]=variant!=1;
        fixtureSteamResult["before"]=variant==2?0:quick?2:1;
        fixtureSteamResult["menu"]=variant==3?2:0;
        const auto reply=nativeSteamMenuButton(quick,[]{return true;});
        check(reply==fixtureSteamResult&&fixtureSteamRequests.size()==1&&fixtureDeckyRefreshes==1&&
              fixtureDeckyChecks==(variant==0?0u:1u)&&fixtureDeckyMenuDiagnostic.value("readReusedHealthy",false)==(variant==0),
              "only a confirmed QAM close may reuse health; all key receipts stay unchanged");
    }
    // Win5: the main Steam shell closed 342 ms after a verified shared read.
    // Only that exact close can use the same health-cache path as QAM close.
    for (unsigned variant=0;variant<7;++variant) {
        resetRoute(json::array());
        const bool reusable=variant==0;
        fixtureSteamResult["runtimeAccepted"]=variant!=1;
        fixtureSteamResult["before"]=variant==2?0:1;
        fixtureSteamResult["menu"]=variant==2?1:0;
        fixtureSteamResult["menuTarget"]={{"source",variant==3?"steam-proven-game-overlay":"steam-active-context"},
            {"isGameOverlay",variant==4},{"windowType",variant==5?1:0}};
        if(variant==6)fixtureSteamResult["menuTarget"].erase("isGameOverlay");
        const auto reply=nativeSteamMenuButton(false,[]{return true;});
        check(reply==fixtureSteamResult&&fixtureSteamRequests.size()==1&&fixtureDeckyRefreshes==1&&
              fixtureDeckyChecks==(reusable?0u:1u)&&fixtureDeckyMenuDiagnostic.value("readReusedHealthy",false)==reusable,
              reusable?"confirmed main-shell close reuses fresh Decky health":"unconfirmed, open, or non-shell Steam action keeps its fresh health check");
    }
    auto keyboard=rule("input.frontendButton","","press","keyboard","KeyK");keyboard["params"]={{"button","steamQuickAccess"}};
    shortcutFrontendRecordedKey(keyboard);
    check(fixtureSteamRequests.size()==1 && fixtureSteamRequests[0].value("menu","")=="quick-access","recorded keyboard source shares controller and touch Steam channel");
    check(fixtureDeckyRefreshes==1&&fixtureDeckyChecks==1,"recorded keyboard Steam receipt uses the same Decky completion exactly once");
}

// Memory-only coverage of the production dispatcher, shared predicate and pulse.
static void shortcutSummonFrontendCases() {
    for (const bool foreground : {false, true}) {
        for (const bool fullHeight : {false, true}) {
            resetRoute(json::array());
            fixtureWindowForeground=foreground;g_fullHeight=fullHeight;fixtureWindowZoomed=!fullHeight;
            const auto gen=g_summonGeneration;
            check(nativeYmccShortcutEmit("window.summon",0) && fixtureOwnActions==std::vector<std::string>{"window.hideToTray"},
                "summon hides maximized/full-height YMCC independently of foreground");
            check(g_summonGeneration==gen+1,"hide invalidates late summon registration generation");
        }
    }
    for (const int state : {0,1,2}) {
        resetRoute(json::array());
        fixtureWindowZoomed=state!=0;fixtureWindowVisible=state!=1;fixtureWindowIconic=state==2;
        check(nativeYmccShortcutEmit("window.summon",0) && fixtureOwnActions==std::vector<std::string>{"window.summon"},
            "normal/hidden/iconic YMCC restores instead of hiding remembered maximization");
    }
    resetRoute(json::array());
    fixtureWindowForeground=true;
    fixtureShortcutNotices.clear();
    check(nativeYmccShortcutEmit("window.summon",0) && fixtureOwnActions==std::vector<std::string>{"window.hideToTray"},
        "one summon press hides an ordinary foreground main window without touching mouse mode");
    check(fixtureShortcutNotices.empty(), "hiding YMCC does not emit generic shortcut feedback");
    resetRoute(json::array());
    fixtureWindowForeground=false;fixtureShortcutNotices.clear();
    check(nativeYmccShortcutEmit("window.summon",0) && fixtureOwnActions==std::vector<std::string>{"window.summon"},
        "ordinary background YMCC is still brought forward");
    check(fixtureShortcutNotices.empty(), "recalling YMCC does not emit generic shortcut feedback");
    const HWND savedMainWindow=g_hwnd;
    g_hwnd=nullptr;
    check(!nativeYmccShortcutEmit("window.summon",0),"invalid HWND cannot enter hide or show branch");
    g_hwnd=savedMainWindow;
#if defined(YMCC_SHORTCUT_DEFAULT_OWNER_SOURCE)
    resetRoute(json::array());tick(0,10000);fixtureLegacyReset();fixtureWindowZoomed=true;
    fixtureLegacyEval(XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER,10100);
    fixtureLegacyEval(XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER,10601);
    fixtureLegacyEval(XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER,11200);
    check(fixtureOwnActions==std::vector<std::string>{"window.hideToTray"},"legacy LB+RB shares toggle and long hold fires only once");
    fixtureLegacyEval(0,11300);fixtureWindowVisible=false;
    fixtureLegacyEval(XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER,11400);
    fixtureLegacyEval(XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER,11901);
    check(fixtureOwnActions.size()==2 && fixtureOwnActions.back()=="window.summon","release/repress LB+RB restores hidden maximized window");
#if defined(YMCC_SHORTCUT_SONY_CONTINUITY_SOURCE)
    {
        constexpr WORD pair=XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER;
        resetRoute(json::array());tick(0,10000);fixtureLegacyReset();fixtureWindowZoomed=true;
        fixtureLegacyEval(pair,10100,71);
        ++g_inputCaptureGamepadSnapshot.readContinuityGeneration;
        fixtureLegacyEval(pair,10601,71);
        check(fixtureOwnActions==std::vector<std::string>{"window.hideToTray"},
              "stable Sony hold ignores disconnected XInput counter");
        resetRoute(json::array());tick(0,10000);fixtureLegacyReset();fixtureWindowZoomed=true;
        fixtureLegacyEval(pair,10100,71);
        fixtureLegacyEval(pair,10601,72);
        fixtureLegacyEval(pair,11200,72);
        check(fixtureOwnActions.empty(),"Sony revision change cancels hold until release");
        fixtureLegacyEval(0,11300,72);
        fixtureLegacyEval(pair,11400,72);
        fixtureLegacyEval(pair,11901,72);
        check(fixtureOwnActions==std::vector<std::string>{"window.hideToTray"},
              "fresh Sony shoulder press admitted after release");
        resetRoute(json::array());tick(0,10000);fixtureLegacyReset();fixtureWindowZoomed=true;
        fixtureLegacyEval(pair,10100);
        ++g_inputCaptureGamepadSnapshot.readContinuityGeneration;
        fixtureLegacyEval(pair,10601);
        check(fixtureOwnActions.empty(),"non-Sony hold still respects XInput continuity");
#if defined(YMCC_SHORTCUT_PHYSICAL_HOLD_SOURCE)
        check(fixturePhysicalProof(0)==21,"physical proof admits a single stable matched XInput source");
        constexpr const char* invalidProof[]={"","missing shoulder","offline","unstable context","foreign source",
            "physical reader","raw substitution","Neptune backend","invalid slot","wrong primary","multiple slots","missing path"};
        for(unsigned fault=1;fault<12;++fault)
            check(fixturePhysicalProof(fault)==0,std::string("physical proof rejects ")+invalidProof[fault]);
        // Keep the chord down while the producer loses and regains proof.
        // A new token alone cannot rearm a spent press without a release.
        for(unsigned fault=0;fault<12;++fault){
            resetRoute(json::array());tick(0,10000);fixtureLegacyReset();fixtureWindowZoomed=true;
            ymcc::PhysicalSummonPress press;
            constexpr auto hold=ymcc::kDefaultSummonHoldMs;
            auto feed=[&](unsigned step,unsigned gate){
                const auto now=10100+step*hold;
                auto& snapshot=g_inputCaptureGamepadSnapshot;
                snapshot.summonPress=fixturePhysicalProof(gate,press,21+step,now);
                ++snapshot.readContinuityGeneration;
                fixtureLegacyEval(pair,now,0,true);
                return snapshot.summonPress;
            };
            const auto first=feed(0,0),boundary=feed(1,fault),restored=feed(2,0),later=feed(3,0);
            if(!fault){
                check(first==21 && boundary==21 && restored==21 && later==21 &&
                      fixtureOwnActions==std::vector<std::string>{"window.hideToTray"},
                      "physical pipeline stable proof dispatches exactly once");
            }else{
                check(first==21 && !boundary && restored==23 && later==23 && fixtureOwnActions.empty(),
                      std::string("physical pipeline no stale dispatch after ")+invalidProof[fault]);
                const auto released=fixturePhysicalProof(1,press,25,10100+4*hold);
                g_inputCaptureGamepadSnapshot.summonPress=released;
                fixtureLegacyEval(XINPUT_GAMEPAD_LEFT_SHOULDER,10100+4*hold,0,true);
                const auto fresh=feed(5,0),confirmed=feed(6,0);
                check(!released && fresh==26 && confirmed==26 &&
                      fixtureOwnActions==std::vector<std::string>{"window.hideToTray"},
                      std::string("physical pipeline release rearms after ")+invalidProof[fault]);
            }
        }
        // Feed synthetic proof fields through the real press tracker and the
        // extracted consumer. This is not proof of a physical device path.
        for(unsigned fault=0;fault<9;++fault){
            resetRoute(json::array());tick(0,10000);fixtureLegacyReset();fixtureWindowZoomed=true;
            ymcc::PhysicalSummonPress press;
            auto sample=[&](unsigned step,ULONGLONG now){
                const bool change=step!=0;
                auto& snapshot=g_inputCaptureGamepadSnapshot;
                snapshot.summonPress=press.observe(20+step+(change&&fault==1),now,
                    3+(change&&fault==2),4+(change&&fault==3),5+(change&&fault==4),
                    change&&fault==5?1u:0u,!(change&&fault==6));
                ++snapshot.readContinuityGeneration;
                fixtureLegacyEval(pair,now,0,!(change&&fault==7));
            };
            sample(0,10100);
            constexpr auto hold=ymcc::kDefaultSummonHoldMs;
            sample(1,10100+hold+(fault==8));
            sample(2,10100+2*hold);
            sample(3,10100+3*hold);
            if(!fault)check(fixtureOwnActions==std::vector<std::string>{"window.hideToTray"},
                "physical hold survives counter changes at exact threshold and fires once");
            else {
                constexpr const char* reasons[]={"","sequence gap","generation change","identity change",
                    "power change","slot change","proof loss","sample loss","threshold overrun"};
                check(fixtureOwnActions.empty(),std::string("physical hold blocks held retries after ")+reasons[fault]);
            }
        }
#endif
        fixtureLegacyReset();
    }
#endif
    for (const auto& [button,action] : std::array<std::pair<WORD,const char*>,3>{{
        {XINPUT_GAMEPAD_B,"game.killCurrent"},{XINPUT_GAMEPAD_X,"os.openTouchKeyboard"},{XINPUT_GAMEPAD_Y,"mouse.toggle"}}}) {
        resetRoute(json::array());tick(0,10000);fixtureLegacyReset();
        fixtureShortcutNotices.clear();fixtureJobAccept=false;
        const WORD chord=static_cast<WORD>(XINPUT_GAMEPAD_BACK|button);
        fixtureLegacyEval(chord,10100);fixtureLegacyEval(chord,10700);fixtureLegacyEval(chord,11300);
        check(fixtureJobs.empty()&&fixtureShortcutNotices.size()==1&&
              fixtureShortcutNotices.front().value("actionId","")==action&&
              fixtureShortcutNotices.front().value("state","")=="failed",
            std::string("legacy queue refusal emits one failure while held: ")+action);
    }
#endif
#if defined(YMCC_ROG_CLICK_SOURCE)
    auto oem=rule("window.summon","","press","oem","lib");resetRoute(json::array({oem}));tick(0,10000);
    fixtureWindowZoomed=true;
    const auto oemGeneration=activateProducer(OemProducerId::RogClick);BYTE lib[]={0x5A,147};
    fixtureTick+=20;rogOemKeyParse(lib,2,oemGeneration);nativeOemProducerDrain();flushJobs();
    check(fixtureOwnActions==std::vector<std::string>{"window.hideToTray"},"dedicated OEM LIB summon uses actual unified hide branch");
#endif
    {
        const auto gamepad = rule("window.summon","","press","oem","gamepad");
        const auto f13 = rule("window.summon","","press","keyboard","F13");
        const auto setup = [&](const json& rules, const char* model="HandheldCompanion.Devices.GPDWin5"){
            resetRoute(rules);
            g_machineIdentity.family=YmccFamily::Gpd;
            g_machineIdentity.deviceClass=model;
            g_machineIdentity.resolved=true;
            tick(0,10000);
        };
        const auto sendF13=[](bool up,ULONGLONG time){
            fixtureTick=time;
            KBDLLHOOKSTRUCT key{};key.vkCode=VK_F13;key.scanCode=0x64;key.flags=up?LLKHF_UP:0;
            oemBackHookProc(HC_ACTION,up?WM_KEYUP:WM_KEYDOWN,reinterpret_cast<LPARAM>(&key));
            nativeDesktopFunctionDrain();
        };
        for(bool keyboardFirst:{false,true}){
            setup(json::array({keyboardFirst?f13:gamepad}));
            check(g_nativeKeyboardShortcuts.size()==2 && g_nativeShortcutNeedsLiveOem,"GPD registers both summon sources");
            if(keyboardFirst)sendF13(false,10100);else fixtureOemMask=kOemBitGamepad;
            tick(0,10100);flushJobs();
            check(fixtureOwnActions.size()==1,"GPD original press summons");
            if(!keyboardFirst)sendF13(false,10130);
            fixtureOemMask=kOemBitGamepad;
            tick(0,10130);flushJobs();
            check(fixtureOwnActions.size()==1,"GPD mirrored press cannot toggle twice");
            sendF13(true,10200);fixtureOemMask=0;tick(0,10200);
            if(!keyboardFirst)sendF13(false,11000);else fixtureOemMask=kOemBitGamepad;
            fixtureTick=11000;tick(0,11000);flushJobs();
            check(fixtureOwnActions.size()==2,"GPD alternate route summons after release");
        }
        setup(json::array({f13}));
        const auto hidGen=activateProducer(OemProducerId::Gpd);
        const auto hid=[&](bool pressed, uint64_t generation){
            ymcc::sleeppower::SharedPowerV1 power{};
            captureSharedPowerLifecycle(power);
            BYTE report[64]{};report[8]=pressed?kGpdBackMask:0;
            gpdBackParse(report,sizeof(report),generation,&power);
            nativeOemProducerDrain();flushJobs();
        };
        hid(false,hidGen);tick(0,10020);fixtureTick=10200;hid(true,hidGen);
        check(fixtureOwnActions.size()==1,"GPD F13 binding accepts actual parsed HID Gamepad byte");
        sendF13(false,10210);sendF13(true,10230);flushJobs();
        check(fixtureOwnActions.size()==1,"GPD HID plus F13 hook mirror emits once");
        hid(false,hidGen);
        oemProducerCancel(OemProducerId::Gpd,hidGen);
        ++fixturePowerGeneration;
        ++g_oemShortcutEdgeEpoch;
        const auto resumed=activateProducer(OemProducerId::Gpd);
        hid(false,resumed);tick(0,10250);hid(true,hidGen);
        check(fixtureOwnActions.size()==1,"GPD old HID report rejected after resume");
        sendF13(false,10280);sendF13(true,10300);flushJobs();
        check(fixtureOwnActions.size()==2,"GPD new epoch F13 recovers without stale debounce");
        setup(json::array({gamepad,f13}));
        sendF13(false,10100);fixtureOemMask=kOemBitGamepad;tick(0,10100);flushJobs();
        check(fixtureOwnActions.size()==1,"GPD explicit aliases collapse simultaneous press");
        setup(json::array({f13}),"YeManCC.SourceDevices.GPDWinMax3");
        check(g_nativeKeyboardShortcuts.size()==2,"Max3 shares Win5 F13 profile");
        setup(json::array({f13}),"HandheldCompanion.Devices.GPDWin4");
        check(g_nativeKeyboardShortcuts.size()==1,"legacy GPD does not inherit Win5 alias");
        setup(json::array({gamepad,rule("window.hideToTray","","press","keyboard","F13")}));
        check(g_nativeKeyboardShortcuts.size()==2 && g_nativeKeyboardShortcuts.front().gpdSummonPeer==SIZE_MAX,"GPD preserves explicit different action");
        setup(json::array({rule("window.summon","","hold","keyboard","F13")}));
        check(g_nativeKeyboardShortcuts.size()==1,"GPD does not expand hold bindings");
        g_machineIdentity.resolved=false;
        resetRoute(json::array());
    }
    int delta=0;
    for (const auto& name : {"steam","steamQuickAccess","ps","xbox","gamebar"}) {
        check(nativeYmccShortcutAction("input.frontendButton") && nativeYmccShortcutDelta("input.frontendButton",{{"button",name}},delta),"frontend action parses all five buttons");
    }
    for (const auto& bad : {json::object(),json{{"button","invalid"}},json{{"button",3}}})
        check(!nativeYmccShortcutDelta("input.frontendButton",bad,delta),"frontend parser rejects missing/unknown/non-string parameter");
    for (const auto& entry : std::vector<std::pair<std::string,std::string>>{{"ps","dualsense-edge"},{"xbox","elite"}}) {
        auto r=rule("input.frontendButton","");r["params"]={{"button",entry.first}};
        resetRoute(json::array({r}),dedicated(baseInput()));fixtureFrontendPersona=g_inputHostBoundPersona=entry.second;
        const auto before=fixtureInput.dump();tick(0,10000);tick(XINPUT_GAMEPAD_A,10020);flushJobs();
        check(g_frontendButtonPulse.pending() && g_frontendButtonPulse.sample(10020,1,true)==1,"actual frontend rule queues Guide for matching active persona");
        check(fixtureInput.dump()==before && fixtureRefreshes==0,"frontend action never changes global/dedicated settings or active preset");
        check(g_frontendButtonPulse.sample(10140,1,true)==0,"Guide pulse auto-releases after 120ms without timer");
    }
    for(const auto& persona:std::vector<std::pair<std::string,std::string>>{{"ps","dualsense"},{"xbox","xbox360"}}) {
        resetRoute(json::array());fixtureFrontendPersona=g_inputHostBoundPersona=persona.second;
        check(!nativeYmccShortcutEmit("input.frontendButton",static_cast<int>(ymcc::frontendButton(persona.first))),"unsupported historical PS/Xbox target rejected");
    }
    resetRoute(json::array());fixtureFrontendPersona="dualsense-edge";g_inputHostBoundPersona="elite";
    check(!nativeYmccShortcutEmit("input.frontendButton",2),"PS cannot inject into an old still-bound Xbox target");
    resetRoute(json::array());fixtureFrontendPersona=g_inputHostBoundPersona="dualsense-edge";g_inputHostPrepared=false;
    check(!nativeYmccShortcutEmit("input.frontendButton",2),"unprepared matching PS target reports failure");
    resetRoute(json::array());fixtureFrontendPersona=g_inputHostBoundPersona="disabled";
    check(!nativeYmccShortcutEmit("input.frontendButton",2) && !g_frontendButtonPulse.pending(),"PS explicitly requires matching enabled pad");
    fixtureFrontendPersona=g_inputHostBoundPersona="elite";
    check(!nativeYmccShortcutEmit("input.frontendButton",2) && !g_frontendButtonPulse.pending(),"PS never creates or switches an Xbox target");
    fixtureFrontendPersona=g_inputHostBoundPersona="dualsense-edge";g_inputHostEpochMirror=0;
    check(!nativeYmccShortcutEmit("input.frontendButton",2),"PS requires nonzero live Host generation");
    resetRoute(json::array());fixtureFrontendPersona=g_inputHostBoundPersona="dualsense-edge";
    check(nativeYmccShortcutEmit("input.frontendButton",2),"PS admits matching target before queue");
    ++g_inputHostEpochMirror;flushJobs();check(!g_frontendButtonPulse.pending(),"target changed during queued PS action cancels Guide request");
    for (const int gate : {0,1,2,3}) {
        resetRoute(json::array());fixtureFrontendPersona=g_inputHostBoundPersona="dualsense-edge";
        nativeYmccShortcutEmit("input.frontendButton",2);
        if(gate==0)g_shortcutRecordingActive=true;
        if(gate==1)g_exitRequested=true;
        if(gate==2)g_inputReady=false;
        if(gate==3)fixtureWriterAllowed=false;
        flushJobs();check(!g_frontendButtonPulse.pending(),"queued PS obeys recording/exit/input/power gate");
    }
    resetRoute(json::array());fixtureFrontendPersona=g_inputHostBoundPersona="dualsense-edge";fixtureWindowForeground=true;
    nativeYmccShortcutEmit("input.frontendButton",2);flushJobs();
    check(fixtureOwnActions==std::vector<std::string>{"window.hideToTray"},"PS retains existing focus-return primitive before virtual output");
    for(const char* action:{"os.gameRecord","os.gameScreenshot"}){
        auto capture=rule(action,"");
        capture["params"]=json::object();
        resetRoute(json::array({capture}));tick(0,10000);
        tick(XINPUT_GAMEPAD_A,10100);tick(XINPUT_GAMEPAD_A,11000);flushJobs();
        check(fixtureOwnActions==std::vector<std::string>{action},"held capture button dispatches once");
        tick(0,11100);tick(XINPUT_GAMEPAD_A,11200);flushJobs();
        check(fixtureOwnActions==std::vector<std::string>{action,action},"next press uses the same capture route");
        capture["trigger"]="repeat";
        resetRoute(json::array({capture}));tick(0,10000);tick(XINPUT_GAMEPAD_A,10100);tick(XINPUT_GAMEPAD_A,12000);flushJobs();
        check(fixtureOwnActions.empty(),"never auto-repeat a capture action");
    }
    shortcutSteamMenuCases();
    resetRoute(json::array());
    check(nativeYmccShortcutEmit("input.frontendButton",4),"Gamebar works without virtual target");flushJobs();
    check(fixtureSendInputs.size()==1 && fixtureSendInputs[0].size()==4,"Gamebar uses one atomic SendInput sequence");
    const auto& inputs=fixtureSendInputs[0];
    check(inputs[0].ki.wVk==VK_LWIN && inputs[1].ki.wVk=='G' && inputs[2].ki.wVk=='G' && inputs[3].ki.wVk==VK_LWIN &&
          inputs[0].ki.dwFlags==0 && inputs[1].ki.dwFlags==0 && inputs[2].ki.dwFlags==KEYEVENTF_KEYUP && inputs[3].ki.dwFlags==KEYEVENTF_KEYUP,
          "Gamebar outputs Win-down G-down G-up Win-up and no persistent device intent");
    resetRoute(json::array());fixtureSendCount=1;nativeYmccShortcutEmit("input.frontendButton",4);flushJobs();
    check(fixtureSendInputs.size()==2 && fixtureSendInputs[1].size()==2 && fixtureSendInputs[1][1].ki.dwFlags==KEYEVENTF_KEYUP,"partial Gamebar injection attempts key-release cleanup");
    auto keyboard=rule("input.frontendButton","","press","keyboard","KeyK");keyboard["params"]={{"button","gamebar"}};
    shortcutFrontendRecordedKey(keyboard);
    check(fixtureSendInputs.size()==1 && fixtureSendInputs[0].size()==4,"keyboard source dispatches actual frontend Gamebar action");
#if defined(YMCC_ROG_CLICK_SOURCE)
    auto frontendOem=rule("input.frontendButton","","press","oem","lib");frontendOem["params"]={{"button","steam"}};
    resetRoute(json::array({frontendOem}));fixtureFrontendPersona=g_inputHostBoundPersona="steamdeck";tick(0,10000);
    const auto frontendOemGeneration=activateProducer(OemProducerId::RogClick);BYTE frontendLib[]={0x5A,147};
    fixtureTick+=20;rogOemKeyParse(frontendLib,2,frontendOemGeneration);nativeOemProducerDrain();flushJobs();
    check(fixtureSteamRequests.size()==1 && fixtureSteamRequests[0].value("menu","")=="main" && !g_frontendButtonPulse.pending(),"dedicated OEM shortcut uses same direct Steam transport via real rule router");
#endif
    ymcc::FrontendButtonPulse pulse;
    check(pulse.sample(0,1,true)==0 && !pulse.request(0,0),"idle/zero-epoch Guide pulse has no output");
    check(pulse.request(10,1) && pulse.sample(30,1,false)==0 && pulse.sample(500,1,true)==1,"Guide waits boundedly for existing neutral admission");
    check(!pulse.request(550,1) && pulse.sample(619,1,true)==1 && pulse.sample(620,1,true)==0,"repeat request cannot extend 120ms pulse");
    pulse.request(1000,1);check(pulse.sample(1750,1,true)==0 && !pulse.pending(),"unadmitted pulse expires at 750ms instead of replaying");
    pulse.request(2000,1);check(pulse.sample(2001,2,true)==0,"Host generation change cancels pending pulse");
    pulse.request(3000,1);pulse.sample(3001,1,true);check(pulse.sample(3002,1,false)==0 && !pulse.pending(),"loss of admission releases already pressed Guide");
    pulse.request(4000,1);check(pulse.request(4001,2) && pulse.sample(4002,2,true)==1,"new epoch may replace stale pending intent without old-target replay");
    pulse.clear();pulse.request(5000,1);check(pulse.sample(4999,1,true)==0,"backward clock invalidates pulse");
    pulse.request(6000,1);check((4u | pulse.sample(6001,1,true))==5u,"Guide bit coexists with existing screen button bits");
    resetRoute(json::array());
}


// Same original fixture: real parser/evaluator/dispatcher -> summon -> actual
// bringToFront with memory window ports -> real UI gates and final frame selector.
// No Host submission, driver writes, Windows windows, timers or processes run.
static json shieldChord(const char* action,const char* trigger,const char* first,const char* second) {
    auto r=rule(action,"",trigger);r["id"]="summon-action-shield";r["origin"]="custom";r["params"]=json::object();
    r["inputs"]=json::array({{{"source","controller"},{"code",first}},{{"source","controller"},{"code",second}}});
    return r;
}
static XINPUT_GAMEPAD shieldPhysicalSample(WORD buttons) {
    XINPUT_GAMEPAD p{};p.wButtons=buttons;p.bLeftTrigger=111;p.bRightTrigger=222;
    p.sThumbLX=-32768;p.sThumbLY=12345;p.sThumbRX=32767;p.sThumbRY=-23456;return p;
}
static void shieldTick(WORD buttons,ULONGLONG now) {
    auto physical=shieldPhysicalSample(buttons);
    // This recognizer requires an exact chord and an initial neutral sample.
    // Nonzero triggers would be extra chord inputs, not merely frame witnesses.
    // shieldState separately exercises full nonneutral trigger/axis/IMU frames.
    physical.bLeftTrigger=physical.bRightTrigger=0;
    const auto before=physical;
    fixtureTick=now;nativeKeyboardShortcutsEvaluate(buttons,physical,now);flushJobs();
    check(std::memcmp(&physical,&before,sizeof physical)==0,"shortcut evaluation preserves physical navigation sample");
}
static void shieldState(bool blocked,const std::string& label,WORD buttons=XINPUT_GAMEPAD_DPAD_DOWN) {
    check(gamepadUiInputEligible()==blocked,label+" actual UI ownership");
    check(msiNativeForegroundUiEligible()==blocked && msiForegroundIsolationUiEligible()==blocked,
        label+" both real physical foreground admission bridges");
    auto physical=shieldPhysicalSample(buttons);const auto original=physical;
    FocusFrameContent live;live.buttons=physical.wButtons;live.lxShort=physical.sThumbLX;live.lyShort=physical.sThumbLY;
    live.rxShort=physical.sThumbRX;live.ryShort=physical.sThumbRY;live.rawLtByte=physical.bLeftTrigger;live.rawRtByte=physical.bRightTrigger;
    live.lt=0.4f;live.rt=0.8f;live.ltRaw=0.3f;live.rtRaw=0.7f;live.backButtons=3;live.screenButtons=7;
    live.imuAdmitted=true;live.gyroX=12;live.gyroY=-3;live.gyroZ=7;live.accelX=1;live.accelY=2;live.accelZ=3;
    live.qw=0.5;live.qx=0.5;live.qy=0.5;live.qz=0.5;
    live.touchpads.present=true;live.touchpads.left.down=true;live.touchpads.left.click=true;live.touchpads.left.x=123;
    live.touchpads.left.y=456;live.touchpads.left.pressure=42;
    const json before=focusIsolationAssembleFrame(live),neutral=focusIsolationAssembleFrame(focusIsolationNeutralContent());
    check(before!=neutral,label+" nonneutral physical witness");
    // Current production catalog has exactly these three output personas. Each is
    // checked through generic output and the applicable Deck/PS5/MSI bound plan.
    for(const char* persona:{"steamdeck","dualsense-edge","elite"}) {
        check(ymcc::controllerPersona::currentOutput(persona),"shield matrix persona remains a current production output");
        for(int route=0;route<3;++route) {
            FocusPlan plan;plan.virtualUiPersona=persona;
            if(route==1){plan.steamDeckTarget=std::string(persona)=="steamdeck";plan.ps5Target=std::string(persona)=="dualsense-edge";}
            if(route==2)plan.msiTarget=true; // Memory bound-plan input, no board/Host probe.
            check(virtualUiOwnsInput(plan)==blocked,label+" generic UI gate "+persona);
            if(plan.steamDeckTarget)check(steamDeckUiOwnsInput(plan)==blocked,label+" Deck gate");
            if(plan.ps5Target)check(ps5UiOwnsInput(plan)==blocked,label+" PS5 gate");
            if(plan.msiTarget)check(msiUiOwnsInput(plan)==blocked,label+" MSI gate");
            check(fixtureShieldOutput(plan,live)==(blocked?neutral:before),label+" production complete final frame "+persona+" route "+std::to_string(route));
        }
    }
    check(focusIsolationAssembleFrame(live)==before && std::memcmp(&physical,&original,sizeof physical)==0,
        label+" output shielding leaves physical UI buttons/axes/triggers/motion/touch unchanged");
}
static void shieldLoad(const json& rules) {
    resetRoute(rules);fixtureWindowVisible=false;fixtureWindowForeground=false;
    shieldTick(0,10000); // Actual revision/parser arm requires a neutral sample.
}
#if defined(YMCC_SHORTCUT_ONEX_BINDING_SOURCE)
static LRESULT recordedMouse(WORD,bool,DWORD);
static LRESULT recordedMouseKeyboard(WORD,bool,DWORD);
static void recordedMouseDrain();
#endif
static void shortcutSummonActionShieldCases(int mode=0) {
    // Mutation subset 1: candidate dispatcher/summon disconnect must fail here.
    if(mode!=2) {
        for(int chord=0;chord<2;++chord)for(const char* trigger:{"press","hold","release","double","repeat"}) {
            const WORD bits=chord==0?WORD(XINPUT_GAMEPAD_BACK|XINPUT_GAMEPAD_A):WORD(XINPUT_GAMEPAD_X|XINPUT_GAMEPAD_Y);
            auto r=shieldChord("window.summon",trigger,chord==0?"back":"x",chord==0?"a":"y");
            shieldLoad(json::array({r}));
            check(g_nativeKeyboardShortcuts.size()==1 && g_nativeKeyboardShortcuts[0].ownAction=="window.summon",
                std::string("custom rule parsed as shared summon: ")+trigger);
            fixtureCapturedTarget={true,static_cast<unsigned long long>(100+chord)};
            g_pendingSummonTarget={true,999}; // Stale previous session must never win.
            shieldState(false,"custom before trigger",bits);
            shieldTick(bits,10100);
            if(std::string(trigger)=="hold" || std::string(trigger)=="repeat") {shieldState(false,"timed trigger below threshold",bits);shieldTick(bits,10599);shieldState(false,"timed trigger 499ms",bits);shieldTick(bits,10600);}
            if(std::string(trigger)=="release") {shieldState(false,"release waits for up",bits);shieldTick(0,10140);}
            if(std::string(trigger)=="double") {shieldState(false,"double first press",bits);shieldTick(0,10140);shieldTick(bits,10200);}
            check(fixtureOwnActions==std::vector<std::string>{"window.summon"},"custom chord emits exactly one shared summon");
            check(g_summonGeneration>0 && fixtureSummonTimerKills==1 && fixtureSummonTimerStarts==0,
                "actual bringToFront reaches successful memory foreground port");
            check(fixturePreparedTargets.size()==1 && fixturePreparedTargets[0].valid &&
                fixturePreparedTargets[0].token==fixtureCapturedTarget.token && g_pendingSummonTarget.token==0,
                "custom summon passes actual captured target into session and consumes stale pending");
            shieldState(true,std::string("custom summon ")+trigger,bits);
            // Releasing the chord and navigating with an unrelated single key
            // must keep shielding; old LB+RB never acts as an extra input gate.
            shieldTick(0,10800);shieldTick(XINPUT_GAMEPAD_DPAD_DOWN,10900);
            shieldState(true,"ordinary single key after custom summon",XINPUT_GAMEPAD_DPAD_DOWN);
            fixtureWindowForeground=false;shieldState(false,"custom focus loss returns current live frame");
            fixtureWindowForeground=true;fixtureWindowZoomed=true;g_pendingSummonTarget={true,444};
            check(nativeYmccShortcutEmit("window.summon",0),"same summon action accepts toggle hide");flushJobs();
            check(g_pendingSummonTarget.token==0 && fixturePreparedTargets.size()==1,"hide clears pending without preparing a new summon session");
            check(!fixtureWindowVisible && !fixtureWindowForeground,"toggle hide updates memory window state");
            shieldState(false,"custom hide returns current live frame");
        }
        // Keyboard/mouse and OEM bindings use the same action, without any
        // shoulder sample or legacy recognizer feeding the ownership decision.
        for(bool desktop:{false,true}) {
            auto r=desktop ? rule("window.summon","","press","keyboard","ControlLeft")
                           : rule("window.summon","","press","oem","lib");
            r["origin"]="custom";r["params"]=json::object();
            if(desktop)r["inputs"].push_back({{"source","mouse"},{"code","MouseRight"}});
            shieldLoad(json::array({r}));fixtureCapturedTarget={true,desktop?700ull:701ull};
            if(desktop){
                fixtureDesktopDown={VK_LCONTROL,VK_RBUTTON};
#if defined(YMCC_SHORTCUT_ONEX_BINDING_SOURCE)
                // As in the recorded shortcut suite, held state is not a fresh
                // chord. Feed both edges through the existing in-memory hooks.
                fixtureTick=10090;
                recordedMouseKeyboard(VK_LCONTROL,false,0);recordedMouse(VK_RBUTTON,false,0);
                nativeDesktopFunctionDrain();
#endif
                shieldTick(0,10100);
            }
            else {
                const auto generation=activateProducer(OemProducerId::RogClick);BYTE lib[]={0x5A,147};
                fixtureTick=10100;rogOemKeyParse(lib,2,generation);nativeOemProducerDrain();flushJobs();
            }
            check(fixtureOwnActions==std::vector<std::string>{"window.summon"},"desktop/OEM custom action reaches the shared summon");
            shieldState(true,"desktop/OEM summon shield without shoulder sample");
            fixtureDesktopDown.clear();
#if defined(YMCC_SHORTCUT_ONEX_BINDING_SOURCE)
            if(desktop){
                recordedMouse(VK_RBUTTON,true,0);recordedMouseKeyboard(VK_LCONTROL,true,0);recordedMouseDrain();
            }
#endif
            fixtureOemMask=0;shieldTick(0,10200);
            shieldState(true,"desktop/OEM trigger release keeps UI ownership");
            fixtureWindowZoomed=true;nativeYmccShortcutEmit("window.summon",0);flushJobs();
            shieldState(false,"desktop/OEM toggle returns game output");
        }
        for(int chord=0;chord<2;++chord) {
            const WORD bits=chord==0?WORD(XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER):WORD(XINPUT_GAMEPAD_BACK|XINPUT_GAMEPAD_A);
            auto r=shieldChord("os.openTouchKeyboard","press",chord==0?"lb":"back",chord==0?"rb":"a");
            shieldLoad(json::array({r}));shieldTick(bits,10100);shieldTick(bits,10700);
#if defined(YMCC_SHORTCUT_DEFAULT_OWNER_SOURCE)
            fixtureLegacyReset();fixtureLegacyEval(bits,10100);fixtureLegacyEval(bits,10700);flushJobs();
#endif
            check(fixtureOwnActions==std::vector<std::string>{"os.openTouchKeyboard"},"rebound shoulder/custom chord executes only its other action");
            shieldState(false,"other action never acquires summon shield",bits);
        }
        auto custom=shieldChord("window.summon","press","back","a");
        shieldLoad(json::array({custom}));shieldTick(XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER,10100);
        shieldTick(XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER,10700);
#if defined(YMCC_SHORTCUT_DEFAULT_OWNER_SOURCE)
        fixtureLegacyReset();fixtureLegacyEval(XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER,10100);
        fixtureLegacyEval(XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER,10700);flushJobs();
#endif
        check(fixtureOwnActions.empty(),"old shoulder chord does not match custom summon rule");shieldState(false,"unbound default shoulders");
        custom["enabled"]=false;shieldLoad(json::array({custom}));shieldTick(XINPUT_GAMEPAD_BACK|XINPUT_GAMEPAD_A,10100);
        check(fixtureOwnActions.empty(),"disabled custom summon does not dispatch");shieldState(false,"disabled custom chord");
        custom["enabled"]=true;shieldLoad(json::array({custom}));shieldTick(XINPUT_GAMEPAD_BACK,10100);
        check(fixtureOwnActions.empty(),"incomplete chord does not dispatch");shieldState(false,"incomplete custom chord");
        shieldLoad(json::array({custom}));fixtureCapturedTarget={false,0};g_pendingSummonTarget={true,777};
        shieldTick(XINPUT_GAMEPAD_BACK|XINPUT_GAMEPAD_A,10100);
        check(fixturePreparedTargets.size()==1 && !fixturePreparedTargets[0].valid && fixturePreparedTargets[0].token==0,
            "invalid captured target never borrows stale valid pending target");
        check(g_pendingSummonTarget.token==0,"session port consumes pending target after invalid summon");
        shieldState(true,"invalid target still permits YMCC UI shield");
    }
    // Mutation subset 2: a chord-dependent/always-false UI gate must fail while
    // YMCC receives ordinary navigation after the default chord was released.
    if(mode!=1) {
#if defined(YMCC_SHORTCUT_DEFAULT_OWNER_SOURCE)
        auto defaultSummon=shieldChord("window.summon","hold","lb","rb");
        defaultSummon["origin"]="native-default";defaultSummon["defaultKey"]="enabled";
        shieldLoad(json::array({defaultSummon}));fixtureLegacyReset();
        const WORD shoulders=XINPUT_GAMEPAD_LEFT_SHOULDER|XINPUT_GAMEPAD_RIGHT_SHOULDER;
        fixtureLegacyEval(shoulders,10100);fixtureLegacyEval(shoulders,10601);flushJobs();
        check(fixtureOwnActions==std::vector<std::string>{"window.summon"},"default shoulders call shared production summon");
        shieldState(true,"default summon shoulders",shoulders);
        fixtureLegacyEval(0,10700);flushJobs();shieldTick(XINPUT_GAMEPAD_A,10800);
        shieldState(true,"default summon ordinary A after shoulders released",XINPUT_GAMEPAD_A);
        fixtureWindowForeground=false;shieldState(false,"default focus loss restores live output");
        fixtureWindowForeground=true;fixtureWindowZoomed=true;
        fixtureLegacyEval(shoulders,11000);fixtureLegacyEval(shoulders,11501);flushJobs();
        check(fixtureOwnActions==std::vector<std::string>({"window.summon","window.hideToTray"}),"default second gesture uses shared toggle hide");
        shieldState(false,"default hidden restores live output");
#endif
        shieldLoad(json::array({shieldChord("window.summon","press","x","y")}));fixtureFocusAllowed=false;
        shieldTick(XINPUT_GAMEPAD_X|XINPUT_GAMEPAD_Y,10100);
        check(fixtureWindowVisible && !fixtureWindowForeground && fixtureSummonTimerStarts==1,"failed foreground handoff records only an inert timer request");
        shieldState(false,"visible but foreground denied cannot claim physical or virtual shield");
    }
    resetRoute(json::array());
}
