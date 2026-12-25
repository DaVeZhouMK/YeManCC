import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const root = path.resolve(import.meta.dirname, '..');
const [output, header = path.join(root, 'native/msi_native_foreground_isolation_runtime.h'),
  mainPath = path.join(root, 'native/main.cpp')] = process.argv.slice(2);
assert.ok(output, 'Expected an output directory');
const dir = path.resolve(output);
fs.mkdirSync(dir, { recursive: true });
assert.equal(path.relative(dir, fs.realpathSync(dir)), '', 'Output directory must resolve to itself');
for (const name of ['fixture.cpp', 'fixture.obj', 'compile.cmd', 'compile.log', 'test.exe', 'result.json']) {
  assert.equal(fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false }), undefined,
    `Output already contains fixture file: ${name}`);
}
const main = fs.readFileSync(mainPath, 'utf8');
const isolation = fs.readFileSync(header, 'utf8');
const supported = extract(isolation, 'nativeDesktopMouseSupported').code;
const samePower = isolation.includes('static bool nativeDesktopMouseRequestSamePower(') ?
  extract(isolation, 'nativeDesktopMouseRequestSamePower').code : '';
const current = extract(isolation, 'nativeDesktopMouseRequestCurrent').code;
const matches = extract(main, 'nativeDesktopMouseRequestMatches').code;
const release = extract(main, 'nativeDesktopMouseReturn').code;
const fail = extract(main, 'nativeDesktopMouseFail').code;
const reoffer = isolation.includes('static void nativeDesktopMouseReofferAfterReturn(') ?
  extract(isolation, 'nativeDesktopMouseReofferAfterReturn').code : '';
const clear = extract(isolation, 'msiNativeForegroundClearLeaseLocked').code;
const coldReturn = extract(isolation, 'nativeDesktopMouseAcknowledgeColdReturnLocked').code;
assert.match(extract(isolation, 'msiNativeForegroundHandleWork').code,
  /std::lock_guard<std::mutex> leaseLock\(g_msiNativeForegroundMx\);[\s\S]*?if\(!s.active\)nativeDesktopMouseAcknowledgeColdReturnLocked\(\);/);
const startCandidate = main.includes('static std::shared_ptr<const NativeDesktopMouseCandidate> nativeDesktopMouseStartCandidate(') ?
  extract(main, 'nativeDesktopMouseStartCandidate').code :
  'static std::shared_ptr<const NativeDesktopMouseCandidate> nativeDesktopMouseStartCandidate(const std::shared_ptr<const NativeDesktopMouseRequest>& failed,std::uint64_t power) { return failed?nullptr:nativeDesktopMouseCandidate(power); }';
const state = extract(main, 'nativeDesktopMouseState').code;
const fseRetry = main.includes('static std::uint64_t nativeDesktopMouseFseRetryEpoch(') ?
  extract(main, 'nativeDesktopMouseFseRetryEpoch').code : '';
