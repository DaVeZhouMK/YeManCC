// Controlled effects only. Ownership, receipt cache, and revocation are production code.
static int motionHandle;
static void* g_gm=&motionHandle;
static std::chrono::steady_clock::time_point g_gmSessionStart{},g_gmLastTick{};
static ymcc::sensors::processing::Owner g_windowsProcessingOwner;
static std::uint64_t g_windowsProcessingEpoch=0;
static std::shared_ptr<const ymcc::sensors::processing::ReceiptCache> g_windowsProcessingReceipt;
static unsigned processedCalls=0,resetCalls=0,restoreCalls=0,clearStillCalls=0,offsetWrites=0,offsetReads=0;
static json lastCalibrationEvent,lastCalibrationLog;
static UINT64 ownerTick=0;
static UINT64 fixtureOwnerTick(){return ownerTick;}
static UINT64 currentPowerGeneration(){return 7;}
static bool inputCaptureWindowsCalibrationFrameCurrent(const ymcc::windows_motion::Stamp& value){return ymcc::windows_motion::current(value);}
static std::string inputCapturePrivateCalibrationRequestedKey(const WindowsSensorView&,const std::string&){std::abort();}
static std::string inputCaptureCalibrationStorageKey(const std::string& value){return value;}
static std::atomic<GyroCalibStage> g_gyroCalibStageAtomic{GyroCalibStage::None};
static std::atomic<bool> g_gyroCalibRequested{false},g_calibSourceAuto{false};
static std::shared_ptr<int> g_windowsManualGyroActive;
static std::atomic<std::shared_ptr<int>> g_windowsManualGyroRequest;
static std::optional<int> g_autoGyroActivePower;
static void inputCaptureRestoreManualGyroPrior(){++restoreCalls;}
static void inputCaptureGyroCalibrationStamp(json&){} // Power provenance has an independent fixture.
static void appendNativeLifecycleLog(const char* event,const json& row){if(std::string_view(event)=="gyro-calibration-result")lastCalibrationLog=row;}
static void gamepadSerialPostEvent(const char* event,const json& row){if(std::string_view(event)=="gyro.calibrate.result")lastCalibrationEvent=row;}
struct ApexFinalizeEligibility {
    const ymcc::reviewed_calibration::Source* expectedSource;
    bool powerCurrent,sourceCurrent;
    unsigned powerChecks=0,sourceChecks=0;
};
static ApexFinalizeEligibility* apexFinalizeEligibility=nullptr;
static bool inputCaptureGyroCalibrationPowerCurrent(){
    if(!apexFinalizeEligibility)std::abort(); // Already-retired sources must not enter either seam.
    ++apexFinalizeEligibility->powerChecks;
    return apexFinalizeEligibility->powerCurrent;
}
static bool inputCaptureReviewedCalibrationSourceCurrent(const ymcc::reviewed_calibration::Source& source){
    if(!apexFinalizeEligibility||apexFinalizeEligibility->expectedSource!=&source||
        apexFinalizeEligibility->powerChecks!=1)std::abort();
    ++apexFinalizeEligibility->sourceChecks;
    return apexFinalizeEligibility->sourceCurrent;
}
static void inputCaptureReviewedCalibrationFinish(const char*,const ymcc::reviewed_calibration::StorageReceipt&,bool,bool);
static void inputCaptureWindowsProcessingAbortCalibration(const char* reason);
static auto g_gmProcess=+[](void*,float,float,float,float,float,float,float){++processedCalls;};
static auto g_gmGetCal=+[]{};
static auto g_gmSetMode=+[](void*,int){};
static ymcc::reviewed_calibration::Offset effectiveOffset;
static bool offsetReadbackFails=false;
static auto g_gmSetOffset=+[](void*,float x,float y,float z,int weight){effectiveOffset={x,y,z,weight};++offsetWrites;};
static auto g_gmGetOffset=+[](void*,float* x,float* y,float* z){
    *x=offsetReadbackFails?std::numeric_limits<float>::quiet_NaN():effectiveOffset.x;
    *y=effectiveOffset.y;*z=effectiveOffset.z;++offsetReads;
};
static auto g_gmResetMotionApi=+[](void*){++resetCalls;};
static auto g_gmResetCal=+[](void*){};
static void ymccMadgwickResetOrientation(){}
static void inputCaptureGyroCalibrationClearStill(){++clearStillCalls;}
static void inputCapturePostCalibStatus(int){}
static std::atomic<bool> g_gmSessionResetRequested{false},g_autoCalibTrusted{false},g_autoCalibFinished{false};
static std::atomic<unsigned> g_autoCalibAttempts{0};
static UINT64 g_autoCalibWindowStart=0,g_gyroCalibBindingThisTick=0,g_gyroCalibSessionBinding=0,g_gyroCalibDeadline=0,g_gyroCalibProcessedTicks=0;
static bool g_gyroCalibFreshPairThisTick=false,g_gmProcessedThisTick=false,g_gmLastTickSet=false;
static float g_gyroCalibConfidence=0,g_gyroCalibOx=0,g_gyroCalibOy=0,g_gyroCalibOz=0;
static std::string g_calibRestoredDeviceId,g_gyroCalibSessionDeviceId;
static ymcc::reviewed_calibration::Context g_reviewedCalibrationContext;
static bool inputCaptureWindowsProcessingAdopt(WindowsSensorView&) noexcept;
static bool inputCaptureWindowsProcessingProcess(const WindowsSensorView&,float,float,float,float,float,float,float) noexcept;
static void inputCaptureWindowsProcessingNoteFrame(const WindowsSensorView&,bool) noexcept;

