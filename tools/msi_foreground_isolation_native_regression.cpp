// Execute actual production MSI foreground helpers with offline-only I/O.
// No wWinMain, product startup, controller/driver access, Steam or installation.
#define YMCC_MSI_FOREGROUND_ISOLATION_TEST 1
#include <iostream>
#include <stdexcept>
// Private fixture only: every production GetTickCount64 consumer sees the same
// explicit clock while this selected case runs. Default cases use the real clock.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <cstdint>
static std::uint64_t g_gpdPreHostFixtureTick=0;
static ULONGLONG gpdPreHostFixtureClock() noexcept {
    return g_gpdPreHostFixtureTick ? g_gpdPreHostFixtureTick : ::GetTickCount64();
}
#define GetTickCount64 gpdPreHostFixtureClock

static HWND desktopMouseFixtureWindow=nullptr;
static constexpr DWORD desktopMouseFixturePid=41;
static HWND desktopMouseFixtureForeground() noexcept {
    return desktopMouseFixtureWindow?desktopMouseFixtureWindow : ::GetForegroundWindow();
}
static DWORD desktopMouseFixtureWindowThread(HWND window,LPDWORD pid) noexcept {
    if(!desktopMouseFixtureWindow)return ::GetWindowThreadProcessId(window,pid);
    if(window!=desktopMouseFixtureWindow)return 0;
    if(pid)*pid=desktopMouseFixturePid;
    return 1;
}
#define GetForegroundWindow desktopMouseFixtureForeground
#define GetWindowThreadProcessId desktopMouseFixtureWindowThread

// A live, initially suspended child of THIS original regression executable is
// the inert helper root. Its only user code is wmain's early return. Real
// LaunchScope/Job/owner-file/retire execute; no device operation is simulated as
// an actual PnP call, and the controlled diagnostic facts remain an IO input.

#include "../native/main.cpp"
// Fixture support after the original #include ../native/main.cpp. No product
// function is renamed/replaced, including ObserveNativeWait/query/returned/Start.
struct GpdPreHostChildCleanup {
    HANDLE root=nullptr,primary=nullptr,observer=nullptr,job=nullptr;
    bool transferred=false,resumed=false,zero=false;
    DWORD expectedExit;
    GpdPreHostChildCleanup(HANDLE process,HANDLE thread,const std::wstring& name,DWORD expected=6):root(process),primary(thread),expectedExit(expected){
        (void)DuplicateHandle(GetCurrentProcess(),process,GetCurrentProcess(),&observer,
                PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,0);
        job=OpenJobObjectW(JOB_OBJECT_QUERY,FALSE,name.c_str());
    }
    bool complete() noexcept {
        if(zero)return true;
        if(!resumed){if(ResumeThread(primary)==DWORD(-1))return false;resumed=true;}
        const auto observed=observer?observer:root;
        if(WaitForSingleObject(observed,2000)!=WAIT_OBJECT_0)return false;
        DWORD exitCode=0;if(!GetExitCodeProcess(observed,&exitCode)||exitCode!=expectedExit||!job)return false;
        // Real process exit and positive Job0 are separate observations.
        for(unsigned i=0;i<1000;++i){
            JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info{};
            if(!QueryInformationJobObject(job,JobObjectBasicAccountingInformation,&info,sizeof(info),nullptr))return false;
            if(!info.ActiveProcesses){zero=true;break;}
            Sleep(1);
        }
        if(zero&&primary){if(!CloseHandle(primary))return false;primary=nullptr;}
        return zero;
    }
    bool releaseObservers() noexcept {
        if(!zero || primary)return false;
        bool ok=true;
        if(observer){const auto value=observer;observer=nullptr;ok=CloseHandle(value)!=FALSE&&ok;}
        if(job){const auto value=job;job=nullptr;ok=CloseHandle(value)!=FALSE&&ok;}
        return ok;
    }
    ~GpdPreHostChildCleanup(){
        const bool returned=complete();
        if(!returned)std::cerr<<"FAIL GPD prehost actual inert child/Job return unproven\n";
        if(primary)CloseHandle(primary);
        if(observer)CloseHandle(observer);
        if(job)CloseHandle(job);
        if(!transferred&&root)CloseHandle(root);
    }
};
static void GpdPreHostPrepareReturnedInputs(){
    namespace target=ymcc::inputHost::targetReturnRuntime;
    // Open an actually empty private history through the production Session;
    // do not manufacture a record() result or replace returned().
    target::state.session.reset(new ymcc::targetReturn::Session(ymcc::targetReturn::Session::open(
        (fspath::path(yemancc_data_dir())/L"controller-return"/L"empty-target-history.json").wstring(),
        "windows-machine-guid:private-gpd-prehost")));
    if(!target::state.session->ready()||!target::state.session->record()->obligations.empty())
        throw std::runtime_error("real private target history not empty and ready");
    g_shortcutRecordingActive=false;
    g_xinputConnectedMask=1;g_xinputVirtualEndpointMask=0;g_xinputSlotUnknownMask=0;
    g_xinputPreTargetBoundaryScanned=true;
    g_xinputBoundaryScanEpoch=g_xinputTopologyEpoch.load();
    {std::lock_guard sampleLock(g_inputCaptureGamepadSnapshotMx);
        auto& sample=g_inputCaptureGamepadSnapshot;sample={};sample.live=true;sample.connectedMask=1;
        sample.inputSource="xinput";sample.readAttemptSequence=1;
        sample.readStartedTick=sample.readCompletedTick=GetTickCount64();
        sample.readPowerGeneration=currentPowerGeneration();sample.readTopologyGeneration=g_xinputTopologyEpoch.load();
        sample.readIdentityGeneration=g_xinputSlotIdentityEpoch.load();sample.readContextStable=true;
        sample.readContinuityGeneration=1;sample.primarySlot=0;
    }
}

#include "msi_native_foreground_regression.h"
#include "native_visibility_write_checks.h"
#include "gpd_native_handoff_cycle_legacy.h"
#include "gpd_native_handoff_cycle_partial_before.h"
#include "gpd_native_handoff_cycle_checks.h"



// Actual new-attempt prefix and existing injected terminal paths. No helper
// launch/device APIs: each case rejects before launch or uses an existing I/O seam.
static std::pair<unsigned,unsigned> msiHelperDiagnosticAttributionRegression() {
    unsigned cases=0,failures=0;
    auto check=[&](const char* name,bool ok){++cases;if(!ok)++failures;std::cout<<(ok?"PASS ":"FAIL ")<<"helper-facts: "<<name<<"\n";};
    auto oldIo=g_msiNativeForegroundTestIo;
    auto seed=[&](){g_msiNativeForegroundLease=MsiNativeForegroundLease{};g_msiNativeForegroundCyclePending=false;
        auto& lease=g_msiNativeForegroundLease;lease.helperDiagnostic={{"state","record-accepted"},{"reportedFacts",{{"Stage","first"},{"Result",8}}}};
        lease.helperGameTarget="OLD-TARGET";lease.helperDllSha256="OLD-DLL";g_msiNativeForegroundTestIo={};};
    seed();g_msiNativeForegroundLease.profile=ymcc::nativeForeground::Profile::Rog;
    check("policy rejection cannot attach old facts to a new root attempt",msiNativeForegroundCycleLocked(false)==2&&g_msiNativeForegroundLease.helperDiagnostic.is_null()&&g_msiNativeForegroundLease.helperGameTarget.empty());
    seed();HidHidePhysicalIdentity target;target.deviceInstanceId="NEW-TARGET";
    check("missing location cannot attach old facts to a new game target",msiNativeForegroundCycleLocked(true,&target)==2&&g_msiNativeForegroundLease.helperDiagnostic.is_null()&&g_msiNativeForegroundLease.helperGameTarget=="NEW-TARGET");
    for(const int result:{0,1,2}){
        seed();g_msiNativeForegroundLease.locations={L"PINNED-PORT"};g_msiNativeForegroundTestIo.gameRefresh=[&](const auto&,const auto&){return result;};
        check("new injected game result never borrows prior facts",msiNativeForegroundCycleLocked(false,&target)==result&&g_msiNativeForegroundLease.helperDiagnostic.is_null());
    }
    seed();g_msiNativeForegroundLease.locations={L"PINNED-PORT"};g_msiNativeForegroundTestIo.xusbRefresh=[](const auto&,const auto&){return 2;};
    check("new XUSB failure never borrows old HID facts",msiNativeForegroundCycleLocked(true,&target,true)==2&&g_msiNativeForegroundLease.helperDiagnostic.is_null()&&g_msiNativeForegroundLease.helperXusbTarget);
    g_msiNativeForegroundLease=MsiNativeForegroundLease{};g_msiNativeForegroundCyclePending=false;g_msiNativeForegroundTestIo=oldIo;
    return {cases,failures};
}

// F preserves intent, never foreground permission. Exercise the real callback
// next to an outstanding native lease, with all helper/device I/O injected.
// This is not a full Start, actual concurrency or hardware acceptance test.
static std::pair<unsigned,unsigned> msiExplicitRearmForegroundBoundaryRegression() {
    unsigned cases=0,failures=0,polls=0,cycles=0,reads=0,writes=0,locations=0,nativeQueues=0;
    int pollResult=-1;
    std::vector<std::string> virtualJobs;
    const std::string root="USB\\VID_0DB0&PID_1901\\OFFLINE-F-BOUNDARY";
    const std::wstring location=L"PCIROOT(0)#PCI(1400)#USBROOT(0)#USB(4)";
    const std::vector<std::wstring> foreignHidden={L"HID\\FOREIGN-OWNED-ENTRY"};
    auto check=[&](const char* label,bool ok){++cases;if(!ok)++failures;std::cout<<(ok?"PASS ":"FAIL ")<<"F-focus-boundary: "<<label<<"\n";};
    const auto oldTicket=g_msiExplicitRearmTicket.snapshot();const auto oldNativeIo=g_msiNativeForegroundTestIo;const auto oldForegroundIo=g_msiForegroundTestIo;
    auto seed=[&](){
        g_machineIdentity.family=YmccFamily::MsiClaw;g_machineIdentity.product="MS-1T91";g_machineIdentity.resolved=true;
        g_realStickTest.enabled=true;g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="steamdeck";
        g_inputHostProcess=nullptr;g_inputHostReleaseQuarantined=false;g_inputHostFaultHoldsStart=false;
        g_inputHostTransportFault=false;g_inputHostExitFence=false;g_inputHostPowerAdmissionRevoked=false;
        g_inputHostStartBlocked=true;g_inputHostPrepared=false;g_inputHostNeutralized=false;
        g_inputReady=true;g_powerLifecycle=PowerLifecycle::Ready;g_powerGeneration=3;g_hidHideVisibilityJournal=HidHideVisibilityJournal{};
        g_msiForegroundUiOwned=true;g_msiForegroundUiEdge=11;g_msiNativeForegroundDesiredUi=true;g_msiNativeForegroundEdge=11;
        g_msiNativeForegroundPowerHold=false;g_msiNativeForegroundResumePending=false;g_msiNativeForegroundSourceRetryNeeded=false;
        g_msiNativeForegroundCyclePending=true;g_msiNativeForegroundLease=MsiNativeForegroundLease{};
        auto& lease=g_msiNativeForegroundLease;lease.active=true;lease.configurationReturned=true;lease.cycleIssued=true;lease.syntheticCycle=true;
        lease.root=root;lease.locations={location};lease.owned={U2W(root)};lease.power=3;lease.edge=11;lease.before.hidden=foreignHidden;
        ymcc::msi::rearm::State t;t.sequence=3;t.offSequence=2;t.startedSequence=1;t.settingPower=t.releasePower=3;t.releaseFloor=2;
        t.releaseEligible=t.wanted=true;t.persona="steamdeck";g_msiExplicitRearmTicket.restore(t);
        polls=cycles=reads=writes=locations=nativeQueues=0;pollResult=-1;virtualJobs.clear();
    };
    g_msiForegroundTestIo={};g_msiNativeForegroundTestIo={};
    g_msiForegroundTestIo.locations=[&](const std::string& r){++locations;return r==root?std::vector<std::wstring>{location}:std::vector<std::wstring>{};};
    g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& s){++reads;s.valid=true;s.hidden=foreignHidden;return true;};
    g_msiNativeForegroundTestIo.visibility=[&](const std::wstring&,bool){++writes;return false;};
    g_msiNativeForegroundTestIo.cloak=[&](bool){++writes;return false;};
    g_msiNativeForegroundTestIo.poll=[&](){++polls;return pollResult;};
    g_msiNativeForegroundTestIo.cycle=[&](const std::string& r,const std::wstring& l,bool restoring){++cycles;return r==root&&l==location&&restoring?0:2;};
    g_msiNativeForegroundTestIo.queue=[&](){++nativeQueues;};
    g_msiNativeForegroundTestIo.virtualQueue=[&](const std::string& reason){virtualJobs.push_back(reason);};
    auto preserve=[&](){std::lock_guard hostLock(g_inputHostMx);return msiExplicitRearmRestoredLocked();};
    auto noIo=[&](){return polls+cycles+reads+writes+locations+nativeQueues==0&&virtualJobs.empty();};
    auto owned=[&](){return g_msiNativeForegroundLease.active&&g_msiNativeForegroundLease.configurationReturned&&
        g_msiNativeForegroundLease.owned==std::vector<std::wstring>{U2W(root)}&&g_msiNativeForegroundCyclePending&&
        g_msiForegroundUiOwned&&g_msiForegroundUiEdge==11&&g_msiNativeForegroundEdge==11;};
    seed();const bool preserved=preserve();
    check("actual callback has F flag differential",preserved==ymcc::msi::rearm::buildEnabled&&g_inputHostStartBlocked==!ymcc::msi::rearm::buildEnabled);
    check("ON preservation leaves ownership, UI edge and same live helper untouched",owned()&&noIo());
    check("intent is not output preparation, neutralization or publication",!g_inputHostProcess&&!g_inputHostPrepared&&!g_inputHostNeutralized&&!g_hidHideVisibilityJournal.active);
    check("actual native pre-virtual gate rejects SAME live helper",!msiNativeForegroundBeforeVirtualWork("persona-transition")&&owned()&&virtualJobs.empty()&&cycles==0&&reads==0&&writes==0);
    (void)msiNativeForegroundBeforeVirtualWork("persona-transition");
    check("repeated request deduplicates original deferred reason",g_msiNativeForegroundLease.deferredVirtualWork==std::vector<std::string>{"persona-transition"}&&virtualJobs.empty()&&cycles==0);
    msiNativeForegroundMaintenance();
    check("live poll retains ownership without replacement",polls==1&&nativeQueues==0&&owned()&&cycles==0&&virtualJobs.empty());
    pollResult=0;msiNativeForegroundMaintenance();
    check("same helper terminal only queues existing native work",polls==2&&nativeQueues==1&&!g_msiNativeForegroundCyclePending&&g_msiNativeForegroundLease.active&&virtualJobs.empty()&&cycles==0);
    check("terminal native return replays exact original virtual reason",msiNativeForegroundBeforeVirtualWork("persona-transition")&&!g_msiNativeForegroundLease.active&&virtualJobs==std::vector<std::string>{"persona-transition"}&&cycles==1);
    check("handoff never rehides foreign entries or activates virtual output",writes==0&&reads==0&&!g_inputHostProcess&&!g_inputHostPrepared&&!g_inputHostNeutralized&&!g_hidHideVisibilityJournal.active);
    (void)msiNativeForegroundBeforeVirtualWork("persona-transition");
    check("completed return never cycles or replays again",cycles==1&&virtualJobs.size()==1);
    seed();g_inputHostReleaseQuarantined=true;
    check("still-quarantined release cannot consume ON or lift block",!preserve()&&g_inputHostStartBlocked&&g_msiExplicitRearmTicket.snapshot().consumedSequence==0&&owned()&&noIo());
    seed();g_hidHideVisibilityJournal.active=true;
    check("unfinished physical journal cannot consume ON",!preserve()&&g_inputHostStartBlocked&&g_msiExplicitRearmTicket.snapshot().consumedSequence==0&&owned()&&noIo());
    seed();g_powerGeneration=4;
    check("new power generation rejects old release ticket",!preserve()&&g_inputHostStartBlocked&&g_msiExplicitRearmTicket.snapshot().consumedSequence==0&&owned()&&noIo());
    seed();g_machineIdentity.product="unregistered-msi";
    check("unregistered MSI callback leaves gates and ownership untouched",!preserve()&&g_inputHostStartBlocked&&g_msiExplicitRearmTicket.snapshot().consumedSequence==0&&owned()&&noIo());
    seed();g_machineIdentity.family=YmccFamily::AsusRogAllyClassic;
    check("ROG callback never uses MSI intent escape",!preserve()&&g_inputHostStartBlocked&&g_msiExplicitRearmTicket.snapshot().consumedSequence==0&&owned()&&noIo());
    seed();g_machineIdentity.family=YmccFamily::Unknown;
    check("common/unknown callback never uses MSI intent escape",!preserve()&&g_inputHostStartBlocked&&g_msiExplicitRearmTicket.snapshot().consumedSequence==0&&owned()&&noIo());
    g_msiExplicitRearmTicket.restore(oldTicket);g_msiNativeForegroundTestIo=oldNativeIo;g_msiForegroundTestIo=oldForegroundIo;
    g_msiNativeForegroundLease=MsiNativeForegroundLease{};g_msiNativeForegroundCyclePending=false;g_msiNativeForegroundDesiredUi=false;
    g_msiForegroundUiOwned=false;g_inputHostProcess=nullptr;g_inputHostReleaseQuarantined=false;g_hidHideVisibilityJournal=HidHideVisibilityJournal{};
    std::cout<<"MSI_EXPLICIT_REARM_FOREGROUND_BOUNDARY cases="<<cases<<" failures="<<failures<<" no-real-Host no-controller-IO not-whole-Start-proof\n";
    return {cases,failures};
}

