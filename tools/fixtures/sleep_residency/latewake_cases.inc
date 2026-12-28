// Additional cases for the original residency consumer, using the SAME inert
// namespace and the exact production decision/retry/sender definitions above.
#include "sleep_cancel_ready.h"
namespace sleep_timeout_fixture {
static json lateScenarios=json::array();
static void lateReset(){reset();displayCalls=0;sgDisplayGeneration=sgDisplayIntent=sgDisplaySent=0;g_sgDisplayRetryOrigin=0;g_sgLastKernel507Reason=-1;g_sgRetrySleepTimeout=false;g_sgResleepEnabled=true;g_sgRetryEntryFailure=false;g_powerLifecycle=PowerLifecycle::Suspended;}
static void advanceMs(ULONGLONG ms){fixtureTick+=ms;fixtureFileTime+=ms*10000;}
static void observe507(int reason,ULONGLONG elapsed,ULONGLONG deliveryDelay=0){
    at(elapsed+deliveryDelay);g_sgLastKernel507EventFileTime=epoch+elapsed*10000;
    s0WakeMessage(reason==1?1:2,reason);
}
static void manualCallback(){manualWakeCallback(fixtureFileTime,fixtureFileTime);}
static void requireSend(unsigned expected=1){
    check(monitorCalls==0&&apiCalls==expected&&std::all_of(apiArguments.begin(),apiArguments.end(),[](const auto& args){return args==std::array<BOOLEAN,3>{FALSE,FALSE,FALSE};}),"late-wake shared sender requires tripleFALSE and zero monitor calls");
}
static const json* findLateCase(const json& payload,const std::string& id){for(const auto& c:payload.at("cases"))if(c.at("id")==id)return &c;throw std::runtime_error("late payload case missing: "+id);}
static void addCompletedFields(const json& c){
    std::string fields="<Data Name=\"DurationInUs\">"+std::to_string(c.at("durationUs").get<ULONGLONG>())+"</Data>";
    for(const auto& pair:std::array<std::pair<const char*,const char*>,3>{{{"softwareDripsUs","DripsResidencyInUs"},{"hardwareDripsUs","HwDripsResidencyInUs"},{"sleepEntered","SleepEntered"}}}){
        if(c.contains(pair.first)&&!c.at(pair.first).is_null())fields+="<Data Name=\""+std::string(pair.second)+"\">"+(c.at(pair.first).is_boolean()?(c.at(pair.first).get<bool>()?"true":"false"):std::to_string(c.at(pair.first).get<ULONGLONG>()))+"</Data>";
    }
    completed(fields,fixtureFileTime);
}
template<class F> static void lateScenario(const std::string& name,F body,const json& provenance=json::object()){
    lateReset();const auto first=sleepEvidenceChecks;
    try{body();check(monitorCalls==0,"late-wake shared sender requires tripleFALSE and zero monitor calls");for(const auto& values:apiArguments)check(values==std::array<BOOLEAN,3>{FALSE,FALSE,FALSE},"late-wake shared sender requires tripleFALSE and zero monitor calls");}
    catch(...){
        const json failure={{"name",name},{"status","failed"},{"checks",sleepEvidenceChecks-first},
            {"mockSuspendCalls",apiCalls},{"monitorCalls",monitorCalls},
            {"sharedBudgetConsumed",g_sgAutomaticSleepBudget.requests()},{"timerWrites",timerWrites},
            {"retryDueTick",g_sgRetryDueTick},{"facts",facts},{"provenance",provenance}};
        lateScenarios.push_back(failure);
        std::cerr<<"LATE_WAKE_SCENARIO: "<<name<<'\n'<<"LATE_WAKE_FAILURE: "<<failure.dump()<<'\n';
        throw;
    }
    check(sleepEvidenceChecks>first,name+": selected late-wake assertions executed");
    lateScenarios.push_back({{"name",name},{"status","passed"},{"checks",sleepEvidenceChecks-first},{"mockSuspendCalls",apiCalls},{"monitorCalls",monitorCalls},{"sharedBudgetConsumed",g_sgAutomaticSleepBudget.requests()},{"timerWrites",timerWrites},{"legacyFactMonitorPreference",g_sgFactMonitorEnabled.load()},{"provenance",provenance}});
}
static void replayCase(const json& c){
    acLine=c.at("acAtWake").get<bool>()?1:0;
    check(!g_sgFactMonitorEnabled.load(),"retired fact-monitor preference is OFF; no high-frequency gating claim");
    sgArmNonUserWakeGuard("late-wake-source-original506");
    at(c.at("elapsedFromFormattedKernelTimesMs").get<ULONGLONG>());addCompletedFields(c);
    observe507(c.at("reason"),c.at("elapsedFromFormattedKernelTimesMs"));
    check(sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::UnexpectedWake,"actual nonmanual507 schedules original shared unexpected-wake transaction");
    check(timers.count(retryTimerId)&&g_sgRetryDueTick-fixtureTick==SG_NON_USER_WAKE_CLASSIFY_MS,"late wake keeps original two-second human-classification grace");
    check(!apiCalls&&!monitorCalls,"detection does not bypass original deferred dispatch");
    const auto due=g_sgRetryDueTick;advanceMs(1999);sgDispatchSameModeRetry();
    check(!apiCalls&&!monitorCalls&&g_sgRetryDueTick==due,"no power API before two-second grace");
    dispatch();requireSend();check(g_sgAutomaticSleepBudget.requests()==1,"single late wake consumes shared budget once");
    for(unsigned i=0;i<8;++i){s0WakeMessage(2,c.at("reason").get<int>());sgEvaluateExternalDeviceWake();}
    requireSend();check(g_sgAutomaticSleepBudget.requests()==1&&!timers.count(retryTimerId),"duplicates share accepted in-flight request without another timer or budget");
}
#ifndef YMCC_SLEEP_LATE_WAKE_MONITOR_MUTATION
static void replayWin5Delayed506(const json& input){
    const auto& real=input.at("realSleep");
    const auto eventTime=[](const json& c,const char* key){return epoch+c.at(key).get<ULONGLONG>()*10000;};
    const auto receive=[](const json& c,const char* key){at(c.at(key).get<ULONGLONG>());};
    const auto xml=[](const json& c){
        std::string fields;
        for(const auto& [name,value]:c.at("fields").items())fields+="<Data Name=\""+name+"\">"+value.dump()+"</Data>";
        return fields;
    };
    const auto factCount=[](const char* event){return std::count_if(facts.begin(),facts.end(),[&](const auto& fact){return fact.first==event;});};
    const auto original=eventTime(real,"entryEventMs");
    const auto firstExit=eventTime(real,"exitEventMs");
    g_sgRetrySleepTimeout=true;
    receive(real,"entryReceiptMs");
    sgSleepTimeoutRecordKernel(506,1,original,fixtureGeneration);
    // Model the producer's published origin and pre-classification state (106-109).
    g_sgLatestUserSleepEntryFileTime=original;
    g_sgLastPowerButtonSleepIntentFileTime=eventTime(real,"inferredOriginMs");
    receive(real,"refineMs");
    sgRefreshSleepTriggerOrigin();
    check(g_sgLastPowerButtonSleepIntentFileTime==original&&factCount("sleep-intent-origin-inherited")==1,
        "Win5 late original 506 must refine the existing cycle, not reset its age");
    receive(real,"observationMs");
    sgSleepTimeoutObserveSuspend();
    check(timers.count(timeoutTimerId)&&timers.at(timeoutTimerId)==fixtureTick+1,"Win5 late observation owns only a one-shot evidence tick");
    receive(real,"joinMs");
    const auto writes=timerWrites;
    sgSleepTimeoutArm(1,original);
    check(!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId)&&timerWrites==writes&&
        std::any_of(facts.begin(),facts.end(),[](const auto& fact){return fact.first=="sleep-timeout-stopped"&&
            fact.second.value("reason",std::string{})=="observed-original-dispatch-window-expired";}),
        "Win5 late 506 cannot reopen the original dispatch window");
    receive(real,"exitReceiptMs");
    const auto realFields=xml(real);
    const auto realEvidence=ymcc::sleep_residency::makeEvidence("<EventData>"+realFields+"</EventData>");
    check(!ymcc::sleep_residency::confirmedIdleDisplayWithoutSleep(realEvidence).totalUs,"Win5 confirmed S0 exit is not display-only");
    completed(realFields,firstExit,1,fixtureGeneration);
    g_sgLastKernel507EventFileTime=firstExit;
    manualWakeCallback(firstExit,fixtureFileTime);
    s0WakeMessageNative(1,static_cast<LPARAM>(firstExit));
    const auto recoveries=uiRecoveryCalls,fan=fanExitCalls;
    const auto manual=factCount("s0-user-wake-accepted");
    check(manual==1&&recoveries>0&&!g_sgLastPowerButtonSleepIntentFileTime,"Win5 S0 507 retains its original confirmed manual wake");
    for(const auto& display:input.at("displayOnly")){
        const auto entry=eventTime(display,"entryEventMs"),exit=eventTime(display,"exitEventMs");
        receive(display,"entryReceiptMs");
        sgSleepTimeoutRecordKernel(506,12,entry,fixtureGeneration);
        receive(display,"exitReceiptMs");
        const auto fields=xml(display);
        const auto evidence=ymcc::sleep_residency::makeEvidence("<EventData>"+fields+"</EventData>");
        const auto off=ymcc::sleep_residency::confirmedIdleDisplayWithoutSleep(evidence);
        const auto& raw=display.at("fields");
        const ymcc::sleeppower::KernelCycleIdentity identity{raw.at("BootId"),raw.at("ScenarioInstanceIdV2")};
        check(off.totalUs&&g_sgKernelCycles.recognizeIdleDisplayExit({exit,fixtureGeneration,1,off.totalUs,false,true,0,identity},true,original,0),
            "Win5 exact no-sleep fields pair with their own Reason12 entry");
        g_sgLastKernel507EventFileTime=exit;
        manualWakeCallback(exit,fixtureFileTime,true,true,true);
        s0WakeMessageNative(1,static_cast<LPARAM>(exit));
        // Synthetic out-of-order redelivery of the first cycle, after this newer 506.
        s0WakeMessageNative(1,static_cast<LPARAM>(firstExit));
        sgSleepTimeoutTick();
        check(factCount("s0-user-wake-accepted")==manual&&uiRecoveryCalls==recoveries&&fanExitCalls==fan&&
            timerWrites==writes&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&!apiCalls&&
            !g_sgAutomaticSleepBudget.requests(),"Win5 display exit or old 507 must not replay sleep recovery or spend retry budget");
    }
}
#endif