static void exerciseApexOwner(WindowsSensorView fresh){
    fresh.coherent=true;fresh.metadata.gyroPresent=fresh.metadata.accelPresent=true;
    fresh.submission.activeBinding=std::make_shared<std::atomic<std::uint64_t>>(fresh.submission.bindingGeneration);
    fresh.parts[0].receipt=1000;fresh.parts[0].sequence=283;fresh.parts[1].receipt=1350;fresh.parts[1].sequence=901;
    ownerTick=1350;
    auto warm=fresh;
    check(inputCaptureWindowsProcessingAdopt(warm),"APEX owner: pair accepted at exact 350 ms");
    const auto oldLease=warm.submission.processingLease;
    check(oldLease&&oldLease->load()&&g_windowsProcessingOwner.valid,"APEX owner: real processing lease established");
    auto process=[](const WindowsSensorView& view){return inputCaptureWindowsProcessingProcess(view,1,2,3,0,0,1,0.01f);};
    check(process(warm),"APEX owner: warm processor runs");
    inputCaptureWindowsProcessingNoteFrame(warm,true);
    const auto oldReceipt=g_windowsProcessingReceipt;
    check(oldReceipt&&oldReceipt->read(ownerTick,7).has_value(),"APEX owner: warm receipt is observable");
    const auto pendingRequest=std::make_shared<int>(1);
    g_windowsManualGyroActive=pendingRequest;g_windowsManualGyroRequest.store(pendingRequest);
    g_autoGyroActivePower=7;g_gyroCalibRequested.store(true);g_gyroCalibStageAtomic.store(GyroCalibStage::PollWait);
    ownerTick=1351;
    auto stale=fresh;stale.parts[1].receipt=ownerTick;stale.parts[1].sequence=902;
    check(!inputCaptureWindowsProcessingAdopt(stale),"APEX owner: stale gyro prevents reuse of live owner");
    check(!g_windowsProcessingOwner.valid&&!oldLease->load()&&!g_windowsProcessingReceipt,
          "APEX owner: actual lease and publication retire");
    check(!oldReceipt->read(ownerTick,7)&&!process(warm)&&processedCalls==1,
          "APEX owner: retained receipt and prior processed view cannot revive");
    check(restoreCalls==1,"APEX owner: staged manual calibration requests prior-state restore");
    check(lastCalibrationEvent.is_object()&&lastCalibrationEvent==lastCalibrationLog&&
        lastCalibrationEvent.at("reason")=="processing-source-unavailable"&&lastCalibrationEvent.at("source")=="manual"&&
        lastCalibrationEvent.at("saved")==false&&lastCalibrationEvent.at("applied")==false&&lastCalibrationEvent.at("ok")==false,
        "APEX owner: actual rejection reports manual calibration not saved or applied");
    check(!g_gyroCalibRequested.load()&&g_gyroCalibStageAtomic.load()==GyroCalibStage::None&&
        !g_windowsManualGyroActive&&!g_windowsManualGyroRequest.load()&&!g_autoGyroActivePower,
        "APEX owner: original abort and release clear the retired manual request");
    const auto oldClears=clearStillCalls;
    ownerTick=52000;
    stale.parts[1].receipt=ownerTick;stale.parts[1].sequence=903;
    check(!inputCaptureWindowsProcessingAdopt(stale)&&restoreCalls==1&&clearStillCalls==oldClears,"APEX owner: continuing stall does not abort the same owner twice");
    stale.parts[0].receipt=ownerTick;stale.parts[0].sequence=284;stale.parts[0].timestamp100ns=ownerTick*10000;
    check(inputCaptureWindowsProcessingAdopt(stale)&&stale.submission.processingLease!=oldLease&&resetCalls==1,
          "APEX owner: fresh gyro establishes a new lease after reset");
    check(process(stale)&&processedCalls==2&&!oldLease->load(),"APEX owner: only the new owner processes again");
    inputCaptureWindowsProcessingNoteFrame(stale,true);
    const auto resumed=g_windowsProcessingReceipt->read(ownerTick,7);
    check(resumed&&resumed->frame.gyroSequence==284,"APEX owner: resumed receipt carries the new gyro sequence");
}

