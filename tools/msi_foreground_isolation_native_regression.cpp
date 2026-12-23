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
    using Profile=ymcc::nativeForeground::Profile;
    const auto oldIo=g_msiNativeForegroundTestIo;
    auto saved=std::move(g_msiNativeForegroundLease);
    const bool savedGate=g_hardwareWriteGate,savedReady=g_inputReady,savedHold=g_msiNativeForegroundPowerHold;
    const bool savedPending=g_msiNativeForegroundCyclePending;
    const auto savedPhase=g_powerLifecycle.load();
    g_hardwareWriteGate=true;g_inputReady=true;g_msiNativeForegroundPowerHold=false;g_powerLifecycle=PowerLifecycle::Ready;
    bool injected=false;int fakeResult=2;
    const json previous={{"state","record-accepted"},{"reportedFacts",{{"Stage","first"},{"Result",8}}}};
    auto& lease=g_msiNativeForegroundLease;
    auto seed=[&](Profile profile=Profile::Gpd){
        lease=MsiNativeForegroundLease{};g_msiNativeForegroundCyclePending=false;injected=false;fakeResult=2;
        lease.profile=profile;lease.power=currentPowerGeneration();lease.suspendSerial=g_sharedPowerSuspendSerial.load();
        lease.helperDiagnostic=previous;lease.helperGameTarget="OLD-TARGET";lease.helperDllSha256="OLD-DLL";
        g_msiNativeForegroundTestIo={};
        g_msiNativeForegroundTestIo.gameRefresh=[&](const auto&,const auto&){injected=true;return fakeResult;};
        g_msiNativeForegroundTestIo.xusbRefresh=g_msiNativeForegroundTestIo.gameRefresh;
        g_msiNativeForegroundTestIo.cycle=[&](const auto&,const auto&,bool){injected=true;return fakeResult;};
    };
    const auto previousRetained=[&]{return lease.helperDiagnostic==previous && lease.helperDllSha256=="OLD-DLL" && lease.helperGameTarget=="OLD-TARGET";};
    HidHidePhysicalIdentity target;target.deviceInstanceId="HID\\NEW-TARGET";
    seed(Profile::Rog);
    check("unadmitted root issues no helper and retains previous attribution",msiNativeForegroundCycleLocked(false)==2&&
        !injected&&lease.helperFailure=="root-port-cycle-not-admitted"&&previousRetained());
    seed();
    check("missing location issues no helper and retains previous attribution",msiNativeForegroundCycleLocked(true,&target)==2&&
        !injected&&lease.helperFailure=="helper-location-missing"&&previousRetained());
    seed();g_hardwareWriteGate=false;
    check("closed power gate does not issue or replace previous attribution",msiNativeForegroundCycleLocked(true,&target)==MsiNativeForegroundLease::kPowerDeferred&&
        !injected&&previousRetained());
    g_hardwareWriteGate=true;
    seed();lease.locations={L"PINNED-PORT"};lease.syntheticCycle=true;g_msiNativeForegroundCyclePending=true;
    check("pending owner rejects replacement and retains its original facts",msiNativeForegroundCycleLocked(true,&target)==1&&
        !injected&&lease.syntheticCycle&&g_msiNativeForegroundCyclePending&&previousRetained());
    for(const int result:{0,1,2}){
        seed();lease.locations={L"PINNED-PORT"};fakeResult=result;
        check("new injected game result never borrows prior facts",msiNativeForegroundCycleLocked(true,&target)==result&&
            injected&&lease.helperDiagnostic.is_null()&&lease.helperGameTarget==target.deviceInstanceId&&lease.helperDllSha256.empty());
    }
    seed();lease.locations={L"PINNED-PORT"};
    check("new XUSB failure never borrows old HID facts",msiNativeForegroundCycleLocked(true,&target,true)==2&&
        injected&&lease.helperDiagnostic.is_null()&&lease.helperGameTarget==target.deviceInstanceId&&lease.helperXusbTarget);
    for(const bool live:{false,true}){
        const std::string root=live?"USB\\VID_0B05&PID_1B4C\\FIXTURE-LIVE":"USB\\VID_0B05&PID_1B4C\\FIXTURE-RETIRED";
        const char* reason=live?"root-cycle-owner-cannot-refresh-a-hid-leaf":"rog-hid-game-node-refresh-unvalidated";
        seed(Profile::Rog);lease.root=root;lease.locations={L"PINNED-PORT"};
        lease.nativeRootPortCycle=live;lease.syntheticCycle=live;g_msiNativeForegroundCyclePending=live;
        check(live?"root owner still denies leaf and retains live attribution":"quarantined ROG leaf still denies mutation and retains previous attribution",
            msiNativeForegroundCycleLocked(true,&target)==2&&!injected&&previousRetained()&&g_msiNativeForegroundCyclePending==live);
        json denied=json::object();unsigned rows=0;
        std::ifstream log(fspath::path(g_yemanccDataDir)/L"native-lifecycle.log");std::string line;
        while(std::getline(log,line)){
            const auto row=json::parse(line,nullptr,false);
            if(row.is_object()&&row.value("sourceRoot",std::string())==root&&row.value("reason",std::string())==reason){denied=row;++rows;}
        }
        check(live?"live owner leaf denial receipt does not claim a helper result":"quarantined ROG leaf denial receipt does not claim a helper result",
            rows==1&&denied.contains("helperAttemptIssuedForReceipt")&&denied.at("helperAttemptIssuedForReceipt")==false&&
            !denied.contains("helperDiagnostic")&&!denied.contains("helperGameTarget")&&!denied.contains("helperDllSha256")&&
            !denied.contains("helperExitCode")&&!denied.contains("refreshAttemptEdge")&&denied.value("helperPending",!live)==live);
    }
    lease=std::move(saved);g_msiNativeForegroundCyclePending=savedPending;g_msiNativeForegroundTestIo=oldIo;
    g_hardwareWriteGate=savedGate;g_inputReady=savedReady;g_msiNativeForegroundPowerHold=savedHold;g_powerLifecycle=savedPhase;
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
    const auto runOne=[&](bool sharedReadyFirst=false,size_t expectedQueueSize=1){
        std::optional<MsiNativeForegroundReadyWork> ready;
        {
            std::lock_guard lock(g_inputHostLifecycleWorkMx);
            const auto& queue=g_inputHostLifecycleWorkQueue;
            need(sharedReadyFirst?"shared Ready owns the next native foreground item":"one native foreground lifecycle item is queued",
                 queue.size()==expectedQueueSize && queue.front().reason=="msi-native-foreground" &&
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
    // RC73XA: same HID game instance, two interface classes, no USB container path.
    enum class Ally { Stable, Classic, ClassicX, Xbox, Foreign, Virtual, SecondRoot, WrongGame, ExternalClassic, Incomplete, NoFilter, PendingReturn, Rebind };
    for(auto test:{Ally::Stable,Ally::Classic,Ally::ClassicX,Ally::Xbox,Ally::Foreign,Ally::Virtual,Ally::SecondRoot,
                   Ally::WrongGame,Ally::ExternalClassic,Ally::Incomplete,Ally::NoFilter,Ally::PendingReturn,Ally::Rebind}){
        const bool classic=test==Ally::Classic || test==Ally::ExternalClassic;
        g_machineIdentity.family=YmccFamily::AsusRogAllyX;
        g_machineIdentity.manufacturer="ASUSTeK COMPUTER INC.";g_machineIdentity.product="RC73XA";
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.XboxROGAllyX";
        g_gpdPreHostFixtureTick+=1000000;
        if(classic){
            g_machineIdentity.family=YmccFamily::AsusRogAllyClassic;g_machineIdentity.product="RC71L";
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.ROGAlly";
        }else if(test==Ally::ClassicX){
            g_machineIdentity.family=YmccFamily::AsusRogAllyXClassic;g_machineIdentity.product="RC72LA";
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.ROGAllyX";
        }else if(test==Ally::Xbox){
            g_machineIdentity.family=YmccFamily::AsusRogAlly;g_machineIdentity.product="RC73YA";
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.XboxROGAlly";
        }
        const bool allyX=test==Ally::ClassicX;
        const std::string base=classic?R"(USB\VID_045E&PID_028E\ALLY)":allyX?R"(USB\VID_0B05&PID_1ABE\ALLYX)":R"(USB\VID_0B05&PID_1B4C\6&A61A827&0&4)";
        const std::string game=classic?R"(HID\VID_045E&PID_028E&IG_00\PAD)":allyX?R"(HID\VID_0B05&PID_1ABE&MI_05&IG_00\PAD)":R"(HID\VID_0B05&PID_1B4C&MI_05&IG_00\8&2BE06C40&0&0000)";
        const std::wstring route=classic?LR"(\\?\usb#vid_045e&pid_028e#ally#{ec87f1e3-c13b-4100-b5f7-8b84d54260cb})":
            allyX?LR"(\\?\hid#vid_0b05&pid_1abe&mi_05&ig_00#pad#{ec87f1e3-c13b-4100-b5f7-8b84d54260cb})":
            LR"(\\?\hid#vid_0b05&pid_1b4c&mi_05&ig_00#8&2be06c40&0&0000#{ec87f1e3-c13b-4100-b5f7-8b84d54260cb})";
        HidHidePhysicalIdentity pad;pad.resolved=true;pad.vendorId=classic?0x045e:0x0b05;pad.productId=classic?0x028e:allyX?0x1abe:0x1b4c;
        pad.usagePage=1;pad.usage=5;pad.baseContainerDeviceInstanceId=base;pad.deviceInstanceId=game;
        pad.sourcePath=classic?R"(\\?\hid#vid_045e&pid_028e&ig_00#PAD#{4d1e55b2-f16f-11cf-88cb-001111000030})":
            allyX?R"(\\?\hid#vid_0b05&pid_1abe&mi_05&ig_00#PAD#{4d1e55b2-f16f-11cf-88cb-001111000030})":
            R"(\\?\hid#vid_0b05&pid_1b4c&mi_05&ig_00#8&2be06c40&0&0000#{4d1e55b2-f16f-11cf-88cb-001111000030})";
        std::vector<std::wstring> hidden{inherited};
        unsigned cycles=0,returns=0,inventories=0,writes=0;
        bool changed=false;
        auto& io=g_msiNativeForegroundTestIo;
        g_msiForegroundTestIo.locations=[&](const auto& id){
            return id==base?std::vector<std::wstring>{classic?L"PCIROOT(0)#PCI(0801)#PCI(0003)#USBROOT(0)#USB(2)":
                L"PCIROOT(0)#PCI(0803)#PCI(0000)#USBROOT(0)#USB(4)"}:std::vector<std::wstring>{};};
        io.classicConnector=[&](const auto&){return test==Ally::ExternalClassic?1:0;};
        io.coldReturn=[](const char*){return true;};
        io.sourceDiscovery=[&](auto& found){
            found.push_back(pad);
            if(test==Ally::SecondRoot){auto otherPad=pad;otherPad.baseContainerDeviceInstanceId+="X";found.push_back(otherPad);}
            return test!=Ally::Incomplete;};
        io.inventory=[&](const auto&){
            ++inventories;
            HidHideInterfaceRecord item;item.baseContainerDeviceInstanceId=base;item.vendorId=pad.vendorId;item.productId=pad.productId;
            item.usagePage=1;item.usage=5;item.instanceId=game;
            auto keyboard=item;keyboard.usage=6;keyboard.instanceId=R"(HID\VID_0B05&PID_1B4C&MI_00\KEYS)";
            return std::vector{item,keyboard};};
        io.xusbInventory=[&](const auto&){
            ymcc::msi::NativeForegroundXusbInterface child;child.activeInterface=child.ancestorMatched=true;
            child.ancestorRoot=base;child.virtualDevice=test==Ally::Virtual;
            child.instanceId=classic?base:test==Ally::WrongGame?R"(HID\VID_0B05&PID_1B4C&MI_00\KEYS)":game;
            child.interfacePath=(test==Ally::Foreign || changed)?L"external":route;
            MsiNativeForegroundXusbInventory result;result.complete=true;result.interfaces={child};return result;};
        io.snapshot=[&](HidHideVisibilitySnapshot& state){
            state.valid=state.cloaking=true;state.inverseRaw="off";state.hidden=hidden;
            state.applications={hidHideCurrentModulePath()};return true;};
        io.visibility=[&](const std::wstring& path,bool hide){
            ++writes;if(path!=U2W(game) && !(classic && path==U2W(base)))throw std::runtime_error("ROG non-game write");
            if(hide)hidden.push_back(path);else std::erase(hidden,path);return true;};
        io.gameRefresh=[](const auto&,const auto&)->int{throw std::runtime_error("ROG HID leaf mutation");};
        io.cycle=[&](const auto& id,const auto&,bool restoring){
            if(id!=base)throw std::runtime_error("ROG wrong port");
            if(restoring){++returns;return 0;}
            ++cycles;return 1;};
        io.poll=[](){return 0;};
        io.desktopFilterPresence=[&](const auto&){
            using P=ymcc::controller::deviceStack::HidHidePresence;
            return test==Ally::NoFilter?P::NotListed:P::Listed;};
        if(test==Ally::Stable){
            const auto savedBuild=g_inputHostBuildPersona;
            g_realStickTest.virtualTargetEnabled=true;
            auto& journal=g_hidHideVisibilityJournal;
            journal.active=true;journal.physical=pad;journal.hiddenByUs={U2W(game)};
            HidHideVisibilitySnapshot before;before.valid=before.cloaking=true;before.inverseRaw="off";before.hidden={U2W(game)};
            const std::vector<std::string> plan{base,game};
            for(const char* persona:{"steamdeck","elite","dualsense-edge"}){
                g_realStickTest.virtualTargetPersona=g_inputHostBuildPersona=persona;
                journal.rogFseMi05Only=false;
                const auto out=hidHideVirtualPhysicalTargets(pad,before,1,"virtual-apply",true);
                need("ROG virtual switch preserves only the carried game collection",
                    journal.rogFseMi05Only && out==std::vector<std::string>{game} && !writes && !cycles);
                need("ROG refresh does not expand to the USB root",
                    hidHideVirtualPhysicalTargets(pad,before,1,"virtual-refresh")==out);
                need("ROG two sources cannot narrow visibility",!hidHideRogMi05Admission(pad,before,2,plan));
                g_inputHostBuildPersona="disabled";
                need("ROG unmatched persona denied",!hidHideRogMi05Admission(pad,before,1,plan));
            }
            g_inputHostBuildPersona=g_realStickTest.virtualTargetPersona="elite";
            journal.hiddenByUs={inherited};
            need("ROG foreign path never transferred",!hidHideRogMi05Admission(pad,before,1,plan));
            journal.hiddenByUs={U2W(game)};before.hidden.push_back(U2W(base));
            need("ROG inherited root never discarded",!hidHideRogMi05Admission(pad,before,1,plan));
            journal={};g_inputHostBuildPersona=savedBuild;g_realStickTest.virtualTargetPersona="disabled";
            g_realStickTest.virtualTargetEnabled=false;
        }
        auto req=std::make_shared<NativeDesktopMouseRequest>();req->mode=1;req->route=route;
        req->started=g_gpdPreHostFixtureTick;req->power=currentPowerGeneration();req->suspend=g_sharedPowerSuspendSerial.load();
        req->focus=g_desktopMouseFocusEpoch.load();req->boundary=g_desktopMouseSafety.load();
        auto focus=std::make_shared<DesktopMouseFocusIdentity>();
        focus->epoch=req->focus;focus->boundary=g_desktopMouseBoundary.load();
        desktopMouseFixtureWindow=reinterpret_cast<HWND>(std::uintptr_t{1});
        focus->window=desktopMouseFixtureWindow;focus->pid=desktopMouseFixturePid;
        focus->desktopOnly=true;focus->mode=ymcc::mousePolicy::Mode::Auto;focus->context.identityKnown=true;
        g_desktopMouseFocusIdentity.store(focus);
        nativeDesktopMouseSetRequest(req);runOne();
        if(test>=Ally::Foreign && test<=Ally::Incomplete){
            need("ROG foreign/virtual/ambiguous/unverified cannot hide or claim",
                !cycles && !writes && !lease.active && !nativeDesktopMouseClaimOutput());
        }else{
            need("ROG only gaming paths hidden while helper pending",cycles==1 && writes==(classic?2u:1u) && hidden.size()==writes+1 &&
                hidHideContainsPath(hidden,game) && !nativeDesktopMouseClaimOutput());
            nativeDesktopMouseNoteTopologyChange();runOne();
            if(test==Ally::PendingReturn){nativeDesktopMouseReturn();runOne();}
            changed=test==Ally::Rebind;
            msiNativeForegroundMaintenance();runOne();
            if(test<=Ally::Xbox){
                need("ROG proof still needs fresh input",g_nativeDesktopMouseRefreshed.load()==req && !nativeDesktopMouseClaimOutput());
                auto& slot=g_xinputFeedbackIdentity[0];
                const auto identity=g_xinputSlotIdentityEpoch.load();const auto topology=g_xinputTopologyEpoch.load();
                const auto sample=[&](std::wstring_view path){
                    std::lock_guard readLock(g_gamepadReadMx);
                    (void)slot.observe({true,false,false,false,path,ymcc::input::identityRefresh::Kind::Physical,
                        identity,identity,req->power,req->power});
                    g_xinputSlotIdentityResolvedEpoch[0]=identity;
                    const auto at=++g_gpdPreHostFixtureTick;
                    nativeDesktopMouseObserveXinput({{at,at,at,req->power,topology,true},1,identity,0,true},1);};
                sample(L"unrelated");need("ROG stale sample denied",!nativeDesktopMouseClaimOutput());
                sample(route);need("ROG refreshed physical gamepad feeds YMCC mouse",nativeDesktopMouseClaimOutput());
                const auto reads=inventories;
                for(unsigned i=0;i<1000;++i)msiNativeForegroundMaintenance();
                need("ROG idle no scan or refresh",reads==inventories && cycles==1);
                std::lock_guard readLock(g_gamepadReadMx);
                slot.disconnect();g_xinputSlotIdentityResolvedEpoch[0]=0;g_nativeDesktopMouseCandidate.store({});
            }else need("ROG withdrawal, filter loss or changed route cannot claim",!nativeDesktopMouseClaimOutput());
        }
        if(g_nativeDesktopMouseRequest.load()){nativeDesktopMouseReturn();runOne();}
        need("ROG release preserves foreign hidden entries",!lease.active && hidden==std::vector<std::wstring>{inherited} &&
            returns==(cycles?1u:0u) && !(g_nativeDesktopMouseVisibilityEpoch.load()&1) && !g_nativeDesktopMouseRefreshed.load());
        g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};g_desktopMouseFocusIdentity.store({});
    }
    // Replay the Claw composite path with no container XUSB shortcut. The
    // sampler supplies the child route; only lifecycle I/O is substituted.
    enum class Claw { Stable, Rotate, SlowRotate, OtherRoute, WrongParent, OtherMi, Mixed, Unknown, SecondChange, MissingFilter, ReturnPending };
    for(auto test:{Claw::Stable,Claw::Rotate,Claw::SlowRotate,Claw::OtherRoute,Claw::WrongParent,Claw::OtherMi,Claw::Mixed,
                   Claw::Unknown,Claw::SecondChange,Claw::MissingFilter,Claw::ReturnPending}){
        g_machineIdentity.family=YmccFamily::MsiClaw;g_machineIdentity.manufacturer="MICRO-STAR INTERNATIONAL CO., LTD.";
        g_machineIdentity.product=test==Claw::Stable?"MS-1T8K":"MS-1T52";
        g_machineIdentity.deviceClass=test==Claw::Stable?"HandheldCompanion.Devices.ClawBZ2EM":"HandheldCompanion.Devices.ClawA2VM";
        g_gpdPreHostFixtureTick+=1000000;
        const std::string base="USB\\VID_0DB0&PID_1901\\CLAW";
        const std::string mi="USB\\VID_0DB0&PID_1901&MI_00\\CHILD";
        const std::string first="HID\\VID_0DB0&PID_1901&IG_01\\FIRST";
        const std::string second="HID\\VID_0DB0&PID_1901&IG_00\\SECOND";
        const std::wstring route=L"\\\\?\\usb#vid_0db0&pid_1901&mi_00#child#{fixture}";
        auto leaf=first;
        const bool rotating=test==Claw::Rotate || test==Claw::SlowRotate;
        ULONGLONG inventoryReadyAt=0;
        std::vector<std::wstring> hidden{inherited};
        unsigned cycles=0,returns=0,inventories=0,writes=0;
        auto& io=g_msiNativeForegroundTestIo;
        g_msiForegroundTestIo.locations=[&](const std::string& id){
            return id==base?std::vector<std::wstring>{L"PCIROOT(0)#USBROOT(0)#USB(2)"}:std::vector<std::wstring>{};};
        io.coldReturn=[](const char*){return true;};
        io.sourceDiscovery=[&](std::vector<HidHidePhysicalIdentity>& found){
            HidHidePhysicalIdentity pad;pad.resolved=true;pad.vendorId=0x0db0;pad.productId=0x1901;
            pad.usagePage=1;pad.usage=5;pad.baseContainerDeviceInstanceId=base;pad.deviceInstanceId=leaf;
            found.push_back(pad);
            if(test==Claw::Mixed){pad.productId=0x1902;found.push_back(pad);}
            return test!=Claw::Unknown;
        };
        io.inventory=[&](const auto&){
            ++inventories;
            if(g_gpdPreHostFixtureTick<inventoryReadyAt)return std::vector<HidHideInterfaceRecord>{};
            HidHideInterfaceRecord pad;pad.baseContainerDeviceInstanceId=base;pad.vendorId=0x0db0;pad.productId=0x1901;
            pad.usagePage=1;pad.usage=5;pad.instanceId=leaf;
            auto keyboard=pad;keyboard.usage=6;keyboard.instanceId="HID\\KEYBOARD";
            return std::vector{pad,keyboard};
        };
        io.xusbInventory=[&](const auto&){
            ymcc::msi::NativeForegroundXusbInterface child;child.activeInterface=child.ancestorMatched=true;
            child.ancestorRoot=test==Claw::WrongParent?base+"2":base;
            child.instanceId=test==Claw::OtherMi?"USB\\VID_0DB0&PID_1901&MI_01\\OTHER":mi;
            child.interfacePath=test==Claw::OtherRoute?L"external":route;
            MsiNativeForegroundXusbInventory result;result.complete=true;result.interfaces={child};return result;
        };
        io.snapshot=[&](HidHideVisibilitySnapshot& state){
            state.valid=state.cloaking=true;state.inverseRaw="off";state.hidden=hidden;
            state.applications={hidHideCurrentModulePath()};return true;};
        io.visibility=[&](const std::wstring& path,bool hide){
            ++writes;if(hide)hidden.push_back(path);else std::erase(hidden,path);return true;};
        io.gameRefresh=[](const auto&,const auto&)->int{throw std::runtime_error("Claw attempted a hidden leaf refresh");};
        io.cycle=[&](const auto& id,const auto&,bool restoring){
            if(id!=base)throw std::runtime_error("Claw wrong port");
            if(restoring){++returns;return 0;}
            ++cycles;return 1;
        };
        io.poll=[](){return 0;};
        io.desktopFilterPresence=[&](const auto&){
            using P=ymcc::controller::deviceStack::HidHidePresence;
            return test==Claw::MissingFilter?P::NotListed:P::Listed;};
        auto req=std::make_shared<NativeDesktopMouseRequest>();req->mode=1;req->route=route;
        req->started=g_gpdPreHostFixtureTick;req->power=currentPowerGeneration();req->suspend=g_sharedPowerSuspendSerial.load();
        req->focus=g_desktopMouseFocusEpoch.load();req->boundary=g_desktopMouseSafety.load();
        auto focus=std::make_shared<DesktopMouseFocusIdentity>();
        focus->epoch=req->focus;focus->boundary=g_desktopMouseBoundary.load();
        desktopMouseFixtureWindow=reinterpret_cast<HWND>(std::uintptr_t{1});
        focus->window=desktopMouseFixtureWindow;focus->pid=desktopMouseFixturePid;
        focus->desktopOnly=true;focus->mode=ymcc::mousePolicy::Mode::Auto;focus->context.identityKnown=true;
        g_desktopMouseFocusIdentity.store(focus);
        nativeDesktopMouseSetRequest(req);runOne();
        if(test>=Claw::OtherRoute && test<=Claw::Unknown){
            need("MSI ambiguous/foreign child or mixed DInput cannot hide or claim",
                !cycles && !writes && !lease.active && !nativeDesktopMouseClaimOutput());
        }else{
            need("MSI only hides the bound game set before the original helper retires",
                cycles==1 && hidden.size()==4 && hidHideContainsPath(hidden,mi) && hidHideContainsPath(hidden,first) &&
                hidHideContainsPath(hidden,base) && !nativeDesktopMouseClaimOutput());
            nativeDesktopMouseNoteTopologyChange();runOne();
            need("MSI topology during pending helper cannot start a parallel probe",inventories==1 && cycles==1 && !returns);
            if(test==Claw::ReturnPending){nativeDesktopMouseReturn();runOne();}
            if(rotating || test==Claw::SecondChange)leaf=second;
            // Model incomplete inventory through the longest observed C8
            // reconnect delay. The log is not a PnP readiness guarantee.
            if(test==Claw::SlowRotate)inventoryReadyAt=g_gpdPreHostFixtureTick+722;
            const auto settle=[&]{
                msiNativeForegroundMaintenance();runOne();
                if(test==Claw::ReturnPending)return;
                const auto due=g_desktopRefreshProofDue.load();
                need("MSI terminal waits for IG settlement without admitting stale input",
                    due>g_gpdPreHostFixtureTick && !g_nativeDesktopMouseRefreshed.load());
                g_gpdPreHostFixtureTick=due;msiNativeForegroundMaintenance();runOne();
            };
            settle();
            if(test==Claw::SlowRotate){
                const auto firstDue=g_gpdPreHostFixtureTick;
                for(unsigned retry=0;retry<3 && cycles==1;++retry){
                    const auto due=g_desktopRefreshProofDue.load();
                    need("MSI delayed IG waits between checks without repeating a port cycle",
                        due>g_gpdPreHostFixtureTick && due<=firstDue+1500 && !nativeDesktopMouseClaimOutput());
                    const auto reads=inventories;
                    g_gpdPreHostFixtureTick=due-1;msiNativeForegroundMaintenance();
                    need("MSI delayed IG no early work",reads==inventories && g_inputHostLifecycleWorkQueue.empty());
                    g_gpdPreHostFixtureTick=due;msiNativeForegroundMaintenance();runOne();
                }
                need("MSI late IG within bounded proof window",g_gpdPreHostFixtureTick>=inventoryReadyAt && cycles==2);
            }
            if(rotating || test==Claw::SecondChange){
                need("MSI IG switch gets a single pinned replacement refresh before any output",
                    cycles==2 && hidden.size()==5 && hidHideContainsPath(hidden,second) && !nativeDesktopMouseClaimOutput());
                leaf=rotating?first:"HID\\VID_0DB0&PID_1901&IG_02\\THIRD";
                settle();
            }
            if(test==Claw::Stable || rotating){
                need("MSI refreshed route still needs a fresh physical sample",
                    g_nativeDesktopMouseRefreshed.load()==req && !nativeDesktopMouseClaimOutput());
                const auto identity=g_xinputSlotIdentityEpoch.load();
                const auto topology=g_xinputTopologyEpoch.load();
                auto& slot=g_xinputFeedbackIdentity[0];
                const auto sample=[&](std::wstring_view path){
                    std::lock_guard readLock(g_gamepadReadMx);
                    (void)slot.observe({true,false,false,false,path,ymcc::input::identityRefresh::Kind::Physical,
                        identity,identity,req->power,req->power});
                    g_xinputSlotIdentityResolvedEpoch[0]=identity;
                    const auto at=++g_gpdPreHostFixtureTick;
                    nativeDesktopMouseObserveXinput({{at,at,at,req->power,topology,true},1,identity,0,true},1);
                };
                sample(L"another-controller");
                need("MSI foreign XInput sample cannot claim the hidden route",!nativeDesktopMouseClaimOutput());
                sample(route);
                need("MSI provider claim follows current route and filter proof",nativeDesktopMouseClaimOutput());
                const auto reads=inventories;
                for(unsigned i=0;i<1000;++i)msiNativeForegroundMaintenance();
                need("MSI idle does not enumerate or cycle",reads==inventories && cycles==(test==Claw::Stable?1u:2u));
                std::lock_guard readLock(g_gamepadReadMx);
                slot.disconnect();g_xinputSlotIdentityResolvedEpoch[0]=0;g_nativeDesktopMouseCandidate.store({});
            }else need("MSI withdrawal, third IG or missing filter cannot claim",!nativeDesktopMouseClaimOutput());
        }
        if(g_nativeDesktopMouseRequest.load()){nativeDesktopMouseReturn();runOne();}
        need("MSI owned paths return; inherited filter preserved",
            !lease.active && hidden==std::vector<std::wstring>{inherited} && returns==(cycles?1u:0u) &&
            !(g_nativeDesktopMouseVisibilityEpoch.load()&1) && !g_nativeDesktopMouseRefreshed.load());
        if(test==Claw::Stable){
            bool visible=true;
            g_controllerFrontendIsolationEnabled=true;g_msiNativeForegroundObserverActive=true;
            io.ui=[&]{return visible;};
            io.candidates=[&]{std::vector<HidHidePhysicalIdentity> rows;io.sourceDiscovery(rows);return rows;};
            cycles=returns=0;
            msiNativeForegroundUiEvent(true);runOne();
            msiNativeForegroundMaintenance();runOne();
            need("MSI overlay still has its own physical lease",lease.active && !lease.desktopMouse && cycles==1);
            leaf=second;
            msiNativeForegroundObserveSource(io.candidates().front(),77);runOne();
            need("MSI overlay replacement avoids the denied hidden leaf helper",
                 lease.active && cycles==2 && hidden.size()==5 && hidHideContainsPath(hidden,second));
            msiNativeForegroundMaintenance();runOne();
            visible=false;msiNativeForegroundUiEvent(true);runOne();
            need("MSI overlay gives both game collections back",!lease.active && returns==1 && hidden==std::vector<std::wstring>{inherited});
            // C8 edge 30: IG_00 -> IG_01, then IG_02 after the next port transition.
            // Simulate a still-visible overlay; the capture itself included an intervening return.
            const std::string third="HID\\VID_0DB0&PID_1901&IG_02\\THIRD";
            const auto normalXusb=io.xusbInventory;
            const auto normalInventory=io.inventory;
            for(const auto board:{"MS-1T52","MS-1T8K","MS-1T41","MS-1T42","MS-1T91"}){
                g_machineIdentity.product=board;
                for(const auto scenario:{"rotate","reverse","route","ambiguous","lost-root"}){
                    const std::string_view variant=scenario;
                    const bool reverse=variant=="reverse";
                    leaf=reverse?third:second;visible=true;cycles=returns=0;
                    msiNativeForegroundUiEvent(true);runOne();
                    msiNativeForegroundMaintenance();runOne();
                    need("Claw overlay starts with one composite port",lease.active && cycles==1);
                    leaf=first;
                    msiNativeForegroundObserveSource(io.candidates().front(),101);runOne();
                    msiNativeForegroundMaintenance();runOne();
                    need("Claw overlay retains both collections after replacement",lease.active && cycles==2 && hidden.size()==5);
                    const auto priorWrites=writes;
                    leaf=reverse?second:third;
                    if(variant=="route")io.xusbInventory=[&](const auto& pad){
                        auto result=normalXusb(pad);result.interfaces.front().interfacePath=L"external";return result;};
                    if(variant=="ambiguous")io.inventory=[&](const auto& pad){
                        auto result=normalInventory(pad);auto extra=result.front();extra.instanceId=second;
                        result.push_back(extra);return result;};
                    if(variant=="lost-root")std::erase(hidden,U2W(base));
                    msiNativeForegroundObserveSource(io.candidates().front(),102);runOne();
                    if(variant=="rotate" || reverse){
                        need("Claw third IG stays covered without a third port cycle",lease.active && cycles==2 &&
                            !returns && writes==priorWrites+1 && hidden.size()==6 && hidHideContainsPath(hidden,leaf));
                        msiNativeForegroundObserveSource(io.candidates().front(),103);
                        need("Claw duplicate IG cannot reopen refresh",cycles==2 && writes==priorWrites+1 &&
                            g_inputHostLifecycleWorkQueue.empty());
                    }else need("Claw changed evidence cannot acquire a third IG",!hidHideContainsPath(hidden,leaf) && cycles==2);
                    io.xusbInventory=normalXusb;io.inventory=normalInventory;
                    visible=false;msiNativeForegroundUiEvent(true);runOne();
                    need("Claw returns only owned paths after rotation",!lease.active && returns==1 &&
                        hidden==std::vector<std::wstring>{inherited});
                }
            }
            g_msiNativeForegroundObserverActive=false;
        }
        g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};g_desktopMouseFocusIdentity.store({});
    }
    g_machineIdentity.family=YmccFamily::Gpd;g_machineIdentity.manufacturer="GPD";
    g_machineIdentity.product="G1618-05";g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
    enum class End { ProviderReturn, LifecycleYield, Exit, Uncovered, Suspend, OverlayBeforeProof, OverlayDuringProof,
                     ReturnRetry, ReturnMissing, ReturnWhileSuspendPending, ReturnAtExit, SourceArrives, SourceWithdrawn,
                     SourceArrivesBeforeLocation, SourceArrivesStillMissingLocation, SourceArrivesAfterExpiry,
                     InputReady, InputReadyTooLate, ColdHidSettles, ColdXusbEmpty, ColdXusbSettles, ColdXusbStillIncomplete,
                     ColdXusbRefused, ColdXusbAmbiguous, ColdXusbChild, ColdRetryExpired,
                     LateLocationMoves, LateLocationMissing, ColdLocationSettles, ColdLocationStillMissing, ColdLocationChanges };
    for(const auto end:{End::ProviderReturn,End::LifecycleYield,End::Exit,End::Uncovered,
                       End::OverlayBeforeProof,End::OverlayDuringProof,End::ReturnRetry,End::ReturnMissing,
                       End::ReturnWhileSuspendPending,End::ReturnAtExit,End::SourceArrivesBeforeLocation,
                       End::SourceArrivesStillMissingLocation,End::SourceArrivesAfterExpiry,End::SourceArrives,End::SourceWithdrawn,
                       End::InputReady,End::InputReadyTooLate,End::ColdHidSettles,End::ColdXusbEmpty,
                       End::ColdXusbSettles,End::ColdXusbStillIncomplete,End::ColdXusbRefused,End::ColdXusbAmbiguous,
                       End::ColdXusbChild,End::ColdRetryExpired,End::LateLocationMoves,End::LateLocationMissing,End::ColdLocationSettles,
                       End::ColdLocationStillMissing,End::ColdLocationChanges,End::Suspend}){
        const bool recover=end!=End::Uncovered;
        const bool overlayCase=end==End::OverlayBeforeProof || end==End::OverlayDuringProof;
        const bool retryReturn=end==End::ReturnRetry || end==End::ReturnMissing ||
            end==End::ReturnWhileSuspendPending || end==End::ReturnAtExit;
        const bool earlyLocation=end==End::SourceArrivesBeforeLocation || end==End::SourceArrivesStillMissingLocation;
        const bool sourceRetry=end==End::SourceArrives || end==End::SourceWithdrawn || earlyLocation || end==End::SourceArrivesAfterExpiry;
        const bool coldInventory=end>=End::ColdHidSettles && end!=End::LateLocationMoves && end!=End::LateLocationMissing;
        const bool coldLocation=end>=End::ColdLocationSettles;
        g_gpdPreHostFixtureTick+=1000000;
        std::vector<std::wstring> hidden{inherited};
        std::vector<std::string> forward,returned,filterReads;
        bool replacement=false,complete=true,uncovered=false,openInSnapshot=false,overlay=false,emptyInventory=false;
        unsigned inventories=0,visibilityWrites=0,sourceScans=0,xusbReads=0,locationReads=0;
        bool coldInventoryReady=!coldInventory;
        bool sourcePresent=!sourceRetry;
        bool arrivalLocationReady=!earlyLocation, movedAfterLateReservation=false;
        auto& io=g_msiNativeForegroundTestIo;
        g_msiForegroundTestIo.locations=[&](const std::string& candidate){
            if(candidate!=root)return std::vector<std::wstring>{};
            ++locationReads;
            if(!arrivalLocationReady || (coldLocation&&!coldInventoryReady))return std::vector<std::wstring>{};
            return std::vector<std::wstring>{movedAfterLateReservation || (end==End::ColdLocationChanges&&locationReads>=3)?
                L"PCIROOT(0)#USBROOT(0)#USB(2)":L"PCIROOT(0)#USBROOT(0)#USB(1)"};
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
        io.inventoryComplete=[&]{return complete && (coldInventoryReady || end!=End::ColdHidSettles);};
        io.xusbInventory=[&](const HidHidePhysicalIdentity&){
            ++xusbReads;
            ymcc::msi::NativeForegroundXusbInterface endpoint;endpoint.activeInterface=endpoint.ancestorMatched=true;
            endpoint.instanceId=endpoint.ancestorRoot=root;
            MsiNativeForegroundXusbInventory result;result.complete=true;
            if(coldInventoryReady){result.interfaces={endpoint};return result;}
            if(end==End::ColdXusbEmpty)return result;
            if(end==End::ColdXusbAmbiguous || end==End::ColdXusbChild){
                if(end==End::ColdXusbAmbiguous)result.interfaces.push_back(endpoint);
                endpoint.instanceId="USB\\VID_045E&PID_028E&MI_00\\FIXTURE";
                result.interfaces.push_back(endpoint);return result;
            }
            result.complete=false;
            result.reason=end==End::ColdXusbRefused?"xusb-same-root-instance-not-admitted":"xusb-detail-unverified";
            return result;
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
            return lease.cycleForRestore||sourceRetry||coldInventory?0:1;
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
        if(coldInventory){
            nativeDesktopMouseSetRequest(request);runOne();
            const bool refused=end==End::ColdXusbRefused || end==End::ColdXusbAmbiguous || end==End::ColdXusbChild;
            const auto due=g_desktopRefreshProofDue.load();
            const auto edge=g_msiNativeForegroundEdge.load();
            need("the cold inventory failure keeps the request unclaimed and never hides on partial proof",
                lease.desktopMouse==request && !lease.active && request->input==0 && sourceScans==1 &&
                inventories==(coldLocation?0u:1u) && xusbReads==(coldLocation||end==End::ColdHidSettles?0u:1u) &&
                locationReads==1 && !visibilityWrites && forward.empty());
            need(refused?"a rejected or non-unique XUSB identity does not schedule a cold scan":
                coldLocation?"a cold request with a missing root location schedules one lazy recheck":
                "a transient cold inventory observation arms the existing one-shot source retry",
                refused?due==0:due==g_gpdPreHostFixtureTick+450);
            if(!refused){
                g_gpdPreHostFixtureTick=due-1;
                // A readable pad is not evidence that its HID/XUSB inventory has settled.
                // Leave the inventory incomplete while those same-route observations arrive.
                for(uint64_t generation=1;generation<=4;++generation)
                    msiNativeForegroundObserveSource(source,generation,generation==1);
                if(!g_inputHostLifecycleWorkQueue.empty())runOne();
                need("same-route input before inventory settle must leave the one-shot retry intact",
                    sourceScans==1 && locationReads==1 && inventories==(coldLocation?0u:1u) && g_desktopRefreshProofDue==due &&
                    !request->sourceRetrySpent && !visibilityWrites && forward.empty());
                msiNativeForegroundMaintenance();
                need("idle maintenance schedules nothing early",g_inputHostLifecycleWorkQueue.empty());
                msiNativeForegroundQueue();runOne();
                need("incidental work does not repeat the cold device inventory",
                    sourceScans==1 && locationReads==1 && inventories==(coldLocation?0u:1u) && !visibilityWrites);
                if(end==End::ColdRetryExpired)g_gpdPreHostFixtureTick=request->started+12000;
                else g_gpdPreHostFixtureTick=due;
                coldInventoryReady=end!=End::ColdXusbStillIncomplete && end!=End::ColdLocationStillMissing;
                msiNativeForegroundMaintenance();runOne();
                need("the settle work keeps the original ownership edge and does not renew its timer",
                    edge==g_msiNativeForegroundEdge && !g_desktopRefreshProofDue);
                if(end==End::ColdLocationStillMissing || end==End::ColdLocationChanges){
                    const bool changed=end==End::ColdLocationChanges;
                    need("missing or contradictory root location never authorizes hiding or refreshing",
                        sourceScans==2 && locationReads==(changed?3u:2u) && inventories==(changed?1u:0u) &&
                        !lease.active && !visibilityWrites && forward.empty() && !nativeDesktopMouseClaimOutput());
                }else if(end==End::ColdRetryExpired || end==End::ColdXusbStillIncomplete){
                    const auto expectedScans=end==End::ColdRetryExpired?1u:2u;
                    need("an expired request or persistent inventory gap never hides anything",
                        sourceScans==expectedScans && inventories==expectedScans && !lease.active && !visibilityWrites && forward.empty());
                }else{
                    need("one same-request recheck completes normal isolation when inventory settles",
                        sourceScans==2 && lease.active && forward==std::vector<std::string>{original,root} &&
                        filterReads==forward && g_nativeDesktopMouseRefreshed.load()==request);
                    need("cold inventory recovery still requires a fresh provider sample",!nativeDesktopMouseClaimOutput());
                    request->input=NativeDesktopMouseRequest::kFresh;
                    need("fresh input can claim the recovered lease",nativeDesktopMouseClaimOutput());
                }
            }
            g_gpdPreHostFixtureTick+=1000;
            msiNativeForegroundMaintenance();msiNativeForegroundMaintenance();
            need("idle maintenance never adds a second cold retry",g_inputHostLifecycleWorkQueue.empty() && !g_desktopRefreshProofDue);
            // Make the normal return inventory available before cleanup.
            coldInventoryReady=true;
            nativeDesktopMouseReturn();runOne();
            need("cold retry cleanup preserves inherited filtering",!lease.active && hidden==std::vector<std::wstring>{inherited});
            desktopMouseFixtureWindow=nullptr;
            g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};
            continue;
        }
        if(sourceRetry){
            nativeDesktopMouseSetRequest(request);runOne();
            const auto missingDue=g_desktopRefreshProofDue.load();
            need("an empty source scan arms a fallback without writing HidHide",
                missingDue>g_gpdPreHostFixtureTick && lease.desktopMouse==request && !lease.active &&
                sourceScans==1 && !visibilityWrites && forward.empty());
            if(end!=End::SourceWithdrawn){
                const bool expired=end==End::SourceArrivesAfterExpiry;
                const bool stillMissing=end==End::SourceArrivesStillMissingLocation;
                const auto missingEdge=g_msiNativeForegroundEdge.load();
                g_gpdPreHostFixtureTick=missingDue-350;
                sourcePresent=true;
                for(uint64_t generation=1;generation<=8;++generation)msiNativeForegroundObserveSource(source,generation);
                if(!g_inputHostLifecycleWorkQueue.empty())runOne();
                const auto scansBeforeSettle=sourceScans;
                const auto locationsBeforeSettle=locationReads;
                const bool timerRetained=g_desktopRefreshProofDue==missingDue && !request->sourceRetrySpent;
                const bool remainedParked=!lease.active && !visibilityWrites && forward.empty();
                g_gpdPreHostFixtureTick=expired?request->started+12000:missingDue;
                arrivalLocationReady=!stillMissing;
                msiNativeForegroundMaintenance();
                if(!g_inputHostLifecycleWorkQueue.empty())runOne();
                if(!expired && !stillMissing){
                    // Initial location, post-inventory equality, and one equality check per refresh target.
                    need(earlyLocation?"source arriving before root location can finish at the original one-shot deadline":
                        "an already complete source is admitted at the original one-shot deadline",
                        lease.active && sourceScans==2 && locationReads==4 && forward==std::vector<std::string>{original,root} &&
                        filterReads==forward && g_nativeDesktopMouseRefreshed.load()==request);
                    need("source recovery still requires a fresh provider sample",!nativeDesktopMouseClaimOutput());
                    request->input=NativeDesktopMouseRequest::kFresh;
                    need("the first fresh sample claims the recovered source",nativeDesktopMouseClaimOutput());
                }else{
                    need("a still-missing location or deadline expiry cannot hide devices or produce pointer output",
                        !lease.active && sourceScans==(expired?1u:2u) && locationReads==(expired?0u:1u) &&
                        !visibilityWrites && forward.empty() && returned.empty() && !nativeDesktopMouseClaimOutput());
                }
                need("repeated source notices do not add scans, move the edge or replace the existing timer",
                    scansBeforeSettle==1 && locationsBeforeSettle==0 && timerRetained && remainedParked &&
                    g_msiNativeForegroundEdge==missingEdge && !g_desktopRefreshProofDue);
                g_gpdPreHostFixtureTick+=1000;
                msiNativeForegroundMaintenance();msiNativeForegroundMaintenance();
                need("source arrival never creates a second timed scan",g_inputHostLifecycleWorkQueue.empty() && !g_desktopRefreshProofDue);
                arrivalLocationReady=true;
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
        if(end==End::InputReady || end==End::InputReadyTooLate){
            ymcc::sleeppower::SharedPowerV1 power;
            need("shared power is already Ready before the mouse request",captureSharedPowerLifecycle(power));
            nativeDesktopMouseSetRequest(request);
            const auto edge=g_msiNativeForegroundEdge.load();
            // Raw Input recovery can leave input admission closed even after public Ready.
            g_inputReady=false;
            runOne();
            for(unsigned i=0;i<8;++i)msiNativeForegroundMaintenance();
            need("cold mouse waits for input readiness without another queue item or device I/O",
                !lease.active && !request->input && !sourceScans && !inventories && !visibilityWrites &&
                g_inputHostLifecycleWorkQueue.empty() && g_msiNativeForegroundWorkPowerDeferred);
            if(end==End::InputReadyTooLate)g_gpdPreHostFixtureTick+=12000;
            g_inputReady=true;
            msiNativeForegroundMaintenance();msiNativeForegroundMaintenance();
            need("existing maintenance reoffers the exact edge once, without new source, focus or power events",
                g_msiNativeForegroundEdge==edge && sharedPowerLifecycleCurrent(power) &&
                g_inputHostLifecycleWorkQueue.size()==1 && !g_msiNativeForegroundWorkPowerDeferred && !sourceScans);
            runOne(true);
            if(end==End::InputReadyTooLate){
                need("reoffering shared Ready cannot extend a request's deadline or touch the device",
                    !lease.active && g_nativeDesktopMouseRequest.load()==request && !nativeDesktopMouseClaimOutput() &&
                    !sourceScans && !inventories && !visibilityWrites && forward.empty() && returned.empty());
                nativeDesktopMouseReturn();runOne();
                desktopMouseFixtureWindow=nullptr;
                g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};
                continue;
            }
        }else {nativeDesktopMouseSetRequest(request);runOne();}
        need("one lease hides initial HID and XUSB and waits for its original XUSB helper",
            lease.desktopMouse==request && lease.active && g_msiNativeForegroundCyclePending &&
            forward==std::vector<std::string>{original,root} && returned.empty() && hidden.size()==3);
        desktopMouseFixtureWindow=nullptr;

        if(end==End::LateLocationMoves || end==End::LateLocationMissing){
            bool reservedLate=false,lateHideAttempt=false;
            io.durableHide=[&](const auto&,const auto& paths,const auto&){
                if(paths==std::vector<std::string>{late}){
                    reservedLate=true;
                    movedAfterLateReservation=end==End::LateLocationMoves;
                    arrivalLocationReady=end!=End::LateLocationMissing;
                }
                return true;
            };
            const auto visible=io.visibility;
            io.visibility=[&](const std::wstring& path,bool hide){
                if(hide && path==U2W(late))lateHideAttempt=true;
                return visible(path,hide);
            };
            replacement=true;nativeDesktopMouseNoteTopologyChange();
            msiNativeForegroundMaintenance();runOne();
            need("late HID reservation cannot hide on a moved or missing root location",
                reservedLate && !lateHideAttempt && forward==std::vector<std::string>{original,root} &&
                !g_nativeDesktopMouseRefreshed.load() && !nativeDesktopMouseClaimOutput());
            // Restore only the paths the original lease owned. No late path was issued.
            if(lease.active){
                movedAfterLateReservation=false;arrivalLocationReady=true;
                nativeDesktopMouseReturn();runOne();
            }else if(g_nativeDesktopMouseRequest.load()){
                nativeDesktopMouseReturn();runOne();
            }
            need("late location rejection preserves inherited filtering and returns the original lease",
                !lease.active && hidden==std::vector<std::wstring>{inherited} &&
                !(g_nativeDesktopMouseVisibilityEpoch.load()&1));
            g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};
            continue;
        }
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
                    if(end==End::ReturnWhileSuspendPending)runOne(true,2);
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
    // Deliver the same canonical disconnect on either side of timeout publication.
    for(const bool disconnectFirst:{true,false}){
        const auto request=std::make_shared<NativeDesktopMouseRequest>();
        using Request=NativeDesktopMouseRequest;
        g_mousePolicyMode=2;
        request->mode=2;request->route=L"fixture-xusb-route";
        request->power=currentPowerGeneration();request->suspend=g_sharedPowerSuspendSerial.load();
        request->boundary=g_desktopMouseSafety.load();request->started=g_gpdPreHostFixtureTick;
        g_nativeDesktopMouseRequest.store(request);
        const auto sample=[&]{
            const auto at=GetTickCount64();
            nativeDesktopMouseObserveXinput({{at,at,at,request->power,g_xinputTopologyEpoch.load(),true},
                0,g_xinputSlotIdentityEpoch.load(),1},0);
        };
        const auto publish=[&](const std::wstring& route){
            g_nativeDesktopMouseCandidate.store(std::make_shared<const NativeDesktopMouseCandidate>(
                route,request->power,1,1,g_xinputSlotIdentityEpoch.load(),g_xinputTopologyEpoch.load(),true,0,GetTickCount64()));
        };
        g_xinputSlotUnknownMask=0;g_xinputVirtualEndpointMask=0;
        g_gpdPreHostFixtureTick+=Request::kStartupTimeoutMs;
        publish(request->route);
        if(disconnectFirst)sample();
        nativeDesktopMouseFail();
        if(!disconnectFirst)sample();
        publish(request->route);
        need("cold reconnect cannot restart before the lease owner acknowledges return",
            request->input==-1 && !nativeDesktopMouseStartCandidate(request,request->power));
        {
            std::lock_guard lock(g_msiNativeForegroundMx);
            lease.owned.push_back(L"fixture-return-debt");
            nativeDesktopMouseAcknowledgeColdReturnLocked();
            need("outstanding visibility prevents cold return acknowledgement",
                !(request->reconnect.load()&Request::kLeaseReturned));
            lease.owned.clear();
        }
        runOne();
        need(disconnectFirst?"cold disconnect before timeout publication permits a new same-route request":
            "cold disconnect after timeout publication permits a new same-route request",
            (request->reconnect.load()&Request::kLeaseReturned) && nativeDesktopMouseStartCandidate(request,request->power) &&
            request->input==-1 && !nativeDesktopMouseClaimOutput() && !lease.active);
        publish(L"other-xusb-route");
        need("cold reconnect never selects a different physical route",
            !nativeDesktopMouseStartCandidate(request,request->power));
        g_nativeDesktopMouseCandidate.store({});g_nativeDesktopMouseRequest.store({});
    }
    {
        using Request=NativeDesktopMouseRequest;
        auto request=std::make_shared<Request>();
        g_mousePolicyMode=2;
        request->mode=2;request->route=L"fixture-xusb-route";
        request->power=currentPowerGeneration();request->suspend=g_sharedPowerSuspendSerial.load();
        request->boundary=g_desktopMouseSafety.load();request->started=g_gpdPreHostFixtureTick;
        g_nativeDesktopMouseRequest.store(request);
        g_gpdPreHostFixtureTick+=Request::kStartupTimeoutMs;
        const auto now=g_gpdPreHostFixtureTick;
        const auto focus=g_desktopMouseFocusEpoch.fetch_add(8)+8;
        auto identity=std::make_shared<DesktopMouseFocusIdentity>();
        identity->epoch=focus;identity->boundary=g_desktopMouseBoundary.load();
        identity->desktopOnly=true;identity->context.identityKnown=true;
        auto& fse=identity->fse;
        const auto observe=[&](auto epoch,bool known,bool active){
            return fse.observe(epoch,request->power,request->suspend,request->boundary,now,known,active);
        };
        need("initial inactive status is not an Xbox FSE exit",!observe(focus-4,true,false)&&!fse.retry(now,15000,0));
        need("active and unknown observations do not authorize recovery",
            !observe(focus-3,true,true)&&!observe(focus-2,false,false)&&!fse.retry(now,15000,0));
        need("confirmed exit survives a second inactive foreground hop without duplication",
            observe(focus-1,true,false)&&!observe(focus,true,false)&&!observe(focus,true,false)&&fse.retry(now,15000,0)==focus-1);
        need("same exit cannot be used twice or after its deadline",
            !fse.retry(now,15000,focus-1)&&!fse.retry(now+15000,15000,0));
        auto changed=fse;
        need("a new suspend scope cannot inherit an Xbox FSE exit",
            !changed.observe(focus+1,request->power,request->suspend+1,request->boundary,now,true,false)&&
            !changed.retry(now,15000,0));
        g_desktopMouseFocusIdentity.store(identity);
        const auto publish=[&](const std::wstring& route){
            g_nativeDesktopMouseCandidate.store(std::make_shared<const NativeDesktopMouseCandidate>(
                route,request->power,1,1,g_xinputSlotIdentityEpoch.load(),g_xinputTopologyEpoch.load(),true,0,GetTickCount64()));
        };
        publish(request->route);
        nativeDesktopMouseFail();
        need("confirmed FSE exit does not bypass return acknowledgement",!nativeDesktopMouseStartCandidate(request,request->power));
        runOne();
        std::uint64_t retry=0;
        need("confirmed FSE exit reoffers the same clean cold timeout with no disconnect",
            request->reconnect.load()==(Request::kLeaseReturned|Request::kColdTimeout) &&
            nativeDesktopMouseStartCandidate(request,request->power,&retry)&&retry==focus-1&&!nativeDesktopMouseClaimOutput());
        publish(L"another-xusb-route");
        need("FSE recovery cannot switch physical controllers",!nativeDesktopMouseStartCandidate(request,request->power));
        publish(request->route);
        g_desktopMouseFseRetrySpent.store(retry);
        need("FSE recovery cannot repeat after dispatch",!nativeDesktopMouseStartCandidate(request,request->power));
        g_desktopMouseFseRetrySpent.store(0);
        g_nativeDesktopMouseCandidate.store({});g_nativeDesktopMouseRequest.store({});
    }
    g_mousePolicyMode=1;
    g_desktopMouseFocusIdentity.store({});
    return checks;
}

int wmain(int argc,wchar_t** argv) {
    if(argc==2 && std::wstring(argv[1])==L"--gpd-terminal-inert-leaf")return 6;
    if(argc==2 && std::wstring(argv[1])==L"--gpd-return-inert-leaf-exit2")return 2;
    if(argc==2 && (std::wstring_view(argv[1])==L"--gpd-return-inert-leaf-veto" ||
        std::wstring_view(argv[1])==L"--gpd-entry-inert-leaf-veto")){
        // Field-shaped stdout only: no hardware or sleeping for the reported interval.
        constexpr char receipt[]=R"(YMCC_MSI_GAME_AUTHORITY_DIAGNOSTIC {"Schema":1,"Kind":"ymcc.gameRefresh.failure","Stage":"disable","Result":6,"Xusb":false,"PrepareLocateResult":0,"CurrentLocateResult":0,"SameNode":true,"DisableCallEntered":true,"DisableResult":23,"EnableCallEntered":false,"EnableResult":null,"CompensationChecked":false,"CompensationAttempted":false,"ExceptionType":"System.InvalidOperationException","ExceptionHResult":-2146233079,"TimingClock":"monotonic","DisableCallElapsedMs":5322,"DisableFailureObservationElapsedMs":0,"DisableFailureStatus":{"State":"observed","LocateResult":0,"SameNode":true,"StatusResult":0,"Status":25174026,"Problem":0,"PostLocateResult":0,"PostSameNode":true,"LocateElapsedMs":0,"StatusElapsedMs":0,"PostLocateElapsedMs":0}})";
        // Distinct receipts reveal accidental reuse across directions.
        std::string wire(receipt);
        if(std::wstring_view(argv[1])==L"--gpd-entry-inert-leaf-veto")wire.replace(wire.find("5322"),4,"5330");
        const HANDLE output=GetStdHandle(STD_OUTPUT_HANDLE);DWORD written=0;
        const DWORD count=static_cast<DWORD>(wire.size());
        if(!WriteFile(output,wire.data(),count,&written,nullptr) || written!=count)return 9;
        return 6;
    }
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
    // Win5 18:37:59.364 ACK, .788/.796 settings writer. Only UI demand and
    // the received Steam deadline are injected; use the production proof,
    // virtual idle, native admission and expiry checks without running Steam.
    {
        using Mutation=InputHostVirtualIntentMutation;
        const json off={{"persona","disabled"},{"buttonMappingEnabled",false},{"gyroEnabled",false}};
        const auto savedMachine=g_machineIdentity;
        const auto savedPower=g_powerGeneration.exchange(3);
        const auto savedPhase=g_powerLifecycle.exchange(PowerLifecycle::Ready);
        const auto savedGate=g_hardwareWriteGate.exchange(true);
        const auto savedIsolation=g_controllerFrontendIsolationEnabled.exchange(true);
        const auto savedUi=g_msiNativeForegroundTestIo.ui;
        g_msiNativeForegroundTestIo.ui=[](){return true;};
        const auto savedObservation=g_gameValveObservation.load();
        const auto raw=g_inputHostVirtualIntentRevision.load(),light=Mutation::lightRevision.load();
        const auto previousClock=g_gpdPreHostFixtureTick;
        constexpr ULONGLONG now=53859;
        auto observation=std::make_shared<NativeGameValveSnapshot>();
        observation->discoveryState=NativeGameDiscoveryState::Complete;
        observation->qualificationObservedAt=now;
        observation->qualificationPower=currentPowerGeneration();
        observation->qualificationRulesEpoch=g_gameRulesEpoch.load();
        observation->qualificationInventory=ymcc::gameInventory::invalidation.load();
        g_gameValveObservation.store(observation);
        using Profile=ymcc::nativeForeground::Profile;
        const struct {YmccFamily family;const char* vendor;const char* board;Profile expected;} machines[]={
            {YmccFamily::Gpd,"GPD","G1618-05",Profile::Gpd},
            {YmccFamily::AsusRogAllyX,"ASUSTEK COMPUTER INC.","RC73XA",Profile::Rog},
            {YmccFamily::AsusRogAllyXClassic,"ASUSTEK COMPUTER INC.","RC72LA",Profile::Rog},
            {YmccFamily::MsiClaw,"MICRO-STAR INTERNATIONAL CO., LTD.","MS-1T91",Profile::Msi},
            {YmccFamily::OneXPlayer,"ONE-NETBOOK TECHNOLOGY CO., LTD.","ONEXPLAYER",Profile::Unsupported},
            {YmccFamily::ValveSteamDeck,"Valve","Jupiter",Profile::Unsupported}
        };
        for(const auto& machine:machines){
            g_gpdPreHostFixtureTick=now;
            g_machineIdentity.family=machine.family;g_machineIdentity.resolved=true;
            g_machineIdentity.manufacturer=machine.vendor;g_machineIdentity.product=machine.board;
            check("light OFF refresh: existing machine authority unchanged",nativeForegroundProfile()==machine.expected);
            g_inputHostVirtualIntentRevision=22;
            const auto serial=focusLightIsolationBegin();
            const auto proof=g_focusLightIsolationTicket.load();
            check("light OFF refresh: complete game-free observation admits original proof",serial && proof);
            if(!proof)continue;
            auto lease=std::make_shared<SteamLightGamepadLeaseState>();
            lease->proof=proof;lease->nativeOnly=true;lease->initialDeadline=now+3000;
            g_gpdPreHostFixtureTick=now+170;
            lease->acknowledgedDeadline=now+2984; // clipped at the original wire deadline
            g_steamLightGamepadLeaseState.store(lease);
            const auto retained=[&](){
                return focusLightIsolationCurrent() && g_focusLightIsolationTicket.load()==proof &&
                    !msiNativeForegroundUiEligible() && g_steamLightGamepadLeaseState.load()==lease &&
                    lease->acknowledgedDeadline==now+2984 && !steamLightGamepadFallbackRequired();
            };
            g_gpdPreHostFixtureTick=now+594;
            {
                const Mutation same(!focusLightDisabledRepublish(off,false,false));
                check("light OFF refresh: raw writer still fences Host, not the Steam proof",
                    g_inputHostVirtualIntentWriters==1 && g_inputHostVirtualIntentRevision==23 &&
                    !Mutation::lightWriters && retained());
            }
            g_gpdPreHostFixtureTick=now+602;
            check("light OFF refresh: 22->24 keeps the exact ticket, ACK and physical veto",
                !g_inputHostVirtualIntentWriters && g_inputHostVirtualIntentRevision==24 && retained());
            {
                const Mutation same(!focusLightDisabledRepublish(off,false,false));
                const Mutation transition(!focusLightDisabledRepublish(off,true,false));
                check("light OFF refresh: overlapping transition is not hidden",
                    g_inputHostVirtualIntentWriters==2 && Mutation::lightWriters==1 && !focusLightVirtualIdle());
            }
            check("light OFF refresh: completed transition cannot revive the old proof",
                !focusLightIsolationCurrent() && msiNativeForegroundUiEligible());
            g_steamLightGamepadLeaseState.store({});
            const auto renewed=focusLightIsolationBegin();
            auto game=std::make_shared<NativeGameValveSnapshot>(*observation);
            game->game.pid=77;g_gameValveObservation.store(game);
            check("light OFF refresh: real game observation immediately revokes even while OFF",
                renewed && !focusLightIsolationCurrent() && msiNativeForegroundUiEligible());
            g_gameValveObservation.store(observation);
        }
        g_gpdPreHostFixtureTick=previousClock;
        for(auto persona:{"steamdeck","dualsense-edge","elite","unknown"}){
            auto other=off;other["persona"]=persona;
            check("light OFF refresh: non-disabled persona revokes",!focusLightDisabledRepublish(other,false,false));
        }
        for(auto flag:{"buttonMappingEnabled","gyroEnabled"}){
            auto other=off;other[flag]=true;
            check("light OFF refresh: requested output revokes",!focusLightDisabledRepublish(other,false,false));
            other[flag]=0;
            check("light OFF refresh: malformed output revokes",!focusLightDisabledRepublish(other,false,false));
            other.erase(flag);
            check("light OFF refresh: incomplete output revokes",!focusLightDisabledRepublish(other,false,false));
        }
        check("light OFF refresh: demand revokes",!focusLightDisabledRepublish(off,false,true));
        const auto prior=Mutation::lightRevision.load();
        {const Mutation lifecycle;}
        check("light OFF refresh: lifecycle reset revokes",Mutation::lightRevision==prior+2);
        g_inputHostVirtualIntentRevision=raw;Mutation::lightRevision=light;
        g_focusLightIsolationTicket.store({});g_gameValveObservation.store(savedObservation);
        g_msiNativeForegroundTestIo.ui=savedUi;g_controllerFrontendIsolationEnabled=savedIsolation;
        g_machineIdentity=savedMachine;g_powerGeneration=savedPower;g_powerLifecycle=savedPhase;g_hardwareWriteGate=savedGate;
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