// Bounded actual-production-helper coverage. No Stop/cold pass, Source,
// endpoint-absence proof, SDK/PnP access or independent lifecycle implementation.
static std::pair<unsigned,unsigned> msiCleanupColdOffRegression() {
    using namespace ymcc::inputHost;
    unsigned cases=0,failures=0;
    auto check=[&](const char* name,bool ok){++cases;if(!ok)++failures;
        std::cout<<(ok?"PASS ":"FAIL ")<<"cleanup-cold-off: "<<name<<"\n";};
    auto* const pipeBefore=pipeTransport::existingProcessRuntime();
    const bool oldQuarantine=g_inputHostReleaseQuarantined;
    const bool oldHistory=targetReturnRuntime::state.coldHistoryPending;
    const auto oldHistoryError=targetReturnRuntime::state.lastError;
    auto* const oldHistorySession=targetReturnRuntime::state.session.get();
    check("cleanup evidence without HostMx is null",inputHostCleanupEvidenceLocked().is_null());
    check("cleanup and verification events are base-registered",
        nativeLifecycleEventIsBase("input-host-cleanup-evidence")&&nativeLifecycleEventIsBase("input-host-switch-verification"));
    {
        std::lock_guard hostLock(g_inputHostMx);
        const auto facts=inputHostCleanupEvidenceLocked();
        check("locked evidence reports actual cached inputs and unknown schema",facts.is_object()&&
            facts.value("schemaVersion",0)==1&&!facts.value("predicateReexecuted",true)&&
            facts.at("checks").at("hostProcessAbsent")==!g_inputHostProcess&&
            facts.at("checks").at("preparedCleared")==!g_inputHostPrepared&&
            facts.at("checks").at("visibilityJournalInactive")==!g_hidHideVisibilityJournal.active&&
            facts.at("unknown").is_array()&&facts.at("pipe").at("runtimePresent")==bool(pipeBefore)&&
            (!oldHistorySession?facts.at("historyObligations").is_null():true)&&
            !facts.value("physicalReturnVerified",true)&&!facts.value("gameInputVerified",true));
        g_inputHostReleaseQuarantined=true;
        const auto quarantined=inputHostCleanupEvidenceLocked();
        check("quarantine is a concrete cached blocker",quarantined.is_object()&&
            quarantined.at("checks").at("releaseQuarantineCleared")==false&&
            std::find(quarantined.at("blockers").begin(),quarantined.at("blockers").end(),"releaseQuarantineCleared")!=quarantined.at("blockers").end());
        targetReturnRuntime::state.coldHistoryPending=true;
        const auto historical=inputHostCleanupEvidenceLocked();
        check("cold history is a blocker without inventing a loaded record",historical.is_object()&&
            historical.at("checks").at("coldReturnHistorySettledCached")==false&&
            std::find(historical.at("blockers").begin(),historical.at("blockers").end(),"coldReturnHistorySettledCached")!=historical.at("blockers").end()&&
            (!oldHistorySession?historical.at("historyObligations").is_null():true));
        check("evidence observes without creating runtime or mutating duties",
            pipeTransport::existingProcessRuntime()==pipeBefore&&g_inputHostReleaseQuarantined&&
            targetReturnRuntime::state.coldHistoryPending&&targetReturnRuntime::state.session.get()==oldHistorySession&&
            targetReturnRuntime::state.lastError==oldHistoryError);
        g_inputHostReleaseQuarantined=oldQuarantine;targetReturnRuntime::state.coldHistoryPending=oldHistory;
    }
    // The preceding original fixture resets R3 to idle. Reuse its existing
    // placement-reset convention only for this private process's test episode.
    const auto oldProtection=g_virtualStartProtection.view(inputHostStartProtectionNow());
    check("original fixture leaves an idle R3 authority",oldProtection.requestId==0&&!oldProtection.locked);
    if(oldProtection.requestId||oldProtection.locked)return {cases,failures};
    const auto oldContinuation=switchExecutionReturnRuntime::state;
    const bool oldPending=g_inputHostSwitchExecutionReturnPending.load();
    const bool oldEnabled=g_realStickTest.virtualTargetEnabled;const auto oldPersona=g_realStickTest.virtualTargetPersona;
    const auto oldEpoch=g_inputHostEpoch;const auto oldProcess=g_inputHostProcess;
    const bool oldHello=g_inputHostHello,oldPrepared=g_inputHostPrepared,oldNeutral=g_inputHostNeutralized,oldActive=g_inputHostActive;
    const bool oldJournal=g_hidHideVisibilityJournal.active;
    const bool oldOwed=g_msiDinputReturnOwed.load(),oldArmed=g_msiDinputRouteDinputArmed.load(),oldHandoff=g_msiPersonaModeHandoff.active;
    {
        std::lock_guard hostLock(g_inputHostMx);
        g_realStickTest.virtualTargetEnabled=false;g_realStickTest.virtualTargetPersona="disabled";
        switchExecutionReturnRuntime::state={};g_inputHostSwitchExecutionReturnPending=false;
        targetReturnRuntime::state.coldHistoryPending=true;
        const auto clock=inputHostStartProtectionNow();const auto admitted=g_virtualStartProtection.admit("disabled",clock);
        const auto ticket=admitted.requestId;const auto original=g_virtualStartProtection.view(clock);
        check("control without Carry hook leaves historical OFF pending without consumer",admitted.accepted&&
            original.phase=="pending"&&original.locked&&targetReturnRuntime::state.coldHistoryPending&&
            !switchExecutionReturnRuntime::state.pending&&!g_inputHostSwitchExecutionReturnPending.load());
        const bool armed=inputHostSwitchExecutionCarryColdOffLocked(ticket);
        const auto first=switchExecutionReturnRuntime::state;const auto after=g_virtualStartProtection.view(clock);
        check("actual Carry hook arms same OFF id and deadline with zero passes/fallback",armed&&first.pending&&first.cold&&
            first.requestId==ticket&&first.persona=="disabled"&&first.coldPasses==0&&g_inputHostSwitchExecutionReturnPending.load()&&
            after.requestId==ticket&&after.remainingMs==original.remainingMs&&after.phase==original.phase&&after.fallbackAttempts==0);
        const bool repeated=inputHostSwitchExecutionCarryColdOffLocked(ticket);
        const auto& again=switchExecutionReturnRuntime::state;const auto repeatedView=g_virtualStartProtection.view(clock);
        check("repeated Carry hook cannot renew observation or admission budget",repeated&&again.requestId==ticket&&
            again.nextObservation==first.nextObservation&&again.coldPasses==0&&repeatedView.remainingMs==original.remainingMs&&
            repeatedView.inspectionDeadlineElapsedMs==original.inspectionDeadlineElapsedMs&&repeatedView.fallbackAttempts==0);
        switchExecutionReturnRuntime::state={};g_inputHostSwitchExecutionReturnPending=false;
        targetReturnRuntime::state.coldHistoryPending=false;
        check("no historical duty cannot arm a cold consumer",!inputHostSwitchExecutionCarryColdOffLocked(ticket)&&
            !switchExecutionReturnRuntime::state.pending&&!g_inputHostSwitchExecutionReturnPending.load());
        targetReturnRuntime::state.coldHistoryPending=true;
        check("wrong ticket cannot arm or replace current OFF",!inputHostSwitchExecutionCarryColdOffLocked(ticket+1)&&
            !switchExecutionReturnRuntime::state.pending&&!g_inputHostSwitchExecutionReturnPending.load()&&
            g_virtualStartProtection.view(clock).requestId==ticket);
        const bool savedFence=g_inputHostExitFence.load(),savedExit=g_exitRequested.load(),savedStop=g_inputCaptureStop.load();
        g_inputHostExitFence=true;g_exitRequested=false;g_inputCaptureStop=false;
        const bool fenceRefused=!inputHostSwitchExecutionCarryColdOffLocked(ticket);
        g_inputHostExitFence=false;g_exitRequested=true;
        const bool exitRefused=!inputHostSwitchExecutionCarryColdOffLocked(ticket);
        g_exitRequested=false;g_inputCaptureStop=true;
        const bool stopRefused=!inputHostSwitchExecutionCarryColdOffLocked(ticket);
        g_inputHostExitFence=savedFence;g_exitRequested=savedExit;g_inputCaptureStop=savedStop;
        check("each exit guard refuses a new cold continuation on the same OFF",fenceRefused&&exitRefused&&stopRefused&&
            !switchExecutionReturnRuntime::state.pending&&!g_inputHostSwitchExecutionReturnPending.load());
        // Exercise only the actual predecessor gate. Clearing controlled cache
        // inputs here is not a claim of device absence or completed return.
        g_inputHostProcess=nullptr;g_inputHostEpoch=0;g_inputHostHello=false;g_inputHostPrepared=false;
        g_inputHostNeutralized=false;g_inputHostActive=false;g_hidHideVisibilityJournal.active=false;
        g_inputHostReleaseQuarantined=false;g_msiDinputRouteDinputArmed=false;g_msiPersonaModeHandoff.active=false;
        g_msiDinputReturnOwed=true;const bool modeBlocked=!switchExecutionReturnRuntime::coldPredecessorsReturnedLocked();
        g_msiDinputReturnOwed=false;const bool modeCleared=switchExecutionReturnRuntime::coldPredecessorsReturnedLocked();
        check("mode return debt blocks cold predecessor gate and clearing it reopens",modeBlocked&&modeCleared&&
            !switchExecutionReturnRuntime::state.pending&&!g_inputHostSwitchExecutionReturnPending.load());
        g_inputHostProcess=oldProcess;g_inputHostEpoch=oldEpoch;g_inputHostHello=oldHello;g_inputHostPrepared=oldPrepared;
        g_inputHostNeutralized=oldNeutral;g_inputHostActive=oldActive;g_hidHideVisibilityJournal.active=oldJournal;
        g_inputHostReleaseQuarantined=oldQuarantine;g_msiDinputReturnOwed=oldOwed;
        g_msiDinputRouteDinputArmed=oldArmed;g_msiPersonaModeHandoff.active=oldHandoff;
        g_realStickTest.virtualTargetEnabled=oldEnabled;g_realStickTest.virtualTargetPersona=oldPersona;
        targetReturnRuntime::state.coldHistoryPending=oldHistory;
        switchExecutionReturnRuntime::state=oldContinuation;g_inputHostSwitchExecutionReturnPending=oldPending;
        g_virtualStartProtection.~VirtualStartProtection();new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
        check("controlled fields restored and no pipe runtime created",pipeTransport::existingProcessRuntime()==pipeBefore&&
            targetReturnRuntime::state.coldHistoryPending==oldHistory&&g_inputHostReleaseQuarantined==oldQuarantine&&
            g_inputHostEpoch==oldEpoch&&g_inputHostProcess==oldProcess&&g_msiDinputReturnOwed.load()==oldOwed&&
            g_msiDinputRouteDinputArmed.load()==oldArmed&&g_msiPersonaModeHandoff.active==oldHandoff&&
            switchExecutionReturnRuntime::state.requestId==oldContinuation.requestId&&
            g_inputHostSwitchExecutionReturnPending.load()==oldPending&&g_virtualStartProtection.view(clock).requestId==0);
    }
    std::cout<<"MSI_CLEANUP_COLD_OFF cases="<<cases<<" failures="<<failures<<" scope=actual-hook-consumption no-cold-pass not-managed-pipe-proof\n";
    return {cases,failures};
}