#ifndef YMCC_SLEEP_LATE_WAKE_MONITOR_MUTATION
static void replayWin5DelayedS0(const json& row,const json* predecessor=nullptr){
    const auto ms=[&](const char* key){return row.at(key).get<ULONGLONG>();};
    const auto original=epoch, exit=epoch+ms("exitEventMs")*10000;
    const auto inferred=epoch+ms("inferredOriginMs")*10000;
    const int reason=row.at("reason");
    const bool confirmed=row.at("confirmedUserWake");
    fixtureGeneration=g_sgTask.generation=g_sgPauseWorkCompletedGeneration=ms("generation");
    acLine=row.at("fields").at("PowerStateAc").get<bool>()?1:0;
    g_sgRetrySleepTimeout=true;
    g_sgResleepEnabled=row.at("retryOnNonUserWake");
    check(!g_sgResleepEnabled,"both archived wake messages explicitly disable non-user retry");
    g_sgLastPowerButtonSleepIntentFileTime=g_sgLatestUserSleepEntryFileTime=inferred;
    const auto observe=[&]{
        at(ms("observationMs"));
        sgSleepTimeoutObserveSuspend();
        check(timers.count(timeoutTimerId)&&timers.at(timeoutTimerId)==fixtureTick+
            (ms("observationMs")-ms("inferredOriginMs")>=240000?1:240000+ms("inferredOriginMs")-ms("observationMs")),
            "native observation retains its elapsed age, including the expired one-shot evidence tick");
    };
    if(ms("observationMs")<ms("entryReceiptMs"))observe();
    at(ms("entryReceiptMs"));
    sgSleepTimeoutRecordKernel(506,1,original,fixtureGeneration);
    if(ms("observationMs")>=ms("entryReceiptMs"))observe();
    at(ms("refineMs"));
    g_sgLatestUserSleepEntryFileTime=original;
    sgRefreshSleepTriggerOrigin();
    check(g_sgLastPowerButtonSleepIntentFileTime==original&&g_sgKernelCycles.latest().entry.at==original,
        "late 506 preserves original event time rather than receipt time");
    if(predecessor){
        const auto predecessorExit=predecessor->at("originalEntryFileTime100ns").get<ULONGLONG>()+
            predecessor->at("exitEventMs").get<ULONGLONG>()*10000;
        const auto successorEntry=ms("originalEntryFileTime100ns");
        check(predecessorExit<successorEntry&&predecessor->at("generation").get<ULONGLONG>()+1==fixtureGeneration,
            "archived predecessor has an original exit before the successor 506");
        const auto beforeWrites=timerWrites;
        s0WakeMessageNative(predecessor->at("reason").get<WPARAM>(),static_cast<LPARAM>(original-(successorEntry-predecessorExit)));
        check(!uiRecoveryCalls&&!fanExitCalls&&!apiCalls&&timerWrites==beforeWrites&&
            g_sgLastPowerButtonSleepIntentFileTime==original&&g_sgKernelCycles.latest().entry.at==original,
            "delayed predecessor window delivery must not retire or recover the successor sleep");
    }
    at(ms("joinMs"));
    // Replay the timeout action of joining the pending classification, not its owner.
    const auto writes=timerWrites;
    sgSleepTimeoutArm(1,original);
    check(!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId)&&timerWrites==writes&&
        std::any_of(facts.begin(),facts.end(),[](const auto& f){return f.first=="sleep-timeout-stopped"&&
            f.second.value("reason",std::string{})=="observed-original-dispatch-window-expired";}),
        "late 506 cannot reopen an expired dispatch window");
    at(ms("exitReceiptMs"));
    std::string fields;
    for(const auto& [name,value]:row.at("fields").items())fields+="<Data Name=\""+name+"\">"+value.dump()+"</Data>";
    sgSleepTimeoutRecordKernel(507,reason,exit,fixtureGeneration,false,true);
    const bool deliver=::productionCapture(true,"<Event><EventData>"+fields+"</EventData></Event>",exit,fixtureGeneration,reason);
    check(deliver&&::captured.size()==1&&::captured.front().second.at("windowsEntryOutcome")=="entered"&&
        sgSleepTimeoutSuccessAfter(original),"real terminal S0 evidence settles its original entry");
    ::captured.clear();
    g_sgLastKernel507EventFileTime=exit;
    if(reason==1)manualWakeCallback(exit,fixtureFileTime);
    at(ms("wakeMessageMs"));
    s0WakeMessageNative(static_cast<WPARAM>(reason),static_cast<LPARAM>(exit));
    const auto accepted=std::count_if(facts.begin(),facts.end(),[](const auto& f){return f.first=="s0-user-wake-accepted";});
    check(confirmed?(accepted==1&&g_sgOriginalPowerButtonWakeFileTime==exit&&fanExitCalls==1&&uiRecoveryCalls>0):
        (!accepted&&!g_sgOriginalPowerButtonWakeFileTime&&!g_sgLastPowerButtonWakeEventFileTime),
        "only the archived reason-1 exit is a confirmed button wake");
    check(!apiCalls&&!g_sgAutomaticSleepBudget.requests()&&!sgSleepRetryActive()&&!timers.count(retryTimerId),
        "neither archived exit arms or spends a retry");
}

static void replayWin5LongDisplay(const json& input){
    g_powerLifecycle=PowerLifecycle::Ready;
    g_sgLastPowerButtonSleepIntentFileTime=g_sgLatestUserSleepEntryFileTime=0;
    const auto generation=input.at("generation").get<ULONGLONG>();
    fixtureGeneration=g_sgTask.generation=g_sgPauseWorkCompletedGeneration=generation;
    const auto entry=epoch,exit=entry+input.at("exitFileTime100ns").get<ULONGLONG>()-
        input.at("entryFileTime100ns").get<ULONGLONG>();
    const auto entryReason=input.at("entryReason").get<int>(),exitReason=input.at("exitReason").get<int>();
    const auto& raw=input.at("fields");
    const ymcc::sleeppower::KernelCycleIdentity identity{raw.at("BootId"),raw.at("ScenarioInstanceIdV2")};
    at(input.at("entryReceiptOffsetMs").get<ULONGLONG>());
    sgSleepTimeoutRecordKernel(506,entryReason,entry,generation);
    check(g_sgKernelCycles.latest().entry.at==entry&&!g_sgKernelCycles.latestControlSuspendEntryAt()&&
        !g_sgKernelCycles.latestCancellationReadyVetoEntryAt(),"Win5 display off must not advance either control boundary");
    at(input.at("exitReceiptOffsetMs").get<ULONGLONG>());
    std::string fields;
    for(const auto& [name,value]:raw.items())fields+="<Data Name=\""+name+"\">"+value.dump()+"</Data>";
    const auto evidence=ymcc::sleep_residency::makeEvidence("<EventData>"+fields+"</EventData>");
    const auto off=ymcc::sleep_residency::confirmedIdleDisplayWithoutSleep(evidence);
    sgSleepTimeoutRecordKernel(507,exitReason,exit,generation,false,true,identity);
    const bool displayExit=off.totalUs&&g_sgKernelCycles.recognizeIdleDisplayExit(
        {exit,generation,exitReason,off.totalUs,false,true,0,identity},true,0,0);
    check(displayExit&&off.totalUs==raw.at("DurationInUs")&&sgKnownIdleDisplayExit(exit),
        "explicit no-sleep accounting must recognize even a long reason-1 display exit");
    ++fixtureGeneration;
    check(!sgKnownIdleDisplayExit(exit),"the same original timestamp cannot inherit a retired generation's display veto");
    --fixtureGeneration;
    check(sgKnownIdleDisplayExit(exit),"the retained display veto still belongs to its original generation");
    g_sgLastKernel507EventFileTime=exit;
    for(unsigned i=0;i!=2;++i){
        manualWakeCallback(exit,fixtureFileTime,true,true,displayExit);
        s0WakeMessageNative(static_cast<WPARAM>(exitReason),static_cast<LPARAM>(exit));
    }
    sgSleepTimeoutTick();
    check(g_sgLastPowerButtonWakeEventFileTime==exit,
        "reason-1 display exit retains only the conservative manual re-sleep veto");
    check(!g_sgOriginalPowerButtonWakeFileTime&&!uiRecoveryCalls&&!fanExitCalls&&
        !apiCalls&&!timerWrites&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),
        "Win5 long display exit and duplicate must not create an original wake or spend a sleep action");
}

