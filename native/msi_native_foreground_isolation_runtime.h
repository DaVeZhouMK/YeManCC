#pragma once
#include "msi_native_foreground_admission_log.h"
#include <string_view>
#include <charconv>
#include <cfg.h>
#include "process_efficiency.h"
#include "msi_native_foreground_isolation.h"
#include "native_foreground_source_policy.h"
#include "one_shot_helper_diagnostic.h"
#include "native_refresh_writer_runtime.h"
#include "virtual_target_return_physical_path.h"
#include <memory>
#include "msi_focus_visibility_evidence_20261012_fa1322.h"
#include "controller_isolation_hid_permit.h"
#include "controller_device_stack_evidence.h"

// All physical work uses the EXISTING serialized lifecycle owner. Window,
// source and power events only enqueue; no steady-state discovery/poller.
using MsiNativeForegroundXusbInventory=ymcc::msi::NativeForegroundXusbInventory;
static ymcc::nativeForeground::Profile nativeForegroundProfile() {
    using ymcc::nativeForeground::Profile;
    if(msiForegroundIsolationFamilyAllowed())return Profile::Msi;
    if(!g_machineIdentity.resolved)return Profile::Unsupported;
    // Other families cannot pass either final branch; skip vendor/model strings.
    if(!ymccIsRogFamily() && g_machineIdentity.family!=YmccFamily::Gpd)return Profile::Unsupported;
    const auto profile=ymcc::nativeForeground::currentMachineProfile(g_machineIdentity.manufacturer,g_machineIdentity.product);
    if(profile==Profile::Rog && ymccIsRogFamily())return profile;
    if(profile==Profile::Gpd && g_machineIdentity.family==YmccFamily::Gpd)return profile;
    return Profile::Unsupported;
}
static bool nativeForegroundFamilyAllowed() {return nativeForegroundProfile()!=ymcc::nativeForeground::Profile::Unsupported;}
namespace ymccBackgroundUi { static bool fseActive(); }
static bool nativeForegroundBoundFullscreenGame(){
    const auto overlay=g_gameOverlay.snapshot();
    if(!overlay || !overlay->originalUiInput || overlay->globalProbe || !overlay->target ||
       !overlay->pid || !overlay->birth || !g_gameOverlay.inputReady(*overlay) ||
       overlay->power!=currentPowerGeneration())return false;
    const auto game=g_gameValveObservation.load(std::memory_order_acquire);
    if(!game || game->game.pid!=overlay->pid || game->game.processCreated!=overlay->birth)return false;
    DWORD pid=0;
    MONITORINFO monitor{sizeof(MONITORINFO)};
    if(!GetWindowThreadProcessId(overlay->target,&pid) || pid!=overlay->pid ||
       !GetMonitorInfoW(MonitorFromWindow(overlay->target,MONITOR_DEFAULTTONULL),&monitor) ||
       !focusWindowLooksFullscreen(overlay->target,monitor.rcMonitor))return false;
    ULONGLONG birth=0;
    std::wstring path;
    return focusQueryProcessIdentity(pid,&path,&birth) && birth==overlay->birth &&
        GetAncestor(GetForegroundWindow(),GA_ROOT)==overlay->target &&
        g_gameOverlay.inputReady(*overlay) && game==g_gameValveObservation.load(std::memory_order_acquire);
}

static bool nativeForegroundIsExactWin5() {
    return g_machineIdentity.resolved && g_machineIdentity.family==YmccFamily::Gpd &&
        g_machineIdentity.deviceClass=="HandheldCompanion.Devices.GPDWin5";
}
static bool nativeForegroundRootCandidate(const std::string& root) {return ymcc::nativeForeground::rootCandidate(nativeForegroundProfile(),root);}
static bool nativeForegroundGameInputAdmitted(bool sameRoot,bool virtualIdentity,unsigned vendor,unsigned product,unsigned page,unsigned usage) {
    return ymcc::nativeForeground::gameInputAdmitted(nativeForegroundProfile(),sameRoot,virtualIdentity,vendor,product,page,usage);
}
// RC71L shares its Xbox 360 identity with ordinary external pads. Keep the
// extra grammar local to foreground isolation, outside virtual source policy.
static bool nativeAllyClassicBoard(){
    return g_machineIdentity.family==YmccFamily::AsusRogAllyClassic &&
        g_machineIdentity.deviceClass=="HandheldCompanion.Devices.ROGAlly" &&
        nativeForegroundProfile()==ymcc::nativeForeground::Profile::Rog &&
        ymcc::nativeForeground::hasModel(g_machineIdentity.product,{"RC71L"});
}
static bool nativeAllyClassicRoot(const std::string& root){
    return nativeAllyClassicBoard() && ymcc::nativeForeground::rootCandidate(ymcc::nativeForeground::Profile::Gpd,root);
}
static bool nativeRogCycleRoot(ymcc::nativeForeground::Profile profile,const std::string& root){
    return ymcc::nativeForeground::nativeRootPortCycleAllowed(profile,root) ||
        (profile==ymcc::nativeForeground::Profile::Rog && nativeAllyClassicRoot(root));
}
static bool nativeIsolationUniqueRoot(ymcc::nativeForeground::Profile profile,const std::vector<std::string>& roots){
    return ymcc::nativeForeground::uniqueSourceRoot(profile,roots) ||
        (profile==ymcc::nativeForeground::Profile::Rog && roots.size()==1 && nativeAllyClassicRoot(roots.front()));
}
static bool nativeIsolationGameInput(bool same,bool virt,unsigned vid,unsigned pid,unsigned page,unsigned usage){
    return nativeForegroundGameInputAdmitted(same,virt,vid,pid,page,usage) ||
        (vid==0x045e && pid==0x028e && nativeAllyClassicBoard() && same && !virt && page==1 && (usage==4 || usage==5));
}
static bool nativeForegroundCurrentXusbTargetAdmitted(const std::string& root,const ymcc::msi::NativeForegroundXusbInterface& item) {
    if(nativeAllyClassicRoot(root))return _stricmp(root.c_str(),item.instanceId.c_str())==0 &&
        ymcc::nativeForeground::xusbTargetAdmitted(ymcc::nativeForeground::Profile::Gpd,root,item);
    return ymcc::nativeForeground::xusbTargetAdmitted(nativeForegroundProfile(),root,item);
}
static std::wstring nativeRefreshWriterRecordPath() {
    const auto directory=fspath::path(yemancc_data_dir())/L"controller-return";
    std::error_code error;fspath::create_directories(directory,error);
    return (directory/L"native-refresh-writer.json").wstring();
}
static json nativeRefreshWriterEvidence(const ymcc::nativeRefreshWriter::LaunchScope& scope,const char* phase) noexcept {
    try {
        const auto* attempt=scope.attempt();
        return {{"phase",phase},{"recordPath",W2U((fspath::path(yemancc_data_dir())/L"controller-return"/L"native-refresh-writer.json").wstring())},
            {"attemptId",attempt?attempt->attemptId:std::string{}},
            {"jobName",attempt?attempt->jobName:std::string{}},
            {"parentPid",attempt?attempt->parent.pid:0},
            {"childPid",attempt&&attempt->child?attempt->child->pid:0},
            {"reserved",scope.reserved()},{"settled",scope.settled()},
            {"error",scope.error()},{"reason",scope.reason()},
            {"writerFence","inherited-exclusive-owner-file-v1"},
            {"scope","helper writer only; no node-enabled or external input delivery proof"}};
    }catch(...){return nullptr;}
}
struct NativeForegroundRefreshTarget {HidHidePhysicalIdentity source;bool xusb=false;};
// An explicit desktop request reuses the same visibility journal and helper.
// It owns one exact XUSB route, not whichever device the UI would select.
#include "external_controller_priority_policy.h"
static std::atomic<std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan>> g_externalPriorityDesktopMouseLoan;

static std::atomic<std::uint64_t> g_desktopPriorityEvidence{1};
static std::atomic<std::uint64_t> g_desktopPriorityBinding{0};
struct NativeDesktopMouseRequest {
    mutable std::atomic<std::uint64_t> priorityMiss{0};
    static constexpr int kFresh=1,kOutputClaimed=2;
    static constexpr unsigned kSourceDisconnected=1,kLeaseReturned=2,kColdTimeout=4;
    static constexpr unsigned kColdSourceDisconnected=8;
    static constexpr unsigned kSummonReturnHandoff=16; // one cold successor, never an input proof
    static constexpr unsigned kRefreshVetoReturned=32;
    static constexpr unsigned kStartupProofTimeoutReturned=64;
    static constexpr unsigned kExternalGapReturned=128;
    static constexpr unsigned kEarlyTopologyReturned=256,kRootRebindReturned=512;
    mutable std::atomic<std::uint64_t> rootReturnedAt{0},desktopResumeAt{0};
    static constexpr unsigned kStartupRetryReturned=kRefreshVetoReturned|kStartupProofTimeoutReturned|kExternalGapReturned|kEarlyTopologyReturned|kRootRebindReturned;
    // Only the canonical sampler under the existing gamepad-read lock.
    // A miss may delay another multi-slot search, never authorize input.
    mutable uint64_t routeMissTick=0;
    mutable unsigned routeMissIdentity=0,routeMissTopology=0,routeMissMask=0;
    mutable std::atomic<bool> externalStartupGap{false};
    static constexpr uint64_t kStartupTimeoutMs=12000;
    // Only accessed by the canonical sampler under g_gamepadReadMx.
    // The selected route is immutable after this request is published.
    struct RouteCheck { std::uint64_t episode=0; bool matches=false; };
    mutable std::array<RouteCheck,4> routeChecks{};
    std::wstring route,reader;
    std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan> externalLoan;
    uint64_t power=0,suspend=0,started=0,boundary=0,focus=0;
    int mode=0;
    bool refreshVetoRetrySpent=false; // inherited by successors in the same request chain
    uint64_t logSequence=0; // Assigned by the mouse policy owner before publication.
    mutable std::atomic<bool> visibilityStarted{false}; // lifecycle owner crosses the cold focus fence
    mutable std::atomic<uint64_t> refreshedAt{0};
    mutable std::atomic<uint64_t> startupProofUntil{0}; // first post-refresh proof only
    // 0 waiting, kFresh proved, kOutputClaimed may emit, -1 retired,
    // Stopping (failed input) and yielding (normal handoff) both withhold return until stop.
    mutable std::atomic<int> input{0};
    mutable std::atomic<unsigned> reconnect{0}; // sampler disconnect and terminal lease return, in either order
    enum class ReturnReconnect : unsigned char { None, Waiting, Offered, Reofferable, Spent };
    mutable std::atomic<ReturnReconnect> returnReconnect{ReturnReconnect::None};
    mutable std::atomic<bool> topologyDirty{false}; // device notice -> lifecycle owner
    mutable std::atomic<uint64_t> topologyNotice{0},topologyChecked{0};
    bool startupTopologyReady() const noexcept {
        const auto checked=topologyChecked.load(std::memory_order_acquire);
        return checked==topologyNotice.load(std::memory_order_acquire);
    }
    mutable uint64_t missingSince=0; // canonical sampler only
    mutable uint64_t freshMissingReadAt=0,freshMissingLastReadAt=0; // actual XInput reads, not the stop grace
    mutable uint64_t firstMissingNotice=0; // canonical sampler only
    mutable unsigned firstMissingTopology=0,firstMissingIdentity=0;
    mutable bool missingAllDisconnected=false; // canonical sampler only, within a pre-claim loss window
    mutable bool sourceRetrySpent=false; // native lease lock
    mutable ULONGLONG sourceRetryDue=0; // native lease lock; shared proof wake
};
static std::atomic<std::shared_ptr<const NativeDesktopMouseRequest>> g_nativeDesktopMouseRequest;
static std::atomic<std::shared_ptr<const NativeDesktopMouseRequest>> g_nativeDesktopMouseRefreshed;
static std::atomic<uint64_t> g_nativeDesktopMouseVisibilityEpoch{0}; // odd while built-in visibility may be changed
static void nativeDesktopMouseInputChanged();
static void nativeDesktopMouseRetryAvailable();
static bool nativeDesktopMouseReturnReconnectCurrent(const NativeDesktopMouseRequest&,bool waitForFreshRead);
static void nativeDesktopMouseOfferReturnReconnect() noexcept;
static bool nativeDesktopMouseRequestMatches(const NativeDesktopMouseRequest&) noexcept;
static bool nativeDesktopMouseCommitVisibility(const NativeDesktopMouseRequest&) noexcept;
static std::uint64_t nativeDesktopMouseFseRetryEpoch(const NativeDesktopMouseRequest&) noexcept;
struct MsiColdReturnReceipt {
    uint64_t ticket=0,power=0,intent=0;
    std::string root;
    bool spent=false,accepted=false;
    bool observedRootHidden=false; // exact historical root seen hidden BEFORE its existing unhide
    bool preMutationRejected=false; // typed helper13 + exact writer terminal; never infer from generic3
    unsigned preMutationResumes=0; // at most one same-period helper resume; original deadline is unchanged
    std::optional<ymcc::targetReturn::Origin> observedOrigin; // never transfer an old hidden witness to a new same-root origin
};
struct MsiNativeForegroundLease {
    static constexpr int kPowerDeferred=3;
    enum class SameRootRecheck { None, HidInventory, XusbMissing, XusbAfterHidInventory, VisibilityRead, ReplacedGameInterface };
    ymcc::nativeForeground::Profile profile=ymcc::nativeForeground::Profile::Msi;
    std::vector<NativeForegroundRefreshTarget> refreshTargets;
    std::shared_ptr<const NativeDesktopMouseRequest> desktopMouse;
    std::size_t nextRefreshTarget=0;
    bool refreshSeriesActive=false;
    bool returnContinuationReceiptPending=false; // one work-entry receipt per witnessed maintenance submission
    bool desktopLateLeafSpent=false;
    uint64_t desktopLateRefreshNotice=0;
    ULONGLONG desktopLateRefreshDue=0;
    bool nativeRootPortCycle=false; // ROG: existing exact-root USB CyclePort helper
    bool inheritedAllyGameOnly=false; // unchanged single MI05, not permission to unhide
    bool win5FseRootRefresh=false;
    bool win5GameRootRefresh=false;
    bool win5ExactRootRefresh() const noexcept {return win5FseRootRefresh || win5GameRootRefresh;}
    bool win5FseReplacementSpent=false;
    std::shared_ptr<const ymcc::isolationhid::Permit> win5FseReaderAfterRefresh;
    bool sourceRescanSpent=false;
    SameRootRecheck sourceBoundRecheck=SameRootRecheck::None;
    ULONGLONG sourceRescanUntil=0;
    ULONGLONG sourceChainedDeadline=0;
    uint64_t refreshPlanAttemptEdge=0;
    bool refreshPlanForRestore=false;
    bool desktopReturnVetoRetrySpent=false;
    bool active=false,cloakChanged=false,restorePending=false,cycleForRestore=false;
    bool desktopStartupVetoEligible=false,desktopStartupRefreshVeto=false,desktopStartupProofTimedOut=false;
    bool desktopEarlyTopologyLost=false,desktopRootRebind=false;
    bool cycleIssued=false,cycleAccepted=false,syntheticCycle=false,unissuedWriterRetirement=false;
    bool configurationReturned=false,refreshFailed=false;
    // Cold visibility return can hand off one exact XUSB refresh.
    ULONGLONG startupReturnDeadline=0,startupReturnRetryAt=0;
    ULONGLONG startupReturnLateUntil=0;
    uint64_t startupReturnIntent=0,startupReturnedOffTicket=0;
    uint64_t startupReturnTopology=0;
    unsigned startupReturnRechecks=0;
    bool startupReturnWaitingForRoot=false;
    std::optional<ULONGLONG> returnRetryStarted;
    unsigned returnRetryAttempts=0;
    uint64_t returnRetryPower=0,returnRetrySuspendSerial=0;
    ULONGLONG desktopRefreshProofDeadline=0;
    unsigned desktopRefreshProofRetries=0;
    uint64_t desktopRefreshProofNotice=0;
    bool desktopRefreshProofNoticeSpent=false;
    bool msiReplacementCycleSpent=false,msiDesktopSettle=false;
    std::wstring msiCompositePath;
    ULONGLONG desktopReturnPlanRetryDue=0;
    ULONGLONG desktopLoanReturnRefreshDeadline=0;
    std::optional<unsigned> desktopTerminalReturnTopology;
    bool virtualHandoffHeld=false;
    bool virtualContinuationEnded=false; // Start already rejected/ended or mandatory fault; not waiting work
    // Isolated selected-source HC cycle substep, owned by the original R3.
    bool coldReturnCycle=false,coldReturnAborted=false,coldReturnForSelectedWin5Ps=false;
    uint64_t coldReturnTicket=0,coldReturnIntent=0,coldReturnDeadline=0;
    std::string coldReturnStartupPersona;
    MsiColdReturnReceipt coldReturnReceipt; // one original request/root; retained across lease cleanup
    bool postHideCycle=false,postHideAborted=false,postHideReadmitAttempted=false,postHideReadmitted=false;
    // Observed branches of the existing wait, not new polls or authority.
    struct PostHideWait {
        unsigned empty=0,virtualOnly=0,unknown=0,busy=0,rootWait=0,freshWait=0,scanPending=0,candidate=0;
    } postHideWait;
    uint64_t postHideTicket=0,postHideEpoch=0,postHideTerminalTick=0,postHideBaselineSequence=0,postHideSourceAfterTick=0;
    unsigned postHideValidatedTopology=0;
    HANDLE postHideHostProcess=nullptr,postHideCancelEvent=nullptr;
    uint64_t postHideDeadline=0;
    uint64_t postHideWakeSerial=0; // exact ordinary wake; never filled/renewed by observers
    std::string postHideRunId,postHidePersona;
    uint64_t virtualHandoffRequest=0; // original R3 request; never a new timeout/retry
    uint64_t refreshAttemptEdge=0;
    bool helperExitQueryAttempted=false,helperExitQuerySucceeded=false;
    DWORD helperExitQueryError=0;
    DWORD helperExitCode=STILL_ACTIVE,helperError=0;
    std::string helperFailure;
    std::string helperExePath,helperExeSha256,helperDllPath,helperDllSha256;
    std::vector<std::string> deferredVirtualWork;
    uint64_t power=0,edge=0,attemptedEdge=0,suspendSerial=0;
    std::string root;
    std::vector<std::wstring> locations,owned;
    std::vector<std::string> xusbTargets;
    std::vector<std::string> desktopHiddenTargets;
    std::vector<std::pair<HidHidePhysicalIdentity,uint64_t>> pendingGameSources;
    std::optional<std::pair<HidHidePhysicalIdentity,uint64_t>> gameSourceRecheck;
    ULONGLONG gameSourceRecheckUntil=0;
    bool gameSourceRecheckSpent=false;
    std::vector<std::pair<std::string,uint64_t>> gameSourceAttempts;
    std::string helperGameTarget;
    bool helperXusbTarget=false;
    std::string gameSourceCandidate;
    uint64_t gameSourceCacheGeneration=0;
    HidHideVisibilitySnapshot before;
    std::vector<std::wstring> diagnosticSelectedPaths;
    bool diagnosticSelectedPathsComplete=false;
    json diagnosticBeforeConfiguration,diagnosticHiddenConfiguration,diagnosticReturnConfiguration; // null = not captured, no proof
    HANDLE cycleProcess=nullptr;
    std::unique_ptr<ymcc::nativeRefreshWriter::LaunchScope> nativeRefreshWriter; // GPD only, same root owner
    json nativeRefreshWriterDiagnostic;
    std::string retiredNativeWriterAttempt; // set only after exact durable writer retirement; never diagnostic authority
    std::wstring summonMouseRoute; // optional XUSB path already resolved when Win5 UI borrowed the source
    bool summonRefreshUncertain=false; // a prior applied or unproven refresh cannot be masked by a later veto
    // Same owner file as the helper, retained from BEFORE hide until readback
    // return or a verified durable Hosted transfer. Never infer this from a list.
    std::shared_ptr<ymcc::nativeRefreshWriter::Session> nativeVisibilitySession;
    std::string nativeVisibilityTransaction;
    std::unique_ptr<ymcc::input::OneShotHelperDiagnostic> helperDiagnosticCapture;
    json helperDiagnostic;
};
static std::mutex g_msiNativeForegroundMx;
static MsiNativeForegroundLease g_msiNativeForegroundLease;
struct NativeStartupReturnPending {
    std::string transaction,root;
    std::vector<std::wstring> locations;
    ymcc::nativeForeground::Profile profile;
    uint64_t revision,power,suspend,intent,offTicket;
    ULONGLONG nextProbe=0;
};
static std::optional<NativeStartupReturnPending> g_nativeStartupReturnPending; // native lease mutex
static std::atomic<ULONGLONG> g_nativeStartupReturnUntil{0};
static std::atomic<uint64_t> g_nativeStartupReturnTopology{0};
static std::atomic<ULONGLONG> g_nativeStartupReturnQuietProbeAt{0};
static constexpr ULONGLONG kNativeStartupReturnQuietProbeMs=1000;
// The due tick is an idle fast-path hint; changes belong to the lease lock.
static std::atomic<ULONGLONG> g_nativeForegroundReturnRetryDue{0};
static std::atomic<ULONGLONG> g_desktopRefreshProofDue{0};
static constexpr unsigned kNativeForegroundReturnRetryMaxAttempts=4;
static constexpr ULONGLONG kNativeForegroundReturnRetryMaxMs=30000;
static std::atomic<bool> g_postHideCycleOwned{false};
static std::atomic<bool> g_coldReturnCycleOwned{false}; // cheap metadata gate; same sole lease
static thread_local std::shared_ptr<ymcc::nativeRefreshWriter::Session> g_postHideSharedWriterSession;
static std::atomic<uint64_t> g_msiNativeForegroundEdge{1};
static std::atomic<bool> g_msiNativeForegroundCyclePending{false};
static std::atomic<bool> g_msiNativeForegroundWorkPowerDeferred{false};
static std::atomic<bool> g_msiNativeForegroundResumePending{false};
static std::atomic<bool> g_msiNativeForegroundDesiredUi{false};
static std::atomic<bool> g_msiNativeForegroundSourceRetryNeeded{false};
static std::atomic<ULONGLONG> g_msiNativeForegroundSourceSettleDue{0};
static constexpr ULONGLONG kNativeForegroundSourceSettleDelayMs=450;
static constexpr ULONGLONG kNativeForegroundSourceRescanWindowMs=1500;
static std::atomic<bool> g_msiNativeForegroundVirtualYieldPending{false};
static std::atomic<uint64_t> g_msiNativeForegroundWatchGameSources{0};
static std::mutex g_msiNativeForegroundGameArrivalMx;
static std::vector<std::pair<HidHidePhysicalIdentity,uint64_t>> g_msiNativeForegroundGameArrivals;
static std::string g_msiNativeForegroundRawArrivalRoot;
static std::vector<std::pair<std::string,uint64_t>> g_msiNativeForegroundRawArrivalsSeen;
static constexpr std::size_t kMsiNativeForegroundGameSourceLimit=16;
static std::atomic<uint64_t> g_msiNativeForegroundSourceRetryGeneration{0};
static std::atomic<bool> g_msiNativeForegroundPowerHold{false};
// UI power broadcasts and lifecycle reconciliation share only this short scalar
// transaction. Never call UI/queue/device/Host operations while it is locked.
static std::mutex g_msiNativeForegroundPowerMx;
static uint64_t g_msiNativeForegroundLastReadySuspendSerial=0;
// A late suspend broadcast can belong to the generation already resuming.
// Remember the actual shared transition; generation inequality alone is not
// a resume proof and must not permanently latch this private output gate.
static std::atomic<bool> g_msiNativeForegroundPowerTransitionObserved{false};
static std::atomic<uint64_t> g_msiNativeForegroundPowerHoldCommitTick{0};
static std::atomic<uint64_t> g_msiNativeForegroundSuspendedGeneration{0};
static std::atomic<uint64_t> g_msiNativeForegroundLastResumeGeneration{currentPowerGeneration()};
// Foreground changes of the owned library child do not send WM_ACTIVATE to
// the already-inactive main window. One MSI-only OS event hook closes that
// gap without periodic discovery, another thread, or changing the shared gate.
static constexpr UINT kMsiNativeForegroundObserverMessage=WM_APP+178;
static HWINEVENTHOOK g_msiNativeForegroundObserver=nullptr; // HWND owner thread only
static std::atomic<bool> g_msiNativeForegroundObserverRequested{false};
static std::atomic<bool> g_msiNativeForegroundObserverActive{false};
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
struct MsiNativeForegroundTestIo {
    std::function<std::vector<HidHidePhysicalIdentity>()> candidates;
    std::function<bool(std::vector<HidHidePhysicalIdentity>&)> sourceDiscovery;
    std::function<bool(std::vector<HidHidePhysicalIdentity>&)> coldForegroundSources;
    std::function<std::vector<HidHideInterfaceRecord>(const HidHidePhysicalIdentity&)> inventory;
    std::function<MsiNativeForegroundXusbInventory(const HidHidePhysicalIdentity&)> xusbInventory;
    std::function<bool(HidHideVisibilitySnapshot&)> snapshot;
    bool snapshotTimesOut=false;
    std::function<ULONGLONG()> clock;
    std::function<bool()> readerExemption;
    std::function<bool()> readerInverseOff;
    std::function<bool(const std::wstring&,bool)> visibility;
    std::function<bool(const HidHidePhysicalIdentity&,const std::vector<std::string>&,const HidHideVisibilitySnapshot&)> durableHide;
    std::function<void(const HidHideVisibilitySnapshot&)> durableReturn;
    bool nativeVisibilityPersistence=false; // opt-in real private-store consumer
    std::function<bool(const char*)> coldReturn; // no product store/device IO by default offline
    std::function<bool(const ymcc::targetReturn::ProcessIdentity&)> coldWriterDead;
    std::function<bool()> coldWritersQuiet;
    std::function<int(const std::vector<std::string>&)> coldCensus; // 0 absent,1 exact present,2 unknown
    std::function<bool(std::vector<std::string>&)> coldHidden;
    std::function<bool(const std::string&)> coldUnhide;
    std::function<bool(const std::string&,const std::string&)> coldPathProven;
    std::function<bool(const std::string&,const std::string&)> handoffPathProven;
    std::function<bool()> inventoryComplete;
    std::function<ymcc::controller::deviceStack::HidHidePresence(const std::string&)> desktopFilterPresence;
    std::function<int(const HidHidePhysicalIdentity&,const std::wstring&)> gameRefresh;
    std::function<int(const HidHidePhysicalIdentity&,const std::wstring&)> xusbRefresh;
    std::function<bool(HANDLE,HidHidePhysicalIdentity&,uint64_t&)> arrivalSource;
    std::function<bool(bool)> cloak;
    std::function<void()> beforeCycleDispatch;
    std::function<int(const std::string&,const std::wstring&,bool)> cycle; // 0=accepted,1=pending,2=failed
    std::function<int()> poll; // -1=still live,0=accepted,2=failed
    std::function<ymcc::input::recoveryHealth::Source()> postHideSource;
    std::function<bool(const std::string&)> postHideRootStarted;
    std::function<int()> postHideReadmit; // offline IO boundary:0=admitted,1=read-only wait,2=failed
    std::function<bool()> postHideAdmitSelectedSource; // only the existing standard-admission leaf, never real device IO offline
    std::function<bool()> ui;
    std::function<bool()> xboxFse;
    std::function<int(const std::string&)> classicConnector;
    std::function<bool()> fullscreenGame;
    std::function<void()> queue;
    std::function<void(const std::string&)> virtualQueue;
    std::function<void()> observerQueue;
    std::function<bool()> observerStart;
    std::function<void()> observerStop;
    std::function<void(const json&)> readOnlyAuditLog;
};
static MsiNativeForegroundTestIo g_msiNativeForegroundTestIo;
#endif
struct MsiNativeForegroundRetry {
    uint64_t power=0,edge=0;
    ULONGLONG started=0,due=0;
    unsigned attempts=0;
    uint64_t virtualYieldPower=0,virtualYieldEdge=0,virtualYieldRequest=0,virtualYieldSuspendSerial=0;
    ymcc::nativeForeground::Profile virtualYieldProfile=ymcc::nativeForeground::Profile::Unsupported;
};
static MsiNativeForegroundRetry g_msiNativeForegroundRetry;
static ULONGLONG msiNativeForegroundRetryTick() {
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.clock)return g_msiNativeForegroundTestIo.clock();
#endif
    return GetTickCount64();
}
static void msiNativeForegroundScheduleRetryLocked() {
    if(nativeForegroundProfile()!=ymcc::nativeForeground::Profile::Msi)return;
    auto& retry=g_msiNativeForegroundRetry;
    const auto power=currentPowerGeneration(),edge=g_msiNativeForegroundEdge.load(std::memory_order_acquire);
    const auto now=msiNativeForegroundRetryTick();
    if(retry.power!=power || retry.edge!=edge){
        retry.power=power;retry.edge=edge;retry.started=now;retry.due=0;retry.attempts=0;
    }
    if(retry.due || retry.attempts>=5 || now<retry.started || now-retry.started>=30000)return;
    // 1+2+4+8+16s used to make the fifth retry unreachable inside 30s.
    // Cap only the final delay; late workers still obey the original cutoff.
    retry.due=now+(std::min)(1000ULL<<retry.attempts,8000ULL);
}
static bool msiNativeForegroundConfigReturnRetryEligible(const MsiNativeForegroundLease& s) {
    return s.active && s.restorePending && !s.configurationReturned && !s.coldReturnCycle && !s.postHideCycle &&
        (s.desktopMouse || s.profile==ymcc::nativeForeground::Profile::Rog || s.profile==ymcc::nativeForeground::Profile::Gpd);
}
static bool msiNativeForegroundConfigReturnPowerAllowsRetry() {
    return !inputHostExitFenceRaised() && !g_exitRequested.load(std::memory_order_acquire) &&
        !g_sleepPowerDispatch.pendingSuspend() && !g_msiNativeForegroundPowerHold.load(std::memory_order_acquire) &&
        g_powerLifecycle.load(std::memory_order_acquire)==PowerLifecycle::Ready;
}
static void msiNativeForegroundScheduleReturnRetryLocked() {
    auto& s=g_msiNativeForegroundLease;
    if(!msiNativeForegroundConfigReturnRetryEligible(s) ||
        inputHostExitFenceRaised() || g_exitRequested.load(std::memory_order_acquire))return;
    if(!s.desktopMouse){
        if(!g_inputReady.load(std::memory_order_acquire) || !msiNativeForegroundConfigReturnPowerAllowsRetry())return;
        const auto power=currentPowerGeneration(),suspendSerial=g_sharedPowerSuspendSerial.load(std::memory_order_acquire);
        if(s.returnRetryPower!=power || s.returnRetrySuspendSerial!=suspendSerial){
            s.returnRetryStarted.reset();s.returnRetryAttempts=0;
            s.returnRetryPower=power;s.returnRetrySuspendSerial=suspendSerial;
            g_nativeForegroundReturnRetryDue.store(0,std::memory_order_release);
        }
    }
    if(g_nativeForegroundReturnRetryDue.load(std::memory_order_relaxed) ||
        s.returnRetryAttempts>=kNativeForegroundReturnRetryMaxAttempts)return;
    const auto now=msiNativeForegroundRetryTick();
    if(!s.returnRetryStarted)s.returnRetryStarted=now;
    const auto deadline=*s.returnRetryStarted+kNativeForegroundReturnRetryMaxMs;
    if(now<*s.returnRetryStarted || now>=deadline)return;
    g_nativeForegroundReturnRetryDue.store(std::min(deadline,now+(1000ULL<<s.returnRetryAttempts)),
        std::memory_order_release);
}
static ymcc::msi::NativeForegroundFacts msiNativeForegroundFacts(
        std::shared_ptr<const NativeDesktopMouseRequest>* desktop=nullptr,
        ymcc::msi::admissionLog::OwnerFacts* admission=nullptr);
static bool msiNativeForegroundRepairReaderLocked(uint64_t power,uint64_t edge,uint64_t suspendSerial,ULONGLONG deadline=0) {
    const auto current=[&] {
        const auto facts=msiNativeForegroundFacts();
        return (!deadline || msiNativeForegroundRetryTick()<deadline) && ymcc::msi::nativeForegroundMayEnter(facts) &&
            facts.currentPower==power && facts.currentEdge==edge &&
            g_sharedPowerSuspendSerial.load(std::memory_order_acquire)==suspendSerial;
    };
    if(!current())return false;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(!g_msiNativeForegroundTestIo.readerInverseOff || !g_msiNativeForegroundTestIo.readerInverseOff() || !current())return false;
    return g_msiNativeForegroundTestIo.readerExemption && g_msiNativeForegroundTestIo.readerExemption();
#else
    std::string inverse;DWORD exit=ERROR_GEN_FAILURE;
    if(!hidHideRun(L"--inv-state",&inverse,&exit,deadline) || exit!=ERROR_SUCCESS ||
        hidHideInverseApplicationListState(inverse)!="off" || !current())return false;
    const auto module=hidHideCurrentModulePath();
    return !module.empty() && hidHideRun(L"--app-reg \""+module+L"\"",nullptr,nullptr,deadline);
#endif
}
static bool msiNativeForegroundPublishLightTicket(const std::shared_ptr<const FocusLightIsolationTicket>& ticket) {
    using ymcc::nativeForeground::Profile;
    std::unique_lock<std::mutex> lock(g_msiNativeForegroundMx,std::defer_lock);
    if (g_controllerFrontendIsolationEnabled.load(std::memory_order_acquire) && nativeForegroundProfile()==Profile::Rog) {
        if (!lock.try_lock()) return false;
        const auto& lease=g_msiNativeForegroundLease;
        if (lease.profile==Profile::Rog && lease.active && !lease.desktopMouse &&
            !lease.coldReturnCycle && !lease.postHideCycle && !lease.restorePending && !lease.configurationReturned &&
            lease.power==ticket->power && lease.edge==g_msiNativeForegroundEdge.load(std::memory_order_acquire) &&
            lease.suspendSerial==g_sharedPowerSuspendSerial.load(std::memory_order_acquire)) return false;
    }
    g_focusLightIsolationTicket.store(ticket,std::memory_order_release);
    return true;
}
static bool msiNativeForegroundUiEligible() {
    if ((focusLightIsolationCurrent() || steamLightGamepadAttemptActive()) && !steamLightGamepadFallbackRequired() &&
        !radialHasInputOwner() && !customSteamLibraryInputSuppressed()) return false;
    // The ordinary test above retires stale proofs. Do not replace a
    // confirmed light lease with a physical isolation request just because
    // the exact visibility repair currently owns the Host mutex.
    if(const auto ticket=g_focusLightIsolationTicket.load(std::memory_order_acquire);
       ticket && ticket->rogRepairAckUntil.load(std::memory_order_acquire)>GetTickCount64() &&
       !steamLightGamepadFallbackRequired() && !radialHasInputOwner() && !customSteamLibraryInputSuppressed()){
        bool defer=false;
        if(!focusLightIsolationCurrent(&defer) && defer && g_focusLightIsolationTicket.load()==ticket)return false;
    }
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.ui) return g_controllerFrontendIsolationEnabled.load(std::memory_order_acquire) && g_msiNativeForegroundTestIo.ui();
#endif
    return gamepadUiOutputIsolationEligible(); // the SAME authoritative boundary, never an MSI alternative
}
static std::atomic<bool> g_msiNativeForegroundWaitingForLight{false};
static bool msiNativeForegroundLightOwnsFirstChoice() {
    if(!g_mousePolicyMode.load(std::memory_order_acquire) ||
        g_machineIdentity.deviceClass!="HandheldCompanion.Devices.GPDWin5" ||
        !g_focusIsolationPrepared.load(std::memory_order_acquire) ||
        radialHasInputOwner() || customSteamLibraryInputSuppressed() || gameOverlayOutputOwns() ||
        steamLightGamepadFallbackRequired())return false;
    const auto proof=g_gameValveObservation.load(std::memory_order_acquire);
    if(!proof || !focusLightNoGameQualified(GetTickCount64()) ||
        proof!=g_gameValveObservation.load(std::memory_order_acquire))return false;
    const auto fallback=g_focusLightFallbackObservation.load(std::memory_order_acquire);
    return !fallback || !focusLightFallbackMatches(*proof,*fallback);
}
static bool msiNativeForegroundWaitForLightDecision() {
    if(!msiNativeForegroundLightOwnsFirstChoice())return false;
    // The UI lane is choosing light mode. Publish before rechecking so a
    // concurrent fallback can wake the parked owner on the existing queue.
    g_msiNativeForegroundWaitingForLight.store(true,std::memory_order_release);
    if(msiNativeForegroundLightOwnsFirstChoice())return true;
    g_msiNativeForegroundWaitingForLight.store(false,std::memory_order_release);
    return false;
}
static bool msiNativeForegroundSnapshot(HidHideVisibilitySnapshot& snapshot,bool* timedOut=nullptr,ULONGLONG deadline=0) {
    if(timedOut)*timedOut=false;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.snapshot){
        const bool ok=g_msiNativeForegroundTestIo.snapshot(snapshot);
        if(timedOut && !ok)*timedOut=g_msiNativeForegroundTestIo.snapshotTimesOut;
        return ok;
    }
#endif
    snapshot={};
    if(ymStartSeamActive()){ymStartSeamTrace("visibility-cli-skip");return false;}
    std::string output;
    DWORD exitCode=1;
    if(!hidHideRun(L"--dev-list --app-list --cloak-state --inv-state --cancel",&output,&exitCode,deadline) || exitCode!=ERROR_SUCCESS){
        if(timedOut)*timedOut=exitCode==WAIT_TIMEOUT;
        return false;
    }
    HidHideVisibilitySnapshot captured;
    unsigned section=0;
    bool cloakObserved=false,inverseObserved=false;
    std::istringstream lines(output);
    std::string line;
    while(std::getline(lines,line)){
        line=trim_ascii(line);
        if(line.empty())continue;
        if(line.find('\0')!=std::string::npos)return false;
        // Build both representations from the same validated line. Keep them
        // local until the entire reply, including cloak and inverse, is valid.
        const auto appendPath=[&](std::string_view prefix,std::string& raw,std::vector<std::wstring>& paths){
            if(!line.starts_with(prefix) || line.size()<=prefix.size()+1 || line.back()!='"' ||
               line.find('"',prefix.size())!=line.size()-1)return false;
            raw.append(line).push_back('\n');
            paths.emplace_back(U2W(line.substr(prefix.size(),line.size()-prefix.size()-1)));
            return true;
        };
        if(section==0 && appendPath("--dev-hide \"",captured.hiddenRaw,captured.hidden))continue;
        if(section<=1 && appendPath("--app-reg \"",captured.applicationsRaw,captured.applications)){
            section=1;
        }else if(section<=1 && (line=="--cloak-on" || line=="--cloak-off")){
            section=2;cloakObserved=true;captured.cloakRaw=line;captured.cloaking=line=="--cloak-on";
        }else if(section==2 && (line=="--inv-on" || line=="--inv-off")){
            section=3;inverseObserved=true;captured.inverseRaw=line;
        }else return false;
    }
    if(!cloakObserved || !inverseObserved)return false;
    captured.valid=true;
    snapshot=std::move(captured);
    return true;
}
static bool msiNativeForegroundVisibility(const std::wstring& path,bool hide) {
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.visibility) return g_msiNativeForegroundTestIo.visibility(path,hide);
#endif
    return hidHideRun(std::wstring(hide?L"--dev-hide \"":L"--dev-unhide \"")+path+L"\"");
}
// VC-GPD-NATIVE-VISIBILITY-20261111: memory lease and durable responsibility
// have the same serial owner. Reserve -> may-have-issued -> readback return,
// or reserve Hosted replacement -> verify it -> transfer. Helper terminal is
// separate: configuration returns first even when the old helper is still live.
// RC73XA 182348: end-session can interrupt desktop mouse isolation
// just like RC72LA. Keep the two write-ahead histories non-interchangeable.
static std::string_view nativeAllyXVisibilityProfile() {
    if(hidHideRogClassicAllyX())return ymcc::nativeRefreshWriter::kAllyXVisibility;
    if(g_machineIdentity.resolved && g_machineIdentity.family==YmccFamily::AsusRogAllyX &&
       g_machineIdentity.product=="RC73XA" && g_machineIdentity.deviceClass=="HandheldCompanion.Devices.XboxROGAllyX")
        return ymcc::nativeRefreshWriter::kXboxAllyXVisibility;
    return {};
}
static bool msiNativeForegroundDurableHide(const HidHidePhysicalIdentity& source,
        const std::vector<std::string>& targets,const HidHideVisibilitySnapshot& before) {
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.durableHide)
        return g_msiNativeForegroundTestIo.durableHide(source,targets,before);
#endif
    const auto profile=nativeForegroundProfile();
    auto& lease=g_msiNativeForegroundLease;
    // RC72LA 00:15:39: desktop mouse isolation owned the sole MI05 when
    // end-session interrupted return. Bind only the actual selected HID/XUSB
    // delta. No device discovery, legacy adoption or new refresh authority.
    const auto allyProfile=nativeAllyXVisibilityProfile();
    const bool ally=profile==ymcc::nativeForeground::Profile::Rog && !allyProfile.empty() &&
        lease.profile==profile && lease.xusbTargets.size()==1 && targets.size()==1 &&
        source.resolved && source.vendorId==0x0b05 && source.productId==0x1b4c && source.usagePage==1 && source.usage==5 &&
        ascii_lower(lease.xusbTargets.front())==ascii_lower(source.deviceInstanceId) &&
        ascii_lower(targets.front())==ascii_lower(source.deviceInstanceId) &&
        ymcc::nativeRefreshWriter::detail::allyXInstance(source.deviceInstanceId) &&
        ymcc::nativeRefreshWriter::detail::allyXInstance(lease.root,true);
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if((profile==ymcc::nativeForeground::Profile::Gpd || ally) && !g_msiNativeForegroundTestIo.nativeVisibilityPersistence)return true;
#endif
    if(profile==ymcc::nativeForeground::Profile::Gpd || ally){
        using namespace ymcc::nativeRefreshWriter;
        if(!before.valid || lease.root.empty() || lease.locations.empty() ||
            ascii_lower(source.baseContainerDeviceInstanceId)!=ascii_lower(lease.root))return false;
        std::vector<std::string> own;
        for(const auto& target:targets)if(!hidHideContainsPath(before.hidden,target))hidHideAppendTarget(own,target);
        if(own.empty())return true; // inherited configuration is never adopted
        if(!lease.nativeVisibilitySession){
            const auto machine=inputHostTargetReturnMachineBinding();
            // Do not create responsibility that a later cold owner cannot prove.
            // Missing metadata only skips this native isolation write.
            if(machine.rfind("windows-machine-guid:",0)!=0)return false;
            auto session=std::shared_ptr<Session>(new Session(Session::open(nativeRefreshWriterRecordPath(),machine)));
            DWORD error=0;std::string reason;
            if(!session->ready() || !LaunchScope::reconcilePrevious(*session,error,reason))return false;
            const auto superseded=startupRefreshOnly(*session->record())?
                session->record()->nativeVisibility->transactionId:std::string{};
            const auto parent=ymcc::targetReturn::process::capture(GetCurrentProcess());
            if(!parent)return false;
            static std::atomic<uint64_t> sequence{0};
            Visibility v;
            if(ally)v.profile=allyProfile;
            const char* prefix=!ally?"nv-":allyProfile==kXboxAllyXVisibility?"nv-rc73xa-":"nv-rc72la-";
            v.transactionId=prefix+std::to_string(parent->pid)+"-"+parent->creationTime+"-"+
                std::to_string(GetTickCount64())+"-"+std::to_string(sequence.fetch_add(1));
            v.parent=*parent;v.physicalRoot=lease.root;v.beforeCloaking=before.cloaking;
            for(const auto& location:lease.locations)v.locationPaths.push_back(W2U(location));
            for(const auto& target:own)v.paths.push_back({target,VisibilityPathPhase::Reserved});
            if(!session->reserveVisibility(session->record()->revision,v))return false;
            if(!superseded.empty())try{appendNativeLifecycleLog("native-foreground-isolation",{
                {"phase","startup-return-refresh-superseded"},{"transactionId",superseded},
                {"replacementTransactionId",v.transactionId},{"deviceRefreshIssued",false}});}catch(...){}
            lease.nativeVisibilityTransaction=v.transactionId;lease.nativeVisibilitySession=std::move(session);
            // Even context retirement immediately after persistence must retain
            // this owner, including reservations for which no IO was dispatched.
            lease.active=true;
        }else{
            auto& session=*lease.nativeVisibilitySession;
            const auto* record=session.record();
            if(!record || !record->nativeVisibility || record->nativeVisibility->transactionId!=lease.nativeVisibilityTransaction ||
                ascii_lower(record->nativeVisibility->physicalRoot)!=ascii_lower(lease.root))return false;
            for(const auto& target:own){
                const auto& paths=session.record()->nativeVisibility->paths;
                const bool recorded=std::any_of(paths.begin(),paths.end(),[&](const auto& p){return ascii_lower(p.instanceId)==ascii_lower(target);});
                if(!recorded && !session.reserveVisibilityPath(session.record()->revision,lease.nativeVisibilityTransaction,target))return false;
            }
        }
        return true;
    }
    // An ambiguous/composite plan must not silently fall through to a
    // memory-only MI05 hide on a board with a single-leaf ledger. Leave
    // pre-existing keys untouched; do not widen the recorded target set.
    if(profile==ymcc::nativeForeground::Profile::Rog && !allyProfile.empty() &&
       ymcc::nativeRefreshWriter::detail::allyXInstance(lease.root,true)){
        for(const auto& key:targets)
            if(ymcc::nativeRefreshWriter::detail::allyXInstance(key) && !hidHideContainsPath(before.hidden,key))return false;
    }
    if(profile!=ymcc::nativeForeground::Profile::Msi)return true;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    return true;
#else
    return msiCrashRecoveryBeforeNativeHide(source,targets,before,"native-foreground:"+
        std::to_string(g_msiNativeForegroundLease.power)+":"+std::to_string(g_msiNativeForegroundLease.edge));
#endif
}
static bool msiNativeForegroundBeforeHideDispatch(const std::string& target){
    auto& lease=g_msiNativeForegroundLease;
    if(lease.profile!=ymcc::nativeForeground::Profile::Gpd && !lease.nativeVisibilitySession)return true;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(!g_msiNativeForegroundTestIo.nativeVisibilityPersistence)return true;
#endif
    auto session=lease.nativeVisibilitySession;
    return session && session->ready() && session->markVisibilityMayHaveIssued(
        session->record()->revision,lease.nativeVisibilityTransaction,target);
}
static bool msiNativeForegroundOnlyReserved(const ymcc::nativeRefreshWriter::Record* record) {
    using ymcc::nativeRefreshWriter::VisibilityPathPhase;
    return record && !record->active && record->nativeVisibility &&
        std::all_of(record->nativeVisibility->paths.begin(),record->nativeVisibility->paths.end(),
            [](const auto& path){return path.phase==VisibilityPathPhase::Reserved;});
}
static bool msiNativeForegroundSettleVisibility(const HidHideVisibilitySnapshot* returned) {
    auto& lease=g_msiNativeForegroundLease;
    auto& session=*lease.nativeVisibilitySession;
    const auto* record=session.record();
    if(!record || !record->nativeVisibility || record->nativeVisibility->transactionId!=lease.nativeVisibilityTransaction ||
        (returned?!returned->valid:!msiNativeForegroundOnlyReserved(record)))return false;
    const auto paths=record->nativeVisibility->paths;
    for(const auto& path:paths){
        if(returned && path.phase==ymcc::nativeRefreshWriter::VisibilityPathPhase::MayHaveIssued &&
            hidHideContainsPath(returned->hidden,path.instanceId))return false;
        if(!session.settleVisibilityPath(session.record()->revision,lease.nativeVisibilityTransaction,path.instanceId))return false;
    }
    // A live helper still retains this SAME durable owner after config return.
    return session.record()->active || session.completeVisibility(session.record()->revision,lease.nativeVisibilityTransaction);
}
static bool msiNativeForegroundDurableReturn(const HidHideVisibilitySnapshot& returned) {
    if(g_msiNativeForegroundLease.nativeVisibilitySession)return msiNativeForegroundSettleVisibility(&returned);
    if(nativeForegroundProfile()!=ymcc::nativeForeground::Profile::Msi)return true;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.durableReturn)g_msiNativeForegroundTestIo.durableReturn(returned);
#else
    msiCrashRecoveryAfterOwnedRestore(returned,returned.valid);
#endif
    return true;
}
static bool msiNativeForegroundCloak(bool enabled) {
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.cloak) return g_msiNativeForegroundTestIo.cloak(enabled);
#endif
    return hidHideRun(enabled?L"--cloak-on":L"--cloak-off");
}
// Decode only already-captured snapshots. Never claims inherited entries or
// alters hide/restore admission, targets, refresh budgets or external proof.
static json msiNativeForegroundConfigurationEvidence(const HidHideVisibilitySnapshot& snap,
    const std::vector<std::wstring>& selected,bool complete,const std::vector<std::wstring>& owned) noexcept {
    try {
    using namespace ymcc::msi::focus_evidence_20261012_fa1322;
    Facts facts;facts.snapshotRead=snap.valid;facts.selectedPathsComplete=complete;
    facts.cloakKnown=snap.valid;facts.cloakOn=snap.cloaking;
    const auto inverse=hidHideInverseApplicationListState(snap.inverseRaw);
    facts.inverseKnown=inverse=="off"||inverse=="on";facts.inverseOn=inverse=="on";
    facts.readerRegistrationKnown=snap.valid;
    facts.ymccReaderExempt=snap.valid&&hidHideContainsPath(snap.applications,W2U(hidHideCurrentModulePath()));
    facts.selectedPaths=selected;facts.hiddenPaths=snap.hidden;facts.ownedPaths=owned;
    const auto e=decode(facts);
    auto knowledge=[](Knowledge value){return value==Knowledge::Yes?"yes":value==Knowledge::No?"no":"unknown";};
    const char* configuration=e.selectedConfiguration==SelectedConfiguration::NoFilterForSelectedPaths?"no-filter-for-selected-paths":
        e.selectedConfiguration==SelectedConfiguration::HiddenFromUnlistedReaders?"hidden-from-unlisted-readers":"unknown";
    return {{"schema",1},{"selectedPathsComplete",complete},{"snapshotRead",snap.valid},
        {"ownedEntriesCurrentlyAbsent",owned.empty()?"no-owned-entries":knowledge(e.ownedEntriesReturned)},
        {"selectedConfiguration",configuration},{"selectedHiddenCount",e.selectedHiddenCount},
        {"unownedSelectedHiddenCount",e.unownedSelectedHiddenCount},{"ownedStillHiddenCount",e.ownedStillHiddenCount},
        {"ymccExemptReaderCanBypassConfiguration",knowledge(e.ymccExemptReaderCanBypassConfiguration)},
        {"externalInputDeliveryProven",false},{"inheritedEntryOwnershipProven",false},
        {"scope","selected-source configuration only; no authority to clear inherited/foreign entries"}};
    } catch(...) { return nullptr; }
}
static void msiNativeForegroundAppendCycleDetails(json& detail,const MsiNativeForegroundLease& s) {
    // Version in the field name; bits 1/2 replace only the exact inactive defaults.
    unsigned defaults=0;
    detail["coldReturnCycle"]=s.coldReturnCycle;
    detail["postHideCycle"]=s.postHideCycle;
    if(!s.coldReturnCycle && !s.coldReturnTicket && !s.coldReturnDeadline && !s.coldReturnAborted &&
        !s.coldReturnReceipt.spent && !s.coldReturnReceipt.accepted &&
        !s.coldReturnReceipt.preMutationRejected && !s.coldReturnReceipt.preMutationResumes)defaults|=1;
    else {
        detail["coldReturnTicket"]=s.coldReturnTicket;
        detail["coldReturnDeadline"]=s.coldReturnDeadline;
        detail["coldReturnAborted"]=s.coldReturnAborted;
        detail["coldReturnRefreshSpent"]=s.coldReturnReceipt.spent;
        detail["coldReturnRefreshAccepted"]=s.coldReturnReceipt.accepted;
        detail["coldReturnPreMutationRejected"]=s.coldReturnReceipt.preMutationRejected;
        detail["coldReturnPreMutationResumes"]=s.coldReturnReceipt.preMutationResumes;
    }
    if(!s.postHideCycle && !s.postHideTicket && !s.postHideTerminalTick && !s.postHideBaselineSequence &&
        !s.postHideReadmitted && !s.postHideSourceAfterTick && !s.postHideDeadline && !s.postHideCancelEvent)defaults|=2;
    else {
        detail["postHideTicket"]=s.postHideTicket;
        detail["postHideTerminalTick"]=s.postHideTerminalTick;
        detail["postHideSourceBaselineSequence"]=s.postHideBaselineSequence;
        detail["postHideReadmitted"]=s.postHideReadmitted;
        detail["postHideSourceAfterTick"]=s.postHideSourceAfterTick;
        detail["postHideDeadline"]=s.postHideDeadline;
        detail["postHideCancellationAvailable"]=s.postHideCancelEvent!=nullptr;
    }
    if(defaults)detail["cycleDetailsDefaultsV1"]=defaults;
}

enum class MsiNativeForegroundHelperReceipt { LeaseOwner, NoAttempt };
// This is the Native receipt's monotonic observation, not the process exit
// time. Take it before reading the existing input cache, and only for the
// poll path that consumed the same helper's acquired terminal status.
static ULONGLONG msiNativeForegroundTerminalObservationTick(const char* phase,const char* reason,
        MsiNativeForegroundHelperReceipt helper,const MsiNativeForegroundLease& s) {
    if(helper!=MsiNativeForegroundHelperReceipt::LeaseOwner || !s.helperExitQueryAttempted ||
        !s.helperExitQuerySucceeded || s.cycleProcess ||
        strcmp(reason,"same-helper-terminal-receipt")!=0 ||
        (strcmp(phase,"refresh-completed")!=0 && strcmp(phase,"refresh-failed")!=0))return 0;
    return GetTickCount64();
}
static void msiNativeForegroundReceipt(const char* phase,const char* reason,const char* admissionBlocker=nullptr,
        MsiNativeForegroundHelperReceipt helper=MsiNativeForegroundHelperReceipt::LeaseOwner,
        std::optional<bool> sourceDiscoveryComplete=std::nullopt,const char* terminalPollPath=nullptr,
        const char* sourceEvaluation=nullptr) {
    // Desktop cold admission already owns a bounded source retry. Do not
    // stack the UI retry series on a rejected/foreign mouse route.
    if(strcmp(phase,"restore-failed")==0 || (!g_msiNativeForegroundLease.desktopMouse && strcmp(phase,"deferred")==0))
        msiNativeForegroundScheduleRetryLocked();
    else if(strcmp(phase,"restored")==0 || strcmp(phase,"config-cycle-accepted")==0)g_msiNativeForegroundRetry.due=0;
    const auto& s=g_msiNativeForegroundLease; // caller owns native lease lock
    if(strcmp(phase,"restore-failed")==0)msiNativeForegroundScheduleReturnRetryLocked();
    const auto helperTerminalObservedTick=msiNativeForegroundTerminalObservationTick(phase,reason,helper,s);
    json targets=json::array(),locations=json::array();
    for(const auto& path:s.owned)targets.push_back(W2U(path));
    for(const auto& path:s.locations)locations.push_back(W2U(path));
    json detail={
        {"family",ymcc::nativeForeground::name(s.profile)},{"rootPortCycleAllowed",s.profile==ymcc::nativeForeground::Profile::Msi || s.postHideCycle || s.coldReturnCycle || s.nativeRootPortCycle},
        {"refreshSeriesActive",s.refreshSeriesActive},{"win5FseRootRefresh",s.win5FseRootRefresh},
        {"win5GameRootRefresh",s.win5GameRootRefresh},{"refreshTargetIndex",s.nextRefreshTarget},{"refreshTargetCount",s.refreshTargets.size()},
        {"phase",phase},{"reason",reason},{"virtualTargetCreated",false},{"modeWrite",false},
        {"selfHealAttempts",g_msiNativeForegroundRetry.attempts},{"selfHealDueTick",g_msiNativeForegroundRetry.due},
        {"selfHealMaxAttempts",5},{"selfHealMaxMs",30000},
        {"isolationMode",s.nativeRootPortCycle?"visibility-and-root-port-cycle":"visibility-and-device-refresh"},
        {"edge",s.edge},{"powerGeneration",s.power},{"sourceRoot",s.root},
        {"powerHold",g_msiNativeForegroundPowerHold.load(std::memory_order_acquire)},
        {"resumePending",g_msiNativeForegroundResumePending.load(std::memory_order_acquire)},
        {"sharedPowerPhase",powerLifecycleName(g_powerLifecycle.load(std::memory_order_acquire))},
        {"currentPowerGeneration",g_powerGeneration.load(std::memory_order_acquire)},
        {"suspendedGeneration",g_msiNativeForegroundSuspendedGeneration.load(std::memory_order_acquire)},
        {"powerTransitionObserved",g_msiNativeForegroundPowerTransitionObserved.load(std::memory_order_acquire)},
        {"powerHoldCommitBaseline",g_msiNativeForegroundPowerHoldCommitTick.load(std::memory_order_acquire)},
        {"sharedResumeReadyGeneration",g_resumeReadyGeneration.load(std::memory_order_acquire)},
        {"sharedResumeCommitTick",g_lastPowerResumeCommitTick.load(std::memory_order_acquire)},
        {"ownedPaths",targets},{"locationPaths",locations},{"cycleAccepted",s.cycleAccepted},
        {"xusbGameTargets",s.xusbTargets},{"xusbTargetEvidence","active-XUSB-interface-and-exact-PnP-ancestor"},
        {"helperOperation",s.coldReturnCycle?"selected-xusb-cold-return-port-cycle":s.nativeRootPortCycle?"verified-physical-root-port-cycle":s.postHideCycle?"selected-xusb-post-hide-port-cycle":s.helperGameTarget.empty()?"physical-root-cycle":s.helperXusbTarget?"xusb-game-interface-refresh":"game-interface-refresh"},
        {"helperGameTarget",s.helperGameTarget},{"gameSourceAttemptCount",s.gameSourceAttempts.size()},
        {"externalSuppressionVerified",false},
        {"gameSourceCandidate",s.gameSourceCandidate},{"gameSourceCacheGeneration",s.gameSourceCacheGeneration},
        {"virtualHandoffHeld",s.virtualHandoffHeld},{"virtualHandoffRequest",s.virtualHandoffRequest},
        {"configurationReturned",s.configurationReturned},{ "beforeConfigurationEvidence",s.diagnosticBeforeConfiguration},{"hiddenConfigurationEvidence",s.diagnosticHiddenConfiguration},{"returnConfigurationEvidence",s.diagnosticReturnConfiguration},{"refreshFailed",s.refreshFailed},
        {"helperPending",g_msiNativeForegroundCyclePending.load(std::memory_order_acquire)},
        {"inputBoundary",controllerIsolationPhysicalEvidence()},{"gameReleaseReceiptProven",false},
        {"helperExitCode",s.helperExitCode},{"helperError",s.helperError},{"helperFailure",s.helperFailure},
        {"helperExitQuery",{{"schema",1},{"api","GetExitCodeProcess"},{"attempted",s.helperExitQueryAttempted},
            {"succeeded",s.helperExitQueryAttempted?json(s.helperExitQuerySucceeded):json(nullptr)},
            {"errorDomain",s.helperExitQueryAttempted&&!s.helperExitQuerySucceeded?json("win32-last-error"):json(nullptr)},
            {"error",s.helperExitQueryAttempted&&!s.helperExitQuerySucceeded?json(s.helperExitQueryError):json(nullptr)}}},
        {"helperDiagnostic",s.helperDiagnostic},{"nativeRefreshWriter",s.nativeRefreshWriterDiagnostic},
        {"helperExePath",s.helperExePath},{"helperExeSha256",s.helperExeSha256},
        {"helperDllPath",s.helperDllPath},{"helperDllSha256",s.helperDllSha256},
        {"helperIdentityScope","on-disk-before-launch-not-loaded-image-proof"},
        {"cycleForRestore",s.cycleForRestore},{"refreshAttemptEdge",s.refreshAttemptEdge},
        {"deferredVirtualWork",s.deferredVirtualWork},{"virtualContinuationEnded",s.virtualContinuationEnded},
        {"verificationScope","config-and-cycle-command-only"},{"externalInputBlocked","unverified"}};
    if(strcmp(phase,"retry-retired")==0 || strcmp(phase,"retry-exhausted")==0){
        detail["selfHealEdge"]=g_msiNativeForegroundRetry.edge;
        detail["selfHealPower"]=g_msiNativeForegroundRetry.power;
        detail["selfHealStarted"]=g_msiNativeForegroundRetry.started;
    }
    if(helperTerminalObservedTick)detail["helperTerminalObservedTick"]=helperTerminalObservedTick;
    if(helperTerminalObservedTick && terminalPollPath)detail["helperTerminalPollPathV1"]=terminalPollPath;
    if(admissionBlocker)detail["admissionBlocker"]=admissionBlocker;
    if(sourceDiscoveryComplete.has_value())detail["nativeSourceDiscoveryCompleteV1"]=*sourceDiscoveryComplete;
    if(sourceEvaluation)detail["nativeSourceEvaluationV1"]=sourceEvaluation;
    if(helper==MsiNativeForegroundHelperReceipt::NoAttempt){
        // The retained helper may still own cleanup, but it did not execute this request.
        detail["helperAttemptIssuedForReceipt"]=false;
        for(const char* key:{"helperOperation","helperGameTarget","helperExitCode","helperError","helperFailure",
                "helperExitQuery","helperDiagnostic","nativeRefreshWriter","helperExePath","helperExeSha256",
                "helperDllPath","helperDllSha256","helperIdentityScope","cycleAccepted","cycleForRestore","refreshAttemptEdge"})
            detail.erase(key);
    }
    if(s.desktopMouse){
        detail["desktopMouse"]=true;
        detail["desktopMouseBackend"]=s.desktopMouse->reader.empty()?"ymcc":"joyxoff";
        detail["desktopReturnRetryAttempts"]=s.returnRetryAttempts;
        detail["desktopReturnRetryDueTick"]=g_nativeForegroundReturnRetryDue.load(std::memory_order_relaxed);
    }else if(s.returnRetryStarted){
        detail["configurationReturnRetryAttempts"]=s.returnRetryAttempts;
        detail["configurationReturnRetryDueTick"]=g_nativeForegroundReturnRetryDue.load(std::memory_order_relaxed);
    }
    if(s.startupReturnDeadline){
        detail["startupReturnTransactionId"]=s.nativeVisibilityTransaction;
        detail["startupReturnRechecksScheduled"]=s.startupReturnRechecks;
        detail["startupReturnDeadlineTick"]=s.startupReturnDeadline;
        detail["startupReturnedOffTicket"]=s.startupReturnedOffTicket;
    }
    msiNativeForegroundAppendCycleDetails(detail,s);
    if(s.postHideAborted && s.postHideTerminalTick && phase && std::string_view(phase)=="post-hide-writer-retired"){
        const auto& w=s.postHideWait;
        detail["postHideWaitV1"]={{"empty",w.empty},{"virtualOnly",w.virtualOnly},{"unknown",w.unknown},
            {"samplingBusy",w.busy},{"rootWait",w.rootWait},{"freshWait",w.freshWait},
            {"scanPending",w.scanPending},{"candidate",w.candidate},{"readmitAttempted",s.postHideReadmitAttempted}};
    }
    appendNativeLifecycleLog(s.profile==ymcc::nativeForeground::Profile::Msi?"msi-native-foreground-isolation":"native-foreground-isolation",detail);
}
static bool msiNativeForegroundReadyWorkCurrent(const MsiNativeForegroundReadyWork& work) noexcept {
    return !g_exitRequested.load(std::memory_order_acquire)&&!inputHostExitFenceRaised()&&
        !g_msiNativeForegroundPowerHold.load(std::memory_order_acquire)&&
        g_msiNativeForegroundEdge.load(std::memory_order_acquire)==work.edge&&
        sharedPowerLifecycleCurrent(work.power);
}
static void msiNativeForegroundDeferRevokedReady(const MsiNativeForegroundReadyWork& work,
        bool retryRequired=false) {
    std::lock_guard powerLock(g_msiNativeForegroundPowerMx);
    if(!g_exitRequested.load(std::memory_order_acquire)&&!inputHostExitFenceRaised()&&
       g_msiNativeForegroundEdge.load(std::memory_order_acquire)==work.edge&&
       (retryRequired||g_msiNativeForegroundPowerHold.load(std::memory_order_acquire)||
        !sharedPowerLifecycleCurrent(work.power)))
        g_msiNativeForegroundWorkPowerDeferred.store(true,std::memory_order_release);
}
static void msiNativeForegroundReturnContinuationReceipt(const MsiNativeForegroundLease& lease,
        const char* phase,ULONGLONG observedTick,const char* submission=nullptr) noexcept {
    try {
        json detail={{"phase",phase},{"edge",lease.edge},{"powerGeneration",lease.power},
            {"sourceRoot",lease.root},{"refreshAttemptEdge",lease.refreshAttemptEdge},
            {"previousHelperAttemptId",lease.retiredNativeWriterAttempt},
            {"refreshTargetIndex",lease.nextRefreshTarget},{"refreshTargetCount",lease.refreshTargets.size()},
            {"returnContinuationObservedTick",observedTick}};
        if(submission)detail["queueSubmission"]=submission;
        appendNativeLifecycleLog("native-foreground-isolation",detail);
    }catch(...){ /* Diagnostics must not interrupt return work. */ }
}
static void msiNativeForegroundQueue(const MsiNativeForegroundReadyWork* ready=nullptr,
        const char** submission=nullptr) {
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.queue){g_msiNativeForegroundTestIo.queue();return;}
#endif
    if(!ready){
        if(!submission){(void)inputHostQueueLifecycleWork("msi-native-foreground");return;}
        bool coalesced=false;
        const bool accepted=inputHostQueueLifecycleWorkInternal("msi-native-foreground",&coalesced);
        *submission=!accepted?"refused":coalesced?"coalesced":"enqueued";
        return;
    }
    try {
        if(inputHostQueueMsiNativeForegroundReady(*ready))return;
    } catch(const std::bad_alloc&) {
        // This reason has no post-enqueue audit or publication. Allocation
        // failure precedes acceptance, so the original work can retry once.
        if(msiNativeForegroundReadyWorkCurrent(*ready)){
            try {if(inputHostQueueMsiNativeForegroundReady(*ready))return;}
            catch(const std::bad_alloc&) {
                // Both attempts failed before admission. Existing maintenance
                // can reoffer this edge when input and public power are ready.
                msiNativeForegroundDeferRevokedReady(*ready,true);
                return;
            }
        }
    }
    msiNativeForegroundDeferRevokedReady(*ready);
}
static void msiNativeForegroundResumeAfterLightDecision() {
    if(!g_msiNativeForegroundWaitingForLight.load(std::memory_order_acquire))return;
    const bool owned=g_msiNativeForegroundDesiredUi.load(std::memory_order_acquire);
    if(owned && msiNativeForegroundLightOwnsFirstChoice())return;
    if(g_msiNativeForegroundWaitingForLight.exchange(false,std::memory_order_acq_rel) && owned)
        msiNativeForegroundQueue();
}
static bool nativeDesktopMouseSupported() noexcept {
    // A known Win5 always requires a lease. The profile is checked when
    // acquiring it; an unavailable profile must never allow ordinary output.
    if(g_machineIdentity.deviceClass=="HandheldCompanion.Devices.GPDWin5")return true;
    // ROG binds the actual game interface (often HID MI_05), not a USB
    // container string. Discovery and port validation stay on the worker.
    if(ymccIsRogFamily() && g_machineIdentity.resolved)
        return g_desktopMouseBackendSelected.load(std::memory_order_acquire) &&
            ymcc::nativeForeground::currentMachineProfile(g_machineIdentity.manufacturer,g_machineIdentity.product)==
                ymcc::nativeForeground::Profile::Rog;
    // Only the YMCC backend can bind the Claw's physical XUSB child. Use
    // cached machine facts here, never a PnP query on the sampler.
    return g_machineIdentity.family==YmccFamily::MsiClaw && g_machineIdentity.resolved &&
        g_desktopMouseBackendSelected.load(std::memory_order_acquire) &&
        ymcc::nativeForeground::currentMachineProfile(g_machineIdentity.manufacturer,g_machineIdentity.product)==
            ymcc::nativeForeground::Profile::Msi;
}
static void nativeDesktopMouseSetRequest(std::shared_ptr<const NativeDesktopMouseRequest> request) noexcept {
    const auto previous=g_nativeDesktopMouseRequest.exchange(request,std::memory_order_seq_cst);
    if(previous==request)return;
    g_msiNativeForegroundEdge.fetch_add(1,std::memory_order_acq_rel);
    try { msiNativeForegroundQueue(); } catch (...) { /* existing lifecycle wakes settle retained ownership */ }
}
static void nativeDesktopMouseEndVisibilityLocked(const NativeDesktopMouseRequest& request) noexcept {
    if(!request.reader.empty()||!(g_nativeDesktopMouseVisibilityEpoch.load(std::memory_order_seq_cst)&1))return;
    g_nativeDesktopMouseVisibilityEpoch.fetch_add(1,std::memory_order_seq_cst);
    nativeDesktopMouseInputChanged();
}
static bool nativeDesktopMouseBeginVisibilityLocked(const NativeDesktopMouseRequest& request) noexcept {
    if(!request.reader.empty())return nativeDesktopMouseCommitVisibility(request);
    if(g_nativeDesktopMouseVisibilityEpoch.load(std::memory_order_seq_cst)&1)return false;
    // Publish before rechecking the request. A switch either sees the odd
    // epoch before launch or its request withdrawal wins before any hide.
    g_nativeDesktopMouseVisibilityEpoch.fetch_add(1,std::memory_order_seq_cst);
    if(g_nativeDesktopMouseRequest.load(std::memory_order_seq_cst).get()==&request&&
       nativeDesktopMouseCommitVisibility(request))return true;
    nativeDesktopMouseEndVisibilityLocked(request);
    return false;
}
static void nativeDesktopMouseNoteTopologyChange() noexcept {
    const auto request=g_nativeDesktopMouseRequest.load(std::memory_order_acquire);
    if(!request || request->input.load(std::memory_order_acquire)<0)return;
    request->topologyNotice.fetch_add(1,std::memory_order_acq_rel);
    if(request->topologyDirty.exchange(true,std::memory_order_acq_rel))return;
    try{msiNativeForegroundQueue();}catch(const std::bad_alloc&){
        request->topologyDirty.store(false,std::memory_order_release);
    }
}
static bool nativeDesktopMouseRequestSamePower(const NativeDesktopMouseRequest& request) noexcept {
    return request.power==currentPowerGeneration() &&
        request.suspend==g_sharedPowerSuspendSerial.load(std::memory_order_acquire);
}
static bool nativeDesktopMouseRequestCurrent(const NativeDesktopMouseRequest& request) noexcept {
    const auto now=GetTickCount64();
    const auto input=request.input.load(std::memory_order_acquire);
    return nativeDesktopMouseRequestSamePower(request) &&
        (input==NativeDesktopMouseRequest::kFresh || input==NativeDesktopMouseRequest::kOutputClaimed ||
         ymcc::mousePolicy::exclusiveProviderStopping(input) ||
         (input==0 && now>=request.started &&
          (now-request.started<NativeDesktopMouseRequest::kStartupTimeoutMs ||
           now<request.startupProofUntil.load(std::memory_order_acquire))));
}
static void msiNativeForegroundIdentityReady() {
    if(!ymcc::msi::kNativeForegroundHidHideBorrowEnabled)return;
    if(!nativeForegroundFamilyAllowed() || g_msiNativeForegroundObserverRequested.load(std::memory_order_acquire))return;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.observerQueue){
        if(!g_msiNativeForegroundObserverRequested.exchange(true))g_msiNativeForegroundTestIo.observerQueue();return;
    }
#endif
    if(!g_hwnd)return; // boot calls again after the real HWND exists
    if(g_msiNativeForegroundObserverRequested.exchange(true))return;
    if(!PostMessageW(g_hwnd,kMsiNativeForegroundObserverMessage,0,0))g_msiNativeForegroundObserverRequested=false;
}
static void msiNativeForegroundUiEvent(bool force=false,bool sourceReturn=false,
        const ymcc::sleeppower::SharedPowerV1* ready=nullptr,uint64_t overlaySummon=0,uint64_t overlayPower=0) {
    if(!nativeForegroundFamilyAllowed())return;
    const auto priorEdge=ready?g_msiNativeForegroundEdge.load(std::memory_order_acquire):0;
    msiNativeForegroundIdentityReady();
    const bool owned=msiNativeForegroundUiEligible();
    std::unique_lock powerLock(g_msiNativeForegroundPowerMx,std::defer_lock);
    if(ready){
        powerLock.lock();
        // A newer Ready can arrive while sampling the UI. Check before
        // rotating its edge, then release the power lock before queuing.
        const MsiNativeForegroundReadyWork previousWork{*ready,priorEdge};
        if(!msiNativeForegroundReadyWorkCurrent(previousWork)){
            powerLock.unlock();
            msiNativeForegroundDeferRevokedReady(previousWork);
            return;
        }
    }
    const bool previous=g_msiNativeForegroundDesiredUi.exchange(owned,std::memory_order_acq_rel);
    if(!force && previous==owned)return; // resize/show duplicates do not cycle an active pad
    if(previous!=owned || (force && !sourceReturn))g_msiNativeForegroundSourceRetryGeneration=0; // UI/config/power boundary, not source-forced retry
    const auto edge=g_msiNativeForegroundEdge.fetch_add(1,std::memory_order_acq_rel)+1;
    if(overlaySummon && !ready){
        try{appendNativeLifecycleLog("native-foreground-admission",{{"schema",1},{"phase","overlay-edge"},
            {"edge",edge},{"isolationPower",overlayPower},{"summonGeneration",overlaySummon},
            {"uiOutputOwnedAtEdge",owned},{"scope","requested-edge-not-worker-delivery-or-game-input-proof"}});}catch(...){}
    }
    if(ready){
        // This new edge owns the continuation. A revoked older edge cannot
        // publish its retry after the replacement takes ownership.
        g_msiNativeForegroundWorkPowerDeferred.store(false,std::memory_order_release);
        powerLock.unlock();
        const MsiNativeForegroundReadyWork work{*ready,edge};
        msiNativeForegroundQueue(&work);
    } else msiNativeForegroundQueue();
}
static void msiNativeForegroundSetGameSourceWatchLocked(uint64_t edge,const std::string* rawArrivalRoot=nullptr) {
    std::lock_guard lock(g_msiNativeForegroundGameArrivalMx);
    g_msiNativeForegroundGameArrivals.clear();
    g_msiNativeForegroundRawArrivalRoot=rawArrivalRoot?ascii_lower(*rawArrivalRoot):std::string{};
    g_msiNativeForegroundRawArrivalsSeen.clear();
    g_msiNativeForegroundWatchGameSources.store(edge,std::memory_order_release);
}
static bool msiNativeForegroundQueueGameSourceLocked(MsiNativeForegroundLease& lease,
        const HidHidePhysicalIdentity& source,uint64_t generation) {
    if(ascii_lower(source.baseContainerDeviceInstanceId)!=ascii_lower(lease.root) ||
        hidHideContainsPath(lease.diagnosticSelectedPaths,source.deviceInstanceId) ||
        lease.gameSourceAttempts.size()>=kMsiNativeForegroundGameSourceLimit)return false;
    const auto instance=ascii_lower(source.deviceInstanceId);
    for(const auto& attempted:lease.gameSourceAttempts)
        if(attempted.first==instance && generation<=attempted.second)return false;
    for(const auto& pending:lease.pendingGameSources)
        if(ascii_lower(pending.first.deviceInstanceId)==instance)return false;
    lease.gameSourceAttempts.emplace_back(instance,generation);
    lease.pendingGameSources.emplace_back(source,generation);
    return true;
}
static bool msiNativeForegroundDeferGameArrival(const HidHidePhysicalIdentity& source,uint64_t generation,uint64_t edge,bool rawPacket) {
    std::unique_lock lock(g_msiNativeForegroundGameArrivalMx,std::defer_lock);
    if(rawPacket){if(!lock.try_lock())return false;}
    else lock.lock();
    if(edge!=g_msiNativeForegroundWatchGameSources.load(std::memory_order_acquire) ||
        edge!=g_msiNativeForegroundEdge.load(std::memory_order_acquire))return false;
    const auto instance=ascii_lower(source.deviceInstanceId),root=ascii_lower(source.baseContainerDeviceInstanceId);
    if(rawPacket){
        if(g_msiNativeForegroundRawArrivalRoot.empty() || root!=g_msiNativeForegroundRawArrivalRoot)return false;
        auto& seen=g_msiNativeForegroundRawArrivalsSeen;
        const auto prior=std::find_if(seen.begin(),seen.end(),[&](const auto& item){return item.first==instance;});
        if(prior!=seen.end()){
            if(generation<=prior->second)return false;
            prior->second=generation;
        }else{
            if(seen.size()>=kMsiNativeForegroundGameSourceLimit)return false;
            seen.emplace_back(instance,generation);
        }
    }
    for(auto& [pending,pendingGeneration]:g_msiNativeForegroundGameArrivals){
        if(ascii_lower(pending.deviceInstanceId)!=instance || ascii_lower(pending.baseContainerDeviceInstanceId)!=root)continue;
        if(generation<=pendingGeneration)return false;
        pending=source;pendingGeneration=generation;return true;
    }
    if(g_msiNativeForegroundGameArrivals.size()>=kMsiNativeForegroundGameSourceLimit)return false;
    g_msiNativeForegroundGameArrivals.emplace_back(source,generation);
    return true;
}
static void msiNativeForegroundCollectGameArrivalsLocked(MsiNativeForegroundLease& lease) {
    if(lease.edge!=g_msiNativeForegroundWatchGameSources.load(std::memory_order_acquire) ||
        lease.edge!=g_msiNativeForegroundEdge.load(std::memory_order_acquire))return;
    decltype(g_msiNativeForegroundGameArrivals) arrivals;
    {
        std::lock_guard lock(g_msiNativeForegroundGameArrivalMx);
        arrivals.swap(g_msiNativeForegroundGameArrivals);
    }
    for(const auto& [source,generation]:arrivals)
        (void)msiNativeForegroundQueueGameSourceLocked(lease,source,generation);
}
// Existing RawInput identity resolution supplies metadata, not a hide command.
// Warm source return can retry a failed discovery ONCE per cache generation,
// even if foreground did not change. No steady PnP scan/driver I/O is added.
static void msiNativeForegroundObserveSourceOnEdge(const HidHidePhysicalIdentity& source,uint64_t sourceGeneration,
        uint64_t arrivalEdge,bool sourceChanged=false) {
    const auto watchEdge=g_msiNativeForegroundWatchGameSources.load(std::memory_order_acquire);
    if((!g_msiNativeForegroundSourceRetryNeeded.load(std::memory_order_acquire) &&
        !watchEdge) || !sourceGeneration ||
        !nativeForegroundFamilyAllowed())return;
    if(!source.resolved || !nativeIsolationGameInput(true,
        hidHideIsVirtualIdentity(source.deviceInstanceId,source.baseContainerDeviceInstanceId),
        source.vendorId,source.productId,source.usagePage,source.usage) ||
        (!nativeForegroundRootCandidate(source.baseContainerDeviceInstanceId) &&
         !nativeAllyClassicRoot(source.baseContainerDeviceInstanceId)))return;
    if(inputHostConfiguredPersona()!="disabled" || g_msiNativeForegroundPowerHold || !g_inputReady ||
        g_powerLifecycle.load(std::memory_order_acquire)!=PowerLifecycle::Ready || inputHostExitFenceRaised())return;
    // Never block the input reader behind a slow CLI/port operation. Recheck
    // under the same lease lock so a stale 'needed' observation cannot cycle an
    // already accepted lease. All identity/cache locks at the caller are free.
    std::unique_lock<std::mutex> leaseLock(g_msiNativeForegroundMx,std::try_to_lock);
    if(!leaseLock.owns_lock()){
        const auto deferredEdge=arrivalEdge?arrivalEdge:sourceChanged?watchEdge:0;
        if(deferredEdge && msiNativeForegroundDeferGameArrival(source,sourceGeneration,deferredEdge,!arrivalEdge))msiNativeForegroundQueue();
        return;
    }
    auto& lease=g_msiNativeForegroundLease;
    if(arrivalEdge && (arrivalEdge!=lease.edge || arrivalEdge!=g_msiNativeForegroundWatchGameSources.load(std::memory_order_acquire) ||
        arrivalEdge!=g_msiNativeForegroundEdge.load(std::memory_order_acquire)))return;
    if(lease.desktopMouse){
        const auto& mouse=*lease.desktopMouse;
        // A settled desktop lease never changes devices on RawInput metadata.
        // Only a parked pre-hide request may re-enter normal discovery, once.
        // A source notice does not establish that PnP proof has settled.
        // If a one-shot is armed, let it own the scan at its original deadline.
        if(lease.active || !g_msiNativeForegroundSourceRetryNeeded || mouse.sourceRetrySpent ||
            mouse.sourceRetryDue ||
            lease.attemptedEdge!=g_msiNativeForegroundEdge.load(std::memory_order_acquire) ||
            g_nativeDesktopMouseRequest.load(std::memory_order_acquire)!=lease.desktopMouse ||
            !nativeDesktopMouseRequestCurrent(mouse) || !nativeDesktopMouseRequestMatches(mouse) ||
            mouse.input.load(std::memory_order_acquire)!=0 || g_realStickTest.virtualTargetEnabled ||
            g_sleepPowerDispatch.pendingSuspend() || source.baseContainerDevicePath.empty() ||
            _wcsicmp(mouse.route.c_str(),U2W(source.baseContainerDevicePath).c_str())!=0 ||
            msiNativeForegroundUiEligible())return;
        msiNativeForegroundQueue();
        mouse.sourceRetrySpent=true;
        lease.attemptedEdge=0; // do not rotate the shared UI/virtual ownership edge
        return;
    }
    if(!msiNativeForegroundUiEligible())return;
    if(lease.active){
        if(!lease.restorePending && !lease.configurationReturned &&
            msiNativeForegroundQueueGameSourceLocked(lease,source,sourceGeneration))msiNativeForegroundQueue();
        return;
    }
    if(!g_msiNativeForegroundSourceRetryNeeded || lease.sourceBoundRecheck!=MsiNativeForegroundLease::SameRootRecheck::None)return;
    const auto consumed=g_msiNativeForegroundSourceRetryGeneration.load(std::memory_order_acquire);
    if(sourceGeneration<=consumed)return;
    g_msiNativeForegroundSourceRetryGeneration=sourceGeneration;
    appendNativeLifecycleLog("msi-native-foreground-source-retry",{{"sourceCacheGeneration",sourceGeneration},
        {"sourceRoot",source.baseContainerDeviceInstanceId},{"origin","resolved-source-return-not-user-input"},
        {"driverWrite",false},{"boundedPerSourceGeneration",true}});
    msiNativeForegroundUiEvent(true,true); // source retry must not reset its own generation budget
}
static void msiNativeForegroundObserveSource(const HidHidePhysicalIdentity& source,uint64_t sourceGeneration,bool sourceChanged) {
    msiNativeForegroundObserveSourceOnEdge(source,sourceGeneration,0,sourceChanged);
}
static void msiNativeForegroundSourceArrival(HANDLE rawDevice) {
    const auto arrivalEdge=g_msiNativeForegroundWatchGameSources.load(std::memory_order_acquire);
    if((!g_msiNativeForegroundSourceRetryNeeded.load(std::memory_order_acquire) && !arrivalEdge) ||
        !nativeForegroundFamilyAllowed() || inputHostConfiguredPersona()!="disabled" ||
        g_realStickTest.virtualTargetEnabled || g_msiNativeForegroundPowerHold || !g_inputReady ||
        g_powerLifecycle.load(std::memory_order_acquire)!=PowerLifecycle::Ready || inputHostExitFenceRaised() ||
        !msiNativeForegroundUiEligible())return;
    HidHidePhysicalIdentity source;uint64_t generation=0;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.arrivalSource){
        if(g_msiNativeForegroundTestIo.arrivalSource(rawDevice,source,generation))
            msiNativeForegroundObserveSourceOnEdge(source,generation,arrivalEdge);
        return;
    }
#endif
    RID_DEVICE_INFO information{};information.cbSize=sizeof(information);UINT bytes=sizeof(information);
    if(GetRawInputDeviceInfoW(rawDevice,RIDI_DEVICEINFO,&information,&bytes)==static_cast<UINT>(-1) ||
        information.dwType!=RIM_TYPEHID || !nativeIsolationGameInput(true,false,
            information.hid.dwVendorId,information.hid.dwProductId,information.hid.usUsagePage,information.hid.usUsage))return;
    if(hidHideResolveRawInputIdentity(rawDevice,source,&generation))msiNativeForegroundObserveSourceOnEdge(source,generation,arrivalEdge);
}
static void CALLBACK msiNativeForegroundObserved(HWINEVENTHOOK,DWORD event,HWND,LONG,LONG,DWORD,DWORD) {
    if(event==EVENT_SYSTEM_FOREGROUND && g_msiNativeForegroundObserverActive.load(std::memory_order_acquire)) {
        focusLightForegroundChanged();
        focusLightRecheckOnUi(true);
    }
}
static void msiNativeForegroundStartObserver() {
    if(!nativeForegroundFamilyAllowed() || g_msiNativeForegroundObserverActive.load(std::memory_order_acquire))return;
    bool active=false;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.observerStart)active=g_msiNativeForegroundTestIo.observerStart();else
#endif
    {
        g_msiNativeForegroundObserver=SetWinEventHook(EVENT_SYSTEM_FOREGROUND,EVENT_SYSTEM_FOREGROUND,nullptr,
            msiNativeForegroundObserved,0,0,WINEVENT_OUTOFCONTEXT);
        active=g_msiNativeForegroundObserver!=nullptr;
    }
    g_msiNativeForegroundObserverActive=active;
    appendNativeLifecycleLog("msi-native-foreground-observer",{{"active",active},{"error",active?0:GetLastError()},
        {"eventDriven",true},{"sharedForegroundPolicyChanged",false}});
    if(active)msiNativeForegroundUiEvent(true);
}
static void msiNativeForegroundStopObserver() {
    const bool wasActive=g_msiNativeForegroundObserverActive.exchange(false);
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.observerStop){if(wasActive)g_msiNativeForegroundTestIo.observerStop();return;}
#endif
    if(g_msiNativeForegroundObserver){UnhookWinEvent(g_msiNativeForegroundObserver);g_msiNativeForegroundObserver=nullptr;}
}
static void msiNativeForegroundHoldPowerLocked(uint64_t generation,bool transitioned) {
    g_msiNativeForegroundPowerHold=true;
    g_msiNativeForegroundSuspendedGeneration=generation;
    g_msiNativeForegroundResumePending=false;
    g_msiNativeForegroundPowerHoldCommitTick=g_lastPowerResumeCommitTick.load(std::memory_order_acquire);
    g_msiNativeForegroundPowerTransitionObserved=transitioned;
}
static void msiNativeForegroundPowerEvent(WPARAM event) {
    // Raw resume notifications have no foreground authority. The shared Ready
    // consumer owns reopening and binds the queued work to its power receipt.
    if(event!=PBT_APMSUSPEND || !nativeForegroundFamilyAllowed())return;
    std::unique_lock powerLock(g_msiNativeForegroundPowerMx);
    // An admitted suspend must fence foreground operations before the public
    // phase moves. Its restoration still belongs to the original lease owner.
    msiNativeForegroundHoldPowerLocked(g_powerGeneration.load(std::memory_order_acquire),
        g_powerLifecycle.load(std::memory_order_acquire)!=PowerLifecycle::Ready);
    powerLock.unlock();
    msiNativeForegroundUiEvent(true);
}
static bool msiNativeForegroundSharedPowerBoundary(const ymcc::sleeppower::SharedPowerV1& power) {
    using namespace ymcc::sleeppower;
    if(!powerObservationKnown(power)||power.phase==static_cast<uint32_t>(PowerLifecycle::Ready)||
        !nativeForegroundFamilyAllowed())return true;
    std::unique_lock powerLock(g_msiNativeForegroundPowerMx);
    if(g_exitRequested.load(std::memory_order_acquire))return true;
    if(!powerObservationCurrent(&readSharedSystemPower,power))return false;
    // The admitted pre-suspend path may already have fenced this owner.
    if(g_msiNativeForegroundPowerHold.load(std::memory_order_acquire))return true;
    msiNativeForegroundHoldPowerLocked(power.generation,true);
    powerLock.unlock();
    msiNativeForegroundUiEvent(true);
    return true;
}
// Positive CURRENT common-owner completion; a missed or reordered raw resume
// cannot retain a private gate after this authoritative Ready. Only power
// scalars are cleared here: helper/target/configuration return debts remain.
static void msiNativeForegroundContinueDeferredReady(const ymcc::sleeppower::SharedPowerV1& power) {
    if(!g_msiNativeForegroundWorkPowerDeferred.load(std::memory_order_acquire)||
       !g_inputReady.load(std::memory_order_acquire))return;
    std::unique_lock powerLock(g_msiNativeForegroundPowerMx);
    const MsiNativeForegroundReadyWork work{power,g_msiNativeForegroundEdge.load(std::memory_order_acquire)};
    // The raw suspend hook can close the private gate before public Ready changes.
    if(!msiNativeForegroundReadyWorkCurrent(work) ||
       !g_msiNativeForegroundWorkPowerDeferred.exchange(false,std::memory_order_acq_rel))return;
    powerLock.unlock();
    msiNativeForegroundQueue(&work);
}
static bool msiNativeForegroundSharedPowerReady(const ymcc::sleeppower::SharedPowerV1& power) {
    if(!nativeForegroundFamilyAllowed())return true;
    std::unique_lock powerLock(g_msiNativeForegroundPowerMx);
    if(g_exitRequested.load(std::memory_order_acquire))return true;
    if(!sharedPowerLifecycleCurrent(power))return false;
    const bool changed=g_msiNativeForegroundPowerHold.load(std::memory_order_acquire) ||
        g_msiNativeForegroundResumePending.load(std::memory_order_acquire) ||
        g_msiNativeForegroundLastResumeGeneration.load(std::memory_order_acquire)!=power.generation ||
        g_msiNativeForegroundLastReadySuspendSerial!=power.suspendSerial;
    g_msiNativeForegroundLastReadySuspendSerial=power.suspendSerial;
    g_msiNativeForegroundPowerHold=false;g_msiNativeForegroundResumePending=false;
    g_msiNativeForegroundPowerTransitionObserved=false;
    g_msiNativeForegroundLastResumeGeneration=power.generation;
    powerLock.unlock();
    if(changed)msiNativeForegroundUiEvent(true,false,&power);
    else msiNativeForegroundContinueDeferredReady(power);
    return true;
}

// Existing maintenance may catch up to a new shared commit before the window
// projection. Cancellation-only Ready is delivered by the common projection.
static bool msiNativeForegroundTryReleasePowerHold() {
    if(!g_msiNativeForegroundPowerHold.load(std::memory_order_acquire) &&
       !g_msiNativeForegroundResumePending.load(std::memory_order_acquire))return false;
    std::unique_lock powerLock(g_msiNativeForegroundPowerMx,std::try_to_lock);
    if(!powerLock.owns_lock())return false;
    if(g_powerLifecycle.load(std::memory_order_acquire)!=PowerLifecycle::Ready){
        g_msiNativeForegroundPowerTransitionObserved.store(true,std::memory_order_release);
        return false;
    }
    if(!g_inputReady.load(std::memory_order_acquire))return false;
    const auto generation=g_powerGeneration.load(std::memory_order_acquire);
    const auto committed=g_lastPowerResumeCommitTick.load(std::memory_order_acquire);
    // Missing raw resume callbacks cannot retain this private latch after the
    // existing shared owner actually commits a NEW Ready for this generation.
    // An unchanged pre-suspend Ready/commit is deliberately not enough.
    const bool sharedCommit=committed &&
        committed!=g_msiNativeForegroundPowerHoldCommitTick.load(std::memory_order_acquire) &&
        g_resumeReadyGeneration.load(std::memory_order_acquire)==generation;
    if(!sharedCommit)return false;
    // Local Ready and input readiness can lead the public write gate or lag
    // a newer suspend receipt. Keep this hold until the common owner admits it.
    ymcc::sleeppower::SharedPowerV1 power;
    if(!captureSharedPowerLifecycle(power) || power.generation!=generation)return false;
    g_msiNativeForegroundLastReadySuspendSerial=power.suspendSerial;
    g_msiNativeForegroundResumePending=false;g_msiNativeForegroundPowerHold=false;
    g_msiNativeForegroundPowerTransitionObserved=false;
    g_msiNativeForegroundLastResumeGeneration=power.generation;
    powerLock.unlock();
    msiNativeForegroundUiEvent(true,false,&power);
    return true;
}
// Cached historical ownership is read under the same Host mutex. Defined by
// the existing target-return owner later in this translation unit.
static bool inputHostTargetReturnHistorySettledLocked();
static void inputHostTargetReturnHistoryDiagnosticLocked(bool& targetPending,bool& visibilityPending) noexcept;
static bool msiNativeForegroundVirtualWorkHasPriority() {
    return g_inputHostVirtualIntentWriters.load(std::memory_order_acquire)!=0 ||
        g_virtualStartProtection.view(inputHostStartProtectionNow()).locked;
}
static bool msiNativeForegroundStartupVirtualWorkHasPriorityLocked() {
    if(g_inputHostVirtualIntentWriters.load(std::memory_order_acquire))return true;
    const auto view=g_virtualStartProtection.view(inputHostStartProtectionNow());
    const auto returned=g_msiNativeForegroundLease.startupReturnedOffTicket;
    // The exact OFF ticket has already settled its ledger. Its UI verification
    // lock alone is not an active writer and must not outlast the repair window.
    return view.locked && (!returned || view.requestId!=returned || view.persona!="disabled");
}
static bool externalPriorityOwnsNativeInput() noexcept {
    // Outstanding takeover/return duty still owns visibility after the setting is turned off.
    return g_externalPriorityVirtualSuspended.load(std::memory_order_acquire) ||
        (g_externalPriorityPolicyEnabled.load(std::memory_order_acquire) &&
         g_externalPrioritySourceMask.load(std::memory_order_acquire)!=0);
}

static bool externalPriorityDesktopMouseLoanCurrent(const NativeDesktopMouseRequest& request) noexcept {
    return request.externalLoan && g_externalPriorityPolicyEnabled.load(std::memory_order_acquire) &&
        g_externalPriorityDesktopMouseLoan.load(std::memory_order_acquire)==request.externalLoan &&
        request.externalLoan->power==request.power && request.externalLoan->suspend==request.suspend;
}

static bool msiNativeForegroundExternalPriorityReturnPending() {
    std::unique_lock lock(g_msiNativeForegroundMx,std::try_to_lock);
    return !lock.owns_lock() || g_msiNativeForegroundLease.active ||
        g_msiNativeForegroundLease.nativeVisibilitySession ||
        g_msiNativeForegroundCyclePending.load(std::memory_order_acquire);
}
// External priority holds its own mutex here. A busy native owner may still
// need the shared reader exemption, so leave both visibility duties in place.
static bool msiNativeForegroundDesktopMouseReturnPending() {
    std::unique_lock lock(g_msiNativeForegroundMx,std::try_to_lock);
    if(!lock.owns_lock())return true;
    const auto& lease=g_msiNativeForegroundLease;
    return lease.desktopMouse && (lease.active || lease.nativeVisibilitySession ||
        g_msiNativeForegroundCyclePending.load(std::memory_order_acquire));
}
// The native worker deliberately interrupts XInput while refreshing the loaned route.
// Bound startup by its proof deadline and return by the first inverse series.
static bool msiNativeForegroundDesktopMouseRefreshing(
        const std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan>& loan) {
    std::unique_lock lock(g_msiNativeForegroundMx,std::try_to_lock);
    if(!lock.owns_lock())return false;
    const auto& lease=g_msiNativeForegroundLease;
    const auto& request=lease.desktopMouse;
    if(!loan || !lease.active || !request || request->externalLoan!=loan ||
        !externalPriorityDesktopMouseLoanCurrent(*request) || !nativeDesktopMouseRequestSamePower(*request))return false;
    const auto input=request->input.load(std::memory_order_acquire);
    if(lease.cycleForRestore){
        return lease.restorePending && lease.configurationReturned && lease.refreshSeriesActive &&
            input==-1 && GetTickCount64()<lease.desktopLoanReturnRefreshDeadline;
    }
    return !lease.restorePending && !lease.configurationReturned && input==0 &&
        (lease.refreshSeriesActive || lease.desktopRefreshProofDeadline) &&
        g_nativeDesktopMouseRequest.load(std::memory_order_acquire)==request && nativeDesktopMouseRequestCurrent(*request);
}
// The audit can accept only paths written by the exact mouse lease. A busy
// lease lock leaves the existing audit due time in charge of the next check.
static std::optional<bool> msiNativeForegroundDesktopMouseAuditVisibility(
        const std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan>& loan,
        const std::vector<std::string>& externalPaths, const HidHideVisibilitySnapshot& snapshot) {
    std::unique_lock lock(g_msiNativeForegroundMx,std::try_to_lock);
    if(!lock.owns_lock())return std::nullopt;
    const auto& lease=g_msiNativeForegroundLease;
    const bool ownHide=lease.active && !lease.configurationReturned && lease.desktopMouse &&
        lease.desktopMouse->externalLoan==loan;
    if(ownHide && g_nativeDesktopMouseRefreshed.load(std::memory_order_acquire)==lease.desktopMouse &&
        std::any_of(lease.desktopHiddenTargets.begin(),lease.desktopHiddenTargets.end(),[&](const auto& path){
            return !hidHideContainsPath(snapshot.hidden,path);
        }))return false;
    return std::none_of(externalPaths.begin(),externalPaths.end(),[&](const auto& path){
        return hidHideContainsPath(snapshot.hidden,path) && (!ownHide || !hidHideContainsPath(lease.owned,path));
    });
}
// caller holds Host mutex: native-only cannot race a target build/teardown.
static ymcc::msi::NativeForegroundFacts msiNativeForegroundFacts(
        std::shared_ptr<const NativeDesktopMouseRequest>* desktop,ymcc::msi::admissionLog::OwnerFacts* admission) {
    ymcc::msi::NativeForegroundFacts f;
    f.knownBoard=nativeForegroundFamilyAllowed();
    f.nativeChoice=inputHostConfiguredPersona()=="disabled";
    f.virtualEnabled=g_realStickTest.virtualTargetEnabled;
    const bool hostPresent=g_inputHostProcess!=nullptr;
    const bool journalActive=g_hidHideVisibilityJournal.active;
    const bool quarantined=g_inputHostReleaseQuarantined;
    f.hostAbsent=!hostPresent && !journalActive && !quarantined &&
        inputHostTargetReturnHistorySettledLocked(); // the historical return owner goes first
    if(admission){
        admission->hostPresent=hostPresent;admission->journalActive=journalActive;admission->quarantined=quarantined;
        inputHostTargetReturnHistoryDiagnosticLocked(admission->coldTargetReturnPending,admission->nativeVisibilityReturnPending);
    }
    f.powerReady=!g_msiNativeForegroundPowerHold.load(std::memory_order_acquire) &&
        g_inputReady.load(std::memory_order_acquire) && hardwareWriteAllowed();
    const bool observerActive=g_msiNativeForegroundObserverActive.load(std::memory_order_acquire);
    if(admission)admission->observerActive=observerActive;
    f.uiOwned=observerActive && msiNativeForegroundUiEligible();f.exitFence=inputHostExitFenceRaised();
    const auto& lease=g_msiNativeForegroundLease;
    const auto mouse=g_nativeDesktopMouseRequest.load(std::memory_order_acquire);
    bool desktopUiOwned=false;
    if((lease.active && lease.desktopMouse) || (!lease.active && !f.uiOwned && mouse)) {
        const auto input=mouse?mouse->input.load(std::memory_order_acquire):-1;
        // Source loss revokes output immediately, but an ordinary return must
        // wait for the provider to release it. Suspend/exit still force return.
        const auto profile=nativeForegroundProfile();
        const bool compatible=profile==ymcc::nativeForeground::Profile::Gpd ||
            ((profile==ymcc::nativeForeground::Profile::Msi || profile==ymcc::nativeForeground::Profile::Rog) &&
             mouse && mouse->reader.empty() && !mouse->externalLoan);
        f.uiOwned=!f.uiOwned && mouse && nativeDesktopMouseSupported() && compatible &&
            (!lease.active || lease.desktopMouse==mouse) && nativeDesktopMouseRequestCurrent(*mouse) &&
            ((lease.active && (input>0 || ymcc::mousePolicy::exclusiveProviderStopping(input))) ||
             (input==0 && nativeDesktopMouseRequestMatches(*mouse)));
        desktopUiOwned=f.uiOwned;
        if(desktopUiOwned&&desktop)*desktop=mouse;
    }
    const bool loanCurrent=desktopUiOwned && externalPriorityDesktopMouseLoanCurrent(*mouse);
    const bool externalOwnsNativeInput=f.nativeChoice && externalPriorityOwnsNativeInput() && !loanCurrent;
    const bool retiredLoan=desktopUiOwned && mouse->externalLoan && !loanCurrent;
    f.borrowBusy=msiForegroundIsolationBorrowBusy() || msiNativeForegroundVirtualWorkHasPriority() ||
        externalOwnsNativeInput || retiredLoan;
    f.power=f.currentPower=g_powerGeneration.load(std::memory_order_acquire);
    f.edge=f.currentEdge=g_msiNativeForegroundEdge.load(std::memory_order_acquire);
    return f;
}

// Lifecycle-owner, MSI private native-off/managed foreground ONLY. A separate XUSB devnode can expose XInput
// even when its HID game collection is hidden. Do not change the public HID
// inventory/targets, use interface-class proof and actual PnP parents instead.
static MsiNativeForegroundXusbInventory msiNativeForegroundXusbInventory(
        const HidHidePhysicalIdentity& source) {
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.xusbInventory)return g_msiNativeForegroundTestIo.xusbInventory(source);
    return {false,"test-xusb-inventory-not-injected",{}}; // NEVER real I/O in regression
#endif
    MsiNativeForegroundXusbInventory result;
    if(!nativeForegroundRootCandidate(source.baseContainerDeviceInstanceId) && !nativeAllyClassicRoot(source.baseContainerDeviceInstanceId)){
        result.reason="xusb-source-root-unverified";return result;
    }
    static const GUID xusbGuid={0xEC87F1E3,0xC13B,0x4100,{0xB5,0xF7,0x8B,0x84,0xD5,0x42,0x60,0xCB}};
    HDEVINFO set=SetupDiGetClassDevsW(&xusbGuid,nullptr,nullptr,DIGCF_PRESENT|DIGCF_DEVICEINTERFACE);
    if(set==INVALID_HANDLE_VALUE){result.reason="xusb-class-enumeration-failed";return result;}
    for(DWORD index=0;index<128;++index){
        SP_DEVICE_INTERFACE_DATA iface{};iface.cbSize=sizeof(iface);
        if(!SetupDiEnumDeviceInterfaces(set,nullptr,&xusbGuid,index,&iface)){
            result.complete=GetLastError()==ERROR_NO_MORE_ITEMS;
            result.reason=result.complete?"complete-active-XUSB-inventory":"xusb-interface-enumeration-incomplete";break;
        }
        if(!(iface.Flags&SPINT_ACTIVE))continue;
        DWORD bytes=0;SetupDiGetDeviceInterfaceDetailW(set,&iface,nullptr,0,&bytes,nullptr);
        if(bytes<sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W) || bytes>65536){result.reason="xusb-detail-size-invalid";break;}
        std::vector<BYTE> buffer(bytes);
        auto* detail=reinterpret_cast<SP_DEVICE_INTERFACE_DETAIL_DATA_W*>(buffer.data());detail->cbSize=sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W);
        SP_DEVINFO_DATA info{};info.cbSize=sizeof(info);
        if(!SetupDiGetDeviceInterfaceDetailW(set,&iface,detail,bytes,nullptr,&info)){result.reason="xusb-detail-unverified";break;}
        const auto instance=hidHideDeviceInstanceId(set,info);
        if(instance.empty()){result.reason="xusb-instance-unverified";break;}
        if(hidHideIsVirtualIdentity(instance,W2U(detail->DevicePath)))continue;
        ymcc::msi::NativeForegroundXusbInterface record;
        record.activeInterface=true;record.instanceId=instance;
        DEVINST node=info.DevInst;bool ancestryReadable=true;
        for(unsigned depth=0;depth<16;++depth){
            WCHAR id[MAX_DEVICE_ID_LEN]{};
            if(CM_Get_Device_IDW(node,id,MAX_DEVICE_ID_LEN,0)!=CR_SUCCESS){ancestryReadable=false;break;}
            const auto ancestor=W2U(id);
            if(hidHideIsVirtualIdentity(ancestor,{})){record.virtualDevice=true;break;}
            if(ascii_lower(ancestor)==ascii_lower(source.baseContainerDeviceInstanceId)){
                record.ancestorMatched=true;record.ancestorRoot=ancestor;break;
            }
            DEVINST parent=0;
            const auto rc=CM_Get_Parent(&parent,node,0);
            if(rc==CR_NO_SUCH_DEVNODE)break; // reached top; this endpoint belongs elsewhere
            if(rc!=CR_SUCCESS || parent==node){ancestryReadable=false;break;}
            node=parent;
            if(depth==15)ancestryReadable=false;
        }
        if(!ancestryReadable){result.reason="xusb-parent-chain-unverified";break;}
        if(record.virtualDevice || !record.ancestorMatched)continue; // never hide another port/bus
        if(!nativeForegroundCurrentXusbTargetAdmitted(source.baseContainerDeviceInstanceId,record)){
            result.reason="xusb-same-root-instance-not-admitted";break;
        }
        const bool duplicate=std::any_of(result.interfaces.begin(),result.interfaces.end(),[&](const auto& previous){
            return ascii_lower(previous.instanceId)==ascii_lower(record.instanceId);
        });
        if(!duplicate){
            if(g_machineIdentity.family==YmccFamily::MsiClaw || ymccIsRogFamily())record.interfacePath=detail->DevicePath;
            result.interfaces.push_back(std::move(record));
        }
        if(result.interfaces.size()>16){result.reason="xusb-source-target-limit";break;}
    }
    SetupDiDestroyDeviceInfoList(set);
    if(result.reason.empty())result.reason="xusb-enumeration-budget-exhausted";
    return result;
}

static bool msiNativeForegroundXusbInventoryMaySettle(const MsiNativeForegroundXusbInventory& inventory) {
    return inventory.complete?inventory.interfaces.empty():
        inventory.reason=="xusb-interface-enumeration-incomplete" || inventory.reason=="xusb-detail-unverified" ||
        inventory.reason=="xusb-instance-unverified" || inventory.reason=="xusb-parent-chain-unverified";
}

static int externalPriorityUsbPortKindWithEvidence(const std::string&,json*,DWORD);
// LocationPaths is a list for ONE devnode. ACPI aliases cannot grant a
// port or defeat the single PCI path required by the InputHost helper.
static constexpr wchar_t kAllyClassicPort[]=L"PCIROOT(0)#PCI(0801)#PCI(0003)#USBROOT(0)#USB(2)";
static bool nativeAllyClassicInternal(const std::string& root,const std::vector<std::wstring>& locations,
        const char** blocker=nullptr){
    bool found=false;
    for(const auto& path:locations){
        if(_wcsicmp(path.c_str(),kAllyClassicPort)==0)found=true;
        else if(_wcsnicmp(path.c_str(),L"ACPI(",5)!=0){
            if(blocker)*blocker="rc71l-conflicting-port";
            return false;
        }
    }
    if(!found){
        if(blocker)*blocker="rc71l-port-not-ready";
        return false;
    }
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    const auto kind=g_msiNativeForegroundTestIo.classicConnector?g_msiNativeForegroundTestIo.classicConnector(root):-1;
#else
    const auto kind=externalPriorityUsbPortKindWithEvidence(root,nullptr,0);
#endif
    if(kind!=0 && blocker)*blocker=kind==1?"rc71l-external-port":"rc71l-connector-unavailable";
    return kind==0;
}
static bool nativeForegroundRogCurrentXusbTargets(const std::string& root,std::vector<std::string>& targets,bool* retryable=nullptr) {
    if(retryable)*retryable=false;
    if(!nativeRogCycleRoot(nativeForegroundProfile(),root))return false;
    HidHidePhysicalIdentity anchor;anchor.baseContainerDeviceInstanceId=root;
    const auto inventory=msiNativeForegroundXusbInventory(anchor);
    if(retryable)*retryable=msiNativeForegroundXusbInventoryMaySettle(inventory);
    if(!inventory.complete)return false;
    for(const auto& item:inventory.interfaces)if(nativeForegroundCurrentXusbTargetAdmitted(root,item))
        hidHideAppendTarget(targets,item.instanceId);
    return !targets.empty() && targets.size()<=16;
}

static bool nativeForegroundVirtualTargetsAllowed() {
    const auto profile=nativeForegroundProfile();
    return (profile==ymcc::nativeForeground::Profile::Rog || profile==ymcc::nativeForeground::Profile::Gpd) &&
        g_realStickTest.enabled && g_realStickTest.virtualTargetEnabled && g_inputReady &&
        g_powerLifecycle.load(std::memory_order_acquire)==PowerLifecycle::Ready && !inputHostExitFenceRaised();
}
static void nativeForegroundAppendVirtualTargets(const HidHidePhysicalIdentity& physical,
        const HidHideVisibilitySnapshot& before,size_t sourceCount,const char* site,std::vector<std::string>& targets,
        bool* completePlan) {
    const auto profile=nativeForegroundProfile();
    if(!nativeForegroundVirtualTargetsAllowed())return;
    auto receipt=[&](const char* reason,bool complete){
        appendNativeLifecycleLog("hidhide.family-game-visibility-plan",{{"family",ymcc::nativeForeground::name(profile)},
            {"reason",reason},{"site",site?site:"unknown"},{"sourceRoot",physical.baseContainerDeviceInstanceId},
            {"physicalVisibilityTargets",targets},{"complete",complete},{"driverWrite",false},
            {"externalInputBlocked","unverified"},{"owner","existing-virtual-visibility-journal"}});
    };
    if(sourceCount!=1 || !before.valid || hidHideInverseApplicationListState(before.inverseRaw)!="off" ||
        !physical.resolved || !nativeForegroundGameInputAdmitted(true,
            hidHideIsVirtualIdentity(physical.deviceInstanceId,physical.baseContainerDeviceInstanceId),
            physical.vendorId,physical.productId,physical.usagePage,physical.usage) || !nativeForegroundRootCandidate(physical.baseContainerDeviceInstanceId)){
        receipt("source-or-visibility-unverified",false);return;
    }
    const auto locations=msiForegroundIsolationLocations(physical.baseContainerDeviceInstanceId);
    if(locations.empty()){receipt("physical-location-unverified",false);return;}
    bool complete=false;std::vector<HidHideInterfaceRecord> inventory;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.inventory){
        inventory=g_msiNativeForegroundTestIo.inventory(physical);
        complete=!g_msiNativeForegroundTestIo.inventoryComplete || g_msiNativeForegroundTestIo.inventoryComplete();
    }else
#endif
    inventory=hidHideBuildSourceInterfaceInventory(physical.baseContainerDeviceInstanceId,physical.deviceInstanceId,&complete);
    bool sourcePresent=false;auto proposed=targets;
    for(const auto& item:inventory)if(nativeForegroundGameInputAdmitted(ascii_lower(item.baseContainerDeviceInstanceId)==ascii_lower(physical.baseContainerDeviceInstanceId),
        hidHideIsVirtualIdentity(item.instanceId,item.baseContainerDeviceInstanceId),item.vendorId,item.productId,item.usagePage,item.usage)){
        sourcePresent=sourcePresent || ascii_lower(item.instanceId)==ascii_lower(physical.deviceInstanceId);
        hidHideAppendTarget(proposed,item.instanceId);
    }
    if(!complete || !sourcePresent){receipt("current-game-inventory-unverified",false);return;}
    const auto xusb=msiNativeForegroundXusbInventory(physical);unsigned xusbCount=0;
    for(const auto& item:xusb.interfaces)if(nativeForegroundCurrentXusbTargetAdmitted(physical.baseContainerDeviceInstanceId,item)){
        hidHideAppendTarget(proposed,item.instanceId);++xusbCount;
    }
    if(!xusb.complete || !xusbCount || proposed.size()>16 ||
        !ymcc::msi::samePhysicalLocation(locations,msiForegroundIsolationLocations(physical.baseContainerDeviceInstanceId))){
        receipt("current-xusb-inventory-unverified",false);return;
    }
    targets=std::move(proposed);
    // A two-entry set alone does not prove that XUSB is the HID leaf:
    // it could instead be the USB root. Only narrow the former case.
    if(completePlan)*completePlan=xusbCount==1 && xusb.interfaces.size()==1 &&
        ascii_lower(xusb.interfaces.front().instanceId)==ascii_lower(physical.deviceInstanceId);
    receipt("same-root-hid-and-xusb-plan",true);
}
static bool msiNativeForegroundLeaseScopeCurrent(ymcc::msi::NativeForegroundFacts facts) {
    const auto& lease=g_msiNativeForegroundLease;
    if(lease.desktopMouse && g_nativeDesktopMouseRequest.load(std::memory_order_acquire)!=lease.desktopMouse)return false;
    // Desktop acquisition is bound to its request, not incidental native UI
    // source-retry edges. Actual UI ownership is still a preemption in facts.
    facts.edge=lease.desktopMouse?facts.currentEdge:lease.edge;facts.power=lease.power;
    return nativeForegroundProfile()==lease.profile && ymcc::msi::nativeForegroundScopeCurrent(facts) &&
        lease.suspendSerial==g_sharedPowerSuspendSerial.load(std::memory_order_acquire);
}
static bool msiNativeForegroundLeaseCurrent() {
    const auto facts=msiNativeForegroundFacts();
    return facts.powerReady && msiNativeForegroundLeaseScopeCurrent(facts);
}
static bool nativeDesktopMouseLateRefreshCurrent(const MsiNativeForegroundLease& lease) noexcept {
    const auto& request=lease.desktopMouse;
    return request && !request->topologyDirty.load(std::memory_order_acquire) &&
        request->topologyNotice.load(std::memory_order_acquire)==lease.desktopLateRefreshNotice;
}
static bool msiNativeForegroundWin5SettledLeaseMayWaitForSuspendAdmission() {
    const auto& lease=g_msiNativeForegroundLease;
    if(lease.profile!=ymcc::nativeForeground::Profile::Gpd ||
        g_machineIdentity.deviceClass!="HandheldCompanion.Devices.GPDWin5" ||
        !lease.cycleAccepted || lease.restorePending || lease.configurationReturned ||
        lease.cycleForRestore || lease.refreshSeriesActive || lease.refreshFailed ||
        g_msiNativeForegroundCyclePending.load(std::memory_order_acquire))return false;
    return msiNativeForegroundLeaseScopeCurrent(msiNativeForegroundFacts()) &&
        !g_aiFanMockSession.isolated && g_inputReady.load(std::memory_order_acquire) &&
        g_hardwareWriteGate.load(std::memory_order_acquire) &&
        g_powerLifecycle.load(std::memory_order_acquire)==PowerLifecycle::Ready &&
        !g_msiNativeForegroundPowerHold.load(std::memory_order_acquire);
}
// Reuse installed InputHost only as a target-FREE, parent-bound one-shot. No
// pipe/global Host tuple is touched, and timeouts retain the SAME live handle.
static void msiNativeForegroundSettleHelperDiagnosticLocked(DWORD exitCode) noexcept {
    auto& s=g_msiNativeForegroundLease;
    if(!s.helperDiagnosticCapture)return;
    auto capture=std::move(s.helperDiagnosticCapture);
    try {
        s.helperDiagnostic=capture->terminal(exitCode);
        // Emit before a following return operation can replace this helper's
        // fields. The existing native lifecycle file is part of normal export.
        if(exitCode!=0)appendNativeLifecycleLog("input-host.native-helper-diagnostic", {
            {"family",ymcc::nativeForeground::name(s.profile)},{"helperExitCode",exitCode},
            {"helperGameTarget",s.helperGameTarget},{"helperXusbTarget",s.helperXusbTarget},
            {"cycleForRestore",s.cycleForRestore},{"sourceRoot",s.root},{"edge",s.edge},{"powerGeneration",s.power},
            {"helperIdentityScope","on-disk-before-launch-not-loaded-image-proof"},
            {"helperExeSha256",s.helperExeSha256},{"helperDllSha256",s.helperDllSha256},
            {"helperDiagnostic",s.helperDiagnostic},{"deviceResultChanged",false}
        });
    }catch(...){} // Evidence failure never changes the operation's exit result.
}
static int msiNativeForegroundPollCycleLocked(bool maintenancePoll=false);
static bool msiPostHideContextCurrentLocked();
static bool msiPostHideExecutionCurrentLocked();
static bool msiColdReturnContextCurrentLocked();
static bool msiColdReturnCleanupLocked(const char* reason);
static bool msiColdReturnMaintainOwner(const char* reason,bool exiting=false);
static bool msiNativeForegroundStartupReturnCurrentLocked();
// A failed refresh is never a successful cycle. For the specific Win5 UI
// handoff, a durably retired helper can prove that its veto did not leave this
// HID node disabled. Reject missing or contradictory observations.
static bool msiNativeForegroundSummonTerminalVeto(const MsiNativeForegroundLease& s) noexcept {
    if(!s.cycleIssued || s.cycleAccepted || s.cycleProcess || s.nativeRefreshWriter ||
       g_msiNativeForegroundCyclePending.load(std::memory_order_acquire) || s.retiredNativeWriterAttempt.empty() ||
       !s.helperExitQuerySucceeded || s.helperExitCode!=6 || s.helperXusbTarget || s.helperGameTarget.empty())return false;
    try{
        const auto& report=s.helperDiagnostic;
        if(report.at("state")!="record-accepted")return false;
        const auto& f=report.at("reportedFacts");
        const auto eq=[](const json& object,const char* name,unsigned value){
            const auto& field=object.at(name);
            return field.is_number_integer() && field==value;
        };
        if(f.at("Kind")!="ymcc.gameRefresh.failure" || !eq(f,"Schema",1) || !eq(f,"Result",6) ||
           f.at("Stage")!="disable" || f.at("Xusb")!=false || f.at("SameNode")!=true || !eq(f,"CurrentLocateResult",0) ||
           f.at("DisableCallEntered")!=true || !eq(f,"DisableResult",CR_REMOVE_VETOED) ||
           f.at("EnableCallEntered")!=false || !f.at("EnableResult").is_null() ||
           f.at("CompensationAttempted")!=false || f.at("CompensationChecked")!=false)return false;
        const auto& node=f.at("DisableFailureStatus");
        const auto& status=node.at("Status");
        if(node.at("State")!="observed" || node.at("SameNode")!=true || node.at("PostSameNode")!=true ||
           !eq(node,"LocateResult",0) || !eq(node,"PostLocateResult",0) || !eq(node,"StatusResult",0) ||
           !eq(node,"Problem",0) || !status.is_number_integer() || status<0 || status>0xffffffffu)return false;
        const auto flags=status.get<unsigned>();
        return (flags&DN_STARTED) && !(flags&DN_HAS_PROBLEM);
    }catch(...){return false;}
}

static int msiNativeForegroundCycleLocked(bool restoring,const HidHidePhysicalIdentity* gameSource=nullptr,bool xusbSource=false) {
    auto& s=g_msiNativeForegroundLease;
    if(s.nativeRootPortCycle && gameSource){
        msiNativeForegroundReceipt("refresh-deferred","root-cycle-owner-cannot-refresh-a-hid-leaf",nullptr,
            MsiNativeForegroundHelperReceipt::NoAttempt);return 2;
    }
    // The leaf owns unresolved helper lifetime as well as its callers. A second
    // request must not replace its target, direction, hashes or evidence before
    // the existing lifecycle poll consumes this same operation's terminal state.
    if(s.cycleProcess || s.nativeRefreshWriter || s.syntheticCycle || g_msiNativeForegroundCyclePending.load(std::memory_order_acquire)) {
        g_msiNativeForegroundCyclePending.store(true,std::memory_order_release);
        return 1;
    }
    // Classify the previous helper before reserving the next writer (which
    // would otherwise obscure proof that the previous one is terminal).
    const bool summonPreviousUncertain=!s.summonMouseRoute.empty() && s.cycleIssued &&
        !msiNativeForegroundSummonTerminalVeto(s);
    const bool ordinary=!s.coldReturnCycle && !s.postHideCycle;
    const auto boundary=ordinary?g_sleepPowerDispatch.observedSleepBoundarySequence():0;
    const auto powerCurrent=[&] {
        return (!s.startupReturnDeadline || (msiNativeForegroundStartupReturnCurrentLocked() &&
            !msiNativeForegroundStartupVirtualWorkHasPriorityLocked())) &&
            (!ordinary || (hardwareWriteAllowed() && s.power==currentPowerGeneration() &&
            g_inputReady.load(std::memory_order_acquire) && !g_msiNativeForegroundPowerHold.load(std::memory_order_acquire) &&
            g_sleepPowerDispatch.observedSleepBoundarySequence()==boundary &&
            g_sharedPowerSuspendSerial.load(std::memory_order_acquire)==s.suspendSerial));
    };
    if(!powerCurrent())return MsiNativeForegroundLease::kPowerDeferred;
    std::string gameTarget=gameSource?gameSource->deviceInstanceId:std::string();
    bool gameTargetXusb=xusbSource;
    std::string exePath,exeHash,dllPath,dllHash;
    if(gameSource && !ymcc::nativeForeground::gameNodeRefreshMutationAllowed(s.profile,s.root,gameSource->deviceInstanceId)){
        s.helperFailure="rog-hid-game-node-refresh-unvalidated";
        msiNativeForegroundReceipt("refresh-deferred",s.helperFailure.c_str(),nullptr,
            MsiNativeForegroundHelperReceipt::NoAttempt);return 2;
    }
    if(!gameSource && s.profile!=ymcc::nativeForeground::Profile::Msi &&
        !(s.nativeRootPortCycle && nativeRogCycleRoot(s.profile,s.root))){
        s.helperFailure="root-port-cycle-not-admitted";return 2;
    }
    if(s.locations.empty()){s.helperFailure="helper-location-missing";return 2;}
    if(s.nativeRootPortCycle && nativeAllyClassicRoot(s.root) &&
       !nativeAllyClassicInternal(s.root,msiForegroundIsolationLocations(s.root))){
        s.helperFailure="rc71l-internal-port-changed";return 2;
    }
    const bool lateDesktopLeaf=ordinary && !restoring && gameSource && s.desktopLateLeafSpent &&
        s.nextRefreshTarget+1==s.refreshTargets.size();
    if(s.nativeRootPortCycle && !restoring && !msiNativeForegroundLeaseCurrent()){
        s.helperFailure="native-root-cycle-context-ended";return 2;
    }
    if(s.nativeRootPortCycle && restoring){
        std::vector<std::string> current;
        if(!nativeForegroundRogCurrentXusbTargets(s.root,current) ||
            !ymcc::msi::samePhysicalLocation(s.locations,msiForegroundIsolationLocations(s.root))){
            s.helperFailure="root-return-current-xusb-target-unverified";return 2;
        }
        if(!powerCurrent())return MsiNativeForegroundLease::kPowerDeferred;
        s.xusbTargets=std::move(current);
    }
    const auto markIssued=[&] {
        if(summonPreviousUncertain)s.summonRefreshUncertain=true;
        s.retiredNativeWriterAttempt.clear();
        s.returnContinuationReceiptPending=false;
        s.helperDiagnostic=nullptr;
        s.helperExitCode=STILL_ACTIVE;s.helperError=0;s.helperFailure.clear();
        s.helperExitQueryAttempted=false;s.helperExitQuerySucceeded=false;s.helperExitQueryError=0;
        s.helperGameTarget=std::move(gameTarget);s.helperXusbTarget=gameTargetXusb;
        s.helperExePath=std::move(exePath);s.helperExeSha256=std::move(exeHash);
        s.helperDllPath=std::move(dllPath);s.helperDllSha256=std::move(dllHash);
        s.cycleForRestore=restoring;s.cycleIssued=true;s.cycleAccepted=false;
        s.refreshAttemptEdge=g_msiNativeForegroundEdge.load(std::memory_order_acquire);
    };
    if(!ordinary){
        s.cycleForRestore=restoring;s.cycleIssued=true;s.cycleAccepted=false;
        s.refreshAttemptEdge=g_msiNativeForegroundEdge.load(std::memory_order_acquire);
    }
    if(s.coldReturnCycle && !msiColdReturnContextCurrentLocked()){s.helperFailure="cold-return-context-ended-before-helper";return 2;}
    if(s.postHideCycle && !msiPostHideExecutionCurrentLocked()){s.helperFailure="post-hide-context-ended-before-helper";return 2;}
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(ordinary && g_msiNativeForegroundTestIo.beforeCycleDispatch)g_msiNativeForegroundTestIo.beforeCycleDispatch();
    if(!powerCurrent())return MsiNativeForegroundLease::kPowerDeferred;
    if(ordinary && !restoring && (!msiNativeForegroundLeaseCurrent() ||
        (lateDesktopLeaf && !nativeDesktopMouseLateRefreshCurrent(s))))return 2;
    if(gameSource && xusbSource && g_msiNativeForegroundTestIo.xusbRefresh){
        markIssued();
        const int result=g_msiNativeForegroundTestIo.xusbRefresh(*gameSource,s.locations.front());
        s.syntheticCycle=result==1;s.cycleAccepted=result==0;
        s.helperExitCode=result==1?STILL_ACTIVE:(result==0?0:6);
        if(result==2)s.helperFailure="test-terminal-xusb-refresh-failure";
        g_msiNativeForegroundCyclePending=result==1;return result;
    }
    if(gameSource && g_msiNativeForegroundTestIo.gameRefresh){
        markIssued();
        const int result=g_msiNativeForegroundTestIo.gameRefresh(*gameSource,s.locations.front());
        s.syntheticCycle=result==1;s.cycleAccepted=result==0;
        s.helperExitCode=result==1?STILL_ACTIVE:(result==0?0:6);
        if(result==2)s.helperFailure="test-terminal-game-refresh-failure";
        g_msiNativeForegroundCyclePending=result==1;return result;
    }
    if(g_msiNativeForegroundTestIo.cycle){
        markIssued();
        const int result=g_msiNativeForegroundTestIo.cycle(s.root,s.locations.front(),restoring);
        s.syntheticCycle=result==1;s.cycleAccepted=result==0;
        s.helperExitCode=result==1?STILL_ACTIVE:(result==0?0:6);
        if(result==2)s.helperFailure="test-terminal-helper-failure";
        g_msiNativeForegroundCyclePending=result==1;return result;
    }
#endif
    const auto exe=inputHostExecutablePath();
    if(GetFileAttributesW(exe.c_str())==INVALID_FILE_ATTRIBUTES){s.helperError=GetLastError();s.helperFailure="helper-executable-missing";return 2;}
    // Hash only when a real one-shot is launched, never on receipt/poll/report.
    // The apphost EXE alone is not the C# business identity. Record both, while
    // keeping missing/unreadable identity diagnostic-only, not a new authority.
    exePath=W2U(exe);exeHash=sha256File(exe);
    const auto dll=fspath::path(exe).replace_extension(L".dll").wstring();
    dllPath=W2U(dll);dllHash=sha256File(dll);
    if(s.nativeRootPortCycle && !restoring && !msiNativeForegroundLeaseCurrent()){
        s.helperFailure="native-root-cycle-context-ended-after-identity-capture";return 2;
    }
    const std::wstring root=U2W(s.root),location=s.locations.front();
    if(root.find(L'"')!=std::wstring::npos || location.find(L'"')!=std::wstring::npos){s.helperFailure="invalid-cycle-arguments";return 2;}
    auto command=L"\""+exe+L"\" --msi-native-cycle \""+root+L"\" --location \""+location+
        L"\" --parent-pid "+std::to_wstring(GetCurrentProcessId())+L" --once";
    if(s.nativeRootPortCycle){
        if(s.xusbTargets.empty()){s.helperFailure="root-cycle-current-xusb-target-missing";return 2;}
        const auto target=U2W(s.xusbTargets.front());
        if(target.find(L'"')!=std::wstring::npos){s.helperFailure="invalid-root-cycle-target";return 2;}
        gameTarget=s.xusbTargets.front();gameTargetXusb=true;
        command+=L" --rog-native-xusb-root-cycle \""+target+L"\"";
    }else if(gameSource){
        const auto target=U2W(gameSource->deviceInstanceId);
        if(target.find(L'"')!=std::wstring::npos){s.helperFailure="invalid-game-refresh-arguments";return 2;}
        command+=((s.postHideCycle || s.coldReturnCycle)?L" --game-xusb-cycle \"":xusbSource?L" --game-xusb \"":L" --game-hid \"")+target+L"\"";
    }
    if(s.postHideCycle || s.coldReturnCycle){
        const auto parent=ymcc::targetReturn::process::capture(GetCurrentProcess());
        if(!parent || parent->pid!=GetCurrentProcessId() || !(s.coldReturnCycle?s.coldReturnDeadline:s.postHideDeadline)){s.helperFailure="post-hide-parent-binding-unavailable";return 2;}
        SECURITY_ATTRIBUTES inheritedEvent{sizeof(SECURITY_ATTRIBUTES),nullptr,TRUE};
        s.postHideCancelEvent=CreateEventW(&inheritedEvent,TRUE,FALSE,nullptr);
        if(!s.postHideCancelEvent){s.helperError=GetLastError();s.helperFailure="post-hide-cancel-event-unavailable";return 2;}
        command+=L" --parent-birth "+U2W(parent->creationTime)+L" --deadline-tick "+std::to_wstring(s.coldReturnCycle?s.coldReturnDeadline:s.postHideDeadline)+
            L" --cancel-handle "+std::to_wstring(reinterpret_cast<uintptr_t>(s.postHideCancelEvent));
    }
    std::vector<wchar_t> buffer(command.begin(),command.end());buffer.push_back(0);
    STARTUPINFOW si{};si.cb=sizeof(si);si.dwFlags=STARTF_USESHOWWINDOW;si.wShowWindow=SW_HIDE;
    PROCESS_INFORMATION pi{};
    const auto dir=fspath::path(exe).parent_path().wstring();
    // Optional evidence; an unavailable sink preserves the original launch.
    std::unique_ptr<ymcc::input::OneShotHelperDiagnostic> capture;
    try {if(gameSource || s.nativeRootPortCycle){capture=std::make_unique<ymcc::input::OneShotHelperDiagnostic>();if(!capture->prepare())capture.reset();}}catch(...){capture.reset();}
    if(s.profile==ymcc::nativeForeground::Profile::Gpd){
        // A GPD refresh may still be returning a disabled node after native
        // death. No kill-on-close, no post-create association, no bare fallback.
        try {
            std::vector<std::string> positions;for(const auto& position:s.locations)positions.push_back(W2U(position));
            if(s.postHideCycle && !g_postHideSharedWriterSession){s.helperFailure="post-hide-start-fence-missing";return 2;}
            auto scope=(s.postHideCycle || (s.coldReturnForSelectedWin5Ps && g_postHideSharedWriterSession))?
                std::make_unique<ymcc::nativeRefreshWriter::LaunchScope>(g_postHideSharedWriterSession,s.root,gameTarget,positions):
                s.nativeVisibilitySession?
                std::make_unique<ymcc::nativeRefreshWriter::LaunchScope>(s.nativeVisibilitySession,s.root,gameTarget,positions):
                std::make_unique<ymcc::nativeRefreshWriter::LaunchScope>(nativeRefreshWriterRecordPath(),
                    inputHostTargetReturnMachineBinding(),s.root,gameTarget,positions);
            if(!scope->ready()){
                s.helperError=scope->error();s.helperFailure=scope->reason();
                s.nativeRefreshWriterDiagnostic=nativeRefreshWriterEvidence(*scope,"prepare-deferred");return 2;
            }
            std::vector<HANDLE> inheritedHandles{scope->inheritedLease()};
            if(s.postHideCycle || s.coldReturnCycle)inheritedHandles.push_back(s.postHideCancelEvent);
            const bool guarded=capture?capture->prepareTrackedLaunch(scope->job(),scope->jobName(),inheritedHandles):
                scope->job().prepareTracked(si,scope->jobName(),inheritedHandles);
            if(!guarded){s.helperError=scope->job().error();s.helperFailure="native-writer-job-prepare-failed";return 2;}
            if(!scope->reserve()){
                s.helperError=scope->error();s.helperFailure=scope->reason();
                s.nativeRefreshWriterDiagnostic=nativeRefreshWriterEvidence(*scope,"reserve-deferred");return 2;
            }
            s.nativeRefreshWriterDiagnostic=nativeRefreshWriterEvidence(*scope,"reserved-before-create");
            s.nativeRefreshWriter=std::move(scope); // own the record before CreateProcess, including failures
        }catch(...){s.helperFailure="native-writer-prepare-exception";return 2;}
        auto& scope=*s.nativeRefreshWriter;
        if((s.postHideCycle && !msiPostHideExecutionCurrentLocked()) ||
            (s.coldReturnCycle && !msiColdReturnContextCurrentLocked())){
            s.helperFailure="bounded-cycle-context-ended-before-create";
            (void)scope.creationReturned(nullptr);g_msiNativeForegroundCyclePending=true;
            const int terminal=msiNativeForegroundPollCycleLocked();return terminal<0?1:terminal;
        }
        const bool cancelled=ordinary && !restoring && (!msiNativeForegroundLeaseCurrent() ||
            (lateDesktopLeaf && !nativeDesktopMouseLateRefreshCurrent(s)));
        if(cancelled || !powerCurrent()){
            s.unissuedWriterRetirement=true;
            (void)scope.creationReturned(nullptr);g_msiNativeForegroundCyclePending=true;
            (void)msiNativeForegroundPollCycleLocked();
            return cancelled?2:MsiNativeForegroundLease::kPowerDeferred;
        }
        markIssued();
        if(!ymcc::processEfficiency::createProcess(exe.c_str(),buffer.data(),nullptr,nullptr,TRUE,
            CREATE_NO_WINDOW|scope.job().flags(),nullptr,dir.c_str(),scope.job().startup(),&pi)){
            s.helperError=GetLastError();s.helperFailure="helper-launch-failed";
            (void)scope.creationReturned(nullptr);g_msiNativeForegroundCyclePending=true;
            // A failed durable settlement remains pending under this owner.
            const int terminal=msiNativeForegroundPollCycleLocked();return terminal<0?1:terminal;
        }
        if(capture)capture->started();s.helperDiagnosticCapture=std::move(capture);
        CloseHandle(pi.hThread);s.cycleProcess=pi.hProcess;g_msiNativeForegroundCyclePending=true;
        // Loss of this post-create PID receipt cannot release the inherited
        // lease or replace the same process. Its terminal path still owns it.
        (void)scope.creationReturned(pi.hProcess);
        s.nativeRefreshWriterDiagnostic=nativeRefreshWriterEvidence(scope,"created-in-exact-job");
        const int terminal=msiNativeForegroundPollCycleLocked();return terminal<0?1:terminal;
    }
    const DWORD launchFlags=CREATE_NO_WINDOW|(capture?EXTENDED_STARTUPINFO_PRESENT:0);
    if(ordinary && !restoring && !msiNativeForegroundLeaseCurrent())return 2;
    if(!powerCurrent())return MsiNativeForegroundLease::kPowerDeferred;
    markIssued();
    if(!ymcc::processEfficiency::createProcess(exe.c_str(),buffer.data(),nullptr,nullptr,capture?TRUE:FALSE,launchFlags,nullptr,dir.c_str(),capture?capture->startup():&si,&pi)){s.helperError=GetLastError();s.helperFailure="helper-launch-failed";return 2;}
    if(capture)capture->started();
    s.helperDiagnosticCapture=std::move(capture);
    CloseHandle(pi.hThread);
    const auto wait=WaitForSingleObject(pi.hProcess,0);
    if(wait!=WAIT_OBJECT_0){
        s.cycleProcess=pi.hProcess;g_msiNativeForegroundCyclePending=true;return 1;
    }
    DWORD exitCode=1;
    s.helperExitQueryAttempted=true;
    s.helperExitQuerySucceeded=GetExitCodeProcess(pi.hProcess,&exitCode)!=FALSE;
    s.helperExitQueryError=s.helperExitQuerySucceeded?ERROR_SUCCESS:GetLastError();
    const bool ok=s.helperExitQuerySucceeded && exitCode==0;
    msiNativeForegroundSettleHelperDiagnosticLocked(exitCode);
    CloseHandle(pi.hProcess);s.cycleAccepted=ok;s.helperExitCode=exitCode;
    if(!ok)s.helperFailure="helper-terminal-nonzero-exit";return ok?0:2;
}
static int msiNativeForegroundPollCycleLocked(bool maintenancePoll) {
    auto& s=g_msiNativeForegroundLease;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(s.syntheticCycle && g_msiNativeForegroundTestIo.poll){
        const int result=g_msiNativeForegroundTestIo.poll();if(result<0)return -1;
        s.syntheticCycle=false;s.cycleAccepted=result==0;s.helperExitCode=result==0?0:6;
        if(result!=0)s.helperFailure="test-terminal-helper-failure";g_msiNativeForegroundCyclePending=false;return result;
    }
#endif
    if(s.nativeRefreshWriter){
        if(s.cycleProcess && WaitForSingleObject(s.cycleProcess,0)!=WAIT_OBJECT_0)return -1;
        if(!s.nativeRefreshWriter->retire(s.cycleProcess)){
            const auto& reason=s.nativeRefreshWriter->reason();
            s.nativeRefreshWriterDiagnostic=nativeRefreshWriterEvidence(*s.nativeRefreshWriter,"retirement-deferred");
            if(s.helperFailure!=reason){s.helperFailure=reason;msiNativeForegroundReceipt("refresh-retirement-deferred",reason.c_str());}
            return -1;
        }
        s.nativeRefreshWriterDiagnostic=nativeRefreshWriterEvidence(*s.nativeRefreshWriter,"durably-settled");
        if(s.unissuedWriterRetirement){
            s.unissuedWriterRetirement=false;s.nativeRefreshWriter.reset();g_msiNativeForegroundCyclePending=false;
            return MsiNativeForegroundLease::kPowerDeferred;
        }
        if(const auto* retired=s.nativeRefreshWriter->attempt())s.retiredNativeWriterAttempt=retired->attemptId;
        if(!s.cycleProcess){
            s.nativeRefreshWriter.reset();s.cycleAccepted=false;s.helperExitCode=1;
            g_msiNativeForegroundCyclePending=false;
            msiNativeForegroundReceipt("refresh-failed","same-helper-create-failure-durably-settled");return 2;
        }
        s.nativeRefreshWriter.reset(); // root HANDLE remains owned below, already terminal
        s.helperFailure.clear();
    }
    if(!s.cycleProcess)return -1;
    if(WaitForSingleObject(s.cycleProcess,0)!=WAIT_OBJECT_0)return -1;
    DWORD code=1;
    s.helperExitQueryAttempted=true;
    s.helperExitQuerySucceeded=GetExitCodeProcess(s.cycleProcess,&code)!=FALSE;
    s.helperExitQueryError=s.helperExitQuerySucceeded?ERROR_SUCCESS:GetLastError();
    const bool ok=s.helperExitQuerySucceeded && code==0;
    msiNativeForegroundSettleHelperDiagnosticLocked(code);
    if(!CloseHandle(s.cycleProcess)){
        g_msiNativeForegroundCyclePending=true;
        return -1;
    }
    s.cycleProcess=nullptr;s.cycleAccepted=ok;s.helperExitCode=code;
    if(!ok)s.helperFailure="helper-terminal-nonzero-exit";
    g_msiNativeForegroundCyclePending=false;
    msiNativeForegroundReceipt(ok?"refresh-completed":"refresh-failed","same-helper-terminal-receipt",nullptr,
        MsiNativeForegroundHelperReceipt::LeaseOwner,std::nullopt,maintenancePoll?"maintenance":"other-poll");
    return ok?0:2;
}
// Claw 1901: HID IG_nn can rotate on a port cycle. The XUSB route is
// MI_00, not the parent USB serial. Bind the sampled path to the *active*
// interface whose devnode ancestry was checked by the existing inventory.
static bool msiNativeCompositeRoute(const std::string& root,const MsiNativeForegroundXusbInventory& inventory,
        const std::wstring& route) {
    if(!inventory.complete || inventory.interfaces.size()!=1 || route.empty())return false;
    const auto& item=inventory.interfaces.front();
    return ymcc::msi::nativeForegroundXusbTargetAdmitted(root,item) &&
        hidHideUpper(item.instanceId).rfind("USB\\VID_0DB0&PID_1901&MI_00\\",0)==0 &&
        item.interfacePath.size()==route.size() && _wcsicmp(item.interfacePath.c_str(),route.c_str())==0;
}
// Called only after a complete game inventory and a unique XUSB route.
static bool nativeRogDesktopRoute(const std::string& root,const MsiNativeForegroundXusbInventory& inventory,
        const std::wstring& route,const std::string& game) {
    if(!inventory.complete || inventory.interfaces.size()!=1 || route.empty() || game.empty())return false;
    const auto& item=inventory.interfaces.front();
    // A HID-backed XUSB endpoint must be the game collection itself, never
    // another collection of the same composite device (keyboard, OEM, etc.).
    return nativeForegroundCurrentXusbTargetAdmitted(root,item) &&
        (_strnicmp(item.instanceId.c_str(),"HID\\",4)!=0 || _stricmp(item.instanceId.c_str(),game.c_str())==0) &&
        route.size()==item.interfacePath.size() && _wcsicmp(item.interfacePath.c_str(),route.c_str())==0;
}
static bool msiNativeGameCollection(const std::string& id) {
    constexpr char prefix[]="HID\\VID_0DB0&PID_1901&IG_";
    constexpr size_t n=sizeof(prefix)-1;
    const auto upper=ymcc::msi::nativeForegroundUpperInstance(id);
    return upper.size()>n+3 && upper.rfind(prefix,0)==0 && upper[n+2]=='\\' &&
        upper.find('\\',n+3)==std::string::npos &&
        std::isxdigit(static_cast<unsigned char>(upper[n])) && std::isxdigit(static_cast<unsigned char>(upper[n+1]));
}
static bool nativeForegroundBuildLeafPlan(const std::string& root,
        std::vector<NativeForegroundRefreshTarget>& targets,unsigned& xusbCount,bool* incomplete=nullptr,
        const NativeDesktopMouseRequest* desktop=nullptr) {
    const bool rogMouse=desktop && nativeForegroundProfile()==ymcc::nativeForeground::Profile::Rog;
    if(incomplete)*incomplete=false;
    bool complete=false;std::vector<HidHideInterfaceRecord> inventory;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.inventory){
        HidHidePhysicalIdentity anchor;anchor.resolved=true;anchor.baseContainerDeviceInstanceId=root;
        inventory=g_msiNativeForegroundTestIo.inventory(anchor);
        complete=!g_msiNativeForegroundTestIo.inventoryComplete || g_msiNativeForegroundTestIo.inventoryComplete();
    }else
#endif
    inventory=hidHideBuildSourceInterfaceInventory(root,{},&complete);
    if(!complete){if(incomplete)*incomplete=true;return false;}
    HidHidePhysicalIdentity anchor;
    const auto admits=rogMouse?nativeIsolationGameInput:nativeForegroundGameInputAdmitted;
    for(const auto& item:inventory)if(admits(ascii_lower(item.baseContainerDeviceInstanceId)==ascii_lower(root),
        hidHideIsVirtualIdentity(item.instanceId,item.baseContainerDeviceInstanceId),item.vendorId,item.productId,item.usagePage,item.usage)){
        HidHidePhysicalIdentity source;source.resolved=true;source.baseContainerDeviceInstanceId=root;
        source.deviceInstanceId=item.instanceId;source.vendorId=item.vendorId;source.productId=item.productId;source.usagePage=item.usagePage;source.usage=item.usage;
        if(anchor.deviceInstanceId.empty())anchor=source;
        targets.push_back({source,false});
    }
    if(anchor.deviceInstanceId.empty())return false;
    const auto xusb=msiNativeForegroundXusbInventory(anchor);
    if(!xusb.complete){if(incomplete)*incomplete=true;return false;}
    if(rogMouse){
        if(targets.size()!=1 || !nativeRogDesktopRoute(root,xusb,desktop->route,anchor.deviceInstanceId))return false;
    }else if(desktop && (targets.size()!=1 || !msiNativeGameCollection(anchor.deviceInstanceId) ||
       !msiNativeCompositeRoute(root,xusb,desktop->route)))return false;
    xusbCount=0;
    for(const auto& item:xusb.interfaces)if(nativeForegroundCurrentXusbTargetAdmitted(root,item)){
        auto source=anchor;source.deviceInstanceId=item.instanceId;
        bool duplicate=false;
        for(auto& target:targets)if(ascii_lower(target.source.deviceInstanceId)==ascii_lower(source.deviceInstanceId)){
            if(!target.xusb){target.xusb=true;++xusbCount;}
            duplicate=true;
        }
        if(!duplicate){targets.push_back({source,true});++xusbCount;}
    }
    return xusbCount && targets.size()<=16;
}
static bool nativeDesktopMousePlanContains(const MsiNativeForegroundLease& lease,const NativeForegroundRefreshTarget& target) {
    const auto sameInstance=[&](const auto& id){return _stricmp(id.c_str(),target.source.deviceInstanceId.c_str())==0;};
    const auto& planned=target.xusb?lease.xusbTargets:lease.desktopHiddenTargets;
    return std::any_of(planned.begin(),planned.end(),sameInstance);
}
static bool nativeDesktopMouseExactXusbRoot(const std::string& root,const std::vector<std::string>& targets) noexcept {
    return !root.empty() && targets.size()==1 && _stricmp(root.c_str(),targets.front().c_str())==0;
}
static int nativeDesktopMouseLateRefreshAdmitted(MsiNativeForegroundLease& lease,const NativeForegroundRefreshTarget& late) {
    if(!lease.desktopLateRefreshDue && nativeDesktopMouseLateRefreshCurrent(lease))return 0;
    // A notice during hide or queue wait invalidates the original inventory.
    const auto& request=*lease.desktopMouse;
    request.topologyDirty.exchange(false,std::memory_order_acq_rel);
    const auto notice=request.topologyNotice.load(std::memory_order_acquire);
    std::vector<NativeForegroundRefreshTarget> current;
    unsigned xusbCount=0;
    bool incomplete=false;
    const bool planned=nativeForegroundBuildLeafPlan(lease.root,current,xusbCount,&incomplete);
    if(g_sleepPowerDispatch.pendingSuspend())return MsiNativeForegroundLease::kPowerDeferred;
    if(!msiNativeForegroundLeaseCurrent())return 2;
    const bool matches=planned && xusbCount==1 &&
       std::none_of(current.begin(),current.end(),[&](const auto& target){return !nativeDesktopMousePlanContains(lease,target);}) &&
       std::any_of(current.begin(),current.end(),[&](const auto& target){return !target.xusb &&
           _stricmp(late.source.deviceInstanceId.c_str(),target.source.deviceInstanceId.c_str())==0;});
    const bool superseded=request.topologyDirty.load(std::memory_order_acquire) ||
        request.topologyNotice.load(std::memory_order_acquire)!=notice;
    if(matches && !superseded){lease.desktopLateRefreshNotice=notice;return 0;}
    const char* failure=superseded?"desktop-late-refresh-topology-superseded":
        incomplete?"desktop-late-refresh-topology-incomplete":"desktop-late-refresh-plan-mismatch";
    if((superseded || incomplete) && !lease.desktopLateRefreshDue){
        // The shared wake may consume its hint; retain the gate and the
        // spent recheck on this lease without replaying completed helpers.
        lease.desktopLateRefreshDue=GetTickCount64()+180;
        g_desktopRefreshProofDue.store(lease.desktopLateRefreshDue,std::memory_order_release);
        try{msiNativeForegroundReceipt("desktop-refresh-proof-pending",failure);}catch(...){}
        return 1;
    }
    try{msiNativeForegroundReceipt("desktop-refresh-rejected",failure);}catch(...){}
    return 2;
}
static int nativeForegroundRefreshLocked(bool restoring,bool exitOwner=false,const char** desktopReturnPlanBlocker=nullptr,
        const std::string* replacementHid=nullptr) {
    auto& lease=g_msiNativeForegroundLease;
    if(lease.nativeRootPortCycle){
        lease.refreshPlanAttemptEdge=g_msiNativeForegroundEdge.load(std::memory_order_acquire);
        lease.refreshPlanForRestore=restoring;
        if(!nativeRogCycleRoot(lease.profile,lease.root))return 2;
        return msiNativeForegroundCycleLocked(restoring);
    }
    if(lease.profile==ymcc::nativeForeground::Profile::Msi){
        lease.msiDesktopSettle=!restoring && lease.desktopMouse;
        return msiNativeForegroundCycleLocked(restoring);
    }
    if(g_msiNativeForegroundCyclePending)return 1;
    if(restoring && lease.desktopReturnPlanRetryDue){
        if(g_sleepPowerDispatch.pendingSuspend())return MsiNativeForegroundLease::kPowerDeferred;
        auto due=lease.desktopReturnPlanRetryDue;
        if(!exitOwner && GetTickCount64()<due)return 1;
        (void)g_desktopRefreshProofDue.compare_exchange_strong(due,0,std::memory_order_acq_rel);
    }
    lease.refreshPlanAttemptEdge=g_msiNativeForegroundEdge.load(std::memory_order_acquire);
    lease.refreshPlanForRestore=restoring;
    // A pending leaf already advanced nextRefreshTarget at launch. After its
    // terminal poll, an exhausted list is not a successful series unless that
    // same leaf was accepted. A verified HID disable veto can rebuild the
    // return plan on the next ownership edge, after configuration return.
    // Keep all other failed or unknown receipts on the original path.
    bool replanningAfterVeto=false;
    if(lease.profile==ymcc::nativeForeground::Profile::Gpd && lease.refreshSeriesActive && lease.cycleForRestore==restoring &&
        lease.nextRefreshTarget>0 && !lease.cycleAccepted){
        // A new foreground edge cannot renew this lease's inverse retry.
        if(restoring && lease.desktopReturnVetoRetrySpent)return 2;
        lease.refreshSeriesActive=false;
        if(!restoring || exitOwner || !lease.desktopMouse || !lease.desktopMouse->reader.empty() ||
           !lease.configurationReturned || lease.refreshAttemptEdge==lease.refreshPlanAttemptEdge ||
           !lease.deferredVirtualWork.empty() || !msiNativeForegroundSummonTerminalVeto(lease) ||
           msiNativeForegroundVirtualWorkHasPriority())return 2;
        lease.desktopReturnVetoRetrySpent=true;
        replanningAfterVeto=true;
    }
    if(!lease.refreshSeriesActive || lease.cycleForRestore!=restoring){
        lease.refreshTargets.clear();lease.nextRefreshTarget=0;lease.refreshSeriesActive=false;
        unsigned xusbCount=0;
        bool incomplete=false;
        if(!nativeForegroundBuildLeafPlan(lease.root,lease.refreshTargets,xusbCount,&incomplete)){
            // A quick close can reach the return before the HID child of the
            // refreshed Win5 root reappears. Recheck inventory, not the writer.
            const bool fseSettling=lease.win5ExactRootRefresh() && lease.cycleIssued && lease.cycleAccepted &&
                !lease.cycleForRestore && lease.deferredVirtualWork.empty() && !msiNativeForegroundVirtualWorkHasPriority();
            if(restoring && (lease.desktopMouse || fseSettling) && lease.configurationReturned && !lease.desktopReturnPlanRetryDue &&
                (incomplete || lease.refreshTargets.empty()) && !exitOwner && !inputHostExitFenceRaised() &&
                !g_exitRequested.load(std::memory_order_acquire) && !g_sleepPowerDispatch.pendingSuspend()){
                // The configuration is already returned and no new helper was issued.
                // Let a temporarily missing inventory settle on the existing worker.
                lease.desktopReturnPlanRetryDue=GetTickCount64()+180;
                g_desktopRefreshProofDue.store(lease.desktopReturnPlanRetryDue,std::memory_order_release);
                try{msiNativeForegroundReceipt(fseSettling?"fse-return-plan-pending":"desktop-return-plan-pending",
                    "return-device-inventory-unverified");}catch(...){}
                return 1;
            }
            if(restoring && lease.desktopMouse && desktopReturnPlanBlocker){
                *desktopReturnPlanBlocker=incomplete?"return-inventory-incomplete":
                    lease.refreshTargets.empty()?"return-no-admitted-target":
                    !xusbCount?"return-no-admitted-xusb":"return-target-limit-exceeded";
            }
            return 2;
        }
        if(lease.desktopMouse && !restoring){
            // A same-root node can have changed since the hide was read back.
            // Do not refresh or admit a plan outside the exact hidden set.
            if(lease.refreshTargets.size()!=lease.desktopHiddenTargets.size())return 2;
            for(const auto& path:lease.desktopHiddenTargets){
                const auto wanted=ascii_lower(path);
                if(std::none_of(lease.refreshTargets.begin(),lease.refreshTargets.end(),[&](const auto& target){
                    return ascii_lower(target.source.deviceInstanceId)==wanted;
                }))return 2;
            }
            if(xusbCount!=1 || !nativeDesktopMouseExactXusbRoot(lease.root,lease.xusbTargets))return 2;
            const auto xusbTarget=ascii_lower(lease.xusbTargets.front());
            if(std::none_of(lease.refreshTargets.begin(),lease.refreshTargets.end(),[&](const auto& target){
                return target.xusb && ascii_lower(target.source.deviceInstanceId)==xusbTarget;
            }))return 2;
        }
        if(lease.win5ExactRootRefresh()){
            // The existing GPD exact-XUSB-root operation refreshes the USB
            // device and its children in one pass. Cycling a HID child first
            // can spend the overlay's input window in a PnP removal veto.
            const auto root=std::find_if(lease.refreshTargets.begin(),lease.refreshTargets.end(),[&](const auto& target){
                return target.xusb && _stricmp(lease.root.c_str(),target.source.deviceInstanceId.c_str())==0;
            });
            if(xusbCount!=1 || root==lease.refreshTargets.end())return 2;
            if(!restoring){
                // A retired HID stays in the return journal. Require the
                // replacement in the current inventory, not the retired path.
                if(replacementHid){
                    if(std::none_of(lease.refreshTargets.begin(),lease.refreshTargets.end(),[&](const auto& target){
                        return !target.xusb && _stricmp(target.source.deviceInstanceId.c_str(),replacementHid->c_str())==0;
                    }))return 2;
                }else if(lease.diagnosticSelectedPaths.size()!=lease.refreshTargets.size())return 2;
                for(const auto& target:lease.refreshTargets)
                    if(!hidHideContainsPath(lease.diagnosticSelectedPaths,target.source.deviceInstanceId))return 2;
            }
            auto exactRoot=*root;
            lease.refreshTargets.assign(1,std::move(exactRoot));
        }
        lease.refreshSeriesActive=true;lease.cycleForRestore=restoring;
        // The inverse refresh can run long after the startup request retired.
        // A replan must not extend the one allowance for this lease.
        if(restoring && lease.desktopMouse && lease.desktopMouse->externalLoan && !lease.desktopLoanReturnRefreshDeadline)
            lease.desktopLoanReturnRefreshDeadline=GetTickCount64()+NativeDesktopMouseRequest::kStartupTimeoutMs;
        if(replanningAfterVeto)lease.refreshFailed=false;
    }
    while(lease.nextRefreshTarget<lease.refreshTargets.size()){
        if(restoring && (!hardwareWriteAllowed() || !g_inputReady || g_msiNativeForegroundPowerHold))
            return MsiNativeForegroundLease::kPowerDeferred;
        if(!restoring && !msiNativeForegroundLeaseCurrent()){lease.refreshSeriesActive=false;return 2;}
        const bool lateDesktopLeaf=!restoring && lease.desktopLateLeafSpent && lease.nextRefreshTarget+1==lease.refreshTargets.size();
        if(lateDesktopLeaf){
            if(g_sleepPowerDispatch.pendingSuspend())return MsiNativeForegroundLease::kPowerDeferred;
            if(auto due=lease.desktopLateRefreshDue){
                if(GetTickCount64()<due)return 1;
                (void)g_desktopRefreshProofDue.compare_exchange_strong(due,0,std::memory_order_acq_rel);
            }
        }
        if(nativeForegroundProfile()!=lease.profile ||
            !ymcc::msi::samePhysicalLocation(lease.locations,msiForegroundIsolationLocations(lease.root))){lease.refreshSeriesActive=false;return 2;}
        const auto target=lease.refreshTargets[lease.nextRefreshTarget];
        if(lateDesktopLeaf){
            const int admission=nativeDesktopMouseLateRefreshAdmitted(lease,target);
            if(admission!=0){if(admission==2)lease.refreshSeriesActive=false;return admission;}
        }
        const int result=msiNativeForegroundCycleLocked(restoring,&target.source,target.xusb);
        if(result==MsiNativeForegroundLease::kPowerDeferred)return result;
        ++lease.nextRefreshTarget;
        if(result!=0){if(result==2)lease.refreshSeriesActive=false;return result;}
    }
    lease.refreshSeriesActive=false;lease.cycleAccepted=true;return 0;
}
// Keep unresolved refresh evidence after exact configuration return. A failed
// or timed-out refresh is NEVER quietly converted into physical restoration.
static void nativeDesktopMouseReofferAfterReturn(const NativeDesktopMouseRequest* retired) noexcept {
    const auto next=g_nativeDesktopMouseRequest.load(std::memory_order_acquire);
    if(next && next.get()!=retired && next->input.load(std::memory_order_acquire)==0 &&
        nativeDesktopMouseRequestMatches(*next) && nativeDesktopMouseRequestCurrent(*next)){
        try{msiNativeForegroundQueue();}catch(...){ /* original request retains its deadline */ }
    }
}
static void nativeDesktopMouseAcknowledgeColdReturnLocked(const NativeDesktopMouseRequest* suppressed=nullptr) {
    // A timed-out request can have no active lease yet still have a durable reservation or helper.
    const auto& s=g_msiNativeForegroundLease;
    if(s.active || s.cloakChanged || !s.owned.empty() || s.nativeVisibilitySession || s.nativeRefreshWriter ||
       s.coldReturnCycle || s.postHideCycle || s.postHideCancelEvent || s.postHideHostProcess || s.cycleProcess ||
       g_msiNativeForegroundCyclePending.load(std::memory_order_acquire) ||
       (g_nativeDesktopMouseVisibilityEpoch.load(std::memory_order_seq_cst)&1))return;
    const auto request=g_nativeDesktopMouseRequest.load(std::memory_order_acquire);
    using Request=NativeDesktopMouseRequest;
    if(!request || (suppressed && request.get()!=suppressed) ||
       request->input.load(std::memory_order_acquire)!=-1 ||
       (request->reconnect.load(std::memory_order_acquire)&(Request::kColdTimeout|Request::kLeaseReturned))!=Request::kColdTimeout ||
       request->visibilityStarted.load(std::memory_order_acquire) || !nativeDesktopMouseRequestMatches(*request))return;
    if(auto due=s.desktopMouse==request?request->sourceRetryDue:0)
        (void)g_desktopRefreshProofDue.compare_exchange_strong(due,0,std::memory_order_acq_rel);
    // If the sampler already saw the drop, it may also have published the returning pad.
    if((request->reconnect.fetch_or(Request::kLeaseReturned,std::memory_order_acq_rel)&Request::kColdSourceDisconnected) ||
       suppressed || nativeDesktopMouseFseRetryEpoch(*request))
        nativeDesktopMouseInputChanged();
}
static unsigned nativeDesktopMouseCompletedReturnFlags(const MsiNativeForegroundLease& lease) noexcept {
    using Request=NativeDesktopMouseRequest;
    // Old-root retirement proves configuration return only. Allow one
    // new exact-route acquisition after a later canonical sample, never
    // treat this as a successful inverse refresh or proof of input.
    if(lease.desktopRootRebind&&lease.configurationReturned&&lease.deferredVirtualWork.empty()){
        const auto& r=lease.desktopMouse;
        if(r&&r->mode==1&&r->reader.empty()&&
           r->visibilityStarted.load(std::memory_order_acquire)&&r->input.load(std::memory_order_acquire)==-1&&
           !(r->reconnect.load(std::memory_order_acquire)&Request::kSourceDisconnected)&&
           g_nativeDesktopMouseRequest.load(std::memory_order_acquire)==r&&nativeDesktopMouseRequestMatches(*r)){
            r->rootReturnedAt.store(GetTickCount64(),std::memory_order_release);
            // Preserve terminal proof even when the automatic budget is
            // spent. This alone never re-arms or wakes the policy.
            if(r->externalLoan||r->refreshVetoRetrySpent)return Request::kLeaseReturned;
            return Request::kLeaseReturned|Request::kRootRebindReturned;
        }
    }
    // Capture the startup failure before the inverse helper replaces its receipt.
    // Only complete configuration and device return can offer a successor.
    if(lease.configurationReturned && lease.cycleForRestore && lease.cycleIssued && lease.cycleAccepted &&
       !lease.refreshSeriesActive && lease.deferredVirtualWork.empty()){
        if(lease.desktopEarlyTopologyLost)return Request::kLeaseReturned|Request::kEarlyTopologyReturned;
        if(lease.desktopStartupRefreshVeto)return Request::kLeaseReturned|Request::kRefreshVetoReturned;
        if(lease.desktopStartupProofTimedOut)return Request::kLeaseReturned|Request::kStartupProofTimeoutReturned;
        const auto& mouse=lease.desktopMouse;
        if(mouse&&mouse->mode==1&&mouse->externalLoan&&mouse->refreshVetoRetrySpent&&
           mouse->reader.empty()&&mouse->visibilityStarted.load(std::memory_order_acquire)&&
           mouse->input.load(std::memory_order_acquire)==-1&&nativeDesktopMouseRequestMatches(*mouse))
            mouse->rootReturnedAt.store(GetTickCount64(),std::memory_order_release);
        if(mouse && mouse->externalLoan && !mouse->refreshVetoRetrySpent &&
           mouse->externalStartupGap.load(std::memory_order_acquire) &&
           !mouse->externalLoan->revoked.load(std::memory_order_acquire))
            return Request::kLeaseReturned|Request::kExternalGapReturned;
    }
    return Request::kLeaseReturned;
}

static void msiNativeForegroundClearLeaseLocked(bool retainStartupRecord=false) {
    msiNativeForegroundSetGameSourceWatchLocked(0);
    auto& s=g_msiNativeForegroundLease;
    // Every profile retains its exact root and pending writer responsibility
    // until the existing lifecycle poll has actually returned those resources.
    if(s.nativeRefreshWriter || s.cycleProcess ||
        g_msiNativeForegroundCyclePending.load(std::memory_order_acquire)){
        try{msiNativeForegroundReceipt("clear-deferred","native-refresh-writer-not-retired");}catch(...){}
        return;
    }
    if(!retainStartupRecord && s.nativeVisibilitySession && s.nativeVisibilitySession->record()->nativeVisibility){
        auto& session=*s.nativeVisibilitySession;
        if(!session.completeVisibility(session.record()->revision,s.nativeVisibilityTransaction)){
            try{msiNativeForegroundReceipt("clear-deferred","native-visibility-responsibility-not-settled");}catch(...){}
            return;
        }
    }
    if(s.postHideCancelEvent){
        if(!CloseHandle(s.postHideCancelEvent)){
            try{msiNativeForegroundReceipt("clear-deferred","cancel-event-close-failed");}catch(...){}
            return;
        }
        s.postHideCancelEvent=nullptr;
    }
    if(auto due=s.desktopReturnPlanRetryDue)
        (void)g_desktopRefreshProofDue.compare_exchange_strong(due,0,std::memory_order_acq_rel);
    g_postHideCycleOwned.store(false,std::memory_order_release);
    g_coldReturnCycleOwned.store(false,std::memory_order_release);
    g_msiNativeForegroundWorkPowerDeferred.store(false,std::memory_order_release);
    const auto returnFlags=nativeDesktopMouseCompletedReturnFlags(s);
    const auto retiredMouse=std::move(s.desktopMouse);
    const bool returnedWin5=s.active&&s.profile==ymcc::nativeForeground::Profile::Gpd;
    const bool returnedClaw=s.active&&s.profile==ymcc::nativeForeground::Profile::Msi;
    const bool returnedRog=s.active&&s.profile==ymcc::nativeForeground::Profile::Rog;
    const bool completedDeviceReturn=returnedWin5 && retiredMouse && retiredMouse->reader.empty() &&
        s.configurationReturned && s.cycleForRestore && s.cycleIssued && s.cycleAccepted &&
        !s.refreshSeriesActive && s.deferredVirtualWork.empty();
    const auto spent=s.attemptedEdge;
    auto coldReceipt=std::move(s.coldReturnReceipt);
    auto deferred=std::move(s.deferredVirtualWork);
    if(s.gameSourceRecheck)g_msiNativeForegroundSourceSettleDue.store(0,std::memory_order_release);
    g_nativeForegroundReturnRetryDue.store(0,std::memory_order_release);
    s=MsiNativeForegroundLease{};s.attemptedEdge=spent;s.coldReturnReceipt=std::move(coldReceipt);
    for(const auto& reason:deferred){
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
        if(g_msiNativeForegroundTestIo.virtualQueue){g_msiNativeForegroundTestIo.virtualQueue(reason);continue;}
#endif
        (void)inputHostQueueLifecycleWork(reason.c_str());
    }
    // Completion can arrive on maintenance, a helper callback or wake cleanup.
    // Reoffer a waiting successor only after the old writer and visibility are
    // both returned. The queued worker still owns all admission checks.
    if(returnedWin5 || returnedClaw || returnedRog){
        if(retiredMouse && retiredMouse->reader.empty()){
            using Request=NativeDesktopMouseRequest;
            const auto previous=retiredMouse->reconnect.fetch_or(returnFlags,std::memory_order_acq_rel);
            if(((previous&Request::kSourceDisconnected) || (returnFlags&Request::kStartupRetryReturned)) &&
               g_nativeDesktopMouseRequest.load(std::memory_order_acquire)==retiredMouse)
                nativeDesktopMouseInputChanged();
        }
        if(completedDeviceReturn && !(g_nativeDesktopMouseVisibilityEpoch.load(std::memory_order_seq_cst)&1)){
            using Request=NativeDesktopMouseRequest;
            const auto next=g_nativeDesktopMouseRequest.load(std::memory_order_acquire);
            if(next && next!=retiredMouse && !next->route.empty() && next->reader.empty() &&
               next->power==retiredMouse->power && next->suspend==retiredMouse->suspend &&
               _wcsicmp(next->route.c_str(),retiredMouse->route.c_str())==0 &&
               !next->visibilityStarted.load(std::memory_order_acquire) && nativeDesktopMouseRequestMatches(*next)){
                const auto input=next->input.load(std::memory_order_acquire);
                if(input==0 || input==-1){
                    // Keep the receipt if the waiting request reaches its original deadline
                    // before the worker runs. Only a cold timeout can use this handoff.
                    const auto flags=next->reconnect.fetch_or(Request::kLeaseReturned|Request::kSummonReturnHandoff,
                        std::memory_order_acq_rel);
                    if((flags&Request::kColdTimeout) && !(flags&Request::kSummonReturnHandoff))
                        nativeDesktopMouseInputChanged();
                }
            }
        }
        nativeDesktopMouseReofferAfterReturn(retiredMouse.get());
    }
    nativeDesktopMouseAcknowledgeColdReturnLocked();
}
// R3 current-intent facts do not carry the old native donor's ticket. A
// configuration already read back returned is not a donor transfer. This
// predicate neither creates a request nor renews its original 30s budget.
static bool msiNativeForegroundGpdVirtualIntentCurrentLocked() {
    const auto& s=g_msiNativeForegroundLease;
    if(s.profile!=ymcc::nativeForeground::Profile::Gpd || nativeForegroundProfile()!=s.profile ||
        !s.active || s.power!=currentPowerGeneration() ||
        s.suspendSerial!=g_sharedPowerSuspendSerial.load(std::memory_order_acquire) ||
        g_msiNativeForegroundPowerHold.load(std::memory_order_acquire) ||
        !hardwareWriteAllowed() || !g_inputReady ||
        inputHostExitFenceRaised() || g_exitRequested.load(std::memory_order_acquire) ||
        !g_realStickTest.enabled || !g_realStickTest.virtualTargetEnabled || inputHostConfiguredPersona()=="disabled")return false;
    const auto view=g_virtualStartProtection.view(inputHostStartProtectionNow());
    return view.requestId && view.locked && view.remainingMs &&
        (view.phase=="pending" || view.phase=="verifying") && view.persona==inputHostConfiguredPersona();
}
// Preserving/transferring still-owned hiding remains bound to its ORIGINAL
// request. A newer ON request must never inherit another period's donor.
static bool msiNativeForegroundGpdVirtualRequestCurrentLocked() {
    if(!msiNativeForegroundGpdVirtualIntentCurrentLocked())return false;
    const auto& s=g_msiNativeForegroundLease;
    const auto view=g_virtualStartProtection.view(inputHostStartProtectionNow());
    return !s.virtualHandoffHeld || s.virtualHandoffRequest==view.requestId;
}
// A terminal helper is not an enable acknowledgement. Only an acknowledged
// complete refresh, or explicit failure BEFORE any acknowledged Disable, can
// take this shortcut. Missing/unknown facts and failed Enable stay on return.
// No claim of external visibility or Steam consumption is made here.
static bool msiPostHideRootStartedFor(const std::string& sourceRoot,const std::vector<std::wstring>& positions);
static bool msiNativeForegroundGpdTerminalGameWriterReturnedLocked() {
    const auto& s=g_msiNativeForegroundLease;
    if(s.nativeRefreshWriter || s.cycleProcess || g_msiNativeForegroundCyclePending.load(std::memory_order_acquire) ||
        s.helperGameTarget.empty())return false;
    if(s.cycleAccepted && s.helperExitCode==0)return true;
    try {
        const auto& report=s.helperDiagnostic;
        if(s.helperExitCode!=6 || !report.is_object() || report.value("state",std::string{})!="record-accepted" ||
            !report.contains("reportedFacts") || !report["reportedFacts"].is_object())return false;
        const auto& facts=report["reportedFacts"];
        // This exact native GPD root route never calls CM Disable/Enable.
        // A failed port command is still a failure. Only current started/root
        // readback may retire its no-disable duty; normal Start must freshly
        // re-admit and hide the source before any virtual output is accepted.
        if(facts.contains("RootPortCycle") && facts["RootPortCycle"]==true){
            if(s.profile!=ymcc::nativeForeground::Profile::Gpd || !s.helperXusbTarget ||
                !nativeForegroundRootCandidate(s.root) || ascii_lower(s.helperGameTarget)!=ascii_lower(s.root) ||
                facts.value("Kind",std::string{})!="ymcc.gameRefresh.failure" ||
                !facts.contains("Xusb") || facts["Xusb"]!=true ||
                !facts.contains("DisableCallEntered") || facts["DisableCallEntered"]!=false ||
                !facts.contains("DisableResult") || !facts["DisableResult"].is_null() ||
                !facts.contains("EnableCallEntered") || facts["EnableCallEntered"]!=false ||
                !facts.contains("EnableResult") || !facts["EnableResult"].is_null() ||
                !facts.contains("CompensationAttempted") || facts["CompensationAttempted"]!=false)return false;
            const auto stage=facts.value("Stage",std::string{});
            if(stage!="prepare" && stage!="revalidate" && stage!="root-cycle")return false;
            return msiPostHideRootStartedFor(s.root,s.locations);
        }
        if(facts.value("Kind",std::string{})!="ymcc.gameRefresh.failure" || facts.value("Stage",std::string{})!="disable" ||
            !facts.contains("DisableCallEntered") || facts["DisableCallEntered"]!=true ||
            !facts.contains("DisableResult") || !facts["DisableResult"].is_number_integer() ||
            !facts.contains("EnableCallEntered") || facts["EnableCallEntered"]!=false ||
            !facts.contains("EnableResult") || !facts["EnableResult"].is_null() ||
            (facts.contains("CompensationAttempted") && facts["CompensationAttempted"]!=false))return false;
        const auto& result=facts["DisableResult"];
        return result.is_number_unsigned()?result.get<unsigned long long>()>0 && result.get<unsigned long long>()<=0xffffffffULL:
            result.get<long long>()>0 && result.get<long long>()<=0xffffffffLL;
    }catch(...){return false;}
}
// Experimental HC selected-XUSB cycle. This reuses the existing sole helper
// owner/fence; it is not a parallel switch, CM-disable policy, or hardware PASS.
static ymcc::input::recoveryHealth::Source msiPostHideLatestSourceLocked() {
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.postHideSource)return g_msiNativeForegroundTestIo.postHideSource();
#endif
    return inputHostRecoveryHealthLatestSourceLocked();
}
static bool msiPostHideContextCurrentLocked() {
    const auto& s=g_msiNativeForegroundLease;
    const auto now=inputHostStartProtectionNow();
    const auto view=g_virtualStartProtection.view(now);
    const auto remaining=s.postHideWakeSerial?
        inputHostGpdPostHideWakeRemaining(s.postHideTicket,s.postHidePersona,now,s.postHideWakeSerial):
        (view.locked?view.remainingMs:0);
    return s.postHideCycle && !s.postHideAborted && s.profile==ymcc::nativeForeground::Profile::Gpd &&
        nativeForegroundProfile()==s.profile && s.power==currentPowerGeneration() &&
        !g_msiNativeForegroundPowerHold && g_powerLifecycle.load(std::memory_order_acquire)==PowerLifecycle::Ready &&
        g_inputReady && hardwareWriteAllowed() && !g_inputHostPowerAdmissionRevoked && !g_inputCaptureStop &&
        !g_inputHostTransportFault && !g_inputHostPipeRetired &&
        !inputHostExitFenceRaised() && !g_exitRequested &&
        g_realStickTest.enabled && g_realStickTest.virtualTargetEnabled &&
        view.requestId==s.postHideTicket && remaining && inputHostStartProtectionNow()<s.postHideDeadline &&
        view.persona==s.postHidePersona && inputHostConfiguredPersona()==s.postHidePersona &&
        g_inputHostEpoch==s.postHideEpoch && g_inputHostRunId==s.postHideRunId && g_inputHostProcess==s.postHideHostProcess &&
        !g_inputHostPrepared && !g_inputHostPrepareMayHaveReachedHost && !g_inputHostActive;
}
static bool msiPostHideExecutionCurrentLocked() {
    if(!msiPostHideContextCurrentLocked())return false;
    const auto& s=g_msiNativeForegroundLease;
    if(!s.postHideWakeSerial)return true; // unchanged original player execution
    std::uint64_t serial=0;
    return inputHostGpdStartRemaining(s.postHideTicket,s.postHidePersona,inputHostStartProtectionNow(),&serial) &&
        serial==s.postHideWakeSerial;
}
static bool msiPostHideRootStartedFor(const std::string& sourceRoot,const std::vector<std::wstring>& positions) {
    if(!ymcc::msi::samePhysicalLocation(positions,msiForegroundIsolationLocations(sourceRoot)))return false;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    return g_msiNativeForegroundTestIo.postHideRootStarted && g_msiNativeForegroundTestIo.postHideRootStarted(sourceRoot);
#else
    const auto root=U2W(sourceRoot);DEVINST node=0;ULONG status=0,problem=0;
    return CM_Locate_DevNodeW(&node,const_cast<wchar_t*>(root.c_str()),CM_LOCATE_DEVNODE_NORMAL)==CR_SUCCESS &&
        CM_Get_DevNode_Status(&status,&problem,node,0)==CR_SUCCESS && (status&DN_STARTED) &&
        !(status&DN_HAS_PROBLEM) && problem==0;
#endif
}

// Private cold substep of the existing lease. HostMx then foreground mutex.
// No native UI hide/restore, target admission, second worker or renewed period.
static bool msiColdReturnLeaseMatchesLocked(uint64_t ticket,uint64_t power) {
    const auto& s=g_msiNativeForegroundLease;
    return s.active && s.coldReturnCycle && s.coldReturnTicket==ticket && s.power==power &&
        s.coldReturnIntent==g_inputHostVirtualIntentRevision.load(std::memory_order_acquire);
}
static bool msiColdReturnContextCurrentLocked() {
    const auto& s=g_msiNativeForegroundLease;
    const auto now=inputHostStartProtectionNow();const auto view=g_virtualStartProtection.view(now);
    const bool startupPhysicalReturn=!s.coldReturnStartupPersona.empty();
    const char* expected=startupPhysicalReturn?s.coldReturnStartupPersona.c_str():
        (s.coldReturnForSelectedWin5Ps?"dualsense-edge":"disabled");
    return msiColdReturnLeaseMatchesLocked(view.requestId,currentPowerGeneration()) && !s.coldReturnAborted &&
        nativeForegroundProfile()==ymcc::nativeForeground::Profile::Gpd &&
        (!s.coldReturnForSelectedWin5Ps || nativeForegroundIsExactWin5()) &&
        (!startupPhysicalReturn || (g_realStickTest.enabled &&
            g_startupInputState.load(std::memory_order_acquire)==ymcc::StartupInputState::Waiting)) &&
        view.locked && view.remainingMs && view.persona==expected && now<s.coldReturnDeadline &&
        g_virtualStartProtection.canContinueExecution(s.coldReturnTicket,expected,now) &&
        inputHostConfiguredPersona()==expected &&
        g_realStickTest.virtualTargetEnabled==(s.coldReturnForSelectedWin5Ps || startupPhysicalReturn) &&
        !g_inputHostVirtualIntentWriters.load(std::memory_order_acquire) &&
        !g_msiNativeForegroundPowerHold && g_powerLifecycle.load(std::memory_order_acquire)==PowerLifecycle::Ready &&
        g_inputReady && hardwareWriteAllowed() && !g_inputHostPowerAdmissionRevoked &&
        !inputHostExitFenceRaised() && !g_exitRequested && !g_inputCaptureStop &&
        !g_externalPriorityVirtualSuspended && !g_shortcutRecordingActive &&
        !physicalReleaseWindowActive() && !msiForegroundIsolationBorrowBusy() &&
        !g_inputHostProcess && !g_inputHostHello && !g_inputHostPrepared && !g_inputHostPrepareMayHaveReachedHost &&
        !g_inputHostNeutralized && !g_inputHostActive && !g_hidHideVisibilityJournal.active &&
        !g_inputHostReleaseQuarantined && !g_msiSteamDeckReleaseDebt.required();
}
// Contract13 is emitted only by the lifetime-bound Managed cycle before its
// sole CyclePort call. Require the actual exact writer to have returned too.
static bool msiColdReturnPreMutationRejectionProvenLocked() {
    const auto& s=g_msiNativeForegroundLease;const auto& r=s.coldReturnReceipt;
    return s.coldReturnCycle && s.profile==ymcc::nativeForeground::Profile::Gpd &&
        s.cycleIssued && s.helperXusbTarget && !g_msiNativeForegroundCyclePending &&
        !s.cycleProcess && !s.nativeRefreshWriter && s.helperExitQueryAttempted &&
        s.helperExitQuerySucceeded && s.helperExitCode==13 && r.spent &&
        r.ticket==s.coldReturnTicket && r.power==s.power &&
        ascii_lower(r.root)==ascii_lower(s.root) && ascii_lower(s.helperGameTarget)==ascii_lower(s.root);
}
static bool msiColdReturnCleanupLocked(const char* reason) {
    auto& s=g_msiNativeForegroundLease;if(!s.coldReturnCycle)return true;
    s.coldReturnAborted=true;
    if(s.postHideCancelEvent)(void)SetEvent(s.postHideCancelEvent);
    if(g_msiNativeForegroundCyclePending)(void)msiNativeForegroundPollCycleLocked();
    if(g_msiNativeForegroundCyclePending || s.cycleProcess || s.nativeRefreshWriter)return false;
    // Cancellation never borrows a successful terminal result as completion.
    s.coldReturnReceipt.preMutationRejected=msiColdReturnPreMutationRejectionProvenLocked();
    s.coldReturnReceipt.accepted=false;
    msiNativeForegroundReceipt("cold-return-writer-retired",reason);
    msiNativeForegroundClearLeaseLocked();return !s.active;
}
static bool msiColdReturnMaintainOwner(const char* reason,bool exiting) {
    if(!g_coldReturnCycleOwned.load(std::memory_order_acquire))return false;
    std::unique_lock<InputHostMutex> host(g_inputHostMx,std::try_to_lock);if(!host.owns_lock())return true;
    std::unique_lock lease(g_msiNativeForegroundMx,std::try_to_lock);if(!lease.owns_lock())return true;
    auto& s=g_msiNativeForegroundLease;if(!s.coldReturnCycle)return false;
    if(g_msiNativeForegroundCyclePending)(void)msiNativeForegroundPollCycleLocked();
    if(exiting || !msiColdReturnContextCurrentLocked())(void)msiColdReturnCleanupLocked(reason);
    return true;
}
// 0: same helper + exact Job durably retired; 1: that helper is pending;
// 2: unavailable/failed. Only a proven pre-mutation rejection may resume once.
static int msiColdReturnCycleStepLocked(uint64_t ticket,uint64_t power,uint64_t intent,
        uint64_t deadline,const std::string& root,bool selectedWin5Ps=false,const char** readinessWait=nullptr,
        std::string_view startupPersona={}) {
    auto& s=g_msiNativeForegroundLease;
    const auto sameReceipt=[&](){const auto& r=s.coldReturnReceipt;
        // Spend is immutable for the original ticket/power/root. Intent is only
        // an admission constraint, never a refund key. Other roots cannot borrow it.
        return r.spent && r.ticket==ticket;
    };
    if(s.active){
        if(!msiColdReturnLeaseMatchesLocked(ticket,power) || s.coldReturnForSelectedWin5Ps!=selectedWin5Ps ||
            s.coldReturnStartupPersona!=startupPersona || ascii_lower(s.root)!=ascii_lower(root))return 2;
        if(!msiColdReturnContextCurrentLocked()){(void)msiColdReturnCleanupLocked("cold-context-retired");return 2;}
        if(g_msiNativeForegroundCyclePending)(void)msiNativeForegroundPollCycleLocked();
        if(g_msiNativeForegroundCyclePending || s.cycleProcess || s.nativeRefreshWriter)return 1;
        if(msiColdReturnPreMutationRejectionProvenLocked()){
            (void)msiColdReturnCleanupLocked("cold-pre-mutation-rejection");
            return s.coldReturnReceipt.preMutationResumes<1?1:2;
        }
        const bool accepted=s.cycleIssued && s.cycleAccepted && s.helperExitCode==0;
        s.coldReturnReceipt.accepted=accepted;return accepted?0:2;
    }
    const bool same=sameReceipt();
    const bool resume=same && s.coldReturnReceipt.power==power &&
        ascii_lower(s.coldReturnReceipt.root)==ascii_lower(root) &&
        s.coldReturnReceipt.preMutationRejected && s.coldReturnReceipt.preMutationResumes<1;
    if(same && !resume)return s.coldReturnReceipt.power==power && s.coldReturnReceipt.intent==intent &&
        ascii_lower(s.coldReturnReceipt.root)==ascii_lower(root) && s.coldReturnReceipt.accepted?0:2;
    if(s.cycleProcess || s.nativeRefreshWriter || s.nativeVisibilitySession || s.restorePending ||
        g_msiNativeForegroundCyclePending || g_postHideCycleOwned ||
        nativeForegroundProfile()!=ymcc::nativeForeground::Profile::Gpd || !nativeForegroundRootCandidate(root))return 2;
    const auto positions=msiForegroundIsolationLocations(root);
    HidHidePhysicalIdentity anchor;anchor.resolved=true;anchor.baseContainerDeviceInstanceId=root;
    const auto inventory=msiNativeForegroundXusbInventory(anchor);
    unsigned exact=0;for(const auto& item:inventory.interfaces)
        if(nativeForegroundCurrentXusbTargetAdmitted(root,item) && ascii_lower(item.instanceId)==ascii_lower(root))++exact;
    if(!inventory.complete || inventory.interfaces.empty()){
        if(!resume && readinessWait)*readinessWait="same-root-xusb-inventory-not-ready";
        return 2;
    }
    if(inventory.interfaces.size()!=1 || exact!=1)return 2;
    if(positions.empty() || !msiPostHideRootStartedFor(root,positions)){
        if(!resume && readinessWait)*readinessWait="same-root-location-or-start-not-ready";
        return 2;
    }
    // Spend before preparation/launch; record commit failure cannot refund it.
    const auto attemptedEdge=s.attemptedEdge;
    auto spentReceipt=std::move(s.coldReturnReceipt);
    s=MsiNativeForegroundLease{}; // discard all stale native direction/helper fields
    s.attemptedEdge=attemptedEdge;s.coldReturnReceipt=std::move(spentReceipt);
    // The original ticket may resume once after proven pre-mutation rejection;
    // every other spent attempt stays spent. Set GPD before activating the lease.
    const bool observedRootHidden=s.coldReturnReceipt.observedRootHidden;
    const unsigned resumes=resume?s.coldReturnReceipt.preMutationResumes+1:0;
    auto observedOrigin=std::move(s.coldReturnReceipt.observedOrigin);
    s.coldReturnReceipt={ticket,power,intent,root,true,false,observedRootHidden,false,resumes,std::move(observedOrigin)};
    s.profile=ymcc::nativeForeground::Profile::Gpd;
    s.active=true;s.coldReturnCycle=true;s.coldReturnForSelectedWin5Ps=selectedWin5Ps;s.configurationReturned=true;
    s.coldReturnStartupPersona=startupPersona;
    g_coldReturnCycleOwned.store(true,std::memory_order_release);
    s.coldReturnTicket=ticket;s.power=power;s.coldReturnIntent=intent;s.coldReturnDeadline=deadline;
    s.root=root;s.locations=positions;
    if(!msiColdReturnContextCurrentLocked())return 2;
    if(resume)msiNativeForegroundReceipt("cold-pre-mutation-resume",selectedWin5Ps?
        "same-ps-on-period;exact-writer-returned;no-device-call":"same-OFF-period;exact-writer-returned;no-device-call");
    anchor.deviceInstanceId=root;
    const int result=msiNativeForegroundCycleLocked(true,&anchor,true);
    msiNativeForegroundReceipt("cold-return-cycle-started",!startupPersona.empty()?
        "owned-current-exact-root;startup-physical-fallback":selectedWin5Ps?
        "owned-current-exact-root;original-ps-on-period":"owned-current-exact-root;original-OFF-period");
    if(result==0)s.coldReturnReceipt.accepted=s.cycleAccepted && s.helperExitCode==0;
    return result;
}

static bool msiPostHideRootStartedLocked() {
    const auto& s=g_msiNativeForegroundLease;return msiPostHideRootStartedFor(s.root,s.locations);
}
static int msiPostHideSkip(uint64_t ticket,const char* reason) noexcept {
    try{appendNativeLifecycleLog("input-host-post-hide-cycle",{{"stage","not-required-or-unavailable"},
        {"requestId",ticket},{"reason",reason},{"driverOperationIssued",false},
        {"standardVirtualRouteRetained",true},{"externalSuppressionVerified",false}});}catch(...){}
    return 0;
}
// No node-enable claim: this operation never issues CM Disable/Enable. Cleanup
// waits for the original exact writer before the visibility journal may return.
static bool msiPostHideCleanupLocked(const char* reason) {
    auto& s=g_msiNativeForegroundLease;
    if(!s.postHideCycle)return true;
    s.postHideAborted=true;
    if(s.postHideCancelEvent)(void)SetEvent(s.postHideCancelEvent); // revoke unentered SDK work; never kill an in-flight cycle
    if(g_msiNativeForegroundCyclePending)(void)msiNativeForegroundPollCycleLocked();
    if(g_msiNativeForegroundCyclePending || s.cycleProcess || s.nativeRefreshWriter)return false;
    try{msiNativeForegroundReceipt("post-hide-writer-retired",reason);}catch(...){}
    msiNativeForegroundClearLeaseLocked();return !s.active;
}
// A delayed cleanup may repay only the same unfinished Host. It cannot borrow
// a later target or clear the visibility journal merely because the player
// request expired. This marker is private to the GPD post-hide candidate.
static constexpr std::string_view kMsiPostHideCleanupBase="fault-stop:post-hide-cycle-cancelled";
static constexpr std::string_view kMsiPostHideCleanupPrefix="fault-stop:post-hide-cycle-cancelled:";
static bool msiPostHideCleanupIsWork(std::string_view reason) noexcept {
    return reason==kMsiPostHideCleanupBase || reason.starts_with(kMsiPostHideCleanupPrefix);
}
static std::string msiPostHideCleanupWork(uint64_t epoch,const std::string& runId) {
    return std::string(kMsiPostHideCleanupPrefix)+std::to_string(epoch)+":"+runId;
}
// Caller owns HostMx. Original UI expiry does not erase the old return duty.
// Pre-target state also protects a later target that might share a kept Host.
static bool msiPostHideCleanupWorkCurrentLocked(std::string_view reason) noexcept {
    if(!msiPostHideCleanupIsWork(reason))return true;
    if(!reason.starts_with(kMsiPostHideCleanupPrefix) || g_inputHostPrepared ||
        g_inputHostPrepareMayHaveReachedHost || g_inputHostActive)return false;
    const auto identity=reason.substr(kMsiPostHideCleanupPrefix.size());
    const auto separator=identity.find(':');if(separator==std::string_view::npos)return false;
    char epoch[32];const auto encoded=std::to_chars(epoch,epoch+sizeof(epoch),g_inputHostEpoch);
    return encoded.ec==std::errc{} &&
        identity.substr(0,separator)==std::string_view(epoch,static_cast<std::size_t>(encoded.ptr-epoch)) &&
        identity.substr(separator+1)==g_inputHostRunId;
}
static void msiPostHideCleanupWorkRetiredLocked(std::string_view reason,const char* throat) noexcept {
    try{appendNativeLifecycleLog("input-host-post-hide-cleanup-retired",{
        {"reason",std::string(reason)},{"throat",throat?throat:"unknown"},
        {"hostEpoch",g_inputHostEpoch},{"runId",g_inputHostRunId},
        {"hostPrepared",g_inputHostPrepared},{"prepareMayHaveReachedHost",g_inputHostPrepareMayHaveReachedHost},
        {"hostActive",g_inputHostActive},{"stopInvoked",false},{"ownershipCleared",false},
        {"scope","original-pre-target-Host-tuple"}});}catch(...){}
}

static bool msiPostHideCancelForStop(const char* reason) {
    // Caller owns HostMx; no new lock on unchanged ROG/MSI/standard paths.
    if(!g_postHideCycleOwned.load(std::memory_order_acquire))return true;
    std::lock_guard leaseLock(g_msiNativeForegroundMx);
    if(msiPostHideCleanupLocked(reason))return true;
    auto& deferred=g_msiNativeForegroundLease.deferredVirtualWork;
    const auto cleanup=msiPostHideCleanupWork(g_msiNativeForegroundLease.postHideEpoch,g_msiNativeForegroundLease.postHideRunId);
    if(std::find(deferred.begin(),deferred.end(),cleanup)==deferred.end())deferred.push_back(cleanup);
    return false;
}
// Returns0 only after the SDK helper and a newer current source read. It does
// not assert old external handles closed. Caller holds HostMx and R3 ownership.
static int msiPostHideCycleStep(uint64_t ticket) {
    std::lock_guard leaseLock(g_msiNativeForegroundMx);
    auto& s=g_msiNativeForegroundLease;
    if(!s.postHideCycle && nativeForegroundProfile()!=ymcc::nativeForeground::Profile::Gpd)return 0;
    if(s.postHideCycle && !msiPostHideContextCurrentLocked())return 2;
    if(!s.postHideCycle){
        if(s.active || g_msiNativeForegroundCyclePending || s.cycleProcess || s.nativeRefreshWriter)return 2;
        const auto originalNow=inputHostStartProtectionNow();
        const auto view=g_virtualStartProtection.view(originalNow);
        auto& j=g_hidHideVisibilityJournal;
        std::uint64_t wakeSerial=0;
        const auto remaining=inputHostGpdStartRemaining(ticket,view.persona,originalNow,&wakeSerial);
        if(!ticket || view.requestId!=ticket || !remaining ||
            view.persona!=inputHostConfiguredPersona() || !j.active || !j.before.valid ||
            g_inputHostPrepared || g_inputHostPrepareMayHaveReachedHost || g_inputHostActive)return 2;
        // Missing optional refresh recognition is not a new prerequisite for
        // standard virtual output. Only an already-started owned action may
        // require cancellation/return instead of this pre-mutation no-op.
        if(j.physicalSources.size()!=1 || !j.physical.resolved ||
            !nativeForegroundRootCandidate(j.physical.baseContainerDeviceInstanceId) ||
            !nativeForegroundGameInputAdmitted(true,hidHideIsVirtualIdentity(j.physical.deviceInstanceId,j.physical.baseContainerDeviceInstanceId),
                j.physical.vendorId,j.physical.productId,j.physical.usagePage,j.physical.usage))
            return msiPostHideSkip(ticket,"selected-refresh-class-not-proven");
        // HC skips re-cycling an already hidden selected source. A carried
        // continuous-persona journal does not reopen consumers; foreign hiding
        // grants no restart ownership to this candidate.
        // A newly transferred native hide has not completed this virtual
        // execution's post-hide cycle. Only its exact authenticated journal
        // stamp removes this skip; all original mutation proofs below remain.
        const bool nativeHandoffCycle=j.nativeHandoffCycleRequest==ticket &&
            j.nativeHandoffCyclePower==currentPowerGeneration() && j.nativeHandoffCycleEpoch==g_inputHostEpoch &&
            j.transactionId==g_inputHostRunId &&
            hidHideContainsPath(j.hiddenByUs,j.physical.baseContainerDeviceInstanceId) &&
            hidHideContainsPath(j.hiddenByUs,j.physical.deviceInstanceId);
        if(!nativeHandoffCycle && (hidHideContainsPath(j.before.hidden,j.physical.baseContainerDeviceInstanceId) ||
            hidHideContainsPath(j.before.hidden,j.physical.deviceInstanceId)))return msiPostHideSkip(ticket,"selected-source-already-hidden");
        if(!hidHideContainsPath(j.hiddenByUs,j.physical.baseContainerDeviceInstanceId) ||
            !hidHideContainsPath(j.hiddenByUs,j.physical.deviceInstanceId))return 2;
        if(!j.physicalSources.front().resolved ||
            ascii_lower(j.physicalSources.front().deviceInstanceId)!=ascii_lower(j.physical.deviceInstanceId) ||
            ascii_lower(j.physicalSources.front().baseContainerDeviceInstanceId)!=ascii_lower(j.physical.baseContainerDeviceInstanceId))return 2;
        const auto expectedPower=currentPowerGeneration();const auto expectedEpoch=g_inputHostEpoch;
        const auto expectedRun=g_inputHostRunId;const auto expectedProcess=g_inputHostProcess;
        const auto root=j.physical.baseContainerDeviceInstanceId;
        const auto positions=msiForegroundIsolationLocations(root);
        const auto xusb=msiNativeForegroundXusbInventory(j.physical);
        if(positions.empty() || !xusb.complete)return msiPostHideSkip(ticket,"selected-xusb-location-or-inventory-unproven");
        unsigned exact=0;
        for(const auto& item:xusb.interfaces)if(nativeForegroundCurrentXusbTargetAdmitted(root,item) &&
            ascii_lower(item.instanceId)==ascii_lower(root))++exact;
        if(exact!=1)return msiPostHideSkip(ticket,"exact-selected-xusb-node-not-proven");
        if(!msiPostHideRootStartedFor(root,positions))return msiPostHideSkip(ticket,"selected-node-readiness-unproven-no-cycle");
        HidHideVisibilitySnapshot after;
        if(!msiNativeForegroundSnapshot(after) || !after.valid || !after.cloaking ||
            hidHideInverseApplicationListState(after.inverseRaw)!="off" ||
            !hidHideContainsPath(after.applications,W2U(hidHideCurrentModulePath())) ||
            !hidHideContainsPath(after.hidden,root) || !hidHideContainsPath(after.hidden,j.physical.deviceInstanceId))return 2;
        if(currentPowerGeneration()!=expectedPower || g_inputHostEpoch!=expectedEpoch || g_inputHostRunId!=expectedRun ||
            g_inputHostProcess!=expectedProcess || g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId!=ticket)return 2;
        // The ordinary journal already owns durable hide/return responsibility.
        // This lease owns only the one exact helper, never a second hide writer.
        auto coldReceipt=std::move(s.coldReturnReceipt);
        s=MsiNativeForegroundLease{};s.coldReturnReceipt=std::move(coldReceipt);s.profile=ymcc::nativeForeground::Profile::Gpd;
        s.active=true;s.configurationReturned=true;s.postHideCycle=true;
        g_postHideCycleOwned.store(true,std::memory_order_release);
        s.root=root;s.locations=positions;s.power=expectedPower;s.postHideHostProcess=expectedProcess;
        s.postHideTicket=ticket;s.postHideEpoch=g_inputHostEpoch;s.postHideRunId=g_inputHostRunId;s.postHidePersona=view.persona;
        s.postHideWakeSerial=wakeSerial;
        s.postHideDeadline=originalNow+remaining;
        if(g_inputHostSwitchRecoveryStartDeadline)s.postHideDeadline=(std::min)(s.postHideDeadline,g_inputHostSwitchRecoveryStartDeadline);
        if(!msiPostHideContextCurrentLocked())return 2;
        // Consume once when the original bounded helper owner is established,
        // before dispatch. Failure/late work cannot grant another activation.
        if(nativeHandoffCycle){
            j.nativeHandoffCycleRequest=0;j.nativeHandoffCyclePower=0;j.nativeHandoffCycleEpoch=0;
        }
        auto target=j.physical;target.deviceInstanceId=root;
        const int begin=msiNativeForegroundCycleLocked(false,&target,true);
        msiNativeForegroundReceipt("post-hide-cycle-started",nativeHandoffCycle?
            "owned-native-handoff;original-GPD-cycle;external-input-unverified":
            "HC-selected-root-cycle;SDK-only-no-external-proof");
        if(begin==2)return 2;
    }
    if(s.postHideTicket!=ticket || !msiPostHideContextCurrentLocked())return 2;
    if(g_msiNativeForegroundCyclePending)(void)msiNativeForegroundPollCycleLocked();
    if(g_msiNativeForegroundCyclePending || s.cycleProcess || s.nativeRefreshWriter)return 1;
    if(!s.cycleAccepted || s.helperExitCode!=0)return 2;
    if(!s.postHideTerminalTick){
        s.postHideTerminalTick=GetTickCount64();s.postHideBaselineSequence=msiPostHideLatestSourceLocked().sequence;
        xinputSlotsMarkDiscoveryDirty();xinputSlotsRequestIdentityReprobe(0xFu,"gpd-post-hide-cycle-returned");
        g_xinputPreTargetBoundaryScanned.store(false,std::memory_order_relaxed);
        g_xinputSlotFullScanEpochStart.store(g_xinputTopologyEpoch.load(std::memory_order_acquire),std::memory_order_release);
        g_xinputSlotFullScanOnce.store(true,std::memory_order_relaxed);
        msiNativeForegroundReceipt("post-hide-source-wait","same-R3;newer-source-read-required");return 1;
    }
    if(!s.postHideReadmitted)return 1;
    const auto topology=g_xinputTopologyEpoch.load(std::memory_order_acquire);
    if(s.postHideValidatedTopology!=topology){
        if(!msiPostHideRootStartedLocked()){++s.postHideWait.rootWait;return 1;}
        s.postHideValidatedTopology=topology;
    }
    const auto source=msiPostHideLatestSourceLocked();
    if(source.route!=ymcc::input::recoveryHealth::Route::XInput || !source.live || !source.stable ||
        !source.incarnation || !source.continuity || source.continuity==(std::numeric_limits<uint64_t>::max)() ||
        source.sequence<=s.postHideBaselineSequence || source.started<s.postHideSourceAfterTick ||
        source.identity!=g_xinputSlotIdentityEpoch.load(std::memory_order_acquire) ||
        !ymcc::input::recoveryHealth::fresh(source,GetTickCount64(),s.power,topology)){
        ++s.postHideWait.freshWait;return 1;
    }
    if(!msiPostHideContextCurrentLocked())return 2;
    msiNativeForegroundReceipt("post-hide-source-returned","new-current-source-read;external-visibility-unverified");
    msiNativeForegroundClearLeaseLocked();return s.active?2:0;
}

// An already-owned writer survives temporary loss of the model/profile result.
// Poll only that owner, even when new OEM activation is no longer permitted.
static bool msiPostHideMaintainOwner(const char* reason,bool exiting=false) {
    if(!g_postHideCycleOwned.load(std::memory_order_acquire))return false;
    std::unique_lock<InputHostMutex> hostLock(g_inputHostMx,std::try_to_lock);if(!hostLock.owns_lock())return true;
    std::unique_lock leaseLock(g_msiNativeForegroundMx,std::try_to_lock);if(!leaseLock.owns_lock())return true;
    auto& state=g_msiNativeForegroundLease;
    if(!state.postHideCycle){g_postHideCycleOwned.store(false,std::memory_order_release);return false;}
    if(exiting){state.postHideAborted=true;state.deferredVirtualWork.clear();}
    if(g_msiNativeForegroundCyclePending)(void)msiNativeForegroundPollCycleLocked();
    if(exiting || !msiPostHideContextCurrentLocked())(void)msiPostHideCleanupLocked(reason);
    return true;
}

// At most 32 boundary records per process, using only the transition's own read.
static uint64_t g_msiNativeOffFilterAuditEdge=0;
static unsigned g_msiNativeOffFilterAuditReads=0;
static void msiNativeForegroundReadOnlyFilterAuditLocked(const ymcc::msi::NativeForegroundFacts& f,
        const char* phase,const HidHideVisibilitySnapshot& snapshot,bool queryOk) noexcept {
    if(!f.knownBoard || !f.nativeChoice || f.virtualEnabled || !domainLogEnabled("virtual") ||
        f.edge==0 || f.edge==g_msiNativeOffFilterAuditEdge || g_msiNativeOffFilterAuditReads>=32)return;
    g_msiNativeOffFilterAuditEdge=f.edge;++g_msiNativeOffFilterAuditReads;
    try {
        const bool read=queryOk && snapshot.valid;
        json hidden=json::array();
        if(read)for(const auto& path:snapshot.hidden)hidden.push_back(W2U(path));
        const auto& lease=g_msiNativeForegroundLease;
        const json evidence = {
            {"readOnly",true},{"phase",phase},{"uiOwned",f.uiOwned},{"edge",f.edge},{"powerGeneration",f.currentPower},
            {"snapshotRead",read},{"cloakOn",read?json(snapshot.cloaking):json(nullptr)},
            {"inverseState",read?json(hidHideInverseApplicationListState(snapshot.inverseRaw)):json(nullptr)},
            {"ymccReaderExempt",read?json(hidHideContainsPath(snapshot.applications,W2U(hidHideCurrentModulePath()))):json(nullptr)},
            {"hiddenPaths",hidden},{"inheritedOwnership","unknown-do-not-adopt-or-clear"},
            {"nativeLeaseActive",lease.active},{"nativeOwnedPathCount",lease.owned.size()},
            {"borrowEnabled",ymcc::msi::kNativeForegroundHidHideBorrowEnabled},{"filterWrites",false},{"deviceRefresh",false},
            {"scope","configuration-only;not-current-Steam-handle-or-input-delivery"}};
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
        if(g_msiNativeForegroundTestIo.readOnlyAuditLog){g_msiNativeForegroundTestIo.readOnlyAuditLog(evidence);return;}
#endif
        appendDomainLog("virtual",nativeForegroundProfile()==ymcc::nativeForeground::Profile::Msi?"msi-native-off-filter-state":"native-off-filter-state",evidence);
    } catch (...) { /* diagnostics must not change return/cleanup decisions */ }
}

enum class NativeDesktopReturn { Normal, SourceFailed, OwnerRetired, StartupTopologyUnsettled };
static bool msiNativeForegroundStartupReturnScopeCurrent(ymcc::nativeForeground::Profile profile,
        uint64_t power,uint64_t suspend,uint64_t intent) {
    return nativeForegroundProfile()==profile && power==currentPowerGeneration() &&
        suspend==g_sharedPowerSuspendSerial.load(std::memory_order_acquire) &&
        intent==g_inputHostVirtualIntentRevision.load(std::memory_order_acquire) &&
        !g_realStickTest.virtualTargetEnabled && inputHostConfiguredPersona()=="disabled" &&
        inputHostTargetReturnHistorySettledLocked() &&
        !g_inputHostProcess && !g_inputHostPrepareMayHaveReachedHost && !g_hidHideVisibilityJournal.active &&
        !g_inputHostReleaseQuarantined && !g_psEndpointOwnership.retirementRequired() &&
        !msiForegroundIsolationBorrowBusy() && !g_externalPriorityVirtualSuspended &&
        !(g_externalPriorityPolicyEnabled && g_externalPrioritySourceMask.load(std::memory_order_acquire)) &&
        !g_shortcutRecordingActive && !physicalReleaseWindowActive() &&
        !g_msiNativeForegroundDesiredUi && !g_nativeDesktopMouseRequest.load(std::memory_order_acquire) &&
        !inputHostExitFenceRaised() && !g_exitRequested && !g_inputCaptureStop &&
        !g_inputHostPowerAdmissionRevoked && !g_msiNativeForegroundPowerHold && !g_sleepPowerDispatch.pendingSuspend() &&
        g_powerLifecycle.load(std::memory_order_acquire)==PowerLifecycle::Ready;
}
static bool msiNativeForegroundStartupReturnCurrentLocked() {
    const auto& s=g_msiNativeForegroundLease;
    return s.startupReturnDeadline && msiNativeForegroundRetryTick()<s.startupReturnDeadline &&
        msiNativeForegroundStartupReturnScopeCurrent(s.profile,s.power,s.suspendSerial,s.startupReturnIntent);
}
static bool msiNativeForegroundParkStartupReturnLocked(const char* reason) {
    auto& s=g_msiNativeForegroundLease;
    const auto* record=s.nativeVisibilitySession?s.nativeVisibilitySession->record():nullptr;
    if(!s.startupReturnWaitingForRoot || s.cycleIssued || !record || !ymcc::nativeRefreshWriter::startupRefreshOnly(*record) ||
        record->nativeVisibility->transactionId!=s.nativeVisibilityTransaction || record->nativeVisibility->physicalRoot!=s.root ||
        msiNativeForegroundRetryTick()>=s.startupReturnLateUntil || g_nativeStartupReturnPending ||
        !msiNativeForegroundStartupReturnScopeCurrent(s.profile,s.power,s.suspendSerial,s.startupReturnIntent))return false;
    NativeStartupReturnPending pending{s.nativeVisibilityTransaction,s.root,s.locations,s.profile,record->revision,
        s.power,s.suspendSerial,s.startupReturnIntent,s.startupReturnedOffTicket};
    const auto until=s.startupReturnLateUntil,topology=s.startupReturnTopology;
    try{msiNativeForegroundReceipt("startup-return-refresh-parked",reason);}catch(...){}
    msiNativeForegroundClearLeaseLocked(true);
    if(s.active)return false;
    g_nativeStartupReturnPending.emplace(std::move(pending));
    g_nativeStartupReturnTopology.store(topology,std::memory_order_release);
    g_nativeStartupReturnQuietProbeAt.store(msiNativeForegroundRetryTick()+kNativeStartupReturnQuietProbeMs,
        std::memory_order_release);
    g_nativeStartupReturnUntil.store(until,std::memory_order_release);
    return true;
}
static bool msiNativeForegroundStartupReturnStepLocked(bool exiting=false) {
    auto& s=g_msiNativeForegroundLease;
    if(g_msiNativeForegroundCyclePending && msiNativeForegroundPollCycleLocked()<0)return false;
    if(s.cycleProcess || s.nativeRefreshWriter)return false;
    const auto finish=[&](const char* result){
        try{msiNativeForegroundReceipt("startup-return-refresh-ended",result);}catch(...){}
        const auto* record=s.nativeVisibilitySession?s.nativeVisibilitySession->record():nullptr;
        const bool retain=!s.cycleIssued && record && ymcc::nativeRefreshWriter::startupRefreshOnly(*record);
        msiNativeForegroundClearLeaseLocked(retain);return !s.active;
    };
    // A terminal writer is never replayed, even if its device result is unknown.
    if(s.cycleIssued)return finish(s.cycleAccepted?"exact-xusb-helper-completed":"exact-xusb-helper-failed");
    if(exiting)return finish("startup-repair-context-retired");
    const auto now=msiNativeForegroundRetryTick();
    if(now>=s.startupReturnDeadline)return msiNativeForegroundParkStartupReturnLocked("startup-repair-window-expired") ||
        finish("startup-repair-window-expired");
    if(!msiNativeForegroundStartupReturnCurrentLocked())return finish("startup-repair-context-retired");
    if(s.startupReturnRetryAt && now<s.startupReturnRetryAt)return false;
    // Only read-only readiness is retried; a dispatched helper is always
    // observed to terminal on its original handle above.
    s.startupReturnTopology=g_hidResolveCacheGeneration.load(std::memory_order_acquire);
    const auto recheck=[&](const char* reason,bool waitingForRoot=false){
        s.startupReturnWaitingForRoot=waitingForRoot;
        const auto ended=[&]{return msiNativeForegroundParkStartupReturnLocked(reason) || finish(reason);};
        static constexpr ULONGLONG delays[]{250,500,1000,1000,1000};
        if(s.startupReturnRechecks<std::size(delays) && msiNativeForegroundStartupReturnCurrentLocked()){
            const auto due=msiNativeForegroundRetryTick()+delays[s.startupReturnRechecks];
            if(due>=s.startupReturnDeadline)return ended();
            s.startupReturnRetryAt=due;++s.startupReturnRechecks;
            g_nativeForegroundReturnRetryDue.store(s.startupReturnRetryAt,std::memory_order_release);
            try{appendNativeLifecycleLog("native-foreground-isolation",{
                {"phase","startup-return-refresh-wait"},{"reason",reason},{"transactionId",s.nativeVisibilityTransaction},
                {"sourceRoot",s.root},{"powerGeneration",s.power},{"recheck",s.startupReturnRechecks},
                {"dueTick",due},{"deadlineTick",s.startupReturnDeadline},{"deviceRefreshIssued",false}});}catch(...){}
            return false;
        }
        return ended();
    };
    if(msiNativeForegroundStartupVirtualWorkHasPriorityLocked())return recheck("startup-virtual-work-has-priority");
    if(!g_inputReady || !hardwareWriteAllowed())return recheck("startup-hardware-not-ready");
    const auto locations=msiForegroundIsolationLocations(s.root);
    if(locations.empty())return recheck("same-root-location-not-ready",true);
    if(!ymcc::msi::samePhysicalLocation(s.locations,locations))return finish("recorded-location-changed");
    std::vector<NativeForegroundRefreshTarget> targets;
    unsigned xusbCount=0;
    if(!nativeForegroundBuildLeafPlan(s.root,targets,xusbCount) || !msiPostHideRootStartedFor(s.root,s.locations))
        return recheck("same-root-inventory-not-ready",true);
    const auto target=std::find_if(targets.begin(),targets.end(),[&](const auto& item){
        return item.xusb && _stricmp(item.source.deviceInstanceId.c_str(),s.root.c_str())==0;
    });
    if(xusbCount!=1 || target==targets.end())return finish("exact-xusb-root-unproven");
    HidHideVisibilitySnapshot snapshot;
    if(!msiNativeForegroundSnapshot(snapshot,nullptr,s.startupReturnDeadline) || !snapshot.valid)
        return recheck("startup-visibility-read-not-ready");
    if(hidHideInverseApplicationListState(snapshot.inverseRaw)!="off" ||
        std::any_of(targets.begin(),targets.end(),[&](const auto& item){
            return hidHideContainsPath(snapshot.hidden,item.source.deviceInstanceId);
        }))return finish("current-visibility-not-returned");
    if(!msiNativeForegroundStartupReturnCurrentLocked())return finish("startup-repair-context-retired");
    if(!msiPostHideRootStartedFor(s.root,s.locations))return recheck("same-root-not-started-after-visibility-read",true);
    g_nativeForegroundReturnRetryDue.store(0,std::memory_order_release);
    const int progress=msiNativeForegroundCycleLocked(true,&target->source,true);
    if(progress==1 || g_msiNativeForegroundCyclePending)return false;
    return finish(progress==0?"exact-xusb-helper-completed":"exact-xusb-helper-not-completed");
}
// Called after exact cold configuration return, with both owner locks held.
static bool msiNativeForegroundAdoptStartupReturnLocked(const ymcc::nativeRefreshWriter::Visibility& duty,
        const std::shared_ptr<ymcc::nativeRefreshWriter::Session>& session,uint64_t power,uint64_t intent,
        uint64_t returnedOffTicket=0,ULONGLONG lateUntil=0) {
    auto& s=g_msiNativeForegroundLease;
    if(s.active || s.cycleProcess || s.nativeRefreshWriter || s.nativeVisibilitySession ||
        g_msiNativeForegroundCyclePending || !nativeForegroundRootCandidate(duty.physicalRoot))return false;
    std::vector<std::wstring> locations;
    for(const auto& location:duty.locationPaths)locations.push_back(U2W(location));
    if(locations.empty())return false;
    s.root=duty.physicalRoot;s.locations=std::move(locations);
    s.power=power;s.suspendSerial=g_sharedPowerSuspendSerial.load(std::memory_order_acquire);
    const auto now=msiNativeForegroundRetryTick();
    s.startupReturnIntent=intent;s.startupReturnDeadline=lateUntil?(std::min)(now+4000,lateUntil):now+4000;
    s.startupReturnLateUntil=lateUntil?lateUntil:now+30000;
    s.startupReturnedOffTicket=returnedOffTicket;
    s.profile=nativeForegroundProfile();s.nativeVisibilitySession=session;
    s.nativeVisibilityTransaction=duty.transactionId;
    s.configurationReturned=true;s.restorePending=true;s.active=true;
    try{(void)msiNativeForegroundStartupReturnStepLocked();}
    catch(...){msiNativeForegroundClearLeaseLocked(!s.cycleIssued && ymcc::nativeRefreshWriter::startupRefreshOnly(*session->record()));}
    return true;
}
// A topology invalidation is a wake hint, not a readiness receipt. The bounded
// quiet probe also covers a notice that arrived before PnP or the store was ready.
// Keep neither the native lease nor the writer file between parked observations.
static void msiNativeForegroundMaintainParkedStartupReturn() {
    const auto until=g_nativeStartupReturnUntil.load(std::memory_order_acquire);
    if(!until)return;
    const auto now=msiNativeForegroundRetryTick();
    const auto topology=g_hidResolveCacheGeneration.load(std::memory_order_acquire);
    const bool topologyChanged=topology!=g_nativeStartupReturnTopology.load(std::memory_order_acquire);
    if(now<until && !topologyChanged && now<g_nativeStartupReturnQuietProbeAt.load(std::memory_order_acquire))return;
    std::unique_lock<InputHostMutex> host(g_inputHostMx,std::try_to_lock);
    if(!host.owns_lock())return;
    std::unique_lock lease(g_msiNativeForegroundMx,std::try_to_lock);
    if(!lease.owns_lock() || !g_nativeStartupReturnPending)return;
    const auto& pending=*g_nativeStartupReturnPending;
    const auto retire=[&](const char* reason){
        try{appendNativeLifecycleLog("native-foreground-isolation",{{"phase","startup-return-refresh-park-ended"},
            {"reason",reason},{"transactionId",pending.transaction},{"sourceRoot",pending.root},
            {"powerGeneration",pending.power},{"deviceRefreshIssued",false}});}catch(...){}
        g_nativeStartupReturnPending.reset();
        g_nativeStartupReturnQuietProbeAt.store(0,std::memory_order_release);
        g_nativeStartupReturnUntil.store(0,std::memory_order_release);
    };
    const auto current=[&]{return msiNativeForegroundStartupReturnScopeCurrent(
        pending.profile,pending.power,pending.suspend,pending.intent);};
    if(!current()){retire("parked-startup-context-retired");return;}
    if(now>=until){retire("parked-startup-window-expired");return;}
    const auto& s=g_msiNativeForegroundLease;
    if(s.active || s.cycleProcess || s.nativeRefreshWriter || s.nativeVisibilitySession || g_msiNativeForegroundCyclePending){
        retire("parked-startup-owner-changed");return;
    }
    if(now<pending.nextProbe)return;
    g_nativeStartupReturnPending->nextProbe=now+250;
    g_nativeStartupReturnQuietProbeAt.store(now+kNativeStartupReturnQuietProbeMs,std::memory_order_release);
    g_nativeStartupReturnTopology.store(topology,std::memory_order_release);
    if(!g_inputReady || !hardwareWriteAllowed() || g_inputHostVirtualIntentWriters)return;
    if(!msiPostHideRootStartedFor(pending.root,pending.locations) || !current())return;
    using namespace ymcc::nativeRefreshWriter;
    auto session=std::shared_ptr<Session>(new Session(Session::open(nativeRefreshWriterRecordPath(),inputHostTargetReturnMachineBinding())));
    if(!session->ready())return;
    const auto* record=session->record();
    if(record->revision!=pending.revision || !startupRefreshOnly(*record) ||
        record->nativeVisibility->transactionId!=pending.transaction || record->nativeVisibility->physicalRoot!=pending.root){
        retire("parked-startup-record-changed");return;
    }
    if(!current() || msiNativeForegroundRetryTick()>=until)return;
    const auto power=pending.power,intent=pending.intent,offTicket=pending.offTicket;
    retire(topologyChanged?"same-recorded-root-started":"same-recorded-root-started-on-quiet-probe");
    (void)msiNativeForegroundAdoptStartupReturnLocked(*record->nativeVisibility,session,power,intent,offTicket,until);
}
// Called only after exact configuration return and the existing same-location
// check. This releases the old UI lease, not a refresh success or an input claim.
static std::optional<bool> msiNativeForegroundSummonHandoffLocked(bool exitOwner) {
    auto& s=g_msiNativeForegroundLease;
    if(exitOwner || s.summonMouseRoute.empty() || s.desktopMouse || s.summonRefreshUncertain || !s.configurationReturned ||
       s.profile!=ymcc::nativeForeground::Profile::Gpd || nativeForegroundProfile()!=s.profile || !nativeDesktopMouseSupported() ||
       !s.deferredVirtualWork.empty() || inputHostExitFenceRaised() || g_exitRequested.load(std::memory_order_acquire) ||
       g_sleepPowerDispatch.pendingSuspend())return {};
    const auto request=g_nativeDesktopMouseRequest.load(std::memory_order_acquire);
    using R=NativeDesktopMouseRequest;
    if(!request || request->visibilityStarted.load(std::memory_order_acquire) || request->power!=s.power ||
       request->suspend!=s.suspendSerial || request->route.empty() ||
       _wcsicmp(request->route.c_str(),s.summonMouseRoute.c_str())!=0 || !nativeDesktopMouseRequestMatches(*request))return {};
    const auto pending=request->input.load(std::memory_order_acquire);
    if(pending!=0){
        if(pending!=-1)return {};
        // Fail publishes input=-1 before its timeout flag. At the deadline,
        // an in-flight failure must not force another inverse helper. The old
        // request still needs the actual timeout flag to submit a successor.
        if(!(request->reconnect.load(std::memory_order_acquire)&R::kColdTimeout)){
            const auto now=GetTickCount64();
            if(now<request->started || now-request->started<R::kStartupTimeoutMs)return {};
        }
    }
    if(!msiNativeForegroundSummonTerminalVeto(s) || !hardwareWriteAllowed() || !g_inputReady.load(std::memory_order_acquire) ||
       g_msiNativeForegroundPowerHold.load(std::memory_order_acquire) || g_inputHostProcess || g_hidHideVisibilityJournal.active ||
       g_inputHostReleaseQuarantined || !inputHostTargetReturnHistorySettledLocked() || g_realStickTest.virtualTargetEnabled ||
       inputHostConfiguredPersona()!="disabled" || msiNativeForegroundVirtualWorkHasPriority() ||
       msiForegroundIsolationBorrowBusy() || msiNativeForegroundUiEligible() ||
       (g_nativeDesktopMouseVisibilityEpoch.load(std::memory_order_seq_cst)&1))return {};
    // ClearLease reoffers an unexpired successor on its original deadline.
    // Publish return even if that request is still pending: if its deadline
    // is crossed while queued, the existing failure wake can consume this
    // proof. If failure published first, wake policy here instead.
    const auto retiredEdge=s.edge;
    msiNativeForegroundClearLeaseLocked();
    if(s.active)return false;
    const bool marked=g_nativeDesktopMouseRequest.load(std::memory_order_acquire)==request &&
        !request->visibilityStarted.load(std::memory_order_acquire) && nativeDesktopMouseRequestMatches(*request);
    bool coldRetry=false;
    if(marked){
        const auto flags=request->reconnect.fetch_or(R::kLeaseReturned|R::kSummonReturnHandoff,std::memory_order_acq_rel);
        coldRetry=(flags&R::kColdTimeout)!=0;
        if(coldRetry)nativeDesktopMouseInputChanged();
    }
    try{appendNativeLifecycleLog("desktop-mouse-summon-recovery",{{"stage","config-handoff"},
        {"reason","retired-hid-disable-veto"},{"isolationEdge",retiredEdge},{"requestStartedTick",request->started},
        {"powerGeneration",request->power},{"suspendSerial",request->suspend},{"returnMarked",marked},
        {"coldTimeoutAlreadyPublished",coldRetry}});}catch(...){}
    return true;
}

static bool msiNativeForegroundRestoreLocked(const char* reason,bool exitOwner=false,
        NativeDesktopReturn desktopReturn=NativeDesktopReturn::Normal,
        const ymcc::msi::NativeForegroundFacts* auditFacts=nullptr) {
    controllerIsolationHidWithdrawPermit();
    if(g_msiNativeForegroundLease.coldReturnCycle)return msiColdReturnCleanupLocked(reason);
    if(g_msiNativeForegroundLease.postHideCycle)return msiPostHideCleanupLocked(reason);
    auto& s=g_msiNativeForegroundLease;
    if(!s.active)return true;
    if(s.startupReturnDeadline)return msiNativeForegroundStartupReturnStepLocked(exitOwner);
    if(!s.restorePending && !s.cycleForRestore && !exitOwner && desktopReturn==NativeDesktopReturn::Normal &&
       s.desktopMouse && s.desktopMouse->mode==1 &&
       (s.profile==ymcc::nativeForeground::Profile::Gpd ||
        (s.profile==ymcc::nativeForeground::Profile::Msi && !s.desktopMouse->externalLoan)) &&
       !s.desktopMouse->refreshVetoRetrySpent && s.desktopMouse->reader.empty() &&
       s.desktopMouse->input.load(std::memory_order_acquire)==0 &&
       s.desktopMouse->visibilityStarted.load(std::memory_order_acquire) &&
       g_nativeDesktopMouseRequest.load(std::memory_order_acquire)==s.desktopMouse)
        s.desktopStartupVetoEligible=true;
    // The hide helper can finish after the provider has been revoked. Preserve
    // the cold request's eligibility until its original hide receipt arrives.
    if(s.desktopStartupVetoEligible && !s.desktopStartupRefreshVeto && !s.cycleForRestore && !exitOwner &&
       !g_msiNativeForegroundCyclePending.load(std::memory_order_acquire) && s.desktopMouse &&
       g_nativeDesktopMouseRequest.load(std::memory_order_acquire)==s.desktopMouse &&
       nativeDesktopMouseRequestSamePower(*s.desktopMouse) && nativeDesktopMouseRequestMatches(*s.desktopMouse) &&
       !inputHostExitFenceRaised() && !g_exitRequested.load(std::memory_order_acquire) &&
       !g_sleepPowerDispatch.pendingSuspend() && !g_msiNativeForegroundPowerHold.load(std::memory_order_acquire) &&
       g_powerLifecycle.load(std::memory_order_acquire)==PowerLifecycle::Ready){
        // Claw's physical-root helper returns 5 if the location disappeared
        // before CyclePort. Never accept it as a refresh. Only a successful
        // inverse cycle may offer one new, fully checked same-route request.
        s.desktopStartupRefreshVeto=s.profile==ymcc::nativeForeground::Profile::Msi ?
            s.cycleIssued && !s.cycleAccepted && !s.cycleProcess && !s.nativeRefreshWriter &&
            s.helperExitQuerySucceeded && s.helperExitCode==5 && s.helperGameTarget.empty() &&
            !s.helperXusbTarget && !s.desktopMouse->refreshedAt.load(std::memory_order_acquire) :
            msiNativeForegroundSummonTerminalVeto(s);
        s.desktopStartupVetoEligible=false;
    }
    if(!s.restorePending && !s.cycleForRestore && !exitOwner && desktopReturn!=NativeDesktopReturn::SourceFailed &&
       s.profile==ymcc::nativeForeground::Profile::Gpd && s.desktopMouse && s.desktopMouse->reader.empty()){
        const auto& request=*s.desktopMouse;
        const auto proofUntil=request.startupProofUntil.load(std::memory_order_acquire);
        const auto input=request.input.load(std::memory_order_acquire);
        const bool proofExpired=proofUntil && GetTickCount64()>=proofUntil;
        const bool topologyUnsettled=desktopReturn==NativeDesktopReturn::StartupTopologyUnsettled &&
            input==0 && request.visibilityStarted.load(std::memory_order_acquire);
        s.desktopStartupProofTimedOut=(proofExpired || topologyUnsettled) && !request.refreshVetoRetrySpent &&
            (input==0 || input==-1) && !request.refreshedAt.load(std::memory_order_acquire) &&
            g_nativeDesktopMouseRequest.load(std::memory_order_acquire)==s.desktopMouse &&
            nativeDesktopMouseRequestSamePower(request) && nativeDesktopMouseRequestMatches(request) &&
            !inputHostExitFenceRaised() && !g_exitRequested && !g_sleepPowerDispatch.pendingSuspend() &&
            !g_msiNativeForegroundPowerHold && g_powerLifecycle.load(std::memory_order_acquire)==PowerLifecycle::Ready;
    }
    s.restorePending=true;
    if(s.desktopMouse){
        using namespace ymcc::mousePolicy;
        if(!s.desktopReturnPlanRetryDue)g_desktopRefreshProofDue.store(0,std::memory_order_release);
        if(exitOwner || inputHostExitFenceRaised() || g_exitRequested.load(std::memory_order_acquire))
            s.deferredVirtualWork.clear();
        auto& input=s.desktopMouse->input;
        const bool forceReturn=exitOwner ||
            s.power!=currentPowerGeneration() || s.suspendSerial!=g_sharedPowerSuspendSerial.load(std::memory_order_acquire) ||
            g_msiNativeForegroundPowerHold.load(std::memory_order_acquire) || g_sleepPowerDispatch.pendingSuspend() ||
            g_powerLifecycle.load(std::memory_order_acquire)!=PowerLifecycle::Ready;
        // Claim and revoke the same atomic. If launch won, only the provider
        // worker may confirm stop; never take its lock or wait for it here.
        auto prior=input.load(std::memory_order_acquire);
        for(;;){
            const bool retireUnclaimed=desktopReturn==NativeDesktopReturn::OwnerRetired && !forceReturn &&
                (prior==0 || prior==NativeDesktopMouseRequest::kFresh) && nativeDesktopMouseRequestCurrent(*s.desktopMouse);
            const int next=!forceReturn && (prior==NativeDesktopMouseRequest::kOutputClaimed ||
                exclusiveProviderStopping(prior))?
                (desktopReturn==NativeDesktopReturn::SourceFailed || prior==ExclusiveInputStopping?ExclusiveInputStopping:ExclusiveInputYielding):-1;
            if(!input.compare_exchange_weak(prior,next,std::memory_order_acq_rel))continue;
            if(retireUnclaimed){
                // No output to stop. Drop only the old request, not its lease:
                // the same writer still owns the configuration and port return.
                auto expected=s.desktopMouse;
                if(g_nativeDesktopMouseRequest.compare_exchange_strong(expected,{},std::memory_order_seq_cst))
                    g_msiNativeForegroundEdge.fetch_add(1,std::memory_order_acq_rel);
            }
            if(prior!=next)nativeDesktopMouseInputChanged();
            if(exclusiveProviderStopping(next)){
                if(prior!=next)msiNativeForegroundReceipt("restore-wait","desktop-mouse-provider-stop-pending");
                return false;
            }
            break;
        }
        g_nativeDesktopMouseRefreshed.store({},std::memory_order_release);
    }
    g_msiNativeForegroundWatchGameSources=0;
    s.pendingGameSources.clear();
    if(s.gameSourceRecheck){
        s.gameSourceRecheck.reset();s.gameSourceRecheckUntil=0;
        g_msiNativeForegroundSourceSettleDue.store(0,std::memory_order_release);
    }
    if(!s.configurationReturned && !s.desktopMouse && s.profile==ymcc::nativeForeground::Profile::Gpd &&
        s.nativeVisibilitySession && s.owned.empty() && !s.cloakChanged && !s.cycleIssued && !s.cycleProcess &&
        !s.nativeRefreshWriter && !g_msiNativeForegroundCyclePending &&
        msiNativeForegroundOnlyReserved(s.nativeVisibilitySession->record())){
        if(!msiNativeForegroundSettleVisibility(nullptr)){
            msiNativeForegroundReceipt("restore-failed","durable-unissued-reservation-settlement-pending");return false;
        }
        msiNativeForegroundReceipt("restored-config","native-visibility-not-issued");
        msiNativeForegroundClearLeaseLocked();return !s.active;
    }
    if(!s.configurationReturned){
        try{msiNativeForegroundReceipt("before-return","native-input-before-visibility-return");}catch(...){}
        // Durable issued paths are authoritative even if allocation/exception
        // interrupted the local owned-vector update after the write-ahead mark.
        if(s.nativeVisibilitySession && s.nativeVisibilitySession->record()->nativeVisibility)
            for(const auto& path:s.nativeVisibilitySession->record()->nativeVisibility->paths)
                if(path.phase==ymcc::nativeRefreshWriter::VisibilityPathPhase::MayHaveIssued && !hidHideContainsPath(s.owned,path.instanceId))
                    s.owned.push_back(U2W(path.instanceId));
        HidHideVisibilitySnapshot before;
        const bool beforeRead=msiNativeForegroundSnapshot(before) && before.valid;
        if(auditFacts)msiNativeForegroundReadOnlyFilterAuditLocked(*auditFacts,"before-return",before,beforeRead);
        if(!beforeRead && s.profile!=ymcc::nativeForeground::Profile::Msi){msiNativeForegroundReceipt("restore-failed","visibility-query-failed");return false;}
        bool ok=true;
        for(const auto& path:s.owned)if(!beforeRead || hidHideContainsPath(before.hidden,W2U(path)))
            ok=msiNativeForegroundVisibility(path,false) && ok;
        HidHideVisibilitySnapshot after;
        if(!ok || !msiNativeForegroundSnapshot(after) || !after.valid){msiNativeForegroundReceipt("restore-failed","unhide-or-readback-failed");return false;}
        for(const auto& path:s.owned)if(hidHideContainsPath(after.hidden,W2U(path))){msiNativeForegroundReceipt("restore-failed","own-path-still-hidden");return false;}
        bool cloakRestored=false;
        if(s.cloakChanged){
            auto normalize=[](std::vector<std::wstring> list){std::sort(list.begin(),list.end());return list;};
            if(normalize(after.hidden)==normalize(s.before.hidden) && normalize(after.applications)==normalize(s.before.applications)){
                if(!msiNativeForegroundCloak(s.before.cloaking)){msiNativeForegroundReceipt("restore-failed","cloak-restore-failed");return false;}
                cloakRestored=true;
            }else msiNativeForegroundReceipt("cloak-retained","third-party-state-changed");
        }
        HidHideVisibilitySnapshot returned;
        if(!msiNativeForegroundSnapshot(returned) || !returned.valid){msiNativeForegroundReceipt("restore-failed","final-readback-failed");return false;}
        for(const auto& path:s.owned)if(hidHideContainsPath(returned.hidden,W2U(path))){msiNativeForegroundReceipt("restore-failed","returned-path-hidden-again");return false;}
        if(cloakRestored && returned.cloaking!=s.before.cloaking){msiNativeForegroundReceipt("restore-failed","cloak-readback-mismatch");return false;}
        s.diagnosticReturnConfiguration=msiNativeForegroundConfigurationEvidence(returned,
            s.diagnosticSelectedPaths,s.diagnosticSelectedPathsComplete,s.owned);
        if(!msiNativeForegroundDurableReturn(returned)){
            msiNativeForegroundReceipt("restore-failed","durable-visibility-settlement-pending");return false;
        }
        s.configurationReturned=true;
        g_nativeForegroundReturnRetryDue.store(0,std::memory_order_release);
        if(s.desktopMouse){
            nativeDesktopMouseEndVisibilityLocked(*s.desktopMouse);
        }
        msiNativeForegroundReceipt("config-returned",reason);
        // RC73XA 224233: an inverse USB cycle cannot clear an inherited MI05.
        // It only disconnects the last local reader. Keep entry isolation for
        // existing open handles; skip ONLY the inverse of a proven no-op.
        if(s.inheritedAllyGameOnly && s.owned.empty() && !s.cloakChanged && !s.nativeVisibilitySession &&
           !s.cycleForRestore && !s.refreshFailed && !s.refreshSeriesActive && s.gameSourceAttempts.empty() &&
           !s.nativeRefreshWriter && !s.cycleProcess && !s.syntheticCycle && !g_msiNativeForegroundCyclePending &&
           (!s.cycleIssued || s.cycleAccepted) && s.deferredVirtualWork.empty() && !s.virtualHandoffHeld){
            const auto unchanged=[&](const HidHideVisibilitySnapshot& read){
                return hidHideInverseApplicationListState(read.inverseRaw)=="off" && hidHideSnapshotEquals(s.before,read);
            };
            if(unchanged(before) && unchanged(after) && unchanged(returned)){
                msiNativeForegroundReceipt("restored-config","inherited-ally-game-still-hidden-no-inverse-refresh");
                msiNativeForegroundClearLeaseLocked();return !s.active;
            }
        }
    }
    // Configuration can be returned during a live helper, including exit and
    // suspend. Never keep our hidden entries stranded just because it is slow.
    // But no replacement helper/target is allowed until this SAME handle ends.
    if(g_msiNativeForegroundCyclePending.load(std::memory_order_acquire)){
        msiNativeForegroundReceipt("restore-wait","same-cycle-helper-still-live");return false;
    }

    if(s.desktopMouse && !s.desktopMouse->visibilityStarted.load(std::memory_order_acquire)){
        msiNativeForegroundReceipt("restored-config","desktop-visibility-not-issued");
        msiNativeForegroundClearLeaseLocked();return !s.active;
    }

    if(s.cycleForRestore && s.cycleIssued && s.cycleAccepted && !s.refreshSeriesActive){
        msiNativeForegroundReceipt("restored",reason);msiNativeForegroundClearLeaseLocked();return true;
    }
    if(s.power!=currentPowerGeneration() || s.suspendSerial!=g_sharedPowerSuspendSerial.load(std::memory_order_acquire) ||
        g_msiNativeForegroundPowerHold.load(std::memory_order_acquire) ||
        g_powerLifecycle.load(std::memory_order_acquire)!=PowerLifecycle::Ready){
        msiNativeForegroundReceipt("restored-config","no-port-refresh-during-power-transition");
        msiNativeForegroundClearLeaseLocked();return !s.active;
    }
    const auto observedTopology=g_xinputTopologyEpoch.load(std::memory_order_acquire);
    const auto edge=g_msiNativeForegroundEdge.load(std::memory_order_acquire);
    const bool terminalReturnHeld=s.desktopMouse && s.refreshFailed && s.cycleForRestore && s.cycleIssued &&
        !s.cycleAccepted && !s.nativeRefreshWriter && !s.cycleProcess &&
        (s.refreshAttemptEdge==edge || (s.desktopReturnVetoRetrySpent && s.refreshSeriesActive));
    // The terminal attempt already consumed this edge. Reuse the location check
    // only while its topology is still current. Power and virtual work retain
    // their normal return path.
    const bool cacheTerminalReturn=terminalReturnHeld && !exitOwner && !inputHostExitFenceRaised() &&
        !g_sleepPowerDispatch.pendingSuspend() && s.deferredVirtualWork.empty();
    if(cacheTerminalReturn && s.desktopTerminalReturnTopology==observedTopology)return false;
    const auto current=msiForegroundIsolationLocations(s.root);
    if(!ymcc::msi::samePhysicalLocation(s.locations,current)){
        s.desktopRootRebind=s.profile==ymcc::nativeForeground::Profile::Gpd&&s.desktopMouse&&
            !exitOwner&&!inputHostExitFenceRaised()&&!g_exitRequested&&!g_sleepPowerDispatch.pendingSuspend()&&
            !(g_nativeDesktopMouseVisibilityEpoch.load(std::memory_order_seq_cst)&1);
        msiNativeForegroundReceipt("restored-old-config","old-root-no-longer-current");
        msiNativeForegroundClearLeaseLocked();
        if(s.active)s.desktopRootRebind=false;
        return !s.active;
    }
    if(cacheTerminalReturn)s.desktopTerminalReturnTopology=observedTopology;
    else s.desktopTerminalReturnTopology.reset();
    // The original native helper is truly retired and our exact configuration
    // was read back returned above. A CURRENT virtual request is the next owner;
    // do not create an inverse native HID/XUSB writer in front of that request.
    // OFF/expired intents and unproven enable debt retain the original restore.
    if(s.configurationReturned && !s.virtualContinuationEnded && !s.deferredVirtualWork.empty() &&
        msiNativeForegroundGpdVirtualIntentCurrentLocked() &&
        msiNativeForegroundGpdTerminalGameWriterReturnedLocked() && !g_inputHostProcess &&
        !g_hidHideVisibilityJournal.active && !g_inputHostReleaseQuarantined){
        msiNativeForegroundReceipt("handoff-config-returned","current-virtual-request-no-inverse-native-refresh");
        msiNativeForegroundClearLeaseLocked();return !s.active;
    }
    // The exact live writer has now retired and our own configuration returned.
    // A still-current pre-Host observation is independent of the expired R3.
    // It may settle this old owner without issuing another inverse writer;
    // only the ordinary dispatcher/recovery may later admit a target.
    // Prior failed-series/Enable debt, OFF, unknown retirement and other OEMs
    // retain the existing return route. No old request is made valid again.
    if(s.profile==ymcc::nativeForeground::Profile::Gpd && s.configurationReturned && !s.refreshFailed &&
        !s.retiredNativeWriterAttempt.empty() && msiNativeForegroundGpdTerminalGameWriterReturnedLocked() &&
        !g_inputHostProcess && !g_hidHideVisibilityJournal.active && !g_inputHostReleaseQuarantined &&
        inputHostRuntimeRecoveryNativeWriterMayReturnLocked(s.retiredNativeWriterAttempt)){
        msiNativeForegroundReceipt("handoff-config-returned","exact-retired-writer-current-prehost-demand;old-period-unchanged");
        msiNativeForegroundClearLeaseLocked();return !s.active;
    }
    if(const auto handoff=msiNativeForegroundSummonHandoffLocked(exitOwner))return *handoff;
    // Win5: a game or YMCC can withdraw a cold mouse request while its first HID
    // helper is still running. A verified veto on that first target leaves
    // no device change to reverse. Never treat it as a successful refresh.
    if(!exitOwner && s.desktopMouse && s.configurationReturned && !s.cycleForRestore &&
       s.profile==ymcc::nativeForeground::Profile::Gpd && nativeDesktopMouseSupported() &&
       s.refreshSeriesActive && !s.refreshFailed && !s.refreshPlanForRestore && !s.desktopLateLeafSpent &&
       s.nextRefreshTarget==1 && !s.refreshTargets.empty() && !s.refreshTargets.front().xusb &&
       s.refreshTargets.front().source.deviceInstanceId==s.helperGameTarget &&
       (s.desktopMouse->mode==1 || s.desktopMouse->mode==2) && s.desktopMouse->reader.empty() &&
       s.desktopMouse->visibilityStarted.load(std::memory_order_acquire) &&
       !s.desktopMouse->refreshedAt.load(std::memory_order_acquire) &&
       s.desktopMouse->input.load(std::memory_order_acquire)==-1 &&
       g_nativeDesktopMouseRequest.load(std::memory_order_acquire)!=s.desktopMouse &&
       s.deferredVirtualWork.empty() && !g_sleepPowerDispatch.pendingSuspend() &&
       msiNativeForegroundSummonTerminalVeto(s)){
        msiNativeForegroundReceipt("restored-config",s.desktopMouse->mode==1?
            "withdrawn-auto-first-hid-disable-veto":"withdrawn-manual-first-hid-disable-veto");
        msiNativeForegroundClearLeaseLocked();
        return !s.active;
    }
    if(s.win5ExactRootRefresh() && !s.cycleIssued){
        msiNativeForegroundReceipt("restored-config","win5-fse-root-refresh-not-issued");
        msiNativeForegroundClearLeaseLocked();
        return !s.active;
    }
    const auto dispatchEdge=g_msiNativeForegroundEdge.load(std::memory_order_acquire);
    using ReturnReconnect=NativeDesktopMouseRequest::ReturnReconnect;
    const bool failedPlan=s.profile!=ymcc::nativeForeground::Profile::Msi && s.refreshFailed && s.refreshPlanForRestore;
    bool reconnectRetry=false;
    if(failedPlan && s.refreshPlanAttemptEdge==dispatchEdge){
        const auto& request=s.desktopMouse;
        if(!request)return false;
        const auto offer=request->returnReconnect.load(std::memory_order_acquire);
        if((offer!=ReturnReconnect::Offered && offer!=ReturnReconnect::Reofferable) ||
           exitOwner || inputHostExitFenceRaised() || g_exitRequested || g_sleepPowerDispatch.pendingSuspend() ||
           !hardwareWriteAllowed() || !g_inputReady || s.nativeRefreshWriter || s.cycleProcess)return false;
        if(s.cycleForRestore && s.cycleIssued && !s.cycleAccepted && s.refreshAttemptEdge==dispatchEdge)return false;
        if(!nativeDesktopMouseReturnReconnectCurrent(*request,false)){
            if(offer!=ReturnReconnect::Offered)return false;
            // No inventory attempt was made. Let the next publication wake this
            // owner, or pick it up here if it raced with rearming the offer.
            request->returnReconnect.exchange(ReturnReconnect::Reofferable,std::memory_order_acq_rel);
            if(!nativeDesktopMouseReturnReconnectCurrent(*request,true))return false;
        }
        if(msiNativeForegroundVirtualWorkHasPriority() || g_realStickTest.virtualTargetEnabled ||
           inputHostConfiguredPersona()!="disabled")return false;
        // A matching reconnect can repair only an unbuilt return plan. The
        // existing helper and configuration receipts still own completion.
        reconnectRetry=true;
    }
    if(s.cycleForRestore && s.cycleIssued && !s.cycleAccepted && s.refreshAttemptEdge==dispatchEdge){
        s.refreshFailed=true;return false; // no automatic retry on this consumed edge
    }
    const char* planBlocker=nullptr;
    const int cycle=hardwareWriteAllowed() && g_inputReady.load(std::memory_order_acquire)?
        nativeForegroundRefreshLocked(true,exitOwner,&planBlocker):MsiNativeForegroundLease::kPowerDeferred;
    if(cycle==MsiNativeForegroundLease::kPowerDeferred){
        if(!g_msiNativeForegroundWorkPowerDeferred.exchange(true,std::memory_order_acq_rel))
            msiNativeForegroundReceipt("restore-wait","public-power-refresh-not-admitted");
        return false;
    }
    if(reconnectRetry)s.desktopMouse->returnReconnect.store(ReturnReconnect::Spent,std::memory_order_release);
    if(cycle==1){
        if(s.desktopMouse && s.cycleForRestore && s.refreshSeriesActive && s.desktopReturnPlanRetryDue)
            s.desktopMouse->returnReconnect.store(ReturnReconnect::Spent,std::memory_order_release);
        // The terminal helper wake must continue the new plan, not re-enter
        // the failed-inventory gate with a spent reconnect offer.
        if(reconnectRetry && s.cycleForRestore && s.refreshSeriesActive)s.refreshFailed=false;
        msiNativeForegroundReceipt("restore-wait","port-refresh-pending");return false;
    }
    if(cycle!=0){
        s.refreshFailed=true;msiNativeForegroundReceipt("restore-refresh-unverified",reason,planBlocker);
        if(s.desktopMouse && s.profile==ymcc::nativeForeground::Profile::Gpd && s.desktopMouse->reader.empty() &&
           s.desktopReturnPlanRetryDue && planBlocker && !exitOwner && !s.nativeRefreshWriter && !s.cycleProcess &&
           (std::string_view(planBlocker)=="return-inventory-incomplete" || std::string_view(planBlocker)=="return-no-admitted-target") &&
           (s.desktopMouse->reconnect.load(std::memory_order_acquire)&NativeDesktopMouseRequest::kSourceDisconnected)){
            auto expected=ReturnReconnect::None;
            if(s.desktopMouse->returnReconnect.compare_exchange_strong(expected,ReturnReconnect::Waiting,std::memory_order_acq_rel))
                nativeDesktopMouseOfferReturnReconnect(); // the source may already have republished during the plan read
        }
        return false;
    }
    msiNativeForegroundReceipt("restored",reason);msiNativeForegroundClearLeaseLocked();return true;
}
// A terminal failed refresh is different from a live/unknown helper. Once our
// own config is proven returned, the existing virtual lifecycle may take over
// the device; it does its normal mode/target protocol, not an MSI replacement.
static bool msiNativeForegroundVirtualHandoffLocked() {
    auto& s=g_msiNativeForegroundLease;
    if(s.active && s.configurationReturned && s.refreshFailed && !g_msiNativeForegroundCyclePending){
        // The legacy handoff must not bypass the same GPD writer/enable guard
        // used by the current-request shortcut above. Other OEM return protocols
        // retain their original admission; no new refresh or budget is created.
        if(s.profile==ymcc::nativeForeground::Profile::Gpd &&
            !msiNativeForegroundGpdTerminalGameWriterReturnedLocked())return false;
        msiNativeForegroundReceipt("handoff-config-returned","physical-refresh-unverified-terminal-helper");
        msiNativeForegroundClearLeaseLocked();return !s.active;
    }
    return !s.active;
}
// VC-GPD-NATIVE-VIRTUAL-HANDOFF-20261025-R1.
// Native UI isolation and virtual hiding are consecutive owners of the SAME
// selected game paths. Returning configuration between them lets a consumer
// open a new physical handle before PREPARE. Preserve private configuration
// while the original helper retires; the normal virtual hide/readback is the
// only recipient. No root reset, replacement helper, timer or mode write.
// ROG/MSI retain their hardware-specific return protocols. OneX/AYA do not
// gain native mutation authority from this transport handoff.
static bool msiNativeForegroundVirtualHandoffContextLocked() {
    const auto& s=g_msiNativeForegroundLease;
    return !s.desktopMouse && msiNativeForegroundGpdVirtualRequestCurrentLocked() && !s.configurationReturned &&
        !s.restorePending && !s.cloakChanged && !s.owned.empty() && s.diagnosticSelectedPathsComplete;
}
static bool msiNativeForegroundHoldForVirtualLocked(const char* reason) {
    auto& s=g_msiNativeForegroundLease;
    if(!msiNativeForegroundVirtualHandoffContextLocked())return false;
    if(!s.virtualHandoffHeld){
        // A live virtual session/journal has its own owner; never turn this
        // repair into another route for stealing an existing transaction.
        if(g_inputHostProcess || g_hidHideVisibilityJournal.active ||
            !ymcc::msi::samePhysicalLocation(s.locations,msiForegroundIsolationLocations(s.root)))return false;
        s.virtualHandoffRequest=g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId;
        s.virtualHandoffHeld=true;
        try { msiNativeForegroundReceipt("handoff-preserved",reason); } catch(...) {}
    }
    return true;
}
static uint64_t msiNativeForegroundVirtualHandoffTicket() {
    std::lock_guard<std::mutex> leaseLock(g_msiNativeForegroundMx);
    const auto& s=g_msiNativeForegroundLease;
    return s.virtualHandoffHeld?s.virtualHandoffRequest:0;
}
static bool msiNativeForegroundVirtualHandoffRequired(uint64_t ticket) {
    std::lock_guard<std::mutex> leaseLock(g_msiNativeForegroundMx);
    return g_msiNativeForegroundLease.virtualHandoffHeld && g_msiNativeForegroundLease.virtualHandoffRequest==ticket;
}
// Current donor authority for one actual idempotent hide dispatch. This is
// separate from a fresh-hidden-list observation: only our original native
// baseline can prove the already-hidden path was not borrowed from a third party.
static bool msiNativeForegroundReassertionBaseline(const std::string& target,HidHideVisibilitySnapshot& baseline) {
    std::lock_guard<std::mutex> leaseLock(g_msiNativeForegroundMx);
    const auto& s=g_msiNativeForegroundLease;
    const auto& journal=g_hidHideVisibilityJournal;
    if(!s.virtualHandoffHeld || !msiNativeForegroundVirtualHandoffContextLocked() ||
        g_inputHostStartProtectionBoundTicket!=s.virtualHandoffRequest || g_msiNativeForegroundCyclePending || s.cycleProcess ||
        !journal.active || journal.physicalSources.size()!=1 ||
        ascii_lower(journal.physical.baseContainerDeviceInstanceId)!=ascii_lower(s.root) ||
        !s.before.valid || hidHideContainsPath(s.before.hidden,target) || !hidHideContainsPath(s.owned,target) ||
        !ymcc::msi::samePhysicalLocation(s.locations,msiForegroundIsolationLocations(s.root)))return false;
    baseline=s.before;
    return true;
}
// A complete preexisting owned set, authenticated by the same current native
// owner. Atomic persistence of this already-hidden set closes a forced-stop
// gap between per-path reassertions; it never preclaims future hide requests.
static bool msiNativeForegroundNativeHandoffSnapshot(std::vector<std::string>& owned,HidHideVisibilitySnapshot& baseline) {
    std::lock_guard<std::mutex> leaseLock(g_msiNativeForegroundMx);
    const auto& s=g_msiNativeForegroundLease;
    const auto& journal=g_hidHideVisibilityJournal;
    if(!s.virtualHandoffHeld || !msiNativeForegroundVirtualHandoffContextLocked() ||
        g_inputHostStartProtectionBoundTicket!=s.virtualHandoffRequest || g_msiNativeForegroundCyclePending || s.cycleProcess ||
        !journal.active || journal.physicalSources.size()!=1 || !journal.physical.resolved ||
        ascii_lower(journal.physical.baseContainerDeviceInstanceId)!=ascii_lower(s.root) ||
        !s.before.valid || s.owned.empty() || s.owned.size()>16 ||
        !ymcc::msi::samePhysicalLocation(s.locations,msiForegroundIsolationLocations(s.root)))return false;
    std::vector<std::string> exact;
    for(const auto& path:s.owned){
        const auto target=W2U(path);
        if(target.empty() || hidHideContainsPath(s.before.hidden,target) || hidHideIsVirtualIdentity(target,{}))return false;
        hidHideAppendTarget(exact,target);
    }
    if(exact.size()!=s.owned.size())return false;
    auto original=s.before;
    owned.swap(exact);baseline=std::move(original);
    return true;
}
static bool msiNativeForegroundAppendHandoffTargets(std::vector<std::string>& targets) {
    std::lock_guard<std::mutex> leaseLock(g_msiNativeForegroundMx);
    const auto& s=g_msiNativeForegroundLease;
    if(!s.virtualHandoffHeld)return true;
    const auto& journal=g_hidHideVisibilityJournal;
    if(!msiNativeForegroundVirtualHandoffContextLocked() || g_msiNativeForegroundCyclePending || s.cycleProcess ||
        g_inputHostStartProtectionBoundTicket!=s.virtualHandoffRequest || !journal.active ||
        journal.physicalSources.size()!=1 || ascii_lower(journal.physical.baseContainerDeviceInstanceId)!=ascii_lower(s.root))return false;
    auto proposed=targets;
    for(const auto& path:s.owned)hidHideAppendTarget(proposed,W2U(path));
    if(proposed.size()>16)return false;
    targets.swap(proposed);
    return true;
}
static std::shared_ptr<ymcc::nativeRefreshWriter::Session> msiNativeForegroundHandoffWriterSession(){
    std::lock_guard leaseLock(g_msiNativeForegroundMx);
    const auto& lease=g_msiNativeForegroundLease;
    if(!msiNativeForegroundVirtualHandoffContextLocked() || g_msiNativeForegroundCyclePending || lease.cycleProcess ||
        !lease.nativeVisibilitySession || !lease.nativeVisibilitySession->ready())return {};
    const auto* record=lease.nativeVisibilitySession->record();
    if(record->active || !record->nativeVisibility || record->nativeVisibility->transactionId!=lease.nativeVisibilityTransaction)return {};
    return lease.nativeVisibilitySession;
}
static bool msiNativeForegroundAcceptVirtualJournal(const HidHideVisibilitySnapshot& after) {
    std::lock_guard<std::mutex> leaseLock(g_msiNativeForegroundMx);
    auto& s=g_msiNativeForegroundLease;
    if(!s.virtualHandoffHeld)return true;
    auto& journal=g_hidHideVisibilityJournal;
    if(!msiNativeForegroundVirtualHandoffContextLocked() || g_msiNativeForegroundCyclePending || s.cycleProcess ||
        g_inputHostStartProtectionBoundTicket!=s.virtualHandoffRequest || !journal.active || journal.physicalSources.size()!=1 || !journal.physical.resolved ||
        ascii_lower(journal.physical.baseContainerDeviceInstanceId)!=ascii_lower(s.root) ||
        !nativeForegroundGameInputAdmitted(true,hidHideIsVirtualIdentity(journal.physical.deviceInstanceId,s.root),
            journal.physical.vendorId,journal.physical.productId,journal.physical.usagePage,journal.physical.usage) ||
        !after.valid || !after.cloaking || hidHideInverseApplicationListState(after.inverseRaw)!="off" ||
        !hidHideContainsPath(after.applications,W2U(hidHideCurrentModulePath())) ||
        !ymcc::msi::samePhysicalLocation(s.locations,msiForegroundIsolationLocations(s.root)))return false;
    // Every donor path must already have passed the actual durable reservation
    // and idempotent hide dispatch. Merely copying memory ownership here would
    // omit cold-return debt after a forced restart.
    for(const auto& path:s.owned)if(!hidHideContainsPath(after.hidden,W2U(path)) ||
        !hidHideContainsPath(journal.hiddenByUs,W2U(path)))return false;
    if(s.nativeVisibilitySession){
        // Confirm the complete Hosted ledger before removing native provenance.
        // Failure leaves BOTH duties retained; normal Stop owns compensation.
        if(!inputHostTargetReturnNativeHandoffDurableLocked(s.root,s.owned))return false;
        auto& session=*s.nativeVisibilitySession;
        if(!session.transferVisibility(session.record()->revision,s.nativeVisibilityTransaction))return false;
        // Durable transfer proves this exact current donor's provenance. It
        // does not prove its native refresh succeeded or old readers closed.
        // Preserve the existing virtual post-hide execution across that handoff.
        if(s.profile==ymcc::nativeForeground::Profile::Gpd){
            journal.nativeHandoffCycleRequest=s.virtualHandoffRequest;
            journal.nativeHandoffCyclePower=currentPowerGeneration();
            journal.nativeHandoffCycleEpoch=g_inputHostEpoch;
        }
    }
    try { msiNativeForegroundReceipt("handoff-transferred","virtual-journal-readback-accepted;external-input-unverified"); } catch(...) {}
    msiNativeForegroundClearLeaseLocked();
    return true;
}
static void msiNativeForegroundVirtualStartFinishedLocked(uint64_t ticket,bool keepForContinuation) noexcept {
    try {
        std::lock_guard<std::mutex> leaseLock(g_msiNativeForegroundMx);
        const auto& s=g_msiNativeForegroundLease;
        if(!s.virtualHandoffHeld || s.virtualHandoffRequest!=ticket)return;
        if(keepForContinuation && msiNativeForegroundVirtualHandoffContextLocked())return;
        g_msiNativeForegroundLease.virtualContinuationEnded=true;
        // An early Start rejection/exception cannot strand a private native
        // hide. Successful admission has already transferred it to journal.
        (void)msiNativeForegroundRestoreLocked("virtual-start-ended-before-ownership-transfer");
    } catch(...) { /* original lease/debt remains; never forge a return */ }
}

static void publishWin5FseReaderAfterRefreshLocked(MsiNativeForegroundLease& lease) {
    if(lease.win5FseReaderAfterRefresh && lease.cycleAccepted && !lease.cycleForRestore &&
        !lease.restorePending && !lease.configurationReturned && msiNativeForegroundLeaseCurrent())
        g_controllerIsolationHidPermit.store(std::move(lease.win5FseReaderAfterRefresh),std::memory_order_release);
}

// A newly arrived gaming HID must independently qualify under the active lease.
static void msiNativeForegroundRefreshGameSourceLocked() {
    auto& lease=g_msiNativeForegroundLease;
    const bool recheck=lease.gameSourceRecheckUntil && lease.gameSourceRecheck;
    if((!recheck && lease.pendingGameSources.empty()) || g_msiNativeForegroundCyclePending)return;
    const auto observed=recheck?std::move(*lease.gameSourceRecheck):std::move(lease.pendingGameSources.front());
    const auto recheckUntil=recheck?std::exchange(lease.gameSourceRecheckUntil,0):0;
    if(recheck)lease.gameSourceRecheck.reset();
    else lease.pendingGameSources.erase(lease.pendingGameSources.begin());
    if(recheck && msiNativeForegroundRetryTick()>=recheckUntil)return;
    lease.gameSourceCandidate=observed.first.deviceInstanceId;lease.gameSourceCacheGeneration=observed.second;
    if(!msiNativeForegroundLeaseCurrent() || lease.configurationReturned || lease.restorePending)return;
    std::vector<HidHidePhysicalIdentity> discovered;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.candidates)discovered=g_msiNativeForegroundTestIo.candidates();else
#endif
    hidHideResolvePhysicalIdentities(discovered);
    std::vector<std::string> nativeRoots;bool mixed=false;HidHidePhysicalIdentity source;
    for(const auto& candidate:discovered){
        const bool physical=candidate.resolved && !hidHideIsVirtualIdentity(candidate.deviceInstanceId,candidate.baseContainerDeviceInstanceId);
        if(lease.profile==ymcc::nativeForeground::Profile::Msi && physical && candidate.vendorId==0x0db0 && candidate.productId==0x1902 &&
            candidate.usagePage==1 && (candidate.usage==4 || candidate.usage==5))mixed=true;
        if(physical && nativeIsolationGameInput(true,false,candidate.vendorId,candidate.productId,candidate.usagePage,candidate.usage)){
            nativeRoots.push_back(candidate.baseContainerDeviceInstanceId);source=candidate;
        }
    }
    if(mixed || !nativeIsolationUniqueRoot(lease.profile,nativeRoots) || ascii_lower(source.baseContainerDeviceInstanceId)!=ascii_lower(lease.root)){
        msiNativeForegroundReceipt("game-source-deferred","current-source-not-unique");return;
    }
    bool complete=false;std::vector<HidHideInterfaceRecord> inventory;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.inventory){
        inventory=g_msiNativeForegroundTestIo.inventory(source);
        complete=!g_msiNativeForegroundTestIo.inventoryComplete || g_msiNativeForegroundTestIo.inventoryComplete();
    }else
#endif
    inventory=hidHideBuildSourceInterfaceInventory(lease.root,source.deviceInstanceId,&complete);
    bool admitted=false;
    for(const auto& candidate:inventory)if(ascii_lower(candidate.instanceId)==ascii_lower(observed.first.deviceInstanceId) &&
        nativeIsolationGameInput(ascii_lower(candidate.baseContainerDeviceInstanceId)==ascii_lower(lease.root),
            hidHideIsVirtualIdentity(candidate.instanceId,candidate.baseContainerDeviceInstanceId),
            candidate.vendorId,candidate.productId,candidate.usagePage,candidate.usage))admitted=true;
    const bool canSettle=!lease.gameSourceRecheckSpent && !lease.desktopMouse &&
        (lease.profile==ymcc::nativeForeground::Profile::Rog || lease.profile==ymcc::nativeForeground::Profile::Gpd);
    const bool sameLocation=((complete && admitted) || (!complete && canSettle)) &&
        ymcc::msi::samePhysicalLocation(lease.locations,msiForegroundIsolationLocations(lease.root));
    const auto scheduleRecheck=[&](const char* reason){
        if(!canSettle || !sameLocation || !msiNativeForegroundLeaseCurrent())return;
        lease.gameSourceRecheck.emplace(observed);
        lease.gameSourceRecheckSpent=true;
        g_msiNativeForegroundSourceSettleDue.store(msiNativeForegroundRetryTick()+kNativeForegroundSourceSettleDelayMs,
            std::memory_order_release);
        msiNativeForegroundReceipt("game-source-recheck-scheduled",reason);
    };
    if(!complete || !admitted || !sameLocation){
        if(!complete)scheduleRecheck("current-same-root-hid-inventory-incomplete");
        msiNativeForegroundReceipt("game-source-deferred","current-game-interface-unverified");return;
    }
    const auto& target=observed.first.deviceInstanceId;
    if(hidHideContainsPath(lease.diagnosticSelectedPaths,target))return;
    // Claw's post-cycle IG can be different from the HID we hid. A
    // non-exempt leaf helper cannot reopen it (C8: exit 8, open error 5).
    // Only use the already authorized MSI root transaction for this topology.
    const bool msiReplacement=lease.profile==ymcc::nativeForeground::Profile::Msi &&
        lease.xusbTargets.size()==1 && msiNativeGameCollection(target) &&
        hidHideUpper(lease.xusbTargets.front()).rfind("USB\\VID_0DB0&PID_1901&MI_00\\",0)==0;
    const bool msiFinalCollection=msiReplacement && lease.msiReplacementCycleSpent;
    if(msiReplacement){
        const auto xusb=msiNativeForegroundXusbInventory(source);
        if(!lease.cycleAccepted || lease.cycleForRestore ||
            xusb.interfaces.size()!=1 || xusb.interfaces.front().interfacePath.empty() ||
            !msiNativeCompositeRoute(lease.root,xusb,lease.msiCompositePath) ||
            _stricmp(xusb.interfaces.front().instanceId.c_str(),lease.xusbTargets.front().c_str())!=0 ||
            _stricmp(source.deviceInstanceId.c_str(),target.c_str())!=0){
            (void)msiNativeForegroundRestoreLocked("msi-replacement-unverified");return;
        }
    }
    std::vector<std::string> targets{target},currentXusb;
    bool xusbChanged=false;
    std::shared_ptr<const ymcc::isolationhid::Permit> replacementPermit;
    if(lease.win5ExactRootRefresh()){
        if(!lease.cycleAccepted || lease.cycleForRestore ||
           !nativeForegroundIsExactWin5() || !nativeDesktopMouseExactXusbRoot(lease.root,lease.xusbTargets))return;
        const auto xusb=msiNativeForegroundXusbInventory(source);
        if(xusb.complete)for(const auto& item:xusb.interfaces)
            if(nativeForegroundCurrentXusbTargetAdmitted(lease.root,item))hidHideAppendTarget(currentXusb,item.instanceId);
        if(!nativeDesktopMouseExactXusbRoot(lease.root,currentXusb)){
            if(msiNativeForegroundXusbInventoryMaySettle(xusb))scheduleRecheck("current-same-root-xusb-inventory-unsettled");
            msiNativeForegroundReceipt("game-source-deferred","win5-fse-replacement-root-unverified");return;
        }
        // Ordinary fullscreen games use XInput and never receive an FSE reader permit.
        // The same-root visibility transaction still owns their replacement HID.
        if(lease.win5FseRootRefresh){
            const auto permit=g_controllerIsolationHidPermit.load(std::memory_order_acquire);
            if(!permit || permit->edge!=lease.edge || permit->power!=lease.power || permit->suspendSerial!=lease.suspendSerial ||
               permit->root!=U2W(lease.root))return;
            if(!lease.win5FseReplacementSpent){
                auto next=std::make_shared<ymcc::isolationhid::Permit>(*permit);
                next->preferredPath=U2W(observed.first.sourcePath);
                replacementPermit=std::move(next);
            }
        }
    }
    if(lease.nativeRootPortCycle){
        bool retryable=false;
        if(!nativeForegroundRogCurrentXusbTargets(lease.root,currentXusb,&retryable)){
            if(retryable)scheduleRecheck("current-same-root-xusb-inventory-unsettled");
            msiNativeForegroundReceipt("game-source-deferred","current-root-cycle-xusb-unverified");return;
        }
        xusbChanged=currentXusb.size()!=lease.xusbTargets.size();
        for(const auto& path:currentXusb){
            hidHideAppendTarget(targets,path);
            if(std::none_of(lease.xusbTargets.begin(),lease.xusbTargets.end(),[&](const auto& prior){return ascii_lower(prior)==ascii_lower(path);}))
                xusbChanged=true;
        }
    }
    auto selectedPaths=lease.diagnosticSelectedPaths;
    for(const auto& path:targets)if(!hidHideContainsPath(selectedPaths,path))selectedPaths.push_back(U2W(path));
    if(selectedPaths.size()>16){msiNativeForegroundReceipt("game-source-deferred","current-game-interface-limit");return;}
    HidHideVisibilitySnapshot before;
    if((recheck && msiNativeForegroundRetryTick()>=recheckUntil) ||
        !msiNativeForegroundSnapshot(before,nullptr,recheckUntil) || !before.valid || !before.cloaking ||
        hidHideInverseApplicationListState(before.inverseRaw)!="off" ||
        !hidHideContainsPath(before.applications,W2U(hidHideCurrentModulePath()))){
        msiNativeForegroundReceipt("game-source-deferred","current-visibility-contract-unverified");return;
    }
    if(!msiNativeForegroundLeaseCurrent())return;
    if(lease.win5ExactRootRefresh() && !hidHideContainsPath(before.hidden,lease.root))return;
    if(msiFinalCollection){
        // Claw can rotate 00 -> 01 -> 02 across two resets. Only retain the
        // missing member of that observed set, never cycle the port again.
        const auto collectionBit=[](const std::string& id)->unsigned{
            constexpr size_t index=sizeof("HID\\VID_0DB0&PID_1901&IG_")-1;
            return msiNativeGameCollection(id) && id[index]=='0' && id[index+1]>='0' && id[index+1]<='2'
                ? 1u<<(id[index+1]-'0') : 0u;
        };
        unsigned seen=collectionBit(target);
        for(const auto& path:lease.owned)seen|=collectionBit(W2U(path));
        const bool currentSet=seen==7 && lease.owned.size()==4 &&
            hidHideContainsPath(lease.owned,lease.root) && hidHideContainsPath(lease.owned,lease.xusbTargets.front()) &&
            std::all_of(lease.owned.begin(),lease.owned.end(),[&](const auto& path){
                return hidHideContainsPath(before.hidden,W2U(path));
            }) &&
            std::count_if(inventory.begin(),inventory.end(),[](const auto& item){
                return item.usagePage==1 && (item.usage==4 || item.usage==5);
            })==1;
        if(!currentSet){
            (void)msiNativeForegroundRestoreLocked("msi-final-collection-unverified");return;
        }
    }
    if(recheck && (msiNativeForegroundRetryTick()>=recheckUntil ||
        !ymcc::msi::samePhysicalLocation(lease.locations,msiForegroundIsolationLocations(lease.root))))return;
    std::vector<std::string> newPaths;
    for(const auto& path:targets)if(!hidHideContainsPath(before.hidden,path))newPaths.push_back(path);
    const auto recheckExpired=[&]{
        if(!recheck || msiNativeForegroundRetryTick()<recheckUntil)return false;
        msiNativeForegroundReceipt("game-source-deferred","current-game-interface-recheck-expired");
        return true;
    };
    if(recheckExpired())return;
    if(newPaths.empty() && !xusbChanged){
        lease.diagnosticSelectedPaths=std::move(selectedPaths);
        msiNativeForegroundReceipt("game-source-covered","inherited-current-game-interface");return;
    }
    if(!newPaths.empty() && !msiNativeForegroundDurableHide(observed.first,newPaths,before)){
        msiNativeForegroundReceipt("game-source-deferred","durable-native-hide-not-admitted");return;
    }
    if((lease.win5ExactRootRefresh() && !ymcc::msi::samePhysicalLocation(lease.locations,msiForegroundIsolationLocations(lease.root))) ||
       !msiNativeForegroundLeaseCurrent()){
        if(lease.nativeVisibilitySession)(void)msiNativeForegroundRestoreLocked("game-source-owner-retired-after-reservation");
        return;
    }
    if(recheckExpired())return;
    for(const auto& path:newPaths){
        if(!msiNativeForegroundLeaseCurrent()){
            (void)msiNativeForegroundRestoreLocked("game-source-owner-retired-before-hide");return;
        }
        if(!msiNativeForegroundBeforeHideDispatch(path)){
            (void)msiNativeForegroundRestoreLocked("durable-game-source-issue-not-admitted");return;
        }
        lease.owned.push_back(U2W(path));
        if(!hardwareWriteAllowed() || lease.suspendSerial!=g_sharedPowerSuspendSerial.load(std::memory_order_acquire) ||
            !msiNativeForegroundVisibility(lease.owned.back(),true)){
            (void)msiNativeForegroundRestoreLocked("game-source-hide-failed-or-owner-changed");return;
        }
    }
    HidHideVisibilitySnapshot after;
    const bool hidden=msiNativeForegroundSnapshot(after) && after.valid && after.cloaking &&
        hidHideInverseApplicationListState(after.inverseRaw)=="off" &&
        hidHideContainsPath(after.applications,W2U(hidHideCurrentModulePath())) &&
        (!(lease.win5ExactRootRefresh() || msiReplacement) || std::all_of(selectedPaths.begin(),selectedPaths.end(),[&](const auto& path){
            return hidHideContainsPath(after.hidden,W2U(path));
        })) &&
        std::all_of(targets.begin(),targets.end(),[&](const auto& path){return hidHideContainsPath(after.hidden,path);});
    if(!hidden || !msiNativeForegroundLeaseCurrent()){
        (void)msiNativeForegroundRestoreLocked("game-source-hide-failed-or-owner-changed");return;
    }
    lease.diagnosticSelectedPaths=std::move(selectedPaths);
    if(lease.nativeRootPortCycle)lease.xusbTargets=std::move(currentXusb);
    lease.diagnosticHiddenConfiguration=msiNativeForegroundConfigurationEvidence(after,
        lease.diagnosticSelectedPaths,lease.diagnosticSelectedPathsComplete,lease.owned);
    // The replacement cycle can itself change the HID instance. Keep the
    // verified path in this lease without restarting the port or reader again.
    if(lease.win5ExactRootRefresh() && lease.win5FseReplacementSpent){
        msiNativeForegroundReceipt("game-source-covered",lease.win5GameRootRefresh?
            "win5-game-config-only-after-replacement":"win5-fse-config-only-after-replacement");
        return;
    }
    int refresh;
    if(msiReplacement){
        if(!ymcc::msi::samePhysicalLocation(lease.locations,msiForegroundIsolationLocations(lease.root)) ||
           !msiNativeForegroundLeaseCurrent()){
            (void)msiNativeForegroundRestoreLocked("msi-replacement-context-ended");return;
        }
        if(msiFinalCollection){
            msiNativeForegroundReceipt("game-source-covered","msi-config-only-after-replacement");
            return;
        }
        lease.msiReplacementCycleSpent=true;
        refresh=msiNativeForegroundCycleLocked(false);
    }else if(lease.win5ExactRootRefresh()){
        lease.win5FseReplacementSpent=true;
        if(replacementPermit){
            controllerIsolationHidWithdrawPermit();
            lease.win5FseReaderAfterRefresh=std::move(replacementPermit);
        }
        refresh=nativeForegroundRefreshLocked(false,false,nullptr,&target);
        if(refresh==0 && lease.win5FseRootRefresh)publishWin5FseReaderAfterRefreshLocked(lease);
    }else refresh=lease.nativeRootPortCycle?nativeForegroundRefreshLocked(false):msiNativeForegroundCycleLocked(false,&observed.first);
    if(refresh==2 || refresh==MsiNativeForegroundLease::kPowerDeferred){(void)msiNativeForegroundRestoreLocked("game-source-refresh-failed");return;}
    msiNativeForegroundReceipt(refresh==0?"game-source-refresh-accepted":"game-source-refresh-wait","current-same-root-game-interface");
}
static bool msiNativeForegroundReadyWorkAdmitted(const MsiNativeForegroundReadyWork* ready) noexcept {
    if(!ready||(g_inputReady.load(std::memory_order_acquire)&&msiNativeForegroundReadyWorkCurrent(*ready)))return true;
    // Admission already failed. Preserve the work if the input or power
    // gate recovers before the deferral lock is acquired.
    msiNativeForegroundDeferRevokedReady(*ready,true);
    return false;
}
// Reuse the refresh inventory without changing its plan. An incomplete
// inventory is not proof that the planned paths still cover the source.
static std::optional<std::string> nativeDesktopMouseNewLeafLocked(std::vector<NativeForegroundRefreshTarget>& targets,
        std::optional<NativeForegroundRefreshTarget>* late=nullptr) {
    const auto& lease=g_msiNativeForegroundLease;
    unsigned xusbCount=0;
    const bool msi=lease.profile==ymcc::nativeForeground::Profile::Msi;
    const bool rog=lease.profile==ymcc::nativeForeground::Profile::Rog;
    if(!nativeForegroundBuildLeafPlan(lease.root,targets,xusbCount,nullptr,(msi || rog)?lease.desktopMouse.get():nullptr))return std::nullopt;
    if(rog && (!lease.nativeRootPortCycle || targets.size()!=lease.desktopHiddenTargets.size()))return std::nullopt;
    if(msi || rog){
        const auto currentLocations=msiForegroundIsolationLocations(lease.root);
        if(!ymcc::msi::samePhysicalLocation(lease.locations,currentLocations) ||
           (rog && nativeAllyClassicRoot(lease.root) && !nativeAllyClassicInternal(lease.root,currentLocations)) ||
           std::any_of(targets.begin(),targets.end(),[&](const auto& t){return t.xusb && !nativeDesktopMousePlanContains(lease,t);}))
            return std::nullopt;
    }
    if(late)late->reset();
    std::string firstNew;
    for(const auto& target:targets){
        if(nativeDesktopMousePlanContains(lease,target))continue;
        if(!firstNew.empty()){
            if(late)late->reset();
            return firstNew;
        }
        firstNew=target.source.deviceInstanceId;
        if(!late)return firstNew;
        if(!rog && !target.xusb && xusbCount==1 && (msi || nativeDesktopMouseExactXusbRoot(lease.root,lease.xusbTargets)))
            *late=target;
    }
    return firstNew;
}
// A hidden-list entry does not attach HidHide to a refreshed node. Read only
// the current game targets, never obsolete HID IDs left in the return journal.
// A listed stack is necessary here, not proof of external input suppression.
static const char* nativeDesktopMouseFilterStackFailure(const std::vector<NativeForegroundRefreshTarget>& targets) {
    using namespace ymcc::controller::deviceStack;
    RawBudget budget;
    for(const auto& target:targets){
        const auto& path=target.source.deviceInstanceId;
        const auto presence=
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
            g_msiNativeForegroundTestIo.desktopFilterPresence?g_msiNativeForegroundTestIo.desktopFilterPresence(path):
#endif
            readHidHidePresence(path,budget);
        if(presence==HidHidePresence::NotListed)return "desktop-filter-stack-missing";
        if(presence!=HidHidePresence::Listed)return "desktop-filter-stack-unverified";
    }
    return nullptr;
}
static const char* nativeDesktopMouseVisibilityFailureLocked(const NativeDesktopMouseRequest& request,bool afterRefresh,
        HidHideVisibilitySnapshot* verified=nullptr) {
    const auto& targets=g_msiNativeForegroundLease.desktopHiddenTargets;
    HidHideVisibilitySnapshot after;
    if(!msiNativeForegroundSnapshot(after) || !after.valid)
        return afterRefresh?"desktop-refresh-visibility-unverified":"desktop-live-visibility-unverified";
    if(!after.cloaking || hidHideInverseApplicationListState(after.inverseRaw)!="off")
        return afterRefresh?"desktop-refresh-filter-not-active":"desktop-live-filter-not-active";
    if(!hidHideContainsPath(after.applications,W2U(hidHideCurrentModulePath())) ||
       (!request.reader.empty() && !hidHideContainsPath(after.applications,W2U(request.reader))))
        return afterRefresh?"desktop-refresh-reader-not-exempt":"desktop-live-reader-not-exempt";
    if(targets.empty() || std::any_of(targets.begin(),targets.end(),[&](const auto& path){return !hidHideContainsPath(after.hidden,path);}))
        return afterRefresh?"desktop-refresh-path-not-hidden":"desktop-live-path-not-hidden";
    if(verified)*verified=std::move(after);
    return nullptr;
}
// A root refresh can reopen the same controller with a new HID game leaf.
// Use the original visibility transaction and extend its existing series by
// just that leaf, once and before any provider is allowed to emit.
static bool nativeDesktopMouseQueueLateLeafLocked(const NativeDesktopMouseRequest& request,
        const NativeForegroundRefreshTarget& leaf,const HidHideVisibilitySnapshot& before,uint64_t notice) {
    auto& lease=g_msiNativeForegroundLease;
    const auto& target=leaf.source.deviceInstanceId;
    const auto current=[&]{return request.input.load(std::memory_order_acquire)==0 &&
        (!lease.desktopRefreshProofDeadline || GetTickCount64()<lease.desktopRefreshProofDeadline) &&
        nativeDesktopMouseRequestCurrent(request) && nativeDesktopMouseRequestMatches(request) &&
        msiNativeForegroundLeaseCurrent() && !g_sleepPowerDispatch.pendingSuspend() &&
        notice==request.topologyNotice.load(std::memory_order_acquire) &&
        !request.topologyDirty.load(std::memory_order_acquire);};
    if(lease.desktopLateLeafSpent || lease.nativeRootPortCycle || lease.refreshSeriesActive ||
       !lease.cycleAccepted || lease.cycleForRestore || lease.nextRefreshTarget!=lease.refreshTargets.size() ||
       lease.desktopHiddenTargets.size()>=16 || g_nativeDesktopMouseRefreshed.load(std::memory_order_acquire) ||
       leaf.xusb || _stricmp(leaf.source.baseContainerDeviceInstanceId.c_str(),lease.root.c_str())!=0 ||
       !current() || !ymcc::msi::samePhysicalLocation(lease.locations,msiForegroundIsolationLocations(lease.root)) ||
       !current())return false;
    lease.desktopLateLeafSpent=true;
    lease.desktopLateRefreshNotice=notice;
    if(!msiNativeForegroundDurableHide(leaf.source,{target},before) || !current())return false;
    // Persistence can outlive the original port proof. Revalidate before marking a hide as issued.
    if(!ymcc::msi::samePhysicalLocation(lease.locations,msiForegroundIsolationLocations(lease.root)) || !current())return false;
    if(!hidHideContainsPath(before.hidden,target)){
        if(!msiNativeForegroundBeforeHideDispatch(target))return false;
        const auto wide=U2W(target);
        lease.owned.push_back(wide);
        if(!current() || !msiNativeForegroundVisibility(wide,true))return false;
    }
    lease.desktopHiddenTargets.push_back(target);
    lease.diagnosticSelectedPaths.push_back(U2W(target));
    if(lease.profile==ymcc::nativeForeground::Profile::Msi){
        // A hidden replacement game HID is not accessible to the leaf helper.
        // Only the pinned Claw port may be refreshed, once. Never authorize
        // output until a new inventory, filter and sampler proof all agree.
        if(nativeDesktopMouseVisibilityFailureLocked(request,true) || !current() ||
           !ymcc::msi::samePhysicalLocation(lease.locations,msiForegroundIsolationLocations(lease.root)) || !current())return false;
        lease.msiDesktopSettle=true;
        const int refresh=msiNativeForegroundCycleLocked(false);
        if(refresh!=1 && (refresh!=0 || !inputHostQueueLifecycleWork("msi-native-foreground")))return false;
        try{msiNativeForegroundReceipt("desktop-refresh-late-interface","msi-same-port-replacement");}catch(...){}
        return true;
    }
    lease.refreshTargets.push_back(leaf);
    lease.refreshSeriesActive=true;
    if(!inputHostQueueLifecycleWork("msi-native-foreground"))return false;
    try{msiNativeForegroundReceipt("desktop-refresh-late-interface","same-root-hid-refresh-queued");}catch(...){}
    return true;
}
// The helper can finish asynchronously after the pre-refresh configuration
// read. Revalidate on the lifecycle owner before the sampler can admit a frame.
// A notice during this proof gets one fresh read, not an unbounded retry.
static bool nativeDesktopMouseCompleteRefreshLocked() {
    auto& lease=g_msiNativeForegroundLease;
    const auto request=lease.desktopMouse;
    if(!request)return true;
    // The Claw helper can finish before the new IG is published. Coalesce
    // the disconnect/reconnect notices using the existing one-shot wake.
    if(std::exchange(lease.msiDesktopSettle,false)){
        g_desktopRefreshProofDue.store(GetTickCount64()+350,std::memory_order_release);
        return false;
    }
    const auto due=g_desktopRefreshProofDue.load(std::memory_order_relaxed);
    const bool noticeDriven=due && GetTickCount64()<due;
    if(noticeDriven){
        // A device notification is only a hint. Spend at most one early read
        // per lease on the existing worker; leave the timed retry armed.
        if(!lease.desktopRefreshProofDeadline || lease.desktopRefreshProofNoticeSpent ||
           request->topologyNotice.load(std::memory_order_acquire)==lease.desktopRefreshProofNotice ||
           g_sleepPowerDispatch.pendingSuspend())return false;
        lease.desktopRefreshProofNoticeSpent=true;
    }else g_desktopRefreshProofDue.store(0,std::memory_order_release);
    const auto expired=[&]{return lease.desktopRefreshProofDeadline && GetTickCount64()>=lease.desktopRefreshProofDeadline;};
    const auto current=[&]{return request->input.load(std::memory_order_acquire)==0 &&
        nativeDesktopMouseRequestCurrent(*request) && nativeDesktopMouseRequestMatches(*request) &&
        msiNativeForegroundLeaseCurrent() && !g_sleepPowerDispatch.pendingSuspend();};
    const char* failure=nullptr;
    auto returnCause=NativeDesktopReturn::Normal;
    const auto retireOwner=[&]{
        failure="desktop-refresh-owner-retired";
        returnCause=NativeDesktopReturn::OwnerRetired;
    };
    bool retryTopology=false;
    uint64_t notice=0;
    HidHideVisibilitySnapshot verified;
    std::optional<NativeForegroundRefreshTarget> late;
    std::optional<std::string> leaf;
    const unsigned passes=lease.desktopRefreshProofRetries?1:2;
    for(unsigned pass=0;pass<passes;++pass){
        if(!current()){retireOwner();break;}
        if(expired()){failure="desktop-refresh-topology-timeout";break;}
        // Spend only notices older than this snapshot. Clearing after the
        // snapshot could erase the sole wake for a concurrent filter change.
        request->topologyDirty.exchange(false,std::memory_order_acq_rel);
        notice=request->topologyNotice.load(std::memory_order_acquire);
        std::vector<NativeForegroundRefreshTarget> targets;
        if(lease.desktopRefreshProofRetries){
            // The first pass already checked visibility. While the topology
            // is still incomplete another snapshot cannot admit this lease.
            leaf=nativeDesktopMouseNewLeafLocked(targets,&late);
            failure=leaf?nativeDesktopMouseVisibilityFailureLocked(*request,true,&verified):nullptr;
        }else{
            failure=nativeDesktopMouseVisibilityFailureLocked(*request,true,&verified);
            leaf=failure?std::nullopt:nativeDesktopMouseNewLeafLocked(targets,&late);
        }
        retryTopology=!failure && !leaf;
        if(retryTopology)failure="desktop-refresh-topology-unverified";
        if(!failure && leaf && leaf->empty())failure=nativeDesktopMouseFilterStackFailure(targets);
        // A newer notice supersedes both positive and negative observations.
        if(notice!=request->topologyNotice.load(std::memory_order_acquire) ||
           request->topologyDirty.load(std::memory_order_acquire)){
            if(pass+1<passes)continue;
            failure="desktop-refresh-topology-unstable";
            retryTopology=true;
            break;
        }
        if(expired()){failure="desktop-refresh-topology-timeout";retryTopology=false;break;}
        break;
    }
    if(noticeDriven && failure)return false;
    if(!failure && leaf && !leaf->empty()){
        if(noticeDriven && (!late || lease.desktopLateLeafSpent))return false;
        lease.gameSourceCandidate=std::move(*leaf);
        try{if(late && nativeDesktopMouseQueueLateLeafLocked(*request,*late,verified,notice)){
            if(noticeDriven)g_desktopRefreshProofDue.store(0,std::memory_order_release);
            lease.desktopRefreshProofDeadline=0;lease.desktopRefreshProofRetries=0;
            return false;
        }}
        catch(...){} // The ordinary return still owns any reserved or issued path.
        // Before any late-leaf write, a superseded hint still gets the original retry.
        if(noticeDriven && !lease.desktopLateLeafSpent)return false;
        failure="desktop-refresh-new-game-interface";
    }
    if(noticeDriven)g_desktopRefreshProofDue.store(0,std::memory_order_release);
    if((!failure || retryTopology) && !current()){
        retireOwner();retryTopology=false;
    }
    if(retryTopology && !expired() && lease.desktopRefreshProofRetries<3){
        // The helper is settled. Recheck on the existing lifecycle cadence
        // without replaying its refresh or trusting incomplete proof.
        constexpr ULONGLONG proofWindowMs=1500,retrySpacingMs=180,finalBuiltinRetryMs=1100;
        const auto now=GetTickCount64();
        if(!lease.desktopRefreshProofDeadline){
            lease.desktopRefreshProofDeadline=now+proofWindowMs;
            // Late admission may leave almost none of the existing proof window.
            // Extend a still-live built-in request after refresh, once, on this lease.
            if(request->reader.empty() && request->visibilityStarted.load(std::memory_order_acquire) &&
               now>=request->started && now-request->started<NativeDesktopMouseRequest::kStartupTimeoutMs &&
               lease.desktopRefreshProofDeadline>request->started+NativeDesktopMouseRequest::kStartupTimeoutMs){
                uint64_t unused=0;
                request->startupProofUntil.compare_exchange_strong(unused,lease.desktopRefreshProofDeadline,
                    std::memory_order_release,std::memory_order_relaxed);
            }
        }
        ++lease.desktopRefreshProofRetries;
        // Keep the last observed generation, not a notice that invalidated it.
        // That notice can spend the existing one-shot early retry.
        lease.desktopRefreshProofNotice=notice;
        auto retryAt=now+retrySpacingMs;
        // Leave time for a late Win5 re-enumeration without spending another read.
        if(request->reader.empty() && lease.desktopRefreshProofRetries==3){
            const auto startupEnd=std::max(request->started+NativeDesktopMouseRequest::kStartupTimeoutMs,
                request->startupProofUntil.load(std::memory_order_acquire));
            const auto end=std::min<ULONGLONG>(lease.desktopRefreshProofDeadline,startupEnd);
            constexpr auto completionMarginMs=proofWindowMs-finalBuiltinRetryMs;
            if(end>completionMarginMs)retryAt=std::max(retryAt,end-completionMarginMs);
        }
        g_desktopRefreshProofDue.store(std::min(lease.desktopRefreshProofDeadline,retryAt),std::memory_order_release);
        if(lease.desktopRefreshProofRetries==1){
            try{msiNativeForegroundReceipt("desktop-refresh-proof-pending",failure);}catch(...){}
        }
        return false;
    }
    lease.desktopRefreshProofDeadline=0;lease.desktopRefreshProofRetries=0;
    if(failure){
        // Use the existing single successor allowance after the inverse refresh proves return.
        // A transient topology failure can exhaust its reads before the request deadline.
        if(retryTopology && request->reader.empty())returnCause=NativeDesktopReturn::StartupTopologyUnsettled;
        try{msiNativeForegroundReceipt("desktop-refresh-rejected",failure);}catch(...){}
        (void)msiNativeForegroundRestoreLocked(failure,false,returnCause);
        return false;
    }
    request->topologyChecked.store(notice,std::memory_order_release);
    request->refreshedAt.store(GetTickCount64(),std::memory_order_release);
    g_nativeDesktopMouseRefreshed.store(request,std::memory_order_release);
    return true;
}

static void nativeDesktopMouseRecheckTopologyLocked(bool suspendPending) {
    auto& lease=g_msiNativeForegroundLease;
    const auto& request=lease.desktopMouse;
    if(!request || suspendPending || !nativeDesktopMouseRequestMatches(*request) ||
       request->input.load(std::memory_order_acquire)<0 ||
       !request->topologyDirty.exchange(false,std::memory_order_acq_rel))return;
    for(unsigned pass=0;pass<2;++pass){
        const auto notice=request->topologyNotice.load(std::memory_order_acquire);
        std::vector<NativeForegroundRefreshTarget> targets;
        auto leaf=nativeDesktopMouseNewLeafLocked(targets);
        if(!msiNativeForegroundLeaseCurrent())return;
        const char* reason=!leaf?"desktop-topology-unverified":!leaf->empty()?"desktop-new-game-interface":
            nativeDesktopMouseVisibilityFailureLocked(*request,false);
        if(!reason && msiNativeForegroundLeaseCurrent() && !g_sleepPowerDispatch.pendingSuspend())
            reason=nativeDesktopMouseFilterStackFailure(targets);
        if(g_sleepPowerDispatch.pendingSuspend()){
            request->topologyDirty.store(true,std::memory_order_release);
            return;
        }
        if(!msiNativeForegroundLeaseCurrent())return;
        if(!reason){
            const auto previous=request->topologyChecked.exchange(notice,std::memory_order_acq_rel);
            if(previous!=notice && request->input.load(std::memory_order_acquire)==NativeDesktopMouseRequest::kFresh &&
               request->startupTopologyReady()){
                if(request->reader.empty())nativeDesktopMouseRetryAvailable();
                else nativeDesktopMouseInputChanged();
            }
            return;
        }
        // A newer device event makes this negative proof stale. Read once more
        // on the lifecycle worker; repeated failures still return the lease.
        if(pass==0 && notice!=request->topologyNotice.load(std::memory_order_acquire)){
            if(g_sleepPowerDispatch.pendingSuspend())return;
            request->topologyDirty.exchange(false,std::memory_order_acq_rel);
            continue;
        }
        if(leaf&&!leaf->empty())lease.gameSourceCandidate=std::move(*leaf);
        // Late PnP notification after a successful refresh can race re-enumeration.
        // Stop immediately. A terminal inverse refresh may offer a fresh same-pad
        // Auto request using the existing one-shot startup retry budget.
        if(!leaf && lease.active && !lease.restorePending && !lease.cycleForRestore &&
           (lease.profile==ymcc::nativeForeground::Profile::Gpd ||
            lease.profile==ymcc::nativeForeground::Profile::Msi) && request->mode==1 &&
           request->reader.empty() && !request->externalLoan && !request->refreshVetoRetrySpent &&
           request->input.load(std::memory_order_acquire)==NativeDesktopMouseRequest::kOutputClaimed){
            const auto refreshed=request->refreshedAt.load(std::memory_order_acquire);
            const auto now=GetTickCount64();
            lease.desktopEarlyTopologyLost=refreshed && now>=refreshed && now-refreshed<=2000;
        }
        try{msiNativeForegroundReceipt("desktop-topology-changed",reason);}catch(...){}
        (void)msiNativeForegroundRestoreLocked(reason,false,NativeDesktopReturn::SourceFailed);
        return;
    }
}

static void nativeDesktopMouseScheduleMissingSourceRetryLocked(const NativeDesktopMouseRequest& request, ULONGLONG now, ULONGLONG delayMs=450) noexcept {
    if(request.sourceRetrySpent || request.sourceRetryDue)return;
    request.sourceRetryDue=now+delayMs;
    g_desktopRefreshProofDue.store(request.sourceRetryDue,std::memory_order_release);
}

static bool nativeDesktopMouseRetryMissingSourceLocked(const NativeDesktopMouseRequest& request, ULONGLONG now) noexcept {
    if(request.sourceRetrySpent || !request.sourceRetryDue || now<request.sourceRetryDue ||
        request.input.load(std::memory_order_acquire)!=0 || !nativeDesktopMouseRequestCurrent(request) ||
        !nativeDesktopMouseRequestMatches(request) || g_sleepPowerDispatch.pendingSuspend())return false;
    request.sourceRetrySpent=true;
    return true;
}

// Called under the existing isolation worker locks; no device reads or JSON on repeats.
static void msiNativeForegroundLogAdmission(const ymcc::msi::NativeForegroundFacts& f,
        const ymcc::msi::admissionLog::OwnerFacts& o,uint64_t suspendSerial,
        ymcc::msi::admissionLog::Gate gate) noexcept {
    using namespace ymcc::msi::admissionLog;
    static Transition transition;
    if(!transition.observe(f.power,f.edge,suspendSerial,gate))return;
    try{appendNativeLifecycleLog("native-foreground-admission",{{"schema",1},{"phase","worker-decision"},
        {"edge",f.edge},{"isolationPower",f.power},{"suspendSerial",suspendSerial},{"reason",name(gate)},
        {"scope","initial-worker-predicate-not-visibility-write-or-game-input-proof"},
        {"uiOwned",f.uiOwned},{"observerActive",o.observerActive},{"nativeChoice",f.nativeChoice},
        {"virtualEnabled",f.virtualEnabled},{"powerReady",f.powerReady},{"exitFence",f.exitFence},
        {"borrowBusy",f.borrowBusy},{"hostPresent",o.hostPresent},{"journalActive",o.journalActive},
        {"quarantined",o.quarantined},{"coldTargetReturnPending",o.coldTargetReturnPending},
        {"nativeVisibilityReturnPending",o.nativeVisibilityReturnPending}});}catch(...){}
}

static bool inputHostExternalMouseHistoryCleanLocked(const NativeDesktopMouseRequest& request);
namespace ymcc::rogSourceReturn {
static void observeColdGame(const HidHidePhysicalIdentity&,const HidHideVisibilitySnapshot&,
                            const std::vector<std::string>&) noexcept;
}
static void msiNativeForegroundHandleWork(const MsiNativeForegroundReadyWork* ready=nullptr) {
    if(!msiNativeForegroundReadyWorkAdmitted(ready))return;
    if(msiColdReturnMaintainOwner("cold-native-work"))return;
    if(msiPostHideMaintainOwner("post-hide-maintenance"))return;
    if(!nativeForegroundFamilyAllowed())return;
    std::lock_guard hostLock(g_inputHostMx);
    std::lock_guard<std::mutex> leaseLock(g_msiNativeForegroundMx);
    if(!msiNativeForegroundReadyWorkAdmitted(ready))return;
    auto& s=g_msiNativeForegroundLease;
    if(s.coldReturnCycle)return; // only its original request may progress it
    if(s.startupReturnDeadline){(void)msiNativeForegroundStartupReturnStepLocked();return;}
    if(!s.active)nativeDesktopMouseAcknowledgeColdReturnLocked();
    if(!s.active && s.desktopMouse){
        // A consumed or withdrawn source fallback must not gate the new
        // visibility proof when both device refresh helpers finish quickly.
        auto due=s.desktopMouse->sourceRetryDue;
        if(due && (s.desktopMouse->sourceRetrySpent ||
            g_nativeDesktopMouseRequest.load(std::memory_order_acquire)!=s.desktopMouse))
            (void)g_desktopRefreshProofDue.compare_exchange_strong(due,0,std::memory_order_acq_rel);
    }
    const auto suspendSerial=g_sharedPowerSuspendSerial.load(std::memory_order_acquire);
    std::shared_ptr<const NativeDesktopMouseRequest> desktop;
    using namespace ymcc::msi::admissionLog;
    OwnerFacts admission;
    auto facts=msiNativeForegroundFacts(&desktop,&admission);
    if(!s.active && !desktop && facts.uiOwned && msiNativeForegroundWaitForLightDecision()){
        msiNativeForegroundLogAdmission(facts,admission,suspendSerial,Gate::lightDecision);return;
    }
    // VC-GPD-LIVE-HOST-NOT-COLD-20261111. Virtual/UI observations must not
    // manufacture native return duty. Do not use hostAbsent/MayEnter here:
    // it includes the very historical duty this cold observer must settle.
    if(!s.active && facts.nativeChoice && !facts.virtualEnabled && facts.uiOwned &&
        facts.powerReady && !facts.exitFence){
        const bool priorityMouse=desktop && desktop->externalLoan &&
            g_externalPriorityVirtualSuspended.load(std::memory_order_acquire);
        if(!(priorityMouse ? inputHostExternalMouseHistoryCleanLocked(*desktop) :
                inputHostNativeVisibilityColdReturnOrQueueLocked("native-ui-before-hide"))){
            msiNativeForegroundLogAdmission(facts,admission,suspendSerial,Gate::coldVisibilityReturn);return;
        }
        desktop.reset();
        facts=msiNativeForegroundFacts(&desktop,&admission); // cold return may have settled history
    }
    if(!s.postHideCycle && facts.nativeChoice && !facts.virtualEnabled && facts.uiOwned &&
        facts.powerReady && !facts.exitFence && msiNativeForegroundVirtualWorkHasPriority()){
        auto& retry=g_msiNativeForegroundRetry;
        retry.virtualYieldPower=facts.currentPower;retry.virtualYieldEdge=facts.currentEdge;
        retry.virtualYieldRequest=g_virtualStartProtection.view(inputHostStartProtectionNow()).requestId;
        retry.virtualYieldSuspendSerial=suspendSerial;
        retry.virtualYieldProfile=nativeForegroundProfile();
        g_msiNativeForegroundVirtualYieldPending.store(true,std::memory_order_release);
    }
    if(s.postHideCycle){
        if(g_msiNativeForegroundCyclePending)(void)msiNativeForegroundPollCycleLocked();
        if(!msiPostHideContextCurrentLocked())(void)msiPostHideCleanupLocked("post-hide-context-ended");
        return;
    }
    if(s.active){
        if(msiNativeForegroundHoldForVirtualLocked("native-owner-awaits-original-virtual-request")){
            if(!g_msiNativeForegroundCyclePending){
                // The same helper has ended. Resume each parked original work
                // item once while leaving its hide with the donor until apply.
                auto deferred=std::move(s.deferredVirtualWork);
                s.deferredVirtualWork.clear();
                for(const auto& reason:deferred){
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
                    if(g_msiNativeForegroundTestIo.virtualQueue){g_msiNativeForegroundTestIo.virtualQueue(reason);continue;}
#endif
                    (void)inputHostQueueLifecycleWork(reason.c_str());
                }
            }
            return;
        }
        if(!s.desktopMouse && !s.restorePending && !s.configurationReturned)msiNativeForegroundCollectGameArrivalsLocked(s);
        const bool suspendPending=g_sleepPowerDispatch.pendingSuspend();
        const bool leaseCurrent=!s.restorePending && msiNativeForegroundLeaseCurrent();
        if(!leaseCurrent && (suspendPending || g_sleepPowerDispatch.pendingSuspend()) &&
            msiNativeForegroundWin5SettledLeaseMayWaitForSuspendAdmission()){
            if(!s.pendingGameSources.empty())g_msiNativeForegroundWorkPowerDeferred.store(true,std::memory_order_release);
            return;
        }
        if(s.restorePending || !leaseCurrent || (s.cycleIssued && !s.cycleAccepted && !g_msiNativeForegroundCyclePending)){
            const auto cause=!s.restorePending && !leaseCurrent ? NativeDesktopReturn::OwnerRetired : NativeDesktopReturn::Normal;
            if(s.returnContinuationReceiptPending){
                s.returnContinuationReceiptPending=false;
                msiNativeForegroundReturnContinuationReceipt(s,"return-continuation-work-entry",GetTickCount64());
            }
            const bool restored=msiNativeForegroundRestoreLocked("foreground-or-config-transition",false,cause,&facts);
            if(!restored && !s.deferredVirtualWork.empty())(void)msiNativeForegroundVirtualHandoffLocked();
            if(!s.active && ymcc::msi::nativeForegroundMayEnter(msiNativeForegroundFacts()) &&
                s.attemptedEdge!=g_msiNativeForegroundEdge.load(std::memory_order_acquire))msiNativeForegroundQueue();
        }else{
            if(s.refreshSeriesActive){
                const int refresh=nativeForegroundRefreshLocked(false);
                if(refresh==2 || refresh==MsiNativeForegroundLease::kPowerDeferred)
                    (void)msiNativeForegroundRestoreLocked("game-interface-series-failed");
                else if(refresh==0){
                    if(!nativeDesktopMouseCompleteRefreshLocked())return;
                    publishWin5FseReaderAfterRefreshLocked(s);
                    msiNativeForegroundReceipt("config-cycle-accepted","native-foreground-entered");
                    if(!s.pendingGameSources.empty() || s.gameSourceRecheckUntil)msiNativeForegroundQueue();
                }
            }else if((s.msiDesktopSettle || (s.nativeRootPortCycle && s.desktopMouse)) && g_msiNativeForegroundCyclePending){
                // Keep any topology notice for the post-terminal proof.
                return;
            // MSI and ROG have one root helper rather than a GPD leaf series.
            }else if(s.desktopRefreshProofDeadline ||
                     ((s.profile==ymcc::nativeForeground::Profile::Msi || s.nativeRootPortCycle) && s.desktopMouse && s.cycleAccepted &&
                      !s.cycleForRestore && !g_nativeDesktopMouseRefreshed.load(std::memory_order_acquire))){
                if(nativeDesktopMouseCompleteRefreshLocked())
                    msiNativeForegroundReceipt("config-cycle-accepted","native-foreground-entered");
            }else if(!s.desktopMouse){
                msiNativeForegroundRefreshGameSourceLocked();
                if(s.active && !s.restorePending && !s.configurationReturned &&
                    !g_msiNativeForegroundCyclePending && !s.pendingGameSources.empty())msiNativeForegroundQueue();
            }
            else nativeDesktopMouseRecheckTopologyLocked(suspendPending);
        }
        return;
    }
    const auto admissionGate=classify(facts,admission);
    msiNativeForegroundLogAdmission(facts,admission,suspendSerial,admissionGate);
    if(!ymcc::msi::nativeForegroundMayEnter(facts)){
        // Public Ready can precede input recovery. Both ordinary foreground
        // edges and cold mouse requests can use the unbound queue. Recheck a
        // power-only refusal through the existing shared Ready continuation.
        if(!facts.powerReady && ymcc::msi::nativeForegroundScopeCurrent(facts))
            g_msiNativeForegroundWorkPowerDeferred.store(true,std::memory_order_release);
        return;
    }
    const auto sourceRescanUntil=std::exchange(s.sourceRescanUntil,0);
    using SameRootRecheck=MsiNativeForegroundLease::SameRootRecheck;
    const bool sourceRescanSameRoot=s.sourceBoundRecheck!=SameRootRecheck::None;
    const bool sourceRescan=sourceRescanUntil && s.attemptedEdge==facts.edge &&
        !desktop && !s.desktopMouse && s.power==facts.power && s.suspendSerial==suspendSerial &&
        s.profile==nativeForegroundProfile() && !g_sleepPowerDispatch.pendingSuspend() &&
        msiNativeForegroundRetryTick()<sourceRescanUntil;
    if(!sourceRescan && s.attemptedEdge==facts.edge &&
        (!desktop || s.desktopMouse!=desktop || !g_msiNativeForegroundSourceRetryNeeded ||
         !nativeDesktopMouseRetryMissingSourceLocked(*desktop,GetTickCount64())))return;
    g_msiNativeForegroundSourceSettleDue.store(0,std::memory_order_release);
    if(s.edge!=facts.edge || s.power!=facts.power || s.suspendSerial!=suspendSerial){
        s.sourceRescanSpent=false;
        s.sourceBoundRecheck=SameRootRecheck::None;
        s.sourceChainedDeadline=0;
    }
    if(sourceRescan)s.sourceRescanSpent=true;
    g_msiNativeForegroundSourceRetryNeeded=false;
    s.attemptedEdge=facts.edge;s.edge=facts.edge;s.power=facts.power;s.profile=nativeForegroundProfile();s.suspendSerial=suspendSerial;
    s.desktopMouse=desktop;
    const auto proofDeadline=sourceRescan && sourceRescanSameRoot?sourceRescanUntil:0;
    const auto proofExpired=[&]{return proofDeadline && msiNativeForegroundRetryTick()>=proofDeadline;};
    if(s.profile==ymcc::nativeForeground::Profile::Msi && g_msiNativeForegroundRetry.attempts && g_msiNativeForegroundRetry.edge==facts.edge &&
        g_msiNativeForegroundRetry.power==facts.power){
        HidHideVisibilitySnapshot control;
        const bool repair=!msiNativeForegroundSnapshot(control) || !control.valid ||
            !hidHideContainsPath(control.applications,W2U(hidHideCurrentModulePath()));
        const auto controlFacts=msiNativeForegroundFacts();
        if(!ymcc::msi::nativeForegroundMayEnter(controlFacts) ||
            controlFacts.currentPower!=facts.power || controlFacts.currentEdge!=facts.edge)return;
        if(repair)
            (void)msiNativeForegroundRepairReaderLocked(facts.power,facts.edge,s.suspendSerial);
        if(!ymcc::msi::nativeForegroundMayEnter(msiNativeForegroundFacts()))return;
    }
    s.xusbTargets.clear();
    std::vector<HidHidePhysicalIdentity> discovered;
    std::optional<bool> sourceDiscoveryComplete;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.sourceDiscovery)sourceDiscoveryComplete=g_msiNativeForegroundTestIo.sourceDiscovery(discovered);
    else if(g_msiNativeForegroundTestIo.candidates)discovered=g_msiNativeForegroundTestIo.candidates();else
#endif
    {
        bool complete=false;
        (void)hidHideResolvePhysicalIdentities(discovered,&complete);
        sourceDiscoveryComplete=complete;
    }
    std::vector<HidHidePhysicalIdentity> candidates;
    const bool msiMouse=s.desktopMouse && s.profile==ymcc::nativeForeground::Profile::Msi;
    const bool rogMouse=s.desktopMouse && s.profile==ymcc::nativeForeground::Profile::Rog;
    bool otherPhysicalMsiGameSource=false;
    for(const auto& source:discovered){
        const bool physical=source.resolved && !hidHideIsVirtualIdentity(source.deviceInstanceId,source.baseContainerDeviceInstanceId);
        if(s.profile==ymcc::nativeForeground::Profile::Msi && physical && source.vendorId==0x0db0 && source.productId==0x1902 && source.usagePage==1 &&
            (source.usage==4 || source.usage==5))otherPhysicalMsiGameSource=true;
        // MSI and ROG container paths may be empty. Prove the route below from
        // the unique active XUSB child; never choose by slot/VID alone.
        if(s.desktopMouse && !msiMouse && !rogMouse && (source.baseContainerDevicePath.empty() ||
            _wcsicmp(U2W(source.baseContainerDevicePath).c_str(),s.desktopMouse->route.c_str())!=0))continue;
        if(source.resolved && nativeIsolationGameInput(true,!physical,
            source.vendorId,source.productId,source.usagePage,source.usage))candidates.push_back(source);
    }
    // A unique 1901 alone is insufficient if a CURRENT 1902 gaming source is
    // also present (transient two-mode topology or another MSI controller).
    // Do not assume which one is this machine's integrated controller.
    std::vector<std::string> candidateRoots;
    for(const auto& candidate:candidates)candidateRoots.push_back(candidate.baseContainerDeviceInstanceId);
    facts.currentUniqueSource=nativeIsolationUniqueRoot(s.profile,candidateRoots) && !otherPhysicalMsiGameSource;
    if(!facts.currentUniqueSource){
        g_msiNativeForegroundSourceRetryNeeded=true;
        // After returning the USB root, Raw Input can miss the re-enumeration edge.
        // Spend the existing source retry once after settling, only for an empty scan.
        if(candidates.empty()){
            // Claw XInput returned at +728 ms with the HID collection still absent.
            // Move the same single probe later, without extending the startup deadline.
            if(s.desktopMouse)nativeDesktopMouseScheduleMissingSourceRetryLocked(*s.desktopMouse,GetTickCount64(),
                msiMouse && !s.desktopMouse->externalLoan && !otherPhysicalMsiGameSource ? 1200 : 450);
            else if(!s.sourceRescanSpent && (s.profile==ymcc::nativeForeground::Profile::Rog ||
                s.profile==ymcc::nativeForeground::Profile::Gpd)){
                s.sourceBoundRecheck=SameRootRecheck::None;
                g_msiNativeForegroundSourceSettleDue.store(msiNativeForegroundRetryTick()+kNativeForegroundSourceSettleDelayMs,
                    std::memory_order_release);
            }
        }
        msiNativeForegroundReceipt("deferred",otherPhysicalMsiGameSource?
            "mixed-msi-native-and-dinput-sources":"native-source-not-unique",
            otherPhysicalMsiGameSource?"mixed-msi-native-and-dinput-sources":
                candidates.empty()?"no-native-game-source":"native-root-not-unique-or-unrecognized",
            MsiNativeForegroundHelperReceipt::LeaseOwner,sourceDiscoveryComplete,nullptr,
            s.desktopMouse?nullptr:(sourceRescan?"same-edge-rescan":"regular"));return;
    }
    const auto source=candidates.front();
    if(msiMouse && (!sourceDiscoveryComplete.value_or(false) || !msiNativeGameCollection(source.deviceInstanceId))){
        msiNativeForegroundReceipt("deferred","msi-desktop-game-source-unverified");return;
    }
    if(sourceRescan && sourceRescanSameRoot && ascii_lower(source.baseContainerDeviceInstanceId)!=ascii_lower(s.root)){
        msiNativeForegroundReceipt("deferred","replacement-source-root-changed");return;
    }
    s.root=source.baseContainerDeviceInstanceId;
    const bool classic=nativeAllyClassicRoot(s.root);
    if(!nativeForegroundRootCandidate(s.root) && !classic){
        g_msiNativeForegroundSourceRetryNeeded=true;msiNativeForegroundReceipt("deferred","native-source-usb-root-unverified");return;
    }
    s.nativeRootPortCycle=nativeRogCycleRoot(s.profile,s.root);
    auto locations=msiForegroundIsolationLocations(s.root);
    if(classic){
        const char* blocker=nullptr;
        if(source.vendorId!=0x045e || source.productId!=0x028e)blocker="rc71l-source-mismatch";
        else if(!sourceDiscoveryComplete.value_or(false))blocker="rc71l-discovery-incomplete";
        else (void)nativeAllyClassicInternal(s.root,locations,&blocker);
        if(blocker){
            if(s.desktopMouse && (strcmp(blocker,"rc71l-discovery-incomplete")==0 ||
               strcmp(blocker,"rc71l-port-not-ready")==0 || strcmp(blocker,"rc71l-connector-unavailable")==0)){
                g_msiNativeForegroundSourceRetryNeeded=true;
                nativeDesktopMouseScheduleMissingSourceRetryLocked(*s.desktopMouse,GetTickCount64());
            }
            msiNativeForegroundReceipt("deferred","rc71l-internal-source-unverified",blocker,
                MsiNativeForegroundHelperReceipt::LeaseOwner,sourceDiscoveryComplete);return;
        }
        // Do not let a shared ACPI alias satisfy later same-location checks.
        locations.assign(1,kAllyClassicPort);
    }
    if(sourceRescan && sourceRescanSameRoot && !ymcc::msi::samePhysicalLocation(s.locations,locations)){
        msiNativeForegroundReceipt("deferred","replacement-source-location-changed");return;
    }
    s.locations=std::move(locations);
    if(s.desktopMouse && s.desktopMouse->externalLoan){
        const auto& loan=*s.desktopMouse->externalLoan;
        if(!externalPriorityDesktopMouseLoanCurrent(*s.desktopMouse) ||
            (loan.externalOnly && (!sourceDiscoveryComplete.value_or(false) || discovered.size()!=1)) ||
            hidHideUpper(s.root)!=loan.root || s.locations.empty() ||
            hidHideUpper(W2U(s.locations.front()))!=loan.location){
            msiNativeForegroundReceipt("deferred","external-priority-loan-identity-changed");return;
        }
    }
    if(s.locations.empty()){
        g_msiNativeForegroundSourceRetryNeeded=true;
        // Input can return before the exact USB root exposes its location.
        if(s.desktopMouse)nativeDesktopMouseScheduleMissingSourceRetryLocked(*s.desktopMouse,GetTickCount64());
        msiNativeForegroundReceipt("deferred","physical-location-unresolved");return;
    }
    // Capture the existing admission result, not a new XUSB/PnP lookup.
    if(!s.desktopMouse && s.profile==ymcc::nativeForeground::Profile::Gpd && nativeDesktopMouseSupported())
        s.summonMouseRoute=U2W(source.baseContainerDevicePath);
    struct AdmissionGameSourceWatch {
        const MsiNativeForegroundLease& lease;
        bool armed;
        ~AdmissionGameSourceWatch(){if(armed && !lease.active)msiNativeForegroundSetGameSourceWatchLocked(0);}
    } gameSourceWatch{s,!s.desktopMouse && (s.profile==ymcc::nativeForeground::Profile::Rog ||
        s.profile==ymcc::nativeForeground::Profile::Gpd)};
    if(gameSourceWatch.armed)msiNativeForegroundSetGameSourceWatchLocked(s.edge,&s.root);
    bool inventoryComplete=false;std::vector<HidHideInterfaceRecord> inventory;
    const char* inventoryIncompleteStage=nullptr;
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
    if(g_msiNativeForegroundTestIo.inventory){
        inventory=g_msiNativeForegroundTestIo.inventory(source);
        inventoryComplete=!g_msiNativeForegroundTestIo.inventoryComplete || g_msiNativeForegroundTestIo.inventoryComplete();
    }else
#endif
    inventory=hidHideBuildSourceInterfaceInventory(s.root,source.deviceInstanceId,&inventoryComplete,&inventoryIncompleteStage);
    if((s.profile==ymcc::nativeForeground::Profile::Rog || s.profile==ymcc::nativeForeground::Profile::Gpd || s.desktopMouse) && !inventoryComplete){
        g_msiNativeForegroundSourceRetryNeeded=true;
        // The route can be visible before its HID inventory settles. Share
        // the empty-source/Raw Input retry budget and rerun all admission checks.
        if(s.desktopMouse)nativeDesktopMouseScheduleMissingSourceRetryLocked(*s.desktopMouse,GetTickCount64());
        else if((s.nativeRootPortCycle || s.profile==ymcc::nativeForeground::Profile::Gpd) && !s.sourceRescanSpent){
            s.sourceBoundRecheck=SameRootRecheck::HidInventory;
            g_msiNativeForegroundSourceSettleDue.store(msiNativeForegroundRetryTick()+kNativeForegroundSourceSettleDelayMs,
                std::memory_order_release);
        }
        msiNativeForegroundReceipt("deferred","game-interface-inventory-incomplete",inventoryIncompleteStage);return;
    }
    auto targets=s.profile==ymcc::nativeForeground::Profile::Msi?hidHidePhysicalTargets(source):std::vector<std::string>{source.deviceInstanceId};
    bool mainCurrent=false,otherGameCurrent=false;
    for(const auto& item:inventory)if(nativeIsolationGameInput(
        ascii_lower(item.baseContainerDeviceInstanceId)==ascii_lower(s.root),
        hidHideIsVirtualIdentity(item.instanceId,item.baseContainerDeviceInstanceId),item.vendorId,item.productId,item.usagePage,item.usage)){
        if(ascii_lower(item.instanceId)==ascii_lower(source.deviceInstanceId))mainCurrent=true;
        else otherGameCurrent=true;
        hidHideAppendTarget(targets,item.instanceId);
    }
    const auto xusb=msiNativeForegroundXusbInventory(source);
    const auto scheduleXusbRecheck=[&](){
        if(s.desktopMouse || !(s.nativeRootPortCycle || s.profile==ymcc::nativeForeground::Profile::Gpd) ||
            !inventoryComplete || !mainCurrent || targets.size()>16)return;
        const bool progressed=sourceRescan && s.sourceBoundRecheck==SameRootRecheck::HidInventory;
        if(s.sourceRescanSpent && !progressed)return;
        const auto due=msiNativeForegroundRetryTick()+kNativeForegroundSourceSettleDelayMs;
        if(progressed && due>=sourceRescanUntil)return;
        g_msiNativeForegroundSourceRetryNeeded=true;
        s.sourceBoundRecheck=progressed?SameRootRecheck::XusbAfterHidInventory:SameRootRecheck::XusbMissing;
        s.sourceChainedDeadline=progressed?sourceRescanUntil:0;
        g_msiNativeForegroundSourceSettleDue.store(due,std::memory_order_release);
    };
    if(!xusb.complete){
        if(s.desktopMouse)g_msiNativeForegroundSourceRetryNeeded=true;
        if(msiNativeForegroundXusbInventoryMaySettle(xusb)){
            if(!s.desktopMouse)scheduleXusbRecheck();
            else if(mainCurrent && targets.size()<=16)
                nativeDesktopMouseScheduleMissingSourceRetryLocked(*s.desktopMouse,GetTickCount64());
        }
        msiNativeForegroundReceipt("deferred",xusb.reason.c_str());return;
    }
    s.xusbTargets.clear();
    for(const auto& item:xusb.interfaces)if(nativeForegroundCurrentXusbTargetAdmitted(s.root,item)){
        hidHideAppendTarget(targets,item.instanceId);
        hidHideAppendTarget(s.xusbTargets,item.instanceId);
    }
    if(classic && (s.xusbTargets.size()!=1 || xusb.interfaces.size()!=1)){
        msiNativeForegroundReceipt("deferred","rc71l-exact-xusb-unverified");return;
    }
    // The ROG root-port route never disables a HID leaf. Keep the leaf
    // quarantine for every route that actually requests HID-node refresh.
    for(const auto& target:targets)if(!s.nativeRootPortCycle && !ymcc::nativeForeground::gameNodeRefreshMutationAllowed(s.profile,s.root,target)){
        g_msiNativeForegroundSourceRetryNeeded=false;
        msiNativeForegroundReceipt("deferred","rog-hid-game-node-refresh-unvalidated");return;
    }
    if(s.desktopMouse && s.xusbTargets.size()!=1){
        // A missing interface can settle on the existing exact-source retry;
        // an ambiguous complete inventory cannot spend that retry.
        if(s.xusbTargets.empty()){
            g_msiNativeForegroundSourceRetryNeeded=true;
            if(xusb.interfaces.empty() && mainCurrent && targets.size()<=16)
                nativeDesktopMouseScheduleMissingSourceRetryLocked(*s.desktopMouse,GetTickCount64());
        }
        msiNativeForegroundReceipt("deferred","desktop-xusb-target-not-unique");return;
    }
    // A child-only restart does not take the helper's GPD USB port-cycle path.
    if(s.profile==ymcc::nativeForeground::Profile::Msi && !s.desktopMouse){
        s.msiCompositePath=xusb.interfaces.size()==1?xusb.interfaces.front().interfacePath:std::wstring{};
    }
    if(msiMouse && (otherGameCurrent || !msiNativeCompositeRoute(s.root,xusb,s.desktopMouse->route))){
        msiNativeForegroundReceipt("deferred","msi-desktop-composite-route-unverified");return;
    }
    if(rogMouse && (!s.nativeRootPortCycle || !sourceDiscoveryComplete.value_or(false) || !mainCurrent ||
       otherGameCurrent || !nativeRogDesktopRoute(s.root,xusb,s.desktopMouse->route,source.deviceInstanceId))){
        msiNativeForegroundReceipt("deferred","rog-desktop-game-route-unverified");return;
    }
    if(s.desktopMouse && !msiMouse && !rogMouse && !nativeDesktopMouseExactXusbRoot(s.root,s.xusbTargets)){
        msiNativeForegroundReceipt("deferred","desktop-xusb-target-not-exact-root");return;
    }
    if(s.desktopMouse)s.desktopHiddenTargets=targets;
    if(s.profile!=ymcc::nativeForeground::Profile::Msi && s.xusbTargets.empty()){
        g_msiNativeForegroundSourceRetryNeeded=true;
        if(msiNativeForegroundXusbInventoryMaySettle(xusb))scheduleXusbRecheck();
        msiNativeForegroundReceipt("deferred","current-xusb-game-interface-unverified");return;
    }

    if(!ymcc::msi::samePhysicalLocation(s.locations,msiForegroundIsolationLocations(s.root))){
        g_msiNativeForegroundSourceRetryNeeded=true;
        msiNativeForegroundReceipt("deferred","xusb-source-location-changed");return;
    }
    facts.gameInput=mainCurrent && targets.size()<=16;
    facts.virtualSource=hidHideIsVirtualIdentity(source.deviceInstanceId,s.root);
    bool visibilityTimedOut=false;
    const bool beforeRead=msiNativeForegroundSnapshot(s.before,&visibilityTimedOut,proofDeadline);
    msiNativeForegroundReadOnlyFilterAuditLocked(facts,"before-hide",s.before,beforeRead);
    if(!beforeRead){
        // A transient pre-hide query failure produces no device arrival event.
        // Share the single source retry; re-prove the route and filter from scratch.
        if(msiMouse && visibilityTimedOut && !s.desktopMouse->externalLoan && facts.gameInput && !facts.virtualSource &&
           !s.desktopMouse->sourceRetrySpent && nativeDesktopMouseRequestCurrent(*s.desktopMouse) &&
           nativeDesktopMouseRequestMatches(*s.desktopMouse) && !g_sleepPowerDispatch.pendingSuspend()){
            g_msiNativeForegroundSourceRetryNeeded=true;
            nativeDesktopMouseScheduleMissingSourceRetryLocked(*s.desktopMouse,GetTickCount64());
        }
        const bool retryGpdTimeout=s.profile==ymcc::nativeForeground::Profile::Gpd && inventoryComplete && visibilityTimedOut;
        if(!s.desktopMouse && (s.nativeRootPortCycle || retryGpdTimeout) && !s.sourceRescanSpent && facts.gameInput && !facts.virtualSource){
            s.sourceBoundRecheck=SameRootRecheck::VisibilityRead;
            g_msiNativeForegroundSourceSettleDue.store(msiNativeForegroundRetryTick()+kNativeForegroundSourceSettleDelayMs,
                std::memory_order_release);
        }
        msiNativeForegroundReceipt("deferred","visibility-query-failed");return;
    }
    if(proofExpired()){
        msiNativeForegroundReceipt("deferred","visibility-recheck-expired");return;
    }
    if(proofDeadline && !ymcc::msi::samePhysicalLocation(s.locations,msiForegroundIsolationLocations(s.root))){
        msiNativeForegroundReceipt("deferred","visibility-recheck-location-changed");return;
    }
    const auto readerPath=W2U(hidHideCurrentModulePath());
    if(s.desktopMouse && s.desktopMouse->externalLoan &&
        ((!s.desktopMouse->externalLoan->externalOnly &&
          (!s.before.cloaking || !hidHideContainsPath(s.before.applications,readerPath))) ||
         std::any_of(targets.begin(),targets.end(),[&](const auto& target){
             return hidHideContainsPath(s.before.hidden,target);
         }))){
        msiNativeForegroundReceipt("deferred","external-priority-loan-visibility-changed");return;
    }
    if(s.profile==ymcc::nativeForeground::Profile::Gpd &&
        g_machineIdentity.deviceClass=="HandheldCompanion.Devices.GPDWin5" &&
        s.before.valid && facts.gameInput && !facts.virtualSource && !readerPath.empty() &&
        hidHideInverseApplicationListState(s.before.inverseRaw)=="off" &&
        !hidHideContainsPath(s.before.applications,readerPath) && msiNativeForegroundLeaseCurrent()){
        if(!msiNativeForegroundRepairReaderLocked(s.power,s.edge,s.suspendSerial,proofDeadline)){
            msiNativeForegroundReceipt("deferred","native-reader-registration-not-acknowledged");return;
        }
        HidHideVisibilitySnapshot repaired;
        if(!msiNativeForegroundLeaseCurrent() || !msiNativeForegroundSnapshot(repaired,nullptr,proofDeadline) || !repaired.valid ||
            hidHideInverseApplicationListState(repaired.inverseRaw)!="off" ||
            !hidHideContainsPath(repaired.applications,readerPath)){
            msiNativeForegroundReceipt("deferred","native-reader-registration-not-verified");return;
        }
        if(!msiNativeForegroundLeaseCurrent() || !ymcc::msi::samePhysicalLocation(s.locations,msiForegroundIsolationLocations(s.root))){
            msiNativeForegroundReceipt("deferred","native-reader-registration-owner-or-location-changed");return;
        }
        s.before=std::move(repaired);
        msiNativeForegroundReceipt("reader-registration-verified","current-native-reader-restored");
    }
    try {
        s.diagnosticSelectedPaths.clear();
        for(const auto& target:targets)s.diagnosticSelectedPaths.push_back(U2W(target));
        s.diagnosticSelectedPathsComplete=facts.gameInput&&!facts.virtualSource;
        s.diagnosticBeforeConfiguration=msiNativeForegroundConfigurationEvidence(s.before,
            s.diagnosticSelectedPaths,s.diagnosticSelectedPathsComplete,{});
    } catch(...) {
        s.diagnosticSelectedPaths.clear();s.diagnosticSelectedPathsComplete=false;
        s.diagnosticBeforeConfiguration=nullptr;
    }
    facts.readerExempt=hidHideContainsPath(s.before.applications,readerPath);
    if(s.desktopMouse&&!s.desktopMouse->reader.empty())
        facts.readerExempt=facts.readerExempt&&hidHideContainsPath(s.before.applications,W2U(s.desktopMouse->reader));
    facts.inverseOff=hidHideInverseApplicationListState(s.before.inverseRaw)=="off";
    std::shared_ptr<const NativeDesktopMouseRequest> currentDesktop;
    const auto now=msiNativeForegroundFacts(&currentDesktop);facts.currentEdge=now.currentEdge;facts.currentPower=now.currentPower;
    facts.uiOwned=now.uiOwned;facts.powerReady=now.powerReady;facts.nativeChoice=now.nativeChoice;
    facts.virtualEnabled=now.virtualEnabled;facts.hostAbsent=now.hostAbsent;facts.exitFence=now.exitFence;facts.borrowBusy=now.borrowBusy;
    const bool sameSuspend=s.suspendSerial==g_sharedPowerSuspendSerial.load(std::memory_order_acquire);
    const bool singleRogGame=s.profile==ymcc::nativeForeground::Profile::Rog && candidates.size()==1 &&
        mainCurrent && !otherGameCurrent && targets.size()==1 && xusb.interfaces.size()==1;
    if(s.desktopMouse!=currentDesktop||!ymcc::msi::nativeForegroundMayHide(facts) || !sameSuspend){
        // RC73XA 224233 edges 7/9/11: focus left during the read. A lost
        // foreground must veto isolation, not discard a complete read-only
        // warning. No handoff to another owner, no new discovery or write.
        if(singleRogGame && !s.desktopMouse && !currentDesktop && !facts.uiOwned && sameSuspend &&
           facts.powerReady && facts.power==facts.currentPower && facts.nativeChoice && !facts.virtualEnabled &&
           facts.hostAbsent && !facts.exitFence && !facts.borrowBusy && facts.readerExempt && facts.inverseOff &&
           !facts.virtualSource && !proofExpired() && !g_sleepPowerDispatch.pendingSuspend())
            ymcc::rogSourceReturn::observeColdGame(source,s.before,s.xusbTargets);
        // A missing current gaming interface can be retried on source return,
        // but broken/unknown HidHide ownership is NOT a source-retry signal.
        g_msiNativeForegroundSourceRetryNeeded=!mainCurrent && targets.size()<=16 &&
            ymcc::msi::nativeForegroundMayEnter(facts) && facts.readerExempt && facts.inverseOff;
        if(gameSourceWatch.armed && !currentDesktop && !s.sourceRescanSpent && sameSuspend &&
            inventoryComplete && otherGameCurrent && s.before.valid && !facts.virtualSource &&
            g_msiNativeForegroundSourceRetryNeeded && !g_sleepPowerDispatch.pendingSuspend()){
            s.sourceBoundRecheck=SameRootRecheck::ReplacedGameInterface;
            s.sourceRescanUntil=msiNativeForegroundRetryTick()+kNativeForegroundSourceRescanWindowMs;
            msiNativeForegroundReceipt("source-recheck-queued","current-same-root-game-interface-replaced");
            msiNativeForegroundQueue();
        }
        const char* blocker="source-contract";
        if(!sameSuspend || !facts.powerReady || facts.power!=facts.currentPower)blocker="power-context-changed";
        else if(s.desktopMouse!=currentDesktop || !facts.uiOwned || facts.edge!=facts.currentEdge)blocker="foreground-owner-changed";
        else if(facts.borrowBusy || !facts.nativeChoice || facts.virtualEnabled || !facts.hostAbsent || facts.exitFence)blocker="lifecycle-owner-busy-or-retired";
        else if(!facts.inverseOff)blocker="inverse-not-off";
        else if(!facts.readerExempt)blocker="reader-not-exempt";
        else if(!mainCurrent)blocker="current-game-interface-missing";
        else if(targets.size()>16)blocker="target-limit";
        msiNativeForegroundReceipt("deferred","native-visibility-contract-not-admitted",blocker);return;
    }
    if(!s.desktopMouse && msiNativeForegroundWaitForLightDecision()){
        s.attemptedEdge=0;
        return;
    }
    s.win5FseRootRefresh=false;
    s.win5GameRootRefresh=false;
    if(!s.desktopMouse && nativeForegroundIsExactWin5() && nativeDesktopMouseExactXusbRoot(s.root,s.xusbTargets)){
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
        if(g_msiNativeForegroundTestIo.xboxFse)s.win5FseRootRefresh=g_msiNativeForegroundTestIo.xboxFse();
        else
#endif
        s.win5FseRootRefresh=ymccBackgroundUi::fseActive();
        if(!s.win5FseRootRefresh){
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
            if(g_msiNativeForegroundTestIo.fullscreenGame)
                s.win5GameRootRefresh=g_msiNativeForegroundTestIo.fullscreenGame();
            else
#endif
            s.win5GameRootRefresh=nativeForegroundBoundFullscreenGame();
        }
    }
    if(s.win5ExactRootRefresh() && !msiNativeForegroundLeaseCurrent())return;
    try{msiNativeForegroundReceipt("before-hide","native-input-before-visibility-write");}catch(...){}
    if(proofExpired()){
        msiNativeForegroundReceipt("deferred","visibility-recheck-expired");return;
    }
    // Already under the Host lock, before any hide. Reuse this inventory only.
    s.inheritedAllyGameOnly=false;
    if(singleRogGame){
        ymcc::rogSourceReturn::observeColdGame(source,s.before,s.xusbTargets);
        s.inheritedAllyGameOnly=s.nativeRootPortCycle && !nativeAllyXVisibilityProfile().empty() &&
            s.xusbTargets.size()==1 && ascii_lower(s.xusbTargets.front())==ascii_lower(source.deviceInstanceId) &&
            ymcc::nativeRefreshWriter::detail::allyXInstance(source.deviceInstanceId) &&
            ymcc::nativeRefreshWriter::detail::allyXInstance(s.root,true) && s.before.valid && s.before.cloaking &&
            hidHideContainsPath(s.before.hidden,source.deviceInstanceId) && !hidHideContainsPath(s.before.hidden,s.root);
    }
    if(!msiNativeForegroundDurableHide(source,targets,s.before)){
        msiNativeForegroundReceipt("deferred","durable-native-hide-not-admitted");return;
    }
    bool expiredAfterReservation=proofExpired();
    bool ownerCurrent=!expiredAfterReservation && msiNativeForegroundLeaseCurrent();
    bool locationChanged=false;
    if(proofDeadline && ownerCurrent){
        // Reservation may have outlived this location proof. Validate the same
        // root once more before the first write, then recheck the time and owner.
        locationChanged=!ymcc::msi::samePhysicalLocation(s.locations,msiForegroundIsolationLocations(s.root));
        expiredAfterReservation=proofExpired();
        ownerCurrent=!expiredAfterReservation && msiNativeForegroundLeaseCurrent();
    }
    if(!ownerCurrent || locationChanged){
        if(s.nativeVisibilitySession)(void)msiNativeForegroundRestoreLocked(expiredAfterReservation?
            "native-recheck-expired-after-reservation":locationChanged?"visibility-recheck-location-changed":
            "native-owner-retired-after-reservation",false,NativeDesktopReturn::OwnerRetired);
        else if(expiredAfterReservation || locationChanged)msiNativeForegroundReceipt("deferred",
            expiredAfterReservation?"visibility-recheck-expired":"visibility-recheck-location-changed");
        return;
    }
    if(s.desktopMouse && !nativeDesktopMouseBeginVisibilityLocked(*s.desktopMouse)){
        if(s.nativeVisibilitySession)(void)msiNativeForegroundRestoreLocked("desktop-focus-retired-before-hide",false,NativeDesktopReturn::OwnerRetired);
        return;
    }
    s.active=true;
    if(!s.desktopMouse && !gameSourceWatch.armed)msiNativeForegroundSetGameSourceWatchLocked(s.edge);
    if(!s.before.cloaking){
        s.cloakChanged=true;
        if(!hardwareWriteAllowed() || s.suspendSerial!=g_sharedPowerSuspendSerial.load(std::memory_order_acquire) ||
            !msiNativeForegroundCloak(true)){
            (void)msiNativeForegroundRestoreLocked("cloak-enable-failed");return;
        }
    }
    bool ok=true;
    for(const auto& target:targets){
        if(!msiNativeForegroundLeaseCurrent()){ok=false;break;}
        if(hidHideContainsPath(s.before.hidden,target))continue;
        if(!msiNativeForegroundBeforeHideDispatch(target)){ok=false;break;}
        const auto wide=U2W(target);s.owned.push_back(wide);
        if(!hardwareWriteAllowed() || s.suspendSerial!=g_sharedPowerSuspendSerial.load(std::memory_order_acquire) ||
            !msiNativeForegroundVisibility(wide,true)){ok=false;break;}
    }
    HidHideVisibilitySnapshot after;
    if(ok)ok=msiNativeForegroundSnapshot(after) && after.cloaking &&
        hidHideInverseApplicationListState(after.inverseRaw)=="off" &&
        hidHideContainsPath(after.applications,W2U(hidHideCurrentModulePath()));
    if(ok && s.desktopMouse && !s.desktopMouse->reader.empty())
        ok=hidHideContainsPath(after.applications,W2U(s.desktopMouse->reader));
    if(ok)for(const auto& target:targets)ok=hidHideContainsPath(after.hidden,target) && ok;
    if(!ok || !msiNativeForegroundLeaseCurrent()){
        (void)msiNativeForegroundRestoreLocked("hide-failed-or-owner-changed",false,
            ok?NativeDesktopReturn::OwnerRetired:NativeDesktopReturn::Normal);
        return;
    }
    s.diagnosticHiddenConfiguration=msiNativeForegroundConfigurationEvidence(after,
        s.diagnosticSelectedPaths,s.diagnosticSelectedPathsComplete,s.owned);
    if(!s.desktopMouse && !s.win5GameRootRefresh && s.profile==ymcc::nativeForeground::Profile::Gpd &&
        g_machineIdentity.deviceClass=="HandheldCompanion.Devices.GPDWin5") {
        try {
            auto permit=std::make_shared<ymcc::isolationhid::Permit>();
            permit->power=s.power;permit->edge=s.edge;permit->suspendSerial=s.suspendSerial;
            permit->root=U2W(s.root);permit->preferredPath=U2W(source.sourcePath);
            // The port refresh can invalidate a handle and spend its bind
            // retries. Start this reader with a fresh budget after retirement.
            if(s.win5FseRootRefresh)s.win5FseReaderAfterRefresh=std::move(permit);
            else g_controllerIsolationHidPermit.store(std::move(permit),std::memory_order_release);
        } catch(...) {
            (void)msiNativeForegroundRestoreLocked("native-hid-reader-permit-unavailable");return;
        }
    }
    // Existing consumers can keep reading through pre-hide handles. The ROG
    // route now uses the exact-root USB port cycle instead of a HID-leaf
    // disable/enable. Helper completion remains separate from input proof.
    // Refresh is necessary for consumers with handles opened before this hide.
    // It requests the SAME physical root, not a blanket restart or mode toggle.
    const int cycle=nativeForegroundRefreshLocked(false);
    if(cycle==2 || cycle==MsiNativeForegroundLease::kPowerDeferred){(void)msiNativeForegroundRestoreLocked("hide-refresh-failed");return;}
    if(cycle==0){
        if(!nativeDesktopMouseCompleteRefreshLocked())return;
        publishWin5FseReaderAfterRefreshLocked(s);
    }
    msiNativeForegroundReceipt(cycle==0?"config-cycle-accepted":"hide-wait",cycle==0?"native-foreground-entered":"port-refresh-pending");
}
// A late same-root game leaf can replace an interface still owned by native
// isolation. Return the whole original set rather than starting a Host that
// cannot durably accept it. This observation never admits a virtual hide.
static bool msiNativeForegroundUntransferableGpdHandoffLocked(const std::string& reason) noexcept {
    try {
        const auto& s=g_msiNativeForegroundLease;
        if(!s.virtualHandoffHeld || g_inputHostProcess || g_hidHideVisibilityJournal.active ||
            !msiNativeForegroundVirtualHandoffContextLocked() ||
            !msiNativeForegroundGpdTerminalGameWriterReturnedLocked() ||
            s.gameSourceCandidate.empty() || !hidHideContainsPath(s.owned,s.gameSourceCandidate))return false;
        ymcc::inputHost::queuedPlayerStart::Work work;
        if(!ymcc::inputHost::queuedPlayerStart::decode(reason,work) || !work.bound ||
            work.request!=s.virtualHandoffRequest || ymcc::inputHost::queuedPlayerStart::stale(work))return false;
        const auto topology=g_xinputTopologyEpoch.load(std::memory_order_acquire);
        const auto identity=g_hidResolveCacheGeneration.load(std::memory_order_acquire);
        const auto source=g_msiMainSourceRevision.load(std::memory_order_acquire);
        const auto proven=[&](const std::string& path){
#ifdef YMCC_MSI_FOREGROUND_ISOLATION_TEST
            if(!g_msiNativeForegroundTestIo.handoffPathProven)return false;
            return g_msiNativeForegroundTestIo.handoffPathProven(s.root,path);
#else
            return ymcc::targetReturn::physicalPath::verify(s.root,path).proven();
#endif
        };
        if(!proven(s.gameSourceCandidate))return false;
        for(const auto& path:s.owned){
            const auto target=W2U(path);
            if(ascii_lower(target)==ascii_lower(s.gameSourceCandidate) || proven(target))continue;
            return topology==g_xinputTopologyEpoch.load(std::memory_order_acquire) &&
                identity==g_hidResolveCacheGeneration.load(std::memory_order_acquire) &&
                source==g_msiMainSourceRevision.load(std::memory_order_acquire) &&
                msiNativeForegroundVirtualHandoffContextLocked() && !ymcc::inputHost::queuedPlayerStart::stale(work);
        }
        return false;
    }catch(...){return false;}
}
static bool msiNativeForegroundBeforeVirtualWork(const std::string& reason) {
    // Retire a stale private cleanup before it can restore another family lease.
    if(msiPostHideCleanupIsWork(reason)){
        std::lock_guard hostLock(g_inputHostMx);
        if(!msiPostHideCleanupWorkCurrentLocked(reason)){
            msiPostHideCleanupWorkRetiredLocked(reason,"before-lifecycle-work");return false;
        }
    }
    if(!nativeForegroundFamilyAllowed() && !g_postHideCycleOwned.load(std::memory_order_acquire))return true;
    std::lock_guard hostLock(g_inputHostMx);
    // Delayed partial-Start cleanup owns its captured Host tuple. Reject it
    // under this same lock before native lease, hide or helper side effects.
    if(!ymcc::inputHost::partialStartCleanup::current(reason,g_inputHostEpoch,g_inputHostRunId)){
        try{appendNativeLifecycleLog("input-host-lifecycle-work",{{"action","retired-cleanup"},
            {"reason","partial-start-owner-retired-or-malformed"},{"stage","before-native-foreground-work"},
            {"queuedReason",reason.substr(0,256)},{"currentHostEpoch",g_inputHostEpoch},
            {"nativeLeaseTouched",false},{"targetCommandsSent",false}});}catch(...){}
        return false;
    }
    std::lock_guard<std::mutex> leaseLock(g_msiNativeForegroundMx);
    if(g_msiNativeForegroundSourceRetryNeeded && inputHostConfiguredPersona()!="disabled")
        g_msiNativeForegroundSourceRetryNeeded=false; // virtual route clears native-only retry work
    if(g_msiNativeForegroundLease.coldReturnCycle){
        const bool fault=reason=="frame-receipt-fault" || reason.rfind("fault-stop:",0)==0;
        if(!fault && msiColdReturnContextCurrentLocked())return false;
        return msiColdReturnCleanupLocked("cold-before-new-work");
    }
    if(!g_msiNativeForegroundLease.active){
        // Normal Stop must remain reachable while the current Host/journal owns
        // the device. Cold responsibility is consumed only after that return.
        if(g_inputHostProcess || g_hidHideVisibilityJournal.active)return true;
        // Exact retained return work owns this endpoint debt, not cold history.
        if(reason=="quarantine-endpoint-absent" &&
                (g_inputHostReleaseQuarantined || g_msiSteamDeckReleaseDebt.required()))return true;
        return inputHostNativeVisibilityColdReturnOrQueueLocked("before-virtual-work");
    }
    const bool mandatoryFault=reason=="frame-receipt-fault" || reason.rfind("fault-stop:",0)==0;
    if(!g_realStickTest.virtualTargetEnabled && inputHostConfiguredPersona()=="disabled" &&
        !g_msiNativeForegroundLease.postHideCycle && !mandatoryFault && !msiNativeForegroundVirtualWorkHasPriority())return true;
    if(g_msiNativeForegroundLease.postHideCycle){
        if(msiPostHideContextCurrentLocked())return false; // original Start is the sole waiter
        if(msiPostHideCleanupLocked("post-hide-before-new-work"))return true;
        auto& pending=g_msiNativeForegroundLease.deferredVirtualWork;
        if(std::find(pending.begin(),pending.end(),reason)==pending.end())pending.push_back(reason);
        return false;
    }
    auto& lease=g_msiNativeForegroundLease;
    if(mandatoryFault && lease.profile!=ymcc::nativeForeground::Profile::Gpd){
        auto& pending=lease.deferredVirtualWork;
        pending.erase(std::remove_if(pending.begin(),pending.end(),[](const std::string& queued){
            ymcc::inputHost::queuedPlayerStart::Work work;
            return ymcc::inputHost::queuedPlayerStart::decode(queued,work) &&
                ymcc::inputHost::queuedPlayerStart::startReason(work.bound?work.reason:queued);
        }),pending.end());
    }
    if(mandatoryFault && lease.profile==ymcc::nativeForeground::Profile::Gpd)lease.virtualContinuationEnded=true;
    const bool cancelHandoff=mandatoryFault && lease.profile==ymcc::nativeForeground::Profile::Gpd &&
        (lease.virtualHandoffHeld || msiNativeForegroundVirtualHandoffContextLocked());
    if(cancelHandoff){
        lease.virtualHandoffHeld=false;lease.virtualHandoffRequest=0;
        lease.deferredVirtualWork.clear();
    }
    const bool preserved=!cancelHandoff && msiNativeForegroundHoldForVirtualLocked("virtual-request-awaits-native-helper");
    bool returnBeforeStart=false;
    if(preserved && !g_msiNativeForegroundCyclePending){
        returnBeforeStart=msiNativeForegroundUntransferableGpdHandoffLocked(reason);
        if(!returnBeforeStart)return true;
        lease.virtualContinuationEnded=true; // no transfer or inverse-refresh shortcut for this donor
    }
    if((!preserved || returnBeforeStart) &&
        (msiNativeForegroundRestoreLocked(returnBeforeStart?"native-handoff-ancestry-unproven-before-host":"handoff-to-virtual-route") ||
         msiNativeForegroundVirtualHandoffLocked()))return true;
    auto& deferred=g_msiNativeForegroundLease.deferredVirtualWork;
    if(std::find(deferred.begin(),deferred.end(),reason)==deferred.end())deferred.push_back(reason);
    msiNativeForegroundReceipt("virtual-work-deferred","same-native-ownership-still-unresolved");
    return false;
}
static void msiNativeForegroundMaintainConfigReturn() {
    const auto nextDue=g_nativeForegroundReturnRetryDue.load(std::memory_order_acquire);
    if(!nextDue || msiNativeForegroundRetryTick()<nextDue)return;
    std::unique_lock<InputHostMutex> hostLock(g_inputHostMx,std::try_to_lock);
    if(!hostLock.owns_lock())return;
    std::unique_lock leaseLock(g_msiNativeForegroundMx,std::try_to_lock);
    if(!leaseLock.owns_lock())return;
    auto& s=g_msiNativeForegroundLease;
    const auto due=g_nativeForegroundReturnRetryDue.load(std::memory_order_relaxed);
    if(s.startupReturnDeadline && due && msiNativeForegroundRetryTick()>=due){
        g_nativeForegroundReturnRetryDue.store(0,std::memory_order_release);
        (void)msiNativeForegroundStartupReturnStepLocked();return;
    }
    if(!msiNativeForegroundConfigReturnPowerAllowsRetry())return;
    if(!due || !msiNativeForegroundConfigReturnRetryEligible(s) || !s.returnRetryStarted ||
        (!s.desktopMouse && !g_inputReady.load(std::memory_order_acquire)))return;
    const auto now=msiNativeForegroundRetryTick();
    if(now<due)return;
    g_nativeForegroundReturnRetryDue.store(0,std::memory_order_release);
    const auto old=s.desktopMouse;
    if(!old && (s.returnRetryPower!=currentPowerGeneration() ||
        s.returnRetrySuspendSerial!=g_sharedPowerSuspendSerial.load(std::memory_order_acquire)))return;
    const char* exhausted=old?"desktop-return-retry-exhausted":"configuration-return-retry-exhausted";
    if(now<*s.returnRetryStarted || now-*s.returnRetryStarted>=kNativeForegroundReturnRetryMaxMs){
        msiNativeForegroundReceipt(exhausted,"configuration-still-unverified");
        return;
    }
    ++s.returnRetryAttempts;
    // The successor may already have spent its queue turn waiting on this
    // return. Bind it before the return's I/O; never adopt a later edge here.
    MsiNativeForegroundReadyWork successor{};
    successor.edge=g_msiNativeForegroundEdge.load(std::memory_order_acquire);
    const bool offer=!old && successor.edge!=s.attemptedEdge &&
        g_msiNativeForegroundDesiredUi.load(std::memory_order_acquire) &&
        captureSharedPowerLifecycle(successor.power);
    (void)msiNativeForegroundRestoreLocked(old?"desktop-config-return-retry":"configuration-return-retry");
    if(s.active && !s.configurationReturned && s.returnRetryAttempts>=kNativeForegroundReturnRetryMaxAttempts)
        msiNativeForegroundReceipt(exhausted,"configuration-still-unverified");
    if(!offer || s.active || !msiNativeForegroundConfigReturnPowerAllowsRetry() ||
        !msiNativeForegroundReadyWorkCurrent(successor))return;
    std::shared_ptr<const NativeDesktopMouseRequest> desktop;
    const auto facts=msiNativeForegroundFacts(&desktop);
    if(!desktop && facts.edge==successor.edge && facts.power==successor.power.generation &&
        ymcc::msi::nativeForegroundMayEnter(facts))msiNativeForegroundQueue(&successor);
}
static void nativeDesktopMouseWakeRefreshProof() {
    auto due=g_desktopRefreshProofDue.load(std::memory_order_acquire);
    if(!due || GetTickCount64()<due || g_sleepPowerDispatch.pendingSuspend())return;
    if(inputHostQueueLifecycleWork("msi-native-foreground"))
        (void)g_desktopRefreshProofDue.compare_exchange_strong(due,0,std::memory_order_acq_rel);
}
static void msiNativeForegroundMaintenance() {
    if(msiColdReturnMaintainOwner("cold-period-ended"))return;
    if(msiPostHideMaintainOwner("post-hide-period-ended"))return;
    if(!nativeForegroundFamilyAllowed())return;
    if(g_msiNativeForegroundVirtualYieldPending.load(std::memory_order_acquire)){
        std::unique_lock<InputHostMutex> hostLock(g_inputHostMx,std::try_to_lock);
        if(hostLock.owns_lock()){
            std::unique_lock leaseLock(g_msiNativeForegroundMx,std::try_to_lock);
            if(leaseLock.owns_lock()){
                auto& retry=g_msiNativeForegroundRetry;
                std::shared_ptr<const NativeDesktopMouseRequest> desktop;
                const auto facts=msiNativeForegroundFacts(&desktop);
                const auto view=g_virtualStartProtection.view(inputHostStartProtectionNow());
                const bool retired=retry.virtualYieldProfile!=nativeForegroundProfile() ||
                    retry.virtualYieldPower!=facts.currentPower || retry.virtualYieldEdge!=facts.currentEdge ||
                    retry.virtualYieldSuspendSerial!=g_sharedPowerSuspendSerial.load(std::memory_order_acquire) ||
                    retry.virtualYieldRequest!=view.requestId || !facts.nativeChoice || facts.virtualEnabled ||
                    !facts.uiOwned || facts.exitFence ||
                    (!desktop && !g_msiNativeForegroundDesiredUi.load(std::memory_order_acquire)) ||
                    g_exitRequested.load(std::memory_order_acquire);
                const bool ready=!retired && ymcc::msi::nativeForegroundMayEnter(facts);
                if(retired || ready){
                    retry.virtualYieldPower=retry.virtualYieldEdge=retry.virtualYieldRequest=retry.virtualYieldSuspendSerial=0;
                    retry.virtualYieldProfile=ymcc::nativeForeground::Profile::Unsupported;
                    g_msiNativeForegroundVirtualYieldPending.store(false,std::memory_order_release);
                    if(ready){
                        if(!g_msiNativeForegroundLease.active)g_msiNativeForegroundLease.attemptedEdge=0;
                        msiNativeForegroundQueue();
                    }
                }
            }
        }
    }
    (void)msiNativeForegroundTryReleasePowerHold();
    if(g_msiNativeForegroundWorkPowerDeferred.load(std::memory_order_acquire) && g_inputReady.load(std::memory_order_acquire)){
        ymcc::sleeppower::SharedPowerV1 power;
        if(captureSharedPowerLifecycle(power))msiNativeForegroundContinueDeferredReady(power);
    }
    msiNativeForegroundMaintainConfigReturn();
    msiNativeForegroundMaintainParkedStartupReturn();
    nativeDesktopMouseWakeRefreshProof();
    const auto sourceSettleDue=g_msiNativeForegroundSourceSettleDue.load(std::memory_order_acquire);
    if(sourceSettleDue && msiNativeForegroundRetryTick()>=sourceSettleDue){
        std::unique_lock<InputHostMutex> hostLock(g_inputHostMx,std::try_to_lock);
        if(hostLock.owns_lock()){
            std::unique_lock leaseLock(g_msiNativeForegroundMx,std::try_to_lock);
            if(leaseLock.owns_lock() && g_msiNativeForegroundSourceSettleDue.load(std::memory_order_relaxed)==sourceSettleDue){
                auto& lease=g_msiNativeForegroundLease;
                using SameRootRecheck=MsiNativeForegroundLease::SameRootRecheck;
                const auto settle=lease.sourceBoundRecheck;
                std::shared_ptr<const NativeDesktopMouseRequest> desktop;
                const auto facts=msiNativeForegroundFacts(&desktop);
                // The chained deadline belongs only to admission, not a late interface on the active lease.
                const bool chained=!lease.active && settle==SameRootRecheck::XusbAfterHidInventory;
                const auto retryUntil=chained?lease.sourceChainedDeadline:sourceSettleDue+kNativeForegroundSourceRescanWindowMs;
                const bool retryCurrent=msiNativeForegroundRetryTick()<retryUntil &&
                    !lease.active && !lease.desktopMouse && !desktop && !lease.nativeVisibilitySession &&
                    (!lease.sourceRescanSpent || chained) && !g_msiNativeForegroundCyclePending &&
                    (g_msiNativeForegroundSourceRetryNeeded || settle==SameRootRecheck::VisibilityRead) && g_msiNativeForegroundDesiredUi &&
                    !g_sleepPowerDispatch.pendingSuspend() && ymcc::msi::nativeForegroundScopeCurrent(facts) &&
                    lease.profile==nativeForegroundProfile() && lease.attemptedEdge==facts.edge &&
                    lease.power==facts.power && lease.suspendSerial==g_sharedPowerSuspendSerial.load(std::memory_order_acquire);
                // A timed, exact-root retry can wait for readiness only inside
                // its original window. Do not reschedule or renew the attempt.
                if(!retryCurrent || facts.powerReady || settle==SameRootRecheck::None)
                    g_msiNativeForegroundSourceSettleDue.store(0,std::memory_order_release);
                if(lease.active && lease.gameSourceRecheck){
                    if(msiNativeForegroundRetryTick()<retryUntil && !lease.restorePending && !lease.configurationReturned &&
                        !g_sleepPowerDispatch.pendingSuspend() && msiNativeForegroundLeaseCurrent()){
                        lease.gameSourceRecheckUntil=retryUntil;
                        msiNativeForegroundQueue();
                    }else lease.gameSourceRecheck.reset();
                }else if(retryCurrent && facts.powerReady){
                    lease.sourceRescanUntil=retryUntil;
                    msiNativeForegroundQueue();
                    if(settle!=SameRootRecheck::None){try{msiNativeForegroundReceipt("source-recheck-queued",
                        settle==SameRootRecheck::VisibilityRead?"same-root-visibility-read-settle":
                        chained?"same-root-xusb-after-hid-inventory-settle":
                        settle==SameRootRecheck::XusbMissing?"same-root-xusb-settle":"same-root-hid-inventory-settle");}catch(...){}}
                }
            }
        }
    }
    if(nativeForegroundProfile()==ymcc::nativeForeground::Profile::Msi){
        std::unique_lock<std::mutex> lock(g_msiNativeForegroundMx,std::try_to_lock);
        if(lock.owns_lock()){
            auto& retry=g_msiNativeForegroundRetry;
            const auto now=msiNativeForegroundRetryTick();
            if(retry.due && now>=retry.due && !inputHostExitFenceRaised() &&
                g_powerLifecycle.load(std::memory_order_acquire)==PowerLifecycle::Ready &&
                !g_msiNativeForegroundPowerHold.load(std::memory_order_acquire)){
                retry.due=0;
                // A previous UI edge can expire while a new lease's helper
                // is running. That is not an exhausted retry for the new pad.
                if(retry.power!=currentPowerGeneration())
                    msiNativeForegroundReceipt("retry-retired","power-changed");
                else if(retry.edge!=g_msiNativeForegroundEdge.load(std::memory_order_acquire))
                    msiNativeForegroundReceipt("retry-retired","foreground-edge-changed");
                else if(now>=retry.started && now-retry.started<30000 && retry.attempts<5){
                    ++retry.attempts;
                    if(!g_msiNativeForegroundLease.active)g_msiNativeForegroundLease.attemptedEdge=0;
                    msiNativeForegroundQueue();
                }else msiNativeForegroundReceipt("retry-exhausted",retry.attempts>=5?"attempt-limit":"original-time-window-ended");
            }
        }
    }
    if(!g_msiNativeForegroundCyclePending.load(std::memory_order_acquire))return;
    std::lock_guard<std::mutex> lock(g_msiNativeForegroundMx);
    const int result=msiNativeForegroundPollCycleLocked(true);
    if(result<0)return;
    auto& lease=g_msiNativeForegroundLease;
    const bool observe=result==0 && nativeForegroundIsExactWin5() && lease.active && !lease.desktopMouse &&
        !lease.coldReturnCycle && !lease.postHideCycle && lease.configurationReturned && lease.cycleForRestore &&
        lease.refreshSeriesActive && lease.nextRefreshTarget>0 && lease.nextRefreshTarget<lease.refreshTargets.size() &&
        lease.helperExitQuerySucceeded && !lease.retiredNativeWriterAttempt.empty();
    if(!observe){msiNativeForegroundQueue();return;}
    const char* submission=nullptr;
    msiNativeForegroundQueue(nullptr,&submission);
    if(submission){
        lease.returnContinuationReceiptPending=true;
        msiNativeForegroundReturnContinuationReceipt(lease,"return-continuation-queue",GetTickCount64(),submission);
    }
}
static void msiNativeForegroundExitCleanup() {
    if(msiColdReturnMaintainOwner("cold-exit",true))return;
    if(msiPostHideMaintainOwner("post-hide-exit",true))return;
    if(!nativeForegroundFamilyAllowed())return;
    std::lock_guard hostLock(g_inputHostMx);
    std::lock_guard<std::mutex> leaseLock(g_msiNativeForegroundMx);
    auto& s=g_msiNativeForegroundLease;
    s.deferredVirtualWork.clear(); // exit never replays target commands
    if(s.desktopMouse){
        const auto deadline=msiNativeForegroundRetryTick()+5000;
        (void)msiNativeForegroundRestoreLocked("app-exit",true);
        // Retry an unconfirmed config return once, even if the same helper is
        // still live. All remaining waits share the original exit budget.
        if(s.active && !s.configurationReturned)(void)msiNativeForegroundRestoreLocked("app-exit",true);
        while(s.active && g_msiNativeForegroundCyclePending){
            if(s.cycleProcess){
                const auto now=msiNativeForegroundRetryTick();
                const DWORD remaining=now<deadline?static_cast<DWORD>(deadline-now):0;
                if(WaitForSingleObject(s.cycleProcess,remaining)!=WAIT_OBJECT_0)break;
            }
            if(msiNativeForegroundPollCycleLocked()<0)break;
            (void)msiNativeForegroundRestoreLocked("app-exit",true);
        }
    }else{
        if(g_msiNativeForegroundCyclePending && s.cycleProcess){
            (void)WaitForSingleObject(s.cycleProcess,5000);
            (void)msiNativeForegroundPollCycleLocked();
        }
        (void)msiNativeForegroundRestoreLocked("app-exit");
    }
    if(s.active)msiNativeForegroundReceipt("exit-unverified","config-and-helper-evidence-retained");
}