// Existing production-TU consumer: diagnostic budget assertions only. Cached
// pause gates avoid writer/SDK access; no cold-return or coordinator execution.
static std::pair<unsigned,unsigned> pauseMaskOnlyLogRegression() {
    using namespace ymcc::inputHost::switchVerificationRuntime;
    unsigned cases=0,failures=0;
    auto check=[&](const char* name,bool ok){++cases;if(!ok)++failures;
        std::cout<<(ok?"PASS ":"FAIL ")<<"pause-log-cap: "<<name<<"\n";};
    flushNativeLifecycleLogs();
    const auto logPath=fspath::path(g_appDataDir)/L"native-lifecycle.log";
    const auto backupPath=fspath::path(logPath.wstring()+L".1");
    const auto fileIdentity=[](const fspath::path& path)->std::optional<std::pair<DWORD,std::uint64_t>>{
        const auto handle=CreateFileW(path.c_str(),FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,0,nullptr);
        if(handle==INVALID_HANDLE_VALUE){
            const auto error=GetLastError();
            if(error==ERROR_FILE_NOT_FOUND || error==ERROR_PATH_NOT_FOUND)return std::nullopt;
            throw std::runtime_error("cannot open fixture log identity");
        }
        BY_HANDLE_FILE_INFORMATION info{};
        const bool ok=GetFileInformationByHandle(handle,&info)!=FALSE;
        CloseHandle(handle);
        if(!ok)throw std::runtime_error("cannot query fixture log identity");
        return std::pair{info.dwVolumeSerialNumber,(std::uint64_t{info.nFileIndexHigh}<<32)|info.nFileIndexLow};
    };
    const auto original=fileIdentity(logPath);
    const auto originalBackup=fileIdentity(backupPath);
    const auto logOffset=original?fspath::file_size(logPath):0;
    {
        std::lock_guard logLock(g_nativeLifecycleLogMx);
        g_nativeLifecycleFrameWrites=0;
    }
    auto rows=[&](std::uint64_t request){flushNativeLifecycleLogs();json result=json::array();
        const auto append=[&](const fspath::path& path,std::uintmax_t offset){
            std::ifstream input(path,std::ios::binary);
            if(!input || fspath::file_size(path)<offset || !input.seekg(static_cast<std::streamoff>(offset)))
                throw std::runtime_error("fixture log bookmark is unreadable");
            std::string line;
            while(std::getline(input,line)){auto row=json::parse(line,nullptr,false);
                if(!row.is_discarded()&&row.value("event","")=="input-host-switch-verification"&&
                    row.value("requestId",std::uint64_t{0})==request)result.push_back(row);}
            if(!input.eof() || input.bad())throw std::runtime_error("fixture log read failed");
        };
        const auto active=fileIdentity(logPath);
        if(original && original==active)append(logPath,logOffset);
        else{
            const auto backup=fileIdentity(backupPath);
            if(original && original!=backup)throw std::runtime_error("fixture log bookmark fell outside retention");
            if(backup && (original || backup!=originalBackup))append(backupPath,logOffset);
            if(active)append(logPath,0);
        }
        return result;};
    const auto oldView=g_virtualStartProtection.view(inputHostStartProtectionNow());
    check("private consumer starts with idle authority",oldView.requestId==0&&!oldView.locked);
    if(oldView.requestId||oldView.locked)return {cases,failures};
    const auto oldObservation=observation;const auto oldFinal=lastFinalRequestId.load();
    const auto oldPending=g_inputHostSwitchVerificationPending.load();
    const bool oldRecording=g_shortcutRecordingActive.load(),oldExternal=g_externalPriorityVirtualSuspended.load();
    const bool oldReady=g_inputReady.load(),oldEnabled=g_realStickTest.enabled,oldTarget=g_realStickTest.virtualTargetEnabled;
    const auto oldPersona=g_realStickTest.virtualTargetPersona;const auto oldPower=g_powerGeneration.load();
    const auto oldLifecycle=g_powerLifecycle.load();
    ymcc::VirtualStartProtection::View timeoutView;
    {
        std::lock_guard hostLock(g_inputHostMx);
        lastFinalRequestId=0;observation={};g_shortcutRecordingActive=true;
        g_externalPriorityVirtualSuspended=false;g_inputReady=true;g_powerLifecycle=PowerLifecycle::Ready;
        g_realStickTest.enabled=false;g_realStickTest.virtualTargetEnabled=true;g_realStickTest.virtualTargetPersona="elite";
        const auto clock=inputHostStartProtectionNow();
        const auto admission=g_virtualStartProtection.admit("elite",clock-11000);
        const bool verifying=g_virtualStartProtection.beginVerification(admission.requestId,"failure",clock-10001);
        g_inputHostSwitchVerificationPending=admission.requestId;
        const auto initial=g_virtualStartProtection.view(clock);
        check("existing 30s/10s and one fallback budgets remain unchanged",admission.accepted&&verifying&&
            ymcc::VirtualStartProtection::maxMs==30000&&ymcc::VirtualStartProtection::executionInspectionMs==10000&&
            ymcc::VirtualStartProtection::fallbackMaxAttempts==1&&initial.verificationRemainingMs==0);
        inputHostSwitchVerificationMaintenanceLocked();
        check("initial state row does not spend mask-only allowance",observation.checks==1&&
            observation.pauseMaskOnlyLogAttempts==0&&observation.pauseMaskOnlyChangesOmitted==0&&rows(admission.requestId).size()==1);
        const auto first=observation.firstExcluded;
        inputHostSwitchVerificationMaintenanceLocked();
        check("identical paused samples neither emit nor spend allowance",observation.checks==2&&
            observation.pauseMaskOnlyLogAttempts==0&&observation.pauseMaskOnlyChangesOmitted==0&&rows(admission.requestId).size()==1);
        bool boundaries=true;
        for(unsigned i=1;i<=12;++i){g_externalPriorityVirtualSuspended=(i&1)!=0;g_powerGeneration=oldPower+i;
            inputHostSwitchVerificationMaintenanceLocked();
            if(i==7){
                flushNativeLifecycleLogs();
                const auto beforeRotation=fileIdentity(logPath);
                {
                    std::lock_guard logLock(g_nativeLifecycleLogMx);
                    g_nativeLifecycleLog.close();
                    g_nativeLifecycleLog.clear();
                    rotateOneLogFile(logPath.wstring(),1);
                }
                check("rotation moves the current log without losing same-request rows",
                    beforeRotation && beforeRotation==fileIdentity(backupPath) && !fileIdentity(logPath) && rows(admission.requestId).size()==8);
            }
            if(i==8)boundaries=boundaries&&observation.pauseMaskOnlyLogAttempts==8&&observation.pauseMaskOnlyChangesOmitted==0&&rows(admission.requestId).size()==9;
            if(i==9)boundaries=boundaries&&observation.pauseMaskOnlyLogAttempts==8&&observation.pauseMaskOnlyChangesOmitted==1&&rows(admission.requestId).size()==9;}
        check("eighth mask-only row emits and ninth is omitted",boundaries&&pauseMaskOnlyLogLimit==8);
        check("further mask changes remain capped while every sample is counted",observation.checks==14&&
            observation.excludedChecks==14&&observation.pauseMaskOnlyLogAttempts==8&&
            observation.pauseMaskOnlyChangesOmitted==4&&rows(admission.requestId).size()==9);
        // Seed only the previous diagnostic mask to isolate the observed-mask
        // trigger; the next sample itself still comes from the actual predicate.
        observation.pauseReasonObservedMask^=SgWriterBlocked;
        inputHostSwitchVerificationMaintenanceLocked();
        check("observed-mask-only transition also respects exhausted allowance",observation.pauseMaskOnlyLogAttempts==8&&
            observation.pauseMaskOnlyChangesOmitted==5&&rows(admission.requestId).size()==9);
        inputHostSwitchVerificationMaintenanceLocked();
        check("unchanged sample after exhaustion is not an omitted change",observation.checks==16&&
            observation.pauseMaskOnlyChangesOmitted==5&&rows(admission.requestId).size()==9);
        check("omitted changes preserve latest and first/last exclusion facts",observation.pauseReasonMask==Recording&&
            (observation.pauseReasonMaskSeen&(Recording|ExternalPriority))==(Recording|ExternalPriority)&&
            observation.pauseReasonObservedMask==(AllPauseReasons&~SgWriterBlocked)&&
            observation.firstExcluded.elapsedMs==first.elapsedMs&&observation.firstExcluded.powerGeneration==first.powerGeneration&&
            observation.lastExcluded.powerGeneration==oldPower+12&&observation.lastExcludedPauseReasonMask==Recording&&
            observation.lastInspection.powerGeneration==oldPower+12&&observation.healthyChecks==0&&observation.knownFaultChecks==0);
        const auto paused=g_virtualStartProtection.view(inputHostStartProtectionNow());
        check("exhausted diagnostics cannot bypass pause or finalize elapsed inspection",paused.locked&&paused.verificationPending&&
            paused.requestId==initial.requestId&&paused.inspectionDeadlineElapsedMs==initial.inspectionDeadlineElapsedMs&&
            paused.fallbackAttempts==0&&lastFinalRequestId.load()==0);
        // An evidence-only predecessor is diagnostic state, not a health proof.
        observation.lastEvidence="previous-diagnostic-evidence";
        inputHostSwitchVerificationMaintenanceLocked();
        check("evidence change still emits after mask-only allowance is exhausted",rows(admission.requestId).size()==10&&
            observation.pauseMaskOnlyLogAttempts==8&&observation.pauseMaskOnlyChangesOmitted==5&&
            std::string(observation.lastEvidence)=="expected-pause");
        g_shortcutRecordingActive=false;
        inputHostSwitchVerificationMaintenanceLocked();
        const auto final=g_virtualStartProtection.view(inputHostStartProtectionNow());const auto emitted=rows(admission.requestId);
        check("state change still emits and ordinary candidate failure finalizes",final.phase=="failure"&&!final.locked&&
            final.fallbackAttempts==0&&emitted.size()==12&&emitted[10].value("stage","")=="inspection"&&
            emitted[10].value("state","")=="evidence-unknown");
        const json finalRow=emitted.empty()?json::object():emitted.back();
        check("final row retains complete same-request sampling and log-budget totals",finalRow.value("stage","")=="final"&&
            finalRow.value("inspectionChecks",0)==18&&finalRow.value("excludedChecks",0)==17&&
            finalRow.value("healthyChecks",-1)==0&&finalRow.value("pauseMaskOnlyLogLimit",0)==8&&
            finalRow.value("pauseMaskOnlyLogAttempts",0)==8&&finalRow.value("pauseMaskOnlyChangesOmitted",0)==5&&
            finalRow.value("lastExcludedPowerGeneration",std::uint64_t{0})==oldPower+12);
        inputHostSwitchVerificationMaintenanceLocked();finalLogLocked(final,"failure","duplicate-diagnostic-check");
        check("repeated maintenance and final logging cannot duplicate terminal row",rows(admission.requestId).size()==12);
        const auto nextClock=inputHostStartProtectionNow();const auto next=g_virtualStartProtection.admit("elite",nextClock);
        const bool nextVerifying=g_virtualStartProtection.beginVerification(next.requestId,"failure",nextClock);
        g_shortcutRecordingActive=true;g_inputHostSwitchVerificationPending=next.requestId;
        inputHostSwitchVerificationMaintenanceLocked();
        check("new request resets attempts omissions and sampling",next.accepted&&nextVerifying&&next.requestId!=admission.requestId&&
            observation.requestId==next.requestId&&observation.checks==1&&observation.excludedChecks==1&&
            observation.pauseMaskOnlyLogAttempts==0&&observation.pauseMaskOnlyChangesOmitted==0&&rows(next.requestId).size()==1);
        g_externalPriorityVirtualSuspended=true;inputHostSwitchVerificationMaintenanceLocked();
        check("new request gets its own mask-only allowance",observation.pauseMaskOnlyLogAttempts==1&&
            observation.pauseMaskOnlyChangesOmitted==0&&rows(next.requestId).size()==2);
        json unavailable=json::object();appendInspectionFacts(unavailable,nullptr);
        check("unavailable observation has null counters and fixed limit",unavailable.at("pauseMaskOnlyLogLimit")==8&&
            unavailable.at("pauseMaskOnlyLogAttempts").is_null()&&unavailable.at("pauseMaskOnlyChangesOmitted").is_null());
        timeoutView=g_virtualStartProtection.view(nextClock+ymcc::VirtualStartProtection::maxMs);
    }
    // Exercise the existing admission-timeout path without HostMx even though a
    // different available observation exists; protected facts must remain null.
    inputHostRecordSwitchTimeout(timeoutView);
    const auto timeoutRows=rows(timeoutView.requestId);const auto timeout=timeoutRows.empty()?json::object():timeoutRows.back();
    check("lock-free admission timeout does not expose Host observation",timeoutView.phase=="expired"&&
        timeout.value("stage","")=="final"&&timeout.contains("pauseMaskOnlyLogAttempts")&&
        timeout.at("pauseMaskOnlyLogAttempts").is_null()&&timeout.at("pauseMaskOnlyChangesOmitted").is_null()&&
        timeout.at("inspectionChecks").is_null()&&timeout.at("paused").is_null()&&timeout.value("pauseMaskOnlyLogLimit",0)==8);
    {
        std::lock_guard hostLock(g_inputHostMx);
        observation=oldObservation;lastFinalRequestId=oldFinal;g_inputHostSwitchVerificationPending=oldPending;
        g_shortcutRecordingActive=oldRecording;g_externalPriorityVirtualSuspended=oldExternal;g_inputReady=oldReady;
        g_powerGeneration=oldPower;g_powerLifecycle=oldLifecycle;g_realStickTest.enabled=oldEnabled;
        g_realStickTest.virtualTargetEnabled=oldTarget;g_realStickTest.virtualTargetPersona=oldPersona;
        g_virtualStartProtection.~VirtualStartProtection();new (&g_virtualStartProtection) ymcc::VirtualStartProtection();
    }
    std::cout<<"PAUSE_MASK_ONLY_LOG cases="<<cases<<" failures="<<failures<<" actual-production-TU no-hardware\n";
    return {cases,failures};
}