const focusIdentity = fseRetry ? main.match(/^struct DesktopMouseFocusIdentity \{[\s\S]*?^\};/m)?.[0] : '';
assert.ok(!fseRetry || focusIdentity, 'Expected the production foreground identity');
const claim = extract(main, 'nativeDesktopMouseClaimOutput').code;
const apply = extract(main, 'mouseModeApplyState').code;
const prepare = apply.match(/^    if\(prepare\)\{[\s\S]*?^    \}(?=\r?\n    bool joyEnableUnchanged)/m)?.[0];
assert.ok(prepare, 'Expected the production request preparation branch');
fs.writeFileSync(path.join(dir, 'fixture.cpp'), `
#include <windows.h>
#include "mouse_mode_policy.h"
#include "desktop_mouse_fse_recovery.h"
#include <cstdio>
#include "native_foreground_source_policy.h"
enum class YmccFamily { Other, MsiClaw, Rog };
static auto profile = ymcc::nativeForeground::Profile::Gpd;
[[maybe_unused]] static auto nativeForegroundProfile() { return profile; }
static struct { std::string deviceClass,manufacturer,product; YmccFamily family{}; bool resolved=false; } g_machineIdentity;
static bool ymccIsRogFamily(){return g_machineIdentity.family==YmccFamily::Rog;}
static ymcc::mousePolicy::VirtualTakeover g_desktopMouseTakeover;
static std::atomic<bool> g_exitRequested{false},g_desktopMouseBackendSelected{true};
static std::atomic<std::uint64_t> g_sharedPowerSuspendSerial{1},g_desktopMouseSafety{1};
static std::atomic<std::uint64_t> g_desktopMouseFocusEpoch{1};
${fseRetry ? `namespace ymcc::mousePolicy { struct ForegroundImageIdentity; }
${focusIdentity}
static std::atomic<std::shared_ptr<const DesktopMouseFocusIdentity>> g_desktopMouseFocusIdentity;
static std::atomic<std::uint64_t> g_desktopMouseBoundary{1},g_desktopMouseFseRetrySpent{0};
static void appendNativeLifecycleLog(const char*,const ymcc::mousePolicy::Json&) {}` : ''}
static std::atomic<int> g_mousePolicyMode{1};
namespace ymccBackgroundUi { static bool queryFseActive(bool){return false;} }
static std::uint64_t fixturePower=1,fixtureTick=1000;
static std::uint64_t currentPowerGeneration() { return fixturePower; }
#define GetTickCount64() fixtureTick
#include "external_controller_priority_policy.h"
static std::atomic<std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan>> g_externalPriorityDesktopMouseLoan;
struct NativeDesktopMouseRequest {
    std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan> externalLoan;
    static constexpr int kFresh = 1, kOutputClaimed = 2;
    static constexpr unsigned kSourceDisconnected = 1, kLeaseReturned = 2, kColdTimeout = 4;
    static constexpr unsigned kColdSourceDisconnected = 8;
    static constexpr unsigned kSummonReturnHandoff = 16;
    static constexpr unsigned kRefreshVetoReturned = 32;
    static constexpr unsigned kStartupProofTimeoutReturned=64;
    static constexpr unsigned kExternalGapReturned=128;
    static constexpr unsigned kEarlyTopologyReturned=256,kRootRebindReturned=512;
    mutable std::atomic<std::uint64_t> rootReturnedAt{0},desktopResumeAt{0};
    static constexpr unsigned kStartupRetryReturned=kRefreshVetoReturned|kStartupProofTimeoutReturned|kExternalGapReturned|kEarlyTopologyReturned|kRootRebindReturned;
    mutable std::atomic<bool> externalStartupGap{false};
    static constexpr std::uint64_t kStartupTimeoutMs = 12000;
    mutable std::atomic<int> input{0};
    mutable std::atomic<std::uint64_t> startupProofUntil{0};
    mutable std::atomic<unsigned> reconnect{0};
    mutable std::atomic<bool> visibilityStarted{false};
    std::uint64_t sourceRetryDue=0,logSequence=0;
    bool refreshVetoRetrySpent=false;
    std::uint64_t power=1, suspend=1, started=1000, boundary=1, focus=0;
    int mode=1;
    std::string reader;
    std::wstring route;
    bool topologyReady = true;
    bool startupTopologyReady() const noexcept { return topologyReady; }
};
static std::atomic<std::shared_ptr<const NativeDesktopMouseRequest>> g_nativeDesktopMouseRequest, g_nativeDesktopMouseRefreshed;
static bool focusCurrent=true;
static unsigned resumeWakes=0;
static struct Policy {void desktopResumed(){++resumeWakes;}} g_mousePolicy;
${extract(main,'desktopMouseDesktopReturn').code}
namespace ymcc::keyboardEvents {enum class SourceId{ReturnToDesktop};}
static void keyboardModifierObserveSelfSend(ymcc::keyboardEvents::SourceId,INPUT*,UINT,UINT){}
static HWND g_hwnd=nullptr;
static void hideWindowAnimated(HWND){}
static UINT insertedCount=4;
static UINT fixtureSend(UINT count,INPUT*,int){return count==4?insertedCount:count;}
#define IsWindow(hwnd) ((hwnd)!=nullptr)
#define SendInput fixtureSend
${extract(main,'returnToDesktop').code}
#undef SendInput
#undef IsWindow
static bool nativeDesktopMouseColdFocusCurrent(const NativeDesktopMouseRequest&,bool=false,bool=false) noexcept { return focusCurrent; }
static void nativeDesktopMouseSetRequest(std::shared_ptr<const NativeDesktopMouseRequest> request) { g_nativeDesktopMouseRequest.store(std::move(request)); }
static std::atomic<bool> g_externalPriorityPolicyEnabled{false},g_externalPriorityVirtualSuspended{false};
static std::atomic<DWORD> g_externalPrioritySourceMask{0};
${extract(isolation, 'externalPriorityOwnsNativeInput').code}
${extract(isolation, 'externalPriorityDesktopMouseLoanCurrent').code}
static unsigned inputWakes=0;
static void nativeDesktopMouseInputChanged() { ++inputWakes; }
static void nativeDesktopMouseRetryAvailable() { ++inputWakes; }
struct NativeDesktopMouseCandidate { static constexpr unsigned kWakeStart=2, kWakeInitialStart=4; std::wstring route; bool singlePad;
    struct Tick {std::uint64_t value=0;std::uint64_t load(std::memory_order)const{return value;}} sampleTick;
    struct Wake {void fetch_or(unsigned,std::memory_order)const{}} wakeOnFreshRead;
};
static std::shared_ptr<const NativeDesktopMouseCandidate> liveCandidate;
static auto nativeDesktopMouseCandidate(std::uint64_t generation,const std::wstring* =nullptr,unsigned=0,bool=false) { return generation==fixturePower?liveCandidate:nullptr; }
static unsigned queues=0;
[[maybe_unused]] static void msiNativeForegroundQueue() { ++queues; }
static bool inputHostQueueLifecycleWork(const char*) { return true; }
static void msiNativeForegroundSetGameSourceWatchLocked(unsigned) {}
static void msiNativeForegroundReceipt(const char*, const char*) {}
static std::atomic<bool> g_msiNativeForegroundCyclePending{false},g_postHideCycleOwned{false},
    g_coldReturnCycleOwned{false},g_msiNativeForegroundWorkPowerDeferred{false};
static std::atomic<std::uint64_t> g_desktopRefreshProofDue{0},g_msiNativeForegroundSourceSettleDue{0},g_nativeForegroundReturnRetryDue{0};
static std::atomic<std::uint64_t> g_nativeDesktopMouseVisibilityEpoch{0};
struct FixtureSession {
    bool terminal=false, nativeVisibility=true;
    unsigned revision=1;
    const FixtureSession* record() const { return this; }
    bool completeVisibility(unsigned, unsigned) const { return terminal; }
};
struct MsiNativeForegroundLease {
    bool active=false, nativeRefreshWriter=false, cycleProcess=false, gameSourceRecheck=false;
    bool cloakChanged=false, coldReturnCycle=false, postHideCycle=false;
    bool desktopStartupProofTimedOut=false,desktopStartupRefreshVeto=false,desktopEarlyTopologyLost=false,desktopRootRebind=false,configurationReturned=false,cycleForRestore=false;
    bool cycleIssued=false,cycleAccepted=false,refreshSeriesActive=false,restorePending=false;
    std::uint64_t desktopRefreshProofDeadline=0;
    ymcc::nativeForeground::Profile profile=ymcc::nativeForeground::Profile::Gpd;
    std::shared_ptr<const NativeDesktopMouseRequest> desktopMouse;
    std::optional<FixtureSession> nativeVisibilitySession;
    unsigned nativeVisibilityTransaction=0,attemptedEdge=0,coldReturnReceipt=0;
    std::vector<std::string> deferredVirtualWork;
    std::vector<std::wstring> owned;
    HANDLE postHideCancelEvent=nullptr;
    HANDLE postHideHostProcess=nullptr;
    std::uint64_t desktopReturnPlanRetryDue=0,desktopLoanReturnRefreshDeadline=0;
};
static MsiNativeForegroundLease g_msiNativeForegroundLease;
${supported}
${samePower}
${current}
static std::mutex g_msiNativeForegroundMx;
${extract(isolation, 'msiNativeForegroundDesktopMouseRefreshing').code}
${matches}
${fseRetry}
${extract(main, 'nativeDesktopMouseStartupRetryCurrent').code}
${extract(main, 'nativeDesktopMouseColdHandoffCurrent').code}
${startCandidate}
// Model only device selection here. The full TU exercises Sony visibility and claim.
namespace ymcc::sonydual::desktop {
inline bool claim(){return false;}
inline void withdraw(){}
inline int state(){return 0;}
inline std::uint64_t source{},started{};
inline std::uint64_t preferred(){return source;}
inline bool begin(std::uint64_t rev){
    if(!rev || rev!=source || g_nativeDesktopMouseRequest.load())return false;
    started=rev;return true;
}
inline bool owing=false;
}
${state}
${claim}
${fail}
${release}
${reoffer}
${coldReturn}
${extract(isolation, 'nativeDesktopMouseCompletedReturnFlags').code}
${clear}
namespace ymcc::sleeppower {struct SharedPowerV1 {std::uint64_t generation;};}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& power){power.generation=fixturePower;return true;}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& power){return power.generation==fixturePower;}
static std::string fixturePersona="disabled";
static const std::string& inputHostConfiguredPersona(){return fixturePersona;}
static std::string_view pendingStage;
static int prepareReconnect(const std::function<bool()>& requestCurrent){
    const bool prepare=true;
    const auto requestRetired=[]{return -1;};
    const auto inputPending=[](const NativeDesktopMouseRequest*,const char* stage){pendingStage=stage;return 0;};
${prepare}
    return 1;
}
int main() {
    g_machineIdentity.deviceClass = "HandheldCompanion.Devices.GPDWin5";
    if (!nativeDesktopMouseSupported() || nativeDesktopMouseState() != 1 || nativeDesktopMouseClaimOutput()) {
        std::fputs("Win5 permits desktop mouse output without a lease\\n", stderr);
        return 1;
    }
    profile = ymcc::nativeForeground::Profile::Unsupported;
    if (!nativeDesktopMouseSupported() || nativeDesktopMouseState() != 1 || nativeDesktopMouseClaimOutput()) {
        std::fputs("Win5 falls back to unisolated output without a physical profile\\n", stderr);
        return 8;
    }
    profile = ymcc::nativeForeground::Profile::Gpd;
    const auto request = std::make_shared<NativeDesktopMouseRequest>();
    request->input = NativeDesktopMouseRequest::kFresh;
    g_nativeDesktopMouseRequest = request;
    if (nativeDesktopMouseState() != 1 || nativeDesktopMouseClaimOutput()) return 2;
    g_nativeDesktopMouseRefreshed = request;
    request->topologyReady = false;
    if (nativeDesktopMouseState() != 1 || nativeDesktopMouseClaimOutput()) return 3;
    request->topologyReady = true;
    if (nativeDesktopMouseState() != 2 || !nativeDesktopMouseClaimOutput()) return 4;
    g_desktopMouseTakeover.setOwned(true);
    if (nativeDesktopMouseClaimOutput()) return 5;
    g_desktopMouseTakeover.setOwned(false);
    const auto stale = std::make_shared<NativeDesktopMouseRequest>();
    stale->visibilityStarted = true;
    g_nativeDesktopMouseRequest = stale;
    ++g_sharedPowerSuspendSerial;
    nativeDesktopMouseReturn(true);
    if (g_nativeDesktopMouseRequest.load()) {
        std::fputs("old suspend serial retained as a current source failure\\n",stderr);
        return 9;
    }
    g_sharedPowerSuspendSerial = 1;
    g_nativeDesktopMouseRequest = stale;
    ++fixturePower;
    nativeDesktopMouseReturn(true);
    if (g_nativeDesktopMouseRequest.load()) return 10;
    const auto next = std::make_shared<NativeDesktopMouseRequest>();
    next->power = fixturePower;
    g_nativeDesktopMouseRequest = next;
    auto& lease = g_msiNativeForegroundLease;
    lease.active = true;
    lease.desktopMouse = stale;
    lease.nativeVisibilitySession.emplace();
    g_msiNativeForegroundCyclePending = true;
    msiNativeForegroundClearLeaseLocked();
    if (!lease.active || queues != 0) return 11;
    g_msiNativeForegroundCyclePending = false;
    msiNativeForegroundClearLeaseLocked();
    if (!lease.active || queues != 0) return 12;
    lease.nativeVisibilitySession->terminal = true;
    msiNativeForegroundClearLeaseLocked();
    if (lease.active || queues != 1 || g_nativeDesktopMouseRequest.load() != next || nativeDesktopMouseClaimOutput()) return 13;
    lease.active = true;
    lease.desktopMouse = next;
    msiNativeForegroundClearLeaseLocked();
    if (queues != 1) return 14; // Never requeue the retiring request.
    for (int scenario=0; scenario<4; ++scenario) {
        lease.active = true;
        lease.desktopMouse = stale;
        fixtureTick = scenario==0 ? 13000 : 1000;
        next->input = scenario==1 ? -1 : 0;
        focusCurrent = scenario!=2;
        g_exitRequested = scenario==3;
        msiNativeForegroundClearLeaseLocked();
        if (lease.active || queues != 1) return 15;
    }
    g_exitRequested = false;
    focusCurrent = true;
    next->visibilityStarted = true;
    fixtureTick = 13000;
    nativeDesktopMouseReturn(true);
    if (g_nativeDesktopMouseRequest.load() != next || next->input != -1 || queues!=2 ||
        (next->reconnect.load()&NativeDesktopMouseRequest::kColdTimeout)) return 16;
    using Request=NativeDesktopMouseRequest;
    const auto failed=std::make_shared<Request>();
    failed->route=L"physical";
    failed->power=fixturePower;
    failed->visibilityStarted=true;
    failed->input=-1;
    const auto candidate=std::make_shared<NativeDesktopMouseCandidate>(NativeDesktopMouseCandidate{L"PHYSICAL",true});
    liveCandidate=candidate;
    g_nativeDesktopMouseRequest=failed;
    if(nativeDesktopMouseStartCandidate(failed,fixturePower) || nativeDesktopMouseStartCandidate({},fixturePower)!=candidate) return 17;
    failed->reconnect=Request::kSourceDisconnected;
    lease.active=true;
    lease.desktopMouse=failed;
    lease.nativeVisibilitySession.emplace();
    const auto beforeWake=inputWakes;
    msiNativeForegroundClearLeaseLocked();
    if(!lease.active || inputWakes!=beforeWake || nativeDesktopMouseStartCandidate(failed,fixturePower)) return 18;
    lease.nativeVisibilitySession->terminal=true;
    msiNativeForegroundClearLeaseLocked();
    if(lease.active || inputWakes!=beforeWake+1 || nativeDesktopMouseStartCandidate(failed,fixturePower)!=candidate ||
       nativeDesktopMouseClaimOutput() || queues!=2){
        std::fputs("confirmed reconnect was not offered after terminal return\\n",stderr);
        return 19;
    }
    g_externalPriorityPolicyEnabled=true;
    g_externalPrioritySourceMask=2;
    if(prepareReconnect([]{return true;})!=0 || g_nativeDesktopMouseRequest.load()!=failed || pendingStage!="external-priority-owner") return 60;
    g_externalPrioritySourceMask=0;
    g_externalPriorityVirtualSuspended=true;
    if(prepareReconnect([]{return true;})!=0 || g_nativeDesktopMouseRequest.load()!=failed || pendingStage!="external-priority-owner") return 61;
    g_externalPriorityPolicyEnabled=false;
    if(prepareReconnect([]{return true;})!=0 || g_nativeDesktopMouseRequest.load()!=failed || pendingStage!="external-priority-owner") return 63;
    g_externalPriorityVirtualSuspended=false;
    g_externalPriorityPolicyEnabled=true;
    unsigned ownerRaceRechecks=0;
    if(prepareReconnect([&]{if(++ownerRaceRechecks==2)g_externalPrioritySourceMask=2;return true;})!=0 ||
       g_nativeDesktopMouseRequest.load()!=failed || ownerRaceRechecks!=2 || pendingStage!="external-priority-owner") return 62;
    g_externalPrioritySourceMask=0;
    g_externalPriorityPolicyEnabled=false;
    // The exact, current route can submit while priority retains its own hide.
    g_externalPriorityPolicyEnabled=true;
    g_externalPriorityVirtualSuspended=true;
    const auto activeLoan=std::make_shared<ymcc::externalpad::DesktopMouseLoan>();
    activeLoan->power=fixturePower;
    activeLoan->suspend=g_sharedPowerSuspendSerial.load();
    activeLoan->route=L"replacement";
    g_externalPriorityDesktopMouseLoan=activeLoan;
    if(prepareReconnect([]{return true;})!=0 || pendingStage!="external-priority-owner" ||
       g_nativeDesktopMouseRequest.load()!=failed) return 66;
    activeLoan->route=candidate->route;
    failed->reconnect=Request::kLeaseReturned|Request::kExternalGapReturned;
    failed->externalLoan=std::make_shared<ymcc::externalpad::DesktopMouseLoan>();
    if(prepareReconnect([]{return true;})!=0 || pendingStage!="external-priority-owner" ||
       g_nativeDesktopMouseRequest.load()!=failed)return 91;
    failed->externalLoan=activeLoan;
    focusCurrent=false;
    if(nativeDesktopMouseStartCandidate(failed,fixturePower))return 92;
    focusCurrent=true;
    if(prepareReconnect([]{return true;})!=0 || pendingStage!="submitted" ||
       !g_nativeDesktopMouseRequest.load()->refreshVetoRetrySpent)return 93;
    g_nativeDesktopMouseRequest=failed;
    failed->externalLoan.reset();
    failed->reconnect=Request::kLeaseReturned|Request::kSourceDisconnected;
    if(prepareReconnect([]{return true;})!=0 || pendingStage!="submitted" ||
       g_nativeDesktopMouseRequest.load()->externalLoan!=activeLoan) return 67;
    {
        const auto submitted=g_nativeDesktopMouseRequest.load();
        MsiNativeForegroundLease refreshing;
        refreshing.active=true;
        refreshing.refreshSeriesActive=true;
        refreshing.desktopMouse=submitted;
        std::swap(refreshing, g_msiNativeForegroundLease);
        auto& active=g_msiNativeForegroundLease;
        if(!msiNativeForegroundDesktopMouseRefreshing(activeLoan))return 68;
        active.refreshSeriesActive=false;
        if(msiNativeForegroundDesktopMouseRefreshing(activeLoan))return 69;
        active.desktopRefreshProofDeadline=fixtureTick+20;
        if(!msiNativeForegroundDesktopMouseRefreshing(activeLoan))return 70;
        active.restorePending=true;
        if(msiNativeForegroundDesktopMouseRefreshing(activeLoan))return 71;
        active.restorePending=false;
        ++g_sharedPowerSuspendSerial;
        if(msiNativeForegroundDesktopMouseRefreshing(activeLoan))return 72;
        --g_sharedPowerSuspendSerial;
        const auto priorTick=fixtureTick;
        fixtureTick=submitted->started+NativeDesktopMouseRequest::kStartupTimeoutMs;
        if(msiNativeForegroundDesktopMouseRefreshing(activeLoan))return 73;
        active.cycleForRestore=true;
        active.restorePending=true;
        active.refreshSeriesActive=true;
        active.desktopLoanReturnRefreshDeadline=fixtureTick+200;
        if(msiNativeForegroundDesktopMouseRefreshing(activeLoan))return 74;
        active.configurationReturned=true;
        if(msiNativeForegroundDesktopMouseRefreshing(activeLoan))return 75;
        submitted->input=-1;
        g_nativeDesktopMouseRequest.store({});
        if(!msiNativeForegroundDesktopMouseRefreshing(activeLoan))return 76;
        fixtureTick=active.desktopLoanReturnRefreshDeadline;
        if(msiNativeForegroundDesktopMouseRefreshing(activeLoan))return 77;
        fixtureTick=priorTick;
        std::swap(refreshing, g_msiNativeForegroundLease);
    }
    g_externalPriorityDesktopMouseLoan.store({});
    g_externalPriorityVirtualSuspended=false;
    g_externalPriorityPolicyEnabled=false;
    g_nativeDesktopMouseRequest.store(failed);
    {
        const auto saved=failed->reconnect.load();
        failed->reconnect=Request::kEarlyTopologyReturned;
        if(nativeDesktopMouseStartCandidate(failed,fixturePower))return 94;
        failed->reconnect.fetch_or(Request::kLeaseReturned);
        focusCurrent=false;
        if(nativeDesktopMouseStartCandidate(failed,fixturePower))return 95;
        focusCurrent=true;
        if(prepareReconnect([]{return true;})!=0 || pendingStage!="submitted")return 96;
        const auto retry=g_nativeDesktopMouseRequest.load();
        if(retry==failed||!retry->refreshVetoRetrySpent||nativeDesktopMouseClaimOutput())return 97;
        retry->input=-1;
        retry->reconnect=Request::kEarlyTopologyReturned|Request::kLeaseReturned;
        if(nativeDesktopMouseStartCandidate(retry,fixturePower))return 98;
        g_nativeDesktopMouseRequest.store(failed);
        failed->reconnect=saved;
    }
    for(unsigned scenario=0;scenario<9;++scenario){
        auto retired=std::make_shared<Request>();
        retired->power=fixturePower;retired->route=L"physical";retired->input=-1;
        retired->visibilityStarted=scenario!=4;retired->refreshVetoRetrySpent=scenario==5;
        if(scenario==8){
            retired->refreshVetoRetrySpent=true;
            retired->externalLoan=activeLoan;g_externalPriorityPolicyEnabled=true;
            g_externalPriorityVirtualSuspended=true;g_externalPriorityDesktopMouseLoan=activeLoan;
        }
        if(scenario==6)retired->mode=2;
        if(scenario==1)retired->reconnect=Request::kSummonReturnHandoff;
        g_nativeDesktopMouseRequest=retired;
        lease={};lease.active=true;lease.desktopMouse=retired;
        lease.desktopRootRebind=scenario!=2;lease.configurationReturned=scenario!=3;
        if(scenario==7)lease.deferredVirtualWork.push_back("virtual");
        const auto wakes=inputWakes;
        msiNativeForegroundClearLeaseLocked();
        if(scenario>=2){
            if((retired->reconnect.load()&Request::kRootRebindReturned)||inputWakes!=wakes)return 110;
            if(scenario==5||scenario==8){
                const auto prior=g_desktopMouseFocusIdentity.load();
                auto shell=std::make_shared<DesktopMouseFocusIdentity>();
                shell->epoch=g_desktopMouseFocusEpoch.load();shell->context.identityKnown=true;
                shell->context.desktop=true;shell->context.explorer=true;g_desktopMouseFocusIdentity=shell;
                candidate->sampleTick.value=++fixtureTick;
                if(nativeDesktopMouseStartCandidate(retired,fixturePower))return 116;
                const auto beforeResume=resumeWakes;
                insertedCount=2;
                if(returnToDesktop([]{return true;})||resumeWakes!=beforeResume||retired->desktopResumeAt)return 125;
                insertedCount=4;int calls=0;
                if(returnToDesktop([&]{return ++calls<3;})||resumeWakes!=beforeResume||retired->desktopResumeAt)return 126;
                g_mousePolicyMode=0;
                if(!returnToDesktop([]{return true;})||resumeWakes!=beforeResume||retired->desktopResumeAt)return 127;
                g_mousePolicyMode=1;
                if(!returnToDesktop([]{return true;})||resumeWakes!=beforeResume+1||retired->desktopResumeAt!=fixtureTick)return 128;
                if(nativeDesktopMouseStartCandidate(retired,fixturePower))return 117;
                g_nativeDesktopMouseVisibilityEpoch=1;candidate->sampleTick.value=++fixtureTick;
                if(nativeDesktopMouseStartCandidate(retired,fixturePower))return 129;
                g_nativeDesktopMouseVisibilityEpoch=2;
                candidate->sampleTick.value=++fixtureTick;
                shell->context.explorer=false;
                if(nativeDesktopMouseStartCandidate(retired,fixturePower))return 118;
                shell->context.explorer=true;
                candidate->route=L"other";
                if(nativeDesktopMouseStartCandidate(retired,fixturePower))return 119;
                candidate->route=L"PHYSICAL";
                fixtureTick+=4001;
                if(nativeDesktopMouseStartCandidate(retired,fixturePower))return 120;
                retired->desktopResumeAt=fixtureTick;
                candidate->sampleTick.value=++fixtureTick;
                if(scenario==8){
                    g_externalPriorityDesktopMouseLoan=std::make_shared<ymcc::externalpad::DesktopMouseLoan>();
                    if(prepareReconnect([]{return true;})!=0||pendingStage!="external-priority-owner"||
                       g_nativeDesktopMouseRequest.load()!=retired)return 123;
                    g_externalPriorityDesktopMouseLoan=activeLoan;
                }
                if(prepareReconnect([]{return true;})!=0||pendingStage!="submitted")return 121;
                const auto nextRequest=g_nativeDesktopMouseRequest.load();
                if(nextRequest==retired||nextRequest->desktopResumeAt||!nextRequest->refreshVetoRetrySpent||nativeDesktopMouseClaimOutput())return 122;
                if(scenario==8){
                    if(nextRequest->externalLoan!=activeLoan)return 124;
                    nextRequest->input=-1;nextRequest->rootReturnedAt=fixtureTick;
                    nextRequest->reconnect=Request::kLeaseReturned;candidate->sampleTick.value=++fixtureTick;
                    if(nativeDesktopMouseStartCandidate(nextRequest,fixturePower))return 130;
                    g_externalPriorityPolicyEnabled=false;g_externalPriorityVirtualSuspended=false;
                    g_externalPriorityDesktopMouseLoan.store({});
                }
                g_desktopMouseFocusIdentity=prior;
            }
            continue;
        }
        if(inputWakes!=wakes+1||retired->rootReturnedAt!=fixtureTick)return 111;
        candidate->sampleTick.value=fixtureTick;
        if(nativeDesktopMouseStartCandidate(retired,fixturePower))return 112;
        candidate->sampleTick.value=++fixtureTick;
        candidate->route=L"different";
        if(nativeDesktopMouseStartCandidate(retired,fixturePower))return 113;
        candidate->route=L"PHYSICAL";
        if(prepareReconnect([]{return true;})!=0||pendingStage!="submitted")return 114;
        auto successor=g_nativeDesktopMouseRequest.load();
        if(successor==retired||!successor->refreshVetoRetrySpent||nativeDesktopMouseClaimOutput())return 115;
    }
    g_nativeDesktopMouseRequest=failed;
    liveCandidate.reset();
    if(prepareReconnect([]{return true;})!=0 || pendingStage!="retry-route-not-ready") return 64;
    nativeDesktopMouseSetRequest(nullptr);
    if(prepareReconnect([]{return true;})!=0 || pendingStage!="initial-route-not-ready") return 65;
    nativeDesktopMouseSetRequest(failed);
    for(int scenario=0;scenario<7;++scenario){
        liveCandidate=scenario==0?nullptr:candidate;
        candidate->route=scenario==1?L"replacement":L"physical";
        candidate->singlePad=scenario!=2;
        failed->suspend=scenario==3?0:1;
        failed->boundary=scenario==4?0:1;
        failed->input=scenario==5?ymcc::mousePolicy::ExclusiveInputStopping:-1;
        g_desktopMouseBackendSelected=scenario!=6;
        const auto offered=nativeDesktopMouseStartCandidate(failed,fixturePower);
        if(offered!=(scenario==2?candidate:nullptr))return 20+scenario;
    }
    g_desktopMouseBackendSelected=true;
    failed->input=-1;
    failed->reconnect=Request::kLeaseReturned;
    liveCandidate={};
    if(nativeDesktopMouseStartCandidate(failed,fixturePower))return 27;
    failed->reconnect.fetch_or(Request::kSourceDisconnected);
    if(nativeDesktopMouseStartCandidate(failed,fixturePower))return 28;
    liveCandidate=candidate;
    if(nativeDesktopMouseStartCandidate(failed,fixturePower)!=candidate || nativeDesktopMouseClaimOutput())return 29;
    fixturePersona="virtual";
    if(prepareReconnect([]{return true;})!=0 || g_nativeDesktopMouseRequest.load()!=failed)return 30;
    fixturePersona="disabled";
    const auto replacement=std::make_shared<NativeDesktopMouseCandidate>(NativeDesktopMouseCandidate{L"other",true});
    unsigned rechecks=0;
    if(prepareReconnect([&]{if(++rechecks==2)liveCandidate=replacement;return true;})!=0 ||
       rechecks!=2 || g_nativeDesktopMouseRequest.load()!=failed || pendingStage!="source-binding-changed")return 31;
    liveCandidate=candidate;
    focusCurrent=false;
    if(prepareReconnect([]{return true;})!=0 || g_nativeDesktopMouseRequest.load()!=failed)return 32;
    focusCurrent=true;
    if(prepareReconnect([]{return true;})!=0)return 33;
    const auto successor=g_nativeDesktopMouseRequest.load();
    if(!successor || successor==failed || successor->route!=candidate->route || successor->reconnect!=0 ||
       successor->input!=0 || successor->started!=fixtureTick || nativeDesktopMouseClaimOutput())return 34;
    if(prepareReconnect([]{return true;})!=0 || g_nativeDesktopMouseRequest.load()!=successor)return 35;
    // A cold request times out but has never written visibility. The lifecycle
    // owner must still rule out a reserved session or an in-flight helper.
    for(bool sourceFirst:{false,true}){
        using R=NativeDesktopMouseRequest;
        auto cold=std::make_shared<R>();
        cold->route=L"physical";cold->power=fixturePower;
        fixtureTick=cold->started+R::kStartupTimeoutMs-1;
        g_nativeDesktopMouseRequest=cold;
        nativeDesktopMouseReturn(true);
        if(g_nativeDesktopMouseRequest.load() || cold->reconnect!=0)return 36;
        cold->input=0;
        g_nativeDesktopMouseRequest=cold;
        ++fixtureTick;
        nativeDesktopMouseReturn(true);
        if(g_nativeDesktopMouseRequest.load()!=cold || cold->reconnect!=R::kColdTimeout || cold->input!=-1)return 37;
        lease.desktopMouse=cold;
        if(sourceFirst)cold->reconnect.fetch_or(R::kColdSourceDisconnected);
        const auto wakes=inputWakes;
        lease.nativeVisibilitySession.emplace();
        lease.nativeRefreshWriter=true;
        nativeDesktopMouseAcknowledgeColdReturnLocked();
        msiNativeForegroundClearLeaseLocked();
        if(!lease.desktopMouse || nativeDesktopMouseStartCandidate(cold,fixturePower) || inputWakes!=wakes)return 38;
        lease.nativeRefreshWriter=false;
        nativeDesktopMouseAcknowledgeColdReturnLocked();
        msiNativeForegroundClearLeaseLocked();
        if(!lease.desktopMouse || nativeDesktopMouseStartCandidate(cold,fixturePower) || inputWakes!=wakes)return 39;
        lease.nativeVisibilitySession->terminal=true;
        g_nativeDesktopMouseVisibilityEpoch=1;
        msiNativeForegroundClearLeaseLocked();
        if(lease.desktopMouse || nativeDesktopMouseStartCandidate(cold,fixturePower) || inputWakes!=wakes)return 40;
        g_nativeDesktopMouseVisibilityEpoch=2;
        nativeDesktopMouseAcknowledgeColdReturnLocked();
        nativeDesktopMouseAcknowledgeColdReturnLocked();
        if(inputWakes!=wakes+(sourceFirst?1:0))return 41;
        if(!sourceFirst){
            if(nativeDesktopMouseStartCandidate(cold,fixturePower))return 42;
            cold->reconnect.fetch_or(R::kColdSourceDisconnected);
        }
        liveCandidate=replacement;
        if(nativeDesktopMouseStartCandidate(cold,fixturePower))return 43;
        liveCandidate=candidate;
        if(prepareReconnect([]{return true;})!=0)return 44;
        const auto fresh=g_nativeDesktopMouseRequest.load();
        if(!fresh || fresh==cold || fresh->reconnect!=0 || fresh->input!=0 || nativeDesktopMouseClaimOutput())return 45;
        if(prepareReconnect([]{return true;})!=0 || g_nativeDesktopMouseRequest.load()!=fresh)return 46;
        fresh->input=R::kFresh;
        if(nativeDesktopMouseClaimOutput())return 47;
        g_nativeDesktopMouseRefreshed=fresh;
        if(!nativeDesktopMouseClaimOutput())return 48;
    }
    for(unsigned scenario=0;scenario<7;++scenario){
        using R=NativeDesktopMouseRequest;
        auto donor=std::make_shared<R>();
        donor->route=L"physical";donor->power=fixturePower;
        donor->visibilityStarted=true;donor->input=-1;
        auto pending=std::make_shared<R>();
        pending->route=scenario==2?L"replacement":donor->route;
        pending->power=fixturePower;pending->suspend=g_sharedPowerSuspendSerial.load();
        if(scenario==3)++donor->suspend;
        pending->visibilityStarted=scenario==5;
        pending->input=scenario==6?0:-1;
        pending->reconnect=scenario==6?0:R::kColdTimeout;
        fixtureTick=pending->started+R::kStartupTimeoutMs-(scenario==6?1:0);
        g_nativeDesktopMouseRequest=pending;g_nativeDesktopMouseRefreshed={};
        lease.active=true;lease.desktopMouse=donor;
        lease.configurationReturned=lease.cycleForRestore=lease.cycleIssued=true;
        lease.cycleAccepted=scenario!=1;
        if(scenario==4)lease.deferredVirtualWork.push_back("virtual");
        const auto beforeWakes=inputWakes;
        msiNativeForegroundClearLeaseLocked();
        const bool canReoffer=scenario==0||scenario==6;
        if(bool(pending->reconnect.load()&R::kSummonReturnHandoff)!=canReoffer ||
           inputWakes!=beforeWakes+(scenario==0?1:0) || nativeDesktopMouseClaimOutput()){
            std::fprintf(stderr,"cold successor handoff mismatch, case %u\\n",scenario);
            return 49;
        }
        if(scenario==6){
            ++fixtureTick;nativeDesktopMouseFail();
        }
        liveCandidate=candidate;
        if(bool(nativeDesktopMouseStartCandidate(pending,fixturePower))!=canReoffer)return 50;
    }
    g_machineIdentity.deviceClass = "HandheldCompanion.Devices.GPDWin4";
    if (nativeDesktopMouseSupported() || nativeDesktopMouseState() != 0) return 6;
    g_machineIdentity.deviceClass = "HandheldCompanion.Devices.SteamDeck";
    if (nativeDesktopMouseSupported() || nativeDesktopMouseState() != 0) return 7;
    g_machineIdentity.family=YmccFamily::MsiClaw;
    g_machineIdentity.deviceClass="Claw";
    g_machineIdentity.manufacturer="MICRO-STAR INTERNATIONAL CO., LTD.";
    g_machineIdentity.resolved=true;
    for(const char* board:{"MS-1T41","MS-1T42","MS-1T52","MS-1T8K","MS-1T91"}){
        g_machineIdentity.product=board;
        if(!nativeDesktopMouseSupported() || nativeDesktopMouseClaimOutput())return 81;
    }
    g_machineIdentity.product="MS-1T52X";
    if(nativeDesktopMouseSupported())return 82;
    g_machineIdentity.product="MS-1T52";g_machineIdentity.resolved=false;
    if(nativeDesktopMouseSupported())return 83;
    g_machineIdentity.resolved=true;g_desktopMouseBackendSelected=false;
    if(nativeDesktopMouseSupported())return 84;
    g_machineIdentity.family=YmccFamily::Rog;
    g_machineIdentity.manufacturer="ASUSTeK COMPUTER INC.";
    g_machineIdentity.product="RC73XA";
    if(nativeDesktopMouseSupported())return 85;
    g_desktopMouseBackendSelected=true;
    for(const char* board:{"RC71L","RC72LA","RC73XA","RC73YA"}){
        g_machineIdentity.product=board;
        if(!nativeDesktopMouseSupported() || nativeDesktopMouseClaimOutput())return 86;
    }
    g_machineIdentity.product="RC73XAB";
    if(nativeDesktopMouseSupported())return 87;
    g_machineIdentity.product="RC73XA";g_machineIdentity.resolved=false;
    if(nativeDesktopMouseSupported())return 88;
    g_machineIdentity.resolved=true;g_machineIdentity.family=YmccFamily::Other;
    if(nativeDesktopMouseSupported())return 89;
    // Exercise the unmodified prepare branch with an old running XUSB
    // owner. Pending is not success; no new native request may be made.
    namespace dual=ymcc::sonydual::desktop;
    g_machineIdentity.family=YmccFamily::Rog;g_machineIdentity.product="RC72LA";
    g_desktopMouseBackendSelected=true;fixturePersona="disabled";
    if(!nativeDesktopMouseSupported())return 205;
    auto prior=std::make_shared<NativeDesktopMouseRequest>();
    prior->input=NativeDesktopMouseRequest::kOutputClaimed;
    g_nativeDesktopMouseRequest=prior;g_nativeDesktopMouseRefreshed=prior;
    dual::source=906;
    if(prepareReconnect([]{return false;})!=-1 || dual::started || g_nativeDesktopMouseRequest.load()!=prior)return 206;
    fixturePersona="dualsense-edge";
    if(prepareReconnect([]{return true;})!=-1 || dual::started || g_nativeDesktopMouseRequest.load()!=prior)return 207;
    fixturePersona="disabled";
    if(prepareReconnect([]{return true;})!=0 || pendingStage!="sony-dual-proof" ||
       dual::started!=906 || prior->input!=-1 || g_nativeDesktopMouseRequest.load() || nativeDesktopMouseClaimOutput())return 208;
    dual::source=0;dual::owing=true;
    if(prepareReconnect([]{return true;})!=0 || pendingStage!="sony-dual-return" || g_nativeDesktopMouseRequest.load())return 209;
    return 0;
}
`, { flag: 'wx' });
const preamble = calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat', { boundInheritedPath: true });
fs.writeFileSync(path.join(dir, 'compile.cmd'), preamble +
  `cl /nologo /std:c++20 /utf-8 /DNOMINMAX /EHsc /W4 /WX /O2 /I"${root}/native" /I"${root}/deps/json" fixture.cpp /Fetest.exe\r\nexit /b %errorlevel%\r\n`, { flag: 'wx' });