static void exerciseApexAbortPreservesNewerRequest(){
    const auto older=std::make_shared<int>(1),newer=std::make_shared<int>(2);
    g_windowsManualGyroActive=older;g_windowsManualGyroRequest.store(newer);
    g_gyroCalibStageAtomic.store(GyroCalibStage::ExitManual);g_reviewedCalibrationContext.transaction.active=true;
    const auto priorEvent=lastCalibrationEvent;
    inputCaptureWindowsProcessingAbortCalibration("fixture-old-source-retired");
    check(!g_reviewedCalibrationContext.transaction.active&&!g_windowsManualGyroActive&&
        g_gyroCalibStageAtomic.load()==GyroCalibStage::None,"APEX abort: exit-manual clears old transaction");
    check(g_windowsManualGyroRequest.load()==newer&&lastCalibrationEvent==priorEvent,
        "APEX abort: old exit-manual cannot consume successor or repeat the result");
}

static void exerciseApexReviewedRollback(){
    // A source already retired by the caller; only the original GM owner may be rolled back.
    for(int scenario=0;scenario<3;++scenario){
        g_reviewedCalibrationContext={};
        auto& tx=g_reviewedCalibrationContext.transaction;
        tx.active=true;tx.source.handle=g_gm;tx.source.session=g_gmSessionStart;
        tx.source.gyroId="fixture-gyro";tx.source.power=7;tx.source.sample.bindingGeneration=6;
        tx.storageKey="fixture-key";tx.prior={1,2,3,4};tx.priorTrusted=tx.priorFinished=true;
        g_reviewedCalibrationContext.owner={g_gm,g_gmSessionStart,scenario==2?"successor-key":"fixture-key",9};
        g_autoCalibTrusted.store(scenario==2);g_autoCalibFinished.store(scenario==2);
        effectiveOffset={8,8,8,9};offsetWrites=offsetReads=0;offsetReadbackFails=(scenario==1);
        g_gyroCalibStageAtomic.store(GyroCalibStage::PollWait);
        inputCaptureWindowsProcessingAbortCalibration("processing-source-unavailable");
        if(scenario==2){
            check(offsetWrites==0&&offsetReads==0&&effectiveOffset.x==8&&g_autoCalibTrusted.load(),
                  "APEX rollback: retired transaction cannot touch a different current GM owner");
        }else{
            check(offsetWrites==1&&offsetReads==1&&effectiveOffset.x==1&&effectiveOffset.y==2&&effectiveOffset.z==3&&effectiveOffset.weight==4,
                  "APEX rollback: exact current owner receives restored prior values and actual readback");
            check(g_autoCalibTrusted.load()==(scenario==0)&&g_autoCalibFinished.load()==(scenario==0),
                  "APEX rollback: only verified restore retains old trust state");
        }
        check(lastCalibrationEvent==lastCalibrationLog&&lastCalibrationEvent.at("rolledBack")== (scenario==0)&&
            lastCalibrationEvent.at("reason")=="processing-source-unavailable"&&lastCalibrationEvent.at("sourceCurrent")==false&&
            lastCalibrationEvent.at("saved")==false&&lastCalibrationEvent.at("applied")==false&&lastCalibrationEvent.at("ok")==false,
            "APEX rollback: outcome separates readback rollback from source, save and application");
        check(!tx.active&&g_gyroCalibStageAtomic.load()==GyroCalibStage::None,"APEX rollback: retired transaction completes once");
    }
    offsetReadbackFails=false;
}

