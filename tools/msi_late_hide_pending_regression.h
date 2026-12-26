#pragma once
// Real pending/completion/queue primitives and enabled actual lifecycle drain.
// Legacy successful hide is simulated with the actual completion primitive;
// no physical hide, mode write, Host process, or device enumeration is run.
static bool msiLateHidePendingRegression(){
    using namespace ymcc::msi::latehide;unsigned cases=0,failed=0;std::ostringstream report;
    auto check=[&](const char* name,bool ok){++cases;if(!ok)++failed;report<<(ok?"PASS ":"FAIL ")<<name<<"\n";};
    for(bool enabled:{false,true})for(bool managed:{false,true})for(bool pending:{false,true}){
        const bool scope=required(enabled,managed);check("scope is build plus registered managed MSI only",scope==(enabled&&managed));
        check("empty pending denied only in MSI fix scope",std::string(decision(scope,pending,"apply"))==(scope&&!pending?"refused-msi-missing-pending":"apply"));
        check("empty expiry cannot overwrite completion in MSI scope",mayComplete(scope,pending)==(!scope||pending));
    }
    for(const char* refusal:{"skipped-expired","refused-window","refused-host","refused-source","refused-stale-token"}){
        check("real pending preserves old failure priorities",std::string(decision(true,true,refusal))==refusal);
        check("ROG/common preserves original no-pending decision",std::string(decision(false,false,refusal))==refusal);
    }
    if(g_inputCaptureThread||g_inputHostProcess){report<<"FAIL not an offline entry\n";return false;}
    const auto oldState=inputHostLateHideStateSnapshotForTest();const auto oldMachine=g_machineIdentity;
    const auto oldConfig=g_realStickTest;const auto oldApp=g_appDataDir;const auto oldSeam=g_startEntrySeam;
    const bool oldStop=g_inputCaptureStop.load(),oldFence=g_inputHostExitFence.load(),oldArm=g_msiDinputRouteDinputArmed.load();
    const auto oldEpoch=g_inputHostEpoch,oldEpochMirror=g_inputHostEpochMirror.load();const auto oldRun=g_inputHostRunId;
    const auto oldSettle=g_inputHostBuildSettleUntilTick;const bool oldRequested=g_inputHostLifecycleWorkRequested.load(),oldInFlight=g_inputHostLifecycleWorkInFlight.load();
    decltype(g_inputHostLifecycleWorkQueue) oldQueue;{std::lock_guard<std::mutex> l(g_inputHostLifecycleWorkMx);oldQueue=g_inputHostLifecycleWorkQueue;g_inputHostLifecycleWorkQueue.clear();}
    ULONGLONG oldEnqueuedTick=0;long oldEnqueuedCount=0;{std::lock_guard<std::mutex> l(g_switchAudit.mx);oldEnqueuedTick=g_switchAudit.enqueuedTick;oldEnqueuedCount=g_switchAudit.enqueuedCount;}
    const auto logDir=fspath::path(g_yemanccDataDir)/(L"late-hide-pending-native-"+std::to_wstring(GetTickCount64()));fspath::create_directories(logDir);
    g_nativeLifecycleLog.close();g_nativeLifecycleLog.clear();g_appDataDir=logDir.wstring();
    g_inputCaptureStop=false;g_inputHostExitFence=false;g_inputHostLifecycleWorkRequested=false;g_inputHostLifecycleWorkInFlight=false;
    g_machineIdentity.family=YmccFamily::MsiClaw;g_machineIdentity.manufacturer="MICRO-STAR INTERNATIONAL CO., LTD.";g_machineIdentity.product="MS-1T91";
    g_msiDinputRouteDinputArmed=true;g_realStickTest.enabled=true;g_realStickTest.virtualTargetEnabled=buildEnabled;g_realStickTest.virtualTargetPersona="elite";
    g_inputHostEpoch=7;g_inputHostEpochMirror=7;g_inputHostRunId="offline-E-epoch7";g_inputHostBuildSettleUntilTick=0;
    g_startEntrySeam=YmccStartEntrySeam{};g_startEntrySeam.active=true;g_startEntrySeam.hidHideApplyResult=true;
    const bool actualScope=inputHostLateHideManagedMsiRouteType();check("actual known MSI managed scope recognized",actualScope);
    InputHostLateHideEpisodeKey ep;ep.runId=g_inputHostRunId;ep.hostGen=7;ep.sourceGen=712;ep.managedMsiRoute=true;ep.recordGen=11;
    auto seed=[&](){inputHostLateHideStateRestoreForTest(InputHostLateHideStateSnapshot{});const auto token=inputHostLateHidePendingCommit(ep,"",false);inputHostLateHideMarkEpisodeCompleted(ep);check("valid completed pending can be cleared",inputHostLateHidePendingClearIfToken(token));return token;};
    auto token=seed();InputHostLateHidePendingView empty;check("real read reports cleared pending",!inputHostLateHidePendingRead(&empty));
    check("cleared view retains numeric token but loses owner/type/generations",empty.token==token&&empty.token>0&&empty.episode.runId.empty()&&empty.episode.hostGen==0&&!empty.episode.managedMsiRoute&&empty.episode.recordGen==0);
    const char* legacy=inputHostLateHideExecDecisionFor(false,false,false,empty.episode.runId,empty.episode.hostGen,ep.runId,7,empty.episode.managedMsiRoute,true,0,11,false);
    check("actual legacy predicate wrongly admits the cleared view",std::string(legacy)=="apply");
    const char* fixed=decision(required(buildEnabled,actualScope),empty.hasPending,legacy);
    check("actual cleared-view decision has exact flag differential",std::string(fixed)==(buildEnabled?"refused-msi-missing-pending":"apply"));
    if(std::string(fixed)=="apply")inputHostLateHideMarkEpisodeCompleted(empty.episode); // simulated successful hide, NO I/O
    check("empty completion overwrite reproduced only without the MSI gate",inputHostLateHideEpisodeAlreadyCompleted(ep)==buildEnabled);
    unsigned long long newToken=0;bool coalesced=false;
    const auto outcome=inputHostLateHideEnqueueEpisode(ep,"",false,&newToken,&coalesced);
    check("actual enqueue dedupe retains completed MSI episode with fix",outcome==(buildEnabled?InputHostLateHideEnqueueOutcome::AlreadyCompleted:InputHostLateHideEnqueueOutcome::Enqueued));
    check("fixed replay does not queue a replacement job",g_inputHostLifecycleWorkRequested.load()==!buildEnabled);
    {std::lock_guard<std::mutex> l(g_inputHostLifecycleWorkMx);g_inputHostLifecycleWorkQueue.clear();}g_inputHostLifecycleWorkRequested=false;
    // Actual full drain is safe in enabled mode because the production gate
    // refuses before Hide/snapshot I/O. Flag-off uses virtual-off to avoid I/O;
    // its unsafe successful-completion effect was reproduced above explicitly.
    if(actualScope){seed();inputHostQueueLifecycleWork("late-hide-after-source-return");inputHostRunQueuedLifecycleWork();
        check("actual lifecycle drain performs no hide",std::count(g_startEntrySeam.trace.begin(),g_startEntrySeam.trace.end(),"hidhide-apply")==0);
        check("actual enabled lifecycle drain preserves completed episode",inputHostLateHideEpisodeAlreadyCompleted(ep));
        check("actual lifecycle drain clears requested/in-flight flags",!g_inputHostLifecycleWorkRequested.load()&&!g_inputHostLifecycleWorkInFlight.load());
    }
    for(const auto family:{YmccFamily::AsusRogAlly,YmccFamily::AsusRogAllyX,YmccFamily::Unknown}){
        g_machineIdentity.family=family;const bool scope=required(buildEnabled,inputHostLateHideManagedMsiRouteType());
        check("actual ROG/common managed scope remains false",!scope&&std::string(decision(scope,false,"apply"))=="apply");
    }
    g_machineIdentity.family=YmccFamily::MsiClaw;
    for(const char* board:{"MS-1T41","MS-1T42","MS-1T52","MS-1T8K","MS-1T91"}){
        g_machineIdentity.product=board;check("actual registered MSI scope has flag differential",required(buildEnabled,inputHostLateHideManagedMsiRouteType())==buildEnabled);
    }
    g_machineIdentity.product="unregistered";check("unregistered MSI excluded from pending fix",!required(buildEnabled,inputHostLateHideManagedMsiRouteType()));
    g_machineIdentity.product="MS-1T91";g_msiDinputRouteDinputArmed=false;check("disarmed MSI stays on original non-managed path",!required(buildEnabled,inputHostLateHideManagedMsiRouteType()));g_msiDinputRouteDinputArmed=true;
    const auto fixture=fspath::path(g_yemanccDataDir)/L"msi-e-empty-pending-real-fixture.json";
    if(fspath::exists(fixture)){std::ifstream in(fixture);json j;in>>j;
        check("exact same E PID and source return identified",j["nativePid"]==12544&&j["emptyPendingJobs"]==34&&j["cycleEvents"].empty());
        for(const auto& e:j["emptyJobs"]){const auto& q=e["dequeue"];check("actual return reports absent pending with legacy apply",q["hasPending"]==false&&q["hostGen"]==0&&e["decision"]["decision"]=="apply");
            check("each actual empty return receives scoped refusal with fix",std::string(decision(required(buildEnabled,true),q["hasPending"],"apply"))==(buildEnabled?"refused-msi-missing-pending":"apply"));}
    }
    inputHostLateHideStateRestoreForTest(oldState);g_machineIdentity=oldMachine;g_realStickTest=oldConfig;g_startEntrySeam=oldSeam;
    g_inputCaptureStop=oldStop;g_inputHostExitFence=oldFence;g_msiDinputRouteDinputArmed=oldArm;g_inputHostEpoch=oldEpoch;g_inputHostEpochMirror=oldEpochMirror;g_inputHostRunId=oldRun;g_inputHostBuildSettleUntilTick=oldSettle;
    {std::lock_guard<std::mutex> l(g_inputHostLifecycleWorkMx);g_inputHostLifecycleWorkQueue=oldQueue;}g_inputHostLifecycleWorkRequested=oldRequested;g_inputHostLifecycleWorkInFlight=oldInFlight;
    {std::lock_guard<std::mutex> l(g_switchAudit.mx);g_switchAudit.enqueuedTick=oldEnqueuedTick;g_switchAudit.enqueuedCount=oldEnqueuedCount;}
    g_nativeLifecycleLog.close();g_nativeLifecycleLog.clear();g_appDataDir=oldApp;
    report<<"cases="<<cases<<" failed="<<failed<<"\n";std::ofstream out(fspath::path(g_yemanccDataDir)/L"msi-late-hide-pending-native-entry.txt");out<<report.str();return failed==0&&out.good();
}