const options = { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 90000 };
const build = spawnSync('cmd.exe', ['/d', '/c', 'compile.cmd'], options);
fs.writeFileSync(path.join(dir, 'compile.log'), (build.stdout ?? '') + (build.stderr ?? ''), { flag: 'wx' });
assert.equal(build.status, 0, build.error?.message ?? (build.stdout + build.stderr));
const key = 'YMCC_DESKTOP_MOUSE_EXCLUSIVE';
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== key));
const runs = [undefined, '0', '1', '', 'invalid'].map(value => {
  const run = spawnSync(path.join(dir, 'test.exe'), [], { ...options, env: value === undefined ? env : { ...env, [key]: value } });
  return { override: value ?? null, exit: run.status, error: run.error?.message ?? run.stderr.trim() };
});
fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(runs, null, 2), { flag: 'wx' });
assert.deepEqual(runs.map(run => run.exit), [0, 0, 0, 0, 0], JSON.stringify(runs));
const object = path.join(dir, 'fixture.obj');
const objectInfo = fs.lstatSync(object);
assert.ok(objectInfo.isFile() && !objectInfo.isSymbolicLink(), 'Expected the standalone fixture object');
assert.equal(path.relative(dir, fs.realpathSync(dir)), '', 'Output directory changed during the run');
fs.unlinkSync(object);
console.log(`Reclaimed ${objectInfo.size} fixture object bytes`);
console.log('PASS: Win5 isolation, power retirement, terminal reoffer and bounded reconnect');
