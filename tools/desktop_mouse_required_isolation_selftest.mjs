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
namespace ymcc::nativeForeground { enum class Profile { Gpd, Unsupported }; }
static auto profile = ymcc::nativeForeground::Profile::Gpd;
[[maybe_unused]] static auto nativeForegroundProfile() { return profile; }
static struct { std::string deviceClass; } g_machineIdentity;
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
static std::uint64_t fixturePower=1,fixtureTick=1000;
static std::uint64_t currentPowerGeneration() { return fixturePower; }
#define GetTickCount64() fixtureTick
struct NativeDesktopMouseRequest {
    static constexpr int kFresh = 1, kOutputClaimed = 2;
    static constexpr unsigned kSourceDisconnected = 1, kLeaseReturned = 2, kColdTimeout = 4;
    static constexpr unsigned kColdSourceDisconnected = 8;
    static constexpr unsigned kSummonReturnHandoff = 16;
    static constexpr std::uint64_t kStartupTimeoutMs = 12000;
    mutable std::atomic<int> input{0};
    mutable std::atomic<unsigned> reconnect{0};
    mutable std::atomic<bool> visibilityStarted{false};
    std::uint64_t sourceRetryDue=0;
    std::uint64_t power=1, suspend=1, started=1000, boundary=1, focus=0;
    int mode=1;
    std::string reader;
    std::wstring route;
    bool topologyReady = true;
    bool startupTopologyReady() const noexcept { return topologyReady; }
};
static std::atomic<std::shared_ptr<const NativeDesktopMouseRequest>> g_nativeDesktopMouseRequest, g_nativeDesktopMouseRefreshed;
static bool focusCurrent=true;
static bool nativeDesktopMouseColdFocusCurrent(const NativeDesktopMouseRequest&) noexcept { return focusCurrent; }
static void nativeDesktopMouseSetRequest(std::shared_ptr<const NativeDesktopMouseRequest> request) { g_nativeDesktopMouseRequest.store(std::move(request)); }
static unsigned inputWakes=0;
static void nativeDesktopMouseInputChanged() { ++inputWakes; }
struct NativeDesktopMouseCandidate { static constexpr unsigned kWakeStart=2, kWakeInitialStart=4; std::wstring route; bool singlePad; };
static std::shared_ptr<const NativeDesktopMouseCandidate> liveCandidate;
static auto nativeDesktopMouseCandidate(std::uint64_t generation,const std::wstring* =nullptr,unsigned=0) { return generation==fixturePower?liveCandidate:nullptr; }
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
    ymcc::nativeForeground::Profile profile=ymcc::nativeForeground::Profile::Gpd;
    std::shared_ptr<const NativeDesktopMouseRequest> desktopMouse;
    std::optional<FixtureSession> nativeVisibilitySession;
    unsigned nativeVisibilityTransaction=0,attemptedEdge=0,coldReturnReceipt=0;
    std::vector<std::string> deferredVirtualWork;
    std::vector<std::wstring> owned;
    HANDLE postHideCancelEvent=nullptr;
    HANDLE postHideHostProcess=nullptr;
    std::uint64_t desktopReturnPlanRetryDue=0;
};
static MsiNativeForegroundLease g_msiNativeForegroundLease;
${supported}
${samePower}
${current}
${matches}
${fseRetry}
${startCandidate}
${state}
${claim}
${fail}
${release}
${reoffer}
${coldReturn}
${clear}
namespace ymcc::sleeppower {struct SharedPowerV1 {std::uint64_t generation;};}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& power){power.generation=fixturePower;return true;}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& power){return power.generation==fixturePower;}
static std::string fixturePersona="disabled";
static const std::string& inputHostConfiguredPersona(){return fixturePersona;}
static int prepareReconnect(const std::function<bool()>& requestCurrent){
    const bool prepare=true;
    const auto requestRetired=[]{return -1;};
    const auto inputPending=[]{return 0;};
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
    for(int scenario=0;scenario<7;++scenario){
        liveCandidate=scenario==0?nullptr:candidate;
        candidate->route=scenario==1?L"replacement":L"physical";
        candidate->singlePad=scenario!=2;
        failed->suspend=scenario==3?0:1;
        failed->boundary=scenario==4?0:1;
        failed->input=scenario==5?ymcc::mousePolicy::ExclusiveInputStopping:-1;
        g_desktopMouseBackendSelected=scenario!=6;
        if(nativeDesktopMouseStartCandidate(failed,fixturePower))return 20+scenario;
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
       rechecks!=2 || g_nativeDesktopMouseRequest.load()!=failed)return 31;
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
    g_machineIdentity.deviceClass = "HandheldCompanion.Devices.GPDWin4";
    if (nativeDesktopMouseSupported() || nativeDesktopMouseState() != 0) return 6;
    g_machineIdentity.deviceClass = "HandheldCompanion.Devices.SteamDeck";
    if (nativeDesktopMouseSupported() || nativeDesktopMouseState() != 0) return 7;
    return 0;
}
`);
const preamble = calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat', { boundInheritedPath: true });
fs.writeFileSync(path.join(dir, 'compile.cmd'), preamble +
  `cl /nologo /std:c++20 /utf-8 /DNOMINMAX /EHsc /W4 /WX /O2 /I"${root}/native" /I"${root}/deps/json" fixture.cpp /Fetest.exe\r\nexit /b %errorlevel%\r\n`);
const options = { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 90000 };
const build = spawnSync('cmd.exe', ['/d', '/c', 'compile.cmd'], options);
fs.writeFileSync(path.join(dir, 'compile.log'), (build.stdout ?? '') + (build.stderr ?? ''));
assert.equal(build.status, 0, build.error?.message ?? (build.stdout + build.stderr));
const key = 'YMCC_DESKTOP_MOUSE_EXCLUSIVE';
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== key));
const runs = [undefined, '0', '1', '', 'invalid'].map(value => {
  const run = spawnSync(path.join(dir, 'test.exe'), [], { ...options, env: value === undefined ? env : { ...env, [key]: value } });
  return { override: value ?? null, exit: run.status, error: run.error?.message ?? run.stderr.trim() };
});
fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(runs, null, 2));
assert.deepEqual(runs.map(run => run.exit), [0, 0, 0, 0, 0], JSON.stringify(runs));
console.log('PASS: Win5 isolation, power retirement, terminal reoffer and bounded reconnect');