static void exerciseApexReviewedFinalize(){
    // Exercise the shared finalizer, not an APEX reviewed recipe or the real storage writer.
    struct Case {bool power,source,saved,applied;const char* reason;};
    const Case cases[]={
        {true,true,true,true,"saved-and-applied"},
        {true,false,true,true,"source-retired-before-finalize"},
        {false,true,true,true,"source-retired-before-finalize"},
        {true,true,false,true,"storage-readback-failed"},
        {true,true,true,false,"apply-not-verified"},
    };
    for(const auto& row:cases){
        const bool current=row.power&&row.source;
        const bool accepted=current&&row.saved&&row.applied;
        g_reviewedCalibrationContext={};
        auto& tx=g_reviewedCalibrationContext.transaction;
        tx.active=true;tx.source.handle=g_gm;tx.source.session=g_gmSessionStart;
        tx.source.gyroId="fixture-finalize-gyro";tx.source.power=7;tx.source.sample.bindingGeneration=19;
        tx.storageKey="fixture-finalize-key";tx.prior={1,2,3,4};
        g_reviewedCalibrationContext.owner={g_gm,g_gmSessionStart,tx.storageKey,9};
        g_autoCalibTrusted.store(false);g_autoCalibFinished.store(false);
        effectiveOffset=row.applied?ymcc::reviewed_calibration::Offset{8,8,8,7}:tx.prior;
        offsetWrites=offsetReads=0;g_gyroCalibConfidence=0.75f;
        const auto request=std::make_shared<int>(3);
        g_windowsManualGyroActive=request;g_windowsManualGyroRequest.store(request);
        g_gyroCalibStageAtomic.store(GyroCalibStage::PollWait);
        lastCalibrationEvent=lastCalibrationLog=nullptr;
        const ymcc::reviewed_calibration::StorageReceipt storage{true,row.saved,row.saved,
            row.saved?0ul:31ul,row.saved?"verified":"fixture-readback-failed",row.saved?"":"fixture-recovery"};
        ApexFinalizeEligibility eligibility{&tx.source,row.power,row.source};
        apexFinalizeEligibility=&eligibility;
        inputCaptureReviewedCalibrationFinish(current?row.reason:"saved-and-applied",storage,row.applied,true);
        apexFinalizeEligibility=nullptr;
        check(lastCalibrationEvent.at("reason")==row.reason&&lastCalibrationEvent.at("sourceCurrent")==current,
            "APEX finalize: revalidate source after verified apply before accepting result");
        check(eligibility.powerChecks==1&&eligibility.sourceChecks==(row.power?1u:0u),
            "APEX finalize: check power first and skip source after power loss");
        check(lastCalibrationEvent==lastCalibrationLog&&lastCalibrationEvent.at("ok")==accepted&&
            lastCalibrationEvent.at("saved")==row.saved&&lastCalibrationEvent.at("applied")==accepted&&
            lastCalibrationEvent.at("applyVerified")==row.applied&&lastCalibrationEvent.at("rolledBack")==!accepted,
            "APEX finalize: accepted apply and rollback do not rewrite receipt facts");
        check(lastCalibrationEvent.at("storageReplaced")==true&&lastCalibrationEvent.at("storageReadbackVerified")==row.saved&&
            lastCalibrationEvent.at("storageError")==storage.error&&lastCalibrationEvent.at("storageReason")==storage.reason&&
            lastCalibrationEvent.at("recoveryPath")==storage.recoveryPath&&lastCalibrationEvent.at("bindingGeneration")==19&&
            lastCalibrationEvent.at("powerGenerationAtStart")==7,
            "APEX finalize: retain storage and original source provenance");
        check(offsetWrites==(accepted?0u:1u)&&offsetReads==(accepted?0u:1u)&&
            effectiveOffset.x==(accepted?8:1)&&effectiveOffset.y==(accepted?8:2)&&effectiveOffset.z==(accepted?8:3)&&
            effectiveOffset.weight==(accepted?7:4)&&g_reviewedCalibrationContext.owner.weight==(accepted?7:4)&&
            g_autoCalibTrusted.load()==accepted&&g_autoCalibFinished.load()==accepted,
            "APEX finalize: publish trust only on acceptance; otherwise restore and read back owned offset");
        check(tx.active==current&&g_gyroCalibStageAtomic.load()==(current?GyroCalibStage::ExitManual:GyroCalibStage::None)&&
            g_windowsManualGyroActive==(current?request:nullptr)&&g_windowsManualGyroRequest.load()==(current?request:nullptr),
            "APEX finalize: retain current request through exit; immediately release retired request");
        if(current){
            const auto event=lastCalibrationEvent;
            inputCaptureWindowsProcessingAbortCalibration("fixture-exit-after-finalize");
            check(!tx.active&&!g_windowsManualGyroActive&&!g_windowsManualGyroRequest.load()&&
                g_gyroCalibStageAtomic.load()==GyroCalibStage::None&&lastCalibrationEvent==event&&lastCalibrationLog==event,
                "APEX finalize: exit cleanup releases the current request without rewriting the outcome");
        }
    }
}
