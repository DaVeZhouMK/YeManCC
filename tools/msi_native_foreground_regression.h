#pragma once
// Invoked only by the production-TU offline runner; all device/process I/O is
// injected. Test the real runtime, not a duplicate implementation of it.
// The full field suite and mutation probes consume these same policy assertions.
// A probe selects prerequisites and assertions; it never supplies replacement behavior.
template<class Check>
static void msiNativeForegroundFieldPolicyChecks(Check&& fieldCheck,unsigned fieldProduct,
    const std::string& familyRoot,const std::string& familyHid,
    const ymcc::msi::NativeForegroundXusbInterface& endpoint) {
    using ymcc::nativeForeground::Profile;
    fieldCheck("field ROG active HID XUSB identity remains recognized",ymcc::nativeForeground::xusbTargetAdmitted(Profile::Rog,familyRoot,endpoint));
    fieldCheck("field ROG registered physical root has family root-cycle authority",
        ymcc::nativeForeground::nativeRootPortCycleAllowed(Profile::Rog,familyRoot));
    if(fieldProduct==0x1b4c)fieldCheck("field ROGX known unsafe HID leaf policy remains quarantined",
        !ymcc::nativeForeground::gameNodeRefreshMutationAllowed(Profile::Rog,familyRoot,familyHid));
}
static std::pair<unsigned,unsigned> msiNativeForegroundRegression(bool mutationProbesOnly=false,bool priorityProbesOnly=false,bool nativeOffProbesOnly=false,const char* preHostWriterCase=nullptr) {
    unsigned cases=0,failures=0,discoveries=0,inventories=0,xusbInventories=0,reads=0,polls=0,cloakWrites=0;
    bool ui=true,cloak=true,exempt=true,inverseOff=true,readOk=true,hideOk=true,unhideOk=true,cloakOk=true;
    bool mainPresent=true,rootPresent=true,loseFocus=false,stalePower=false,staleEdge=false,cloakReadbackMismatch=false;
    unsigned sourceCount=1;
    ULONGLONG retryTick=1000;
    unsigned peer1902=0; // 1=physical gaming,2=virtual gaming,3=auxiliary
    bool thirdGamePresent=true,currentInventoryComplete=true;
    unsigned thirdGameUsage=5;
    int gameRefreshResult=0;
    json gameRefreshTerminalDiagnostic=nullptr;
    std::size_t gameRefreshTerminalDiagnosticWrites=0;
    std::vector<std::string> gameRefreshes;
    int cycleResult=0,pollResult=-1;
    std::function<void()> duringHideCycle;
    std::vector<std::wstring> hidden,apps;
    std::vector<std::pair<std::wstring,bool>> writes;
    std::vector<bool> cycles;
    std::vector<std::string> jobs,virtualJobs;
    const std::string root="USB\\VID_0DB0&PID_1901\\00006F64096B22E7";
    std::string candidateRoot=root;
    MsiNativeForegroundXusbInventory xusbInventory;
    bool loseXusbLocation=false,failXusbHide=false;
    const std::string xusbId="USB\\VID_0DB0&PID_1901&IG_00\\XUSB-GAME";
    std::wstring location=L"PCIROOT(0)#PCI(1400)#USBROOT(0)#USB(4)";
    auto check=[&](const char* name,bool ok){++cases;if(!ok)++failures;std::cout<<(ok?"PASS ":"FAIL ")<<"native-only: "<<name<<"\n";};
    auto source=[&](){HidHidePhysicalIdentity s;s.resolved=true;s.vendorId=0x0db0;s.productId=0x1901;s.usagePage=1;s.usage=5;
        s.deviceInstanceId="HID\\VID_0DB0&PID_1901&IG_01\\PHYSICAL";s.baseContainerDeviceInstanceId=candidateRoot;return s;};
    auto returnedGameSource=[&](){auto value=source();value.deviceInstanceId="HID\\VID_0DB0&PID_1901&IG_03\\PHYSICAL";return value;};
    auto row=[&](const std::string& id,unsigned vid,unsigned pid,unsigned page,unsigned usage,const std::string& base){
        HidHideInterfaceRecord r;r.instanceId=id;r.baseContainerDeviceInstanceId=base;r.vendorId=vid;r.productId=pid;r.usagePage=page;r.usage=usage;return r;};
    auto reset=[&](){
        g_machineIdentity.family=YmccFamily::MsiClaw;g_machineIdentity.manufacturer="MICRO-STAR INTERNATIONAL CO., LTD.";
        g_machineIdentity.product="MS-1T91";g_machineIdentity.resolved=true;
        g_realStickTest.enabled=true;g_realStickTest.virtualTargetEnabled=false;g_realStickTest.virtualTargetPersona="disabled";
        g_inputHostProcess=nullptr;g_inputHostReleaseQuarantined=false;g_inputHostExitFence=false;
        g_hidHideVisibilityJournal=HidHideVisibilityJournal{};
        {std::lock_guard<std::mutex> carriedLock(g_hidHideCarriedMx);g_hidHideCarriedResponsibility=HidHideCarriedResponsibility{};}
        // R3/journal ownership belongs to one case, including legacy no-ticket cases.
        g_virtualStartProtection.~VirtualStartProtection();
        new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
        g_inputHostStartProtectionBoundTicket=0;
        g_inputReady=true;g_powerGeneration=3;g_powerLifecycle=PowerLifecycle::Ready;
        g_physicalReleaseWindowStage=0;g_physicalReleaseWindowTransition=0;g_physicalReleaseWindowNeutral=false;
        g_msiNativeForegroundLease=MsiNativeForegroundLease{};g_msiNativeForegroundEdge=1;
        g_msiNativeForegroundRetry={};retryTick=1000;
        g_msiNativeForegroundVirtualYieldPending=false;
        g_msiNativeForegroundSourceRetryNeeded=false;g_msiNativeForegroundSourceRetryGeneration=0;
        g_msiNativeForegroundSourceSettleDue=0;
        g_nativeForegroundReturnRetryDue=0;
        msiNativeForegroundSetGameSourceWatchLocked(0);
        thirdGamePresent=currentInventoryComplete=true;thirdGameUsage=5;gameRefreshResult=0;gameRefreshes.clear();
        gameRefreshTerminalDiagnostic=nullptr;gameRefreshTerminalDiagnosticWrites=0;
        g_msiNativeForegroundTestIo.arrivalSource={};
        g_msiNativeForegroundTestIo.xboxFse=[] { return false; };
        g_msiNativeForegroundTestIo.fullscreenGame=[] { return false; };
        g_msiNativeForegroundDesiredUi=false;g_msiNativeForegroundCyclePending=false;g_msiNativeForegroundResumePending=false;
        g_msiNativeForegroundWorkPowerDeferred=false;g_msiNativeForegroundTestIo.beforeCycleDispatch={};
        g_msiNativeForegroundPowerHold=false;g_msiNativeForegroundSuspendedGeneration=0;g_msiNativeForegroundLastResumeGeneration=currentPowerGeneration();
        g_sharedPowerSuspendSerial=0;g_msiNativeForegroundLastReadySuspendSerial=0;
        g_msiNativeForegroundPowerTransitionObserved=false;
        g_msiNativeForegroundPowerHoldCommitTick=g_lastPowerResumeCommitTick.load(std::memory_order_acquire);
        g_msiNativeForegroundObserver=nullptr;g_msiNativeForegroundObserverActive=true;g_msiNativeForegroundObserverRequested=false;
        discoveries=inventories=xusbInventories=reads=polls=cloakWrites=0;sourceCount=1;candidateRoot=root;peer1902=0;
        xusbInventory=MsiNativeForegroundXusbInventory{};xusbInventory.complete=true;loseXusbLocation=failXusbHide=false;duringHideCycle={};
        ui=cloak=exempt=inverseOff=readOk=hideOk=unhideOk=cloakOk=mainPresent=rootPresent=true;
        loseFocus=stalePower=staleEdge=cloakReadbackMismatch=false;cycleResult=0;pollResult=-1;
        hidden.clear();writes.clear();cycles.clear();jobs.clear();virtualJobs.clear();apps={hidHideCurrentModulePath()};
    };
    g_msiForegroundTestIo.locations=[&](const std::string& r){return rootPresent && r==root?std::vector<std::wstring>{location}:std::vector<std::wstring>{};};
    g_msiNativeForegroundTestIo.candidates=[&](){++discoveries;std::vector<HidHidePhysicalIdentity> result;
        for(unsigned n=0;n<sourceCount;++n)result.push_back(source());
        if(peer1902){auto peer=source();peer.productId=0x1902;
            peer.deviceInstanceId="HID\\VID_0DB0&PID_1902&MI_00&COL01\\PEER";
            peer.baseContainerDeviceInstanceId=peer1902==2?"ROOT\\HIDMAESTRO\\VIRTUAL":"USB\\VID_0DB0&PID_1902\\PEER";
            if(peer1902==3)peer.usagePage=0xff00;result.push_back(peer);}
        return result;};
    g_msiNativeForegroundTestIo.inventory=[&](const HidHidePhysicalIdentity&){++inventories;
        std::vector<HidHideInterfaceRecord> rows;
        if(mainPresent)rows.push_back(row(source().deviceInstanceId,0x0db0,0x1901,1,5,root));
        rows.push_back(row("HID\\VID_0DB0&PID_1901&IG_02\\PHYSICAL",0x0db0,0x1901,1,5,root));
        if(thirdGamePresent)rows.push_back(row("HID\\VID_0DB0&PID_1901&IG_03\\PHYSICAL",0x0db0,0x1901,1,thirdGameUsage,root));
        rows.push_back(row("HID\\VENDOR",0x0db0,0x1901,0xff00,1,root));
        rows.push_back(row("HID\\KEYBOARD",0x0db0,0x1901,1,6,root));
        rows.push_back(row("HID\\MOUSE",0x0db0,0x1901,1,2,root));
        rows.push_back(row("HID\\CONSUMER",0x0db0,0x1901,0x0c,1,root));
        rows.push_back(row("HID\\SENSOR",0x0db0,0x1901,0x20,1,root));
        rows.push_back(row("HID\\OTHER-MSI",0x0db0,0x1901,1,5,"USB\\OTHER"));
        rows.push_back(row("HID\\OTHER-VENDOR",0x0b05,0x1901,1,5,root));
        rows.push_back(row("HID\\VIGEM\\VIRTUAL",0x0db0,0x1901,1,5,root));
        if(stalePower)g_powerGeneration.fetch_add(1);
        if(staleEdge)g_msiNativeForegroundEdge.fetch_add(1);
        return rows;};
    g_msiNativeForegroundTestIo.xusbInventory=[&](const HidHidePhysicalIdentity&){++xusbInventories;if(loseXusbLocation)rootPresent=false;return xusbInventory;};
    g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& s){++reads;if(!readOk)return false;
        s.valid=true;s.cloaking=cloak;s.inverseRaw=inverseOff?"off":"on";s.hidden=hidden;s.applications=exempt?apps:std::vector<std::wstring>{};return true;};
    g_msiNativeForegroundTestIo.visibility=[&](const std::wstring& path,bool hide){writes.push_back({path,hide});
        if(hide && (!hideOk || (failXusbHide && hidHideContainsPath({path},xusbId))))return false;if(!hide && !unhideOk)return false;
        if(hide){if(!hidHideContainsPath(hidden,W2U(path)))hidden.push_back(path);}
        else hidden.erase(std::remove_if(hidden.begin(),hidden.end(),[&](const auto& x){return hidHideContainsPath({x},W2U(path));}),hidden.end());
        if(loseFocus && hide)ui=false;return true;};
    g_msiNativeForegroundTestIo.cloak=[&](bool enabled){++cloakWrites;if(!cloakOk)return false;if(!cloakReadbackMismatch)cloak=enabled;return true;};
    g_msiNativeForegroundTestIo.cycle=[&](const std::string& r,const std::wstring& l,bool restoring){
        if(r!=root || l!=location){++failures;std::cout<<"FAIL native-only: cycle exact root/location\n";}
        if(!restoring && duringHideCycle)duringHideCycle();
        cycles.push_back(restoring);return cycleResult;};
    g_msiNativeForegroundTestIo.poll=[&](){++polls;return pollResult;};
    g_msiNativeForegroundTestIo.ui=[&](){return ui;};
    g_msiNativeForegroundTestIo.queue=[&](){jobs.push_back("msi-native-foreground");};
    g_msiNativeForegroundTestIo.virtualQueue=[&](const std::string& r){virtualJobs.push_back(r);};
    unsigned observerQueues=0,observerStarts=0,observerStops=0;
    bool observerResult=true;
    g_msiNativeForegroundTestIo.observerQueue=[&](){++observerQueues;};
    g_msiNativeForegroundTestIo.observerStart=[&](){++observerStarts;return observerResult;};
    g_msiNativeForegroundTestIo.observerStop=[&](){++observerStops;};
    g_msiNativeForegroundTestIo.inventoryComplete=[&](){return currentInventoryComplete;};
    g_msiNativeForegroundTestIo.gameRefresh=[&](const HidHidePhysicalIdentity& target,const std::wstring& position){
        gameRefreshes.push_back(target.deviceInstanceId);
        if(target.baseContainerDeviceInstanceId!=root || position!=location){++failures;return 2;}
        return gameRefreshResult;
    };
    auto enter=[&](){msiNativeForegroundUiEvent();msiNativeForegroundHandleWork();};
    auto leave=[&](){ui=false;msiNativeForegroundUiEvent();msiNativeForegroundHandleWork();};
    g_msiNativeForegroundTestIo.clock=[&](){return retryTick;};
    g_msiNativeForegroundTestIo.readerExemption=[&](){exempt=true;return true;};
    g_msiNativeForegroundTestIo.readerInverseOff=[&](){return inverseOff;};
    if(!nativeOffProbesOnly && !preHostWriterCase){
    if(!mutationProbesOnly){
        for(const std::string persona:{"disabled","steamdeck"})for(const bool verifying:{false,true}){
            reset();
            const auto ticket=g_virtualStartProtection.admit(persona,inputHostStartProtectionNow()).requestId;
            if(verifying)(void)g_virtualStartProtection.beginVerification(ticket,"success",inputHostStartProtectionNow());
            enter();
            check("priority admitted player ON or OFF prevents new native isolation before settings converge",
                ticket&&!g_msiNativeForegroundLease.active&&discoveries==0&&writes.empty()&&cycles.empty());
            msiNativeForegroundObserveSource(source(),12);msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            check("priority source callbacks and maintenance cannot hide during player execution or inspection",
                discoveries==0&&writes.empty()&&cycles.empty()&&!g_msiNativeForegroundLease.active);
        }
        reset();
        {
            const InputHostVirtualIntentMutation mutation;
            enter();
            check("priority partial virtual settings update prevents native acquisition",
                discoveries==0&&writes.empty()&&cycles.empty()&&!g_msiNativeForegroundLease.active);
        }
        msiNativeForegroundUiEvent(true);msiNativeForegroundHandleWork();
        check("priority completed settings update permits ordinary native summon again",
            g_msiNativeForegroundLease.active&&cycles==std::vector<bool>{false});
        leave();
        for(const bool pending:{false,true}){
            reset();hidden={L"HID\\FOREIGN-PRIORITY"};cycleResult=pending?1:0;enter();
            const auto ticket=g_virtualStartProtection.admit("disabled",inputHostStartProtectionNow()).requestId;
            const bool admitted=msiNativeForegroundBeforeVirtualWork("virtual-target-disabled");
            check("priority OFF returns only native-owned configuration before completing",
                ticket&&hidden==std::vector<std::wstring>{L"HID\\FOREIGN-PRIORITY"}&&
                (pending?!admitted:admitted)&&
                (pending?g_msiNativeForegroundLease.configurationReturned:!g_msiNativeForegroundLease.active));
            check("priority OFF cannot replace a still-live helper",
                g_msiNativeForegroundCyclePending==pending&&cycles.size()==(pending?1U:2U));
            if(pending){
                cycleResult=0;pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                check("priority original OFF resumes once after serialized native return",
                    !g_msiNativeForegroundLease.active&&!g_msiNativeForegroundCyclePending&&
                    virtualJobs==std::vector<std::string>{"virtual-target-disabled"}&&cycles.size()==2);
            }
            msiNativeForegroundUiEvent(true);msiNativeForegroundHandleWork();
            check("priority OFF inspection cannot reacquire the just-returned physical controller",
                !g_msiNativeForegroundLease.active&&hidden==std::vector<std::wstring>{L"HID\\FOREIGN-PRIORITY"}&&cycles.size()==2);
        }
        reset();cycleResult=1;enter();
        g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="steamdeck";
        (void)msiNativeForegroundBeforeVirtualWork("persona-transition");
        const bool faultAdmitted=msiNativeForegroundBeforeVirtualWork("fault-stop:priority-probe");
        check("priority mandatory fault replaces parked Start without racing the live helper",
            !faultAdmitted&&g_msiNativeForegroundLease.configurationReturned&&hidden.empty()&&
            g_msiNativeForegroundCyclePending&&cycles.size()==1&&
            g_msiNativeForegroundLease.deferredVirtualWork==std::vector<std::string>{"fault-stop:priority-probe"});
        cycleResult=0;pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        check("priority late helper completion resumes fault cleanup without resurrecting parked Start",
            !g_msiNativeForegroundLease.active&&!g_msiNativeForegroundCyclePending&&
            virtualJobs==std::vector<std::string>{"fault-stop:priority-probe"}&&hidden.empty());
        reset();enter();unhideOk=false;
        (void)g_virtualStartProtection.admit("disabled",inputHostStartProtectionNow());
        const auto owned=g_msiNativeForegroundLease.owned;
        check("priority request cannot erase failed native configuration return",
            !msiNativeForegroundBeforeVirtualWork("virtual-target-disabled")&&g_msiNativeForegroundLease.active&&
            !g_msiNativeForegroundLease.configurationReturned&&g_msiNativeForegroundLease.owned==owned&&
            !hidden.empty()&&virtualJobs.empty());
        unhideOk=true;msiNativeForegroundHandleWork();
        check("priority recovered readback finishes original OFF without a new hide",
            !g_msiNativeForegroundLease.active&&hidden.empty()&&
            virtualJobs==std::vector<std::string>{"virtual-target-disabled"});
        reset();cycleResult=1;enter();
        g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="steamdeck";
        const auto originalRequest=g_virtualStartProtection.admit("steamdeck",inputHostStartProtectionNow());
        const auto originalWire=ymcc::inputHost::queuedPlayerStart::bind("persona-transition");
        check("priority original player wire remains bound while native return is pending",
            originalRequest.accepted&&originalWire.starts_with(ymcc::inputHost::queuedPlayerStart::prefix)&&
            !msiNativeForegroundBeforeVirtualWork(originalWire)&&
            g_msiNativeForegroundLease.deferredVirtualWork==std::vector<std::string>{originalWire});
        cycleResult=0;pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        check("priority helper completion requeues the exact original player wire",
            virtualJobs==std::vector<std::string>{originalWire}&&!g_msiNativeForegroundLease.active);
        const auto nextRequestTick=inputHostStartProtectionNow()+ymcc::VirtualStartProtection::maxMs;
        (void)g_virtualStartProtection.view(nextRequestTick);
        const auto nextRequest=g_virtualStartProtection.admit("steamdeck",nextRequestTick);
        ymcc::inputHost::queuedPlayerStart::Work oldWork;
        check("priority old parked player wire is rejected after a newer request without rebinding",
            nextRequest.accepted&&nextRequest.requestId!=originalRequest.requestId&&
            ymcc::inputHost::queuedPlayerStart::decode(originalWire,oldWork)&&oldWork.bound&&
            ymcc::inputHost::queuedPlayerStart::stale(oldWork)!=nullptr&&
            !g_inputHostProcess&&!g_hidHideVisibilityJournal.active);
        reset();enter();
        check("priority ordinary native maintenance preserves an active summon without a virtual request",
            msiNativeForegroundBeforeVirtualWork("source-reconcile")&&g_msiNativeForegroundLease.active&&
            !hidden.empty()&&cycles==std::vector<bool>{false});
        leave();
        auto pendingPower=[&]{return g_sleepPowerDispatch.window(PBT_APMQUERYSUSPEND,retryTick);};
        reset();
        auto receipt=pendingPower();enter();
        check("priority public suspend ingress prevents discovery and hide before local suspend",
            receipt && g_powerLifecycle==PowerLifecycle::Ready && !g_msiNativeForegroundPowerHold &&
            !discoveries && writes.empty() && cycles.empty() && !g_msiNativeForegroundLease.active);
        g_sleepPowerDispatch.complete(receipt);msiNativeForegroundHandleWork();
        check("priority cancelled query still allows the same currently visible summon",cycles==std::vector<bool>{false});
        leave();
        reset();enter();
        const auto oldAttempt=g_msiNativeForegroundLease.refreshAttemptEdge;
        const auto newWritesBeforeReturn=writes.size();
        g_msiNativeForegroundTestIo.beforeCycleDispatch=[&]{receipt=pendingPower();};
        leave();
        check("priority suspend during inverse dispatch returns exact visibility but does not consume a cycle",
            receipt && hidden.empty() && writes.size()==2*newWritesBeforeReturn && cycles==std::vector<bool>{false} &&
            g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.configurationReturned &&
            !g_msiNativeForegroundLease.cycleForRestore && g_msiNativeForegroundLease.refreshAttemptEdge==oldAttempt &&
            !g_msiNativeForegroundLease.refreshFailed && g_msiNativeForegroundWorkPowerDeferred);
        g_msiNativeForegroundTestIo.beforeCycleDispatch={};
        g_sleepPowerDispatch.complete(receipt);
        ymcc::sleeppower::SharedPowerV1 ready;
        const bool readyKnown=captureSharedPowerLifecycle(ready);
        const auto oldQueue=jobs.size();
        g_inputReady=false;
        msiNativeForegroundSharedPowerReady(ready);msiNativeForegroundSharedPowerReady(ready);msiNativeForegroundMaintenance();
        check("priority duplicate public Ready preserves original inverse debt until the reader is ready",
            readyKnown && jobs.size()==oldQueue && g_msiNativeForegroundWorkPowerDeferred &&
            g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.configurationReturned &&
            hidden.empty() && cycles==std::vector<bool>{false});
        g_inputReady=true;
        msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();msiNativeForegroundHandleWork();
        msiNativeForegroundSharedPowerReady(ready);msiNativeForegroundSharedPowerReady(ready);
        check("priority duplicate public Ready resumes only the original inverse cycle once",
            readyKnown && jobs.size()==oldQueue+1 && !g_msiNativeForegroundLease.active &&
            !g_msiNativeForegroundWorkPowerDeferred && cycles==std::vector<bool>({false,true}));
        reset();enter();
        const auto coalescedQueue=jobs.size();
        const auto coalescedEdge=g_msiNativeForegroundEdge.load();
        const auto coalescedGeneration=currentPowerGeneration();
        const bool oldReadyKnown=captureSharedPowerLifecycle(ready);
        ++g_sharedPowerSuspendSerial;
        check("priority same-generation suspend serial invalidates native lease before Ready projection",
            oldReadyKnown && !msiNativeForegroundLeaseCurrent() && currentPowerGeneration()==coalescedGeneration &&
            !g_msiNativeForegroundPowerHold && hardwareWriteAllowed() && !hidden.empty());
        msiNativeForegroundSharedPowerReady(ready);
        check("priority stale Ready cannot consume or enqueue coalesced native return",
            jobs.size()==coalescedQueue && g_msiNativeForegroundEdge==coalescedEdge);
        const bool coalescedReadyKnown=captureSharedPowerLifecycle(ready);
        msiNativeForegroundSharedPowerReady(ready);msiNativeForegroundSharedPowerReady(ready);
        check("priority same-generation new Ready queues reconciliation once without a raw suspend",
            coalescedReadyKnown && jobs.size()==coalescedQueue+1 && g_msiNativeForegroundEdge==coalescedEdge+1);
        ui=false;msiNativeForegroundHandleWork();
        check("priority coalesced Ready returns owned paths without refreshing the retired period",
            hidden.empty() && !g_msiNativeForegroundLease.active && cycles==std::vector<bool>{false});
        reset();hidden={L"HID\\FOREIGN-PRIORITY"};enter();
        ymcc::sleeppower::SharedPowerV1 beforeResumeOnly;
        const bool beforeResumeOnlyKnown=captureSharedPowerLifecycle(beforeResumeOnly);
        g_msiNativeForegroundLastResumeGeneration=beforeResumeOnly.generation;
        g_msiNativeForegroundLastReadySuspendSerial=beforeResumeOnly.suspendSerial;
        const auto resumeOnlyQueue=jobs.size();
        const auto resumeOnlyEdge=g_msiNativeForegroundEdge.load();
        msiNativeForegroundSharedPowerReady(beforeResumeOnly);
        ++g_powerGeneration;
        ui=false;msiNativeForegroundSharedPowerReady(beforeResumeOnly);
        check("priority unchanged and retired Ready do not queue resume-only reconciliation",
            beforeResumeOnlyKnown && !msiNativeForegroundLeaseCurrent() && jobs.size()==resumeOnlyQueue &&
            g_msiNativeForegroundEdge==resumeOnlyEdge && g_msiNativeForegroundLease.active);
        const bool resumeOnlyKnown=captureSharedPowerLifecycle(ready);
        msiNativeForegroundSharedPowerReady(ready);msiNativeForegroundSharedPowerReady(ready);
        check("priority resume-only new generation queues one return even without a suspend serial change",
            resumeOnlyKnown && ready.suspendSerial==beforeResumeOnly.suspendSerial && !g_msiNativeForegroundPowerHold &&
            jobs.size()==resumeOnlyQueue+1 && g_msiNativeForegroundEdge==resumeOnlyEdge+1);
        msiNativeForegroundHandleWork();
        check("priority resume-only retirement returns exact paths without an old inverse refresh",
            !g_msiNativeForegroundLease.active && hidden==std::vector<std::wstring>{L"HID\\FOREIGN-PRIORITY"} &&
            cycles==std::vector<bool>{false});
        reset();enter();
        msiNativeForegroundPowerEvent(PBT_APMSUSPEND);msiNativeForegroundHandleWork();
        ++g_powerGeneration;++g_sharedPowerSuspendSerial;
        g_resumeReadyGeneration=currentPowerGeneration();
        g_lastPowerResumeCommitTick=g_msiNativeForegroundPowerHoldCommitTick.load()+1;
        msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        const bool maintenanceReadyKnown=captureSharedPowerLifecycle(ready);
        const auto maintenanceEdge=g_msiNativeForegroundEdge.load();
        const auto maintenanceQueue=jobs.size(),maintenanceWrites=writes.size();
        check("priority maintenance-first current Ready has one fresh active isolation lease",
            maintenanceReadyKnown && !g_msiNativeForegroundPowerHold && msiNativeForegroundLeaseCurrent() &&
            g_msiNativeForegroundLease.active && !hidden.empty() && cycles==std::vector<bool>({false,false}));
        msiNativeForegroundSharedPowerReady(ready);msiNativeForegroundSharedPowerReady(ready);
        msiNativeForegroundHandleWork();
        check("priority late current Ready cannot retire the fresh maintenance-first lease",
            jobs.size()==maintenanceQueue && g_msiNativeForegroundEdge==maintenanceEdge && writes.size()==maintenanceWrites &&
            msiNativeForegroundLeaseCurrent() && g_msiNativeForegroundLease.active && cycles==std::vector<bool>({false,false}));
        reset();cycleResult=1;enter();receipt=pendingPower();
        const auto request=g_virtualStartProtection.admit("disabled",inputHostStartProtectionNow());
        check("priority public suspend permits exact unhide but never replaces a live helper for OFF",
            receipt && request.accepted && !msiNativeForegroundBeforeVirtualWork("virtual-target-disabled") &&
            hidden.empty() && g_msiNativeForegroundLease.configurationReturned && g_msiNativeForegroundCyclePending &&
            virtualJobs.empty() && cycles==std::vector<bool>{false});
        cycleResult=0;pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        check("priority late helper completion during pending is processed without launching its inverse",
            g_msiNativeForegroundLease.active && !g_msiNativeForegroundCyclePending &&
            g_msiNativeForegroundWorkPowerDeferred && virtualJobs.empty() && cycles==std::vector<bool>{false});
        g_sleepPowerDispatch.complete(receipt);++g_powerGeneration;
        msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        check("priority fresh power generation cannot launch old inverse and requeues only original OFF",
            !g_msiNativeForegroundLease.active && cycles==std::vector<bool>{false} &&
            virtualJobs==std::vector<std::string>{"virtual-target-disabled"});
        reset();
        g_msiNativeForegroundTestIo.beforeCycleDispatch=[&]{receipt=pendingPower();};
        enter();
        check("priority pending immediately before initial helper dispatch rolls back the exact hide",
            receipt && !writes.empty() && hidden.empty() && cycles.empty() &&
            g_msiNativeForegroundLease.configurationReturned && !g_msiNativeForegroundLease.cycleIssued);
        g_sleepPowerDispatch.complete(receipt);
        if(priorityProbesOnly){
            reset();g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};
            std::cout<<"MSI_NATIVE_ONLY cases="<<cases<<" failures="<<failures<<" scope=shield-priority-probes realHardwareAccess=false\n";
            return {cases,failures};
        }
    }
    if(!mutationProbesOnly){
    reset();sourceCount=0;enter();
    const auto missingSourceDiscoveries=discoveries;
    msiNativeForegroundMaintenance();
    check("missing source waits for bounded retry without immediate scan",discoveries==missingSourceDiscoveries && g_msiNativeForegroundRetry.due==2000);
    sourceCount=1;retryTick=2000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("source recovery retries original foreground without toggling switch",g_msiNativeForegroundLease.active && !hidden.empty() && g_msiNativeForegroundRetry.attempts==1);
    leave();
    reset();readOk=false;enter();
    unsigned readerRepairs=0;
    g_msiNativeForegroundTestIo.readerExemption=[&](){++readerRepairs;readOk=true;exempt=true;return true;};
    retryTick=2000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("failed configuration access retries only own reader exemption",readerRepairs==1 && g_msiNativeForegroundLease.active && !hidden.empty());
    leave();g_msiNativeForegroundTestIo.readerExemption=[&](){exempt=true;return true;};
    {
        const auto originalSnapshot=g_msiNativeForegroundTestIo.snapshot;
        const bool originalIsolation=g_controllerFrontendIsolationEnabled.load();
        for(unsigned boundary=0;boundary<3;++boundary){
            g_controllerFrontendIsolationEnabled=originalIsolation;
            reset();readOk=false;enter();readerRepairs=0;
            g_msiNativeForegroundTestIo.readerExemption=[&](){++readerRepairs;return true;};
            g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot&){
                if(boundary==0)g_controllerFrontendIsolationEnabled=false;
                else if(boundary==1)g_powerGeneration.fetch_add(1);
                else g_msiNativeForegroundEdge.fetch_add(1);
                return false;
            };
            retryTick=2000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            check("reader retry revalidates OFF power and edge before app registration",readerRepairs==0 && writes.empty() && cycles.empty());
            g_msiNativeForegroundTestIo.snapshot=originalSnapshot;
        }
        g_controllerFrontendIsolationEnabled=originalIsolation;
        reset();readOk=false;enter();inverseOff=false;readerRepairs=0;
        retryTick=2000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        check("inverse ON or unknown grants no reader registration",readerRepairs==0 && writes.empty() && cycles.empty());
        g_msiNativeForegroundTestIo.readerExemption=[&](){exempt=true;return true;};
    }
    reset();enter();readOk=false;leave();
    check("query failure still unhides exact owned paths but retains unconfirmed duty",hidden.empty() && g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.restorePending && !g_msiNativeForegroundLease.configurationReturned);
    readOk=true;retryTick=2000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("native return self heals after readback recovers",!g_msiNativeForegroundLease.active && hidden.empty());
    reset();sourceCount=0;enter();
    for(unsigned attempt=0;attempt<8;++attempt){retryTick+=10000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();}
    check("missing source retry stops within original time and attempt budget",g_msiNativeForegroundRetry.attempts<=5 && !g_msiNativeForegroundRetry.due && discoveries<=4 && writes.empty() && cycles.empty());
    for(unsigned transition=0;transition<4;++transition){
        reset();sourceCount=0;enter();
        for(const auto due:{2000ULL,4000ULL,8000ULL,16000ULL}){
            retryTick=due;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        }
        check("fifth source retry is reachable inside original 30s",g_msiNativeForegroundRetry.attempts==4 &&
            g_msiNativeForegroundRetry.due==24000 && writes.empty() && cycles.empty());
        const auto before=discoveries;
        sourceCount=1;retryTick=transition==1?31000:24000;
        if(transition==2)++g_msiNativeForegroundEdge;
        if(transition==3)++g_powerGeneration;
        msiNativeForegroundMaintenance();
        if(!transition){
            msiNativeForegroundHandleWork();
            check("late source on fifth retry heals once without toggling",g_msiNativeForegroundRetry.attempts==5 &&
                !g_msiNativeForegroundRetry.due && g_msiNativeForegroundLease.active && !hidden.empty() &&
                cycles==std::vector<bool>{false});
            leave();
        }else check("deadline, new UI and power edges cannot spend the old retry",
            discoveries==before && g_msiNativeForegroundRetry.attempts==4 && !g_msiNativeForegroundRetry.due &&
            writes.empty() && cycles.empty());
    }
    reset();g_msiNativeForegroundTestIo.durableHide=[&](const auto&,const auto&,const auto&){return false;};enter();
    check("failed durable native claim denies every hide cloak and refresh",writes.empty() && cycles.empty() && cloakWrites==0);
    g_msiNativeForegroundTestIo.durableHide={};
    reset();enter();
    check("virtual-off foreground hides one root and three capabilities-proven game inputs",hidden.size()==4 && writes.size()==4 && cycles==std::vector<bool>{false});
    check("auxiliary HID, keyboard, mouse, consumer, sensor, foreign and virtual are untouched",std::all_of(hidden.begin(),hidden.end(),[](const auto& p){return p.find(L"VID_0DB0&PID_1901")!=std::wstring::npos;}));
    check("no virtual journal, Host, target or firmware mode is created",!g_hidHideVisibilityJournal.active && !g_inputHostProcess && !g_realStickTest.virtualTargetEnabled && g_realStickTest.virtualTargetPersona=="disabled");
    const auto readCount=reads;
    for(unsigned i=0;i<1000;++i){msiNativeForegroundUiEvent();msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();}
    check("stable show/activate/resize does not discover, readback, refresh or queue",discoveries==1 && inventories==1 && reads==readCount && cycles.size()==1 && jobs.size()==1 && polls==0);
    leave();check("loss of focus returns only own configuration then refreshes exactly once",hidden.empty() && !g_msiNativeForegroundLease.active && cycles==std::vector<bool>({false,true}));
    for(unsigned i=0;i<100;++i)msiNativeForegroundHandleWork();
    check("consumed loss-of-focus edge never repeats restore or scan",cycles.size()==2 && discoveries==1);
    check("summon isolation defaults on for missing, legacy and malformed settings",
        controllerFrontendIsolationSetting(json::object()) && controllerFrontendIsolationSetting(nullptr) &&
        controllerFrontendIsolationSetting({{"ownership",{{"frontendIsolationEnabled","false"}}}}));
    check("summon isolation honors explicit off without changing sibling ownership",
        !controllerFrontendIsolationSetting({{"ownership",{{"frontendIsolationEnabled",false},{"externalControllerPriority",true}}}}));
    reset();controllerFrontendIsolationRefreshSettings({{"ownership",{{"frontendIsolationEnabled",false}}}});enter();
    check("summon isolation off never discovers, hides or refreshes native MSI",
        !g_msiNativeForegroundLease.active && discoveries==0 && inventories==0 && writes.empty() && cycles.empty());
    controllerFrontendIsolationRefreshSettings({{"ownership",{{"frontendIsolationEnabled",true}}}});msiNativeForegroundHandleWork();
    check("enabling summon isolation in the same foreground acquires the existing native lease",
        g_msiNativeForegroundLease.active && !hidden.empty() && cycles==std::vector<bool>{false});
    controllerFrontendIsolationRefreshSettings({{"ownership",{{"frontendIsolationEnabled",false}}}});msiNativeForegroundHandleWork();
    check("disabling summon isolation returns active native MSI through its original owner",
        hidden.empty() && !g_msiNativeForegroundLease.active && cycles==std::vector<bool>({false,true}));
    controllerFrontendIsolationRefreshSettings(json::object());msiNativeForegroundHandleWork();leave();


    for(const char* board:{"MS-1T41","MS-1T42","MS-1T52","MS-1T8K","MS-1T91"}){reset();g_machineIdentity.product=board;enter();check(board,hidden.size()==4);leave();}
    for(unsigned scenario=0;scenario<4;++scenario){reset();
        if(scenario==0){g_machineIdentity.family=YmccFamily::Unknown;g_machineIdentity.manufacturer="ASUSTeK COMPUTER INC.";}
        if(scenario==1)g_machineIdentity.product="UNKNOWN";
        if(scenario==2)g_machineIdentity.resolved=false;
        if(scenario==3)g_machineIdentity.manufacturer="OTHER";
        enter();msiNativeForegroundPowerEvent(PBT_APMSUSPEND);msiNativeForegroundMaintenance();msiNativeForegroundExitCleanup();
        check("ROG/other/unresolved/unknown board has zero new I/O and jobs",discoveries==0 && reads==0 && cycles.empty() && jobs.empty() && writes.empty());}
    for(unsigned scenario=0;scenario<8;++scenario){reset();
        if(scenario==0)g_realStickTest.virtualTargetPersona="ps5";
        if(scenario==1)g_realStickTest.virtualTargetEnabled=true;
        if(scenario==2)g_inputHostProcess=reinterpret_cast<HANDLE>(static_cast<uintptr_t>(1));
        if(scenario==3)g_hidHideVisibilityJournal.active=true;
        if(scenario==4)g_inputHostReleaseQuarantined=true;
        if(scenario==5)g_inputReady=false;
        if(scenario==6)g_inputHostExitFence=true;
        if(scenario==7)g_physicalReleaseWindowTransition=1;
        enter();check("persona/Host/quarantine/power/exit/borrow gate rejects before device I/O",discoveries==0 && writes.empty() && cycles.empty());}
    reset();sourceCount=2;enter();check("multiple current roots are not guessed",writes.empty() && cycles.empty());
    reset();sourceCount=0;enter();check("missing current source is not guessed",writes.empty() && cycles.empty());
    reset();peer1902=1;enter();check("mixed current 1901 and physical 1902 gaming roots are not guessed",inventories==0 && reads==0 && writes.empty() && cycles.empty());
    reset();peer1902=2;enter();check("virtual 1902 peer is not mistaken for a second physical source",hidden.size()==4 && cycles.size()==1);leave();
    reset();peer1902=3;enter();check("auxiliary 1902 collection is not a gaming source or hidden target",hidden.size()==4 && cycles.size()==1);leave();
    for(const auto& invalid:std::vector<std::string>{"USB\\VID_0DB0&PID_1902\\X","HID\\VID_0DB0&PID_1901\\X",
        "USB\\VID_0DB0&PID_1901&IG_02\\X",root+"\\EXTRA",root+"\" --bad"}){
        reset();candidateRoot=invalid;enter();
        check("invalid/alias/foreign USB root rejected BEFORE inventory/query/hide/refresh",inventories==0 && reads==0 && writes.empty() && cycles.empty());
    }
    check("one-shot and native root contract admit actual 1901 device root",ymcc::msi::nativeForegroundRootCandidate(root));
    check("native root contract admits short and lowercase serial form",ymcc::msi::nativeForegroundRootCandidate("usb\\vid_0db0&pid_1901\\x"));
    reset();mainPresent=false;enter();check("selected game node must still be in current inventory",writes.empty());
    reset();rootPresent=false;enter();check("missing current physical location never writes",writes.empty());
    reset();exempt=false;enter();check("native reader exemption required",writes.empty());
    reset();inverseOff=false;enter();check("inverse allow-list mode rejected",writes.empty());
    reset();stalePower=true;enter();check("source discovery cannot cross a power generation",writes.empty());
    reset();staleEdge=true;enter();check("source discovery cannot cross a UI edge",writes.empty());
    reset();readOk=false;enter();msiNativeForegroundHandleWork();check("snapshot failure is bounded to same edge",writes.empty() && discoveries==1);
    reset();cloak=false;enter();check("native foreground can borrow disabled cloak",cloak && cloakWrites==1);leave();check("unchanged third-party state returns original cloak",!cloak && cloakWrites==2 && hidden.empty());
    reset();cloak=false;enter();hidden.push_back(L"HID\\THIRD-PARTY-NEW");apps.push_back(L"C:\\ThirdParty.exe");leave();
    check("new third-party hidden/app registrations preserve acquired cloak",cloak && cloakWrites==1 && hidden==std::vector<std::wstring>{L"HID\\THIRD-PARTY-NEW"} && apps.size()==2);
    reset();hidden.push_back(U2W(source().deviceInstanceId));enter();check("pre-hidden source is not claimed",g_msiNativeForegroundLease.owned.size()==3);leave();
    check("pre-hidden source stays hidden after focus return",hidden==std::vector<std::wstring>{U2W(source().deviceInstanceId)});
    reset();hideOk=false;enter();check("failed hide is rolled back without claiming isolation",hidden.empty() && !g_msiNativeForegroundLease.active && cycles==std::vector<bool>{true});
    reset();loseFocus=true;enter();check("focus loss during hide rolls back all partial writes",hidden.empty() && !g_msiNativeForegroundLease.active && cycles==std::vector<bool>{true});
    reset();enter();unhideOk=false;leave();check("failed unhide retains exact owned-path responsibility",g_msiNativeForegroundLease.active && !g_msiNativeForegroundLease.configurationReturned && hidden.size()==4 && cycles.size()==1);
    unhideOk=true;msiNativeForegroundUiEvent(true);msiNativeForegroundHandleWork();check("new user edge can complete prior configuration return",hidden.empty() && !g_msiNativeForegroundLease.active && cycles.size()==2);
    reset();cloak=false;enter();cloakReadbackMismatch=true;leave();check("cloak command success alone is not restoration proof",g_msiNativeForegroundLease.active && !g_msiNativeForegroundLease.configurationReturned && cycles.size()==1);
    cloakReadbackMismatch=false;msiNativeForegroundUiEvent(true);msiNativeForegroundHandleWork();check("verified cloak readback completes later restore",!g_msiNativeForegroundLease.active && !cloak);
    reset();cycleResult=2;enter();
    check("real-log hide-refresh failure keeps unresolved evidence after returning config",g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.configurationReturned && g_msiNativeForegroundLease.refreshFailed && hidden.empty() && cycles.size()==2);
    const auto failedCycles=cycles.size();for(unsigned i=0;i<100;++i){msiNativeForegroundHandleWork();msiNativeForegroundMaintenance();}
    check("terminal helper failure is not retried every lifecycle tick",cycles.size()==failedCycles && polls==0);
    cycleResult=0;ui=false;msiNativeForegroundUiEvent();msiNativeForegroundHandleWork();
    check("one fresh focus edge permits one restore retry",!g_msiNativeForegroundLease.active && cycles.size()==failedCycles+1);
    reset();enter();cycleResult=2;leave();check("terminal restore-cycle failure is retained, not reported restored",g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.refreshFailed && g_msiNativeForegroundLease.configurationReturned);
    cycleResult=0;msiNativeForegroundUiEvent(true);msiNativeForegroundHandleWork();check("fresh edge resolves terminal restore debt without new hide",!g_msiNativeForegroundLease.active && hidden.empty() && cycles.size()==3);
    reset();cycleResult=1;enter();check("slow hide helper retains one pending identity",g_msiNativeForegroundCyclePending && cycles.size()==1);
    leave();check("focus return during live helper unhides config without launching replacement",g_msiNativeForegroundLease.configurationReturned && hidden.empty() && g_msiNativeForegroundCyclePending && cycles.size()==1);
    for(unsigned i=0;i<25;++i)msiNativeForegroundMaintenance();check("polls only the same live helper, no new attempts",polls==25 && cycles.size()==1);
    pollResult=0;cycleResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("finished hide helper is followed by one required restore refresh",!g_msiNativeForegroundCyclePending && !g_msiNativeForegroundLease.active && cycles==std::vector<bool>({false,true}));
    reset();enter();cycleResult=1;leave();pollResult=0;cycleResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("restore-helper completion is consumed, never reissued",!g_msiNativeForegroundLease.active && cycles.size()==2);
    reset();cycleResult=1;enter();g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="ps5";
    check("virtual switch waits for live native refresh",!msiNativeForegroundBeforeVirtualWork("persona-transition") && cycles.size()==1 && hidden.empty());
    check("duplicate switch intent is deferred once",!msiNativeForegroundBeforeVirtualWork("persona-transition") && g_msiNativeForegroundLease.deferredVirtualWork.size()==1);
    pollResult=0;cycleResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("original virtual command is replayed once after return, not swallowed",virtualJobs==std::vector<std::string>{"persona-transition"} && !g_msiNativeForegroundLease.active && cycles.size()==2);
    reset();cycleResult=2;enter();g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="ps5";
    check("terminal helper failure with proven config return cannot deadlock virtual choice",msiNativeForegroundBeforeVirtualWork("persona-transition") && !g_msiNativeForegroundLease.active && hidden.empty());
    reset();enter();msiNativeForegroundPowerEvent(PBT_APMSUSPEND);msiNativeForegroundHandleWork();
    check("suspend hook closes native gate before shared Ready changes",hidden.empty() && !g_msiNativeForegroundLease.active && cycles.size()==1 && g_msiNativeForegroundPowerHold);
    msiNativeForegroundPowerEvent(PBT_APMRESUMEAUTOMATIC);msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("resume cannot enter on stale ready generation",g_msiNativeForegroundPowerHold && cycles.size()==1);
    g_powerGeneration=4;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("generation alone cannot reopen the suspended foreground owner",g_msiNativeForegroundPowerHold && cycles.size()==1);
    ymcc::sleeppower::SharedPowerV1 readyAfterSuspend;
    const bool readyAfterSuspendKnown=captureSharedPowerLifecycle(readyAfterSuspend);
    if(readyAfterSuspendKnown)msiNativeForegroundSharedPowerReady(readyAfterSuspend);
    msiNativeForegroundHandleWork();
    check("public Ready in the new generation has one bounded re-entry",readyAfterSuspendKnown && !g_msiNativeForegroundPowerHold && g_msiNativeForegroundLease.active && cycles.size()==2);
    const auto cyclesAfterWake=cycles.size();
    if(readyAfterSuspendKnown)msiNativeForegroundSharedPowerReady(readyAfterSuspend);
    msiNativeForegroundPowerEvent(PBT_APMRESUMESUSPEND);msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("duplicate resume notification has no extra hide, unhide or port refresh",!g_msiNativeForegroundPowerHold && cycles.size()==cyclesAfterWake && g_msiNativeForegroundLease.active);
    reset();g_powerLifecycle=PowerLifecycle::Resuming;g_inputReady=false;g_powerGeneration=4;
    msiNativeForegroundPowerEvent(PBT_APMRESUMEAUTOMATIC);msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("cold raw resume does not create a private hold or run foreground work",!g_msiNativeForegroundPowerHold && jobs.empty() && cycles.empty());
    g_powerLifecycle=PowerLifecycle::Ready;
    ymcc::sleeppower::SharedPowerV1 readyAfterColdResume;
    const bool readyAfterColdResumeKnown=captureSharedPowerLifecycle(readyAfterColdResume);
    if(readyAfterColdResumeKnown)msiNativeForegroundSharedPowerReady(readyAfterColdResume);
    msiNativeForegroundHandleWork();
    check("cold public Ready still waits for the input reader",readyAfterColdResumeKnown && cycles.empty());
    g_inputReady=true;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("cold resume enters once reader and generation ready",g_msiNativeForegroundLease.active && cycles.size()==1);
    reset();enter();rootPresent=false;leave();check("gone/relocated old source returns config without cycling guessed root",hidden.empty() && !g_msiNativeForegroundLease.active && cycles.size()==1);
    reset();cycleResult=1;enter();g_msiNativeForegroundLease.deferredVirtualWork.push_back("persona-transition");g_inputHostExitFence=true;msiNativeForegroundExitCleanup();
    check("exit returns owned config even when actual helper is still pending",hidden.empty() && g_msiNativeForegroundLease.configurationReturned && g_msiNativeForegroundCyclePending && cycles.size()==1);
    check("exit never replays a deferred target command",virtualJobs.empty() && g_msiNativeForegroundLease.deferredVirtualWork.empty());
    reset();sourceCount=0;enter();check("failed initial source discovery arms only event-based retry",g_msiNativeForegroundSourceRetryNeeded && discoveries==1);
    sourceCount=1;msiNativeForegroundObserveSource(source(),11);msiNativeForegroundHandleWork();
    check("warm resolved source retries without a new focus event",hidden.size()==4 && cycles.size()==1 && discoveries==2 && jobs.size()==2);
    for(unsigned i=0;i<1000;++i)msiNativeForegroundObserveSource(source(),11);
    check("accepted native lease never restarts on repeated RawInput metadata",cycles.size()==1 && discoveries==2 && jobs.size()==2);
    leave();reset();sourceCount=0;enter();
    for(unsigned i=0;i<100;++i){msiNativeForegroundObserveSource(source(),11);msiNativeForegroundHandleWork();}
    check("still-missing source retries once per cache generation, not every report",discoveries==2 && jobs.size()==2 && cycles.empty());
    msiNativeForegroundObserveSource(source(),10);msiNativeForegroundHandleWork();check("older source generation cannot regress retry budget",discoveries==2);
    msiNativeForegroundObserveSource(source(),12);msiNativeForegroundHandleWork();check("new source generation gets one bounded retry",discoveries==3 && jobs.size()==3);
    ui=false;msiNativeForegroundUiEvent();ui=true;msiNativeForegroundUiEvent();msiNativeForegroundHandleWork();
    const auto beforeUiRetry=discoveries;msiNativeForegroundObserveSource(source(),12);msiNativeForegroundHandleWork();
    check("a real new foreground boundary can retry same current source generation",discoveries==beforeUiRetry+1);
    reset();sourceCount=0;enter();ui=false;msiNativeForegroundObserveSource(source(),11);check("background source arrival performs no extra scan or job",discoveries==1 && jobs.size()==1);
    reset();sourceCount=0;enter();g_realStickTest.virtualTargetPersona="steamdeck";msiNativeForegroundObserveSource(source(),11);
    check("configured virtual route never triggers native source-retry work",discoveries==1 && jobs.size()==1);
    check("virtual lifecycle clears stale native retry flag without extra device I/O",msiNativeForegroundBeforeVirtualWork("persona-transition") && !g_msiNativeForegroundSourceRetryNeeded && discoveries==1 && reads==0);
    reset();sourceCount=0;enter();msiNativeForegroundObserveSource(source(),11);msiNativeForegroundHandleWork();
    msiNativeForegroundUiEvent(true);msiNativeForegroundHandleWork();const auto beforeConfigRetry=discoveries;
    msiNativeForegroundObserveSource(source(),11);msiNativeForegroundHandleWork();
    check("explicit config/power-ready boundary can retry same cache generation once",discoveries==beforeConfigRetry+1);
    msiNativeForegroundObserveSource(source(),11);msiNativeForegroundHandleWork();
    check("source-forced work cannot reset and loop its own retry budget",discoveries==beforeConfigRetry+1);

    reset();sourceCount=0;enter();g_msiNativeForegroundPowerHold=true;msiNativeForegroundObserveSource(source(),11);
    check("power hold excludes source warm-return retry",discoveries==1 && jobs.size()==1);
    reset();sourceCount=0;enter();auto virtualSource=source();virtualSource.baseContainerDeviceInstanceId="ROOT\\HIDMAESTRO\\VIRTUAL";
    msiNativeForegroundObserveSource(virtualSource,11);check("virtual/foreign source metadata does not requeue native discovery",discoveries==1 && jobs.size()==1);
    reset();sourceCount=0;enter();g_msiNativeForegroundSourceRetryNeeded=false;readOk=false;
    for(unsigned i=0;i<100;++i)msiNativeForegroundObserveSource(source(),11);
    check("visibility/helper failures are not converted into automatic source retries",discoveries==1 && jobs.size()==1);
    reset();mainPresent=false;readOk=false;enter();msiNativeForegroundObserveSource(source(),11);
    check("real snapshot failure with missing interface does not arm source retry",!g_msiNativeForegroundSourceRetryNeeded && jobs.size()==1 && reads==1);
    reset();mainPresent=false;exempt=false;enter();msiNativeForegroundObserveSource(source(),11);
    check("missing reader exemption never becomes source-retry authority",!g_msiNativeForegroundSourceRetryNeeded && jobs.size()==1);
    reset();mainPresent=false;enter();check("only gaming-inventory gap with valid visibility contract arms retry",g_msiNativeForegroundSourceRetryNeeded && writes.empty());
    mainPresent=true;msiNativeForegroundObserveSource(source(),11);msiNativeForegroundHandleWork();
    check("current gaming interface return completes a bounded native admission",hidden.size()==4 && cycles.size()==1 && jobs.size()==2);leave();

    reset();g_msiNativeForegroundObserverActive=false;observerQueues=observerStarts=observerStops=0;
    enter();check("foreground cannot borrow visibility before observer registration",writes.empty() && cycles.empty());
    check("identity/UI request queues one owner-thread observer registration",observerQueues==1);
    msiNativeForegroundStartObserver();msiNativeForegroundHandleWork();
    check("observer registration triggers initial native owner reconciliation",observerStarts==1 && hidden.size()==4);
    ui=false;msiNativeForegroundObserved(nullptr,EVENT_SYSTEM_FOREGROUND,nullptr,0,0,0,0);msiNativeForegroundHandleWork();
    check("owned-child to external focus returns native lease without main WM_ACTIVATE",hidden.empty() && !g_msiNativeForegroundLease.active);
    msiNativeForegroundStopObserver();check("observer shuts down on owner thread",observerStops==1 && !g_msiNativeForegroundObserverActive);
    reset();g_msiNativeForegroundObserverActive=false;observerResult=false;msiNativeForegroundStartObserver();enter();
    check("failed event hook cannot strand a newly hidden native source",hidden.empty() && cycles.empty());
    reset();g_machineIdentity.product="UNKNOWN";observerQueues=observerStarts=0;g_msiNativeForegroundObserverActive=false;
    msiNativeForegroundIdentityReady();msiNativeForegroundStartObserver();
    check("unknown/non-MSI board registers no hook or owner message",observerQueues==0 && observerStarts==0);

    // Reproduce the missing public XInput game endpoint without any hardware.
    auto xusbRecord=[&](){ymcc::msi::NativeForegroundXusbInterface item;
        item.activeInterface=true;item.ancestorMatched=true;item.instanceId=xusbId;item.ancestorRoot=root;return item;};
    check("XUSB capability and exact physical ancestry admits own game endpoint",ymcc::msi::nativeForegroundXusbTargetAdmitted(root,xusbRecord()));
    auto xusbBad=xusbRecord();xusbBad.activeInterface=false;
    check("IG name without active XUSB capability is not authority",!ymcc::msi::nativeForegroundXusbTargetAdmitted(root,xusbBad));
    xusbBad=xusbRecord();xusbBad.ancestorMatched=false;
    check("matching VID/PID without actual ancestor proof is rejected",!ymcc::msi::nativeForegroundXusbTargetAdmitted(root,xusbBad));
    xusbBad=xusbRecord();xusbBad.ancestorRoot="USB\\VID_0DB0&PID_1901\\OTHER-PORT";
    check("another MSI USB root cannot enter native lease",!ymcc::msi::nativeForegroundXusbTargetAdmitted(root,xusbBad));
    xusbBad=xusbRecord();xusbBad.virtualDevice=true;
    check("virtual XUSB ancestry cannot enter native lease",!ymcc::msi::nativeForegroundXusbTargetAdmitted(root,xusbBad));
    for(const auto& id:std::vector<std::string>{"ROOT\\HIDMAESTRO\\VIRTUAL","HID\\VID_0DB0&PID_1901&IG_00\\GAME",
        "USB\\VID_0B05&PID_1901&IG_00\\ROG","USB\\VID_0DB0&PID_1902&IG_00\\DINPUT",
        "USB\\VID_0DB0&PID_19010&IG_00\\WRONG","USB\\VID_0DB0&PID_1901&IG_00\\A\\EXTRA",
        "USB\\VID_0DB0&PID_1901&IG_00\\\"INJECT","USB\\VID_0DB0&PID_1901&IG_00\\VIGEM"}){
        xusbBad=xusbRecord();xusbBad.instanceId=id;
        check("invalid/foreign/non-XUSB/virtual endpoint is rejected",!ymcc::msi::nativeForegroundXusbTargetAdmitted(root,xusbBad));
    }
    xusbBad=xusbRecord();xusbBad.instanceId=ascii_lower(xusbId);xusbBad.ancestorRoot=ascii_lower(root);
    check("XUSB devnode identity matching is ASCII case-insensitive",ymcc::msi::nativeForegroundXusbTargetAdmitted(root,xusbBad));

    reset();xusbInventory.interfaces={xusbRecord()};enter();
    check("native lease hides exact current XUSB gameplay PDO alongside HID/root",hidden.size()==5 && hidHideContainsPath(hidden,xusbId) && cycles.size()==1);
    check("native XUSB proof does not enable target or issue firmware mode",!g_realStickTest.virtualTargetEnabled && !g_inputHostProcess && g_msiNativeForegroundLease.xusbTargets.size()==1);
    for(unsigned n=0;n<1000;++n){msiNativeForegroundObserveSource(source(),11);msiNativeForegroundHandleWork();}
    check("steady source reports do not scan XUSB or repeat physical cycle",xusbInventories==1 && cycles.size()==1);
    leave();check("foreground release returns self-owned XUSB target",hidden.empty() && cycles.size()==2);
    reset();hidden={U2W(xusbId)};xusbInventory.interfaces={xusbRecord()};enter();leave();
    check("third-party XUSB entry present before lease remains hidden",hidden.size()==1 && hidHideContainsPath(hidden,xusbId));
    reset();xusbInventory.complete=false;xusbInventory.reason="test-incomplete-xusb-inventory";enter();
    check("unknown XUSB inventory cannot hide or cycle guessed endpoints",writes.empty() && cycles.empty() && !g_msiNativeForegroundSourceRetryNeeded);
    reset();xusbBad=xusbRecord();xusbBad.ancestorRoot="USB\\VID_0DB0&PID_1901\\OTHER-PORT";
    xusbInventory.interfaces={xusbBad};enter();
    check("runtime cannot append an injected foreign game endpoint",hidden.size()==4 && !hidHideContainsPath(hidden,xusbId));leave();
    reset();xusbInventory.interfaces={xusbRecord(),xusbRecord()};enter();
    check("duplicate XUSB interfaces do not duplicate hide target or lease ownership",hidden.size()==5 && g_msiNativeForegroundLease.xusbTargets.size()==1 && g_msiNativeForegroundLease.owned.size()==5);leave();
    reset();xusbInventory.interfaces={xusbRecord()};ui=false;enter();
    check("background MSI UI performs no XUSB enumeration or writes",xusbInventories==0 && writes.empty());
    reset();xusbInventory.interfaces={xusbRecord()};g_machineIdentity.family=YmccFamily::AsusRogAllyClassic;enter();
    check("ROG/common route never enters MSI XUSB enumerator",xusbInventories==0 && writes.empty());


    reset();xusbInventory.interfaces={xusbRecord()};loseXusbLocation=true;enter();
    check("root location lost during XUSB enumeration cannot authorize any hide",writes.empty() && cycles.empty() && g_msiNativeForegroundSourceRetryNeeded);
    reset();xusbBad=xusbRecord();xusbBad.instanceId=root;xusbInventory.interfaces={xusbBad};enter();
    check("XUSB root identical to original root deduplicates rather than widens lease",hidden.size()==4 && cycles.size()==1);leave();
    reset();xusbInventory.interfaces={xusbRecord()};failXusbHide=true;enter();
    check("failed XUSB hide returns all partial own configuration",hidden.empty() && !g_msiNativeForegroundLease.active && cycles.size()==1 && cycles[0]);
    reset();xusbInventory.interfaces={xusbRecord()};enter();msiNativeForegroundPowerEvent(PBT_APMSUSPEND);msiNativeForegroundHandleWork();
    check("suspend returns private XUSB entry with no new cycle during power transition",hidden.empty() && cycles.size()==1 && !g_msiNativeForegroundLease.active);
    reset();xusbInventory.interfaces={xusbRecord()};cycleResult=1;enter();
    g_realStickTest.virtualTargetPersona="steamdeck";g_realStickTest.virtualTargetEnabled=true;
    const bool blockedXusbHandoff=!msiNativeForegroundBeforeVirtualWork("persona-transition");
    check("native XUSB config returns but virtual takeover waits for same live helper",blockedXusbHandoff && hidden.empty() && g_msiNativeForegroundCyclePending && cycles.size()==1 && g_msiNativeForegroundLease.deferredVirtualWork.size()==1);
    pollResult=0;cycleResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("resolved XUSB handoff replays exact original virtual lifecycle reason",!g_msiNativeForegroundLease.active && !g_msiNativeForegroundCyclePending && virtualJobs.size()==1 && virtualJobs[0]=="persona-transition");
    reset();for(unsigned n=0;n<17;++n){auto item=xusbRecord();item.instanceId+=std::to_string(n);xusbInventory.interfaces.push_back(item);}enter();
    check("XUSB target over-budget cannot hide or cycle a partial subset",writes.empty() && cycles.empty());


    // Integration contract, not a duplicate BUS unit test: the actual private
    // isolation owner holds HostMx during this injected one-shot. A different
    // reader must see unknown, not claim absence/restart, and the private lease
    // must remain correct. This thread exists ONLY in this offline test seam.
    reset();int overlapLiveness=2;bool overlapAdmission=true;
    duringHideCycle=[&](){std::thread reader([&](){
        overlapLiveness=inputHostProcessLivenessTry();
        overlapAdmission=msiHostLifecycleAdmissionAllowed(overlapLiveness);
    });reader.join();};
    enter();
    check("real private isolation Host mutex contention is unknown to BUS reader",overlapLiveness==-1);
    check("MSI tri-state feature defers auto-admission during own isolation transaction",overlapAdmission==!kMsiHostLivenessUnknownFixBuild);
    check("BUS unknown status does not undo accepted native lease or issue another cycle",g_msiNativeForegroundLease.active && hidden.size()==4 && cycles.size()==1);
    leave();const auto afterIsolationLiveness=inputHostProcessLivenessTry();
    check("after actual isolation lock release, absent Host is readable and admission allowed",afterIsolationLiveness==0 && msiHostLifecycleAdmissionAllowed(afterIsolationLiveness));
    check("tri-state integration does not consume native return or pending virtual reasons",hidden.empty() && !g_msiNativeForegroundLease.active && !g_msiNativeForegroundCyclePending);

    reset();thirdGamePresent=false;enter();const auto acceptedEdge=g_msiNativeForegroundLease.edge;
    thirdGamePresent=true;msiNativeForegroundObserveSource(returnedGameSource(),51);msiNativeForegroundHandleWork();
    check("post-cycle same-root game interface is hidden and refreshed without another root cycle",
        hidden.size()==4 && gameRefreshes==std::vector<std::string>{returnedGameSource().deviceInstanceId} && cycles.size()==1);
    check("post-cycle supplement retains the original foreground and power ownership",
        g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.edge==acceptedEdge && g_msiNativeForegroundEdge==acceptedEdge);
    const auto supplementedDiscoveries=discoveries,supplementedReads=reads;
    const auto supplementedJobs=jobs.size();
    for(unsigned packet=0;packet<1000;++packet){msiNativeForegroundObserveSource(returnedGameSource(),51);msiNativeForegroundHandleWork();}
    check("covered returning source adds no steady discovery, reads, helper or jobs",discoveries==supplementedDiscoveries && reads==supplementedReads && jobs.size()==supplementedJobs && gameRefreshes.size()==1);
    leave();check("foreground return releases the late game path with the original private entries",hidden.empty() && !g_msiNativeForegroundLease.active && !g_msiNativeForegroundWatchGameSources && cycles.size()==2);

    reset();thirdGamePresent=false;enter();thirdGamePresent=true;unsigned arrivalReads=0;
    g_msiNativeForegroundTestIo.arrivalSource=[&](HANDLE,HidHidePhysicalIdentity& value,uint64_t& generation){++arrivalReads;value=returnedGameSource();generation=52;return true;};
    msiNativeForegroundSourceArrival(reinterpret_cast<HANDLE>(static_cast<uintptr_t>(12)));msiNativeForegroundHandleWork();
    check("RawInput device arrival covers the new game interface before a user-input packet",arrivalReads==1 && hidden.size()==4 && gameRefreshes.size()==1 && cycles.size()==1);leave();
    msiNativeForegroundSourceArrival(reinterpret_cast<HANDLE>(static_cast<uintptr_t>(12)));
    check("inactive native lease does not resolve arbitrary device arrivals",arrivalReads==1);

    reset();thirdGamePresent=false;enter();thirdGamePresent=true;
    auto foreignGame=returnedGameSource();foreignGame.baseContainerDeviceInstanceId="USB\\VID_0DB0&PID_1901\\OTHER";
    const auto beforeForeignJobs=jobs.size();msiNativeForegroundObserveSource(foreignGame,53);msiNativeForegroundHandleWork();
    check("same vendor different physical root cannot extend a native lease",hidden.size()==3 && jobs.size()==beforeForeignJobs && gameRefreshes.empty());leave();
    reset();thirdGamePresent=false;enter();thirdGamePresent=true;auto auxiliaryGame=returnedGameSource();auxiliaryGame.usagePage=0xff00;
    msiNativeForegroundObserveSource(auxiliaryGame,53);msiNativeForegroundHandleWork();
    check("auxiliary source observation cannot authorize a game-interface refresh",hidden.size()==3 && gameRefreshes.empty());leave();
    reset();thirdGamePresent=false;enter();thirdGamePresent=true;thirdGameUsage=6;
    msiNativeForegroundObserveSource(returnedGameSource(),54);msiNativeForegroundHandleWork();
    check("current keyboard capabilities reject formerly gaming metadata",hidden.size()==3 && gameRefreshes.empty());leave();
    reset();thirdGamePresent=false;enter();thirdGamePresent=true;currentInventoryComplete=false;
    msiNativeForegroundObserveSource(returnedGameSource(),55);msiNativeForegroundHandleWork();
    check("incomplete current inventory cannot extend a native lease",hidden.size()==3 && gameRefreshes.empty());leave();
    reset();thirdGamePresent=false;enter();thirdGamePresent=true;peer1902=1;
    msiNativeForegroundObserveSource(returnedGameSource(),56);msiNativeForegroundHandleWork();
    check("mixed current firmware modes cannot authorize a late game refresh",hidden.size()==3 && gameRefreshes.empty());leave();
    reset();thirdGamePresent=false;enter();thirdGamePresent=true;rootPresent=false;
    msiNativeForegroundObserveSource(returnedGameSource(),57);msiNativeForegroundHandleWork();
    check("late game interface cannot cross a changed physical location",hidden.size()==3 && gameRefreshes.empty());leave();

    reset();thirdGamePresent=false;enter();thirdGamePresent=true;
    const auto inheritedGame=U2W(returnedGameSource().deviceInstanceId);hidden.push_back(inheritedGame);
    msiNativeForegroundObserveSource(returnedGameSource(),58);msiNativeForegroundHandleWork();
    check("already hidden late interface stays inherited and is never refreshed or adopted",hidden.size()==4 && g_msiNativeForegroundLease.owned.size()==3 && gameRefreshes.empty());
    leave();check("native return preserves an inherited late game entry",hidden==std::vector<std::wstring>{inheritedGame});

    for(unsigned transition=0;transition<3;++transition){
        reset();thirdGamePresent=false;enter();thirdGamePresent=true;msiNativeForegroundObserveSource(returnedGameSource(),59);
        if(transition==0){ui=false;msiNativeForegroundUiEvent();}
        if(transition==1)msiNativeForegroundPowerEvent(PBT_APMSUSPEND);
        if(transition==2){g_realStickTest.virtualTargetPersona="steamdeck";g_realStickTest.virtualTargetEnabled=true;}
        msiNativeForegroundHandleWork();
        check("queued late interface cannot outlive focus, power or virtual ownership",hidden.empty() && gameRefreshes.empty() && !g_msiNativeForegroundLease.active);
    }
    reset();thirdGamePresent=false;enter();thirdGamePresent=true;hideOk=false;
    msiNativeForegroundObserveSource(returnedGameSource(),60);msiNativeForegroundHandleWork();
    check("late hide failure returns every partial private entry",hidden.empty() && !g_msiNativeForegroundLease.active && gameRefreshes.empty());
    reset();thirdGamePresent=false;enter();thirdGamePresent=true;gameRefreshResult=2;
    msiNativeForegroundObserveSource(returnedGameSource(),61);msiNativeForegroundHandleWork();
    check("failed late leaf refresh returns configuration through the existing root recovery",hidden.empty() && !g_msiNativeForegroundLease.active && gameRefreshes.size()==1 && cycles.size()==2);
    reset();thirdGamePresent=false;enter();thirdGamePresent=true;gameRefreshResult=1;
    msiNativeForegroundObserveSource(returnedGameSource(),62);msiNativeForegroundHandleWork();
    check("pending late leaf refresh retains its same helper and ownership",g_msiNativeForegroundCyclePending && g_msiNativeForegroundLease.active && gameRefreshes.size()==1 && cycles.size()==1);
    g_realStickTest.virtualTargetPersona="steamdeck";g_realStickTest.virtualTargetEnabled=true;
    check("virtual takeover returns config but waits for the same late-interface helper",!msiNativeForegroundBeforeVirtualWork("persona-transition") && hidden.empty() && g_msiNativeForegroundCyclePending && gameRefreshes.size()==1);
    pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("terminal late-interface helper permits existing return and exact virtual replay",!g_msiNativeForegroundLease.active && virtualJobs==std::vector<std::string>{"persona-transition"} && gameRefreshes.size()==1 && cycles.size()==2);

    reset();thirdGamePresent=false;enter();
    for(unsigned generation=1;generation<=100;++generation){msiNativeForegroundObserveSource(returnedGameSource(),generation);msiNativeForegroundHandleWork();}
    check("unresolved returning interfaces have a finite per-lease retry budget",g_msiNativeForegroundLease.gameSourceAttempts.size()==16 && discoveries==17 && cycles.size()==1 && gameRefreshes.empty());leave();

    reset();currentInventoryComplete=false;enter();
    check("MSI existing native entry does not inherit the ROG inventory-complete preflight",
        g_msiNativeForegroundLease.active && !g_msiNativeForegroundLease.nativeRootPortCycle && hidden.size()==4 && cycles==std::vector<bool>{false});
    leave();check("MSI original return remains available after partial entry inventory",hidden.empty() && !g_msiNativeForegroundLease.active && cycles==std::vector<bool>({false,true}));

    } // Full normal suite remains the default; mutation probes avoid unrelated waits.
    }
    using ymcc::nativeForeground::Profile;
    if(!preHostWriterCase){
    check("ROG family policy binds known model and ASUS manufacturer",ymcc::nativeForeground::machineProfile("ASUSTEK COMPUTER INC.","RC73XA")==Profile::Rog);
    check("GPD family policy binds Win5 model and GPD manufacturer",ymcc::nativeForeground::machineProfile("GPD","G1618-05")==Profile::Gpd);
    check("model aliases and manufacturer-only evidence cannot authorize native shielding",
        ymcc::nativeForeground::machineProfile("ASUSTEK COMPUTER INC.","RC73XA-UNKNOWN")==Profile::Unsupported &&
        ymcc::nativeForeground::machineProfile("GPD","UNKNOWN")==Profile::Unsupported &&
        ymcc::nativeForeground::machineProfile("OTHER","G1618-05")==Profile::Unsupported);
    }
    std::string familyRoot,familyHid,familyLateHid,familyXusb;
    unsigned familyVendor=0,familyProduct=0;
    bool familyLatePresent=false,familySameRootSources=false;
    bool unrelatedMsiSource=false;
    int familyXusbResult=0;
    std::vector<std::string> xusbRefreshes;
    auto familySource=[&](){HidHidePhysicalIdentity value;value.resolved=true;value.baseContainerDeviceInstanceId=familyRoot;
        value.deviceInstanceId=familyHid;value.vendorId=familyVendor;value.productId=familyProduct;value.usagePage=1;value.usage=5;return value;};
    auto configureFamily=[&](bool rog){
        reset();familyLatePresent=familySameRootSources=false;unrelatedMsiSource=false;familyXusbResult=0;xusbRefreshes.clear();
        familyVendor=rog?0x0b05:0x045e;familyProduct=rog?0x1abe:0x028e;
        familyRoot=rog?"USB\\VID_0B05&PID_1ABE\\6&A61A827&0&4":"USB\\VID_045E&PID_028E\\7&2EA17D0F&0&1";
        familyHid=rog?"HID\\VID_0B05&PID_1ABE&MI_05&IG_00\\8&2BE06C40&0&0000":"HID\\VID_045E&PID_028E&IG_02\\9&12DC4C13&0&0000";
        familyLateHid=rog?"HID\\VID_0B05&PID_1ABE&MI_05&IG_03\\RETURNED":"HID\\VID_045E&PID_028E&IG_03\\RETURNED";
        familyXusb=rog?"USB\\VID_0B05&PID_1ABE&MI_05\\6&PHYSICAL&0&0005":familyRoot;
        g_machineIdentity.family=rog?YmccFamily::AsusRogAllyX:YmccFamily::Gpd;
        g_machineIdentity.manufacturer=rog?"ASUSTEK COMPUTER INC.":"GPD";g_machineIdentity.product=rog?"RC72LA":"G1618-05";
        g_msiForegroundTestIo.locations=[&](const std::string& candidate){return rootPresent && candidate==familyRoot?std::vector<std::wstring>{location}:std::vector<std::wstring>{};};
        g_msiNativeForegroundTestIo.candidates=[&](){++discoveries;std::vector<HidHidePhysicalIdentity> result;
            for(unsigned index=0;index<sourceCount;++index){auto value=familySource();if(index){
                if(familySameRootSources){value.baseContainerDeviceInstanceId=ascii_lower(familyRoot);value.deviceInstanceId=familyLateHid;}
                else{value.baseContainerDeviceInstanceId+="-OTHER";value.deviceInstanceId+="-OTHER";}
            }result.push_back(value);}
            if(unrelatedMsiSource){auto peer=familySource();peer.vendorId=0x0db0;peer.productId=0x1902;
                peer.baseContainerDeviceInstanceId="USB\\VID_0DB0&PID_1902\\OTHER-PORT";
                peer.deviceInstanceId="HID\\VID_0DB0&PID_1902&MI_00&COL01\\OTHER-PORT";result.push_back(peer);}
            return result;};
        g_msiNativeForegroundTestIo.inventory=[&](const HidHidePhysicalIdentity&){++inventories;
            std::vector<HidHideInterfaceRecord> result;
            if(mainPresent)result.push_back(row(familyHid,familyVendor,familyProduct,1,5,familyRoot));
            if(familyLatePresent)result.push_back(row(familyLateHid,familyVendor,familyProduct,1,thirdGameUsage,familyRoot));
            result.push_back(row("HID\\VENDOR-CONTROL",familyVendor,familyProduct,0xff31,118,familyRoot));
            result.push_back(row("HID\\KEYBOARD",familyVendor,familyProduct,1,6,familyRoot));
            result.push_back(row("HID\\MOUSE",familyVendor,familyProduct,1,2,familyRoot));
            result.push_back(row("HID\\CONSUMER",familyVendor,familyProduct,12,1,familyRoot));return result;};
        g_msiNativeForegroundTestIo.gameRefresh=[&](const HidHidePhysicalIdentity& value,const std::wstring& position){
            gameRefreshes.push_back(value.deviceInstanceId);if(value.baseContainerDeviceInstanceId!=familyRoot || position!=location){++failures;return 2;}
            if(g_msiNativeForegroundLease.profile==Profile::Gpd && gameRefreshResult==2 && !gameRefreshTerminalDiagnostic.is_null()){
                g_msiNativeForegroundLease.helperDiagnostic=gameRefreshTerminalDiagnostic;
                ++gameRefreshTerminalDiagnosticWrites;
            }
            return gameRefreshResult;};
        g_msiNativeForegroundTestIo.xusbRefresh=[&](const HidHidePhysicalIdentity& value,const std::wstring& position){
            xusbRefreshes.push_back(value.deviceInstanceId);if(value.baseContainerDeviceInstanceId!=familyRoot || value.deviceInstanceId!=familyXusb || position!=location){++failures;return 2;}return familyXusbResult;};
        g_msiNativeForegroundTestIo.cycle=[&](const std::string& candidate,const std::wstring& position,bool restoring){
            check("family root helper receives exact lease root and physical location",candidate==familyRoot && position==location);
            if(g_msiNativeForegroundLease.nativeRootPortCycle)check("ROG legal root helper has a concrete current XUSB target",
                !g_msiNativeForegroundLease.xusbTargets.empty());
            cycles.push_back(restoring);return cycleResult;
        };
        auto endpoint=ymcc::msi::NativeForegroundXusbInterface{};endpoint.activeInterface=endpoint.ancestorMatched=true;
        endpoint.instanceId=familyXusb;endpoint.ancestorRoot=familyRoot;xusbInventory.interfaces={endpoint};
    };
    {
        const auto oldLocation=location;
        const auto priorClass=g_machineIdentity.deviceClass;
        for(int scenario=0;scenario<8;++scenario){
            configureFamily(false);
            g_machineIdentity.family=YmccFamily::AsusRogAllyClassic;
            g_machineIdentity.manufacturer="ASUSTEK COMPUTER INC.";
            g_machineIdentity.product=scenario==3?"RC73XA":"RC71L";
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.ROGAlly";
            location=scenario==4?oldLocation:L"PCIROOT(0)#PCI(0801)#PCI(0003)#USBROOT(0)#USB(2)";
            g_msiNativeForegroundTestIo.classicConnector=[scenario](const auto&){return scenario==1?1:scenario==2?-1:0;};
            g_msiNativeForegroundTestIo.sourceDiscovery=[scenario](auto& out){
                out=g_msiNativeForegroundTestIo.candidates();return scenario!=5;
            };
            if(scenario==6)sourceCount=2;
            if(scenario==7)xusbInventory.interfaces.front().instanceId+="-OTHER";
            hidden={L"FOREIGN"};enter();
            if(!scenario){
                check("RC71L onboard 028E exact root cycle with no HID disable",cycles.size()==1 &&
                    g_msiNativeForegroundLease.nativeRootPortCycle && gameRefreshes.empty() &&
                    hidHideContainsPath(hidden,familyRoot) && hidHideContainsPath(hidden,familyHid));
            }else check("RC71L unverified or external 028E never hidden or cycled",writes.empty() && cycles.empty());
            leave();
            if(!scenario)check("RC71L inverse root cycle returns owned paths only",
                cycles.size()==2 && !g_msiNativeForegroundLease.active && hidden==std::vector<std::wstring>{L"FOREIGN"});
        }
        location=oldLocation;g_machineIdentity.deviceClass=priorClass;
    }
    if(!preHostWriterCase){
        const auto priorClass=g_machineIdentity.deviceClass;
        configureFamily(false);
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
        g_msiNativeForegroundTestIo.xboxFse=[] { return true; };
        const std::wstring foreign=L"FOREIGN-HIDDEN";
        hidden={foreign};familyXusbResult=1;gameRefreshResult=2; // field-shaped refusal of the HID leaf
        enter();
        check("Win5 FSE issues only exact XUSB root refresh and keeps reader in reserve while pending",
            g_msiNativeForegroundLease.win5FseRootRefresh && xusbRefreshes==std::vector<std::string>{familyRoot} &&
            gameRefreshes.empty() && g_msiNativeForegroundCyclePending && !g_controllerIsolationHidPermit.load() &&
            hidHideContainsPath(hidden,familyHid) && hidHideContainsPath(hidden,familyRoot));
        pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        const auto permit=g_controllerIsolationHidPermit.load();
        check("Win5 FSE publishes only the matching reader after the refresh succeeds",
            permit && permit->root==U2W(familyRoot) && permit->edge==g_msiNativeForegroundLease.edge &&
            g_msiNativeForegroundLease.cycleAccepted && !g_msiNativeForegroundCyclePending);
        familyXusbResult=0;leave();
        check("Win5 FSE returns its paths and refreshes the same root without an inverse HID cycle",
            !g_msiNativeForegroundLease.active && hidden==std::vector<std::wstring>{foreign} &&
            xusbRefreshes==std::vector<std::string>{familyRoot,familyRoot} && gameRefreshes.empty() &&
            !g_controllerIsolationHidPermit.load());

        configureFamily(false);
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
        g_msiNativeForegroundTestIo.xboxFse=[] { return true; };
        familyXusbResult=1;enter();
        leave();
        check("Win5 FSE close during the live helper never publishes the scoped reader or starts a competing writer",
            g_msiNativeForegroundLease.configurationReturned && !g_controllerIsolationHidPermit.load() &&
            g_msiNativeForegroundCyclePending && xusbRefreshes.size()==1 && gameRefreshes.empty());
        familyXusbResult=0;pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        check("Win5 FSE late completion follows the original return path",
            !g_msiNativeForegroundLease.active && !g_controllerIsolationHidPermit.load() && hidden.empty() &&
            xusbRefreshes.size()==2 && gameRefreshes.empty());

        configureFamily(false);
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
        g_msiNativeForegroundTestIo.xboxFse=[] { return true; };
        hidden={foreign};enter();
        const auto oldFseEdge=g_msiNativeForegroundLease.edge;
        currentInventoryComplete=false;leave();
        auto& retiring=g_msiNativeForegroundLease;
        check("Win5 FSE incomplete return retains its original owner but no reader or owned hides",
            retiring.active && retiring.restorePending && retiring.configurationReturned && !retiring.refreshFailed &&
            retiring.desktopReturnPlanRetryDue && g_desktopRefreshProofDue==retiring.desktopReturnPlanRetryDue &&
            !g_controllerIsolationHidPermit.load() && hidden==std::vector<std::wstring>{foreign} &&
            xusbRefreshes.size()==1 && gameRefreshes.empty());
        currentInventoryComplete=true;ui=true;msiNativeForegroundUiEvent();
        // Advance the existing return wake without sleeping on real hardware time.
        retiring.desktopReturnPlanRetryDue=GetTickCount64();
        g_desktopRefreshProofDue=retiring.desktopReturnPlanRetryDue;
        msiNativeForegroundHandleWork();
        check("Win5 FSE reopening completes the old return before publishing a successor",
            !retiring.active && !g_controllerIsolationHidPermit.load() && !g_desktopRefreshProofDue &&
            hidden==std::vector<std::wstring>{foreign} && xusbRefreshes.size()==2 && gameRefreshes.empty());
        msiNativeForegroundHandleWork();
        const auto nextPermit=g_controllerIsolationHidPermit.load();
        check("Win5 FSE successor uses its own reader permit after the inventory settles",
            nextPermit && nextPermit->edge!=oldFseEdge && nextPermit->edge==g_msiNativeForegroundEdge &&
            nextPermit->root==U2W(familyRoot) && xusbRefreshes.size()==3 && gameRefreshes.empty());
        leave();
        check("Win5 FSE successor returns controller without extra writes or an inherited permit",
            !retiring.active && !g_controllerIsolationHidPermit.load() && hidden==std::vector<std::wstring>{foreign} &&
            xusbRefreshes.size()==4 && writes.size()==8 && gameRefreshes.empty());

        for(const bool xboxFse:{true,false})for(const bool changedRoot:{false,true}){
            configureFamily(false);
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            g_msiNativeForegroundTestIo.xboxFse=[xboxFse] { return xboxFse; };
            g_msiNativeForegroundTestIo.fullscreenGame=[xboxFse] { return !xboxFse; };
            hidden={foreign};gameRefreshResult=2;enter();
            const auto oldPermit=g_controllerIsolationHidPermit.load();
            const auto oldXusb=xusbInventory;
            if(changedRoot)xusbInventory.interfaces.front().instanceId=familyRoot+"-OTHER";
            auto replacement=familySource();
            replacement.deviceInstanceId=familyLateHid;
            replacement.sourcePath="replacement-reader-path";
            familyLatePresent=true;mainPresent=false;familyXusbResult=1;
            msiNativeForegroundObserveSource(replacement,2001);
            msiNativeForegroundHandleWork();
            if(changedRoot){
                check("Win5 changed XUSB rejects the replacement before any new write",
                    bool(oldPermit)==xboxFse && g_controllerIsolationHidPermit.load()==oldPermit && gameRefreshes.empty() &&
                    writes.size()==2 && !hidHideContainsPath(hidden,familyLateHid) && xusbRefreshes.size()==1);
            }else{
                check("Win5 replacement hides only its new HID without a live reader during exact root refresh",
                    gameRefreshes.empty() && xusbRefreshes==std::vector<std::string>{familyRoot,familyRoot} &&
                    g_msiNativeForegroundCyclePending && !g_controllerIsolationHidPermit.load() &&
                    hidHideContainsPath(hidden,familyLateHid) && writes.size()==3);
                pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                const auto renewed=g_controllerIsolationHidPermit.load();
                if(xboxFse)check("Win5 FSE replacement success renews the same lease reader with the current path",
                    oldPermit && renewed && oldPermit!=renewed && renewed->edge==oldPermit->edge &&
                    renewed->root==oldPermit->root && renewed->preferredPath==U2W(replacement.sourcePath));
                else check("Win5 fullscreen game covers the replacement without issuing a reader permit",
                    !oldPermit && !renewed && retiring.win5GameRootRefresh && retiring.win5FseReplacementSpent &&
                    !retiring.win5FseReaderAfterRefresh && hidHideContainsPath(retiring.owned,familyLateHid));
                msiNativeForegroundObserveSource(replacement,2002);msiNativeForegroundHandleWork();
                check("Win5 duplicate arrivals cannot repeat the root refresh",
                    gameRefreshes.empty() && xusbRefreshes.size()==2 && writes.size()==3);
                // Win5 17:08: the one replacement refresh itself changed IG_01 to IG_03.
                familyLateHid="HID\\VID_045E&PID_028E&IG_04\\THIRD";
                replacement.deviceInstanceId=familyLateHid;
                replacement.sourcePath="third-reader-path";
                xusbInventory.interfaces.front().instanceId=familyRoot+"-OTHER";
                msiNativeForegroundObserveSource(replacement,2003);msiNativeForegroundHandleWork();
                check("Win5 final arrival cannot cross XUSB roots",
                    writes.size()==3 && !hidHideContainsPath(hidden,familyLateHid) && xusbRefreshes.size()==2);
                xusbInventory=oldXusb;
                msiNativeForegroundObserveSource(replacement,2004);msiNativeForegroundHandleWork();
                check("Win5 final arrival joins the journal without another disconnect or reader change",
                    g_controllerIsolationHidPermit.load()==renewed && hidHideContainsPath(hidden,familyLateHid) &&
                    hidHideContainsPath(retiring.owned,familyLateHid) && hidHideContainsPath(retiring.diagnosticSelectedPaths,familyLateHid) &&
                    !g_msiNativeForegroundCyclePending && gameRefreshes.empty() && xusbRefreshes.size()==2 && writes.size()==4);
                msiNativeForegroundObserveSource(replacement,2005);msiNativeForegroundHandleWork();
                check("Win5 final arrival repeated packet causes no additional write",
                    writes.size()==4 && gameRefreshes.empty() && xusbRefreshes.size()==2);
            }
            xusbInventory=oldXusb;familyXusbResult=0;leave();
            check("Win5 replacement return releases only owned paths and the current reader",
                hidden==std::vector<std::wstring>{foreign} && !g_msiNativeForegroundLease.active &&
                !g_controllerIsolationHidPermit.load() && xusbRefreshes.size()==(changedRoot?2:3));
        }

        configureFamily(false);
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
        enter();
        check("Win5 ordinary foreground follows the existing leaf plan",
            !g_msiNativeForegroundLease.win5FseRootRefresh && gameRefreshes==std::vector<std::string>{familyHid} &&
            xusbRefreshes.size()==1);
        leave();
        configureFamily(false);
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
        g_msiNativeForegroundTestIo.fullscreenGame=[] { return true; };
        hidden={foreign};familyXusbResult=0;gameRefreshResult=2;
        enter();
        check("Win5 bound fullscreen game outside Xbox FSE avoids the vetoed HID leaf",
            !g_controllerIsolationHidPermit.load() && g_msiNativeForegroundLease.win5GameRootRefresh &&
            gameRefreshes.empty() && xusbRefreshes==std::vector<std::string>{familyRoot} &&
            g_msiNativeForegroundLease.cycleAccepted && hidHideContainsPath(hidden,familyHid) &&
            hidHideContainsPath(hidden,familyRoot));
        leave();
        check("Win5 bound fullscreen game restores via the same root only",
            !g_msiNativeForegroundLease.active && hidden==std::vector<std::wstring>{foreign} &&
            xusbRefreshes==std::vector<std::string>{familyRoot,familyRoot} && gameRefreshes.empty());
        g_machineIdentity.deviceClass=priorClass;
    }
    auto seedReturnedGameFacts=[&](unsigned terminal){
        auto& lease=g_msiNativeForegroundLease;
        lease.helperDiagnostic=nullptr;
        if(terminal==1 || terminal==2)return; // acknowledged success / unknown failure
        json facts={{"Schema",1},{"Kind","ymcc.gameRefresh.failure"},{"Result",6},
            {"Stage",terminal==3?"enable":"disable"},{"Xusb",lease.helperXusbTarget},
            {"PrepareLocateResult",0U},{"CurrentLocateResult",0U},{"SameNode",true},
            {"DisableCallEntered",true},{"DisableResult",terminal==3?0U:23U},
            {"EnableCallEntered",terminal==3},{"EnableResult",terminal==3?json(23U):json(nullptr)},
            {"CompensationChecked",terminal==3},{"CompensationIdentityMatched",terminal==3?json(true):json(nullptr)},
            {"CompensationLocateResult",terminal==3?json(0U):json(nullptr)},
            {"CompensationSameNode",terminal==3?json(true):json(nullptr)},
            {"CompensationAttempted",terminal==3},{"CompensationEnableResult",terminal==3?json(23U):json(nullptr)},
            {"CompensationExceptionType",nullptr},{"CompensationExceptionHResult",nullptr},
            {"ExceptionType","System.InvalidOperationException"},{"ExceptionHResult",-2146233079}};
        lease.helperDiagnostic={{"transport","delete-on-close-stdout"},{"state","record-accepted"},
            {"scope","helper-self-reported-existing-call-facts"},{"hardwareSuccessProven",false},
            {"reportedFacts",std::move(facts)}};
    };
    // Private directed extension of this existing GPD fixture. These are the
    // same configureFamily/enter/gameRefresh/xusbRefresh IO ports as R11 below.
    // No replacement returned(), lease model, predicate or recovery executor.
    if(preHostWriterCase){
        namespace runtime=ymcc::inputHost::runtimeRecovery;
        const std::string selected=preHostWriterCase;
        const std::vector<std::string> allowed={"terminal-owner","off","unknown","enable-debt",
            "wrong-attempt","cross-power","successor-owner","live","prior-leaf-failed"};
        const bool win5ReturnExit2=selected=="win5-return-exit2";
        const bool win5ReturnVeto=selected=="win5-return-veto";
        const bool win5SwitchVeto=selected=="win5-switch-veto";
        if(!win5ReturnExit2 && !win5ReturnVeto && !win5SwitchVeto && std::find(allowed.begin(),allowed.end(),selected)==allowed.end())
            throw std::runtime_error("unknown GPD preHost writer selection");
        auto need=[&](bool ok,const char* name){check(name,ok);if(!ok)throw std::runtime_error(name);};
        // The central executor must put the documented invalid module manifest
        // beside its OWN regression exe. Check the real Start resource gate;
        // do not replace Start or permit it to reach observers/Host/device IO.
        need(!inputModulePayloadCurrent([] { return false; }),"GPD prehost private resource gate blocks actual Start before IO");
        g_gpdPreHostFixtureTick=1000000;
        configureFamily(false);hidden={L"HID\\FOREIGN-PREHIDDEN\\OTHER-PORT"};cloak=false;
        g_inputHostEpoch=0;g_inputHostRunId.clear();g_inputHostHostInstanceId.clear();g_inputHostBoundPersona.clear();
        g_inputHostProcess=g_inputHostPrimaryThread=g_inputHostServerPipe=nullptr;
        g_inputHostHello=g_inputHostPrepared=g_inputHostPrepareMayHaveReachedHost=false;
        g_inputHostNeutralized=g_inputHostActive=false;g_inputHostStartBlocked=false;
        g_inputHostPowerAdmissionRevoked=false;g_inputHostVirtualIntentWriters=0;
        g_inputHostTransportFault=false;g_inputHostFaultHoldsStart=false;
        g_exitRequested=false;g_inputCaptureStop=false;g_externalPriorityVirtualSuspended=false;
        g_inputHostRuntimeRecoveryPending=false;g_inputHostRecoveryTerminalLogged=false;
        g_inputHostRecoveryEpisodeAttempts=0;g_inputHostRecoveryFallbackState=0;
        g_inputHostRecoveryLastStartTick=0;g_inputHostRecoveryPending=false;g_inputHostTupleHealPending=false;
        runtime::state={};
        {std::lock_guard queueLock(g_inputHostLifecycleWorkMx);g_inputHostLifecycleWorkQueue.clear();}
        g_inputHostLifecycleWorkRequested=false;
        if(win5SwitchVeto){
            g_realStickTest.virtualTargetEnabled=false;g_realStickTest.virtualTargetPersona="disabled";
            gameRefreshResult=1;
            enter();
            auto& lease=g_msiNativeForegroundLease;
            const auto ownerPath=nativeRefreshWriterRecordPath();
            const auto originalEdge=lease.edge;
            const auto initialHidden=hidden;
            const auto expectedForeign=std::vector<std::wstring>{L"HID\\FOREIGN-PREHIDDEN\\OTHER-PORT"};
            const auto hidCount=gameRefreshes.size();
            need(lease.active&&!lease.cycleForRestore&&!lease.configurationReturned&&lease.syntheticCycle&&
                g_msiNativeForegroundCyclePending&&hidCount==1&&xusbRefreshes.empty()&&initialHidden.size()>1&&
                lease.helperGameTarget==familyHid&&lease.helperExitCode==STILL_ACTIVE,
                "Win5 switch parks the original isolation leaf with owned configuration still hidden");
            // Replace only the fixture's already-pending I/O leaf. The same
            // production Poll retires each exact Job and consumes its stdout.
            const auto attach=[&](const wchar_t* flag,std::string& attempt,bool dispatchingReturn=false){
                auto writer=std::make_unique<ymcc::nativeRefreshWriter::LaunchScope>(ownerPath,
                    "windows-machine-guid:private-gpd-prehost",familyRoot,familyHid,std::vector<std::string>{W2U(location)});
                auto capture=std::make_unique<ymcc::input::OneShotHelperDiagnostic>();
                const bool ownsLeaf=dispatchingReturn?(lease.cycleIssued&&lease.cycleForRestore&&!lease.syntheticCycle):lease.syntheticCycle;
                if(!ownsLeaf||lease.cycleProcess||lease.nativeRefreshWriter||!writer->ready()||
                    !capture->prepare(g_yemanccDataDir)||!capture->prepareTrackedLaunch(writer->job(),writer->jobName(),{writer->inheritedLease()})||
                    !writer->reserve())throw std::runtime_error("cannot reserve Win5 switch helper");
                attempt=writer->attempt()->attemptId;
                wchar_t self[32768]{};
                if(!GetModuleFileNameW(nullptr,self,32768))throw std::runtime_error("cannot locate Win5 switch helper image");
                std::wstring command=L"\""+std::wstring(self)+L"\" "+flag;
                PROCESS_INFORMATION child{};
                if(!CreateProcessW(self,command.data(),nullptr,nullptr,TRUE,CREATE_SUSPENDED|CREATE_NO_WINDOW|
                    writer->job().flags(),nullptr,nullptr,writer->job().startup(),&child))throw std::runtime_error("cannot create Win5 switch helper");
                auto cleanup=std::make_unique<GpdPreHostChildCleanup>(child.hProcess,child.hThread,writer->jobName());
                BOOL inJob=FALSE;
                if(!cleanup->observer||!cleanup->job||!IsProcessInJob(child.hProcess,cleanup->job,&inJob)||!inJob||
                    !writer->creationReturned(child.hProcess))throw std::runtime_error("cannot bind Win5 switch helper");
                capture->started();lease.helperDiagnosticCapture=std::move(capture);
                lease.nativeRefreshWriterDiagnostic=nativeRefreshWriterEvidence(*writer,"created-in-exact-job");
                lease.cycleProcess=child.hProcess;lease.nativeRefreshWriter=std::move(writer);lease.syntheticCycle=false;
                cleanup->transferred=true;
                return cleanup;
            };
            const auto isVeto=[&](int elapsed){
                const auto& d=lease.helperDiagnostic;
                const auto facts=d.value("reportedFacts",json::object());
                return lease.helperExitQuerySucceeded&&lease.helperExitCode==6&&!lease.cycleAccepted&&
                    d.value("state",std::string{})=="record-accepted"&&!d.value("hardwareSuccessProven",true)&&
                    facts.value("DisableResult",0)==23&&facts.at("EnableCallEntered")==false&&facts.value("DisableCallElapsedMs",0)==elapsed;
            };
            std::string hideAttempt,returnAttempt;
            auto hideChild=attach(L"--gpd-entry-inert-leaf-veto",hideAttempt);
            const HANDLE hideProcess=lease.cycleProcess;
            const auto hideRefreshEdge=lease.refreshAttemptEdge;
            leave();
            msiNativeForegroundHandleWork();
            need(lease.active&&lease.edge==originalEdge&&lease.configurationReturned&&hidden==expectedForeign&&
                !lease.cycleForRestore&&lease.cycleProcess==hideProcess&&lease.nativeRefreshWriter&&
                lease.nativeRefreshWriter->attempt()->attemptId==hideAttempt&&g_msiNativeForegroundCyclePending&&
                lease.retiredNativeWriterAttempt.empty()&&gameRefreshes.size()==hidCount&&xusbRefreshes.empty()&&
                cycles.empty()&&virtualJobs.empty()&&!g_inputHostProcess&&WaitForSingleObject(hideChild->observer,0)==WAIT_TIMEOUT,
                "Win5 switch returns configuration while the same isolation writer is still live and issues no replacement");
            need(hideChild->complete(),"Win5 switch isolation child exits six and its own Job reaches zero");
            const auto hideObserved=g_gpdPreHostFixtureTick;
            {
                std::lock_guard host(g_inputHostMx);
                std::lock_guard lock(g_msiNativeForegroundMx);
                need(msiNativeForegroundPollCycleLocked()==2&&isVeto(5330)&&lease.retiredNativeWriterAttempt==hideAttempt&&
                    !lease.cycleForRestore&&!lease.nativeRefreshWriter&&!lease.cycleProcess&&!g_msiNativeForegroundCyclePending&&
                    lease.configurationReturned&&gameRefreshes.size()==hidCount,
                    "Win5 switch retires the original isolation writer and captures only its failed receipt");
            }
            // Controlled cache only: production receipt and codec consume this
            // tuple, but the fixture never polls or sends an input frame.
            struct SwitchCacheScope {
                InputCaptureGamepadSnapshot previous;
                SwitchCacheScope(){
                    std::lock_guard lock(g_inputCaptureGamepadSnapshotMx);
                    previous=g_inputCaptureGamepadSnapshot;
                }
                ~SwitchCacheScope(){
                    std::lock_guard lock(g_inputCaptureGamepadSnapshotMx);
                    g_inputCaptureGamepadSnapshot=std::move(previous);
                }
                void set(ULONGLONG sequence,ULONGLONG tick){
                    std::lock_guard lock(g_inputCaptureGamepadSnapshotMx);
                    auto& sample=g_inputCaptureGamepadSnapshot;
                    sample={};
                    sample.live=true;sample.inputSource="xinput";sample.connectedMask=1;
                    sample.readAttemptSequence=sequence;sample.readStartedTick=tick-2;sample.readCompletedTick=tick-1;
                    sample.readPowerGeneration=currentPowerGeneration();
                    sample.readTopologyGeneration=g_xinputTopologyEpoch.load(std::memory_order_acquire);
                    sample.readIdentityGeneration=g_xinputSlotIdentityEpoch.load(std::memory_order_acquire);
                    sample.readContextStable=true;
                }
            } switchCache;
            switchCache.set(19,g_gpdPreHostFixtureTick);
            std::unique_ptr<GpdPreHostChildCleanup> returnChild;
            const auto previousGameRefresh=g_msiNativeForegroundTestIo.gameRefresh;
            g_msiNativeForegroundTestIo.gameRefresh=[&](const auto& source,const auto& position){
                const int result=previousGameRefresh(source,position);
                if(result!=1||returnChild)throw std::runtime_error("unexpected Win5 switch return leaf dispatch");
                // Attach while the original marked leaf is being issued, before its
                // ordinary wait receipt. Leave the child suspended through that receipt.
                returnChild=attach(L"--gpd-return-inert-leaf-veto",returnAttempt,true);
                return result;
            };
            msiNativeForegroundHandleWork();
            g_msiNativeForegroundTestIo.gameRefresh=previousGameRefresh;
            need(lease.active&&lease.edge==originalEdge&&lease.configurationReturned&&lease.cycleForRestore&&lease.syntheticCycle&&
                g_msiNativeForegroundCyclePending&&lease.helperExitCode==STILL_ACTIVE&&lease.helperDiagnostic.is_null()&&
                returnChild&&lease.cycleProcess==returnChild->root&&lease.nativeRefreshWriter&&
                WaitForSingleObject(returnChild->observer,0)==WAIT_TIMEOUT&&gameRefreshes.size()==hidCount+1&&xusbRefreshes.empty(),
                "Win5 switch starts a distinct return leaf only after isolation retirement without inheriting its diagnostic");
            lease.syntheticCycle=false; // The fixture leaf returned pending; Poll now owns the attached real handle.
            need(!returnAttempt.empty()&&returnAttempt!=hideAttempt&&returnChild->complete(),
                "Win5 switch second exact writer has a different attempt and its own exit six and Job zero");
            const auto returnRefreshEdge=lease.refreshAttemptEdge;
            // Only the fixture clock and cache advance: no wall wait or device read.
            const auto returnObserved=(g_gpdPreHostFixtureTick+=32);
            switchCache.set(20,returnObserved);
            msiNativeForegroundMaintenance();
            msiNativeForegroundHandleWork();
            need(lease.active&&lease.edge==originalEdge&&lease.configurationReturned&&lease.refreshFailed&&lease.cycleForRestore&&
                isVeto(5322)&&lease.retiredNativeWriterAttempt==returnAttempt&&!lease.nativeRefreshWriter&&!lease.cycleProcess&&
                !g_msiNativeForegroundCyclePending&&hidden==expectedForeign&&gameRefreshes.size()==hidCount+1&&
                xusbRefreshes.empty()&&cycles.empty()&&virtualJobs.empty()&&!g_inputHostProcess&&!g_inputHostEpoch,
                "Win5 switch second failure stays unverified without a same-edge retry or physical or virtual success");
            flushNativeLifecycleLogs();
            std::ifstream log(fspath::path(g_appDataDir)/L"native-lifecycle.log",std::ios::binary);
            const auto hidePid=GetProcessId(hideChild->observer),returnPid=GetProcessId(returnChild->observer);
            unsigned terminalRows=0, configurationRows=0, returnWaitRows=0;
            bool invalid=false;
            for(std::string line;std::getline(log,line);){
                const auto row=json::parse(line,nullptr,false);
                if(!row.is_object()){invalid=true;continue;}
                if(row.value("event",std::string{})!="native-foreground-isolation")continue;
                if(row.value("reason",std::string{})!="same-helper-terminal-receipt"){
                    invalid|=row.contains("helperTerminalObservedTick");
                    const auto phase=row.value("phase",std::string{});
                    const bool configuration=phase=="config-returned";
                    const bool returnWait=phase=="restore-wait"&&row.value("reason",std::string{})=="port-refresh-pending";
                    if(configuration||returnWait){
                        if(configuration)++configurationRows;else ++returnWaitRows;
                        const auto writer=row.value("nativeRefreshWriter",json::object());
                        invalid|=!(terminalRows==(configuration?0u:1u)&&row.value("edge",0ull)==originalEdge&&
                            row.value("refreshAttemptEdge",0ull)==(configuration?hideRefreshEdge:returnRefreshEdge)&&
                            row.value("configurationReturned",false)&&row.value("cycleForRestore",configuration)!=configuration&&
                            row.value("helperPending",false)&&row.value("helperExitCode",0u)==STILL_ACTIVE&&
                            writer.value("attemptId",std::string{})==(configuration?hideAttempt:returnAttempt)&&
                            writer.value("childPid",0ul)==(configuration?hidePid:returnPid)&&
                            writer.value("phase",std::string{})=="created-in-exact-job"&&!writer.value("settled",true));
                    }
                    continue;
                }
                const bool restoring=terminalRows++==1;
                const auto writer=row.value("nativeRefreshWriter",json::object());
                const auto query=row.value("helperExitQuery",json::object());
                const auto facts=row.value("helperDiagnostic",json::object()).value("reportedFacts",json::object());
                const auto tick=row.find("helperTerminalObservedTick");
                invalid|=!(row.value("phase",std::string{})=="refresh-failed" &&
                    row.value("pid",0ul)==GetCurrentProcessId() && row.value("edge",0ull)==originalEdge &&
                    row.value("refreshAttemptEdge",0ull)==(restoring?returnRefreshEdge:hideRefreshEdge) &&
                    row.value("configurationReturned",false) && row.value("cycleForRestore",!restoring)==restoring &&
                    writer.value("attemptId",std::string{})==(restoring?returnAttempt:hideAttempt) &&
                    writer.value("childPid",0ul)==(restoring?returnPid:hidePid) &&
                    writer.value("phase",std::string{})=="durably-settled" && writer.value("settled",false) &&
                    row.value("helperExitCode",0u)==6 && query.value("api",std::string{})=="GetExitCodeProcess" &&
                    query.value("attempted",false) && query.value("succeeded",false) &&
                    tick!=row.end() && tick->is_number_unsigned() && *tick==(restoring?returnObserved:hideObserved) &&
                    facts.value("DisableResult",0)==23 && facts.value("DisableCallElapsedMs",0)==(restoring?5322:5330) &&
                    !facts.value("EnableCallEntered",true));
            }
            need(log.eof()&&!log.bad()&&!invalid&&terminalRows==2&&configurationRows==1&&returnWaitRows==1&&
                hidePid&&returnPid&&hidePid!=returnPid&&
                hideObserved&&returnObserved>hideObserved&&hideRefreshEdge&&returnRefreshEdge>hideRefreshEdge,
                "Win5 switch resident log binds configuration and wait to their own writers and ordered terminal clocks");
            auto returned=ymcc::nativeRefreshWriter::Session::open(ownerPath,"windows-machine-guid:private-gpd-prehost");
            need(returned.ready()&&hideChild->releaseObservers()&&returnChild->releaseObservers(),
                "Win5 switch releases both retired process and Job observers and the writer fence");
            std::cout<<"GPD_PREHOST_TERMINAL_OWNER selection="<<selected<<" checks="<<cases<<" failures="<<failures
                <<" simulatedClock=true actualRuntimeHeader=true actualWriterRetirement=true firstRequestBusCoverage=false hardwareIo=false\n";
            g_gpdPreHostFixtureTick=0;
            return {cases,failures};
        }
        if(win5ReturnExit2 || win5ReturnVeto){
            namespace queued=ymcc::inputHost::queuedPlayerStart;
            // Use the original visibility IO ports to park the return at a HID
            // refresh; attach the tracked child at that one pending IO boundary.
            enter();
            auto& lease=g_msiNativeForegroundLease;
            need(lease.active&&lease.cycleAccepted&&!g_msiNativeForegroundCyclePending,
                "Win5 prehost original native isolation initially settles");
            const auto power=currentPowerGeneration();
            gameRefreshResult=1;
            {
                std::lock_guard host(g_inputHostMx);
                std::lock_guard lock(g_msiNativeForegroundMx);
                need(!msiNativeForegroundRestoreLocked("win5-fixture")&&lease.configurationReturned&&
                    lease.cycleForRestore&&lease.syntheticCycle&&g_msiNativeForegroundCyclePending&&
                    lease.helperGameTarget==familyHid&&lease.helperExitCode==STILL_ACTIVE,
                    "Win5 prehost configuration returns but original HID refresh remains pending");
            }
            const auto ownerPath=nativeRefreshWriterRecordPath();
            auto writer=std::make_unique<ymcc::nativeRefreshWriter::LaunchScope>(ownerPath,
                "windows-machine-guid:private-gpd-prehost",familyRoot,familyHid,std::vector<std::string>{W2U(location)});
            auto capture=std::make_unique<ymcc::input::OneShotHelperDiagnostic>();
            need(writer->ready()&&capture->prepare(g_yemanccDataDir)&&
                capture->prepareTrackedLaunch(writer->job(),writer->jobName(),{writer->inheritedLease()})&&writer->reserve(),
                "Win5 prehost pending return uses tracked writer and real diagnostic spool");
            const auto attempt=writer->attempt()->attemptId;
            wchar_t self[32768]{};
            need(GetModuleFileNameW(nullptr,self,32768)!=0,
                "Win5 prehost inert return helper uses current regression image");
            std::wstring command=L"\""+std::wstring(self)+(win5ReturnVeto?L"\" --gpd-return-inert-leaf-veto":L"\" --gpd-return-inert-leaf-exit2");
            PROCESS_INFORMATION child{};
            need(CreateProcessW(self,command.data(),nullptr,nullptr,TRUE,CREATE_SUSPENDED|CREATE_NO_WINDOW|
                writer->job().flags(),nullptr,nullptr,writer->job().startup(),&child)!=FALSE,
                "Win5 prehost same image inert helper starts suspended in tracked Job");
            GpdPreHostChildCleanup childCleanup(child.hProcess,child.hThread,writer->jobName(),win5ReturnVeto?6:2);
            BOOL inJob=FALSE;
            need(childCleanup.observer&&childCleanup.job&&IsProcessInJob(child.hProcess,childCleanup.job,&inJob)&&inJob&&
                writer->creationReturned(child.hProcess),"Win5 prehost exact pending helper is bound before resume");
            capture->started();lease.helperDiagnosticCapture=std::move(capture);
            lease.cycleProcess=child.hProcess;lease.nativeRefreshWriter=std::move(writer);lease.syntheticCycle=false;
            childCleanup.transferred=true;
            const auto hidCount=gameRefreshes.size(),xusbCount=xusbRefreshes.size();
            if(win5ReturnVeto){
                // The field run had the virtual target OFF; no new owner should
                // turn the nonzero result into a successful physical refresh.
                g_realStickTest.virtualTargetEnabled=false;g_realStickTest.virtualTargetPersona="disabled";
                need(childCleanup.complete(),"Win5 veto child exits six and exact Job reaches zero");
                const auto receiptEdge=lease.edge,refreshEdge=lease.refreshAttemptEdge;
                const auto terminalTick=g_gpdPreHostFixtureTick;
                {
                    // Seed only the existing cache: no controller sample or input is issued.
                    std::lock_guard sampleLock(g_inputCaptureGamepadSnapshotMx);
                    auto& sample=g_inputCaptureGamepadSnapshot;
                    sample.readAttemptSequence=19;
                    sample.readStartedTick=terminalTick-2;
                    sample.readCompletedTick=terminalTick-1;
                }
                msiNativeForegroundMaintenance();
                msiNativeForegroundHandleWork();
                const auto facts=lease.helperDiagnostic.value("reportedFacts",json::object());
                const auto observation=facts.value("DisableFailureStatus",json::object());
                need(lease.helperDiagnostic.value("state",std::string{})=="record-accepted" &&
                    !lease.helperDiagnostic.value("hardwareSuccessProven",true) && lease.helperExitQuerySucceeded &&
                    lease.helperExitCode==6 && facts.value("DisableResult",0)==23 && facts.at("EnableCallEntered")==false &&
                    facts.value("DisableCallElapsedMs",0)==5322 && facts.value("DisableFailureObservationElapsedMs",-1)==0 &&
                    observation.value("State",std::string{})=="observed" && observation.value("Problem",-1)==0,
                    "Win5 veto actual spool retains Disable failure and separate observation without hardware proof");
                need(lease.active&&lease.configurationReturned&&lease.refreshFailed&&!lease.cycleAccepted&&
                    lease.retiredNativeWriterAttempt==attempt&&!lease.nativeRefreshWriter&&!lease.cycleProcess&&
                    !lease.helperDiagnosticCapture&&!g_msiNativeForegroundCyclePending&&virtualJobs.empty()&&
                    !g_inputHostProcess&&!g_inputHostEpoch&&hidden==std::vector<std::wstring>{L"HID\\FOREIGN-PREHIDDEN\\OTHER-PORT"},
                    "Win5 veto reports returned configuration but does not accept physical refresh");
                flushNativeLifecycleLogs();
                std::ifstream log(fspath::path(g_appDataDir)/L"native-lifecycle.log",std::ios::binary);
                unsigned terminals=0,otherRows=0;
                bool invalid=false;
                for(std::string line;std::getline(log,line);){
                    const auto row=json::parse(line,nullptr,false);
                    if(!row.is_object()){invalid=true;continue;}
                    if(row.value("event",std::string{})!="native-foreground-isolation")continue;
                    const bool terminal=row.value("reason",std::string{})=="same-helper-terminal-receipt";
                    if(!terminal){++otherRows;invalid|=row.contains("helperTerminalObservedTick");continue;}
                    ++terminals;
                    const auto query=row.value("helperExitQuery",json::object());
                    const auto writer=row.value("nativeRefreshWriter",json::object());
                    const auto tick=row.find("helperTerminalObservedTick");
                    const auto cache=row.value("inputBoundary",json::object());
                    const auto started=cache.value("readStartedTick",0ull);
                    const auto clockCopies=cache.value("clockCopiesV1",0u);
                    invalid|=!(row.value("phase",std::string{})=="refresh-failed" &&
                        row.value("pid",0ul)==GetCurrentProcessId() &&
                        row.value("edge",0ull)==receiptEdge && refreshEdge>0 &&
                        row.value("refreshAttemptEdge",0ull)==refreshEdge && row.value("cycleForRestore",false) &&
                        writer.value("attemptId",std::string{})==attempt && writer.value("childPid",0ul)==child.dwProcessId &&
                        writer.value("phase",std::string{})=="durably-settled" &&
                        row.value("helperExitCode",0u)==6 && query.value("api",std::string{})=="GetExitCodeProcess" &&
                        query.value("attempted",false) && query.value("succeeded",false) &&
                        tick!=row.end() && tick->is_number_unsigned() && *tick==terminalTick && terminalTick>0 &&
                        cache.value("captured",false) && cache.value("sampleSequence",0ull)==19 &&
                        started==terminalTick-2 && (clockCopies&2u)==0 &&
                        cache.value("readCompletedTick",0ull)==terminalTick-1 &&
                        cache.value("captureBeginTick",0ull)==terminalTick);
                }
                need(log.eof()&&!log.bad()&&!invalid&&terminals==1&&otherRows>0,
                    "Win5 veto resident log binds a unique terminal observation to the original return and earlier cache read");
                msiNativeForegroundHandleWork();
                need(gameRefreshes.size()==hidCount&&xusbRefreshes.size()==xusbCount&&cycles.empty(),
                    "Win5 veto does not retry the same edge or fall back to root cycling");
                gameRefreshResult=familyXusbResult=0;
                msiNativeForegroundUiEvent(true);msiNativeForegroundHandleWork();
                need(lease.active&&!lease.refreshSeriesActive&&!lease.cycleAccepted&&
                    gameRefreshes.size()==hidCount&&xusbRefreshes.size()==xusbCount,
                    "Win5 veto first new edge retires the failed series without issuing a refresh");
                msiNativeForegroundUiEvent(true);msiNativeForegroundHandleWork();
                need(!lease.active&&gameRefreshes.size()==hidCount+1&&xusbRefreshes.size()==xusbCount+1&&
                    cycles.empty()&&virtualJobs.empty()&&!g_inputHostProcess&&!g_inputHostEpoch&&
                    hidden==std::vector<std::wstring>{L"HID\\FOREIGN-PREHIDDEN\\OTHER-PORT"},
                    "Win5 veto only later fresh leaf observations settle without a Host or root reset");
                auto returned=ymcc::nativeRefreshWriter::Session::open(ownerPath,"windows-machine-guid:private-gpd-prehost");
                need(returned.ready()&&childCleanup.releaseObservers(),"Win5 veto releases Session and exact process observers");
                std::cout<<"GPD_PREHOST_TERMINAL_OWNER selection="<<selected<<" checks="<<cases<<" failures="<<failures
                    <<" simulatedClock=true actualRuntimeHeader=true actualWriterRetirement=true firstRequestBusCoverage=false hardwareIo=false\n";
                g_gpdPreHostFixtureTick=0;
                return {cases,failures};
            }
            std::vector<queued::Work> periods;
            std::vector<std::string> wires;
            for(const char* persona:{"steamdeck","dualsense-edge","elite"}){
                g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona=persona;
                g_inputHostRecoveryIntent.configure({{"outputTarget",{{"persona",persona},{"buttonMappingEnabled",true},
                    {"gyroEnabled",false}}},{"gyroMotion",{{"enabled",false}}}},"private-gpd-prehost",true,true,persona);
                const auto started=inputHostStartProtectionNow();
                const auto admitted=g_virtualStartProtection.admit(persona,started);
                const auto wire=queued::bind("initial-target-admission");
                queued::Work work;
                need(admitted.accepted&&admitted.created&&queued::decode(wire,work)&&work.bound&&
                    work.request==admitted.requestId&&work.power==power&&work.deadline==started+30000,
                    "Win5 prehost each persona keeps its original request and thirty second deadline");
                const bool deferred=!msiNativeForegroundBeforeVirtualWork(wire);
                if(deferred)inputHostRuntimeRecoveryObserveNativeWait(work);
                need(deferred&&lease.active&&lease.configurationReturned&&lease.retiredNativeWriterAttempt.empty()&&
                    lease.cycleProcess==child.hProcess&&lease.nativeRefreshWriter&&lease.nativeRefreshWriter->attempt()->attemptId==attempt&&
                    !g_inputHostProcess&&!g_inputHostEpoch,
                    "Win5 prehost exact pending refresh defers persona before any replacement Host");
                if(periods.size()==2){
                    need(childCleanup.complete(),"Win5 prehost inert helper exits two and owned Job reaches zero");
                    msiNativeForegroundMaintenance();
                    msiNativeForegroundHandleWork();
                    need(lease.active&&lease.configurationReturned&&lease.refreshFailed&&!lease.cycleAccepted&&
                        lease.helperExitCode==2&&lease.helperDiagnostic.value("state",std::string{})=="record-missing"&&
                        lease.helperDiagnostic.value("stdoutBytes",-1)==0&&!lease.helperDiagnostic.value("hardwareSuccessProven",true)&&
                        !lease.helperDiagnosticCapture&&!lease.cycleProcess&&!lease.nativeRefreshWriter&&
                        !g_msiNativeForegroundCyclePending&&lease.retiredNativeWriterAttempt==attempt,
                        "Win5 prehost exit two with empty diagnostic retains unverified return despite exact writer retirement");
                    need(!msiNativeForegroundBeforeVirtualWork(wire)&&!g_inputHostProcess&&!g_inputHostEpoch&&
                        !runtime::state.recoveryRequestId&&gameRefreshes.size()==hidCount&&xusbRefreshes.size()==xusbCount,
                        "Win5 prehost terminal helper failure grants no same edge replacement or recovery ticket");
                }
                g_gpdPreHostFixtureTick=work.deadline-1;
                need(!queued::stale(work)&&g_virtualStartProtection.view(inputHostStartProtectionNow()).locked,
                    "Win5 prehost original work is still admitted just before expiry");
                g_gpdPreHostFixtureTick=work.deadline;
                const auto view=g_virtualStartProtection.view(inputHostStartProtectionNow());
                const char* stale=queued::stale(work);
                need(view.phase=="expired"&&!view.locked&&view.requestId==work.request&&stale&&
                    std::string_view(stale)=="original-player-period-finished"&&queued::bind("initial-target-admission").empty()&&
                    !g_inputHostProcess&&!g_inputHostEpoch,
                    "Win5 prehost expired ticket refuses both bound retry and policy downgrade");
                periods.push_back(work);wires.push_back(wire);
                ++g_gpdPreHostFixtureTick;
            }
            // The first new edge consumes the failed series, not a fresh IO
            // result. Only a later event may offer new return evidence.
            gameRefreshResult=familyXusbResult=0;
            msiNativeForegroundUiEvent(true);
            msiNativeForegroundHandleWork();
            need(lease.active&&lease.refreshFailed&&!lease.refreshSeriesActive&&!lease.cycleAccepted&&virtualJobs.empty()&&
                gameRefreshes.size()==hidCount&&xusbRefreshes.size()==xusbCount,
                "Win5 prehost first new edge retires failed series without reporting return");
            msiNativeForegroundUiEvent(true);
            msiNativeForegroundHandleWork();
            need(!lease.active&&virtualJobs==wires&&gameRefreshes.size()==hidCount+1&&xusbRefreshes.size()==xusbCount+1&&
                hidden==std::vector<std::wstring>{L"HID\\FOREIGN-PREHIDDEN\\OTHER-PORT"},
                "Win5 prehost fresh observed return clears only the exact owner and preserves bound wires");
            need(std::all_of(periods.begin(),periods.end(),[](const auto& work){return queued::stale(work)!=nullptr;})&&
                queued::bind("initial-target-admission").empty()&&!g_inputHostProcess&&!g_inputHostEpoch,
                "Win5 prehost proven return cannot revive any original player ticket");
            {
                auto returned=ymcc::nativeRefreshWriter::Session::open(ownerPath,"windows-machine-guid:private-gpd-prehost");
                need(returned.ready()&&childCleanup.releaseObservers(),
                    "Win5 prehost exact Session and process observers are released");
            }
            std::cout<<"GPD_PREHOST_TERMINAL_OWNER selection="<<selected<<" checks="<<cases<<" failures="<<failures
                <<" simulatedClock=true actualRuntimeHeader=true actualWriterRetirement=true firstRequestBusCoverage=false hardwareIo=false\n";
            g_gpdPreHostFixtureTick=0;
            return {cases,failures};
        }
        // First HID leaf is acknowledged by the original IO seam. The final
        // exact XUSB leaf waits in a REAL LaunchScope, not a fake NativeLease.
        gameRefreshResult=0;familyXusbResult=1;enter();
        need(g_msiNativeForegroundLease.active&&g_msiNativeForegroundCyclePending&&
            gameRefreshes==std::vector<std::string>{familyHid}&&xusbRefreshes==std::vector<std::string>{familyXusb},
            "GPD prehost original native entry acknowledges prior HID and parks final XUSB");
        auto& lease=g_msiNativeForegroundLease;
        const auto path=nativeRefreshWriterRecordPath();
        auto scope=std::make_unique<ymcc::nativeRefreshWriter::LaunchScope>(path,
            "windows-machine-guid:private-gpd-prehost",familyRoot,familyXusb,std::vector<std::string>{W2U(location)});
        STARTUPINFOW startup{};startup.cb=sizeof(startup);
        need(scope->ready()&&scope->job().prepareTracked(startup,scope->jobName(),{scope->inheritedLease()})&&scope->reserve(),
            "GPD prehost actual writer reserves exact tracked Job and inherited owner lease");
        const auto attempt=scope->attempt()->attemptId;
        const auto jobName=scope->jobName();
        wchar_t self[32768]{};need(GetModuleFileNameW(nullptr,self,32768)!=0,"GPD prehost inert helper uses current regression image");
        std::wstring command=L"\""+std::wstring(self)+L"\" --gpd-terminal-inert-leaf";
        PROCESS_INFORMATION child{};
        need(CreateProcessW(self,command.data(),nullptr,nullptr,TRUE,
            CREATE_SUSPENDED|CREATE_NO_WINDOW|scope->job().flags(),nullptr,nullptr,scope->job().startup(),&child)!=FALSE,
            "GPD prehost exact inert helper is created suspended in original tracked Job");
        GpdPreHostChildCleanup childCleanup(child.hProcess,child.hThread,jobName);
        need(childCleanup.observer&&childCleanup.job,"GPD prehost exact child and Job query handles are retained");
        BOOL inJob=FALSE;
        need(IsProcessInJob(child.hProcess,childCleanup.job,&inJob)&&inJob,
            "GPD prehost suspended child membership is actually proven before any Job zero claim");
        need(scope->creationReturned(child.hProcess),"GPD prehost actual creationReturned records exact child identity");
        lease.cycleProcess=child.hProcess;lease.nativeRefreshWriter=std::move(scope);
        lease.syntheticCycle=false; // use production HANDLE/LaunchScope Poll, not synthetic pollResult
        childCleanup.transferred=true;
        g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="steamdeck";
        g_inputHostRecoveryIntent.configure({{"outputTarget",{{"persona","steamdeck"},{"buttonMappingEnabled",true},
            {"gyroEnabled",false}}},{"gyroMotion",{{"enabled",false}}}},"private-gpd-prehost",true,true,"steamdeck");
        const auto origin=g_virtualStartProtection.admit("steamdeck",inputHostStartProtectionNow());
        // R2 first-queue qualification, BEFORE bind/BeforeVirtualWork. This is
        // the actual production helper, not a copied BUS boolean or stub.
        // Old product control predates this symbol: only that build explicitly
        // defines YMCC_GPD_OLD_PRODUCT_CONTROL and retains R1's actual FAIL.
#ifndef YMCC_GPD_OLD_PRODUCT_CONTROL
        const auto retainedScope=lease.nativeRefreshWriter.get();
        const auto retainedRoot=lease.cycleProcess;
        const auto retainedPower=currentPowerGeneration();
        const auto retainedDemand=g_inputHostRecoveryIntent.revision();
        const auto retainedHidden=hidden;
        const auto beforeQueueGame=gameRefreshes.size(),beforeQueueXusb=xusbRefreshes.size(),beforeQueueWrites=writes.size();
        g_wakeHoldPhysicalUnhide=true;
        auto sameQueueOwner=[&](){
            return g_wakeHoldPhysicalUnhide.load()&&!g_inputHostProcess&&g_inputHostEpoch==0&&
                lease.nativeRefreshWriter.get()==retainedScope&&lease.cycleProcess==retainedRoot&&
                lease.nativeRefreshWriter->attempt()->attemptId==attempt&&g_msiNativeForegroundCyclePending&&
                currentPowerGeneration()==retainedPower&&lease.power==retainedPower&&
                g_inputHostRecoveryIntent.revision()==retainedDemand&&hidden==retainedHidden&&
                gameRefreshes.size()==beforeQueueGame&&xusbRefreshes.size()==beforeQueueXusb&&
                writes.size()==beforeQueueWrites&&g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId==origin.requestId;
        };
        need(inputHostMayQueueGpdNativeWriterWait()&&sameQueueOwner(),
            "GPD firstqueue actual R2 helper permits same live owner without clearing wakeHold or creating Host/writer");
        for(unsigned edge=0;edge<5;++edge){
            const auto previousFamily=g_machineIdentity.family;
            std::unique_ptr<ymcc::nativeRefreshWriter::LaunchScope> retainedUnknownScope;
            if(edge==0)g_realStickTest.virtualTargetEnabled=false;
            if(edge==1)g_powerGeneration.fetch_add(1);
            if(edge==2)g_inputHostEpoch=91;
            if(edge==3)g_machineIdentity.family=YmccFamily::OneXPlayer;
            if(edge==4){retainedUnknownScope=std::move(lease.nativeRefreshWriter);lease.cycleProcess=nullptr;}
            const bool qualified=inputHostMayQueueGpdNativeWriterWait();
            // Restore fault-injected facts before checking/throwing. No child,
            // Scope or durable owner is destroyed by the unknown-scope probe.
            if(edge==0)g_realStickTest.virtualTargetEnabled=true;
            if(edge==1)g_powerGeneration.store(retainedPower);
            if(edge==2)g_inputHostEpoch=0;
            if(edge==3)g_machineIdentity.family=previousFamily;
            if(edge==4){lease.nativeRefreshWriter=std::move(retainedUnknownScope);lease.cycleProcess=retainedRoot;}
            const char* labels[]={"GPD firstqueue actual R2 helper rejects OFF without clearing hold",
                "GPD firstqueue actual R2 helper rejects cross-power without borrowing owner",
                "GPD firstqueue actual R2 helper rejects existing Host epoch",
                "GPD firstqueue actual R2 helper rejects different family",
                "GPD firstqueue actual R2 helper rejects unknown handle and Scope despite pending bit"};
            need(!qualified&&sameQueueOwner(),labels[edge]);
        }
        need(inputHostMayQueueGpdNativeWriterWait()&&sameQueueOwner(),
            "GPD firstqueue same original intent power and helper remain eligible after rejected probes");
#endif
        const auto wire=ymcc::inputHost::queuedPlayerStart::bind("initial-target-admission");
        ymcc::inputHost::queuedPlayerStart::Work work;
        need(origin.accepted&&origin.created&&ymcc::inputHost::queuedPlayerStart::decode(wire,work)&&work.bound,
            "GPD prehost actual queued work binds original thirty-second player request");
        const bool deferred=!msiNativeForegroundBeforeVirtualWork(wire);
        if(deferred)inputHostRuntimeRecoveryObserveNativeWait(work); // actual dispatch branch order
        const auto observed=runtime::state;
        need(deferred&&observed.pending&&observed.preHostWriterWait&&observed.requestId==origin.requestId&&
            observed.nativeWriterAttempt==attempt&&observed.power==lease.power&&
            lease.configurationReturned&&hidden==std::vector<std::wstring>{L"HID\\FOREIGN-PREHIDDEN\\OTHER-PORT"},
            "GPD prehost real ObserveNativeWait binds this lease attempt after actual config return");
#ifndef YMCC_GPD_OLD_PRODUCT_CONTROL
        need(g_wakeHoldPhysicalUnhide.load()&&!g_inputHostProcess&&g_inputHostEpoch==0,
            "GPD firstqueue actual worker defer bootstraps runtime while wakeHold stays owned");
#endif
        const auto beforeGame=gameRefreshes.size(),beforeXusb=xusbRefreshes.size();
        {
            auto blocked=ymcc::nativeRefreshWriter::Session::open(path,"windows-machine-guid:private-gpd-prehost");
            need(!blocked.ready(),"GPD prehost ownership live writer retains the actual exclusive Session lock");
        }
        g_gpdPreHostFixtureTick+=30000;
        const auto expired=g_virtualStartProtection.view(inputHostStartProtectionNow());
        msiNativeForegroundMaintenance();
        {std::lock_guard host(g_inputHostMx);inputHostRuntimeRecoveryMaintenanceLocked();}
        need(expired.requestId==origin.requestId&&expired.phase=="expired"&&!expired.locked&&
            lease.active&&lease.nativeRefreshWriter&&g_msiNativeForegroundCyclePending&&
            runtime::state.nativeWriterAttempt==attempt&&!runtime::state.recoveryRequestId,
            "GPD prehost thirty-second expiry leaves same live writer and no recovery ticket");
        if(selected=="off"){
            g_realStickTest.virtualTargetEnabled=false;g_realStickTest.virtualTargetPersona="disabled";
            (void)msiNativeForegroundBeforeVirtualWork("virtual-target-disabled");
            {std::lock_guard host(g_inputHostMx);inputHostRuntimeRecoveryMaintenanceLocked();}
            need(WaitForSingleObject(childCleanup.observer,0)==WAIT_TIMEOUT&&lease.active&&
                lease.nativeRefreshWriter&&lease.nativeRefreshWriter->attempt()->attemptId==attempt&&
                lease.cycleProcess==child.hProcess&&g_msiNativeForegroundCyclePending&&
                !runtime::state.pending&&!runtime::state.recoveryRequestId&&!g_inputHostProcess&&
                gameRefreshes.size()==beforeGame&&xusbRefreshes.size()==beforeXusb,
                "GPD prehost live-off revokes observation without releasing the live exact writer or issuing IO");
        }
        if(selected=="live"){
            // A fresh explicit player request may own the SAME still-live writer.
            // Its cancellation is actual VirtualStartProtection, not a fake port.
            const auto next=g_virtualStartProtection.admit("steamdeck",inputHostStartProtectionNow());
            const auto nextWire=ymcc::inputHost::queuedPlayerStart::bind("initial-target-admission");
            ymcc::inputHost::queuedPlayerStart::Work nextWork;
            need(next.accepted&&next.created&&next.requestId!=origin.requestId&&
                ymcc::inputHost::queuedPlayerStart::decode(nextWire,nextWork)&&nextWork.bound&&
                !msiNativeForegroundBeforeVirtualWork(nextWire),
                "GPD prehost live-cancel binds a distinct current player request behind the same live writer");
            inputHostRuntimeRecoveryObserveNativeWait(nextWork);
            const auto newSerial=runtime::state.serial,newUntil=runtime::state.observationUntil;
            need(runtime::state.pending&&runtime::state.requestId==next.requestId&&
                runtime::state.nativeWriterAttempt==attempt&&newSerial!=observed.serial,
                "GPD prehost live-cancel observation belongs to the new request and exact original writer");
            inputHostRuntimeRecoveryObserveNativeWait(nextWork);
            need(runtime::state.serial==newSerial&&runtime::state.observationUntil==newUntil&&
                !runtime::state.recoveryRequestId,
                "GPD prehost live-cancel duplicate observation cannot renew its180second ceiling or mint a ticket");
            need(g_virtualStartProtection.cancel(inputHostStartProtectionNow()),
                "GPD prehost live-cancel actual explicit cancel accepts only its pending current request");
            {std::lock_guard host(g_inputHostMx);inputHostRuntimeRecoveryMaintenanceLocked();}
            need(!runtime::state.pending&&runtime::state.spent&&!runtime::state.recoveryRequestId&&
                g_virtualStartProtection.view(inputHostStartProtectionNow()).phase=="cancelled"&&
                WaitForSingleObject(childCleanup.observer,0)==WAIT_TIMEOUT&&lease.nativeRefreshWriter&&
                lease.cycleProcess==child.hProcess&&g_msiNativeForegroundCyclePending,
                "GPD prehost live-cancel stops recovery while the real process Job and exclusive lease remain owned");
        }
        const auto lateMs=selected=="off"?35378ULL:selected=="live"?35370ULL:35000ULL;
        g_gpdPreHostFixtureTick+=lateMs; // explicit clock; no65second OS wait
        json exactRetirementEvidence;
        if(selected=="live"){
            msiNativeForegroundHandleWork();
            check("GPD prehost live writer refuses settle and inverse and new ticket",lease.active&&
                lease.nativeRefreshWriter&&g_msiNativeForegroundCyclePending&&
                gameRefreshes.size()==beforeGame&&xusbRefreshes.size()==beforeXusb&&!runtime::state.recoveryRequestId);
        }else{
            need(childCleanup.complete(),"GPD prehost exact child exits6 and owned Job reaches zero before retirement");
            msiNativeForegroundMaintenance(); // actual Scope.retire, durable settle, handle close, retiredId
            seedReturnedGameFacts(selected=="unknown"?2U:selected=="enable-debt"?3U:0U);
            need(!g_msiNativeForegroundCyclePending&&!lease.nativeRefreshWriter&&!lease.cycleProcess&&
                lease.nativeRefreshWriterDiagnostic.value("phase",std::string{})=="durably-settled"&&
                lease.nativeRefreshWriterDiagnostic.value("attemptId",std::string{})==attempt&&
                lease.nativeRefreshWriterDiagnostic.value("settled",false)&&lease.helperExitCode==6,
                "GPD prehost production Poll actually retires exact Scope and retains durable attempt evidence");
            exactRetirementEvidence=lease.nativeRefreshWriterDiagnostic; // preserve actual receipt before successful ClearLease
            if(selected=="wrong-attempt")runtime::state.nativeWriterAttempt+="-other";
            if(selected=="cross-power")g_powerGeneration.fetch_add(1);
            if(selected=="successor-owner")g_inputHostRecoveryIntent.invalidate();
            if(selected=="prior-leaf-failed")lease.refreshFailed=true;
            gameRefreshResult=familyXusbResult=1; // detect any inverse; never silently accept it
            msiNativeForegroundHandleWork();
            if(selected=="terminal-owner"){
                check("GPD prehost expired Disable23 settled owner clears without inverse",!lease.active&&
                    !g_msiNativeForegroundCyclePending&&gameRefreshes.size()==beforeGame&&xusbRefreshes.size()==beforeXusb);
                check("GPD prehost old ticket is still expired and no old Start is made current",
                    g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId==origin.requestId&&
                    g_virtualStartProtection.view(inputHostStartProtectionNow()).phase=="expired"&&
                    ymcc::inputHost::queuedPlayerStart::stale(work)!=nullptr&&!g_inputHostProcess);
                if(lease.active){
                    // SAME failing behavior assertion on old source. Preserve
                    // its second65s inverse interval, never call that a PASS.
                    g_gpdPreHostFixtureTick+=65000;
                    check("GPD prehost old inverse still blocks at130s",g_msiNativeForegroundCyclePending&&
                        gameRefreshes.size()==beforeGame+1&&!runtime::state.recoveryRequestId);
                }else{
                    // Target/pipe/source gates below are actual production
                    // consumers. Cached source input is seeded explicitly.
                    GpdPreHostPrepareReturnedInputs();
                    {std::lock_guard host(g_inputHostMx);inputHostRuntimeRecoveryMaintenanceLocked();}
                    need(runtime::state.queued,"GPD prehost original runtime queues only after actual native owner clears");
                    const auto serial=runtime::state.serial;
                    inputHostPerformRuntimeRecovery(serial); // actual admission; actual Start rejects private manifest
                    const auto recovery=g_virtualStartProtection.view(inputHostStartProtectionNow());
                    check("GPD prehost actual runtime mints one distinct bounded ticket without Host IO",
                        runtime::state.requestId==origin.requestId&&runtime::state.nativeWriterAttempt==attempt&&
                        runtime::state.recoveryRequestId&&runtime::state.recoveryRequestId!=origin.requestId&&
                        recovery.requestId==runtime::state.recoveryRequestId&&recovery.persona=="steamdeck"&&
                        g_inputHostRecoveryEpisodeAttempts.load()==1&&!g_inputHostProcess&&g_inputHostEpoch==0);
                }
            }else{
                check(("GPD prehost rejection retains original return for "+selected).c_str(),lease.active&&
                    g_msiNativeForegroundCyclePending&&!runtime::state.recoveryRequestId);
            }
        }
        need(childCleanup.complete(),"GPD prehost selected case returns real child primary handle and exact Job");
        if(lease.nativeRefreshWriter){
            msiNativeForegroundMaintenance();
            exactRetirementEvidence=lease.nativeRefreshWriterDiagnostic;
        }
        need(!lease.nativeRefreshWriter&&!lease.cycleProcess&&exactRetirementEvidence.is_object()&&
            exactRetirementEvidence.value("settled",false)&&
            exactRetirementEvidence.value("attemptId",std::string{})==attempt,
            "GPD prehost ownership exact late terminal is durably settled before Session reacquisition");
        {
            auto returned=ymcc::nativeRefreshWriter::Session::open(path,"windows-machine-guid:private-gpd-prehost");
            need(returned.ready(),"GPD prehost ownership actual Session lock can be independently reacquired after retirement");
        }
        if(selected=="off"||selected=="live"){
            {std::lock_guard host(g_inputHostMx);inputHostRuntimeRecoveryMaintenanceLocked();}
            inputHostPerformRuntimeRecovery(observed.serial); // deliberately stale original token
            need(!runtime::state.pending&&!runtime::state.recoveryRequestId&&!g_inputHostProcess&&
                !g_inputHostEpoch&&g_inputHostRecoveryEpisodeAttempts.load()==0&&
                gameRefreshes.size()==beforeGame+(selected=="off"?1U:0U),
                "GPD prehost late-cancel retired observation and old serial cannot open Host or refund actions");
        }
        need(childCleanup.releaseObservers()&&!childCleanup.observer&&!childCleanup.job&&!childCleanup.primary,
            "GPD prehost ownership original child thread process observer and exact Job handles close successfully");
        std::cout<<"GPD_PREHOST_TERMINAL_OWNER selection="<<selected<<" checks="<<cases<<" failures="<<failures
            <<" simulatedClock=true actualRuntimeHeader=true actualWriterRetirement=true firstRequestBusCoverage=false"
#ifndef YMCC_GPD_OLD_PRODUCT_CONTROL
            <<" firstRequestEligibilityHelperExecuted=true"
#else
            <<" firstRequestEligibilityHelperExecuted=false oldProductControl=true"
#endif
            <<" hardwareIo=false\n";
        g_gpdPreHostFixtureTick=0;
        return {cases,failures};
    }

    if(!mutationProbesOnly && !priorityProbesOnly){
        const bool previousGameOpen=g_focusIsolationGameOpen.load(std::memory_order_acquire);
        const bool previousPrepared=g_focusIsolationPrepared.load(std::memory_order_acquire);
        g_focusIsolationGameOpen=true;g_focusIsolationPrepared=true;
        for(const bool rog:{false,true}){
            configureFamily(rog);hidden={L"HID\\FOREIGN-NATIVE-OFF"};
            const auto now=inputHostStartProtectionNow();
            const auto ticket=g_virtualStartProtection.admit("disabled",now).requestId;
            (void)g_virtualStartProtection.beginVerification(ticket,"success",now);
            enter();
            check("native OFF game summon yields while original OFF inspection is active",
                ticket&&!g_msiNativeForegroundLease.active&&writes.empty()&&gameRefreshes.empty()&&xusbRefreshes.empty()&&cycles.empty());
            const auto before=jobs.size();
            (void)g_virtualStartProtection.finishVerification(ticket,"success",now+ymcc::VirtualStartProtection::settleMs);
            msiNativeForegroundMaintenance();
            check("native OFF game summon requeues once when the original OFF inspection ends",
                jobs.size()==before+1&&writes.empty()&&gameRefreshes.empty()&&xusbRefreshes.empty()&&cycles.empty());
            msiNativeForegroundHandleWork();
            check("native OFF game summon reaches original exact-source hide without another foreground change",
                g_msiNativeForegroundLease.active&&hidHideContainsPath(hidden,familyHid)&&hidHideContainsPath(hidden,familyXusb)&&
                hidden.size()==3&&!g_realStickTest.virtualTargetEnabled&&inputHostConfiguredPersona()=="disabled"&&!g_inputHostProcess);
            const auto afterJobs=jobs.size(),afterWrites=writes.size(),afterGames=gameRefreshes.size(),afterXusb=xusbRefreshes.size(),afterCycles=cycles.size();
            for(unsigned pass=0;pass<20;++pass)msiNativeForegroundMaintenance();
            check("native OFF resumed game lease adds no repeated job scan or refresh",
                jobs.size()==afterJobs&&writes.size()==afterWrites&&gameRefreshes.size()==afterGames&&xusbRefreshes.size()==afterXusb&&cycles.size()==afterCycles);
            leave();
            check("native OFF resumed game lease returns only its selected paths on hide",
                !g_msiNativeForegroundLease.active&&hidden==std::vector<std::wstring>{L"HID\\FOREIGN-NATIVE-OFF"});
        }
        {
            const auto originalReader=g_msiNativeForegroundTestIo.readerExemption;
            const auto originalDeviceClass=g_machineIdentity.deviceClass;
            const std::vector<std::wstring> foreignHidden{L"HID\\FOREIGN-NATIVE-OFF"};
            for(const std::string scenario:{"repaired","already-registered","write-failed","not-listed",
                    "inverse-on","snapshot-unavailable","ui-closed","suspend","virtual-priority","inverse-changed",
                    "location-changed","readback-unavailable","other-gpd"}){
                configureFamily(false);
                g_machineIdentity.deviceClass=scenario=="other-gpd"?"OtherGpd":"HandheldCompanion.Devices.GPDWin5";
                hidden=foreignHidden;cloak=false;exempt=scenario=="already-registered";
                inverseOff=scenario!="inverse-on";readOk=scenario!="snapshot-unavailable";
                unsigned registrations=0;
                g_msiNativeForegroundTestIo.readerExemption=[&](){
                    ++registrations;
                    if(scenario=="write-failed")return false;
                    exempt=scenario!="not-listed";
                    if(scenario=="ui-closed")ui=false;
                    if(scenario=="suspend")g_sharedPowerSuspendSerial.fetch_add(1);
                    if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_add(1);
                    if(scenario=="inverse-changed")inverseOff=false;
                    if(scenario=="location-changed")rootPresent=false;
                    if(scenario=="readback-unavailable")readOk=false;
                    return true;
                };
                enter();
                msiNativeForegroundHandleWork();
                const bool admitted=scenario=="repaired"||scenario=="already-registered";
                const bool shouldRegister=scenario!="already-registered" && scenario!="inverse-on" &&
                    scenario!="snapshot-unavailable" && scenario!="other-gpd";
                const bool writesMatch=admitted?hidHideContainsPath(hidden,familyHid) &&
                    hidHideContainsPath(hidden,familyXusb) && gameRefreshes==std::vector<std::string>{familyHid} &&
                    xusbRefreshes==std::vector<std::string>{familyXusb}:
                    hidden==foreignHidden && writes.empty() && cloakWrites==0 && gameRefreshes.empty() && xusbRefreshes.empty();
                const std::string label="Win5 native reader registration: "+scenario;
                check(label.c_str(),registrations==(shouldRegister?1U:0U) && writesMatch &&
                    g_msiNativeForegroundLease.active==admitted && !g_inputHostProcess);
                if(scenario=="virtual-priority" && registrations)g_inputHostVirtualIntentWriters.fetch_sub(1);
                if(admitted){
                    leave();
                    check("Win5 reader registration: closing returns only isolation-owned paths",
                        !g_msiNativeForegroundLease.active && hidden==foreignHidden && !cloak && exempt);
                }
            }
            g_msiNativeForegroundTestIo.readerExemption=originalReader;
            g_machineIdentity.deviceClass=originalDeviceClass;
        }
        for(bool rog:{false,true}){
            for(const std::string scenario:{"settles","still-missing","ambiguous","focus-lost","suspend-serial","suspend-after-queue","expired-after-queue","virtual-priority"}){
                configureFamily(rog);
                sourceCount=scenario=="ambiguous"?2:0;
                hidden={L"HID\\FOREIGN-NATIVE-OFF"};
                const auto inherited=hidden;
                enter();
                const auto queuedAtEntry=jobs.size();
                retryTick+=100;
                msiNativeForegroundMaintenance();
                msiNativeForegroundHandleWork();
                const auto label=std::string(rog?"ROG":"GPD")+" ordinary isolation source settling: "+scenario;
                check((label+" waits without changing visibility").c_str(),
                    discoveries==1 && jobs.size()==queuedAtEntry && writes.empty() && hidden==inherited && cycles.empty());
                if(scenario!="still-missing" && scenario!="ambiguous")sourceCount=1;
                if(scenario=="focus-lost")ui=false;
                if(scenario=="suspend-serial")++g_sharedPowerSuspendSerial;
                if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_add(1);
                for(unsigned pass=0;pass<3;++pass){
                    retryTick+=500;
                    msiNativeForegroundMaintenance();
                    if(pass==0 && scenario=="suspend-after-queue"){
                        check((label+" queued before power changed").c_str(),jobs.size()==queuedAtEntry+1);
                        ++g_sharedPowerSuspendSerial;
                    }
                    if(pass==0 && scenario=="expired-after-queue"){
                        check((label+" queued before expiration").c_str(),jobs.size()==queuedAtEntry+1);
                        retryTick+=1500;
                    }
                    msiNativeForegroundHandleWork();
                }
                const bool settled=scenario=="settles";
                check((label+" uses at most one current retry").c_str(),
                    discoveries==((settled || scenario=="still-missing")?2:1) &&
                    g_msiNativeForegroundLease.active==settled &&
                    (settled?hidHideContainsPath(hidden,familyHid) && hidHideContainsPath(hidden,familyXusb):
                        writes.empty() && hidden==inherited && cycles.empty()));
                if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_sub(1);
                if(settled){
                    leave();
                    check((label+" returns only owned paths").c_str(),!g_msiNativeForegroundLease.active && hidden==inherited);
                }
            }
        }
        for(const bool rog:{false,true}){
            for(const std::string scenario:{"empty","incomplete","still-incomplete","invalid-proof","other-root","location-lost",
                    "hid-incomplete","ui-closed","isolation-off","suspend","virtual-priority","expired"}){
                const auto label=std::string(rog?"ROG":"GPD")+" ordinary XUSB proof settling: "+scenario;
                const auto record=[&](const char* name,bool ok){check((label+" "+name).c_str(),ok);};
                configureFamily(rog);
                const std::vector<std::wstring> inherited{L"HID\\FOREIGN-NATIVE-OFF"};
                hidden=inherited;
                const auto initialXusb=xusbInventory;
                if(scenario=="empty")xusbInventory.interfaces.clear();
                else {
                    xusbInventory.complete=false;
                    xusbInventory.reason=scenario=="invalid-proof"?"xusb-same-root-instance-not-admitted":"xusb-parent-chain-unverified";
                }
                enter();
                const auto edge=g_msiNativeForegroundEdge.load();
                record("never writes before complete same-root proof",xusbInventories==1 && reads==0 && writes.empty() && cycles.empty());
                retryTick+=100;
                msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                record("does not scan immediately",discoveries==1 && xusbInventories==1 && hidden==inherited);
                if(scenario!="still-incomplete")xusbInventory=initialXusb;
                if(scenario=="other-root")familyRoot+="-REPLACEMENT";
                if(scenario=="location-lost")rootPresent=false;
                if(scenario=="hid-incomplete")currentInventoryComplete=false;
                if(scenario=="ui-closed")ui=false;
                if(scenario=="isolation-off")g_controllerFrontendIsolationEnabled=false;
                if(scenario=="suspend")++g_sharedPowerSuspendSerial;
                if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_add(1);
                retryTick+=500;
                msiNativeForegroundMaintenance();
                if(scenario=="expired")retryTick+=1500;
                msiNativeForegroundHandleWork();
                for(unsigned pass=0;pass<3;++pass){retryTick+=500;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();}
                const bool settled=scenario=="empty" || scenario=="incomplete";
                const bool probe=settled || scenario=="still-incomplete" || scenario=="other-root" ||
                    scenario=="location-lost" || scenario=="hid-incomplete";
                record("uses at most one recheck without changing foreground ownership",discoveries==(probe?2:1) &&
                    g_msiNativeForegroundLease.active==settled && g_msiNativeForegroundEdge==edge);
                record("writes only for the current proven original device",settled?
                    hidHideContainsPath(hidden,familyHid) && hidHideContainsPath(hidden,familyXusb):
                    hidden==inherited && writes.empty() && cycles.empty() && xusbRefreshes.empty() && gameRefreshes.empty());
                if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_sub(1);
                if(scenario=="isolation-off")g_controllerFrontendIsolationEnabled=true;
                if(settled){
                    leave();
                    record("returns only owned paths",!g_msiNativeForegroundLease.active && hidden==inherited);
                }
            }
        }
        for(bool rog:{false,true}){
            configureFamily(rog);
            const auto originalDeviceClass=g_machineIdentity.deviceClass;
            const auto previousMask=g_externalPrioritySourceMask.exchange(2);
            const bool previousPolicy=g_externalPriorityPolicyEnabled.exchange(false);
            g_machineIdentity.deviceClass=rog?"HandheldCompanion.Devices.XboxROGAllyX":"HandheldCompanion.Devices.GPDWin5";
            hidden={L"HID\\FOREIGN-NATIVE-OFF"};
            enter();
            check(rog?"ROG external priority OFF preserves ordinary native isolation with a leftover external slot":
                "Win5 external priority OFF preserves ordinary native isolation with a leftover external slot",
                msiNativeForegroundExternalPriorityReturnPending() && hidHideContainsPath(hidden,familyHid));
            g_externalPriorityPolicyEnabled=true;
            msiNativeForegroundUiEvent(true);
            msiNativeForegroundHandleWork();
            check(rog?"ROG verified external priority returns original native hide before takeover":
                "Win5 verified external priority returns original native hide before takeover",
                !msiNativeForegroundExternalPriorityReturnPending() && hidden==std::vector<std::wstring>{L"HID\\FOREIGN-NATIVE-OFF"});
            const auto beforeWrites=writes.size();
            msiNativeForegroundUiEvent(true);
            msiNativeForegroundHandleWork();
            check(rog?"ROG summon cannot hide another root while external priority holds selection":
                "Win5 summon cannot hide another root while external priority holds selection",
                !g_msiNativeForegroundLease.active && writes.size()==beforeWrites);
            g_externalPriorityPolicyEnabled=false;
            msiNativeForegroundUiEvent(true);
            msiNativeForegroundHandleWork();
            check(rog?"ROG disabling external priority restores ordinary native isolation":
                "Win5 disabling external priority restores ordinary native isolation",
                g_msiNativeForegroundLease.active && hidHideContainsPath(hidden,familyHid));
            leave();
            g_externalPrioritySourceMask=previousMask;
            g_externalPriorityPolicyEnabled=previousPolicy;
            g_machineIdentity.deviceClass=originalDeviceClass;
        }
        for(unsigned boundary=0;boundary<7;++boundary){
            configureFamily(false);const auto now=inputHostStartProtectionNow();
            const auto ticket=g_virtualStartProtection.admit("disabled",now).requestId;
            (void)g_virtualStartProtection.beginVerification(ticket,"success",now);enter();
            if(boundary==0){ui=false;msiNativeForegroundUiEvent();}
            if(boundary==1)g_powerGeneration.fetch_add(1);
            if(boundary==2)g_inputHostExitFence=true;
            if(boundary==3){g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="steamdeck";}
            if(boundary==4){g_controllerFrontendIsolationEnabled=false;}
            if(boundary==5){g_msiNativeForegroundEdge.fetch_add(1);}
            const auto before=jobs.size();
            (void)g_virtualStartProtection.finishVerification(ticket,"success",now+ymcc::VirtualStartProtection::settleMs);
            if(boundary==6)(void)g_virtualStartProtection.admit("disabled",now+ymcc::VirtualStartProtection::settleMs);
            msiNativeForegroundMaintenance();
            check("native OFF yielded work cannot outlive UI power exit persona setting edge or original request",
                jobs.size()==before&&writes.empty()&&cycles.empty()&&gameRefreshes.empty()&&xusbRefreshes.empty()&&!g_msiNativeForegroundLease.active);
            g_controllerFrontendIsolationEnabled=true;
        }
        for(const bool serialAdvanced:{false,true}){
            configureFamily(false);g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            const auto now=inputHostStartProtectionNow();
            const auto request=g_virtualStartProtection.admit("disabled",now);
            (void)g_virtualStartProtection.beginVerification(request.requestId,"success",now);
            const auto generation=currentPowerGeneration();
            enter();
            const auto edge=g_msiNativeForegroundEdge.load();
            const auto parkedJobs=jobs.size();
            check("Win5 native OFF waits for the original virtual OFF inspection",
                request.accepted && g_msiNativeForegroundVirtualYieldPending && !g_msiNativeForegroundLease.active && writes.empty());
            if(!serialAdvanced){
                const auto pending=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPEND,retryTick);
                msiNativeForegroundMaintenance();
                check("Win5 unclassified query parks the original OFF yield without queuing work",
                    pending && g_sleepPowerDispatch.pendingSuspend() && g_msiNativeForegroundVirtualYieldPending &&
                    jobs.size()==parkedJobs && writes.empty() && gameRefreshes.empty() && xusbRefreshes.empty());
                g_sleepPowerDispatch.complete(pending);
                const auto cancelled=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPENDFAILED,retryTick+1);
                g_sleepPowerDispatch.complete(cancelled);
            }
            (void)g_virtualStartProtection.finishVerification(request.requestId,"success",now+ymcc::VirtualStartProtection::settleMs);
            if(serialAdvanced)++g_sharedPowerSuspendSerial;
            msiNativeForegroundMaintenance();msiNativeForegroundMaintenance();
            check(serialAdvanced?"Win5 old virtual yield must not queue before the new same-generation Ready projection":
                "Win5 current virtual yield queues once when its original OFF inspection settles",
                currentPowerGeneration()==generation && g_msiNativeForegroundEdge==edge && !g_msiNativeForegroundVirtualYieldPending &&
                jobs.size()==parkedJobs+(serialAdvanced?0:1) && writes.empty() && gameRefreshes.empty() && xusbRefreshes.empty());
            if(serialAdvanced){
                ymcc::sleeppower::SharedPowerV1 ready;
                const bool known=captureSharedPowerLifecycle(ready);
                msiNativeForegroundSharedPowerReady(ready);msiNativeForegroundSharedPowerReady(ready);
                check("Win5 current Ready independently queues native isolation once after the old yield retires",
                    known && g_msiNativeForegroundEdge==edge+1 && jobs.size()==parkedJobs+1 && writes.empty());
            }
            msiNativeForegroundHandleWork();
            check("Win5 current native OFF acquires only the current physical controller after virtual return",
                g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.suspendSerial==g_sharedPowerSuspendSerial &&
                !g_inputHostProcess && hidHideContainsPath(hidden,familyHid) && hidHideContainsPath(hidden,familyXusb));
            leave();
        }
        configureFamily(false);const auto now=inputHostStartProtectionNow();
        const auto ticket=g_virtualStartProtection.admit("disabled",now).requestId;
        (void)g_virtualStartProtection.beginVerification(ticket,"success",now);enter();
        const auto waitingJobs=jobs.size();
        for(unsigned pass=0;pass<20;++pass)msiNativeForegroundMaintenance();
        check("native OFF pending inspection never queues or hides ahead of virtual completion",
            jobs.size()==waitingJobs&&writes.empty()&&gameRefreshes.empty()&&xusbRefreshes.empty()&&cycles.empty());
        (void)g_virtualStartProtection.finishVerification(ticket,"success",now+ymcc::VirtualStartProtection::settleMs);
        g_inputHostReleaseQuarantined=true;msiNativeForegroundMaintenance();
        check("native OFF completed inspection retains the existing unresolved return fence",
            jobs.size()==waitingJobs&&writes.empty()&&!g_msiNativeForegroundLease.active);
        g_inputHostReleaseQuarantined=false;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        check("native OFF original current summon continues once quarantine owner proves return",
            g_msiNativeForegroundLease.active&&hidHideContainsPath(hidden,familyHid)&&hidHideContainsPath(hidden,familyXusb));
        leave();
        configureFamily(false);
        {
            const InputHostVirtualIntentMutation mutation;enter();
            check("native OFF game summon waits for an unfinished settings publication without creating a Host",
                !g_msiNativeForegroundLease.active&&writes.empty()&&!g_inputHostProcess&&gameRefreshes.empty()&&xusbRefreshes.empty());
        }
        msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        check("native OFF game summon resumes after settings publication without a fake player ticket",
            g_msiNativeForegroundLease.active&&hidHideContainsPath(hidden,familyHid)&&hidHideContainsPath(hidden,familyXusb)&&
            !g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId&&!g_inputHostProcess);
        leave();
        for(const bool userDismissed:{false,true}){
            configureFamily(false);g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            const std::vector<std::wstring> foreignHidden{L"HID\\FOREIGN-NATIVE-OFF"};
            hidden=foreignHidden;enter();
            const auto permit=g_controllerIsolationHidPermit.load();
            const auto owned=g_msiNativeForegroundLease.owned;
            const auto beforeHidden=hidden;
            const auto beforeWrites=writes.size(),beforeGames=gameRefreshes.size(),beforeXusb=xusbRefreshes.size();
            const auto edge=g_msiNativeForegroundEdge.load();
            const auto committed=g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.cycleAccepted &&
                !g_msiNativeForegroundLease.refreshSeriesActive && !g_msiNativeForegroundCyclePending;
            ymcc::sleeppower::SharedPowerV1 oldReady;
            const bool oldReadyKnown=captureSharedPowerLifecycle(oldReady);
            const auto pending=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPEND,retryTick);
            msiNativeForegroundSharedPowerReady(oldReady);
            msiNativeForegroundHandleWork();
            check("Win5 unclassified suspend does not dismantle unchanged committed native isolation",
                committed && oldReadyKnown && pending && !hardwareWriteAllowed() && permit && owned.size()==2 &&
                g_msiNativeForegroundLease.active && !g_msiNativeForegroundLease.restorePending && hidden==beforeHidden &&
                g_controllerIsolationHidPermit.load()==permit && g_msiNativeForegroundEdge==edge &&
                writes.size()==beforeWrites && gameRefreshes.size()==beforeGames && xusbRefreshes.size()==beforeXusb);
            if(userDismissed){
                leave();
                check("Win5 explicit dismiss still returns own config during an unclassified suspend",
                    !ui && g_msiNativeForegroundLease.configurationReturned && !g_controllerIsolationHidPermit.load() &&
                    hidden==foreignHidden && writes.size()==beforeWrites+owned.size() &&
                    gameRefreshes.size()==beforeGames && xusbRefreshes.size()==beforeXusb);
            }
            g_sleepPowerDispatch.complete(pending);
            const auto cancelled=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPENDFAILED,retryTick+1);
            g_sleepPowerDispatch.complete(cancelled);
            ymcc::sleeppower::SharedPowerV1 ready;
            const bool readyKnown=captureSharedPowerLifecycle(ready);
            msiNativeForegroundSharedPowerReady(ready);msiNativeForegroundHandleWork();
            if(!userDismissed){
                check("Win5 cancelled query leaves the same completed native isolation and issues no refresh",
                    cancelled && readyKnown && ready.generation==oldReady.generation && ready.suspendSerial==oldReady.suspendSerial &&
                    g_msiNativeForegroundLease.active && !g_msiNativeForegroundLease.restorePending &&
                    g_controllerIsolationHidPermit.load()==permit && hidden==beforeHidden && g_msiNativeForegroundEdge==edge &&
                    writes.size()==beforeWrites && gameRefreshes.size()==beforeGames && xusbRefreshes.size()==beforeXusb);
                ++g_sharedPowerSuspendSerial;
                msiNativeForegroundPowerEvent(PBT_APMSUSPEND);msiNativeForegroundHandleWork();
                check("Win5 admitted suspend still retires the former isolation and returns only its entries",
                    hidden==foreignHidden && writes.size()==beforeWrites+owned.size() &&
                    !g_msiNativeForegroundLease.active && !g_controllerIsolationHidPermit.load() &&
                    gameRefreshes.size()==beforeGames && xusbRefreshes.size()==beforeXusb);
            }else{
                check("Win5 cancelled query does not rehide after explicit dismiss",
                    cancelled && readyKnown && hidden==foreignHidden && !g_msiNativeForegroundLease.active && !g_controllerIsolationHidPermit.load());
            }
        }
        configureFamily(false);g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";enter();
        const auto deferredSourceEdge=g_msiNativeForegroundEdge.load();
        const auto deferredSourceReceipt=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPEND,retryTick);
        familyLatePresent=true;auto deferredSource=familySource();deferredSource.deviceInstanceId=familyLateHid;
        msiNativeForegroundObserveSource(deferredSource,62);msiNativeForegroundHandleWork();
        const auto jobsWhilePending=jobs.size();
        check("Win5 ingress holds same-root IG_03 work without another hide or refresh",
            deferredSourceReceipt && g_msiNativeForegroundLease.active && g_msiNativeForegroundWorkPowerDeferred &&
            g_msiNativeForegroundLease.pendingGameSources.size()==1 && gameRefreshes.size()==1 && xusbRefreshes.size()==1 &&
            !hidHideContainsPath(hidden,familyLateHid));
        g_sleepPowerDispatch.complete(deferredSourceReceipt);
        ymcc::sleeppower::SharedPowerV1 sourceReady;
        const bool sourceReadyKnown=captureSharedPowerLifecycle(sourceReady);
        msiNativeForegroundSharedPowerReady(sourceReady);msiNativeForegroundSharedPowerReady(sourceReady);
        msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();msiNativeForegroundHandleWork();
        check("Win5 same Ready reschedules deferred IG_03 once on the existing IG_02 lease",
            sourceReadyKnown && jobs.size()==jobsWhilePending+1 && g_msiNativeForegroundEdge==deferredSourceEdge &&
            g_msiNativeForegroundLease.active && !g_msiNativeForegroundWorkPowerDeferred &&
            g_msiNativeForegroundLease.pendingGameSources.empty() &&
            hidHideContainsPath(hidden,familyLateHid) && gameRefreshes.size()==2 && xusbRefreshes.size()==1);
        leave();
        for(const bool heldBeforeSuspend:{false,true}){
            configureFamily(false);
            const std::vector<std::wstring> foreignHidden{L"HID\\FOREIGN-NATIVE-OFF"};
            hidden=foreignHidden;familyXusbResult=1;enter();
            const auto donor=g_msiNativeForegroundLease.owned;
            g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="elite";
            const auto request=g_virtualStartProtection.admit("elite",inputHostStartProtectionNow());
            const bool parkedBeforeSuspend=heldBeforeSuspend && !msiNativeForegroundBeforeVirtualWork("persona-transition");
            check("Win5 sleep handoff fixture reaches live helper with exact donor and original request",
                request.accepted && donor.size()==2 && g_msiNativeForegroundCyclePending &&
                parkedBeforeSuspend==heldBeforeSuspend &&
                msiNativeForegroundVirtualHandoffRequired(request.requestId)==heldBeforeSuspend);
            const auto writesBefore=writes.size(),gamesBefore=gameRefreshes.size(),xusbBefore=xusbRefreshes.size();
            const auto pending=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPEND,retryTick);
            const bool admittedWhilePending=msiNativeForegroundBeforeVirtualWork("persona-transition");
            check("Win5 pending public suspend returns only native donor without handing off or replacing live helper",
                pending && g_powerLifecycle==PowerLifecycle::Ready && !g_msiNativeForegroundPowerHold &&
                !admittedWhilePending && hidden==foreignHidden && g_msiNativeForegroundLease.configurationReturned &&
                g_msiNativeForegroundCyclePending && virtualJobs.empty() && writes.size()==writesBefore+donor.size() &&
                std::all_of(writes.begin()+writesBefore,writes.end(),[&](const auto& write){
                    return !write.second&&hidHideContainsPath(donor,W2U(write.first));}) &&
                gameRefreshes.size()==gamesBefore && xusbRefreshes.size()==xusbBefore && cycles.empty());
            pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            check("Win5 late helper exit during suspend neither launches another helper nor replays Start",
                !g_msiNativeForegroundCyclePending && g_msiNativeForegroundWorkPowerDeferred && virtualJobs.empty() &&
                gameRefreshes.size()==gamesBefore && xusbRefreshes.size()==xusbBefore && hidden==foreignHidden);
            g_sleepPowerDispatch.complete(pending);++g_powerGeneration;
            msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();msiNativeForegroundHandleWork();
            check("Win5 new generation retires old donor and releases only the original virtual work",
                !g_msiNativeForegroundLease.active && !g_msiNativeForegroundCyclePending &&
                !msiNativeForegroundVirtualHandoffTicket() && !g_inputHostProcess && !g_hidHideVisibilityJournal.active &&
                hidden==foreignHidden && writes.size()==writesBefore+donor.size() &&
                gameRefreshes.size()==gamesBefore && xusbRefreshes.size()==xusbBefore && cycles.empty() &&
                virtualJobs==std::vector<std::string>{"persona-transition"});
        }
        for(const bool helperBeforeReady:{false,true}){
            configureFamily(false);
            const std::vector<std::wstring> foreignHidden{L"HID\\FOREIGN-NATIVE-OFF"};
            hidden=foreignHidden;familyXusbResult=1;enter();
            const auto donor=g_msiNativeForegroundLease.owned;
            ymcc::sleeppower::SharedPowerV1 oldReady,newReady;
            const bool oldReadyKnown=captureSharedPowerLifecycle(oldReady);
            g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="steamdeck";
            const auto oldRequest=g_virtualStartProtection.admit("steamdeck",inputHostStartProtectionNow());
            const auto oldWire=ymcc::inputHost::queuedPlayerStart::bind("persona-transition");
            const bool oldParked=!msiNativeForegroundBeforeVirtualWork(oldWire);
            const auto pending=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPEND,retryTick);
            const bool stillParked=!msiNativeForegroundBeforeVirtualWork(oldWire);
            const auto writesBefore=writes.size(),gamesBefore=gameRefreshes.size(),xusbBefore=xusbRefreshes.size();
            auto keptReturnedConfiguration=[&]{return hidden==foreignHidden && writes.size()==writesBefore &&
                gameRefreshes.size()==gamesBefore && xusbRefreshes.size()==xusbBefore && cycles.empty();};
            auto retireHelper=[&]{pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();};
            check("Win5 ordered handoff starts with returned config and original live helper",
                oldReadyKnown && oldRequest.accepted && oldWire.starts_with(ymcc::inputHost::queuedPlayerStart::prefix) &&
                oldParked && pending && stillParked && donor.size()==2 && hidden==foreignHidden && virtualJobs.empty() &&
                g_msiNativeForegroundLease.configurationReturned && g_msiNativeForegroundCyclePending);
            g_inputReady=false;
            if(helperBeforeReady)retireHelper();
            check("Win5 pending suspend never refreshes returned config before Ready",
                keptReturnedConfiguration() && virtualJobs.empty() && g_msiNativeForegroundLease.active &&
                g_msiNativeForegroundCyclePending!=helperBeforeReady);
            const auto nextTick=inputHostStartProtectionNow()+ymcc::VirtualStartProtection::maxMs;
            (void)g_virtualStartProtection.view(nextTick);
            g_realStickTest.virtualTargetPersona="elite";
            const auto nextRequest=g_virtualStartProtection.admit("elite",nextTick);
            g_sleepPowerDispatch.complete(pending);++g_sharedPowerSuspendSerial;
            const auto nextWire=ymcc::inputHost::queuedPlayerStart::bind("persona-transition");
            const auto readyEdge=g_msiNativeForegroundEdge.load();
            msiNativeForegroundSharedPowerReady(oldReady);
            check("Win5 retired Ready cannot bump the edge while reader and new owner are pending",
                g_msiNativeForegroundEdge==readyEdge && keptReturnedConfiguration() && virtualJobs.empty());
            const bool newReadyKnown=captureSharedPowerLifecycle(newReady);
            msiNativeForegroundSharedPowerReady(newReady);msiNativeForegroundSharedPowerReady(newReady);
            msiNativeForegroundHandleWork();
            check("Win5 current Ready is applied once and cannot hand off the old donor",
                newReadyKnown && newReady.generation==oldReady.generation && newReady.suspendSerial!=oldReady.suspendSerial &&
                g_msiNativeForegroundEdge==readyEdge+1 && !msiNativeForegroundVirtualHandoffRequired(nextRequest.requestId) &&
                keptReturnedConfiguration() && !g_inputHostProcess && !g_hidHideVisibilityJournal.active &&
                (helperBeforeReady || (g_msiNativeForegroundCyclePending && virtualJobs.empty())));
            if(!helperBeforeReady)retireHelper();
            g_inputReady=true;
            msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();msiNativeForegroundSharedPowerReady(newReady);
            ymcc::inputHost::queuedPlayerStart::Work oldWork,nextWork;
            check("Win5 late helper retirement releases only the original wire and rejects its use by newer Start",
                !g_msiNativeForegroundLease.active && !g_msiNativeForegroundCyclePending && !msiNativeForegroundVirtualHandoffTicket() &&
                keptReturnedConfiguration() && virtualJobs==std::vector<std::string>{oldWire} &&
                ymcc::inputHost::queuedPlayerStart::decode(oldWire,oldWork) && oldWork.bound &&
                ymcc::inputHost::queuedPlayerStart::stale(oldWork)!=nullptr && nextRequest.accepted && nextRequest.requestId!=oldRequest.requestId &&
                ymcc::inputHost::queuedPlayerStart::decode(nextWire,nextWork) && nextWork.bound && nextWork.request==nextRequest.requestId &&
                !ymcc::inputHost::queuedPlayerStart::stale(nextWork) && !g_inputHostProcess && !g_hidHideVisibilityJournal.active);
        }
        configureFamily(false);g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";enter();
        const auto readerPermit=g_controllerIsolationHidPermit.load();
        ymcc::isolationhid::Scene readerScene;
        readerScene.xboxFse=readerScene.originalIsolation=readerScene.physicalSource=readerScene.virtualOff=readerScene.powerReady=true;
        readerScene.power=currentPowerGeneration();readerScene.edge=g_msiNativeForegroundEdge.load();
        check("Win5 reader admits the original current suspend serial",
            readerPermit && ymcc::isolationhid::admitted(*readerPermit,readerScene));
        readerScene.suspendSerial=++g_sharedPowerSuspendSerial;
        check("Win5 coalesced Ready cannot reuse an Xbox reader permit from the old period",
            readerPermit && !ymcc::isolationhid::admitted(*readerPermit,readerScene));
        g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="elite";
        const auto afterPowerRequest=g_virtualStartProtection.admit("elite",inputHostStartProtectionNow());
        const auto beforePowerGameRefreshes=gameRefreshes.size(),beforePowerXusbRefreshes=xusbRefreshes.size();
        check("Win5 new virtual request cannot inherit a donor from the retired suspend serial",
            afterPowerRequest.accepted && !msiNativeForegroundGpdVirtualIntentCurrentLocked() &&
            msiNativeForegroundBeforeVirtualWork("persona-transition") && !g_msiNativeForegroundLease.active && hidden.empty() &&
            !g_controllerIsolationHidPermit.load() && gameRefreshes.size()==beforePowerGameRefreshes && xusbRefreshes.size()==beforePowerXusbRefreshes);
        for(const bool rog:{true,false})for(unsigned returnScene=0;returnScene<4;++returnScene){
            configureFamily(rog);
            const std::wstring foreignReturnPath=L"HID\\FOREIGN-RETURN-RETRY";
            hidden={foreignReturnPath};enter();
            const auto paths=g_msiNativeForegroundLease.owned;
            readOk=false;leave();
            const auto failedReads=reads;
            const auto failedWrites=writes.size();
            const auto beforeReturnCycles=cycles;
            check("native OFF return query failure preserves exactly the original lease without unhide",
                !paths.empty() && hidden.size()==paths.size()+1 && failedWrites==paths.size() &&
                g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.restorePending &&
                !g_msiNativeForegroundLease.configurationReturned);
            if(returnScene==1){
                for(const ULONGLONG tick:{2000ULL,4000ULL,8000ULL,16000ULL,17000ULL,29000ULL}){
                    retryTick=tick;msiNativeForegroundMaintenance();
                }
                check("native OFF persistent return read failure attempts at most four retries without writes or cycles",
                    reads==failedReads+4 && writes.size()==failedWrites && cycles==beforeReturnCycles &&
                    g_msiNativeForegroundLease.active && !g_msiNativeForegroundLease.configurationReturned);
                readOk=true;msiNativeForegroundHandleWork();
            }else if(returnScene==3){
                g_inputReady=false;g_powerLifecycle=PowerLifecycle::Suspending;++g_sharedPowerSuspendSerial;
                retryTick=31001;msiNativeForegroundMaintenance();
                check("native OFF retry performs no reads or writes during an admitted long suspend",
                    reads==failedReads && writes.size()==failedWrites && cycles==beforeReturnCycles);
                g_powerLifecycle=PowerLifecycle::Ready;g_inputReady=true;
                msiNativeForegroundMaintenance();
                check("native OFF old-period retry does not consume the new Ready period",
                    reads==failedReads && writes.size()==failedWrites && cycles==beforeReturnCycles);
                ymcc::sleeppower::SharedPowerV1 ready;
                const bool readyKnown=captureSharedPowerLifecycle(ready);
                const bool readyAccepted=readyKnown && msiNativeForegroundSharedPowerReady(ready);
                const MsiNativeForegroundReadyWork work{ready,g_msiNativeForegroundEdge.load()};
                if(readyAccepted)msiNativeForegroundHandleWork(&work);
                check("native OFF matching Ready attempts exact configuration return when first wake read still fails",
                    readyAccepted && reads==failedReads+1 && writes.size()==failedWrites && g_msiNativeForegroundLease.active);
                readOk=true;retryTick=32001;msiNativeForegroundMaintenance();
                check("native OFF transient return failure after Ready clears ownership without replaying a pre-sleep device refresh",
                    hidden==std::vector<std::wstring>{foreignReturnPath} && !g_msiNativeForegroundLease.active &&
                    writes.size()==failedWrites+paths.size() && cycles==beforeReturnCycles);
            }else{
                readOk=true;
                retryTick=1999;msiNativeForegroundMaintenance();
                check("native OFF return retry is not dispatched before its due tick",reads==failedReads && writes.size()==failedWrites);
                if(returnScene==2){
                    const auto waiting=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPEND,retryTick);
                    retryTick=2000;msiNativeForegroundMaintenance();
                    check("native OFF return retry yields to pending suspend without touching the driver",
                        waiting && reads==failedReads && writes.size()==failedWrites && cycles==beforeReturnCycles);
                    g_sleepPowerDispatch.complete(waiting);
                    const auto cancelled=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPENDFAILED,retryTick+1);
                    g_sleepPowerDispatch.complete(cancelled);
                }
                retryTick=2000;msiNativeForegroundMaintenance();
                check("native OFF transient return read failure clears the original lease without another input or focus event",
                    hidden==std::vector<std::wstring>{foreignReturnPath} && !g_msiNativeForegroundLease.active &&
                    writes.size()==failedWrites+paths.size() &&
                    std::all_of(writes.begin()+failedWrites,writes.end(),[&](const auto& write){
                        return !write.second && hidHideContainsPath(paths,W2U(write.first));}));
                const auto recoveredReads=reads;
                retryTick=30000;msiNativeForegroundMaintenance();
                check("native OFF successful return leaves no autonomous readback or refresh",reads==recoveredReads);
            }
        }
        for(const bool rog:{true,false})for(const bool retireBeforeRecovery:{false,true}){
            configureFamily(rog);enter();familyLatePresent=true;
            if(rog){familySameRootSources=true;sourceCount=2;}
            auto late=familySource();late.deviceInstanceId=familyLateHid;
            bool reserveAllowed=false;
            unsigned reservations=0;
            g_msiNativeForegroundTestIo.durableHide=[&](const auto&,const auto&,const auto&){++reservations;return reserveAllowed;};
            const auto originalWrites=writes.size(),originalRefreshes=cycles.size()+gameRefreshes.size()+xusbRefreshes.size();
            msiNativeForegroundObserveSource(late,801);msiNativeForegroundHandleWork();
            check("native OFF rejected late reservation does not claim or cover that interface",
                reservations==1 && g_msiNativeForegroundLease.active && writes.size()==originalWrites &&
                !hidHideContainsPath(hidden,familyLateHid) &&
                !hidHideContainsPath(g_msiNativeForegroundLease.diagnosticSelectedPaths,familyLateHid));
            reserveAllowed=true;
            msiNativeForegroundObserveSource(late,801);msiNativeForegroundHandleWork();
            check("native OFF a failed late reservation cannot repeat on the same source generation",
                reservations==1 && writes.size()==originalWrites);
            msiNativeForegroundObserveSource(late,802);
            if(retireBeforeRecovery){
                leave();
                check("native OFF retired late reservation never hides or refreshes the candidate on return",
                    reservations==1 && hidden.empty() && !g_msiNativeForegroundLease.active &&
                    std::none_of(writes.begin(),writes.end(),[&](const auto& write){return write.first==U2W(familyLateHid);}));
            }else{
                msiNativeForegroundHandleWork();
                check("native OFF new topology retries the failed reservation and admits the exact late interface once",
                    reservations==2 && hidHideContainsPath(hidden,familyLateHid) && writes.size()==originalWrites+1 &&
                    hidHideContainsPath(g_msiNativeForegroundLease.diagnosticSelectedPaths,familyLateHid) &&
                    cycles.size()+gameRefreshes.size()+xusbRefreshes.size()==originalRefreshes+1);
                msiNativeForegroundObserveSource(late,803);msiNativeForegroundHandleWork();
                check("native OFF verified late reservation does not repeat writes or refresh on another notification",
                    reservations==2 && writes.size()==originalWrites+1 &&
                    cycles.size()+gameRefreshes.size()+xusbRefreshes.size()==originalRefreshes+1);
                leave();
            }
            g_msiNativeForegroundTestIo.durableHide={};
        }
        for(const bool rog:{true,false})for(const bool rawObservation:{false,true})for(unsigned arrivalScene=0;arrivalScene<3;++arrivalScene){
            configureFamily(rog);
            unsigned arrivals=0;
            bool initialReservation=true;
            g_msiNativeForegroundTestIo.arrivalSource=[&](HANDLE,HidHidePhysicalIdentity& value,uint64_t& generation){
                ++arrivals;value=familySource();value.deviceInstanceId=familyLateHid;generation=811;return true;
            };
            g_msiNativeForegroundTestIo.durableHide=[&](const auto&,const auto&,const auto&){
                if(!std::exchange(initialReservation,false))return true;
                familyLatePresent=true;
                if(rog){familySameRootSources=true;sourceCount=2;}
                std::thread reader([&](){
                    if(rawObservation){
                        ++arrivals;
                        auto value=familySource();value.deviceInstanceId=familyLateHid;
                        msiNativeForegroundObserveSource(value,811,true);
                        msiNativeForegroundObserveSource(value,811,true);
                    }else msiNativeForegroundSourceArrival(reinterpret_cast<HANDLE>(static_cast<uintptr_t>(14)));
                });
                reader.join();
                if(arrivalScene==2){ui=false;msiNativeForegroundUiEvent();}
                return arrivalScene!=1;
            };
            enter();
            check(rawObservation?"native OFF observes a same-root packet during reservation without hiding it inline":
                "native OFF resolves a same-root arrival during the initial reservation without hiding it inline",
                arrivals==1 && !hidHideContainsPath(hidden,familyLateHid));
            msiNativeForegroundHandleWork();
            if(arrivalScene==0){
                check(rawObservation?"native OFF admits a contended packet with no device notification or later input":
                    "native OFF admits a pre-activation arrival without a second notification or packet",
                    g_msiNativeForegroundLease.active && hidHideContainsPath(hidden,familyLateHid) &&
                    std::count(writes.begin(),writes.end(),std::pair{U2W(familyLateHid),true})==1);
                leave();
                check(rawObservation?"native OFF returns the packet-discovered interface with the rest of the lease":
                    "native OFF restores the pre-activation arrival with the rest of the lease",
                    hidden.empty() && !g_msiNativeForegroundLease.active && !g_msiNativeForegroundWatchGameSources &&
                    std::count(writes.begin(),writes.end(),std::pair{U2W(familyLateHid),false})==1);
            }else{
                check(rawObservation?"native OFF discards the contended packet after reservation rejection or focus loss":
                    "native OFF never consumes a pre-activation arrival after rejection or focus loss",
                    hidden.empty() && writes.empty() && !g_msiNativeForegroundLease.active &&
                    !g_msiNativeForegroundWatchGameSources && g_msiNativeForegroundGameArrivals.empty());
            }
            g_msiNativeForegroundTestIo.durableHide={};
        }
        for(const unsigned product:{0x1abeU,0x1b4cU,0x028eU})for(const std::string scenario:{"replacement","replacement-notice","foreign-notice","retired","ambiguous","other-root","other-root-notice","still-stale","expired","expired-notice","virtual-priority"}){
            const bool rogXbox=product==0x1b4c;
            configureFamily(product!=0x028e);
            if(rogXbox){
                g_machineIdentity.product="RC73XA";familyProduct=product;
                familyRoot="USB\\VID_0B05&PID_1B4C\\6&A61A827&0&4";
                familyHid="HID\\VID_0B05&PID_1B4C&MI_05&IG_00\\8&2BE06C40&0&0000";
                familyLateHid="HID\\VID_0B05&PID_1B4C&MI_05&IG_03\\RETURNED";
                familyXusb=familyHid;
                xusbInventory.interfaces.front().instanceId=familyXusb;
                xusbInventory.interfaces.front().ancestorRoot=familyRoot;
            }
            const std::vector<std::wstring> inherited{L"HID\\FOREIGN-NATIVE-OFF"};
            hidden=inherited;
            const bool notifyAgain=scenario.ends_with("-notice") && scenario!="foreign-notice";
            const bool otherRoot=scenario=="other-root" || scenario=="other-root-notice";
            const bool expired=scenario=="expired" || scenario=="expired-notice";
            const auto oldHid=familyHid;
            const auto oldCandidates=g_msiNativeForegroundTestIo.candidates;
            const auto oldInventory=g_msiNativeForegroundTestIo.inventory;
            unsigned arrivals=0;
            g_msiNativeForegroundTestIo.arrivalSource=[&](HANDLE,HidHidePhysicalIdentity& value,uint64_t& generation){
                value=familySource();value.deviceInstanceId=familyLateHid;generation=830+(++arrivals);
                if(scenario=="foreign-notice" || (otherRoot && arrivals>1))value.baseContainerDeviceInstanceId+="-OTHER";
                return true;
            };
            g_msiNativeForegroundTestIo.candidates=[&](){
                auto current=oldCandidates();
                if(arrivals && scenario!="still-stale"){
                    current.front().deviceInstanceId=familyLateHid;
                    if(rogXbox){
                        familyXusb=familyLateHid;
                        xusbInventory.interfaces.front().instanceId=familyXusb;
                    }
                }
                if(arrivals && otherRoot)current.front().baseContainerDeviceInstanceId+="-OTHER";
                return current;
            };
            g_msiNativeForegroundTestIo.inventory=[&](const HidHidePhysicalIdentity& candidate){
                if(!arrivals || scenario=="still-stale"){
                    mainPresent=false;familyLatePresent=scenario!="foreign-notice";
                    std::thread reader([&](){msiNativeForegroundSourceArrival(reinterpret_cast<HANDLE>(static_cast<uintptr_t>(15)));});
                    reader.join();
                }
                return oldInventory(candidate);
            };
            enter();
            check("native OFF source replaced during admission cannot hide the stale interface inline",
                arrivals==1 && discoveries==1 && writes.empty() && hidden==inherited);
            if(scenario=="ambiguous")sourceCount=2;
            if(scenario=="retired"){ui=false;msiNativeForegroundUiEvent();}
            if(expired)retryTick+=2000;
            if(notifyAgain){
                const auto admissionEdge=g_msiNativeForegroundEdge.load();
                msiNativeForegroundSourceArrival(reinterpret_cast<HANDLE>(static_cast<uintptr_t>(15)));
                check("native OFF later notice cannot reopen a bound replacement admission",
                    arrivals==2 && g_msiNativeForegroundEdge.load()==admissionEdge);
            }
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_add(1);
            for(unsigned pass=0;pass<3;++pass)msiNativeForegroundHandleWork();
            if(scenario=="replacement" || scenario=="replacement-notice"){
                const std::size_t ownedCount=rogXbox?1:2;
                check("native OFF same-root replacement rechecks once and hides only current interfaces",
                    discoveries==2 && g_msiNativeForegroundLease.active && !hidHideContainsPath(hidden,oldHid) &&
                    hidHideContainsPath(hidden,familyLateHid) && hidHideContainsPath(hidden,familyXusb) && writes.size()==ownedCount);
                leave();
                check("native OFF replacement returns only its own current interfaces on dismiss",
                    hidden==inherited && !g_msiNativeForegroundLease.active && writes.size()==2*ownedCount);
                if(rogXbox)check("native OFF ROG Xbox shared HID/XUSB replacement uses only the root helper",
                    cycles==std::vector<bool>({false,true}) && gameRefreshes.empty() && xusbRefreshes.empty());
            }else{
                if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_sub(1);
                const bool boundedRescan=scenario=="ambiguous" || otherRoot || scenario=="still-stale";
                check("native OFF replacement recheck never hides an ambiguous stale retired or unrelated interface",
                    discoveries==(boundedRescan?2U:1U) && !g_msiNativeForegroundLease.active && writes.empty() &&
                    hidden==inherited && cycles.empty() && gameRefreshes.empty() && xusbRefreshes.empty() &&
                    (!otherRoot || inventories==1));
            }
        }
        for(const bool rogXbox:{false,true})for(const bool xusbSettling:{false,true})
        for(const std::string scenario:{"settled","incomplete","dismissed","virtual-priority","moved","other-root","ambiguous","expired","old-power","unverified"}){
            if(!xusbSettling && scenario=="unverified")continue;
            configureFamily(true);
            if(rogXbox){
                g_machineIdentity.product="RC73XA";familyProduct=0x1b4c;
                familyRoot="USB\\VID_0B05&PID_1B4C\\8&PHYSICAL&0&4";
                familyHid="HID\\VID_0B05&PID_1B4C&MI_05&IG_00\\PHYSICAL";
                familyXusb=familyHid;
                xusbInventory.interfaces.front().instanceId=familyXusb;
                xusbInventory.interfaces.front().ancestorRoot=familyRoot;
            }
            const std::vector<std::wstring> inherited{L"HID\\FOREIGN-NATIVE-OFF"};
            hidden=inherited;
            const auto currentXusb=xusbInventory;
            if(xusbSettling){
                xusbInventory.interfaces.clear();
                if(scenario=="unverified"){
                    xusbInventory.complete=false;
                    xusbInventory.reason="xusb-same-root-instance-not-admitted";
                }
            }else currentInventoryComplete=false;
            enter();
            const auto edge=g_msiNativeForegroundEdge.load();
            check(xusbSettling?"native OFF missing or unverified ROG XUSB never changes visibility or launches a helper":
                    "native OFF incomplete ROG HID inventory never changes visibility or launches a helper",
                discoveries==1 && inventories==1 && xusbInventories==(xusbSettling?1U:0U) &&
                reads==0 && writes.empty() && cycles.empty());
            if(xusbSettling){if(scenario!="incomplete")xusbInventory=currentXusb;}
            else currentInventoryComplete=scenario!="incomplete";
            retryTick=1449;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            check("native OFF ROG inventory retries do not enumerate again before the settle delay",discoveries==1 && writes.empty());
            if(scenario=="dismissed"){ui=false;msiNativeForegroundUiEvent();}
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_add(1);
            if(scenario=="moved")g_msiForegroundTestIo.locations=[&](const std::string& candidate){
                return candidate==familyRoot?std::vector<std::wstring>{location+L"#USB(9)"}:std::vector<std::wstring>{};};
            if(scenario=="other-root")familyRoot+="-OTHER";
            if(scenario=="ambiguous")sourceCount=2;
            if(scenario=="old-power")++g_sharedPowerSuspendSerial;
            retryTick=scenario=="expired"?2950:1450;
            msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            if(scenario=="settled"){
                const std::size_t ownedCount=rogXbox?1:2;
                check(xusbSettling?"native OFF ROG late XUSB retry isolates the exact original root once without a new focus or source event":
                        "native OFF ROG complete retry isolates the exact original root once without a new focus or source event",
                    discoveries==2 && inventories==2 && g_msiNativeForegroundEdge==edge && g_msiNativeForegroundLease.active &&
                    hidHideContainsPath(hidden,familyHid) && hidHideContainsPath(hidden,familyXusb) && writes.size()==ownedCount &&
                    cycles==std::vector<bool>{false} && gameRefreshes.empty() && xusbRefreshes.empty());
                leave();
                check("native OFF ROG settled retry returns only its own interfaces on dismiss",
                    hidden==inherited && !g_msiNativeForegroundLease.active && writes.size()==2*ownedCount &&
                    cycles==std::vector<bool>({false,true}));
            }else{
                const bool expectedRescan=scenario=="incomplete" || scenario=="moved" || scenario=="other-root" || scenario=="ambiguous";
                retryTick=4000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                check(xusbSettling?"native OFF ROG XUSB retry is bounded and never hides a missing unverified retired moved or ambiguous source":
                        "native OFF ROG retry is bounded and never hides an incomplete retired moved or ambiguous source",
                    discoveries==(expectedRescan?2U:1U) && inventories==(scenario=="incomplete"?2U:1U) &&
                    !g_msiNativeForegroundLease.active && hidden==inherited && writes.empty() && cycles.empty());
            }
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_sub(1);
        }
        for(const bool xusbSettling:{false,true})for(const std::string scenario:{"same-root","foreign-root","after-expiry","after-empty-recheck"}){
            configureFamily(true);
            const auto initialRoot=familyRoot;
            const auto initialXusb=xusbInventory;
            const std::vector<std::wstring> inherited{L"HID\\FOREIGN-NATIVE-OFF"};
            hidden=inherited;
            if(xusbSettling)xusbInventory.interfaces.clear();
            else currentInventoryComplete=false;
            enter();
            const auto edge=g_msiNativeForegroundEdge.load();
            const auto label=std::string("native OFF ROG ")+(xusbSettling?"XUSB":"HID")+" arrival during exact recheck: "+scenario;
            auto arrive=[&]{
                g_msiNativeForegroundTestIo.arrivalSource=[&](HANDLE,HidHidePhysicalIdentity& result,std::uint64_t& generation){
                    result=familySource();generation=19;return true;
                };
                msiNativeForegroundSourceArrival(reinterpret_cast<HANDLE>(static_cast<std::uintptr_t>(15)));
                msiNativeForegroundHandleWork();
            };
            if(scenario=="after-expiry"){
                retryTick=4000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            }
            if(scenario=="after-empty-recheck"){
                sourceCount=0;retryTick=1450;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();sourceCount=1;
            }
            currentInventoryComplete=true;
            xusbInventory=initialXusb;
            if(scenario!="same-root"){
                familyRoot+="-OTHER";familyHid+="-OTHER";familyXusb+="-OTHER";
                xusbInventory.interfaces.front().ancestorRoot=familyRoot;
                xusbInventory.interfaces.front().instanceId=familyXusb;
            }
            arrive();
            const unsigned priorDiscoveries=scenario=="after-empty-recheck"?2U:1U;
            check((label+" cannot rotate the summon edge or issue early writes").c_str(),
                g_msiNativeForegroundEdge==edge && discoveries==priorDiscoveries && hidden==inherited && writes.empty() && cycles.empty());
            if(scenario=="same-root" || scenario=="foreign-root"){
                retryTick=1450;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            }
            if(scenario=="same-root"){
                check((label+" the original root still settles through the timed path").c_str(),
                    g_msiNativeForegroundLease.active && discoveries==2 && g_msiNativeForegroundEdge==edge &&
                    g_msiNativeForegroundLease.root==initialRoot && cycles==std::vector<bool>{false});
                leave();
                check((label+" hide returns only owned entries").c_str(),hidden==inherited && !g_msiNativeForegroundLease.active);
            }else{
                check((label+" cannot hide a different physical root").c_str(),
                    !g_msiNativeForegroundLease.active && hidden==inherited && writes.empty() && cycles.empty());
            }
        }
        for(const std::string scenario:{"settled","still-unavailable","dismissed","isolation-off","virtual-priority","moved","expired"}){
            configureFamily(true);
            g_machineIdentity.product="RC73XA";familyProduct=0x1b4c;
            familyRoot="USB\\VID_0B05&PID_1B4C\\8&PHYSICAL&0&4";
            familyHid="HID\\VID_0B05&PID_1B4C&MI_05&IG_00\\PHYSICAL";
            familyXusb=familyHid;
            xusbInventory.interfaces.front().instanceId=familyXusb;
            xusbInventory.interfaces.front().ancestorRoot=familyRoot;
            const std::vector<std::wstring> inherited{L"HID\\FOREIGN-NATIVE-OFF"};
            hidden=inherited;
            readOk=false;
            enter();
            const auto edge=g_msiNativeForegroundEdge.load();
            const auto label="native OFF ROG visibility snapshot recovery: "+scenario;
            check((label+" initial failure neither writes nor cycles").c_str(),reads==1 && discoveries==1 &&
                !g_msiNativeForegroundLease.active && hidden==inherited && writes.empty() && cycles.empty());
            readOk=scenario!="still-unavailable";
            retryTick=1449;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            check((label+" cannot retry early").c_str(),reads==1 && discoveries==1 && writes.empty());
            if(scenario=="dismissed"){ui=false;msiNativeForegroundUiEvent();}
            if(scenario=="isolation-off")g_controllerFrontendIsolationEnabled=false;
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_add(1);
            if(scenario=="moved")g_msiForegroundTestIo.locations=[&](const std::string& candidate){
                return candidate==familyRoot?std::vector<std::wstring>{location+L"#OTHER-PORT"}:std::vector<std::wstring>{};
            };
            retryTick=scenario=="expired"?4000:1450;
            msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            if(scenario=="settled"){
                check((label+" unchanged current interface isolates after one read retry").c_str(),
                    discoveries==2 && g_msiNativeForegroundEdge==edge && g_msiNativeForegroundLease.active &&
                    hidHideContainsPath(hidden,familyHid) && writes.size()==1 && cycles==std::vector<bool>{false});
                leave();
                check((label+" closes with only the owned entry returned").c_str(),
                    hidden==inherited && !g_msiNativeForegroundLease.active && writes.size()==2 && cycles==std::vector<bool>({false,true}));
            }else{
                readOk=true;
                retryTick=5000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                const auto expectedDiscoveries=scenario=="still-unavailable" || scenario=="moved"?2U:1U;
                check((label+" remains bounded and leaves the normal controller untouched").c_str(),
                    discoveries==expectedDiscoveries && hidden==inherited && writes.empty() && cycles.empty() && !g_msiNativeForegroundLease.active);
            }
            if(scenario=="isolation-off")g_controllerFrontendIsolationEnabled=true;
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_sub(1);
        }
        for(const std::string scenario:{"rog-late-hid-readback","rog-late-xusb-readback","rog-late-visibility-readback",
            "rog-location-changed-during-readback","win5-repaired-in-time","win5-inverse-read-expired","win5-repair-readback-expired"}){
            const bool rog=scenario.starts_with("rog-");
            configureFamily(rog);
            const auto deviceClass=g_machineIdentity.deviceClass;
            if(!rog)g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            const std::vector<std::wstring> inherited{L"HID\\FOREIGN-NATIVE-OFF"};
            hidden=inherited;cloak=false;exempt=rog;
            const auto readyXusb=xusbInventory;
            if(scenario=="rog-late-xusb-readback")xusbInventory.interfaces.clear();
            else if(scenario=="rog-late-visibility-readback")readOk=false;
            else currentInventoryComplete=false;
            enter();
            const auto edge=g_msiNativeForegroundEdge.load();
            const auto untouched=[&]{return hidden==inherited && writes.empty() && !cloakWrites && cycles.empty() &&
                gameRefreshes.empty() && xusbRefreshes.empty() && !g_msiNativeForegroundLease.active;};
            check((scenario+": first incomplete proof does not touch the controller").c_str(),discoveries==1 && untouched());
            currentInventoryComplete=true;readOk=true;xusbInventory=readyXusb;
            const auto snapshot=g_msiNativeForegroundTestIo.snapshot;
            const auto inverse=g_msiNativeForegroundTestIo.readerInverseOff;
            const auto reader=g_msiNativeForegroundTestIo.readerExemption;
            unsigned registrations=0,reservations=0;
            g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& result){
                const bool read=snapshot(result);
                if(rog && scenario!="rog-location-changed-during-readback")retryTick=2950;
                if(scenario=="rog-location-changed-during-readback")rootPresent=false;
                if(scenario=="win5-repair-readback-expired" && registrations)retryTick=2950;
                return read;
            };
            g_msiNativeForegroundTestIo.readerInverseOff=[&](){
                if(scenario=="win5-inverse-read-expired")retryTick=2950;
                return inverse();
            };
            g_msiNativeForegroundTestIo.readerExemption=[&](){++registrations;return reader();};
            g_msiNativeForegroundTestIo.durableHide=[&](const auto&,const auto&,const auto&){++reservations;return true;};
            retryTick=1450;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            if(scenario=="win5-repaired-in-time"){
                check((scenario+": completes isolation on the original edge").c_str(),discoveries==2 && registrations==1 &&
                    reservations==1 && g_msiNativeForegroundLease.active && g_msiNativeForegroundEdge==edge &&
                    hidHideContainsPath(hidden,familyHid) && hidHideContainsPath(hidden,familyXusb));
                leave();
                check((scenario+": returns only isolation-owned paths").c_str(),hidden==inherited && !cloak && !g_msiNativeForegroundLease.active);
            }else{
                check((scenario+": outdated proof cannot reserve or hide the controller").c_str(),discoveries==2 &&
                    registrations==(scenario=="win5-repair-readback-expired"?1U:0U) && reservations==0 && untouched());
            }
            g_msiNativeForegroundTestIo.snapshot=snapshot;
            g_msiNativeForegroundTestIo.readerInverseOff=inverse;
            g_msiNativeForegroundTestIo.readerExemption=reader;
            g_msiNativeForegroundTestIo.durableHide={};
            g_machineIdentity.deviceClass=deviceClass;
        }
        for(const std::string family:{"ROG","ROG-Xbox","Win5"})
        for(const std::string scenario:{"stable","moved-after-reservation","missing-after-reservation",
            "expired-before-location","expired-during-location","suspend-during-location","ordinary-first-attempt"}){
            configureFamily(family!="Win5");
            const auto oldClass=g_machineIdentity.deviceClass;
            if(family=="Win5")g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
            if(family=="ROG-Xbox"){
                g_machineIdentity.product="RC73XA";familyProduct=0x1b4c;
                familyRoot="USB\\VID_0B05&PID_1B4C\\8&PHYSICAL&0&4";
                familyHid="HID\\VID_0B05&PID_1B4C&MI_05&IG_00\\PHYSICAL";
                familyXusb=familyHid;
                xusbInventory.interfaces.front().instanceId=familyXusb;
                xusbInventory.interfaces.front().ancestorRoot=familyRoot;
            }
            const std::string label=family+" pre-hide recheck: "+scenario+": ";
            const bool first=scenario=="ordinary-first-attempt";
            const std::vector<std::wstring> inherited{L"HID\\FOREIGN-NATIVE-OFF"};
            hidden=inherited;cloak=false;currentInventoryComplete=first;
            unsigned reservations=0,positionAfterReservation=0;
            const auto locations=g_msiForegroundTestIo.locations;
            g_msiForegroundTestIo.locations=[&](const std::string& candidate){
                auto observed=locations(candidate);
                if(!reservations || !writes.empty() || cloakWrites || candidate!=familyRoot)return observed;
                ++positionAfterReservation;
                if(scenario=="moved-after-reservation")return std::vector<std::wstring>{location+L"#OTHER-PORT"};
                if(scenario=="missing-after-reservation")return std::vector<std::wstring>{};
                if(scenario=="expired-during-location")retryTick=2950;
                if(scenario=="suspend-during-location")++g_sharedPowerSuspendSerial;
                return observed;
            };
            g_msiNativeForegroundTestIo.durableHide=[&](const auto&,const auto&,const auto&){
                ++reservations;
                if(scenario=="expired-before-location")retryTick=2950;
                return true;
            };
            const auto untouched=[&]{return hidden==inherited && !cloak && !cloakWrites && writes.empty() && cycles.empty() &&
                gameRefreshes.empty() && xusbRefreshes.empty() && !g_msiNativeForegroundLease.active;};
            enter();
            const auto edge=g_msiNativeForegroundEdge.load();
            if(!first){
                check((label+"incomplete admission does not reserve or write").c_str(),discoveries==1 && !reservations && untouched());
                currentInventoryComplete=true;
                retryTick=1450;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            }
            if(scenario=="stable" || first){
                check((label+"admits the unchanged device and preserves the original edge").c_str(),
                    discoveries==(first?1U:2U) && reservations==1 && g_msiNativeForegroundLease.active &&
                    g_msiNativeForegroundEdge==edge && hidHideContainsPath(hidden,familyHid) && hidHideContainsPath(hidden,familyXusb));
                check((label+"position revalidation is limited to the timed same-root retry").c_str(),positionAfterReservation==(first?0U:1U));
                leave();
                check((label+"returns only isolation-owned paths").c_str(),hidden==inherited && !cloak && !g_msiNativeForegroundLease.active);
            }else{
                check((label+"invalid position, deadline or owner prevents every device mutation").c_str(),
                    discoveries==2 && reservations==1 && untouched());
                check((label+"reads the position once unless the proof already expired").c_str(),
                    positionAfterReservation==(scenario=="expired-before-location"?0U:1U));
                retryTick=5000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                check((label+"rejecting the retired proof does not start another retry").c_str(),discoveries==2 && untouched());
            }
            g_msiForegroundTestIo.locations=locations;
            g_msiNativeForegroundTestIo.durableHide={};
            g_machineIdentity.deviceClass=oldClass;
        }
        for(const std::string family:{"ROG","ROG-Xbox","GPD"})
        for(const std::string scenario:{"settled","incomplete-xusb","unverified","missing","dismissed","isolation-off","moved",
            "virtual-priority","new-power","too-late-to-schedule","expired","late-readback",
            "active-late-settled","active-late-expired","active-late-dismissed"}){
            const bool rog=family!="GPD";
            const bool activeLate=scenario.starts_with("active-late-");
            configureFamily(rog);
            if(family=="ROG-Xbox"){
                g_machineIdentity.product="RC73XA";familyProduct=0x1b4c;
                familyRoot="USB\\VID_0B05&PID_1B4C\\8&PHYSICAL&0&4";
                familyHid="HID\\VID_0B05&PID_1B4C&MI_05&IG_00\\PHYSICAL";
                familyLateHid="HID\\VID_0B05&PID_1B4C&MI_05&IG_03\\RETURNED";
                familyXusb=familyHid;
                xusbInventory.interfaces.front().instanceId=familyXusb;
                xusbInventory.interfaces.front().ancestorRoot=familyRoot;
            }
            const auto label=family+" HID then XUSB settling: "+scenario+": ";
            const std::vector<std::wstring> inherited{L"HID\\FOREIGN-NATIVE-OFF"};
            const auto readyXusb=xusbInventory;
            hidden=inherited;currentInventoryComplete=false;enter();
            const auto edge=g_msiNativeForegroundEdge.load();
            const auto untouched=[&]{return hidden==inherited && writes.empty() && cycles.empty() && gameRefreshes.empty() &&
                xusbRefreshes.empty() && !g_msiNativeForegroundLease.active;};
            check((label+"waits for complete HID before looking at XUSB").c_str(),discoveries==1 && xusbInventories==0 && untouched());
            currentInventoryComplete=true;
            xusbInventory.interfaces.clear();
            if(scenario=="incomplete-xusb" || scenario=="unverified"){
                xusbInventory.complete=false;
                xusbInventory.reason=scenario=="incomplete-xusb"?"xusb-detail-unverified":"xusb-same-root-instance-not-admitted";
            }
            retryTick=scenario=="too-late-to-schedule"?2700:1450;
            msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            check((label+"does not hide after only the HID proof advances").c_str(),discoveries==2 && xusbInventories==1 && reads==0 && untouched());
            if(scenario!="missing")xusbInventory=readyXusb;
            if(scenario=="dismissed"){ui=false;msiNativeForegroundUiEvent();}
            if(scenario=="isolation-off")g_controllerFrontendIsolationEnabled=false;
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_add(1);
            if(scenario=="new-power")++g_sharedPowerSuspendSerial;
            if(scenario=="moved")g_msiForegroundTestIo.locations=[&](const std::string& candidate){
                return candidate==familyRoot?std::vector<std::wstring>{location+L"#OTHER-PORT"}:std::vector<std::wstring>{};};
            const auto snapshot=g_msiNativeForegroundTestIo.snapshot;
            if(scenario=="late-readback")g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& result){
                retryTick=2950;return snapshot(result);};
            if(scenario!="too-late-to-schedule"){
                retryTick=1899;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                check((label+"does not re-enumerate before the second settle tick").c_str(),discoveries==2 && untouched());
            }
            retryTick=scenario=="too-late-to-schedule"?2800:scenario=="expired"?2950:1900;
            msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            if(scenario=="settled" || scenario=="incomplete-xusb" || activeLate){
                check((label+"isolates after proof of the original HID and XUSB on the same edge").c_str(),discoveries==3 &&
                    xusbInventories>=2 && g_msiNativeForegroundEdge==edge && g_msiNativeForegroundLease.active &&
                    hidHideContainsPath(hidden,familyHid) && hidHideContainsPath(hidden,familyXusb) &&
                    (rog?cycles==std::vector<bool>{false}:gameRefreshes==std::vector<std::string>{familyHid} &&
                        xusbRefreshes==std::vector<std::string>{familyXusb}));
                if(activeLate){
                    // The initial chain's deadline (2950) has passed. This
                    // newly observed interface owns one separate bounded retry.
                    retryTick=3400;
                    const auto initialWrites=writes.size();
                    const auto initialInventories=inventories;
                    const auto initialDiscoveries=discoveries;
                    const auto initialHidden=hidden;
                    auto late=familySource();late.deviceInstanceId=familyLateHid;
                    familyLatePresent=true;currentInventoryComplete=false;
                    msiNativeForegroundObserveSource(late,992);msiNativeForegroundHandleWork();
                    check((label+"new observation schedules once without changing configured paths").c_str(),
                        g_msiNativeForegroundLease.active && g_msiNativeForegroundSourceSettleDue==3850 &&
                        inventories==initialInventories+1 && writes.size()==initialWrites && hidden==initialHidden);
                    currentInventoryComplete=true;
                    retryTick=3849;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                    check((label+"no recheck or write before the late interface is due").c_str(),
                        inventories==initialInventories+1 && writes.size()==initialWrites && hidden==initialHidden);
                    if(scenario=="active-late-dismissed"){ui=false;msiNativeForegroundUiEvent();}
                    retryTick=scenario=="active-late-expired"?5350:3850;
                    msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                    if(scenario=="active-late-settled"){
                        check((label+"late retry has its own deadline after chained admission").c_str(),
                            g_msiNativeForegroundLease.active && g_msiNativeForegroundEdge==edge &&
                            inventories==initialInventories+2 && writes.size()==initialWrites+1 &&
                            hidHideContainsPath(hidden,familyLateHid) && writes.back()==std::pair{U2W(familyLateHid),true});
                    }else{
                        retryTick=6000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                        // Closing can rebuild the GPD return plan, but cannot rediscover and hide a late source.
                        check((label+"expired or dismissed late retry adds no hide").c_str(),
                            discoveries==initialDiscoveries+1 &&
                            (scenario=="active-late-dismissed" || inventories==initialInventories+1) &&
                            !hidHideContainsPath(hidden,familyLateHid) &&
                            std::none_of(writes.begin()+initialWrites,writes.end(),[](const auto& write){return write.second;}));
                    }
                }
                leave();
                check((label+"returns only owned entries").c_str(),hidden==inherited && !g_msiNativeForegroundLease.active);
            }else{
                const auto expectedDiscoveries=scenario=="missing" || scenario=="moved" || scenario=="late-readback"?3U:2U;
                xusbInventory=readyXusb;retryTick=4000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                check((label+"stops without hiding on rejection or expiry").c_str(),discoveries==expectedDiscoveries && untouched());
            }
            g_msiNativeForegroundTestIo.snapshot=snapshot;
            if(scenario=="isolation-off")g_controllerFrontendIsolationEnabled=true;
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_sub(1);
        }
        for(const std::string scenario:{"settled","still-incomplete","dismissed","isolation-off","moved","virtual-priority","expired","new-power"}){
            configureFamily(false);
            const auto label="GPD ordinary HID inventory settling: "+scenario+": ";
            const std::vector<std::wstring> inherited{L"HID\\FOREIGN-NATIVE-OFF"};
            hidden=inherited;currentInventoryComplete=false;enter();
            const auto edge=g_msiNativeForegroundEdge.load();
            const auto untouched=[&]{return hidden==inherited && writes.empty() && cycles.empty() &&
                gameRefreshes.empty() && xusbRefreshes.empty() && !g_msiNativeForegroundLease.active;};
            check((label+"partial inventory leaves visibility and refreshing untouched").c_str(),
                inventories==1 && xusbInventories==0 && reads==0 && untouched());
            currentInventoryComplete=scenario!="still-incomplete";
            retryTick=1449;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            check((label+"does not retry before the settle tick").c_str(),discoveries==1 && untouched());
            if(scenario=="dismissed"){ui=false;msiNativeForegroundUiEvent();}
            if(scenario=="isolation-off")g_controllerFrontendIsolationEnabled=false;
            if(scenario=="moved")g_msiForegroundTestIo.locations=[&](const std::string& candidate){
                return candidate==familyRoot?std::vector<std::wstring>{location+L"#OTHER-PORT"}:std::vector<std::wstring>{};};
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_add(1);
            if(scenario=="new-power")++g_sharedPowerSuspendSerial;
            retryTick=scenario=="expired"?2950:1450;
            msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            if(scenario=="settled"){
                check((label+"isolates once on the same edge after complete proof").c_str(),discoveries==2 &&
                    g_msiNativeForegroundEdge==edge && g_msiNativeForegroundLease.active && writes.size()==2 &&
                    hidHideContainsPath(hidden,familyHid) && hidHideContainsPath(hidden,familyXusb) &&
                    gameRefreshes==std::vector<std::string>{familyHid} && xusbRefreshes==std::vector<std::string>{familyXusb});
                leave();
                check((label+"dismiss leaves only inherited visibility").c_str(),hidden==inherited && !g_msiNativeForegroundLease.active);
            }else{
                currentInventoryComplete=true;
                retryTick=4000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                check((label+"cannot hide after rejection or retirement").c_str(),
                    discoveries==((scenario=="still-incomplete" || scenario=="moved")?2U:1U) && untouched());
            }
            if(scenario=="isolation-off")g_controllerFrontendIsolationEnabled=true;
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_sub(1);
        }
        for(const bool win5:{false,true})for(const std::string scenario:{"settled","still-unavailable","permanent","incomplete","dismissed",
            "isolation-off","virtual-priority","moved","other-root","late-readback","expired","new-power"}){
            configureFamily(false);
            const auto previousDeviceClass=g_machineIdentity.deviceClass;
            g_machineIdentity.deviceClass=win5?"HandheldCompanion.Devices.GPDWin5":"HandheldCompanion.Devices.GPDWin4";
            g_machineIdentity.product=win5?"G1618-05":"G1618-04";
            const std::vector<std::wstring> inherited{L"HID\\FOREIGN-NATIVE-OFF"};
            const std::vector<std::string> leaf{familyHid}, endpoint{familyXusb};
            hidden=inherited;readOk=false;
            g_msiNativeForegroundTestIo.snapshotTimesOut=scenario!="permanent";
            enter();
            const auto edge=g_msiNativeForegroundEdge.load();
            const auto label=std::string("native OFF ")+(win5?"Win5":"Win4")+" visibility timeout: "+scenario;
            const auto untouched=[&](){return hidden==inherited && writes.empty() && cycles.empty() && gameRefreshes.empty() && xusbRefreshes.empty() &&
                !g_msiNativeForegroundLease.active;};
            check((label+" initial failure leaves physical input alone").c_str(),reads==1 && discoveries==1 && untouched());
            retryTick=1449;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            check((label+" cannot retry early").c_str(),reads==1 && discoveries==1 && untouched());
            readOk=scenario!="still-unavailable";
            if(scenario=="incomplete")currentInventoryComplete=false;
            if(scenario=="dismissed"){ui=false;msiNativeForegroundUiEvent();}
            if(scenario=="isolation-off")g_controllerFrontendIsolationEnabled=false;
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_add(1);
            if(scenario=="new-power")g_powerGeneration.fetch_add(1);
            if(scenario=="moved")g_msiForegroundTestIo.locations=[&](const std::string& candidate){
                return candidate==familyRoot?std::vector<std::wstring>{location+L"#OTHER-PORT"}:std::vector<std::wstring>{};
            };
            if(scenario=="other-root")g_msiNativeForegroundTestIo.candidates=[&](){++discoveries;
                auto candidate=familySource();candidate.baseContainerDeviceInstanceId+="-OTHER";
                return std::vector<HidHidePhysicalIdentity>{candidate};};
            const auto beforeSnapshot=g_msiNativeForegroundTestIo.snapshot;
            if(scenario=="late-readback")g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& result){
                retryTick=4000;return beforeSnapshot(result);};
            retryTick=scenario=="expired"?4000:1450;
            msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            g_msiNativeForegroundTestIo.snapshot=beforeSnapshot;
            if(scenario=="settled"){
                check((label+" isolates after one read retry through existing HID and XUSB refreshes").c_str(),
                    discoveries==2 && g_msiNativeForegroundEdge==edge && g_msiNativeForegroundLease.active &&
                    hidHideContainsPath(hidden,familyHid) && hidHideContainsPath(hidden,familyXusb) && writes.size()==2 &&
                    gameRefreshes==leaf && xusbRefreshes==endpoint && cycles.empty());
                leave();
                check((label+" closes by returning only the owned entries").c_str(),hidden==inherited && !g_msiNativeForegroundLease.active &&
                    writes.size()==4 && gameRefreshes==std::vector<std::string>({familyHid,familyHid}) &&
                    xusbRefreshes==std::vector<std::string>({familyXusb,familyXusb}) && cycles.empty());
            }else{
                readOk=true;
                retryTick=5000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                const bool rescanned=scenario=="still-unavailable" || scenario=="incomplete" || scenario=="moved" ||
                    scenario=="other-root" || scenario=="late-readback";
                const bool reread=scenario=="still-unavailable" || scenario=="late-readback";
                check((label+" stays bounded and never hides the controller").c_str(),discoveries==(rescanned?2U:1U) &&
                    reads==(reread?2U:1U) && untouched());
            }
            if(scenario=="isolation-off")g_controllerFrontendIsolationEnabled=true;
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_sub(1);
            g_msiNativeForegroundTestIo.snapshotTimesOut=false;
            g_machineIdentity.deviceClass=previousDeviceClass;
        }
        for(const bool rog:{true,false})for(const std::string scenario:{"settled","still-incomplete","absent","dismissed","virtual-priority","expired","late-port-proof","late-reservation"}){
            configureFamily(rog);
            const auto label=std::string(rog?"ROG":"GPD")+" active late interface inventory "+scenario+": ";
            const std::vector<std::wstring> inherited{L"HID\\FOREIGN-NATIVE-OFF"};
            hidden=inherited;enter();
            const auto initialHidden=hidden;
            const auto initialWrites=writes.size();
            const auto initialInventories=inventories;
            const auto initialDiscoveries=discoveries;
            auto late=familySource();late.deviceInstanceId=familyLateHid;
            familyLatePresent=true;currentInventoryComplete=false;
            msiNativeForegroundObserveSource(late,876);msiNativeForegroundHandleWork();
            check((label+"initial incomplete inventory keeps current visibility intact").c_str(),
                g_msiNativeForegroundLease.active && inventories==initialInventories+1 && hidden==initialHidden && writes.size()==initialWrites);
            currentInventoryComplete=scenario!="still-incomplete";
            familyLatePresent=scenario!="absent";
            retryTick=1449;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            check((label+"does not enumerate or write before settle delay").c_str(),
                inventories==initialInventories+1 && writes.size()==initialWrites);
            if(scenario=="dismissed"){ui=false;msiNativeForegroundUiEvent();}
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_add(1);
            const auto originalCycles=cycles.size();
            const auto originalGameRefreshes=gameRefreshes.size();
            const auto originalXusbRefreshes=xusbRefreshes.size();
            const auto snapshot=g_msiNativeForegroundTestIo.snapshot;
            const auto locations=g_msiForegroundTestIo.locations;
            bool visibilityRead=false;
            unsigned reservations=0;
            if(scenario=="late-port-proof"){
                g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& result){
                    const bool read=snapshot(result);visibilityRead=read;return read;
                };
                g_msiForegroundTestIo.locations=[&](const std::string& candidate){
                    if(visibilityRead)retryTick=2950;
                    return locations(candidate);
                };
            }
            if(scenario=="late-port-proof" || scenario=="late-reservation")
                g_msiNativeForegroundTestIo.durableHide=[&](const auto&,const auto&,const auto&){
                    ++reservations;
                    if(scenario=="late-reservation")retryTick=2950;
                    return true;
                };
            retryTick=scenario=="expired"?2950:1450;
            msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            g_msiNativeForegroundTestIo.snapshot=snapshot;
            g_msiForegroundTestIo.locations=locations;
            g_msiNativeForegroundTestIo.durableHide={};
            if(scenario=="settled"){
                check((label+"protects the original late interface after one inventory recheck").c_str(),
                    inventories==initialInventories+2 && hidHideContainsPath(hidden,familyLateHid) && writes.size()==initialWrites+1);
                leave();
                check((label+"dismiss returns only entries owned by this lease").c_str(),hidden==inherited && !g_msiNativeForegroundLease.active);
            }else if(scenario=="late-port-proof" || scenario=="late-reservation"){
                check((label+"expired proof preserves the old lease without hiding or refreshing").c_str(),
                    retryTick==2950 && reservations==(scenario=="late-reservation"?1U:0U) &&
                    inventories==initialInventories+2 && g_msiNativeForegroundLease.active &&
                    hidden==initialHidden && writes.size()==initialWrites && cycles.size()==originalCycles &&
                    gameRefreshes.size()==originalGameRefreshes && xusbRefreshes.size()==originalXusbRefreshes);
                leave();
                check((label+"dismiss still restores existing owned visibility").c_str(),hidden==inherited && !g_msiNativeForegroundLease.active);
            }else{
                currentInventoryComplete=true;
                retryTick=4000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                check((label+"never adds a hide after rejection or retirement").c_str(),
                    discoveries==initialDiscoveries+((scenario=="absent" || scenario=="still-incomplete")?2:1) &&
                    std::none_of(writes.begin()+initialWrites,writes.end(),[](const auto& write){return write.second;}) &&
                    !hidHideContainsPath(hidden,familyLateHid));
                if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_sub(1);
            }
        }
        for(const unsigned product:{0x1abeU,0x1b4cU})for(const std::string scenario:{"settled","incomplete-enumeration","stays-missing",
            "unverified","dismissed","isolation-off","virtual-priority","new-power","moved","expired","late-readback"}){
            configureFamily(true);
            const std::string pid=product==0x1abe?"1ABE":"1B4C";
            const auto label="active ROG XUSB settlement "+pid+" "+scenario+": ";
            familyProduct=product;g_machineIdentity.product=product==0x1abe?"RC72LA":"RC73XA";
            familyRoot="USB\\VID_0B05&PID_"+pid+"\\6&A61A827&0&4";
            familyHid="HID\\VID_0B05&PID_"+pid+"&MI_05&IG_00\\OLD";
            familyLateHid="HID\\VID_0B05&PID_"+pid+"&MI_05&IG_01\\LATE";
            familyXusb=familyHid;
            xusbInventory.interfaces.front().instanceId=familyXusb;
            xusbInventory.interfaces.front().ancestorRoot=familyRoot;
            const std::vector<std::wstring> inherited{L"HID\\FOREIGN-NATIVE-OFF"};
            hidden=inherited;
            enter();
            const auto edge=g_msiNativeForegroundEdge.load();
            const auto originalHidden=hidden;
            const auto originalWrites=writes.size();
            const auto originalDiscoveries=discoveries;
            const auto originalReads=reads;
            familyLatePresent=true;
            auto late=familySource();late.deviceInstanceId=familyLateHid;
            auto currentXusb=xusbInventory;
            currentXusb.interfaces.front().instanceId=familyLateHid;
            xusbInventory.interfaces.clear();
            if(scenario=="incomplete-enumeration" || scenario=="unverified"){
                xusbInventory.complete=false;
                xusbInventory.reason=scenario=="unverified"?"xusb-same-root-instance-not-admitted":"xusb-detail-unverified";
            }
            msiNativeForegroundObserveSource(late,911);msiNativeForegroundHandleWork();
            const auto pending=[&]{return g_msiNativeForegroundLease.active && hidden==originalHidden &&
                writes.size()==originalWrites && cycles==std::vector<bool>{false};};
            check((label+"original lease stays intact while XUSB proof is missing").c_str(),
                discoveries==originalDiscoveries+1 && reads==originalReads && pending());
            if(scenario!="stays-missing")xusbInventory=currentXusb;
            retryTick=1449;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            check((label+"does not do work before the settle tick").c_str(),discoveries==originalDiscoveries+1 && pending());
            if(scenario=="dismissed"){ui=false;msiNativeForegroundUiEvent();}
            if(scenario=="isolation-off")g_controllerFrontendIsolationEnabled=false;
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_add(1);
            if(scenario=="new-power")++g_sharedPowerSuspendSerial;
            if(scenario=="moved")g_msiForegroundTestIo.locations=[&](const std::string& candidate){
                return candidate==familyRoot?std::vector<std::wstring>{location+L"#OTHER-PORT"}:std::vector<std::wstring>{};};
            const auto initialSnapshot=g_msiNativeForegroundTestIo.snapshot;
            if(scenario=="late-readback")g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& result){
                retryTick=2950;return initialSnapshot(result);};
            retryTick=scenario=="expired"?2950:1450;
            msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            if(scenario=="settled" || scenario=="incomplete-enumeration"){
                check((label+"isolates the late interface on the same edge once XUSB is proven").c_str(),
                    g_msiNativeForegroundLease.active && g_msiNativeForegroundEdge==edge && discoveries==originalDiscoveries+2 &&
                    hidHideContainsPath(hidden,familyLateHid) && writes.size()==originalWrites+1 && cycles==std::vector<bool>({false,false}));
                leave();
                check((label+"returns both owned entries but keeps inherited configuration").c_str(),
                    hidden==inherited && !g_msiNativeForegroundLease.active && cycles==std::vector<bool>({false,false,true}));
            }else{
                const bool shouldRecheck=scenario=="stays-missing" || scenario=="moved" || scenario=="late-readback";
                retryTick=4000;xusbInventory=currentXusb;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
                check((label+"no late hide after rejection and no repeated rescan").c_str(),
                    discoveries==originalDiscoveries+(shouldRecheck?2U:1U) && !hidHideContainsPath(hidden,familyLateHid) &&
                    std::none_of(writes.begin()+originalWrites,writes.end(),[](const auto& write){return write.second;}));
            }
            g_msiNativeForegroundTestIo.snapshot=initialSnapshot;
            if(scenario=="isolation-off")g_controllerFrontendIsolationEnabled=true;
            if(scenario=="virtual-priority")g_inputHostVirtualIntentWriters.fetch_sub(1);
        }
        for(const unsigned product:{0x1abeU,0x1b4cU})for(const std::string scenario:{"replacement","separate-xusb","inherited","incomplete","missing","foreign","return-only"}){
            configureFamily(true);
            const std::string pid=product==0x1abe?"1ABE":"1B4C";
            const auto label="native OFF ROG XUSB rollover "+pid+" "+scenario+": ";
            familyProduct=product;g_machineIdentity.product=product==0x1abe?"RC72LA":"RC73XA";
            familyRoot="USB\\VID_0B05&PID_"+pid+"\\6&A61A827&0&4";
            familyHid="HID\\VID_0B05&PID_"+pid+"&MI_05&IG_00\\OLD";
            familyLateHid="HID\\VID_0B05&PID_"+pid+"&MI_05&IG_03\\CURRENT";
            familyXusb=familyHid;
            const auto nextXusb=scenario=="separate-xusb"?"USB\\VID_0B05&PID_"+pid+"&MI_05\\CURRENT":familyLateHid;
            MsiNativeForegroundXusbInventory initial=xusbInventory;
            initial.interfaces.front().instanceId=familyXusb;initial.interfaces.front().ancestorRoot=familyRoot;
            xusbInventory=initial;
            const std::wstring foreign=L"HID\\FOREIGN-NATIVE-OFF";
            hidden={foreign};
            if(scenario=="inherited")hidden.push_back(U2W(nextXusb));
            const auto inherited=hidden;
            auto record=[&](const char* name,bool outcome){check((label+name).c_str(),outcome);};
            std::vector<std::string> refreshAnchors;
            bool newTopology=false;
            g_msiNativeForegroundTestIo.cycle=[&](const std::string& candidate,const std::wstring& position,bool restoring){
                cycles.push_back(restoring);
                const auto& paths=g_msiNativeForegroundLease.xusbTargets;
                refreshAnchors.push_back(paths.empty()?std::string{}:paths.front());
                return candidate==familyRoot && position==location && refreshAnchors.back()==(newTopology?nextXusb:familyXusb)?0:2;
            };
            enter();
            record("initial root cycle accepts the original endpoint",g_msiNativeForegroundLease.active && refreshAnchors==std::vector<std::string>{familyXusb});
            newTopology=true;
            familySameRootSources=familyLatePresent=true;sourceCount=2;mainPresent=false;
            xusbInventory.interfaces.front().instanceId=nextXusb;
            if(scenario=="incomplete")xusbInventory.complete=false;
            if(scenario=="missing")xusbInventory.interfaces.clear();
            if(scenario=="foreign")xusbInventory.interfaces.front().ancestorRoot+="-OTHER";
            const bool uncertain=scenario=="incomplete" || scenario=="missing" || scenario=="foreign";
            if(scenario!="return-only"){
                auto replacement=familySource();replacement.deviceInstanceId=familyLateHid;
                msiNativeForegroundObserveSource(replacement,901);
                msiNativeForegroundHandleWork();
                if(uncertain){
                    record("does not hide a new interface or dispatch on missing topology proof",g_msiNativeForegroundLease.active &&
                        writes==std::vector<std::pair<std::wstring,bool>>{{U2W(familyHid),true}} && cycles==std::vector<bool>{false});
                }else{
                    record("hides both current routes and refreshes only the bound root with the new anchor",g_msiNativeForegroundLease.active &&
                        hidHideContainsPath(hidden,familyLateHid) && hidHideContainsPath(hidden,nextXusb) &&
                        refreshAnchors==std::vector<std::string>{familyXusb,nextXusb} && cycles==std::vector<bool>({false,false}));
                }
            }
            leave();
            record("returns only owned paths before deciding whether current root refresh is safe",hidden==inherited &&
                (uncertain?(g_msiNativeForegroundLease.configurationReturned && cycles==std::vector<bool>{false}):
                    (!g_msiNativeForegroundLease.active && !cycles.empty() && cycles.back() && refreshAnchors.back()==nextXusb)));
        }
        {
            const auto savedDetail=g_domainLogEnabled[1].load();
            const auto savedAuditEdge=g_msiNativeOffFilterAuditEdge;
            const auto savedAuditReads=g_msiNativeOffFilterAuditReads;
            std::array<unsigned,2> quietReads{};
            std::vector<json> audits;
            for(const bool detail:{false,true}){
                configureFamily(true);
                const std::vector<std::wstring> inherited{L"HID\\FOREIGN-NATIVE-OFF"};
                hidden=inherited;
                g_domainLogEnabled[1]=detail;
                g_msiNativeOffFilterAuditEdge=0;g_msiNativeOffFilterAuditReads=0;audits.clear();
                g_msiNativeForegroundTestIo.readOnlyAuditLog=[&](const json& evidence){audits.push_back(evidence);};
                enter();
                const auto enteredReads=reads;
                check("native OFF audit comparison reaches active hide and exact root refresh",
                    g_msiNativeForegroundLease.active && hidHideContainsPath(hidden,familyHid) && cycles==std::vector<bool>{false});
                leave();
                check("native OFF audit comparison returns owned paths and refreshes only the same root",
                    !g_msiNativeForegroundLease.active && hidden==inherited && cycles==std::vector<bool>({false,true}));
                if(!detail){
                    quietReads={enteredReads,reads-enteredReads};
                    check("native OFF detail disabled emits no audit",audits.empty());
                }else{
                    check("native OFF detail adds no query before either visibility transition",
                        enteredReads==quietReads[0] && reads-enteredReads==quietReads[1]);
                    check("native OFF audit reports the operation's actual pre-hide and pre-return reads",
                        audits.size()==2 && audits[0]["phase"]=="before-hide" && audits[0]["snapshotRead"]==true &&
                        audits[0]["uiOwned"]==true && audits[0]["hiddenPaths"]==json::array({W2U(inherited.front())}) &&
                        audits[1]["phase"]=="before-return" && audits[1]["snapshotRead"]==true &&
                        audits[1]["uiOwned"]==false && audits[1]["nativeLeaseActive"]==true &&
                        audits[1]["hiddenPaths"].size()>inherited.size());
                }
            }
            configureFamily(true);g_msiNativeOffFilterAuditEdge=0;g_msiNativeOffFilterAuditReads=0;audits.clear();
            sourceCount=0;enter();leave();
            check("native OFF audit alone never queries on a missing-source or idle edge",
                reads==0 && audits.empty() && writes.empty() && cycles.empty());
            configureFamily(true);g_msiNativeOffFilterAuditEdge=0;g_msiNativeOffFilterAuditReads=0;audits.clear();
            readOk=false;enter();
            check("native OFF detail reports a failed required read once without proceeding",
                reads==1 && audits.size()==1 && audits[0]["phase"]=="before-hide" &&
                audits[0]["snapshotRead"]==false && audits[0]["cloakOn"].is_null() && writes.empty() && cycles.empty());
            configureFamily(true);g_msiNativeOffFilterAuditEdge=0;g_msiNativeOffFilterAuditReads=0;
            g_msiNativeForegroundTestIo.readOnlyAuditLog=[](const json&){throw 1;};
            enter();leave();
            check("native OFF audit sink failure still isolates and returns without extra reads",
                reads==quietReads[0]+quietReads[1] && !g_msiNativeForegroundLease.active && hidden.empty() &&
                cycles==std::vector<bool>({false,true}));
            g_msiNativeForegroundTestIo.readOnlyAuditLog={};g_domainLogEnabled[1]=savedDetail;
            g_msiNativeOffFilterAuditEdge=savedAuditEdge;g_msiNativeOffFilterAuditReads=savedAuditReads;
        }
        g_focusIsolationGameOpen=previousGameOpen;g_focusIsolationPrepared=previousPrepared;
        if(nativeOffProbesOnly){
            reset();g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};
            std::cout<<"MSI_NATIVE_ONLY cases="<<cases<<" failures="<<failures<<" scope=shield-native-off-probes realHardwareAccess=false\n";
            return {cases,failures};
        }
    }
    if(!mutationProbesOnly){
        configureFamily(true);sourceCount=0;readOk=false;enter();
        retryTick=30000;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        check("expired ROG source retry does not discover, repair, or refresh",g_msiNativeForegroundRetry.attempts==0 && !g_msiNativeForegroundRetry.due && discoveries==1 && writes.empty() && cycles.empty());
    }
    // Keep the existing shared-devnode regression on the legacy GPD node
    // route. ROG now owns one root refresh, so its successful root path must
    // not silently retire the original duplicate-node counterexample.
    {
        configureFamily(false);familyHid=familyRoot;
        enter();
        check("shared devnode refreshes exactly once",g_msiNativeForegroundLease.active &&
            g_msiNativeForegroundLease.refreshTargets.size()==1 &&
            g_msiNativeForegroundLease.refreshTargets.front().xusb &&
            xusbRefreshes==std::vector<std::string>{familyRoot} && gameRefreshes.empty() && cycles.empty());
        check("shared devnode keeps one owned hidden entry",hidden==std::vector<std::wstring>{U2W(familyRoot)} &&
            g_msiNativeForegroundLease.owned==std::vector<std::wstring>{U2W(familyRoot)});
        leave();
        check("shared devnode return refreshes exactly once",hidden.empty() && !g_msiNativeForegroundLease.active &&
            xusbRefreshes==std::vector<std::string>({familyRoot,familyRoot}) && gameRefreshes.empty() && cycles.empty());
    }
    if(mutationProbesOnly){
        for(const unsigned product:{0x1abeU,0x1b4cU}){
            configureFamily(true);familyProduct=product;
            const std::string pid=product==0x1abe?"1ABE":"1B4C";
            familyRoot="USB\\VID_0B05&PID_"+pid+"\\6&A61A827&0&4";
            familyHid="HID\\VID_0B05&PID_"+pid+"&MI_05&IG_00\\8&2BE06C40&0&0000";
            auto endpoint=xusbInventory.interfaces.front();
            endpoint.instanceId=familyHid;endpoint.ancestorRoot=familyRoot;
            auto fieldCheck=[&](const char* name,bool ok){const auto label="PID"+pid+": "+name;check(label.c_str(),ok);};
            msiNativeForegroundFieldPolicyChecks(fieldCheck,product,familyRoot,familyHid,endpoint);
        }
        reset();g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};
        std::cout<<"MSI_NATIVE_ONLY cases="<<cases<<" failures="<<failures<<" scope=shield-mutation-probes realHardwareAccess=false\n";
        return {cases,failures};
    }
    // The same global choice returns each family's already-owned native lease;
    // it does not rewrite their device selection, hide planner or helper protocol.
    for(const bool rog:{false,true}){
        configureFamily(rog);hidden={L"HID\\FOREIGN-SUMMON-OWNER"};enter();
        check("family summon isolation starts on the existing owned lease",g_msiNativeForegroundLease.active && hidden.size()>1);
        controllerFrontendIsolationRefreshSettings({{"ownership",{{"frontendIsolationEnabled",false}}}});msiNativeForegroundHandleWork();
        check("family summon isolation off returns only private paths and preserves foreign entries",
            !g_msiNativeForegroundLease.active && hidden==std::vector<std::wstring>{L"HID\\FOREIGN-SUMMON-OWNER"});
        const auto oldWrites=writes.size(),oldCycles=cycles.size(),oldGame=gameRefreshes.size(),oldXusb=xusbRefreshes.size();
        enter();msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        check("family summon isolation off cannot rehide on duplicate foreground events",
            !g_msiNativeForegroundLease.active && writes.size()==oldWrites && cycles.size()==oldCycles &&
            gameRefreshes.size()==oldGame && xusbRefreshes.size()==oldXusb);
        controllerFrontendIsolationRefreshSettings({{"ownership",{{"frontendIsolationEnabled",true}}}});msiNativeForegroundHandleWork();
        check("family summon isolation re-enable retains original foreground behavior",g_msiNativeForegroundLease.active && hidden.size()>1);
        leave();
    }
    // GPD keeps the original game-node protocol. ROG boundary equivalents
    // execute through the shared two-PID root-cycle consumer below.
    {
        constexpr bool rog=false;
        configureFamily(rog);enter();
        check(rog?"ROG native lease covers HID game view and active MI_05 XUSB view":"GPD native lease covers HID game view and proven XUSB root",hidden.size()==2 && hidHideContainsPath(hidden,familyHid) && hidHideContainsPath(hidden,familyXusb));
        check("GPD use exact game-node refreshes and never USB port CyclePort",gameRefreshes.size()==1 && xusbRefreshes.size()==1 && cycles.empty());
        check("ROG composite root and OEM/keyboard/consumer collections remain outside game targets",(!rog || !hidHideContainsPath(hidden,familyRoot)) && !hidHideContainsPath(hidden,"HID\\VENDOR-CONTROL") && !hidHideContainsPath(hidden,"HID\\KEYBOARD") && !hidHideContainsPath(hidden,"HID\\CONSUMER"));
        const auto stableDiscoveries=discoveries,stableReads=reads;
        for(unsigned packet=0;packet<1000;++packet){msiNativeForegroundObserveSource(familySource(),61);msiNativeForegroundHandleWork();}
        check("GPD stable foreground adds no discovery, snapshot or refresh",discoveries==stableDiscoveries && reads==stableReads && gameRefreshes.size()==1 && xusbRefreshes.size()==1 && cycles.empty());
        familyLatePresent=true;auto returned=familySource();returned.deviceInstanceId=familyLateHid;
        msiNativeForegroundObserveSource(returned,62);msiNativeForegroundHandleWork();
        check("GPD returned HID collection joins same lease without touching XUSB again",hidden.size()==3 && gameRefreshes.size()==2 && xusbRefreshes.size()==1 && cycles.empty());
        leave();check("GPD foreground return releases all private paths and refreshes both current game views",hidden.empty() && !g_msiNativeForegroundLease.active && gameRefreshes.size()==4 && xusbRefreshes.size()==2 && cycles.empty());

        configureFamily(rog);xusbInventory.interfaces.clear();enter();
        check("GPD without current XUSB-class proof cannot hide or refresh guessed nodes",writes.empty() && gameRefreshes.empty() && xusbRefreshes.empty() && cycles.empty());
        configureFamily(rog);xusbInventory.interfaces.front().ancestorRoot+="-OTHER";enter();
        check("GPD XUSB on another root cannot authorize foreground shielding",writes.empty() && gameRefreshes.empty() && xusbRefreshes.empty());
        configureFamily(rog);xusbInventory.interfaces.front().virtualDevice=true;enter();
        check("GPD virtual Xbox lookalike never becomes physical shielding authority",writes.empty() && gameRefreshes.empty() && xusbRefreshes.empty());
        configureFamily(rog);sourceCount=2;enter();
        check("GPD multiple physical roots are deferred without picking a VID/PID match",writes.empty() && gameRefreshes.empty() && xusbRefreshes.empty());
        configureFamily(rog);g_machineIdentity.product="UNKNOWN";enter();
        check("GPD unknown model has zero new discovery and driver work",discoveries==0 && reads==0 && writes.empty() && cycles.empty());
        configureFamily(rog);g_realStickTest.virtualTargetPersona="steamdeck";g_realStickTest.virtualTargetEnabled=true;enter();
        check("GPD virtual route keeps its existing owner and gains no native-only refresh",discoveries==0 && writes.empty() && cycles.empty());

        configureFamily(rog);hidden={U2W(familyHid)};enter();
        check("GPD preserve preexisting hidden game entry without claiming it",g_msiNativeForegroundLease.owned==std::vector<std::wstring>{U2W(familyXusb)});
        leave();check("GPD return never removes inherited game entry",hidden==std::vector<std::wstring>{U2W(familyHid)} && cycles.empty());
        configureFamily(rog);enter();const auto hidBeforeSuspend=gameRefreshes.size(),xusbBeforeSuspend=xusbRefreshes.size();
        msiNativeForegroundPowerEvent(PBT_APMSUSPEND);msiNativeForegroundHandleWork();
        check("GPD suspend returns configuration without another game-node refresh",hidden.empty() && !g_msiNativeForegroundLease.active && gameRefreshes.size()==hidBeforeSuspend && xusbRefreshes.size()==xusbBeforeSuspend && cycles.empty());

        configureFamily(rog);familyXusbResult=1;enter();
        check("GPD pending XUSB node retains same helper and unfinished refresh series",g_msiNativeForegroundCyclePending && g_msiNativeForegroundLease.refreshSeriesActive && gameRefreshes.size()==1 && xusbRefreshes.size()==1 && cycles.empty());
        for(unsigned repeat=0;repeat<20;++repeat)msiNativeForegroundHandleWork();
        check("GPD live refresh is not replaced or repeated",gameRefreshes.size()==1 && xusbRefreshes.size()==1 && cycles.empty());
        g_realStickTest.virtualTargetPersona="steamdeck";g_realStickTest.virtualTargetEnabled=true;
        check("GPD virtual handoff first returns config then waits for same node helper",!msiNativeForegroundBeforeVirtualWork("persona-transition") && hidden.empty() && g_msiNativeForegroundCyclePending);
        familyXusbResult=0;pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        check("GPD terminal node helper permits original virtual reason without port reset",!g_msiNativeForegroundLease.active && virtualJobs==std::vector<std::string>{"persona-transition"} && cycles.empty());

        configureFamily(rog);enter();currentInventoryComplete=false;leave();
        const auto failedPlanInventories=inventories;
        for(unsigned repeat=0;repeat<100;++repeat)msiNativeForegroundHandleWork();
        check("GPD failed return inventory is bounded on the same foreground edge",hidden.empty() && g_msiNativeForegroundLease.configurationReturned && g_msiNativeForegroundLease.refreshFailed && inventories==failedPlanInventories && cycles.empty());
        g_realStickTest.virtualTargetPersona="steamdeck";g_realStickTest.virtualTargetEnabled=true;
        check("GPD unverified return plan can yield only after own config is proven returned",msiNativeForegroundBeforeVirtualWork("persona-transition") && !g_msiNativeForegroundLease.active);

        configureFamily(rog);gameRefreshResult=1;enter();familyLatePresent=true;
        returned=familySource();returned.deviceInstanceId=familyLateHid;msiNativeForegroundObserveSource(returned,63);msiNativeForegroundHandleWork();
        check("GPD interface arrival waits behind existing refresh series",gameRefreshes.size()==1 && xusbRefreshes.empty() && g_msiNativeForegroundLease.pendingGameSources.size()==1);
        gameRefreshResult=0;pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();msiNativeForegroundHandleWork();
        check("GPD completed series consumes queued late interface instead of losing its event",hidden.size()==3 && gameRefreshes.size()==2 && xusbRefreshes.size()==1 && cycles.empty());leave();

        configureFamily(rog);gameRefreshResult=2;
        // Only this GPD positive supplies terminal facts, from the actual IO leaf
        // on every failed invocation, including an inverse refresh attempt.
        if(!rog)gameRefreshTerminalDiagnostic={{"transport","delete-on-close-stdout"},{"state","record-accepted"},
            {"scope","helper-self-reported-existing-call-facts"},{"hardwareSuccessProven",false},
            {"reportedFacts",{{"Schema",1},{"Kind","ymcc.gameRefresh.failure"},{"Result",6},{"Stage","disable"},{"Xusb",false},
                {"PrepareLocateResult",0U},{"CurrentLocateResult",0U},{"SameNode",true},
                {"DisableCallEntered",true},{"DisableResult",23U},{"EnableCallEntered",false},{"EnableResult",nullptr},
                {"CompensationChecked",false},{"CompensationAttempted",false},{"CompensationEnableResult",nullptr},
                {"ExceptionType","System.InvalidOperationException"},{"ExceptionHResult",-2146233079}}}};
        enter();
        check("GPD failed node refresh returns private config without root-cycle fallback",hidden.empty() && g_msiNativeForegroundLease.configurationReturned && g_msiNativeForegroundLease.refreshFailed && cycles.empty());
        g_realStickTest.virtualTargetPersona="steamdeck";g_realStickTest.virtualTargetEnabled=true;
        check("GPD terminal failed refresh can hand back proven config without claiming external reset",msiNativeForegroundBeforeVirtualWork("persona-transition") && !g_msiNativeForegroundLease.active && cycles.empty());
        if(!rog)check("GPD terminal-failure positive consumes explicit failed Disable facts from every game refresh leaf",
            gameRefreshResult==2&&gameRefreshTerminalDiagnosticWrites>0&&
            gameRefreshTerminalDiagnosticWrites==gameRefreshes.size()&&!gameRefreshTerminalDiagnostic.is_null());

        configureFamily(rog);unrelatedMsiSource=true;enter();
        check("GPD native entry is independent of an unrelated MSI DInput controller",g_msiNativeForegroundLease.active && hidden.size()==2 && gameRefreshes.size()==1 && xusbRefreshes.size()==1);
        check("GPD native shielding never adopts another family's physical path",std::none_of(hidden.begin(),hidden.end(),[](const auto& path){return path.find(L"VID_0DB0")!=std::wstring::npos;}) && cycles.empty());leave();
        configureFamily(rog);enter();familyLatePresent=true;unrelatedMsiSource=true;
        returned=familySource();returned.deviceInstanceId=familyLateHid;msiNativeForegroundObserveSource(returned,64);msiNativeForegroundHandleWork();
        check("GPD late-game coverage is independent of unrelated MSI mode",hidden.size()==3 && gameRefreshes.size()==2 && xusbRefreshes.size()==1 && cycles.empty());leave();

        configureFamily(rog);g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="elite";
        HidHideVisibilitySnapshot virtualBefore;virtualBefore.valid=true;virtualBefore.cloaking=true;virtualBefore.inverseRaw="off";
        const auto virtualTargets=hidHideVirtualPhysicalTargets(familySource(),virtualBefore,1,"offline-regression");
        check(rog?"ROG virtual physical journal plan includes independent MI_05 XUSB node":"GPD virtual physical journal plan retains actual XUSB root",
            std::find(virtualTargets.begin(),virtualTargets.end(),familyXusb)!=virtualTargets.end() && std::find(virtualTargets.begin(),virtualTargets.end(),familyHid)!=virtualTargets.end());
        check("GPD virtual target planning performs no visibility write or physical refresh",writes.empty() && cycles.empty() && gameRefreshes.empty() && xusbRefreshes.empty() && !g_msiNativeForegroundLease.active);
        familyLatePresent=true;const auto expandedVirtual=hidHideVirtualPhysicalTargets(familySource(),virtualBefore,1,"offline-regression");
        check("GPD virtual shielding includes other current same-root game collection",std::find(expandedVirtual.begin(),expandedVirtual.end(),familyLateHid)!=expandedVirtual.end() && std::find(expandedVirtual.begin(),expandedVirtual.end(),"HID\\KEYBOARD")==expandedVirtual.end());
        currentInventoryComplete=false;
        check("GPD partial inventory cannot expand existing virtual physical target policy",hidHideVirtualPhysicalTargets(familySource(),virtualBefore,1,"offline-regression")==hidHidePhysicalTargets(familySource()));
        currentInventoryComplete=true;
        check("GPD multiple sources cannot widen virtual physical targets",hidHideVirtualPhysicalTargets(familySource(),virtualBefore,2,"offline-regression")==hidHidePhysicalTargets(familySource()));
        virtualBefore.inverseRaw="unknown";
        check("GPD unknown inverse policy cannot widen virtual targets",hidHideVirtualPhysicalTargets(familySource(),virtualBefore,1,"offline-regression")==hidHidePhysicalTargets(familySource()));
    }

    // GPD async series: launch/poll the real leaf via existing IO seams.
    // MSI/GPD keep their original gates; both ROG PIDs use the root route below.
    auto beginPendingGpdSeries=[&](bool restoring,bool lastLeaf){
        configureFamily(false);familyLatePresent=true;
        if(restoring)enter();
        const auto gameRefresh=g_msiNativeForegroundTestIo.gameRefresh;
        g_msiNativeForegroundTestIo.gameRefresh=[&,gameRefresh,lastLeaf](const HidHidePhysicalIdentity& value,const std::wstring& position){
            const int result=gameRefresh(value,position);
            return !lastLeaf && value.deviceInstanceId==familyLateHid?1:result;
        };
        familyXusbResult=lastLeaf?1:0;
        if(restoring)leave();else enter();
        g_msiNativeForegroundTestIo.gameRefresh=gameRefresh;familyXusbResult=0;
    };
    for(const bool restoring:{false,true})for(const bool lastLeaf:{false,true})for(const int terminal:{0,2,3}){
        // 3 is an unrecognized terminal result: never an acceptance receipt.
        beginPendingGpdSeries(restoring,lastLeaf);auto& s=g_msiNativeForegroundLease;
        const auto cursor=s.nextRefreshTarget,total=s.refreshTargets.size();
        const auto refreshes=gameRefreshes.size()+xusbRefreshes.size();
        const auto planInventories=inventories,planXusbInventories=xusbInventories;
        const auto visible=hidden,owned=s.owned;const auto writeCount=writes.size();
        const auto label=std::string("GPD async ")+(restoring?"restore ":"hide ")+(lastLeaf?"last ":"middle ")+
            (terminal==0?"accepted":terminal==2?"failed":"unknown-terminal");
        pollResult=-1;const int live=msiNativeForegroundPollCycleLocked();
        const int waiting=nativeForegroundRefreshLocked(restoring);
        check((label+" live/unknown poll cannot complete or replace the leaf").c_str(),
            live==-1&&waiting==1&&s.profile==Profile::Gpd&&s.refreshSeriesActive&&!s.cycleAccepted&&
            s.syntheticCycle&&g_msiNativeForegroundCyclePending&&total==3&&cursor==(lastLeaf?3u:2u)&&
            s.nextRefreshTarget==cursor&&s.helperGameTarget==(lastLeaf?familyXusb:familyLateHid)&&
            gameRefreshes.size()+xusbRefreshes.size()==refreshes&&cycles.empty()&&polls==1);
        pollResult=terminal;const int polled=msiNativeForegroundPollCycleLocked();
        check((label+" terminal receipt belongs to the same launched leaf").c_str(),
            polled==terminal&&!g_msiNativeForegroundCyclePending&&!s.syntheticCycle&&s.refreshSeriesActive&&
            s.cycleAccepted==(terminal==0)&&s.helperExitCode==DWORD(terminal==0?0:6)&&
            s.nextRefreshTarget==cursor&&s.helperGameTarget==(lastLeaf?familyXusb:familyLateHid)&&polls==2);
        if(restoring&&terminal!=0)g_msiNativeForegroundEdge.fetch_add(1);
        const auto edge=g_msiNativeForegroundEdge.load();
        const int continued=nativeForegroundRefreshLocked(restoring);
        check((label+" same direction requires acceptance before advancing or exhausting").c_str(),
            continued==(terminal==0?0:2)&&!s.refreshSeriesActive&&s.cycleAccepted==(terminal==0)&&
            !g_msiNativeForegroundCyclePending&&s.nextRefreshTarget==(terminal==0?total:cursor)&&
            gameRefreshes.size()+xusbRefreshes.size()==refreshes+((terminal==0&&!lastLeaf)?1u:0u)&&
            inventories==planInventories&&xusbInventories==planXusbInventories&&
            hidden==visible&&s.owned==owned&&writes.size()==writeCount&&cycles.empty()&&polls==2&&
            s.refreshPlanAttemptEdge==edge&&s.refreshPlanForRestore==restoring);
    }
    for(const bool lastLeaf:{false,true})for(const int terminal:{2,3}){
        beginPendingGpdSeries(false,lastLeaf);pollResult=terminal;
        const int polled=msiNativeForegroundPollCycleLocked();
        const auto gameCount=gameRefreshes.size(),xusbCount=xusbRefreshes.size();
        const bool restored=msiNativeForegroundRestoreLocked("gpd-async-series-opposite-direction");
        check((std::string("GPD async ")+(lastLeaf?"last ":"middle ")+(terminal==2?"failed":"unknown-terminal")+
            " hide still permits the existing opposite-direction restore").c_str(),
            polled==terminal&&restored&&hidden.empty()&&!g_msiNativeForegroundLease.active&&
            !g_msiNativeForegroundCyclePending&&gameRefreshes.size()==gameCount+2&&
            xusbRefreshes.size()==xusbCount+1&&cycles.empty()&&polls==1);
    }

    // VC-GPD-NATIVE-VIRTUAL-HANDOFF-20261025-R1: extend the same production-TU
    // fixture. The real native entry creates the donor; only the accepted
    // transaction readback/journal is synthesized at its existing IO boundary.
    // CR03 reservations below model the already-completed physical-return
    // consumer boundary; this header does not prove durable writes/re-hide.
    // No carried pre-adoption and no replacement lifecycle implementation.
    const std::wstring handoffForeign=L"HID\\FOREIGN-PREHIDDEN\\OTHER-PORT";
    auto admitHandoff=[&](){
        g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="elite";
        return g_virtualStartProtection.admit("elite",inputHostStartProtectionNow()).requestId;
    };
    auto holdHandoff=[&](){
        std::lock_guard hostLock(g_inputHostMx);std::lock_guard leaseLock(g_msiNativeForegroundMx);
        return msiNativeForegroundHoldForVirtualLocked("offline-original-virtual-work");
    };
    auto acceptHandoff=[&](const HidHideVisibilitySnapshot& after){
        std::lock_guard hostLock(g_inputHostMx);return msiNativeForegroundAcceptVirtualJournal(after);
    };
    auto finishHandoff=[&](uint64_t ticket,bool continuation){
        std::lock_guard hostLock(g_inputHostMx);msiNativeForegroundVirtualStartFinishedLocked(ticket,continuation);
    };
    auto journalReadback=[&](uint64_t ticket,bool reserveOwned=true){
        g_inputHostStartProtectionBoundTicket=ticket;
        auto& journal=g_hidHideVisibilityJournal;journal=HidHideVisibilityJournal{};
        journal.active=true;journal.transactionId="offline-original-virtual-hide";
        journal.physical=familySource();journal.physicalSources={journal.physical};
        // The original apply consumer has already reserved/reasserted these paths.
        if(reserveOwned)journal.hiddenByUs=g_msiNativeForegroundLease.owned;
        journal.admittedTick=inputHostStartProtectionNow();
        HidHideVisibilitySnapshot after;
        (void)msiNativeForegroundSnapshot(after);journal.before=after;
        return after;
    };
    auto noUnhide=[&](){return std::none_of(writes.begin(),writes.end(),[](const auto& write){return !write.second;});};
    auto noCarried=[&](){const auto carried=hidHideCarriedSnapshot();return !carried.active&&carried.ownedTargets.empty();};
    auto refreshCount=[&](){return gameRefreshes.size()+xusbRefreshes.size()+cycles.size();};

    for(const int terminal:{0,2}){
        configureFamily(false);familyLatePresent=true;hidden={handoffForeign,U2W(familyLateHid)};
        gameRefreshResult=1;enter();
        const auto donor=g_msiNativeForegroundLease.owned;
        const auto preservedHidden=hidden;const auto writeCount=writes.size(),refreshes=refreshCount();
        const auto ticket=admitHandoff();
        check("GPD pending handoff starts with actual private donor and a live helper",
            ticket&&g_msiNativeForegroundLease.active&&g_msiNativeForegroundCyclePending&&donor.size()==2&&
            !hidHideContainsPath(donor,familyLateHid)&&!hidHideContainsPath(donor,W2U(handoffForeign)));
        check("GPD pending helper parks original virtual work without unhide",
            !msiNativeForegroundBeforeVirtualWork("persona-transition")&&
            g_msiNativeForegroundLease.virtualHandoffHeld&&msiNativeForegroundVirtualHandoffRequired(ticket)&&
            !msiNativeForegroundVirtualHandoffRequired(ticket+1)&&hidden==preservedHidden&&writes.size()==writeCount&&noUnhide());
        (void)msiNativeForegroundBeforeVirtualWork("persona-transition");
        (void)msiNativeForegroundBeforeVirtualWork("settings-changed");
        check("GPD parked work is deduplicated under the original native owner",
            g_msiNativeForegroundLease.deferredVirtualWork==std::vector<std::string>({"persona-transition","settings-changed"})&&
            virtualJobs.empty()&&noCarried()&&!g_hidHideVisibilityJournal.active);
        auto pendingAfter=journalReadback(ticket,false);
        check("GPD live helper cannot transfer donor into a premature virtual journal",
            !acceptHandoff(pendingAfter)&&g_msiNativeForegroundLease.owned==donor&&
            g_hidHideVisibilityJournal.hiddenByUs.empty()&&hidden==preservedHidden);
        g_hidHideVisibilityJournal=HidHideVisibilityJournal{};
        ui=false;msiNativeForegroundUiEvent();msiNativeForegroundHandleWork();
        msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        check("GPD pending helper and focus loss retain hidden donor without polling replacement",
            polls==1&&g_msiNativeForegroundCyclePending&&g_msiNativeForegroundLease.active&&
            !g_msiNativeForegroundLease.configurationReturned&&virtualJobs.empty()&&hidden==preservedHidden&&
            writes.size()==writeCount&&refreshCount()==refreshes&&cloakWrites==0);
        gameRefreshResult=0;pollResult=terminal;msiNativeForegroundMaintenance();
        check("GPD same helper terminal receipt queues native owner before virtual replay",
            polls==2&&!g_msiNativeForegroundCyclePending&&virtualJobs.empty()&&
            g_msiNativeForegroundLease.helperExitCode==DWORD(terminal==0?0:6)&&hidden==preservedHidden);
        msiNativeForegroundHandleWork();msiNativeForegroundHandleWork();
        check(terminal==0?"GPD successful terminal helper preserves hide and replays parked work once":
            "GPD failed terminal helper preserves hide and replays parked work once",
            g_msiNativeForegroundLease.active&&g_msiNativeForegroundLease.virtualHandoffHeld&&
            !g_msiNativeForegroundLease.configurationReturned&&g_msiNativeForegroundLease.owned==donor&&
            virtualJobs==std::vector<std::string>({"persona-transition","settings-changed"})&&
            g_msiNativeForegroundLease.deferredVirtualWork.empty()&&hidden==preservedHidden&&
            writes.size()==writeCount&&refreshCount()==refreshes&&noUnhide()&&noCarried());
        check("GPD replay admits same virtual route while source-pending still requires physical hide",
            msiNativeForegroundBeforeVirtualWork("persona-transition")&&msiNativeForegroundVirtualHandoffRequired(ticket)&&
            !g_inputHostProcess&&!g_hidHideVisibilityJournal.active);
        const auto after=journalReadback(ticket);
        // Complete reservations must survive donor consumption and repeated accept.
        check("GPD accepts fully reserved journal and readback before releasing native donor",
            acceptHandoff(after)&&!g_msiNativeForegroundLease.active&&
            g_msiNativeForegroundLease.owned.empty()&&!msiNativeForegroundVirtualHandoffRequired(ticket)&&
            g_hidHideVisibilityJournal.hiddenByUs.size()==donor.size()&&
            std::all_of(donor.begin(),donor.end(),[&](const auto& path){return hidHideContainsPath(g_hidHideVisibilityJournal.hiddenByUs,W2U(path));}));
        const auto accepted=g_hidHideVisibilityJournal.hiddenByUs;
        check("GPD foreign prehidden same-root and other-port paths stay hidden and unclaimed",
            hidden==preservedHidden&&hidHideContainsPath(hidden,familyLateHid)&&hidHideContainsPath(hidden,W2U(handoffForeign))&&
            !hidHideContainsPath(accepted,familyLateHid)&&!hidHideContainsPath(accepted,W2U(handoffForeign))&&noCarried());
        const bool repeated=acceptHandoff(after);finishHandoff(ticket,false);msiNativeForegroundHandleWork();
        check("GPD repeated accept and Start completion cannot claim twice or refresh",
            repeated&&g_hidHideVisibilityJournal.hiddenByUs==accepted&&hidden==preservedHidden&&
            writes.size()==writeCount&&refreshCount()==refreshes&&cloakWrites==0&&noUnhide()&&virtualJobs.size()==2);
    }

    configureFamily(false);familyLatePresent=true;hidden={handoffForeign};enter();
    const auto allOwned=g_msiNativeForegroundLease.owned;const auto allHidden=hidden;
    const auto allWrites=writes.size(),allRefreshes=refreshCount();const auto verifyingTicket=admitHandoff();
    const bool verifying=g_virtualStartProtection.beginVerification(verifyingTicket,"success",inputHostStartProtectionNow());
    check("GPD original verifying R3 request can retain the complete native donor",
        verifying&&allOwned.size()==3&&holdHandoff()&&msiNativeForegroundVirtualHandoffRequired(verifyingTicket));
    const auto verifyingAfter=journalReadback(verifyingTicket);
    check("GPD verifying handoff consumes reservations for root and every owned game collection",
        acceptHandoff(verifyingAfter)&&g_hidHideVisibilityJournal.hiddenByUs==allOwned&&hidden==allHidden&&
        writes.size()==allWrites&&refreshCount()==allRefreshes&&noUnhide()&&noCarried());

    const char* holdRejections[]={"no R3 request","virtual intent disabled","persona mismatch","existing Host",
        "existing virtual journal","power drift","location drift","cloak changed","private config returned",
        "incomplete selected paths","empty owned donor","restore pending","power not ready","terminal R3 request"};
    for(unsigned scenario=0;scenario<std::size(holdRejections);++scenario){
        configureFamily(false);enter();const auto ticket=admitHandoff();
        if(scenario==0){g_virtualStartProtection.~VirtualStartProtection();new (&g_virtualStartProtection) ymcc::VirtualStartProtection();}
        if(scenario==1)g_realStickTest.virtualTargetEnabled=false;
        if(scenario==2)g_realStickTest.virtualTargetPersona="steamdeck";
        if(scenario==3)g_inputHostProcess=reinterpret_cast<HANDLE>(static_cast<uintptr_t>(1));
        if(scenario==4)g_hidHideVisibilityJournal.active=true;
        if(scenario==5)g_powerGeneration.fetch_add(1);
        if(scenario==6)g_msiForegroundTestIo.locations=[&](const std::string&){return std::vector<std::wstring>{location+L"#OTHER-PORT"};};
        if(scenario==7)g_msiNativeForegroundLease.cloakChanged=true;
        if(scenario==8)g_msiNativeForegroundLease.configurationReturned=true;
        if(scenario==9)g_msiNativeForegroundLease.diagnosticSelectedPathsComplete=false;
        if(scenario==10)g_msiNativeForegroundLease.owned.clear();
        if(scenario==11)g_msiNativeForegroundLease.restorePending=true;
        if(scenario==12)g_inputReady=false;
        if(scenario==13)(void)g_virtualStartProtection.finish(ticket,"failure",inputHostStartProtectionNow());
        const auto beforeHidden=hidden;const auto beforeWrites=writes.size(),beforeRefreshes=refreshCount();
        check((std::string("GPD initial hold refuses ")+holdRejections[scenario]).c_str(),
            !holdHandoff()&&!g_msiNativeForegroundLease.virtualHandoffHeld&&hidden==beforeHidden&&
            writes.size()==beforeWrites&&refreshCount()==beforeRefreshes&&noCarried());
        g_inputHostProcess=nullptr; // Sentinel is never passed to real process IO.
    }

    const char* acceptRejections[]={"root drift","multiple physical sources","unresolved source","virtual source",
        "foreign vendor source","location drift","power drift","R3 request drift","Start bound-ticket drift",
        "invalid after snapshot","missing owned readback","cloak off","inverse on","reader exemption missing",
        "inactive journal","missing physical source","R3 request expired","unbound Start ticket","missing owned reservation"};
    for(unsigned scenario=0;scenario<std::size(acceptRejections);++scenario){
        configureFamily(false);hidden={handoffForeign};enter();const auto ticket=admitHandoff();
        const bool held=holdHandoff();const auto donor=g_msiNativeForegroundLease.owned;bool driftEstablished=true;
        auto after=journalReadback(ticket);auto& journal=g_hidHideVisibilityJournal;
        if(scenario==0){journal.physical.baseContainerDeviceInstanceId+="-OTHER";journal.physicalSources={journal.physical};}
        if(scenario==1)journal.physicalSources.push_back(journal.physical);
        if(scenario==2){journal.physical.resolved=false;journal.physicalSources={journal.physical};}
        if(scenario==3){journal.physical.deviceInstanceId="HID\\VIGEM\\VIRTUAL";journal.physicalSources={journal.physical};}
        if(scenario==4){journal.physical.vendorId=0x0db0;journal.physicalSources={journal.physical};}
        if(scenario==5)g_msiForegroundTestIo.locations=[&](const std::string&){return std::vector<std::wstring>{location+L"#OTHER-PORT"};};
        if(scenario==6)g_powerGeneration.fetch_add(1);
        if(scenario==7){const auto later=inputHostStartProtectionNow()+ymcc::VirtualStartProtection::maxMs;
            const auto replacement=g_virtualStartProtection.admit("elite",later);
            driftEstablished=replacement.accepted&&replacement.requestId!=ticket;}
        if(scenario==8)g_inputHostStartProtectionBoundTicket=ticket+1;
        if(scenario==9)after.valid=false;
        if(scenario==10&&!donor.empty())after.hidden.erase(std::remove(after.hidden.begin(),after.hidden.end(),donor.back()),after.hidden.end());
        if(scenario==11)after.cloaking=false;
        if(scenario==12)after.inverseRaw="on";
        if(scenario==13)after.applications.clear();
        if(scenario==14)journal.active=false;
        if(scenario==15)journal.physicalSources.clear();
        if(scenario==16)(void)g_virtualStartProtection.view(inputHostStartProtectionNow()+ymcc::VirtualStartProtection::maxMs);
        if(scenario==17)g_inputHostStartProtectionBoundTicket=0;
        if(scenario==18&&!donor.empty())journal.hiddenByUs.erase(std::remove(journal.hiddenByUs.begin(),journal.hiddenByUs.end(),donor.back()),journal.hiddenByUs.end());
        const auto beforeReservations=journal.hiddenByUs;
        const auto beforeHidden=hidden;const auto beforeWrites=writes.size(),beforeRefreshes=refreshCount();
        check((std::string("GPD journal refuses ")+acceptRejections[scenario]).c_str(),
            held&&driftEstablished&&!acceptHandoff(after)&&g_msiNativeForegroundLease.active&&
            g_msiNativeForegroundLease.owned==donor&&journal.hiddenByUs==beforeReservations&&hidden==beforeHidden&&
            writes.size()==beforeWrites&&refreshCount()==beforeRefreshes&&noUnhide()&&noCarried());
    }

    // VC-WIN5-NATIVE-OWNED-SET-R3: production proof consumer only. The fixture
    // supplies the current recipient journal; durable persistence and interrupted
    // Apply are covered by their original consumers, not asserted by this header.
    auto nativeOwnedSnapshot=[&](std::vector<std::string>& owned,HidHideVisibilitySnapshot& baseline){
        std::lock_guard hostLock(g_inputHostMx);
        return msiNativeForegroundNativeHandoffSnapshot(owned,baseline); // Acquires its own lease lock.
    };
    auto sameProofBaseline=[](const HidHideVisibilitySnapshot& a,const HidHideVisibilitySnapshot& b){
        return a.valid==b.valid&&a.cloaking==b.cloaking&&a.hidden==b.hidden&&a.applications==b.applications&&
            a.cloakRaw==b.cloakRaw&&a.hiddenRaw==b.hiddenRaw&&a.applicationsRaw==b.applicationsRaw&&a.inverseRaw==b.inverseRaw;
    };
    auto proofSentinel=[](){
        HidHideVisibilitySnapshot value;value.valid=true;value.cloaking=false;
        value.hidden={L"HID\\OUTPUT-SENTINEL"};value.applications={L"C:\\OUTPUT-SENTINEL.exe"};
        value.cloakRaw="sentinel-cloak";value.hiddenRaw="sentinel-hidden";
        value.applicationsRaw="sentinel-applications";value.inverseRaw="sentinel-inverse";return value;
    };
    const std::vector<std::string> proofOwnedSentinel={"OUTPUT-SENTINEL-A","OUTPUT-SENTINEL-B"};
    for(const bool verifyingPhase:{false,true})for(const int terminal:{0,2}){
        configureFamily(false);familyLatePresent=true;hidden={handoffForeign};gameRefreshResult=1;enter();
        const auto ticket=admitHandoff();const bool held=holdHandoff();
        (void)journalReadback(ticket,false); // Recipient authority only; no reservation/persistence claim.
        pollResult=terminal;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        const bool phaseReady=!verifyingPhase||g_virtualStartProtection.beginVerification(ticket,"success",inputHostStartProtectionNow());
        const auto donor=g_msiNativeForegroundLease.owned;const auto original=g_msiNativeForegroundLease.before;
        std::vector<std::string> expected;for(const auto& path:donor)expected.push_back(W2U(path));
        const auto beforeHidden=hidden;const auto beforeWrites=writes.size(),beforeRefreshes=refreshCount();
        const auto beforeReads=reads,beforeDiscoveries=discoveries;
        auto owned=proofOwnedSentinel;auto baseline=proofSentinel();
        const bool proven=nativeOwnedSnapshot(owned,baseline);
        check("GPD terminal helper proof exports complete original owned set and baseline in pending/verifying R3",
            held&&phaseReady&&proven&&donor.size()==3&&owned==expected&&sameProofBaseline(baseline,original)&&
            original.valid&&std::none_of(donor.begin(),donor.end(),[&](const auto& path){return hidHideContainsPath(original.hidden,W2U(path));})&&
            !hidHideContainsPath(donor,W2U(handoffForeign))&&baseline.hidden==std::vector<std::wstring>{handoffForeign}&&
            !g_msiNativeForegroundCyclePending&&g_msiNativeForegroundLease.helperExitCode==DWORD(terminal==0?0:6));
        const bool repeated=nativeOwnedSnapshot(owned,baseline);
        check("GPD complete-set proof repeats without consuming donor or mutating visibility/journal",
            repeated&&owned==expected&&sameProofBaseline(baseline,original)&&g_msiNativeForegroundLease.active&&
            g_msiNativeForegroundLease.owned==donor&&msiNativeForegroundVirtualHandoffRequired(ticket)&&
            g_hidHideVisibilityJournal.hiddenByUs.empty()&&hidden==beforeHidden&&writes.size()==beforeWrites&&
            refreshCount()==beforeRefreshes&&reads==beforeReads&&discoveries==beforeDiscoveries&&noCarried()&&noUnhide());
    }

    const char* proofRejections[]={"pending original helper","stale bound ticket","missing bound ticket",
        "stale R3 request","recipient root drift","power drift","location drift","own path in original baseline",
        "duplicate owned path","case-alias duplicate owned path","more than sixteen owned paths","virtual owned target",
        "invalid original baseline","source-pending absent journal","source-pending empty source set",
        "nonunique physical source","unresolved physical source","expired original request","unheld native donor",
        "private configuration returned","changed original cloak","empty owned target","empty owned set",
        "terminal original request","disabled virtual intent","incomplete selected paths"};
    for(unsigned scenario=0;scenario<std::size(proofRejections);++scenario){
        configureFamily(false);familyLatePresent=true;hidden={handoffForeign};
        if(scenario==0)gameRefreshResult=1;
        enter();const auto ticket=admitHandoff();const bool held=holdHandoff();
        (void)journalReadback(ticket,false);
        auto& lease=g_msiNativeForegroundLease;auto& journal=g_hidHideVisibilityJournal;
        bool mutationReady=true;
        if(scenario==1)g_inputHostStartProtectionBoundTicket=ticket+1;
        if(scenario==2)g_inputHostStartProtectionBoundTicket=0;
        if(scenario==3){const auto replacement=g_virtualStartProtection.admit("elite",inputHostStartProtectionNow()+ymcc::VirtualStartProtection::maxMs);
            mutationReady=replacement.accepted&&replacement.requestId!=ticket;}
        if(scenario==4){journal.physical.baseContainerDeviceInstanceId+="-OTHER-ROOT";journal.physicalSources={journal.physical};}
        if(scenario==5)g_powerGeneration.fetch_add(1);
        if(scenario==6)g_msiForegroundTestIo.locations=[&](const std::string&){return std::vector<std::wstring>{location+L"#OTHER-PORT"};};
        if(scenario==7){mutationReady=!lease.owned.empty();if(mutationReady)lease.before.hidden.push_back(lease.owned.back());}
        if(scenario==8){mutationReady=!lease.owned.empty();if(mutationReady)lease.owned.push_back(lease.owned.front());}
        if(scenario==9){mutationReady=!lease.owned.empty();if(mutationReady)lease.owned.push_back(U2W(ascii_lower(W2U(lease.owned.front()))));}
        if(scenario==10){for(unsigned index=0;lease.owned.size()<17;++index)lease.owned.push_back(U2W(familyLateHid+"-OWNED-"+std::to_string(index)));}
        if(scenario==11)lease.owned.push_back(L"HID\\VIGEM\\VIRTUAL");
        if(scenario==12)lease.before.valid=false;
        if(scenario==13)journal=HidHideVisibilityJournal{};
        if(scenario==14)journal.physicalSources.clear();
        if(scenario==15)journal.physicalSources.push_back(journal.physical);
        if(scenario==16){journal.physical.resolved=false;journal.physicalSources={journal.physical};}
        if(scenario==17)mutationReady=g_virtualStartProtection.view(inputHostStartProtectionNow()+ymcc::VirtualStartProtection::maxMs).phase=="expired";
        if(scenario==18)lease.virtualHandoffHeld=false;
        if(scenario==19)lease.configurationReturned=true;
        if(scenario==20)lease.cloakChanged=true;
        if(scenario==21)lease.owned.push_back(L"");
        if(scenario==22)lease.owned.clear();
        if(scenario==23)mutationReady=g_virtualStartProtection.finish(ticket,"failure",inputHostStartProtectionNow());
        if(scenario==24)g_realStickTest.virtualTargetEnabled=false;
        if(scenario==25)lease.diagnosticSelectedPathsComplete=false;
        const auto donor=lease.owned;const auto original=lease.before;const auto beforeHidden=hidden;
        const auto beforeWrites=writes.size(),beforeRefreshes=refreshCount();const auto beforeReads=reads;
        auto owned=proofOwnedSentinel;auto baseline=proofSentinel();const auto sentinelBaseline=baseline;
        const bool proven=nativeOwnedSnapshot(owned,baseline);
        check((std::string("GPD complete-set proof refuses ")+proofRejections[scenario]+" without partial outputs").c_str(),
            held&&mutationReady&&!proven&&owned==proofOwnedSentinel&&sameProofBaseline(baseline,sentinelBaseline)&&
            lease.active&&lease.owned==donor&&sameProofBaseline(lease.before,original)&&
            journal.hiddenByUs.empty()&&hidden==beforeHidden&&writes.size()==beforeWrites&&refreshCount()==beforeRefreshes&&
            reads==beforeReads&&noCarried()&&noUnhide());
    }

    for(const bool rog:{true,false}){
        configureFamily(rog);
        if(!rog){ // Reuse family IO with the original MSI native identity and port-cycle leaf.
            g_machineIdentity.family=YmccFamily::MsiClaw;g_machineIdentity.manufacturer="MICRO-STAR INTERNATIONAL CO., LTD.";
            g_machineIdentity.product="MS-1T91";familyVendor=0x0db0;familyProduct=0x1901;
            familyRoot=root;familyHid="HID\\VID_0DB0&PID_1901&IG_01\\PHYSICAL";familyXusb=xusbId;
            xusbInventory.interfaces.front().instanceId=familyXusb;xusbInventory.interfaces.front().ancestorRoot=familyRoot;
        }
        enter();const auto ticket=admitHandoff();const bool refused=!holdHandoff();
        (void)journalReadback(ticket,false);const auto beforeHidden=hidden;const auto beforeWrites=writes.size(),beforeRefreshes=refreshCount();
        auto owned=proofOwnedSentinel;auto baseline=proofSentinel();const auto sentinelBaseline=baseline;
        const bool proven=nativeOwnedSnapshot(owned,baseline);
        const bool unchanged=!proven&&owned==proofOwnedSentinel&&sameProofBaseline(baseline,sentinelBaseline)&&
            hidden==beforeHidden&&writes.size()==beforeWrites&&refreshCount()==beforeRefreshes;
        g_hidHideVisibilityJournal=HidHideVisibilityJournal{};
        const bool originalReturn=msiNativeForegroundBeforeVirtualWork("persona-transition");
        check(rog?"ROG rejects GPD owned-set proof and keeps the same-root port-cycle return":
            "MSI rejects GPD owned-set proof and keeps original port-cycle return",
            refused&&unchanged&&originalReturn&&!g_msiNativeForegroundLease.active&&hidden.empty()&&noCarried()&&
            gameRefreshes.empty()&&xusbRefreshes.empty()&&cycles==std::vector<bool>({false,true}));
    }
    // End VC-WIN5-NATIVE-OWNED-SET-R3 proof consumer cases.
    for(const bool expired:{false,true}){
        configureFamily(false);hidden={handoffForeign};enter();const auto ticket=admitHandoff();
        const bool held=holdHandoff();const auto donor=g_msiNativeForegroundLease.owned;
        const auto beforeWrites=writes.size(),beforeRefreshes=refreshCount();
        finishHandoff(ticket+1,false);finishHandoff(ticket,true);
        check("GPD stale Start completion and original continuation retain donor without mutation",
            held&&g_msiNativeForegroundLease.active&&g_msiNativeForegroundLease.owned==donor&&
            msiNativeForegroundVirtualHandoffRequired(ticket)&&writes.size()==beforeWrites&&
            refreshCount()==beforeRefreshes&&noCarried()&&!g_hidHideVisibilityJournal.active);
        if(expired){
            const auto clock=inputHostStartProtectionNow();
            const auto deadline=clock+g_virtualStartProtection.view(clock).remainingMs;
            const auto ended=g_virtualStartProtection.view(deadline);
            check("GPD original 30-second R3 deadline expires without admitting a replacement",
                ended.requestId==ticket&&ended.phase=="expired"&&!ended.locked);
        }
        finishHandoff(ticket,expired); // An expired continuation cannot keep the donor.
        check(expired?"GPD expired Start returns native donor through original restore":
            "GPD early failed Start returns native donor through original restore",
            !g_msiNativeForegroundLease.active&&!msiNativeForegroundVirtualHandoffRequired(ticket)&&
            hidden==std::vector<std::wstring>{handoffForeign}&&writes.size()==beforeWrites+donor.size()&&
            std::all_of(writes.begin()+beforeWrites,writes.end(),[&](const auto& write){return !write.second&&hidHideContainsPath(donor,W2U(write.first));})&&
            gameRefreshes.size()==2&&xusbRefreshes.size()==2&&cycles.empty()&&noCarried()&&!g_hidHideVisibilityJournal.active);
        const auto returnedWrites=writes.size(),returnedRefreshes=refreshCount();finishHandoff(ticket,false);
        check("GPD completed Start cleanup never restores donor twice",
            writes.size()==returnedWrites&&refreshCount()==returnedRefreshes&&hidden==std::vector<std::wstring>{handoffForeign});
    }

    for(const bool powerDrift:{true,false}){
        configureFamily(false);hidden={handoffForeign};enter();const auto ticket=admitHandoff();
        const bool held=holdHandoff();const auto donor=g_msiNativeForegroundLease.owned;
        const auto beforeWrites=writes.size();bool drifted=false;
        if(powerDrift){g_powerGeneration.fetch_add(1);drifted=true;}
        else {const auto replacement=g_virtualStartProtection.admit("elite",inputHostStartProtectionNow()+ymcc::VirtualStartProtection::maxMs);
            drifted=replacement.accepted&&replacement.requestId!=ticket;}
        finishHandoff(ticket,true);
        check(powerDrift?"GPD continuation cannot retain donor across power drift":
            "GPD continuation cannot retain donor across request drift",
            held&&drifted&&!g_msiNativeForegroundLease.active&&msiNativeForegroundVirtualHandoffTicket()==0&&
            hidden==std::vector<std::wstring>{handoffForeign}&&writes.size()==beforeWrites+donor.size()&&
            std::all_of(writes.begin()+beforeWrites,writes.end(),[&](const auto& write){return !write.second&&hidHideContainsPath(donor,W2U(write.first));})&&
            !g_hidHideVisibilityJournal.active&&noCarried()&&cycles.empty());
    }

    // Replay the real Start's earliest persona guard, before payload/observer/
    // Host IO. Its outer NativeHandoffReturn must run even without RequestOutcome.
    for(const char* rejectedPersona:{"disabled","xbox360"}){
        configureFamily(false);hidden={handoffForeign};enter();const auto ticket=admitHandoff();
        const bool held=holdHandoff();const auto donor=g_msiNativeForegroundLease.owned;
        const auto beforeWrites=writes.size();const auto beforeEpoch=g_inputHostEpoch;
        const bool beforeHello=g_inputHostHello,beforePrepared=g_inputHostPrepared,beforeNeutral=g_inputHostNeutralized;
        const auto beforeObserverStarts=observerStarts;const auto beforeDeadline=g_inputHostSwitchRecoveryStartDeadline;
        const auto captured=msiNativeForegroundVirtualHandoffTicket();
        g_inputHostSwitchRecoveryStartDeadline=0;g_realStickTest.virtualTargetPersona=rejectedPersona;
        // Caller holds neither Host nor native mutex: exercise the production RAII lock order.
        const bool started=inputHostStart();
        g_inputHostSwitchRecoveryStartDeadline=beforeDeadline;
        check((std::string("GPD actual inputHostStart early rejection returns donor for ")+rejectedPersona).c_str(),
            held&&captured==ticket&&!started&&!g_msiNativeForegroundLease.active&&
            msiNativeForegroundVirtualHandoffTicket()==0&&hidden==std::vector<std::wstring>{handoffForeign}&&
            writes.size()==beforeWrites+donor.size()&&
            std::all_of(writes.begin()+beforeWrites,writes.end(),[&](const auto& write){return !write.second&&hidHideContainsPath(donor,W2U(write.first));})&&
            !g_inputHostProcess&&g_inputHostEpoch==beforeEpoch&&g_inputHostHello==beforeHello&&
            g_inputHostPrepared==beforePrepared&&g_inputHostNeutralized==beforeNeutral&&observerStarts==beforeObserverStarts&&
            g_inputHostStartProtectionBoundTicket==0&&!g_hidHideVisibilityJournal.active&&noCarried()&&
            gameRefreshes.size()==2&&xusbRefreshes.size()==2&&cycles.empty()&&virtualJobs.empty());
    }

    configureFamily(false);hidden={handoffForeign};gameRefreshResult=1;enter();
    const auto unfinishedTicket=admitHandoff();const bool unfinishedHeld=holdHandoff();finishHandoff(unfinishedTicket,false);
    check("GPD early Start failure returns config while original helper remains pending",
        unfinishedHeld&&hidden==std::vector<std::wstring>{handoffForeign}&&g_msiNativeForegroundLease.active&&
        g_msiNativeForegroundLease.configurationReturned&&g_msiNativeForegroundCyclePending&&
        gameRefreshes.size()==1&&xusbRefreshes.empty()&&cycles.empty()&&noCarried());
    gameRefreshResult=0;pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("GPD original helper terminal allows failed-Start restore to finish without new root cycle",
        !g_msiNativeForegroundLease.active&&!g_msiNativeForegroundCyclePending&&
        hidden==std::vector<std::wstring>{handoffForeign}&&xusbRefreshes.size()==1&&cycles.empty()&&noCarried());

    // R11: invoke the existing production owner after an actual configuration
    // return, with the inverse leaf deliberately left pending. The synthetic IO
    // boundary is not proof of a real child/Job retirement or hardware delivery.
    auto admitReturnedVirtual=[&](){
        g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="steamdeck";
        return g_virtualStartProtection.admit("steamdeck",inputHostStartProtectionNow()).requestId;
    };

    // Field 234938 / 002235: a new valid ON period does not inherit the old
    // donor's hiding, but may proceed after the exact writer and configuration
    // have REALLY returned. Advance only the coordinator's explicit test clock;
    // no 65s OS call, real process, device or elapsed-time claim is synthesized.
    for(const std::string nextPersona:{"steamdeck","dualsense-edge"})
    for(const unsigned terminal:{0U,1U,2U,3U}){
        configureFamily(false);hidden={handoffForeign};cloak=true;
        gameRefreshResult=0;familyXusbResult=1;enter();
        const auto oldTicket=admitReturnedVirtual();
        const auto oldView=g_virtualStartProtection.view(inputHostStartProtectionNow());
        const bool donorHeld=holdHandoff();
        const bool originalDeferred=!msiNativeForegroundBeforeVirtualWork("field-original-player-start");
        const auto advancedClock=inputHostStartProtectionNow()+oldView.remainingMs+1;
        const auto expired=g_virtualStartProtection.view(advancedClock);
        g_realStickTest.virtualTargetPersona=nextPersona;
        const auto next=g_virtualStartProtection.admit(nextPersona,advancedClock);
        const bool newDonorDenied=!holdHandoff();
        const bool nextDeferred=!msiNativeForegroundBeforeVirtualWork("field-current-player-start");
        const auto beforeGames=gameRefreshes.size(),beforeXusb=xusbRefreshes.size();
        const auto prefix=std::string("GPD returned old-donor/new-")+nextPersona+" terminal-"+std::to_string(terminal)+": ";
        check((prefix+"expired old ticket stays distinct; newer request cannot inherit donor").c_str(),
            oldTicket&&donorHeld&&originalDeferred&&expired.requestId==oldTicket&&expired.phase=="expired"&&
            !expired.locked&&next.accepted&&next.created&&next.requestId!=oldTicket&&newDonorDenied&&
            g_msiNativeForegroundLease.virtualHandoffHeld&&g_msiNativeForegroundLease.virtualHandoffRequest==oldTicket);
        check((prefix+"configuration returns but same live XUSB still blocks both requests").c_str(),
            nextDeferred&&g_msiNativeForegroundLease.active&&g_msiNativeForegroundLease.configurationReturned&&
            g_msiNativeForegroundCyclePending&&g_msiNativeForegroundLease.helperXusbTarget&&
            hidden==std::vector<std::wstring>{handoffForeign}&&virtualJobs.empty()&&
            beforeGames==1&&beforeXusb==1&&cycles.empty());
        for(unsigned repeat=0;repeat<4;++repeat)(void)msiNativeForegroundBeforeVirtualWork("field-current-player-start");
        check((prefix+"repeated current work neither replaces writer nor extends its ownership").c_str(),
            gameRefreshes.size()==beforeGames&&xusbRefreshes.size()==beforeXusb&&virtualJobs.empty()&&
            g_msiNativeForegroundCyclePending&&g_msiNativeForegroundLease.deferredVirtualWork==
                std::vector<std::string>{"field-original-player-start","field-current-player-start"});
        gameRefreshResult=1;familyXusbResult=1;pollResult=terminal==1?0:2;
        msiNativeForegroundMaintenance();seedReturnedGameFacts(terminal);
        check((prefix+"exact original writer reaches terminal boundary before continuation").c_str(),
            !g_msiNativeForegroundCyclePending&&!g_msiNativeForegroundLease.cycleProcess&&
            !g_msiNativeForegroundLease.nativeRefreshWriter&&g_msiNativeForegroundLease.active&&
            g_msiNativeForegroundLease.configurationReturned&&g_msiNativeForegroundLease.helperGameTarget==familyXusb);
        msiNativeForegroundHandleWork();
        if(terminal<2){
            check((prefix+"current ON releases already-returned lease without inverse refresh").c_str(),
                !g_msiNativeForegroundLease.active&&!g_msiNativeForegroundCyclePending&&
                gameRefreshes.size()==beforeGames&&xusbRefreshes.size()==beforeXusb&&cycles.empty()&&
                virtualJobs==std::vector<std::string>{"field-original-player-start","field-current-player-start"});
        }else{
            check((prefix+"unknown or Enable debt still retains original return owner").c_str(),
                g_msiNativeForegroundLease.active&&g_msiNativeForegroundCyclePending&&virtualJobs.empty()&&
                gameRefreshes.size()==beforeGames+1&&xusbRefreshes.size()==beforeXusb&&cycles.empty());
        }
        const auto finalView=g_virtualStartProtection.view(inputHostStartProtectionNow());
        check((prefix+"return does not change current ticket/persona/fallback or invent Host").c_str(),
            finalView.requestId==next.requestId&&finalView.persona==nextPersona&&finalView.phase=="pending"&&
            finalView.fallbackAttempts==0&&!g_inputHostProcess&&!g_hidHideVisibilityJournal.active&&
            noCarried()&&hidden==std::vector<std::wstring>{handoffForeign});
    }

    for(const bool originalXusb:{false,true})for(const unsigned terminal:{0U,1U}){
        configureFamily(false);hidden={handoffForeign};cloak=false;
        gameRefreshResult=originalXusb?0:1;familyXusbResult=originalXusb?1:0;enter();
        const auto donor=g_msiNativeForegroundLease.owned;
        const auto priorGames=gameRefreshes.size(),priorXusb=xusbRefreshes.size();
        const auto ticket=admitReturnedVirtual();
        const auto admitted=g_virtualStartProtection.view(inputHostStartProtectionNow());
        const bool deferred=!msiNativeForegroundBeforeVirtualWork("initial-target-admission");
        check("GPD current virtual returns exact config but still waits for original helper",
            ticket&&deferred&&g_msiNativeForegroundLease.active&&g_msiNativeForegroundLease.configurationReturned&&
            g_msiNativeForegroundCyclePending&&hidden==std::vector<std::wstring>{handoffForeign}&&!cloak&&
            gameRefreshes.size()==priorGames&&xusbRefreshes.size()==priorXusb&&cycles.empty()&&virtualJobs.empty());
        for(unsigned repeat=0;repeat<3;++repeat)(void)msiNativeForegroundBeforeVirtualWork("initial-target-admission");
        check("GPD live original writer keeps one parked work and cannot create an inverse leaf",
            g_msiNativeForegroundCyclePending&&g_msiNativeForegroundLease.deferredVirtualWork==
                std::vector<std::string>{"initial-target-admission"}&&gameRefreshes.size()==priorGames&&
            xusbRefreshes.size()==priorXusb&&virtualJobs.empty());
        gameRefreshResult=1;familyXusbResult=1;pollResult=terminal==1?0:2;
        msiNativeForegroundMaintenance();seedReturnedGameFacts(terminal);
        check("GPD terminal IO boundary retains current config duty before original work resumes",
            !g_msiNativeForegroundCyclePending&&!g_msiNativeForegroundLease.syntheticCycle&&
            !g_msiNativeForegroundLease.cycleProcess&&!g_msiNativeForegroundLease.nativeRefreshWriter&&
            g_msiNativeForegroundLease.active&&g_msiNativeForegroundLease.configurationReturned&&
            g_msiNativeForegroundLease.helperGameTarget==(originalXusb?familyXusb:familyHid)&&
            g_msiNativeForegroundLease.helperExitCode==(terminal==1?0U:6U));
        msiNativeForegroundHandleWork();
        check("GPD current virtual resumes after returned terminal writer without any new inverse HID or XUSB",
            !g_msiNativeForegroundLease.active&&!g_msiNativeForegroundCyclePending&&
            gameRefreshes.size()==priorGames&&xusbRefreshes.size()==priorXusb&&cycles.empty());
        const auto resumed=g_virtualStartProtection.view(inputHostStartProtectionNow());
        check("GPD returned handoff queues only original work without a new R3 ticket or fallback budget",
            virtualJobs==std::vector<std::string>{"initial-target-admission"}&&resumed.requestId==ticket&&
            resumed.persona=="steamdeck"&&resumed.phase=="pending"&&resumed.remainingMs<=admitted.remainingMs&&
            resumed.fallbackAttempts==admitted.fallbackAttempts);
        check("GPD returned handoff preserves third party and reports no synthetic target ownership",
            hidden==std::vector<std::wstring>{handoffForeign}&&!cloak&&!g_inputHostProcess&&
            !g_hidHideVisibilityJournal.active&&noCarried()&&
            std::all_of(writes.end()-donor.size(),writes.end(),[&](const auto& write){
                return !write.second&&hidHideContainsPath(donor,W2U(write.first));}));
        msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        check("GPD late native callback cannot repeat returned handoff or create an inverse writer",
            virtualJobs==std::vector<std::string>{"initial-target-admission"}&&
            gameRefreshes.size()==priorGames&&xusbRefreshes.size()==priorXusb&&!g_msiNativeForegroundCyclePending);
    }
    for(const unsigned terminal:{2U,3U}){
        configureFamily(false);hidden={handoffForeign};cloak=false;
        gameRefreshResult=0;familyXusbResult=1;enter();
        const auto priorGames=gameRefreshes.size(),priorXusb=xusbRefreshes.size();
        const auto ticket=admitReturnedVirtual();
        const bool deferred=!msiNativeForegroundBeforeVirtualWork("initial-target-admission");
        check("GPD unknown or unproven Enable case first returns config under the same live helper",
            ticket&&deferred&&g_msiNativeForegroundLease.configurationReturned&&
            g_msiNativeForegroundCyclePending&&hidden==std::vector<std::wstring>{handoffForeign});
        gameRefreshResult=1;familyXusbResult=1;pollResult=2;
        msiNativeForegroundMaintenance();seedReturnedGameFacts(terminal);msiNativeForegroundHandleWork();
        check(terminal==2?"GPD missing terminal facts cannot masquerade as no Disable responsibility":
            "GPD acknowledged Disable with unproven Enable retains original return owner",
            g_msiNativeForegroundLease.active&&g_msiNativeForegroundCyclePending&&virtualJobs.empty()&&
            gameRefreshes.size()==priorGames+1&&xusbRefreshes.size()==priorXusb&&
            g_msiNativeForegroundLease.configurationReturned&&!g_inputHostProcess&&!g_hidHideVisibilityJournal.active);
        (void)msiNativeForegroundBeforeVirtualWork("initial-target-admission");
        check("GPD unproven return never replaces its pending inverse helper or renews the virtual ticket",
            gameRefreshes.size()==priorGames+1&&xusbRefreshes.size()==priorXusb&&virtualJobs.empty()&&
            g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId==ticket&&
            hidden==std::vector<std::wstring>{handoffForeign}&&cycles.empty());
    }
    for(const bool expired:{false,true}){
        configureFamily(false);hidden={handoffForeign};cloak=false;gameRefreshResult=1;enter();
        const auto ticket=admitReturnedVirtual();
        (void)msiNativeForegroundBeforeVirtualWork("initial-target-admission");
        const auto clock=inputHostStartProtectionNow();
        if(expired){const auto view=g_virtualStartProtection.view(clock);
            (void)g_virtualStartProtection.view(clock+view.remainingMs);}
        else (void)g_virtualStartProtection.finish(ticket,"failure",clock);
        const auto retired=g_virtualStartProtection.view(inputHostStartProtectionNow());
        check("GPD returned virtual shortcut cannot borrow an expired or failed R3 intent",
            retired.requestId==ticket&&retired.phase==(expired?"expired":"failure")&&
            !g_virtualStartProtection.canContinueExecution(ticket,"steamdeck",inputHostStartProtectionNow()));
        gameRefreshResult=1;familyXusbResult=1;pollResult=2;
        msiNativeForegroundMaintenance();seedReturnedGameFacts(0);msiNativeForegroundHandleWork();
        check("GPD retired virtual request retains native return instead of replaying stale Start work",
            g_msiNativeForegroundLease.active&&g_msiNativeForegroundCyclePending&&virtualJobs.empty()&&
            gameRefreshes.size()==2&&xusbRefreshes.empty()&&g_msiNativeForegroundLease.configurationReturned);
        const auto after=g_virtualStartProtection.view(inputHostStartProtectionNow());
        check("GPD native return does not rewrite expired or failed outcome or consume fallback",
            after.requestId==ticket&&after.phase==(expired?"expired":"failure")&&after.fallbackAttempts==0&&
            hidden==std::vector<std::wstring>{handoffForeign}&&!g_inputHostProcess&&!g_hidHideVisibilityJournal.active);
    }
    configureFamily(false);hidden={handoffForeign};cloak=false;gameRefreshResult=1;enter();leave();
    check("GPD OFF configuration returns while its original native helper remains pending",
        !g_realStickTest.virtualTargetEnabled&&inputHostConfiguredPersona()=="disabled"&&
        g_msiNativeForegroundLease.configurationReturned&&g_msiNativeForegroundCyclePending&&
        hidden==std::vector<std::wstring>{handoffForeign}&&gameRefreshes.size()==1&&xusbRefreshes.empty());
    auto offWriterVerificationBusy=[&](){std::lock_guard hostLock(g_inputHostMx);
        return ymcc::inputHost::switchVerificationRuntime::busyLocked();};
    check("GPD OFF verification waits while the original native helper can still write",offWriterVerificationBusy());
    gameRefreshResult=1;familyXusbResult=1;pollResult=2;
    msiNativeForegroundMaintenance();seedReturnedGameFacts(0);msiNativeForegroundHandleWork();
    check("GPD OFF retains its inverse native return even for known failed Disable",
        g_msiNativeForegroundLease.active&&g_msiNativeForegroundCyclePending&&
        gameRefreshes.size()==2&&xusbRefreshes.empty()&&virtualJobs.empty()&&cycles.empty());
    check("GPD OFF verification still waits for inverse native return writer",offWriterVerificationBusy());
    gameRefreshResult=0;familyXusbResult=0;pollResult=0;
    msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
    check("GPD OFF completes original native leaf return without a virtual target or third party mutation",
        !g_msiNativeForegroundLease.active&&!g_msiNativeForegroundCyclePending&&
        gameRefreshes.size()==2&&xusbRefreshes.size()==1&&virtualJobs.empty()&&
        hidden==std::vector<std::wstring>{handoffForeign}&&!g_inputHostProcess&&!g_hidHideVisibilityJournal.active&&noCarried());

    check("GPD OFF verification releases its busy fence after the same helper retires",!offWriterVerificationBusy());
    // The new fence observes OFF writer lifetime only; it must not become a
    // new start gate or extend native mutation authority to other families.
    g_msiNativeForegroundCyclePending=true;g_realStickTest.virtualTargetPersona="steamdeck";
    check("GPD enabled verification retains its prior non-OFF busy policy",!offWriterVerificationBusy());
    g_realStickTest.virtualTargetPersona="disabled";g_machineIdentity.family=YmccFamily::OneXPlayer;
    check("OneX OFF does not inherit GPD native-writer verification scope",!offWriterVerificationBusy());
    g_machineIdentity.family=YmccFamily::Ayanero;
    check("AYA OFF does not inherit GPD native-writer verification scope",!offWriterVerificationBusy());
    g_msiNativeForegroundCyclePending=false;

    // R11 legacy fallback: exercise the original production entry, not a
    // duplicate of its terminal predicate. All process/device IO remains inert.
    auto returnedLegacyFallback=[&](){
        std::lock_guard hostLock(g_inputHostMx);std::lock_guard leaseLock(g_msiNativeForegroundMx);
        return msiNativeForegroundVirtualHandoffLocked();
    };
    for(const unsigned terminal:{2U,3U}){
        configureFamily(false);hidden={handoffForeign};cloak=false;gameRefreshResult=1;enter();
        const auto ticket=admitReturnedVirtual();
        const bool deferred=!msiNativeForegroundBeforeVirtualWork("initial-target-admission");
        pollResult=2;msiNativeForegroundMaintenance();seedReturnedGameFacts(terminal);
        auto& lease=g_msiNativeForegroundLease;lease.refreshFailed=true;
        const auto owned=lease.owned;const auto facts=lease.helperDiagnostic;
        const auto parked=lease.deferredVirtualWork;const auto beforeWrites=writes.size(),beforeRefreshes=refreshCount();
        check("GPD legacy fallback fixture retains returned config after its original terminal helper",
            ticket&&deferred&&lease.active&&lease.configurationReturned&&lease.refreshFailed&&
            !g_msiNativeForegroundCyclePending&&!lease.cycleProcess&&!lease.nativeRefreshWriter&&
            lease.helperExitCode==6&&hidden==std::vector<std::wstring>{handoffForeign});
        const bool admitted=returnedLegacyFallback();
        check(terminal==2?"GPD legacy fallback cannot release responsibility from unknown terminal facts":
            "GPD legacy fallback cannot release acknowledged Disable with unproven Enable",
            !admitted&&lease.active&&lease.configurationReturned&&lease.refreshFailed&&
            !g_msiNativeForegroundCyclePending);
        check("GPD rejected legacy fallback retains exact duty and evidence without replay or device work",
            lease.owned==owned&&lease.helperDiagnostic==facts&&lease.deferredVirtualWork==parked&&
            hidden==std::vector<std::wstring>{handoffForeign}&&virtualJobs.empty()&&
            writes.size()==beforeWrites&&refreshCount()==beforeRefreshes&&!g_inputHostProcess&&
            !g_hidHideVisibilityJournal.active&&noCarried());
        const auto after=g_virtualStartProtection.view(inputHostStartProtectionNow());
        check("GPD rejected legacy fallback keeps original virtual ticket and fallback budget",
            after.requestId==ticket&&after.persona=="steamdeck"&&after.phase=="pending"&&after.fallbackAttempts==0);
    }
    configureFamily(false);hidden={handoffForeign};cloak=false;gameRefreshResult=1;enter();
    const auto retainedTicket=admitReturnedVirtual();
    const bool retainedDeferred=!msiNativeForegroundBeforeVirtualWork("initial-target-admission");
    pollResult=2;msiNativeForegroundMaintenance();seedReturnedGameFacts(0);
    g_msiNativeForegroundLease.refreshFailed=true;
    const auto retainedOwned=g_msiNativeForegroundLease.owned;
    const auto retainedFacts=g_msiNativeForegroundLease.helperDiagnostic;
    const auto retainedWork=g_msiNativeForegroundLease.deferredVirtualWork;
    const auto retainedWrites=writes.size(),retainedRefreshes=refreshCount();
    const HANDLE savedCycleProcess=g_msiNativeForegroundLease.cycleProcess;
    check("GPD legacy retained-handle probe starts from known failed Disable with no Enable acknowledgement",
        retainedTicket&&retainedDeferred&&g_msiNativeForegroundLease.active&&
        g_msiNativeForegroundLease.configurationReturned&&!g_msiNativeForegroundCyclePending&&
        !savedCycleProcess&&!g_msiNativeForegroundLease.nativeRefreshWriter&&
        retainedFacts.value("state",std::string{})=="record-accepted");
    bool retainedAdmitted=false;
    {
        std::lock_guard hostLock(g_inputHostMx);std::lock_guard leaseLock(g_msiNativeForegroundMx);
        // Boolean occupancy probe only. Never pass this placeholder to a poll,
        // CloseHandle or any OS operation; restore it before leaving this scope.
        struct RestoreCycleProcess {
            HANDLE saved;
            ~RestoreCycleProcess(){g_msiNativeForegroundLease.cycleProcess=saved;}
        } restore{savedCycleProcess};
        g_msiNativeForegroundLease.cycleProcess=reinterpret_cast<HANDLE>(static_cast<uintptr_t>(1));
        retainedAdmitted=msiNativeForegroundVirtualHandoffLocked();
    }
    check("GPD legacy fallback cannot report admission while retained cycle process prevents clear",
        !retainedAdmitted&&g_msiNativeForegroundLease.active&&
        g_msiNativeForegroundLease.configurationReturned&&!g_msiNativeForegroundCyclePending&&
        g_msiNativeForegroundLease.cycleProcess==savedCycleProcess);
    check("GPD retained-handle boolean probe preserves original duty and never dispatches work",
        g_msiNativeForegroundLease.owned==retainedOwned&&g_msiNativeForegroundLease.helperDiagnostic==retainedFacts&&
        g_msiNativeForegroundLease.deferredVirtualWork==retainedWork&&virtualJobs.empty()&&
        hidden==std::vector<std::wstring>{handoffForeign}&&writes.size()==retainedWrites&&
        refreshCount()==retainedRefreshes&&!g_inputHostProcess&&!g_hidHideVisibilityJournal.active&&noCarried());
    const bool clearedAfterProbe=returnedLegacyFallback();
    check("GPD legacy fallback admits known terminal return only after retained process occupancy is gone",
        clearedAfterProbe&&!g_msiNativeForegroundLease.active&&!g_msiNativeForegroundCyclePending&&
        virtualJobs==std::vector<std::string>{"initial-target-admission"}&&
        hidden==std::vector<std::wstring>{handoffForeign}&&writes.size()==retainedWrites&&
        refreshCount()==retainedRefreshes&&g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId==retainedTicket);

    for(const bool helperPending:{false,true})for(const std::string faultReason:{
        "frame-receipt-fault","fault-stop:frame-receipt-fault:offline","fault-stop:partial-start-exception"}){
        configureFamily(false);hidden={handoffForeign};gameRefreshResult=helperPending?1:0;enter();
        const auto ticket=admitHandoff();
        (void)msiNativeForegroundBeforeVirtualWork("persona-transition");
        (void)msiNativeForegroundBeforeVirtualWork("settings-changed");
        const bool held=msiNativeForegroundVirtualHandoffRequired(ticket);
        const auto donor=g_msiNativeForegroundLease.owned;
        const auto beforeFaultWrites=writes.size();
        const auto beforeFaultRefreshes=refreshCount();
        const bool faultAdmitted=msiNativeForegroundBeforeVirtualWork(faultReason);
        check("GPD mandatory fault Stop returns exact hidden donor before any virtual Start",
            held&&ticket&&hidden==std::vector<std::wstring>{handoffForeign}&&
            (!g_msiNativeForegroundLease.active||g_msiNativeForegroundLease.configurationReturned)&&
            writes.size()==beforeFaultWrites+donor.size()&&
            std::all_of(writes.begin()+beforeFaultWrites,writes.end(),[&](const auto& write){
                return !write.second&&hidHideContainsPath(donor,W2U(write.first));})&&
            !g_inputHostProcess&&!g_hidHideVisibilityJournal.active&&noCarried()&&cycles.empty());
        check("GPD fault Stop keeps only the original live helper and drops parked Start work",
            g_msiNativeForegroundCyclePending==helperPending&&
            (helperPending?!faultAdmitted:faultAdmitted)&&
            std::none_of(g_msiNativeForegroundLease.deferredVirtualWork.begin(),
                g_msiNativeForegroundLease.deferredVirtualWork.end(),[](const auto& reason){
                    return reason=="persona-transition"||reason=="settings-changed";})&&
            std::none_of(virtualJobs.begin(),virtualJobs.end(),[](const auto& reason){
                    return reason=="persona-transition"||reason=="settings-changed";})&&
            (!helperPending||refreshCount()==beforeFaultRefreshes)&&cycles.empty());
        if(helperPending){
            gameRefreshResult=0;pollResult=0;
            msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            (void)msiNativeForegroundBeforeVirtualWork(faultReason);
        }
        msiNativeForegroundHandleWork();msiNativeForegroundHandleWork();
        check("GPD late native callback after mandatory fault cannot resurrect parked virtual Start",
            !g_msiNativeForegroundLease.active&&!g_msiNativeForegroundCyclePending&&
            msiNativeForegroundVirtualHandoffTicket()==0&&hidden==std::vector<std::wstring>{handoffForeign}&&
            writes.size()==beforeFaultWrites+donor.size()&&
            std::none_of(virtualJobs.begin(),virtualJobs.end(),[](const auto& reason){
                    return reason=="persona-transition"||reason=="settings-changed";})&&
            !g_inputHostProcess&&!g_hidHideVisibilityJournal.active&&noCarried()&&cycles.empty());
    }

    configureFamily(true);enter();const auto rogTicket=admitHandoff();
    check("ROG valid R3 ticket retains original native return protocol",
        !holdHandoff()&&!msiNativeForegroundVirtualHandoffRequired(rogTicket)&&
        msiNativeForegroundBeforeVirtualWork("persona-transition")&&hidden.empty()&&
        !g_msiNativeForegroundLease.active&&gameRefreshes.empty()&&xusbRefreshes.empty()&&cycles==std::vector<bool>({false,true}));
    for(const auto family:{YmccFamily::OneXPlayer,YmccFamily::Ayanero}){
        configureFamily(false);g_machineIdentity.family=family;
        g_machineIdentity.manufacturer=family==YmccFamily::OneXPlayer?"ONE-NETBOOK TECHNOLOGY CO., LTD.":"AYANEO";
        g_machineIdentity.product=family==YmccFamily::OneXPlayer?"ONEXPLAYER":"AYANEO 2";
        const auto ticket=admitHandoff();enter();const bool refused=!holdHandoff();
        const bool allowed=msiNativeForegroundBeforeVirtualWork("persona-transition");
        HidHideVisibilitySnapshot after;after.valid=true;
        const bool unchanged=acceptHandoff(after);finishHandoff(ticket,false);
        msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();msiNativeForegroundExitCleanup();
        check(family==YmccFamily::OneXPlayer?"OneX native family remains Unsupported with zero new mutation":
            "AYA native family remains Unsupported with zero new mutation",
            nativeForegroundProfile()==Profile::Unsupported&&refused&&allowed&&unchanged&&
            !msiNativeForegroundVirtualHandoffRequired(ticket)&&!g_msiNativeForegroundLease.active&&
            !g_hidHideVisibilityJournal.active&&noCarried()&&discoveries==0&&inventories==0&&reads==0&&
            writes.empty()&&cloakWrites==0&&refreshCount()==0&&jobs.empty()&&virtualJobs.empty());
    }
    configureFamily(false);familySameRootSources=true;sourceCount=2;enter();
    check("GPD repeated same-root collections retain the original unique-source rejection",
        discoveries==1 && inventories==0 && reads==0 && writes.empty() && !g_msiNativeForegroundLease.active &&
        gameRefreshes.empty() && xusbRefreshes.empty() && cycles.empty());
    configureFamily(false);
    const auto normalGpdInventory=g_msiNativeForegroundTestIo.inventory;
    g_msiNativeForegroundTestIo.inventory=[&](const HidHidePhysicalIdentity& source){
        auto current=normalGpdInventory(source);
        currentInventoryComplete=inventories==1;return current;
    };
    enter();
    check("GPD inventory lost after verified hide retains refresh-failure return semantics",
        !g_msiNativeForegroundLease.nativeRootPortCycle && g_msiNativeForegroundLease.active &&
        g_msiNativeForegroundLease.configurationReturned && g_msiNativeForegroundLease.refreshFailed &&
        hidden.empty() && writes.size()==4 && inventories>=3 &&
        std::count_if(writes.begin(),writes.end(),[](const auto& write){return write.second;})==2 &&
        gameRefreshes.empty() && xusbRefreshes.empty() && cycles.empty());
    g_msiNativeForegroundTestIo.inventory=normalGpdInventory;currentInventoryComplete=true;leave();
    check("GPD original game-node return can settle on a fresh edge",
        !g_msiNativeForegroundLease.active && hidden.empty() && gameRefreshes.size()==1 && xusbRefreshes.size()==1 && cycles.empty());
    // Extend this existing runtime consumer at its I/O seams. These snapshots
    // are observations of production hide/return, not a second state machine.
    const auto fieldSnapshot=g_msiNativeForegroundTestIo.snapshot;
    const auto fieldCycle=g_msiNativeForegroundTestIo.cycle;
    for(const unsigned fieldProduct:{0x1abeU,0x1b4cU}){
        const std::string fieldPid=fieldProduct==0x1abe?"1ABE":"1B4C";
        auto fieldCheck=[&](const char* name,bool ok){const auto label=std::string("PID")+fieldPid+": "+name;check(label.c_str(),ok);};
        std::vector<HidHideVisibilitySnapshot> fieldReadbacks,fieldCycleReadbacks;
        std::vector<std::string> fieldCycleRoots;
        std::vector<std::size_t> fieldCycleWrites;
        std::vector<bool> fieldCycleVerified;
        std::size_t fieldReadbackWrites=0;
        bool fieldMissingReadback=false;
        const std::wstring fieldForeign=L"HID\\FOREIGN-ROG-OWNER";
        auto configureFieldRog=[&](){
            configureFamily(true);familyProduct=fieldProduct;
            familyRoot="USB\\VID_0B05&PID_"+fieldPid+"\\6&A61A827&0&4";
            familyHid="HID\\VID_0B05&PID_"+fieldPid+"&MI_05&IG_00\\8&2BE06C40&0&0000";
            familyLateHid="HID\\VID_0B05&PID_"+fieldPid+"&MI_05&IG_03\\RETURNED";
            familyXusb=familyHid;g_machineIdentity.product=fieldProduct==0x1abe?"RC72LA":"RC73XA";
            xusbInventory.interfaces.front().instanceId=familyXusb;xusbInventory.interfaces.front().ancestorRoot=familyRoot;
            fieldReadbacks.clear();fieldCycleReadbacks.clear();fieldCycleRoots.clear();fieldCycleWrites.clear();fieldCycleVerified.clear();
            fieldReadbackWrites=0;fieldMissingReadback=false;
            g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& snapshot){
                if(!fieldSnapshot(snapshot))return false;
                if(fieldMissingReadback && hidHideContainsPath(snapshot.hidden,familyHid)){
                    snapshot.hidden.erase(std::remove(snapshot.hidden.begin(),snapshot.hidden.end(),U2W(familyHid)),snapshot.hidden.end());
                    fieldMissingReadback=false;
                }
                fieldReadbacks.push_back(snapshot);fieldReadbackWrites=writes.size();return true;
            };
            g_msiNativeForegroundTestIo.cycle=[&](const std::string& candidate,const std::wstring& position,bool restoring){
                fieldCheck("field ROG root helper receives exact lease root and physical location",candidate==familyRoot && position==location);
                fieldCheck("field ROG legal root helper has a concrete current XUSB target",!g_msiNativeForegroundLease.xusbTargets.empty());
                cycles.push_back(restoring);fieldCycleRoots.push_back(candidate);fieldCycleWrites.push_back(writes.size());
                const auto& lease=g_msiNativeForegroundLease;
                const auto& paths=restoring?lease.owned:lease.diagnosticSelectedPaths;
                const bool verified=!fieldReadbacks.empty() && fieldReadbackWrites==writes.size() &&
                    std::all_of(paths.begin(),paths.end(),[&](const auto& path){
                        return hidHideContainsPath(fieldReadbacks.back().hidden,W2U(path))!=restoring;
                    });
                fieldCycleVerified.push_back(verified);
                fieldCycleReadbacks.push_back(fieldReadbacks.empty()?HidHideVisibilitySnapshot{}:fieldReadbacks.back());
                return cycleResult;
            };
        };
        configureFieldRog();familyLatePresent=familySameRootSources=true;sourceCount=2;hidden={fieldForeign};
        msiNativeForegroundFieldPolicyChecks(fieldCheck,fieldProduct,familyRoot,familyHid,xusbInventory.interfaces.front());
        enter();
        fieldCheck("field ROG same-root game sources enter one native OFF lease with one root helper",
            !g_realStickTest.virtualTargetEnabled && g_realStickTest.virtualTargetPersona=="disabled" &&
            g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.nativeRootPortCycle &&
            g_msiNativeForegroundLease.root==familyRoot && g_msiNativeForegroundLease.xusbTargets==std::vector<std::string>{familyHid} &&
            g_msiNativeForegroundLease.owned==std::vector<std::wstring>({U2W(familyHid),U2W(familyLateHid)}) &&
            hidden.size()==3 && cycles==std::vector<bool>{false} && gameRefreshes.empty() && xusbRefreshes.empty());
        fieldCheck("field ROG successful hide writes and full hidden readback precede the sole root helper",
            writes==std::vector<std::pair<std::wstring,bool>>({{U2W(familyHid),true},{U2W(familyLateHid),true}}) &&
            fieldCycleWrites==std::vector<std::size_t>{2} && fieldCycleVerified==std::vector<bool>{true} &&
            fieldCycleReadbacks.size()==1 && hidHideContainsPath(fieldCycleReadbacks.front().hidden,familyHid) &&
            hidHideContainsPath(fieldCycleReadbacks.front().hidden,familyLateHid) &&
            hidHideContainsPath(fieldCycleReadbacks.front().hidden,W2U(fieldForeign)) && !hidHideContainsPath(hidden,familyRoot));
        const auto blocked=familySource();
        fieldCheck("field ROG root-cycle owner refuses both HID and XUSB leaf refresh calls",
            msiNativeForegroundCycleLocked(false,&blocked)==2 && msiNativeForegroundCycleLocked(false,&blocked,true)==2 &&
            gameRefreshes.empty() && xusbRefreshes.empty() && cycles==std::vector<bool>{false});
        const auto fieldStableDiscoveries=discoveries,fieldStableReads=reads;
        for(unsigned stable=0;stable<3;++stable){msiNativeForegroundObserveSource(familySource(),700);msiNativeForegroundHandleWork();}
        fieldCheck("field ROG stable foreground repeats no discovery, visibility query or root helper",
            discoveries==fieldStableDiscoveries && reads==fieldStableReads && cycles==std::vector<bool>{false});
        leave();
        fieldCheck("field ROG return reads back owned paths absent before cycling the same original root",
            hidden==std::vector<std::wstring>{fieldForeign} && !g_msiNativeForegroundLease.active &&
            cycles==std::vector<bool>({false,true}) && fieldCycleRoots==std::vector<std::string>({familyRoot,familyRoot}) &&
            fieldCycleWrites==std::vector<std::size_t>({2,4}) && fieldCycleVerified==std::vector<bool>({true,true}) &&
            fieldCycleReadbacks.back().hidden==std::vector<std::wstring>{fieldForeign} &&
            gameRefreshes.empty() && xusbRefreshes.empty());

        configureFieldRog();familyLatePresent=true;hidden={fieldForeign,U2W(familyHid)};enter();
        fieldCheck("field ROG inherited game entry is covered without acquiring its ownership",
            g_msiNativeForegroundLease.owned==std::vector<std::wstring>{U2W(familyLateHid)} && cycles==std::vector<bool>{false});
        leave();
        fieldCheck("field ROG return preserves foreign and inherited selected hidden entries",
            hidden==std::vector<std::wstring>({fieldForeign,U2W(familyHid)}) && !g_msiNativeForegroundLease.active &&
            cycles==std::vector<bool>({false,true}) && fieldCycleVerified==std::vector<bool>({true,true}) &&
            std::none_of(writes.begin(),writes.end(),[&](const auto& write){return write.first==fieldForeign || write.first==U2W(familyHid);}));

        if(fieldProduct==0x1b4c){
            namespace repair=ymcc::rogSourceReturn;
            const auto priorClass=g_machineIdentity.deviceClass;
            const auto originalOffer=repair::offer;
            const auto priorToken=repair::offeredEpoch.load(),priorPower=repair::offeredPower.load(),priorCold=repair::coldIssued.load();
            const auto originalDiscovery=g_msiNativeForegroundTestIo.sourceDiscovery;
            for(const std::string shape:{"new-power","no-cloak","unreadable","changed-choice","retired-ui"}){
                configureFieldRog();g_machineIdentity.deviceClass="HandheldCompanion.Devices.XboxROGAllyX";
                repair::offeredEpoch=0;
                hidden={fieldForeign,U2W(familyHid)};
                g_msiNativeForegroundTestIo.sourceDiscovery=[&](auto& items){
                    auto pad=familySource();
                    pad.sourcePath=R"(\\?\hid#vid_0b05&pid_1b4c&mi_05&ig_00#8&2be06c40&0&0000#{4d1e55b2-f16f-11cf-88cb-001111000030})";
                    items.push_back(pad);return true;
                };
                g_msiNativeForegroundTestIo.snapshot=[&](auto& out){
                    const bool result=fieldSnapshot(out);
                    ui=false;++g_msiNativeForegroundEdge;
                    if(shape=="new-power")++g_powerGeneration;
                    if(shape=="no-cloak")out.cloaking=false;
                    if(shape=="changed-choice")g_realStickTest.virtualTargetEnabled=true;
                    return result && shape!="unreadable";
                };
                enter();
                fieldCheck(("224233 dismissed UI retains only same-power read-only chance: "+shape).c_str(),
                    bool(repair::visibleOffer())==(shape=="retired-ui") && reads==1 && !cloakWrites && writes.empty() &&
                    cycles.empty() && !g_msiNativeForegroundLease.active && !g_msiNativeForegroundWatchGameSources);
            }
            g_machineIdentity.deviceClass=priorClass;g_msiNativeForegroundTestIo.sourceDiscovery=originalDiscovery;
            repair::offer=originalOffer;repair::offeredEpoch=priorToken;repair::offeredPower=priorPower;repair::coldIssued=priorCold;
        }
        configureFieldRog();familyLatePresent=true;sourceCount=2;enter();
        fieldCheck("field ROG two physical roots cannot be merged by equal VID PID",
            writes.empty() && hidden.empty() && !g_msiNativeForegroundLease.active && g_msiNativeForegroundSourceRetryNeeded &&
            gameRefreshes.empty() && xusbRefreshes.empty() && cycles.empty());

        configureFieldRog();
        g_msiNativeForegroundTestIo.candidates=[&](){
            ++discoveries;auto first=familySource(),other=first;
            const std::string otherPid=fieldProduct==0x1abe?"1B4C":"1ABE";
            other.productId=fieldProduct==0x1abe?0x1b4c:0x1abe;
            other.baseContainerDeviceInstanceId="USB\\VID_0B05&PID_"+otherPid+"\\OTHER";
            other.deviceInstanceId="HID\\VID_0B05&PID_"+otherPid+"&MI_05&IG_00\\OTHER";
            return std::vector<HidHidePhysicalIdentity>{first,other};
        };
        enter();fieldCheck("field ROG actual admission rejects mixed registered PIDs on separate roots",
            writes.empty() && cycles.empty() && !g_msiNativeForegroundLease.active && gameRefreshes.empty() && xusbRefreshes.empty());
        configureFieldRog();familyProduct=0xffff;
        familyRoot="USB\\VID_0B05&PID_FFFF\\UNKNOWN";familyHid="HID\\VID_0B05&PID_FFFF&IG_00\\UNKNOWN";
        enter();fieldCheck("field ROG actual admission rejects an unregistered PID without visibility or helper IO",
            writes.empty() && cycles.empty() && !g_msiNativeForegroundLease.active && gameRefreshes.empty() && xusbRefreshes.empty());
        configureFieldRog();g_machineIdentity.manufacturer="OTHER";enter();
        fieldCheck("field ROG actual admission requires ASUS board identity",discoveries==0 && writes.empty() && cycles.empty());
        configureFieldRog();enter();familyLatePresent=familySameRootSources=true;sourceCount=2;
        auto fieldReturned=familySource();fieldReturned.deviceInstanceId=familyLateHid;
        msiNativeForegroundObserveSource(fieldReturned,701);msiNativeForegroundHandleWork();
        fieldCheck("field ROG returning same-root collection uses real source admission and another root cycle",
            g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.root==familyRoot && hidden.size()==2 &&
            hidHideContainsPath(hidden,familyLateHid) && writes.size()==2 && cycles==std::vector<bool>({false,false}) &&
            fieldCycleVerified==std::vector<bool>({true,true}) && gameRefreshes.empty() && xusbRefreshes.empty());
        msiNativeForegroundObserveSource(fieldReturned,701);msiNativeForegroundHandleWork();
        fieldCheck("field ROG repeated returned-source notification cannot repeat its root cycle",writes.size()==2 && cycles.size()==2);
        leave();
        fieldCheck("field ROG returned collection is released by original root return path",
            hidden.empty() && !g_msiNativeForegroundLease.active && cycles==std::vector<bool>({false,false,true}) &&
            fieldCycleRoots==std::vector<std::string>({familyRoot,familyRoot,familyRoot}) &&
            fieldCycleVerified==std::vector<bool>({true,true,true}) && gameRefreshes.empty() && xusbRefreshes.empty());

        for(const bool retireBeforeNext:{false,true}){
            configureFieldRog();enter();familyLatePresent=familySameRootSources=true;sourceCount=2;
            fieldReturned=familySource();fieldReturned.deviceInstanceId=familyLateHid;
            auto vanished=fieldReturned;vanished.deviceInstanceId+="-VANISHED";
            msiNativeForegroundObserveSource(vanished,703);
            msiNativeForegroundObserveSource(fieldReturned,703);
            fieldCheck("field ROG coalesced game source work contains both observations",
                g_msiNativeForegroundLease.pendingGameSources.size()==2);
            jobs.clear();
            msiNativeForegroundHandleWork();
            const bool continued=jobs==std::vector<std::string>{"msi-native-foreground"};
            fieldCheck("field ROG rejected first observation schedules the next queued interface",
                continued && g_msiNativeForegroundLease.pendingGameSources.size()==1 &&
                hidden==std::vector<std::wstring>{U2W(familyHid)} && cycles==std::vector<bool>{false});
            if(retireBeforeNext){
                leave();
                fieldCheck("field ROG focus loss retires queued interface without hiding it",
                    hidden.empty() && !g_msiNativeForegroundLease.active &&
                    g_msiNativeForegroundLease.pendingGameSources.empty() && cycles==std::vector<bool>({false,true}));
            }else{
                if(continued)msiNativeForegroundHandleWork();
                fieldCheck("field ROG current same-root interface is covered without another input event",
                    hidHideContainsPath(hidden,familyLateHid) && !hidHideContainsPath(hidden,vanished.deviceInstanceId) &&
                    g_msiNativeForegroundLease.pendingGameSources.empty() && cycles==std::vector<bool>({false,false}));
                leave();
            }
        }

        for(unsigned arrivalScene=0;arrivalScene<5;++arrivalScene){
            configureFieldRog();
            const bool initialRefresh=arrivalScene==0,retired=arrivalScene==2,virtualYield=arrivalScene==3,otherRoot=arrivalScene==4;
            unsigned arrivalReads=0;
            g_msiNativeForegroundTestIo.arrivalSource=[&](HANDLE,HidHidePhysicalIdentity& value,uint64_t& generation){
                ++arrivalReads;value=familySource();value.deviceInstanceId=familyLateHid;
                if(otherRoot)value.baseContainerDeviceInstanceId+="-OTHER";
                generation=705;return true;
            };
            auto arriveWhileLocked=[&](){
                familyLatePresent=familySameRootSources=true;sourceCount=2;
                std::thread reader([&](){msiNativeForegroundSourceArrival(reinterpret_cast<HANDLE>(static_cast<uintptr_t>(13)));});
                reader.join();
            };
            if(initialRefresh){
                const auto cycle=g_msiNativeForegroundTestIo.cycle;
                g_msiNativeForegroundTestIo.cycle=[&](const auto& candidate,const auto& position,bool restoring){
                    const int result=cycle(candidate,position,restoring);
                    if(!restoring && cycles.size()==1)arriveWhileLocked();
                    return result;
                };
                enter();g_msiNativeForegroundTestIo.cycle=cycle;
            }else{
                enter();std::lock_guard lock(g_msiNativeForegroundMx);arriveWhileLocked();
            }
            fieldCheck("field ROG locked arrival is resolved without writing during the first refresh or holder",
                arrivalReads==1 && writes.size()==1 && cycles.size()==1);
            if(virtualYield){g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="steamdeck";}
            if(retired)leave();else msiNativeForegroundHandleWork();
            if(!retired && !virtualYield && !otherRoot){
                fieldCheck("field ROG locked topology arrival is reconciled without a RawInput packet",
                    hidden.size()==2 && hidHideContainsPath(hidden,familyLateHid) && cycles==std::vector<bool>({false,false}));
                leave();
            }else{
                fieldCheck("field ROG locked arrival respects retirement, virtual yield and the original USB root",
                    !hidHideContainsPath(hidden,familyLateHid) && std::none_of(writes.begin(),writes.end(),[&](const auto& write){return write.first==U2W(familyLateHid);}) &&
                    (otherRoot?(hidden.size()==1 && cycles==std::vector<bool>{false}):hidden.empty()));
                if(otherRoot)leave();
            }
        }

        configureFieldRog();enter();familyLatePresent=true;sourceCount=2;
        fieldReturned=familySource();fieldReturned.deviceInstanceId=familyLateHid;
        msiNativeForegroundObserveSource(fieldReturned,702);msiNativeForegroundHandleWork();
        fieldCheck("field ROG returning collection cannot join while discovery contains another physical root",
            hidden==std::vector<std::wstring>{U2W(familyHid)} && writes.size()==1 && cycles==std::vector<bool>{false} &&
            g_msiNativeForegroundLease.owned==std::vector<std::wstring>{U2W(familyHid)} && gameRefreshes.empty() && xusbRefreshes.empty());
        leave();

        for(unsigned interrupted=0;interrupted<2;++interrupted){
            configureFieldRog();familyLatePresent=true;hidden={fieldForeign};
            if(interrupted==0)loseFocus=true;else fieldMissingReadback=true;
            enter();
            fieldCheck(interrupted==0?"field ROG focus lost during incomplete hide returns config without an entering root helper":
                "field ROG missing hidden readback rolls back before any entering root helper",
                hidden==std::vector<std::wstring>{fieldForeign} && !g_msiNativeForegroundLease.active &&
                cycles==std::vector<bool>{true} && fieldCycleVerified==std::vector<bool>{true} &&
                gameRefreshes.empty() && xusbRefreshes.empty());
        }

        configureFieldRog();familyLatePresent=familySameRootSources=true;sourceCount=2;hidden={fieldForeign};cycleResult=1;enter();
        fieldCheck("field ROG entering root helper keeps one live lease",
            g_msiNativeForegroundLease.active && g_msiNativeForegroundCyclePending && g_msiNativeForegroundLease.syntheticCycle &&
            !g_msiNativeForegroundLease.cycleForRestore && cycles==std::vector<bool>{false});
        const auto fieldLiveOwned=g_msiNativeForegroundLease.owned;
        const int fieldHideWait=nativeForegroundRefreshLocked(false),fieldRestoreWait=nativeForegroundRefreshLocked(true);
        const int fieldDirectWait=msiNativeForegroundCycleLocked(true);
        fieldCheck("field ROG repeated root requests retain the same pending direction and never create a second helper",
            fieldHideWait==1 && fieldRestoreWait==1 && fieldDirectWait==1 && cycles==std::vector<bool>{false} &&
            g_msiNativeForegroundLease.root==familyRoot && g_msiNativeForegroundLease.owned==fieldLiveOwned &&
            !g_msiNativeForegroundLease.cycleForRestore && g_msiNativeForegroundCyclePending);
        leave();
        fieldCheck("field ROG focus return unhides private entries while the original root helper is still pending",
            g_msiNativeForegroundLease.configurationReturned && hidden==std::vector<std::wstring>{fieldForeign} &&
            g_msiNativeForegroundCyclePending && cycles==std::vector<bool>{false});
        for(unsigned pending=0;pending<3;++pending){msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();}
        fieldCheck("field ROG unknown live polls neither replace the root helper nor repeat visibility writes",
            polls==3 && cycles==std::vector<bool>{false} && writes.size()==4 && g_msiNativeForegroundCyclePending);
        const auto fieldReturnDiscoveries=discoveries;
        familySameRootSources=false;pollResult=0;cycleResult=0;
        msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        fieldCheck("field ROG original helper terminal permits exactly one same-root return despite changed candidate set",
            !g_msiNativeForegroundCyclePending && !g_msiNativeForegroundLease.active && discoveries==fieldReturnDiscoveries &&
            hidden==std::vector<std::wstring>{fieldForeign} && cycles==std::vector<bool>({false,true}) &&
            fieldCycleRoots==std::vector<std::string>({familyRoot,familyRoot}) && fieldCycleVerified==std::vector<bool>({true,true}) &&
            gameRefreshes.empty() && xusbRefreshes.empty());
        msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        fieldCheck("field ROG consumed terminal cannot issue another return helper",cycles.size()==2 && writes.size()==4 && polls==4);

        for(unsigned missing=0;missing<8;++missing){
            configureFieldRog();
            if(missing==0)currentInventoryComplete=false;
            if(missing==1)xusbInventory.complete=false;
            if(missing==2)xusbInventory.interfaces.clear();
            if(missing==3)mainPresent=false;
            if(missing==4)rootPresent=false;
            if(missing==5)g_machineIdentity.product="UNKNOWN";
            if(missing==6){g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="elite";}
            if(missing==7)loseXusbLocation=true;
            enter();
            const char* missingLabels[]={"field ROG incomplete HID inventory rejects native entry",
                "field ROG incomplete XUSB inventory rejects native entry","field ROG absent XUSB proof rejects native entry",
                "field ROG missing current selected HID rejects native entry","field ROG absent physical location rejects native entry",
                "field ROG unknown board rejects native entry","field ROG virtual-enabled route gains no native-only lease",
                "field ROG location lost during XUSB discovery rejects native entry"};
            fieldCheck(missingLabels[missing],writes.empty() && hidden.empty() && !g_msiNativeForegroundLease.active &&
                !g_msiNativeForegroundLease.cycleAccepted && !g_msiNativeForegroundLease.configurationReturned &&
                gameRefreshes.empty() && xusbRefreshes.empty() && cycles.empty());
            if(missing==2)fieldCheck("field ROG missing XUSB is rejected by production work preflight before snapshot or cycle seam",
                xusbInventories==1 && reads==0 && writes.empty() && cycles.empty() &&
                g_msiNativeForegroundLease.xusbTargets.empty() && !g_msiNativeForegroundLease.cycleIssued &&
                !g_msiNativeForegroundLease.active && g_msiNativeForegroundSourceRetryNeeded);
        }
        // USB and HID XUSB candidates use the same existing root I/O seam.
        // Actual helper parser/argv and device validation remain InputHost tests.
        configureFieldRog();hidden={fieldForeign};
        auto fieldUsbEndpoint=xusbInventory.interfaces.front();
        fieldUsbEndpoint.instanceId="USB\\VID_0B05&PID_"+fieldPid+"&MI_05\\6&PHYSICAL&0&0005";
        xusbInventory.interfaces.insert(xusbInventory.interfaces.begin(),fieldUsbEndpoint);
        fieldCheck("field ROG native inventory admits USB placed before the HID XUSB candidate",
            ymcc::nativeForeground::xusbTargetAdmitted(Profile::Rog,familyRoot,fieldUsbEndpoint));
        enter();
        fieldCheck("field ROG USB-first XUSB plan uses one verified root cycle without a game-node refresh",
            g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.nativeRootPortCycle &&
            g_msiNativeForegroundLease.xusbTargets==std::vector<std::string>({fieldUsbEndpoint.instanceId,familyHid}) &&
            g_msiNativeForegroundLease.cycleAccepted && !g_msiNativeForegroundCyclePending && writes.size()==2 &&
            cycles==std::vector<bool>{false} && fieldCycleVerified==std::vector<bool>{true} &&
            hidHideContainsPath(fieldCycleReadbacks.front().hidden,fieldUsbEndpoint.instanceId) &&
            hidHideContainsPath(fieldCycleReadbacks.front().hidden,familyHid) && gameRefreshes.empty() && xusbRefreshes.empty());
        leave();
        fieldCheck("field ROG USB-first plan returns all owned paths using the same original root",
            !g_msiNativeForegroundLease.active && hidden==std::vector<std::wstring>{fieldForeign} && writes.size()==4 &&
            cycles==std::vector<bool>({false,true}) && fieldCycleVerified==std::vector<bool>({true,true}) &&
            fieldCycleRoots==std::vector<std::string>({familyRoot,familyRoot}) && gameRefreshes.empty() && xusbRefreshes.empty());
        configureFieldRog();xusbInventory.interfaces={fieldUsbEndpoint};enter();
        fieldCheck("field ROG USB-only current XUSB proof can authorize the same root refresh",
            g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.xusbTargets==std::vector<std::string>{fieldUsbEndpoint.instanceId} &&
            cycles==std::vector<bool>{false} && fieldCycleVerified==std::vector<bool>{true} && gameRefreshes.empty() && xusbRefreshes.empty());
        leave();fieldCheck("field ROG USB-only root return settles without a HID-node refresh",
            !g_msiNativeForegroundLease.active && hidden.empty() && cycles==std::vector<bool>({false,true}) && gameRefreshes.empty() && xusbRefreshes.empty());

        configureFieldRog();hidden={fieldForeign};cycleResult=2;enter();
        fieldCheck("field ROG rejected root helper returns config but cannot claim physical restoration",
            g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.configurationReturned &&
            g_msiNativeForegroundLease.refreshFailed && !g_msiNativeForegroundLease.cycleAccepted &&
            hidden==std::vector<std::wstring>{fieldForeign} && cycles==std::vector<bool>({false,true}) &&
            fieldCycleVerified==std::vector<bool>({true,true}) && !g_msiNativeForegroundCyclePending &&
            gameRefreshes.empty() && xusbRefreshes.empty());
        for(unsigned failed=0;failed<3;++failed){msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();}
        fieldCheck("field ROG rejected return retains responsibility without retries or invented success",
            g_msiNativeForegroundLease.active && g_msiNativeForegroundLease.configurationReturned &&
            g_msiNativeForegroundLease.refreshFailed && !g_msiNativeForegroundLease.cycleAccepted &&
            hidden==std::vector<std::wstring>{fieldForeign} && cycles.size()==2 && writes.size()==2 && polls==0);
        g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="steamdeck";
        fieldCheck("field ROG terminal failure can hand proven returned config to the existing virtual owner",
            msiNativeForegroundBeforeVirtualWork("persona-transition") && !g_msiNativeForegroundLease.active &&
            cycles.size()==2 && hidden==std::vector<std::wstring>{fieldForeign});

        configureFieldRog();enter();
        msiNativeForegroundPowerEvent(PBT_APMSUSPEND);msiNativeForegroundHandleWork();
        fieldCheck("field ROG suspend returns config without another root cycle during power transition",
            hidden.empty() && !g_msiNativeForegroundLease.active && cycles==std::vector<bool>{false} && gameRefreshes.empty() && xusbRefreshes.empty());
        configureFieldRog();enter();currentInventoryComplete=false;leave();
        fieldCheck("field ROG return uses original verified root even when a fresh interface inventory is incomplete",
            hidden.empty() && !g_msiNativeForegroundLease.active && cycles==std::vector<bool>({false,true}) &&
            fieldCycleRoots==std::vector<std::string>({familyRoot,familyRoot}));

        configureFieldRog();cycleResult=1;enter();
        g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="steamdeck";
        const bool fieldVirtualWait=!msiNativeForegroundBeforeVirtualWork("persona-transition");
        fieldCheck("field ROG virtual switch returns config and waits for its same live root helper",
            fieldVirtualWait && hidden.empty() && g_msiNativeForegroundCyclePending && cycles==std::vector<bool>{false} && virtualJobs.empty());
        cycleResult=0;pollResult=0;msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
        fieldCheck("field ROG root helper terminal permits original virtual reason after one same-root return",
            !g_msiNativeForegroundLease.active && virtualJobs==std::vector<std::string>{"persona-transition"} &&
            cycles==std::vector<bool>({false,true}) && gameRefreshes.empty() && xusbRefreshes.empty());

        configureFieldRog();unrelatedMsiSource=true;enter();
        fieldCheck("field ROG native entry ignores an unrelated MSI source and never adopts its paths",
            g_msiNativeForegroundLease.active && hidden.size()==1 && cycles==std::vector<bool>{false} &&
            std::none_of(hidden.begin(),hidden.end(),[](const auto& path){return path.find(L"VID_0DB0")!=std::wstring::npos;}));
        familyLatePresent=true;fieldReturned=familySource();fieldReturned.deviceInstanceId=familyLateHid;
        msiNativeForegroundObserveSource(fieldReturned,703);msiNativeForegroundHandleWork();
        fieldCheck("field ROG late game coverage ignores unrelated MSI and still uses only its own root",
            hidden.size()==2 && cycles==std::vector<bool>({false,false}) && gameRefreshes.empty() && xusbRefreshes.empty());
        leave();
        configureFieldRog();familyXusb=fieldUsbEndpoint.instanceId;xusbInventory.interfaces.front().instanceId=familyXusb;
        g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="elite";
        HidHideVisibilitySnapshot fieldVirtualBefore;fieldVirtualBefore.valid=true;fieldVirtualBefore.cloaking=true;fieldVirtualBefore.inverseRaw="off";
        const auto fieldVirtualTargets=hidHideVirtualPhysicalTargets(familySource(),fieldVirtualBefore,1,"ROG-root-cycle-regression");
        fieldCheck("field ROG virtual HidHide planning retains recognized source without physical stop/start",std::find(fieldVirtualTargets.begin(),fieldVirtualTargets.end(),familyHid)!=fieldVirtualTargets.end()&&std::find(fieldVirtualTargets.begin(),fieldVirtualTargets.end(),familyXusb)!=fieldVirtualTargets.end()&&writes.empty()&&gameRefreshes.empty()&&xusbRefreshes.empty()&&cycles.empty());
        familyLatePresent=true;
        const auto fieldExpandedVirtual=hidHideVirtualPhysicalTargets(familySource(),fieldVirtualBefore,1,"ROG-root-cycle-regression");
        fieldCheck("field ROG virtual planning includes another current same-root game collection",
            std::find(fieldExpandedVirtual.begin(),fieldExpandedVirtual.end(),familyLateHid)!=fieldExpandedVirtual.end() && writes.empty() && cycles.empty());
        currentInventoryComplete=false;
        fieldCheck("field ROG incomplete virtual inventory keeps the original physical-target fallback",
            hidHideVirtualPhysicalTargets(familySource(),fieldVirtualBefore,1,"ROG-root-cycle-regression")==hidHidePhysicalTargets(familySource()));
        currentInventoryComplete=true;
        fieldCheck("field ROG virtual planning cannot widen targets for multiple sources",
            hidHideVirtualPhysicalTargets(familySource(),fieldVirtualBefore,2,"ROG-root-cycle-regression")==hidHidePhysicalTargets(familySource()));
        fieldVirtualBefore.inverseRaw="unknown";
        fieldCheck("field ROG unknown inverse policy keeps the original virtual fallback",
            hidHideVirtualPhysicalTargets(familySource(),fieldVirtualBefore,1,"ROG-root-cycle-regression")==hidHidePhysicalTargets(familySource()));
        for(unsigned rejection=0;rejection<6;++rejection){
            configureFieldRog();
            auto& endpoint=xusbInventory.interfaces.front();
            if(rejection==0)endpoint.activeInterface=false;
            if(rejection==1)endpoint.ancestorMatched=false;
            if(rejection==2)endpoint.ancestorRoot+="-OTHER-PORT";
            if(rejection==3)endpoint.virtualDevice=true;
            if(rejection==4)endpoint.instanceId="HID\\VID_045E&PID_028E&IG_00\\FOREIGN";
            if(rejection==5)endpoint.instanceId+="\\EXTRA";
            enter();
            fieldCheck("field ROG HID syntax cannot bypass class, parent, VID/PID or virtual gates",writes.empty()&&gameRefreshes.empty()&&xusbRefreshes.empty()&&cycles.empty());
        }
        g_msiNativeForegroundTestIo.snapshot=fieldSnapshot;g_msiNativeForegroundTestIo.cycle=fieldCycle;
    }
    // Same production step/await/Stop; the already-applied journal is modeled at
    // its existing visibility I/O seam. No full Start, real Host or SDK process.
    {
        const auto savedEpoch=g_inputHostEpoch,savedDeadline=g_inputHostSwitchRecoveryStartDeadline;
        const auto savedRun=g_inputHostRunId;
        const bool savedGate=g_hardwareWriteGate.load(),savedCaptureStop=g_inputCaptureStop.load();
        const bool savedRevoked=g_inputHostPowerAdmissionRevoked.load();
        const auto savedTopology=g_xinputTopologyEpoch.load(),savedIdentity=g_xinputSlotIdentityEpoch.load();
        const auto savedReprobe=g_xinputSlotReprobeMask.load();
        const auto savedScanStart=g_xinputSlotFullScanEpochStart.load(),savedBoundaryEpoch=g_xinputBoundaryScanEpoch.load();
        const bool savedDirty=g_xinputDiscoveryDirty.load(),savedBoundary=g_xinputPreTargetBoundaryScanned.load(),savedScan=g_xinputSlotFullScanOnce.load();
        uint64_t postSequence=0;unsigned sourceFault=10,sourceReads=0,readmitCalls=0;int readmitResult=0;
        auto readmitIo=[&](){++readmitCalls;return readmitResult;};
        g_msiNativeForegroundTestIo.postHideReadmit=readmitIo;
        g_msiNativeForegroundTestIo.postHideSource=[&](){
            using namespace ymcc::input::recoveryHealth;
            Source value;value.sequence=++postSequence;value.started=value.completed=GetTickCount64();
            value.power=currentPowerGeneration();value.topology=g_xinputTopologyEpoch.load();
            value.identity=g_xinputSlotIdentityEpoch.load();value.live=value.stable=true;
            value.route=Route::XInput;value.incarnation=value.continuity=1;++sourceReads;
            const auto& lease=g_msiNativeForegroundLease;
            if(sourceFault==0)value.sequence=lease.postHideBaselineSequence;
            if(sourceFault==1)value.started=lease.postHideTerminalTick?lease.postHideTerminalTick-1:0;
            if(sourceFault==2)++value.power;
            if(sourceFault==3)++value.identity;
            if(sourceFault==4)++value.topology;
            if(sourceFault==5)value.live=false;
            if(sourceFault==6)value.stable=false;
            if(sourceFault==7)value.route=Route::Unspecified;
            if(sourceFault==8)value.incarnation=0;
            if(sourceFault==9)value.continuity=0;
            if(sourceFault==11)value.started=lease.postHideSourceAfterTick?lease.postHideSourceAfterTick-1:0;
            return value; // Source has no control-value/packet-change requirement.
        };
        g_msiNativeForegroundTestIo.postHideRootStarted=[&](const std::string& candidate){return rootPresent&&candidate==familyRoot;};
        using PostHidePower=ymcc::inputHost::sharedPower::Scope;
        ymcc::sleeppower::RevocationMirrors postHidePowerMirrors;
        std::shared_ptr<PostHidePower> postHideRequestPower;
        auto postSetup=[&](const char* persona="elite"){
            configureFamily(false);g_hardwareWriteGate=true;g_inputCaptureStop=false;g_inputHostPowerAdmissionRevoked=false;
            g_inputHostPrepared=g_inputHostPrepareMayHaveReachedHost=g_inputHostActive=false;
            g_inputHostStartBlocked=false;g_inputHostFaultHoldsStart=false;
            g_inputHostEpoch=51;g_inputHostRunId="offline-post-hide-original-R3";g_inputHostSwitchRecoveryStartDeadline=0;
            postSequence=sourceReads=readmitCalls=0;sourceFault=10;familyXusbResult=1;readmitResult=0;
            g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona=persona;
            const auto ticket=g_virtualStartProtection.admit(persona,inputHostStartProtectionNow()).requestId;
            g_inputHostStartProtectionBoundTicket=ticket;
            postHideRequestPower=PostHidePower::create(&readSharedSystemPower,postHidePowerMirrors,false,
                ymcc::inputHost::sharedPower::Use::Lifecycle);
            auto& journal=g_hidHideVisibilityJournal;journal=HidHideVisibilityJournal{};
            journal.active=true;journal.transactionId="offline-already-applied-post-hide";
            journal.physical=familySource();journal.physicalSources={journal.physical};
            journal.before.valid=true;journal.before.cloaking=cloak;journal.before.inverseRaw="off";
            journal.before.applications=apps;journal.before.hidden={handoffForeign};
            journal.hiddenByUs={U2W(familyRoot),U2W(familyHid)};hidden=journal.before.hidden;
            for(const auto& owned:journal.hiddenByUs)(void)msiNativeForegroundVisibility(owned,true);
            return ticket;
        };
        auto postStep=[&](uint64_t ticket){std::lock_guard hostLock(g_inputHostMx);return msiPostHideCycleStep(ticket);};
        auto postAwait=[&](uint64_t ticket,bool* cycleCompleted=nullptr){
            const InputHostRequestPowerScope request(postHideRequestPower);
            std::unique_lock<InputHostMutex> hostLock(g_inputHostMx);
            return ymStartAwaitGpdPostHideCycle(ticket,hostLock,cycleCompleted);
        };
        auto postReadmit=[&](uint64_t ticket){std::lock_guard hostLock(g_inputHostMx);return ymStartReadmitGpdPostHideSource(ticket);};
        auto postRetire=[&](){std::lock_guard hostLock(g_inputHostMx);return msiPostHideCancelForStop("offline-post-hide-retire");};
        auto noPostTarget=[&](){return !g_inputHostProcess&&!g_inputHostPrepared&&!g_inputHostPrepareMayHaveReachedHost&&!g_inputHostActive;};
        auto ticket=postSetup();const auto owned=g_hidHideVisibilityJournal.hiddenByUs;
        check("GPD post-hide owns one exact helper under original journal/request/run/epoch/power",
            postStep(ticket)==1&&xusbRefreshes==std::vector<std::string>{familyRoot}&&gameRefreshes.empty()&&cycles.empty()&&
            g_msiNativeForegroundLease.postHideCycle&&g_msiNativeForegroundLease.postHideTicket==ticket&&
            g_msiNativeForegroundLease.postHideRunId==g_inputHostRunId&&g_msiNativeForegroundLease.postHideEpoch==g_inputHostEpoch&&
            g_msiNativeForegroundLease.power==currentPowerGeneration()&&g_hidHideVisibilityJournal.hiddenByUs==owned&&writes.size()==2&&noPostTarget());
        check("GPD readmit cannot run before the same SDK helper terminal",
            postReadmit(ticket)==1&&readmitCalls==0&&sourceReads==0&&g_msiNativeForegroundCyclePending&&
            !g_msiNativeForegroundLease.postHideReadmitAttempted&&xusbRefreshes.size()==1&&noPostTarget());
        bool pending=true;const auto pendingPolls=polls;
        for(unsigned repeat=0;repeat<4;++repeat){const int result=postStep(ticket);pending=(result==1)&&pending;}
        check("GPD post-hide repeated pending polls retain the same writer without resend or source shortcut",
            pending&&polls==pendingPolls+4&&g_msiNativeForegroundCyclePending&&g_msiNativeForegroundLease.syntheticCycle&&
            xusbRefreshes.size()==1&&sourceReads==0&&writes.size()==2&&noUnhide()&&noPostTarget());
        pollResult=0;
        check("GPD post-hide waits for a new source baseline only after actual terminal poll",
            postStep(ticket)==1&&!g_msiNativeForegroundCyclePending&&g_msiNativeForegroundLease.cycleAccepted&&
            g_msiNativeForegroundLease.helperExitCode==0&&g_msiNativeForegroundLease.postHideTerminalTick&&
            g_msiNativeForegroundLease.postHideBaselineSequence==postSequence&&sourceReads==1&&xusbRefreshes.size()==1&&noPostTarget());
        const auto terminalBaseline=g_msiNativeForegroundLease.postHideBaselineSequence;
        readmitResult=1;bool readmitWaiting=true;
        for(unsigned repeat=0;repeat<3;++repeat){const int admitted=postReadmit(ticket),waiting=postStep(ticket);readmitWaiting=(admitted==1&&waiting==1)&&readmitWaiting;}
        check("GPD terminal readmit wait neither reissues cycle nor reads or publishes a premature source",
            readmitWaiting&&readmitCalls==3&&sourceReads==1&&!g_msiNativeForegroundLease.postHideReadmitAttempted&&
            !g_msiNativeForegroundLease.postHideReadmitted&&g_xinputSlotFullScanOnce&&
            !g_xinputPreTargetBoundaryScanned&&xusbRefreshes.size()==1&&writes.size()==2&&noPostTarget());
        readmitResult=0;const int readmitted=postReadmit(ticket);
        const auto bindingBaseline=g_msiNativeForegroundLease.postHideBaselineSequence;
        sourceFault=0;const int cachedAtReadmit=postStep(ticket);
        sourceFault=11;const int startedBeforeReadmit=postStep(ticket);
        check("GPD successful readmit is once only and requires a later sequence and read window",
            readmitted==0&&postReadmit(ticket)==0&&readmitCalls==4&&g_msiNativeForegroundLease.postHideReadmitAttempted&&
            g_msiNativeForegroundLease.postHideReadmitted&&bindingBaseline>terminalBaseline&&
            g_msiNativeForegroundLease.postHideSourceAfterTick>=g_msiNativeForegroundLease.postHideTerminalTick&&
            cachedAtReadmit==1&&startedBeforeReadmit==1&&xusbRefreshes.size()==1&&writes.size()==2&&noPostTarget());
        const char* sourceLabels[]={"GPD post-hide rejects a source sequence at baseline",
            "GPD post-hide rejects a read started before helper terminal",
            "GPD post-hide requires current source power, identity and topology",
            "GPD post-hide requires a live stable source read",
            "GPD post-hide requires XInput route and nonzero incarnation/continuity"};
        const std::vector<std::vector<unsigned>> sourceFaults={{0},{1},{2,3,4},{5,6},{7,8,9}};
        for(unsigned group=0;group<sourceFaults.size();++group){
            bool waiting=true;for(const auto fault:sourceFaults[group]){sourceFault=fault;const int result=postStep(ticket);waiting=(result==1)&&waiting;}
            check(sourceLabels[group],waiting&&g_msiNativeForegroundLease.active&&xusbRefreshes.size()==1&&writes.size()==2&&noPostTarget());
        }
        sourceFault=10;const auto beforeContinue=g_virtualStartProtection.view(inputHostStartProtectionNow());
        bool continuedCycleCompleted=false;const bool continued=postAwait(ticket,&continuedCycleCompleted);const auto afterContinue=g_virtualStartProtection.view(inputHostStartProtectionNow());
        check("GPD post-hide current neutral-capable Source lets only original R3 await continue without target creation",
            continued&&continuedCycleCompleted&&!g_msiNativeForegroundLease.active&&afterContinue.requestId==ticket&&afterContinue.fallbackAttempts==0&&
            afterContinue.remainingMs<=beforeContinue.remainingMs&&g_virtualStartProtection.canContinueExecution(ticket,"elite",inputHostStartProtectionNow())&&
            g_hidHideVisibilityJournal.hiddenByUs==owned&&xusbRefreshes.size()==1&&writes.size()==2&&noUnhide()&&noPostTarget());
        const char* contextLabels[]={"GPD post-hide expired original deadline rejects await and retains live writer",
            "GPD post-hide changed Host epoch/run rejects await and retains live writer",
            "GPD post-hide changed power rejects await and retains live writer",
            "GPD post-hide changed persona intent rejects await and retains live writer"};
        for(unsigned context=0;context<4;++context){
            bool rejected=true;
            for(unsigned variant=0;variant<(context==1?3U:context==3?2U:1U);++variant){
                ticket=postSetup();const int started=postStep(ticket);
                if(context==0){const auto now=inputHostStartProtectionNow();const auto view=g_virtualStartProtection.view(now);(void)g_virtualStartProtection.view(now+view.remainingMs);}
                bool familyRejected=true;
                if(context==1){if(variant==0)++g_inputHostEpoch;else if(variant==1)g_inputHostRunId+="-other-run";
                    else{g_machineIdentity.family=YmccFamily::AsusRogAllyX;g_machineIdentity.manufacturer="ASUSTEK COMPUTER INC.";g_machineIdentity.product="RC72LA";
                        familyRejected=postStep(ticket)==2&&g_msiNativeForegroundCyclePending;}}
                if(context==2)g_powerGeneration.fetch_add(1);
                if(context==3){g_realStickTest.virtualTargetPersona="steamdeck";
                    if(variant){const auto now=inputHostStartProtectionNow();(void)g_virtualStartProtection.finish(ticket,"failure",now);(void)g_virtualStartProtection.admit("steamdeck",now);}}
                const bool allowed=postAwait(ticket);
                const bool held=familyRejected&&g_msiNativeForegroundCyclePending&&g_msiNativeForegroundLease.syntheticCycle&&
                    g_msiNativeForegroundLease.postHideAborted&&g_msiNativeForegroundLease.postHideTicket==ticket&&
                    g_hidHideVisibilityJournal.active&&g_hidHideVisibilityJournal.hiddenByUs==owned&&writes.size()==2&&noUnhide()&&noPostTarget();
                pollResult=0;const bool retired=postRetire();
                rejected=(started==1&&!allowed&&held&&retired&&!g_msiNativeForegroundLease.active&&
                    !g_msiNativeForegroundCyclePending&&xusbRefreshes.size()==1&&writes.size()==2&&noUnhide()&&noPostTarget())&&rejected;
            }
            check(contextLabels[context],rejected);
        }
        ticket=postSetup();const int stopStarted=postStep(ticket);
        {std::lock_guard hostLock(g_inputHostMx);inputHostStopLocked("offline-post-hide-stop");inputHostStopLocked("offline-post-hide-stop");}
        check("GPD actual Stop returns before unhide or Host retirement while original helper is pending",
            stopStarted==1&&g_inputHostStartBlocked&&g_inputHostFaultHoldsStart&&g_msiNativeForegroundCyclePending&&
            g_msiNativeForegroundLease.postHideAborted&&g_msiNativeForegroundLease.deferredVirtualWork==std::vector<std::string>{msiPostHideCleanupWork(g_inputHostEpoch,g_inputHostRunId)}&&
            g_hidHideVisibilityJournal.hiddenByUs==owned&&xusbRefreshes.size()==1&&writes.size()==2&&noUnhide()&&noPostTarget());
        pollResult=0;
        check("GPD post-hide cancellation clears only retired helper lease and leaves journal return duty",
            postRetire()&&!g_msiNativeForegroundLease.active&&!g_msiNativeForegroundCyclePending&&
            g_hidHideVisibilityJournal.active&&g_hidHideVisibilityJournal.hiddenByUs==owned&&writes.size()==2&&noUnhide()&&
            virtualJobs==std::vector<std::string>{msiPostHideCleanupWork(g_inputHostEpoch,g_inputHostRunId)}&&noPostTarget());
        for(const bool asynchronous:{false,true}){
            ticket=postSetup();familyXusbResult=asynchronous?1:2;
            const bool started=!asynchronous||postStep(ticket)==1;pollResult=2;
            check(asynchronous?"GPD post-hide async SDK failure rejects original await without new target":
                "GPD post-hide immediate SDK failure rejects original await without new target",
                started&&!postAwait(ticket)&&!g_msiNativeForegroundLease.active&&!g_msiNativeForegroundCyclePending&&
                xusbRefreshes.size()==1&&sourceReads==0&&g_hidHideVisibilityJournal.hiddenByUs==owned&&writes.size()==2&&noUnhide()&&noPostTarget());
        }
        ticket=postSetup();const int readmitFailureStarted=postStep(ticket);pollResult=0;
        const int readmitFailureTerminal=postStep(ticket);readmitResult=2;
        check("GPD failed pre-target readmit rejects original await without publication or a second cycle",
            readmitFailureStarted==1&&readmitFailureTerminal==1&&!postAwait(ticket)&&readmitCalls==1&&sourceReads==1&&
            !g_msiNativeForegroundLease.active&&!g_msiNativeForegroundCyclePending&&xusbRefreshes.size()==1&&
            g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId==ticket&&
            g_hidHideVisibilityJournal.hiddenByUs==owned&&writes.size()==2&&noUnhide()&&noPostTarget());
        for(const bool carried:{true,false}){
            ticket=postSetup();auto& journal=g_hidHideVisibilityJournal;journal.before.hidden=hidden;
            if(!carried)journal.hiddenByUs.clear();const auto duty=journal.hiddenByUs;
            bool skippedCycleCompleted=true;const bool skippedAwait=postAwait(ticket,&skippedCycleCompleted);
            check(carried?"GPD HC carried prehidden journal skips repeat cycle":
                "GPD HC foreign prehidden root grants no new cycle authority",
                postStep(ticket)==0&&skippedAwait&&!skippedCycleCompleted&&xusbRefreshes.empty()&&gameRefreshes.empty()&&cycles.empty()&&
                !g_msiNativeForegroundLease.active&&journal.hiddenByUs==duty&&writes.size()==2&&noUnhide()&&noPostTarget());
        }
        for(const unsigned pathIndex:{0U,1U}){
            ticket=postSetup();auto& journal=g_hidHideVisibilityJournal;
            const auto missing=journal.hiddenByUs[pathIndex];journal.hiddenByUs.erase(journal.hiddenByUs.begin()+pathIndex);
            const bool ownershipRejected=postStep(ticket)==2;journal.hiddenByUs=owned;
            hidden.erase(std::remove(hidden.begin(),hidden.end(),missing),hidden.end());
            check(pathIndex==0?"GPD post-hide requires both journal-owned and current readback root":
                "GPD post-hide requires both journal-owned and current readback HID",
                ownershipRejected&&postStep(ticket)==2&&xusbRefreshes.empty()&&!g_msiNativeForegroundLease.active&&writes.size()==2&&noPostTarget());
        }
        const char* familyLabels[]={"ROG rejects a direct GPD await without device action","Xbox ROG rejects a direct GPD await without device action",
            "MSI rejects a direct GPD await without device action","OneX rejects a direct GPD await without device action",
            "AYA rejects a direct GPD await without device action"};
        for(unsigned family=0;family<5;++family){
            ticket=postSetup();
            if(family<2){g_machineIdentity.family=YmccFamily::AsusRogAllyX;g_machineIdentity.manufacturer="ASUSTEK COMPUTER INC.";g_machineIdentity.product=family==0?"RC72LA":"RC73XA";}
            if(family==2){g_machineIdentity.family=YmccFamily::MsiClaw;g_machineIdentity.manufacturer="MICRO-STAR INTERNATIONAL CO., LTD.";g_machineIdentity.product="MS-1T91";}
            if(family==3)g_machineIdentity.family=YmccFamily::OneXPlayer;
            if(family==4)g_machineIdentity.family=YmccFamily::Ayanero;
            const auto expected=family<2?Profile::Rog:family==2?Profile::Msi:Profile::Unsupported;
            const bool powerCurrent=postHideRequestPower&&postHideRequestPower->current();
            bool familyCycleCompleted=true;const bool familyAwait=postAwait(ticket,&familyCycleCompleted);
            check(familyLabels[family],powerCurrent&&nativeForegroundProfile()==expected&&postStep(ticket)==0&&!familyAwait&&!familyCycleCompleted&&
                refreshCount()==0&&sourceReads==0&&readmitCalls==0&&writes.size()==2&&noUnhide()&&
                g_hidHideVisibilityJournal.active&&g_hidHideVisibilityJournal.hiddenByUs==owned&&
                !g_msiNativeForegroundLease.active&&noPostTarget());
        }
        // Empty readmit callback: consume the real pre-admission rejection path
        // only. Never reach admission's OpenXInput resolver/optional device API.
        ticket=postSetup();const int maskStarted=postStep(ticket);pollResult=0;const int maskTerminal=postStep(ticket);
        g_msiNativeForegroundTestIo.postHideReadmit={};
        const auto connectedBefore=g_xinputConnectedMask,virtualBefore=g_xinputVirtualEndpointMask,unknownBefore=g_xinputSlotUnknownMask;
        const auto sourceMaskBefore=g_xinputPhysicalSourceMask;const bool lockedBefore=g_xinputPhysicalSourceLocked;
        g_xinputPhysicalSourceLocked=true;g_xinputPhysicalSourceMask=0;
        g_xinputPreTargetBoundaryScanned=true;g_xinputBoundaryScanEpoch=g_xinputTopologyEpoch.load();g_xinputSlotFullScanOnce=false;
        bool rejectedMasks=true;
        for(unsigned boundary=0;boundary<4;++boundary){
            g_xinputConnectedMask=boundary==2?3:2;g_xinputVirtualEndpointMask=boundary==1?2:0;
            g_xinputSlotUnknownMask=boundary==0?2:0;sourceCount=boundary==3?2:1;
            const int admitted=postReadmit(ticket);
            rejectedMasks=(admitted==(boundary<2?1:2)&&g_xinputPhysicalSourceLocked&&g_xinputPhysicalSourceMask==0&&
                !g_msiNativeForegroundLease.postHideReadmitAttempted&&!g_msiNativeForegroundLease.postHideReadmitted)&&rejectedMasks;
        }
        check("GPD real readmit rejects unknown, virtual, multiple-slot or nonunique identity before resetting old locked mask",
            maskStarted==1&&maskTerminal==1&&rejectedMasks&&readmitCalls==0&&sourceReads==1&&
            xusbRefreshes.size()==1&&g_hidHideVisibilityJournal.hiddenByUs==owned&&writes.size()==2&&noUnhide()&&noPostTarget());
        pollResult=0;(void)postRetire();g_msiNativeForegroundTestIo.postHideReadmit=readmitIo;
        // Real Readmit metadata/guards/reset, with only its final standard
        // admission leaf replaced. No resolver, device call or second pipeline.
        const auto primaryBefore=g_xinputPrimarySlot,semanticBefore=g_xinputSemanticSlot,preTargetBefore=g_xinputPreTargetSlots;
        const auto reconfirmBefore=g_xinputSourceReconfirmMask.load();const auto reconfirmMsiBefore=g_xinputReconfirmMsiGeneration;
        const auto reconfirmIdentityBefore=g_xinputReconfirmIdentity;const bool rejectedBefore=g_xinputReconfirmRejectLogged;
        const auto admittedBefore=g_xinputAdmittedMask,loggedAdmittedBefore=g_xinputLoggedAdmittedMask;
        ticket=postSetup();const int leafStarted=postStep(ticket);pollResult=0;const int leafTerminal=postStep(ticket);
        const auto leafTerminalBaseline=g_msiNativeForegroundLease.postHideBaselineSequence;
        g_msiNativeForegroundTestIo.postHideReadmit={};unsigned selectedLeafCalls=0;bool selectedSawReset=false;
        g_xinputConnectedMask=2;g_xinputVirtualEndpointMask=g_xinputSlotUnknownMask=0;
        g_xinputPhysicalSourceLocked=true;g_xinputPhysicalSourceMask=0;g_xinputPrimarySlot=g_xinputSemanticSlot=0;
        g_xinputPreTargetSlots=1;g_xinputSourceReconfirmMask=1;g_xinputReconfirmIdentity="retired-slot-zero";
        g_xinputReconfirmMsiGeneration=7;g_xinputReconfirmRejectLogged=true;g_xinputAdmittedMask=g_xinputLoggedAdmittedMask=1;
        g_xinputPreTargetBoundaryScanned=true;g_xinputBoundaryScanEpoch=g_xinputTopologyEpoch.load();g_xinputSlotFullScanOnce=false;
        g_msiNativeForegroundTestIo.postHideAdmitSelectedSource=[&](){
            ++selectedLeafCalls;const auto& lease=g_msiNativeForegroundLease;
            selectedSawReset=!g_xinputPhysicalSourceLocked&&g_xinputPhysicalSourceMask==0&&g_xinputPreTargetSlots==0&&
                g_xinputSourceReconfirmMask==0&&g_xinputReconfirmIdentity.empty()&&g_xinputReconfirmMsiGeneration==0&&
                !g_xinputReconfirmRejectLogged&&g_xinputAdmittedMask==0&&g_xinputLoggedAdmittedMask==0&&
                g_xinputConnectedMask==2&&g_xinputVirtualEndpointMask==0&&g_xinputSlotUnknownMask==0&&
                g_xinputPreTargetBoundaryScanned&&g_xinputBoundaryScanEpoch==g_xinputTopologyEpoch.load()&&
                lease.root==familyRoot&&lease.postHideTicket==ticket&&lease.postHideEpoch==g_inputHostEpoch&&
                lease.postHideRunId==g_inputHostRunId&&lease.power==currentPowerGeneration()&&
                ymcc::msi::samePhysicalLocation(lease.locations,std::vector<std::wstring>{location})&&noPostTarget();
            if(!selectedSawReset)return false;
            g_xinputPrimarySlot=g_xinputSemanticSlot=1;g_xinputPhysicalSourceMask=g_xinputPreTargetSlots=2;g_xinputPhysicalSourceLocked=true;
            return true; // Only the standard source-admission leaf's result is fake.
        };
        const auto leafDiscoveries=discoveries;const int leafReadmitted=postReadmit(ticket);
        check("GPD real Readmit validates exact root/current slot and resets old locked mask before one selected-source leaf",
            leafStarted==1&&leafTerminal==1&&leafReadmitted==0&&selectedLeafCalls==1&&selectedSawReset&&readmitCalls==0&&
            discoveries==leafDiscoveries+1&&g_msiNativeForegroundLease.postHideReadmitAttempted&&g_msiNativeForegroundLease.postHideReadmitted&&
            g_msiNativeForegroundLease.postHideBaselineSequence>leafTerminalBaseline&&
            g_xinputPhysicalSourceLocked&&g_xinputPhysicalSourceMask==2&&g_xinputPreTargetSlots==2&&
            g_xinputPrimarySlot==1&&g_xinputSemanticSlot==1&&xusbRefreshes.size()==1&&noPostTarget());
        sourceFault=0;const int leafCached=postStep(ticket);sourceFault=11;const int leafEarly=postStep(ticket);sourceFault=10;
        bool leafCycleCompleted=false;const bool leafContinued=postAwait(ticket,&leafCycleCompleted);
        check("GPD real Readmit slot1 binding still waits for newer current source before original await continues",
            leafCached==1&&leafEarly==1&&leafContinued&&leafCycleCompleted&&selectedLeafCalls==1&&readmitCalls==0&&
            !g_msiNativeForegroundLease.active&&g_xinputPhysicalSourceLocked&&g_xinputPhysicalSourceMask==2&&
            g_virtualStartProtection.canContinueExecution(ticket,"elite",inputHostStartProtectionNow())&&
            g_hidHideVisibilityJournal.hiddenByUs==owned&&xusbRefreshes.size()==1&&writes.size()==2&&noUnhide()&&noPostTarget());
        g_msiNativeForegroundTestIo.postHideAdmitSelectedSource={};g_msiNativeForegroundTestIo.postHideReadmit=readmitIo;
        g_xinputPrimarySlot=primaryBefore;g_xinputSemanticSlot=semanticBefore;g_xinputPreTargetSlots=preTargetBefore;
        g_xinputSourceReconfirmMask=reconfirmBefore;g_xinputReconfirmIdentity=reconfirmIdentityBefore;
        g_xinputReconfirmMsiGeneration=reconfirmMsiBefore;g_xinputReconfirmRejectLogged=rejectedBefore;
        g_xinputAdmittedMask=admittedBefore;g_xinputLoggedAdmittedMask=loggedAdmittedBefore;
        g_xinputConnectedMask=connectedBefore;g_xinputVirtualEndpointMask=virtualBefore;g_xinputSlotUnknownMask=unknownBefore;
        g_xinputPhysicalSourceMask=sourceMaskBefore;g_xinputPhysicalSourceLocked=lockedBefore;
        for(const char* persona:{"steamdeck","dualsense-edge","elite"}){
            ticket=postSetup(persona);
            const bool current=postHideRequestPower&&postHideRequestPower->current();
            const int started=postStep(ticket);pollResult=0;
            const int terminal=postStep(ticket),admitted=postReadmit(ticket);
            bool completed=false;const bool accepted=postAwait(ticket,&completed);
            const std::string currentLabel=std::string("GPD current post-hide request continues only its original persona: ")+persona;
            check(currentLabel.c_str(),
                current&&started==1&&terminal==1&&admitted==0&&accepted&&completed&&
                g_virtualStartProtection.canContinueExecution(ticket,persona,inputHostStartProtectionNow())&&
                !g_msiNativeForegroundLease.active&&xusbRefreshes.size()==1&&writes.size()==2&&noUnhide()&&noPostTarget());
            ticket=postSetup(persona);
            const bool captured=postHideRequestPower&&postHideRequestPower->current();
            if(postHideRequestPower)postHideRequestPower->cancel();
            completed=true;const bool cancelledAccepted=postAwait(ticket,&completed);
            const std::string cancelledLabel=std::string("GPD cancelled post-hide request cannot issue a refresh: ")+persona;
            check(cancelledLabel.c_str(),
                captured&&!cancelledAccepted&&!completed&&!g_msiNativeForegroundLease.active&&
                refreshCount()==0&&readmitCalls==0&&sourceReads==0&&writes.size()==2&&noUnhide()&&noPostTarget());
        }
        ticket=postSetup();postHideRequestPower.reset();
        bool missingPowerCompleted=true;
        const bool missingPowerAccepted=postAwait(ticket,&missingPowerCompleted);
        check("GPD unbound post-hide request cannot issue a refresh",
            !missingPowerAccepted&&!missingPowerCompleted&&!g_msiNativeForegroundLease.active&&
            refreshCount()==0&&readmitCalls==0&&sourceReads==0&&writes.size()==2&&noUnhide()&&noPostTarget());
        // Bound cleanup is a pre-target return duty, not a later target's Stop.
        ticket=postSetup();const auto validCleanup=msiPostHideCleanupWork(g_inputHostEpoch,g_inputHostRunId);
        bool sameTuple=false,expiredTuple=false;
        {std::lock_guard hostLock(g_inputHostMx);sameTuple=msiPostHideCleanupWorkCurrentLocked(validCleanup);
            const auto now=inputHostStartProtectionNow();const auto view=g_virtualStartProtection.view(now);
            (void)g_virtualStartProtection.view(now+view.remainingMs);expiredTuple=msiPostHideCleanupWorkCurrentLocked(validCleanup);}
        check("GPD bound cleanup keeps the same pre-target return duty after original UI expiry",sameTuple&&expiredTuple&&noPostTarget());
        const std::vector<std::vector<unsigned>> cleanupFaults={{0,1,5},{2,3,4}};
        for(unsigned group=0;group<cleanupFaults.size();++group){
            bool preserved=true;
            for(const auto fault:cleanupFaults[group]){
                ticket=postSetup();std::string cleanup=msiPostHideCleanupWork(g_inputHostEpoch,g_inputHostRunId);
                const bool dispatchWasCurrent=msiNativeForegroundBeforeVirtualWork(cleanup);
                if(fault==0)++g_inputHostEpoch;
                if(fault==1)g_inputHostRunId+="-replacement";
                if(fault==2)g_inputHostPrepared=true;
                if(fault==3)g_inputHostPrepareMayHaveReachedHost=true;
                if(fault==4)g_inputHostActive=true;
                if(fault==5)cleanup="fault-stop:post-hide-cycle-cancelled";
                const auto epoch=g_inputHostEpoch;const auto run=g_inputHostRunId;const auto visible=hidden;
                const bool prepared=g_inputHostPrepared,mayPrepare=g_inputHostPrepareMayHaveReachedHost,active=g_inputHostActive;
                const auto stopPolls=polls;bool stale=false;
                {std::lock_guard hostLock(g_inputHostMx);stale=!msiPostHideCleanupWorkCurrentLocked(cleanup);inputHostStopLocked(cleanup.c_str());}
                const bool dispatchHeld=!msiNativeForegroundBeforeVirtualWork(cleanup);
                preserved=(dispatchWasCurrent&&stale&&dispatchHeld&&g_inputHostEpoch==epoch&&g_inputHostRunId==run&&
                    g_inputHostPrepared==prepared&&g_inputHostPrepareMayHaveReachedHost==mayPrepare&&g_inputHostActive==active&&
                    g_hidHideVisibilityJournal.active&&g_hidHideVisibilityJournal.hiddenByUs==owned&&hidden==visible&&
                    writes.size()==2&&polls==stopPolls&&xusbRefreshes.empty()&&!g_postHideCycleOwned&&
                    !g_inputHostStartBlocked&&!g_inputHostFaultHoldsStart&&noUnhide())&&preserved;
            }
            check(group==0?"GPD stale epoch/run and legacy unbound cleanup retire at dispatch and final Stop throat":
                "GPD same-tuple prepared, possibly-prepared or active target cannot be stopped by old pre-target cleanup",preserved);
        }
        for(const bool unresolved:{true,false}){
            ticket=postSetup();const int drainStarted=postStep(ticket);
            const auto drainCleanup=msiPostHideCleanupWork(g_inputHostEpoch,g_inputHostRunId);
            {std::lock_guard hostLock(g_inputHostMx);inputHostStopLocked("offline-owned-drain-cancel");}
            if(unresolved)g_machineIdentity.resolved=false;
            else{g_machineIdentity.family=YmccFamily::AsusRogAllyX;g_machineIdentity.manufacturer="ASUSTEK COMPUTER INC.";g_machineIdentity.product="RC72LA";}
            const bool fenced=!msiNativeForegroundBeforeVirtualWork("persona-transition");
            check(unresolved?"GPD unresolved family retains owned writer BeforeVirtualWork fence":
                "GPD changed family retains old owned writer BeforeVirtualWork fence",
                drainStarted==1&&fenced&&g_postHideCycleOwned&&g_msiNativeForegroundCyclePending&&
                g_msiNativeForegroundLease.postHideCycle&&g_msiNativeForegroundLease.syntheticCycle&&
                g_msiNativeForegroundLease.postHideAborted&&g_msiNativeForegroundLease.postHideTicket==ticket&&
                g_hidHideVisibilityJournal.hiddenByUs==owned&&xusbRefreshes.size()==1&&writes.size()==2&&virtualJobs.empty()&&noUnhide()&&noPostTarget());
            msiNativeForegroundMaintenance();msiNativeForegroundHandleWork();
            check("GPD owned maintainer precedes family activation and cannot drop a still-live writer",
                g_postHideCycleOwned&&g_msiNativeForegroundCyclePending&&g_msiNativeForegroundLease.active&&
                g_msiNativeForegroundLease.syntheticCycle&&g_msiNativeForegroundLease.postHideTicket==ticket&&
                g_hidHideVisibilityJournal.hiddenByUs==owned&&xusbRefreshes.size()==1&&writes.size()==2&&virtualJobs.empty()&&noUnhide()&&noPostTarget());
            pollResult=0;msiNativeForegroundMaintenance();
            check("GPD family-independent maintainer drains only exact terminal writer then releases fence and replays bound cleanup",
                !g_postHideCycleOwned&&!g_msiNativeForegroundCyclePending&&!g_msiNativeForegroundLease.active&&
                virtualJobs==std::vector<std::string>{drainCleanup,"persona-transition"}&&
                msiNativeForegroundBeforeVirtualWork("persona-transition")&&g_hidHideVisibilityJournal.active&&
                g_hidHideVisibilityJournal.hiddenByUs==owned&&xusbRefreshes.size()==1&&writes.size()==2&&noUnhide()&&noPostTarget());
        }
        g_xinputTopologyEpoch=savedTopology;g_xinputSlotIdentityEpoch=savedIdentity;g_xinputSlotReprobeMask=savedReprobe;
        g_xinputSlotFullScanEpochStart=savedScanStart;g_xinputBoundaryScanEpoch=savedBoundaryEpoch;
        g_xinputDiscoveryDirty=savedDirty;g_xinputPreTargetBoundaryScanned=savedBoundary;g_xinputSlotFullScanOnce=savedScan;
        g_inputHostEpoch=savedEpoch;g_inputHostRunId=savedRun;g_inputHostSwitchRecoveryStartDeadline=savedDeadline;
        g_hardwareWriteGate=savedGate;g_inputCaptureStop=savedCaptureStop;g_inputHostPowerAdmissionRevoked=savedRevoked;
        g_inputHostStartBlocked=false;g_inputHostFaultHoldsStart=false;
    }

    reset();g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};
    std::cout<<"MSI_NATIVE_ONLY cases="<<cases<<" failures="<<failures<<" realHardwareAccess=false\n";
    return {cases,failures};
}