#ifdef YMCC_LATE_HIDE_PENDING_FULL_TU
// The full-TU harness owns seed/check/cases and its existing inert external ports.
// All queue, pending, dedupe, decision, completion and worker bodies are production
// functions checked byte-for-byte by input_coordinator_lifecycle_selftest.mjs.
// Completion is produced ONLY by the worker: no direct MarkEpisodeCompleted here.
static void msiLateHidePendingConsumerCases(){
    using Outcome=InputHostLateHideEnqueueOutcome;
    const auto prepare=[](){
        seed();
        fixtureWakeScenario=true; // existing visibility-snapshot/Sleep I/O ports
        g_inputCaptureStop=false;g_inputHostExitFence=false;
        g_startupInputState=ymcc::StartupInputState::Ready;
        g_inputReady=true;g_powerLifecycle=PowerLifecycle::Ready;
        g_inputHostPowerAdmissionRevoked=false;g_sleepRecoveryOutputWanted=true;
        g_externalPriorityVirtualSuspended=false;g_inputHostBuildSettleUntilTick=0;
        g_realStickTest.virtualTargetPersona="elite";
        g_inputHostEpoch=7;g_inputHostEpochMirror=7;g_inputHostRunId="late-hide-offline-host-7";
        g_msiDinputRouteDinputArmed=true;
        g_physicalReleaseWindowStage=0;g_physicalReleaseWindowDeadline=0;
        {std::lock_guard<std::mutex> lock(g_msiMainSourceMx);
            g_msiMainSource=HidHideMsiMainSourceRecord{};
            g_msiMainSource.valid=true;g_msiMainSource.generation=11;
            g_msiMainSource.interfacePath="offline-msi-main-source";
        }
        inputHostLateHideStateRestoreForTest(InputHostLateHideStateSnapshot{});
        {std::lock_guard<std::mutex> lock(g_inputHostLifecycleWorkMx);
            g_inputHostLifecycleWorkQueue.clear();
            g_inputHostLifecycleWorkRequested=false;g_inputHostLifecycleWorkInFlight=false;
        }
        g_hidHideVisibilityJournal=HidHideVisibilityJournal{};
        g_startEntrySeam.trace.clear();fixtureEvents.clear();
    };
    const auto episode=[](){
        InputHostLateHideEpisodeKey ep;ep.runId=g_inputHostRunId;
        ep.hostGen=7;ep.sourceGen=712;
        HidHideMsiMainSourceRecord source;const bool active=msiDinputManagedMainSourceActive(source);
        inputHostLateHideApplyEpisodeMetadata(&ep,inputHostLateHideManagedMsiRouteType(),active,source.generation);
        return ep;
    };
    const auto enqueue=[](const InputHostLateHideEpisodeKey& ep){
        unsigned long long token=0;bool coalesced=false;
        return inputHostLateHideEnqueueEpisode(ep,"",false,&token,&coalesced);
    };
    const auto hides=[](){return std::count(g_startEntrySeam.trace.begin(),g_startEntrySeam.trace.end(),"hidhide-apply");};
    const auto decision=[](){
        for(auto i=fixtureEvents.rbegin();i!=fixtureEvents.rend();++i)
            if(i->value("event","")=="late-hide-exec-decision")return (*i)["detail"].value("decision","");
        return std::string("missing-worker-decision");
    };
    const auto drained=[](){return !g_inputHostLifecycleWorkRequested.load()&&!g_inputHostLifecycleWorkInFlight.load();};
    const bool enabled=ymcc::msi::latehide::buildEnabled;
    prepare();cases.push_back({{"name","actual-worker-real-empty-same-real"},{"buildEnabled",enabled}});
    const auto ep=episode();
    check(inputHostLateHideManagedMsiRouteType()&&ep.managedMsiRoute&&ep.recordGen==11,"actual registered armed MSI source is in scope");
    check(enqueue(ep)==Outcome::Enqueued,"first real episode enters actual enqueue");
    inputHostRunQueuedLifecycleWork();
    check(hides()==1&&inputHostLateHideEpisodeAlreadyCompleted(ep),"real worker hides once and records actual episode completion");
    InputHostLateHidePendingView cleared;inputHostLateHidePendingRead(&cleared);
    check(!cleared.hasPending&&cleared.episode.runId.empty()&&cleared.episode.hostGen==0&&cleared.token>0,"real completion clears pending owner while retaining queue token");
    cases.back()["afterReal"]={{"hideCalls",hides()},{"completed",inputHostLateHideEpisodeAlreadyCompleted(ep)}};
    check(inputHostQueueLifecycleWork("late-hide-after-source-return"),"residual empty work enters actual lifecycle queue");
    inputHostRunQueuedLifecycleWork();
    check(decision()==(enabled?"refused-msi-missing-pending":"apply"),"actual empty worker decision matches compiled product policy");
    check(hides()==1,"empty leftover invokes no second hide");
    check(inputHostLateHideEpisodeAlreadyCompleted(ep),"empty leftover preserves the completed real episode");
    cases.back()["afterEmpty"]={{"hideCalls",hides()},{"completed",inputHostLateHideEpisodeAlreadyCompleted(ep)},{"decision",decision()}};
    const auto repeat=enqueue(ep);
    check(repeat==Outcome::AlreadyCompleted,"completed real episode enqueue is refused");
    inputHostRunQueuedLifecycleWork();
    unsigned sameRealApplied=0;
    for(const auto& e:fixtureEvents)if(e.value("event","")=="late-hide-complete"&&
        e["detail"].value("outcome","")=="applied"&&e["detail"].value("runId","")==ep.runId)++sameRealApplied;
    check(sameRealApplied==1,"same real episode is never hidden twice");
    check(drained(),"real empty real chain releases requested and in-flight flags");
    cases.back()["afterRepeat"]={{"hideCalls",hides()},{"sameRealApplied",sameRealApplied},{"enqueueOutcome",inputHostLateHideEnqueueOutcomeName(repeat)}};
    cases.back()["events"]=fixtureEvents;
    // Compatibility decisions use the same real empty-work consumer in both builds.
    struct ScopeCase{const char* name;YmccFamily family;const char* product;bool armed;};
    // Parameterize the existing compatibility cases; no new case/test IDs.
    // Real outer event producer + actual worker, only the existing hide/log ports inert.
    // Named field counterexample: 114820, ROG non-MSI epochs 3/4, initial
    // source-pending skip leaves no journal; reconfirm/connect both hit the old
    // no-hide-journal-and-no-wake-hold gate. Archive SHA256:
    // 08205ba9d182c981789a1a0765d2d518dd4e8c5a332fcaee84e32406c20ed43d
    // Native lines 517/518/799/801; Steam 39687-39724 and 39780-39803.
    // Attribution is archived field evidence; all execution here is inert replay.
    // No archived file/path is a runtime prerequisite. OFF remains zero-hide.
    const auto deferredSourceReturn=[&](const ScopeCase& row){
        const auto savedPower=currentPowerGeneration();
        const bool rog=row.family==YmccFamily::AsusRogAlly||row.family==YmccFamily::AsusRogAllyX;
        const auto pending=[](){InputHostLateHidePendingView p;inputHostLateHidePendingRead(&p);return p;};
        const auto depth=[](){std::lock_guard<std::mutex> lock(g_inputHostLifecycleWorkMx);return g_inputHostLifecycleWorkQueue.size();};
        const auto detail=[](const char* name){for(auto i=fixtureEvents.rbegin();i!=fixtureEvents.rend();++i)
            if(i->value("event","")==name)return (*i)["detail"];return json::object();};
        const auto current=[](){return inputHostDeferredPhysicalHideCurrent(g_inputHostEpoch,g_inputHostRunId,
            currentPowerGeneration(),inputHostConfiguredPersona(),inputHostStartProtectionNow());};
        struct WakeRegressionEvent {
            HANDLE handle=nullptr;
            explicit WakeRegressionEvent(bool needed){if(needed)handle=CreateEventW(nullptr,TRUE,FALSE,nullptr);}
            ~WakeRegressionEvent(){if(g_inputHostProcess==handle)g_inputHostProcess=nullptr;if(handle)CloseHandle(handle);}
        } wakeHost{rog};
        if(rog&&!wakeHost.handle)throw std::runtime_error("ROG212031-fixture-event");
        const auto prep=[&](bool arm,unsigned long long hostGen=7,bool refreshRequired=true){
            g_powerGeneration.store(savedPower,std::memory_order_release);prepare();
            fixtureLateHideDuringDecision={};fixtureLateHideAfterEmptyDecision={};
            g_machineIdentity.family=row.family;g_machineIdentity.product=row.product;
            if(rog){g_machineIdentity.manufacturer="ASUSTeK COMPUTER INC.";
                g_machineIdentity.product=row.family==YmccFamily::AsusRogAllyX?"RC72LA":"RC71L";}
            else if(row.family==YmccFamily::Gpd){g_machineIdentity.manufacturer="GPD";g_machineIdentity.product="G1617-01";}
            {std::lock_guard<std::mutex> lock(g_msiMainSourceMx);g_msiMainSource=HidHideMsiMainSourceRecord{};}
            g_realStickTest.virtualTargetPersona="steamdeck";g_msiDinputRouteDinputArmed=row.armed;
            g_inputHostEpoch=hostGen;g_inputHostEpochMirror=hostGen;g_inputHostRunId="late-hide-offline-host-"+std::to_string(hostGen);
            // Independent event Host for the actual stage owner's positive
            // HELLO/prepared prerequisites; no process or target is created.
            if(rog&&arm){g_inputHostProcess=wakeHost.handle;g_inputHostHello=true;g_inputHostPrepared=true;
                g_inputHostBoundPowerGeneration=currentPowerGeneration();g_inputHostBoundPersona="steamdeck";}
            g_physicalReleaseWindowNeutral=false;
            fixtureRogDeferredJournalSeed=fixtureRogDeferredCycleEnabled=rog;
            g_xinputPhysicalSourceLocked=true;g_xinputPhysicalSourceMask=1;g_xinputConnectedMask=1;
            const auto request=g_virtualStartProtection.admit("steamdeck",startProtectionClock);
            const auto deadline=startProtectionClock+g_virtualStartProtection.view(startProtectionClock).remainingMs;
            inputHostDeferredPhysicalHideArm(arm&&request.accepted,g_inputHostRunId,g_inputHostEpoch,
                currentPowerGeneration(),inputHostConfiguredPersona(),deadline,request.requestId,refreshRequired);
            return deadline;
        };
        const auto observe=[&](const std::string& variation){const auto p=pending();
            cases.back()["deferredStartHide"].push_back({{"variation",variation},{"hideCalls",hides()},
                {"hasPending",p.hasPending},{"token",p.token},{"pendingDeferred",p.episode.deferredStartHide},
                {"debtCurrent",current()},{"clock",startProtectionClock},{"events",fixtureEvents},
                {"hidePort",fixtureRogDeferredHideRecords},{"cycles",fixtureRogDeferredCycles},
                {"portQueries",fixtureRogDeferredPortQueries},{"trace",g_startEntrySeam.trace}});
        };
        if(row.family==YmccFamily::AsusRogAllyX)cases.back()["fieldCounterexample"]={
            {"name","114820-epoch3-4-ROG-source-pending-return-without-journal"},
            {"archiveSha256","08205ba9d182c981789a1a0765d2d518dd4e8c5a332fcaee84e32406c20ed43d"},
            {"nativeLines",json::array({517,518,799,801})},
            {"steamLineRanges",json::array({json::array({39687,39724}),json::array({39780,39803})})},
            {"oldGate","no-hide-journal-and-no-wake-hold"},{"offGuard","after-worker-decision/OFF"},
            {"actualStartArmCovered",false}};
        if(row.family==YmccFamily::AsusRogAllyX)cases.back()["refreshFieldCounterexample"]={
            {"name","131128-PID11164-epoch1-2-hide-readback-success-Steam-still-double"},
            {"archiveSha256","dc22b8e3448eb7409699f6812a2e20f13e56b464c2d43d1f0f5c71a25d4b3e0b"},
            {"consumerValidated",false},{"hardwareValidated",false},{"seamlessClaimed",false}};
        for(const char* reason:{"source-return-reconfirmed","xinput-connect"}){
            prep(false,rog?(std::strcmp(reason,"source-return-reconfirmed")==0?3ULL:4ULL):7ULL);
            // Same late-arrival ordering as the field failure, with no Start debt.
            g_xinputPhysicalSourceLocked=false;g_xinputPhysicalSourceMask=0;g_xinputConnectedMask=0;
            g_xinputPhysicalSourceLocked=true;g_xinputPhysicalSourceMask=1;g_xinputConnectedMask=1;
            inputHostQueueWakePhysicalHide(reason);
            check(!pending().hasPending&&depth()==0&&drained()&&
                detail("input-host-late-hide-decision").value("gate","")=="no-hide-journal-and-no-wake-hold",
                "real confirmed-source producer without Start debt or MSI authority cannot bypass no-journal gate");
        }
        inputHostRunQueuedLifecycleWork();check(hides()==0&&fixtureRogDeferredCycles.empty()&&drained(),"no-debt family source events dispatch no actual worker hide");
        observe("no-debt/both-confirmed-reasons");
        // VC-ROG-SDWake-20261104-212031: parameterize the original family row.
        // Real admission/owner/source/queue/worker bodies; only existing I/O leaves are inert.
        const auto wakeCheck=[&](bool ok,const std::string& name){check(ok,("ROG212031 "+name).c_str());};
        const auto orphanPrep=[&](const std::string& persona){
            prep(false,0);g_inputHostRunId.clear();g_realStickTest.virtualTargetPersona=persona;
            if(persona!="steamdeck"){
                // Independent parameter setup, before the request under observation.
                g_virtualStartProtection.~VirtualStartProtection();
                new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
                g_virtualStartProtection.admit(persona,startProtectionClock);
            }
            g_wakeHoldPhysicalUnhide=true;g_inputHostLifecycleWorkRequested=false;
            g_inputHostLifecycleWorkInFlight=false;g_shortcutRecordingActive=false;
            g_inputHostStartBlocked=false;g_inputHostFaultHoldsStart=false;g_inputHostTransportFault=false;
            return g_virtualStartProtection.view(startProtectionClock);
        };
        for(const std::string persona:{"steamdeck","dualsense-edge"}){
            const auto request=orphanPrep(persona);
            bool clean=false;{std::lock_guard<InputHostMutex> lock(g_inputHostMx);clean=inputHostOwnedCleanupProvenLocked();}
            wakeCheck(clean,"independent first-start setup has real settled ownership: "+persona);
            // GPD152301 also retires this exact empty first-ON hold. Keep the
            // armed/owned GPD negative below separate from this clean case.
            const bool retire=rog||row.family==YmccFamily::Gpd;
            wakeCheck(inputHostRetireUnownedRogWakeHoldForStart()==retire&&g_wakeHoldPhysicalUnhide.load()==!retire,
                "known ROG and GPD retire only unowned first-start holds: "+persona);
            const auto after=g_virtualStartProtection.view(startProtectionClock);
            wakeCheck(after.requestId==request.requestId&&after.persona==request.persona&&after.phase=="pending"&&
                after.remainingMs==request.remainingMs&&after.fallbackAttempts==0&&!g_inputHostProcess&&
                g_inputHostEpoch==0&&depth()==0&&drained()&&hides()==0&&fixtureRogDeferredCycles.empty()&&
                fixtureRogInitialDiscoveryReads==0&&g_startEntrySeam.trace.empty(),
                "hold admission preserves player deadline request fallback and creates no Host target scan or write: "+persona);
        }
        if(!rog)return;
        for(const std::string boundary:{"live-Host","epoch","journal-debt","expired","OFF","release",
                "wakePending","requested","inflight","return","recovery","paused","sleep","MSI","GPD"}){
            const auto request=orphanPrep("steamdeck");
            if(boundary=="live-Host")g_inputHostProcess=wakeHost.handle;
            else if(boundary=="epoch")g_inputHostEpoch=g_inputHostEpochMirror=1;
            else if(boundary=="journal-debt")fixtureRogDeferredSeedJournal("ROG212031-owned-return");
            else if(boundary=="expired")startProtectionClock+=request.remainingMs;
            else if(boundary=="OFF")g_realStickTest.virtualTargetEnabled=false;
            else if(boundary=="release")g_physicalReleaseWindowNeutral=true;
            else if(boundary=="wakePending")g_wakeRescanRequested=true;
            else if(boundary=="requested")g_inputHostLifecycleWorkRequested=true;
            else if(boundary=="inflight")g_inputHostLifecycleWorkInFlight=true;
            else if(boundary=="return")g_inputHostSwitchExecutionReturnPending=true;
            else if(boundary=="recovery")g_inputHostSwitchRecoveryPending=true;
            else if(boundary=="paused")g_externalPriorityVirtualSuspended=true;
            else if(boundary=="sleep")g_powerLifecycle=PowerLifecycle::Suspended;
            else if(boundary=="MSI"){g_machineIdentity.family=YmccFamily::MsiClaw;
                g_machineIdentity.manufacturer="MICRO-STAR INTERNATIONAL CO., LTD.";g_machineIdentity.product="MS-1T91";}
            else {g_machineIdentity.family=YmccFamily::Gpd;g_machineIdentity.manufacturer="GPD";g_machineIdentity.product="G1617-01";}
            if(boundary=="GPD"){
                wakeCheck(inputHostRetireUnownedRogWakeHoldForStart()&&!g_wakeHoldPhysicalUnhide.load(),
                    "clean GPD first-start hold can retire with no native writer");
                g_wakeHoldPhysicalUnhide=true;
                g_msiNativeForegroundPowerHold=true;
            }
            const auto remaining=g_virtualStartProtection.view(startProtectionClock).remainingMs;
            const auto owned=g_hidHideVisibilityJournal.active;const auto host=g_inputHostProcess;
            wakeCheck(!inputHostRetireUnownedRogWakeHoldForStart()&&g_wakeHoldPhysicalUnhide.load()&&
                g_hidHideVisibilityJournal.active==owned&&g_inputHostProcess==host&&
                g_virtualStartProtection.view(startProtectionClock).requestId==request.requestId&&
                g_virtualStartProtection.view(startProtectionClock).remainingMs==remaining&&
                g_virtualStartProtection.view(startProtectionClock).fallbackAttempts==0&&
                hides()==0&&fixtureRogDeferredCycles.empty()&&fixtureRogInitialDiscoveryReads==0,
                "owned or inadmissible first-start hold stays protected without spending budget: "+boundary);
            if(boundary=="GPD")g_msiNativeForegroundPowerHold=false;
            if(g_inputHostProcess==wakeHost.handle)g_inputHostProcess=nullptr;
        }
        // The sampler owns this mutex on another thread: try_lock must report
        // busy even when the last published source mask would otherwise be live.
        struct SourceWriter {
            std::promise<void> acquired,release;std::thread thread;
            void lock(){auto gate=release.get_future();thread=std::thread([this,gate=std::move(gate)]()mutable{
                std::lock_guard<std::mutex> guard(g_gamepadReadMx);acquired.set_value();gate.wait();});
                acquired.get_future().get();}
            void unlock(){if(thread.joinable()){release.set_value();thread.join();}}
            ~SourceWriter(){unlock();}
        };
        const auto resumePrep=[&](){const auto deadline=prep(true);
            g_inputHostProcess=wakeHost.handle;g_inputHostHello=true;g_inputHostPrepared=true;
            g_inputHostBoundPowerGeneration=currentPowerGeneration();g_inputHostBoundPersona="steamdeck";
            g_shortcutRecordingActive=false;return deadline;};
        for(const std::string source:{"mask0","unlocked","busy"}){
            const auto deadline=resumePrep();const auto request=g_virtualStartProtection.view(startProtectionClock);
            const auto topology=g_xinputTopologyEpoch.load();SourceWriter writer;bool reached=false;
            inputHostQueueWakePhysicalHide("source-return-reconfirmed");const auto first=pending();
            fixtureLateHideDuringDecision=[&](){reached=true;
                if(source=="busy")writer.lock();
                else {std::lock_guard<std::mutex> guard(g_gamepadReadMx);
                    g_xinputPhysicalSourceLocked=source!="unlocked";g_xinputPhysicalSourceMask=0;g_xinputConnectedMask=source=="unlocked"?0:1;}};
            inputHostRunQueuedLifecycleWork();
            const std::string expected=source=="busy"?"physical-source-read-busy":
                (source=="unlocked"?"physical-source-unlocked":"physical-source-mask-not-live");
            wakeCheck(first.hasPending&&reached&&g_inputHostDeferredPhysicalHideSourcePending.load()&&
                detail("late-hide-complete").value("deferredStartContextReason","")==expected&&
                hides()==0&&fixtureRogDeferredCycles.empty()&&!inputHostLateHideEpisodeAlreadyCompleted(first.episode)&&
                !pending().hasPending&&depth()==0&&drained(),
                "worker-entry source refusal retains only original debt with zero Apply/cycle: "+source);
            const auto* reason=inputHostDeferredPhysicalHideSourceReason();
            inputHostCoordinatorLateSourceVisibilityTick(true,true);
            wakeCheck(reason&&std::string(reason)==expected&&depth()==0&&drained()&&
                g_inputHostDeferredPhysicalHideSourcePending.load()&&hides()==0&&fixtureRogDeferredCycles.empty(),
                "real source helper and coordinator refuse unavailable or sampler-owned source: "+source);
            writer.unlock();
            {std::lock_guard<std::mutex> guard(g_gamepadReadMx);g_xinputPhysicalSourceLocked=true;
                g_xinputPhysicalSourceMask=0;g_xinputConnectedMask=1;}
            inputHostCoordinatorLateSourceVisibilityTick(true,true);
            wakeCheck(depth()==0&&drained()&&g_inputHostDeferredPhysicalHideSourcePending.load()&&
                hides()==0&&fixtureRogDeferredCycles.empty()&&g_virtualStartProtection.view(startProtectionClock).phase=="pending",
                "fresh connected sample without physical mask cannot enqueue or prove hidden: "+source);
            {std::lock_guard<std::mutex> guard(g_gamepadReadMx);g_xinputPhysicalSourceMask=1;}
            ++startProtectionClock;inputHostCoordinatorLateSourceVisibilityTick(true,true);const auto resumed=pending();
            wakeCheck(resumed.hasPending&&resumed.token>first.token&&inputHostLateHideEpisodeEqual(resumed.episode,first.episode)&&
                depth()==1&&!g_inputHostDeferredPhysicalHideSourcePending.load()&&g_xinputTopologyEpoch.load()==topology&&
                g_virtualStartProtection.view(startProtectionClock).requestId==request.requestId&&
                g_virtualStartProtection.view(startProtectionClock).remainingMs+startProtectionClock==deadline&&
                g_virtualStartProtection.view(startProtectionClock).fallbackAttempts==0&&hides()==0&&fixtureRogDeferredCycles.empty()&&
                !inputHostLateHideEpisodeAlreadyCompleted(first.episode)&&
                detail("input-host-lifecycle-work-requested").value("trigger","")=="deferred-start-source-resumed",
                "real coordinator resumes same episode once without topology edge deadline refund or early success: "+source);
            inputHostCoordinatorLateSourceVisibilityTick(true,true);
            wakeCheck(depth()==1&&pending().token==resumed.token,"repeated BUS tick cannot duplicate resumed work: "+source);
            inputHostRunQueuedLifecycleWork();inputHostCoordinatorLateSourceVisibilityTick(true,true);inputHostRunQueuedLifecycleWork();
            wakeCheck(hides()==1&&fixtureRogDeferredCycles.size()==1&&fixtureRogDeferredHideRecords.size()==1&&
                inputHostLateHideEpisodeAlreadyCompleted(first.episode)&&!current()&&depth()==0&&drained()&&
                !g_inputHostDeferredPhysicalHideSourcePending.load()&&
                fixtureRogDeferredCycles[0].value("executionDeadline",0ULL)==deadline&&
                fixtureRogDeferredCycles[0].value("executionRequestId",0ULL)==request.requestId&&
                g_virtualStartProtection.view(startProtectionClock).remainingMs+startProtectionClock==deadline&&
                g_virtualStartProtection.view(startProtectionClock).fallbackAttempts==0,
                "real worker performs one original hide and owned refresh; later BUS adds no work: "+source);
            observe("ROG212031/source-resume/"+source);
        }
        for(const std::string boundary:{"expired","OFF","old-Host","old-run","old-power","sleep","release"}){
            const auto deadline=resumePrep();inputHostQueueWakePhysicalHide("source-return-reconfirmed");const auto first=pending();
            fixtureLateHideDuringDecision=[](){std::lock_guard<std::mutex> guard(g_gamepadReadMx);g_xinputPhysicalSourceMask=0;};
            inputHostRunQueuedLifecycleWork();
            wakeCheck(g_inputHostDeferredPhysicalHideSourcePending.load()&&hides()==0&&fixtureRogDeferredCycles.empty(),
                "cancellation boundary starts with actual worker-entry source debt: "+boundary);
            {std::lock_guard<std::mutex> guard(g_gamepadReadMx);g_xinputPhysicalSourceMask=1;}
            if(boundary=="expired")startProtectionClock=deadline;
            else if(boundary=="OFF")g_realStickTest.virtualTargetEnabled=false;
            else if(boundary=="old-Host"){++g_inputHostEpoch;g_inputHostEpochMirror=g_inputHostEpoch;}
            else if(boundary=="old-run")g_inputHostRunId+="-replacement";
            else if(boundary=="old-power")g_powerGeneration.fetch_add(1,std::memory_order_acq_rel);
            else if(boundary=="sleep")g_powerLifecycle=PowerLifecycle::Suspended;
            else g_physicalReleaseWindowNeutral=true;
            inputHostCoordinatorLateSourceVisibilityTick(true,true);inputHostRunQueuedLifecycleWork();
            wakeCheck(depth()==0&&drained()&&hides()==0&&fixtureRogDeferredCycles.empty()&&
                !inputHostLateHideEpisodeAlreadyCompleted(first.episode)&&
                g_virtualStartProtection.view(startProtectionClock).fallbackAttempts==0,
                "real coordinator refuses source continuation across retired or paused context: "+boundary);
            if(boundary!="sleep"&&boundary!="release")wakeCheck(!g_inputHostDeferredPhysicalHideSourcePending.load(),
                "retired source continuation flag is cancelled rather than revived: "+boundary);
            observe("ROG212031/source-cancel/"+boundary);
        }
        resumePrep();inputHostQueueWakePhysicalHide("source-return-reconfirmed");const auto successful=pending();inputHostRunQueuedLifecycleWork();
        inputHostCoordinatorLateSourceVisibilityTick(true,true);inputHostRunQueuedLifecycleWork();
        wakeCheck(successful.hasPending&&inputHostLateHideEpisodeAlreadyCompleted(successful.episode)&&
            hides()==1&&fixtureRogDeferredCycles.size()==1&&depth()==0&&drained()&&
            !g_inputHostDeferredPhysicalHideSourcePending.load(),"original source success never acquires a new continuation");
        cases.back()["startWakeFieldEvidence"]={{"name","VC-ROG-SDWake-20261104-212031"},
            {"actualAdmissionCoordinatorAndWorker",true},{"hardwareValidated",false}};
        // 003611 req3/7: configuration completed, then the real sampler owns
        // the source mutex in the transaction/refresh path. Keep the original
        // family rows and all 212031 assertions; only existing I/O leaves inject.
        const auto transactionFirstAssertion=assertionTrace.size();
        InputHostLateHideEpisodeKey transactionEpisode;
        const auto transactionCheck=[&](bool ok,const std::string& label){check(ok,("ROG003611 "+label).c_str());};
        const auto transactionObserve=[&](const std::string& variation){const auto p=pending();
            const auto request=g_virtualStartProtection.view(startProtectionClock);
            cases.back()["transactionSourceContinuation"].push_back({{"variation",variation},
                {"debt",fixtureRogDeferredDebtState()},{"pending",p.hasPending},{"token",p.token},
                {"queueDepth",depth()},{"drained",drained()},{"episodeCompleted",inputHostLateHideEpisodeAlreadyCompleted(transactionEpisode)},
                {"hideCalls",hides()},{"hidePort",fixtureRogDeferredHideRecords},{"snapshots",fixtureRogDeferredSnapshots},
                {"issueGuards",fixtureRogDeferredIssueGuards},{"cycles",fixtureRogDeferredCycles},
                {"requestId",request.requestId},{"remainingMs",request.remainingMs},{"clock",startProtectionClock},
                {"fallbackAttempts",request.fallbackAttempts},{"transportFault",g_inputHostTransportFault},
                {"topology",g_xinputTopologyEpoch.load()},{"events",fixtureEvents},{"trace",g_startEntrySeam.trace}});
        };
        const auto restoreSource=[](){std::lock_guard<std::mutex> guard(g_gamepadReadMx);
            g_xinputPhysicalSourceLocked=true;g_xinputPhysicalSourceMask=g_xinputConnectedMask=1;};
        const auto beginTransaction=[&](){const auto deadline=resumePrep();
            inputHostQueueWakePhysicalHide("source-return-reconfirmed");const auto queued=pending();transactionEpisode=queued.episode;
            return std::make_pair(deadline,queued);};
        for(const std::string stage:{"after-Apply","snapshot-return","after-configuration","before-issue"}){
            const auto begun=beginTransaction();const auto deadline=begun.first;const auto first=begun.second;
            const auto request=g_virtualStartProtection.view(startProtectionClock);
            const auto topology=g_xinputTopologyEpoch.load();const auto run=g_inputHostRunId;const auto host=g_inputHostEpoch;
            SourceWriter writer;bool reached=false,configurationWasReady=false;
            const auto interrupt=[&](){reached=true;configurationWasReady=fixtureRogDeferredDebtState().value("configurationReady",false);writer.lock();};
            if(stage=="after-Apply")fixtureRogDeferredAfterHide=interrupt;
            else if(stage=="snapshot-return")fixtureRogPartialDuringSnapshot=[&](unsigned read){if(read==1)interrupt();};
            else if(stage=="after-configuration")fixtureRogDeferredPortCallback=interrupt;
            else fixtureRogDeferredBeforeCycleIssue=interrupt;
            inputHostRunQueuedLifecycleWork();const auto held=fixtureRogDeferredDebtState();
            transactionCheck(first.hasPending&&reached&&hides()==1&&fixtureRogDeferredHideRecords.size()==1&&
                held.value("configurationApplied",false)&&!held.value("refreshAttempted",true)&&
                held.value("sourcePending",false)&&fixtureRogDeferredCycles.empty()&&
                !inputHostLateHideEpisodeAlreadyCompleted(first.episode)&&!pending().hasPending&&depth()==0&&drained()&&
                detail("late-hide-complete").value("configurationApplied",false)&&
                !detail("late-hide-complete").value("rootRefreshMayHaveIssued",true)&&
                !detail("late-hide-complete").value("ordinaryContinuationRetired",true)&&
                detail("late-hide-complete").value("deferredContextPhase","")=="transaction-or-refresh"&&
                detail("late-hide-complete").value("deferredStartContextReason","")=="physical-source-read-busy",
                "transaction source busy retains Apply progress without completion or issue: "+stage);
            if(stage=="after-configuration" || stage=="before-issue")transactionCheck(configurationWasReady&&
                held.value("configurationReady",false)&&held.value("configurationTargetCount",0u)==2&&
                held.value("configurationPhysicalIdentity","")==g_hidHideVisibilityJournal.physical.physicalIdentity&&
                hidHideUpper(held.value("configurationRoot",""))==hidHideUpper(fixtureRogDeferredRoot()),
                "completed snapshot retains exact physical identity root and two targets before source busy: "+stage);
            if(stage=="before-issue")transactionCheck(fixtureRogDeferredIssueGuards.size()==1&&
                !fixtureRogDeferredIssueGuards[0].value("admitted",true)&&
                fixtureRogDeferredIssueGuards[0].value("issueActive",false)&&
                fixtureRogDeferredIssueGuards[0].value("contextReason","")=="physical-source-read-busy"&&
                !g_inputHostTransportFault,
                "real final reserve guard refuses dispatch with unspent quota and no transport fault");
            transactionObserve(stage+"/source-held");
            inputHostCoordinatorLateSourceVisibilityTick(true,true);
            transactionCheck(depth()==0&&drained()&&g_inputHostDeferredPhysicalHideSourcePending.load()&&
                hides()==1&&fixtureRogDeferredCycles.empty(),"BUS cannot resume while the actual sampler lock is held: "+stage);
            writer.unlock();fixtureRogPartialDuringSnapshot={};restoreSource();++startProtectionClock;
            inputHostCoordinatorLateSourceVisibilityTick(true,true);const auto resumed=pending();
            transactionCheck(resumed.hasPending&&resumed.token>first.token&&
                inputHostLateHideEpisodeEqual(resumed.episode,first.episode)&&depth()==1&&
                g_xinputTopologyEpoch.load()==topology&&g_inputHostEpoch==host&&g_inputHostRunId==run&&
                g_inputHostProcess==wakeHost.handle&&g_virtualStartProtection.view(startProtectionClock).requestId==request.requestId&&
                g_virtualStartProtection.view(startProtectionClock).remainingMs+startProtectionClock==deadline&&
                g_virtualStartProtection.view(startProtectionClock).fallbackAttempts==0,
                "source-ready BUS resumes same owner episode and original deadline without topology or fallback: "+stage);
            inputHostCoordinatorLateSourceVisibilityTick(true,true);
            transactionCheck(depth()==1&&pending().token==resumed.token,"repeated ready BUS coalesces the same continuation: "+stage);
            inputHostRunQueuedLifecycleWork();inputHostCoordinatorLateSourceVisibilityTick(true,true);inputHostRunQueuedLifecycleWork();
            transactionCheck(hides()==1&&fixtureRogDeferredHideRecords.size()==1&&fixtureRogDeferredCycles.size()==1&&
                inputHostLateHideEpisodeAlreadyCompleted(first.episode)&&!current()&&depth()==0&&drained()&&
                !g_inputHostDeferredPhysicalHideSourcePending.load()&&fixtureRogDeferredSnapshots.size()>=1&&
                fixtureRogDeferredCycles[0].value("root","")==fixtureRogDeferredRoot()&&
                fixtureRogDeferredCycles[0].value("issueGuardAdmitted",false)&&
                fixtureRogDeferredCycles[0].value("executionDeadline",0ULL)==deadline&&
                fixtureRogDeferredCycles[0].value("executionRequestId",0ULL)==request.requestId&&
                g_inputHostProcess==wakeHost.handle&&g_inputHostEpoch==host&&g_inputHostRunId==run&&
                g_virtualStartProtection.view(startProtectionClock).remainingMs+startProtectionClock==deadline&&
                g_virtualStartProtection.view(startProtectionClock).fallbackAttempts==0,
                "real resumed worker only revalidates configuration and issues one owned root refresh without Apply: "+stage);
            transactionObserve(stage+"/resumed");
        }
        // The same last issue guard must also reject an unlocked or absent source.
        for(const std::string source:{"unlocked","mask0"}){
            const auto begun=beginTransaction();bool reached=false;
            fixtureRogDeferredBeforeCycleIssue=[&](){reached=true;std::lock_guard<std::mutex> guard(g_gamepadReadMx);
                g_xinputPhysicalSourceLocked=source!="unlocked";g_xinputPhysicalSourceMask=0;};
            inputHostRunQueuedLifecycleWork();const auto held=fixtureRogDeferredDebtState();
            transactionCheck(reached&&hides()==1&&held.value("configurationApplied",false)&&held.value("configurationReady",false)&&
                held.value("sourcePending",false)&&!held.value("refreshAttempted",true)&&fixtureRogDeferredCycles.empty()&&
                fixtureRogDeferredIssueGuards.size()==1&&!fixtureRogDeferredIssueGuards[0].value("admitted",true)&&
                !inputHostLateHideEpisodeAlreadyCompleted(begun.second.episode)&&!g_inputHostTransportFault,
                "final issue source loss does not dispatch consume quota or fault transport: "+source);
            transactionObserve("before-issue/"+source+"/refused");
            restoreSource();inputHostCoordinatorLateSourceVisibilityTick(true,true);inputHostRunQueuedLifecycleWork();
            transactionCheck(hides()==1&&fixtureRogDeferredCycles.size()==1&&
                inputHostLateHideEpisodeAlreadyCompleted(begun.second.episode)&&
                fixtureRogDeferredCycles[0].value("executionDeadline",0ULL)==begun.first&&
                g_virtualStartProtection.view(startProtectionClock).fallbackAttempts==0,
                "same source recovers its first issue using retained configuration: "+source);
            transactionObserve("before-issue/"+source+"/resumed");
        }
        // Apply acceptance is progress only. UNKNOWN or an incomplete list has
        // no source-refusal receipt and cannot authorize an owned refresh.
        for(const std::string shape:{"unknown","invalid","child-only","root-only","cloak-off","app-missing","inverse-unknown","inverse-on"}){
            const auto begun=beginTransaction();fixtureRogPartialShape=shape;inputHostRunQueuedLifecycleWork();
            const auto held=fixtureRogDeferredDebtState();
            transactionCheck(hides()==1&&held.value("configurationApplied",false)&&!held.value("configurationReady",true)&&
                !held.value("sourcePending",true)&&!held.value("refreshAttempted",true)&&
                !fixtureRogDeferredSnapshots.empty()&&fixtureRogDeferredCycles.empty()&&fixtureRogDeferredIssueGuards.empty()&&
                !inputHostLateHideEpisodeAlreadyCompleted(begun.second.episode)&&drained(),
                "Apply success with partial or UNKNOWN readback cannot masquerade as configuration or source pending: "+shape);
            inputHostCoordinatorLateSourceVisibilityTick(true,true);inputHostRunQueuedLifecycleWork();
            transactionCheck(hides()==1&&fixtureRogDeferredCycles.empty()&&depth()==0&&drained()&&
                !inputHostLateHideEpisodeAlreadyCompleted(begun.second.episode),
                "unchanged BUS does not turn unknown configuration into a source continuation: "+shape);
            transactionObserve("configuration-unproven/"+shape);
        }
        // Even a previously complete configuration is re-read on resume. The
        // remembered stage cannot skip a later missing or UNKNOWN driver list.
        for(const std::string shape:{"unknown","child-only","root-only","cloak-off","app-missing","inverse-unknown"}){
            const auto begun=beginTransaction();SourceWriter writer;bool reached=false;
            fixtureRogDeferredPortCallback=[&](){reached=true;writer.lock();};inputHostRunQueuedLifecycleWork();
            transactionCheck(reached&&fixtureRogDeferredDebtState().value("configurationReady",false)&&
                g_inputHostDeferredPhysicalHideSourcePending.load()&&hides()==1&&fixtureRogDeferredCycles.empty(),
                "later bad readback starts after a real complete configuration and source refusal: "+shape);
            writer.unlock();restoreSource();fixtureRogPartialShape=shape;
            const auto reads=fixtureRogDeferredSnapshots.size();inputHostCoordinatorLateSourceVisibilityTick(true,true);inputHostRunQueuedLifecycleWork();
            transactionCheck(hides()==1&&fixtureRogDeferredSnapshots.size()>reads&&fixtureRogDeferredCycles.empty()&&
                fixtureRogDeferredIssueGuards.empty()&&!inputHostLateHideEpisodeAlreadyCompleted(begun.second.episode)&&
                !g_inputHostDeferredPhysicalHideSourcePending.load()&&
                g_virtualStartProtection.view(startProtectionClock).remainingMs+startProtectionClock==begun.first&&
                g_virtualStartProtection.view(startProtectionClock).fallbackAttempts==0,
                "resume re-reads driver state without re-Apply or refresh when configuration is now unproven: "+shape);
            transactionObserve("configuration-revalidation/"+shape);
        }
        for(const std::string boundary:{"wrong-root","wrong-identity","wrong-journal","unowned-root","unowned-child",
                "wrong-request","old-Host","old-run","old-power","OFF","expired"}){
            const auto begun=beginTransaction();SourceWriter writer;bool reached=false;
            fixtureRogDeferredPortCallback=[&](){reached=true;writer.lock();};inputHostRunQueuedLifecycleWork();
            transactionCheck(reached&&hides()==1&&fixtureRogDeferredDebtState().value("configurationReady",false)&&
                g_inputHostDeferredPhysicalHideSourcePending.load()&&fixtureRogDeferredCycles.empty(),
                "owner boundary starts from real applied readback and unissued source wait: "+boundary);
            writer.unlock();restoreSource();auto& journal=g_hidHideVisibilityJournal;
            if(boundary=="wrong-root"){
                journal.physical.baseContainerDeviceInstanceId+="_OTHER";journal.physicalSources={journal.physical};
                journal.hiddenByUs={U2W(journal.physical.deviceInstanceId),U2W(journal.physical.baseContainerDeviceInstanceId)};
            }else if(boundary=="wrong-identity"){
                journal.physical.physicalIdentity+="_OTHER";journal.physicalSources={journal.physical};
            }else if(boundary=="wrong-journal")journal.transactionId+="-other-owner";
            else if(boundary=="unowned-root")journal.hiddenByUs={U2W(journal.physical.deviceInstanceId)};
            else if(boundary=="unowned-child")journal.hiddenByUs={U2W(journal.physical.baseContainerDeviceInstanceId)};
            else if(boundary=="wrong-request"){
                const auto old=g_virtualStartProtection.view(startProtectionClock).requestId;
                const bool cancelled=g_virtualStartProtection.cancel(startProtectionClock);
                startProtectionClock+=ymcc::VirtualStartProtection::settleMs;
                const auto next=g_virtualStartProtection.admit("steamdeck",startProtectionClock);
                if(!cancelled || !next.accepted || next.requestId==old)throw std::logic_error("ROG003611-wrong-request-not-established");
            }else if(boundary=="old-Host"){++g_inputHostEpoch;g_inputHostEpochMirror=g_inputHostEpoch;}
            else if(boundary=="old-run")g_inputHostRunId+="-replacement";
            else if(boundary=="old-power")g_powerGeneration.fetch_add(1,std::memory_order_acq_rel);
            else if(boundary=="OFF")g_realStickTest.virtualTargetEnabled=false;
            else startProtectionClock=begun.first;
            inputHostCoordinatorLateSourceVisibilityTick(true,true);inputHostRunQueuedLifecycleWork();
            transactionCheck(hides()==1&&fixtureRogDeferredCycles.empty()&&fixtureRogDeferredIssueGuards.empty()&&
                !inputHostLateHideEpisodeAlreadyCompleted(begun.second.episode)&&
                !g_inputHostDeferredPhysicalHideSourcePending.load()&&depth()==0&&drained()&&
                g_virtualStartProtection.view(startProtectionClock).fallbackAttempts==0,
                "remembered configuration cannot authorize refresh or new Apply across exact owner boundary: "+boundary);
            transactionObserve("retired-configuration/"+boundary);
        }
        // Retire intent at the final leaf too, after all root/topology queries.
        for(const std::string boundary:{"expired","OFF","old-power","cancelled-request","wrong-request"}){
            const auto begun=beginTransaction();bool reached=false,mutationEstablished=false;
            const auto originalRequest=g_virtualStartProtection.view(startProtectionClock).requestId;
            fixtureRogDeferredBeforeCycleIssue=[&](){reached=true;
                if(boundary=="expired"){startProtectionClock=begun.first;mutationEstablished=true;}
                else if(boundary=="OFF"){g_realStickTest.virtualTargetEnabled=false;mutationEstablished=true;}
                else if(boundary=="old-power"){g_powerGeneration.fetch_add(1,std::memory_order_acq_rel);mutationEstablished=true;}
                else {
                    const bool cancelled=g_virtualStartProtection.cancel(startProtectionClock);
                    if(boundary=="cancelled-request"){
                        const auto view=g_virtualStartProtection.view(startProtectionClock);
                        mutationEstablished=cancelled&&view.requestId==originalRequest&&view.phase=="cancelled"&&view.locked;
                    }else{
                        startProtectionClock+=ymcc::VirtualStartProtection::settleMs;
                        const auto next=g_virtualStartProtection.admit("steamdeck",startProtectionClock);
                        mutationEstablished=cancelled&&next.accepted&&next.requestId!=originalRequest;
                    }
                }};
            inputHostRunQueuedLifecycleWork();const auto held=fixtureRogDeferredDebtState();
            transactionCheck(reached&&mutationEstablished&&hides()==1&&fixtureRogDeferredCycles.empty()&&fixtureRogDeferredIssueGuards.size()==1&&
                !fixtureRogDeferredIssueGuards[0].value("admitted",true)&&!held.value("refreshAttempted",true)&&
                !held.value("sourcePending",true)&&!inputHostLateHideEpisodeAlreadyCompleted(begun.second.episode)&&
                !g_inputHostTransportFault&&g_virtualStartProtection.view(startProtectionClock).fallbackAttempts==0,
                "real final reserve rejects retired intent with no dispatch quota or false transport fault: "+boundary);
            transactionObserve("before-issue/"+boundary);
        }
        // A failed/unknown ACK has already issued. Source loss caused by that
        // issue cannot acquire a source continuation or replenish its quota.
        for(const std::string result:{"failure","unknown","success"}){
            const auto begun=beginTransaction();const auto topology=g_xinputTopologyEpoch.load();
            fixtureRogDeferredCycleResult=result;bool sourceDropped=false;
            fixtureRogDeferredCycleCallback=[&](){sourceDropped=true;std::lock_guard<std::mutex> guard(g_gamepadReadMx);
                g_xinputPhysicalSourceLocked=false;g_xinputPhysicalSourceMask=g_xinputConnectedMask=0;};
            inputHostRunQueuedLifecycleWork();const auto issued=fixtureRogDeferredDebtState();
            transactionCheck(sourceDropped&&hides()==1&&fixtureRogDeferredCycles.size()==1&&fixtureRogDeferredIssueGuards.size()==1&&
                fixtureRogDeferredIssueGuards[0].value("admitted",false)&&fixtureRogDeferredCycles[0].value("issueGuardAdmitted",false)&&
                !g_inputHostDeferredPhysicalHideSourcePending.load()&&
                inputHostLateHideEpisodeAlreadyCompleted(begun.second.episode)==(result=="success")&&
                (result=="success" || issued.value("refreshAttempted",false)),
                "actual issue followed by source loss is completed only by positive ACK and is never source-pending: "+result);
            inputHostCoordinatorLateSourceVisibilityTick(true,true);inputHostRunQueuedLifecycleWork();restoreSource();
            inputHostCoordinatorLateSourceVisibilityTick(true,true);inputHostRunQueuedLifecycleWork();
            if(result!="success"){inputHostQueueWakePhysicalHide("source-return-reconfirmed");inputHostRunQueuedLifecycleWork();}
            transactionCheck(hides()==1&&fixtureRogDeferredCycles.size()==1&&fixtureRogDeferredIssueGuards.size()==1&&
                !g_inputHostDeferredPhysicalHideSourcePending.load()&&g_xinputTopologyEpoch.load()==topology&&depth()==0&&drained()&&
                inputHostLateHideEpisodeAlreadyCompleted(begun.second.episode)==(result=="success")&&
                g_virtualStartProtection.view(startProtectionClock).remainingMs+startProtectionClock==begun.first&&
                g_virtualStartProtection.view(startProtectionClock).fallbackAttempts==0,
                "offline then ready BUS and repeated notification cannot re-Apply or reissue an already dispatched refresh: "+result);
            transactionObserve("issued-ACK/"+result);
        }
        json transactionAssertions=json::array();unsigned transactionFailures=0;
        for(auto i=transactionFirstAssertion;i<assertionTrace.size();++i){transactionAssertions.push_back(assertionTrace[i]);
            if(!assertionTrace[i].value("passed",false))++transactionFailures;}
        cases.back()["transactionSourceCoverage"]={{"fieldEvidence","VC-ROG-SDLeak-20261105-003611"},
            {"checks",transactionAssertions.size()},{"failed",transactionFailures},{"assertions",transactionAssertions},
            {"actualWorkerSourceCoordinatorAndReserveHelper",true},{"snapshotAndDispatchIoInert",true},{"hardwareValidated",false}};
        for(const char* reason:{"source-return-reconfirmed","xinput-connect"}){
            const auto deadline=prep(true,std::strcmp(reason,"source-return-reconfirmed")==0?3ULL:4ULL);
            g_xinputPhysicalSourceLocked=false;g_xinputPhysicalSourceMask=0;g_xinputConnectedMask=0;
            inputHostQueueWakePhysicalHide(reason);
            check(!pending().hasPending&&depth()==0&&hides()==0&&current(),
                "initial source-pending event cannot spend ROG Start debt before the exact source is live and locked");
            g_xinputPhysicalSourceLocked=true;g_xinputPhysicalSourceMask=1;g_xinputConnectedMask=1;
            inputHostQueueWakePhysicalHide(reason);const auto first=pending();
            check(nativeForegroundProfile()==ymcc::nativeForeground::Profile::Rog&&first.hasPending&&first.token>0&&
                first.episode.deferredStartHide&&!first.episode.managedMsiRoute&&first.episode.recordGen==0&&
                first.episode.hostGen==g_inputHostEpoch&&first.episode.runId==g_inputHostRunId&&depth()==1&&
                !g_hidHideVisibilityJournal.active&&!g_wakeHoldPhysicalUnhide.load()&&current(),
                "real ROG event producer commits exact deferred Host episode without journal or MSI authority");
            ++startProtectionClock;inputHostQueueWakePhysicalHide("xinput-connect");const auto repeated=pending();
            check(repeated.hasPending&&repeated.token==first.token&&repeated.firstTick==first.firstTick&&depth()==1&&
                !inputHostDeferredPhysicalHideCurrent(g_inputHostEpoch,g_inputHostRunId,currentPowerGeneration(),inputHostConfiguredPersona(),deadline),
                "duplicate confirmed source preserves one token first tick and original absolute deadline");
            inputHostRunQueuedLifecycleWork();
            check(hides()==1&&inputHostLateHideEpisodeAlreadyCompleted(first.episode)&&!pending().hasPending&&!current()&&drained(),
                "actual ROG worker hides late source once completes original episode and clears Start debt");
            const auto cycleCount=fixtureRogDeferredCycles.size();
            const auto hideAt=std::find(g_startEntrySeam.trace.begin(),g_startEntrySeam.trace.end(),"hidhide-apply");
            const auto cycleAt=std::find(g_startEntrySeam.trace.begin(),g_startEntrySeam.trace.end(),"hidhide-cycle:deferred-start-hide");
            check(cycleCount==1&&hideAt<cycleAt&&cycleAt!=g_startEntrySeam.trace.end()&&
                fixtureRogDeferredCycles[0].value("root","")==fixtureRogDeferredRoot()&&
                fixtureRogDeferredCycles[0].value("phase","")=="deferred-start-hide"&&
                fixtureRogDeferredCycles[0].value("budgetMs",0)==5000&&
                fixtureRogDeferredCycles[0].value("executionDeadline",0ULL)==deadline&&
                fixtureRogDeferredCycles[0].value("executionRequestId",0ULL)>0&&
                fixtureRogDeferredCycles[0].value("executionRequestId",0ULL)==fixtureRogDeferredCycles[0].value("requestId",0ULL)&&
                fixtureRogDeferredCycles[0].value("executionPower",0ULL)==currentPowerGeneration()&&
                fixtureRogDeferredHideRecords.size()==1&&!fixtureRogDeferredHideRecords[0].value("powerCycle",true),
                (std::string("ROG131128 first hide(false) precedes exactly one bounded owned-root cycle: ")+reason).c_str());
            check(detail("late-hide-complete").value("deferredRefreshOutcome","")=="owned-root-refreshed"&&
                detail("hidhide.p-hid-late-attempt").value("powerCycle",false)&&
                !detail("hidhide.p-hid-late-attempt").value("hideTransactionPowerCycle",true),
                (std::string("ROG131128 applied receipt requires refresh ACK not only hide readback: ")+reason).c_str());
            inputHostQueueWakePhysicalHide(reason);inputHostRunQueuedLifecycleWork();
            check(hides()==2&&fixtureRogDeferredCycles.size()==cycleCount&&depth()==0&&drained(),
                "consumed Start debt leaves ordinary journal reconnect hide without another cycle");
            observe(std::string("confirmed-return/")+reason);
        }
        if(row.family==YmccFamily::AsusRogAllyX){
            enum class End{Off,CaptureOff,Host,Run,Persona,Power,Deadline,Release,Exit,Unlocked,Absent,Cleared,PowerRevoked};
            struct Boundary{const char* name;End value;};
            const Boundary boundaries[]={{"OFF",End::Off},{"capture-OFF",End::CaptureOff},{"Host",End::Host},
                {"run",End::Run},{"persona",End::Persona},{"power",End::Power},{"original-deadline",End::Deadline},
                {"release",End::Release},{"exit",End::Exit},{"unlocked-source",End::Unlocked},
                {"absent-source",End::Absent},{"cleared-debt",End::Cleared},{"power-revoked",End::PowerRevoked}};
            const auto invalidate=[](End e,unsigned long long deadline){switch(e){
                case End::Off:g_realStickTest.virtualTargetEnabled=false;break;
                case End::CaptureOff:g_realStickTest.enabled=false;break;
                case End::Host:++g_inputHostEpoch;g_inputHostEpochMirror=g_inputHostEpoch;break;
                case End::Run:g_inputHostRunId+="-replacement";break;
                case End::Persona:g_realStickTest.virtualTargetPersona="dualsense-edge";break;
                case End::Power:g_powerGeneration.fetch_add(1,std::memory_order_acq_rel);break;
                case End::Deadline:startProtectionClock=deadline;break;
                case End::Release:g_physicalReleaseWindowNeutral=true;break;
                case End::Exit:g_inputHostExitFence=true;break;
                case End::Unlocked:g_xinputPhysicalSourceLocked=false;break;
                case End::Absent:g_xinputConnectedMask=0;break;
                case End::Cleared:inputHostDeferredPhysicalHideClear();break;
                case End::PowerRevoked:g_inputHostPowerAdmissionRevoked=true;break;
            }};
            for(const auto& boundary:boundaries){
                // Power revocation is an execution guard, not a new promise
                // that the existing event producer suppresses its notification.
                if(boundary.value!=End::PowerRevoked){
                    const auto deadline=prep(true);invalidate(boundary.value,deadline);
                    inputHostQueueWakePhysicalHide("source-return-reconfirmed");inputHostRunQueuedLifecycleWork();
                    check(!pending().hasPending&&depth()==0&&hides()==0&&fixtureRogDeferredCycles.empty()&&drained(),
                        (std::string("real deferred producer rejects invalid context before publication: ")+boundary.name).c_str());
                    observe(std::string("before-producer/")+boundary.name);
                }
                const auto deadline=prep(true);inputHostQueueWakePhysicalHide("source-return-reconfirmed");const auto queued=pending();
                check(queued.hasPending&&queued.episode.deferredStartHide&&depth()==1,
                    (std::string("actual producer queues debt before final context invalidation: ")+boundary.name).c_str());
                bool injected=false;fixtureLateHideDuringDecision=[&](){injected=true;invalidate(boundary.value,deadline);};
                inputHostRunQueuedLifecycleWork();const auto completed=detail("late-hide-complete");
                check(injected&&hides()==0&&fixtureRogDeferredCycles.empty()&&!inputHostLateHideEpisodeAlreadyCompleted(queued.episode)&&drained()&&
                    (boundary.value==End::Off?
                        completed.value("outcome","")=="skipped"&&completed.value("decision","")=="skipped-gate"&&
                        completed.value("gate","")=="virtual-target-not-enabled":
                        completed.value("outcome","")=="refused-deferred-start-context"&&
                        !completed.value("deferredStartContextCurrent",true)),
                    (std::string("actual worker final gate refuses stale deferred context without hide or completion: ")+boundary.name).c_str());
                observe(std::string("after-worker-decision/")+boundary.name);
            }
            prep(true);inputHostQueueWakePhysicalHide("wake-physical-return");inputHostRunQueuedLifecycleWork();
            check(!pending().hasPending&&depth()==0&&hides()==0&&current()&&drained(),
                "unknown source reason cannot consume an otherwise current deferred Start responsibility");
            observe("unknown-source-reason");
            // Transaction-stage delay counterexamples: execute the actual
            // durable-context and pipe/CLI admission predicates after injecting
            // invalidation. No real slow query, reservePath, pipe or CLI runs.
            for(const char* stage:{"after-query","after-durable-reservation"})
                for(const auto end:{End::Off,End::Host,End::Power,End::Persona,End::Deadline}) {
                    const auto deadline=prep(true);
                    InputHostDeferredPhysicalHide debt;
                    {std::lock_guard<std::mutex> guard(g_inputHostDeferredPhysicalHideMx);debt=g_inputHostDeferredPhysicalHide;}
                    const auto priorScope=t_inputHostDeferredPhysicalHideWrite;
                    const auto priorDeadline=g_inputHostSwitchRecoveryStartDeadline;
                    t_inputHostDeferredPhysicalHideWrite=&debt;
                    g_inputHostSwitchRecoveryStartDeadline=deadline;
                    check(inputHostDeferredPhysicalHideWriteCurrent() && inputHostFrameSubmissionMayIssue(nullptr) &&
                        ymcc::inputHost::targetReturnRuntime::contextCurrent() &&
                        inputHostRequestHasExecutionDeadline("HIDHIDE_QUERY") &&
                        inputHostRequestHasExecutionDeadline("HIDHIDE_HIDE") &&
                        inputHostRequestHasExecutionDeadline("HIDHIDE_CYCLE"),
                        "same original debt reaches transaction predicates with original query/write deadline");
                    invalidate(end,deadline);
                    check(!ymcc::inputHost::targetReturnRuntime::contextCurrent(),
                        "delayed query or durable commit cannot reserve/adopt hide with retired debt");
                    // Match inputHostRequestPreparedLocked's per-command
                    // hardware scope, including the release-only exception.
                    const auto requestCurrent=[](const char* command,json* out,const char* phase){
                        const InputHostRequestPowerScope scope(t_inputHostRequestPower,
                            inputHostRequestNeedsHardwarePower(command,json::object()));
                        return inputHostFrameSubmissionRequestCurrent(command,out,phase);
                    };
                    json response;
                    check(!requestCurrent("HIDHIDE_HIDE",&response,"delayed-hide-write") &&
                        response.value("status","")=="visibility-context-retired" &&
                        !response.value("deviceWriteAttempted",true),
                        "actual final pipe admission rejects retired debt before issuing hide");
                    json cycleResponse,unhideResponse;
                    check(!requestCurrent("HIDHIDE_CYCLE",&cycleResponse,"delayed-cycle-write") &&
                        cycleResponse.value("status","")=="visibility-context-retired" &&
                        !cycleResponse.value("deviceWriteAttempted",true) &&
                        requestCurrent("HIDHIDE_UNHIDE",&unhideResponse,"owned-unhide") &&
                        fixtureRogDeferredCycles.empty(),
                        "actual CYCLE RequestCurrent rejects retired debt while owned UNHIDE remains permitted");
                    check(!inputHostFrameSubmissionMayIssue(nullptr),
                        "actual transport issue guard rejects retired debt after buffer and event preparation");
                    check(!inputHostHidHideApplyViaPipeImpl(L"hide",L"HID_TEST_OWNED",false),
                        "actual pipe dispatch entry cannot pass retired debt to its transport");
                    check(!inputHostDeferredPhysicalHideCliCurrent(L"--dev-hide HID_TEST_OWNED") &&
                        !inputHostDeferredPhysicalHideCliCurrent(L"--cloak-on") &&
                        !inputHostDeferredPhysicalHideCliCurrent(L"--app-reg offline-reader") &&
                        inputHostDeferredPhysicalHideCliCurrent(L"--dev-unhide HID_TEST_OWNED"),
                        "shared actual CLI admission forbids fallback hide but permits owned cleanup direction");
                    check(g_inputHostSwitchRecoveryStartDeadline==deadline && hides()==0 && forbiddenIo==0,
                        "delay invalidation never renews original deadline or issues external I/O");
                    t_inputHostDeferredPhysicalHideWrite=priorScope;
                    g_inputHostSwitchRecoveryStartDeadline=priorDeadline;
                    observe(std::string("transaction-stage/")+stage+"/"+std::to_string(static_cast<int>(end)));
                }
            prep(true);g_startEntrySeam.hidHideApplyResult=false;
            inputHostQueueWakePhysicalHide("source-return-reconfirmed");const auto failed=pending();inputHostRunQueuedLifecycleWork();
            check(failed.hasPending&&failed.episode.deferredStartHide&&hides()==1&&
                !inputHostLateHideEpisodeAlreadyCompleted(failed.episode)&&current()&&drained()&&
                !g_hidHideVisibilityJournal.active&&fixtureRogDeferredCycles.empty(),
                "failed actual deferred hide retains debt and never claims completion");
            g_startEntrySeam.hidHideApplyResult=true;inputHostQueueWakePhysicalHide("xinput-connect");const auto retry=pending();inputHostRunQueuedLifecycleWork();
            check(retry.hasPending&&retry.token>failed.token&&inputHostLateHideEpisodeEqual(retry.episode,failed.episode)&&
                hides()==2&&inputHostLateHideEpisodeAlreadyCompleted(retry.episode)&&!current()&&drained(),
                "next confirmed source retries failed deferred hide and clears debt only after actual success");
            observe("failed-hide-retry");
            check(fixtureRogDeferredCycles.size()==1,
                "ROG131128 failed hide seeds no journal and only successful hide retry refreshes");

        }

        // ROG131128 additions stay in the original ROG/ROG-X compatibility rows.
        // These exercise the actual worker/helper, never call helper directly.
        const auto attempted=[](){std::lock_guard<std::mutex> guard(g_inputHostDeferredPhysicalHideMx);
            return g_inputHostDeferredPhysicalHide.refreshAttempted;};
        const auto debtRetained=[](){std::lock_guard<std::mutex> guard(g_inputHostDeferredPhysicalHideMx);
            return !g_inputHostDeferredPhysicalHide.runId.empty();};
        const auto refreshCheck=[&](bool ok,const char* assertion,const std::string& variation){
            check(ok,(std::string("ROG131128 ")+assertion+": "+variation).c_str());};
        const auto dispatch=[&](){inputHostQueueWakePhysicalHide("source-return-reconfirmed");
            const auto queued=pending();inputHostRunQueuedLifecycleWork();return queued;};
        // A retained journal belongs to an earlier initial hide/refresh, not a
        // fresh permission to cycle again after Arm(...,refreshRequired=false).
        prep(true,7,false);fixtureRogDeferredSeedJournal(g_inputHostRunId);
        const auto retained=dispatch();
        refreshCheck(retained.hasPending&&hides()==1&&fixtureRogDeferredCycles.empty()&&
            inputHostLateHideEpisodeAlreadyCompleted(retained.episode)&&!debtRetained()&&
            detail("late-hide-complete").value("deferredRefreshOutcome","")=="not-required",
            "retained journal refreshRequired=false adds no cycle","retained-journal");
        observe("retained-journal/no-new-refresh");

        prep(true);bool sourceDropped=false;
        fixtureRogDeferredCycleCallback=[&](){sourceDropped=true;g_xinputPhysicalSourceLocked=false;
            g_xinputConnectedMask=g_xinputPhysicalSourceMask=0;};
        const auto dropped=dispatch();
        refreshCheck(sourceDropped&&fixtureRogDeferredCycles.size()==1&&
            !g_xinputPhysicalSourceLocked&&g_xinputConnectedMask==0&&
            inputHostLateHideEpisodeAlreadyCompleted(dropped.episode)&&!debtRetained()&&
            detail("late-hide-complete").value("outcome","")=="applied"&&
            detail("late-hide-complete").value("deferredRefreshOutcome","")=="owned-root-refreshed",
            "successful cycle ACK may drop raw source and still complete current intent","source-drop");
        inputHostQueueWakePhysicalHide("xinput-connect");inputHostRunQueuedLifecycleWork();
        refreshCheck(fixtureRogDeferredCycles.size()==1&&!debtRetained()&&drained(),
            "offline raw notification cannot repeat cycle","source-drop");
        g_xinputPhysicalSourceLocked=true;g_xinputPhysicalSourceMask=g_xinputConnectedMask=1;
        inputHostQueueWakePhysicalHide("source-return-reconfirmed");inputHostRunQueuedLifecycleWork();
        refreshCheck(fixtureRogDeferredCycles.size()==1&&!debtRetained()&&drained(),
            "ordinary reconnect after cycle adds no cycle","source-drop");
        observe("cycle-ACK/source-drop-and-reconnect");

        for(const unsigned remaining:{4999u,1u}){
            const auto deadline=prep(true);startProtectionClock=deadline-remaining;
            const auto tight=dispatch();
            refreshCheck(fixtureRogDeferredCycles.size()==1&&
                fixtureRogDeferredCycles[0].value("budgetMs",0u)==remaining&&
                fixtureRogDeferredCycles[0].value("deadline",0ULL)==deadline&&
                fixtureRogDeferredCycles[0].value("executionDeadline",0ULL)==deadline&&
                inputHostLateHideEpisodeAlreadyCompleted(tight.episode)&&!debtRetained(),
                "cycle consumes only original remaining deadline",std::to_string(remaining));
            observe("remaining-budget/"+std::to_string(remaining));
        }
        for(const char* result:{"failure","unknown"}){
            prep(true);fixtureRogDeferredCycleResult=result;const auto first=dispatch();
            refreshCheck(first.hasPending&&fixtureRogDeferredCycles.size()==1&&attempted()&&debtRetained()&&
                !inputHostLateHideEpisodeAlreadyCompleted(first.episode)&&
                detail("late-hide-complete").value("applied",true)==false&&
                detail("late-hide-complete").value("deferredRefreshOutcome","")=="refresh-failed",
                "failed or unknown cycle retains debt without completion",result);
            inputHostQueueWakePhysicalHide("xinput-connect");inputHostRunQueuedLifecycleWork();
            refreshCheck(fixtureRogDeferredCycles.size()==1&&attempted()&&debtRetained()&&
                !inputHostLateHideEpisodeAlreadyCompleted(first.episode)&&
                hides()==1&&fixtureRogDeferredIssueGuards.size()==1&&
                detail("late-hide-complete").value("rootRefreshMayHaveIssued",false)&&
                detail("late-hide-complete").value("deferredRefreshOutcome","")=="not-requested",
                "failed or unknown cycle cannot reissue on second event",result);
            observe(std::string("cycle-result/")+result);
        }
        prep(true);g_hidHideCycleInFlight=true;g_hidHideCycleBusySinceTick=GetTickCount64();
        const auto busy=dispatch();
        refreshCheck(fixtureRogDeferredCycles.empty()&&!attempted()&&debtRetained()&&
            !inputHostLateHideEpisodeAlreadyCompleted(busy.episode)&&
            detail("late-hide-complete").value("deferredRefreshOutcome","")=="refresh-busy-deferred",
            "busy refresh preserves unspent single attempt","busy");
        g_hidHideCycleInFlight=false;g_hidHideCycleBusySinceTick=0;
        inputHostQueueWakePhysicalHide("xinput-connect");inputHostRunQueuedLifecycleWork();
        refreshCheck(fixtureRogDeferredCycles.size()==1&&inputHostLateHideEpisodeAlreadyCompleted(busy.episode)&&!debtRetained(),
            "cleared busy permits first actual cycle","busy");
        observe("busy/no-attempt-until-available");

        for(const char* shape:{"missing-journal","unresolved","empty-root","unowned-root","wrong-transaction",
                "mixed-roots","unresolved-source","wrong-source-vendor"}){
            prep(true);fixtureRogDeferredAfterHide=[&](){auto& j=g_hidHideVisibilityJournal;
                const std::string value=shape;
                if(value=="missing-journal")j.active=false;
                else if(value=="unresolved")j.physical.resolved=false;
                else if(value=="empty-root")j.physical.baseContainerDeviceInstanceId.clear();
                else if(value=="unowned-root")j.hiddenByUs.clear();
                else if(value=="wrong-transaction")j.transactionId+="-other-owner";
                else if(value=="mixed-roots"){auto other=j.physical;other.baseContainerDeviceInstanceId+="_OTHER";j.physicalSources.push_back(other);}
                else if(value=="unresolved-source")j.physicalSources[0].resolved=false;
                else j.physicalSources[0].vendorId=0x045e;
            };
            const auto invalid=dispatch();
            refreshCheck(fixtureRogDeferredCycles.empty()&&fixtureRogDeferredPortQueries.empty()&&!attempted()&&
                debtRetained()&&!inputHostLateHideEpisodeAlreadyCompleted(invalid.episode)&&
                !detail("late-hide-complete").value("applied",true),
                "unproven exact journal forbids cycle and completion",shape);
            observe(std::string("journal/")+shape);
        }
        for(const char* shape:{"same-VID-other-PID","wrong-root","virtual-game","wrong-usage","045E-policy"}){
            prep(true);fixtureRogDeferredAfterHide=[&](){auto& p=g_hidHideVisibilityJournal.physical;
                const std::string value=shape;
                if(value=="same-VID-other-PID")p.productId=0xffff;
                else if(value=="wrong-root")p.baseContainerDeviceInstanceId="HID\\VID_0B05&PID_1B4C\\WRONG_ROOT";
                else if(value=="virtual-game")p.deviceInstanceId="ROOT\\VIGEMBUS\\0000";
                else if(value=="wrong-usage")p.usage=2;
                else{p.vendorId=0x045e;p.productId=0x028e;p.baseContainerDeviceInstanceId="USB\\VID_045E&PID_028E\\POLICY";}
            };
            const auto nonTarget=dispatch();
            refreshCheck(fixtureRogDeferredCycles.empty()&&fixtureRogDeferredPortQueries.empty()&&
                inputHostLateHideEpisodeAlreadyCompleted(nonTarget.episode)&&!debtRetained()&&
                !detail("late-hide-complete").value("configurationApplied",true)&&
                !detail("late-hide-complete").value("configurationReady",true)&&
                detail("late-hide-complete").value("deferredRefreshOutcome","")=="not-rog-game-root",
                "non-target game identity preserves original optional no-cycle completion policy",shape);
            observe(std::string("non-target/")+shape);
        }
        // A missing specialization is not a global virtual-target admission gate.
        // This valid source has no registered ROG SKU for root refresh.
        prep(true);g_machineIdentity.product="ROG Ally X";
        const auto unsupportedProfile=dispatch();
        refreshCheck(nativeForegroundProfile()==ymcc::nativeForeground::Profile::Unsupported&&
            hides()==1&&fixtureRogDeferredCycles.empty()&&fixtureRogDeferredPortQueries.empty()&&
            inputHostLateHideEpisodeAlreadyCompleted(unsupportedProfile.episode)&&!debtRetained()&&
            !detail("late-hide-complete").value("configurationApplied",true)&&
            !detail("late-hide-complete").value("configurationReady",true)&&
            detail("late-hide-complete").value("deferredRefreshOutcome","")=="not-rog-game-root",
            "unregistered ROG refresh profile preserves ordinary virtual hide without a root cycle","unregistered-profile");
        observe("policy/unregistered-profile");
        for(const int portKind:{1,-1}){
            prep(true);fixtureRogDeferredPortKind=portKind;const auto external=dispatch();
            refreshCheck(fixtureRogDeferredPortQueries.size()==1&&fixtureRogDeferredCycles.empty()&&!attempted()&&
                debtRetained()&&!inputHostLateHideEpisodeAlreadyCompleted(external.episode)&&
                detail("late-hide-complete").value("deferredRefreshOutcome","")==
                    (portKind>0?"external-port-no-refresh":"internal-port-unproven"),
                "external or unknown topology forbids cycle and completion",std::to_string(portKind));
            observe("port-kind/"+std::to_string(portKind));
        }
        // Invalidate at real external port boundaries, not inside the helper.
        for(const char* stage:{"after-hide","after-port-query"})
            for(const char* boundary:{"OFF","Host","power","deadline","exit","release"}){
                const auto deadline=prep(true);
                const auto retire=[&](){const std::string name=boundary;
                    if(name=="OFF")g_realStickTest.virtualTargetEnabled=false;
                    else if(name=="Host"){++g_inputHostEpoch;g_inputHostEpochMirror=g_inputHostEpoch;}
                    else if(name=="power")g_powerGeneration.fetch_add(1,std::memory_order_acq_rel);
                    else if(name=="deadline")startProtectionClock=deadline;
                    else if(name=="exit")g_inputHostExitFence=true;
                    else g_physicalReleaseWindowNeutral=true;
                };
                if(std::strcmp(stage,"after-hide")==0)fixtureRogDeferredAfterHide=retire;
                else fixtureRogDeferredPortCallback=retire;
                const auto retired=dispatch();
                const auto complete=detail("late-hide-complete");
                refreshCheck(fixtureRogDeferredCycles.empty()&&!attempted()&&debtRetained()&&
                    !inputHostLateHideEpisodeAlreadyCompleted(retired.episode)&&
                    complete.value("outcome","")=="refused-deferred-start-context"&&
                    complete.value("deferredContextPhase","")=="transaction-or-refresh"&&
                    !complete.value("deferredStartContextReason","").empty()&&
                    complete.value("deferredRefreshOutcome","")==
                        (std::strcmp(stage,"after-hide")==0?"not-requested":"context-retired-after-port-query"),
                    "retired original intent at port boundary forbids cycle",std::string(stage)+"/"+boundary);
                observe(std::string(stage)+"/"+boundary);
            }
        for(const char* boundary:{"OFF","Host","power","deadline"}){
            const auto deadline=prep(true);const auto host=g_inputHostEpoch;
            fixtureRogDeferredCycleCallback=[&](){const std::string name=boundary;
                if(name=="OFF")g_realStickTest.virtualTargetEnabled=false;
                else if(name=="Host"){++g_inputHostEpoch;g_inputHostEpochMirror=g_inputHostEpoch;}
                else if(name=="power")g_powerGeneration.fetch_add(1,std::memory_order_acq_rel);
                else startProtectionClock=deadline;
            };
            const auto retired=dispatch();const auto complete=detail("late-hide-complete");
            refreshCheck(fixtureRogDeferredCycles.size()==1&&attempted()&&debtRetained()&&
                !inputHostLateHideEpisodeAlreadyCompleted(retired.episode)&&
                complete.value("outcome","")=="refused-deferred-start-context"&&
                complete.value("deferredRefreshOutcome","")=="refresh-completed-context-retired"&&
                complete.value("deferredStartContextReason","")==
                    (std::strcmp(boundary,"OFF")==0?"virtual-target-disabled":
                     std::strcmp(boundary,"Host")==0?"host-generation-changed":
                     std::strcmp(boundary,"power")==0?"power-generation-changed":"original-deadline-expired"),
                "cycle ACK cannot complete retired original intent",boundary);
            // Restore observations only, never Arm/replenish the original debt.
            g_realStickTest.virtualTargetEnabled=true;g_inputHostEpoch=host;g_inputHostEpochMirror=host;
            g_powerGeneration.store(savedPower,std::memory_order_release);startProtectionClock=deadline-1;
            inputHostQueueWakePhysicalHide("xinput-connect");inputHostRunQueuedLifecycleWork();
            refreshCheck(fixtureRogDeferredCycles.size()==1&&attempted()&&debtRetained()&&
                !inputHostLateHideEpisodeAlreadyCompleted(retired.episode)&&
                hides()==1&&fixtureRogDeferredIssueGuards.size()==1&&
                detail("late-hide-complete").value("rootRefreshMayHaveIssued",false)&&
                detail("late-hide-complete").value("deferredRefreshOutcome","")=="not-requested",
                "retired cycle ACK consumes single attempt without reissue",boundary);
            observe(std::string("cycle-ACK-retired/")+boundary);
        }
        // 151907: run the original HELLO-only execution repair, not a new
        // reconfirm policy. Both old empty identities must still be refused.
        struct InitialHostEvent {
            HANDLE handle=CreateEventW(nullptr,TRUE,FALSE,nullptr);
            ~InitialHostEvent(){if(g_inputHostProcess==handle)g_inputHostProcess=nullptr;if(handle)CloseHandle(handle);}
        } initialHost;
        if(!initialHost.handle)throw std::runtime_error("initial-ROG-fixture-event");
        const auto initialPrep=[&](){
            prep(false);fixtureRogInitialIdentityEnabled=true;
            g_inputHostProcess=initialHost.handle;g_inputHostHello=true;g_inputHostPrepared=false;
            g_inputHostPrepareMayHaveReachedHost=false;g_inputHostBoundPowerGeneration=currentPowerGeneration();
            g_inputHostBoundPersona="steamdeck";g_inputHostBuildPersona="steamdeck";
            g_hidHideVisibilityJournal={};g_hidHidePhysicalIdentity={};
            g_xinputPhysicalSourceLocked=true;g_xinputPhysicalSourceMask=0;g_xinputConnectedMask=1;
            g_xinputPreTargetSlots=1;g_xinputSourceReconfirmMask=1;g_xinputReconfirmIdentity.clear();
            g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;
            g_xinputPreTargetBoundaryScanned=true;g_xinputBoundaryScanEpoch=g_xinputTopologyEpoch.load();
            g_xinputSlotReprobeMask=0;g_xinputSlotIdentityResolvedEpoch[0]=g_xinputSlotIdentityEpoch.load();
            return g_virtualStartProtection.view(startProtectionClock).requestId;
        };
        const auto initialCheck=[&](bool ok,const std::string& name){check(ok,("ROG151907 "+name).c_str());};
        auto initialTicket=initialPrep();const auto initialDeadline=g_virtualStartProtection.view(startProtectionClock).remainingMs+startProtectionClock;
        initialCheck(ymStartRecoverRogPendingIdentity(initialTicket)&&g_xinputPhysicalSourceLocked&&
            g_xinputPhysicalSourceMask==1&&g_xinputSourceReconfirmMask.load()==0&&
            g_hidHidePhysicalIdentity.physicalIdentity=="initial-ROG-physical-identity"&&
            fixtureRogInitialDiscoveryReads==1&&traced("admit:true"),
            "fresh unique internal identity re-enters original physical admission before target");
        initialCheck(!g_inputHostPrepared&&!g_inputHostPrepareMayHaveReachedHost&&fixtureRogDeferredCycles.empty()&&
            g_virtualStartProtection.view(startProtectionClock).remainingMs+startProtectionClock==initialDeadline&&
            g_virtualStartProtection.view(startProtectionClock).fallbackAttempts==0&&
            nativeLifecycleEventIsBase("input-host-rog-source-before-target"),
            "execution recovery creates no target cycle fallback or renewed budget and logs by default");
        initialCheck(!ymStartRecoverRogPendingIdentity(initialTicket)&&fixtureRogInitialDiscoveryReads==1,
            "same source success never triggers another identity scan");
        for(const char* invalid:{"known-identity","saved-identity","prepared","prepare-issued","journal","multiple-slots",
                "unknown-slot","virtual-slot","stale-scan","reprobe-pending","slot-epoch-stale","OFF","expired","wrong-ticket","release","MSI","GPD"}){
            initialTicket=initialPrep();const std::string kind=invalid;
            if(kind=="known-identity")g_hidHidePhysicalIdentity.resolved=true;
            else if(kind=="saved-identity")g_xinputReconfirmIdentity="known-original";
            else if(kind=="prepared")g_inputHostPrepared=true;
            else if(kind=="prepare-issued")g_inputHostPrepareMayHaveReachedHost=true;
            else if(kind=="journal")g_hidHideVisibilityJournal.active=true;
            else if(kind=="multiple-slots")g_xinputConnectedMask=3;
            else if(kind=="unknown-slot")g_xinputSlotUnknownMask=1;
            else if(kind=="virtual-slot")g_xinputVirtualEndpointMask=1;
            else if(kind=="stale-scan")g_xinputBoundaryScanEpoch=0;
            else if(kind=="reprobe-pending")g_xinputSlotReprobeMask=1;
            else if(kind=="slot-epoch-stale")g_xinputSlotIdentityResolvedEpoch[0]=0;
            else if(kind=="OFF")g_realStickTest.virtualTargetEnabled=false;
            else if(kind=="expired")startProtectionClock+=30000;
            else if(kind=="wrong-ticket")++initialTicket;
            else if(kind=="release")g_physicalReleaseWindowNeutral=true;
            else if(kind=="MSI"){g_machineIdentity.family=YmccFamily::MsiClaw;g_machineIdentity.manufacturer="MICRO-STAR INTERNATIONAL CO., LTD.";g_machineIdentity.product="MS-1T91";}
            else {g_machineIdentity.family=YmccFamily::Gpd;g_machineIdentity.manufacturer="GPD";g_machineIdentity.product="G1617-01";}
            initialCheck(!ymStartRecoverRogPendingIdentity(initialTicket)&&fixtureRogInitialDiscoveryReads==0&&
                g_xinputPhysicalSourceMask==0&&g_xinputSourceReconfirmMask.load()==1,
                std::string("pre-query boundary preserves original pending: ")+invalid);
        }
        for(const char* shape:{"incomplete","empty","multiple","other-PID","empty-identity","virtual","external","unknown-port"}){
            initialTicket=initialPrep();const std::string kind=shape;
            if(kind=="incomplete")fixtureRogInitialDiscoveryComplete=false;
            else if(kind=="external")fixtureRogDeferredPortKind=1;
            else if(kind=="unknown-port")fixtureRogDeferredPortKind=-1;
            else fixtureRogInitialShape=kind;
            initialCheck(!ymStartRecoverRogPendingIdentity(initialTicket)&&fixtureRogInitialDiscoveryReads==1&&
                !g_hidHidePhysicalIdentity.resolved&&g_xinputPhysicalSourceMask==0&&fixtureRogDeferredCycles.empty(),
                std::string("unproven current physical source stays pending: ")+shape);
        }
        for(const char* stage:{"PnP-read","port-read"})for(const char* boundary:{"OFF","Host","power","deadline","topology","cache","known-source","prepared","reprobe","slot-epoch"}){
            initialTicket=initialPrep();const auto deadline=startProtectionClock+30000;
            const auto retire=[&](){const std::string kind=boundary;
                if(kind=="OFF")g_realStickTest.virtualTargetEnabled=false;
                else if(kind=="Host")++g_inputHostEpoch;
                else if(kind=="power")g_powerGeneration.fetch_add(1);
                else if(kind=="deadline")startProtectionClock=deadline;
                else if(kind=="topology")g_xinputTopologyEpoch.fetch_add(1);
                else if(kind=="cache")g_hidResolveCacheGeneration.fetch_add(1);
                else if(kind=="known-source")g_hidHidePhysicalIdentity.resolved=true;
                else if(kind=="reprobe")g_xinputSlotReprobeMask=1;
                else if(kind=="slot-epoch")g_xinputSlotIdentityResolvedEpoch[0]=0;
                else g_inputHostPrepared=true;
            };
            if(std::strcmp(stage,"PnP-read")==0)fixtureRogInitialDiscoveryCallback=retire;
            else fixtureRogDeferredPortCallback=retire;
            initialCheck(!ymStartRecoverRogPendingIdentity(initialTicket)&&g_xinputPhysicalSourceMask==0&&
                g_xinputSourceReconfirmMask.load()==1&&fixtureRogDeferredCycles.empty(),
                std::string("query cannot adopt retired observation: ")+stage+"/"+boundary);
        }
        // RC73XA 123756: slot 0 dropped during native-isolation return;
        // the same slot was back before HELLO, but neither identity existed.
        const auto elitePrep=[&](){
            initialPrep();
            g_machineIdentity.product=row.family==YmccFamily::AsusRogAllyX?"RC73XA":"RC73YA";
            g_virtualStartProtection.~VirtualStartProtection();
            new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
            g_realStickTest.virtualTargetPersona=g_inputHostBoundPersona=g_inputHostBuildPersona="elite";
            return g_virtualStartProtection.admit("elite",startProtectionClock).requestId;
        };
        initialTicket=elitePrep();
        initialCheck(ymStartRecoverRogPendingIdentity(initialTicket)&&fixtureRogInitialDiscoveryReads==1&&
            g_xinputPhysicalSourceMask==1&&g_xinputSourceReconfirmMask.load()==0&&!g_inputHostPrepared,
            "123756 Elite recovers exact unique internal gamepad before PREPARE");
        for(const char* shape:{"multiple","virtual","empty","external","known","post-prepare"}){
            initialTicket=elitePrep();
            const std::string kind=shape;
            if(kind=="external")fixtureRogDeferredPortKind=1;
            else if(kind=="known")g_xinputReconfirmIdentity="original";
            else if(kind=="post-prepare")g_inputHostPrepareMayHaveReachedHost=true;
            else fixtureRogInitialShape=kind;
            initialCheck(!ymStartRecoverRogPendingIdentity(initialTicket)&&!g_xinputPhysicalSourceMask&&
                g_xinputSourceReconfirmMask.load()==1&&fixtureRogDeferredCycles.empty(),
                "123756 Elite cannot borrow source: "+kind);
        }
        for(const std::string shape:{"unique","multiple","reconfirmed","no-proof","cancelled","drop-in-hello"}){
            initialTicket=elitePrep();
            if(shape=="multiple")fixtureRogInitialShape="multiple";
            if(shape=="reconfirmed")g_xinputReconfirmIdentity="known-return";
            if(shape=="no-proof")g_xinputSourceReconfirmMask=0;
            if(shape=="drop-in-hello"){g_xinputPhysicalSourceMask=1;g_xinputSourceReconfirmMask=0;}
            if(shape=="cancelled")fixtureRogInitialDiscoveryCallback=[](){++g_inputHostVirtualIntentRevision;};
            g_inputHostProcess=nullptr;g_inputHostHello=false;g_inputHostEpoch=g_inputHostEpochMirror=0;
            g_inputHostRunId.clear();g_inputHostBoundPersona.clear();g_inputHostBuildPersona.clear();
            const auto previousLive=fixtureXinputSourceLive;fixtureXinputSourceLive=true;
            fixtureRogInitialPipeReceipt=[&](const std::string& command,json& receipt){
                // Simulate BUS committing its own known identity during HELLO.
                if(command=="HELLO"&&shape=="reconfirmed"){
                    g_xinputPhysicalSourceMask=1;g_xinputSourceReconfirmMask=0;
                    g_hidHidePhysicalIdentity.resolved=true;g_hidHidePhysicalIdentity.physicalIdentity="known-return";
                }else if(command=="HELLO"&&shape=="drop-in-hello"){
                    g_xinputPhysicalSourceMask=0;g_xinputSourceReconfirmMask=1;
                }else if(command=="PREPARE_TARGET"){
                    receipt["targetPnpDetail"]="fixture;pnp-primary-root-ids="+W2U(fixtureEliteRoot)+
                        "[started];pnp-hid-ids="+W2U(fixtureEliteHid)+"[started]";
                }
            };
            const bool started=inputHostStart();
            fixtureRogInitialPipeReceipt={};
            const auto& trace=g_startEntrySeam.trace;
            const auto hide=std::find(trace.begin(),trace.end(),"hidhide-apply");
            const auto target=std::find(trace.begin(),trace.end(),"pipe:PREPARE_TARGET");
            const auto reads=fixtureRogInitialDiscoveryReads;
            if(shape=="unique"||shape=="reconfirmed"||shape=="drop-in-hello"){
                initialCheck(reads==(shape=="reconfirmed"?0:1)&&hide!=trace.end()&&hide<target&&target!=trace.end(),
                    "123756 Elite actual Start admits and hides before PREPARE: "+shape);
                initialCheck(started&&g_inputHostPrepared&&g_inputHostNeutralized&&g_xinputPhysicalSourceMask==1&&
                    !g_xinputSourceReconfirmMask&&detail("input-host-xbox-startup").value("slot",99)==1&&
                    !detail("input-host-started").value("physicalSourcePending",true)&&
                    g_virtualStartProtection.view(startProtectionClock).requestId==initialTicket,
                    "123756 Elite actual Start verifies separate Xbox slot with physical source: "+shape);
            }else{
                initialCheck(!started&&reads==(shape=="no-proof"?0:1)&&hide==trace.end()&&target==trace.end()&&
                    !g_inputHostProcess&&!g_inputHostPrepared&&!g_hidHideVisibilityJournal.active&&
                    !g_xinputPhysicalSourceLocked&&!g_xinputSourceReconfirmMask&&
                    g_inputHostFaultHoldsStart.load()==(shape!="cancelled"),
                    "123756 Elite unresolved actual Start retires HELLO without creating a dead target: "+shape);
            }
            cases.back()["elite123756"].push_back({{"shape",shape},{"reads",reads},{"started",started},
                {"trace",trace},{"xbox",detail("input-host-xbox-startup")},{"offline",true}});
            if(g_inputHostProcess)inputHostStop("offline-owned-cleanup");
            fixtureXinputSourceLive=previousLive;
        }
        // RC73XA 160318: first Start succeeded, then the exact admitted
        // physical source disappeared while the virtual endpoint stayed up.
        if(row.family==YmccFamily::AsusRogAllyX){
            namespace repair=ymcc::rogSourceReturn;
            namespace verify=ymcc::inputHost::switchVerificationRuntime;
            const auto savedLive=fixtureXinputSourceLive;
            const auto savedGate=g_hardwareWriteGate.load();
            const auto savedFallback=g_inputHostFallbackXinputRead;
            const auto savedIntent=g_inputHostVirtualIntentRevision.load();
            const auto savedMatch=g_inputHostRequestedPersonaMatchesBound.load();
            const auto savedRoot=g_xinputReconfirmPhysicalRoot;
            const auto checkLoss=[&](bool ok,const std::string& label){check(ok,("ROG160318 "+label).c_str());};
            HidHidePhysicalIdentity pad;
            pad.resolved=true;pad.vendorId=0x0b05;pad.productId=0x1b4c;pad.usagePage=1;pad.usage=5;
            pad.baseContainerDeviceInstanceId="USB\\VID_0B05&PID_1B4C\\OFFLINE_ROOT";
            pad.deviceInstanceId="HID\\VID_0B05&PID_1B4C&MI_05&IG_00\\OFFLINE_GAME";
            pad.sourcePath="\\\\?\\hid#vid_0b05&pid_1b4c&mi_05&ig_00#offline_game#{4d1e55b2-f16f-11cf-88cb-001111000030}";
            pad.physicalIdentity=pad.deviceInstanceId+"|"+pad.baseContainerDeviceInstanceId;
            const auto configure=[&](){
                const auto ticket=elitePrep();
                g_machineIdentity.resolved=true;
                g_machineIdentity.deviceClass="HandheldCompanion.Devices.XboxROGAllyX";
                g_hardwareWriteGate=true;g_inputHostRequestedPersonaMatchesBound=true;
                auto& j=g_hidHideVisibilityJournal;j.active=true;j.physical=pad;j.physicalSources={pad};
                j.transactionId=g_inputHostRunId;j.before.valid=j.before.cloaking=true;j.before.inverseRaw="off";
                j.before.hidden={U2W(pad.deviceInstanceId)};
                repair::episode={};
                return ticket;
            };
            // RC72LA 155552, b99547e1: SD -> Elite -> late SD (9924) and
            // three fresh SD starts (8292). Drive the real inventory planner
            // with offline HID/XUSB leaves; a two-element set is NOT proof.
            const auto classicAllyX=[](){
                g_machineIdentity.family=YmccFamily::AsusRogAllyXClassic;
                g_machineIdentity.product="RC72LA";
                g_machineIdentity.deviceClass="HandheldCompanion.Devices.ROGAllyX";
            };
            // PID 21428, 00:15:39 hide -> end-session, no return receipt.
            // RC73XA 182348, PID 5324: the same sequence at 17:52:55.
            // Persist through the real native writer with separate private roots.
            for(const bool xbox:{false,true}){
                namespace nw=ymcc::nativeRefreshWriter;
                configure();if(!xbox)classicAllyX();
                const auto oldIo=g_msiNativeForegroundTestIo;
                auto priorLease=std::move(g_msiNativeForegroundLease);
                const auto oldData=g_yemanccDataDir;
                const auto oldArchive=fixtureColdArchive;const auto oldMachine=fixtureColdMachine;
                g_yemanccDataDir=(fspath::path(oldData)/(xbox?L"xboxAllyX182348":L"allyX155552")).wstring();
                fixtureColdArchive=true;fixtureColdMachine="windows-machine-guid:offline-ally-x";
                g_msiNativeForegroundTestIo={};g_msiNativeForegroundTestIo.nativeVisibilityPersistence=true;
                auto& lease=g_msiNativeForegroundLease;lease={};lease.profile=ymcc::nativeForeground::Profile::Rog;
                lease.root=pad.baseContainerDeviceInstanceId;lease.locations={L"PCIROOT(0)#USBROOT(0)#USB(2)"};
                lease.xusbTargets={pad.deviceInstanceId};
                auto before=g_hidHideVisibilityJournal.before;
                const auto reserve=[&]{return msiNativeForegroundDurableHide(pad,{pad.deviceInstanceId},before);};
                checkLoss(reserve() && !lease.nativeVisibilitySession,"155552 pre-hidden native leaf is not adopted");
                before.hidden.clear();
                lease.xusbTargets.push_back("HID-SECOND");
                checkLoss(!reserve() && !lease.nativeVisibilitySession,
                    "no unrecorded MI05 write when a second XUSB leaf prevents reserving the exact duty");
                lease.xusbTargets.pop_back();
                checkLoss(!msiNativeForegroundDurableHide(pad,{pad.deviceInstanceId,lease.root},before) &&
                    !lease.nativeVisibilitySession,"no composite hide can bypass Ally write-ahead");
                checkLoss(reserve() && lease.active && lease.nativeVisibilitySession,"155552 reserve before native hide");
                const auto stored=[&](nw::VisibilityPathPhase phase){
                    const auto data=nw::load(nativeRefreshWriterRecordPath(),fixtureColdMachine);
                    if(!data.record || !data.record->nativeVisibility)return false;
                    const auto& v=*data.record->nativeVisibility;
                    return v.profile==(xbox?"rog-rc73xa-mi05":"rog-rc72la-mi05") && v.physicalRoot==lease.root && v.paths.size()==1 &&
                        v.paths.front().instanceId==pad.deviceInstanceId && v.paths.front().phase==phase &&
                        v.parent.pid==GetCurrentProcessId() && !v.startupRootObservedHidden;
                };
                checkLoss(stored(nw::VisibilityPathPhase::Reserved),"155552 disk: reservation only, not driver authority");
                checkLoss(!msiNativeForegroundBeforeHideDispatch(lease.root) &&
                    msiNativeForegroundBeforeHideDispatch(pad.deviceInstanceId) && stored(nw::VisibilityPathPhase::MayHaveIssued),
                    "155552 disk: issue mark covers only matching leaf");
                auto after=before;after.hidden={U2W(pad.deviceInstanceId)};
                checkLoss(!msiNativeForegroundDurableReturn(after) && stored(nw::VisibilityPathPhase::MayHaveIssued),
                    "155552 no retirement on still hidden readback");
                after.hidden={L"HID\\FOREIGN"};
                checkLoss(msiNativeForegroundDurableReturn(after) && lease.nativeVisibilitySession &&
                    !lease.nativeVisibilitySession->record()->nativeVisibility,"155552 completed exact return retires the ledger");
                g_msiNativeForegroundLease=std::move(priorLease);g_msiNativeForegroundTestIo=oldIo;
                g_yemanccDataDir=oldData;fixtureColdArchive=oldArchive;fixtureColdMachine=oldMachine;
            }
            // 18:22:45: physical LX=0, WinRT gyro/accel ages 8468/8531 ms,
            // mapped left steering was still applied. Only motion must expire.
            {
                namespace proc=ymcc::sensors::processing;
                proc::Identity id;id.recipe.deviceClass="HandheldCompanion.Devices.XboxROGAllyX";
                id.metadata.gyroApi=id.metadata.accelApi="winrt";
                const auto allowed=[&](unsigned gyroAge,unsigned accelAge){
                    return proc::acceptsMotionPair(id,207718,207718-gyroAge,207718-accelAge);
                };
                checkLoss(allowed(0,0) && allowed(1500,1500) && !allowed(1501,0) && !allowed(0,1501) &&
                    !allowed(8468,8531) && !proc::acceptsMotionPair(id,207718,0,207710) &&
                    !proc::acceptsMotionPair(id,207718,207719,207710),"182348 pair freshness, not device enumeration");
                const auto saved=g_realStickTest;
                g_realStickTest.steamControlled=false;g_realStickTest.motionActionEnabled=true;
                g_realStickTest.targetGyroEnabled=true;g_realStickTest.motionTriggerResolved=true;
                g_realStickTest.velocityAccumulatedX=100;
                XINPUT_GAMEPAD physical{};physical.wButtons=XINPUT_GAMEPAD_A;
                physical.sThumbLY=8192;physical.sThumbRX=-7000;physical.sThumbRY=1200;
                physical.bLeftTrigger=201;physical.bRightTrigger=77;
                MotionSensorFrame sensor{};sensor.defaultAccelX=0.887f;
                const auto stale=inputCaptureProcessMotionContribution(sensor,0.008,allowed(8468,8531),true,true,physical,false);
                for(const short x:{short(0),short(12345)}){
                    physical.sThumbLX=x;
                    const auto merged=focusIsolationBlendStick(physical,true,stale,"left",1.3);
                    checkLoss(!merged.useMotion && !stale.mapped && !g_realStickTest.velocityAccumulatedX &&
                        merged.lxShort==x && merged.lyShort==8192 && merged.rxShort==-7000 && merged.ryShort==1200 &&
                        physical.bLeftTrigger==201 && physical.bRightTrigger==77 && physical.wButtons==XINPUT_GAMEPAD_A,
                        "182348 expired steering does not neutralize sticks, buttons or triggers");
                }
                g_realStickTest=saved;
                checkLoss(allowed(140,140),"182348 first current pair resumes without a restart");
                id.privateSource=true;checkLoss(allowed(8468,8531),"182348 private sensor retains separate admission");
                id.privateSource=false;id.metadata.gyroApi="sensorapi";
                checkLoss(allowed(8468,8531),"182348 SensorAPI fallback unaffected");
                id.metadata.gyroApi="winrt";id.recipe.deviceClass="HandheldCompanion.Devices.GPDWin5";
                checkLoss(allowed(8468,8531),"182348 unrelated default provider unchanged");
            }
            const auto classicPlan=[&](const std::string& shape,bool initial){
                const auto oldIo=g_msiNativeForegroundTestIo;
                const auto oldLocations=g_msiForegroundTestIo.locations;
                auto& j=g_hidHideVisibilityJournal;
                g_msiForegroundTestIo.locations=[](const auto&){return std::vector<std::wstring>{L"PCIROOT(0)#USBROOT(0)#USB(2)"};};
                g_msiNativeForegroundTestIo.inventory=[&](const auto&){
                    HidHideInterfaceRecord game;
                    game.instanceId=pad.deviceInstanceId;game.baseContainerDeviceInstanceId=pad.baseContainerDeviceInstanceId;
                    game.vendorId=pad.vendorId;game.productId=pad.productId;game.usagePage=1;game.usage=5;
                    std::vector<HidHideInterfaceRecord> items{game};
                    if(shape=="second-game"){game.instanceId+="_OTHER";items.push_back(game);}
                    return items;
                };
                g_msiNativeForegroundTestIo.inventoryComplete=[&]{return shape!="incomplete";};
                g_msiNativeForegroundTestIo.xusbInventory=[&](const auto&){
                    MsiNativeForegroundXusbInventory result;result.complete=true;
                    ymcc::msi::NativeForegroundXusbInterface x;x.activeInterface=x.ancestorMatched=true;
                    x.ancestorRoot=pad.baseContainerDeviceInstanceId;
                    x.instanceId=shape=="root-xusb"?x.ancestorRoot:pad.deviceInstanceId;
                    result.interfaces={x};return result;
                };
                const auto targets=hidHideVirtualPhysicalTargets(j.physical,j.before,shape=="multiple"?2:1,"virtual-apply",initial);
                g_msiNativeForegroundTestIo=oldIo;g_msiForegroundTestIo.locations=oldLocations;
                return j.rogFseMi05Only && targets==std::vector<std::string>{pad.deviceInstanceId};
            };
            for(const std::string shape:{"steamdeck","elite","dualsense-edge","no-hide","owned","root-hidden","inverse",
                    "wrong-class","wrong-board","wrong-path","root-xusb","incomplete","multiple","second-game","app-debt"}){
                configure();classicAllyX();
                const bool covered=shape=="steamdeck" || shape=="elite" || shape=="dualsense-edge";
                g_inputHostBuildPersona=g_realStickTest.virtualTargetPersona=covered?shape:"steamdeck";
                auto& j=g_hidHideVisibilityJournal;
                if(shape=="no-hide")j.before.hidden.clear();
                if(shape=="owned")j.hiddenByUs=j.before.hidden;
                if(shape=="root-hidden")j.before.hidden.push_back(U2W(pad.baseContainerDeviceInstanceId));
                if(shape=="inverse")j.before.inverseRaw="on";
                if(shape=="wrong-class")g_machineIdentity.deviceClass="HandheldCompanion.Devices.ROGAlly";
                if(shape=="wrong-board")g_machineIdentity.product="RC71L";
                if(shape=="wrong-path")j.physical.sourcePath+="2";
                if(shape=="app-debt")j.applicationAdded=true;
                const bool narrow=classicPlan(shape,true);
                checkLoss(narrow==covered && hidHideRogUnchangedGamePath(j)==covered && !repair::board(),
                    "155552 initial plan; no new FSE or OEM authority: "+shape);
                cases.back()["allyX155552"]["initial"][shape]=narrow;
            }
            for(const std::string shape:{"child-only","none-hidden","inverse-on","app-missing","already-complete"}){
                prep(true,3);classicAllyX();g_inputHostBuildPersona.clear();
                fixtureRogPartialShape=shape;
                fixtureRogDeferredAfterHide=[&](){
                    auto& j=g_hidHideVisibilityJournal;
                    j.physical=pad;j.physicalSources={pad};j.hiddenByUs.clear();
                    j.before.valid=j.before.cloaking=true;j.before.inverseRaw="off";j.before.hidden={U2W(pad.deviceInstanceId)};
                    if(!classicPlan(shape,false))j.hiddenByUs={U2W(pad.baseContainerDeviceInstanceId)};
                };
                const auto queued=dispatch();
                const bool valid=shape=="child-only";
                const auto receipt=detail("late-hide-complete");
                cases.back()["allyX155552"]["late"][shape]=receipt;
                checkLoss(queued.hasPending && inputHostLateHideEpisodeAlreadyCompleted(queued.episode)==valid &&
                    debtRetained()!=valid && fixtureRogDeferredCycles.empty() && g_hidHideVisibilityJournal.hiddenByUs.empty() &&
                    (!valid || receipt.value("deferredRefreshOutcome","")=="prehidden-game-no-refresh"),
                    "155552 only a fresh exact late SD readback retires debt; no root reset: "+shape);
            }
            for(const char* persona:{"elite","steamdeck","dualsense-edge"}){
                configure();g_inputHostBuildPersona=g_realStickTest.virtualTargetPersona=persona;
                auto& j=g_hidHideVisibilityJournal;const auto plan=hidHidePhysicalTargets(pad);
                j.rogFseMi05Only=hidHideRogMi05Admission(pad,j.before,1,plan);
                checkLoss(j.rogFseMi05Only&&hidHideRogUnchangedGamePath(j)&&j.hiddenByUs.empty(),
                    std::string("prehidden MI05 stays foreign without a root reset: ")+persona);
                j.hiddenByUs={U2W(pad.deviceInstanceId)};
                checkLoss(!hidHideRogUnchangedGamePath(j),"owned game retains original return duty");
                j.hiddenByUs.clear();j.before.hidden.push_back(U2W(pad.baseContainerDeviceInstanceId));
                checkLoss(!hidHideRogMi05Admission(pad,j.before,1,plan)&&!hidHideRogUnchangedGamePath(j),
                    "already hidden root never treated as game-only");
            }
            for(const std::string shape:{"child-only","none-hidden","inverse-on","app-missing","already-complete"}){
                prep(true);g_machineIdentity.product="RC73XA";
                g_machineIdentity.deviceClass="HandheldCompanion.Devices.XboxROGAllyX";
                fixtureRogPartialShape=shape;
                fixtureRogDeferredAfterHide=[&](){
                    auto& j=g_hidHideVisibilityJournal;
                    j.physical=pad;j.physicalSources={pad};j.hiddenByUs.clear();
                    j.before.valid=j.before.cloaking=true;j.before.inverseRaw="off";
                    j.before.hidden={U2W(pad.deviceInstanceId)};
                    j.rogFseMi05Only=hidHideRogMi05Admission(pad,j.before,1,hidHidePhysicalTargets(pad));
                };
                const auto queued=dispatch();
                const bool valid=shape=="child-only";
                cases.back()["prehiddenLate"][shape]={{"receipt",detail("late-hide-complete")},
                    {"journalMi05",g_hidHideVisibilityJournal.rogFseMi05Only},{"snapshots",fixtureRogDeferredSnapshots}};
                checkLoss(queued.hasPending && inputHostLateHideEpisodeAlreadyCompleted(queued.episode)==valid &&
                    debtRetained()!=valid && fixtureRogDeferredCycles.empty() && g_hidHideVisibilityJournal.hiddenByUs.empty(),
                    "late readback verifies the foreign game path, never claims or cycles it: "+shape);
                if(valid)checkLoss(detail("late-hide-complete").value("deferredRefreshOutcome","")=="prehidden-game-no-refresh",
                    "real worker settles late MI05 without inventing root ownership");
            }
            for(const std::string shape:{"lost","returned","missing-ack","wrong-root","unknown","external","stale",
                    "intent","power","host","blocked","expired","off","off-unrelated","off-returned","persistent",
                    "port-external","port-unknown","parent-changed","pid-changed","no-control","write-refused",
                    "late-redirect","late-returned","late-persistent","late-expired","late-host","late-no-ack",
                    "late-intent","late-power","late-external","late-failed","late-no-edge","late-repeat","late-epoch","late-busy",
                    "on-redirected","late-short-redirect","late-session-redirect","late-delayed-worker","late-replaced-game"}){
                const auto ticket=configure();
                auto baseline=g_hidHideVisibilityJournal;
                baseline.rogFseMi05Only=hidHideRogMi05Admission(pad,baseline.before,1,hidHidePhysicalTargets(pad));
                fixtureSwitchOwnedHideSeed=true; // Existing positive Restore seam also retires its simulated journal.
                g_hidHideVisibilityJournal={};
                g_inputHostProcess=nullptr;g_inputHostHello=false;g_inputHostEpoch=g_inputHostEpochMirror=0;
                g_inputHostRunId.clear();g_inputHostBoundPersona.clear();g_inputHostBuildPersona.clear();
                fixtureXinputSourceLive=true;
                fixtureRogInitialPipeReceipt=[](const std::string& cmd,json& receipt){
                    if(cmd=="PREPARE_TARGET")receipt["targetPnpDetail"]="fixture;pnp-primary-root-ids="+
                        W2U(fixtureEliteRoot)+"[started];pnp-hid-ids="+W2U(fixtureEliteHid)+"[started]";
                };
                const bool created=inputHostStart();
                fixtureRogInitialPipeReceipt={};
                checkLoss(created&&g_inputHostPrepared&&g_inputHostNeutralized,"real initial Start before loss: "+shape);
                g_inputHostActive=true;
                g_hidHideVisibilityJournal=baseline;
                g_hidHideVisibilityJournal.transactionId=g_inputHostRunId;
                g_xinputSourceReconfirmMask=1;g_xinputPhysicalSourceMask=0;
                g_inputHostSwitchVerificationPending=ticket;
                g_virtualStartProtection.beginVerification(ticket,"success",startProtectionClock);
                auto& a=verify::acceptedSource;a.requestId=ticket;a.context.host=g_inputHostEpoch;
                a.context.power=currentPowerGeneration();a.context.intent=g_inputHostVirtualIntentRevision.load();
                a.source.route=ymcc::input::recoveryHealth::Route::XInput;
                a.source.sequence=37600;a.source.completed=GetTickCount64()-20;
                g_xinputConnectedMask=g_xinputVirtualEndpointMask=2;
                g_xinputReconfirmIdentity=ascii_lower(pad.physicalIdentity);
                g_xinputReconfirmPhysicalRoot=ascii_lower(pad.baseContainerDeviceInstanceId);
                if(shape=="missing-ack")a={};
                if(shape=="wrong-root")g_xinputReconfirmPhysicalRoot="other-device";
                if(shape=="unknown")g_xinputSlotUnknownMask=1;
                if(shape=="blocked")g_hardwareWriteGate=false;
                // Exercise the actual OEM boundary, port check and parent match.
                // Only the OS queries, rebind and final device write are inert.
                static unsigned calls,writes;
                static std::string deviceCase;
                calls=writes=0;deviceCase=shape;uint64_t seq=37600;
                const auto savedOps=g_rogSessionOpsFake;
                const auto savedFake=g_rogSessionOpsFakeActive.load();
                const auto savedControl=g_rog.hasControl,savedIdentity=g_rog.identityMatched;
                const auto savedPid=g_rog.productId;const auto savedPath=g_rog.controlPath;
                fixtureRog160318ControlParent=shape=="parent-changed"?L"USB\\VID_0B05&PID_1B4C\\OTHER":U2W(pad.baseContainerDeviceInstanceId);
                fixtureRogDeferredPortKind=shape=="port-external"?1:shape=="port-unknown"?-1:0;
                g_rogSessionOpsFake={};
                g_rogSessionOpsFake.ensureSession=[](){
                    ++calls;
                    if(deviceCase=="intent")++g_inputHostVirtualIntentRevision;
                    if(deviceCase=="late-busy" && calls==2)g_xinputSlotUnknownMask=1;
                    if(deviceCase=="late-session-redirect" && calls==2)g_gamebarTraceVersion.fetch_add(2);
                    if(deviceCase=="power")g_inputHostPowerAdmissionRevoked=true;
                    if(deviceCase=="host")++g_inputHostEpoch;
                    g_rog.hasControl=deviceCase!="no-control";g_rog.identityMatched=true;
                    g_rog.productId=deviceCase=="pid-changed"?0x1abe:0x1b4c;
                    g_rog.controlPath=L"OFFLINE_RC73XA_OEM_5A";
                    return g_rog.hasControl;
                };
                g_rogSessionOpsFake.writeFace=[](){++writes;return deviceCase!="write-refused";};
                g_rogSessionOpsFakeActive=true;
                const auto tick=[&](unsigned delta){
                    fixturePowerClockOffset+=delta;startProtectionClock+=delta;
                    const auto at=GetTickCount64();
                    g_inputHostFallbackXinputRead={{++seq,at,at,currentPowerGeneration(),g_xinputTopologyEpoch.load(),shape!="stale"},
                        xinputPhysicalConnectedMask(),g_xinputSlotIdentityEpoch.load(),1,true};
                    repair::maintain();
                };
                const auto originalBarVersion=g_gamebarTraceVersion.load();
                const int originalBarRedirect=g_gamebarTraceInputRedirected.load();
                if(shape=="on-redirected")g_gamebarTraceInputRedirected=1;
                tick(0);tick(500);
                checkLoss(!calls,"no OEM operation during ordinary disconnect: "+shape);
                const bool off=shape.starts_with("off");
                if(off){
                    const auto oldHost=g_inputHostEpoch;
                    startProtectionClock+=30001;fixturePowerClockOffset+=30001;
                    const auto id=g_virtualStartProtection.admit("disabled",startProtectionClock).requestId;
                    g_realStickTest.virtualTargetPersona="disabled";g_realStickTest.virtualTargetEnabled=false;
                    ++g_inputHostVirtualIntentRevision;
                    g_inputHostSwitchVerificationPending=id;
                    if(shape=="off"){
                        const auto& j=g_hidHideVisibilityJournal;
                        const auto observe=[&](auto trial,const char* reason){
                            repair::observeReturn(trial,trial.before,reason);
                        };
                        repair::offeredEpoch=0;
                        auto trial=j;trial.hiddenByUs={U2W(pad.deviceInstanceId)};observe(trial,"virtual-target-disabled");
                        trial=j;trial.before.inverseRaw="on";observe(trial,"virtual-target-disabled");
                        trial=j;trial.before.hidden.push_back(U2W(pad.baseContainerDeviceInstanceId));observe(trial,"virtual-target-disabled");
                        trial=j;trial.transactionId+="2";observe(trial,"virtual-target-disabled");
                        observe(j,"app-exit");
                        checkLoss(!repair::visibleOffer(),"180140 no stale, owned, inverse, composite or implicit action");
                        trial=j;trial.before.hidden.push_back(L"HID\\FOREIGN");trial.before.applications={L"OTHER",L"YMCC"};
                        const auto xboxIdentity=g_machineIdentity;
                        classicAllyX();
                        observe(trial,"virtual-target-disabled");
                        checkLoss(repair::visibleOffer()==oldHost && !repair::board(),
                            "155552 explicit repair offered without treating the classic as the Xbox model");
                        repair::offeredEpoch=0;g_machineIdentity=xboxIdentity;
                        observe(trial,"virtual-target-disabled");
                        checkLoss(repair::visibleOffer()==oldHost && j.hiddenByUs.empty(),
                            "180140 explicit repair offered, no ownership transfer or automatic mutation");
                    }
                    inputHostStop("virtual-target-disabled");
                    const auto preRelease=detail("hidhide.p-hid-restore");
                    checkLoss(preRelease.value("status","")=="prehidden-rog-game-path-preserved",
                        "180140 real pre-release cannot report an unsent unhide: "+shape);
                    checkLoss(id && verify::rogOffSignal.baseline.host==oldHost &&
                        verify::rogOffSuccessReceipt.requestId==id && !g_inputHostProcess,
                        "real Stop keeps prior signal duty until current input: "+shape);
                    if(shape=="off-unrelated")++verify::rogOffSignal.baseline.host;
                    g_xinputConnectedMask=g_xinputVirtualEndpointMask=0;
                    tick(0);
                }
                if(shape=="external"||shape=="off-returned")g_xinputConnectedMask|=4;
                if(shape=="returned"){g_xinputSourceReconfirmMask=0;g_xinputPhysicalSourceMask=1;g_xinputConnectedMask=3;}
                if(shape=="expired")startProtectionClock+=30001;
                tick(2100);tick(100);
                const auto v=g_virtualStartProtection.view(startProtectionClock);
                cases.back()["returnBoundary"][shape]={{"on",repair::episode.on},{"ticket",v.requestId},
                    {"epoch",g_inputHostEpoch},{"counter",g_inputHostEpochCounter.load()},{"phase",v.phase},
                    {"first",repair::episode.first},{"offReceipt",verify::rogOffSuccessReceipt.requestId},
                    {"signal",verify::rogOffSignal.requestId},{"busy",verify::busyLocked()},
                    {"clean",verify::disabledCleanLocked()},{"intent",g_inputHostVirtualIntentRevision.load()},
                    {"observedIntent",repair::episode.intent},{"enabled",g_realStickTest.virtualTargetEnabled},
                    {"lastStop",detail("input-host-cleanup-evidence")}};
                const bool late=shape.starts_with("late-");
                const bool attempt=late||shape=="lost"||shape=="persistent"||shape=="off"||shape=="write-refused";
                checkLoss(writes==unsigned(attempt)&&calls<=1,"exact current loss alone enables once: "+shape);
                if(shape=="on-redirected"){
                    checkLoss(!calls && !writes && g_inputHostPrepared,"guard: no ON write under Game Bar redirect");
                    g_gamebarTraceInputRedirected=0;++g_gamebarTraceVersion;
                    tick(250);tick(1400);
                    checkLoss(!writes,"guard: no pre-redirect time credited after release");
                    tick(750);
                    checkLoss(writes==1 && calls==1,"guard: normal ON enable after fresh post-redirect grace");
                    g_xinputSourceReconfirmMask=0;g_xinputPhysicalSourceMask=1;g_xinputConnectedMask=3;
                }
                if(late){
                    const int oldRedirect=g_gamebarTraceInputRedirected.exchange(0);
                    const int oldVisible=g_gamebarTraceVisible.exchange(0);
                    g_xinputSourceReconfirmMask=0;g_xinputPhysicalSourceMask=1;g_xinputConnectedMask=3;
                    tick(400);
                    startProtectionClock+=11000;fixturePowerClockOffset+=11000;
                    const auto phase=shape=="late-failed"?"failure":"success";
                    checkLoss(g_virtualStartProtection.finishVerification(ticket,phase,startProtectionClock),"180140 original switch final: "+shape);
                    g_inputHostSwitchVerificationPending=0;tick(54000);
                    g_xinputSourceReconfirmMask=1;g_xinputPhysicalSourceMask=0;g_xinputConnectedMask=2;
                    g_gamebarTraceInputRedirected=1;
                    if(shape!="late-no-edge")repair::dropped();
                    tick(shape=="late-delayed-worker"?181000:0);tick(69000);
                    if(shape=="late-redirect")checkLoss(detail("input-host-rog-source-return").value("stage","")=="runtime-loss-observed",
                        "180140 receipt before Game Bar release, no write yet");
                    checkLoss(calls==1 && writes==1 && g_inputHostPrepared,"180140 no operation during redirected input: "+shape);
                    if(shape=="late-expired")tick(120000);
                    if(shape=="late-returned"){g_xinputSourceReconfirmMask=0;g_xinputPhysicalSourceMask=1;g_xinputConnectedMask=3;}
                    if(shape=="late-host")++a.context.host;
                    if(shape=="late-epoch")++repair::dropHost;
                    if(shape=="late-no-ack")a={};
                    if(shape=="late-intent")++g_inputHostVirtualIntentRevision;
                    if(shape=="late-power")g_inputHostPowerAdmissionRevoked=true;
                    if(shape=="late-external")g_xinputConnectedMask|=4;
                    g_gamebarTraceInputRedirected=0;
                    tick(300);tick(1500);
                    if(shape=="late-short-redirect")g_gamebarTraceVersion.fetch_add(2);
                    if(shape=="late-replaced-game"){
                        auto& j=g_hidHideVisibilityJournal;
                        auto changed=pad;
                        changed.deviceInstanceId+="2";changed.physicalIdentity=changed.deviceInstanceId+"|"+changed.baseContainerDeviceInstanceId;
                        changed.sourcePath.insert(changed.sourcePath.find("#{"),"2");
                        j.physical=changed;j.physicalSources={changed};
                        g_xinputReconfirmIdentity=ascii_lower(changed.physicalIdentity);
                    }
                    checkLoss(calls==1,"180140 fresh samples must span grace after redirect: "+shape);
                    tick(650);tick(250);
                    if(shape=="late-busy"){
                        checkLoss(writes==1 && calls==2 && detail("input-host-rog-source-return").value("stage","")=="validation-deferred",
                            "180140 a lost final confirmation is not a write");
                        g_xinputSlotUnknownMask=0;tick(500);tick(500);
                    }
                    const bool interrupted=shape=="late-short-redirect" || shape=="late-session-redirect";
                    if(interrupted){
                        checkLoss(writes==1,"guard: no stale enable across a fast redirect at "+shape);
                        tick(600);tick(800);
                        checkLoss(writes==1,"guard: grace counted from first new sample only "+shape);
                        tick(1400);
                    }
                    if(shape=="late-delayed-worker")checkLoss(!repair::latePending() && calls==1,
                        "guard: scheduling delay cannot renew a runtime loss budget");
                    if(shape=="late-replaced-game")checkLoss(calls==1,"guard: a different game interface cannot inherit a pending loss");
                    const bool intervene=interrupted || shape=="late-redirect" || shape=="late-persistent" || shape=="late-repeat" || shape=="late-busy";
                    checkLoss(writes==1+unsigned(intervene) && calls==writes+unsigned(shape=="late-busy" || shape=="late-session-redirect"),
                        "180140 only a new exact sustained loss after success: "+shape);
                    if(intervene)checkLoss(detail("input-host-rog-source-return").value("stage","")=="runtime-enable",
                        "180140 runtime action does not borrow switch");
                    if(shape!="late-persistent"){
                        g_xinputSourceReconfirmMask=0;g_xinputPhysicalSourceMask=1;g_xinputConnectedMask=3;
                        tick(300);
                        checkLoss(!repair::latePending(),"180140 idle again after recovery: "+shape);
                        if(shape=="late-repeat"){
                            g_xinputSourceReconfirmMask=1;g_xinputPhysicalSourceMask=0;g_xinputConnectedMask=2;
                            repair::dropped();tick(300);tick(2100);
                            checkLoss(writes==3,"180140 a distinct real second loss can recover once");
                            g_xinputSourceReconfirmMask=0;g_xinputPhysicalSourceMask=1;g_xinputConnectedMask=3;
                        }
                    }
                    g_gamebarTraceInputRedirected=oldRedirect;g_gamebarTraceVisible=oldVisible;
                }
                g_gamebarTraceVersion=originalBarVersion;
                g_gamebarTraceInputRedirected=originalBarRedirect;
                if(shape=="lost" || shape.starts_with("port-") || shape=="parent-changed" ||
                   shape=="pid-changed" || shape=="no-control" || shape=="write-refused"){
                    g_xinputSourceReconfirmMask=0;g_xinputPhysicalSourceMask=1;g_xinputConnectedMask=3;
                }
                tick(4500);
                checkLoss(!traced("hidhide-cycle:pre-release"),"unchanged prehidden path never resets the USB port: "+shape);
                if(shape=="off"){
                    const auto token=repair::visibleOffer();
                    const auto savedIo=g_msiNativeForegroundTestIo;
                    const auto savedParent=fixtureRog180140GameParent;
                    startProtectionClock+=30001;fixturePowerClockOffset+=30001;g_inputHostSwitchVerificationPending=0;
                    const auto offer=repair::offer;
                    // ROG205051, 0.0.54.0 56174500, RC73XA. Replay one offer
                    // continuously, not independent resets between clicks.
                    // Wall times are evidence labels only; no waits or hardware.
                    {
                        using Hint=repair::OfferState;
                        const auto savedWatch=g_msiNativeForegroundWatchGameSources.load();
                        const auto savedPending=g_msiNativeForegroundCyclePending.load();
                        const auto savedActive=g_msiNativeForegroundLease.active;
                        const auto path=U2W(pad.deviceInstanceId);
                        auto state=offer.state;
                        unsigned writes=0,reads=0;
                        const auto step=[&](const char* at,const char* stage,unsigned expectedWrites,unsigned expectedReads){
                            const auto result=repair::returnVisibility(token,[]{return true;});
                            const auto log=detail("input-host-rog-visibility-return");
                            const auto success=std::string_view(stage)=="exact-game-path-clear";
                            checkLoss(result.value("reason","")==stage && result.value("ok",false)==success &&
                                writes==expectedWrites && reads==expectedReads &&
                                log.value("unhideAttempted",!success)==success && log.value("unhideAccepted",!success)==success &&
                                log.value("configurationReturned",!success)==success && log.value("externalVisibility","")=="unknown",
                                std::string("205051 single-offer read/write receipt ")+at);
                            cases.back()["rog205051"].push_back({{"at",at},{"result",result},{"commands",writes},
                                {"reads",reads},{"offerStillLive",repair::visibleOffer()==token}});
                        };
                        g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& snap){++reads;snap=state;return true;};
                        g_msiNativeForegroundTestIo.visibility=[&](const std::wstring& target,bool hide){
                            ++writes;
                            checkLoss(!hide && target==path,"205051 one command for selected game interface, not root");
                            std::erase(state.hidden,target);return true;
                        };
                        fixtureRog180140GameParent=U2W(pad.baseContainerDeviceInstanceId);
                        fixtureRogDeferredPortKind=0;
                        g_msiNativeForegroundWatchGameSources=23;g_msiNativeForegroundCyclePending=false;
                        g_msiNativeForegroundLease.active=true;
                        checkLoss(repair::offerState(token,1)==Hint::Foreground && repair::offerState(0,0)==Hint::Ready,
                            "205051 locally live XInput cannot authorize recovery through foreground owner; unrelated UI unchanged");
                        for(const auto at:{"20:05:39.702","20:05:40.517","20:05:41.151","20:05:43.106"})
                            step(at,"isolation",0,0);
                        g_msiNativeForegroundWatchGameSources=0;g_msiNativeForegroundCyclePending=true;
                        checkLoss(repair::offerState(token,0)==Hint::Refresh,"205051 isolation OFF still has an in-flight refresh");
                        step("control:refresh-not-terminal","refresh-pending",0,0);
                        g_msiNativeForegroundLease.active=false;g_msiNativeForegroundCyclePending=false;
                        fixtureRog180140GameParent.clear();
                        checkLoss(repair::offerState(token,0)==Hint::NoInput,"205051 helper completion is not a device arrival");
                        step("20:05:49.441","device-changed",0,0);
                        checkLoss(repair::visibleOffer()==token && hidHideSnapshotEquals(state,offer.state),
                            "205051 isolation and missing path must keep offer and all settings unchanged");
                        fixtureRog180140GameParent=U2W(pad.baseContainerDeviceInstanceId);
                        checkLoss(repair::offerState(token,1)==Hint::Ready && !writes && !reads,
                            "205051 20:05:49.838 actual return only permits another user action, never auto-replay");
                        step("20:05:50.383","exact-game-path-clear",1,2);
                        step("control:replayed-click","expired",1,2);
                        checkLoss(!repair::visibleOffer() && state.hidden==std::vector<std::wstring>{L"HID\\FOREIGN"} &&
                            state.cloaking && state.inverseRaw==offer.state.inverseRaw && state.applications==offer.state.applications,
                            "205051 selected MI05 stays absent, unrelated entries untouched; external opening is separate field evidence");
                        g_msiNativeForegroundWatchGameSources=savedWatch;g_msiNativeForegroundCyclePending=savedPending;
                        g_msiNativeForegroundLease.active=savedActive;
                    }
                    checkLoss(token && !g_inputHostProcess && nativeLifecycleEventIsBase("input-host-rog-visibility-return"),
                        "180140 exact offer survives original Host retirement");
                    for(const std::string mode:{"stale","changed-port","owner","no-publication","changed-power","new-intent","inventory",
                            "different-pad","late-removed","inverse","root-hidden","other-app","other-path","query-failed","already-clear",
                            "write-failed","still-hidden","post-query-failed","post-other-app","already-clear-removed","post-device-removed",
                            "post-power-retired","post-root-hidden","new-isolation","post-isolation","clear"}){
                        repair::offeredEpoch=token;
                        auto snapshot=offer.state;
                        const auto originalEdge=g_msiNativeForegroundEdge.load();
                        bool publication=true;unsigned reads=0,commands=0;
                        const auto path=U2W(pad.deviceInstanceId);
                        fixtureRog180140GameParent=mode=="inventory"?L"":U2W(pad.baseContainerDeviceInstanceId);
                        if(mode=="different-pad")fixtureRog180140GameParent+=L"_OTHER";
                        fixtureRogDeferredPortKind=mode=="changed-port"?1:0;
                        if(mode=="owner")g_msiNativeForegroundLease.active=true;
                        if(mode=="inverse")snapshot.inverseRaw="on";
                        if(mode=="root-hidden")snapshot.hidden.push_back(U2W(pad.baseContainerDeviceInstanceId));
                        if(mode=="other-app")snapshot.applications.push_back(L"OTHER_APP");
                        if(mode=="other-path")snapshot.hidden.push_back(L"OTHER_PATH");
                        if(mode.starts_with("already-clear"))std::erase(snapshot.hidden,path);
                        g_msiNativeForegroundTestIo.snapshot=[&](auto& out){
                            out=snapshot;++reads;
                            if(mode=="new-intent")++g_inputHostVirtualIntentRevision;
                            if(mode=="new-isolation" || (mode=="post-isolation" && reads==2))++g_msiNativeForegroundEdge;
                            if(mode=="changed-power")publication=false;
                            if(mode=="late-removed" || mode=="already-clear-removed" ||
                               (reads==2 && mode=="post-device-removed"))fixtureRog180140GameParent.clear();
                            if(reads==2 && mode=="post-power-retired")publication=false;
                            if(reads==2 && mode=="post-root-hidden")out.hidden.push_back(U2W(pad.baseContainerDeviceInstanceId));
                            if(reads==2 && mode=="post-other-app")out.applications.clear();
                            return mode!="query-failed" && !(mode=="post-query-failed" && reads==2);
                        };
                        g_msiNativeForegroundTestIo.visibility=[&](const std::wstring& target,bool hide){
                            ++commands;checkLoss(!hide && target==path,"180140 only the exact MI05 leaf may be unhidden");
                            if(mode=="write-failed")return false;
                            if(mode!="still-hidden")std::erase(snapshot.hidden,target);
                            return true;
                        };
                        const auto run=[&]{return repair::returnVisibility(token+(mode=="stale"),[&]{return publication && mode!="no-publication";});};
                        const auto result=run();
                        const bool mutates=mode=="write-failed" || mode=="still-hidden" || mode.starts_with("post-") || mode=="clear";
                        const bool success=mode=="clear" || mode=="already-clear";
                        cases.back()["rog180140"][mode]={{"reads",reads},{"commands",commands},{"result",result}};
                        checkLoss(result.value("ok",false)==success && commands==unsigned(mutates),
                            "180140 exact user intent plus positive readback: "+mode);
                        if(!success)checkLoss(repair::visibleOffer()==token,"205051 no offer consumption on unproven result: "+mode);
                        if(success)checkLoss(!repair::visibleOffer() && !run().value("ok",true) &&
                            commands==unsigned(mutates) && snapshot.hidden==std::vector<std::wstring>{L"HID\\FOREIGN"} &&
                            snapshot.cloaking && snapshot.applications==offer.state.applications,
                            "180140 one-shot action preserves cloak and unrelated configuration: "+mode);
                        if(mode=="post-query-failed" || mode=="post-other-app"){
                            const auto kept=snapshot.applications;
                            if(mode=="post-other-app"){
                                snapshot.applications.clear();
                                const auto retry=run();
                                checkLoss(!retry.value("ok",true) && repair::visibleOffer()==token && commands==1,
                                    "guard: incomplete readback must not turn green on an unrelated app-list change");
                                snapshot.applications=kept;
                            }
                            const auto verified=run();
                            checkLoss(verified.value("ok",false) && verified.value("reason","")=="already-clear" &&
                                commands==1 && !repair::visibleOffer(),"guard: recheck an uncertain write without issuing it twice: "+mode);
                        }
                        g_msiNativeForegroundEdge=originalEdge;
                        g_msiNativeForegroundLease.active=false;
                    }
                    // The same disabled-Host boundary on the classic must
                    // still require explicit intent and a present internal pad.
                    {
                        const auto xboxIdentity=g_machineIdentity;
                        classicAllyX();repair::offeredEpoch=token;
                        auto state=offer.state;unsigned reads=0,writes=0;
                        g_msiNativeForegroundTestIo.snapshot=[&](auto& out){++reads;out=state;return true;};
                        g_msiNativeForegroundTestIo.visibility=[&](const auto& path,bool hide){
                            ++writes;if(hide || path!=U2W(pad.deviceInstanceId))return false;
                            std::erase(state.hidden,path);return true;
                        };
                        fixtureRog180140GameParent=U2W(pad.baseContainerDeviceInstanceId);
                        fixtureRogDeferredPortKind=1;
                        const auto blocked=repair::returnVisibility(token,[]{return true;});
                        checkLoss(blocked.value("reason","")=="device-changed" && !writes && !reads,
                            "155552 never unhide an external port");
                        fixtureRogDeferredPortKind=0;
                        const auto result=repair::returnVisibility(token,[]{return true;});
                        checkLoss(result.value("ok",false) && writes==1 && reads==2 && !repair::visibleOffer() &&
                            state.hidden==std::vector<std::wstring>{L"HID\\FOREIGN"},
                            "155552 one user click removes only MI05 with separate readback");
                        cases.back()["allyX155552"]["manual"]={{"external",blocked},{"internal",result},{"writes",writes},{"reads",reads}};
                        g_machineIdentity=xboxIdentity;
                    }
                    {
                        const auto priorCounter=g_inputHostEpochCounter.exchange(0);
                        const auto priorCold=repair::coldIssued.exchange(0);
                        {
                            // No Hosted debt and no warmup ticket. The native
                            // writer lives in a separate store, not target-return.
                            const auto wasRequested=g_inputHostLifecycleWorkRequested.exchange(false);
                            auto previousQueue=std::move(g_inputHostLifecycleWorkQueue);
                            g_inputHostLifecycleWorkQueue.clear();
                            inputHostTargetReturnQueueColdStartup();
                            inputHostTargetReturnQueueColdStartup();
                            checkLoss(inputHostTargetReturnHistorySettledLocked() && !g_inputHostBootConfigRetry &&
                                g_inputHostLifecycleWorkRequested && g_inputHostLifecycleWorkQueue.size()==1 &&
                                g_inputHostLifecycleWorkQueue.front().reason=="startup-owned-return" && !g_inputHostProcess,
                                "disabled Ally schedules one native return without a Hosted obligation or a warmup retry");
                            g_inputHostLifecycleWorkQueue=std::move(previousQueue);
                            g_inputHostLifecycleWorkRequested=wasRequested;
                        }
                        const auto path=U2W(pad.deviceInstanceId);
                        auto state=offer.state;
                        unsigned writes=0,reads=0;
                        g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& out){++reads;out=state;return true;};
                        g_msiNativeForegroundTestIo.visibility=[&](const std::wstring& key,bool hide){
                            ++writes;if(hide || key!=path)return false;
                            std::erase(state.hidden,path);return true;
                        };
                        repair::offeredEpoch=0;
                        repair::observeColdGame(pad,state,{"OTHER"});
                        repair::observeColdGame(pad,state,{pad.deviceInstanceId,"OTHER"});
                        auto invalid=state;invalid.hidden.push_back(U2W(pad.baseContainerDeviceInstanceId));
                        repair::observeColdGame(pad,invalid,{pad.deviceInstanceId});
                        invalid=state;invalid.inverseRaw="on";
                        repair::observeColdGame(pad,invalid,{pad.deviceInstanceId});
                        invalid=state;std::erase(invalid.hidden,path);
                        repair::observeColdGame(pad,invalid,{pad.deviceInstanceId});
                        checkLoss(!repair::visibleOffer() && !repair::coldIssued,"192554 reject wrong leaf/root/inverse/visible");
                        repair::observeColdGame(pad,state,{pad.deviceInstanceId});
                        const auto cold=repair::visibleOffer();
                        checkLoss(cold==1 && !reads && !writes,"192554 cold offer is read-only");
                        g_inputHostEpochCounter=1;
                        checkLoss(!repair::visibleOffer() && repair::visibilityToken(1)>cold &&
                            !repair::returnVisibility(cold,[]{return true;}).value("ok",true) && !reads && !writes,
                            "192554 first Host invalidates cold token");
                        g_inputHostEpochCounter=0;
                        repair::observeColdGame(pad,state,{pad.deviceInstanceId});
                        checkLoss(repair::visibleOffer()==cold && !writes && !reads,"identical observation does not churn tickets");
                        const auto priorPower=g_powerGeneration.fetch_add(1);
                        checkLoss(!repair::visibleOffer(),"suspend generation invalidates previous cold notice");
                        repair::observeColdGame(pad,state,{pad.deviceInstanceId});
                        const auto resumed=repair::visibleOffer();
                        checkLoss(resumed>cold && !repair::returnVisibility(cold,[]{return true;}).value("ok",true) &&
                            !writes && !reads,"new-generation observation reoffers without replaying stale click");
                        state.applications.push_back(L"EXTRA");
                        repair::observeColdGame(pad,state,{pad.deviceInstanceId});
                        const auto renewed=repair::visibleOffer();
                        checkLoss(renewed>resumed && !repair::returnVisibility(resumed,[]{return true;}).value("ok",true) &&
                            !reads && !writes,"changed allowlist requires another explicit offer");
                        // RC73XA 232805: during a blocking visibility snapshot
                        // a second thread observes HostMx busy. It may neither
                        // send/renew nor revoke this previously confirmed ACK.
                        const auto oldEnabled=g_controllerFrontendIsolationEnabled.exchange(true);
                        auto proof=std::make_shared<FocusLightIsolationTicket>();
                        const auto previousTicket=g_focusLightIsolationTicket.exchange(proof);
                        auto valve=std::make_shared<NativeGameValveSnapshot>();
                        valve->discoveryState=NativeGameDiscoveryState::Complete;
                        valve->qualificationObservedAt=GetTickCount64();
                        valve->qualificationPower=proof->power=currentPowerGeneration();
                        valve->qualificationRulesEpoch=proof->rules=g_gameRulesEpoch.load();
                        valve->qualificationInventory=ymcc::gameInventory::invalidation.load();
                        proof->host=g_inputHostEpochMirror.load();proof->source=g_msiMainSourceRevision.load();
                        proof->intent=InputHostVirtualIntentMutation::lightRevision.load();proof->topology=g_xinputTopologyEpoch.load();
                        const auto previousValve=g_gameValveObservation.exchange(valve);
                        auto lease=std::make_shared<SteamLightGamepadLeaseState>();
                        auto on=std::make_shared<SteamLightGamepadIntent>();
                        lease->proof=on->proof=proof;lease->nativeOnly=true;on->lease=lease;on->enabled=true;
                        const auto oldLease=g_steamLightGamepadLeaseState.exchange(lease);
                        const auto oldOn=g_steamLightGamepadIntent.exchange(on);
                        // The fixture advanced its power only to retire the
                        // earlier offer. Publish a matching native Ready fact.
                        checkLoss(captureSharedPowerLifecycle(proof->sharedPower) && sharedPowerLifecycleCurrent(proof->sharedPower),
                            "232805 current shared power fixture");
                        const auto ack=GetTickCount64()+3000;
                        const auto savedUi=g_msiNativeForegroundTestIo.ui;
                        g_msiNativeForegroundTestIo.ui=[](){return true;}; // ordinary isolation would be demanded
                        const auto probe=[&](bool shouldHold){
                            bool deferred=false,current=false,eligible=false;
                            std::thread other([&]{
                                current=focusLightIsolationCurrent(&deferred);
                                eligible=msiNativeForegroundUiEligible();
                            });
                            other.join();
                            checkLoss(eligible!=shouldHold,shouldHold?
                                "232805 confirmed repair does not enqueue a competing UI isolation edge":
                                "232805 unconfirmed repair does not suppress ordinary UI isolation");
                            checkLoss(!current && deferred==shouldHold &&
                                (g_focusLightIsolationTicket.load()==proof)==shouldHold,
                                shouldHold?"232805 host-busy defers only existing ACK without allowing navigation send":
                                    "232805 ordinary Host contention still revokes proof");
                        };
                        {
                            std::lock_guard<InputHostMutex> hold(g_inputHostMx);
                            repair::RepairLightGuard unconfirmed;
                            checkLoss(!unconfirmed.proof,"232805 no hold on a missing or expired light ACK");
                            probe(false);
                        }
                        g_focusLightIsolationTicket.store(proof);lease->acknowledgedDeadline=ack;
                        g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& out){
                            ++reads;out=state;
                            checkLoss(proof->rogRepairAckUntil==ack,"232805 exact ACK deadline, never extended");
                            probe(true);return true;
                        };
                        const auto result=repair::returnVisibility(renewed,[]{return true;});
                        checkLoss(!proof->rogRepairAckUntil && lease->acknowledgedDeadline==ack,
                            "232805 no surviving wait or renewed Steam lease after explicit return");
                        g_msiNativeForegroundTestIo.ui=savedUi;
                        g_focusLightIsolationTicket.store(previousTicket);g_gameValveObservation.store(previousValve);
                        g_steamLightGamepadLeaseState.store(oldLease);g_steamLightGamepadIntent.store(oldOn);
                        g_controllerFrontendIsolationEnabled=oldEnabled;
                        g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& out){++reads;out=state;return true;};
                        checkLoss(result.value("ok",false) && writes==1 && reads==2 && !repair::visibleOffer() &&
                            state.hidden==std::vector<std::wstring>{L"HID\\FOREIGN"},
                            "192554 only explicit cold action clears same MI05");
                        repair::observeColdGame(pad,state,{pad.deviceInstanceId});
                        checkLoss(!repair::visibleOffer() && writes==1 && reads==2,"confirmed clear never reprompts");
                        // 224233: same OFF generation, later mouse configuration.
                        // An identical list must not revive the consumed token
                        // or suppress the new opportunity for explicit recovery.
                        state.hidden.push_back(path);
                        repair::observeColdGame(pad,state,{pad.deviceInstanceId});
                        const auto again=repair::visibleOffer();
                        checkLoss(again>renewed && !repair::returnVisibility(renewed,[]{return true;}).value("ok",true) &&
                            reads==2 && writes==1,"224233 identical re-hide is offered once and never replays a click");
                        const auto mouseEpoch=g_nativeDesktopMouseVisibilityEpoch.exchange(1);
                        checkLoss(repair::offerState(again,1)==repair::OfferState::Foreground,
                            "224233 mouse ownership blocks repair even if local XInput is live");
                        g_nativeDesktopMouseVisibilityEpoch=mouseEpoch;
                        auto clear=state;std::erase(clear.hidden,path);
                        clear.valid=false;repair::observeColdGame(pad,clear,{pad.deviceInstanceId});
                        clear.valid=true;repair::observeColdGame(pad,clear,{"OTHER"});
                        checkLoss(repair::visibleOffer()==again,"224233 unknown read or different XUSB cannot dismiss the warning");
                        repair::observeColdGame(pad,clear,{pad.deviceInstanceId});
                        checkLoss(!repair::visibleOffer() && reads==2 && writes==1,
                            "224233 external same-pad clear retires the stale notice with no write");
                        repair::observeColdGame(pad,state,{pad.deviceInstanceId});
                        const auto latest=repair::visibleOffer();
                        checkLoss(latest>again && !repair::returnVisibility(again,[]{return true;}).value("ok",true) &&
                            reads==2 && writes==1,"224233 previous authorization stays retired after reappearance");
                        const auto finalRepair=repair::returnVisibility(latest,[]{return true;});
                        checkLoss(finalRepair.value("ok",false) && reads==4 && writes==2 && !repair::visibleOffer() &&
                            state.hidden==clear.hidden,"224233 fresh explicit action returns only the inherited MI05");
                        g_powerGeneration=priorPower;
                        repair::coldIssued=priorCold;g_inputHostEpochCounter=priorCounter;
                    }
                    g_msiNativeForegroundTestIo=savedIo;
                    fixtureRog180140GameParent=savedParent;
                    fixtureRogDeferredPortKind=0;repair::offeredEpoch=0;repair::offer={};
                }
                if(shape=="persistent" || shape=="late-persistent")checkLoss(!g_inputHostProcess&&!g_inputHostPrepared&&!g_hidHideVisibilityJournal.active&&g_inputHostFaultHoldsStart&&
                    traced("stop:fault-stop:rog-physical-source-lost"),"unrecovered original target retires without rebuilding");
                else checkLoss(!traced("stop:fault-stop:rog-physical-source-lost"),"no unrelated Stop: "+shape);
                cases.back()["rog160318"].push_back({{"shape",shape},{"attempts",calls},{"writes",writes},
                    {"trace",g_startEntrySeam.trace},{"stage",detail("input-host-rog-source-return")}});
                g_rogSessionOpsFakeActive=savedFake;g_rogSessionOpsFake=savedOps;
                g_rog.hasControl=savedControl;g_rog.identityMatched=savedIdentity;
                g_rog.productId=savedPid;g_rog.controlPath=savedPath;
                fixtureRog160318ControlParent.clear();g_inputHostPowerAdmissionRevoked=false;
                if(g_inputHostProcess)inputHostStop("offline-owned-cleanup");
            }
            checkLoss(nativeLifecycleEventIsBase("input-host-rog-source-return"),"recovery receipt is exported by default");
            repair::episode={};fixtureXinputSourceLive=savedLive;g_hardwareWriteGate=savedGate;
            g_inputHostFallbackXinputRead=savedFallback;g_inputHostVirtualIntentRevision=savedIntent;
            g_inputHostRequestedPersonaMatchesBound=savedMatch;g_xinputReconfirmPhysicalRoot=savedRoot;
        }
        // Also consume the real production Start insertion, so deleting its
        // call while retaining the helper cannot leave this regression green.
        initialTicket=initialPrep();
        g_inputHostProcess=nullptr;g_inputHostHello=false;g_inputHostEpoch=0;g_inputHostEpochMirror=0;
        g_inputHostRunId.clear();g_inputHostBoundPersona.clear();g_inputHostBuildPersona.clear();
        const auto previousTerminate=std::set_terminate(fixtureOffTerminate);
        const auto previousInvalid=_set_invalid_parameter_handler(fixtureOffInvalidParameter);
        fixturePersistOffCheckpoints=true;fixtureOffCheckpoint("ROG-initial-Start-before");
        const bool completeStart=inputHostStart();
        cases.back()["initialStartTrace"]=g_startEntrySeam.trace;
        fixtureOffCheckpoint("ROG-initial-Start-after");

        const auto hideAt=std::find(g_startEntrySeam.trace.begin(),g_startEntrySeam.trace.end(),"hidhide-apply");
        const auto prepareAt=std::find(g_startEntrySeam.trace.begin(),g_startEntrySeam.trace.end(),"pipe:PREPARE_TARGET");
        initialCheck(completeStart&&fixtureRogInitialDiscoveryReads==1&&g_xinputPhysicalSourceMask==1&&
            g_xinputSourceReconfirmMask.load()==0&&g_inputHostPrepared&&
            detail("input-host-started").value("physicalSourcePending",true)==false,
            "actual Start repairs empty initial identity before target instead of publishing source-pending");
        initialCheck(hideAt!=g_startEntrySeam.trace.end()&&prepareAt!=g_startEntrySeam.trace.end()&&hideAt<prepareAt&&
            fixtureRogDeferredCycles.empty()&&g_virtualStartProtection.view(startProtectionClock).requestId==initialTicket,
            "actual Start preserves original hide before PREPARE target and original player request");
        inputHostStop("offline-owned-cleanup");
        fixtureOffCheckpoint("ROG-initial-Stop-after");fixturePersistOffCheckpoints=false;
        std::set_terminate(previousTerminate);_set_invalid_parameter_handler(previousInvalid);
        cases.back()["initialIdentityFieldCounterexample"]={{"nativePid",10440},{"hostEpochs",json::array({1,2})},
            {"fieldStartTimes",json::array({"2026-11-03T14:43:19.865","2026-11-03T14:48:28.595"})},
            {"savedIdentity",""},{"currentIdentity",""},{"oldResult","source remains locked/pending until PS5 switch"},
            {"actualCompleteStartArmCovered",false},{"physicalDiscoveryAndTopologyInert",true}};
        // ROG164155 PID11292: the child hide returned, the original root
        // reservation survived but dispatch did not. No initial refresh ran.
        // This is one original execution completion, not Stop/Start recovery.
        InitialHostEvent partialHost;
        if(!partialHost.handle)throw std::runtime_error("partial-ROG-fixture-event");
        const auto partialPrep=[&](const std::string& shape="valid"){
            const auto deadline=prep(true);fixtureRogPartialEnabled=true;fixtureRogPartialShape=shape;
            g_inputHostProcess=partialHost.handle;g_inputHostHello=true;g_inputHostPrepared=true;
            g_inputHostNeutralized=true;g_inputHostActive=true;g_inputHostHostInstanceId="ROG164155-private-instance";
            fixtureXinputSourceLive=true;g_xinputAdmittedMask=g_xinputPreTargetSlots=1;
            g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;
            g_xinputSlotIdentityResolvedEpoch[0]=g_xinputSlotIdentityEpoch.load();
            g_xinputPreTargetBoundaryScanned=true;g_xinputBoundaryScanEpoch=g_xinputTopologyEpoch.load();
            g_inputHostBoundPowerGeneration=currentPowerGeneration();g_inputHostBoundPersona="steamdeck";
            return deadline;
        };
        const auto partialAttempted=[](){std::lock_guard<std::mutex> guard(g_inputHostDeferredPhysicalHideMx);
            return g_inputHostDeferredPhysicalHide.executionContinuationAttempted;};
        const auto partialCheck=[&](bool ok,const std::string& label){check(ok,("ROG164155 "+label).c_str());};
        for(const char* shape:{"valid","root-only"}){
            const auto deadline=partialPrep(shape);const auto request=g_virtualStartProtection.view(startProtectionClock).requestId;
            const auto run=g_inputHostRunId;const auto host=g_inputHostEpoch;const auto beforePrepares=std::count(g_startEntrySeam.trace.begin(),g_startEntrySeam.trace.end(),"pipe:PREPARE_TARGET");
            const auto beforePartialState=state();const auto beforeForbidden=forbiddenIo;
            const auto queued=dispatch();
            cases.back()["partialRuns"].push_back({{"shape",shape},{"before",beforePartialState},{"after",state()},
                {"hideCalls",hides()},{"snapshots",fixtureRogPartialSnapshotReads},{"forbiddenBefore",beforeForbidden},
                {"forbiddenAfter",forbiddenIo},{"events",fixtureEvents},{"trace",g_startEntrySeam.trace}});
            partialCheck(hides()==2&&fixtureRogPartialSnapshotReads==3&&fixtureRogDeferredSnapshots.size()==3&&
                fixtureRogDeferredSnapshots[2]["debtBefore"].value("configurationApplied",false)&&
                !fixtureRogDeferredSnapshots[2]["debtBefore"].value("configurationReady",true)&&fixtureRogDeferredCycles.size()==1&&
                inputHostLateHideEpisodeAlreadyCompleted(queued.episode)&&!debtRetained(),
                std::string("real worker completes one partial original hide before its sole refresh: ")+shape);
            partialCheck(g_virtualStartProtection.view(startProtectionClock).requestId==request&&g_inputHostRunId==run&&
                g_inputHostEpoch==host&&g_inputHostProcess==partialHost.handle&&
                std::count(g_startEntrySeam.trace.begin(),g_startEntrySeam.trace.end(),"pipe:PREPARE_TARGET")==beforePrepares&&
                fixtureRogDeferredCycles.size()==1&&fixtureRogDeferredCycles[0].value("deadline",0ULL)==deadline&&
                detail("input-host-rog-hide-continuation").value("configurationCompleted",false),
                std::string("completion keeps original request target and absolute budget: ")+shape);
        }
        for(const char* shape:{"unknown","invalid","none-hidden","already-complete","cloak-off","app-missing","inverse-unknown","inverse-on"}){
            partialPrep(shape);const auto queued=dispatch();
            partialCheck(hides()==1&&fixtureRogDeferredCycles.empty()&&!partialAttempted()&&debtRetained()&&
                !inputHostLateHideEpisodeAlreadyCompleted(queued.episode),
                std::string("unknown or non-partial configuration cannot authorize another write: ")+shape);
        }
        partialPrep();{
            std::ofstream invalidWriter(fspath::path(fixtureTargetReturnRecordPath()+L".rog-cli"));invalidWriter<<"invalid-writer-state";
        }
        const auto unknownWriter=dispatch();
        partialCheck(hides()==1&&fixtureRogDeferredCycles.empty()&&!partialAttempted()&&debtRetained()&&
            !inputHostLateHideEpisodeAlreadyCompleted(unknownWriter.episode),
            "unreadable original writer journal withholds continuation rather than assuming quiet");
        for(const int port:{-1,1}){
            partialPrep();fixtureRogDeferredPortKind=port;const auto queued=dispatch();
            partialCheck(hides()==1&&fixtureRogDeferredCycles.empty()&&!partialAttempted()&&debtRetained()&&
                !inputHostLateHideEpisodeAlreadyCompleted(queued.episode),
                "external or unknown root never gains continuation "+std::to_string(port));
        }
        for(const char* fault:{"transport","retired-pipe","wrong-run","empty-identity","unowned-root","mixed-roots","cycle-spent"}){
            partialPrep();fixtureRogPartialAfterFirst=[&](){auto& j=g_hidHideVisibilityJournal;const std::string value=fault;
                if(value=="transport")g_inputHostTransportFault=true;
                else if(value=="retired-pipe")g_inputHostPipeRetired=true;
                else if(value=="wrong-run")j.transactionId+="-other";
                else if(value=="empty-identity")j.physical.physicalIdentity.clear();
                else if(value=="unowned-root")j.hiddenByUs={U2W(j.physical.deviceInstanceId)};
                else if(value=="mixed-roots"){auto other=j.physical;other.baseContainerDeviceInstanceId+="_OTHER";j.physicalSources.push_back(other);}
                else{std::lock_guard<std::mutex> lock(g_inputHostDeferredPhysicalHideMx);g_inputHostDeferredPhysicalHide.refreshAttempted=true;}
            };const auto queued=dispatch();
            partialCheck(hides()==1&&fixtureRogDeferredCycles.empty()&&!partialAttempted()&&debtRetained()&&
                !inputHostLateHideEpisodeAlreadyCompleted(queued.episode),
                std::string("unproven original owner or spent cycle cannot continue: ")+fault);
        }
        for(const char* shape:{"retry-failed","after-unknown","after-still-missing","after-cloak-off","after-app-missing"}){
            partialPrep(shape);const auto queued=dispatch();
            partialCheck(hides()==2&&fixtureRogDeferredCycles.empty()&&partialAttempted()&&debtRetained()&&
                !inputHostLateHideEpisodeAlreadyCompleted(queued.episode)&&
                !detail("input-host-rog-hide-continuation").value("configurationCompleted",true),
                std::string("accepted writes need a complete readback before any refresh: ")+shape);
        }
        partialPrep("retry-failed");const auto failedPartial=dispatch();
        inputHostQueueWakePhysicalHide("xinput-connect");inputHostRunQueuedLifecycleWork();
        partialCheck(hides()==3&&fixtureRogDeferredCycles.empty()&&partialAttempted()&&debtRetained()&&
            !inputHostLateHideEpisodeAlreadyCompleted(failedPartial.episode),
            "another source notification cannot replenish the original completion attempt");
        for(const unsigned readAt:{1u,2u})for(const char* boundary:{"OFF","Host","power","deadline","identity","transport"}){
            const auto deadline=partialPrep();bool boundarySeen=false;fixtureRogPartialDuringSnapshot=[&](unsigned read){if(read!=readAt)return;boundarySeen=true;
                const std::string value=boundary;
                if(value=="transport")g_inputHostTransportFault=true;
                else if(value=="OFF")g_realStickTest.virtualTargetEnabled=false;
                else if(value=="Host"){++g_inputHostEpoch;g_inputHostEpochMirror=g_inputHostEpoch;}
                else if(value=="power")g_powerGeneration.fetch_add(1,std::memory_order_acq_rel);
                else if(value=="deadline")startProtectionClock=deadline;
                else g_hidHideVisibilityJournal.physicalSources.front().deviceInstanceId+="_OTHER";
            };const auto queued=dispatch();
            partialCheck(boundarySeen&&hides()==(readAt==1?1:2)&&fixtureRogDeferredCycles.empty()&&debtRetained()&&
                !inputHostLateHideEpisodeAlreadyCompleted(queued.episode),
                "readback cannot complete retired scope "+std::to_string(readAt)+"/"+boundary);
        }
        partialPrep();bool sourceGuard=false,targetGuard=false;
        fixtureRogPartialDuringRetry=[&](){auto changed=g_hidHideVisibilityJournal.physicalSources;
            changed.front().deviceInstanceId+="_OTHER";sourceGuard=!inputHostRogPartialHideSourcesCurrent(changed);
            const auto& physical=g_hidHideVisibilityJournal.physical;
            targetGuard=!inputHostRogPartialHideTargetsCurrent({physical.deviceInstanceId,physical.baseContainerDeviceInstanceId,"HID_EXTRA"});
            fixtureRogPartialShape="retry-failed";
        };dispatch();partialCheck(sourceGuard&&targetGuard&&fixtureRogDeferredCycles.empty(),
            "Refresh scope rejects re-resolved source or additional target under the active original completion");
        cases.back()["partialHideFieldCounterexample"]={{"nativePid",11292},{"start","2026-11-03T16:38:49.745"},
            {"originalHideFailed","2026-11-03T16:38:51.948"},{"childHidden",true},{"rootHidden",false},
            {"originalRefreshOutcome","not-requested"},{"oldFinal","success"},
            {"hideAndSnapshotPortsInert",true},{"actualWorkerAndCompletionHelper",true}};
        g_inputHostProcess=nullptr;g_inputHostHello=false;g_inputHostPrepared=false;g_inputHostPrepareMayHaveReachedHost=false;
        fixtureRogInitialIdentityEnabled=false;
        fixtureRogDeferredJournalSeed=fixtureRogDeferredCycleEnabled=false;
        fixtureLateHideDuringDecision={};inputHostDeferredPhysicalHideClear();
        g_physicalReleaseWindowNeutral=false;g_powerGeneration.store(savedPower,std::memory_order_release);
    };
    for(const auto& row:{ScopeCase{"ROG",YmccFamily::AsusRogAlly,"ROG Ally",true},
        ScopeCase{"ROG-X",YmccFamily::AsusRogAllyX,"ROG Ally X",true},
        ScopeCase{"GPD",YmccFamily::Gpd,"G1617",true},
        ScopeCase{"Unknown",YmccFamily::Unknown,"unknown",true},
        ScopeCase{"unregistered-MSI",YmccFamily::MsiClaw,"unregistered",true},
        ScopeCase{"disarmed-MSI",YmccFamily::MsiClaw,"MS-1T91",false}}){
        prepare();g_machineIdentity.family=row.family;g_machineIdentity.product=row.product;
        g_msiDinputRouteDinputArmed=row.armed;
        cases.push_back({{"name",std::string("compatibility/")+row.name}});
        check(!inputHostLateHideManagedMsiRouteType(),"compatibility route stays outside pending-required scope");
        check(inputHostQueueLifecycleWork("late-hide-after-source-return"),"compatibility empty work enters real queue");
        inputHostRunQueuedLifecycleWork();
        check(decision()=="apply"&&hides()==1&&drained(),"compatibility empty-work decision and hide remain original");
        cases.back()["events"]=fixtureEvents;
        deferredSourceReturn(row);
    }
    for(const char* board:{"MS-1T41","MS-1T42","MS-1T52","MS-1T8K","MS-1T91"}){
        prepare();g_machineIdentity.product=board;
        cases.push_back({{"name",std::string("registered-board/")+board}});
        check(inputHostLateHideManagedMsiRouteType(),"registered armed MSI board is recognized by actual authority");
        check(inputHostQueueLifecycleWork("late-hide-after-source-return"),"registered-board empty work enters real queue");
        inputHostRunQueuedLifecycleWork();
        check(decision()==(enabled?"refused-msi-missing-pending":"apply")&&hides()==(enabled?0:1)&&drained(),"registered-board consumer follows only the compiled pending policy");
        cases.back()["events"]=fixtureEvents;
    }
    prepare();cases.push_back({{"name","failed-hide-retries-through-real-worker"}});
    const auto failedEp=episode();g_startEntrySeam.hidHideApplyResult=false;
    check(enqueue(failedEp)==Outcome::Enqueued,"failed-hide episode is admitted");inputHostRunQueuedLifecycleWork();
    check(hides()==1&&!inputHostLateHideEpisodeAlreadyCompleted(failedEp),"failed actual hide does not complete episode");
    g_startEntrySeam.hidHideApplyResult=true;
    check(enqueue(failedEp)==Outcome::Enqueued,"same episode retry remains admissible after failed hide");inputHostRunQueuedLifecycleWork();
    check(hides()==2&&inputHostLateHideEpisodeAlreadyCompleted(failedEp)&&drained(),"real worker successfully completes legal failed-hide retry");
    cases.back()["events"]=fixtureEvents;
    prepare();cases.push_back({{"name","new-source-generation-is-new-real-episode"}});
    const auto oldEp=episode();check(enqueue(oldEp)==Outcome::Enqueued,"old source episode admitted");inputHostRunQueuedLifecycleWork();
    check(inputHostLateHideEpisodeAlreadyCompleted(oldEp),"old source episode actually completed");
    {std::lock_guard<std::mutex> lock(g_msiMainSourceMx);g_msiMainSource.generation=12;}
    auto newEp=episode();++newEp.sourceGen;
    check(!inputHostLateHideEpisodeAlreadyCompleted(newEp)&&enqueue(newEp)==Outcome::Enqueued,"new source and record generations legally enter actual queue");inputHostRunQueuedLifecycleWork();
    check(hides()==2&&inputHostLateHideEpisodeAlreadyCompleted(newEp)&&drained(),"new generation is hidden and completed by actual worker");
    cases.back()["events"]=fixtureEvents;
    prepare();cases.push_back({{"name","source-refusal-is-reversible-before-completion"}});
    const auto retryEp=episode();check(enqueue(retryEp)==Outcome::Enqueued,"source-refusal episode admitted");
    {std::lock_guard<std::mutex> lock(g_msiMainSourceMx);g_msiMainSource.generation=12;}
    inputHostRunQueuedLifecycleWork();
    check(decision()=="refused-source"&&hides()==0&&!inputHostLateHideEpisodeAlreadyCompleted(retryEp),"real worker refuses stale record without completing episode");
    {std::lock_guard<std::mutex> lock(g_msiMainSourceMx);g_msiMainSource.generation=11;}
    check(enqueue(retryEp)==Outcome::Enqueued,"restored valid source permits same-episode retry");inputHostRunQueuedLifecycleWork();
    check(hides()==1&&inputHostLateHideEpisodeAlreadyCompleted(retryEp)&&drained(),"actual worker completes retry after valid source return");
    cases.back()["events"]=fixtureEvents;
    prepare();cases.push_back({{"name","exit-refuses-enqueue-and-already-queued-hide"}});
    const auto exitEp=episode();g_inputHostExitFence=true;
    check(enqueue(exitEp)==Outcome::Refused,"exit fence refuses real late-hide enqueue");
    g_inputHostExitFence=false;check(enqueue(exitEp)==Outcome::Enqueued,"late-hide can enqueue before exit");
    g_inputHostExitFence=true;inputHostRunQueuedLifecycleWork();
    check(hides()==0&&!inputHostLateHideEpisodeAlreadyCompleted(exitEp)&&drained(),"exit consumer refuses already queued hide and releases claim");
    cases.back()["events"]=fixtureEvents;

    // SOURCE-DIRECTED ONLY. Field empty jobs carried nonzero tokens; this case
    // injects first-token0 ordering and makes no claim it occurred on hardware.
    prepare();cases.push_back({{"name","source-directed-empty-token0-new-token1"},{"fieldAttribution",false}});
    const auto cornerEp=episode();unsigned long long injectedToken=0;bool hookFired=false;
    fixtureLateHideAfterEmptyDecision=[&](){
        hookFired=true;
        check(enqueue(cornerEp)==Outcome::Enqueued,"log boundary submits real new episode after empty token0 decision");
        InputHostLateHidePendingView injected;inputHostLateHidePendingRead(&injected);injectedToken=injected.token;
        check(injected.hasPending&&injectedToken==1,"actual producer commits token1 at empty decision boundary");
    };
    check(inputHostQueueLifecycleWork("late-hide-after-source-return"),"first residual job is queued with initial token0");
    inputHostRunQueuedLifecycleWork();
    InputHostLateHidePendingView afterCorner;inputHostLateHidePendingRead(&afterCorner);
    check(hookFired&&decision()==(enabled?"refused-msi-missing-pending":"apply")&&hides()==(enabled?0:1),"empty token0 worker follows compiled policy while actual producer runs at log port");
    check(afterCorner.hasPending&&afterCorner.token==injectedToken&&inputHostLateHideEpisodeEqual(afterCorner.episode,cornerEp),"empty-token0 worker preserves newly enqueued token1 pending");
    check(g_inputHostLifecycleWorkRequested.load()&&!g_inputHostLifecycleWorkInFlight.load(),"new producer work remains queued after empty worker releases claim");
    cases.back()["afterEmpty"]={{"hasPending",afterCorner.hasPending},{"token",afterCorner.token},{"runId",afterCorner.episode.runId},{"hideCalls",hides()}};
    inputHostRunQueuedLifecycleWork();
    check(hides()==1&&inputHostLateHideEpisodeAlreadyCompleted(cornerEp)&&drained(),"new token1 episode is consumed and completed exactly once");
    cases.back()["afterNewReal"]={{"hideCalls",hides()},{"completed",inputHostLateHideEpisodeAlreadyCompleted(cornerEp)}};
    cases.back()["events"]=fixtureEvents;
    // The original clear/apply behavior outside managed MSI stays unchanged.
    for(const auto family:{YmccFamily::AsusRogAllyX,YmccFamily::Gpd}){
        prepare();g_machineIdentity.family=family;
        cases.push_back({{"name",family==YmccFamily::Gpd?"source-directed-token0-legacy-GPD":"source-directed-token0-legacy-ROG"},{"fieldAttribution",false}});
        const auto commonEp=episode();bool commonHook=false;
        fixtureLateHideAfterEmptyDecision=[&](){commonHook=true;check(enqueue(commonEp)==Outcome::Enqueued,"legacy boundary producer uses real enqueue");};
        check(inputHostQueueLifecycleWork("late-hide-after-source-return"),"legacy token0 work is queued");inputHostRunQueuedLifecycleWork();
        InputHostLateHidePendingView common;inputHostLateHidePendingRead(&common);
        check(commonHook&&!inputHostLateHideManagedMsiRouteType()&&!common.hasPending&&common.token==1&&hides()==1,"common token0 worker retains original clear and apply decisions");
        inputHostRunQueuedLifecycleWork();check(drained()&&hides()==2,"legacy queued followup keeps original consumer behavior");
        cases.back()["events"]=fixtureEvents;
    }
    fixtureLateHideAfterEmptyDecision={};

    check(forbiddenIo==0,"bounded late-hide suite executes no forbidden external I/O");
    fixtureWakeScenario=false;g_inputHostExitFence=false;
}
#endif
