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
// The monitor is an independent translation unit. Never let this offline
// controller fixture open a monitor session; fail even on a stray flush.
namespace ymcc::pm {
struct Reader::Impl {};
Reader::Reader() noexcept { std::terminate(); }
Reader::~Reader()=default;
void Reader::reset() noexcept { std::terminate(); }
void Reader::flushPending() noexcept { std::terminate(); }
Result Reader::sample(Target,Target,const std::string&,U,bool,double,bool,bool) noexcept { std::terminate(); }
}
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
    enum class Ally { Stable, Inherited, InheritedChanged, InheritedClassicX, Classic, ClassicX, Alias, LatePort, LateConnector, LateScan, Xbox, Foreign, Conflict, AliasOnly, Virtual, SecondRoot, WrongGame, ExternalClassic, Incomplete, NoFilter, PendingReturn, Rebind };
    for(auto test:{Ally::Stable,Ally::Inherited,Ally::InheritedChanged,Ally::InheritedClassicX,Ally::Classic,Ally::ClassicX,Ally::Alias,Ally::LatePort,Ally::LateConnector,Ally::LateScan,Ally::Xbox,Ally::Foreign,Ally::Conflict,Ally::AliasOnly,Ally::Virtual,Ally::SecondRoot,
                   Ally::WrongGame,Ally::ExternalClassic,Ally::Incomplete,Ally::NoFilter,Ally::PendingReturn,Ally::Rebind}){
        const bool lateClassic=test>=Ally::LatePort && test<=Ally::LateScan;
        const bool classic=lateClassic || test==Ally::Classic || test==Ally::ExternalClassic ||
            test==Ally::Alias || test==Ally::Conflict || test==Ally::AliasOnly;
        bool settled=false;
        g_machineIdentity.family=YmccFamily::AsusRogAllyX;
        g_machineIdentity.manufacturer="ASUSTeK COMPUTER INC.";g_machineIdentity.product="RC73XA";
        g_machineIdentity.deviceClass="HandheldCompanion.Devices.XboxROGAllyX";
        g_gpdPreHostFixtureTick+=1000000;
        if(classic){
            g_machineIdentity.family=YmccFamily::AsusRogAllyClassic;g_machineIdentity.product="RC71L";
            g_machineIdentity.deviceClass="HandheldCompanion.Devices.ROGAlly";
        }else if(test==Ally::ClassicX || test==Ally::InheritedClassicX){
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
        // RC73XA 224233 edge 14: an earlier process left the same game
        // interface hidden. No authority to clear it and no inverse change.
        const bool prehidden=test==Ally::Inherited || test==Ally::InheritedChanged || test==Ally::InheritedClassicX;
        std::vector<std::wstring> hidden{inherited};
        if(prehidden)hidden.push_back(U2W(game));
        unsigned cycles=0,returns=0,inventories=0,writes=0;
        bool changed=false;
        auto& io=g_msiNativeForegroundTestIo;
        g_msiForegroundTestIo.locations=[&](const auto& id){
            if(id==base && classic){
                const std::wstring alias=L"ACPI(_SB_)#ACPI(PCI0)#ACPI(XHC0)#ACPI(RHUB)#ACPI(PRT2)";
                if(test==Ally::AliasOnly || (!settled && test==Ally::LatePort))return std::vector<std::wstring>{alias};
                if(test==Ally::Conflict)return std::vector<std::wstring>{kAllyClassicPort,L"PCIROOT(0)#USBROOT(0)#USB(3)"};
                if(test==Ally::Alias || lateClassic)return std::vector<std::wstring>{alias,kAllyClassicPort};
            }
            return id==base?std::vector<std::wstring>{classic?L"PCIROOT(0)#PCI(0801)#PCI(0003)#USBROOT(0)#USB(2)":
                L"PCIROOT(0)#PCI(0803)#PCI(0000)#USBROOT(0)#USB(4)"}:std::vector<std::wstring>{};};
        io.classicConnector=[&](const auto&){return test==Ally::ExternalClassic?1:(!settled && test==Ally::LateConnector?-1:0);};
        io.coldReturn=[](const char*){return true;};
        io.sourceDiscovery=[&](auto& found){
            found.push_back(pad);
            if(test==Ally::SecondRoot){auto otherPad=pad;otherPad.baseContainerDeviceInstanceId+="X";found.push_back(otherPad);}
            return test!=Ally::Incomplete && (settled || test!=Ally::LateScan);};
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
        if(lateClassic || test==Ally::AliasOnly){
            need("RC71L waits without writing or claiming",!writes && !cycles && !nativeDesktopMouseClaimOutput());
            const auto due=g_desktopRefreshProofDue.load();
            need("RC71L one bounded retry",due==g_gpdPreHostFixtureTick+450);
            settled=true;g_gpdPreHostFixtureTick=due;msiNativeForegroundMaintenance();runOne();
            if(test==Ally::AliasOnly)need("ACPI alone never authorizes a port",!g_desktopRefreshProofDue.load());
        }
        if(classic && test<=Ally::Xbox)need("RC71L helper pins only original PCI path",
            lease.locations==std::vector<std::wstring>{kAllyClassicPort});
        if(test>=Ally::Foreign && test<=Ally::Incomplete){
            need("ROG foreign/virtual/ambiguous/unverified cannot hide or claim",
                !cycles && !writes && !lease.active && !nativeDesktopMouseClaimOutput());
        }else{
            if(prehidden)need("224233 inherited MI05 keeps entering isolation without a hide",
                cycles==1 && !writes && lease.owned.empty() && hidden.size()==2 && !nativeDesktopMouseClaimOutput());
            else need("ROG only gaming paths hidden while helper pending",cycles==1 && writes==(classic?2u:1u) && hidden.size()==writes+1 &&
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
        if(test==Ally::InheritedChanged)hidden.push_back(L"HID\\ANOTHER");
        const auto beforeReturn=hidden;
        if(g_nativeDesktopMouseRequest.load()){nativeDesktopMouseReturn();runOne();}
        if(prehidden)need("224233 no inverse cycle on unchanged MI05 only; no automatic unhide or lingering mouse",
            !lease.active && !writes && hidden==beforeReturn && cycles==1 && returns==unsigned(test==Ally::InheritedChanged) &&
            !(g_nativeDesktopMouseVisibilityEpoch.load()&1) && !g_nativeDesktopMouseRefreshed.load());
        else need("ROG release preserves foreign hidden entries",!lease.active && hidden==std::vector<std::wstring>{inherited} &&
            returns==(cycles?1u:0u) && !(g_nativeDesktopMouseVisibilityEpoch.load()&1) && !g_nativeDesktopMouseRefreshed.load());
        g_msiNativeForegroundTestIo={};g_msiForegroundTestIo={};g_desktopMouseFocusIdentity.store({});
    }
    // Replay the Claw composite path with no container XUSB shortcut. The
    // sampler supplies the child route; only lifecycle I/O is substituted.
    enum class Claw { Stable, EarlyDrop, LateDrop, LocationLost, GenericFailure, LateSource, ReadRecovery, ReadFailure, Rotate, SlowRotate, OtherRoute, WrongParent, OtherMi, Mixed, Unknown, SecondChange, MissingFilter, ReturnPending };
    for(auto test:{Claw::Stable,Claw::EarlyDrop,Claw::LateDrop,Claw::LocationLost,Claw::GenericFailure,Claw::LateSource,Claw::ReadRecovery,Claw::ReadFailure,Claw::Rotate,Claw::SlowRotate,Claw::OtherRoute,Claw::WrongParent,Claw::OtherMi,Claw::Mixed,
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
        const bool retryRead=test==Claw::ReadRecovery || test==Claw::ReadFailure;
        const bool drop=test==Claw::EarlyDrop || test==Claw::LateDrop;
        const bool rotating=test==Claw::LateSource || test==Claw::ReadRecovery || test==Claw::Rotate || test==Claw::SlowRotate;
        ULONGLONG inventoryReadyAt=0;
        std::vector<std::wstring> hidden{inherited};
        unsigned cycles=0,returns=0,inventories=0,writes=0;
        auto& io=g_msiNativeForegroundTestIo;
        g_msiForegroundTestIo.locations=[&](const std::string& id){
            return id==base?std::vector<std::wstring>{L"PCIROOT(0)#USBROOT(0)#USB(2)"}:std::vector<std::wstring>{};};
        io.coldReturn=[](const char*){return true;};
        io.sourceDiscovery=[&](std::vector<HidHidePhysicalIdentity>& found){
            if(test==Claw::LateSource && g_gpdPreHostFixtureTick<inventoryReadyAt)return true;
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
        if(test==Claw::LateSource)inventoryReadyAt=g_gpdPreHostFixtureTick+950;
        io.snapshotTimesOut=retryRead;
        unsigned snapshots=0;
        io.snapshot=[&](HidHideVisibilitySnapshot& state){
            if(retryRead && (++snapshots==1 || test==Claw::ReadFailure))return false;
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
        if(test==Claw::LateSource){
            const auto due=g_desktopRefreshProofDue.load();
            need("MSI empty discovery keeps a single delayed probe",due==g_gpdPreHostFixtureTick+1200 && !cycles && !writes);
            g_gpdPreHostFixtureTick+=728;msiNativeForegroundMaintenance();
            need("MSI waits past slot return for HID",!inventories && !writes && g_inputHostLifecycleWorkQueue.empty());
            g_gpdPreHostFixtureTick=due;msiNativeForegroundMaintenance();runOne();
        }
        if(retryRead){
            const auto due=g_desktopRefreshProofDue.load();
            need("MSI failed pre-hide read waits without writes",due==g_gpdPreHostFixtureTick+450 &&
                snapshots==1 && !cycles && !writes && !nativeDesktopMouseClaimOutput());
            g_gpdPreHostFixtureTick=due-1;msiNativeForegroundMaintenance();
            need("MSI no early query",snapshots==1 && g_inputHostLifecycleWorkQueue.empty());
            g_gpdPreHostFixtureTick=due;msiNativeForegroundMaintenance();runOne();
            need("MSI retry rediscovers route",inventories==2 && snapshots>=2);
        }
        if(test==Claw::LocationLost || test==Claw::GenericFailure){
            need("MSI root helper is still pending",lease.active && lease.syntheticCycle && !returns);
            // Substitute a terminal GetExitCodeProcess receipt at the device boundary.
            lease.syntheticCycle=false;g_msiNativeForegroundCyclePending=false;
            lease.helperExitQueryAttempted=lease.helperExitQuerySucceeded=true;
            lease.helperExitCode=test==Claw::LocationLost?5:6;
            lease.helperFailure="helper-terminal-nonzero-exit";
            msiNativeForegroundQueue();runOne();
            const auto expected=NativeDesktopMouseRequest::kLeaseReturned |
                (test==Claw::LocationLost?NativeDesktopMouseRequest::kRefreshVetoReturned:0u);
            need("MSI only location veto reoffers after successful return",
                !lease.active && returns==1 && req->reconnect.load()==expected && !nativeDesktopMouseClaimOutput());
        }else if(test==Claw::ReadFailure){
            g_gpdPreHostFixtureTick+=1000;
            for(unsigned i=0;i<1000;++i)msiNativeForegroundMaintenance();
            need("MSI repeated query failure stays parked",snapshots==2 && !cycles && !writes && !lease.active &&
                !g_desktopRefreshProofDue.load() && g_inputHostLifecycleWorkQueue.empty() && !nativeDesktopMouseClaimOutput());
        }else if(test>=Claw::OtherRoute && test<=Claw::Unknown){
            need("MSI ambiguous/foreign child or mixed DInput cannot hide or claim",
                !cycles && !writes && !lease.active && !nativeDesktopMouseClaimOutput());
        }else{
            need("MSI only hides the bound game set before the original helper retires",
                cycles==1 && hidden.size()==4 && hidHideContainsPath(hidden,mi) && hidHideContainsPath(hidden,first) &&
                hidHideContainsPath(hidden,base) && !nativeDesktopMouseClaimOutput());
            nativeDesktopMouseNoteTopologyChange();runOne();
            need("MSI topology during pending helper cannot start a parallel probe",inventories==(retryRead?2u:1u) && cycles==1 && !returns);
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
            if(test==Claw::Stable || rotating || drop){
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
                need("MSI idle does not enumerate or cycle",reads==inventories && cycles==(rotating?2u:1u));
                if(drop){
                    g_gpdPreHostFixtureTick=req->refreshedAt.load()+(test==Claw::EarlyDrop?87:2001);
                    inventoryReadyAt=g_gpdPreHostFixtureTick+500;
                    nativeDesktopMouseNoteTopologyChange();runOne();
                    need("MSI topology loss waits for provider stop without authorizing retry",
                        req->input.load()==ymcc::mousePolicy::ExclusiveInputStopping && !req->reconnect.load() && !returns);
                    inventoryReadyAt=0;
                    nativeDesktopMouseReturn(true);runOne();
                    const auto expected=NativeDesktopMouseRequest::kLeaseReturned |
                        (test==Claw::EarlyDrop?NativeDesktopMouseRequest::kEarlyTopologyReturned:0u);
                    need("MSI only early topology loss reoffers after inverse cycle",
                        !lease.active && returns==1 && req->reconnect.load()==expected && !nativeDesktopMouseClaimOutput());
                }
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
    {
        namespace sd=ymcc::sonydual;
        using L=sd::Link;
        auto chain=[](std::vector<std::string> ids,unsigned length) {
            size_t i=0;
            return sd::physical(0x0ce6,length,[&](){return i<ids.size()?ids[i++]:std::string{};});
        };
        check("Dual Sony exact collection only",!sd::supported(0x045e,0x0ce6,1,5) &&
            !sd::supported(0x054c,0x9999,1,5) && !sd::supported(0x054c,0x0ce6,1,4));
        check("Dual USB physical",chain({"USB\\VID_054C&PID_0CE6&MI_03\\A","USB\\VID_054C&PID_0CE6\\A","USB\\ROOT_HUB30\\A","PCI\\A"},64)==L::usb);
        check("Dual virtual USB denied",chain({"USB\\VID_054C&PID_0CE6\\A","USB\\ROOT_HUB30\\A","ROOT\\USBIP"},64)==L::none);
        check("Dual Bluetooth physical",chain({"BTHENUM\\{A}_VID&0002054C_PID&0CE6\\A","BTH\\A","USB\\VID_1234&PID_1234\\A","USB\\ROOT_HUB30\\A","PCI\\A"},78)==L::bluetooth);
        check("Dual Bluetooth virtual denied",chain({"BTHENUM\\{A}_VID&0002054C_PID&0CE6\\A","ROOT\\VIRTUAL"},78)==L::none);
        for(unsigned pid:{0x05c4u,0x09ccu,0x0ce6u,0x0df2u}) {
            for(int mode=0;mode<3;++mode) {
                BYTE r[78]{};
                const bool ds4=pid==0x05c4 || pid==0x09cc;
                auto link=mode?L::bluetooth:L::usb;
                unsigned n=mode==0?64:mode==1?10:78;
                r[0]=mode==2?(ds4?0x11:0x31):1;
                auto a=r+(mode==2?(ds4?3:2):1);
                auto b=a+(ds4 || mode==1?4:7);
                a[0]=255;a[1]=0;a[2]=127;a[3]=128;
                b[0]=0x21;b[1]=0x13;b[2]=1;
                a[ds4 || mode==1?7:4]=200;
                auto stamp=[&]{if(mode==2){unsigned crc=sd::inputCrc(r);memcpy(r+74,&crc,4);}};
                stamp();
                XINPUT_GAMEPAD p{};
                const auto label="Sony Dual pid="+std::to_string(pid)+" mode="+std::to_string(mode);
                check((label+" press").c_str(),sd::decode(pid,link,r,n,p) && p.wButtons==0x1729 &&
                    p.sThumbLX==32767 && p.sThumbLY==32767 && !p.sThumbRX && !p.sThumbRY && p.bLeftTrigger==200);
                check((label+" truncated").c_str(),!sd::decode(pid,link,r,n-1,p));
                if(mode==2){r[76]^=1;check((label+" CRC").c_str(),!sd::decode(pid,link,r,n,p));}
                b[0]=8;b[1]=b[2]=0;stamp();
                check((label+" release").c_str(),sd::decode(pid,link,r,n,p) && !p.wButtons);
                r[0]=0xff;
                check((label+" wrong report").c_str(),!sd::decode(pid,link,r,n,p));
            }
        }
        // Touchpad click is a button even when no touch coordinates are present.
        for(unsigned pid:{0x05c4u,0x09ccu,0x0ce6u,0x0df2u}) {
            const bool old=sd::ds4(pid);
            for(unsigned n:{10u,64u,78u,547u})for(bool enhanced:{false,true}) {
                if((n==547 && !old) || (enhanced && n<78))continue;
                const bool usb=n==64,compact=!usb && !enhanced;
                BYTE row[547]{};
                row[0]=enhanced?(old?0x11:0x31):1;
                auto* body=row+(enhanced?(old?3:2):1);
                body[0]=body[1]=body[2]=body[3]=128;
                auto* keys=body+(old||compact?4:7);
                keys[0]=8;
                if(!old && !compact)body[32]=body[36]=0x80;
                XINPUT_GAMEPAD pad{};sd::Surface s{};
                const auto sample=[&](BYTE flags) {
                    keys[2]=flags;
                    if(enhanced){auto crc=sd::inputCrc(row);memcpy(row+74,&crc,4);}
                    return sd::decode(pid,usb?L::usb:L::bluetooth,row,n,pad,&s);
                };
                const auto label=std::string("Dual pad-click ")+std::to_string(pid)+" "+std::to_string(n)+(enhanced?" full ":" id1 ");
                check((label+"blocks both rearm and tap without mapping a fake key").c_str(),sample(2) &&
                    !pad.wButtons && !sd::reader::neutral(pad,s) && !sd::taps::plain(pad,s) && s.full==(!old&&!compact));
                check((label+"released or DS4 counter only").c_str(),sample(old?0xfc:0) &&
                    sd::reader::neutral(pad,s) && sd::taps::plain(pad,s) && !s.click && !s.buttons);
                check((label+"PS key remains independent").c_str(),sample(3) && pad.wButtons==0x400);
            }
        }
        check("Dual standalone and external priority arbitration",sd::admitted(false,false,false) &&
            sd::admitted(true,true,false) && !sd::admitted(true,false,false) && !sd::admitted(true,true,true));
        const auto savedPower=g_powerGeneration.exchange(3);
        const auto savedPhase=g_powerLifecycle.exchange(PowerLifecycle::Ready);
        const auto savedGate=g_hardwareWriteGate.exchange(true);
        const auto savedReady=g_inputReady.exchange(true);
        const auto savedPriority=g_externalPriorityPolicyEnabled.exchange(false);
        const auto connected=g_padConnected;
        const auto buttons=g_curW;
        g_padConnected=false;
        alignas(RAWINPUT) BYTE packet[offsetof(RAWINPUT,data.hid.bRawData)+78]{};
        auto* raw=reinterpret_cast<RAWINPUT*>(packet);
        raw->header.dwSize=sizeof(packet);raw->header.dwType=RIM_TYPEHID;
        raw->header.hDevice=reinterpret_cast<HANDLE>(2);
        raw->data.hid.dwCount=1;raw->data.hid.dwSizeHid=78;
        BYTE* bytes=raw->data.hid.bRawData;
        bytes[0]=1;bytes[1]=bytes[2]=bytes[3]=bytes[4]=128;bytes[5]=0x28;
        HidHidePhysicalIdentity dualId{};
        dualId.resolved=true;dualId.usagePage=1;dualId.usage=5;
        dualId.sourcePath="sony-test-interface";
        dualId.deviceInstanceId="HID\\{00001124-0000-1000-8000-00805F9B34FB}_VID&0002054C_PID&0CE6\\TEST";
        dualId.baseContainerDeviceInstanceId="BTHENUM\\{00001124-0000-1000-8000-00805F9B34FB}_VID&0002054C_PID&0CE6\\TEST";
        dualId.vendorId=0x054c;dualId.productId=0x0ce6;dualId.dualLink=L::bluetooth;
        const auto generation=g_hidResolveCacheGeneration.load();
        auto emit=[&]{sd::capture(raw->header.hDevice,dualId,raw,sizeof(packet),generation,GetTickCount());};
        emit();
        {ExternalPriorityGamepadUiScope scope;
            check("Dual padded BT simple report to UI without XInput",scope.sony && scope.slot()==4 &&
                g_padConnected && g_curW==XINPUT_GAMEPAD_A);}
        check("Dual UI restores pad and does not claim a slot",!g_padConnected && g_curW==buttons);
        check("Dual current mouse proof and stale binding rejection",
            sd::currentReport(sd::last.revision,sd::last.tick,GetTickCount64()) &&
            !sd::currentReport(sd::last.revision+1,sd::last.tick,GetTickCount64()));
        bytes[5]=8;emit();
        {ExternalPriorityGamepadUiScope scope;check("Dual UI release",scope.sony && !g_curW);}
        g_powerGeneration=4;
        {ExternalPriorityGamepadUiScope scope;check("Dual revoked UI and mouse proof",!scope.sony &&
            !sd::currentReport(sd::last.revision,sd::last.tick,GetTickCount64()));}
        g_powerGeneration=3;
        // A completed button tap can be shorter than the UI fallback
        // heartbeat. Use production RAWINPUT decoding and direct delivery;
        // the BUS must keep the actual UP. Only the foreground UI sees DOWN.
        {
            namespace sr=ymcc::sonydual::reader;
            const auto savedFrame=sd::last;
            const auto savedIdentity=sd::identity;
            const auto savedSequence=sd::rawSequence;
            const auto savedRev=sd::publishedRevision.load();
            const auto savedStop=g_inputCaptureStop.exchange(false);
            const auto savedTick=g_gpdPreHostFixtureTick;
            const auto oldFocus=g_focusIsolationPrepared.exchange(true);
            const auto oldBlock=g_inputReleaseRequired.exchange(false);
            std::ofstream tapWire(fspath::path(g_yemanccDataDir)/L"sony-tap-ui.txt");
            const auto oldAvailable=sd::available.load();
            g_gpdPreHostFixtureTick=GetTickCount64()+1000;
            for(unsigned pid:{0x05c4u,0x09ccu,0x0ce6u,0x0df2u})for(bool bt:{false,true})for(bool direct:{false,true}){
                auto id=dualId;id.productId=static_cast<USHORT>(pid);
                id.dualLink=bt?sd::Link::bluetooth:sd::Link::usb;
                const auto tag=std::string("Dual tap ")+std::to_string(pid)+(bt?" BT ":" USB ")+(direct?"direct ":"raw ");
                auto verify=[&](const char* name,bool ok){check((tag+name).c_str(),ok);};
                const unsigned n=bt?78:64;
                alignas(RAWINPUT) BYTE buf[offsetof(RAWINPUT,data.hid.bRawData)+78*9]{};
                auto* packet=reinterpret_cast<RAWINPUT*>(buf);
                packet->header.dwType=RIM_TYPEHID;packet->header.hDevice=raw->header.hDevice;
                packet->data.hid.dwSizeHid=n;
                BYTE* report=packet->data.hid.bRawData;
                sr::Pin pin{};
                const auto put=[&](std::initializer_list<BYTE> keys,bool asDirect,BYTE triggerBits=0,BYTE pressure=0,BYTE flags=0){
                    g_gpdPreHostFixtureTick+=8;
                    const auto at=GetTickCount64();unsigned index=0;
                    for(auto key:keys){
                        auto* row=report+n*index++;
                        memset(row,0,n);
                        row[0]=bt?(sd::ds4(pid)?0x11:0x31):1;
                        BYTE* body=row+(bt?(sd::ds4(pid)?3:2):1);
                        body[0]=body[1]=body[2]=body[3]=128;body[sd::ds4(pid)?4:7]=key;
                        if(key!=8) {
                            body[sd::ds4(pid)?5:8]=triggerBits;
                            body[sd::ds4(pid)?7:4]=pressure;
                            body[sd::ds4(pid)?6:9]=flags;
                        }
                        if(!sd::ds4(pid))body[32]=body[36]=0x80;
                        if(bt){auto crc=sd::inputCrc(row);memcpy(row+74,&crc,4);}
                        if(asDirect && !sr::publish(pin,row,n,at,at))throw std::runtime_error("Sony quick sample");
                    }
                    if(asDirect)return;
                    packet->data.hid.dwCount=index;
                    packet->header.dwSize=static_cast<DWORD>(offsetof(RAWINPUT,data.hid.bRawData))+index*n;
                    sd::capture(packet->header.hDevice,id,packet,packet->header.dwSize,generation,static_cast<DWORD>(at));
                };
                sd::last={};sd::identity={};sd::available=false;sd::publishedRevision=0;
                put({8},false);
                pin.id=id;pin.raw=sd::last.device;pin.revision=sd::last.revision;pin.power=3;
                pin.generation=generation;pin.intent=g_inputHostVirtualIntentRevision.load();
                pin.sequence=sd::rawSequence;pin.publication=sd::last.publication;
                if(direct)put({8},true);
                const auto take=[&](bool powerRetired=false) -> WORD {
                    ExternalPriorityGamepadUiScope scope;
                    ++sd::taps::visit;
                    if(powerRetired) {
                        verify("suspend serial rejects selection before tap recovery",!scope.sony);
                        if(!scope.sony)return 0;
                    }
                    if(!scope.sony)throw std::runtime_error("Sony quick UI selection");
                    return g_curW?g_curW:sd::taps::take(scope.dual.revision,scope.dual.tick,
                        {sonyDualUiWindowEpoch(),g_summonGeneration,1},GetTickCount64());
                };
                verify("neutral UI sample",!take());
                put({0x28,8},direct);
                verify("complete cross tap between UI ticks survives once",take()==XINPUT_GAMEPAD_A);
                verify("latest physical report stays UP",!sd::last.pad.wButtons && !take());
                put({2,8},direct);
                verify("complete direction tap between UI ticks survives once",take()==XINPUT_GAMEPAD_DPAD_RIGHT);
                verify("direction release not repeated",!take());
                constexpr WORD buttons[]={XINPUT_GAMEPAD_DPAD_UP,XINPUT_GAMEPAD_DPAD_RIGHT,XINPUT_GAMEPAD_DPAD_DOWN,
                    XINPUT_GAMEPAD_DPAD_LEFT,XINPUT_GAMEPAD_A,XINPUT_GAMEPAD_B,XINPUT_GAMEPAD_Y};
                constexpr BYTE taps[]={0,2,4,6,0x28,0x48,0x88};
                for(unsigned key=0;key<std::size(taps);++key){
                    put({taps[key],taps[key],8},direct);
                    const auto one=take(),again=take();
                    check((tag+"UI-only singleton "+std::to_string(key)).c_str(),one==buttons[key] && !again &&
                        !sd::last.pad.wButtons && !sd::host && !sd::virtualRevision);
                    tapWire<<pid<<' '<<bt<<' '<<direct<<' '<<key<<' '<<one<<' '<<again<<'\n';
                }
                put({0x28},direct);
                verify("held DOWN remains ordinary",take()==XINPUT_GAMEPAD_A);
                put({8},direct);verify("an already visible press cannot repeat on UP",!take());
                put({0x28,0x28,8,0x28,8},direct);
                verify("two taps in one burst never guessed",!take());
                put({0x28,0x48,8},direct);verify("overlap rejected",!take());
                put({0x28,0x68,8},direct);verify("chord rejected",!take());
                put({0x28,8},direct,4,1);
                verify("grip no recovered cross from a partial L2 chord",!take() && !sd::last.pad.wButtons);
                put({2,8},direct,8);
                verify("grip no recovered direction with digital R2",!take());
                put({0x28,8},direct,0,1);
                verify("grip small analog noise alone preserves an ordinary tap",take()==XINPUT_GAMEPAD_A && !take());
                put({0x28},direct,4,1);
                verify("grip live key still reaches ordinary navigation",take()==XINPUT_GAMEPAD_A);
                put({8},direct);verify("grip no duplicate when a visible chord lifts",!take());
                put({0x28,8},direct,0,0,2);
                verify("pad-click modified cross is not a UI tap",!take() && !sd::last.pad.wButtons);
                put({2,8},direct,0,0,2);
                verify("pad-click modified direction is not a UI tap",!take());
                put({0x28},direct,0,0,2);
                verify("pad-click does not suppress a live press",take()==XINPUT_GAMEPAD_A);
                put({8},direct);
                verify("pad-click release never duplicates that live press",!take());
                put({0x18,8},direct);verify("no synthetic X or shortcut",!take());
                put({1,8},direct);verify("diagonal not inferred",!take());
                put({0x28,8},direct);g_gpdPreHostFixtureTick+=50;
                verify("exact age boundary",take()==XINPUT_GAMEPAD_A);
                put({0x28,8},direct);g_gpdPreHostFixtureTick+=51;
                verify("expired tap never revived",!take());
                put({8},direct);take();
                for(int reason=0;reason<14;++reason){
                    put({0x28,8},direct);
                    if(reason==0)++g_keyFeedbackWindowEpoch;
                    if(reason==1)++g_summonGeneration;
                    if(reason==2)++g_externalPriorityRevision;
                    if(reason==3)++g_inputHostVirtualIntentRevision;
                    if(reason==4)++g_sharedPowerSuspendSerial;
                    if(reason==5)++sd::taps::visit;
                    if(reason==6)g_focusIsolationPrepared=false;
                    if(reason==7)g_shortcutRecordingActive=true;
                    if(reason==8)g_inputReleaseRequired=true;
                    if(reason==9)++g_inputHostVirtualIntentWriters;
                    if(reason==10)++g_xinputTopologyEpoch;
                    if(reason==11)++g_xinputSlotIdentityEpoch;
                    if(reason==12)sd::host=107;
                    if(reason==13)++sd::taps::pending.publication.observedNotificationSequence;
                    const auto denied=take(reason==4);
                    if(reason==0)--g_keyFeedbackWindowEpoch;
                    if(reason==1)--g_summonGeneration;
                    if(reason==2)--g_externalPriorityRevision;
                    if(reason==3)--g_inputHostVirtualIntentRevision;
                    if(reason==4)--g_sharedPowerSuspendSerial;
                    if(reason==6)g_focusIsolationPrepared=true;
                    if(reason==7)g_shortcutRecordingActive=false;
                    if(reason==8)g_inputReleaseRequired=false;
                    if(reason==9)--g_inputHostVirtualIntentWriters;
                    if(reason==10)--g_xinputTopologyEpoch;
                    if(reason==11)--g_xinputSlotIdentityEpoch;
                    if(reason==12)sd::host=0;
                    check((tag+"context fence "+std::to_string(reason)).c_str(),!denied && !take());
                }
                if(!direct){
                    put({0x28,8,8,8,8,8,8,8,8},false);
                    verify("oversized history only publishes actual UP",!take() && !sd::last.pad.wButtons);
                    put({0x2f,8},false);
                    verify("invalid intermediate hat rejects entire tap",!take());
                }
                put({0x28,8},direct);++sd::last.revision;
                verify("no tap on replacement",!take());
                sd::taps::pending={};
            }
            // RAWHID batches that cannot fit the shared WM_INPUT buffer.
            // Keep the production capture/selection/tap logic; only the
            // metadata, identity and one bounded payload read are simulated.
            for(unsigned pid:{0x05c4u,0x09ccu,0x0ce6u,0x0df2u})for(unsigned width:{64u,78u,547u}) {
                if(width==547 && !sd::ds4(pid))continue;
                const bool bt=width!=64;
                const UINT count=width==547?2:bt?13:16;
                constexpr UINT offset=offsetof(RAWINPUT,data.hid.bRawData);
                const UINT length=offset+width*count;
                alignas(RAWINPUT) BYTE data[offset+8*547]{};
                auto& msg=*reinterpret_cast<RAWINPUT*>(data);
                msg.header={RIM_TYPEHID,length,raw->header.hDevice,RIM_INPUTSINK};
                auto& h=msg.data.hid;h.dwSizeHid=width;h.dwCount=count;
                auto id=dualId;id.productId=static_cast<USHORT>(pid);id.dualLink=bt?L::bluetooth:L::usb;
                auto observed=id;
                DWORD vendor=0x054c;UINT reads=0,resolves=0;
                const auto tag="Dual raw batch "+std::to_string(pid)+"/"+std::to_string(width)+" ";
                const auto test=[&](const char* label,bool ok){check((tag+label).c_str(),ok);};
                const auto fill=[&](UINT index,BYTE key){
                    BYTE* row=h.bRawData+index*width;
                    memset(row,0,width);
                    row[0]=bt?(sd::ds4(pid)?0x11:0x31):1;
                    auto* body=row+(bt?(sd::ds4(pid)?3:2):1);
                    body[0]=body[1]=body[2]=body[3]=128;
                    body[sd::ds4(pid)?4:7]=key;
                    if(!sd::ds4(pid))body[32]=body[36]=128;
                    if(bt){auto crc=sd::inputCrc(row);memcpy(row+74,&crc,4);}
                };
                for(UINT i=0;i<count;++i)fill(i,8);
                const auto send=[&](int fault=0) {
                    g_gpdPreHostFixtureTick+=8;reads=resolves=0;
                    auto head=msg.header;
                    return sd::captureBatch(head,length,static_cast<DWORD>(GetTickCount64()),
                        [&](HANDLE dev,RID_DEVICE_INFO& ri){
                            ri.dwType=RIM_TYPEHID;ri.hid.dwVendorId=vendor;ri.hid.dwProductId=pid;
                            ri.hid.usUsagePage=1;ri.hid.usUsage=5;return dev==head.hDevice;
                        },
                        [&](HANDLE dev,HidHidePhysicalIdentity& resolved,uint64_t& gen){
                            ++resolves;resolved=observed;gen=generation;return dev==head.hDevice;
                        },
                        [&](BYTE* dest,UINT bytesToRead){
                            ++reads;if(bytesToRead!=length)return false;
                            memcpy(dest,data,length);auto& copy=*reinterpret_cast<RAWINPUT*>(dest);
                            if(fault==1)copy.header.hDevice=nullptr;
                            if(fault==2)copy.data.hid.dwCount=~0u;
                            if(fault==3)copy.data.hid.dwSizeHid=0;
                            if(fault==4)copy.header.wParam=RIM_INPUT;
                            if(fault==5)copy.data.hid.bRawData[(count-1)*width]=0xff;
                            return fault!=6;
                        });
                };
                const auto take=[&]() -> WORD {
                    ExternalPriorityGamepadUiScope scope;++sd::taps::visit;
                    if(!scope.sony)return 0xffff;
                    return g_curW?g_curW:sd::taps::take(scope.dual.revision,scope.dual.tick,
                        {sonyDualUiWindowEpoch(),g_summonGeneration,1},GetTickCount64());
                };
                sd::last={};sd::identity={};sd::available=false;sd::publishedRevision=0;sd::taps::pending={};
                vendor=0x045e;
                test("foreign VID never resolves or reads",!send()&&!reads&&!resolves&&!sd::available);
                vendor=0x054c;observed.dualLink=L::none;
                test("no virtual mirror payload",!send()&&!reads&&resolves==1&&!sd::available);
                observed=id;
                test("initial neutral",send()&&reads==1&&resolves==1&&!take());
                const auto revision=sd::last.revision;
                fill(0,0x28);
                test("final UP with bounded history",send()&&!sd::last.pad.wButtons&&
                    take()==(width==547?XINPUT_GAMEPAD_A:0)&&!take());
                fill(0,8);fill(count-1,0x48);
                test("latest press delivered once",send()&&take()==XINPUT_GAMEPAD_B&&sd::last.revision==revision);
                fill(count-1,8);
                test("true release reaches UI",send()&&!take()&&!sd::last.pad.wButtons);
                if(width==547) {
                    fill(0,0x28);
                    test("failed read cannot turn an unseen chord into a tap",send()&&!send(6)&&!take());
                    test("press after a clean visit survives",send()&&take()==XINPUT_GAMEPAD_A&&!take());
                    fill(0,8);
                }
                const auto seq=sd::rawSequence;
                const auto stamp=sd::last.tick;
                for(int fault=1;fault<=6;++fault){
                    const auto label="reject malformed or failed read "+std::to_string(fault);
                    test(label.c_str(),!send(fault)&&reads==1&&sd::rawSequence==seq&&sd::last.tick==stamp);
                }
                sd::taps::pending={};
            }
            tapWire.close();check("Dual tap UI wire output",tapWire.good());
            sd::last=savedFrame;sd::identity=savedIdentity;sd::rawSequence=savedSequence;
            sd::available=oldAvailable;sd::publishedRevision=savedRev;
            g_gpdPreHostFixtureTick=savedTick;g_inputCaptureStop=savedStop;
            g_focusIsolationPrepared=oldFocus;g_inputReleaseRequired=oldBlock;
        }
        g_powerGeneration=3;emit();
        const auto intent=g_inputHostVirtualIntentRevision.load();
        // The cold-start hint is not the active Host's source readiness.
        // Feed the production decoder; leave discovery, visibility and ownership untouched.
        {
            const auto machine=g_machineIdentity;
            const auto settings=g_realStickTest;
            const auto prior=sd::last;
            const auto priorId=sd::identity;
            const auto priorSequence=sd::rawSequence;
            const auto priorRevision=sd::publishedRevision.load();
            const auto priorTaps=sd::taps::pending;
            const auto clock=g_gpdPreHostFixtureTick;
            g_gpdPreHostFixtureTick=prior.tick;
            g_realStickTest.enabled=g_realStickTest.virtualTargetEnabled=true;
            g_realStickTest.virtualTargetPersona="dualsense-edge";
            const auto hint=sd::mayQueueColdStart;
            auto& m=g_machineIdentity;
            m.resolved=true;
            for(const std::string model:{"Jupiter","Galileo","G1618-05"}) {
                const bool gpd=model=="G1618-05";
                m.family=gpd?YmccFamily::Gpd:YmccFamily::ValveSteamDeck;
                m.manufacturer=gpd?"GPD":"Valve";m.product=m.systemProduct=model;
                for(unsigned pid:{0x05c4u,0x09ccu,0x0ce6u,0x0df2u})for(bool bt:{false,true}){
                    auto id=dualId;id.productId=pid;id.dualLink=bt?L::bluetooth:L::usb;
                    alignas(RAWINPUT) BYTE data[offsetof(RAWINPUT,data.hid.bRawData)+64]{};
                    auto* sample=reinterpret_cast<RAWINPUT*>(data);
                    sample->header=raw->header;sample->header.dwSize=sizeof(data);
                    auto& hid=sample->data.hid;hid.dwCount=1;hid.dwSizeHid=bt?10:64;
                    hid.bRawData[0]=1;hid.bRawData[bt || sd::ds4(pid)?5:8]=8;
                    sd::last={};sd::identity={};sd::available=false;sd::publishedRevision=0;
                    sd::capture(sample->header.hDevice,id,sample,sizeof(data),generation,DWORD(GetTickCount64()));
                    const std::string label="Dual cold "+model+" pid="+std::to_string(pid)+(bt?" BT":" USB");
                    check(label.c_str(),sd::available && sd::last.device && sd::last.pid==pid &&
                        !inputHostAdmitSelectedPhysicalSource() && hint()==!sd::ds4(pid) &&
                        !sd::host && !g_inputHostEpoch && !g_inputHostProcess && !g_hidHideVisibilityJournal.active &&
                        !g_xinputPhysicalSourceLocked && !g_xinputPhysicalSourceMask && !sd::reader::work);
                }
            }
            sd::last=prior;sd::identity=priorId;sd::publishedRevision=priorRevision;
            sd::rawSequence=priorSequence;sd::taps::pending=priorTaps;
            auto reject=[&](const char* name,auto& field,auto temporary){
                const auto normal=std::decay_t<decltype(temporary)>(field);
                field=temporary;check((std::string("Dual cold rejects ")+name).c_str(),!hint());field=normal;
            };
            check("Dual cold real sample permits worker only",hint() && !sd::host && !sd::visibilityVerified);
            for(const std::string persona:{"disabled","elite","steamdeck","dualsense","unknown"})
                reject(persona.c_str(),g_realStickTest.virtualTargetPersona,persona);
            reject("off",g_realStickTest.virtualTargetEnabled,false);
            reject("intent change",g_inputHostVirtualIntentWriters,1u);
            reject("XInput",g_xinputConnectedMask,DWORD(2));
            reject("existing slot",g_xinputPhysicalSourceLocked,true);
            reject("external",g_externalPrioritySourceMask,DWORD(2));
            reject("yield",g_externalPriorityVirtualSuspended,true);
            reject("power",g_inputHostPowerAdmissionRevoked,true);
            reject("public power",sd::last.publication.suspendSerial,sd::last.publication.suspendSerial+1);
            reject("topology",sd::last.generation,sd::last.generation+1);
            reject("stale report",g_gpdPreHostFixtureTick,prior.tick+101);
            reject("future report",sd::last.tick,prior.tick+1);
            reject("DSX read-only",sd::last.readOnly,uint64_t(1));
            reject("retired reader",sd::last.direct,true);
            reject("device gone",sd::last.device,HANDLE{});
            reject("wrong model",sd::identity.productId,unsigned(0x0df2));
            reject("wrong vendor",sd::identity.vendorId,unsigned(0x045e));
            reject("no parent",sd::identity.baseContainerDeviceInstanceId,std::string{});
            reject("unresolved",sd::identity.resolved,false);
            reject("wrong transport",sd::identity.dualLink,L::usb);
            reject("old Host",g_inputHostEpoch,1ull);
            reject("bound Sony",sd::host,uint64_t(1));
            reject("prior process",g_inputHostProcess,HANDLE(raw));
            reject("visibility",g_hidHideVisibilityJournal.active,true);
            reject("carried",g_hidHideCarriedResponsibility.active,true);
            reject("native writer",g_msiNativeForegroundLease.active,true);
            reject("foreground return",sd::foreground::outstanding,true);
            reject("quarantine",g_inputHostReleaseQuarantined,true);
            reject("switch return",g_inputHostSwitchExecutionReturnPending,true);
            reject("wake",g_wakeHoldPhysicalUnhide,true);
            reject("explicit rearm",g_inputHostStartBlocked,true);
            reject("exit",g_exitRequested,true);
            check("Dual cold clean retry",hint());
            m.family=YmccFamily::MsiClaw;m.product="MS-1T91";m.manufacturer="MICRO-STAR";
            check("Dual cold no MSI override",!hint());
            g_machineIdentity=machine;g_realStickTest=settings;g_gpdPreHostFixtureTick=clock;
        }
        const auto owner=sd::candidate("dualsense-edge",false,false,false,intent);
        check("Dual Edge only: external priority, no slot fabrication",owner &&
            sd::candidate("dualsense-edge",true,true,false,intent) &&
            !sd::candidate("dualsense-edge",true,false,false,intent) &&
            !sd::candidate("dualsense-edge",true,true,true,intent) &&
            !sd::candidate("steamdeck",false,true,false,intent) &&
            !sd::candidate("elite",false,true,false,intent));
        HidHideVisibilityJournal journal{};
        journal.transactionId="sony";journal.active=true;journal.physical=dualId;
        journal.physicalSources={dualId};
        journal.hiddenByUs={U2W(dualId.deviceInstanceId),U2W(dualId.baseContainerDeviceInstanceId)};
        HidHideVisibilitySnapshot view{};
        view.valid=view.cloaking=true;view.inverseRaw="off";
        view.applications={L"YMCC"};view.hidden=journal.hiddenByUs;
        auto owned=[&]{return sd::proof(owner,journal,view,"sony","YMCC");};
        check("Dual exact two-path readback",owned());
        view.inverseRaw="on";check("Dual inverse denied",!owned());view.inverseRaw="off";
        view.applications.clear();check("Dual absent application denied",!owned());view.applications={L"YMCC"};
        journal.physical.sourcePath="same-model-other-path";
        check("Dual unrelated matching model denied",!owned());journal.physical=dualId;
        journal.hiddenByUs.pop_back();check("Dual borrowed third party path denied",!owned());
        {
            namespace fg=ymcc::sonydual::foreground;
            struct Visibility {
                HidHideVisibilitySnapshot s;
                bool allowReserve=true,allowReturn=true,lie=false,failAfterWrite=false,reserved=false;
                unsigned hides{},returns{},reads{},clears{};
                bool snapshot(HidHideVisibilitySnapshot& view) {
                    ++reads;view=s;
                    return true;
                }
                bool reserve(const HidHidePhysicalIdentity&){return reserved=allowReserve;}
                bool erase(){++clears;reserved=false;return true;}
                void note(const char*,const fg::Lease&) {}
                bool write(const HidHidePhysicalIdentity& id,bool hide) {
                    if(!reserved)return false;
                    if(hide) {
                        ++hides;
                        if(!lie)s.hidden.push_back(U2W(id.deviceInstanceId));
                        return !failAfterWrite;
                    }
                    ++returns;
                    if(!allowReturn)return false;
                    std::erase(s.hidden,U2W(id.deviceInstanceId));return true;
                }
            };
            auto base=[] {
                Visibility io;io.s.valid=io.s.cloaking=true;io.s.inverseRaw="off";
                io.s.applications={L"YMCC"};io.s.hidden={L"HID\\UNRELATED\\A"};
                return io;
            };
            for(unsigned pid:{0x05c4u,0x09ccu,0x0ce6u,0x0df2u})for(bool bt:{false,true}) {
                auto id=dualId;id.productId=static_cast<USHORT>(pid);
                id.dualLink=bt?sd::Link::bluetooth:sd::Link::usb;
                char family[48]{};
                sprintf_s(family,bt?"_VID&0002054C_PID&%04X":"VID_054C&PID_%04X",pid);
                id.deviceInstanceId=std::string(bt?"HID\\{00001124-0000-1000-8000-00805F9B34FB}":"HID\\")+family+"\\A";
                id.baseContainerDeviceInstanceId=std::string(bt?"BTHENUM\\{00001124-0000-1000-8000-00805F9B34FB}":"USB\\")+family+"\\A";
                const auto tag="Dual ordinary "+std::to_string(pid)+(bt?" BT ":" USB ");
                auto io=base();fg::Lease l;
                auto enter=[&]{return fg::acquire(l,io,id,8,"YMCC",500,[]{return true;});};
                check((tag+"only selected HID").c_str(),enter() && l.owed && l.confirmed && io.hides==1 &&
                    io.s.hidden.size()==2 && io.s.hidden.back()==U2W(id.deviceInstanceId));
                check((tag+"no double hide").c_str(),!enter() && io.hides==1);
                io.allowReturn=false;
                check((tag+"retain failed return").c_str(),!fg::release(l,io,600) && l.owed && io.reserved);
                io.allowReturn=true;
                check((tag+"retry and preserve unrelated").c_str(),fg::release(l,io,1600) &&
                    !l.owed && !io.reserved && io.s.hidden==base().s.hidden && io.clears==1);
                io=base();io.s.hidden.push_back(U2W(id.deviceInstanceId));
                check((tag+"no third-party takeover").c_str(),!enter() && !io.hides && !io.returns);
                io=base();io.s.hidden.push_back(U2W(id.baseContainerDeviceInstanceId));
                check((tag+"no base takeover").c_str(),!enter() && !io.hides && !io.returns);
                io=base();io.s.inverseRaw="on";
                check((tag+"inverse denied").c_str(),!enter() && !io.hides);
                io=base();io.s.applications.clear();
                check((tag+"reader not exempt").c_str(),!enter() && !io.hides);
                io=base();io.s.cloaking=false;
                check((tag+"no global cloak changes").c_str(),!enter() && !io.hides);
                io=base();io.allowReserve=false;
                check((tag+"no durable marker no write").c_str(),!enter() && !io.hides);
                io=base();io.failAfterWrite=true;
                check((tag+"partial failure rollback").c_str(),!enter() && io.returns==1 && !l.owed);
                io=base();io.lie=true;
                check((tag+"no fake hide success").c_str(),!enter() && !l.confirmed && !l.owed);
                io=base();unsigned observations=0;
                check((tag+"UI retired before write").c_str(),!fg::acquire(l,io,id,8,"YMCC",600,[&]{return ++observations<3;}) &&
                    !io.hides && !io.returns && !io.reserved);
                io=base();observations=0;
                check((tag+"UI retired after write").c_str(),!fg::acquire(l,io,id,8,"YMCC",600,[&]{return ++observations<4;}) &&
                    io.hides==1 && io.returns==1 && !l.owed);
                if(pid==0x0ce6u && bt) {
                    const auto name=(fspath::path(g_yemanccDataDir)/L"sony-fixture-duty.json").wstring();
                    fg::Marker marker,other;
                    check("Dual cold file creation and exclusive ownership",marker.reserve(id,name) && !other.reserve(id,name));
                    check("Dual cold file cannot be borrowed",!other.recover(id,name));
                    check("Dual cold file removed only after explicit settle",marker.erase() && !fspath::exists(name));
                }
                auto mismatch=id;mismatch.productId=pid==0x0ce6?0x0df2:0x0ce6;
                check((tag+"descriptor path mismatch denied").c_str(),!fg::exact(mismatch));
                io=base();id.vendorId=0x045e;
                check((tag+"foreign VID no query").c_str(),!enter() && !io.reads && !io.hides);
            }
            const auto rev=sd::publishedRevision.load();
            fg::observe(rev,true,500);
            check("Dual ordinary only with fresh UI",fg::recent(rev,501) && !fg::recent(rev,851) && !fg::recent(rev+1,501));
            fg::observe(rev,false,502);
            check("Dual light isolation suppresses ordinary",!fg::recent(rev,502));
            emit();
        }
        {
            namespace fg=ymcc::sonydual::foreground;
            const auto oldIo=g_msiNativeForegroundTestIo;
            const auto oldPersona=g_realStickTest.virtualTargetPersona;
            const bool oldVirtual=g_realStickTest.virtualTargetEnabled;
            const auto oldEnable=g_controllerFrontendIsolationEnabled.exchange(true);
            const auto oldStop=g_inputCaptureStop.exchange(false);
            g_realStickTest.virtualTargetPersona="disabled";
            g_realStickTest.virtualTargetEnabled=false;
            HidHideVisibilitySnapshot state{};
            state.valid=state.cloaking=true;state.inverseRaw="off";
            state.applications={hidHideCurrentModulePath()};
            state.hidden={L"HID\\UNRELATED\\C"};
            const auto foreign=state.hidden;
            unsigned mutations=0,snapshots=0;
            g_msiNativeForegroundTestIo.ui=[] {return true;};
            g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& out) {
                ++snapshots;out=state;return true;
            };
            g_msiNativeForegroundTestIo.visibility=[&](const std::wstring& path,bool hide) {
                if(path!=U2W(dualId.deviceInstanceId))return false;
                ++mutations;
                if(hide)state.hidden.push_back(path);else std::erase(state.hidden,path);
                return true;
            };
            emit();
            fg::ui(sd::publishedRevision.load());fg::maintain();
            check("Dual actual foreground worker acquires one collection",fg::outstanding && fg::lease.confirmed &&
                state.hidden.size()==2 && mutations==1 && snapshots==2);
            for(int i=0;i<100;++i)fg::maintain();
            check("Dual active source no repeated hide",mutations==1 && snapshots==2);
            {
                const auto before=g_inputHostVirtualIntentRevision.load();
                const auto light=InputHostVirtualIntentMutation::lightRevision.load();
                const auto savedOff=g_virtualStartProtection.view(inputHostStartProtectionNow());
                const auto same=fg::lease.revision;
                const json off={{"persona","disabled"},{"buttonMappingEnabled",false},{"gyroEnabled",false}};
                const bool transparent=focusLightDisabledRepublish(off,false,false);
                check("Dual OFF explicit unchanged disabled publication",transparent && !savedOff.locked);
                {
                    const InputHostVirtualIntentMutation mutation(!transparent);
                    Sleep(80);emit();fg::ui(same);fg::maintain();
                    check("Dual OFF no exposed frame during unchanged settings write",
                        fg::outstanding && fg::lease.owed && fg::lease.confirmed && mutations==1 &&
                        snapshots==2 && state.hidden.size()==2);
                    if(!mutation.revokeLight)fg::disabledPublished();
                }
                Sleep(80);emit();fg::ui(same);fg::maintain();
                check("Dual OFF UI keeps one exact hide on successful republish",
                    fg::outstanding && fg::lease.confirmed && fg::lease.revision==same &&
                    sd::publishedRevision==same && mutations==1 && snapshots==2 && state.hidden.size()==2);
                check("Dual OFF current publication adopted without replacing physical pad",
                    fg::lease.intent==before+2 && fg::lease.intent==g_inputHostVirtualIntentRevision &&
                    InputHostVirtualIntentMutation::lightRevision==light);
                {
                    const InputHostVirtualIntentMutation mutation(!transparent);
                    if(!mutation.revokeLight)fg::disabledPublished();
                }
                Sleep(80);emit();fg::ui(same);fg::maintain();
                check("Dual OFF completed refresh entirely between worker ticks stays isolated",
                    fg::outstanding && fg::lease.confirmed && fg::lease.intent==before+4 &&
                    mutations==1 && snapshots==2 && state.hidden.size()==2);
            }
            fg::withdraw();fg::maintain();
            check("Dual worker UI close and marker release",!fg::outstanding && state.hidden==foreign &&
                mutations==2 && snapshots==4 && !fspath::exists(fg::Marker::path()));
            g_inputHostVirtualIntentRevision=intent;
            {
                namespace reader=ymcc::sonydual::reader;
                check("Dual read fallback only beyond silence boundary",!reader::stalled(1039,1000) &&
                    reader::stalled(1040,1000) && !reader::stalled(100,101) && !reader::stalled(100,0));
                emit();
                auto& r=reader::state;
                auto& io=r.io;
                r.pin.id=dualId;r.pin.power=3;r.pin.intent=intent;r.pin.generation=generation;
                r.pin.revision=sd::last.revision;r.pin.raw=sd::last.device;
                r.pin.publication=sd::last.publication;r.pin.sequence=sd::rawSequence;
                bytes[5]=0x28;
                auto reject=[&](reader::Pin pin) {
                    const auto now=GetTickCount64();
                    return !reader::publish(pin,bytes,78,now,now);
                };
                auto bad=r.pin;bad.id.sourcePath="other";
                check("Dual fallback rejects different device",reject(bad));
                bad=r.pin;++bad.generation;
                check("Dual fallback rejects changed topology",reject(bad));
                bad=r.pin;++bad.power;
                check("Dual fallback rejects retired power",reject(bad));
                bad=r.pin;++bad.intent;
                check("Dual fallback rejects changed intent",reject(bad));
                const auto stamp=GetTickCount64();
                check("Dual fallback rejects stale queue and malformed report",
                    !reader::publish(r.pin,bytes,78,stamp,stamp+51) && !reader::publish(r.pin,bytes,2,stamp,stamp));
                // Real Windows OVERLAPPED read / cancel / drain, but no HID.
                const auto pipe=std::wstring(L"\\\\.\\pipe\\YMCC.SonyFixture.")+
                    std::to_wstring(GetCurrentProcessId())+L"."+std::to_wstring(stamp);
                io.device=CreateNamedPipeW(pipe.c_str(),PIPE_ACCESS_INBOUND|FILE_FLAG_FIRST_PIPE_INSTANCE|FILE_FLAG_OVERLAPPED,
                    PIPE_TYPE_BYTE|PIPE_READMODE_BYTE|PIPE_WAIT|PIPE_REJECT_REMOTE_CLIENTS,1,4096,4096,0,nullptr);
                HANDLE client=io.device!=INVALID_HANDLE_VALUE ? CreateFileW(pipe.c_str(),GENERIC_WRITE,0,nullptr,
                    OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr) : INVALID_HANDLE_VALUE;
                io.ovEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);
                io.buf.resize(78);io.bound=client!=INVALID_HANDLE_VALUE && io.ovEvent;
                reader::work=true;r.floor=GetTickCount64();
                reader::pump();
                check("Dual fallback posts one pending read",io.bound && io.readPending);
                DWORD written{};
                bool delivered=client!=INVALID_HANDLE_VALUE && WriteFile(client,bytes,78,&written,nullptr) &&
                    written==78 && WaitForSingleObject(io.ovEvent,1000)==WAIT_OBJECT_0;
                reader::pump();
                check("Dual fallback real completion publishes held button",delivered && sd::last.direct &&
                    sd::last.pad.wButtons==XINPUT_GAMEPAD_A && io.readPending);
                // A native UP delivered while a fallback DOWN is already in
                // flight retires that DOWN rather than replaying it after UP.
                if(delivered)delivered=WriteFile(client,bytes,78,&written,nullptr) && written==78;
                bytes[5]=8;emit();reader::pump();
                if(reader::work && io.closing && io.ovEvent) {
                    WaitForSingleObject(io.ovEvent,1000);reader::pump();
                }
                check("Dual raw neutral wins over queued fallback down",delivered &&
                    !sd::last.direct && !sd::last.pad.wButtons && !reader::work);
                if(client!=INVALID_HANDLE_VALUE)CloseHandle(client);
                check("Dual fallback delivery evidence counts first successful frame only",
                    reader::completedSessions.load()==1);
                check("Dual reader event routing excludes high-rate packets",
                    nativeLifecycleEventIsBase("sony-dual-reader") && nativeLifecycleEventIsBase("sony-dual-ui") &&
                    nativeLifecycleEventIsBase("sony-dual-virtual") && nativeLifecycleEventIsBase("sony-dual-foreground") &&
                    nativeLifecycleEventIsBase("sony-dual-output-summary") && !nativeLifecycleEventIsBase("sony-dual-report"));
                check("Dual fallback terminal resources released",reader::stop() &&
                    io.device==INVALID_HANDLE_VALUE && !io.ovEvent && !io.readPending && !io.closing);
                emit();
                r.pin.sequence=sd::rawSequence;r.pin.revision=sd::last.revision;
                const auto oldEpoch=g_inputHostEpochMirror.exchange(94);
                r.pin.epoch=94;
                const auto current=GetTickCount64();
                sd::last.generation=0;sd::publishedRevision=0;
                check("Dual virtual post-PREPARE binds new cache generation on exact proof",
                    reader::publish(r.pin,bytes,78,current,current) && sd::publishedRevision==r.pin.revision &&
                    sd::last.generation==generation && sd::last.direct);
                reader::removed(reinterpret_cast<HANDLE>(99));
                check("Dual unrelated removal does not retire token",r.pin.owner());
                reader::removed(r.pin.raw);
                check("Dual unplug cannot resurrect a pending report",!sd::publishedRevision && !sd::available &&
                    !reader::publish(r.pin,bytes,78,current,current));
                g_inputHostEpochMirror=oldEpoch;
                emit();
                r.pin.epoch=0;r.pin.sequence=sd::rawSequence;r.pin.revision=sd::last.revision;
                const auto pendingPipe=pipe+L".cancel";
                io.device=CreateNamedPipeW(pendingPipe.c_str(),PIPE_ACCESS_INBOUND|FILE_FLAG_FIRST_PIPE_INSTANCE|FILE_FLAG_OVERLAPPED,
                    PIPE_TYPE_BYTE|PIPE_READMODE_BYTE|PIPE_WAIT|PIPE_REJECT_REMOTE_CLIENTS,1,4096,4096,0,nullptr);
                client=io.device!=INVALID_HANDLE_VALUE ? CreateFileW(pendingPipe.c_str(),GENERIC_WRITE,0,nullptr,
                    OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr) : INVALID_HANDLE_VALUE;
                io.ovEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);
                io.buf.resize(78);io.bound=client!=INVALID_HANDLE_VALUE && io.ovEvent;
                reader::work=true;r.floor=GetTickCount64();reader::pump();
                check("Dual pending cancellation starts with a live operation",io.readPending);
                if(!reader::stop() && io.ovEvent)WaitForSingleObject(io.ovEvent,1000);
                check("Dual cancellation drains exact OVERLAPPED before freeing storage",
                    reader::stop() && io.device==INVALID_HANDLE_VALUE && !io.ovEvent && !io.readPending && io.buf.empty());
                if(client!=INVALID_HANDLE_VALUE)CloseHandle(client);
                {
                    namespace ph=ymcc::sonydual::prehidden;
                    const auto oldPolicy=g_externalPriorityPolicyEnabled.exchange(true);
                    const auto oldMask=g_externalPrioritySourceMask.exchange(0);
                    const auto priorityEpoch=g_externalPriorityRevision.load();
                    const auto bt=std::wstring(LR"(\\?\hid#{00001124-0000-1000-8000-00805f9b34fb}_vid&0002054c_pid&0ce6#TEST#{4d1e55b2-f16f-11cf-88cb-001111000030})");
                    auto other=bt;other.replace(other.find(L"054c"),4,L"045e");
                    auto longPid=bt;longPid.insert(longPid.find(L"0ce6")+4,L"0");
                    const wchar_t* mirror=LR"(\\?\hid#vid_054c&pid_0ce6&mi_03#TEST)";
                    check("Dual DSX observed Bluetooth spelling, not USB mirror or partial product",
                        ph::looksLikeDual(bt.c_str()) && !ph::looksLikeDual(other.c_str()) &&
                        !ph::looksLikeDual(longPid.c_str()) && !ph::looksLikeDual(mirror));
                    check("Dual DSX probe label does not confer USB source authority",
                        sd::pathHint(bt)==0x0ce6 && sd::pathHint(mirror)==0x0ce6 &&
                        !sd::pathHint(longPid) && !sd::pathHint(other));
                    sd::Probe stage{};
                    auto diagnose=[&](std::vector<std::string> ids,unsigned length){
                        size_t i{};
                        return sd::physical(0x0ce6,length,[&]{return i<ids.size()?ids[i++]:std::string{};},&stage);
                    };
                    check("Dual probe incomplete parent distinct from unsupported transport",
                        diagnose({},64)==L::none && stage==sd::Probe::parent &&
                        diagnose({"ROOT\\VIRTUAL"},64)==L::none && stage==sd::Probe::transport);
                    const std::vector<std::string> usb{"USB\\VID_054C&PID_0CE6&MI_03\\A",
                        "USB\\VID_054C&PID_0CE6\\A","USB\\ROOT_HUB30\\A","PCI\\A"};
                    check("Dual probe length gate does not widen MI_03",
                        diagnose(usb,78)==L::none && stage==sd::Probe::length &&
                        diagnose(usb,64)==L::usb && stage==sd::Probe::physical);
                    for(const auto* pid:{L"05c4",L"09cc",L"0ce6",L"0df2"}) {
                        auto exact=bt;exact.replace(exact.find(L"0ce6"),4,pid);
                        check("Dual DSX discovery exact family",ph::looksLikeDual(exact.c_str()));
                    }
                    auto scan=[&](unsigned count,bool complete=true) {
                        ph::Discovery d;
                        d.visit(other.c_str());d.visit(mirror);
                        for(unsigned i=0;i<count;++i)d.visit(bt.c_str());
                        d.finish(complete);
                    };
                    scan(2);check("Dual DSX multiple interfaces cannot seed",!ph::offered && ph::discoveryState==3);
                    scan(1,false);check("Dual DSX incomplete scan cannot seed",!ph::offered && ph::discoveryState==4);
                    g_externalPriorityPolicyEnabled=false;scan(1);
                    check("Dual DSX disabled policy not offered",!ph::offered);
                    g_externalPriorityPolicyEnabled=true;scan(1);
                    const auto ticket=ph::ticket.load();scan(1);
                    check("Dual DSX matching singleton scan stable",ph::offered && ticket && ph::ticket==ticket);
                    auto observed=dualId;observed.sourcePath=W2U(bt);
                    HidHideVisibilitySnapshot visible;
                    visible.valid=visible.cloaking=true;visible.inverseRaw="off";
                    visible.applications={L"YMCC",L"C:\\Tools\\DSX.Engine.Tray.Windows.EXE"};
                    visible.hidden={L"HID\\UNRELATED\\A",U2W(observed.deviceInstanceId),U2W(observed.baseContainerDeviceInstanceId)};
                    const auto baseline=visible;
                    const auto writes=mutations;
                    auto pin=reader::Pin{};
                    pin.readOnly=ticket;pin.power=3;pin.priorityEpoch=priorityEpoch;pin.intent=intent;
                    pin.generation=generation;pin.publication=sd::last.publication;
                    reader::removed(raw->header.hDevice);pin.sequence=sd::rawSequence;
                    unsigned opens{},queries{};
                    bool allowed=true,resolveOk=true;
                    auto attempt=[&]() -> std::string_view {
                        return ph::start(pin,bt,"YMCC",
                            [&](const auto&,auto& out){out=observed;return resolveOk;},
                            [&](auto& out){out=visible;++queries;return true;},
                            [&](const auto&){++opens;return allowed;});
                    };
                    resolveOk=false;
                    check("Dual DSX unresolved physical chain denies before snapshot",attempt()=="physical-unproven" && queries==0);
                    resolveOk=true;observed.dualLink=L::usb;
                    check("Dual DSX matching virtual USB cannot substitute",attempt()=="physical-unproven");
                    observed.dualLink=L::bluetooth;observed.sourcePath+="other";
                    check("Dual DSX re-resolved interface must match",attempt()=="physical-unproven");
                    observed.sourcePath=W2U(bt);
                    for(int mode=0;mode<9;++mode) {
                        visible=baseline;
                        if(mode==0)visible.cloaking=false;
                        if(mode==1)visible.inverseRaw="on";
                        if(mode==2)visible.inverseRaw.clear();
                        if(mode==3)visible.applications.pop_back();
                        if(mode==4)visible.applications.front()=L"other";
                        if(mode==5)visible.hidden.pop_back();
                        if(mode==6)visible.hidden[1]+=L"unrelated";
                        if(mode==7)visible.valid=false;
                        if(mode==8)visible.applications.back()+=L".other.exe";
                        check("Dual DSX no incomplete, unrelated or inverted visibility loan",attempt()=="visibility-unproven" && !opens);
                    }
                    visible=baseline;
                    // A path may survive a reconnect, or two present-interface
                    // inventories can finish in reverse order. Use the actual
                    // discovery and admission code; OS leaves never open a HID.
                    {
                        const auto savedGeneration=g_hidResolveCacheGeneration.load();
                        unsigned nResolve=0,nQueries=0,nOpens=0;
                        auto admit=[&](reader::Pin p) -> std::string_view {
                            return ph::start(p,bt,"YMCC",
                                [&](const auto&,auto& out){++nResolve;out=observed;return true;},
                                [&](auto& out){++nQueries;out=baseline;return true;},
                                [&](const auto&){++nOpens;return true;});
                        };
                        const auto currentPin=[&]{
                            auto p=pin;p.generation=g_hidResolveCacheGeneration.load();
                            p.readOnly=ph::ticket.load();return p;
                        };
                        const auto untouched=[&](unsigned expected){
                            return nResolve==expected && nQueries==expected && nOpens==expected &&
                                writes==mutations && !fg::outstanding && !sd::publishedRevision && !sd::virtualRevision;
                        };
                        check("Dual DSX inventory baseline only after exact proof",admit(pin)=="opened" && untouched(1));
                        ph::Discovery oldTree;oldTree.visit(bt.c_str());
                        ++g_hidResolveCacheGeneration;
                        const auto forgedFresh=currentPin();
                        check("Dual DSX inventory old pin retired on generation",!pin.current());
                        check("Dual DSX inventory old hint cannot lend a newer generation",
                            !forgedFresh.current() && !ph::eligible());
                        const auto oldResult=admit(forgedFresh);
                        check("Dual DSX inventory stale observation refused before any probe",oldResult=="retired" && untouched(1));
                        oldTree.finish(true);
                        check("Dual DSX inventory pre-change enumeration cannot seed",!currentPin().current());
                        // Keep the assertions independent of earlier failed opens.
                        nResolve=nQueries=nOpens=0;
                        scan(1);
                        const auto renewed=currentPin();
                        check("Dual DSX inventory same path new ticket after reconnect",
                            renewed.readOnly && renewed.readOnly!=pin.readOnly && !forgedFresh.current() && renewed.current());
                        check("Dual DSX inventory new confirmation is usable",admit(renewed)=="opened" && untouched(1));
                        scan(1);
                        check("Dual DSX inventory stable current rescan has no churn",ph::ticket==renewed.readOnly && renewed.current());
                        for(unsigned mode=0;mode<4;++mode) {
                            const auto label="Dual DSX inventory overlap "+std::to_string(mode)+" ";
                            ph::Discovery delayed;delayed.visit(bt.c_str());
                            scan(mode==0?0u:mode==1?2u:1u,mode<=1);
                            if(mode==3)scan(0);
                            const auto withdrawn=ph::ticket.load();const auto status=ph::discoveryState.load();
                            delayed.finish(true);
                            check((label+"older success cannot undo newer rejection").c_str(),
                                !ph::offered && ph::ticket==withdrawn && ph::discoveryState==status && !currentPin().current());
                            const auto result=admit(currentPin());
                            check((label+"cannot resolve or open after ambiguity").c_str(),result=="retired" && untouched(1));
                            nResolve=nQueries=nOpens=0;
                            scan(1);
                            check((label+"next clean inventory can recover").c_str(),admit(currentPin())=="opened" && untouched(1));
                        }
                        ph::Discovery lateEmpty;
                        ph::Discovery newer;newer.visit(bt.c_str());newer.finish(true);
                        const auto stable=currentPin();
                        lateEmpty.finish(true);
                        check("Dual DSX inventory late empty cannot interrupt a later confirmed pad",
                            ph::offered && ph::ticket==stable.readOnly && stable.current() && ph::discoveryState==2);
                        scan(0);
                        ph::Discovery staleFirst;staleFirst.visit(bt.c_str());
                        scan(2);staleFirst.finish(true);
                        check("Dual DSX inventory initial ambiguity fences an older success with no prior grant",
                            !ph::offered && !ph::eligible() && ph::discoveryState==3);
                        scan(1);
                        auto cross=currentPin();
                        const auto crossResult=std::string_view(ph::start(cross,bt,"YMCC",
                            [&](const auto&,auto& out){out=observed;return true;},
                            [&](auto& out){out=baseline;++g_hidResolveCacheGeneration;return true;},
                            [&](const auto&){++nOpens;return true;}));
                        check("Dual DSX inventory retirement inside proof cannot reopen with cached hint",
                            crossResult=="retired" && !currentPin().current() && nOpens==1 && !fg::outstanding && writes==mutations);
                        g_hidResolveCacheGeneration=savedGeneration;
                        scan(0);scan(1);pin.readOnly=ph::ticket.load();
                        check("Dual DSX inventory restore original synthetic session",pin.current() && !opens);
                    }
                    check("Dual DSX disappearing device during visibility check cannot open",
                        std::string_view(ph::start(pin,bt,"YMCC",
                            [&](const auto&,auto& out){out=observed;return true;},
                            [&](auto& out){out=visible;scan(0);return true;},
                            [&](const auto&){++opens;return true;}))=="retired" && !opens);
                    scan(1);pin.readOnly=ph::ticket.load();
                    allowed=false;
                    check("Dual DSX failed open has no input or duty",attempt()=="open-failed" && !sd::available && !fg::outstanding);
                    allowed=true;
                    check("Dual DSX exact two hidden paths start read only, not a pad yet",
                        attempt()=="opened" && opens==2 && !sd::available && !sd::publishedRevision);
                    const auto dsxPipe=pipe+L".dsx";
                    io.device=CreateNamedPipeW(dsxPipe.c_str(),PIPE_ACCESS_INBOUND|FILE_FLAG_FIRST_PIPE_INSTANCE|FILE_FLAG_OVERLAPPED,
                        PIPE_TYPE_BYTE|PIPE_READMODE_BYTE|PIPE_WAIT|PIPE_REJECT_REMOTE_CLIENTS,1,4096,4096,0,nullptr);
                    client=io.device!=INVALID_HANDLE_VALUE ? CreateFileW(dsxPipe.c_str(),GENERIC_WRITE,0,nullptr,
                        OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr) : INVALID_HANDLE_VALUE;
                    r.pin=pin;r.reports=0;
                    io.ovEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);
                    io.buf.resize(78);io.bound=client!=INVALID_HANDLE_VALUE && io.ovEvent;
                    reader::work=true;r.floor=GetTickCount64();reader::pump();
                    auto deliver=[&](BYTE key) {
                        bytes[5]=key;
                        const bool ok=io.readPending && client!=INVALID_HANDLE_VALUE && WriteFile(client,bytes,78,&written,nullptr)
                            && written==78 && WaitForSingleObject(io.ovEvent,1000)==WAIT_OBJECT_0;
                        reader::pump();return ok;
                    };
                    check("Dual DSX first actual neutral completion without Raw Input",
                        deliver(8) && sd::last.readOnly==pin.readOnly && !sd::last.device && !sd::last.pad.wButtons);
                    {
                        const auto focus=g_focusIsolationPrepared.exchange(true);
                        const auto barrier=g_inputReleaseRequired.exchange(false);
                        const auto ui=[&] {
                            ++sd::taps::visit;
                            ExternalPriorityGamepadUiScope scope;
                            if(!scope.sony || !scope.dual.readOnly || g_curW)return WORD{0xffff};
                            return sd::taps::take(scope.dual.revision,scope.dual.tick,
                                {sonyDualUiWindowEpoch(),g_summonGeneration,1},GetTickCount64());
                        };
                        check("Dual tap DSX read-only baseline",!ui());
                        check("Dual tap DSX short cross through pending read",deliver(0x28) && deliver(8) &&
                            ui()==XINPUT_GAMEPAD_A && !ui() && !sd::last.pad.wButtons);
                        check("Dual tap DSX no grant or write",!sd::publishedRevision && !sd::virtualRevision &&
                            !sd::feedback::attached && !fg::outstanding && !sd::desktop::preferred() &&
                            !sd::candidate("dualsense-edge",false,true,false,intent));
                        check("Dual tap DSX short direction through pending read",deliver(6) && deliver(8) &&
                            ui()==XINPUT_GAMEPAD_DPAD_LEFT && !ui() && !sd::last.device);
                        for(bool click:{true,false}) {
                            const auto label=std::string("Dual pad-click DSX ")+(click?"touchpad ":"trigger ");
                            bytes[click?7:6]=click?2:4;
                            check((label+"modified baseline cannot arm").c_str(),deliver(8) && !ui() &&
                                !sd::taps::pending.revision && !sd::last.surface.full && !sd::last.surface.click &&
                                !sd::last.surface.triggers.pressed && !sd::publishedRevision);
                            bytes[click?7:6]=0;
                            check((label+"no inferred press across release").c_str(),deliver(0x28) && deliver(8) && !ui());
                            check((label+"next clean tap survives once").c_str(),deliver(0x28) && deliver(8) &&
                                ui()==XINPUT_GAMEPAD_A && !ui() && !sd::publishedRevision && !sd::virtualRevision);
                        }
                        sd::taps::pending={};g_focusIsolationPrepared=focus;g_inputReleaseRequired=barrier;
                    }
                    const auto savedClock=g_gpdPreHostFixtureTick;
                    {
                        const auto oldFrame=sd::last;const auto oldCount=r.reports;
                        const auto oldSessions=reader::completedSessions.load();
                        g_gpdPreHostFixtureTick=r.floor+51;
                        check("Dual reader gap prehidden expires without borrowing a Raw handle",
                            deliver(0x28) && !sd::fresh(sd::last,GetTickCount64(),generation,3) &&
                            !sd::publishedRevision && reader::work && io.readPending && r.reports==oldCount);
                        g_gpdPreHostFixtureTick+=8;
                        check("Dual reader gap prehidden post-discard held cannot arm",
                            deliver(0x28) && !sd::fresh(sd::last,GetTickCount64(),generation,3) && !sd::publishedRevision);
                        g_gpdPreHostFixtureTick+=8;
                        bytes[6]=8;bytes[9]=2; // validated ID 1: R2 bit and low pressure
                        check("Dual reader gap grip prehidden does not advance early",
                            deliver(8) && r.pin.gap && sd::last.revision==oldFrame.revision && r.reports==oldCount &&
                            !sd::fresh(sd::last,GetTickCount64(),generation,3) && !sd::publishedRevision && !sd::virtualRevision);
                        bytes[6]=bytes[9]=0;
                        bytes[7]=2;g_gpdPreHostFixtureTick+=8;
                        check("Dual pad-click DSX held during a gap cannot rearm",
                            deliver(8) && r.pin.gap && sd::last.revision==oldFrame.revision && r.reports==oldCount &&
                            !sd::publishedRevision && !sd::virtualRevision);
                        bytes[7]=0;
                        g_gpdPreHostFixtureTick+=8;
                        check("Dual reader gap prehidden new neutral is only a read-only source",
                            deliver(8) && sd::last.revision>oldFrame.revision && !sd::last.device &&
                            sd::last.readOnly==oldFrame.readOnly && !sd::last.pad.wButtons && !sd::publishedRevision &&
                            sd::fresh(sd::last,GetTickCount64(),generation,3) &&
                            !sd::candidate("dualsense-edge",false,true,false,intent) && !fg::source(sd::last.revision) &&
                            reader::completedSessions==oldSessions && writes==mutations);
                    }
                    const auto rev=sd::last.revision;
                    check("Dual DSX new button retains same binding",deliver(0x28) && rev==sd::last.revision);
                    {ExternalPriorityGamepadUiScope scope;
                        check("Dual DSX control YMCC without fake slot",scope.sony && scope.slot()==4 && g_curW==XINPUT_GAMEPAD_A);}
                    check("Dual DSX mouse proof, no virtual or foreground grant",
                        sd::currentReport(rev,sd::last.tick,GetTickCount64()) && !sd::publishedRevision &&
                        !sd::candidate("dualsense-edge",false,true,false,intent) && !fg::source(rev) &&
                        !sd::desktop::preferred() && !sd::desktop::begin(rev));
                    auto borrowed=sd::last;
                    check("Dual DSX stale frame discarded",!sd::fresh(borrowed,borrowed.tick+51,generation,3));
                    g_externalPrioritySourceMask=1;
                    check("Dual DSX other external slot wins",!r.pin.current() && !sd::currentReport(rev,borrowed.tick,GetTickCount64()));
                    g_externalPrioritySourceMask=0;
                    ++g_externalPriorityRevision;
                    check("Dual DSX old policy loses grant",!r.pin.current());
                    g_externalPriorityRevision=priorityEpoch;
                    g_gpdPreHostFixtureTick=savedClock;
                    bytes[5]=8;emit();reader::pump();
                    if(reader::work && io.closing && io.ovEvent){WaitForSingleObject(io.ovEvent,1000);reader::pump();}
                    check("Dual DSX raw return retires direct reader and cannot replay down",
                        !reader::work && !sd::last.direct && !sd::last.readOnly && !sd::last.pad.wButtons && !r.pin.owner());
                    if(client!=INVALID_HANDLE_VALUE)CloseHandle(client);
                    scan(0);
                    check("Dual DSX withdrawal cannot resurrect reader or modify hidden paths",
                        !ph::offered && !pin.current() && visible.hidden==baseline.hidden && writes==mutations && !fg::outstanding);
                    check("Dual DSX coarse lifecycle events only",nativeLifecycleEventIsBase("sony-dual-prehidden") &&
                        nativeLifecycleEventIsBase("sony-dual-probe") && !nativeLifecycleEventIsBase("sony-dual-report"));
                    g_externalPriorityPolicyEnabled=oldPolicy;g_externalPrioritySourceMask=oldMask;
                }
            }
            {
                const auto machine=g_machineIdentity;
                const auto mode=g_mousePolicyMode.exchange(2);
                const auto priority=g_externalPriorityPolicyEnabled.exchange(true);
                const auto backend=g_desktopMouseBackendSelected.exchange(true);
                for(int board=0;board<3;++board) {
                    g_machineIdentity.resolved=true;
                    g_machineIdentity.family=board==0?YmccFamily::AsusRogAllyXClassic:board==1?YmccFamily::Gpd:YmccFamily::MsiClaw;
                    g_machineIdentity.product=board==0?"RC72LA":board==1?"G1618-05":"MS-1T91";
                    g_machineIdentity.manufacturer=board==0?"ASUSTeK COMPUTER INC.":board==1?"GPD":"MICRO-STAR INTERNATIONAL CO., LTD.";
                    g_machineIdentity.deviceClass=board==0?"HandheldCompanion.Devices.ROGAllyX":
                        board==1?"HandheldCompanion.Devices.GPDWin5":"HandheldCompanion.Devices.Claw";
                    const auto tag="Dual desktop "+g_machineIdentity.product+" ";
                    emit();
                    check((tag+"requires exclusive input and a new proof").c_str(),nativeDesktopMouseSupported() &&
                        nativeDesktopMouseState()==1 && !nativeDesktopMouseClaimOutput() && fg::source(sd::last.revision));
                    namespace dm=ymcc::desktopMouse;
                    namespace desk=ymcc::sonydual::desktop;
                    const auto rev=sd::last.revision;
                    const auto before=mutations;
                    const auto verify=[&](const char* key,bool ok){check((tag+key).c_str(),ok);};
                    g_externalPriorityPolicyEnabled=false;
                    verify("priority off preserves original gate",!desk::preferred() && !desk::begin(rev));
                    g_externalPriorityPolicyEnabled=true;
                    g_externalPrioritySourceMask=1;
                    verify("external Xbox wins",!desk::preferred() && !desk::begin(rev));
                    g_externalPrioritySourceMask=0;
                    g_realStickTest.virtualTargetEnabled=true;
                    verify("virtual intent wins",!desk::preferred());
                    g_realStickTest.virtualTargetEnabled=false;
                    g_nativeDesktopMouseRequest.store(std::make_shared<NativeDesktopMouseRequest>());
                    verify("no XUSB borrowing",!desk::begin(rev) && !nativeDesktopMouseClaimOutput());
                    g_nativeDesktopMouseRequest.store({});
                    fg::lease.lastAttempt=0; // independent machines, no previous hide
                    ymcc::mousePolicy::Context autoDesk{};
                    autoDesk.desktopOnly=autoDesk.exclusiveDesktop=autoDesk.desktopDeckKnown=true;
                    autoDesk.identityKnown=autoDesk.powerReady=true;autoDesk.exclusiveInput=1;
                    const auto automatic=[&]{return ymcc::mousePolicy::decide(ymcc::mousePolicy::Mode::Auto,autoDesk).on;};
                    autoDesk.xboxFseActive=true;
                    verify("Auto FSE blocks desktop",!automatic());
                    autoDesk.xboxFseActive=false;autoDesk.game=true;
                    verify("Auto game blocks desktop",!automatic());
                    autoDesk.game=false;autoDesk.ymcc=true;
                    verify("YMCC presentation blocks desktop",!automatic());
                    autoDesk.ymcc=false;
                    verify("fresh exact source only",automatic() && !desk::begin(rev+1) && desk::begin(rev));
                    g_nativeDesktopMouseVisibilityEpoch.fetch_add(1);
                    Sleep(80);emit();fg::maintain();
                    verify("unpaid XUSB return blocks Sony",!fg::outstanding && mutations==before && !nativeDesktopMouseClaimOutput());
                    g_nativeDesktopMouseVisibilityEpoch.fetch_add(1);
                    Sleep(80);emit();fg::maintain();
                    verify("verified hide still requires post-hide report",mutations==before+1 && fg::lease.confirmed &&
                        fg::lease.mouse && desk::owing && state.hidden.size()==2 && !nativeDesktopMouseClaimOutput());
                    Sleep(80);emit();fg::maintain();
                    check((tag+"verified Sony can claim without XUSB").c_str(),
                        nativeDesktopMouseState()==2 && nativeDesktopMouseClaimOutput() && !g_nativeDesktopMouseRequest.load());
                    const auto session=g_desktopMouseFeedSession.fetch_add(2)+2;
                    g_desktopMouseFeeding=true;
                    g_desktopMousePower.generation=3;
                    g_desktopMouseContext.exclusiveDesktop=true;
                    dm::Mapper mapper;
                    std::vector<dm::Event> events;
                    const auto send=[&](dm::Event e){events.push_back(e);return 1;};
                    dm::Frame offered;
                    const auto sample=[&](BYTE b){
                        bytes[5]=b;emit();
                        // The report can arrive after the Xbox probe's start timestamp.
                        desktopMouseOfferInput(1,false,{}, {},sd::last.tick-1,true,3,
                            g_xinputTopologyEpoch.load(),g_xinputSlotIdentityEpoch.load(),session);
                        auto batch=g_desktopMouseInbox.take();
                        if(batch.size!=1 || batch.interrupted)return false;
                        offered=batch.frames[0];
                        return offered.source.kind==dm::SonyDualHid && offered.source.binding==rev &&
                            desktopMouseSourceCurrent(offered) && mapper.frame(offered,dm::defaults(),false,send);
                    };
                    verify("held startup waits for neutral",sample(0x28) && events.empty());
                    verify("neutral then Cross is a left click",sample(8) && sample(0x28) && events.size()==1 &&
                        events[0].kind==dm::Event::Down && events[0].action==dm::LeftClick);
                    auto wrong=offered;wrong.source.kind=dm::Xbox;wrong.source.slot=0;
                    verify("no Xbox on Sony ticket",!desktopMouseSourceCurrent(wrong));
                    wrong.source.kind=dm::MsiDinput;
                    verify("no MSI on Sony ticket",!desktopMouseSourceCurrent(wrong));
                    ++g_externalPriorityRevision;
                    verify("retired priority rejects queued click",!desktopMouseSourceCurrent(offered) && !nativeDesktopMouseClaimOutput());
                    --g_externalPriorityRevision;
                    ++g_xinputTopologyEpoch;
                    verify("topology invalidates claim",!desktopMouseSourceCurrent(offered) && !nativeDesktopMouseClaimOutput());
                    --g_xinputTopologyEpoch;
                    g_powerGeneration=4;
                    verify("power revokes claim",!desktopMouseSourceCurrent(offered) && !nativeDesktopMouseClaimOutput());
                    g_powerGeneration=3;
                    ++g_sharedPowerSuspendSerial;
                    verify("suspend revokes queued frame",!desktopMouseSourceCurrent(offered) && !nativeDesktopMouseClaimOutput());
                    --g_sharedPowerSuspendSerial;
                    verify("unpaid visibility denies JoyXoff",!desktopMouseJoyLaunchAllowed());
                    if(board==1) {
                        // A true ordinary UI demand can arrive during a mouse
                        // click. No gap, second hide or remaining click authority.
                        const auto n=snapshots;
                        nativeDesktopMouseReturn();
                        Sleep(80);emit();fg::observe(rev,true,GetTickCount64());fg::maintain();
                        verify("same Sony UI takes verified hide without gap",fg::outstanding && fg::lease.confirmed &&
                            !fg::lease.mouse && !desk::owing && state.hidden.size()==2 && mutations==before+1 &&
                            snapshots==n+1 && fg::lease.revision==rev && !desktopMouseSourceCurrent(offered));
                        fg::withdraw();
                    }
                    if(board==0) {
                        fg::lease.checkAt=0;state.cloaking=false;
                        Sleep(80);emit();fg::maintain();
                        verify("readback loss revokes and returns without a repeated hide",!desktopMouseSourceCurrent(offered) &&
                            !nativeDesktopMouseClaimOutput() && !fg::outstanding && !desk::preferred() && mutations==before+2);
                        state.cloaking=true;
                    }
                    sd::publishedRevision=0;
                    verify("disconnect invalidates queued frame",!desktopMouseSourceCurrent(offered) && !nativeDesktopMouseClaimOutput());
                    verify("held release exactly once",mapper.reset(send) && mapper.reset(send) && events.size()==2 &&
                        events.back().kind==dm::Event::Up && events.back().action==dm::LeftClick);
                    g_desktopMouseFeeding=false;g_desktopMousePower={};g_desktopMouseContext={};
                    nativeDesktopMouseReturn();fg::maintain();
                    verify("confirmed return preserves other hidden records",!fg::outstanding && !desk::owing && !desk::pending.load() &&
                        mutations==before+2 && state.hidden==foreign && !fspath::exists(fg::Marker::path()));
                    sd::publishedRevision=rev;bytes[5]=8;emit();
                    if(board==2) {
                        fg::lease.lastAttempt=0;
                        state.hidden.push_back(U2W(dualId.deviceInstanceId));
                        verify("fresh request before hidden status known",desk::begin(rev));
                        Sleep(80);emit();fg::maintain();
                        verify("third-party hide never becomes a desktop grant",!desk::owing && !desk::preferred() &&
                            !fg::outstanding && !nativeDesktopMouseClaimOutput() && mutations==before+2 && state.hidden.size()==2);
                        nativeDesktopMouseReturn();state.hidden=foreign;
                        fg::lease.lastAttempt=0;Sleep(80);emit();
                        verify("second mouse session starts without stale grant",desk::begin(rev) && !nativeDesktopMouseClaimOutput());
                        fg::maintain();
                        const auto k=mutations;
                        state.inverseRaw="on";Sleep(80);emit();fg::observe(rev,true,GetTickCount64());
                        fg::maintain();
                        verify("changed visibility cannot transfer to UI",k==before+3 && mutations==before+4 &&
                            !desk::owing && !fg::outstanding && state.hidden==foreign && !nativeDesktopMouseClaimOutput());
                        fg::withdraw();nativeDesktopMouseReturn();state.inverseRaw="off";
                    }
                }
                g_machineIdentity=machine;g_externalPriorityPolicyEnabled=priority;
                g_desktopMouseBackendSelected=backend;g_mousePolicyMode=mode;
            }
            // Real foreground owner and marker with the existing visibility
            // seam. Only the physical collection is replaced by a local pipe.
            {
                namespace sr=ymcc::sonydual::reader;
                using Mutation=InputHostVirtualIntentMutation;
                const auto savedClock=g_gpdPreHostFixtureTick;
                const auto prior=sd::last;
                const auto priorSequence=sd::rawSequence;
                const auto previousId=sd::identity;
                const auto previousPin=sr::state.pin;
                const auto previousSessions=sr::completedSessions.load();
                const auto priorPublished=sd::publishedRevision.load();
                const auto priorAvailable=sd::available.load();
                const auto priorLight=Mutation::lightRevision.load();
                const auto committed=fg::disabledCommits.load();
                const auto originalVisibility=g_msiNativeForegroundTestIo.visibility;
                const auto priorMask=g_externalPrioritySourceMask.exchange(0);
                const auto priorPriority=g_externalPriorityPolicyEnabled.exchange(true);
                g_gpdPreHostFixtureTick=GetTickCount64()+2000;
                unsigned caseId=0;
                for(unsigned pid:{0x05c4u,0x09ccu,0x0ce6u,0x0df2u})for(bool bt:{false,true}){
                    ++caseId;
                    const auto tag="Dual OFF "+std::to_string(pid)+(bt?" BT ":" USB ");
                    auto verify=[&](const char* label,bool ok){check((tag+label).c_str(),ok);};
                    auto id=dualId;id.productId=static_cast<USHORT>(pid);
                    id.dualLink=bt?sd::Link::bluetooth:sd::Link::usb;
                    char family[48]{};
                    sprintf_s(family,bt?"_VID&0002054C_PID&%04X":"VID_054C&PID_%04X",pid);
                    id.deviceInstanceId=std::string(bt?"HID\\{00001124-0000-1000-8000-00805F9B34FB}":"HID\\")+family+"\\A";
                    id.baseContainerDeviceInstanceId=std::string(bt?"BTHENUM\\{00001124-0000-1000-8000-00805F9B34FB}":"USB\\")+family+"\\A";
                    g_msiNativeForegroundTestIo.visibility=[&](const std::wstring& path,bool hide) {
                        if(path!=U2W(id.deviceInstanceId))return false;
                        ++mutations;
                        if(hide)state.hidden.push_back(path);else std::erase(state.hidden,path);
                        return true;
                    };
                    // Existing worker, visibility leaves only. A first query that returned no
                    // snapshot must not exclude this pad until the UI closes. Negative readbacks,
                    // attempts that reached a write, and stale tickets are different cases.
                    for(const std::string fault:{"recovered","unavailable","inverse","off","unlisted","foreign",
                            "hidden-later","failed-write","light","intent","policy","expired","left","left-in-query","busy-query"}) {
                        if(fault!="recovered" && (pid!=0x0ce6u || !bt))continue;
                        const auto savedSnapshot=g_msiNativeForegroundTestIo.snapshot;
                        const auto savedWrite=g_msiNativeForegroundTestIo.visibility;
                        auto test=[&](const char* label,bool ok){
                            check((tag+"first snapshot "+fault+" "+label).c_str(),ok);
                        };
                        const auto savedState=state;
                        const auto priorPolicy=g_externalPriorityRevision.load();
                        const auto oldIntent=g_inputHostVirtualIntentRevision.load();
                        const auto oldLight=Mutation::lightRevision.load();
                        unsigned queries=0,writes=0;
                        const auto hidden=U2W(id.deviceInstanceId);
                        const bool known=fault=="inverse" || fault=="off" || fault=="unlisted" || fault=="foreign";
                        const bool writeFailed=fault=="failed-write";
                        g_msiNativeForegroundTestIo.snapshot=[&](HidHideVisibilitySnapshot& out) {
                            ++queries;out=state;
                            if(queries==1 && known) {
                                if(fault=="inverse")out.inverseRaw="on";
                                if(fault=="off")out.cloaking=false;
                                if(fault=="unlisted")out.applications.clear();
                                if(fault=="foreign")out.hidden.push_back(hidden);
                                return true;
                            }
                            if(queries==1 && !writeFailed){
                                if(fault=="busy-query")g_gpdPreHostFixtureTick+=220;
                                out={};return false;
                            }
                            if(queries==2 && fault=="unavailable"){out={};return false;}
                            if(queries==2 && fault=="hidden-later")out.hidden.push_back(hidden);
                            if(queries==2 && fault=="left-in-query")fg::withdraw();
                            return true;
                        };
                        g_msiNativeForegroundTestIo.visibility=[&](const std::wstring& path,bool hide){
                            ++writes;
                            if(path!=hidden || writeFailed)return false;
                            if(hide)state.hidden.push_back(path);else std::erase(state.hidden,path);
                            return true;
                        };
                        g_gpdPreHostFixtureTick+=2200;
                        sd::last=prior;sd::identity=id;sd::last.pid=pid;sd::last.link=id.dualLink;
                        sd::last.device=raw->header.hDevice;sd::last.direct=false;sd::last.readOnly=0;
                        sd::last.generation=generation;sd::available=true;
                        const auto rev=sd::last.revision=10000+caseId;
                        sd::publishedRevision=rev;
                        auto beat=[&](unsigned delta,bool visible=true){
                            g_gpdPreHostFixtureTick+=delta;sd::last.tick=GetTickCount64();
                            fg::observe(rev,visible,GetTickCount64());fg::maintain();
                        };
                        beat(0);
                        test("no duty on initial refusal",queries==(writeFailed?2u:1u) && writes==(writeFailed?1u:0u) &&
                            !fg::outstanding && !fg::lease.owed && !fg::lease.confirmed && state.hidden==foreign &&
                            !fspath::exists(fg::Marker::path()));
                        for(unsigned i=0;i<9;++i)beat(100);
                        test("no early probe",queries==(writeFailed?2u:1u) && !fg::outstanding);
                        if(fault=="intent")g_inputHostVirtualIntentRevision+=2;
                        if(fault=="policy")++g_externalPriorityRevision;
                        if(fault=="light")++Mutation::lightRevision;
                        const bool left=fault=="left";
                        beat(fault=="expired"?1700:100,!left);
                        const bool ok=fault=="recovered" || fault=="busy-query";
                        const bool second=ok || fault=="unavailable" || fault=="hidden-later" || fault=="left-in-query";
                        const auto count=ok?3u:second || writeFailed?2u:1u;
                        test("only a fresh positive query may acquire",queries==count && writes==(ok || writeFailed?1u:0u) &&
                            bool(fg::outstanding)==ok && fg::lease.owed==ok && fg::lease.confirmed==ok &&
                            hidHideContainsPath(state.hidden,id.deviceInstanceId)==ok && fspath::exists(fg::Marker::path())==ok);
                        const bool withdrawn=left || fault=="left-in-query";
                        for(unsigned i=0;i<16;++i)beat(100,!withdrawn);
                        test("no retry loop or repeated write",queries==count && writes==(ok || writeFailed?1u:0u) &&
                            bool(fg::outstanding)==ok);
                        beat(100,false);
                        test("release only own collection",state.hidden==foreign && writes==(ok?2u:writeFailed?1u:0u) &&
                            !fg::lease.owed && !fg::outstanding && !fspath::exists(fg::Marker::path()));
                        g_externalPriorityRevision=priorPolicy;g_inputHostVirtualIntentRevision=oldIntent;
                        Mutation::lightRevision=oldLight;state=savedState;
                        g_msiNativeForegroundTestIo.snapshot=savedSnapshot;g_msiNativeForegroundTestIo.visibility=savedWrite;
                    }
                    const auto changes=mutations,reads=snapshots;
                    g_gpdPreHostFixtureTick+=2200;
                    sd::last=prior;sd::identity=id;sd::last.pid=pid;sd::last.link=id.dualLink;
                    sd::last.device=raw->header.hDevice;sd::last.direct=false;sd::last.readOnly=0;
                    sd::last.generation=generation;sd::last.tick=GetTickCount64();
                    const auto revision=sd::last.revision=500+caseId;
                    sd::available=true;sd::publishedRevision=revision;
                    fg::observe(revision,true,GetTickCount64());fg::maintain();
                    verify("owns initial collection",fg::lease.confirmed && fg::outstanding && mutations==changes+1 &&
                        state.hidden.size()==2 && snapshots==reads+2);
                    auto& r=sr::state;auto& io=r.io;
                    r.pin={};r.pin.raw=sd::last.device;r.pin.id=id;r.pin.power=3;r.pin.revision=revision;
                    r.pin.intent=g_inputHostVirtualIntentRevision.load();r.pin.generation=generation;
                    r.pin.sequence=sd::rawSequence;r.pin.publication=sd::last.publication;
                    const auto channel=std::wstring(L"\\\\.\\pipe\\YMCC.SonyOff.")+
                        std::to_wstring(GetCurrentProcessId())+L"."+std::to_wstring(caseId);
                    io.device=CreateNamedPipeW(channel.c_str(),PIPE_ACCESS_INBOUND|FILE_FLAG_FIRST_PIPE_INSTANCE|FILE_FLAG_OVERLAPPED,
                        PIPE_TYPE_BYTE|PIPE_READMODE_BYTE|PIPE_WAIT|PIPE_REJECT_REMOTE_CLIENTS,1,4096,4096,0,nullptr);
                    HANDLE feed=io.device==INVALID_HANDLE_VALUE?INVALID_HANDLE_VALUE:CreateFileW(channel.c_str(),
                        GENERIC_WRITE,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
                    io.ovEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);
                    const DWORD n=bt?78:64;
                    io.buf.resize(n);io.bound=feed!=INVALID_HANDLE_VALUE && io.ovEvent;
                    sr::work=true;r.floor=GetTickCount64();r.reports=0;sr::pump();
                    fg::lease.readerTried=true;sr::confirmUi(fg::lease.ordinary,id);
                    auto packet=[&](BYTE key) {
                        BYTE frame[78]{};frame[0]=1;
                        frame[1]=frame[2]=frame[3]=frame[4]=128;
                        frame[(bt||sd::ds4(pid))?5:8]=key;
                        DWORD written{};
                        return io.readPending && feed!=INVALID_HANDLE_VALUE && WriteFile(feed,frame,n,&written,nullptr) &&
                            written==n && WaitForSingleObject(io.ovEvent,1000)==WAIT_OBJECT_0;
                    };
                    auto step=[&](BYTE key) {
                        const bool ok=packet(key);g_gpdPreHostFixtureTick+=8;sr::pump();return ok;
                    };
                    verify("pending reader supplies initial UP",step(8) && r.pin.ordinary.revision==revision &&
                        sd::last.direct && !sd::last.pad.wButtons && r.reports==1);
                    const auto tick=sd::last.tick;
                    const auto oldIntent=r.pin.intent;
                    {
                        const Mutation edit(false);
                        verify("queued DOWN stays on original operation",packet(0x28));
                        sr::pump();
                        verify("no report and no cancellation while writing",r.reports==1 && sd::last.tick==tick &&
                            io.readPending && sr::work && !io.closing && !sd::last.pad.wButtons);
                        fg::disabledPublished();
                    }
                    g_gpdPreHostFixtureTick+=8;sr::pump();sr::pump();
                    verify("prior DOWN discarded through empty queue",io.readPending && sr::work && !r.pin.discardUntilPending &&
                        r.pin.intent==oldIntent+2 && r.reports==1 && !sd::last.pad.wButtons && sd::last.tick==tick);
                    verify("first fresh press reaches the same UI",step(0x28) && sd::last.revision==revision &&
                        sd::last.pad.wButtons==XINPUT_GAMEPAD_A && r.reports==2);
                    verify("fresh release reaches the same UI",step(8) && !sd::last.pad.wButtons && r.reports==3);
                    for(int i=0;i<6;++i)step(8);
                    fg::observe(revision,true,GetTickCount64());fg::maintain();
                    verify("no hide churn and no extra query",fg::outstanding && fg::lease.confirmed && fg::lease.settingsKept==1 &&
                        fg::lease.intent==oldIntent+2 && snapshots==reads+2 && mutations==changes+1 && state.hidden.size()==2);
                    const auto stamp=r.pin.ordinary;
                    const auto deny=[&]{return stamp.check(revision,oldIntent+2,GetTickCount64())==fg::Continuation::retire;};
                    ++g_externalPriorityRevision;verify("policy change rejected",deny());--g_externalPriorityRevision;
                    ++g_sharedPowerSuspendSerial;verify("suspend rejected",deny());--g_sharedPowerSuspendSerial;
                    g_externalPrioritySourceMask=1;verify("external Xbox owner rejected",deny());g_externalPrioritySourceMask=0;
                    g_controllerFrontendIsolationEnabled=false;verify("isolation off rejected",deny());g_controllerFrontendIsolationEnabled=true;
                    fg::withdraw();verify("Steam light or UI return rejected",deny());fg::observe(revision,true,GetTickCount64());
                    verify("wrong revision rejected",stamp.check(revision+1,oldIntent+2,GetTickCount64())==fg::Continuation::retire);
                    verify("expired heartbeat rejected",stamp.check(revision,oldIntent+2,GetTickCount64()+351)==fg::Continuation::retire);
                    if(caseId==1){const Mutation interrupted(false);}
                    if(caseId==2){const Mutation nested(false);const Mutation inner(false);fg::disabledPublished();}
                    if(caseId==3){const Mutation malformed(true);}
                    if(caseId==4){const Mutation enabled(true);}
                    if(caseId==5){const Mutation reset;}
                    if(caseId==6){const Mutation off(false);fg::disabledPublished();fg::withdraw();}
                    if(caseId==7){const Mutation off(false);fg::disabledPublished();g_gpdPreHostFixtureTick+=51;}
                    if(caseId==8){const Mutation off(false);fg::disabledPublished();sr::removed(sd::last.device);}
                    sr::pump();
                    if(io.closing && io.ovEvent){WaitForSingleObject(io.ovEvent,1000);sr::pump();}
                    verify("interrupted or retired writer cannot rescue reader",!sr::work && !io.readPending &&
                        io.device==INVALID_HANDLE_VALUE && !sd::publishedRevision);
                    if(feed!=INVALID_HANDLE_VALUE)CloseHandle(feed);
                    fg::withdraw();fg::maintain();
                    verify("exactly one return with unrelated hidden records intact",!fg::outstanding &&
                        !fg::lease.owed && mutations==changes+2 && state.hidden==foreign &&
                        snapshots==reads+4 && !fspath::exists(fg::Marker::path()));
                }
                // A short RawInput return can cancel an already productive hidden
                // reader and then go quiet again without changing HID generation.
                const auto savedProcess=g_inputHostProcess;
                const auto savedEpoch=g_inputHostEpoch;
                const auto savedMirror=g_inputHostEpochMirror.load();
                const auto savedRun=g_inputHostRunId;
                const auto savedPrepared=g_inputHostPrepared,savedNeutral=g_inputHostNeutralized;
                const auto savedMatch=g_inputHostRequestedPersonaMatchesBound.load();
                const auto savedJournal=g_hidHideVisibilityJournal;
                const auto savedSnapshot=g_msiNativeForegroundTestIo.snapshot;
                const auto savedLease=sd::lease;
                const auto savedHost=sd::host.load(),savedVirtual=sd::virtualRevision.load();
                const bool savedVerified=sd::visibilityVerified.load();
                const auto yieldMachine=g_machineIdentity;
                const auto yieldMode=g_mousePolicyMode.load();
                const auto yieldBackend=g_desktopMouseBackendSelected.load();
                for(unsigned fault=0;fault<=8;++fault)
                for(unsigned pid:{0x05c4u,0x09ccu,0x0ce6u,0x0df2u})for(bool bt:{false,true})for(int lane=0;lane<5;++lane){
                    const bool hosted=lane==1,mouse=lane>=2;
                    if(hosted && sd::ds4(pid))continue;
                    if(fault && (pid!=0x0ce6u || (mouse && (fault!=2 || !bt))))continue;
                    if(mouse){
                        g_mousePolicyMode=2;g_desktopMouseBackendSelected=true;
                        g_machineIdentity.resolved=true;
                        g_machineIdentity.family=lane==2?YmccFamily::AsusRogAllyXClassic:lane==3?YmccFamily::Gpd:YmccFamily::MsiClaw;
                        g_machineIdentity.product=lane==2?"RC72LA":lane==3?"G1618-05":"MS-1T91";
                        g_machineIdentity.manufacturer=lane==2?"ASUSTeK COMPUTER INC.":lane==3?"GPD":"MICRO-STAR INTERNATIONAL CO., LTD.";
                        g_machineIdentity.deviceClass=lane==2?"HandheldCompanion.Devices.ROGAllyX":
                            lane==3?"HandheldCompanion.Devices.GPDWin5":"HandheldCompanion.Devices.Claw";
                    }
                    const auto tag="Dual yield "+std::to_string(pid)+(bt?" BT ":" USB ")+
                        (mouse?"mouse "+g_machineIdentity.product+" ":hosted?"Edge ":"UI ")+
                        (fault?"fault-"+std::to_string(fault)+" ":"");
                    auto verify=[&](const char* label,bool ok){check((tag+label).c_str(),ok);};
                    auto id=dualId;id.productId=static_cast<USHORT>(pid);id.dualLink=bt?L::bluetooth:L::usb;
                    char family[48]{};
                    sprintf_s(family,bt?"_VID&0002054C_PID&%04X":"VID_054C&PID_%04X",pid);
                    id.deviceInstanceId=std::string(bt?"HID\\{00001124-0000-1000-8000-00805F9B34FB}":"HID\\")+family+"\\A";
                    id.baseContainerDeviceInstanceId=std::string(bt?"BTHENUM\\{00001124-0000-1000-8000-00805F9B34FB}":"USB\\")+family+"\\A";
                    const auto revision=uint64_t(800+(++caseId));
                    const auto epoch=hosted?revision+1000:0;
                    const auto changes=mutations;
                    g_gpdPreHostFixtureTick+=2200;
                    sd::last=prior;sd::identity=id;sd::last.pid=pid;sd::last.link=id.dualLink;
                    sd::last.device=raw->header.hDevice;sd::last.direct=false;sd::last.readOnly=0;
                    sd::last.generation=generation;sd::last.tick=GetTickCount64();sd::last.revision=revision;
                    sd::available=true;sd::publishedRevision=revision;
                    state.hidden=foreign;
                    g_msiNativeForegroundTestIo.visibility=[&](const std::wstring& path,bool hide) {
                        if(hosted || path!=U2W(id.deviceInstanceId))return false;
                        ++mutations;
                        if(hide)state.hidden.push_back(path);else std::erase(state.hidden,path);
                        return true;
                    };
                    if(hosted) {
                        g_inputHostEpoch=epoch;g_inputHostEpochMirror=epoch;g_inputHostProcess=HANDLE(raw);
                        g_inputHostPrepared=true;g_inputHostNeutralized=true;g_inputHostRequestedPersonaMatchesBound=true;
                        g_inputHostRunId="sony-yield";sd::lease={id,3,g_inputHostVirtualIntentRevision.load(),0};
                        sd::host=epoch;sd::visibilityVerified=true;
                        auto& j=g_hidHideVisibilityJournal;
                        j={};j.active=true;j.physical=id;j.physicalSources={id};j.transactionId=g_inputHostRunId;
                        j.hiddenByUs={U2W(id.deviceInstanceId),U2W(id.baseContainerDeviceInstanceId)};
                        state.hidden=j.hiddenByUs;
                    }
                    unsigned probes=0,opens=0;
                    auto& r=sr::state;auto& io=r.io;
                    HANDLE feed=INVALID_HANDLE_VALUE;
                    const DWORD n=bt?78:64;
                    sr::testPipe=[&](sr::Pin pin){
                        if(sr::work || !pin.current() || !pin.owner() || !sd::same(id,pin.id) ||
                           pin.epoch!=epoch || pin.revision!=revision || !oemHidReadCanBind(io,sr::name))return false;
                        ++opens;
                        const auto channel=std::wstring(L"\\\\.\\pipe\\YMCC.SonyYield.")+
                            std::to_wstring(GetCurrentProcessId())+L"."+std::to_wstring(caseId)+L"."+std::to_wstring(opens);
                        io.device=CreateNamedPipeW(channel.c_str(),PIPE_ACCESS_INBOUND|FILE_FLAG_FIRST_PIPE_INSTANCE|FILE_FLAG_OVERLAPPED,
                            PIPE_TYPE_BYTE|PIPE_READMODE_BYTE|PIPE_WAIT|PIPE_REJECT_REMOTE_CLIENTS,1,4096,4096,0,nullptr);
                        feed=io.device==INVALID_HANDLE_VALUE?INVALID_HANDLE_VALUE:CreateFileW(channel.c_str(),
                            GENERIC_WRITE,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
                        io.ovEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);
                        io.buf.resize(n);io.bound=feed!=INVALID_HANDLE_VALUE && io.ovEvent;
                        r.pin=std::move(pin);r.floor=r.opened=GetTickCount64();r.reports=0;sr::work=true;
                        return io.bound;
                    };
                    auto injectUp=[&]{
                        alignas(RAWINPUT) BYTE rawData[offsetof(RAWINPUT,data.hid.bRawData)+78]{};
                        auto* sample=reinterpret_cast<RAWINPUT*>(rawData);
                        sample->header=raw->header;sample->header.dwSize=sizeof(rawData);
                        sample->data.hid.dwCount=1;sample->data.hid.dwSizeHid=n;
                        auto* row=sample->data.hid.bRawData;
                        row[0]=1;row[1]=row[2]=row[3]=row[4]=128;row[bt||sd::ds4(pid)?5:8]=8;
                        if(!bt && !sd::ds4(pid))row[33]=row[37]=0x80;
                        sd::capture(sample->header.hDevice,id,sample,sizeof(rawData),generation,DWORD(GetTickCount64()));
                    };
                    bool crossing=false;
                    auto readback=[&](HidHideVisibilitySnapshot& s){
                        ++probes;s=state;
                        if(crossing){
                            crossing=false;
                            if(fault==1)injectUp();
                            if(fault==2)s.applications.clear();
                            if(fault==3)++g_externalPriorityRevision;
                            if(fault==4)g_gpdPreHostFixtureTick+=200;
                            if(fault==5)++g_hidResolveCacheGeneration;
                        }
                        return true;
                    };
                    g_msiNativeForegroundTestIo.snapshot=readback;
                    auto worker=[&](int elapsed){
                        g_gpdPreHostFixtureTick+=elapsed;
                        if(hosted)sd::maintainReaderWith(readback);
                        else {fg::observe(revision,!mouse,GetTickCount64());fg::maintain();}
                        sr::pump();
                    };
                    bool invalidContacts=false;
                    BYTE gripMask=0,gripPressure=0,padClick=0;
                    auto queue=[&](BYTE key){
                        BYTE row[78]{};row[0]=1;row[1]=row[2]=row[3]=row[4]=128;
                        row[bt||sd::ds4(pid)?5:8]=key;
                        row[bt||sd::ds4(pid)?6:9]=gripMask;
                        row[bt||sd::ds4(pid)?7:10]=padClick;
                        row[bt||sd::ds4(pid)?8:5]=gripPressure;
                        if(!bt && !sd::ds4(pid) && !invalidContacts)row[33]=row[37]=0x80;
                        DWORD written{};
                        return io.readPending && feed!=INVALID_HANDLE_VALUE && WriteFile(feed,row,n,&written,nullptr) &&
                            written==n && WaitForSingleObject(io.ovEvent,1000)==WAIT_OBJECT_0;
                    };
                    auto step=[&](BYTE key){
                        const bool sent=queue(key);g_gpdPreHostFixtureTick+=8;sr::pump();return sent;
                    };
                    auto handback=[&]{
                        const bool sent=queue(0x28);
                        g_gpdPreHostFixtureTick+=8;
                        injectUp();
                        sr::pump();
                        if(io.closing && io.ovEvent){WaitForSingleObject(io.ovEvent,1000);sr::pump();}
                        if(feed!=INVALID_HANDLE_VALUE){CloseHandle(feed);feed=INVALID_HANDLE_VALUE;}
                        return sent && !sr::work && !io.readPending && !sd::last.direct && !sd::last.pad.wButtons &&
                            sd::last.device==raw->header.hDevice && sd::last.revision==revision;
                    };
                    if(mouse)verify("requires fresh isolated source",sd::desktop::begin(revision) && !nativeDesktopMouseClaimOutput());
                    worker(0);worker(70);
                    if(fault==6)verify("no successful direct sample",opens==1 && io.readPending && !r.reports);
                    else verify("exact initial direct reader",opens==1 && io.readPending && step(0x28) &&
                        sd::last.direct && sd::last.pad.wButtons==XINPUT_GAMEPAD_A);
                    verify("Raw UP retires pending direct DOWN",handback());
                    const auto observations=probes;
                    const auto originalMouse=fg::lease.mouse;
                    worker(20);
                    verify("no eager reopening",opens==1 && !sr::work && probes==observations);
                    if(fault==7)sr::stop();
                    crossing=true;
                    worker(fault==8?260:60);
                    if(fault==3 && !crossing)--g_externalPriorityRevision;
                    if(fault==5 && !crossing)--g_hidResolveCacheGeneration;
                    const bool recovered=opens==2 && probes==observations+1 && sr::work && io.readPending;
                    if(fault) {
                        verify("no re-open on crossed proof or invalid history",opens==1 && !sr::work &&
                            ((fault<=5 && !crossing) || (fault>=6 && (hosted?probes==observations:true))));
                        crossing=false;
                        worker(70);
                        verify("failed proof cannot replay",opens==1 && !sr::work);
                    } else verify("second silence rechecks visibility and restores same reader",recovered);
                    if(!fault && recovered) {
                        verify("held key cannot restart shortcut",step(0x28) && !sd::last.direct && !sd::last.pad.wButtons && !r.reports);
                        if(!bt && !sd::ds4(pid)) {
                            invalidContacts=true;
                            verify("invalid contact pair cannot serve as neutral",step(8) && !sd::last.direct && !r.reports);
                            invalidContacts=false;
                        }
                        gripMask=4;gripPressure=1;
                        verify("grip partial L2 cannot end handback",step(8) && r.pin.needNeutral && !r.reports && !sd::last.direct);
                        gripMask=8;gripPressure=0;
                        verify("grip digital R2 at zero cannot end handback",step(8) && r.pin.needNeutral && !r.reports && !sd::last.direct);
                        gripMask=0;padClick=2;
                        verify("pad-click held cannot end handback",step(8) && r.pin.needNeutral && !r.reports && !sd::last.direct);
                        padClick=0;
                        verify("new UP followed by fresh action",step(8) && sd::last.direct && !sd::last.pad.wButtons &&
                            step(0x48) && sd::last.pad.wButtons==XINPUT_GAMEPAD_B);
                        if(mouse)verify("same mouse lease proves the resumed input",originalMouse && fg::lease.mouse==originalMouse &&
                            sd::desktop::owing && nativeDesktopMouseClaimOutput() && sd::desktop::allows(true,revision) &&
                            !sd::desktop::allows(false,revision));
                        verify("second return still drops queued DOWN",handback());
                        const auto count=probes;
                        worker(75);worker(75);
                        verify("no open loop",opens==2 && probes==count && !sr::work);
                    }
                    sr::testPipe={};
                    if(hosted) {
                        sr::stop();
                        sd::lease=savedLease;sd::host=savedHost;sd::visibilityVerified=savedVerified;
                        sd::virtualRevision=savedVirtual;g_inputHostProcess=savedProcess;
                        g_inputHostPrepared=savedPrepared;g_inputHostNeutralized=savedNeutral;
                        g_inputHostRequestedPersonaMatchesBound=savedMatch;g_inputHostEpoch=savedEpoch;
                        g_inputHostEpochMirror=savedMirror;g_inputHostRunId=savedRun;
                        g_hidHideVisibilityJournal=savedJournal;state.hidden=foreign;
                    } else {
                        if(mouse)nativeDesktopMouseReturn();
                        fg::withdraw();fg::maintain();
                    }
                    if(mouse){
                        verify("no mouse authority after return",!sd::desktop::owing && !sd::desktop::pending.load() &&
                            !nativeDesktopMouseClaimOutput());
                        g_machineIdentity=yieldMachine;g_mousePolicyMode=yieldMode;g_desktopMouseBackendSelected=yieldBackend;
                    }
                    if(feed!=INVALID_HANDLE_VALUE)CloseHandle(feed);
                    verify("no re-hide, original owner returned",mutations==changes+(hosted?0:2) && state.hidden==foreign &&
                        !fg::outstanding && !fg::lease.owed && !sr::work && !io.closing && io.device==INVALID_HANDLE_VALUE);
                    g_msiNativeForegroundTestIo.snapshot=savedSnapshot;
                }
                sr::state.pin=previousPin;sr::completedSessions=previousSessions;
                g_msiNativeForegroundTestIo.visibility=originalVisibility;
                sd::rawSequence=priorSequence;sd::identity=previousId;sd::last=prior;sd::available=priorAvailable;sd::publishedRevision=priorPublished;
                g_inputHostVirtualIntentRevision=intent;Mutation::lightRevision=priorLight;fg::disabledCommits=committed;
                g_externalPrioritySourceMask=priorMask;g_externalPriorityPolicyEnabled=priorPriority;
                g_gpdPreHostFixtureTick=savedClock;
            }
            g_msiNativeForegroundTestIo=oldIo;g_realStickTest.virtualTargetPersona=oldPersona;
            g_realStickTest.virtualTargetEnabled=oldVirtual;g_controllerFrontendIsolationEnabled=oldEnable;
            g_inputCaptureStop=oldStop;
            emit();
            sd::Frame dual=sd::last;
            check("Dual actual presentation model names",std::string_view(sd::model(dual.pid))=="DualSense" &&
                std::string_view(sd::model(0x0df2))=="DualSense Edge" && std::string_view(sd::model(0x09cc))=="DualShock 4");
            ymcc::DefaultSummonHold hold;
            unsigned dispatches=0;
            auto update=[&](uint64_t tick,const sd::Frame* f,uint64_t ordinary){
                hold.update(tick,{3,sd::summonContinuity(f,ordinary),1,1,1,0},[&]{++dispatches;return true;});
            };
            update(1,&dual,15);update(200,&dual,90);update(251,&dual,130);update(500,&dual,200);
            check("Dual LB+RB completes once across disconnected XInput reads",dispatches==1);
            hold.release();update(550,&dual,1);++dual.revision;update(810,&dual,1);
            check("Dual LB+RB cancelled on Sony replacement",dispatches==1);
            hold.release();update(900,nullptr,20);update(1200,nullptr,21);
            check("Dual ordinary XInput source change still cancels hold",dispatches==1);
        }
        const auto oldHost=g_inputHostEpochMirror.exchange(72);
        sd::lease=owner;sd::visibilityVerified=true;sd::host=72;
        sd::feedback::Pending pending;
        sd::Effects right{};right.mask=4;right.data[0]=0x21;
        right.data[1]=0x10;right.rumble=true;right.left=90;right.right=70;
        pending.merge(right);
        sd::Effects left{};left.mask=8;left.data[11]=0x26;
        pending.merge(left);
        const auto packetOut=sd::encodeEffects(0x0ce6,sd::Link::bluetooth,78,3,pending.next);
        check("Dual coalesced rumble and independent trigger output",packetOut.size==78 &&
            packetOut.bytes[3]==15 && packetOut.bytes[5]==70 && packetOut.bytes[6]==90 &&
            packetOut.bytes[13]==0x21 && packetOut.bytes[24]==0x26);
        pending.issued();
        sd::feedback::Writer simulated;
        simulated.state=pending;simulated.lastLive=500;
        check("Dual missing ACK expires even with no new SUBMIT_FRAME",!simulated.expired(600) &&
            simulated.expired(601) && simulated.needsRelease(601));
        simulated.state={};
        check("Dual idle has no actuator debt",!simulated.needsRelease(601));
        pending.clearOutput();
        const auto resetOut=sd::encodeEffects(0x0df2,sd::Link::usb,48,0,pending.next);
        check("Dual neutral resets owned sides and rumble only",resetOut.size==48 && resetOut.bytes[1]==15 &&
            !resetOut.bytes[3] && !resetOut.bytes[4] && resetOut.bytes[11]==5 && resetOut.bytes[22]==5);
        pending.issued();pending.clearOutput();
        check("Dual no repeated stop after release",!pending.dirty());
        right.data[0]=0xff;pending.merge(right);
        check("Dual invalid effects map to side release",pending.next.data[0]==5 && !pending.next.data[1]);
        {
            // Device leaf only is synthetic. Exercise the identical raw and direct
            // decoders, typed wire serializer and the actual Sony lease gate.
            const auto savedId=sd::identity;
            const auto savedFrame=sd::last;
            const auto savedV=sd::virtualRevision.load(),savedP=sd::publishedRevision.load();
            const auto savedSequence=sd::rawSequence;
            const auto savedBound=g_inputHostBoundPersona;
            const auto savedNonce=g_inputHostStartupNonce,savedRun=g_inputHostRunId;
            const auto savedEpoch=g_inputHostEpoch,savedHostPower=g_inputHostBoundPowerGeneration;
            g_inputHostBoundPersona="dualsense-edge";g_inputHostStartupNonce="fixture-sony-touch-20261224";
            g_inputHostRunId="sony-wire-fixture";g_inputHostEpoch=72;g_inputHostBoundPowerGeneration=3;
            std::ofstream motionFixture(fspath::path(g_yemanccDataDir)/L"sony-motion-frames.jsonl");
            unsigned motionFrames{};
            std::ofstream fixture(fspath::path(g_yemanccDataDir)/L"sony-surface-frames.jsonl");
            unsigned frames=0;
            for(unsigned product:{0x0ce6u,0x0df2u})for(bool bt:{false,true}) {
                const auto label=std::string("Dual surface ")+(bt?"BT ":"USB ")+std::to_string(product)+" ";
                auto need=[&](const char* name,bool ok){check((label+name).c_str(),ok);};
                const auto link=bt?L::bluetooth:L::usb;
                const unsigned n=bt?78:64;
                auto physical=dualId;
                physical.productId=static_cast<USHORT>(product);physical.dualLink=link;
                physical.sourcePath=label;
                raw->data.hid.dwSizeHid=n;
                memset(bytes,0,78);bytes[0]=bt?0x31:1;
                auto* a=bytes+(bt?2:1);
                a[0]=a[1]=a[2]=a[3]=128;a[7]=8;
                auto point=[&](unsigned offset,int id,int x,int y) {
                    a[offset]=static_cast<BYTE>(id);a[offset+1]=static_cast<BYTE>(x);
                    a[offset+2]=static_cast<BYTE>((x>>8)|((y&15)<<4));a[offset+3]=static_cast<BYTE>(y>>4);
                };
                auto seal=[&]{if(bt){auto crc=sd::inputCrc(bytes);memcpy(bytes+74,&crc,4);}};
                auto capture=[&]{seal();sd::capture(raw->header.hDevice,physical,raw,sizeof(packet),generation,GetTickCount());};
                auto inactive=[&]{a[9]=0;point(32,0x81,4095,4095);point(36,0x82,4095,4095);capture();};
                auto active=[&]{a[9]=0xf6;point(32,1,151,899);point(36,2,1919,0);capture();};
                inactive();
                sd::lease.id=physical;
                sd::Frame f;
                need("neutral raw read",sd::read(f) && f.surface.full && f.surface.validContacts && !f.surface.touching());
                sd::SurfaceGate filter;
                {
                    // Physical pressure is not UI trigger state. Keep the
                    // canonical deadzone and test the actual Edge wire fields.
                    const auto oldStop=g_inputCaptureStop.exchange(false);
                    const auto oldMatch=g_inputHostRequestedPersonaMatchesBound.exchange(true);
                    const auto oldClock=g_gpdPreHostFixtureTick;
                    g_gpdPreHostFixtureTick=f.tick;
                    for(unsigned layout=0;layout<(bt?3u:1u);++layout) {
                        const auto prefix="Dual pressure "+std::to_string(product)+(bt?" BT ":" USB ")+std::to_string(layout)+" ";
                        auto verify=[&](const char* text,bool ok){check((prefix+text).c_str(),ok);};
                        InputCaptureGamepadSnapshot src{};
                        src.live=true;src.primarySlot=4;src.inputSource="sony-dual-hid";
                        src.readPowerGeneration=3;src.readTopologyGeneration=5;src.readIdentityGeneration=7;
                        src.readContextStable=true;src.readAttemptSequence=14;src.sonyRevision=f.revision;
                        src.readStartedTick=src.readCompletedTick=f.tick;
                        InputFrameSubmission input;
                        input.ticket={72,3,intent,false};input.physicalSourceAdmitted=true;
                        input.sample=inputHostFrameSubmissionSample(&src);
                        sd::TriggerGate guard;
                        const auto make=[&](BYTE left,BYTE right,unsigned pressed) {
                            BYTE report[78]{};
                            report[0]=bt && !layout?0x31:1;
                            BYTE* body=report+(bt && !layout?2:1);
                            body[0]=body[1]=body[2]=body[3]=128;body[layout?4:7]=8;
                            body[layout?5:8]=BYTE(pressed);
                            body[layout?7:4]=left;body[layout?8:5]=right;
                            if(!layout){body[32]=body[36]=0x80;}
                            if(bt && !layout){auto crc=sd::inputCrc(report);memcpy(report+74,&crc,4);}
                            XINPUT_GAMEPAD current{};
                            if(!sd::decode(product,link,report,layout==1?10:n,current,&src.sonySurface))
                                throw std::runtime_error("invalid pressure fixture");
                            src.pad=inputCanonicalizeGamepad(current);
                        };
                        const auto apply=[&](bool ready=true,bool editLeft=false,bool editRight=false,
                                             std::string_view persona="dualsense-edge",uint64_t age=0){
                            FocusFrameContent out{};
                            out.rawLtByte=src.pad.bLeftTrigger;out.rawRtByte=src.pad.bRightTrigger;
                            out.ltRaw=out.lt=out.rawLtByte/255.f;out.rtRaw=out.rt=out.rawRtByte/255.f;
                            guard.merge(input,&src,persona,ready,f.tick+age,editLeft,editRight,out);
                            return out;
                        };
                        const auto clean=[](const FocusFrameContent& c){return !c.rawLtByte && !c.rawRtByte && !c.ltRaw && !c.rtRaw;};
                        const auto arm=[&]{make(0,0,0);apply();};
                        make(11,9,12);
                        verify("held on attach",clean(apply()));
                        make(0,8,8);apply();make(11,9,12);
                        auto out=apply();
                        verify("sides release independently",out.rawLtByte==11 && !out.rawRtByte && !out.lt && !out.rt);
                        arm();
                        bool roundtrip=true,canonical=true;
                        for(int l=0;l<256;++l) {
                            const int r=255-l;
                            make(BYTE(l),BYTE(r),(l?4:0)|(r?8:0));
                            auto c=apply();
                            roundtrip&=c.rawLtByte==l && c.rawRtByte==r && std::lround(c.ltRaw*255)==l && std::lround(c.rtRaw*255)==r;
                            canonical&=src.pad.bLeftTrigger==(l<=30?0:l) && src.pad.bRightTrigger==(r<=30?0:r) &&
                                c.lt==src.pad.bLeftTrigger/255.f && c.rt==src.pad.bRightTrigger/255.f;
                        }
                        verify("all paired analog levels",roundtrip);
                        verify("UI and canonical thresholds stay intact",canonical);
                        make(23,30,0);verify("no press bit no low signal",clean(apply()));
                        make(23,30,12);out=apply(true,true);
                        verify("calibrated side untouched",!out.rawLtByte && out.rawRtByte==30);
                        verify("unblocked opposite side remains valid",!apply().rawLtByte);
                        arm();make(13,23,12);
                        verify("transport revoked and held on return",clean(apply(false))&&clean(apply()));
                        arm();make(13,23,12);input.ticket.neutral=true;
                        verify("semantic neutral",clean(apply()));input.ticket.neutral=false;
                        verify("no cached press on return",clean(apply()));
                        arm();make(13,23,12);++src.readAttemptSequence;
                        verify("different read denied",clean(apply()));--src.readAttemptSequence;
                        arm();make(13,23,12);
                        verify("expired read denied",clean(apply(true,false,false,"dualsense-edge",51)));
                        arm();make(13,23,12);
                        verify("other persona denied",clean(apply(true,false,false,"elite")));
                        arm();make(13,23,12);++input.ticket.intent;
                        verify("different intent denied",clean(apply()));--input.ticket.intent;
                        arm();make(13,23,12);src.connectedMask=1;
                        verify("no borrowing Xbox slot",clean(apply()));src.connectedMask=0;
                        arm();make(13,23,12);input.sourceNeutralized=true;
                        verify("source retired",clean(apply()));input.sourceNeutralized=false;
                        arm();make(13,23,12);src.sonySurface.triggers.known=false;
                        verify("no data does not restore old values",clean(apply()));
                        arm();make(0,0,12);verify("no invented pressure",clean(apply()));
                    }
                    sd::Surface other{};XINPUT_GAMEPAD pad4{};BYTE d4[64]{};d4[0]=1;d4[5]=8;d4[6]=12;d4[8]=8;d4[9]=12;
                    check(("Dual pressure DS4 excluded "+label).c_str(),sd::decode(0x09cc,L::usb,d4,64,pad4,&other) && !other.triggers.known);
                    g_gpdPreHostFixtureTick=oldClock;g_inputCaptureStop=oldStop;g_inputHostRequestedPersonaMatchesBound=oldMatch;
                }
                {
                    // An unrelated chassis sample is deliberately nonzero. The Sony
                    // wire must replace all six axes, or explicitly be neutral.
                    const auto title=std::string("Dual IMU ")+(bt?"BT ":"USB ")+std::to_string(product)+" ";
                    auto verify=[&](const char* text,bool ok){check((title+text).c_str(),ok);};
                    const auto oldStop=g_inputCaptureStop.exchange(false);
                    const auto oldMatch=g_inputHostRequestedPersonaMatchesBound.exchange(true);
                    const auto oldSteam=g_realStickTest.steamControlled;
                    const bool oldGyro=g_realStickTest.targetGyroEnabled,oldAction=g_realStickTest.motionEnabled;
                    g_realStickTest.steamControlled=true;g_realStickTest.targetGyroEnabled=true;g_realStickTest.motionEnabled=true;
                    const short values[]={-32768,32767,-1,8192,-4096,333};
                    memcpy(a+15,values,sizeof(values));
                    auto stamp=[&](uint32_t counter) {
                        memcpy(a+27,&counter,4);capture();
                        return sd::read(f);
                    };
                    InputCaptureGamepadSnapshot src{};
                    src.live=true;src.primarySlot=4;src.inputSource="sony-dual-hid";
                    src.readPowerGeneration=3;src.readTopologyGeneration=5;src.readIdentityGeneration=7;
                    src.readContextStable=true;src.readAttemptSequence=40;
                    InputFrameSubmission frame;
                    frame.ticket={72,3,intent,false};frame.physicalSourceAdmitted=true;
                    auto sync=[&] {
                        src.sonyRevision=f.revision;src.sonySurface=f.surface;++src.readAttemptSequence;
                        src.readStartedTick=src.readCompletedTick=f.tick;
                        frame.sample=inputHostFrameSubmissionSample(&src);
                    };
                    FocusFrameContent out{};
                    sd::motion::Session session{};
                    const auto apply=[&](bool transport=true,std::string_view persona="dualsense-edge",uint64_t age=0) {
                        out={};out.imuAdmitted=true;out.gyroX=200;out.gyroY=201;out.gyroZ=202;
                        out.accelX=1.7;out.accelY=1.8;out.accelZ=1.9;
                        out.qw=0.7;out.qx=0.5;out.qy=0.3;out.qz=0.1;
                        sd::motion::compose(session,frame,&src,persona,transport,src.readStartedTick+age,out);
                        sd::mergeSurface(filter,src.sonySurface,persona,72,src.sonyRevision,src.readStartedTick,
                            src.readStartedTick+age,transport && !frame.ticket.neutral,out.touchpads,out.screenButtons);
                    };
                    const auto zero=[&] {
                        return !out.imuAdmitted && !out.gyroX && !out.gyroY && !out.gyroZ &&
                            !out.accelX && !out.accelY && !out.accelZ && out.qw==1 && !out.qx && !out.qy && !out.qz;
                    };
                    const auto match=[&] {
                        return out.imuAdmitted && out.gyroX*16==values[0] && out.gyroY*16==values[1] &&
                            out.gyroZ*16==values[2] && out.accelX*8192==values[3] &&
                            out.accelY*8192==values[4] && out.accelZ*8192==values[5] &&
                            out.qw==1 && !out.qx && !out.qy && !out.qz;
                    };
                    verify("baseline physical frame",stamp(0xffffffe0u));sync();apply();
                    verify("one timestamp is not progression",zero());
                    verify("valid second physical frame",stamp(0x1000));sync();apply();
                    verify("same Sony axes and no chassis quaternion",match());
                    {
                        const auto savedConfig=g_realStickTest;
                        const auto savedSource=src;
                        const auto savedTicket=frame.ticket;
                        const bool oldAuto=g_controllerAutoCalibrationRequested.exchange(false);
                        g_realStickTest={};
                        auto& cfg=g_realStickTest;
                        cfg.enabled=cfg.virtualTargetEnabled=cfg.motionEnabled=cfg.motionActionEnabled=cfg.targetGyroEnabled=true;
                        cfg.virtualTargetPersona="dualsense-edge";
                        cfg.motionTriggerResolved=true;cfg.motionTrigger="lt";cfg.motionMode="on";
                        cfg.axisInnerDeadzone=cfg.axisAntiDeadzone=0;cfg.gyroWeight=1.0;
                        const auto prefix=std::string("Dual stick ")+(bt?"BT ":"USB ")+std::to_string(product)+" ";
                        const auto expect=[&](const char* what,bool ok){check((prefix+what).c_str(),ok);};
                        namespace sk=ymcc::sonydual::stick;
                        namespace gm=ymcc::controller_motion;
                        struct CPU {
                            gm::RawSixAxes axes{};
                            int mode{-1};unsigned processed{};
                        };
                        static unsigned opens{},closes{};
                        const gm::Ops operations{
                            []()->void*{++opens;return new CPU;},
                            [](void* p){++closes;delete static_cast<CPU*>(p);},
                            [](void* p,int mode){static_cast<CPU*>(p)->mode=mode;},
                            [](void*,float,float,float,int){},
                            [](void* p,float x,float y,float z,float ax,float ay,float az,float){
                                auto& cpu=*static_cast<CPU*>(p);
                                ++cpu.processed;cpu.axes={x,y,z,ax,ay,az};
                            }};
                        const gm::ReadOps reads{
                            [](void* p,float* x,float* y,float* z){const auto& a=static_cast<CPU*>(p)->axes;*x=a.gx;*y=a.gy;*z=a.gz;},
                            [](void* p,float* x,float* y,float* z){const auto& a=static_cast<CPU*>(p)->axes;*x=a.ax;*y=a.ay;*z=a.az;},
                            [](void* p,float* x,float* y,float){const auto& a=static_cast<CPU*>(p)->axes;*x=a.gx;*y=a.gy;},
                            [](void* p,float* x,float* y,float){const auto& a=static_cast<CPU*>(p)->axes;*x=a.gz;*y=a.gx;}};
                        const auto startOpens=opens,startCloses=closes;
                        const auto base=GetTickCount64();
                        double seconds=1.0;
                        uint32_t count=100000;
                        XINPUT_GAMEPAD press{};
                        MotionSensorFrame chassis{};
                        chassis.calibratedGyroZ=-35;chassis.calibratedGyroX=22;
                        auto next=[&](int pitch,int yaw,int roll,bool chassisLive=true,bool neutral=false) {
                            const short axes[]={short(pitch*16),short(yaw*16),short(roll*16),0,8192,0};
                            count+=24024;seconds+=0.008;
                            memcpy(a+15,axes,sizeof(axes));memcpy(a+27,&count,4);seal();
                            XINPUT_GAMEPAD p{};
                            if(!sd::decode(product,link,bytes,n,p,&src.sonySurface))throw std::runtime_error("Sony sample");
                            src.pad=press;
                            src.readTopologyGeneration=g_xinputTopologyEpoch.load();
                            src.readIdentityGeneration=g_xinputSlotIdentityEpoch.load();
                            src.readStartedTick=src.readCompletedTick=base;++src.readAttemptSequence;
                            frame.sample=inputHostFrameSubmissionSample(&src);
                            frame.ticket.neutral=neutral;
                            const auto triggered=inputCaptureMotionTriggered(press);
                            if(src.sonyRevision)
                                return sk::map(frame,&src,triggered,seconds,base,operations,reads);
                            return inputCaptureProcessMotionContribution(chassis,0.008,chassisLive,triggered,chassisLive,press,false);
                        };
                        const auto first=next(0,0,0);
                        expect("new sensor has no inherited motion",!first.mapped && !first.shortX && !first.shortY);
                        const auto still=next(0,0,0);
                        expect("moving chassis cannot move a stationary controller",!still.shortX && !still.shortY);
                        const auto alone=next(6,-7,9,false);
                        expect("controller works without Windows sensors",alone.mapped && alone.shortX>0 && alone.shortY>0);
                        const auto opposite=next(6,-7,9);
                        expect("only controller contributes",opposite.mapped && opposite.shortX==alone.shortX && opposite.shortY==alone.shortY);
                        const auto blended=focusIsolationBlendStick({},true,opposite,"right",1.0);
                        expect("right stick only",blended.useMotion && blended.rxShort>0 && blended.ryShort>0 &&
                            !blended.lxShort && !blended.lyShort);
                        expect("current read alone can be submitted",sk::consumed(frame,&src,base));
                        ++src.readAttemptSequence;
                        expect("old contribution cannot serve another read",!sk::consumed(frame,&src,base));
                        --src.readAttemptSequence;
                        ++frame.ticket.intent;
                        expect("intent fence",!sk::consumed(frame,&src,base));
                        --frame.ticket.intent;
                        expect("age fence",sk::consumed(frame,&src,base+50) && !sk::consumed(frame,&src,base+51));
                        press.bLeftTrigger=255;
                        expect("on mode pressed blocks",!next(6,-7,9).mapped);
                        cfg.motionMode="off";
                        expect("hold trigger",next(6,-7,9).mapped);
                        press={};
                        expect("release hold",!next(6,-7,9).mapped);
                        cfg.motionMode="toggle";
                        press.bLeftTrigger=255;
                        expect("toggle starts on edge",next(6,-7,9).mapped && next(6,-7,9).mapped);
                        press={};next(6,-7,9);
                        press.bLeftTrigger=255;expect("toggle second press stops",!next(6,-7,9).mapped);
                        cfg.motionMode="on";press={};
                        cfg.steeringAxis="yaw";auto yaw=next(0,7,0);
                        expect("yaw sign",yaw.mapped && yaw.shortX<0 && !yaw.shortY);
                        cfg.invertHorizontal=true;
                        expect("horizontal inversion",next(0,7,0).shortX==-yaw.shortX);
                        cfg.invertHorizontal=false;cfg.steeringAxis="roll";
                        cfg.outputAxis="x";const auto xOnly=next(6,-7,9);
                        expect("X-only",xOnly.shortX>0 && xOnly.shortY==0);
                        cfg.outputAxis="xy";
                        const auto left=focusIsolationBlendStick({},true,next(6,-7,9),"left",1);
                        expect("left stick only",left.lxShort>0 && left.lyShort>0 && !left.rxShort && !left.ryShort);
                        cfg.velocityMode="velocity";
                        const auto velocity=next(6,-7,9);
                        expect("velocity has its own delta",velocity.mapped && velocity.velocityMode && velocity.shortX>0);
                        count-=24024;
                        expect("duplicate cannot integrate velocity",!next(6,-7,9).mapped &&
                            !cfg.velocityAccumulatedX && !cfg.velocityAccumulatedY);
                        cfg.velocityMode="default";
                        const auto paused=next(6,-7,9,true,true);
                        expect("no motion during UI ownership",!paused.mapped);
                        sk::retire();
                        expect("private CPU session closes exactly once",opens==startOpens+1 && closes==startCloses+1);
                        cfg.motionInput="player-space";
                        expect("player starts from new baseline",!next(3,5,7).mapped);
                        auto player=next(3,5,7);
                        expect("player projection",player.mapped && player.shortX<0 && player.shortY>0);
                        cfg.motionInput="world-space";
                        expect("world starts from new baseline",!next(3,5,7).mapped);
                        auto world=next(3,5,7);
                        expect("world projection",world.mapped && world.shortX<0 && world.shortY>0);
                        cfg.motionInput="joystick-steering";
                        expect("steering starts from new baseline",!next(3,5,7).mapped);
                        expect("level steering ignores rotations",next(3,5,7).shortX==0);
                        cfg.motionInput="local-space";
                        const auto savedSession=session;
                        session={};
                        apply();
                        expect("local mode never supplies raw axes",zero() && session.stickRequested==1 &&
                            !session.selected && !session.stickAccepted && !session.stickShortReports);
                        src.sonySurface.full=false;apply();
                        expect("short report visible without false ACK",zero() && session.stickRequested==2 &&
                            session.stickShortReports==1 && !session.stickAccepted);
                        frame.ticket.neutral=true;apply();frame.ticket.neutral=false;
                        apply(false);apply(true,"xbox-elite-v2");apply(true,"dualsense-edge",51);
                        expect("unowned frames excluded from summary",session.stickRequested==2 && !session.selected);
                        session=savedSession;
                        sk::retire();
                        count=0xfffffff0u-24024;
                        expect("baseline before clock wrap",!next(6,-7,9).mapped);
                        expect("forward clock wrap",next(6,-7,9).mapped);
                        count-=24025;
                        expect("older device report rejected",!next(6,-7,9).mapped);
                        expect("fresh clock after old report recovers",next(6,-7,9).mapped);
                        seconds+=0.051;
                        expect("long pause skips integration",!next(6,-7,9).mapped && next(6,-7,9).mapped);
                        for(int test=0;test<14;++test) {
                            src=savedSource;frame.ticket=savedTicket;
                            next(3,5,7);next(3,5,7);
                            src.sonySurface.motion.clock+=24024;++src.readAttemptSequence;
                            if(test==0)cfg.targetGyroEnabled=false;
                            if(test==1)cfg.steamControlled=true;
                            if(test==2)cfg.motionEnabled=false;
                            if(test==3)cfg.motionActionEnabled=false;
                            if(test==4)cfg.motionTriggerResolved=false;
                            if(test==5)src.sonySurface.full=false;
                            if(test==6)src.readContextStable=false;
                            if(test==7)src.sonyRevision++;
                            if(test==8)src.readPowerGeneration++;
                            if(test==9)src.readTopologyGeneration++;
                            if(test==10)sd::visibilityVerified=false;
                            if(test==11)frame.ticket.host++;
                            if(test==12)src.readIdentityGeneration++;
                            if(test==13)src.primarySlot=0;
                            frame.sample=inputHostFrameSubmissionSample(&src);
                            seconds+=0.008;
                            const auto denied=sk::map(frame,&src,true,seconds,base,operations,reads);
                            expect(("fenced read "+std::to_string(test)).c_str(),!denied.mapped && !sk::active);
                            sd::visibilityVerified=true;
                            cfg.steamControlled=false;cfg.targetGyroEnabled=cfg.motionEnabled=true;
                            cfg.motionTriggerResolved=cfg.motionActionEnabled=true;
                        }
                        sk::retire();
                        expect("all private CPU sessions retired",opens==closes);
                        g_realStickTest=savedConfig;g_controllerAutoCalibrationRequested=oldAuto;
                        src=savedSource;frame.ticket=savedTicket;frame.sample=inputHostFrameSubmissionSample(&src);
                        memcpy(a+15,values,sizeof(values));
                    }
                    apply();verify("duplicate sensor clock cannot move twice",zero());
                    frame.ticket.neutral=true;apply(false);
                    verify("YMCC owns all motion",zero());
                    frame.ticket.neutral=false;
                    g_realStickTest.targetGyroEnabled=false;apply();
                    verify("gyro switch off clears foreign sample",zero());
                    g_realStickTest.targetGyroEnabled=true;
                    verify("second baseline",stamp(0x2000));sync();apply();verify("after UI establishes a baseline",zero());
                    const auto saveImu=[&]{
                        const unsigned seq=++motionFrames;
                        const auto id="dual-imu-"+std::to_string(seq);
                        const auto digest=inputHostCanonicalFrameHash(0,0.f,0.f,0.f,0.f,0.f,0.f);
                        const auto proof=out.imuAdmitted?sd::motion::proof:inputCaptureMotionProofId(false);
                        const auto typed=focusIsolationBuildTypedSubmitText(out,id,seq,seq,seq,digest,proof);
                        const auto compact=focusIsolationBuildTypedSubmitText(out,id,seq,seq,seq,digest,proof,true);
                        const auto j=json::parse(typed);
                        verify("typed, compact and fallback same IMU",j["imu"]==json::parse(compact)["imu"] &&
                            j["imu"]==focusIsolationAssembleFrame(out)["imu"]);
                        motionFixture<<typed<<'\n'<<compact<<'\n';
                    };
                    saveImu();
                    verify("new clock with same device",stamp(0x3000));sync();apply();verify("wire live",match());
                    saveImu();
                    frame.ticket.neutral=true;apply();verify("neutral clears in-flight motion",zero());saveImu();
                    frame.ticket.neutral=false;
                    verify("direct baseline",stamp(0x4000));sync();apply();
                    // Use the real hidden read decoder, not an artificial gyro source.
                    sd::reader::Pin pin;
                    pin.raw=sd::last.device;pin.sequence=sd::rawSequence;pin.revision=sd::last.revision;
                    pin.id=physical;pin.generation=generation;pin.epoch=72;pin.power=3;pin.intent=intent;
                    pin.publication=sd::last.publication;
                    const uint32_t clock=0x5000;
                    memcpy(a+27,&clock,4);seal();
                    const auto sampledAt=GetTickCount64();
                    verify("hidden direct full sample",sd::reader::publish(pin,bytes,n,sampledAt,sampledAt) &&
                        sd::read(f) && f.direct);
                    sync();apply();verify("hidden direct sample uses same physical pair",match());saveImu();
                    const auto baselineSrc=src;const auto baselineFrame=frame;
                    const auto baselineClock=session.clock;
                    // Bypass neither user switches nor the real frame ownership checks.
                    for(int which=0;which<22;++which) {
                        src=baselineSrc;frame=baselineFrame;session.clock=baselineClock;
                        src.sonySurface.motion.clock+=512;
                        const auto oldPublished=sd::publishedRevision.load();
                        if(which==0)src.sonySurface.full=false;
                        if(which==1)src.sonySurface.motion.clock=clock-1;
                        if(which==2)src.sonySurface.motion={};
                        if(which==3)src.sonyRevision++;
                        if(which==4)src.readAttemptSequence++;
                        if(which==5)src.readTopologyGeneration++;
                        if(which==6)src.readPowerGeneration++;
                        if(which==7)src.readContextStable=false;
                        if(which==8)src.primarySlot=0;
                        if(which==9)src.neptuneRevision=1;
                        if(which==10)frame.ticket.host++;
                        if(which==11)frame.ticket.intent++;
                        if(which==12)frame.rejected=true;
                        if(which==13)frame.sourceNeutralized=true;
                        if(which==14)frame.physicalSourceAdmitted=false;
                        if(which==15)g_realStickTest.motionEnabled=false;
                        if(which==16)g_realStickTest.steamControlled=false;
                        if(which==17)sd::publishedRevision=0;
                        if(which==18)sd::visibilityVerified=false;
                        apply(which!=19,which==20?"steamdeck":"dualsense-edge",which==21?51:0);
                        verify(("gate "+std::to_string(which)+" no mixed motion").c_str(),zero());
                        g_realStickTest.steamControlled=true;g_realStickTest.motionEnabled=true;
                        sd::publishedRevision=oldPublished;sd::visibilityVerified=true;
                    }
                    src=baselineSrc;frame=baselineFrame;
                    // New source must not inherit another device's advancing clock.
                    session.clock=baselineClock;session.clock.revision++;
                    src.sonySurface.motion.clock+=512;apply();
                    verify("new source requires baseline",zero());
                    g_realStickTest.targetGyroEnabled=oldGyro;g_realStickTest.motionEnabled=oldAction;
                    g_realStickTest.steamControlled=oldSteam;
                    g_inputHostRequestedPersonaMatchesBound=oldMatch;g_inputCaptureStop=oldStop;
                    memset(a+15,0,16);inactive();sd::read(f);
                }
                auto compose=[&](bool live=true,std::string_view persona="dualsense-edge",uint64_t age=0,
                                 bool screen=false,uint64_t epoch=72) {
                    FocusFrameContent c{};
                    if(screen){c.touchpads.present=true;c.touchpads.left={true,false,123,456,0};c.screenButtons=1;}
                    sd::mergeSurface(filter,f.surface,persona,epoch,f.revision,f.tick,f.tick+age,live,c.touchpads,c.screenButtons);
                    return c;
                };
                auto save=[&](const FocusFrameContent& c) {
                    const auto i=++frames;
                    auto text=focusIsolationBuildTypedSubmitText(c,"sony-surface-"+std::to_string(i),i,i,i,
                        inputHostCanonicalFrameHash(0,0.f,0.f,0.f,0.f,0.f,0.f),"pair-unproven-safe-zero");
                    auto parsed=json::parse(text);
                    const auto legacy=focusIsolationAssembleFrame(c);
                    need("typed and legacy surface agree",parsed.value("screenButtons",0)==legacy.value("screenButtons",0) &&
                        parsed.value("touchpads",json{})==legacy.value("touchpads",json{}));
                    fixture<<text<<'\n';
                };
                auto empty=[](const FocusFrameContent& c){return !c.touchpads.present && !c.screenButtons;};
                need("neutral starts empty",empty(compose()));
                active();
                need("raw source held and mask",sd::read(f) && f.surface.buttons==(product==0x0ce6?2:62));
                const auto live=compose();
                need("two fingers one click",live.touchpads.left.down && live.touchpads.right.down &&
                    live.touchpads.left.click && !live.touchpads.right.click && live.touchpads.right.x==32767 &&
                    live.touchpads.right.y==32767 && live.screenButtons==f.surface.buttons);
                save(live);
                a[32]=0x81;capture();
                need("right finger remains",sd::read(f) && !f.surface.first.down && f.surface.second.down);
                const auto rightOnly=compose();
                need("shared click follows surviving contact",rightOnly.touchpads.right.click && !rightOnly.touchpads.left.click);
                save(rightOnly);
                auto isolated=compose(false);
                need("UI takeover clears all",empty(isolated));
                save(isolated);
                need("held contact and mute cannot leak on exit",empty(compose()));
                inactive();need("lift after UI",sd::read(f) && empty(compose()));
                active();need("repress after UI",sd::read(f) && compose().touchpads.left.down);
                auto virtualFinger=compose(true,"dualsense-edge",0,true);
                need("screen contact wins without splicing",virtualFinger.touchpads.left.x==123 &&
                    !virtualFinger.touchpads.left.click && !virtualFinger.touchpads.right.down &&
                    virtualFinger.screenButtons==(f.surface.buttons|1));
                need("screen exit requires physical lift",!compose().touchpads.present);
                need("source expiry",empty(compose(true,"dualsense-edge",51)));
                need("wrong target",empty(compose(true,"steamdeck")) && empty(compose(true,"elite")));
                need("epoch retired",empty(compose(true,"dualsense-edge",0,false,73)));
                sd::visibilityVerified=false;
                need("hide lost",empty(compose()));sd::visibilityVerified=true;
                auto p=sd::reader::Pin{};
                p.raw=sd::last.device;p.sequence=sd::rawSequence;p.revision=sd::last.revision;
                p.id=physical;p.generation=generation;p.epoch=72;p.power=3;p.intent=intent;
                p.publication=sd::last.publication;
                const auto tick=GetTickCount64();
                need("hidden direct completion same surface",sd::reader::publish(p,bytes,n,tick,tick) && sd::read(f) &&
                    f.direct && f.surface.buttons==live.screenButtons && f.surface.first.x==live.touchpads.left.x);
                point(36,1,1919,0);capture();
                need("duplicate finger ids no ghost",sd::read(f) && !f.surface.validContacts && !f.surface.touching());
                point(32,1,1920,1079);point(36,2,0,0);capture();
                need("out of bounds never clamp onto game",sd::read(f) && !f.surface.validContacts && !f.surface.touching());
                active();
                sd::Surface extra=sd::last.surface;XINPUT_GAMEPAD decoded{};
                if(bt) {
                    bytes[74]^=1;
                    need("bad CRC cannot retain extra buttons",!sd::decode(product,link,bytes,n,decoded,&extra) && !extra.full);
                    bytes[0]=1;bytes[5]=8;
                    need("simple padded report ignores old bytes",sd::decode(product,link,bytes,n,decoded,&extra) && !extra.full);
                } else {
                    bytes[5]=8;
                    need("DS4 does not inherit DualSense layout",sd::decode(0x09cc,link,bytes,n,decoded,&extra) && !extra.full);
                }
                need("all x pixels roundtrip", [&]{
                    point(36,0x82,0,0);
                    for(int x=0;x<1920;++x) {
                        point(32,3,x,0);
                        const auto d=sd::decodeSurface(product,a);
                        if(!d.validContacts || (int(d.first.x+32767)*1919+32767)/65534!=x)return false;
                    }
                    return true;
                }());
                need("all y pixels roundtrip", [&]{
                    for(int y=0;y<1080;++y) {
                        point(32,3,0,y);
                        const auto d=sd::decodeSurface(product,a);
                        if(!d.validContacts || (int(32767-d.first.y)*1079+32767)/65534!=y)return false;
                    }
                    return true;
                }());
            }
            motionFixture.flush();check("Dual IMU exported 16 full and compact pairs",motionFrames==16 && motionFixture.good());
            fixture.flush();check("Dual surface exported 12 synthetic Host envelopes",frames==12 && fixture.good());
            g_inputHostBoundPersona=savedBound;g_inputHostStartupNonce=savedNonce;g_inputHostRunId=savedRun;
            g_inputHostEpoch=savedEpoch;g_inputHostBoundPowerGeneration=savedHostPower;
            sd::lease=owner;sd::last=savedFrame;sd::identity=savedId;
            sd::rawSequence=savedSequence;sd::publishedRevision=savedP;sd::virtualRevision=savedV;
            raw->data.hid.dwSizeHid=78;memset(bytes,0,78);
            bytes[0]=1;bytes[1]=bytes[2]=bytes[3]=bytes[4]=128;bytes[5]=8;
        }
        emit();
        sd::Frame bus;
        check("Dual active session reads physical source",sd::read(bus));
        InputCaptureGamepadSnapshot sample{};
        sample.live=true;sample.primarySlot=4;sample.inputSource="sony-dual-hid";
        sample.readPowerGeneration=3;sample.readAttemptSequence=23;sample.readTopologyGeneration=5;
        sample.readIdentityGeneration=7;sample.readContextStable=true;
        sample.readStartedTick=sample.readCompletedTick=bus.tick;sample.sonyRevision=bus.revision;
        const auto submitted=inputHostFrameSubmissionSample(&sample);
        namespace fsu=ymcc::input::frameSubmission;
        fsu::Current ctx{72,3,intent,0,5,7,true,false,true};
        fsu::Ticket ticket{72,3,intent,false};
        auto liveAllowed=[&]{return fsu::decide(ticket,submitted,ctx,GetTickCount64())==fsu::Verdict::Allowed;};
        check("Dual real standard binding and issue verdict",submitted.sonyRevision && liveAllowed());
        auto wrong=submitted;wrong.sonyRevision=0;
        check("Dual leased target denies stale Xbox sample",fsu::source(wrong,ctx,GetTickCount64())==fsu::Verdict::SourceRetired);
        sd::visibilityVerified=false;sd::virtualRevision=0;
        check("Dual hidden path drift revokes issue and reader",!liveAllowed() && !sd::read(bus));
        sd::visibilityVerified=true;
        check("Dual reverified path can read same source",sd::read(bus));
        sample.connectedMask=1;
        check("Dual XInput mask disallowed",!inputCaptureBindStandardInput(&sample).known());
        sample.connectedMask=0;sample.primarySlot=0;
        check("Dual XInput slot disallowed",!inputCaptureBindStandardInput(&sample).known());
        {
            namespace fb=ymcc::sonydual::feedback;
            const auto oldBinding=g_inputHostGameMotorBindingGeneration.exchange(1);
            const auto oldMatched=g_inputHostRequestedPersonaMatchesBound.exchange(true);
            const auto oldCaptureStop=g_inputCaptureStop.exchange(false);
            const auto oldRev=sd::publishedRevision.exchange(41);
            const auto oldVirtualRev=sd::virtualRevision.exchange(41);
            // A successful edit of the *same* Edge profile bumps both sides
            // of the existing intent fence, without starting a new Host.
            {
                const auto origin=sd::last;
                const auto previous=sd::lease;
                const auto tick=g_gpdPreHostFixtureTick;
                const auto oldLight=InputHostVirtualIntentMutation::lightRevision.load();
                const bool oldVirtual=g_realStickTest.virtualTargetEnabled;
                g_realStickTest.virtualTargetEnabled=true;
                const auto oldPersona=g_realStickTest.virtualTargetPersona;
                g_realStickTest.virtualTargetPersona="dualsense-edge";
                g_gpdPreHostFixtureTick=GetTickCount64()+500;
                sd::last.tick=GetTickCount64();sd::last.revision=41;
                sd::publishedRevision=sd::virtualRevision=41;
                const auto priorJournal=g_hidHideVisibilityJournal;
                const auto priorRun=g_inputHostRunId;
                auto& ledger=g_hidHideVisibilityJournal;
                g_inputHostRunId="sony-edit";
                ledger={};ledger.active=true;ledger.transactionId=g_inputHostRunId;
                ledger.physical=dualId;ledger.physicalSources={dualId};
                ledger.hiddenByUs={U2W(dualId.deviceInstanceId),U2W(dualId.baseContainerDeviceInstanceId)};
                HidHideVisibilitySnapshot visible{};
                visible.valid=visible.cloaking=true;visible.inverseRaw="off";
                visible.hidden=ledger.hiddenByUs;visible.applications={hidHideCurrentModulePath()};
                namespace edit=ymcc::sonydual::refresh;
                bool context=true;
                unsigned observed=0;
                auto commit=[&] {
                    return edit::renewLocked([&](const auto&){return context;},
                        [&](auto& result){++observed;result=visible;return true;});
                };
                check("Dual refresh pre-edit source",sd::read(bus));
                {
                    const InputHostVirtualIntentMutation mutation;
                    check("Dual refresh changing settings cannot publish",!sd::read(bus));
                    edit::propose(intent);
                    check("Dual refresh writer cannot issue",!commit() && !observed);
                }
                context=false;
                check("Dual refresh no query without live Host",!commit() && !observed);
                context=true;
                check("Dual refresh exact visibility reverified",commit() && observed==1 && !edit::requested);
                check("Dual refresh previous report cannot cross publication",!sd::read(bus));
                const auto priorSequence=sd::rawSequence;
                const auto freshClick=[&] {
                    const auto saved=bytes[5];bytes[5]=0x28;
                    ++g_gpdPreHostFixtureTick;
                    sd::capture(raw->header.hDevice,dualId,raw,sizeof(packet),generation,static_cast<DWORD>(GetTickCount64()));
                    bytes[5]=saved;
                };
                freshClick();
                check("Dual refresh new physical read after gyro edit controls the same Edge",sd::read(bus) &&
                    bus.pad.wButtons==XINPUT_GAMEPAD_A && sd::host==72);
                check("Dual refresh new intent replaces old admission only",sd::lease.intent==intent+2 &&
                    sd::virtualCurrent(bus.revision,bus.tick,GetTickCount64()));
                check("Dual refresh no carried sample revision",sd::publishedRevision!=41 && sd::virtualRevision!=41);
                const auto editOnce=[&] {
                    const auto before=g_inputHostVirtualIntentRevision.load();
                    const InputHostVirtualIntentMutation mutation;
                    edit::propose(before);
                };
                // Several slider updates can land before the next maintenance tick.
                const auto priorRevision=bus.revision;
                editOnce();editOnce();editOnce();
                check("Dual refresh coalesced changes use one new proof",commit() && observed==2 &&
                    sd::lease.intent==intent+8 && !sd::read(bus) && !sd::publishedRevision);
                freshClick();
                check("Dual refresh coalesced changes consume the next actual HID only",
                    sd::read(bus) && bus.revision!=priorRevision && !sd::virtualCurrent(priorRevision,bus.tick,GetTickCount64()));
                const auto edited=sd::last;const auto reopened=sd::lease;
                const auto rawCount=sd::rawSequence;
                auto resetEdit=[&] {
                    sd::last=edited;sd::lease=reopened;sd::identity=dualId;
                    sd::publishedRevision=sd::virtualRevision=edited.revision;
                    sd::available=sd::visibilityVerified=true;sd::rawSequence=rawCount;
                    g_inputHostVirtualIntentRevision=reopened.intent;edit::reset();observed=0;
                };
                for(int cause=0;cause<13;++cause) {
                    resetEdit();
                    editOnce();
                    if(cause==0)++g_inputHostEpochMirror;
                    if(cause==1)++g_hidResolveCacheGeneration;
                    if(cause==2)++g_powerGeneration;
                    if(cause==3)sd::identity.sourcePath="replacement";
                    if(cause==4)sd::last.readOnly=7;
                    if(cause==5)g_externalPriorityVirtualSuspended=true;
                    if(cause==6)g_inputHostRequestedPersonaMatchesBound=false;
                    if(cause==7)g_inputHostPowerAdmissionRevoked=true;
                    if(cause==8)g_externalPrioritySourceMask=1;
                    if(cause==9)sd::last.device=reinterpret_cast<HANDLE>(9);
                    if(cause==10)sd::last.pid=0x09cc;
                    if(cause==11){sd::reader::removed(sd::last.device);freshClick();}
                    if(cause==12){const InputHostVirtualIntentMutation offOn;}
                    check(("Dual refresh owner mismatch "+std::to_string(cause)).c_str(),
                        !commit() && !observed && !sd::read(bus) && sd::lease.intent==reopened.intent);
                    if(cause==0)--g_inputHostEpochMirror;
                    if(cause==1)--g_hidResolveCacheGeneration;
                    if(cause==2)--g_powerGeneration;
                    g_externalPriorityVirtualSuspended=false;g_inputHostRequestedPersonaMatchesBound=true;
                    g_inputHostPowerAdmissionRevoked=false;g_externalPrioritySourceMask=0;
                }
                resetEdit();
                {const InputHostVirtualIntentMutation outer;editOnce();}
                check("Dual refresh overlapping publishers cannot bridge revocation",!edit::requested && !commit() && !observed);
                resetEdit();
                {const InputHostVirtualIntentMutation off;}
                editOnce();
                check("Dual refresh OFF then ON cannot use republish",!edit::requested && !commit() && !observed);
                resetEdit();editOnce();
                check("Dual refresh mutation during query invalidates handoff",!edit::renewLocked(
                    [](const auto&){return true;},[&](auto& s){s=visible;editOnce();return true;}) &&
                    sd::lease.intent==reopened.intent && !sd::read(bus));
                check("Dual refresh later proof can consume only newest change",commit() && observed==1 &&
                    sd::lease.intent==reopened.intent+4);
                resetEdit();editOnce();
                visible.inverseRaw="on";
                check("Dual refresh failed readback revokes visibility",!commit() && !sd::visibilityVerified && !sd::read(bus));
                visible.inverseRaw="off";
                check("Dual refresh second full proof recovers only new input",commit() && !sd::read(bus) && observed==2);
                freshClick();
                check("Dual refresh after reproof new report usable",sd::read(bus));
                resetEdit();editOnce();
                visible.hidden.pop_back();
                check("Dual refresh no unbounded query or automatic hide",!commit() && !commit() && !commit() &&
                    !sd::visibilityVerified && !sd::read(bus) && observed==2);
                resetEdit();
                sd::rawSequence=priorSequence;
                g_hidHideVisibilityJournal=priorJournal;g_inputHostRunId=priorRun;edit::reset();
                sd::last=origin;sd::lease=previous;sd::publishedRevision=sd::virtualRevision=41;
                g_inputHostVirtualIntentRevision=intent;
                InputHostVirtualIntentMutation::lightRevision=oldLight;
                g_realStickTest.virtualTargetEnabled=oldVirtual;g_realStickTest.virtualTargetPersona=oldPersona;
                g_gpdPreHostFixtureTick=tick;
            }
            // Simulate real pending Windows reads on an inert endpoint. Advance
            // the same clock the BUS and the reader use, not the HID timestamp.
            {
                namespace sr=ymcc::sonydual::reader;
                auto& r=sr::state;auto& io=r.io;
                const auto oldTick=g_gpdPreHostFixtureTick;
                const auto before=sd::last;const auto beforeId=sd::identity;
                const auto pinned=sd::lease;
                const auto cached=r.pin;
                const auto wasAvailable=sd::available.load();
                const auto sessionCount=sr::completedSessions.load();
                g_gpdPreHostFixtureTick=GetTickCount64()+1000;
                for(bool bt:{false,true})for(int test=0;test<11;++test) {
                    const auto name=std::string("Dual reader gap ")+(bt?"BT ":"USB ")+std::to_string(test)+" ";
                    const auto verify=[&](const char* what,bool ok){check((name+what).c_str(),ok);};
                    auto id=dualId;
                    if(!bt){
                        id.dualLink=L::usb;id.sourcePath="usb-fixture";
                        id.deviceInstanceId="HID\\VID_054C&PID_0CE6&MI_03\\TEST";
                        id.baseContainerDeviceInstanceId="USB\\VID_054C&PID_0CE6\\TEST";
                    }
                    sd::identity=id;sd::lease.id=id;sd::last=before;
                    sd::last.link=id.dualLink;sd::last.direct=false;sd::last.revision=41;
                    sd::last.tick=GetTickCount64();sd::available=true;
                    sd::publishedRevision=41;sd::virtualRevision=41;sd::visibilityVerified=true;
                    r.pin={};r.pin.id=id;r.pin.power=3;r.pin.epoch=72;r.pin.generation=generation;
                    r.pin.intent=intent;r.pin.sequence=sd::rawSequence;r.pin.raw=sd::last.device;
                    r.pin.revision=41;r.pin.publication=sd::last.publication;
                    const auto readPath=std::wstring(L"\\\\.\\pipe\\YMCC.SonyTiming.")+
                        std::to_wstring(GetCurrentProcessId())+L"."+std::to_wstring(test)+(bt?L"bt":L"usb");
                    io.device=CreateNamedPipeW(readPath.c_str(),PIPE_ACCESS_INBOUND|FILE_FLAG_FIRST_PIPE_INSTANCE|FILE_FLAG_OVERLAPPED,
                        PIPE_TYPE_BYTE|PIPE_READMODE_BYTE|PIPE_WAIT|PIPE_REJECT_REMOTE_CLIENTS,1,4096,4096,0,nullptr);
                    HANDLE feed=io.device==INVALID_HANDLE_VALUE?INVALID_HANDLE_VALUE:CreateFileW(readPath.c_str(),
                        GENERIC_WRITE,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
                    const DWORD n=bt?78:64;
                    io.ovEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);io.buf.resize(n);
                    io.bound=feed!=INVALID_HANDLE_VALUE && io.ovEvent;sr::work=true;
                    r.floor=r.opened=GetTickCount64();r.reports=0;sr::pump();
                    BYTE heldBits=0,pressure=0;
                    const auto queue=[&](BYTE key,bool malformed=false) {
                        BYTE report[78]{};report[0]=bt?0x31:1;
                        BYTE* body=report+(bt?2:1);
                        body[0]=body[1]=body[2]=body[3]=128;body[7]=key;
                        body[8]=heldBits;body[4]=body[5]=pressure;
                        body[32]=body[36]=0x80;
                        if(bt){auto crc=sd::inputCrc(report);memcpy(report+74,&crc,4);}
                        if(malformed) {if(bt)report[77]^=1;else body[7]=0x0f;}
                        DWORD count{};
                        return io.readPending && feed!=INVALID_HANDLE_VALUE && WriteFile(feed,report,n,&count,nullptr) &&
                            count==n && WaitForSingleObject(io.ovEvent,1000)==WAIT_OBJECT_0;
                    };
                    const auto step=[&](BYTE key,unsigned delay,bool invalid=false){
                        bool ok=queue(key,invalid);g_gpdPreHostFixtureTick+=delay;sr::pump();return ok;
                    };
                    sd::Frame input;
                    verify("live initial real completion",step(8,8) && sd::read(input) && input.direct && !input.pad.wButtons);
                    if(test==0 || test==1) {
                        const auto prior=sd::last.tick;
                        const bool bad=step(0x28,8,true);
                        verify("isolated bad report is discarded without republishing or terminating",
                            bad && sr::work && io.readPending && sd::last.tick==prior && !sd::last.pad.wButtons && r.reports==1);
                        if(test==0) {
                            verify("first valid successor still controls Edge",step(0x28,8) && sd::read(input) &&
                                input.pad.wButtons==XINPUT_GAMEPAD_A && input.revision==41 && r.reports==2);
                            const auto light=InputHostVirtualIntentMutation::lightRevision.load();
                            {
                                const InputHostVirtualIntentMutation mutation;
                                sr::pump();
                                sd::refresh::propose(intent);
                                verify("settings fence discards live report",!sd::read(input));
                            }
                            verify("same Edge edit retains only the direct-reader origin",
                                sd::last.device && !sd::last.generation && !sd::publishedRevision &&
                                !sd::virtualRevision && !sd::read(input));
                            if(io.closing && io.ovEvent){WaitForSingleObject(io.ovEvent,1000);sr::pump();}
                            const auto savedJournal=g_hidHideVisibilityJournal;
                            const auto previousRun=g_inputHostRunId;
                            g_inputHostRunId="sony-edit-direct";
                            auto& hide=g_hidHideVisibilityJournal;
                            hide={};hide.active=true;hide.transactionId=g_inputHostRunId;
                            hide.physical=id;hide.physicalSources={id};
                            hide.hiddenByUs={U2W(id.deviceInstanceId),U2W(id.baseContainerDeviceInstanceId)};
                            HidHideVisibilitySnapshot proof{};
                            proof.valid=proof.cloaking=true;proof.inverseRaw="off";
                            proof.hidden=hide.hiddenByUs;proof.applications={hidHideCurrentModulePath()};
                            const auto renewed=sd::refresh::renewLocked([](const auto&){return true;},
                                [&](auto& v){v=proof;return true;});
                            verify("settings reproof grants no old input",renewed && !sd::read(input) && !sd::virtualRevision);
                            auto fresh=r.pin;
                            fresh.intent=intent+2;fresh.revision=sd::last.revision;
                            BYTE packetAfterEdit[78]{};packetAfterEdit[0]=bt?0x31:1;
                            BYTE* body=packetAfterEdit+(bt?2:1);
                            body[0]=body[1]=body[2]=body[3]=128;body[7]=0x28;
                            if(bt){auto crc=sd::inputCrc(packetAfterEdit);memcpy(packetAfterEdit+74,&crc,4);}
                            g_gpdPreHostFixtureTick+=8;const auto tick=GetTickCount64();
                            verify("old pin rejected after settings change",!sr::publish(r.pin,packetAfterEdit,n,tick,tick));
                            verify("next exact direct read serves new intent",sr::publish(fresh,packetAfterEdit,n,tick,tick) &&
                                sd::read(input) && input.revision!=41 && input.pad.wButtons==XINPUT_GAMEPAD_A);
                            g_hidHideVisibilityJournal=savedJournal;g_inputHostRunId=previousRun;
                            sd::refresh::reset();sd::lease=pinned;
                            g_inputHostVirtualIntentRevision=intent;
                            InputHostVirtualIntentMutation::lightRevision=light;
                        } else {
                            step(0x28,8,true);step(0x28,8,true);
                            verify("corruption burst still terminates",!sr::work && !sd::read(input));
                        }
                    } else if(test==10) {
                        r.pin.epoch=0;
                        verify("ordinary isolation still returns a stale reader",step(0x28,51) &&
                            !sr::work && !sd::available && !sd::publishedRevision);
                    } else if(test==2) {
                        verify("exact age limit is unchanged",step(0x28,50) && sd::read(input) &&
                            input.pad.wButtons==XINPUT_GAMEPAD_A && input.revision==41);
                    } else {
                        const auto saved=sd::last;
                        // Multiple completions were queued while the BUS was delayed.
                        const bool posted=queue(0x28) && queue(8) && queue(0x48);
                        g_gpdPreHostFixtureTick+=51;sr::pump();
                        verify("overdue queue loses all input and output authority",posted && !sd::read(input) &&
                            !sd::virtualRevision && !sd::publishedRevision &&
                            !sd::currentReport(saved.revision,saved.tick,GetTickCount64()));
                        verify("one existing read waits beyond the discarded backlog",sr::work && io.readPending && r.reports==1);
                        if(test==3) {
                            verify("held key cannot rearm",step(0x28,8) && !sd::read(input) && !sd::publishedRevision);
                            bool silent=true;
                            for(unsigned i=0;i<48;++i)
                                silent&=step(0x28,8) && !sd::read(input) && !sd::publishedRevision && r.reports==1;
                            verify("long held key with new reports stays blocked without losing the reader",silent);
                            heldBits=12;pressure=1;
                            verify("grip two low pressures are not neutral",step(8,8) && r.pin.gap && !sd::read(input) &&
                                !sd::publishedRevision && !sd::virtualRevision && r.reports==1);
                            heldBits=4;pressure=0;
                            verify("grip last digital L2 at zero still blocks",step(8,8) && r.pin.gap && !sd::read(input));
                            pressure=145;
                            verify("grip squeeze across threshold cannot become a new press",step(8,8) &&
                                !sd::read(input) && !sd::publishedRevision && !sd::virtualRevision && r.reports==1);
                            heldBits=pressure=0;
                            verify("fresh neutral starts new incarnation",step(8,8) && sd::read(input) && !input.pad.wButtons &&
                                input.revision>41 && input.direct && !sd::virtualCurrent(41,saved.tick,GetTickCount64()));
                            verify("next real click is usable",step(0x28,8) && sd::read(input) &&
                                input.pad.wButtons==XINPUT_GAMEPAD_A && r.reports==3);
                        } else {
                            if(test==4)g_inputHostEpochMirror=73;
                            if(test==5)sr::removed(r.pin.raw);
                            if(test==7)sd::visibilityVerified=false;
                            if(test==8)++g_hidResolveCacheGeneration;
                            if(test==9)++g_inputHostVirtualIntentRevision;
                            const bool submittedLate=step(8,test==6?220:8);
                            verify("retirement, removal or deadline never resurrect",submittedLate && !sr::work &&
                                !sd::read(input) && !sd::publishedRevision);
                            if(test==9)--g_inputHostVirtualIntentRevision;
                            if(test==8)--g_hidResolveCacheGeneration;
                            sd::visibilityVerified=true;g_inputHostEpochMirror=72;
                        }
                    }
                    if(!sr::stop() && io.ovEvent)WaitForSingleObject(io.ovEvent,1000);
                    verify("real operation settled before handle release",sr::stop() && !io.readPending &&
                        io.device==INVALID_HANDLE_VALUE && !io.ovEvent && !io.closing);
                    if(feed!=INVALID_HANDLE_VALUE)CloseHandle(feed);
                }
                check("Dual reader gap exactly one first successful read per session",sr::completedSessions==sessionCount+22);
                XINPUT_GAMEPAD candidate{};sd::Surface expanded{};
                candidate.bRightTrigger=XINPUT_GAMEPAD_TRIGGER_THRESHOLD-1;
                check("Dual reader gap grip below-threshold noise without press can recover",sr::neutral(candidate,expanded));
                candidate.bRightTrigger=XINPUT_GAMEPAD_TRIGGER_THRESHOLD;
                check("Dual reader gap trigger at threshold cannot unblock",!sr::neutral(candidate,expanded));
                candidate={};candidate.sThumbLY=XINPUT_GAMEPAD_LEFT_THUMB_DEADZONE;candidate.sThumbLX=1;
                check("Dual reader gap diagonal stick beyond deadzone cannot unblock",!sr::neutral(candidate,expanded));
                candidate={};expanded.full=true;
                check("Dual reader gap invalid full contacts cannot unblock",!sr::neutral(candidate,expanded));
                expanded.validContacts=true;expanded.first.down=true;
                check("Dual reader gap held touch cannot unblock",!sr::neutral(candidate,expanded));
                expanded.first.down=false;expanded.buttons=4;
                check("Dual reader gap held Edge key cannot unblock",!sr::neutral(candidate,expanded));
                expanded.buttons=0;expanded.click=true;
                check("Dual reader gap held click cannot unblock",!sr::neutral(candidate,expanded));
                sr::completedSessions=sessionCount;sd::last=before;sd::identity=beforeId;
                r.pin=cached;sd::lease=pinned;sd::available=wasAvailable;
                sd::publishedRevision=41;sd::virtualRevision=41;sd::visibilityVerified=true;
                g_gpdPreHostFixtureTick=oldTick;
            }
            for(unsigned mode=0;mode<15;++mode){
                const bool bt=mode!=0 && mode!=12;
                const std::string label=mode==14?"Dual refresh transient ":mode>=12?(bt?"Dual refresh writer BT ":"Dual refresh writer USB "):
                    mode==11?"Dual stick mode ":mode==10?"Dual IMU mode ":mode>=8?"Dual visibility "+std::to_string(mode)+" ":
                    mode>=2?"Dual BT handshake "+std::to_string(mode)+" ":
                    bt?"Dual physical writer BT ":"Dual physical writer USB ";
                auto verify=[&](const char* name,bool pass){check((label+name).c_str(),pass);};
                // Replace only the physical file with an outbound local pipe.
                // Real ACK validation, coalescing, USB/BT encoding and WriteFile.
                auto& w=fb::writer;
                const auto path=std::wstring(L"\\\\.\\pipe\\YMCC.SonyOutput.")+
                    std::to_wstring(GetCurrentProcessId())+L"."+std::to_wstring(GetTickCount64())+(bt?L".bt":L".usb");
                w.io.device=CreateNamedPipeW(path.c_str(),PIPE_ACCESS_OUTBOUND|FILE_FLAG_FIRST_PIPE_INSTANCE|FILE_FLAG_OVERLAPPED,
                    PIPE_TYPE_BYTE|PIPE_READMODE_BYTE|PIPE_WAIT|PIPE_REJECT_REMOTE_CLIENTS,1,4096,4096,0,nullptr);
                HANDLE client=w.io.device==INVALID_HANDLE_VALUE?INVALID_HANDLE_VALUE:CreateFileW(path.c_str(),GENERIC_READ,
                    0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
                w.io.ovEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);
                w.io.bound=client!=INVALID_HANDLE_VALUE && w.io.ovEvent;
                w.io.buf.resize(78);w.length=bt?78:48;w.pid=bt?0x0ce6:0x0df2;w.link=bt?L::bluetooth:L::usb;
                w.intent=intent;w.power=3;w.epoch=72;w.state={};w.bluetooth={};w.failed=false;
                if(bt && mode>=2 && mode<8 && (mode&1))w.pid=0x0df2;
                w.sequence=0;w.reports=w.completed=w.stops=w.lastLive=0;fb::attached=w.io.bound;
                verify("local endpoint",w.io.bound);
                InputFrameSubmission f;
                f.ticket=ticket;f.sample=submitted;f.sample.sonyRevision=41;f.physicalSourceAdmitted=true;
                auto current=sample;
                current.primarySlot=4;current.sonyRevision=41;current.sonySurface.full=true;
                auto send=[&](const json& receipt,bool accepted=true){
                    current.readStartedTick=current.readCompletedTick=f.sample.window.readStartedTick=f.sample.window.readCompletedTick=GetTickCount64();
                    fb::accepted(f,accepted,receipt,&current);
                    return fb::finish(w,500);
                };
                auto pendingBytes=[&]()->DWORD{
                    DWORD count{};
                    return PeekNamedPipe(client,nullptr,0,nullptr,&count,nullptr)?count:MAXDWORD;
                };
                auto packet=[&](unsigned seq,BYTE mask,BYTE right,BYTE left,BYTE motorR,BYTE motorL){
                    BYTE raw[78]{};DWORD size{};
                    if(pendingBytes()!=w.length || !ReadFile(client,raw,w.length,&size,nullptr) || size!=w.length)return false;
                    if(bt){
                        uint32_t crc{};memcpy(&crc,raw+74,4);
                        if(raw[0]!=0x31 || raw[1]!=((seq&15)<<4) || raw[2]!=16 || crc!=sd::reportCrc(raw,0xa2))return false;
                    }else if(raw[0]!=2)return false;
                    const auto* body=raw+(bt?3:1);
                    return body[0]==mask && !body[1] && body[2]==motorR && body[3]==motorL &&
                        body[10]==right && body[21]==left && !body[38] && !body[44];
                };
                // Matches the output of SonyDualManagedProtocolTests.cs.
                auto ack=json::parse(R"({"ok":true,"sonyDualEffects":{"binding":1,"source":41,"revision":2,"mask":12,"effects":"21212121212121212121212222222222222222222222"}})");
                auto wrongBinding=ack;wrongBinding["sonyDualEffects"]["binding"]=2u;
                auto wrongSource=ack;wrongSource["sonyDualEffects"]["source"]=40u;
                if(mode==14) {
                    const auto savedClock=g_gpdPreHostFixtureTick;
                    const auto savedLease=sd::lease;
                    const auto savedLight=InputHostVirtualIntentMutation::lightRevision.load();
                    const auto savedFrame=sd::last;
                    const auto savedSequence=sd::rawSequence;
                    g_gpdPreHostFixtureTick=GetTickCount64()+1000;
                    sd::last.revision=41;sd::last.tick=GetTickCount64();
                    sd::publishedRevision=sd::virtualRevision=41;
                    const auto priorJournal=g_hidHideVisibilityJournal;
                    const auto priorRun=g_inputHostRunId;
                    auto& ledger=g_hidHideVisibilityJournal;
                    g_inputHostRunId="sony-edit";
                    ledger={};ledger.active=true;ledger.transactionId=g_inputHostRunId;
                    ledger.physical=dualId;ledger.physicalSources={dualId};
                    ledger.hiddenByUs={U2W(dualId.deviceInstanceId),U2W(dualId.baseContainerDeviceInstanceId)};
                    HidHideVisibilitySnapshot visible{};
                    visible.valid=visible.cloaking=true;visible.inverseRaw="off";
                    visible.hidden=ledger.hiddenByUs;visible.applications={hidHideCurrentModulePath()};
                    namespace edit=ymcc::sonydual::refresh;
                    bool context=true;
                    unsigned observed=0;
                    auto commit=[&] {
                        return edit::renewLocked([&](const auto&){return context;},
                            [&](auto& result){++observed;result=visible;return true;});
                    };
                    verify("output active before error",send(ack) && packet(0,12,0x21,0x22,0,0));
                    { const InputHostVirtualIntentMutation mutation; edit::propose(intent); }
                    visible.valid=false;
                    verify("first proof unavailable, release not replay",!commit() && !sd::visibilityVerified &&
                        !fb::attached && packet(1,12,5,5,0,0) && !fb::returnTicket.after && !fb::returnTicket.ackRevision);
                    visible.valid=true;
                    verify("reproof still cannot actuate",commit() && observed==2 && !fb::attached &&
                        fb::returnTicket.after && !fb::currentReturn(fb::returnTicket,72));
                    g_gpdPreHostFixtureTick+=8;
                    sd::capture(raw->header.hDevice,dualId,raw,raw->header.dwSize,generation,static_cast<DWORD>(GetTickCount64()));
                    sd::Frame again{};
                    verify("fresh input rearmed only",sd::read(again) && !fb::attached);
                    fb::returnTicket.acknowledge(f);
                    verify("old ACK cannot restore closed writer",!fb::returnTicket.ackRevision);
                    f.ticket.intent=intent+2;f.sample.sonyRevision=again.revision;
                    f.sample.window.readStartedTick=f.sample.window.readCompletedTick=again.tick;
                    fb::returnTicket.acknowledge(f);
                    unsigned opens=0;
                    const auto consume=[&] {
                        fb::reconcile(72,true,[]{return true;},[&](auto& v){v=visible;return true;},
                            [&](const auto& t){if(fb::currentReturn(t,72))++opens;return false;});
                    };
                    consume();consume();
                    verify("only one checked reopen attempt",opens==1 && !fb::returnTicket.epoch && !fb::attached);
                    if(client!=INVALID_HANDLE_VALUE)CloseHandle(client);
                    sd::last=savedFrame;sd::rawSequence=savedSequence;sd::lease=savedLease;edit::reset();
                    sd::publishedRevision=sd::virtualRevision=41;sd::visibilityVerified=true;
                    g_hidHideVisibilityJournal=priorJournal;g_inputHostRunId=priorRun;
                    g_inputHostVirtualIntentRevision=intent;InputHostVirtualIntentMutation::lightRevision=savedLight;
                    g_gpdPreHostFixtureTick=savedClock;
                    continue;
                }
                if(mode==12 || mode==13) {
                    // An established writer must send its release and receive
                    // one feedback-free ACK before it can serve new effects.
                    const auto savedClock=g_gpdPreHostFixtureTick;
                    const auto savedLease=sd::lease;
                    const auto savedLight=InputHostVirtualIntentMutation::lightRevision.load();
                    g_gpdPreHostFixtureTick=GetTickCount64()+1000;
                    current.primarySlot=4;
                    current.readContextStable=true;
                    f.sample.window.readContextStable=true;
                    verify("owned before republish",send(ack) && packet(0,12,0x21,0x22,0,0));
                    {
                        const InputHostVirtualIntentMutation mutation;
                        fb::pump();
                        verify("editing releases once",fb::finish(w,500) && packet(1,12,5,5,0,0) && !fb::eligible(f));
                    }
                    sd::lease.id.productId=w.pid;sd::lease.id.dualLink=w.link;
                    sd::lease.after=GetTickCount64();sd::lease.intent=intent+2;
                    sd::publishedRevision=sd::virtualRevision=42;
                    f.ticket.intent=intent+2;
                    current.sonyRevision=f.sample.sonyRevision=42;
                    auto next=ack;next["sonyDualEffects"]["source"]=42u;
                    const auto empty=json::object();
                    verify("same-tick ACK cannot authorize",send(empty) && w.intent==intent);
                    g_gpdPreHostFixtureTick+=8;
                    verify("old queued effects cannot cross",!fb::eligible(f) && send(ack) && send(next) &&
                        w.intent==intent && !pendingBytes());
                    verify("rejected ACK cannot authorize",send(empty,false) && w.intent==intent);
                    f.ticket.neutral=true;
                    verify("UI ACK cannot authorize",send(empty) && w.intent==intent);
                    f.ticket.neutral=false;
                    ++current.readAttemptSequence;
                    verify("unrelated read cannot authorize",send(empty) && w.intent==intent);
                    --current.readAttemptSequence;
                    verify("clean ACK alone arms same writer without effects",send(empty) && w.intent==intent+2 &&
                        fb::eligible(f) && !pendingBytes() && !w.state.owned && !w.state.motor);
                    verify("old source stays rejected",send(ack) && !pendingBytes());
                    verify("new physical effect on later ACK",send(next) && packet(2,12,0x21,0x22,0,0));
                    f.ticket.neutral=true;
                    verify("release after new effect",send(empty) && packet(3,12,5,5,0,0));
                    verify("clean writer terminal",fb::close() && !w.io.readPending && !w.io.closing && !fb::attached);
                    if(client!=INVALID_HANDLE_VALUE)CloseHandle(client);
                    sd::publishedRevision=sd::virtualRevision=41;sd::lease=savedLease;
                    g_inputHostVirtualIntentRevision=intent;InputHostVirtualIntentMutation::lightRevision=savedLight;
                    g_gpdPreHostFixtureTick=savedClock;
                    continue;
                }
                if(mode==8 || mode==9) {
                    namespace sr=ymcc::sonydual::reader;
                    auto& r=sr::state;
                    auto& io=r.io;
                    const auto previousClock=g_gpdPreHostFixtureTick;
                    const auto previousFrame=sd::last;
                    const auto previousJournal=g_hidHideVisibilityJournal;
                    const auto previousRun=g_inputHostRunId;
                    g_gpdPreHostFixtureTick=GetTickCount64()+1000;
                    g_inputHostRunId="sony-visibility";
                    auto& j=g_hidHideVisibilityJournal;
                    j={};j.active=true;j.transactionId=g_inputHostRunId;
                    j.physical=dualId;j.physicalSources={dualId};
                    j.hiddenByUs={U2W(dualId.deviceInstanceId),U2W(dualId.baseContainerDeviceInstanceId)};
                    HidHideVisibilitySnapshot s{};
                    s.valid=s.cloaking=true;s.inverseRaw="off";
                    s.hidden=j.hiddenByUs;s.applications={hidHideCurrentModulePath()};
                    sd::last.tick=GetTickCount64();sd::last.revision=41;sd::last.direct=true;
                    sd::publishedRevision=41;sd::virtualRevision=41;
                    r.pin={};r.pin.id=dualId;r.pin.power=3;r.pin.epoch=72;r.pin.generation=generation;
                    r.pin.intent=intent;r.pin.sequence=sd::rawSequence;r.pin.raw=sd::last.device;
                    r.pin.revision=41;r.pin.publication=sd::last.publication;
                    const auto readPath=path+L".rx";
                    io.device=CreateNamedPipeW(readPath.c_str(),PIPE_ACCESS_INBOUND|FILE_FLAG_FIRST_PIPE_INSTANCE|FILE_FLAG_OVERLAPPED,
                        PIPE_TYPE_BYTE|PIPE_READMODE_BYTE|PIPE_WAIT|PIPE_REJECT_REMOTE_CLIENTS,1,4096,4096,0,nullptr);
                    HANDLE feed=io.device==INVALID_HANDLE_VALUE ? INVALID_HANDLE_VALUE : CreateFileW(readPath.c_str(),
                        GENERIC_WRITE,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
                    io.ovEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);io.buf.resize(78);
                    io.bound=feed!=INVALID_HANDLE_VALUE && io.ovEvent;sr::work=true;
                    r.floor=GetTickCount64();sr::pump();
                    verify("actual pending read and active trigger before visibility loss",
                        io.readPending && send(ack) && packet(0,12,0x21,0x22,0,0));
                    unsigned reads{},opens{};
                    bool context=true;
                    auto cycle=[&](bool intact,uint64_t epoch=72) {
                        fb::reconcile(epoch,intact,[&]{return context;},
                            [&](auto& v){++reads;v=s;return true;},
                            [&](const fb::ReturnTicket& grant){++opens;return fb::currentReturn(grant,epoch);});
                    };
                    cycle(false,73);
                    verify("unrelated Host observation cannot revoke",sd::visibilityVerified && fb::attached && !reads);
                    cycle(false);
                    if(io.closing && io.ovEvent){WaitForSingleObject(io.ovEvent,1000);sr::pump();}
                    verify("loss sends only release and cancels pending reader",packet(1,12,5,5,0,0) &&
                        !fb::attached && !sd::visibilityVerified && !sr::work && !io.readPending && io.device==INVALID_HANDLE_VALUE);
                    verify("dormant pointer cannot act as a sample",sd::last.device && !sd::last.generation &&
                        !sd::publishedRevision && !sd::virtualRevision && !sd::read(bus) &&
                        !sd::fresh(sd::last,GetTickCount64(),generation,3) && !r.pin.owner());
                    if(feed!=INVALID_HANDLE_VALUE)CloseHandle(feed);
                    if(client!=INVALID_HANDLE_VALUE)CloseHandle(client);
                    auto& duty=fb::returnTicket;
                    verify("restore pending only for clean IO",duty.epoch==72 && !duty.ackRevision);
                    cycle(false);context=false;cycle(true);
                    verify("no full query on persistent loss or retired context",!reads && !opens);
                    context=true;s.inverseRaw="on";cycle(true);
                    verify("slim visibility cannot override inverse",!sd::visibilityVerified && reads==1 && !opens);
                    s.inverseRaw="off";s.applications.clear();cycle(true);
                    verify("missing application requires full reproof",!sd::visibilityVerified && reads==2 && !opens);
                    s.applications={hidHideCurrentModulePath()};s.hidden.pop_back();cycle(true);
                    verify("root still missing",!sd::visibilityVerified && reads==3 && !opens);
                    s.hidden=j.hiddenByUs;cycle(true);cycle(true);
                    verify("verified visibility alone never reopens feedback",sd::visibilityVerified && reads==4 &&
                        !opens && !fb::attached && duty.after && !sd::read(bus));
                    auto rearmed=r.pin;
                    rearmed.revision=sd::last.revision;
                    g_gpdPreHostFixtureTick+=64;
                    bytes[5]=8;
                    const auto fresh=GetTickCount64();
                    verify("new read with exact origin restores input only",
                        sr::publish(rearmed,bytes,78,fresh,fresh) && sd::read(bus) && bus.revision!=41 && !fb::attached);
                    f.sample.sonyRevision=sd::last.revision;f.sample.window.readStartedTick=duty.after;
                    duty.acknowledge(f);
                    verify("old read cannot confirm mailbox disarm",!duty.ackRevision);
                    f.sample.window.readStartedTick=fresh;f.ticket.neutral=true;duty.acknowledge(f);
                    verify("UI neutral not a live source",!duty.ackRevision);
                    f.ticket.neutral=false;f.rejected=true;duty.acknowledge(f);
                    verify("rejected submit cannot arm recovery",!duty.ackRevision);
                    f.rejected=false;duty.acknowledge(f);
                    verify("new accepted source can request recovery",fb::currentReturn(duty,72));
                    const auto held=duty;
                    ++duty.generation;
                    verify("topology change blocks automatic output",!fb::currentReturn(duty,72));
                    duty=held;++duty.intent;
                    verify("intent change blocks automatic output",!fb::currentReturn(duty,72));
                    duty=held;duty.raw=reinterpret_cast<HANDLE>(408);
                    verify("different handle blocks same model",!fb::currentReturn(duty,72));
                    duty=held;
                    if(mode==9)s.hidden.clear();
                    cycle(true);
                    verify("single reopen only after second complete proof",reads==5 && opens==(mode==8?1u:0u) &&
                        !duty.epoch && sd::visibilityVerified==(mode==8));
                    for(unsigned i=0;i<12;++i)cycle(mode==8);
                    verify("steady state does not poll or open again",reads==5 && opens==(mode==8?1u:0u));
                    sd::visibilityVerified=true;sd::last=previousFrame;sd::publishedRevision=41;sd::virtualRevision=41;
                    sd::available=true;g_inputHostRunId=previousRun;g_hidHideVisibilityJournal=previousJournal;
                    g_gpdPreHostFixtureTick=previousClock;
                    continue;
                }
                if(mode>=2) {
                    const auto previousClock=g_gpdPreHostFixtureTick;
                    g_gpdPreHostFixtureTick=1000000;
                    const json idle=json::object();
                    auto off=ack;
                    off["sonyDualEffects"]["revision"]=1u;
                    off["sonyDualEffects"]["effects"]="05000000000000000000000500000000000000000000";
                    auto btReport=[&](bool extended) {
                        BYTE data[78]{};
                        data[0]=extended?0x31:1;
                        auto a=data+(extended?2:1);
                        a[0]=a[1]=a[2]=a[3]=128;a[extended?7:4]=8;
                        if(extended) {
                            a[32]=0x81;a[36]=0x82;
                            const auto checkValue=sd::inputCrc(data);memcpy(data+74,&checkValue,4);
                        }
                        XINPUT_GAMEPAD pad{};
                        return sd::decode(w.pid,L::bluetooth,data,78,pad,&current.sonySurface) &&
                            current.sonySurface.full==extended;
                    };
                    if(mode==11) {
                        const auto config=g_realStickTest;
                        g_realStickTest={};auto& cfg=g_realStickTest;
                        cfg.enabled=cfg.virtualTargetEnabled=cfg.motionActionEnabled=cfg.motionEnabled=cfg.targetGyroEnabled=true;
                        cfg.steamControlled=false;cfg.motionTriggerResolved=false;
                        verify("unresolved trigger never primes",btReport(false) && send(idle) && !pendingBytes());
                        cfg.motionTriggerResolved=true;
                        f.ticket.neutral=true;
                        verify("UI never primes local motion",send(idle) && !pendingBytes());f.ticket.neutral=false;
                        verify("local motion requests enhanced input without effects",send(idle) &&
                            w.bluetooth.requested && packet(0,0,0,0,0,0));
                        verify("local motion no repeated writes",send(idle) && !pendingBytes() && w.reports==1);
                        g_gpdPreHostFixtureTick+=24;
                        verify("full input confirms mode",btReport(true) && send(idle) && w.bluetooth.observed &&
                            !pendingBytes() && !w.state.owned && !w.state.motor);
                        g_realStickTest=config;
                        verify("local motion no actuator cleanup",fb::close() && !w.stops);
                        if(client!=INVALID_HANDLE_VALUE)CloseHandle(client);
                        g_gpdPreHostFixtureTick=previousClock;
                        continue;
                    }
                    if(mode==10) {
                        const bool oldSteam=g_realStickTest.steamControlled;
                        const bool oldGyro=g_realStickTest.targetGyroEnabled,oldMotion=g_realStickTest.motionEnabled;
                        g_realStickTest.steamControlled=true;g_realStickTest.targetGyroEnabled=true;
                        g_realStickTest.motionEnabled=false;
                        verify("gyro off never requests mode",btReport(false) && send(idle) && !pendingBytes());
                        g_realStickTest.motionEnabled=true;f.ticket.neutral=true;
                        verify("UI never requests motion mode",send(idle) && !pendingBytes());
                        f.ticket.neutral=false;
                        current.readAttemptSequence++;
                        verify("different read cannot request enhanced input",send(idle) && !pendingBytes());
                        current.readAttemptSequence--;
                        verify("denied ACK cannot request enhanced input",send(idle,false) && !pendingBytes());
                        verify("Steam motion without game rumble requests enhanced input once",
                            send(idle) && w.bluetooth.requested && packet(0,0,0,0,0,0));
                        verify("no repeats or actuator writes",send(idle) && !pendingBytes() && w.reports==1);
                        g_gpdPreHostFixtureTick+=24;
                        verify("mode confirmed only by enhanced input",btReport(true) && send(idle) &&
                            w.bluetooth.observed && !pendingBytes() && !w.state.owned && !w.state.motor);
                        g_realStickTest.steamControlled=oldSteam;g_realStickTest.targetGyroEnabled=oldGyro;
                        g_realStickTest.motionEnabled=oldMotion;
                        verify("close motion-only writer without reset effects",fb::close() && !w.stops);
                        if(client!=INVALID_HANDLE_VALUE)CloseHandle(client);
                        g_gpdPreHostFixtureTick=previousClock;
                        continue;
                    }
                    verify("simple packet idle and release never change mode",btReport(false) &&
                        send(idle) && send(off) && !w.bluetooth.requested && !pendingBytes());
                    current.primarySlot=0;
                    verify("not a fabricated slot",send(ack) && !pendingBytes());
                    current.primarySlot=4;current.sonyRevision=42;
                    verify("a different snapshot cannot arm",send(ack) && !pendingBytes());
                    current.sonyRevision=41;current.readContextStable=false;
                    verify("unstable read cannot arm",send(ack) && !pendingBytes());
                    current.readContextStable=true;f.ticket.neutral=true;
                    verify("UI neutral cannot arm",send(ack) && !pendingBytes());
                    f.ticket.neutral=false;
                    verify("rejected frame cannot arm",send(ack,false) && !pendingBytes());
                    sd::visibilityVerified=false;
                    verify("no visibility proof cannot arm",send(ack) && !pendingBytes());
                    sd::visibilityVerified=true;
                    verify("no wrong binding or source",send(wrongBinding) && send(wrongSource) && !pendingBytes());
                    f.gameMotorBinding=1;f.gameMotorReply.valid=true;f.gameMotorReply.compatibility=2;
                    verify("motor zero alone does not prime",send(idle) && !pendingBytes());
                    f.gameMotorReply.left=90;f.gameMotorReply.right=70;
                    const bool requested=send(mode==6?idle:ack);
                    BYTE init[78]{};DWORD got{};
                    const bool delivered=pendingBytes()==78 && ReadFile(client,init,78,&got,nullptr) && got==78;
                    uint32_t crc{};memcpy(&crc,init+74,4);
                    verify("only mode tag and CRC, no LED, trigger, audio or motor",requested && delivered &&
                        init[0]==0x31 && init[1]==0 && init[2]==0x10 &&
                        std::all_of(init+3,init+74,[](BYTE x){return !x;}) && crc==sd::reportCrc(init,0xa2));
                    verify("first actual effect pending, not counted as owned",w.bluetooth.waiting() &&
                        !w.state.owned && !w.state.motor && w.state.wantsActuation() && w.reports==1 && !w.stops);
                    f.gameMotorBinding=0;f.gameMotorReply={};
                    g_gpdPreHostFixtureTick+=8;
                    verify("simple updates never flood",send(idle) && !pendingBytes() && w.reports==1);
                    if(mode==2 || mode==6) {
                        verify("early full input waits for settling",btReport(true) && send(idle) && !pendingBytes());
                        g_gpdPreHostFixtureTick+=8;
                        verify("first game output follows confirmed input even without repeated effect",send(idle) &&
                            w.bluetooth.observed && (mode==6?packet(1,3,0,0,70,90):packet(1,15,0x21,0x22,70,90)));
                        verify("no replay on later empty live frames",send(idle) && !pendingBytes());
                        verify("downgrade sends release not new feedback",btReport(false) && send(idle) &&
                            (mode==6?packet(2,3,0,0,0,0):packet(2,15,5,5,0,0)));
                        ack["sonyDualEffects"]["revision"]=3u;
                        verify("simple downgrade cannot retrigger or reprime",send(ack) && !pendingBytes() && w.reports==3);
                    } else if(mode==3) {
                        f.ticket.neutral=true;
                        verify("intervening UI clears not-yet-owned effect without cleanup I/O",
                            send(idle) && !pendingBytes() && !w.state.dirty());
                        f.ticket.neutral=false;g_gpdPreHostFixtureTick+=16;
                        verify("no effect after returning from UI",btReport(true) && send(idle) && !pendingBytes());
                    } else if(mode==4) {
                        g_gpdPreHostFixtureTick+=93;
                        verify("after 101 ms even full input cannot replay the pending edge",btReport(true) &&
                            send(idle) && w.bluetooth.expired && !pendingBytes() && !w.state.dirty());
                        ack["sonyDualEffects"]["revision"]=3u;
                        verify("new effect after full report remains usable",send(ack) && packet(1,12,0x21,0x22,0,0));
                        f.ticket.neutral=true;
                        verify("paid after delayed recovery",send(idle) && packet(2,12,5,5,0,0));
                    } else if(mode==5) {
                        auto stop=off;stop["sonyDualEffects"]["revision"]=3u;
                        f.gameMotorBinding=1;f.gameMotorReply.valid=true;f.gameMotorReply.compatibility=1;
                        verify("stop supersedes pending first effect",send(stop) && !pendingBytes() && !w.state.dirty());
                        f.gameMotorBinding=0;f.gameMotorReply={};g_gpdPreHostFixtureTick+=16;
                        verify("cancelled effects stay silent on a later full report",btReport(true) && send(idle) && !pendingBytes());
                    } else {
                        g_gpdPreHostFixtureTick+=96;
                        verify("simple timeout clears pending edge",send(idle) && !pendingBytes() && w.bluetooth.expired && !w.state.dirty());
                        ack["sonyDualEffects"]["revision"]=4u;
                        verify("timeout never retries on repeated activity",send(ack) && !pendingBytes() && w.reports==1);
                    }
                    verify("all I/O drained without duplicate cleanup",fb::close() && !fb::attached &&
                        !w.io.readPending && !w.io.closing && w.reports==w.completed && !w.state.owned && !w.state.motor);
                    if(client!=INVALID_HANDLE_VALUE)CloseHandle(client);
                    g_gpdPreHostFixtureTick=previousClock;
                    continue;
                }
                verify("wrong binding and source stay silent",send(wrongBinding) && send(wrongSource) && pendingBytes()==0);
                f.gameMotorBinding=1;f.gameMotorReply.valid=true;f.gameMotorReply.compatibility=1;
                f.gameMotorReply.left=90;f.gameMotorReply.right=70;
                verify("accepted effects and rumble",send(ack) && packet(0,15,0x21,0x22,70,90));
                f.gameMotorReply={};f.gameMotorBinding=0;
                verify("duplicate ACK stays silent",send(ack) && pendingBytes()==0);
                f.ticket.neutral=true;
                verify("UI neutral pays both effects and vibration",send(ack) && packet(1,15,5,5,0,0));
                verify("repeated neutral quiet",send(ack) && pendingBytes()==0);
                f.ticket.neutral=false;
                ack["sonyDualEffects"]["revision"]=3u;
                verify("rearm after neutral",send(ack) && packet(2,12,0x21,0x22,0,0));
                sd::publishedRevision=42;fb::pump();
                verify("source loss pays release only",fb::finish(w,500) && packet(3,12,5,5,0,0));
                verify("retired source cannot actuate",send(ack) && pendingBytes()==0);
                sd::publishedRevision=41;
                verify("rejected submit cannot actuate",send(ack,false) && pendingBytes()==0);
                verify("terminal cleanup",fb::close() && !fb::attached && !w.io.readPending && w.completed==4 &&
                    w.io.device==INVALID_HANDLE_VALUE && !w.io.ovEvent);
                if(client!=INVALID_HANDLE_VALUE)CloseHandle(client);
            }
            g_inputHostGameMotorBindingGeneration=oldBinding;g_inputHostRequestedPersonaMatchesBound=oldMatched;
            g_inputCaptureStop=oldCaptureStop;sd::publishedRevision=oldRev;sd::virtualRevision=oldVirtualRev;
        }
        sd::identity.sourcePath="other";
        check("Dual never follows replacement",!sd::read(bus));
        sd::retire();check("Dual stop revokes prior frame",!liveAllowed());
        ticket.neutral=true;check("Dual cleanup neutral remains admissible",liveAllowed());
        g_inputHostEpochMirror=oldHost;
        sd::last={};sd::identity={};sd::publishedRevision=0;sd::available=false;
        g_padConnected=connected;g_externalPriorityPolicyEnabled=savedPriority;
        g_powerGeneration=savedPower;g_powerLifecycle=savedPhase;g_hardwareWriteGate=savedGate;g_inputReady=savedReady;
        sd::Frame f{};f.device=reinterpret_cast<HANDLE>(1);f.tick=10;f.power=5;f.generation=4;
        check("Dual expiry, unplug and resume",sd::fresh(f,100,4,5) && !sd::fresh(f,261,4,5) &&
            !sd::fresh(f,100,5,5) && !sd::fresh(f,100,4,6));
    }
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
        using ymcc::gameInventory::workingSetIntervalMs;
        check("light proof: background refresh precedes TTL by one existing topology pass",
            workingSetIntervalMs(true,false,false)+ymcc::gameInventory::topologyIntervalMs==30000);
        check("light proof: inactive, foreground and manual retain original schedule",
            workingSetIntervalMs(false,false,false)==30000 && workingSetIntervalMs(true,true,false)==30000 &&
            workingSetIntervalMs(true,false,true)==30000);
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
            {YmccFamily::ValveSteamDeck,"Valve","Jupiter",Profile::Unsupported},
            {YmccFamily::ValveSteamDeck,"Valve","Galileo",Profile::Unsupported}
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
            // Inject only the presentation result, not a live foreground
            // window or Steam. Exercise the production Sony UI demand with
            // this board's real light lease, ticket, power and fallback.
            {
                namespace fg=ymcc::sonydual::foreground;
                const auto oldFse=g_focusIsolationNonSteamFse.load();
                const auto oldVirtual=g_realStickTest.virtualTargetEnabled;
                const auto oldDemand=fg::demand.load();
                const auto oldHeartbeat=fg::heartbeat.load();
                const auto oldPublished=ymcc::sonydual::publishedRevision.load();
                const auto label=std::string("Dual FSE ")+machine.board+" ";
                auto verify=[&](const char* key,bool ok){check((label+key).c_str(),ok);};
                const uint64_t source=810;
                g_realStickTest.virtualTargetEnabled=false;
                ymcc::sonydual::publishedRevision=source;
                fg::withdraw();
                auto sample=[&](uint64_t delta){
                    g_gpdPreHostFixtureTick=now+delta;fg::ui(source);
                    return fg::recent(source,g_gpdPreHostFixtureTick);
                };
                verify("Steam ACK prevents ordinary hide",!sample(200) && retained());
                lease->fallback=true;
                verify("failed Steam route requests exact ordinary owner",sample(240));
                lease->fallback=false;
                verify("renewed light lease withdraws ordinary",!sample(280) && retained());
                g_focusIsolationNonSteamFse=true;
                verify("non-Steam Xbox shell cannot borrow Steam lease",sample(320) &&
                    !g_focusLightIsolationTicket.load() && !focusLightNoGameQualified(GetTickCount64()));
                g_controllerFrontendIsolationEnabled=false;
                verify("preference off withdraws shell demand",!sample(360));
                g_controllerFrontendIsolationEnabled=true;
                verify("preference on reoffers current Sony only",sample(400));
                g_realStickTest.virtualTargetEnabled=true;
                verify("virtual handoff drops native demand",!sample(440));
                g_realStickTest.virtualTargetEnabled=false;
                g_focusIsolationNonSteamFse=false;
                g_focusLightIsolationTicket.store(proof);
                verify("return to Steam suppresses native demand",!sample(480) && retained());
                auto startedGame=std::make_shared<NativeGameValveSnapshot>(*observation);
                startedGame->game.pid=81;
                g_gameValveObservation.store(startedGame);
                verify("game start revokes light",sample(520) && !focusLightIsolationCurrent());
                g_gameValveObservation.store(observation);g_focusLightIsolationTicket.store(proof);
                g_focusIsolationNonSteamFse=oldFse;g_realStickTest.virtualTargetEnabled=oldVirtual;
                fg::demand=oldDemand;fg::heartbeat=oldHeartbeat;ymcc::sonydual::publishedRevision=oldPublished;
            }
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
                const auto savedIntent=g_steamLightGamepadIntent.load();
                lease->session=g_focusSessionSequence;
                auto on=std::make_shared<SteamLightGamepadIntent>();
                on->enabled=true;on->proof=proof;on->lease=lease;on->session=g_focusSessionSequence;
                on->deadline=now+2984;
                g_steamLightGamepadIntent.store(on);
                const auto busyProbe=[&](){
                    bool deferred=false;
                    // The fixture thread owns the actual nonrecursive transaction
                    // mutex. Never wait for it on the failing reader thread.
                    std::lock_guard<InputHostMutex> owner(g_inputHostMx);
                    bool accepted=true;
                    bool physical=false;
                    std::thread reader([&]{
                        accepted=focusLightIsolationCurrent(&deferred);
                        physical=msiNativeForegroundUiEligible();
                    });
                    reader.join();
                    return !accepted && deferred && !physical;
                };
                const bool firstBusy=busyProbe();
                g_gpdPreHostFixtureTick+=19;
                check("light ACK: transient Host reader cannot authorize or release",firstBusy && busyProbe() &&
                    lease->hostBusyWindows==1 && retained() && g_steamLightGamepadIntent.load()==on);
                g_gpdPreHostFixtureTick+=13;
                check("light ACK: repeated contention cannot slide the bound",!busyProbe() && !g_focusLightIsolationTicket.load());
                const auto rejects=[&](){
                    g_focusLightIsolationTicket.store(proof);lease->hostBusyUntil=0;
                    return !busyProbe() && !g_focusLightIsolationTicket.load();
                };
                lease->acknowledgedDeadline=g_gpdPreHostFixtureTick;
                check("light ACK: expired proof cannot defer OFF",rejects());
                lease->acknowledgedDeadline=now+2984;
                lease->fallback=true;
                check("light ACK: fallback always wins",rejects());
                lease->fallback=false;
                ++g_xinputTopologyEpoch;
                check("light ACK: topology change wins during contention",rejects());
                --g_xinputTopologyEpoch;
                auto positive=std::make_shared<NativeGameValveSnapshot>(*observation);
                positive->game.pid=71;g_gameValveObservation.store(positive);
                check("light ACK: positive game always wins",rejects());
                g_gameValveObservation.store(observation);
                g_machineIdentity.family=machine.family==YmccFamily::Gpd?YmccFamily::OneXPlayer:YmccFamily::Gpd;
                check("light ACK: other chassis cannot defer OFF",rejects());
                g_machineIdentity.family=machine.family;
                g_steamLightGamepadIntent.store(savedIntent);
                g_focusLightIsolationTicket.store(proof);
            }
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