static void replayWin5Continuing507(const json& input){
    if(input.contains("generation"))
        fixtureGeneration=g_sgTask.generation=g_sgPauseWorkCompletedGeneration=input.at("generation").get<ULONGLONG>();
    const auto eventTime=[](const json& row){return epoch+row.at("eventMs").get<ULONGLONG>()*10000;};
    const auto capture=[&](const json& row,bool continuing){
        at(row.at("receiptMs").get<ULONGLONG>());
        const auto when=eventTime(row);
        const int reason=row.at("reason");
        std::string fields;
        for(const auto& [name,value]:row.at("fields").items())fields+="<Data Name=\""+name+"\">"+value.dump()+"</Data>";
        sgSleepTimeoutRecordKernel(507,reason,when,fixtureGeneration,continuing,!continuing);
        const auto deliver=::productionCapture(true,"<Event><EventData>"+fields+"</EventData></Event>",when,fixtureGeneration,reason);
        check(::captured.size()==1&&::captured.front().second.at("windowsEntryOutcome")=="entered",
            "Win5 phase must preserve observed sleep accounting");
        ::captured.clear();
        return deliver;
    };
    const auto& entry=input.at("entry");
    const auto origin=eventTime(entry);
    g_sgRetrySleepTimeout=true;
    const bool late=input.contains("generation");
    if(late){at(117);sgSleepTimeoutArm(1,origin);}
    at(entry.at("receiptMs").get<ULONGLONG>());
    originalEntry(fixtureGeneration);
    if(!late)sgSleepTimeoutArm(1,origin);
    check(g_sgSleepTimeoutWindow.active(),"Win5 original intent must own a live timeout before the continuing phase");
    const auto& segment=input.at("continuing");
    const auto split=eventTime(segment);
    check(!capture(segment,true),"Win5 continuing 507 must not be forwarded as a final exit");
    check(sgSleepTimeoutSuccessAfter(origin)&&!g_sgKernelCycles.latestCompletedAfter(origin,split,
        segment.at("reason"),fixtureGeneration,SG_S0_ENTRY_FAILURE_WINDOW_MS),
        "Win5 continuing 507 proves entry without proving a completed wake");
    const auto& successor=input.at("successor");
    const auto successorAt=eventTime(successor);
    if(!late){
    using Cycle=ymcc::sleeppower::KernelCycleObservations;
    for(const bool successorFirst:{false,true})for(const int control:{0,1,2,3}){
        Cycle cycle;
        cycle.record(506,{origin,fixtureGeneration,1});
        const auto recordSuccessor=[&]{cycle.record(506,{split,fixtureGeneration+(control==2?1ULL:0ULL),
            control==1?12:successor.at("reason").get<int>()});};
        if(successorFirst)recordSuccessor();
        cycle.observeSleepExit({split,fixtureGeneration,segment.at("reason"),465424,control!=3,false,56233});
        if(!successorFirst)recordSuccessor();
        check(cycle.entered(origin,fixtureGeneration,SG_S0_ENTRY_FAILURE_WINDOW_MS)==(control==0)&&
            !cycle.entered(split,fixtureGeneration,SG_S0_ENTRY_FAILURE_WINDOW_MS),
            "Win5 equality applies only to the same-generation continuing segment, in either arrival order");
    }
    }
    at(successor.at("receiptMs").get<ULONGLONG>());
    sgSleepTimeoutRecordKernel(506,successor.at("reason"),eventTime(successor),fixtureGeneration);
    check(g_sgKernelCycles.latest().entry.at==successorAt&&g_sgKernelCycles.latest().exit.continuing&&
        sgSleepTimeoutSuccessAfter(origin)&&!sgSleepTimeoutSuccessAfter(successorAt),
        "Win5 successor cannot steal or inherit the predecessor evidence");
    at(input.at("timeoutSettlement").at("receiptMs").get<ULONGLONG>());
    sgSleepTimeoutTick();
    check(!uiRecoveryCalls&&!fanExitCalls&&!g_sgLastPowerButtonWakeEventFileTime&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&
        !apiCalls&&!g_sgAutomaticSleepBudget.requests(),"Win5 continuing phase must not run a kernel wake consumer or spend retry budget");
    const auto& terminal=input.at("terminal");
    const auto wakeTime=eventTime(terminal);
    check(capture(terminal,false),"Win5 terminal 507 must reach the ordinary wake route");
    g_sgLastKernel507EventFileTime=wakeTime;
    manualWakeCallback(wakeTime,fixtureFileTime);
    s0WakeMessageNative(1,static_cast<LPARAM>(wakeTime));
    check(std::count_if(facts.begin(),facts.end(),[](const auto& f){return f.first=="s0-user-wake-accepted";})==1&&
        uiRecoveryCalls>0&&fanExitCalls==1&&!apiCalls&&!g_sgAutomaticSleepBudget.requests(),
        "Win5 terminal manual 507 alone reaches the wake ports without a retry");
}
#endif
static unsigned lateWakeNativeTests(const json& payload){
    const auto initial=sleepEvidenceChecks;lateScenarios=json::array();
    check(payload.at("schemaVersion")==1&&payload.at("realPowerApiCallsAllowed")==false,"late-wake payload denies real power calls");
#ifdef YMCC_SLEEP_LATE_WAKE_MONITOR_MUTATION
    const auto& c=*findLateCase(payload,"rog-stable-ac-20min-control");
    lateScenario(c.at("id").get<std::string>(),[&]{replayCase(c);},c);
#else
    std::ifstream win5Input("win5_delayed_506_display_507.json");json win5;win5Input>>win5;
    lateScenario("win5-delayed-real-506-then-two-display-only-507",[&]{replayWin5Delayed506(win5);},win5);
    std::ifstream continuingInput("win5_continuing_507.json");json win5Continuing;continuingInput>>win5Continuing;
    lateScenario("win5-continuing-507-and-same-time-successor-506",[&]{replayWin5Continuing507(win5Continuing);},win5Continuing);
    std::ifstream lateContinuingInput("win5_delayed_continuing_20261209.json");json win5LateContinuing;lateContinuingInput>>win5LateContinuing;
    lateScenario("win5-997s-delayed-continuing-507-before-terminal-manual-wake",[&]{replayWin5Continuing507(win5LateContinuing);},win5LateContinuing);
    std::ifstream delayedS0Input("win5_delayed_s0_20261209.json");json delayedS0;delayedS0Input>>delayedS0;
    const auto& cycles=delayedS0.at("cycles");
    check(cycles.size()==2,"December 9 Win5 replay contains exactly the two reviewed S0 episodes");
    for(const auto& row:cycles)lateScenario(row.at("id").get<std::string>(),[&]{replayWin5DelayedS0(row);},
        {{"archiveSha256",delayedS0.at("archiveSha256")},{"memberSha256",delayedS0.at("memberSha256")},{"cycle",row}});
    lateScenario("win5-delayed-predecessor-507-cannot-consume-successor-506",[&]{replayWin5DelayedS0(cycles.at(1),&cycles.at(0));},
        {{"archiveSha256",delayedS0.at("archiveSha256")},{"memberSha256",delayedS0.at("memberSha256")},
            {"order","controlled late window delivery, not observed in archive"},{"cycles",cycles}});
    std::ifstream longDisplayInput("win5_long_display_20261209.json");json longDisplay;longDisplayInput>>longDisplay;
    lateScenario("win5-long-screen-off-reason1-is-not-original-wake",[&]{replayWin5LongDisplay(longDisplay);},longDisplay);
    std::ifstream audioDisplayInput("win5_audio_display_20261211.json");
    json audioDisplay;
    audioDisplayInput >> audioDisplay;
    check(audioDisplay.is_array() && audioDisplay.size() == 2, "both Win5 audio display sessions are available for replay");
    for (const auto& session : audioDisplay) {
        lateScenario(session.at("id").get<std::string>(), [&] { replayWin5LongDisplay(session); }, session);
    }
    lateScenario("reason28-requires-open-actual-suspend-at-original-time",[]{
        using namespace ymcc::sleeppower;
        constexpr ULONGLONG at=134414867754432831ULL,age=30000ULL*10000ULL;
        Dispatch dispatch;
        const auto ingest=[&](ULONG type,ULONGLONG fileTime){
            return dispatch.callback(type,1,[](const auto&){return true;},fileTime);
        };
        const auto admission=[&](ULONGLONG entry){
            return kernelEntryAdmission(28,dispatch.corroboratesKernelEntry(entry,age));
        };
        check(ingest(PBT_APMQUERYSUSPEND,at-1)&&dispatch.pendingSuspend()&&
            admission(at)==KernelEntryAdmission::DisplayOnly,"query cannot promote display entry");
        check(ingest(PBT_APMSUSPEND,0)&&admission(at)==KernelEntryAdmission::DisplayOnly,
            "untimed suspend cannot promote display entry");
        check(ingest(PBT_APMSUSPEND,at+1)&&admission(at)==KernelEntryAdmission::DisplayOnly,
            "late previous entry cannot borrow a newer native suspend");
        check(admission(at+1)==KernelEntryAdmission::DisplayOnly,"unclaimed suspend cannot promote reason 28");
        const auto awaiting=dispatch.pendingReplay();
        const auto active=dispatch.forwarded(awaiting.sequence,awaiting.type,8);
        check(active && admission(at+1)==KernelEntryAdmission::DisplayOnly,
            "claimed suspend awaiting UI disposition cannot promote reason 28");
        dispatch.complete(active,9);
        check(admission(at+1)==KernelEntryAdmission::ControlSuspend&&
            admission(at+1+age)==KernelEntryAdmission::ControlSuspend&&
            admission(at+2+age)==KernelEntryAdmission::DisplayOnly,"actual suspend matches only its bounded forward window");
        check(ingest(PBT_APMRESUMEAUTOMATIC,at+2)&&admission(at+1)==KernelEntryAdmission::DisplayOnly,
            "resume closes corroboration before UI delivery");
        check(ingest(PBT_APMQUERYSUSPEND,at+3)&&admission(at+4)==KernelEntryAdmission::DisplayOnly,
            "new query cannot reactivate previous actual suspend");
        check(ingest(PBT_APMSUSPEND,at+5),"fresh actual suspend arrives");
        const auto ignored=dispatch.pendingReplay();
        dispatch.complete(dispatch.forwarded(ignored.sequence,ignored.type,10),11,Dispatch::SuspendDisposition::Ignored);
        check(admission(at+6)==KernelEntryAdmission::DisplayOnly,"ignored suspend cannot promote late reason 28 entry");
        check(ingest(PBT_APMSUSPEND,at+7),"next actual suspend arrives");
        const auto fresh=dispatch.pendingReplay();
        dispatch.complete(dispatch.forwarded(fresh.sequence,fresh.type,12),13);
        check(admission(at+8)==KernelEntryAdmission::ControlSuspend,"new accepted suspend may corroborate reason 28");
    });
    lateScenario("win5-ac-reason28-successor-current-admission-replay",[]{
        using namespace ymcc::sleeppower;
        // Win5 025305 archive, sleep-facts 57 (exact split/origin), 66
        // (exact successor) and 64 (exact final exit). Both 506 IDs are absent.
        static constexpr ULONGLONG origin=134414833961106892ULL,split=134414867754430513ULL,
            next=134414867754432831ULL,finalExit=134414867828024797ULL,gen=9188,serial=31;
        // Reconstruct the fields retained by sleep-facts:63, not the missing raw 506 XML.
        const auto accounting=ymcc::sleep_residency::makeEvidence(R"(<EventData>
            <Data Name="DurationInUs">7359904</Data><Data Name="ScreenOffDurationInUs">7359495</Data>
            <Data Name="SleepEntered">false</Data><Data Name="SleepDurationInUs">0</Data>
            <Data Name="IsCsSessionInProgressOnExit">false</Data>
            <Data Name="HwDripsResidencyInUs">0</Data><Data Name="DripsResidencyInUs">0</Data>
            <Data Name="BootId">1</Data><Data Name="ScenarioInstanceIdV2">3</Data>
            <Data Name="ScenarioInstanceId">5</Data>
            </EventData>)");
        const auto off=ymcc::sleep_residency::confirmedIdleDisplayWithoutSleep(accounting);
        check(off.totalUs==7359904&&off.screenOffUs==7359495,"archived accounting passes the final no-sleep parser");
        const KernelCycleSample finalDisplay{finalExit,gen,1,off.totalUs,false,true,0,{1,3,5}};
        check(!s0WakeAccountingAllowsPublication(finalExit,off.totalUs,0),
            "final no-sleep 507 cannot seed the public wake before its 506 arrives");
        check(!s0WakeAccountingAllowsPublication(finalExit,off.totalUs,origin)&&
            !s0WakeAccountingAllowsPublication(finalExit,off.totalUs,finalExit)&&
            !s0WakeAccountingAllowsPublication(finalExit,off.totalUs,finalExit+1),
            "predecessor and successor suspend timestamps do not qualify the exit");
        check(s0WakeAccountingAllowsPublication(finalExit,off.totalUs,next)&&
            s0WakeAccountingAllowsPublication(finalExit,0,0),
            "actual suspend inside the accounted interval and ordinary wake each preserve publication");
        for(const auto type:{PBT_APMQUERYSUSPEND,PBT_APMSUSPEND}){
            lateReset();
            const auto generation=currentPowerGeneration();
            check(!s0WakePublicationNative(generation,finalExit,off.totalUs)&&
                s0WakePublicationNative(generation,finalExit,0),
                "callback keeps ordinary publication but withholds explicit no-sleep 507 without a suspend");
            const auto receipt=fixturePowerDispatch->window(type,fixtureTick,next);
            fixturePowerDispatch->complete(receipt,fixtureTick);
            check(!s0WakePublicationNative(generation+1,finalExit,off.totalUs)&&
                !s0WakePublicationNative(generation,finalExit,off.totalUs,20)&&
                g_sgOriginalPowerButtonWakeFileTime==0,
                "retired generation and hibernate handoff cannot promote a button watermark");
            check(s0WakePublicationNative(generation,finalExit,off.totalUs)==(type==PBT_APMSUSPEND)&&
                g_sgOriginalPowerButtonWakeFileTime==(type==PBT_APMSUSPEND?finalExit:0),
                "actual current suspend corroborates the 507 while Query, retired generation and handoff grant no wake fact");
        }
        for(const auto disposition:{Dispatch::SuspendDisposition::Ignored,Dispatch::SuspendDisposition::Accepted}){
            lateReset();
            const auto generation=currentPowerGeneration();
            const auto receipt=fixturePowerDispatch->window(PBT_APMSUSPEND,fixtureTick,next);
            check(!s0WakePublicationNative(generation,finalExit,off.totalUs)&&
                !g_sgOriginalPowerButtonWakeFileTime,
                "507 before UI completion cannot publish a manual wake using the pending suspend");
            fixturePowerDispatch->complete(receipt,fixtureTick,disposition);
            const bool accepted=disposition==Dispatch::SuspendDisposition::Accepted;
            check(s0WakePublicationNative(generation,finalExit,off.totalUs)==accepted&&
                g_sgOriginalPowerButtonWakeFileTime==(accepted?finalExit:0),
                "507 after UI completion corroborates only an accepted suspend in the original interval");
        }
        for(const int order:{0,1,2}){
            KernelCycleObservations cycle;
            CancellationReady ready;
            check(ready.bind(gen,origin-1,serial),"bind an existing cancellation Ready for the ingress control");
            const auto entry=[&](ULONGLONG when,int reason,bool nativeSuspendBoundary=false){
                const auto admission=cycle.record(506,{when,gen,reason},nativeSuspendBoundary);
                if(vetoesCancellationReady(admission))ready.observeRevokingKernelEntry(when);
                return admission;
            };
            const auto predecessorExit=[&]{cycle.record(507,{split,gen,28,0,true,false,0,{1,1,3}});};
            check(entry(origin,12)==KernelEntryAdmission::DisplayOnly,"bare idle admission");
            check(!cycle.latestControlSuspendEntryAt()&&!cycle.latestCancellationReadyVetoEntryAt()&&
                ready.allowsCurrent(gen,serial),"bare display-off keeps both control paths admitted");
            if(order==0)predecessorExit();
            check(entry(next,28)==KernelEntryAdmission::DisplayOnly&&ready.allowsCurrent(gen,serial),
                "unproven reason-28 successor stays display-only");
            if(order==1)predecessorExit();
            check(cycle.recognizeIdleDisplayExit(finalDisplay,true,0,0)&&
                cycle.recheckIdleDisplayExit(finalExit,gen,1,true,0,0)&&cycle.knownIdleDisplayExit(finalExit,gen),
                "final no-sleep accounting recognizes the exact display-only successor");
            check(!cycle.recheckIdleDisplayExit(finalExit,gen,1,true,next,0)&&
                !cycle.recheckIdleDisplayExit(finalExit,gen,1,false,0,0)&&
                !cycle.recheckIdleDisplayExit(finalExit,gen,20,true,0,0),
                "retained display proof cannot override a new Native boundary, uncertain ingress or an S4 handoff");
            check(entry(next,28,true)==KernelEntryAdmission::ControlSuspend&&
                cycle.controlSuspendEntryCurrent(gen,next)&&cycle.latestCancellationReadyVetoEntryAt()==next&&
                !ready.allowsCurrent(gen,serial),"a matched Native suspend boundary promotes reason-28 to both deny paths");
            cycle.record(507,{finalExit,gen,1,0,false,true,0,{1,3,5}});
            check(!cycle.recognizeIdleDisplayExit(finalDisplay,true,0,0)&&
                !cycle.recheckIdleDisplayExit(finalExit,gen,1,true,0,0)&&!cycle.knownIdleDisplayExit(finalExit,gen),
                "final no-sleep accounting cannot override the later exact Native-backed admission");
            entry(next,28);
            check(cycle.latestControlSuspendEntryAt()==next&&!ready.allowsCurrent(gen,serial),
                "duplicate ingress and final 507 cannot retroactively restore a revoked Ready");
            entry(finalExit+1,1);
            check(cycle.controlSuspendEntryCurrent(gen,finalExit+1)&&!cycle.controlSuspendEntryCurrent(gen,next)&&
                !ready.allowsCurrent(gen,serial+1),"fresh explicit sleep supersedes the segment and remains denied");
            check(entry(finalExit+2,-1)==KernelEntryAdmission::CancellationVetoOnly&&
                cycle.latestControlSuspendEntryAt()==finalExit+1&&cycle.latestCancellationReadyVetoEntryAt()==finalExit+2,
                "unknown reason vetoes Ready without admitting a Fan suspend");
            check(!vetoesCancellationReady(cycle.record(506,{0,gen,28}))&&
                !vetoesCancellationReady(cycle.record(507,{finalExit+3,gen,28})),"invalid original and 507 grant no entry decision");
        }
        for(const bool historical:{false,true}){
            KernelCycleObservations cycle;
            cycle.record(506,{origin,gen,12});
            cycle.record(507,{finalExit,gen,1,0,false,true,0,{1,3,5}});
            check(!cycle.recognizeIdleDisplayExit(finalDisplay,true,0,0),"out-of-order 507 cannot borrow the long predecessor");
            if(historical)cycle.record(506,{finalExit+1,gen,1,0,false,false,0,{1,4}});
            cycle.record(506,{next,gen,28,0,false,false,0,{1,3}});
            check(cycle.recheckIdleDisplayExit(finalExit,gen,1,true,0,0)&&
                !cycle.recheckIdleDisplayExit(finalExit,gen,5,true,0,0),
                "late predecessor pairs only with this original exit, even after a successor");
            cycle.record(506,{next,gen,1,0,false,false,0,{1,3}});
            check(!cycle.recheckIdleDisplayExit(finalExit,gen,1,true,0,0)&&!cycle.knownIdleDisplayExit(finalExit,gen),
                "same FILETIME with a conflicting entry reason invalidates retained display proof");
        }
    });
    lateScenario("continued-user-age-rejects-conflicting-original-records",[]{
        using namespace ymcc::sleeppower;
        constexpr std::uint64_t gen=9188,origin=1000000000,split=origin+600000000,
            tail=split+2318,finalExit=tail+900000000;
        const KernelCycleSample records[]{
            {origin,gen-1,1,0,false,false,0,{1,21}},
            {split,gen-1,55,0,true,false,0,{1,21,22}},
            {tail,gen-1,55,0,false,false,0,{1,22}},
            {finalExit,gen,5,0,false,true,0,{1,22}}};
        for(unsigned index=0;index<4;++index){
            KernelCycleObservations cycle;
            const auto ageOrigin=[&]{return cycle.continuedUserEntry(gen,tail+10000,tail,finalExit,5,2500).at;};
            const int ids[]{506,507,506,507};
            for(const unsigned i:{3U,2U,0U,1U})cycle.record(ids[i],records[i]);
            auto parsed=records[1];parsed.sessionUs=(split-origin)/10;
            cycle.observeSleepExit(parsed);
            check(ageOrigin()==origin,"out-of-order exact originals still prove the user continuation");
            cycle.record(ids[index],records[index]);
            check(ageOrigin()==origin,"exact replay is not contradictory");
            auto conflict=records[index];conflict.identity.scenarioV2=99;
            cycle.record(ids[index],conflict);
            check(!ageOrigin(),"a late conflicting original must invalidate the age proof");
        }
    });
    lateScenario("accepted-s0-wake-cannot-arm-steam-after-successor",[]{
        for(const auto change:{0,1,2,3}){
            lateReset();at(120001);
            const auto originGeneration=fixtureGeneration,exit=fixtureFileTime-10000;
            g_sgLastKernel507EventFileTime=exit;
            manualWakeCallback(exit,exit);
            bool crossed=false;
            duringModernWake=[&]{
                crossed=true;
                if(change==1)sgSleepTimeoutRecordKernel(506,1,fixtureFileTime,fixtureGeneration);
                if(change==2)sgSleepTimeoutRecordKernel(506,12,fixtureFileTime,fixtureGeneration);
                if(change==3)++fixtureGeneration;
            };
            s0WakeMessageNative(1,static_cast<LPARAM>(exit));
            duringModernWake=nullptr;
            const bool retired=change==1||change==3;
            check(crossed,"manual 507 entered the actual shared window route before the injected boundary");
            check(steamArmGeneration==(retired?0:originGeneration),
                "only the still-current original wake may arm Steam after the downstream operation");
            check(!apiCalls&&!g_sgAutomaticSleepBudget.requests(),"manual wake does not dispatch a sleep retry");
        }
    });
    for(const auto& c:payload.at("cases"))lateScenario(c.at("id").get<std::string>(),[&]{replayCase(c);},c);
    lateScenario("unexpected wake retry honors a manual wake during final sender checks",[]{
        sgArmNonUserWakeGuard("late-wake-source-original506");
        observe507(5,1200000);
        check(sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::UnexpectedWake&&g_sgRetryDueTick,
            "fixture must reach the original unexpected-wake retry");
        unsigned reads=0;
        const std::function<void()> arrange=[&]{
            if(++reads==6)afterFileTimeRead=[]{wake();};
            else afterPowerRead=arrange;
        };
        afterLog=[&](const char* event){if(std::string(event)=="sleep-request-dispatch")afterPowerRead=arrange;};
        dispatch();
        check(reads==6&&!afterFileTimeRead&&g_sgLastPowerButtonWakeEventFileTime==fixtureFileTime,
            "manual wake must arrive during the final sender clock reads");
        check(!apiCalls&&!sgSleepRetryActive(),"late manual wake must cancel without issuing or rescheduling a Windows call");
    });
    // Offsets in 100 ns from the original reason-5 exit, not callback time.
    struct PostS4Case { const char* id; ULONGLONG resume,entry,button,durationUs; };
    for(const auto& sample:std::array<PostS4Case,2>{{
        {"Win5-9320-28508-28540",191123929,377311624,378442885,113985},
        {"Win5-9644-30056-30082",83385734,3015724603ULL,3018832801ULL,311248}
    }})lateScenario(sample.id,[&]{
        check(sample.resume<sample.entry&&sample.entry<sample.button,"Win5 107 precedes short 506/507 pair");
        const auto external=epoch+1200000ULL*10000;
        const auto entry=external+sample.entry,button=external+sample.button;
        at(1200000+(sample.button+9999)/10000);
        g_sgOriginalHibernateIngress={currentPowerGeneration(),external+sample.resume};
        sgSleepTimeoutRecordKernel(506,20,entry,fixtureGeneration);
        g_sgLatestSleepEntryFileTime=g_sgLastKernel506EventFileTime=entry;
        g_sgLastKernel506Reason=20;
        sgSleepTimeoutRecordKernel(507,1,button,fixtureGeneration,false,true);
        g_sgLastKernel507EventFileTime=button;
        manualWakeCallback(button,fixtureFileTime,true,true,false,sample.durationUs);
        s0WakeMessageNative(1,static_cast<LPARAM>(button));
        check(g_sgLastPowerButtonWakeEventFileTime==button,"post-S4 manual exit remains authoritative");
        s0WakeMessageNative(5,static_cast<LPARAM>(external));
        advanceMs(3000);dispatch();
        check(!apiCalls&&!sgSleepRetryActive()&&!timers.count(retryTimerId)&&!g_sgAutomaticSleepBudget.requests(),
            "stale device exit after manual post-S4 wake cannot resleep");
    });
    lateScenario("S4-ingress-same-generation-vetoes-stale-507",[]{
        at(1200000);g_sgOriginalHibernateIngress={currentPowerGeneration(),fixtureFileTime+10000};
        observe507(5,1200000,3000);dispatch();
        check(!g_sgNonUserWakeObserved&&!sgSleepRetryActive()&&!timerWrites&&!apiCalls&&!uiRecoveryCalls,
              "same-generation later S4 ingress vetoes queued 507 before recovery or retry");
    });
    lateScenario("S4-ingress-other-generation-does-not-veto-507",[]{
        at(1200000);g_sgOriginalHibernateIngress={currentPowerGeneration()-1,fixtureFileTime+10000};
        observe507(5,1200000,3000);dispatch();requireSend();
    });
    lateScenario("S4-ingress-older-time-does-not-veto-new-507",[]{
        at(1200000);g_sgOriginalHibernateIngress={currentPowerGeneration(),fixtureFileTime-10000};
        observe507(5,1200000,3000);dispatch();requireSend();
    });
    lateScenario("late507-reason7-wrapper-at20min",[]{observe507(7,1200000);dispatch();requireSend();});
    lateScenario("late507-reason28-no-reason-whitelist",[]{observe507(28,1200000);dispatch();requireSend();});
    lateScenario("zero-DRIPS-nonmanual507-still-detected",[]{at(1200000);completed("<Data Name=\"DurationInUs\">1200000000</Data><Data Name=\"DripsResidencyInUs\">0</Data><Data Name=\"HwDripsResidencyInUs\">0</Data><Data Name=\"SleepEntered\">true</Data>",fixtureFileTime);observe507(5,1200000);dispatch();requireSend();});
    lateScenario("missing-DRIPS-no-supply-or-device-change-required",[]{observe507(55,1200000);dispatch();requireSend();});
    lateScenario("ACDC-changes-alone-no-wake-no-sender",[]{at(1200000);const auto reads=powerReads;for(unsigned i=0;i<12;++i){acLine=static_cast<BYTE>(i%2);sgNoteExternalDeviceAcDcChange();}check(!g_sgNonUserWakeObserved&&!sgSleepRetryActive()&&!timerWrites&&!apiCalls&&!monitorCalls&&powerReads==reads,"supply changes remain diagnostic-only and never authorize power");});
    lateScenario("device-noise-while-suspended-is-not-wake",[]{at(1200000);sgNoteExternalDeviceNodeChange();check(!sgSleepRetryActive()&&!timerWrites&&!apiCalls&&!g_sgNonUserWakeObserved,"device enumeration alone in suspended phase never proves wake");});
    lateScenario("no-original-sleep-intent-refuses",[]{g_sgLastPowerButtonSleepIntentFileTime=g_sgLatestUserSleepEntryFileTime=0;observe507(5,1200000);check(!sgSleepRetryActive()&&!apiCalls&&!timerWrites,"no prior admitted intent cannot request sleep");});
    lateScenario("retired-original-intent-refuses",[]{sgClearUnexpectedWake("user-retired",true);observe507(5,1200000);check(!sgSleepRetryActive()&&!apiCalls&&!timerWrites,"retired original cannot be reactivated by late507");});
    lateScenario("nonuser-option-OFF-refuses",[]{g_sgResleepEnabled=false;observe507(5,1200000);check(!sgSleepRetryActive()&&!apiCalls&&!timerWrites,"feature OFF stops all late wake actions");});
    lateScenario("global-guard-OFF-refuses",[]{g_guardEnabled=false;observe507(5,1200000);check(!sgSleepRetryActive()&&!apiCalls&&!timerWrites,"guard OFF refuses late wake");});
    lateScenario("non-AoAc-S3-does-not-invent507-classification",[]{modern=false;observe507(5,1200000);check(!sgSleepRetryActive()&&!apiCalls&&!timerWrites,"S3 platform outside original S0 reason classification");});
    lateScenario("S4-task-refuses-nonmanual507-retry",[]{g_sgTask.mode=SgSleepMode::S4;observe507(5,1200000);check(!sgSleepRetryActive()&&!apiCalls&&!timerWrites,"S4 user action cannot become unexpected S3 repair");});
    lateScenario("automatic-classic-pending-refuses-lateS0",[]{g_sgAutomaticSleepTarget=ymcc::sleeprequest::Mode::Sleep;observe507(5,1200000);check(!sgSleepRetryActive()&&!apiCalls&&!timerWrites,"original classic request retains ownership against stale S0messages");});
    lateScenario("late-delivery-does-not-inflate-short-sleep",[]{observe507(5,119999,1800000);check(!sgSleepRetryActive()&&!apiCalls&&!timerWrites,"original507 duration below120seconds does not become20minute sleep on delivery");});
    lateScenario("120seconds-inclusive-threshold-control",[]{observe507(5,120000);dispatch();requireSend();});
    lateScenario("queued-short507-cannot-borrow-a-later-exit",[]{
        for(const bool duringLog:{false,true}) {
            lateReset();at(120000);
            const auto early=fixtureFileTime-10000;
            g_sgLastKernel507EventFileTime=duringLog?early:fixtureFileTime;
            if(duringLog)afterLog=[](const char* event){
                if(std::string_view(event)=="s0-wake-message")g_sgLastKernel507EventFileTime=fixtureFileTime;
            };
            s0WakeMessageNative(5,static_cast<LPARAM>(early));
            check(!g_sgNonUserWakeObserved&&!sgSleepRetryActive()&&!timerWrites&&!apiCalls&&
                g_sgAutomaticSleepBudget.requests()==0&&g_sgLastPowerButtonSleepIntentFileTime==epoch,
                "queued short 507 cannot borrow a later exit or retire its button intent");
            afterLog=nullptr;
            s0WakeMessageNative(5,static_cast<LPARAM>(fixtureFileTime));
            dispatch();requireSend();
        }
    });
    lateScenario("nonmanual507-without-original-time-cannot-authorize-retry",[]{
        for (const auto invalidTime : {0ULL, 1ULL}) {
            lateReset();at(1200000);
            g_sgLastKernel507EventFileTime=fixtureFileTime; // Another callback's cached timestamp is not this receipt.
            s0WakeMessageNative(5,invalidTime ? static_cast<LPARAM>(fixtureFileTime+1) : 0);
            dispatch();
            check(!g_sgNonUserWakeObserved&&!sgSleepRetryActive()&&!timerWrites&&!apiCalls&&
                g_sgAutomaticSleepBudget.requests()==0,"invalid current 507 timestamp never schedules or spends a retry");
        }
    });
    lateScenario("manual507-explicit-no-sleep-awaits-corroboration",[]{
        observe507(5,1200000);
        advanceMs(2000);
        const auto exit=fixtureFileTime;
        manualWakeCallback(exit,exit,true,true,false,7359904);
        check(g_sgLastPowerButtonWakeEventFileTime==exit&&g_sgOriginalPowerButtonWakeFileTime==0,
            "explicit no-sleep 507 without corroboration can veto retries but cannot publish an original button wake");
        sgDispatchSameModeRetry();
        check(!apiCalls&&!monitorCalls&&!sgSleepRetryActive(),"the immediate veto survives withheld original wake publication");
    });
    lateScenario("manual507-callback-before-UI-at-due-vetoes",[]{observe507(5,1200000);advanceMs(2000);manualCallback();sgDispatchSameModeRetry();check(!apiCalls&&!monitorCalls&&!sgSleepRetryActive(),"callback manual veto wins before queued UI wake branch");});
    lateScenario("manual507-within2second-grace-vetoes",[]{observe507(5,1200000);advanceMs(1999);manualCallback();s0WakeMessage(1,1);dispatch();check(!apiCalls&&!monitorCalls&&!sgSleepRetryActive(),"manual branch wins within original grace and cancels transaction");});
    lateScenario("manual507-after-shared-route-log-vetoes",[]{observe507(5,1200000);afterLog=[](const char* event){if(std::string(event)=="sleep-request-route")manualCallback();};dispatch();check(!apiCalls&&!monitorCalls,"callback before shared route preparation cannot be ignored");});
    lateScenario("manual507-after-shared-dispatch-log-vetoes",[]{observe507(5,1200000);afterLog=[](const char* event){if(std::string(event)=="sleep-request-dispatch")manualCallback();};dispatch();check(!apiCalls&&!monitorCalls,"final sender repeats human cancellation after ordinary log");});
    lateScenario("late-short507-after-dispatch-log-vetoes-observed-retry",[]{
        at(120000);
        check(!sgObserveNonUserWake("pbt-resume-automatic")&&!g_sgRetryDueTick,
            "bare broadcast cannot start a retry");
        observe507(5,120000);
        check(g_sgRetryDueTick,"original 507 starts the retry at the inclusive threshold");
        bool published=false;
        afterLog=[&](const char* event){
            if(std::string_view(event)=="sleep-request-dispatch"){
                g_sgLastKernel507EventFileTime=epoch+119999ULL*10000;
                published=true;
            }
        };
        dispatch();
        check(published&&!apiCalls&&!monitorCalls&&!sgSleepRetryActive()&&!timers.count(retryTimerId),
            "original short exit after the dispatch log must veto before the API without rearming");
    });
    lateScenario("unknown507-after-dispatch-log-vetoes-observed-retry",[]{
        for(const int offset:{1,0,-1}){
            lateReset();
            at(120000);
            const auto known=fixtureFileTime;
            sgSleepTimeoutRecordKernel(507,5,known,currentPowerGeneration());
            observe507(5,120000);
            check(g_sgRetryDueTick,"known exit must first schedule a retry");
            bool published=false;
            afterLog=[&](const char* event){
                if(std::string_view(event)=="sleep-request-dispatch"){
                    const auto unknown=offset<0?known-1:known+offset;
                    sgSleepTimeoutRecordKernel(507,-1,unknown,currentPowerGeneration());
                    published=true;
                }
            };
            dispatch();
            check(published,"unknown exit was not published at the sender boundary");
            if(offset>=0)check(!apiCalls&&!sgSleepRetryActive(),"unknown newer or tied exit must veto the old retry");
            else requireSend();
        }
    });
    lateScenario("manual507-during-privilege-preparation-vetoes",[]{observe507(5,1200000);afterPrivilege=[]{manualCallback();};dispatch();check(!apiCalls&&!monitorCalls,"privilege boundary cannot overtake callback manual veto");});
    lateScenario("manual507-during-detection-log-vetoes",[]{afterLog=[](const char* event){if(std::string(event)=="external-device-wake-evaluated")manualCallback();};observe507(5,1200000);dispatch();check(!sgSleepRetryActive()&&!apiCalls&&!monitorCalls,"actual dispatcher rejects callback human wake even if Evaluate had already cached eligible age before logging");});
    lateScenario("button-display-exit-window-outruns-its-506",[]{
        using namespace ymcc::sleep_residency;
        const std::string fields=R"(<EventData>
            <Data Name="DurationInUs">5000000</Data><Data Name="ScreenOffDurationInUs">4980000</Data>
            <Data Name="SleepEntered">false</Data><Data Name="SleepDurationInUs">0</Data>
            <Data Name="IsCsSessionInProgressOnExit">false</Data>)";
        const auto absentCounters=makeEvidence(fields+"</EventData>");
        const auto noSleepUs=confirmedIdleDisplayWithoutSleep(absentCounters).totalUs;
        check(noSleepUs==5000000 && !absentCounters["values"].contains("DripsResidencyInUs") &&
            !absentCounters["values"].contains("HwDripsResidencyInUs"),
            "explicit final no-sleep accounting survives omitted DRIPS counters without fabricating zeros");
        for(const std::string_view field : {
            R"(<Data Name="DripsResidencyInUs">1</Data>)",
            R"(<Data Name="HwDripsResidencyInUs">bad</Data>)",
            R"(<Data Name="HwDripsResidencyInUs">0</Data><Data Name="HwDripsResidencyInUs">0</Data>)",
            R"(<Data Name="SleepHwDripsResidencyInUs">1</Data>)",
            R"(<Data Name="IsCsSessionInProgressOnExit">true</Data>)",
            R"(<Data Name="SleepEntered">true</Data>)",
            R"(<Data Name="SleepDurationInUs">50</Data>)"}) {
            const auto conflicting=makeEvidence(fields+std::string(field)+"</EventData>");
            check(!longScreenOffWithoutSleep(conflicting, 1).totalUs,
                "conflicting final accounting cannot produce a long screen-off diagnosis");
            check(!confirmedIdleDisplayWithoutSleep(conflicting).totalUs,
                "invalid or conflicting 507 data cannot be used to classify a display-only exit");
        }
        const auto missingStage=makeEvidence(R"(<EventData>
            <Data Name="DurationInUs">5000000</Data><Data Name="ScreenOffDurationInUs">4980000</Data>
            <Data Name="IsCsSessionInProgressOnExit">false</Data></EventData>)");
        check(!confirmedIdleDisplayWithoutSleep(missingStage).totalUs,
            "missing explicit sleep status or duration cannot establish no-sleep accounting");
        for(const bool boundaryKnown:{false,true}) for(const int type:{0,PBT_APMQUERYSUSPEND,PBT_APMSUSPEND}){
            lateReset();at(120000);
            const auto exit=fixtureFileTime;
            const auto generation=currentPowerGeneration();
            check(!g_sgKernelCycles.recognizeIdleDisplayExit(
                {exit,generation,1,noSleepUs,false,true,0},boundaryKnown,0,0),
                "the original 506 is still missing when final no-sleep accounting arrives");
            manualWakeCallback(exit,exit,true,true,false,noSleepUs);
            if(type){
                const auto receipt=fixturePowerDispatch->window(type,fixtureTick,exit-10000);
                fixturePowerDispatch->complete(receipt,fixtureTick);
            }
            s0WakeMessageNative(1,static_cast<LPARAM>(exit));
            const bool corroborated=type==PBT_APMSUSPEND;
            check(g_sgLastPowerButtonWakeEventFileTime==exit,
                "the manual veto is kept regardless of the 506 order");
            check((uiRecoveryCalls>0)==corroborated && (fanExitCalls>0)==corroborated &&
                (monitorEntryTimerStops>0)==corroborated &&
                g_sgOriginalPowerButtonWakeFileTime==(corroborated?exit:0),
                "the window needs actual suspend evidence before treating an explicit no-sleep button exit as recovery");
            if(!type){
                sgSleepTimeoutRecordKernel(506,12,exit-50000000,generation);
                check(g_sgKernelCycles.recheckIdleDisplayExit(exit,generation,1,true,0,0),
                    "the late 506 confirms the retained display-only accounting even if the native boundary was initially unknown");
            }
        }
        for(const int disposition:{0,1,2}){
            lateReset();at(120000);
            const auto exit=fixtureFileTime;
            const auto generation=currentPowerGeneration();
            const auto receipt=fixturePowerDispatch->window(PBT_APMSUSPEND,fixtureTick,exit-10000);
            if(disposition){
                using Disposition=ymcc::sleeppower::Dispatch::SuspendDisposition;
                fixturePowerDispatch->complete(receipt,fixtureTick,disposition==2?Disposition::Accepted:Disposition::Ignored);
            }
            check(!g_sgKernelCycles.recognizeIdleDisplayExit({exit,generation,5,noSleepUs,false,true,0},false,0,0),
                "retain non-button 507 accounting without a matching 506");
            g_sgLastKernel507EventFileTime=exit;
            s0WakeMessageNative(5,static_cast<LPARAM>(exit));
            check((fanExitCalls>0)==(disposition==2),
                "Fan's 507 delivery requires accepted suspend when the receipt explicitly reports no sleep");
        }
    });
    lateScenario("late-display-proof-during-window-log-is-not-a-sleep-wake",[]{
        for(const int entryReason:{12,28}) for (const int reason : {1,5}) for(const bool alreadyPublished:{false,true}) {
            lateReset();at(120000);
            const auto exit=fixtureFileTime;
            g_sgLastKernel507EventFileTime=exit;
            const ymcc::sleeppower::KernelCycleSample display={exit,fixtureGeneration,reason,5000000,false,true,0};
            check(!g_sgKernelCycles.recognizeIdleDisplayExit(display,true,0,0)&&!sgKnownIdleDisplayExit(exit),
                "the callback retains a negative candidate, but cannot prove it before the missing 506");
            bool learned=false;
            afterLog=[&](const char* event){
                if(std::string_view(event)!="s0-wake-message"||learned)return;
                sgSleepTimeoutRecordKernel(506,entryReason,exit-50000000,fixtureGeneration);
                learned=true;
                if(alreadyPublished)check(g_sgKernelCycles.recognizeIdleDisplayExit(display,true,0,0),
                    "concurrent callback published exact display-only proof");
                if(reason==1)manualWakeCallback(exit,exit,true,true,alreadyPublished);
            };
            s0WakeMessageNative(reason,static_cast<LPARAM>(exit));
            afterLog=nullptr;
            check(learned&&sgKnownIdleDisplayExit(exit),"exact display-only proof was published after window admission");
            unsigned vetoRows=0;
            for(const auto& [name,body]:facts){
                if(name=="s0-wake-ignored"&&body.value("reason",std::string{})=="idle-display-506-during-window-delivery"&&
                   body.at("eventFileTime100ns")==exit&&body.at("actionPermitted")==false)++vetoRows;
                check(name!="s0-user-wake-accepted","display-only interval did not publish a confirmed manual sleep wake");
            }
            check(vetoRows==1,"window reports the exact display-only delivery veto once");
            check(monitorEntryTimerStops==0 && g_sgLastS0WakeReason==-1 && !g_sgLastS0WakeTick,
                "a late display veto preserves the entry timer and the last classified S0 wake");
            check(!apiCalls&&!timerWrites&&!sgSleepRetryActive()&&!g_sgNonUserWakeObserved&&
                !uiRecoveryCalls&&!fanExitCalls&&g_sgLastPowerButtonSleepIntentFileTime==epoch,
                "display-only exit must not retire the intent or start sleep/wake recovery");
            if(reason==1)check(g_sgLastPowerButtonWakeEventFileTime==exit,
                "the physical-button veto survives withholding sleep-wake recovery");
            else {observe507(5,120001);dispatch();requireSend();}
        }
    });
    lateScenario("newer-506-during-window-log-preserves-successor",[]{
        for(const int reason:{5,1,20}) for(const bool kernelOnly:{false,true}){
            lateReset();at(120001);
            const auto exit=fixtureFileTime-10000;
            g_sgLastKernel507EventFileTime=exit;
            if(reason==1)manualWakeCallback(exit,exit);
            bool learned=false;
            afterLog=[&](const char* event){
                if(std::string_view(event)!="s0-wake-message"||learned)return;
                learned=true;
                if(kernelOnly)sgSleepTimeoutRecordKernel(506,1,fixtureFileTime,fixtureGeneration);
                else g_sgLatestSleepEntryFileTime=fixtureFileTime;
            };
            s0WakeMessageNative(reason,static_cast<LPARAM>(exit));
            afterLog=nullptr;
            check(learned,"successor 506 crossed the actual window logging boundary");
            check(monitorEntryTimerStops==0&&g_sgLastS0WakeReason==-1&&!g_sgLastS0WakeTick,
                "superseded 507 cannot change the successor's entry timer or wake state");
            check(!uiRecoveryCalls&&!fanExitCalls&&!timerWrites&&!apiCalls&&!sgSleepRetryActive()&&
                !g_sgNonUserWakeObserved&&g_sgLastPowerButtonSleepIntentFileTime==epoch,
                "superseded 507 cannot start a shared or Fan wake or consume the newer flow");
            if(reason==1)check(g_sgLastPowerButtonWakeEventFileTime==exit,
                "suppressing stale delivery does not erase the physical-button ingress receipt");
        }
    });
    lateScenario("old-button-receipt-cannot-qualify-same-time-successor",[]{
        at(120000);
        const auto exit=fixtureFileTime;
        manualWakeCallback(exit,exit);
        check(g_sgOriginalPowerButtonWakeFileTime==exit,"the previous generation published its valid button wake");
        ++fixtureGeneration;
        g_sgTask.generation=fixtureGeneration;
        check(!g_sgKernelCycles.recognizeIdleDisplayExit(
            {exit,fixtureGeneration,1,5000000,false,true,0},true,0,0),
            "the current generation has explicit no-sleep accounting and its 506 is pending");
        manualWakeCallback(exit,exit,true,true,false,5000000);
        s0WakeMessageNative(1,static_cast<LPARAM>(exit));
        check(g_sgLastPowerButtonWakeEventFileTime==exit&&
            !uiRecoveryCalls&&!fanExitCalls&&!monitorEntryTimerStops,
            "an equal FILETIME from a previous generation cannot authorize recovery or consume the entry timer");
    });
    lateScenario("same-time-display-proof-does-not-own-distinct-wake-receipt",[]{
        for(const bool differentGeneration:{false,true}) for(const int reason:{20,1}){
            lateReset();at(120000);
            const auto exit=fixtureFileTime;
            const auto displayGeneration=fixtureGeneration;
            sgSleepTimeoutRecordKernel(506,12,exit-50000000,displayGeneration);
            // When only generation differs, use the same Reason=1. Otherwise
            // the equal-time display receipt has a different reason.
            const int displayReason=differentGeneration&&reason==1?1:5;
            check(g_sgKernelCycles.recognizeIdleDisplayExit({exit,displayGeneration,displayReason,5000000,false,true,0},true,0,0),
                "equal-time negative display evidence exists");
            if(differentGeneration){
                ++fixtureGeneration;g_sgTask.generation=fixtureGeneration;
                check(!g_sgKernelCycles.recognizeIdleDisplayExit(
                    {exit,fixtureGeneration,displayReason,5000000,false,true,0},true,0,0),
                    "callback cannot qualify a successor display exit by deduplicating an old-generation proof");
            }
            g_sgLastKernel507EventFileTime=exit;
            if(reason==1)manualWakeCallback(exit,exit);
            s0WakeMessageNative(reason,static_cast<LPARAM>(exit));
            unsigned handled=0,displayDenials=0,manualAccepted=0;
            for(const auto& [name,body]:facts){
                if(name=="s0-wake-message"&&body.at("reason")==reason)++handled;
                if(name=="s0-wake-ignored"&&body.value("reason",std::string{}).find("idle-display-506-")==0)++displayDenials;
                if(name=="s0-user-wake-accepted"&&body.at("eventFileTime100ns")==exit)++manualAccepted;
            }
            check(handled==1&&!displayDenials,"same FILETIME alone cannot suppress a distinct original 507");
            if(reason==1)check(manualAccepted==1&&fanExitCalls==1&&uiRecoveryCalls!=0,
                "independently confirmed manual wake keeps its exact window and Fan delivery");
            else check(!manualAccepted&&!fanExitCalls&&!uiRecoveryCalls&&!apiCalls&&!timerWrites,
                "Reason=20 remains Windows-owned hibernate handoff, not a wake or send");
        }
    });
    lateScenario("manual-original-before-request-but-late-callback-vetoes",[]{observe507(5,1200000);const auto originalWake=fixtureFileTime+1999*10000;afterLog=[=](const char* event){if(std::string(event)=="sleep-request-dispatch")manualWakeCallback(originalWake,originalWake);};dispatch();check(!apiCalls&&!monitorCalls,"original manual wake before sender start still cancels original intent");});
    lateScenario("old-manual507-cannot-cancel-newer-intent",[]{at(1200000);manualWakeCallback(epoch-1,epoch-1);observe507(5,1200000);dispatch();requireSend();});
    lateScenario("duplicate507-and-device-notifications-share-one-request",[]{observe507(5,1200000);for(unsigned i=0;i<20;++i){s0WakeMessage(2,5);sgNoteExternalDeviceNodeChange();sgNoteExternalDeviceAcDcChange();}check(timerWrites==1,"duplicate wake sources preserve single initial scheduler");dispatch();requireSend();});
    lateScenario("shared-budget-exhaustion-never-refills",[]{for(unsigned i=0;i<3;++i)check(g_sgAutomaticSleepBudget.consume(),"preexisting requests consume original cumulative budget");observe507(5,1200000);check(!sgSleepRetryActive()&&!apiCalls&&g_sgAutomaticSleepBudget.requests()==3,"late wake cannot fork or refill exhausted budget");});
    lateScenario("rejected-sender-shared-three-attempt-budget",[]{apiAccepted=false;observe507(5,1200000);dispatch();dispatch();dispatch();check(apiCalls==3&&monitorCalls==0&&g_sgAutomaticSleepBudget.requests()==3&&!sgSleepRetryActive(),"rejected sender reuses original bounded delayed attempts");for(unsigned i=0;i<8;++i)s0WakeMessage(2,5);check(apiCalls==3,"later duplicates do not create unbounded loop");});
    lateScenario("OFF-during-two-second-grace-prevents-send",[]{observe507(5,1200000);g_sgResleepEnabled=false;dispatch();check(!apiCalls&&!monitorCalls&&!sgSleepRetryActive(),"option revoked after classification wins before API");});
    lateScenario("archived-DC88min-manual-followup-cancels-real-UIbranch",[&]{const auto& c=*findLateCase(payload,"rog-dc-88min-reason55");replayCase(c);advanceMs(46991);manualCallback();s0WakeMessage(1,1);check(!sgSleepRetryActive()&&g_sgLastPowerButtonSleepIntentFileTime==0&&aborts==1,"archived later manual wake follows actual user branch and ends accepted retry");requireSend();},*findLateCase(payload,"rog-dc-88min-reason55"));
    const auto checkInvalidManual507=[](bool future){
        observe507(5,1200000);
        check(sgSleepRetryActive(),"an older automatic retry is queued");
        const auto intent=g_sgLastPowerButtonSleepIntentFileTime.load();
        const auto timerStops=monitorEntryTimerStops;
        const auto timerSets=timerWrites;
        const auto due=g_sgRetryDueTick;
        const auto priorWakeReason=g_sgLastS0WakeReason;
        const auto priorWakeTick=g_sgLastS0WakeTick;
        const auto priorFanCalls=fanExitCalls;
        advanceMs(1);
        const auto invalidTime=future?fixtureFileTime+10000ULL:0ULL;
        manualWakeCallback(invalidTime,fixtureFileTime);
        check(g_sgLastPowerButtonWakeEventFileTime.load()==fixtureFileTime&&
            g_sgOriginalPowerButtonWakeFileTime.load()==0,
            "invalid input publishes the immediate manual veto but no original wake timestamp");
        s0WakeMessageNative(1,static_cast<LPARAM>(invalidTime));
        check(g_sgLastPowerButtonSleepIntentFileTime.load()==intent&&!uiRecoveryCalls&&
            fanExitCalls==priorFanCalls&&!apiCalls&&!aborts,
            "invalid manual wake does not consume sleep intent, abort its lease or enter recovery");
        check(monitorEntryTimerStops==timerStops&&timerWrites==timerSets&&g_sgRetryDueTick==due&&
            g_sgLastS0WakeReason==priorWakeReason&&g_sgLastS0WakeTick==priorWakeTick,
            "invalid receipt cannot change the classified wake state or existing timers");
        dispatch();
        check(!apiCalls&&!monitorCalls&&g_sgAutomaticSleepBudget.requests()==0,
            "the ingress veto still prevents the pending automatic send without spending budget");
    };
    lateScenario("untimed-manual507-is-veto-only",[&]{checkInvalidManual507(false);});
    lateScenario("future-manual507-cannot-deliver-recovery",[&]{checkInvalidManual507(true);});
    lateScenario("manual507-UI-without-queued-retry-clears-origin",[]{at(1200000);manualCallback();s0WakeMessage(1,1);check(g_sgLastPowerButtonSleepIntentFileTime==0&&!sgSleepRetryActive()&&uiRecoveryCalls>0,"actual no-retry manual branch invokes only inert outside-scope UI recovery");});
    lateScenario("no-highfrequency-precondition-event-driven-only",[]{check(!g_sgFactMonitorEnabled.load(),"actual legacy fact-monitor preference default OFF");const auto reads=powerReads;at(1200000);check(!timerWrites&&!apiCalls&&powerReads==reads,"elapsed time alone adds no polling action");observe507(5,1200000);dispatch();requireSend();for(const auto& fact:facts)if(fact.first=="sleep-retry-request")check(fact.second.at("kind")=="unexpected-wake"&&fact.second.at("accepted")==true,"ordinary source facts retain actual sender acceptance");});
    lateScenario("retained-idle-506-proof-rechecks-late-originals",[]{
        using namespace ymcc::sleeppower;
        constexpr std::uint64_t generation=771,entry=1000000000,exit=entry+50000000;
        const KernelCycleSample display{exit,generation,1,5000000,false,true,0,{1,3,3}};
        for(int contradiction=0;contradiction!=4;++contradiction){
            KernelCycleObservations cycle;
            cycle.record(506,{entry,generation,12,0,false,false,0,{1,3}});
            check(cycle.recognizeIdleDisplayExit(display,true,0,0),"the original 506 and 507 establish the initial display-only result");
            if(contradiction==1)cycle.record(506,{entry,generation,1,0,false,false,0,{1,3}});
            if(contradiction==2)cycle.observeSleepExit({exit,generation,1,5000000,false,true,3000000,{1,3,3}});
            const auto nativeSuspend=contradiction==3?entry+10000:0;
            check(cycle.recheckIdleDisplayExit(exit,generation,1,true,nativeSuspend,0)==(contradiction==0),
                "conflicting 506, positive residency, and a late actual boundary invalidate retained display-only attribution");
            check(cycle.recognizeIdleDisplayExit(display,true,nativeSuspend,0)==(contradiction==0),
                "replaying the same 507 cannot recreate invalidated display-only attribution");
        }
    });
    lateScenario("same-time-display-proof-keeps-each-exit-reason",[]{
        for(const bool pending:{false,true}){
            lateReset();at(120000);
            const auto exit=fixtureFileTime;
            const auto entry=exit-50000000;
            const auto generation=fixtureGeneration;
            if(!pending)sgSleepTimeoutRecordKernel(506,12,entry,generation);
            for(const int reason:{5,7})
                check(g_sgKernelCycles.recognizeIdleDisplayExit(
                    {exit,generation,reason,5000000,false,true,0},true,0,0)==!pending,
                    "each callback is confirmed only after its display entry is available");
            if(pending)sgSleepTimeoutRecordKernel(506,12,entry,generation);
            else sgSleepTimeoutRecordKernel(506,1,exit+10000,generation);
            check(g_sgKernelCycles.recheckIdleDisplayExit(exit,generation,7,pending,0,0),
                "same-time Reason=5 must not discard Reason=7 display evidence");
            check(g_sgKernelCycles.recheckIdleDisplayExit(exit,generation,5,pending,0,0),
                "same-time Reason=7 must not discard Reason=5 display evidence");
            check(!g_sgKernelCycles.recheckIdleDisplayExit(exit,generation,20,true,0,0),
                "confirmed display exits cannot claim the same-time hibernate handoff");
        }
    });
    lateScenario("older-no-sleep-507-is-not-a-wake-after-the-next-506",[]{
        using namespace ymcc::sleeppower;
        for(int mode=0;mode!=17;++mode){
            lateReset();at(120000);
            const auto exit=fixtureFileTime-20000,entry=exit-50000000;
            const auto generation=fixtureGeneration;
            const KernelCycleSample display{exit,generation,5,5000000,false,true,0,{1,3,3}};
            g_sgKernelCycles.record(506,{exit+10000,generation,12,0,false,false,0,{1,4,{}}});
            if(mode==6)check(!g_sgKernelCycles.recognizeIdleDisplayExit(display,true,0,0),
                "retain exact negative evidence until the missing 506 arrives");
            g_sgKernelCycles.record(506,{entry,mode==14?generation+1:generation,12,0,false,false,0,
                {1,mode==1?std::optional<std::uint64_t>{}:std::optional<std::uint64_t>{mode==2?9u:3u},{}}});
            if(mode==4)g_sgKernelCycles.record(507,{entry+10000,generation,28,0,true,false,0,{1,3,4}});
            if(mode==5)g_sgKernelCycles.record(506,{exit,generation,12,0,false,false,0,{1,3,{}}});
            if(mode==7)g_sgKernelCycles.record(507,{exit+11000,generation,5,0,false,true,0,{1,4,4}});
            if(mode==8)g_sgKernelCycles.record(506,{entry,generation,12,0,false,false,0,{1,9,{}}});
            if(mode==9)g_sgKernelCycles.record(506,{entry,generation,1,0,false,false,0,{1,3,{}}});
            if(mode==10||mode==11){
                g_sgKernelCycles.record(507,{exit,generation,5,0,false,true,0,{1,3,3}});
                g_sgKernelCycles.record(507,{exit,generation,mode==10?20:5,0,false,true,0,{1,mode==10?3u:9u,3}});
            }
            if(mode==12)g_sgKernelCycles.record(506,{entry,generation,12,0,false,false,0,{1,3,{}}});
            if(mode==13)g_sgKernelCycles.observeSleepExit({exit,generation,5,5000000,false,true,3000000,{1,3,3}});
            if(mode==15)++fixtureGeneration; // Consumer advances after the old pair.
            const bool proved=mode==6?g_sgKernelCycles.recheckIdleDisplayExit(exit,generation,5,true,0,0):
                g_sgKernelCycles.recognizeIdleDisplayExit(display,true,mode==3?entry:0,0);
            check(proved==(mode==0||mode==6||mode==7||mode==12||mode==15||mode==16),
                "old exact display proof requires matching IDs without an intervening, Native or reversed-generation boundary");
            check(sgKnownIdleDisplayExit(exit)==(proved&&mode!=15)&&!sgKnownIdleDisplayExit(0)&&!sgKnownIdleDisplayExit(exit+1),
                "negative lookup requires the exact valid original timestamp, even after the consumer advances");
            if(mode==16){
                g_sgKernelCycles.record(507,{exit,generation+1,1,0,false,true,0,{1,3,3}});
                check(!sgKnownIdleDisplayExit(exit),"a conflicting equal-time exit invalidates the old negative proof");
                continue;
            }
            if(proved){
                s0WakeMessageNative(5,static_cast<LPARAM>(exit));
                check(!uiRecoveryCalls&&!fanExitCalls&&!sgSleepRetryActive()&&!apiCalls,
                    "retained negative receipt suppresses the old window wake without recovery");
            }
        }
    });

    lateScenario("raw-507-after-admission-cannot-replace-observed-wake",[]{
        observe507(5,1200000);
        check(sgSleepRetryActive(),"original wake starts the bounded retry");
        bool crossedDispatchLog=false;
        afterLog=[&](const char* event){
            if(std::string(event)!="sleep-request-dispatch")return;
            crossedDispatchLog=true;
            // Callback high-water publication can precede the window's classification.
            g_sgLastKernel507EventFileTime=fixtureFileTime;
        };
        dispatch();
        check(crossedDispatchLog,"new raw exit arrived during the final sender preparation");
        check(!apiCalls&&!monitorCalls,"unclassified window delivery cannot replace the admitted wake before sending");
    });

    lateScenario("unexpected wake cannot reuse the route capability after it changes",[]{
        observe507(5,1200000);
        check(sgSleepRetryActive(),"original non-user wake starts the bounded retry");
        afterLog=[](const char* event){if(std::string(event)=="sleep-request-dispatch")liveAoAcOverride=0;};
        dispatch();
        check(liveAoAcOverride==0&&modern&&capabilitiesKnown,"direct S0 capability is withdrawn after route selection without a new receipt");
        check(!apiCalls&&!monitorCalls&&!sgSleepRetryActive()&&!g_sgRetryDueTick,
            "must not invoke Windows under either mode or schedule an extra retry");
        check(g_sgAutomaticSleepBudget.requests()==1,"late veto does not refund or replenish the prior charge");
    });
    const auto displayRace=[](int race){
        g_sgRetryEntryFailure=true;g_powerLifecycle=PowerLifecycle::Resuming;
        sgDisplayGeneration=fixtureGeneration;sgDisplayIntent=epoch;
        g_sgLastKernel506EventFileTime=epoch;g_sgLastKernel506Reason=1;
        at(603);g_sgLastKernel507Reason=7;g_sgLastKernel507EventFileTime=fixtureFileTime;
        g_entryFailureInterruptedAt=fixtureFileTime;g_sgLastS0WakeReason=7;
        if(race==4){g_entryFailureExpanded=true;g_sgLastS0WakeReason=32;}
        sgStartSleepRetry(SgRetryKind::EntryFailure,"explicit-failed-entry");
        check(g_sgRetryDueTick!=0,"entry retry actually scheduled");
        unsigned injected=0;
        duringDisplayPolicy=[&]{
            ++injected;
            if(race==1)sgSleepTimeoutRecordSystemSuccess(fixtureFileTime);
            if(race==2)g_sgLastKernel506EventFileTime=fixtureFileTime;
            if(race==3)systemWakeCallback(507,-1,fixtureFileTime,fixtureFileTime,20);
        };
        if(race==4){at(700);g_entryFailureNewOffFileTime=fixtureFileTime;}
        allowFixtureDisplay=(race==0);dispatch();allowFixtureDisplay=false;duringDisplayPolicy=nullptr;
        if(race==4)check(!facts.empty()&&facts.back().second.value("reason","")=="display-off-after-interruption","OFF is actual veto");
        check(injected==(race==4?0u:1u),"policy query reached exactly once unless expanded OFF rejected early");
        check(!apiCalls&&!monitorCalls&&displayCalls==(race?0u:1u),"only clean control reaches simulated display endpoint");
        check(g_sgAutomaticSleepBudget.requests()==(race?0u:1u),"veto preserves shared budget");
    };
    lateScenario("delayed-display-observation-must-not-become-timeout-api",[&]{
        g_sgRetrySleepTimeout=true;originalEntry();arm();
        check(g_sgSleepTimeoutWindow.waiting,"timeout armed before button failure");
        displayRace(0);
        const auto due=g_sgRetryDueTick;
        check(due>fixtureTick&&g_sgTask.retryKind==SgRetryKind::EntryFailure,"display observation owns timer");
        deadline();
        const bool converted=g_sgTask.retryKind==SgRetryKind::SleepTimeout;
        if(g_sgRetryDueTick)dispatch();
        check(!converted&&!apiCalls&&displayCalls==1&&g_sgAutomaticSleepBudget.requests()==1,
              "delayed display observation cannot be converted into a second API request");
    });
    for(const bool manual:{false,true})lateScenario(manual?"display-observation-manual-veto":"display-observation-independent-timeout",[&]{
        g_sgRetrySleepTimeout=true;originalEntry();arm();
        displayRace(0);
        check(g_sgRetryDueTick==fixtureTick+5000,"bounded display observation");
        dispatch();
        check(!sgSleepRetryActive()&&!apiCalls&&!g_sgRetryDueTick&&displayCalls==1,
              "normal observation expiry never dispatches sleep");
        check(aborts==1&&!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId),
              "aborted entry retires the original timeout alongside the observation");
        at(10000);const auto fresh=fixtureFileTime;
        g_sgLastPowerButtonSleepIntentFileTime=g_sgLatestUserSleepEntryFileTime=fresh;
        g_sgLastKernel506EventFileTime=g_sgLatestSleepEntryFileTime=fresh;
        g_powerLifecycle=PowerLifecycle::Suspending;
        sgSleepTimeoutRecordKernel(506,1,fresh,fixtureGeneration);arm();
        check(g_sgSleepTimeoutWindow.waiting&&g_sgSleepTimeoutWindow.origin==fresh,"fresh timeout is independent");
        deadline();
        check(g_sgSleepTimeoutWindow.waiting&&!apiCalls,"retired deadline cannot fire fresh timeout early");
        if(manual){at(249999);wake();}
        at(250000);sgSleepTimeoutTick();
        if(g_sgRetryDueTick){
            check(g_sgTask.retryKind==SgRetryKind::SleepTimeout,"only independent timeout may remain");
            dispatch();
        }
        check(apiCalls==(manual?0u:1u)&&g_sgAutomaticSleepBudget.requests()==(manual?1u:2u),
              "independent timeout obeys human wake and accounts separately");
    });
    lateScenario("entry-display-control",[&]{displayRace(0);});
    lateScenario("entry-success-during-policy-vetoes",[&]{displayRace(1);});
    lateScenario("entry-Windows-reentry-during-policy-vetoes",[&]{displayRace(2);});
    lateScenario("entry-hibernate-handoff-callback-vetoes",[&]{displayRace(3);});
    lateScenario("entry-screen-OFF-before-policy-vetoes",[&]{displayRace(4);});

#endif
    lateReset();g_sgResleepEnabled=false;::captured.clear();

    return sleepEvidenceChecks-initial;
}
} // namespace sleep_timeout_fixture
using sleep_timeout_fixture::lateWakeNativeTests;
