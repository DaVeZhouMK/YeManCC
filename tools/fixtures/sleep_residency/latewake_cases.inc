// Additional cases for the original residency consumer, using the SAME inert
// namespace and the exact production decision/retry/sender definitions above.
namespace sleep_timeout_fixture {
static json lateScenarios=json::array();
static void lateReset(){reset();g_sgRetrySleepTimeout=false;g_sgResleepEnabled=true;g_sgRetryEntryFailure=false;g_powerLifecycle=PowerLifecycle::Suspended;}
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
    check(displayExit&&off.totalUs==raw.at("DurationInUs")&&g_sgKernelCycles.knownIdleDisplayExit(exit),
        "explicit no-sleep accounting must recognize even a long reason-1 display exit");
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
    lateScenario("late-display-proof-during-window-log-is-not-a-sleep-wake",[]{
        for (const int reason : {1,5}) for(const bool alreadyPublished:{false,true}) {
            lateReset();at(120000);
            const auto exit=fixtureFileTime;
            g_sgLastKernel507EventFileTime=exit;
            const ymcc::sleeppower::KernelCycleSample display={exit,fixtureGeneration,reason,5000000,false,true,0};
            check(!g_sgKernelCycles.recognizeIdleDisplayExit(display,true,0,0)&&!sgKnownIdleDisplayExit(exit),
                "the callback retains a negative candidate, but cannot prove it before the missing 506");
            bool learned=false;
            afterLog=[&](const char* event){
                if(std::string_view(event)!="s0-wake-message"||learned)return;
                sgSleepTimeoutRecordKernel(506,12,exit-50000000,fixtureGeneration);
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
    lateScenario("entry-success-after-dispatch-log-vetoes",[]{g_sgRetryEntryFailure=true;sgStartSleepRetry(SgRetryKind::EntryFailure,"explicit-failed-entry");afterLog=[](const char* event){if(std::string(event)=="sleep-request-dispatch")sgSleepTimeoutRecordSystemSuccess(fixtureFileTime);};dispatch();check(!apiCalls&&!monitorCalls,"callback-side Windows success vetoes after the actual final sender log");});
    lateScenario("entry-Windows-reentry-after-dispatch-log-vetoes",[]{g_sgRetryEntryFailure=true;g_entryFailureInterruptedAt=fixtureFileTime;sgStartSleepRetry(SgRetryKind::EntryFailure,"explicit-failed-entry");afterLog=[](const char* event){if(std::string(event)=="sleep-request-dispatch")g_sgLastKernel506EventFileTime=fixtureFileTime;};dispatch();check(!apiCalls&&!monitorCalls,"Windows reentry during final source preparation wins before actual suspend");});
    lateScenario("entry-hibernate-handoff-callback-vetoes",[]{g_sgRetryEntryFailure=true;sgStartSleepRetry(SgRetryKind::EntryFailure,"explicit-failed-entry");afterLog=[](const char* event){if(std::string(event)=="sleep-request-dispatch")systemWakeCallback(507,-1,fixtureFileTime,fixtureFileTime,20);};dispatch();check(!apiCalls&&!monitorCalls,"actual reason20 callback hands the entry to Windows before the sender");});

    lateScenario("entry-screen-OFF-after-dispatch-log-vetoes",[]{g_sgRetryEntryFailure=true;g_sgLastS0WakeReason=32;g_entryFailureExpanded=true;g_entryFailureInterruptedAt=fixtureFileTime;sgStartSleepRetry(SgRetryKind::EntryFailure,"explicit-failed-entry");afterLog=[](const char* event){if(std::string(event)=="sleep-request-dispatch")g_entryFailureNewOffFileTime=fixtureFileTime;};dispatch();check(!apiCalls&&!monitorCalls,"screen returning OFF during sender preparation cancels the broadened retry");});

#endif
    lateReset();g_sgResleepEnabled=false;::captured.clear();

    return sleepEvidenceChecks-initial;
}
} // namespace sleep_timeout_fixture
using sleep_timeout_fixture::lateWakeNativeTests;