static unsigned desktopMouseLeaseChecks() {
    unsigned checks=0;
    const auto need=[&](const char* name,bool ok){
        if(!ok)throw std::runtime_error(name);
        ++checks;std::cout<<"PASS desktop mouse: "<<name<<'\n';
    };
    const std::string root="USB\\VID_045E&PID_028E\\7&2EA17D0F&0&1";
    const std::string original="HID\\VID_045E&PID_028E&IG_02\\FIXTURE";
    const std::string late="HID\\VID_045E&PID_028E&IG_03\\FIXTURE";
    const std::string other="HID\\VID_045E&PID_028E&IG_04\\FIXTURE";
    const std::wstring inherited=L"HID\\EXTERNAL-HIDDEN";
    auto& lease=g_msiNativeForegroundLease;
    const auto runOne=[&](bool sharedReadyFirst=false){
        std::optional<MsiNativeForegroundReadyWork> ready;
        {
            std::lock_guard lock(g_inputHostLifecycleWorkMx);
            const auto& queue=g_inputHostLifecycleWorkQueue;
            need(sharedReadyFirst?"shared Ready precedes the due native foreground item":"one native foreground lifecycle item is queued",
                 queue.size()==(sharedReadyFirst?2:1) && queue.front().reason=="msi-native-foreground" &&
                 queue.front().foregroundReady.has_value()==sharedReadyFirst);
            ready=g_inputHostLifecycleWorkQueue.front().foregroundReady;
            g_inputHostLifecycleWorkQueue.pop_front();
            g_inputHostLifecycleWorkRequested=!g_inputHostLifecycleWorkQueue.empty();
        }
        msiNativeForegroundHandleWork(ready?&*ready:nullptr);
    };
    // These cases run no application startup. The production lease, visibility
    // fence, queue, terminal poll and provider claim consume inert device facts.
    g_machineIdentity.family=YmccFamily::Gpd;
    g_machineIdentity.manufacturer="GPD";g_machineIdentity.product="G1618-05";
    g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";g_machineIdentity.resolved=true;
    g_realStickTest.enabled=true;g_realStickTest.virtualTargetEnabled=false;g_realStickTest.virtualTargetPersona="disabled";
    g_hardwareWriteGate=true;g_inputReady=true;g_powerGeneration=3;g_powerLifecycle=PowerLifecycle::Ready;
    g_desktopMouseBackendSelected=true;g_mousePolicyMode=1;
    enum class End { ProviderReturn, LifecycleYield, Exit, Uncovered, Suspend, OverlayBeforeProof, OverlayDuringProof,
                     ReturnRetry, ReturnMissing, ReturnWhileSuspendPending, ReturnAtExit, SourceArrives, SourceWithdrawn };
    for(const auto end:{End::ProviderReturn,End::LifecycleYield,End::Exit,End::Uncovered,
                       End::OverlayBeforeProof,End::OverlayDuringProof,End::ReturnRetry,End::ReturnMissing,
                       End::ReturnWhileSuspendPending,End::ReturnAtExit,End::SourceArrives,End::SourceWithdrawn,End::Suspend}){
        const bool recover=end!=End::Uncovered;
        const bool overlayCase=end==End::OverlayBeforeProof || end==End::OverlayDuringProof;
        const bool retryReturn=end==End::ReturnRetry || end==End::ReturnMissing ||
            end==End::ReturnWhileSuspendPending || end==End::ReturnAtExit;
        const bool sourceRetry=end==End::SourceArrives || end==End::SourceWithdrawn;
        g_gpdPreHostFixtureTick+=1000000;
        std::vector<std::wstring> hidden{inherited};
        std::vector<std::string> forward,returned,filterReads;
        bool replacement=false,complete=true,uncovered=false,openInSnapshot=false,overlay=false,emptyInventory=false;
        unsigned inventories=0,visibilityWrites=0,sourceScans=0;
        bool sourcePresent=!sourceRetry;
        auto& io=g_msiNativeForegroundTestIo;
        g_msiForegroundTestIo.locations=[&](const std::string& candidate){
            return candidate==root?std::vector<std::wstring>{L"PCIROOT(0)#USBROOT(0)#USB(1)"}:std::vector<std::wstring>{};
        };
        io.coldReturn=[](const char*){return true;};
        if(overlayCase){
            g_controllerFrontendIsolationEnabled=true;
            g_msiNativeForegroundObserverActive=true;
            io.ui=[&]{return overlay;};
        }
        HidHidePhysicalIdentity source;source.resolved=true;source.vendorId=0x045e;source.productId=0x028e;
        source.usagePage=1;source.usage=5;source.deviceInstanceId=original;
        source.baseContainerDeviceInstanceId=root;source.baseContainerDevicePath="fixture-xusb-route";
        io.candidates=[&]{
            ++sourceScans;
            return sourcePresent?std::vector{source}:std::vector<HidHidePhysicalIdentity>{};
        };
        io.inventory=[&](const HidHidePhysicalIdentity&){
            ++inventories;
            if(emptyInventory)return std::vector<HidHideInterfaceRecord>{};
            HidHideInterfaceRecord item;item.instanceId=replacement?late:original;item.baseContainerDeviceInstanceId=root;
            item.vendorId=0x045e;item.productId=0x028e;item.usagePage=1;item.usage=5;
            std::vector rows{item};if(uncovered){item.instanceId=other;rows.push_back(item);}return rows;
        };
        io.inventoryComplete=[&]{return complete;};
        io.xusbInventory=[&](const HidHidePhysicalIdentity&){
            ymcc::msi::NativeForegroundXusbInterface endpoint;endpoint.activeInterface=endpoint.ancestorMatched=true;
            endpoint.instanceId=endpoint.ancestorRoot=root;
            MsiNativeForegroundXusbInventory result;result.complete=true;result.interfaces={endpoint};return result;
        };
        io.snapshot=[&](HidHideVisibilitySnapshot& state){
            if(openInSnapshot){openInSnapshot=false;overlay=true;}
            state.valid=state.cloaking=true;state.inverseRaw="off";state.hidden=hidden;
            state.applications={hidHideCurrentModulePath()};return true;
        };
        io.visibility=[&](const std::wstring& path,bool hide){
            ++visibilityWrites;
            if(hide)hidden.push_back(path);else std::erase(hidden,path);return true;
        };
        io.cloak=[](bool){throw std::runtime_error("unexpected cloak write");return false;};
        io.cycle=[](const auto&,const auto&,bool){throw std::runtime_error("unexpected port helper");return 2;};
        io.gameRefresh=[&](const HidHidePhysicalIdentity& source,const std::wstring&){
            (lease.cycleForRestore?returned:forward).push_back(source.deviceInstanceId);return 0;
        };
        io.xusbRefresh=[&](const HidHidePhysicalIdentity& source,const std::wstring&){
            (lease.cycleForRestore?returned:forward).push_back(source.deviceInstanceId);
            return lease.cycleForRestore||sourceRetry?0:1;
        };
        io.poll=[] {return 0;};
        io.desktopFilterPresence=[&](const std::string& path){
            filterReads.push_back(path);return ymcc::controller::deviceStack::HidHidePresence::Listed;
        };

        auto request=std::make_shared<NativeDesktopMouseRequest>();
        request->route=L"fixture-xusb-route";request->mode=1;request->started=g_gpdPreHostFixtureTick;
        request->power=currentPowerGeneration();request->suspend=g_sharedPowerSuspendSerial.load();
        request->focus=g_desktopMouseFocusEpoch.load();request->boundary=g_desktopMouseSafety.load();
        if(end==End::ProviderReturn){
            // Even a cold request arriving at the lifecycle owner cannot hide
            // the physical pad before an Auto identity result is published.
            g_desktopMouseFocusIdentity.store({});
            nativeDesktopMouseSetRequest(request);runOne();
            need("unresolved cold Auto performs no HidHide writes or device refresh",
                !lease.active && !request->visibilityStarted && !visibilityWrites && forward.empty() && returned.empty());
            nativeDesktopMouseSetRequest({});
        }
        auto identity=std::make_shared<DesktopMouseFocusIdentity>();
        identity->epoch=request->focus;identity->boundary=g_desktopMouseBoundary.load();
        desktopMouseFixtureWindow=reinterpret_cast<HWND>(std::uintptr_t{1});
        identity->window=desktopMouseFixtureWindow;identity->pid=desktopMouseFixturePid;
        identity->desktopOnly=true;identity->mode=ymcc::mousePolicy::Mode::Auto;
        identity->context.identityKnown=true;
        g_desktopMouseFocusIdentity.store(std::move(identity));
        if(end==End::ProviderReturn){
            io.durableHide=[&](const auto&,const auto&,const auto&){
                desktopMouseFixtureWindow=reinterpret_cast<HWND>(std::uintptr_t{2});
                return true;
            };
            nativeDesktopMouseSetRequest(request);runOne();
            need("foreground switched after reservation but before WinEvent; no hide or device refresh",
                request->focus==g_desktopMouseFocusEpoch.load()&&
                !lease.active&&!request->visibilityStarted&&!visibilityWrites&&
                forward.empty()&&returned.empty()&&!(g_nativeDesktopMouseVisibilityEpoch.load()&1));
            nativeDesktopMouseSetRequest({});
            io.durableHide={};
            desktopMouseFixtureWindow=reinterpret_cast<HWND>(std::uintptr_t{1});
        }
        if(sourceRetry){
            nativeDesktopMouseSetRequest(request);runOne();
            const auto missingDue=g_desktopRefreshProofDue.load();
            need("an empty source scan arms a fallback without writing HidHide",
                missingDue>g_gpdPreHostFixtureTick && lease.desktopMouse==request && !lease.active &&
                sourceScans==1 && !visibilityWrites && forward.empty());
            if(end==End::SourceArrives){
                sourcePresent=true;
                msiNativeForegroundObserveSource(source,1);runOne();
                need("same-route source arrival and fast refresh finish isolation before the old fallback",
                    g_gpdPreHostFixtureTick<missingDue && lease.active && sourceScans==2 &&
                    forward==std::vector<std::string>{original,root} && filterReads==forward &&
                    !g_desktopRefreshProofDue && g_nativeDesktopMouseRefreshed.load()==request);
                need("source recovery still requires a fresh provider sample",!nativeDesktopMouseClaimOutput());
                request->input=NativeDesktopMouseRequest::kFresh;
                need("the first fresh sample claims the recovered source",nativeDesktopMouseClaimOutput());
                nativeDesktopMouseReturn();runOne();
            }else{
                nativeDesktopMouseReturn();runOne();
                need("withdrawing a parked source cancels its own fallback without reading devices",
                    !g_desktopRefreshProofDue && sourceScans==1 && !visibilityWrites && forward.empty());
            }
            g_gpdPreHostFixtureTick=missingDue;
            msiNativeForegroundMaintenance();
            need("discarded source fallback queues no work at its old deadline",
                !lease.active && hidden==std::vector<std::wstring>{inherited} && g_inputHostLifecycleWorkQueue.empty());
            desktopMouseFixtureWindow=nullptr;
            g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};
            continue;
        }
        nativeDesktopMouseSetRequest(request);runOne();
        need("one lease hides initial HID and XUSB and waits for its original XUSB helper",
            lease.desktopMouse==request && lease.active && g_msiNativeForegroundCyclePending &&
            forward==std::vector<std::string>{original,root} && returned.empty() && hidden.size()==3);
        desktopMouseFixtureWindow=nullptr;

        replacement=true;nativeDesktopMouseNoteTopologyChange();
        msiNativeForegroundMaintenance();runOne();
        need("the replaced HID joins the existing lease without a second root refresh",
            lease.desktopMouse==request && lease.refreshSeriesActive && lease.nextRefreshTarget==2 &&
            lease.refreshTargets.size()==3 && hidden.size()==4 && returned.empty());
        nativeDesktopMouseNoteTopologyChange();complete=false;runOne();
        const auto due=g_desktopRefreshProofDue.load();
        need("incomplete late inventory keeps the same lease without admitting pointer output",
            due>g_gpdPreHostFixtureTick && lease.active && lease.nextRefreshTarget==2 && returned.empty() &&
            !g_nativeDesktopMouseRefreshed.load() && !nativeDesktopMouseClaimOutput());

        const auto observed=inventories;
        // An incidental focus epoch (with no provider stop) and an early wake
        // must not turn a topology wait into a new claim or another read.
        ++g_desktopMouseFocusEpoch;
        g_gpdPreHostFixtureTick=due-1;
        msiNativeForegroundMaintenance();
        need("no scheduled work before the deadline",g_inputHostLifecycleWorkQueue.empty());
        (void)inputHostQueueLifecycleWork("msi-native-foreground");runOne();
        need("incidental work does not consume the one recheck",inventories==observed && lease.desktopMouse==request);
        complete=true;uncovered=!recover;g_gpdPreHostFixtureTick=due;
        overlay=end==End::OverlayBeforeProof;
        openInSnapshot=end==End::OverlayDuringProof;
        msiNativeForegroundMaintenance();runOne();
        if(overlayCase){
            need("overlay took ownership before the first output; return did not wait for a provider stop",
                overlay && !openInSnapshot && !lease.active && request->input==-1 && hidden==std::vector<std::wstring>{inherited} &&
                !g_nativeDesktopMouseRefreshed.load() && !(g_nativeDesktopMouseVisibilityEpoch.load()&1));
            overlay=false;
            g_msiNativeForegroundObserverActive=false;
            need("closing the overlay can request Auto again without clearing a latched input loss",
                !g_nativeDesktopMouseRequest.load() && nativeDesktopMouseState()==1 && g_mousePolicyMode==1);
            if(!g_inputHostLifecycleWorkQueue.empty())runOne();
            g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};
            continue;
        }
        if(recover){
            need("scheduled work refreshes only the queued HID and publishes verified topology",
                forward==std::vector<std::string>{original,root,late} && returned.empty() &&
                g_desktopRefreshProofDue==0 && g_nativeDesktopMouseRefreshed.load()==request &&
                filterReads==std::vector<std::string>{late,root} && request->startupTopologyReady());
            need("configuration alone cannot claim output",!nativeDesktopMouseClaimOutput());
            // Supply the Fresh boundary from the existing sampler without
            // polling a real controller or injecting pointer events.
            request->input=NativeDesktopMouseRequest::kFresh;
            need("fresh sample boundary now permits actual provider claim",nativeDesktopMouseClaimOutput());
            if(end==End::LifecycleYield){
                const auto before=visibilityWrites;
                // A real priority loss, not an incidental focus/boundary tick.
                g_externalPriorityPolicyEnabled=true;g_externalPrioritySourceMask=1;
                msiNativeForegroundQueue();runOne();
                need("lifecycle revokes a claimed provider without unhiding or starting the return helper",
                    lease.active && lease.restorePending && !lease.configurationReturned &&
                    request->input==ymcc::mousePolicy::ExclusiveInputYielding &&
                    visibilityWrites==before && returned.empty() && !nativeDesktopMouseClaimOutput());
            }
            if(end==End::Exit){
                g_exitRequested=true;
                msiNativeForegroundExitCleanup();
                need("exit returns configuration without waiting for the claimed provider",
                    request->input==-1 && hidden==std::vector<std::wstring>{inherited} && !nativeDesktopMouseClaimOutput());
                g_exitRequested=false;
                nativeDesktopMouseReturn();runOne();
            }else if(end==End::Suspend){
                msiNativeForegroundPowerEvent(PBT_APMSUSPEND);runOne();
                need("admitted suspend revokes the claim and returns visibility without issuing a device refresh",
                    request->input==-1 && hidden==std::vector<std::wstring>{inherited} && returned.empty() &&
                    !nativeDesktopMouseClaimOutput() && !(g_nativeDesktopMouseVisibilityEpoch.load()&1));
            }else if(retryReturn){
                // Exercise both incomplete and complete-but-empty return inventories.
                emptyInventory=end==End::ReturnMissing;
                complete=emptyInventory;
                const auto readsBeforeReturn=inventories;
                nativeDesktopMouseReturn();runOne();
                const auto returnDue=g_desktopRefreshProofDue.load();
                const auto returnEdge=g_msiNativeForegroundEdge.load();
                const auto returnedWrites=visibilityWrites;
                need("failed return inventory schedules one wake after configuration is returned",
                    returnDue>g_gpdPreHostFixtureTick && lease.active && lease.configurationReturned &&
                    lease.desktopMouse==request && inventories==readsBeforeReturn+1 &&
                    hidden==std::vector<std::wstring>{inherited} && returned.empty() &&
                    !g_msiNativeForegroundCyclePending && !nativeDesktopMouseClaimOutput());
                g_gpdPreHostFixtureTick=returnDue-1;
                msiNativeForegroundMaintenance();
                need("return retry stays off the work queue before its deadline",g_inputHostLifecycleWorkQueue.empty());
                msiNativeForegroundQueue();runOne();
                need("unrelated work neither rereads return inventory nor rewrites visibility early",
                    inventories==readsBeforeReturn+1 && visibilityWrites==returnedWrites &&
                    g_desktopRefreshProofDue==returnDue && returned.empty());

                if(end==End::ReturnAtExit){
                    complete=true;
                    g_exitRequested=true;
                    msiNativeForegroundExitCleanup();
                    g_exitRequested=false;
                    need("exit settles the returned device without waiting for the scheduled retry",
                        !lease.active && !g_desktopRefreshProofDue && g_gpdPreHostFixtureTick==returnDue-1);
                }else{
                    g_gpdPreHostFixtureTick=returnDue;
                    if(end==End::ReturnWhileSuspendPending){
                        const auto pending=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPEND,g_gpdPreHostFixtureTick);
                        msiNativeForegroundMaintenance();
                        need("pending suspend parks the due retry without queuing a device refresh",
                            pending && g_sleepPowerDispatch.pendingSuspend() && g_inputHostLifecycleWorkQueue.empty() &&
                            g_desktopRefreshProofDue==returnDue && inventories==readsBeforeReturn+1 && returned.empty());
                        msiNativeForegroundQueue();runOne();
                        need("queued work cannot bypass pending suspend",
                            inventories==readsBeforeReturn+1 && visibilityWrites==returnedWrites && returned.empty());
                        g_sleepPowerDispatch.complete(pending);
                        const auto cancelled=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPENDFAILED,++g_gpdPreHostFixtureTick);
                        g_sleepPowerDispatch.complete(cancelled);
                        need("cancelled suspend releases the shared gate",cancelled && !g_sleepPowerDispatch.pendingSuspend());
                    }
                    complete=true;
                    msiNativeForegroundMaintenance();
                    if(end==End::ReturnWhileSuspendPending)runOne(true);
                    runOne();
                    need("the original lifecycle queue retries without a new focus or device event",
                        g_msiNativeForegroundEdge==returnEdge && !g_desktopRefreshProofDue);
                }
                // Repeated idle maintenance must not replenish the retry budget.
                g_gpdPreHostFixtureTick+=1000;
                msiNativeForegroundMaintenance();msiNativeForegroundMaintenance();
                need("return rechecks the inventory exactly once and never repeats visibility writes",
                    inventories==readsBeforeReturn+2 && visibilityWrites==returnedWrites &&
                    g_inputHostLifecycleWorkQueue.empty() && !g_desktopRefreshProofDue);
                if(end==End::ReturnMissing){
                    need("a still-empty inventory retains the returned configuration without launching a helper",
                        lease.active && lease.configurationReturned && lease.refreshFailed && returned.empty());
                    // A real new lifecycle edge can continue the failed lease, unlike idle maintenance.
                    emptyInventory=false;msiNativeForegroundUiEvent(true);runOne();
                }
                need("return refresh runs only the current HID and its original root once",
                    returned==std::vector<std::string>{late,root} && visibilityWrites==returnedWrites);
            }else{
                nativeDesktopMouseReturn();runOne();
            }
            if(end==End::LifecycleYield){g_externalPrioritySourceMask=0;g_externalPriorityPolicyEnabled=false;}
        }else{
            need("a verified extra interface blocks the late helper and never claims input",
                forward==std::vector<std::string>{original,root} && filterReads.empty() && !nativeDesktopMouseClaimOutput() &&
                g_nativeDesktopMouseRequest.load()==request && nativeDesktopMouseState()==-1);
            nativeDesktopMouseReturn();runOne();
        }
        need("return preserves inherited filtering and retires the same lease",
            !lease.active && hidden==std::vector<std::wstring>{inherited} && !g_nativeDesktopMouseRefreshed.load() &&
            g_desktopRefreshProofDue==0 && !(g_nativeDesktopMouseVisibilityEpoch.load()&1) &&
            std::count(returned.begin(),returned.end(),root)==(end==End::Suspend?0:1));
        g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};
    }
    g_desktopMouseFocusIdentity.store({});
    return checks;
}

