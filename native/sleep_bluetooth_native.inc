// Sleep policy consumes admitted native events only. No display hints or polling.
namespace sleepBluetoothPolicy {
static std::atomic<uint64_t> cycle{0}, interactiveCycle{0}, queuedRestore{0};
// An admitted interactive wake and a writable Ready publication may arrive
// in either order. Never carry the wake across a different power scope.
static std::atomic<uint64_t> interactiveGeneration{0},interactiveSerial{0};
struct CanceledRestore {uint64_t token,generation,serial,sequence;ULONGLONG tick;};
static std::atomic<std::shared_ptr<const CanceledRestore>> canceledRestore;
static constexpr ULONGLONG restoreHandoffMs=10000;
// Prepare only a cross-apartment reference to one Bluetooth adapter. Its
// state and write authorization are always checked at the actual operation.
// Device-change ingress already advances g_cpuPolicyTopologyEpoch.
using BluetoothRadio=winrt::Windows::Devices::Radios::Radio;
struct PreparedRadio {
    uint64_t topology,forCycle,publishedTick;
    winrt::agile_ref<BluetoothRadio> device;
};
static std::atomic<std::shared_ptr<const PreparedRadio>> prepared;
static std::atomic<bool> preparing{false};
// Export accumulated consumer activity even when no worker reached the
// per-operation journal. These counters never grant a power transition.
static std::atomic<uint64_t> preparationStarts{0},preparationPublishes{0};
static std::atomic<uint64_t> disableQueueFailures{0},restoreQueueFailures{0};
static json snapshot() {
    return {{"schemaVersion",1},{"scope","current-process"},{"snapshotAtomic",false},
        {"powerActionAuthorized",false},{"modeAtExport",sleepBluetoothName()},
        {"preparationStarts",preparationStarts.load()},{"preparationPublishes",preparationPublishes.load()},
        {"admittedCycles",cycle.load()},{"disableQueueFailures",disableQueueFailures.load()},
        {"restoreQueueFailures",restoreQueueFailures.load()}};
}
static void prepare(bool settledTopology=false) noexcept {
    // Coalesce PnP and Ready notifications. The only work here is an
    // asynchronous lookup of the local radio, never a scan of paired devices.
    if(!g_guardEnabled||g_sleepBluetooth.load()==SleepBluetooth::Keep||g_aiFanMockSession.isolated||
       g_exitRequested.load()||g_poolCancel.load()||!hardwareWriteAllowed())return;
    if(preparing.exchange(true))return;
    const auto topology=g_cpuPolicyTopologyEpoch.load();
    const auto token=cycle.load();
    static uint64_t lastTopology=0,lastCycle=0,lastOffer=0;
    // preparing serializes the offer and its worker. A failed lookup or
    // revoked Ready can consume one later offer from the existing events.
    static bool published=false,retried=false;
    const auto now=GetTickCount64();
    const bool same=lastTopology==topology&&lastCycle==token;
    if((same&&(published||retried))||
       (!settledTopology&&lastOffer&&lastCycle==token&&now-lastOffer<1500)){
        preparing.store(false);
        return;
    }
    const auto generation=currentPowerGeneration();
    const auto serial=g_sharedPowerSuspendSerial.load();
    try{
        if(poolSubmit([=]{
            struct Complete { ~Complete(){preparing.store(false);} } done;
            // Pool rejection consumes no lookup attempt.
            published=false;
            retried=same;
            lastTopology=topology;
            lastCycle=token;
            lastOffer=now;
            ++preparationStarts;
            const auto valid=[&]{
                return !g_exitRequested.load()&&!g_poolCancel.load()&&cycle.load()==token&&
                    currentPowerGeneration()==generation&&g_sharedPowerSuspendSerial.load()==serial&&
                    topology==g_cpuPolicyTopologyEpoch.load()&&g_sleepBluetooth.load()!=SleepBluetooth::Keep&&
                    hardwareWriteAllowed();
            };
            if(!valid()||FAILED(RoInitialize(RO_INIT_MULTITHREADED)))return;
            struct End { ~End(){RoUninitialize();} } end;
            try{
                BluetoothRadio device{nullptr};
                auto selected=gameMenuTools::selectRadio(false,true,device);
                if(!selected.value("ok",false)||!valid())return;
                auto item=std::make_shared<const PreparedRadio>(PreparedRadio{
                    topology,token+1,GetTickCount64(),winrt::agile_ref<BluetoothRadio>(device)});
                if(valid()){
                    prepared.store(std::move(item));
                    published=true;
                    ++preparationPublishes;
                }
            }catch(...){ /* Cold selection remains available at confirmed suspend. */ }
        }))return;
    }catch(...){}
    preparing.store(false);
}
// UI thread only. A PnP burst can invalidate a just-published reference
// inside the normal 1500 ms throttle. Offer one read-only refresh after
// the last notification, never a sleep probe or a radio state write.
static constexpr UINT_PTR settleTimer=0xA21C;
struct TopologyOffer {
    uint64_t token=0,generation=0,serial=0,topology=0;
    ULONGLONG due=0;
};
static TopologyOffer offer;
static uint64_t settledCycle=0;
static void topologyChanged(HWND h) noexcept {
    prepare();
    const auto token=cycle.load();
    if(!token||settledCycle==token||!h||!g_guardEnabled||g_exitRequested.load()||
       g_poolCancel.load()||g_aiFanMockSession.isolated||
       g_sleepBluetooth.load()==SleepBluetooth::Keep||!hardwareWriteAllowed())return;
    const auto item=prepared.load();
    const auto topology=g_cpuPolicyTopologyEpoch.load();
    const auto now=GetTickCount64();
    if(!item||item->forCycle!=token+1||item->topology==topology||now-item->publishedTick>=1500)return;
    if(SetTimer(h,settleTimer,250,nullptr))
        offer={token,currentPowerGeneration(),g_sharedPowerSuspendSerial.load(),topology,now+250};
}
static void topologySettled(HWND h) noexcept {
    const auto now=GetTickCount64();
    if(offer.token&&now<offer.due)return; // queued tick before a later reset
    KillTimer(h,settleTimer);
    const auto pending=offer;
    offer={};
    if(!pending.token||pending.token==settledCycle||now-pending.due>=1000||
       pending.token!=cycle.load()||pending.generation!=currentPowerGeneration()||
       pending.serial!=g_sharedPowerSuspendSerial.load()||pending.topology!=g_cpuPolicyTopologyEpoch.load())return;
    const auto item=prepared.load();
    if(!item||item->forCycle!=pending.token+1||item->topology==pending.topology)return;
    settledCycle=pending.token;
    prepare(true);
}
static void releaseQueued(uint64_t token) noexcept {
    queuedRestore.compare_exchange_strong(token,0);
}
// Observe only this pending disable. A delayed event owns just its own tick,
// never a stack pointer, radio reference, permission or recovery action.
// Receipt order alone cannot distinguish a prompt observation from a
// delayed callback delivered after a long sleep but before the next PBT.
static constexpr ULONGLONG suspendWindowMs=1000;
static bool inSuspendWindow(ULONGLONG receipt,ULONGLONG tick) noexcept {
    return receipt&&tick>=receipt&&tick-receipt<suspendWindowMs;
}
static const char* offWindowEvidence(bool restore,ULONGLONG receipt,ULONGLONG request,
        ULONGLONG event,ULONGLONG sample,ULONGLONG readback,bool sameSequence) noexcept {
    if(restore||!request)return "not-applicable";
    const auto prompt=[&](ULONGLONG tick){return tick>=request&&inSuspendWindow(receipt,tick);};
    if(prompt(event)||prompt(sample)||(sameSequence&&prompt(readback)))return "off-in-window";
    if(readback&&!sameSequence)return "off-readback-sequence-changed-at-log";
    if(event||sample||readback)return "off-outside-window";
    return "unknown";
}
struct OffObservation {
    std::shared_ptr<std::atomic<ULONGLONG>> eventTick;
    ULONGLONG sampleTick=0;
    bool subscribed=false,sampleFailed=false;
    void arm(const BluetoothRadio& radio,uint64_t sequence,ULONGLONG receipt,BluetoothRadio::StateChanged_revoker& revoker) noexcept {
        using winrt::Windows::Devices::Radios::RadioState;
        try{
            eventTick=std::make_shared<std::atomic<ULONGLONG>>(0);
            revoker=radio.StateChanged(winrt::auto_revoke,[stamp=eventTick,sequence,receipt](const BluetoothRadio& sender,const auto&) noexcept {
                try{
                    if(stamp->load()||!inSuspendWindow(receipt,GetTickCount64())||g_sleepPowerDispatch.observedSequence()!=sequence||
                       sender.State()!=RadioState::Off)return;
                    const auto tick=GetTickCount64();
                    ULONGLONG empty=0;
                    if(g_sleepPowerDispatch.observedSequence()==sequence)stamp->compare_exchange_strong(empty,tick);
                }catch(...){}
            });
            subscribed=true;
        }catch(...){}
        // The state may already have changed before subscription. One sample,
        // no waiting for an event and no retries on failure.
        try{
            if(inSuspendWindow(receipt,GetTickCount64())&&g_sleepPowerDispatch.observedSequence()==sequence&&radio.State()==RadioState::Off){
                const auto tick=GetTickCount64();
                if(g_sleepPowerDispatch.observedSequence()==sequence)sampleTick=tick;
            }
        }catch(...){sampleFailed=true;}
    }
};
static void run(bool restore,uint64_t token,uint64_t generation,uint64_t serial,
                uint64_t sequence,ULONGLONG started,ULONGLONG receiptTick,SleepBluetooth mode,ULONGLONG handoffTick=0) {
    using namespace gameMenuTools;
    const auto topology=g_cpuPolicyTopologyEpoch.load();
    const auto current=[&]{
        if(g_exitRequested.load()||g_poolCancel.load()||g_aiFanMockSession.isolated||
           cycle.load()!=token||currentPowerGeneration()!=generation||
           g_sharedPowerSuspendSerial.load()!=serial||mode!=g_sleepBluetooth.load())return false;
        if(restore)return interactiveCycle.load()==token&&hardwareWriteAllowed()&&
            (!handoffTick||(GetTickCount64()-handoffTick<restoreHandoffMs&&
                g_sleepPowerDispatch.observedSequence()==sequence&&topology==g_cpuPolicyTopologyEpoch.load()));
        const auto phase=g_powerLifecycle.load();
        // The one-second budget starts at receipt ingress, including time
        // queued behind the window thread and any suspension of this worker.
        return topology==g_cpuPolicyTopologyEpoch.load()&&interactiveCycle.load()!=token&&inSuspendWindow(receiptTick,GetTickCount64())&&
            (phase==PowerLifecycle::Suspending||phase==PowerLifecycle::Suspended)&&
            g_sleepPowerDispatch.observedSequence()==sequence;
    };
    const auto workerTick=GetTickCount64();
    ULONGLONG powerCallTick=0;
    RadioWriteEvidence evidence;
    OffObservation off;
    const char* selection=restore?"restore-live":"not-reached";
    uint64_t cachedTopology=0,cachedCycle=0,publishedTick=0;
    bool restoreOwned=false,preparedHit=false,preparedResolveFailed=false;
    ULONGLONG selectTick=0,selectedTick=0;
    const auto operate=[&]()->json{
        std::unique_lock guard(wirelessLock,std::defer_lock);
        if(!(restore?guard.try_lock_for(std::chrono::seconds(9)):guard.try_lock()))return fail("wireless-busy");
        if(!current())return fail("expired");
        restoreOwned=sleepDisabledRadio.has_value();
        if(restore&&!restoreOwned)return {{"ok",true},{"changed",false},{"skipped","no-owned-disable"}};
        if(FAILED(RoInitialize(RO_INIT_MULTITHREADED)))return fail("radio-unavailable");
        struct End{~End(){RoUninitialize();}} end;
        Radio device{nullptr};
        selectTick=GetTickCount64();
        if(!restore){
            const auto item=prepared.load();
            if(item){
                cachedTopology=item->topology;
                cachedCycle=item->forCycle;
                publishedTick=item->publishedTick;
            }
            if(!item)selection="no-reference";
            else if(cachedCycle!=token)selection="cycle-mismatch";
            else if(cachedTopology!=topology)selection="topology-changed";
            else{
                // A stale cross-thread reference can throw before any write.
                // Allow the same guarded live lookup as a cache miss.
                try{device=item->device.get();}catch(...){device=nullptr;}
                preparedHit=bool(device);
                preparedResolveFailed=!preparedHit;
                selection=preparedHit?"prepared":"resolve-failed";
            }
        }
        if(!device){
            if(!current())return fail("expired");
            auto selected=selectRadio(false,true,device);
            if(!selected.value("ok",false))return selected;
        }
        selectedTick=GetTickCount64();
        if(!current())return nullptr; // No write. A later Ready can still deliver this restore.
        powerCallTick=GetTickCount64();
        BluetoothRadio::StateChanged_revoker revoker;
        try {
            return setRadioPower(device,restore?RadioState::On:RadioState::Off,
            restore?RadioAction::Restore:RadioAction::Suspend,current,mode==SleepBluetooth::Temporary,&evidence,
            [&]() noexcept {if(!restore&&current())off.arm(device,sequence,receiptTick,revoker);});
        } catch(...) {
            // The device may have converged despite an unavailable async
            // result. Reconcile under the same lock, never infer API success.
            if(!restore||!restoreOwned||!evidence.submittedTick||evidence.returnedTick||!current()||
               !sleepDisabledRadio||*sleepDisabledRadio!=device.Name())throw;
            evidence.readbackState=device.State();
            evidence.readbackTick=GetTickCount64();
            if(!current())throw;
            if(evidence.readbackState==RadioState::On){
                sleepDisabledRadio.reset();
                return {{"ok",true},{"changed",false},{"observedOnAfterException",true}};
            }
            if(!handoffTick&&evidence.restoreCanceled&&evidence.readbackState==RadioState::Off&&
               sequence&&g_sleepPowerDispatch.observedSequence()==sequence){
                canceledRestore.store(std::make_shared<const CanceledRestore>(
                    CanceledRestore{token,generation,serial,sequence,evidence.readbackTick}));
            }
            throw;
        }
    };
    json result;
    try{result=operate();}catch(...){result=fail("radio-operation-failed");}
    // Only a retired admission before a confirmed write can wait for another
    // Ready. Do not replay permission errors or repeat a device write on refresh.
    if(restore && !handoffTick && (result.is_null() || (result.is_object()&&result.value("error","")=="expired")))
        releaseQueued(token);
    try{
        using winrt::Windows::Devices::Radios::RadioState;
        const auto stateName=[](RadioState s){
            return s==RadioState::On?"on":s==RadioState::Off?"off":s==RadioState::Disabled?"disabled":"unknown";
        };
        const auto observed=g_sleepPowerDispatch.observedSequence();
        const auto eventTick=off.eventTick?off.eventTick->load():0;
        const bool checkedOff=!restore&&evidence.readbackTick&&evidence.readbackState==RadioState::Off;
        // A changed sequence is a conservative cutoff, even for a duplicate.
        // Never infer a physical transition time from a delayed readback.
        const auto beforeNext=eventTick||off.sampleTick||(checkedOff&&observed==sequence);
        const char* timing=restore||!evidence.requestTick?"not-applicable":
            beforeNext?"off-observed-before-next-receipt":"unknown";
        const json radioReceipt={{"generation",generation},{"cycle",token},
        {"timingSchema",3},{"offWindowMs",suspendWindowMs},
        {"offWindowEvidence",offWindowEvidence(restore,receiptTick,evidence.requestTick,eventTick,
            off.sampleTick,checkedOff?evidence.readbackTick:0,observed==sequence)},{"selectionPath",selection},{"selectionTopology",topology},
        {"preparedTopology",cachedTopology},{"preparedForCycle",cachedCycle},{"preparedPublishedTickMs",publishedTick},
        {"initialState",stateName(evidence.initialState)},{"initialStateTickMs",evidence.initialTick},
        {"setStateSubmittedTickMs",evidence.submittedTick},{"readbackTickMs",evidence.readbackTick},
        {"readbackState",stateName(evidence.readbackState)},{"sequenceAtLog",observed},
        {"offObservation",timing},{"offEventSubscribed",off.subscribed},{"offEventTickMs",eventTick},
        {"offSampleTickMs",off.sampleTick},{"offSampleFailed",off.sampleFailed},
        {"action",restore?"restore":"disable"},{"temporary",mode==SleepBluetooth::Temporary},
        {"suspendSerial",serial},{"sequenceAtAdmission",sequence},{"queuedTickMs",started},
        {"workerTickMs",workerTick},{"radioHelperTickMs",powerCallTick},{"completedTickMs",GetTickCount64()},
        {"suspendReceiptTickMs",receiptTick},{"setStateStartedTickMs",evidence.requestTick},
        {"setStateReturnedTickMs",evidence.returnedTick},{"setStateAllowed",evidence.allowed},
        {"preparedRadio",preparedHit},{"preparedResolveFailed",preparedResolveFailed},
        {"selectionStartedTickMs",selectTick},{"selectionFinishedTickMs",selectedTick},
        {"accessStartedTickMs",evidence.accessTick},{"accessReturnedTickMs",evidence.accessReturnTick},
        {"restoreCanceledConfirmed",evidence.restoreCanceled},{"restoreHandoff",handoffTick!=0},
        {"ownedBeforeOperation",restoreOwned},{"currentOnReturn",current()},
        {"result",result.is_null()?fail("superseded"):result}};
        sgRecordFact("sleep-bluetooth",radioReceipt);
        sleepBatteryHistory::radioFact(radioReceipt);
    }catch(...){}
}
static void schedule(bool restore,uint64_t token,uint64_t sequence,uint64_t generation,uint64_t serial,
                     ULONGLONG receiptTick=0,ULONGLONG handoffTick=0) {
    const auto started=GetTickCount64();
    const auto mode=g_sleepBluetooth.load();
    if(mode!=SleepBluetooth::Keep&&(!restore||mode==SleepBluetooth::Temporary)){
        try{
            if(poolSubmit([=]{run(restore,token,generation,serial,sequence,started,receiptTick,mode,handoffTick);}))return;
        }catch(...){}
        if(restore)++restoreQueueFailures;
        else ++disableQueueFailures;
    }
    if(restore&&!handoffTick)releaseQueued(token);
}
}
static void sgBluetoothSuspend(uint64_t generation,uint64_t sequence) noexcept {
    using namespace sleepBluetoothPolicy;
    if(generation!=currentPowerGeneration()||!g_guardEnabled||g_aiFanMockSession.isolated||
       g_sleepBluetooth.load()==SleepBluetooth::Keep||g_exitRequested.load())return;
    try{
        const auto receipt=g_sleepPowerDispatch.latestActualSuspend();
        if(!sequence||receipt.sequence!=sequence||!receipt.tick)return;
        const auto serial=g_sharedPowerSuspendSerial.load();
        // A ModernJoin may be delivered twice. Only a new admitted power
        // scope starts a new radio cycle. All suspend calls are window-owned.
        static uint64_t lastGeneration=0,lastSerial=0;
        if(lastGeneration==generation&&lastSerial==serial)return;
        lastGeneration=generation;
        lastSerial=serial;
        schedule(false,++cycle,sequence,generation,serial,receipt.tick);
    }catch(...){}
}
static void sgBluetoothWake(bool interactive) noexcept {
    using namespace sleepBluetoothPolicy;
    const auto token=cycle.load();
    if(!token||g_sleepBluetooth.load()!=SleepBluetooth::Temporary)return;
    const auto generation=currentPowerGeneration();
    const auto serial=g_sharedPowerSuspendSerial.load();
    if(interactive){
        interactiveGeneration.store(generation);
        interactiveSerial.store(serial);
        interactiveCycle.store(token);
    }
    if(interactiveCycle.load()!=token||interactiveGeneration.load()!=generation||interactiveSerial.load()!=serial||
       !hardwareWriteAllowed())return;
    const auto sequence=g_sleepPowerDispatch.observedSequence();
    ULONGLONG handoffTick=0;
    if(queuedRestore.exchange(token)==token){
        // A second Ready alone is insufficient. Require a new interactive
        // generation AND notification in the same suspend, once, after a
        // confirmed canceled operation with an actual Off readback.
        auto prior=canceledRestore.load();
        if(!prior||prior->token!=token||prior->serial!=serial||prior->generation==generation||
           sequence<=prior->sequence||!prior->tick||GetTickCount64()-prior->tick>=restoreHandoffMs)return;
        handoffTick=prior->tick;
        if(!canceledRestore.compare_exchange_strong(prior,{}))return;
    }
    try{schedule(true,token,sequence,generation,serial,0,handoffTick);}
    catch(...){if(!handoffTick)releaseQueued(token);}
}
