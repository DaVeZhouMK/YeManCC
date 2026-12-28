// UI-owned, one-shot consumer of existing Ready, S3 completion and PBT receipts.
// No wake-source inference from PBT 7, no new power subscription or polling.
namespace deckShelf {
using ymcc::deckS3::Cycle;
static constexpr UINT_PTR timer=0xA21B;
static Cycle pending{};
static ULONGLONG considered=0;
// A repair which immediately wakes again cannot start a chain of retries.
// Re-arm only after a new input or an explicit preference change.
static ULONGLONG lastRepair=0,lastRepairPreference=0;
static void record(const Cycle& c,const char* reason,bool called=false,bool accepted=false) noexcept {
    try { sgRecordFact("sleep-deck-s3-shelf",{{"reason",reason},{"generation",c.generation},
        {"suspendSerial",c.serial},{"notificationSequence",c.notification},{"suspendSequence",c.suspendSequence},
        {"suspendFileTime100ns",c.suspendTime},{"resumeFileTime100ns",c.resumeTime},
        {"original107FileTime100ns",c.original107},{"elapsedMs",c.resumeTick-c.suspendTick},
        {"enabled",bool(c.preference&1)},{"profile","all-s3-durations"},
        {"graceMs",ymcc::deckS3::graceMs},{"wakeSourceProven",false},{"apiCalled",called},
        {"apiAccepted",accepted},{"detailLogsRequired",false},{"mandatoryEvidence",true}}); } catch(...) {}
}
static Cycle capture(const ymcc::sleeppower::SharedPowerV1& power) {
    const auto ready=readPowerResumeReady(power.generation);
    const auto suspend=g_sleepPowerDispatch.latestActualSuspend();
    const auto resume=g_sleepPowerDispatch.latestResumeBoundary();
    const auto source=ymcc::powerSource::snapshot();
    if(!ready.ticket||ready.origin!=PowerResumeReadyReceipt::Origin::Interactive||
       ready.boundary.suspendSerial!=power.suspendSerial||!ready.boundary.interactiveWakeCutoff||
       !suspend||suspend.sequence!=ready.boundary.sequence||!resume||
       resume.sequence!=power.observedNotificationSequence||
       (resume.type!=PBT_APMRESUMESUSPEND&&resume.type!=PBT_APMRESUMEAUTOMATIC)||
       resume.fileTime100ns<ready.boundary.interactiveWakeCutoff||
       resume.fileTime100ns-ready.boundary.interactiveWakeCutoff>20000000ULL||
       !source.known||source.ac!=0||!g_guardEnabled||g_exitRequested.load()||g_aiFanMockSession.isolated||
       !g_machineIdentity.resolved||g_machineIdentity.family!=YmccFamily::ValveSteamDeck||
       !sharedPowerLifecycleCurrent(power))return {};
    const auto original=g_sgKernelCycles.liveS3For(power.generation,suspend.fileTime100ns);
    if(!original||sgSleepTimeoutSuccessfulExitTime()!=original)return {};
    return {power.generation,power.suspendSerial,power.observedNotificationSequence,suspend.sequence,
            suspend.tick,suspend.fileTime100ns,resume.tick,resume.fileTime100ns,original,
            source.revision,g_sgDeckS3Preference.load()};
}
static bool repairAlreadyTried(const Cycle& c) {
    if(!lastRepair||lastRepairPreference!=c.preference||g_sgDeckPadActivity.load()>lastRepair)return false;
    LASTINPUTINFO input{sizeof(input)};
    if(!GetLastInputInfo(&input)||!input.dwTime)return true;
    const auto now=GetTickCount64();
    const auto age=static_cast<DWORD>(now)-input.dwTime;
    return now<=lastRepair||now-lastRepair>=0x80000000ULL||age>=now-lastRepair;
}
static bool idle(const Cycle& c) {
    LASTINPUTINFO input{sizeof(input)};
    return GetLastInputInfo(&input)&&c.quiet(GetTickCount64(),input.dwTime,g_sgDeckPadActivity.load());
}
static void ready(HWND window,const ymcc::sleeppower::SharedPowerV1& power) noexcept {
    using namespace ymcc::deckS3;
    if(!window||!power.suspendSerial||power.suspendSerial<=considered||
       !g_machineIdentity.resolved||g_machineIdentity.family!=YmccFamily::ValveSteamDeck)return;
    try {
        const auto c=capture(power);
        if(!c.original107)return;
        considered=c.serial;
        if(pending.serial){KillTimer(window,timer);pending={};}
        if(!(c.preference&1)){record(c,"disabled");return;}
        if(!c.candidate()){record(c,"inconsistent-cycle");return;}
        if(sgModernStandbyRepairCapability()!=false){record(c,"not-classic");return;}
        if(repairAlreadyTried(c)){record(c,"already-tried-without-input");return;}
        const auto now=GetTickCount64();
        if(now<c.resumeTick||now-c.resumeTick>5000||!idle(c)){record(c,"late-or-input");return;}
        if(!SetTimer(window,timer,static_cast<UINT>(graceMs-(now-c.resumeTick)),nullptr)){
            record(c,"timer-unavailable");return;
        }
        pending=c;
        record(c,"waiting-for-idle");
    } catch(...) {}
}
static void due(HWND window) noexcept {
    using namespace ymcc::deckS3;
    const auto c=pending;
    if(!c.serial||GetTickCount64()<c.resumeTick+graceMs)return;
    KillTimer(window,timer);
    pending={}; // Consume before any slow operation or re-entrant notification.
    try {
        ymcc::sleeppower::SharedPowerV1 power{};
        if(!ymcc::sleeppower::capturePower(&readSharedSystemPower,power)||capture(power)!=c){
            record(c,"scope-source-or-preference-changed");return;
        }
        if(!idle(c)){record(c,"input-or-deadline");return;}
        NativeGameNoGameReceipt noGame;
        if(!nativeValveCaptureNoGame(&noGame)){record(c,"game-or-unverified-idle");return;}
        const char* veto="scope-or-input-changed";
        const auto current=[&](bool dispatch){
            if(!g_inputReady.load()||sgSleepRetryActive()||g_sgInSuspend.load()||
               g_sgGameActuallySuspended.load()||!idle(c)||capture(power)!=c)return false;
            if(!dispatch)return true;
            SYSTEM_POWER_CAPABILITIES caps{};
            SYSTEM_POWER_STATUS battery{};
            EXECUTION_STATE state{};
            veto="not-confirmed-s3-only";
            if(!GetPwrCapabilities(&caps)||caps.AoAc||!caps.SystemS3)return false;
            veto="not-healthy-dc";
            if(!GetSystemPowerStatus(&battery)||battery.ACLineStatus!=0||
               battery.BatteryFlag==255||(battery.BatteryFlag&(128|8|4))||
               battery.BatteryLifePercent>100||battery.BatteryLifePercent<=5)return false;
            veto="windows-execution-request";
            if(CallNtPowerInformation(SystemExecutionState,nullptr,0,&state,sizeof(state))!=0||
               (state&(ES_SYSTEM_REQUIRED|ES_DISPLAY_REQUIRED|ES_AWAYMODE_REQUIRED)))return false;
            veto="button-action-not-sleep";
            if(sgPowerButtonSleepMode()!=SgSleepMode::S3)return false;
            veto="scope-or-input-changed";
            if(!idle(c)||capture(power)!=c)return false;
            std::unique_lock lock(g_gameValveMx,std::try_to_lock);
            veto="game-or-unverified-idle";
            if(!lock.owns_lock()||!nativeValveNoGameCurrentLocked(noGame)||
                g_gameValveTarget.qualificationObservedAt<=c.resumeTick)return false;
            veto="sender-veto";
            return true;
        };
        if(!current(false)){record(c,"final-policy-veto");return;}
        using Mode=ymcc::sleeprequest::Mode;
        const auto attemptTick=GetTickCount64();
        const auto result=sgRequestSystemSleep(Mode::Sleep,Mode::Sleep,true,nullptr,0,0,0,nullptr,nullptr,nullptr,current);
        const auto& call=result.apiCalls[static_cast<unsigned>(Mode::Sleep)];
        if(call.called){
            lastRepair=attemptTick;
            lastRepairPreference=c.preference;
            sleepBatteryHistory::retry(call.beforeCallFileTime,"unexpected-wake",!result.accepted);
        }
        record(c,call.called?"request-returned":veto,call.called,result.accepted);
    } catch(...) {record(c,"observation-error");}
}
}