int wmain(int argc,wchar_t** argv) {
    if(argc==2 && std::wstring(argv[1])==L"--gpd-terminal-inert-leaf")return 6;
    if(argc==2 && std::wstring(argv[1])==L"--gpd-return-inert-leaf-exit2")return 2;
    const bool desktopMouseOnly=argc==3 && std::wstring(argv[2])==L"--desktop-mouse-lease";
    if(!desktopMouseOnly && argc!=2 && !(argc==3 && (std::wstring(argv[2])==L"--shield-mutation-probes" || std::wstring(argv[2])==L"--shield-priority-probes" || std::wstring(argv[2])==L"--shield-native-off-probes" || std::wstring(argv[2])==L"--native-visibility-write" || std::wstring(argv[2])==L"--native-handoff-cycle" || std::wstring(argv[2])==L"--native-handoff-before" || std::wstring(argv[2])==L"--native-handoff-partial-before"))) return 2;
    const bool mutationProbesOnly=argc==3 && std::wstring(argv[2])==L"--shield-mutation-probes";
    const bool priorityProbesOnly=argc==3 && std::wstring(argv[2])==L"--shield-priority-probes";
    const bool nativeOffProbesOnly=argc==3 && std::wstring(argv[2])==L"--shield-native-off-probes";
    g_yemanccDataDir=argv[1];fspath::create_directories(g_yemanccDataDir);
    // The real logger uses app_data_dir(), not the input-data root. Keep every
    // offline receipt inside this fixture; never initialize a user app-data path.
    g_appDataDir=g_yemanccDataDir;
    if(desktopMouseOnly){
        try{
            const auto checks=desktopMouseLeaseChecks();
            std::cout<<"DESKTOP_MOUSE_NATIVE_LEASE checks="<<checks<<" failures=0 realHardwareAccess=false\n";
            return 0;
        }catch(const std::exception& e){std::cerr<<"DESKTOP_MOUSE_NATIVE_LEASE FAIL "<<e.what()<<'\n';return 3;}
    }
    if(const char* selected=std::getenv("YMCC_GPD_PREHOST_WRITER_CASE")){
        if(argc!=3 || !priorityProbesOnly || !*selected)return 2;
        try{const auto result=msiNativeForegroundRegression(false,false,false,selected);return result.second?3:0;}
        catch(const std::exception& e){std::cerr<<"GPD_PREHOST_PREPARATION_OR_ASSERTION_FAIL "<<e.what()<<'\n';return 3;}
    }

    if(argc==3 && (std::wstring(argv[2])==L"--native-handoff-cycle" || std::wstring(argv[2])==L"--native-handoff-before" || std::wstring(argv[2])==L"--native-handoff-partial-before")){
        const auto own=gpdNativeHandoffCycleChecks(std::wstring(argv[2])==L"--native-handoff-before",std::wstring(argv[2])==L"--native-handoff-partial-before");
        std::cout<<"NATIVE_HANDOFF_CYCLE checks="<<own.first<<" failures="<<own.second<<" realHardwareAccess=false\n";
        return own.second?3:0;
    }
    if(argc==3 && std::wstring(argv[2])==L"--native-visibility-write"){
        const auto own=nativeVisibilityWriteChecks();
        std::cout<<"NATIVE_VISIBILITY_WRITE checks="<<own.first<<" failures="<<own.second<<" realHardwareAccess=false\n";
        return own.second?3:0;
    }
    unsigned cases=0,failures=0,locationReads=0,inventoryReads=0,snapshotReads=0,discoveryReads=0;
    std::vector<std::string> queue;
    std::vector<std::wstring> hidden,writes;
    ymcc::msi::NativeForegroundXusbInventory xusbInventory;unsigned xusbReads=0;
    bool loseXusbPort=false;
    const std::string xusbId="USB\\VID_0DB0&PID_1901&IG_00\\XUSB-GAME";
    bool ui=true,readOk=true,writeOk=true,cloak=true,inverseOff=true,exempt=true;
    bool samePort=true,includeObserved=true,loseFocusOnHide=false;
    unsigned discoveryCount=1;
    auto check=[&](const char* name,bool passed){++cases;if(!passed)++failures;std::cout<<(passed?"PASS ":"FAIL ")<<name<<"\n";};
    const std::string mainRoot="USB\\VID_0DB0&PID_1902\\5&3AF6909B&0&4";
    const std::string returnRoot="USB\\VID_0DB0&PID_1901\\00006F64096B22E7";
    auto source=[&](){HidHidePhysicalIdentity s;s.resolved=true;s.vendorId=0x0db0;s.productId=0x1901;s.usagePage=1;s.usage=5;
        s.baseContainerDeviceInstanceId=returnRoot;s.deviceInstanceId="HID\\VID_0DB0&PID_1901&IG_01\\PHYSICAL";return s;};
    auto record=[&](const std::string& id,unsigned vid,unsigned pid,unsigned page,unsigned usage,const std::string& root){
        HidHideInterfaceRecord r;r.instanceId=id;r.baseContainerDeviceInstanceId=root;r.vendorId=vid;r.productId=pid;r.usagePage=page;r.usage=usage;return r;};
    auto reset=[&](){
        g_machineIdentity.family=YmccFamily::MsiClaw;g_machineIdentity.manufacturer="MICRO-STAR INTERNATIONAL CO., LTD.";
        g_machineIdentity.product="MS-1T91";g_machineIdentity.resolved=true;
        g_realStickTest.enabled=true;g_realStickTest.virtualTargetEnabled=true;
        g_inputHostEpoch=4;g_inputHostEpochMirror=4;g_inputHostBoundPersona="steamdeck";
        g_inputHostProcess=reinterpret_cast<HANDLE>(static_cast<uintptr_t>(1));
        g_inputHostPrepared=true;g_inputHostNeutralized=true;g_inputHostTransportFault=false;
        g_inputHostPowerAdmissionRevoked=false;g_inputHostExitFence=false;g_inputReady=true;
        g_powerGeneration=3;g_powerLifecycle=PowerLifecycle::Ready;
        g_msiDinputRouteDinputArmed=true;g_msiDinputReturnOwed=true;
        g_msiMainSource=HidHideMsiMainSourceRecord{};g_msiMainSource.valid=true;g_msiMainSource.generation=10;g_msiMainSource.usbInstance=mainRoot;g_msiMainSource.vendorId=0x0db0;g_msiMainSource.productId=0x1902;
        g_physicalReleaseWindowStage=0;g_physicalReleaseWindowTransition=0;g_physicalReleaseWindowNeutral=false;
        g_hidHideVisibilityJournal=HidHideVisibilityJournal{};g_hidHideVisibilityJournal.active=true;
        g_hidHideVisibilityJournal.transactionId="offline-owned-msi-session";
        g_msiForegroundIsolation=MsiForegroundIsolationState{};
        g_msiForegroundUiOwned=false;g_msiForegroundUiEdge=0;g_msiForegroundAnchorRevision=0;
        queue.clear();hidden.clear();writes.clear();locationReads=inventoryReads=snapshotReads=discoveryReads=0;discoveryCount=1;
        xusbInventory=ymcc::msi::NativeForegroundXusbInventory{};xusbInventory.complete=true;xusbReads=0;loseXusbPort=false;
        ui=readOk=writeOk=cloak=inverseOff=exempt=samePort=includeObserved=true;loseFocusOnHide=false;
        HidHidePhysicalIdentity main;main.resolved=true;main.vendorId=0x0db0;main.productId=0x1902;main.usagePage=1;main.usage=5;
        main.baseContainerDeviceInstanceId=mainRoot;main.deviceInstanceId="HID\\VID_0DB0&PID_1902&MI_00&COL01\\LEASED";
        g_hidHideVisibilityJournal.physical=main;g_hidHideVisibilityJournal.physicalSources={main};
        g_hidHideVisibilityJournal.hiddenByUs={U2W(mainRoot),U2W(main.deviceInstanceId)};
        hidden=g_hidHideVisibilityJournal.hiddenByUs;
    };
    g_msiForegroundTestIo.locations=[&](const std::string& root){++locationReads;
        return std::vector<std::wstring>{(root==mainRoot || samePort)?L"PCIROOT(0)#PCI(1400)#USBROOT(0)#USB(4)":L"PCIROOT(0)#PCI(1400)#USBROOT(0)#USB(7)"};};
    g_msiForegroundTestIo.inventory=[&](const HidHidePhysicalIdentity&){++inventoryReads;
        std::vector<HidHideInterfaceRecord> rows;
        if(includeObserved) rows.push_back(record(source().deviceInstanceId,0x0db0,0x1901,1,5,returnRoot));
        rows.push_back(record("HID\\VID_0DB0&PID_1901&IG_02\\PHYSICAL",0x0db0,0x1901,1,5,returnRoot));
        rows.push_back(record("HID\\VID_0DB0&PID_1901&IG_03\\PHYSICAL",0x0db0,0x1901,1,5,returnRoot));
        rows.push_back(record("HID\\VID_0DB0&PID_1901&MI_02&COL03\\VENDOR",0x0db0,0x1901,0xff00,0x40,returnRoot));
        rows.push_back(record("HID\\KEYBOARD",0x0db0,0x1901,1,6,returnRoot));
        rows.push_back(record("HID\\MOUSE",0x0db0,0x1901,1,2,returnRoot));
        rows.push_back(record("HID\\CONSUMER",0x0db0,0x1901,0x0c,1,returnRoot));
        rows.push_back(record("HID\\SENSOR",0x0db0,0x1901,0x20,1,returnRoot));
        rows.push_back(record("HID\\OTHER-HANDHELD",0x0b05,0x1901,1,5,returnRoot));
        rows.push_back(record("HID\\SECOND-MSI",0x0db0,0x1901,1,5,"USB\\OTHER-PORT"));
        rows.push_back(record("HID\\VIGEM\\VIRTUAL",0x0db0,0x1901,1,5,returnRoot));
        return rows;};
    g_msiForegroundTestIo.nativeCandidates=[&](){++discoveryReads;
        std::vector<HidHidePhysicalIdentity> found;for(unsigned i=0;i<discoveryCount;++i)found.push_back(source());return found;};
    g_msiForegroundTestIo.xusbInventory=[&](const HidHidePhysicalIdentity&){++xusbReads;if(loseXusbPort)samePort=false;return xusbInventory;};
    g_msiForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& s){++snapshotReads;
        if(!readOk) return false;s.valid=true;s.cloaking=cloak;s.inverseRaw=inverseOff?"off":"on";s.hidden=hidden;
        if(exempt)s.applications={hidHideCurrentModulePath()};return true;};
    g_msiForegroundTestIo.hide=[&](const std::wstring& path){writes.push_back(path);if(writeOk)hidden.push_back(path);if(loseFocusOnHide)ui=false;return writeOk;};
    g_msiForegroundTestIo.ui=[&](){return ui;};
    g_msiForegroundTestIo.queue=[&](const std::string& reason){queue.push_back(reason);};
    auto prepare=[&](){msiForegroundIsolationRememberMain(mainRoot);msiForegroundIsolationObserveNative(source());msiForegroundIsolationSetUiOwned(true);};
    auto run=[&](){for(const auto& job:queue)msiForegroundIsolationHandleWork(job);};
    // Reuse the original journal prerequisites and checks in the full suite and
    // all three bounded mutation probes. Never rerun unrelated normal cases per mutation.
    auto journalProbeChecks=[&](){
    reset();prepare();g_hidHideVisibilityJournal.active=false;run();
    check("missing journal retains only the current job without controller I/O",g_msiForegroundIsolation.journalWait.has_value()&&writes.empty()&&inventoryReads+xusbReads+snapshotReads==0);
    g_hidHideVisibilityJournal.active=true;msiForegroundIsolationJournalReady();msiForegroundIsolationJournalReady();
    check("successful primary hide queues one continuation on the same token",queue.size()==2&&g_msiForegroundIsolation.pendingToken!=0);
    run();
    check("journal continuation executes the actual sibling hide with original ownership",writes.size()==4&&g_hidHideVisibilityJournal.hiddenByUs.size()==6&&!g_msiForegroundIsolation.journalWait);
    const auto afterJournalIo=locationReads+inventoryReads+snapshotReads+discoveryReads+xusbReads;
    msiForegroundIsolationJournalReady();run();
    check("journal ready duplicates cannot repeat hide or PnP work",queue.size()==2&&writes.size()==4&&afterJournalIo==locationReads+inventoryReads+snapshotReads+discoveryReads+xusbReads);
    for(unsigned cancellation=0;cancellation<9;++cancellation){
        reset();prepare();g_hidHideVisibilityJournal.active=false;run();
        if(cancellation==0)msiForegroundIsolationSetUiOwned(false);
        if(cancellation==1)g_inputHostEpochMirror=5;
        if(cancellation==2)g_powerGeneration=4;
        if(cancellation==3)g_msiForegroundAnchorRevision.fetch_add(1);
        if(cancellation==4)g_inputHostExitFence=true;
        if(cancellation==5 && g_msiForegroundIsolation.journalWait)g_msiForegroundIsolation.journalWait->observedTick=GetTickCount64()-3000;
        if(cancellation==6)g_realStickTest.virtualTargetEnabled=false;
        if(cancellation==7)ui=false;
        if(cancellation==8)g_msiDinputReturnOwed=false;
        g_hidHideVisibilityJournal.active=true;msiForegroundIsolationJournalReady();run();
        check("late journal callback cannot revive OFF, stale, background or exiting work",writes.empty()&&inventoryReads+xusbReads+snapshotReads==0&&!g_msiForegroundIsolation.journalWait);
    }
    reset();prepare();g_hidHideVisibilityJournal.active=false;run();
    g_hidHideVisibilityJournal.active=true;msiForegroundIsolationJournalReady();g_hidHideVisibilityJournal.active=false;run();
    msiForegroundIsolationJournalReady();
    check("journal continuation losing readiness cannot park or retry a second time",queue.size()==2&&writes.empty()&&!g_msiForegroundIsolation.journalWait&&g_msiForegroundIsolation.pendingToken==0);
    };
    auto finish=[&](){
        if(!mutationProbesOnly && !priorityProbesOnly && !nativeOffProbesOnly){
            const auto added=nativeVisibilityWriteChecks();cases+=added.first;failures+=added.second;
        }
        g_inputHostProcess=nullptr;
        std::cout<<"MSI_FOREGROUND_NATIVE cases="<<cases<<" failures="<<failures<<" realHardwareAccess=false\n";
        std::ofstream report(fspath::path(g_yemanccDataDir)/L"msi-foreground-native-summary.json");
        report<<json({{"cases",cases},{"failures",failures},{"actualProductionTu",true},{"realHardwareAccess",false},{"testIoOnly",true},
            {"scope",mutationProbesOnly?"shield-mutation-probes":priorityProbesOnly?"shield-priority-probes":nativeOffProbesOnly?"shield-native-off-probes":"full-normal"}}).dump(2);
        return failures?3:0;
    };
    if(priorityProbesOnly){
        const auto probes=msiNativeForegroundRegression(false,true);cases+=probes.first;failures+=probes.second;
        return finish();
    }
    if(nativeOffProbesOnly){
        const auto probes=msiNativeForegroundRegression(false,false,true);cases+=probes.first;failures+=probes.second;
        return finish();
    }
    if(mutationProbesOnly){
        journalProbeChecks();
        const auto probes=msiNativeForegroundRegression(true);cases+=probes.first;failures+=probes.second;
        return finish();
    }
    reset();prepare();g_controllerFrontendIsolationEnabled=false;msiForegroundIsolationSetUiOwned(false);run();
    check("summon isolation off invalidates a queued managed MSI hide",
        writes.empty() && inventoryReads+xusbReads+snapshotReads==0 && !g_msiForegroundIsolation.pendingToken);
    reset();prepare();g_controllerFrontendIsolationEnabled=true;run();
    check("summon isolation re-enable preserves managed MSI original hide",writes.size()==4);
    reset();prepare();check("one MSI foreground job is queued",queue.size()==1);run();
    check("same physical port across serial/PID changes hides root plus all three game inputs",writes.size()==4);
    check("all own paths enter existing cleanup journal",g_hidHideVisibilityJournal.hiddenByUs.size()==6);
    check("keyboard mouse vendor consumer sensor foreign and virtual nodes never hidden",writes.size()==4 && std::all_of(writes.begin(),writes.end(),[](const auto& p){return p.find(L"VID_0DB0&PID_1901")!=std::wstring::npos;}));
    const auto savedReads=locationReads+inventoryReads+snapshotReads+xusbReads;
    run();check("a consumed lifecycle token never repeats PnP/query IO",savedReads==locationReads+inventoryReads+snapshotReads+xusbReads);
    for(unsigned i=0;i<1000;++i)msiForegroundIsolationSetUiOwned(true);
    for(unsigned i=0;i<100;++i)msiForegroundIsolationObserveNative(source());
    check("stable foreground has no extra PnP/query jobs",queue.size()==1 && savedReads==locationReads+inventoryReads+snapshotReads+xusbReads);
    check("MSI lease remains one physical source; alias paths do not become extra controllers",g_hidHideVisibilityJournal.physicalSources.size()==1 && g_hidHideVisibilityJournal.physicalSources.front().baseContainerDeviceInstanceId==mainRoot);
    g_msiMainSource.generation++;
    msiForegroundIsolationRememberMain(mainRoot);msiForegroundIsolationObserveNative(source());
    check("reused USB root on a NEW confirmed mode-2 generation has one new bounded attempt",queue.size()==2);
    const auto writesBeforeNewEpisode=writes.size();run();
    check("reconfirmed episode preserves owned paths and never duplicates hide writes",writes.size()==writesBeforeNewEpisode);
    const auto savedOwnership=msiForegroundIsolationCaptureOwnedPaths();
    g_hidHideVisibilityJournal.hiddenByUs.resize(2);
    msiForegroundIsolationRetainOwnedPaths(savedOwnership);
    check("reconnect bookkeeping preserves aliases for normal disable/exit cleanup",g_hidHideVisibilityJournal.hiddenByUs.size()==6);
    msiForegroundIsolationRetainOwnedPaths(savedOwnership);
    check("reconcile carry is idempotent and performs no driver writes",g_hidHideVisibilityJournal.hiddenByUs.size()==6&&writes.size()==writesBeforeNewEpisode);
    g_inputHostEpoch=5;g_hidHideVisibilityJournal.hiddenByUs.resize(2);
    msiForegroundIsolationRetainOwnedPaths(savedOwnership);
    check("reconcile carry cannot transfer old aliases into a new Host epoch",g_hidHideVisibilityJournal.hiddenByUs.size()==2);
    g_inputHostEpoch=4;g_hidHideVisibilityJournal.transactionId="new-owner";
    msiForegroundIsolationRetainOwnedPaths(savedOwnership);
    check("reconcile carry cannot transfer old aliases into another transaction",g_hidHideVisibilityJournal.hiddenByUs.size()==2);
    for(const char* board:{"MS-1T41","MS-1T42","MS-1T52","MS-1T8K","MS-1T91"}) {
        reset();g_machineIdentity.product=board;prepare();run();check("every registered MSI board uses same family policy",writes.size()==4);
    }
    for(const auto family:{YmccFamily::AsusRogAlly,YmccFamily::AsusRogAllyX,YmccFamily::AsusRogAllyClassic,YmccFamily::AsusRogAllyXClassic,YmccFamily::LenovoLegionGo,YmccFamily::Gpd,YmccFamily::ValveSteamDeck,YmccFamily::Unknown}) {
        reset();g_machineIdentity.family=family;prepare();run();check("ROG/generic family causes zero MSI I/O, queue or writes",queue.empty() && locationReads==0 && inventoryReads==0 && snapshotReads==0 && writes.empty());
    }
    reset();g_machineIdentity.manufacturer="ASUSTeK COMPUTER INC.";prepare();run();check("MSI board text on ASUS never grants policy",queue.empty()&&locationReads==0);
    reset();g_machineIdentity.product="UNKNOWN-MSI-BOARD";prepare();run();check("unknown MSI model is untouched",queue.empty()&&locationReads==0);
    reset();g_machineIdentity.resolved=false;prepare();run();check("unresolved identity is untouched",queue.empty()&&locationReads==0);
    reset();g_realStickTest.virtualTargetEnabled=false;prepare();run();check("virtual off default native state gains no MSI I/O",queue.empty()&&locationReads==0&&writes.empty());
    for(const std::string persona:{"steamdeck","dualsense-edge","elite"}) {
        reset();g_inputHostBoundPersona=persona;prepare();run();check("all three supported bound persona names use MSI-only physical policy",writes.size()==4);
    }
    reset();g_inputHostBoundPersona="dualshock4";prepare();run();check("retired DS4 target cannot authorize MSI physical policy",writes.empty()&&inventoryReads==0);
    reset();msiForegroundIsolationRememberMain(mainRoot);msiForegroundIsolationSetUiOwned(true);run();
    check("foreground entry hides current native root before first button without inventing source data",discoveryReads==1&&writes.size()==4&&!g_msiForegroundIsolation.observed.resolved);
    reset();msiForegroundIsolationSetUiOwned(true);check("UI entry without a confirmed physical lease does not scan or hide",queue.empty()&&locationReads==0);
    msiForegroundIsolationRememberMain(mainRoot);run();check("later authoritative main-source publication handles already-foreground YMCC",discoveryReads==1&&writes.size()==4);
    reset();discoveryCount=0;msiForegroundIsolationRememberMain(mainRoot);msiForegroundIsolationSetUiOwned(true);run();
    check("no current native root means one bounded discovery and zero hides",discoveryReads==1&&writes.empty());
    reset();discoveryCount=2;msiForegroundIsolationRememberMain(mainRoot);msiForegroundIsolationSetUiOwned(true);run();
    check("ambiguous foreground native root never selected by VID/PID alone",discoveryReads==1&&writes.empty());
    reset();prepare();g_msiForegroundIsolation.observedTick=GetTickCount64()-3000;run();check("stale RawInput sample refuses PnP scan and hide",writes.empty()&&inventoryReads==0);
    reset();prepare();g_realStickTest.virtualTargetEnabled=false;run();check("virtual disabled while queued cancels hide",writes.empty()&&inventoryReads==0);
    reset();prepare();g_msiDinputRouteDinputArmed=false;run();check("route disarmed while queued cancels hide",writes.empty()&&inventoryReads==0);
    reset();prepare();loseFocusOnHide=true;run();check("foreground loss during transaction stops subsequent writes and owns partial cleanup",writes.size()==1&&g_hidHideVisibilityJournal.hiddenByUs.size()==3);
    reset();prepare();samePort=false;run();check("another physical port never hidden despite same VID/PID",writes.empty());
    reset();prepare();includeObserved=false;run();check("vanished observed PnP interface never grants hide",writes.empty());
    reset();prepare();ui=false;run();check("lost frontend ownership before execution cancels queued hide",writes.empty()&&inventoryReads==0&&snapshotReads==0);
    reset();prepare();g_inputHostEpoch=5;run();check("old Host epoch cannot hide next session",writes.empty()&&inventoryReads==0);
    reset();prepare();g_powerGeneration=4;run();check("old power generation cannot hide after wake",writes.empty()&&inventoryReads==0);
    reset();prepare();g_msiForegroundAnchorRevision++;run();check("new physical lease invalidates old queued root",writes.empty()&&inventoryReads==0);
    reset();prepare();g_inputHostExitFence=true;run();check("exit fence blocks physical hide",writes.empty()&&inventoryReads==0);
    reset();prepare();g_powerLifecycle=PowerLifecycle::Suspended;run();check("suspend blocks physical hide",writes.empty()&&inventoryReads==0);
    reset();prepare();g_inputHostTransportFault=true;run();check("transport fault never bypassed",writes.empty());
    reset();prepare();g_inputHostBoundPersona.clear();run();check("requested-only persona is insufficient",writes.empty());
    reset();prepare();g_msiDinputReturnOwed=false;run();check("unowned firmware route never hidden",writes.empty());
    reset();prepare();g_physicalReleaseWindowStage=2;run();check("physical-release borrow window is not stolen",writes.empty());
    reset();prepare();g_physicalReleaseWindowStage=1;g_physicalReleaseWindowNeutral=true;run();check("open physical borrow window retains ownership",writes.empty());
    reset();prepare();g_physicalReleaseWindowTransition=1;run();check("borrow transition alone blocks new isolation",writes.empty());
    reset();prepare();readOk=false;run();check("unknown hide state fails closed without writes",writes.empty());
    reset();prepare();inverseOff=false;run();check("inverse HidHide contract never admitted",writes.empty());
    reset();prepare();exempt=false;run();check("YMCC native reader must stay exempt",writes.empty());
    reset();prepare();cloak=false;run();check("disabled cloak never claimed as isolation",writes.empty());
    reset();prepare();hidden.push_back(U2W("HID\\VID_0DB0&PID_1901&IG_02\\PHYSICAL"));run();
    check("third-party pre-hidden gaming path is preserved and not claimed",writes.size()==3&&g_hidHideVisibilityJournal.hiddenByUs.size()==5);
    reset();prepare();writeOk=false;run();check("failed hide remains journal-owned for normal rollback, never silently succeeds",writes.size()==4&&hidden.size()==2&&g_hidHideVisibilityJournal.hiddenByUs.size()==6);
    reset();prepare();msiForegroundIsolationSetUiOwned(false);run();check("foreground edge change invalidates queued work",writes.empty());
    check("pure predicate rejects stale source timestamp",!ymcc::msi::foregroundIsolationCurrent({}));

    auto xusbRecord=[&](){ymcc::msi::NativeForegroundXusbInterface item;
        item.activeInterface=true;item.ancestorMatched=true;item.instanceId=xusbId;item.ancestorRoot=returnRoot;return item;};
    reset();xusbInventory.interfaces={xusbRecord()};prepare();run();
    check("managed MSI adds only exact same-root active XUSB game PDO",writes.size()==5 && hidHideContainsPath(writes,xusbId));
    check("managed XUSB self-owned target joins existing cleanup journal",g_hidHideVisibilityJournal.hiddenByUs.size()==7 && hidHideContainsPath(g_hidHideVisibilityJournal.hiddenByUs,xusbId));
    const auto savedXusbReads=xusbReads;run();for(unsigned i=0;i<1000;++i)msiForegroundIsolationSetUiOwned(true);
    check("managed accepted token and unchanged ownership do not rescan XUSB",xusbReads==savedXusbReads && queue.size()==1);
    reset();xusbInventory.interfaces={xusbRecord()};hidden.push_back(U2W(xusbId));prepare();run();
    check("managed preexisting third-party XUSB is not adopted into own journal",writes.size()==4 && !hidHideContainsPath(g_hidHideVisibilityJournal.hiddenByUs,xusbId));
    reset();auto wrongXusb=xusbRecord();wrongXusb.ancestorRoot="USB\\VID_0DB0&PID_1901\\OTHER-PORT";xusbInventory.interfaces={wrongXusb};prepare();run();
    check("managed MSI refuses XUSB on another physical USB root",writes.size()==4 && !hidHideContainsPath(writes,xusbId));
    reset();wrongXusb=xusbRecord();wrongXusb.virtualDevice=true;xusbInventory.interfaces={wrongXusb};prepare();run();
    check("managed MSI never adopts virtual XUSB into physical suppression",writes.size()==4 && !hidHideContainsPath(writes,xusbId));
    reset();xusbInventory.complete=false;xusbInventory.reason="test-managed-inventory-unknown";prepare();run();
    check("managed incomplete XUSB discovery cannot hide a guessed subset",writes.empty() && g_hidHideVisibilityJournal.hiddenByUs.size()==2);
    reset();xusbInventory.interfaces={xusbRecord()};loseXusbPort=true;prepare();run();
    check("managed root move during XUSB enumeration prevents all writes",writes.empty());
    reset();xusbInventory.interfaces={xusbRecord()};ui=false;prepare();run();
    check("background managed MSI performs no XUSB lookup or hide",xusbReads==0 && writes.empty());
    reset();xusbInventory.interfaces={xusbRecord()};g_machineIdentity.family=YmccFamily::AsusRogAllyClassic;prepare();run();
    check("ROG route never reaches managed MSI XUSB collector",xusbReads==0 && writes.empty());


    // Diagnostic additions must decode the real gate without changing policy,
    // performing new I/O, retrying a consumed job, or inventing false values.
    using Facts=ymcc::msi::ForegroundIsolationFacts;
    using HostGuard=ymcc::msi::ForegroundHostGuard;
    const auto readyFacts=[](){Facts f;f.knownBoard=f.targetEnabled=f.boundTarget=f.uiOwned=f.hostReady=f.modeOwned=true;
        f.epoch=f.currentEpoch=f.power=f.currentPower=f.edge=f.currentEdge=1;
        f.observedTick=f.now=100;return f;};
    const auto hasFailure=[](const json& receipt,const char* name){
        const auto& values=receipt.at("failedGuards");
        return std::find(values.begin(),values.end(),json(name))!=values.end();};
    auto facts=readyFacts();
    check("diagnostic decoder has no failure for the unchanged admitted predicate",ymcc::msi::foregroundIsolationFailureBits(facts)==0 && ymcc::msi::foregroundIsolationCurrent(facts));
    const std::array<std::function<void(Facts&)>,13> failOne={
        [](Facts& f){f.knownBoard=false;},[](Facts& f){f.targetEnabled=false;},
        [](Facts& f){f.boundTarget=false;},[](Facts& f){f.uiOwned=false;},
        [](Facts& f){f.hostReady=false;},[](Facts& f){f.modeOwned=false;},
        [](Facts& f){f.exitFence=true;},[](Facts& f){f.releaseWindow=true;},
        [](Facts& f){f.epoch=0;},[](Facts& f){f.power=0;},[](Facts& f){f.edge=0;},
        [](Facts& f){f.observedTick=0;},[](Facts& f){f.now=2101;}};
    static constexpr const char* failNames[]={"unknown-or-unsupported-board","target-disabled","bound-target-not-admitted",
        "ui-not-owned-or-not-eligible","host-not-ready","mode-not-owned","exit-fence","physical-borrow-window",
        "host-epoch-mismatch","power-generation-mismatch","foreground-edge-mismatch","observed-timestamp-invalid","observed-sample-stale"};
    for(unsigned i=0;i<failOne.size();++i){facts=readyFacts();failOne[i](facts);
        const auto receipt=msiForegroundIsolationGateFacts(facts);
        check(failNames[i],!ymcc::msi::foregroundIsolationCurrent(facts) &&
            ymcc::msi::foregroundIsolationFailureBits(facts)==(1u<<i) && hasFailure(receipt,failNames[i]));}
    facts=readyFacts();facts.now=2100;
    check("diagnostic keeps the exact existing 2000ms admission boundary",ymcc::msi::foregroundIsolationCurrent(facts) && ymcc::msi::foregroundIsolationFailureBits(facts)==0);
    facts=readyFacts();facts.observedTick=101;
    check("future timestamp is unknown age not a fake stale age",!ymcc::msi::foregroundIsolationCurrent(facts) &&
        ymcc::msi::foregroundIsolationFailureBits(facts)==(1u<<11) && msiForegroundIsolationGateFacts(facts).at("observedAgeMs").is_null());
    bool allTruthPatterns=true;
    for(unsigned mask=0;mask<(1u<<13);++mask){facts=readyFacts();
        facts.knownBoard=(mask&1)!=0;facts.targetEnabled=(mask&2)!=0;facts.boundTarget=(mask&4)!=0;
        facts.uiOwned=(mask&8)!=0;facts.hostReady=(mask&16)!=0;facts.modeOwned=(mask&32)!=0;
        facts.exitFence=(mask&64)==0;facts.releaseWindow=(mask&128)==0;
        facts.epoch=(mask&256)?1:0;facts.power=(mask&512)?1:0;facts.edge=(mask&1024)?1:0;
        facts.observedTick=(mask&2048)?100:0;facts.now=(mask&4096)?100:2101;
        allTruthPatterns=allTruthPatterns && ((ymcc::msi::foregroundIsolationFailureBits(facts)==0)==ymcc::msi::foregroundIsolationCurrent(facts));}
    check("all 8192 diagnostic truth patterns agree with the unchanged admission predicate",allTruthPatterns);
    bool hostCaptureEquivalent=true;
    for(unsigned mask=0;mask<256;++mask){facts=Facts{};
        const auto step=[&](unsigned i){return ymcc::msi::foregroundObserveHostGuard(facts,static_cast<HostGuard>(i),(mask&(1u<<i))!=0);};
        const bool accepted=step(0)&&step(1)&&step(2)&&step(3)&&step(4)&&step(5)&&step(6)&&step(7);
        unsigned firstFalse=0;while(firstFalse<8 && (mask&(1u<<firstFalse)))++firstFalse;
        const unsigned expectedObserved=firstFalse==8?255:((1u<<(firstFalse+1))-1);
        hostCaptureEquivalent=hostCaptureEquivalent && accepted==(mask==255) &&
            facts.hostGuardObserved==expectedObserved && facts.hostGuardPassed==(mask&expectedObserved);}
    check("all 256 Host capture patterns preserve order and short circuiting",hostCaptureEquivalent);

    const auto currentJob=[&](){std::lock_guard<std::mutex> lock(g_msiForegroundIsolationMx);const auto& s=g_msiForegroundIsolation;
        return MsiForegroundIsolationJob{s.epoch,s.power,s.edge,s.revision,s.pendingToken,s.observed,s.observedTick,s.mainLocations};};
    reset();prepare();auto job=currentJob();facts=Facts{};const bool admitted=msiForegroundIsolationJobCurrent(job,facts);
    auto receipt=msiForegroundIsolationGateFacts(facts);
    check("actual runtime ready snapshot observes all existing Host prerequisites",admitted && facts.hostGuardObserved==255 && facts.hostGuardPassed==255 && receipt.at("failedGuards").empty());
    const auto ioBeforeFacts=locationReads+inventoryReads+snapshotReads+discoveryReads+xusbReads;
    for(unsigned i=0;i<1000;++i)(void)msiForegroundIsolationGateFacts(facts);
    check("serializing captured facts performs no PnP controller or visibility I/O",ioBeforeFacts==locationReads+inventoryReads+snapshotReads+discoveryReads+xusbReads);
    reset();prepare();g_inputReady=false;job=currentJob();facts=Facts{};
    (void)msiForegroundIsolationJobCurrent(job,facts);receipt=msiForegroundIsolationGateFacts(facts);
    check("first closed input gate does not query or mislabel later Host guards",facts.hostGuardObserved==1 && facts.hostGuardPassed==0 &&
        receipt.at("hostGuards").at("inputReady")==false && receipt.at("hostGuards").at("virtualWriterAllowed").is_null() && receipt.at("hostGuards").at("journalActive").is_null());
    reset();prepare();g_msiForegroundUiOwned=false;job=currentJob();facts=Facts{};
    (void)msiForegroundIsolationJobCurrent(job,facts);receipt=msiForegroundIsolationGateFacts(facts);
    check("unowned UI predicate remains unevaluated not falsely observed out of focus",!facts.uiEligibilityEvaluated && receipt.at("uiEligibility").is_null());
    reset();prepare();g_msiDinputRouteDinputArmed=false;job=currentJob();facts=Facts{};
    (void)msiForegroundIsolationJobCurrent(job,facts);receipt=msiForegroundIsolationGateFacts(facts);
    check("unarmed mode does not reread or falsely clear the return debt",!facts.returnOwedEvaluated && receipt.at("returnOwed").is_null());
    reset();prepare();g_hidHideVisibilityJournal.active=false;job=currentJob();facts=Facts{};
    const bool pendingJournalAllowed=msiForegroundIsolationJobCurrent(job,facts);receipt=msiForegroundIsolationGateFacts(facts);
    check("pending physical journal is distinguished from an eligible foreground",!pendingJournalAllowed && facts.uiOwned &&
        hasFailure(receipt,"host-not-ready") && !hasFailure(receipt,"ui-not-owned-or-not-eligible") &&
        receipt.at("hostGuards").at("journalActive")==false && facts.hostGuardObserved==255 && facts.hostGuardPassed==127);
    run();
    check("diagnostic pending-journal rejection still consumes once without inventory or hides",writes.empty() && inventoryReads==0 && xusbReads==0 && snapshotReads==0 && g_msiForegroundIsolation.pendingToken==0);
    json loggedReceipt=json::object();
    {std::ifstream log(fspath::path(g_yemanccDataDir)/L"native-lifecycle.log");std::string line;
        while(std::getline(log,line)){auto row=json::parse(line,nullptr,false);if(!row.is_discarded() && row.value("event",std::string())=="msi-foreground-isolation" && row.value("state",std::string())=="skipped" && row.contains("gateFacts"))loggedReceipt=row;}}
    check("actual skipped receipt preserves old reason and carries the precise evaluated gate",loggedReceipt.value("reason",std::string())=="stale-or-not-foreground" &&
        loggedReceipt.contains("gateFacts") && loggedReceipt.at("gateFacts").at("hostGuards").at("journalActive")==false &&
        loggedReceipt.at("gateFacts").at("uiOwned")==true && loggedReceipt.value("externalPhysicalSuppression",std::string())=="unverified");
    g_hidHideVisibilityJournal.active=true;const auto afterPendingIo=locationReads+inventoryReads+snapshotReads+discoveryReads+xusbReads;run();
    check("diagnostic metadata never silently requeues a now-ready consumed job",writes.empty() && afterPendingIo==locationReads+inventoryReads+snapshotReads+discoveryReads+xusbReads && queue.size()==1);
    msiForegroundIsolationSetUiOwned(false);msiForegroundIsolationSetUiOwned(true);run();
    check("a real new ownership boundary retains the original successful hide behavior",writes.size()==4);
    journalProbeChecks();
    reset();prepare();job=currentJob();g_msiForegroundAnchorRevision.fetch_add(1);facts=Facts{};
    (void)msiForegroundIsolationJobCurrent(job,facts);receipt=msiForegroundIsolationGateFacts(facts);
    check("anchor revision mismatch has its own diagnostic not a fabricated foreground loss",hasFailure(receipt,"anchor-revision-mismatch") && !hasFailure(receipt,"ui-not-owned-or-not-eligible"));


    // F intent preservation must not manufacture managed foreground readiness.
    // The ticket fixture is AFTER verified normal release; it does not test
    // old Start ACK attribution or grant a real Host/source/hardware receipt.
    const auto managedTicketBefore=g_msiExplicitRearmTicket.snapshot();
    reset();g_realStickTest.virtualTargetPersona="steamdeck";
    g_inputHostProcess=nullptr;g_inputHostBoundPersona.clear();g_inputHostPrepared=false;g_inputHostNeutralized=false;
    g_inputHostReleaseQuarantined=false;g_inputHostFaultHoldsStart=false;g_hidHideVisibilityJournal.active=false;g_inputHostStartBlocked=true;
    ymcc::msi::rearm::State managedTicket;managedTicket.sequence=3;managedTicket.offSequence=2;managedTicket.startedSequence=1;
    managedTicket.settingPower=managedTicket.releasePower=3;managedTicket.releaseFloor=2;
    managedTicket.releaseEligible=managedTicket.wanted=true;managedTicket.persona="steamdeck";
    g_msiExplicitRearmTicket.restore(managedTicket);
    bool managedPreserved=false;{std::lock_guard lock(g_inputHostMx);managedPreserved=msiExplicitRearmRestoredLocked();}
    check("F managed readiness: actual preservation flag differential",managedPreserved==ymcc::msi::rearm::buildEnabled&&g_inputHostStartBlocked==!ymcc::msi::rearm::buildEnabled);
    check("F managed readiness: intent callback cannot mint UI/main-source/Host identity",queue.empty()&&locationReads+inventoryReads+snapshotReads+discoveryReads+xusbReads==0&&
        !g_msiForegroundUiOwned&&!g_inputHostProcess&&g_inputHostBoundPersona.empty()&&g_msiForegroundAnchorRevision==0&&g_msiForegroundIsolation.mainRoot.empty());
    prepare();run();
    check("F managed readiness: accepted request alone authorizes no inventory or hide",writes.empty()&&inventoryReads+snapshotReads+discoveryReads+xusbReads==0);
    const auto beforeRepeatedIntentQueue=queue.size();{std::lock_guard lock(g_inputHostMx);(void)msiExplicitRearmRestoredLocked();}run();
    check("F managed readiness: repeated ticket callback cannot retry a consumed foreground job",queue.size()==beforeRepeatedIntentQueue&&writes.empty()&&inventoryReads+snapshotReads+discoveryReads+xusbReads==0);
    auto nextManagedEdge=[&](){msiForegroundIsolationSetUiOwned(false);msiForegroundIsolationSetUiOwned(true);run();};
    g_inputHostProcess=reinterpret_cast<HANDLE>(static_cast<uintptr_t>(1));g_inputHostBoundPersona="steamdeck";nextManagedEdge();
    check("F managed readiness: bound handle without PREPARE cannot hide",writes.empty()&&inventoryReads+snapshotReads+discoveryReads+xusbReads==0);
    g_inputHostPrepared=true;nextManagedEdge();
    check("F managed readiness: PREPARE without neutral receipt cannot hide",writes.empty()&&inventoryReads+snapshotReads+discoveryReads+xusbReads==0);
    g_inputHostNeutralized=true;nextManagedEdge();
    check("F managed readiness: neutral receipt without physical journal cannot hide",writes.empty()&&inventoryReads+snapshotReads+discoveryReads+xusbReads==0);
    const auto consumedReadyQueue=queue.size();g_hidHideVisibilityJournal.active=true;run();
    check("F managed readiness: newly-ready Host cannot silently replay already-consumed job",queue.size()==consumedReadyQueue&&writes.empty()&&inventoryReads+snapshotReads+discoveryReads+xusbReads==0);
    nextManagedEdge();
    check("F managed readiness: true fresh foreground edge retains successful managed isolation",writes.size()==4&&inventoryReads==1);
    check("F managed readiness: aliases stay in same transaction and are not extra controllers",g_hidHideVisibilityJournal.hiddenByUs.size()==6&&g_hidHideVisibilityJournal.physicalSources.size()==1&&
        g_hidHideVisibilityJournal.physicalSources.front().baseContainerDeviceInstanceId==mainRoot&&g_hidHideVisibilityJournal.transactionId=="offline-owned-msi-session");
    const auto isolatedWriteCount=writes.size();const auto isolatedIo=locationReads+inventoryReads+snapshotReads+discoveryReads+xusbReads;run();
    check("F managed readiness: repeated ready worker does not rehide or reenumerate",writes.size()==isolatedWriteCount&&locationReads+inventoryReads+snapshotReads+discoveryReads+xusbReads==isolatedIo);
    g_msiMainSource.generation++;msiForegroundIsolationRememberMain(mainRoot);msiForegroundIsolationObserveNative(source());run();
    check("F managed readiness: actual new source generation gets bounded attempt with aliases preserved",writes.size()==isolatedWriteCount&&g_hidHideVisibilityJournal.hiddenByUs.size()==6&&
        g_hidHideVisibilityJournal.physicalSources.size()==1&&queue.size()==consumedReadyQueue+2);
    g_msiExplicitRearmTicket.restore(managedTicketBefore);

    // Active diagnostic startup/wake must not consume foreground permission.
    // Actual staged observer runtime; ONLY observer/platform hooks are fake.
    reset();prepare();run();
    const auto savedObserverPolicy=g_msiVisibilityWakePolicy.snapshot();
    const auto savedObserverPending=g_msiVisibilityWakePending.load();
    const auto savedObserverActive=g_msiVisibilityObserverActiveForTest;
    const auto savedObserverLaunch=g_msiVisibilityObserverLaunchForTest;
    const auto savedObserverMetadata=g_msiVisibilityObserverMetadataForTest;
    const bool savedObserverDetail=g_domainLogEnabled[1].load();g_domainLogEnabled[1]=true;
    auto controlState=[&](){return std::make_tuple(g_inputHostProcess,g_inputHostEpoch,g_inputHostEpochMirror.load(),
        g_inputHostBoundPersona,g_inputHostPrepared,g_inputHostNeutralized,g_inputHostTransportFault,
        g_inputHostReleaseQuarantined,g_inputHostStartBlocked,g_inputHostFaultHoldsStart.load(),
        g_realStickTest.enabled,g_realStickTest.virtualTargetEnabled,g_realStickTest.virtualTargetPersona,
        g_inputReady.load(),g_powerGeneration.load(),g_powerLifecycle.load(),
        g_msiDinputRouteDinputArmed.load(),g_msiDinputReturnOwed.load(),g_msiForegroundUiOwned.load(),
        g_msiForegroundUiEdge.load(),g_msiForegroundAnchorRevision.load(),g_msiMainSource.generation,
        g_hidHideVisibilityJournal.active,g_hidHideVisibilityJournal.transactionId,
        g_hidHideVisibilityJournal.hiddenByUs,g_hidHideVisibilityJournal.physicalSources.size(),
        g_hidHideVisibilityJournal.physical.baseContainerDeviceInstanceId,
        g_xinputConnectedMask,g_xinputPhysicalSourceMask,g_xinputPhysicalSourceLocked);};
    const auto isolatedControl=controlState();const auto isolatedHidden=hidden;
    const auto isolatedWrites=writes.size(),isolatedQueue=queue.size();
    const auto isolatedReads=locationReads+inventoryReads+snapshotReads+discoveryReads+xusbReads;
    unsigned observerQueries=0,observerLaunches=0,observerMetadata=0;
    auto observerState=ymcc::msi::visibility::wake::Active::Absent;
    g_msiVisibilityObserverActiveForTest=[&](){++observerQueries;return observerState;};
    g_msiVisibilityObserverLaunchForTest=[&](const auto&){++observerLaunches;return true;};
    g_msiVisibilityObserverMetadataForTest=[&](){++observerMetadata;};
    const bool observerBuild=ymcc::msi::visibility::wake::buildEnabled;
    auto unchanged=[&](){return controlState()==isolatedControl&&hidden==isolatedHidden&&writes.size()==isolatedWrites&&queue.size()==isolatedQueue&&
        locationReads+inventoryReads+snapshotReads+discoveryReads+xusbReads==isolatedReads;};
    auto resetObserver=[&](){g_msiVisibilityWakePolicy.restore(ymcc::msi::visibility::wake::State{});g_msiVisibilityWakePending=0;
        observerQueries=observerLaunches=observerMetadata=0;observerState=ymcc::msi::visibility::wake::Active::Absent;};
    auto armCurrentWake=[&](){msiVisibilityObserverNoteResume(g_powerGeneration.load());msiVisibilityObserverWakeReady(g_powerGeneration.load());};
    resetObserver();msiVisibilityObserverStartupDiagnostic();msiVisibilityObserverStartupDiagnostic();
    check("observer joint: real diagnostic startup is once with no foreground/control mutation",observerLaunches==unsigned(observerBuild)&&observerQueries==unsigned(observerBuild)&&unchanged());
    resetObserver();armCurrentWake();msiVisibilityObserverWakeMaintenance();
    check("observer joint: actual wake reader launch cannot hide/rearm/change source tuple",observerLaunches==unsigned(observerBuild)&&g_msiVisibilityWakePending.load()==0&&unchanged());
    const auto launchesOnce=observerLaunches,queriesOnce=observerQueries,metadataOnce=observerMetadata;
    armCurrentWake();msiVisibilityObserverWakeMaintenance();
    check("observer joint: repeated same-power notifications cannot respawn or rediscover physical input",observerLaunches==launchesOnce&&observerQueries==queriesOnce&&observerMetadata==metadataOnce&&unchanged());
    resetObserver();observerState=ymcc::msi::visibility::wake::Active::Running;armCurrentWake();msiVisibilityObserverWakeMaintenance();msiVisibilityObserverWakeMaintenance();
    check("observer joint: live old reader only waits without changing isolated aliases",observerLaunches==0&&g_msiVisibilityWakePending.load()==(observerBuild?g_powerGeneration.load():0)&&unchanged());
    observerState=ymcc::msi::visibility::wake::Active::Unknown;msiVisibilityObserverWakeMaintenance();
    check("observer joint: unknown reader ends diagnostic pending without unhide or replacement",observerLaunches==0&&g_msiVisibilityWakePending.load()==0&&unchanged());
    resetObserver();g_msiVisibilityObserverActiveForTest=[&]()->ymcc::msi::visibility::wake::Active{++observerQueries;throw std::runtime_error("offline-reader-query-failure");};
    armCurrentWake();msiVisibilityObserverWakeMaintenance();msiVisibilityObserverWakeMaintenance();
    check("observer joint: reader-query exception is bounded and never rolls back control",observerQueries==unsigned(observerBuild)&&observerLaunches==0&&g_msiVisibilityWakePending.load()==0&&unchanged());
    g_msiVisibilityWakePolicy.restore(savedObserverPolicy);g_msiVisibilityWakePending=savedObserverPending;
    g_msiVisibilityObserverActiveForTest=savedObserverActive;g_msiVisibilityObserverLaunchForTest=savedObserverLaunch;
    g_msiVisibilityObserverMetadataForTest=savedObserverMetadata;g_domainLogEnabled[1]=savedObserverDetail;

    // Actual production policies; runtime paths for both PIDs run below.
    {
        using ymcc::nativeForeground::Profile;
        for(const std::string pid:{"1ABE","1B4C"}){
            const auto rogRoot="USB\\VID_0B05&PID_"+pid+"\\PHYSICAL";
            const auto rogHid="HID\\VID_0B05&PID_"+pid+"&MI_05&IG_00\\PHYSICAL";
            const auto otherRoot="USB\\VID_0B05&PID_"+std::string(pid=="1ABE"?"1B4C":"1ABE")+"\\OTHER";
            auto policyCheck=[&](const char* name,bool ok){const auto label="ROG PID"+pid+": "+name;check(label.c_str(),ok);};
            policyCheck("same-root repeated collections are grouped case-insensitively",
                ymcc::nativeForeground::uniqueSourceRoot(Profile::Rog,{rogRoot,ascii_lower(rogRoot),rogRoot}));
            policyCheck("same-PID different roots and mixed-PID roots are rejected",
                !ymcc::nativeForeground::uniqueSourceRoot(Profile::Rog,{rogRoot,rogRoot+"-OTHER"}) &&
                !ymcc::nativeForeground::uniqueSourceRoot(Profile::Rog,{rogRoot,otherRoot}));
            policyCheck("registered physical root admits only the ROG root-cycle profile",
                ymcc::nativeForeground::nativeRootPortCycleAllowed(Profile::Rog,ascii_lower(rogRoot)) &&
                !ymcc::nativeForeground::nativeRootPortCycleAllowed(Profile::Msi,rogRoot) &&
                !ymcc::nativeForeground::nativeRootPortCycleAllowed(Profile::Gpd,rogRoot) &&
                !ymcc::nativeForeground::nativeRootPortCycleAllowed(Profile::Unsupported,rogRoot));
            policyCheck("HID identity cannot substitute for a physical USB root",
                !ymcc::nativeForeground::uniqueSourceRoot(Profile::Rog,{rogHid,rogHid}) &&
                !ymcc::nativeForeground::nativeRootPortCycleAllowed(Profile::Rog,rogHid) &&
                !ymcc::nativeForeground::nativeRootPortCycleAllowed(Profile::Rog,rogRoot+"\\EXTRA"));
            ymcc::msi::NativeForegroundXusbInterface endpoint;
            endpoint.activeInterface=endpoint.ancestorMatched=true;endpoint.ancestorRoot=rogRoot;
            endpoint.instanceId=rogHid;
            const bool hidAdmitted=ymcc::nativeForeground::xusbTargetAdmitted(Profile::Rog,rogRoot,endpoint);
            endpoint.instanceId="USB\\VID_0B05&PID_"+pid+"&MI_05\\PHYSICAL";
            policyCheck("current same-root XUSB identity accepts both HID and USB buses",
                hidAdmitted && ymcc::nativeForeground::xusbTargetAdmitted(Profile::Rog,rogRoot,endpoint));
        }
        check("ROG empty evidence or unknown PID cannot authorize grouping or root cycling",
            !ymcc::nativeForeground::uniqueSourceRoot(Profile::Rog,{}) &&
            !ymcc::nativeForeground::uniqueSourceRoot(Profile::Rog,{"USB\\VID_0B05&PID_FFFF\\PHYSICAL","USB\\VID_0B05&PID_FFFF\\PHYSICAL"}) &&
            !ymcc::nativeForeground::nativeRootPortCycleAllowed(Profile::Rog,"USB\\VID_0B05&PID_FFFF\\PHYSICAL"));
        check("MSI and GPD retain their existing unique-source count gate",
            ymcc::nativeForeground::uniqueSourceRoot(Profile::Msi,{"USB\\VID_0DB0&PID_1901\\PHYSICAL"}) &&
            !ymcc::nativeForeground::uniqueSourceRoot(Profile::Msi,{"USB\\VID_0DB0&PID_1901\\PHYSICAL","USB\\VID_0DB0&PID_1901\\PHYSICAL"}) &&
            ymcc::nativeForeground::uniqueSourceRoot(Profile::Gpd,{"USB\\VID_045E&PID_028E\\PHYSICAL"}) &&
            !ymcc::nativeForeground::uniqueSourceRoot(Profile::Gpd,{"USB\\VID_045E&PID_028E\\PHYSICAL","USB\\VID_045E&PID_028E\\PHYSICAL"}));
        check("Unsupported family retains its original source-count policy",
            ymcc::nativeForeground::uniqueSourceRoot(Profile::Unsupported,{"USB\\VID_0B05&PID_1ABE\\PHYSICAL"}) &&
            !ymcc::nativeForeground::uniqueSourceRoot(Profile::Unsupported,{"USB\\VID_0B05&PID_1ABE\\PHYSICAL","USB\\VID_0B05&PID_1ABE\\PHYSICAL"}));
    }
    const auto nativeOnly=msiNativeForegroundRegression();cases+=nativeOnly.first;failures+=nativeOnly.second;
    const auto rearmBoundary=msiExplicitRearmForegroundBoundaryRegression();cases+=rearmBoundary.first;failures+=rearmBoundary.second;
    const auto helperFacts=msiHelperDiagnosticAttributionRegression();cases+=helperFacts.first;failures+=helperFacts.second;
    const auto cleanupColdOff=msiCleanupColdOffRegression();cases+=cleanupColdOff.first;failures+=cleanupColdOff.second;
    const auto pauseLogCap=pauseMaskOnlyLogRegression();cases+=pauseLogCap.first;failures+=pauseLogCap.second;
    return finish();
}
