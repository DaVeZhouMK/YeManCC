#include "external_controller_priority_policy.h"
#include "mouse_mode_application_rules.h"
#include "desktop_mouse_fse_recovery.h"
#include "sleep_power_state.h"
#include "virtual_output_status.h"
#include <cfg.h>
#include <algorithm>
#include <bit>
#include <deque>
#include <iostream>
#include <optional>

// These extracted XUSB scenarios have no Sony source; the full-TU suite covers Sony.
namespace ymcc::sonydual::desktop {
inline bool claim(){return false;}
inline void withdraw(){}
inline constexpr bool owing=false;
inline std::uint64_t preferred(){return 0;}
}
using namespace ymcc::mousePolicy;
using json=Json;
static constexpr unsigned CR_REMOVE_VETOED=0x17; // cfgmgr32.h; this fixture supplies its own Win32 types
static VirtualTakeover g_desktopMouseTakeover;
struct FakeConfig { bool virtualTargetEnabled=true; } g_realStickTest;
static std::string fixturePersona="xbox";
static std::string inputHostConfiguredPersona(){return fixturePersona;}
static bool inputHostExitFenceRaised(){return false;}
static std::atomic<bool> g_exitRequested{false},g_inputHostLifecycleWorkRequested{false};
static unsigned summonConfigHandoffs=0;
static void appendNativeLifecycleLog(const char* event,const json& fields){
    if(std::string_view(event)=="desktop-mouse-summon-recovery" && fields.value("stage",std::string{})=="config-handoff")
        ++summonConfigHandoffs;
}
static bool inputHostSleepRepairWork(const std::string& reason)noexcept{return reason=="sleep-repair";}
struct InputHostLifecycleWork {
    std::string reason;
    std::shared_ptr<int> sleepRepairPower;
    std::optional<int> foregroundReady;
    std::uint64_t desktopMouseOwner=0;
    bool operator==(const std::string& value)const noexcept{return reason==value;}
};
static std::mutex g_inputHostLifecycleWorkMx,g_mouseModeMx;
static std::deque<InputHostLifecycleWork> g_inputHostLifecycleWorkQueue,g_inputHostMouseDeferred;
static std::atomic<bool> ymccHeld{false},joyRunning{false},failUp{false},failStop{false};
static std::atomic<unsigned> attempts{0},observedReturns{0};
static std::atomic<bool> ymccEmitting{false},returnedWhileEmitting{false},keptFailureOnReturn{false};
static bool steamDeckBlocked=false,g_desktopMouseOwnsJoyHandoff=false;
static bool mouseModeSteamDeckBlocked(){return steamDeckBlocked;}
static void (*afterDisarm)()=nullptr;
static void (*afterNativeReturn)(bool)=nullptr;
static bool desktopMouseDisarm(){ymccEmitting=false;if(afterDisarm)afterDisarm();if(failUp.load())return false;ymccHeld=false;return true;}
static void nativeDesktopMouseReturn(bool keepFailure=false){
    returnedWhileEmitting=ymccEmitting.load();keptFailureOnReturn=keepFailure;++observedReturns;
    if(afterNativeReturn)afterNativeReturn(keepFailure);
}
static bool retireLegacyGamebarMouse(){return true;}
static const char* JOYXOFF_EXE="test leaf";
namespace ymcc::processEfficiency {static void createProcess(){}}
namespace ymcc::mouseProcess {
struct Result {bool ok;};
static Result set(const char*,bool on,void(*)()){
    if(on||failStop.load())return {false};joyRunning=false;return {true};
}
}
static json mouseModeStateLocked(){return {{"ok",true},{"on",ymccHeld.load()||joyRunning.load()},
    {"stateKnown",!g_desktopMouseTakeover.view().pending()}, {"controlAllowed",!g_desktopMouseTakeover.view().owned()},
    {"backend","ymcc"},{"provider","ymcc"}};}
struct SampledDesktopInput : std::atomic<int> {
    using std::atomic<int>::atomic;
    using std::atomic<int>::operator=;
    using std::atomic<int>::compare_exchange_strong;
    std::atomic<unsigned> firstProofAttempts{0};
    bool retireBeforeProof=false;
    bool compare_exchange_strong(int& expected,int desired,std::memory_order order) noexcept {
        if(expected==0 && desired==1){
            firstProofAttempts.fetch_add(1,std::memory_order_relaxed);
            if(retireBeforeProof)store(-1,std::memory_order_release);
        }
        return std::atomic<int>::compare_exchange_strong(expected,desired,order);
    }
};
static std::atomic<std::uint64_t> g_desktopPriorityEvidence{1};
static std::atomic<std::uint64_t> g_desktopPriorityBinding{0};
struct NativeDesktopMouseRequest {
    mutable std::atomic<std::uint64_t> priorityMiss{0};
    std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan> externalLoan;
    static constexpr int kFresh=1,kOutputClaimed=2;
    static constexpr unsigned kSourceDisconnected=1,kLeaseReturned=2,kColdTimeout=4;
    static constexpr unsigned kColdSourceDisconnected=8;
    static constexpr unsigned kSummonReturnHandoff=16;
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
    static constexpr std::uint64_t kStartupTimeoutMs=12000;
    std::wstring route,reader;
    std::uint64_t power=0,suspend=0,boundary=0,focus=0,started=0;
    int mode=0;
    bool refreshVetoRetrySpent=false;
    mutable std::atomic<bool> visibilityStarted{false};
    mutable SampledDesktopInput input{0};
    mutable std::atomic<unsigned> reconnect{0};
    enum class ReturnReconnect : unsigned char { None, Waiting, Offered, Reofferable, Spent };
    mutable std::atomic<ReturnReconnect> returnReconnect{ReturnReconnect::None};
    mutable std::atomic<bool> topologyDirty{false};
    mutable std::atomic<std::uint64_t> topologyNotice{0},topologyChecked{0};
    mutable std::atomic<std::uint64_t> refreshedAt{0};
    mutable std::atomic<std::uint64_t> startupProofUntil{0};
    mutable std::uint64_t missingSince=0;
    mutable std::uint64_t freshMissingReadAt=0,freshMissingLastReadAt=0;
    mutable std::uint64_t firstMissingNotice=0;
    mutable unsigned firstMissingTopology=0,firstMissingIdentity=0;
    mutable bool missingAllDisconnected=false;
    mutable bool sourceRetrySpent=false;
    mutable std::uint64_t sourceRetryDue=0;
    mutable void (*afterTopologyRead)(const NativeDesktopMouseRequest&,bool)=nullptr;
    bool startupTopologyReady() const noexcept {
        const bool ready=topologyChecked.load()==topologyNotice.load();
        if(afterTopologyRead)afterTopologyRead(*this,ready);
        return ready;
    }
};
struct HidHidePhysicalIdentity {std::string deviceInstanceId,baseContainerDeviceInstanceId;};
struct NativeForegroundRefreshTarget {HidHidePhysicalIdentity source;bool xusb=false;};
struct HidHideVisibilitySnapshot {
    bool valid=true,cloaking=true;
    std::string inverseRaw="off";
    std::vector<std::wstring> applications{L"YMCC.exe",L"JoyXoff.exe"},hidden{L"HID",L"XUSB"};
};
namespace ymcc::nativeRefreshWriter {enum class VisibilityPathPhase {MayHaveIssued};}
struct TestVisibilityJournal {
    struct Path {ymcc::nativeRefreshWriter::VisibilityPathPhase phase;std::string instanceId;};
    struct Visibility {std::vector<Path> paths;};
    std::optional<Visibility> nativeVisibility;
    const TestVisibilityJournal* record()const{return this;}
};
namespace ymcc::nativeForeground {
enum class Profile {Gpd,Msi,Rog};
static bool nativeRootPortCycleAllowed(Profile,const std::string&){return false;}
}
struct MsiNativeForegroundLease {
    static constexpr int kPowerDeferred=3;
    std::shared_ptr<const NativeDesktopMouseRequest> desktopMouse;
    std::vector<std::string> desktopHiddenTargets;
    std::string gameSourceCandidate;
    std::optional<std::pair<HidHidePhysicalIdentity,std::uint64_t>> gameSourceRecheck;
    std::uint64_t gameSourceRecheckUntil=0;
    std::string root="XUSB";
    std::vector<std::string> xusbTargets{"XUSB"};
    std::vector<NativeForegroundRefreshTarget> refreshTargets{{{"HID","XUSB"},false},{{"XUSB","XUSB"},true}};
    std::size_t nextRefreshTarget=2;
    std::vector<std::wstring> diagnosticSelectedPaths{L"HID",L"XUSB"},owned,locations{L"ROOT-LOC"};
    bool desktopLateLeafSpent=false,nativeRootPortCycle=false,refreshSeriesActive=false,cycleAccepted=true,cycleForRestore=false;
    bool win5FseRootRefresh=false,win5GameRootRefresh=false;
    bool win5ExactRootRefresh() const noexcept {return win5FseRootRefresh || win5GameRootRefresh;}
    bool refreshPlanForRestore=false;
    bool desktopReturnVetoRetrySpent=false;
    std::uint64_t refreshPlanAttemptEdge=0,desktopLateRefreshNotice=0;
    std::uint64_t desktopLateRefreshDue=0;
    std::uint64_t desktopRefreshProofDeadline=0;
    unsigned desktopRefreshProofRetries=0;
    std::uint64_t desktopRefreshProofNotice=0;
    bool desktopRefreshProofNoticeSpent=false,msiDesktopSettle=false;
    std::uint64_t desktopReturnPlanRetryDue=0,desktopLoanReturnRefreshDeadline=0;
    std::optional<unsigned> desktopTerminalReturnTopology;
    std::uint64_t startupReturnDeadline=0;
    ymcc::nativeForeground::Profile profile=ymcc::nativeForeground::Profile::Gpd;
    bool coldReturnCycle=false,postHideCycle=false,active=false,restorePending=false,configurationReturned=false;
    bool cloakChanged=false,diagnosticSelectedPathsComplete=false,cycleIssued=false,virtualContinuationEnded=false,refreshFailed=false;
    bool desktopStartupVetoEligible=false,desktopStartupRefreshVeto=false,desktopStartupProofTimedOut=false;
    bool desktopEarlyTopologyLost=false,desktopRootRebind=false;
    std::uint64_t power=2,suspendSerial=0,refreshAttemptEdge=0,edge=0;
    std::vector<std::string> pendingGameSources,deferredVirtualWork;
    std::string retiredNativeWriterAttempt;
    std::wstring summonMouseRoute;
    bool summonRefreshUncertain=false;
    bool helperExitQuerySucceeded=false,helperXusbTarget=false;
    unsigned helperExitCode=259;
    std::string helperGameTarget;
    json helperDiagnostic;
    HidHideVisibilitySnapshot before,diagnosticReturnConfiguration;
    std::optional<TestVisibilityJournal> nativeVisibilitySession;
    void* cycleProcess=nullptr;
    void* nativeRefreshWriter=nullptr;
    void* postHideCancelEvent=nullptr;
    void* postHideHostProcess=nullptr;
} g_msiNativeForegroundLease;
static auto fixtureForegroundProfile=ymcc::nativeForeground::Profile::Gpd;
static auto nativeForegroundProfile(){return fixtureForegroundProfile;}
static std::mutex g_msiNativeForegroundMx;
static std::atomic<std::uint64_t> g_msiNativeForegroundEdge{1};
static std::atomic<std::uint64_t> g_desktopRefreshProofDue{0};
static std::atomic<std::uint64_t> g_msiNativeForegroundSourceSettleDue{0};
static std::atomic<bool> g_msiNativeForegroundCyclePending{false},g_msiNativeForegroundPowerHold{false},g_inputReady{true};
static std::atomic<std::shared_ptr<const NativeDesktopMouseRequest>> g_nativeDesktopMouseRequest,g_nativeDesktopMouseRefreshed;
static std::atomic<std::uint64_t> g_nativeDesktopMouseVisibilityEpoch{0};
static bool nativeDesktopMouseSupported(){return true;}
static HidHideVisibilitySnapshot observedConfig;
static bool snapshotOk=true,ownerCurrent=true,retireDuringSnapshot=false,topologyComplete=true,sourceFailed=false;
static unsigned lateNotices=0;
static bool removePathAfterRead=false;
static bool restorePathAfterRead=false;
static bool settleTopologyDuringInventory=false;
static unsigned configReads=0,restoreCalls=0;
static unsigned desktopProofWakes=0;
static Runtime* visibilityWakeWorker=nullptr;
static void nativeDesktopMouseInputChanged(){++desktopProofWakes;if(visibilityWakeWorker)visibilityWakeWorker->desktopProviderAvailable();}
static void nativeDesktopMouseRetryAvailable(){++desktopProofWakes;if(visibilityWakeWorker)visibilityWakeWorker->desktopInputRetryAvailable();}
static void noteTopology(const NativeDesktopMouseRequest& request){++request.topologyNotice;request.topologyDirty=true;}
namespace ymcc::controller::deviceStack {
enum class HidHidePresence {Unknown, NotListed, Listed};
struct RawBudget {};
static std::string missingStack,unknownStack;
static unsigned stackReads=0;
static bool settleStackOnRead=false;
[[maybe_unused]] static HidHidePresence readHidHidePresence(const std::string& id,RawBudget&){
    ++stackReads;
    if(id==unknownStack)return HidHidePresence::Unknown;
    if(id!=missingStack)return HidHidePresence::Listed;
    if(settleStackOnRead){
        settleStackOnRead=false;missingStack.clear();
        noteTopology(*g_msiNativeForegroundLease.desktopMouse);
    }
    return HidHidePresence::NotListed;
}
}
static std::string restoreReason,newLeaf;
static std::string secondLeaf;
static bool alternateXusb=false;
enum class LeafPlanFault { None, NoXusb, Empty, LimitExceeded };
static LeafPlanFault leafPlanFault=LeafPlanFault::None;
static unsigned leafPlanReads=0,noticesDuringLeafPlan=0;
static bool nativeForegroundBuildLeafPlan(const std::string& root,std::vector<NativeForegroundRefreshTarget>& out,unsigned& xusbCount,bool* incomplete=nullptr,const NativeDesktopMouseRequest* =nullptr){
    ++leafPlanReads;
    if(incomplete)*incomplete=!topologyComplete;
    if(noticesDuringLeafPlan){--noticesDuringLeafPlan;noteTopology(*g_msiNativeForegroundLease.desktopMouse);}
    if(!topologyComplete){
        if(settleTopologyDuringInventory){
            settleTopologyDuringInventory=false;topologyComplete=true;
            noteTopology(*g_msiNativeForegroundLease.desktopMouse);
        }
        return false;
    }
    if(leafPlanFault==LeafPlanFault::NoXusb){xusbCount=0;out={{{"HID",root},false}};return false;}
    if(leafPlanFault==LeafPlanFault::Empty){out.clear();return false;}
    if(leafPlanFault==LeafPlanFault::LimitExceeded){
        xusbCount=1;out={{{root,root},true}};
        for(unsigned i=0;i<16;++i)out.push_back({{"HID"+std::to_string(i),root},false});
        return false;
    }
    xusbCount=1;
    out={{{alternateXusb?"XUSB-OTHER":root,root},true},{{newLeaf.empty()?"HID":newLeaf,root},false}};
    if(!secondLeaf.empty())out.push_back({{secondLeaf,root},false});
    return true;
}
static bool actualDesktopMouseRequestCurrent(const NativeDesktopMouseRequest&) noexcept;
static bool useStartupClock=false;
static bool nativeDesktopMouseRequestCurrent(const NativeDesktopMouseRequest& request){
    return ownerCurrent && (!useStartupClock || actualDesktopMouseRequestCurrent(request));
}
static bool nativeDesktopMouseRequestMatches(const NativeDesktopMouseRequest&){return true;}
static bool msiNativeForegroundLeaseCurrent(){return ownerCurrent;}
static bool msiNativeForegroundSnapshot(HidHideVisibilitySnapshot& out){
    ++configReads;out=observedConfig;
    if(lateNotices){--lateNotices;noteTopology(*g_msiNativeForegroundLease.desktopMouse);}
    if(removePathAfterRead){removePathAfterRead=false;observedConfig.hidden={L"HID"};}
    if(restorePathAfterRead){restorePathAfterRead=false;observedConfig.hidden={L"HID",L"XUSB"};}
    if(retireDuringSnapshot)ownerCurrent=false;
    return snapshotOk;
}
static const char* lastDesktopReturnPlanBlocker=nullptr;
static void msiNativeForegroundReceipt(const char* phase,const char*,const char* blocker=nullptr){
    if(std::string_view(phase)=="restore-refresh-unverified")lastDesktopReturnPlanBlocker=blocker;
}
enum class NativeDesktopReturn { Normal, SourceFailed, OwnerRetired, StartupTopologyUnsettled };
static NativeDesktopReturn refreshReturnCause=NativeDesktopReturn::Normal;
static bool msiNativeForegroundRestoreLocked(const char* reason,bool=false,NativeDesktopReturn cause=NativeDesktopReturn::Normal){
    ++restoreCalls;restoreReason=reason;refreshReturnCause=cause;sourceFailed=cause==NativeDesktopReturn::SourceFailed;return true;
}
static std::wstring hidHideCurrentModulePath(){return L"YMCC.exe";}
static std::string W2U(const std::wstring& path){return {path.begin(),path.end()};}
static std::wstring U2W(const std::string& path){return {path.begin(),path.end()};}
static bool hidHideContainsPath(const std::vector<std::wstring>& list,const std::string& path){
    return std::find(list.begin(),list.end(),std::wstring(path.begin(),path.end()))!=list.end();
}
static std::string hidHideInverseApplicationListState(const std::string& raw){return raw;}
static bool reserveOk=true,markOk=true,hideOk=true,queueOk=true,movedRoot=false,retireDuringReserve=false;
static bool moveDuringReserve=false,loseDuringReserve=false,locationMissing=false,expireDuringReserve=false;
static std::uint64_t testTick=900;
static struct {bool pending=false;bool pendingSuspend()const{return pending;}} g_sleepPowerDispatch;
static bool denyNextReturnHardwareCheck=false;
static bool hardwareWriteAllowed(){return !std::exchange(denyNextReturnHardwareCheck,false)&&!g_sleepPowerDispatch.pending;}
static std::vector<std::string> lateActions;
static std::vector<std::string> refreshedTargets;
static int msiNativeForegroundCycleLocked(bool restoring,const HidHidePhysicalIdentity* source=nullptr,bool xusb=false){
    refreshedTargets.push_back(std::string(restoring?"return:":"hide:")+(xusb?"xusb:":"hid:")+
        (source?source->deviceInstanceId:"unspecified"));
    g_msiNativeForegroundLease.cycleAccepted=false;
    g_msiNativeForegroundCyclePending=true;
    return 1;
}
static unsigned physicalLocationReads=0;
static std::vector<std::wstring> msiForegroundIsolationLocations(const std::string&){
    ++physicalLocationReads;
    if(locationMissing)return {};
    return {movedRoot?L"OTHER":L"ROOT-LOC"};
}
namespace ymcc::msi {
struct NativeForegroundFacts;
static bool samePhysicalLocation(const std::vector<std::wstring>& a,const std::vector<std::wstring>& b){return a==b;}
}
static void msiNativeForegroundReadOnlyFilterAuditLocked(const ymcc::msi::NativeForegroundFacts&,
        const char*,const HidHideVisibilitySnapshot&,bool) noexcept {}
static bool msiNativeForegroundDurableHide(const HidHidePhysicalIdentity& source,const std::vector<std::string>& paths,
        const HidHideVisibilitySnapshot&){
    lateActions.push_back("reserve:"+source.baseContainerDeviceInstanceId+":"+paths.at(0));
    if(retireDuringReserve)ownerCurrent=false;
    if(moveDuringReserve)movedRoot=true;
    if(loseDuringReserve)locationMissing=true;
    if(expireDuringReserve)testTick=g_msiNativeForegroundLease.desktopRefreshProofDeadline;
    return reserveOk;
}
static bool msiNativeForegroundBeforeHideDispatch(const std::string& path){lateActions.push_back("mark:"+path);return markOk;}
static bool msiNativeForegroundVisibility(const std::wstring& path,bool hide){
    lateActions.push_back(std::string(hide?"hide:":"unhide:")+W2U(path));
    if(hideOk){if(hide)observedConfig.hidden.push_back(path);else std::erase(observedConfig.hidden,path);}
    return hideOk;
}
static bool inputHostQueueLifecycleWork(const char* reason){lateActions.push_back(std::string("queue:")+reason);return queueOk;}
static void (*candidateClockHook)()=nullptr;
static std::uint64_t GetTickCount64(){
    if(const auto hook=std::exchange(candidateClockHook,nullptr))hook();
    return testTick;
}
using ULONGLONG=std::uint64_t;
enum class NativeGameDiscoveryState { Complete, Pending };
struct NativeGameValveSnapshot {
    unsigned qualificationObservedAt=1,qualificationPower=2,qualificationRulesEpoch=3,qualificationInventory=4;
    unsigned generation=1;
    NativeGameDiscoveryState discoveryState=NativeGameDiscoveryState::Complete;
    struct {unsigned pid=0;std::uint64_t processCreated=0;std::wstring path{};} game;
    unsigned rulesEpoch=3;
};
static std::atomic<std::uint64_t> g_desktopMouseGameLaunches{0},g_desktopMouseGameProofAfterLaunch{0};
static std::atomic<std::shared_ptr<const NativeGameValveSnapshot>> g_gameValveObservation,g_focusLightFallbackObservation;
static std::atomic<int> g_mousePolicyMode{0};
static std::atomic<bool> g_desktopMouseFeeding{false};
static std::atomic<bool> g_desktopMouseReleaseOwed{false},currentFeedAuthority{true};
static std::atomic<std::uint64_t> g_desktopMouseBootProfileEpoch{0};
static std::uint64_t g_desktopMouseFeedBootProfileEpoch=0;
static bool desktopMouseCurrent(){return currentFeedAuthority.load();}
static std::atomic<std::uint64_t> g_gameRulesEpoch{3};
namespace ymcc::gameInventory { static std::atomic<std::uint64_t> invalidation{4}; }
static unsigned gameVerdictWakes=0,gameProofRevocations=0;
static std::uint64_t lastWokenGameGeneration=0;
static std::function<void()> gameVerdictWakeHook;
static void mousePolicyWakeConfirmedGame(){
    ++gameVerdictWakes;lastWokenGameGeneration=g_gameValveObservation.load()->generation;
    if(gameVerdictWakeHook)gameVerdictWakeHook();
}
static void desktopMouseBoundary(){++gameProofRevocations;}
static std::atomic<std::uint64_t> g_desktopMouseSafety{1},g_desktopMouseFocusEpoch{1};
static std::atomic<bool> g_desktopMouseBackendSelected{false},g_desktopMouseFseParked{false};
static std::atomic<bool> g_focusIsolationPrepared{false},g_msiNativeForegroundWaitingForLight{false},g_msiNativeForegroundDesiredUi{false};
static struct {std::string deviceClass;int family=1;} g_machineIdentity;
static bool radialOwns=false,libraryOwns=false,overlayOwns=false,qualified=false;
static bool radialHasInputOwner(){return radialOwns;}
static bool customSteamLibraryInputSuppressed(){return libraryOwns;}
static bool gameOverlayOutputOwns(){return overlayOwns;}
static bool focusLightNoGameQualified(std::uint64_t,const ymcc::sleeppower::SharedPowerV1* = nullptr,
        ymcc::sleeppower::SharedPowerV1* = nullptr){return qualified;}
static unsigned queued=0;
static void msiNativeForegroundQueue(){++queued;}
using DWORD=unsigned long;
using HWND=void*;
struct FocusLightIsolationTicket {
    std::uint64_t power=0,intent=0,logSerial=0,rules=0,host=0,source=0;
    ymcc::sleeppower::SharedPowerV1 sharedPower;
    unsigned topology=0;
    int family=0;
};
static std::atomic<std::shared_ptr<const FocusLightIsolationTicket>> g_focusLightIsolationTicket;
static unsigned long long g_focusSessionSequence=0;
static bool lightUiDemand=false;
static unsigned lightSteamWork=0;
static bool gamepadUiOutputIsolationEligible(){return lightUiDemand;}
static bool focusLightIsolationCurrent(bool* = nullptr){return g_focusLightIsolationTicket.load()!=nullptr;}
static bool deckLightSteamSessionReady(){return false;}
static bool steamLightGamepadUiProbeCanIdle(){return true;}
static void steamLightGamepadQueue(){++lightSteamWork;}
static double sgNowEpoch(){return GetTickCount64()/1000.0;}
struct InputHostVirtualIntentMutation { inline static std::atomic<std::uint64_t> lightRevision{0}; };
static std::atomic<std::uint64_t> g_sharedPowerSuspendSerial{0},g_inputHostEpochMirror{0},g_msiMainSourceRevision{0};
static std::atomic<bool> g_controllerFrontendIsolationEnabled{true};
enum class PowerLifecycle {Ready,Suspending};
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static std::atomic<bool> g_focusIsolationGameOpen{false};
static std::atomic<bool> g_focusIsolationNonSteamFse{false};
static std::atomic<std::uint64_t> g_focusLightProofNotBefore{0},g_focusLightSuspendProofAfter{0};
static bool focusLightVirtualIdle(bool* = nullptr){return fixturePersona=="disabled";}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1&){return true;}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1&){return true;}
static constexpr unsigned WM_LIGHT_ISOLATION_RECHECK=1;
static unsigned lightRecheckPosts=0;
static HWND g_hwnd=&lightRecheckPosts;
static void PostMessageW(HWND target,unsigned message,std::uintptr_t,std::intptr_t){
    if(target==g_hwnd && message==WM_LIGHT_ISOLATION_RECHECK)++lightRecheckPosts;
}
static HWND liveColdFocus=nullptr;
static DWORD liveColdFocusPid=0;
static unsigned coldForegroundReads=0,coldWindowPidReads=0;
[[maybe_unused]] static HWND GetForegroundWindow(){++coldForegroundReads;return liveColdFocus;}
[[maybe_unused]] static DWORD GetWindowThreadProcessId(HWND window,DWORD* pid){
    ++coldWindowPidReads;
    if(window!=liveColdFocus||!liveColdFocusPid)return 0;
    *pid=liveColdFocusPid;return 1;
}
namespace ymcc::mousePolicy { struct ForegroundImageIdentity { std::wstring decoded; }; }
#include "desktop_mouse_focus_identity_type.inc"
static std::atomic<std::shared_ptr<const DesktopMouseFocusIdentity>> g_desktopMouseFocusIdentity;
static std::atomic<std::uint64_t> g_desktopMouseBoundary{1};
static std::atomic<std::uint64_t> g_desktopMouseFseRetrySpent{0};
static std::uint64_t candidateTestPower=2;
static std::uint64_t currentPowerGeneration(){return candidateTestPower;}
static bool nativeDesktopMouseRequestSamePower(const NativeDesktopMouseRequest& request) noexcept {
    return request.power==currentPowerGeneration()&&request.suspend==g_sharedPowerSuspendSerial.load();
}
static std::atomic<unsigned> g_xinputSlotIdentityEpoch{4},g_xinputTopologyEpoch{3};
static std::atomic<DWORD> g_xinputSlotReprobeMask{0};
static DWORD g_xinputSlotUnknownMask=0,g_xinputVirtualEndpointMask=0,testBoundMask=1;
struct InputHostFallbackXinputRead {ymcc::VirtualOutputSourceWindow window{1,899,899,2,3,true};DWORD physicalMask=1;unsigned identity=4;DWORD disconnectedMask=0;bool discoveryPass=false;};
#include "desktop_mouse_candidate_type.inc"
static struct CandidatePublication {
    using Value=std::shared_ptr<const NativeDesktopMouseCandidate>;
    explicit CandidatePublication(void (*hook)()) : beforePublish(hook) {}
    std::atomic<Value> current;
    void (*beforePublish)();
    void (*afterLoad)()=nullptr;
    Value load(std::memory_order order=std::memory_order_seq_cst) {
        auto value=current.load(order);
        if(const auto hook=std::exchange(afterLoad,nullptr))hook();
        return value;
    }
    void store(Value value,std::memory_order order=std::memory_order_seq_cst){
        if(const auto hook=std::exchange(beforePublish,nullptr))hook();
        current.store(std::move(value),order);
    }
    void operator=(Value value){store(std::move(value));}
} g_nativeDesktopMouseCandidate{nullptr};
static unsigned sampleBindingReads=0;
static std::uint64_t desktopMouseXboxSampleBinding(DWORD slot,unsigned,std::uint64_t){
    ++sampleBindingReads;return (testBoundMask&(1u<<slot))?slot+1:0;
}
static struct TestSlot { std::wstring_view path; std::wstring_view physicalPath(unsigned,std::uint64_t) const{return path;} }
    g_xinputFeedbackIdentity[]={{L"selected"},{L"other"},{}, {}};
static bool nativeDesktopMouseSameRoute(DWORD slot,unsigned identity,std::uint64_t power,const NativeDesktopMouseRequest&){
    return slot==0&&desktopMouseXboxSampleBinding(slot,identity,power)!=0;
}
#include "monitor_identity.h"
struct FocusTargetSnapshot { bool valid; HWND hwnd; DWORD pid; ULONGLONG processCreated; std::wstring path; };
static constexpr unsigned GA_ROOT=2;
static ULONGLONG fixtureForegroundBirth=0;
static bool fixtureProcessReadable=true,fixtureFocusChangesDuringQuery=false;
static HWND GetAncestor(HWND hwnd,unsigned){return hwnd;}
static bool focusQueryProcessIdentity(DWORD pid,std::wstring*,ULONGLONG* created){
    if(!fixtureProcessReadable||pid!=liveColdFocusPid)return false;
    *created=fixtureForegroundBirth;
    if(fixtureFocusChangesDuringQuery)liveColdFocus=nullptr;
    return true;
}
static bool msiNativeForegroundSummonTerminalVeto(const MsiNativeForegroundLease&) noexcept;
static bool msiNativeForegroundVirtualWorkHasPriority();
namespace ymccBackgroundUi {
static bool admissionFse=false;
static bool queryFseActive(bool admission){return admission&&admissionFse;}
}
#include "desktop_mouse_virtual_handoff_consumer.inc"

// Ports for the real restore routine. Keep a live helper to check visibility
// settlement independently of its physical endpoint refresh.
static void controllerIsolationHidWithdrawPermit(){}
static bool msiColdReturnCleanupLocked(const char*){throw std::runtime_error("unexpected cold return");}
static bool msiPostHideCleanupLocked(const char*){throw std::runtime_error("unexpected post-hide return");}
static bool msiNativeForegroundStartupReturnStepLocked(bool){throw std::runtime_error("unexpected startup return");}
static std::atomic<std::uint64_t> g_nativeForegroundReturnRetryDue{0};
static bool g_msiNativeForegroundWatchGameSources=false,g_inputHostProcess=false,g_inputHostReleaseQuarantined=false;
static struct {bool active=false;} g_hidHideVisibilityJournal;
static bool msiNativeForegroundCloak(bool cloaking){observedConfig.cloaking=cloaking;return true;}
static HidHideVisibilitySnapshot msiNativeForegroundConfigurationEvidence(const HidHideVisibilitySnapshot& returned,
    const std::vector<std::wstring>&,bool,const std::vector<std::wstring>&){return returned;}
static unsigned configurationSettlements=0;
static bool msiNativeForegroundOnlyReserved(const TestVisibilityJournal*){
    throw std::runtime_error("unexpected ordinary visibility reservation in desktop fixture");
}
static bool msiNativeForegroundSettleVisibility(const HidHideVisibilitySnapshot*){
    throw std::runtime_error("unexpected ordinary visibility settlement in desktop fixture");
}
static bool msiNativeForegroundDurableReturn(const HidHideVisibilitySnapshot& returned){
    if(returned.hidden!=std::vector<std::wstring>{L"FOREIGN"})return false;
    ++configurationSettlements;return true;
}
static bool refuseSummonClear=false;
static void nativeDesktopMouseReofferAfterReturn(const NativeDesktopMouseRequest*) noexcept;
static void msiNativeForegroundClearLeaseLocked(){
    if(refuseSummonClear)return;
    const auto retired=g_msiNativeForegroundLease.desktopMouse;
    const bool reoffer=retired || !g_msiNativeForegroundLease.summonMouseRoute.empty();
    g_msiNativeForegroundLease={};
    if(reoffer)nativeDesktopMouseReofferAfterReturn(retired.get());
}
static bool msiNativeForegroundGpdVirtualIntentCurrentLocked(){return false;}
static bool msiNativeForegroundGpdTerminalGameWriterReturnedLocked(){return false;}
static bool inputHostRuntimeRecoveryNativeWriterMayReturnLocked(const std::string&){return false;}
static bool returnFixtureVirtualPriority=false;
static bool summonUiOwns=false,summonOtherBorrow=false,summonHistorySettled=true;
[[maybe_unused]] static bool msiNativeForegroundUiEligible(){return summonUiOwns;}
[[maybe_unused]] static bool msiForegroundIsolationBorrowBusy(){return summonOtherBorrow;}
[[maybe_unused]] static bool inputHostTargetReturnHistorySettledLocked(){return summonHistorySettled;}
static bool deferReconnectAtDispatch=false;
static bool msiNativeForegroundVirtualWorkHasPriority(){
    if(std::exchange(deferReconnectAtDispatch,false))denyNextReturnHardwareCheck=true;
    return returnFixtureVirtualPriority;
}
static std::atomic<bool> g_msiNativeForegroundWorkPowerDeferred{false};
#include "desktop_mouse_physical_return.inc"

static int checks=0;
static void need(bool value,const char* label){if(!value)throw std::runtime_error(label);++checks;}
static void testSummonVetoReceiptQualification(){
    // Whitelisted post-Disable shape from Win5 124337 (not a physical input receipt).
    MsiNativeForegroundLease valid;
    valid.cycleIssued=true;valid.cycleAccepted=false;valid.retiredNativeWriterAttempt="fixture-retired-writer";
    valid.helperExitQuerySucceeded=true;valid.helperExitCode=6;valid.helperGameTarget="fixture-HID";
    valid.helperDiagnostic={{"state","record-accepted"},{"reportedFacts",{
        {"Kind","ymcc.gameRefresh.failure"},{"Schema",1},{"Result",6},{"Stage","disable"},
        {"Xusb",false},{"CurrentLocateResult",0},{"SameNode",true},{"DisableCallEntered",true},
        {"DisableResult",CR_REMOVE_VETOED},{"EnableCallEntered",false},{"EnableResult",nullptr},
        {"CompensationAttempted",false},{"CompensationChecked",false},
        {"DisableFailureStatus",{{"State","observed"},{"SameNode",true},{"PostSameNode",true},
            {"LocateResult",0},{"StatusResult",0},{"PostLocateResult",0},{"Status",25174026},{"Problem",0}}}}}};
    need(!g_msiNativeForegroundCyclePending&&msiNativeForegroundSummonTerminalVeto(valid)&&!valid.cycleAccepted,
        "field-shaped HID veto qualifies only the terminal proof, not refresh success");
    auto reject=[&](auto change,const char* label){auto candidate=valid;change(candidate);
        need(!msiNativeForegroundSummonTerminalVeto(candidate),label);};
    reject([](auto& s){s.cycleAccepted=true;},"accepted refresh cannot also be classified as a terminal veto");
    reject([](auto& s){s.cycleProcess=&s;},"stale diagnostics cannot hide a retained process handle");
    reject([](auto& s){s.nativeRefreshWriter=&s;},"stale diagnostics cannot hide an unretired writer");
    reject([](auto& s){s.helperExitQuerySucceeded=false;},"exit query failure cannot use the cached exit code");
    reject([](auto& s){s.helperXusbTarget=true;},"HID veto cannot grant a XUSB return shortcut");
    reject([](auto& s){s.helperDiagnostic["reportedFacts"]["EnableResult"]=0;},"a non-null Enable result contradicts the no-enable proof");
    reject([](auto& s){s.helperDiagnostic["reportedFacts"]["CompensationAttempted"]=true;},"later compensation cannot be treated as untouched device state");
    for(const json& status : {json(25174026u & ~static_cast<unsigned>(DN_STARTED)),
                            json(25174026u | static_cast<unsigned>(DN_HAS_PROBLEM)),
                            json(true),json(0x100000000ULL|25174026u),json(-1)}){
        reject([&](auto& s){s.helperDiagnostic["reportedFacts"]["DisableFailureStatus"]["Status"]=status;},
               "no started/problem-free uint32 status, no terminal veto shortcut");
    }
    reject([](auto& s){s.helperDiagnostic["reportedFacts"]["DisableFailureStatus"]["Problem"]=22;},
        "started flag does not override explicit problem code");
    reject([](auto& s){s.helperDiagnostic["reportedFacts"]["DisableFailureStatus"]["StatusResult"]=13;},
        "started value alone does not override failing status query");

    using R=NativeDesktopMouseRequest;
    enum Case { Completed, ReturnFailed, ReturnPending, NoConfig, VirtualQueued, Spent, Manual, Live,
                LateVeto, LateReturnVeto, LateReplaced };
    for(const auto scenario:{Completed,ReturnFailed,ReturnPending,NoConfig,VirtualQueued,Spent,Manual,Live,
                            LateVeto,LateReturnVeto,LateReplaced}){
        auto request=std::make_shared<R>();
        request->mode=scenario==Manual?2:1;
        request->power=currentPowerGeneration();request->suspend=g_sharedPowerSuspendSerial.load();
        request->refreshVetoRetrySpent=scenario==Spent;
        request->route=L"same route";request->visibilityStarted=true;
        g_nativeDesktopMouseRequest=request;
        auto& lease=g_msiNativeForegroundLease;
        lease=valid;lease.active=true;lease.desktopMouse=request;
        lease.owned={L"HID",L"XUSB"};
        observedConfig.hidden={L"HID",L"XUSB",L"FOREIGN"};
        const bool late=scenario==LateVeto||scenario==LateReturnVeto||scenario==LateReplaced;
        g_msiNativeForegroundCyclePending=scenario==Live||late;
        snapshotOk=false; // Leave the initial proof intact while the return is parked.
        need(!applyPhysicalReturn("startup HID veto")&&lease.active&&!lease.configurationReturned,
            "startup failure cannot provide return evidence");
        const bool vetoQualified=scenario!=Spent&&scenario!=Manual&&scenario!=Live&&!late;
        need(lease.desktopStartupRefreshVeto==vetoQualified&&request->input==-1&&request->reconnect==0,
            "only a first exact cold Auto veto is retained across return work");
        if(late){
            g_msiNativeForegroundCyclePending=false;
            lease.cycleForRestore=scenario==LateReturnVeto;
            if(scenario==LateReplaced)g_nativeDesktopMouseRequest=std::make_shared<R>();
            need(!applyPhysicalReturn("late terminal HID veto")&&lease.active&&!lease.configurationReturned,
                "late veto still requires configuration return");
            need(lease.desktopStartupRefreshVeto==(scenario==LateVeto)&&request->reconnect==0,
                "late startup veto belongs to the same cold request and original hide writer");
        }
        lease.configurationReturned=scenario!=NoConfig;
        lease.cycleForRestore=true;lease.cycleAccepted=scenario!=ReturnFailed;
        lease.refreshSeriesActive=scenario==ReturnPending;
        if(scenario==VirtualQueued)lease.deferredVirtualWork.push_back("virtual");
        const auto flags=nativeDesktopMouseCompletedReturnFlags(lease);
        need(flags==(R::kLeaseReturned|((scenario==Completed||scenario==LateVeto)?R::kRefreshVetoReturned:0u)),
            "only completed device and configuration return can offer a veto successor");
    }
    g_msiNativeForegroundCyclePending=false;snapshotOk=true;
    const auto originalEdge=g_msiNativeForegroundEdge.load();
    const auto originalWakes=desktopProofWakes,originalQueue=queued;
    // Win5 023055 Auto game return and 165751 manual YMCC summon: the
    // first HID veto arrived after the configuration had been returned.
    enum class Withdrawal { First, Waiting, Later, WrongTarget, Xusb, Uncertain, Published, SameRequest, ClearBlocked };
    for(int mode:{1,2})for(auto scenario:{Withdrawal::First,Withdrawal::Waiting,Withdrawal::Later,Withdrawal::WrongTarget,Withdrawal::Xusb,
                       Withdrawal::Uncertain,Withdrawal::Published,Withdrawal::SameRequest,Withdrawal::ClearBlocked}){
        auto request=std::make_shared<R>();
        request->mode=mode;request->power=currentPowerGeneration();request->suspend=g_sharedPowerSuspendSerial.load();
        request->visibilityStarted=true;request->input=-1;
        request->route=L"withdrawn route";
        if(scenario==Withdrawal::Published)request->refreshedAt=100;
        g_nativeDesktopMouseRequest=scenario==Withdrawal::SameRequest?request:nullptr;
        auto& lease=g_msiNativeForegroundLease;
        lease=valid;lease.active=true;lease.desktopMouse=request;
        lease.power=request->power;lease.suspendSerial=request->suspend;
        lease.refreshSeriesActive=true;lease.nextRefreshTarget=scenario==Withdrawal::Later?2:1;
        lease.helperGameTarget=scenario==Withdrawal::WrongTarget?"OTHER":"HID";
        lease.helperXusbTarget=scenario==Withdrawal::Xusb;
        if(scenario==Withdrawal::Uncertain)lease.retiredNativeWriterAttempt.clear();
        lease.owned={L"HID",L"XUSB"};observedConfig.hidden={L"HID",L"XUSB",L"FOREIGN"};
        observedConfig.valid=true;
        const auto reads=leafPlanReads;
        refreshedTargets.clear();g_msiNativeForegroundCyclePending=true;
        need(!applyPhysicalReturn("game resumed during first hide")&&lease.active&&lease.configurationReturned&&
            refreshedTargets.empty()&&leafPlanReads==reads,"return configuration before waiting on the exact writer");
        g_msiNativeForegroundCyclePending=false;
        refuseSummonClear=scenario==Withdrawal::ClearBlocked;
        const auto beforeQueue=queued;
        auto waiting=std::make_shared<R>();
        if(scenario==Withdrawal::Waiting){
            waiting->mode=mode;waiting->route=request->route;waiting->power=request->power;
            waiting->suspend=request->suspend;waiting->started=testTick;
            g_nativeDesktopMouseRequest=waiting;
        }
        const auto done=applyPhysicalReturn("late first HID veto");
        refuseSummonClear=false;
        if(scenario==Withdrawal::First || scenario==Withdrawal::Waiting){
            need(done&&!lease.active&&refreshedTargets.empty()&&leafPlanReads==reads&&
                !g_nativeDesktopMouseRefreshed.load(),mode==2?"manual YMCC summon must not start an inverse HID loop":
                "first veto after withdrawal cannot start an inverse HID loop");
            need(queued==beforeQueue+(scenario==Withdrawal::Waiting?1:0) && !waiting->visibilityStarted &&
                waiting->input==0 && waiting->reconnect==0,"only reoffer a waiting request, without claiming mouse output");
        }else if(scenario==Withdrawal::ClearBlocked){
            need(!done&&lease.active&&refreshedTargets.empty(),"failed journal settlement retains responsibility");
        }else{
            need(!done&&lease.active&&g_msiNativeForegroundCyclePending&&refreshedTargets.size()==1,
                "prior or uncertain device work must keep the normal return");
        }
        g_msiNativeForegroundCyclePending=false;
    }
    for(const bool verifiedVeto:{true,false}){
        auto request=std::make_shared<R>();
        request->input=-1;request->visibilityStarted=true;request->power=currentPowerGeneration();
        auto& lease=g_msiNativeForegroundLease;
        lease=valid;lease.active=true;lease.desktopMouse=request;
        lease.power=request->power;lease.suspendSerial=g_sharedPowerSuspendSerial.load();
        lease.restorePending=lease.configurationReturned=lease.cycleForRestore=true;
        lease.refreshSeriesActive=lease.refreshPlanForRestore=true;
        lease.refreshAttemptEdge=lease.refreshPlanAttemptEdge=originalEdge;
        lease.helperExitQuerySucceeded=verifiedVeto;
        g_msiNativeForegroundEdge=originalEdge;
        g_nativeDesktopMouseRequest=request;
        refreshedTargets.clear();
        for(unsigned i=0;i<4;++i)
            need(!applyPhysicalReturn("same edge after return veto")&&refreshedTargets.empty(),
                "a terminal return veto cannot issue another writer on the consumed edge");
        ++g_msiNativeForegroundEdge;
        need(!applyPhysicalReturn("new edge after return veto") && lease.active &&
            refreshedTargets.size()==(verifiedVeto?1u:0u) && !g_nativeDesktopMouseRefreshed.load(),
            "the first new edge may replan a verified terminal HID veto without granting output");
        if(verifiedVeto){
            need(g_msiNativeForegroundCyclePending && refreshedTargets.front()=="return:xusb:XUSB",
                "the fresh return plan starts with its admitted XUSB target");
            need(!applyPhysicalReturn("writer still pending")&&refreshedTargets.size()==1,
                "later lifecycle work cannot duplicate the pending return writer");
            g_msiNativeForegroundCyclePending=false;lease.cycleAccepted=true;
            need(!applyPhysicalReturn("first return target complete")&&g_msiNativeForegroundCyclePending&&
                refreshedTargets==std::vector<std::string>{"return:xusb:XUSB","return:hid:HID"},
                "the completed retry writer continues the return plan on its own edge");
            const auto retryInFlight=lease;
            g_msiNativeForegroundCyclePending=false;
            lease.cycleAccepted=false;
            lease.helperExitQuerySucceeded=true;
            lease.helperExitCode=6;
            lease.helperDiagnostic=valid.helperDiagnostic;
            lease.retiredNativeWriterAttempt=valid.retiredNativeWriterAttempt;
            lease.helperXusbTarget=false;
            lease.helperGameTarget=valid.helperGameTarget;
            for(unsigned edge=0;edge<3;++edge){
                ++g_msiNativeForegroundEdge;
                need(!applyPhysicalReturn("repeated focus changes after second veto")&&lease.active&&
                    !g_msiNativeForegroundCyclePending&&refreshedTargets.size()==2,
                    "new focus edges do not restart a spent return veto retry");
            }
            lease=retryInFlight;
            lease.cycleAccepted=true;
            need(applyPhysicalReturn("all return targets complete")&&!lease.active&&
                !g_nativeDesktopMouseRefreshed.load(),"the complete return settles the old lease without publishing output");
        }
        g_msiNativeForegroundCyclePending=false;
    }
    g_msiNativeForegroundEdge=originalEdge;
    queued=originalQueue;
    desktopProofWakes=originalWakes;refreshedTargets.clear();
    g_nativeDesktopMouseRequest={};g_msiNativeForegroundLease={};observedConfig={};
}
static void testLateProofReturnRetry(){
    using R=NativeDesktopMouseRequest;
    const auto originalTick=testTick;
    const auto originalMode=g_mousePolicyMode.load();
    const auto originalBackend=g_desktopMouseBackendSelected.load();
    for(unsigned scenario=0;scenario<8;++scenario){
        auto request=std::make_shared<R>();
        request->mode=2;request->power=currentPowerGeneration();request->suspend=g_sharedPowerSuspendSerial.load();
        request->boundary=g_desktopMouseSafety.load();request->route=L"selected";request->visibilityStarted=true;
        request->startupProofUntil=(scenario==2||scenario>=6)?0:13500;
        request->refreshVetoRetrySpent=scenario==3||scenario==7;
        if(scenario==4)request->refreshedAt=13000;
        if(scenario==5)++request->suspend;
        testTick=scenario==1?13499:13500;
        g_mousePolicyMode=2;g_desktopMouseBackendSelected=true;g_nativeDesktopMouseRequest=request;
        auto& lease=g_msiNativeForegroundLease;
        lease={};lease.active=true;lease.desktopMouse=request;
        lease.power=request->power;lease.suspendSerial=g_sharedPowerSuspendSerial.load();
        lease.owned={L"HID",L"XUSB"};observedConfig.hidden={L"HID",L"XUSB"};
        snapshotOk=false;
        const auto cause=scenario>=6?NativeDesktopReturn::StartupTopologyUnsettled:NativeDesktopReturn::OwnerRetired;
        if(scenario>=6){lease.configurationReturned=false;}
        need(!applyPhysicalReturn("startup proof failed",false,cause)&&
            request->input==-1&&request->reconnect==0,
            "expired proof alone cannot authorize a successor");
        lease.configurationReturned=true;lease.cycleForRestore=true;lease.cycleIssued=true;
        lease.cycleAccepted=false;
        need(nativeDesktopMouseCompletedReturnFlags(lease)==R::kLeaseReturned,
            "an unproved inverse refresh cannot authorize a successor");
        lease.cycleAccepted=true;
        const auto flags=nativeDesktopMouseCompletedReturnFlags(lease);
        need(bool(flags&R::kStartupProofTimeoutReturned)==(scenario==0||scenario==6),
            "only an expired, current, unpublished proof with terminal return earns a successor");
        if(scenario==0||scenario==6){
            request->reconnect=flags;
            need(nativeDesktopMouseStartupRetryCurrent(*request,flags),"manual startup timeout can reuse the returned route");
            g_mousePolicyMode=1;
            need(!nativeDesktopMouseStartupRetryCurrent(*request,flags),"a changed mode cannot reuse the timeout proof");
        }
    }
    g_nativeDesktopMouseRequest={};g_msiNativeForegroundLease={};observedConfig={};snapshotOk=true;
    g_mousePolicyMode=originalMode;g_desktopMouseBackendSelected=originalBackend;testTick=originalTick;
}
static void testSummonReturnHandoff(){
    using R=NativeDesktopMouseRequest;
    const auto originalPersona=fixturePersona;
    const auto originalVirtual=g_realStickTest.virtualTargetEnabled;
    const auto originalQueue=queued,originalWakes=desktopProofWakes;
    const auto originalTick=testTick;
    const auto originalConfig=observedConfig;
    const bool originalCurrent=ownerCurrent,originalSnapshot=snapshotOk;
    const auto originalActions=lateActions;
    enum Case {Pending,TimedOut,OriginalHelper,DeadlineQueued,FailurePublishing,Live,MissingReceipt,EnableFailed,
        StaleNode,PriorDebt,DifferentPad,Virtual,StillOpen,Borrow,History,RefusedClear,Suspend,OtherProfile,
        NoRequest,NoDurableWriter,NotOwner};
    for(auto scenario:{Pending,TimedOut,OriginalHelper,DeadlineQueued,FailurePublishing,Live,MissingReceipt,EnableFailed,
                       StaleNode,PriorDebt,DifferentPad,Virtual,StillOpen,Borrow,History,RefusedClear,Suspend,OtherProfile,
                       NoRequest,NoDurableWriter,NotOwner}){
        const bool alreadyFailed=scenario==TimedOut||scenario==FailurePublishing;
        const bool deadlineReached=alreadyFailed||scenario==DeadlineQueued;
        auto request=std::make_shared<R>();
        request->mode=2;request->power=2;request->started=100;
        request->route=scenario==DifferentPad?L"other route":L"same route";
        testTick=request->started+(deadlineReached?R::kStartupTimeoutMs:1);
        ownerCurrent=!deadlineReached;
        request->input=alreadyFailed?-1:0;
        request->reconnect=scenario==TimedOut?R::kColdTimeout:0;
        g_nativeDesktopMouseRequest=scenario==NoRequest?std::shared_ptr<const R>{}:request;
        fixturePersona=scenario==Virtual?"xbox":"disabled";
        g_realStickTest.virtualTargetEnabled=scenario==Virtual;
        g_msiNativeForegroundCyclePending=scenario==Live||scenario==OriginalHelper;
        summonUiOwns=scenario==StillOpen;summonOtherBorrow=scenario==Borrow;summonHistorySettled=scenario!=History;
        refuseSummonClear=scenario==RefusedClear;
        auto& lease=g_msiNativeForegroundLease;lease={};
        lease.profile=scenario==OtherProfile?ymcc::nativeForeground::Profile::Rog:ymcc::nativeForeground::Profile::Gpd;
        lease.summonMouseRoute=L"same route";lease.active=true;lease.configurationReturned=scenario!=OriginalHelper;
        lease.restorePending=lease.configurationReturned;lease.cycleIssued=true;lease.cycleForRestore=scenario!=OriginalHelper;
        lease.refreshPlanForRestore=lease.cycleForRestore;lease.refreshFailed=lease.cycleForRestore;lease.cycleAccepted=false;
        lease.refreshPlanAttemptEdge=lease.refreshAttemptEdge=g_msiNativeForegroundEdge.load();
        lease.suspendSerial=scenario==Suspend?1:0;
        if(scenario==Suspend)g_msiNativeForegroundPowerHold=true;
        lease.summonRefreshUncertain=scenario==PriorDebt;
        lease.helperGameTarget="HID";
        if(scenario==NotOwner)lease.desktopMouse=request;
        const auto queueCount=queued,wakeCount=desktopProofWakes,handoffCount=summonConfigHandoffs;
        if(scenario==OriginalHelper){
            observedConfig.hidden={L"FOREIGN",L"HID"};observedConfig.valid=true;
            lease.owned={L"HID"};
            snapshotOk=false;
            need(!applyPhysicalReturn("filter readback unavailable")&&!lease.configurationReturned&&
                 request->reconnect==0&&summonConfigHandoffs==handoffCount,"unknown configuration does not authorize handoff");
            snapshotOk=true;
            const auto settled=configurationSettlements,inventory=leafPlanReads;
            need(!applyPhysicalReturn("overlay hides, original helper still live")&&lease.configurationReturned&&
                 observedConfig.hidden==std::vector<std::wstring>{L"FOREIGN"}&&configurationSettlements==settled+1&&
                 leafPlanReads==inventory&&queued==queueCount&&request->reconnect==0,
                 "overlay close returns only its filter entries and waits for the exact original helper");
            g_msiNativeForegroundCyclePending=false; // simulated terminal callback of the original (not inverse) helper
        }
        lease.retiredNativeWriterAttempt=scenario==NoDurableWriter?"":"old-owned-writer-35";
        lease.helperExitCode=6;lease.helperExitQuerySucceeded=true;
        if(scenario!=MissingReceipt)lease.helperDiagnostic={{"state","record-accepted"},{"reportedFacts",{
            {"Kind","ymcc.gameRefresh.failure"},{"Schema",1},{"Result",6},{"Stage",scenario==EnableFailed?"enable":"disable"},
            {"Xusb",false},{"CurrentLocateResult",0},{"SameNode",true},{"DisableCallEntered",true},
            {"DisableResult",scenario==EnableFailed?0:CR_REMOVE_VETOED},{"EnableCallEntered",scenario==EnableFailed},
            {"EnableResult",nullptr},{"CompensationAttempted",false},{"CompensationChecked",false},
            {"DisableFailureStatus",{{"State","observed"},{"SameNode",true},{"PostSameNode",scenario!=StaleNode},
                {"LocateResult",0},{"StatusResult",0},{"PostLocateResult",0},{"Status",25174026},{"Problem",0}}}}}};
        const auto reads=configReads,plans=leafPlanReads;
        const bool result=applyPhysicalReturn("summon terminal result");
        if(scenario==Pending||deadlineReached||scenario==OriginalHelper){
            need(result&&!lease.active&&summonConfigHandoffs==handoffCount+1,
                "returned overlay with an exact terminal veto cannot strand the successor mouse");
            need(queued==queueCount+(!deadlineReached?1:0)&&desktopProofWakes==wakeCount+(scenario==TimedOut?1:0)&&
                request->input==(alreadyFailed?-1:0)&&request->started==100&&!request->visibilityStarted&&!g_nativeDesktopMouseRefreshed.load(),
                "pending successor keeps its deadline; finalized timeout wakes policy, neither claims output");
            const auto flags=request->reconnect.load();
            need(flags==(R::kLeaseReturned|R::kSummonReturnHandoff|(scenario==TimedOut?R::kColdTimeout:0)),
                "publish exact overlay return without manufacturing cold timeout evidence");
            need(applyPhysicalReturn("redundant wake")&&queued==queueCount+(!deadlineReached?1:0)&&
                desktopProofWakes==wakeCount+(scenario==TimedOut?1:0),"retired overlay cannot repeat the handoff");
            if(scenario==Pending||scenario==DeadlineQueued){
                testTick=request->started+R::kStartupTimeoutMs;
                nativeDesktopMouseFail();
                need(request->input==-1&&request->reconnect==(R::kLeaseReturned|R::kSummonReturnHandoff|R::kColdTimeout)&&
                     desktopProofWakes==wakeCount+1,"actual failure publication preserves returned lease evidence and wakes policy");
            }
        }else if(scenario!=Suspend&&scenario!=NotOwner){
            need(!result&&lease.active&&queued==queueCount&&summonConfigHandoffs==handoffCount&&
                !(request->reconnect.load()&R::kSummonReturnHandoff),"unqualified overlay return has no shortcut");
        }else need(summonConfigHandoffs==handoffCount&&!(request->reconnect.load()&R::kSummonReturnHandoff),
            "ordinary config-only cleanup does not grant a summon recovery");
        need(configReads==reads&&leafPlanReads==plans,"handoff uses cached route and receipts; does not repeat configuration or inventory");
        g_msiNativeForegroundPowerHold=false;
    }
    g_msiNativeForegroundLease={};g_nativeDesktopMouseRequest={};g_msiNativeForegroundCyclePending=false;
    fixturePersona=originalPersona;g_realStickTest.virtualTargetEnabled=originalVirtual;
    queued=originalQueue;desktopProofWakes=originalWakes;testTick=originalTick;
    ownerCurrent=originalCurrent;observedConfig=originalConfig;snapshotOk=originalSnapshot;lateActions=originalActions;
}
static void testNativeStopReturnsWithPendingUp(){
    for(bool keepFailure:{true,false})for(bool rejectedUp:{true,false}){
        const auto before=observedReturns.load();
        ymccEmitting=true;ymccHeld=true;failUp=rejectedUp;joyRunning=true;
        const bool stopped=desktopMouseStopAndReturn(keepFailure);
        need(observedReturns==before+1&&!returnedWhileEmitting,
            "normal stop or exit returns the pad after closing output even when synthetic up fails");
        need(!ymccEmitting&&stopped!=rejectedUp&&ymccHeld==rejectedUp,
            "physical return cannot conceal outstanding synthetic release debt");
        need(keptFailureOnReturn==keepFailure&&joyRunning,
            "normal return preserves the failure fence and exit clears it without touching JoyXoff");
        failUp=false;ymccHeld=false;joyRunning=false;
    }
}
static void testQueuedPhysicalReturnWithPendingUp(){
    using R=NativeDesktopMouseRequest;
    const auto initialQueued=queued,initialReads=configReads,initialWakes=desktopProofWakes;
    const auto initialEdge=g_msiNativeForegroundEdge.load();
    afterNativeReturn=queuePhysicalReturn;
    for(const bool sourceFailure:{false,true}){
        auto claim=std::make_shared<R>();claim->input=R::kOutputClaimed;claim->visibilityStarted=true;
        g_nativeDesktopMouseRequest=claim;g_nativeDesktopMouseRefreshed=claim;
        auto& lease=g_msiNativeForegroundLease;lease={};lease.active=true;lease.desktopMouse=claim;
        lease.owned={L"HID",L"XUSB"};observedConfig.hidden={L"HID",L"XUSB",L"FOREIGN"};
        g_msiNativeForegroundCyclePending=true;lateActions.clear();refreshedTargets.clear();
        const auto beforeQueue=queued,beforeReads=configReads,beforeSettle=configurationSettlements;
        failUp=ymccEmitting=ymccHeld=true;
        need(!applyPhysicalReturn("fixture",false,sourceFailure?NativeDesktopReturn::SourceFailed:NativeDesktopReturn::Normal)&&
            claim->input==(sourceFailure?ExclusiveInputStopping:ExclusiveInputYielding)&&
            lateActions.empty()&&configReads==beforeReads,
            "restore never touches visibility until the claimed provider has disarmed");
        need(!desktopMouseStopAndReturn(true)&&ymccHeld&&!ymccEmitting&&claim->input==-1&&queued==beforeQueue+1,
            "provider disarm queues physical return with synthetic Up still owed");
        need((g_nativeDesktopMouseRequest.load()==claim)==sourceFailure,
            "source fault keeps only its retired failure fence; ordinary focus yield withdraws the request");
        need(!applyPhysicalReturn("queued fixture")&&lease.configurationReturned&&
            configurationSettlements==beforeSettle+1&&configReads==beforeReads+3&&
            observedConfig.hidden==std::vector<std::wstring>{L"FOREIGN"}&&
            lateActions==std::vector<std::string>({"unhide:HID","unhide:XUSB"}),
            "queued return reads back only this controller's configuration even while Up is owed");
        need(ymccHeld&&!g_nativeDesktopMouseRefreshed.load()&&lease.active&&refreshedTargets.empty(),
            "configuration settlement is not physical refresh or successful synthetic release");
    }
    afterNativeReturn=nullptr;queued=initialQueued;ymccHeld=failUp=false;
    configReads=initialReads;desktopProofWakes=initialWakes;g_msiNativeForegroundEdge=initialEdge;
    g_nativeDesktopMouseRequest={};g_msiNativeForegroundLease={};g_msiNativeForegroundCyclePending=false;
    observedConfig={};lateActions.clear();
}
static void testDesktopReturnPlanSettle(){
    const auto setup=[] {
        auto claim=std::make_shared<NativeDesktopMouseRequest>();
        claim->input=-1;claim->visibilityStarted=true;
        auto& lease=g_msiNativeForegroundLease;lease={};lease.active=true;lease.desktopMouse=std::move(claim);
        lease.owned={L"HID",L"XUSB"};
        testTick=900;g_desktopRefreshProofDue=0;g_nativeDesktopMouseRefreshed={};
        observedConfig={};observedConfig.hidden={L"HID",L"XUSB",L"FOREIGN"};
        topologyComplete=false;leafPlanReads=configReads=0;
        g_msiNativeForegroundCyclePending=false;g_msiNativeForegroundWorkPowerDeferred=false;
        g_sleepPowerDispatch.pending=false;lateActions.clear();refreshedTargets.clear();
    };
    for(int outcome:{0,1,2,3}){
        setup();
        const auto settlements=configurationSettlements;
        need(!applyPhysicalReturn("return with transient topology") && g_desktopRefreshProofDue>testTick &&
            g_msiNativeForegroundLease.configurationReturned && !g_msiNativeForegroundLease.refreshFailed &&
            configurationSettlements==settlements+1 && observedConfig.hidden==std::vector<std::wstring>{L"FOREIGN"} &&
            leafPlanReads==1 && refreshedTargets.empty(),"read-back return waits once when no refresh plan can be built");
        const auto due=g_desktopRefreshProofDue.load();
        need(!applyPhysicalReturn("incidental work") && leafPlanReads==1 && configReads==3 &&
            g_desktopRefreshProofDue==due && refreshedTargets.empty(),"incidental work does not repeat inventory or HidHide writes");
        if(outcome==2){
            g_sleepPowerDispatch.pending=true;testTick=due;
            nativeDesktopMouseWakeRefreshProof();
            need(!applyPhysicalReturn("pending sleep") && g_desktopRefreshProofDue==due && leafPlanReads==1 &&
                refreshedTargets.empty(),"sleep prevents the delayed hardware refresh");
            continue;
        }
        topologyComplete=outcome!=1;
        if(outcome!=3){testTick=due;nativeDesktopMouseWakeRefreshProof();}
        need(!applyPhysicalReturn("return recheck",outcome==3) && !g_desktopRefreshProofDue && leafPlanReads==2 &&
            configReads==3 && configurationSettlements==settlements+1 && !g_nativeDesktopMouseRefreshed.load(),
            "one recheck never repeats visibility writes or admits mouse input; exit does not wait for it");
        if(outcome==1){
            need(!applyPhysicalReturn("repeated miss") && g_msiNativeForegroundLease.refreshFailed && leafPlanReads==2 &&
                !g_desktopRefreshProofDue && refreshedTargets.empty(),"persistent inventory gap keeps return unresolved without another retry");
            need(lastDesktopReturnPlanBlocker&&std::string_view(lastDesktopReturnPlanBlocker)=="return-inventory-incomplete",
                "exhausted inventory recheck reports its terminal blocker on the existing receipt");
        }else{
            need(refreshedTargets==std::vector<std::string>{"return:xusb:XUSB"} && g_msiNativeForegroundCyclePending,
                "proved inventory resumes the original refresh without reissuing a hide");
        }
    }
    // A fast overlay close can see an incomplete inventory while the root
    // returns. The old owner may recheck once, never replay a visibility write.
    enum class FseReturn { Settled, StillMissing, DifferentRoot, Suspend, NoRefresh, Ordinary };
    for(auto outcome:{FseReturn::Settled,FseReturn::StillMissing,FseReturn::DifferentRoot,
                      FseReturn::Suspend,FseReturn::NoRefresh,FseReturn::Ordinary}){
        setup();
        auto& lease=g_msiNativeForegroundLease;
        lease.desktopMouse.reset();
        lease.win5FseRootRefresh=outcome!=FseReturn::Ordinary;
        lease.cycleIssued=lease.cycleAccepted=outcome!=FseReturn::NoRefresh;
        const auto done=applyPhysicalReturn("FSE quick close");
        need(lease.configurationReturned!=done && observedConfig.hidden==std::vector<std::wstring>{L"FOREIGN"} &&
            refreshedTargets.empty(),"quick close restores only owned visibility before any device work");
        if(outcome==FseReturn::NoRefresh || outcome==FseReturn::Ordinary){
            need(!g_desktopRefreshProofDue && done==(outcome==FseReturn::NoRefresh),
                "an unissued or ordinary refresh cannot schedule an FSE return recheck");
            continue;
        }
        const auto due=g_desktopRefreshProofDue.load();
        need(!done && due==testTick+180 && !lease.refreshFailed && leafPlanReads==1,
            "Win5 FSE quick close rechecks a transient return inventory gap once");
        std::vector<std::string> expectedActions={"unhide:HID","unhide:XUSB"};
        testTick=due-1;
        need(!applyPhysicalReturn("early lifecycle work") && leafPlanReads==1 &&
            g_desktopRefreshProofDue==due && refreshedTargets.empty(),"incidental work cannot spend the FSE recheck early");
        testTick=due;
        topologyComplete=outcome!=FseReturn::StillMissing;
        alternateXusb=outcome==FseReturn::DifferentRoot;
        g_sleepPowerDispatch.pending=outcome==FseReturn::Suspend;
        nativeDesktopMouseWakeRefreshProof();
        if(outcome!=FseReturn::Suspend)expectedActions.push_back("queue:msi-native-foreground");
        need(!applyPhysicalReturn("FSE settle") && configReads==3 && lateActions==expectedActions &&
            !g_nativeDesktopMouseRefreshed.load(),"FSE return recheck never repeats visibility or admits mouse output");
        alternateXusb=false;
        if(outcome==FseReturn::Settled){
            need(leafPlanReads==2 && !g_desktopRefreshProofDue && g_msiNativeForegroundCyclePending &&
                refreshedTargets==std::vector<std::string>{"return:xusb:XUSB"},
                "settled FSE return issues only the original exact XUSB refresh");
        }else if(outcome==FseReturn::Suspend){
            need(leafPlanReads==1 && refreshedTargets.empty(),"sleep does not admit an FSE return recheck");
        }else{
            need(!applyPhysicalReturn("repeat FSE work") && leafPlanReads==2 && !g_desktopRefreshProofDue &&
                lease.refreshFailed && refreshedTargets.empty(),"missing or changed XUSB cannot loop or settle the FSE return");
        }
    }
    setup();
    g_msiNativeForegroundLease.gameSourceRecheck.emplace(HidHidePhysicalIdentity{"HID","XUSB"},1);
    g_msiNativeForegroundLease.gameSourceRecheckUntil=1200;
    g_msiNativeForegroundSourceSettleDue=1100;
    need(!applyPhysicalReturn("direct exit",true) && !g_desktopRefreshProofDue && leafPlanReads==1,
        "direct exit never schedules another timer when inventory is incomplete");
    need(!g_msiNativeForegroundLease.gameSourceRecheck && !g_msiNativeForegroundLease.gameSourceRecheckUntil &&
        !g_msiNativeForegroundSourceSettleDue,"direct exit cancels the pending game source recheck");
    g_msiNativeForegroundLease={};g_desktopRefreshProofDue=0;
    g_msiNativeForegroundWorkPowerDeferred=false;topologyComplete=true;observedConfig={};lateActions.clear();
}
static void testDesktopReturnAfterLateReconnect(){
    using R=NativeDesktopMouseRequest;
    const bool virtualEnabled=g_realStickTest.virtualTargetEnabled;
    const auto originalPersona=fixturePersona;
    const auto originalQueued=queued,originalWakes=desktopProofWakes,originalPlanReads=leafPlanReads,originalConfigReads=configReads;
    const auto originalTick=testTick;
    enum class Scenario { Ready, Incomplete, Withdrawn, Stale, RepublishDuringReject, DispatchDeferred, HelperRejected };
    for(const auto scenario:{Scenario::Ready,Scenario::Incomplete,Scenario::Withdrawn,Scenario::Stale,
                             Scenario::RepublishDuringReject,Scenario::DispatchDeferred,Scenario::HelperRejected}){
        const bool inventoryReturns=scenario!=Scenario::Incomplete;
        auto request=std::make_shared<R>();
        request->route=L"selected";request->power=2;request->mode=1;
        request->input=-1;request->visibilityStarted=true;request->reconnect=R::kSourceDisconnected;
        g_nativeDesktopMouseRequest=request;g_nativeDesktopMouseRefreshed={};g_nativeDesktopMouseCandidate={};
        g_desktopMouseBackendSelected=true;g_mousePolicyMode=1;fixturePersona="disabled";
        g_realStickTest.virtualTargetEnabled=false;
        g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;g_xinputSlotReprobeMask=0;
        g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;testBoundMask=3;
        auto& lease=g_msiNativeForegroundLease;lease={};lease.active=true;lease.desktopMouse=request;
        lease.owned={L"HID",L"XUSB"};testTick=900;g_desktopRefreshProofDue=0;
        observedConfig={};observedConfig.hidden={L"HID",L"XUSB",L"FOREIGN"};
        topologyComplete=false;leafPlanReads=configReads=0;
        g_msiNativeForegroundCyclePending=false;g_sleepPowerDispatch.pending=false;
        lateActions.clear();refreshedTargets.clear();
        need(!applyPhysicalReturn("source disconnected") && g_desktopRefreshProofDue>testTick,
            "return configuration is independent from the missing refresh plan");
        testTick=g_desktopRefreshProofDue.load();nativeDesktopMouseWakeRefreshProof();
        need(!applyPhysicalReturn("original delayed recheck")&&lease.configurationReturned&&lease.refreshFailed&&
            leafPlanReads==2&&refreshedTargets.empty()&&!g_desktopRefreshProofDue,
            "offline inventory exhausts the original delayed recheck without a helper");
        const auto edge=g_msiNativeForegroundEdge.load();
        const auto writes=lateActions;const auto reads=configReads;const auto before=queued;
        const auto read=[](DWORD mask,bool discoveryPass=false){
            ++testTick;nativeDesktopMouseObserveXinput({{testTick,testTick,testTick,2,3,true},mask,4,0,discoveryPass},mask);
        };
        read(0);read(2);read(3);
        need(queued==before&&!applyPhysicalReturn("incidental work")&&leafPlanReads==2,
            "absence, wrong route, and competition do not retry the original return");
        topologyComplete=inventoryReturns;
        read(1);
        returnFixtureVirtualPriority=true;
        need(queued==before+1&&!applyPhysicalReturn("virtual priority")&&leafPlanReads==2,
            "a returning pad does not spend the offer or scan while virtual work has priority");
        returnFixtureVirtualPriority=false;
        g_sleepPowerDispatch.pending=true;
        need(!applyPhysicalReturn("suspend pending")&&leafPlanReads==2&&!g_desktopRefreshProofDue,
            "pending sleep keeps the reconnect offer parked without another timer or scan");
        g_sleepPowerDispatch.pending=false;
        unsigned expectedWakes=before+1;
        if(scenario==Scenario::Withdrawn){
            read(0);
            need(!applyPhysicalReturn("queued offer lost its source")&&leafPlanReads==2&&
                refreshedTargets.empty()&&!g_desktopRefreshProofDue,
                "a source withdrawn before the worker runs cannot spend the return attempt");
            for(unsigned i=0;i<128;++i)read(0);
            read(2);read(3);
            need(queued==expectedWakes&&leafPlanReads==2,
                "no replacement work for steady absence, wrong pad, or competition");
            read(1);
            ++expectedWakes;
            need(queued==expectedWakes,"a fresh exact source queues again after a rejected reconnect offer");
        }
        if(scenario==Scenario::Stale){
            const auto sameBinding=g_nativeDesktopMouseCandidate.load();
            testTick+=ymcc::kVirtualOutputSourceWindowMaxAgeMs+1;
            need(!applyPhysicalReturn("queued offer went stale")&&leafPlanReads==2&&
                refreshedTargets.empty()&&!g_desktopRefreshProofDue,
                "a stale candidate never spends the return attempt");
            need(request->returnReconnect==R::ReturnReconnect::Reofferable&&queued==expectedWakes,
                "the owner parks the stale offer without queueing itself");
            ++testTick;
            nativeDesktopMouseObserveXinput({{testTick,testTick,testTick,2,2,true},1,4,0,true},1);
            need(queued==expectedWakes&&g_nativeDesktopMouseCandidate.load()==sameBinding,
                "a read from an obsolete topology cannot resubmit the parked work");
            for(unsigned i=0;i<64;++i)read(1);
            need(g_nativeDesktopMouseCandidate.load()==sameBinding && sameBinding->sampleTick==testTick &&
                queued==expectedWakes && request->returnReconnect==R::ReturnReconnect::Reofferable && leafPlanReads==2,
                "ordinary fresh reads renew the binding without consuming reconnect work");
            read(1,true);
            ++expectedWakes;
            need(g_nativeDesktopMouseCandidate.load()==sameBinding && queued==expectedWakes &&
                request->returnReconnect==R::ReturnReconnect::Offered && leafPlanReads==2,
                "the existing discovery pass resubmits the parked offer on the same fresh binding");
            read(1,true);
            for(unsigned i=0;i<128;++i)read(1);
            need(queued==expectedWakes&&leafPlanReads==2&&!g_desktopRefreshProofDue,
                "steady reads do not resubmit or scan while the fresh offer is queued");
        }
        if(scenario==Scenario::RepublishDuringReject){
            read(0);
            // The worker has taken its empty candidate snapshot.
            g_nativeDesktopMouseCandidate.afterLoad=[] {
                ++testTick;
                nativeDesktopMouseObserveXinput({{testTick,testTick,testTick,2,3,true},1,4},1);
            };
        }
        if(scenario==Scenario::DispatchDeferred){
            deferReconnectAtDispatch=true;
            need(!applyPhysicalReturn("power closes at dispatch")&&g_msiNativeForegroundWorkPowerDeferred&&
                leafPlanReads==2&&refreshedTargets.empty()&&!g_desktopRefreshProofDue&&queued==expectedWakes&&
                request->returnReconnect==R::ReturnReconnect::Offered,
                "deferral before inventory keeps the same offer for the existing power continuation");
            g_msiNativeForegroundWorkPowerDeferred=false; // existing Ready continuation consumes the latch
        }
        need(queued==expectedWakes&&!applyPhysicalReturn("exact route returns")&&leafPlanReads==3&&
            g_msiNativeForegroundEdge==edge&&request->input==-1&&!g_nativeDesktopMouseRefreshed.load()&&
            configReads==reads&&lateActions==writes&&
            (inventoryReturns?refreshedTargets==std::vector<std::string>{"return:xusb:XUSB"}:refreshedTargets.empty()),
            "one exact reconnect retries the old return without a focus edge, visibility write, or output claim");
        if(scenario==Scenario::RepublishDuringReject)
            need(!g_nativeDesktopMouseCandidate.afterLoad&&queued==expectedWakes,
                "a publication during rejection is picked up by the running worker without a second wake");
        for(unsigned i=0;i<128;++i)read(1);
        read(0);read(1);
        need(queued==expectedWakes&&leafPlanReads==3&&!g_desktopRefreshProofDue,
            "steady samples and repeated reconnect do not schedule more attempts");
        if(scenario==Scenario::Ready || scenario==Scenario::HelperRejected){
            need(g_msiNativeForegroundCyclePending&&lease.active&&lease.nextRefreshTarget==1&&
                request->returnReconnect==R::ReturnReconnect::Spent,
                "a launched return plan consumes the reconnect offer once");
            need(!applyPhysicalReturn("first helper still live")&&leafPlanReads==3&&refreshedTargets.size()==1,
                "incidental work waits for the same helper without inventory");
            lease.cycleIssued=true;lease.refreshAttemptEdge=edge; // helper launch receipt
            g_msiNativeForegroundCyclePending=false;
            lease.cycleAccepted=scenario==Scenario::Ready;
            if(scenario==Scenario::HelperRejected){
                need(!applyPhysicalReturn("first helper rejected")&&lease.active&&lease.refreshFailed&&
                    !applyPhysicalReturn("after terminal helper failure")&&leafPlanReads==3&&refreshedTargets.size()==1,
                    "a terminal helper failure neither settles the lease nor retries that plan");
            }else{
                need(!applyPhysicalReturn("first helper accepted")&&g_msiNativeForegroundCyclePending&&
                    leafPlanReads==3&&refreshedTargets==std::vector<std::string>{"return:xusb:XUSB","return:hid:HID"},
                    "accepted reconnect helper continues the already built plan without rebuilding inventory");
                g_msiNativeForegroundCyclePending=false;lease.cycleAccepted=true;
                need(applyPhysicalReturn("last helper accepted")&&!lease.active&&leafPlanReads==3&&
                    configReads==reads&&lateActions==writes&&!g_desktopRefreshProofDue&&queued==expectedWakes&&
                    request->input==-1&&!g_nativeDesktopMouseRefreshed.load(),
                    "terminal success clears only the old lease without claiming input or repeating writes");
            }
        }
    }
    g_msiNativeForegroundLease={};g_msiNativeForegroundCyclePending=false;g_desktopRefreshProofDue=0;
    g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};g_nativeDesktopMouseCandidate={};
    g_mousePolicyMode=0;g_desktopMouseBackendSelected=false;fixturePersona=originalPersona;
    g_realStickTest.virtualTargetEnabled=virtualEnabled;
    topologyComplete=true;testBoundMask=1;observedConfig={};lateActions.clear();refreshedTargets.clear();
    queued=originalQueued;desktopProofWakes=originalWakes;leafPlanReads=originalPlanReads;
    configReads=originalConfigReads;testTick=originalTick;
}
static void testDesktopCandidateFreshnessFollowsBinding(){
    const auto originalQueued=queued,originalWakes=desktopProofWakes;
    const auto originalTick=testTick;
    g_mousePolicyMode=1;g_desktopMouseBackendSelected=true;testBoundMask=3;
    g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;g_xinputSlotReprobeMask=0;
    const auto read=[](DWORD mask){
        ++testTick;nativeDesktopMouseObserveXinput({{testTick,testTick,testTick,2,3,true},mask,4},mask);
    };
    read(1);
    need(bool(nativeDesktopMouseCandidate(2)),"initial exact desktop binding is fresh");
    const auto bindingBefore=sampleBindingReads,wakesBefore=desktopProofWakes;
    g_desktopMouseFseParked=true;
    for(unsigned i=0;i<4096;++i)read(1u<<(i%2));
    need(!nativeDesktopMouseCandidate(2)&&sampleBindingReads==bindingBefore&&desktopProofWakes==wakesBefore,
        "FSE skips idle candidate route work and wakes across changing slots");
    g_mousePolicyMode=2;read(2);
    need(nativeDesktopMouseCandidate(2)&&nativeDesktopMouseCandidate(2)->route==L"other",
        "manual On can select another pad during FSE");
    g_mousePolicyMode=1;read(2);
    need(!nativeDesktopMouseCandidate(2),"return to Auto drops the manual candidate in FSE");
    g_desktopMouseFseParked=false;read(1);
    need(nativeDesktopMouseCandidate(2)&&nativeDesktopMouseCandidate(2)->route==L"selected"&&desktopProofWakes==wakesBefore+2,
        "exit reoffers a current binding with one wake");
    testTick+=ymcc::kVirtualOutputSourceWindowMaxAgeMs+1;
    need(!nativeDesktopMouseCandidate(2),"initial desktop binding expires without another read");
    g_nativeDesktopMouseCandidate.beforePublish=[] {
        need(!nativeDesktopMouseCandidate(2),"a replacement's read cannot refresh the previous binding before publication");
    };
    read(2);
    const auto replacement=nativeDesktopMouseCandidate(2);
    need(!g_nativeDesktopMouseCandidate.beforePublish&&replacement&&replacement->route==L"other",
        "only the replacement binding receives the fresh read");
    testTick+=ymcc::kVirtualOutputSourceWindowMaxAgeMs+1;
    need(!nativeDesktopMouseCandidate(2),"replacement also expires without another read");
    read(2);
    need(nativeDesktopMouseCandidate(2)==replacement && queued==originalQueued && desktopProofWakes==originalWakes+4,
        "an unchanged binding refreshes only its own time and does not notify without a parked offer");
    g_nativeDesktopMouseCandidate.store({});g_mousePolicyMode=0;g_desktopMouseBackendSelected=false;testBoundMask=1;
    desktopProofWakes=originalWakes;testTick=originalTick;
}
static void testDesktopStartAfterStaleReturnedBinding(){
    using R=NativeDesktopMouseRequest;
    const auto originalQueued=queued,originalWakes=desktopProofWakes;
    const auto originalTick=testTick;
    g_mousePolicyMode=1;g_desktopMouseBackendSelected=true;testBoundMask=3;
    g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;g_xinputSlotReprobeMask=0;
    g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;
    const auto read=[](DWORD mask,bool discovery=false,unsigned topology=3){
        ++testTick;nativeDesktopMouseObserveXinput({{testTick,testTick,testTick,2,topology,true},mask,4,0,discovery},mask);
    };
    for (unsigned scenario=0;scenario<32;++scenario){
        auto failed=std::make_shared<R>();
        failed->power=2;failed->mode=1;failed->route=L"selected";failed->input=-1;
        failed->visibilityStarted=scenario<5||scenario==7||scenario>=9;
        failed->reconnect=(scenario==1||scenario==8?0u:R::kLeaseReturned) |
            (scenario>=9?R::kSourceDisconnected:scenario>=5?(R::kSummonReturnHandoff|(scenario==6?0u:R::kColdTimeout)):scenario==4?0u:R::kSourceDisconnected);
        if(scenario>=13){
            failed->reconnect=R::kRefreshVetoReturned|(scenario==16?0u:R::kLeaseReturned);
            failed->refreshVetoRetrySpent=scenario==15||scenario==21;
            failed->focus=g_desktopMouseFocusEpoch.load();
            auto identity=std::make_shared<DesktopMouseFocusIdentity>();
            identity->epoch=failed->focus+(scenario==14||scenario==20);identity->boundary=g_desktopMouseBoundary.load();
            identity->window=failed.get();identity->pid=41;identity->desktopOnly=true;
            identity->mode=ymcc::mousePolicy::Mode::Auto;identity->context.identityKnown=true;
            g_desktopMouseFocusIdentity=identity;
            if(scenario>=19)failed->route=L"other";
            if(scenario==17||scenario==22)failed->route=L"missing";
        }
        if(scenario>=23){
            failed->reconnect=R::kSummonReturnHandoff|(scenario==24?0u:R::kColdTimeout)|
                (scenario==26?0u:R::kLeaseReturned);
            failed->visibilityStarted=scenario==25;
        }
        if(scenario>=27){
            failed->reconnect=R::kColdTimeout|(scenario==29?0u:R::kLeaseReturned);
            failed->visibilityStarted=false;
            failed->route=scenario==30?L"missing":L"other";
            auto identity=std::make_shared<DesktopMouseFocusIdentity>(*g_desktopMouseFocusIdentity.load());
            identity->fse.observe(failed->focus,failed->power,failed->suspend,failed->boundary,testTick,true,true);
            if(scenario!=31)identity->fse.observe(failed->focus,failed->power,failed->suspend,failed->boundary,testTick,true,false,true);
            g_desktopMouseFocusIdentity=identity;
            g_desktopMouseFseRetrySpent=scenario==28?failed->focus:0;
        }
        g_nativeDesktopMouseRequest=failed;g_nativeDesktopMouseRefreshed={};g_nativeDesktopMouseCandidate={};
        ownerCurrent=true;
        const DWORD mask=(scenario>=9&&scenario<=12)||scenario>=18?3:scenario==2?2:1;
        if(scenario==10)failed->route=L"missing";
        if(scenario==12)failed->route=L"other";
        if(scenario==11)failed->reader=L"JoyXoff.exe";
        if(scenario>=19){
            read(mask);
            const auto beforeDiscovery=g_nativeDesktopMouseCandidate.load();
            need(beforeDiscovery&&beforeDiscovery->slot==0&&!testStartCandidate(failed,2),
                "a lower-slot replacement cannot use the original pad's return");
        }
        read(mask,scenario==12||scenario>=19);
        const auto candidate=g_nativeDesktopMouseCandidate.load();
        need(bool(candidate),"a binding was published before the restart worker ran");
        if(scenario==12||scenario==19||scenario==23||scenario==27)need(candidate->slot==1&&candidate->route==failed->route,
            "discovery selects the original returned device after it moves behind another pad");
        if(scenario>=20&&scenario!=23&&scenario!=27)need(candidate->slot==0&&!candidate->preferredReconnectRoute,
            "obsolete focus, spent retry and missing original route retain normal selection");
        testTick+=ymcc::kVirtualOutputSourceWindowMaxAgeMs+1;
        if(scenario==3)failed->input=ExclusiveInputStopping;
        const auto quiet=desktopProofWakes;
        need(!testStartCandidate(failed,2),"the restart worker cannot start from an expired binding");
        read(mask,true,2);
        for(unsigned i=0;i<64;++i)read(mask);
        need(desktopProofWakes==quiet&&queued==originalQueued,
            "obsolete and ordinary samples do not wake the restart worker or the return owner");
        read(mask,true);
        const bool resumes=scenario==0||scenario==5||scenario==9||scenario==12||scenario==13||scenario==18||scenario==19||scenario==23||scenario==27;
        need(desktopProofWakes==quiet+(resumes?1u:0u)&&queued==originalQueued,
            "only a verified returned same-route request wakes once on shared discovery");
        if(resumes)need(testStartCandidate(failed,2)==candidate&&failed->input==-1&&!nativeDesktopMouseClaimOutput(),
            "the resumed worker sees the same fresh binding but still needs a new isolation request");
        read(mask,true);
        need(desktopProofWakes==quiet+(resumes?1u:0u)&&queued==originalQueued,
            "repeated discovery adds no wake or return work after a restart notification");
    }
    // A returned early Auto claim with no matching pad must not rescan all
    // bindings forever. Exercise the real sampler and its shared discovery.
    {
        auto failed=std::make_shared<R>();
        failed->power=2;failed->mode=1;failed->route=L"returning";failed->input=-1;
        failed->focus=g_desktopMouseFocusEpoch.load();failed->visibilityStarted=true;
        failed->reconnect=R::kLeaseReturned|R::kEarlyTopologyReturned;
        auto identity=std::make_shared<DesktopMouseFocusIdentity>();
        identity->epoch=failed->focus;identity->boundary=g_desktopMouseBoundary.load();
        identity->window=failed.get();identity->pid=41;identity->desktopOnly=true;
        identity->mode=Mode::Auto;identity->context.identityKnown=true;
        g_desktopMouseFocusIdentity=identity;
        g_nativeDesktopMouseRequest=failed;g_nativeDesktopMouseRefreshed={};g_nativeDesktopMouseCandidate={};
        const auto before=sampleBindingReads;
        const auto initialEvidence=g_desktopPriorityBinding.load();
        read(3,true);
        const auto published=g_desktopPriorityBinding.load();
        need(published!=initialEvidence && g_nativeDesktopMouseCandidate.load() &&
             g_nativeDesktopMouseCandidate.load()->ticket==published,"new binding publishes its ticket before policy runs");
        need(sampleBindingReads==before+2&&!testStartCandidate(failed,2),
             "an absent route inspects each slot once and cannot start a replacement");
        const auto quiet=desktopProofWakes,base=sampleBindingReads;
        for(unsigned i=0;i<12;++i){testTick+=99;read(3,true);}
        need(g_desktopPriorityBinding==published,"stable input does not invalidate a priority miss");
        need(sampleBindingReads==base+12&&desktopProofWakes==quiet,
             "a stable missing route does not repeat a full search on every discovery");
        g_xinputFeedbackIdentity[1].path=L"RETURNING";
        testTick+=300;read(3,true);
        need(bool(testStartCandidate(failed,2))&&g_nativeDesktopMouseCandidate.load()->slot==1,
             "a same-mask late return is found on shared discovery after the quiet interval");
        const auto selected=sampleBindingReads;
        for(unsigned i=0;i<32;++i)read(3,true);
        need(sampleBindingReads==selected+32,"the preferred higher slot only needs one binding read per discovery");
        g_xinputFeedbackIdentity[1].path=L"other";
        read(3,true);
        need(!testStartCandidate(failed,2),"a changed preferred route immediately loses its hint");
        g_xinputFeedbackIdentity[1].path=L"returning";
        ++g_xinputTopologyEpoch;read(3,true,4);
        need(bool(testStartCandidate(failed,2)),"a topology change bypasses the old miss immediately");
        g_xinputTopologyEpoch=3;g_xinputFeedbackIdentity[1].path=L"other";
        g_nativeDesktopMouseCandidate={};
    }
    // External priority: the built-in pad may still be readable while the external
    // slot is returning. Exercise the shared sampler, not just the retry predicate.
    for(unsigned variant=0;variant<5;++variant){
        auto failed=std::make_shared<R>();
        failed->mode=1;failed->power=2;failed->route=L"other";failed->input=-1;
        failed->focus=g_desktopMouseFocusEpoch.load();failed->visibilityStarted=true;
        failed->externalLoan=std::make_shared<const ymcc::externalpad::DesktopMouseLoan>(
            "ROOT","LOCATION",failed->route,failed->power,failed->suspend);
        failed->externalStartupGap=true;
        failed->refreshVetoRetrySpent=variant==1;
        if(variant==2)failed->externalLoan->revoked=true;
        MsiNativeForegroundLease lease{};
        lease.desktopMouse=failed;
        lease.configurationReturned=lease.cycleForRestore=lease.cycleIssued=true;
        lease.cycleAccepted=variant!=3;
        failed->reconnect=nativeDesktopMouseCompletedReturnFlags(lease);
        auto focus=std::make_shared<DesktopMouseFocusIdentity>();
        focus->epoch=failed->focus+(variant==4);focus->boundary=g_desktopMouseBoundary.load();
        focus->window=failed.get();focus->pid=41;focus->desktopOnly=true;
        focus->mode=ymcc::mousePolicy::Mode::Auto;focus->context.identityKnown=true;
        g_desktopMouseFocusIdentity=focus;
        g_nativeDesktopMouseRequest=failed;g_nativeDesktopMouseRefreshed={};g_nativeDesktopMouseCandidate={};
        read(1,true);
        need(!testStartCandidate(failed,2),"built-in alone cannot restart external mouse");
        read(3,true);
        const auto selected=g_nativeDesktopMouseCandidate.load();
        need(selected && selected->slot==(variant==0?1u:0u),"only eligible external recovery prefers slot one");
        testTick+=ymcc::kVirtualOutputSourceWindowMaxAgeMs+1;
        need(!testStartCandidate(failed,2),"expired external sample cannot start");
        const auto quiet=desktopProofWakes,bindings=sampleBindingReads;
        for(unsigned frame=0;frame<4096;++frame)read(3);
        need(desktopProofWakes==quiet && sampleBindingReads==bindings+4096 && queued==originalQueued,
            "external retry discovery budget: one existing binding read per ordinary sample, zero extra wakes");
        for(unsigned pass=0;pass<16;++pass)read(3,true);
        need(desktopProofWakes==quiet+(variant==0?1u:0u) && queued==originalQueued &&
             g_nativeDesktopMouseCandidate.load()==selected,"only one wake across repeated external discoveries");
        need(bool(testStartCandidate(failed,2))==(variant==0) && !nativeDesktopMouseClaimOutput(),
            "only current external candidate may request fresh isolation");
        if(variant==1){
            focus->context.explorer=focus->context.desktop=true;
            failed->rootReturnedAt=testTick;failed->desktopResumeAt=testTick;
            read(3,true);
            const auto offered=g_nativeDesktopMouseCandidate.load();
            need(offered&&offered->slot==1&&testStartCandidate(failed,2)==offered,
                "desktop return reoffers the exact external slot above the hidden built-in");
            const auto before=desktopProofWakes;
            for(unsigned frame=0;frame<4096;++frame)read(3);
            need(!testStartCandidate(failed,2)&&desktopProofWakes==before,
                "expired resume hint cannot poll or reoffer");
        }
    }
    g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};g_nativeDesktopMouseCandidate={};
    g_desktopMouseFocusIdentity={};
    g_desktopMouseBackendSelected=false;g_mousePolicyMode=0;testBoundMask=1;ownerCurrent=true;
    desktopProofWakes=originalWakes;testTick=originalTick;
}
static void testDesktopReturnTerminalRefresh(){
    const auto initialReads=configReads,initialWakes=desktopProofWakes;
    const auto initialPlanReads=leafPlanReads;
    const auto initialTick=testTick;
    enum class Terminal { ReturnRejected, ReturnAccepted, HideNoXusb, HideEmpty, HideLimitExceeded };
    for(const auto terminal:{Terminal::ReturnRejected,Terminal::ReturnAccepted,Terminal::HideNoXusb,Terminal::HideEmpty,Terminal::HideLimitExceeded}){
        const bool returning=terminal==Terminal::ReturnRejected||terminal==Terminal::ReturnAccepted;
        const bool accepted=terminal!=Terminal::ReturnRejected;
        const bool canSettle=returning&&accepted;
        auto claim=std::make_shared<NativeDesktopMouseRequest>();
        claim->input=-1;claim->visibilityStarted=true;
        auto& lease=g_msiNativeForegroundLease;
        lease={};lease.active=true;lease.desktopMouse=claim;
        lease.owned={L"HID",L"XUSB"};
        lease.refreshSeriesActive=lease.cycleIssued=true;
        lease.cycleForRestore=lease.refreshPlanForRestore=returning;
        lease.cycleAccepted=false;
        lease.nextRefreshTarget=lease.refreshTargets.size();
        lease.refreshAttemptEdge=lease.refreshPlanAttemptEdge=g_msiNativeForegroundEdge.load();
        observedConfig={};observedConfig.hidden={L"HID",L"XUSB",L"FOREIGN"};
        lateActions.clear();refreshedTargets.clear();
        g_msiNativeForegroundCyclePending=true;
        const auto settlements=configurationSettlements;
        need(!applyPhysicalReturn("helper still live")&&lease.active&&lease.configurationReturned&&
            !lease.refreshFailed&&configurationSettlements==settlements+1&&
            observedConfig.hidden==std::vector<std::wstring>{L"FOREIGN"},
            "private configuration can return before its exact refresh helper ends");
        const auto reads=configReads;
        const auto planReads=leafPlanReads;
        g_msiNativeForegroundCyclePending=false;
        lease.cycleAccepted=accepted;
        lastDesktopReturnPlanBlocker=nullptr;
        const bool empty=terminal==Terminal::HideEmpty;
        leafPlanFault=returning?LeafPlanFault::None:empty?LeafPlanFault::Empty:
            terminal==Terminal::HideLimitExceeded?LeafPlanFault::LimitExceeded:LeafPlanFault::NoXusb;
        bool restored=applyPhysicalReturn("helper terminal");
        if(empty){
            const auto due=g_desktopRefreshProofDue.load();
            need(!restored&&!lease.refreshFailed&&!lastDesktopReturnPlanBlocker&&due>testTick&&leafPlanReads==planReads+1,
                "first empty plan waits once without reporting a terminal blocker");
            need(!applyPhysicalReturn("before empty recheck")&&leafPlanReads==planReads+1,
                "incidental work does not repeat empty plan inventory");
            testTick=due;
            nativeDesktopMouseWakeRefreshProof();
            restored=applyPhysicalReturn("empty recheck");
        }
        leafPlanFault=LeafPlanFault::None;
        const auto expectedPlanReads=planReads+(returning?0:empty?2:1);
        need(restored==canSettle&&lease.active!=canSettle&&lease.refreshFailed!=canSettle,
            "terminal helper success is usable only for the matching refresh direction");
        if(!returning)need(lease.cycleAccepted&&!lease.cycleForRestore&&lease.refreshPlanForRestore&&
            lease.nextRefreshTarget==0&&!lease.refreshSeriesActive&&leafPlanReads==expectedPlanReads&&!g_desktopRefreshProofDue,
            "accepted hide needs a fresh admissible return plan");
        const auto blocker=empty?"return-no-admitted-target":terminal==Terminal::HideLimitExceeded?
            "return-target-limit-exceeded":"return-no-admitted-xusb";
        need(returning?!lastDesktopReturnPlanBlocker:lastDesktopReturnPlanBlocker&&
            std::string_view(lastDesktopReturnPlanBlocker)==blocker,
            "receipt identifies rejected return planning without mislabelling a terminal helper");
        if(!canSettle)need(!applyPhysicalReturn("same focus edge")&&lease.active&&lease.configurationReturned&&lease.refreshFailed&&
            leafPlanReads==expectedPlanReads,
            "terminal unverified return keeps its obligation without retry on the same edge");
        if(terminal==Terminal::ReturnRejected){
            const auto locationChecks=physicalLocationReads;
            for(unsigned i=0;i<16;++i)
                need(!applyPhysicalReturn("unchanged topology")&&lease.active,"failed return remains parked");
            need(physicalLocationReads==locationChecks,"parked same-edge return does not re-read location");
            ++g_xinputTopologyEpoch;
            need(!applyPhysicalReturn("topology changed")&&physicalLocationReads==locationChecks+1&&lease.active,
                "a new device topology permits one fresh location check");
            need(!applyPhysicalReturn("topology unchanged again")&&physicalLocationReads==locationChecks+1,
                "fresh location evidence is cached on the new topology");
        }
        auto expectedActions=std::vector<std::string>{"unhide:HID","unhide:XUSB"};
        if(empty)expectedActions.push_back("queue:msi-native-foreground");
        need(configReads==reads&&configurationSettlements==settlements+1&&refreshedTargets.empty()&&
            lateActions==expectedActions&&!g_nativeDesktopMouseRefreshed.load(),
            "terminal return neither repeats configuration writes nor grants a desktop input claim");
    }
    g_msiNativeForegroundLease={};observedConfig={};lateActions.clear();
    configReads=initialReads;desktopProofWakes=initialWakes;leafPlanReads=initialPlanReads;testTick=initialTick;
}
static json mouseModeSteamDeckState(bool){return {{"provider","steam"}};}
static json settleEnable(const std::string& backend,const std::shared_ptr<const NativeDesktopMouseRequest>& exclusiveClaim,
        const std::function<bool()>& stillValid,bool exclusiveFeedUnchanged=false,bool joyEnableUnchanged=false,
        bool joyLaunchSubmitted=false){
    const bool enabled=true;
    const auto requestRetired=[] {return json{{"ok",false},{"reason","foreground_changed"}};};
#include "desktop_mouse_stale_enable.inc"
    return state;
}
static void testStaleEnableReturnsWithPendingUp(){
    enum class Route { Ordinary, Steam, Virtual, LateSteam, LateVirtual, ChangedClaim, Legacy, Joy };
    using enum Route;
    Context pending;
    pending.desktopOnly=pending.exclusiveDesktop=pending.desktopDeckKnown=pending.desktop=pending.powerReady=true;
    pending.exclusiveInput=2;pending.window=1;pending.pid=2;pending.foregroundPending=true;
    auto game=pending;
    game.game=game.identityKnown=true;game.foregroundPending=false;
    need(decide(Mode::Auto,pending).on&&decide(Mode::Auto,game).reason==std::string_view("game_foreground"),
        "test moves from unresolved focus to a confirmed foreground game");
    g_mousePolicyMode=1;
    for(const auto route:{Ordinary,Steam,Virtual,LateSteam,LateVirtual,ChangedClaim,Legacy,Joy}){
        for(const bool rejectedUp:{true,false}){
            if(route==ChangedClaim&&!rejectedUp)continue;
            auto claim=std::make_shared<NativeDesktopMouseRequest>();
            claim->input=NativeDesktopMouseRequest::kOutputClaimed;
            if(route==Legacy)claim->reader=L"legacy";
            g_nativeDesktopMouseRequest=claim;g_nativeDesktopMouseRefreshed=claim;
            g_desktopMouseFeeding=true;currentFeedAuthority=true;
            const bool joy=route==Joy;
            ymccEmitting=ymccHeld=!joy;failUp=!joy&&rejectedUp;joyRunning=joy;failStop=joy&&rejectedUp;
            steamDeckBlocked=route==Steam;
            if(route==Virtual)g_desktopMouseTakeover.setOwned(true);
            afterDisarm= route==LateVirtual ? +[]{g_desktopMouseTakeover.setOwned(true);} :
                route==LateSteam ? +[]{steamDeckBlocked=true;} :
                route==ChangedClaim ? +[]{g_nativeDesktopMouseRequest=std::make_shared<NativeDesktopMouseRequest>();} : nullptr;
            const auto before=observedReturns.load();
            bool sawGame=false;
            const auto result=settleEnable(joy?"joyxoff":"ymcc",joy?nullptr:claim,[&]{
                // Concurrent output revocation makes the preexisting feed no longer retainable.
                claim->input=ExclusiveInputYielding;
                sawGame=true;return decide(Mode::Auto,game).on;
            },!joy);
            need(observedReturns==before+(!rejectedUp||route==Ordinary?1u:0u),
                route==Ordinary?"confirmed game must get physical return even if synthetic up is rejected":
                    "failed cleanup cannot return a Steam, virtual, successor or legacy source");
            need(!result.value("ok",true)&&result.value("on",!rejectedUp)==rejectedUp&&
                !ymccEmitting&&(joy?joyRunning.load():ymccHeld.load())==rejectedUp,
                "return must not conceal release debt or leave the mapper emitting");
            need(sawGame==(route!=Virtual),"virtual takeover does not wait for focus classification");
            if(g_desktopMouseTakeover.view().owned())need(g_desktopMouseTakeover.view().pending(),"withdrawal cannot acknowledge virtual takeover");
            afterDisarm=nullptr;steamDeckBlocked=false;g_desktopMouseTakeover.setOwned(false);
        }
    }
    auto claim=std::make_shared<NativeDesktopMouseRequest>();
    claim->input=NativeDesktopMouseRequest::kOutputClaimed;
    g_nativeDesktopMouseRequest=claim;g_nativeDesktopMouseRefreshed=claim;
    ymccEmitting=ymccHeld=true;failUp=joyRunning=failStop=false;
    const auto before=observedReturns.load();
    const auto kept=settleEnable("ymcc",claim,[]{return false;},true);
    need(kept.value("exclusiveFeedUnchanged",false)&&ymccEmitting&&observedReturns==before,
        "a still-current retained feed is reconciled by the next policy decision");
    g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};g_desktopMouseFeeding=false;
    ymccEmitting=ymccHeld=false;g_mousePolicyMode=0;
}
static void testColdAutoFocus(){
    for(const bool ymcc:{false,true}){
        g_desktopMouseBackendSelected=ymcc;g_mousePolicyMode=1;
        NativeDesktopMouseRequest request;
        request.power=currentPowerGeneration();request.suspend=g_sharedPowerSuspendSerial.load();
        request.mode=1;request.boundary=g_desktopMouseSafety.load();request.focus=g_desktopMouseFocusEpoch.load();
        if(!ymcc){
            need(!testNativeDesktopMouseRequestMatches(request),"JoyXoff cannot own an isolation request");
            request.reader=L"JoyXoff.exe";
            need(!testNativeDesktopMouseRequestMatches(request),"an explicit JoyXoff reader cannot acquire isolation");
            continue;
        }
        const auto publishIdentity=[&](bool known,std::uint64_t coldStartAt=0){
            auto evidence=std::make_shared<DesktopMouseFocusIdentity>();
            evidence->epoch=request.focus;evidence->boundary=g_desktopMouseBoundary.load();
            evidence->window=&request;evidence->pid=41;evidence->desktopOnly=true;evidence->mode=Mode::Auto;
            evidence->context.identityKnown=known;
            evidence->context.created=99;
            evidence->context.desktopColdStartAt=coldStartAt;
            auto image=std::make_shared<ymcc::mousePolicy::ForegroundImageIdentity>();
            image->decoded=L"C:\\Game\\pkp.exe";
            evidence->imageIdentity=std::move(image);
            g_desktopMouseFocusIdentity.store(evidence);
        };
        publishIdentity(false);
        need(!testNativeDesktopMouseRequestMatches(request),"unresolved cold Auto must not queue physical isolation");
        need(!nativeDesktopMouseCommitVisibility(request)&&!request.visibilityStarted,
            "an unresolved foreground must not commit even if the focus epoch is unchanged");
        publishIdentity(true);
        need(testNativeDesktopMouseRequestMatches(request),"current Auto desktop focus can prepare an exclusive lease");
        ++g_desktopMouseFocusEpoch;
        need(!testNativeDesktopMouseRequestMatches(request),"stale Auto focus cannot begin desktop isolation");
        need(!nativeDesktopMouseCommitVisibility(request)&&!request.visibilityStarted,
            "late foreground change after reservation still prevents visibility mutation");
        request.focus=g_desktopMouseFocusEpoch.load();
        publishIdentity(true);
        const auto beforeColdCheck=coldForegroundReads;
        liveColdFocus=nullptr;
        need(testNativeDesktopMouseRequestMatches(request)&&coldForegroundReads==beforeColdCheck,
            "request matching does not query the window, including on the input path");
        need(!nativeDesktopMouseCommitVisibility(request)&&!request.visibilityStarted,
            "a window change before WinEvent arrives must not hide the controller");
        liveColdFocus=&request;liveColdFocusPid=42;
        need(!nativeDesktopMouseCommitVisibility(request)&&!request.visibilityStarted,
            "the cached HWND with a different live PID cannot authorize isolation");
        liveColdFocusPid=41;
        const auto originalTick=testTick;
        const auto started=134415233199077041ull;
        const auto due=ymcc::mousePolicy::desktopColdStartDeadline(started,started+8120000,testTick);
        need(due==testTick+4188&&ymcc::mousePolicy::desktopColdStartDeadline(started,started+50000000,testTick)==0,
            "a young process gets only the remaining startup window");
        publishIdentity(true,due);
        auto policyContext=g_desktopMouseFocusIdentity.load()->context;
        policyContext.desktopOnly=policyContext.exclusiveDesktop=true;
        need(!ymcc::mousePolicy::decide(Mode::Auto,policyContext).on&&ymcc::mousePolicy::decide(Mode::On,policyContext).on,
            "an exclusive Auto startup hold does not block manual mouse mode");
        need(!nativeDesktopMouseCommitVisibility(request)&&!request.visibilityStarted,
            "a young foreground process with no positive game target cannot trigger cold visibility");
        testTick=due;
        const auto previousGame=g_gameValveObservation.load();
        auto game=std::make_shared<NativeGameValveSnapshot>();
        game->rulesEpoch=static_cast<unsigned>(g_gameRulesEpoch.load());
        game->game={41,99,L"c:\\game\\PKP.EXE"};
        g_gameValveObservation.store(game);
        need(!nativeDesktopMouseCommitVisibility(request)&&!request.visibilityStarted,
            "a late exact foreground game publication prevents the first visibility write");
        auto reusedPid=std::make_shared<NativeGameValveSnapshot>(*game);
        reusedPid->game.processCreated=100;
        g_gameValveObservation.store(reusedPid);
        ymccBackgroundUi::admissionFse=true;
        need(!nativeDesktopMouseCommitVisibility(request)&&!request.visibilityStarted&&!desktopMouseJoyLaunchAllowed(),
            "late FSE entry vetoes a queued hide and JoyXoff launch");
        ymccBackgroundUi::admissionFse=false;
        need(nativeDesktopMouseCommitVisibility(request)&&request.visibilityStarted,
            "current Auto focus can commit when a published game only shares its PID");
        g_gameValveObservation.store(previousGame);
        testTick=originalTick;
        ++g_desktopMouseFocusEpoch;
        liveColdFocus=nullptr;liveColdFocusPid=0;
        const auto afterCommit=coldForegroundReads,afterCommitPid=coldWindowPidReads;
        need(testNativeDesktopMouseRequestMatches(request)&&coldForegroundReads==afterCommit&&coldWindowPidReads==afterCommitPid,
            "an already committed lease neither queries nor yields to an unknown focus");
        // The input claim predates a shell focus switch. A completed return may
        // offer a successor, but the stale request must never commit again.
        using Request=NativeDesktopMouseRequest;
        constexpr unsigned early=Request::kEarlyTopologyReturned|Request::kLeaseReturned;
        request.input=-1;
        need(!nativeDesktopMouseStartupRetryCurrent(request,early),"stale cache cannot offer a successor");
        const auto oldFocus=g_desktopMouseFocusIdentity.load();
        auto shell=std::make_shared<DesktopMouseFocusIdentity>(*oldFocus);
        shell->epoch=g_desktopMouseFocusEpoch.load();
        shell->context.desktop=shell->context.explorer=true;
        shell->context.identityKnown=true;
        shell->context.desktopColdStartAt=0;
        g_desktopMouseFocusIdentity.store(shell);
        need(nativeDesktopMouseStartupRetryCurrent(request,early),
             "returned early topology loss can follow a newly verified Explorer desktop");
        need(!nativeDesktopMouseColdFocusCurrent(request)&&!nativeDesktopMouseCommitVisibility(request),
             "a retry offer never authorizes a stale visibility write");
        need(!nativeDesktopMouseStartupRetryCurrent(request,Request::kLeaseReturned|Request::kRefreshVetoReturned),
             "a different startup veto remains tied to its original focus");
        request.refreshVetoRetrySpent=true;
        need(!nativeDesktopMouseStartupRetryCurrent(request,early),"a shell switch cannot replenish the retry");
        request.refreshVetoRetrySpent=false;
        for(int fault=0;fault<6;++fault){
            auto wrong=std::make_shared<DesktopMouseFocusIdentity>(*shell);
            if(fault==0)wrong->context.ymcc=true;
            if(fault==1)wrong->context.identityKnown=false;
            if(fault==2)wrong->context.explorer=false;
            if(fault==3)++wrong->boundary;
            if(fault==4)wrong->mode=Mode::On;
            if(fault==5)wrong->desktopOnly=false;
            g_desktopMouseFocusIdentity.store(wrong);
            need(!nativeDesktopMouseStartupRetryCurrent(request,early),"no reoffer across an unverified desktop boundary");
        }
        g_desktopMouseFocusIdentity.store(oldFocus);
        need(coldForegroundReads==afterCommit&&coldWindowPidReads==afterCommitPid,
             "retry eligibility reads only the published focus cache");
        ++g_desktopMouseSafety;
        need(!testNativeDesktopMouseRequestMatches(request),"a hard owner boundary still revokes the committed lease");
        request.visibilityStarted=false;request.mode=2;request.boundary=g_desktopMouseSafety.load();g_mousePolicyMode=2;
        ymccBackgroundUi::admissionFse=true;
        need(desktopMouseJoyLaunchAllowed(),"FSE lets manual JoyXoff use the normal visibility gate");
        need(testNativeDesktopMouseRequestMatches(request)&&nativeDesktopMouseCommitVisibility(request)&&
            coldForegroundReads==afterCommit&&coldWindowPidReads==afterCommitPid,
            "manual On does not inherit the Auto cold focus gate");
        ymccBackgroundUi::admissionFse=false;
    }
    g_desktopMouseFocusIdentity.store({});
    g_mousePolicyMode=0;
}
static void testNativeReconcilesSubmittedAutoJoyLaunch(){
    g_mousePolicyMode=1;
    for(int route:{0,1,2}){
        joyRunning=true;
        steamDeckBlocked=route==1;
        if(route==2)g_desktopMouseTakeover.setOwned(true);
        const auto state=settleEnable("joyxoff",{},[]{return false;},false,false,true);
        need(state.value("joyLaunchSubmitted",false)==(route==0)&&joyRunning==(route==0),
            "only ordinary foreground churn gives the launched JoyXoff to the policy worker");
        steamDeckBlocked=false;g_desktopMouseTakeover.setOwned(false);
    }
    g_mousePolicyMode=0;
}
static void testEnabledModeLeaseContinuity(){
    using R=NativeDesktopMouseRequest;
    g_desktopMouseBackendSelected=true;
    for(int oldMode:{1,2}){
        R request;
        request.power=currentPowerGeneration();request.suspend=g_sharedPowerSuspendSerial.load();
        request.mode=oldMode;request.boundary=g_desktopMouseSafety.load();request.focus=g_desktopMouseFocusEpoch.load();
        const int nextMode=3-oldMode;
        g_mousePolicyMode=nextMode;
        need(!testNativeDesktopMouseRequestMatches(request),"an uncommitted request cannot migrate between enabled modes");
        request.visibilityStarted=true;
        for(auto input:{0,R::kFresh,ExclusiveInputStopping,ExclusiveInputYielding,-1}){
            request.input=input;
            need(!testNativeDesktopMouseRequestMatches(request),"a request without an output claim cannot migrate modes");
        }
        request.input=R::kOutputClaimed;++g_desktopMouseFocusEpoch;
        need(testNativeDesktopMouseRequestMatches(request),"the same claimed YMCC lease survives an enabled mode change");
        g_mousePolicyMode=0;
        need(!testNativeDesktopMouseRequestMatches(request),"explicit Off never inherits a claimed lease");
        g_mousePolicyMode=nextMode;g_desktopMouseBackendSelected=false;
        need(!testNativeDesktopMouseRequestMatches(request),"a switch to JoyXoff never inherits the YMCC claim");
        g_desktopMouseBackendSelected=true;++g_desktopMouseSafety;
        need(!testNativeDesktopMouseRequestMatches(request),"a hard boundary revokes the migrated claim");
    }
    g_mousePolicyMode=0;g_desktopMouseBackendSelected=false;
}
static void testExclusiveFeedReadback(){
    using R=NativeDesktopMouseRequest;
    auto claim=std::make_shared<R>();claim->input=R::kOutputClaimed;
    g_nativeDesktopMouseRequest.store(claim);g_desktopMouseFeeding=true;
    need(!desktopMouseRetainExclusiveFeed(claim),"a feed without matching visibility proof cannot be retained");
    g_nativeDesktopMouseRefreshed.store(claim);
    need(desktopMouseRetainExclusiveFeed(claim),"an armed exclusive feed can serve an idempotent enable readback");
    ++g_desktopMouseBootProfileEpoch;
    need(!desktopMouseRetainExclusiveFeed(claim),"a new boot profile intent must rebind the mapper");
    g_desktopMouseFeedBootProfileEpoch=g_desktopMouseBootProfileEpoch.load();
    g_desktopMouseReleaseOwed=true;
    need(!desktopMouseRetainExclusiveFeed(claim),"pending held releases cannot be retained");
    g_desktopMouseReleaseOwed=false;currentFeedAuthority=false;
    need(!desktopMouseRetainExclusiveFeed(claim),"YMCC, sleep and virtual authority checks are still required");
    currentFeedAuthority=true;claim->input=ExclusiveInputStopping;
    need(!desktopMouseRetainExclusiveFeed(claim),"a revoked claim cannot serve an enable readback");
    claim->input=R::kOutputClaimed;g_nativeDesktopMouseRequest.store(std::make_shared<R>());
    need(!desktopMouseRetainExclusiveFeed(claim),"a replacement is not the original claimed owner");
    g_nativeDesktopMouseRequest.store(claim);g_desktopMouseFeeding=false;
    need(!desktopMouseRetainExclusiveFeed(claim),"an idle lease is not a running feed");
    g_nativeDesktopMouseRequest.store({});g_nativeDesktopMouseRefreshed.store({});
}
static void testJoySourceCompetition(){
    using R=NativeDesktopMouseRequest;
    const auto reset=[](int input,bool joy=true){
        auto request=std::make_shared<R>();request->input=input;request->power=2;request->refreshedAt=800;
        if(joy)request->reader=L"JoyXoff.exe";
        g_nativeDesktopMouseRequest.store(request);g_nativeDesktopMouseRefreshed.store(request);
        g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;
        g_desktopMouseBackendSelected=!joy;
        testBoundMask=1;testTick=900;g_mousePolicyMode=1;
        return request;
    };
    InputHostFallbackXinputRead sample;
    auto request=reset(R::kOutputClaimed);
    sample.physicalMask=3;
    g_desktopMouseFseParked=true;
    nativeDesktopMouseObserveXinput(sample,1);
    g_desktopMouseFseParked=false;
    need(request->input==ExclusiveInputStopping,"JoyXoff stops on a second physical slot outside YMCC admission");
    request=reset(R::kOutputClaimed);sample.physicalMask=2;testBoundMask=2;
    nativeDesktopMouseObserveXinput(sample,0);
    need(request->input==ExclusiveInputStopping,"JoyXoff stops on a known replacement outside YMCC admission");
    request=reset(R::kOutputClaimed);g_xinputSlotReprobeMask=2;testBoundMask=2;
    nativeDesktopMouseObserveXinput(sample,0);
    need(request->input==R::kOutputClaimed,"a slot pending reprobe is not a confirmed replacement");
    request=reset(R::kFresh);sample.physicalMask=1;g_xinputVirtualEndpointMask=2;
    nativeDesktopMouseObserveXinput(sample,1);
    need(request->input==ExclusiveInputStopping&&!nativeDesktopMouseClaimOutput(),"known virtual slot blocks JoyXoff before output claim");
    request=reset(R::kOutputClaimed);g_xinputSlotUnknownMask=2;
    nativeDesktopMouseObserveXinput(sample,1);
    need(request->input==R::kOutputClaimed,"unknown slot alone is not confirmed competition");
    testTick=1149;sample.window.readStartedTick=sample.window.readCompletedTick=1148;
    nativeDesktopMouseObserveXinput(sample,1);
    need(request->input==R::kOutputClaimed&&request->missingSince==900,"repeated pending samples do not renew grace");
    testTick=1150;sample.window.readStartedTick=sample.window.readCompletedTick=1149;
    nativeDesktopMouseObserveXinput(sample,1);
    need(request->input==ExclusiveInputStopping,"unresolved source grace has a fixed end");
    request=reset(R::kOutputClaimed);sample.window.readStartedTick=sample.window.readCompletedTick=899;sample.physicalMask=0;
    nativeDesktopMouseObserveXinput(sample,0);
    need(request->input==R::kOutputClaimed,"selected slot can briefly disappear during refresh");
    testTick=910;sample.window.readStartedTick=sample.window.readCompletedTick=909;sample.physicalMask=1;
    nativeDesktopMouseObserveXinput(sample,1);
    need(request->input==R::kOutputClaimed&&!request->missingSince,"current single slot recovers without a provider reset");
    request=reset(R::kOutputClaimed,false);sample.window.readStartedTick=sample.window.readCompletedTick=899;sample.physicalMask=3;
    nativeDesktopMouseObserveXinput(sample,1);
    need(request->input==R::kOutputClaimed,"YMCC keeps the selected physical route without following another controller");
    g_nativeDesktopMouseRequest.store({});g_nativeDesktopMouseRefreshed.store({});g_nativeDesktopMouseCandidate.store({});g_mousePolicyMode=0;
    g_desktopMouseBackendSelected=false;
}
static void testUnusedDesktopCandidateSampling(){
    using R=NativeDesktopMouseRequest;
    const auto wakes=desktopProofWakes,reads=sampleBindingReads;
    InputHostFallbackXinputRead sample;
    g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;
    g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;testBoundMask=1;testTick=900;
    g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};g_nativeDesktopMouseCandidate={};
    for(int mode:{1,2}){
        g_desktopMouseBackendSelected=false;g_mousePolicyMode=mode;
        nativeDesktopMouseObserveXinput(sample,1);
        need(!g_nativeDesktopMouseCandidate.load()&&desktopProofWakes==wakes&&sampleBindingReads==reads,
            "JoyXoff without a retained lease does not scan or publish YMCC candidates");
    }
    g_desktopMouseBackendSelected=true;g_mousePolicyMode=1;
    nativeDesktopMouseObserveXinput(sample,1);
    const auto first=g_nativeDesktopMouseCandidate.load();
    need(first&&first->route==L"selected"&&desktopProofWakes==wakes+1,"YMCC immediately receives the canonical candidate");
    auto retained=std::make_shared<R>();retained->input=R::kOutputClaimed;retained->power=2;retained->refreshedAt=800;
    g_nativeDesktopMouseRequest=retained;g_nativeDesktopMouseRefreshed=retained;
    g_desktopMouseBackendSelected=false;
    nativeDesktopMouseObserveXinput(sample,1);
    need(!g_nativeDesktopMouseCandidate.load()&&desktopProofWakes==wakes+1&&!retained->missingSince&&
        retained->input==R::kOutputClaimed&&sampleBindingReads==reads+2,
        "JoyXoff switch retires the candidate, but still validates the retained lease without new discovery");
    g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};
    g_desktopMouseBackendSelected=true;
    nativeDesktopMouseObserveXinput(sample,1);
    const auto next=g_nativeDesktopMouseCandidate.load();
    need(next&&next->route==first->route&&next->ticket!=first->ticket&&desktopProofWakes==wakes+2,
        "the first canonical read after switching back republishes and wakes YMCC without a timer");
    g_desktopMouseBackendSelected=false;nativeDesktopMouseObserveXinput(sample,1);g_mousePolicyMode=0;
}
static void testFirstDesktopCandidateAfterEmptyStartup(){
    g_mousePolicyMode=1;g_desktopMouseBackendSelected=true;
    g_nativeDesktopMouseCandidate={};g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};
    g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;
    g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;testBoundMask=1;
    testTick=1000;
    const auto wakes=desktopProofWakes,bindings=sampleBindingReads;
    const auto read=[](DWORD physical,DWORD admitted,DWORD disconnected,bool discovery,unsigned topology){
        const auto tick=++testTick;
        nativeDesktopMouseObserveXinput({{tick,tick,tick,2,topology,true},physical,4,disconnected,discovery},admitted);
    };
    need(!nativeDesktopMouseCandidate(2),"no candidate is available before the first controller read");
    for(unsigned i=0;i<64;++i){
        const bool discovery=i%8==0;
        read(0,0,discovery?0xfu:0,discovery,3);
    }
    need(!nativeDesktopMouseCandidate(2)&&desktopProofWakes==wakes&&sampleBindingReads==bindings,
        "empty startup reads do not resolve a binding, offer a candidate, or wake the policy worker");
    read(1,1,0,true,2);
    g_xinputSlotReprobeMask=1;
    read(1,1,0,true,3);
    need(!nativeDesktopMouseCandidate(2)&&desktopProofWakes==wakes&&sampleBindingReads==bindings,
        "obsolete and unsettled reads cannot offer the first controller");
    g_xinputSlotReprobeMask=0;
    read(1,1,0,false,3);
    const auto candidate=nativeDesktopMouseCandidate(2);
    need(candidate&&candidate->route==L"selected"&&candidate->singlePad&&desktopProofWakes==wakes+1,
        "the first admitted read offers the controller without waiting for another discovery pass");
    for(unsigned i=0;i<64;++i)read(1,1,0,i%8==0,3);
    need(nativeDesktopMouseCandidate(2)==candidate&&desktopProofWakes==wakes+1&&
        !g_nativeDesktopMouseRequest.load()&&!g_nativeDesktopMouseRefreshed.load(),
        "steady reads do not repeat the wake or bypass request and refresh proof");
    g_desktopMouseBackendSelected=false;read(1,1,0,false,3);g_mousePolicyMode=0;
}
static void testDesktopCandidateUsesReadAge(){
    const auto savedTick=testTick;
    constexpr auto maxAge=ymcc::kVirtualOutputSourceWindowMaxAgeMs;
    g_mousePolicyMode=1;g_desktopMouseBackendSelected=true;
    g_nativeDesktopMouseCandidate={};g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};
    g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;
    g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;testBoundMask=1;
    const auto wakes=desktopProofWakes;
    const auto read=[](uint64_t start,bool discovery){
        nativeDesktopMouseObserveXinput({{start,start,testTick,2,3,true},1,4,0,discovery},1);
    };
    testTick=1000+maxAge;read(1000,false);
    const auto offered=nativeDesktopMouseCandidate(2);
    need(offered&&desktopProofWakes==wakes+1,"an admitted sample is usable at the inclusive read-age limit");
    ++testTick;
    need(!testStartCandidate({},2),"late publication cannot extend a candidate past the original read-age limit");
    testTick=2000+maxAge;read(2000,true);
    need(nativeDesktopMouseCandidate(2)==offered&&desktopProofWakes==wakes+2,
        "a qualified discovery read renews the existing binding and wakes a waiting policy once");
    ++testTick;
    need(!nativeDesktopMouseCandidate(2),"same-binding renewal cannot extend the original read-age limit either");
    read(testTick,true);
    need(nativeDesktopMouseCandidate(2)==offered&&desktopProofWakes==wakes+2,
        "another fresh read without a parked offer does not wake the policy");
    g_desktopMouseBackendSelected=false;read(testTick,false);g_mousePolicyMode=0;testTick=savedTick;
}
static void testExpiredInitialDesktopCandidate(){
    using R=NativeDesktopMouseRequest;
    const auto originalWakes=desktopProofWakes,originalQueues=queued;
    const auto originalTick=testTick;
    enum Case { Initial, AlreadyRequested, MultiplePads, WrongPower, ObservationOnly, WithdrawnBackend };
    for(auto scenario:{Initial,AlreadyRequested,MultiplePads,WrongPower,ObservationOnly,WithdrawnBackend}){
        g_mousePolicyMode=1;g_desktopMouseBackendSelected=true;
        g_nativeDesktopMouseCandidate={};g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};
        g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;
        g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;testBoundMask=1;
        testTick=1000;
        const DWORD physical=scenario==MultiplePads?3:1;
        const auto read=[&](bool discovery,unsigned topology=3){
            const auto at=++testTick;
            nativeDesktopMouseObserveXinput({{at,at,at,2,topology,true},physical,4,0,discovery},1);
        };
        read(false);
        const auto offered=g_nativeDesktopMouseCandidate.load();
        need(offered&&offered->singlePad==(scenario!=MultiplePads),"first read publishes exact candidate and pad multiplicity");
        testTick+=ymcc::kVirtualOutputSourceWindowMaxAgeMs+1;
        const auto quiet=desktopProofWakes,bindingReads=sampleBindingReads;
        if(scenario==ObservationOnly){
            need(!nativeDesktopMouseCandidate(2),"non-start observation rejects an expired candidate without asking for recovery");
        }else {
            need(!testStartCandidate({},scenario==WrongPower?3:2),"initial start cannot spend an expired or wrong-power cache");
            need(!testStartCandidate({},scenario==WrongPower?3:2),"repeated initial admission coalesces the same wait");
        }
        need(desktopProofWakes==quiet&&sampleBindingReads==bindingReads&&queued==originalQueues,
            "parked initial start does no sampling, wake or isolation work on the policy caller");
        if(scenario==AlreadyRequested)g_nativeDesktopMouseRequest=std::make_shared<R>();
        if(scenario==WithdrawnBackend)g_desktopMouseBackendSelected=false;
        read(true,2);
        for(unsigned i=0;i<64;++i)read(false);
        need(desktopProofWakes==quiet&&queued==originalQueues,
            "obsolete and ordinary reads never deliver new initial-start wake work");
        read(true);
        const bool initialWakeExpected=scenario==Initial||scenario==MultiplePads;
        const unsigned want=quiet+(initialWakeExpected?1u:0u);
        need(desktopProofWakes==want&&queued==originalQueues,
            "only the still-unrequested initial start wakes once on shared discovery");
        if(initialWakeExpected)need(testStartCandidate({},2)==offered&&!g_nativeDesktopMouseRequest.load()&&
            !nativeDesktopMouseClaimOutput(),"same binding may request isolation but cannot claim ordinary output");
        for(unsigned i=0;i<8;++i)read(true);
        need(desktopProofWakes==want&&queued==originalQueues,"unchanged discovery stays quiet after consuming the notification");
    }
    enum class Renewal { Current, TopologyChanged, IdentityChanged, PowerChanged };
    for(const auto renewal:{Renewal::Current,Renewal::TopologyChanged,Renewal::IdentityChanged,Renewal::PowerChanged}){
        g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;
        const auto old=std::make_shared<const NativeDesktopMouseCandidate>(L"same",2,1,1,4,3,true,0,1000);
        g_nativeDesktopMouseCandidate=old;
        testTick=1001+ymcc::kVirtualOutputSourceWindowMaxAgeMs;
        candidateClockHook=[] {
            g_nativeDesktopMouseCandidate.load()->sampleTick.store(testTick);
        };
        if(renewal==Renewal::TopologyChanged)candidateClockHook=[] {
            g_nativeDesktopMouseCandidate.load()->sampleTick.store(testTick);
            ++g_xinputTopologyEpoch;
        };
        if(renewal==Renewal::IdentityChanged)candidateClockHook=[] {
            g_nativeDesktopMouseCandidate.load()->sampleTick.store(testTick);
            ++g_xinputSlotIdentityEpoch;
        };
        if(renewal==Renewal::PowerChanged)candidateClockHook=[] {
            g_nativeDesktopMouseCandidate.load()->sampleTick.store(testTick);
            ++candidateTestPower;
        };
        const auto wakes=desktopProofWakes;
        const auto candidate=testStartCandidate({},2);
        need(candidate==(renewal==Renewal::Current?old:nullptr),
            "renewal racing the stale check cannot return a retired power, topology or identity");
        need(!candidateClockHook&&desktopProofWakes==wakes&&queued==originalQueues,
            "renewal revalidation performs no isolation or wake work");
    }
    candidateTestPower=2;
    g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;
    g_nativeDesktopMouseCandidate={};g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};
    g_desktopMouseBackendSelected=false;g_mousePolicyMode=0;desktopProofWakes=originalWakes;testTick=originalTick;
}
static void testReconnectProofFromSampler(){
    using R=NativeDesktopMouseRequest;
    for(int scenario=0;scenario<5;++scenario){
        const auto request=std::make_shared<R>();
        request->power=2;request->refreshedAt=800;
        request->input=scenario==1?R::kFresh:R::kOutputClaimed;
        if(scenario==4)request->reader=L"JoyXoff.exe";
        ownerCurrent=true;g_mousePolicyMode=1;g_desktopMouseBackendSelected=scenario!=4;
        g_nativeDesktopMouseRequest=request;g_nativeDesktopMouseRefreshed=request;
        g_nativeDesktopMouseCandidate={};
        g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;
        g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;
        testBoundMask=1;
        const auto read=[](ULONGLONG at,DWORD physical,DWORD admitted){
            testTick=at;
            nativeDesktopMouseObserveXinput({{at-1,at-1,at-1,2,3,true},physical,4},admitted);
        };
        read(900,1,1);
        const auto wakes=desktopProofWakes;
        if(scenario==2)g_xinputSlotUnknownMask=1;
        if(scenario==3)g_xinputVirtualEndpointMask=2;
        read(901,0,0);read(1151,0,0);
        need(request->input==ExclusiveInputStopping&&
            request->reconnect==(scenario==0?R::kSourceDisconnected:0),
            "only confirmed physical disconnect after output claim arms a reconnect");
        need(!g_nativeDesktopMouseCandidate.load()&&desktopProofWakes==wakes+(scenario==4?1:2),
            "a withdrawn candidate and the stop edge use the existing notifications");
        g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;
        read(1152,1,1);
        const auto after=desktopProofWakes;
        for(unsigned i=0;i<128;++i)read(1153+i,1,1);
        need(desktopProofWakes==after&&request->input==ExclusiveInputStopping,
            "a steady reconnected slot does not wake the worker repeatedly or reclaim old output");
    }
    g_desktopMouseBackendSelected=false;g_mousePolicyMode=0;
    g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};g_nativeDesktopMouseCandidate={};
}
static void testColdTimeoutReconnect(){
    using R=NativeDesktopMouseRequest;
    for(unsigned scenario=0;scenario<13;++scenario){
        auto request=std::make_shared<R>();
        request->route=scenario==2?L"other":L"selected";
        const int initialInput=scenario==12?0:-1;
        request->power=2;request->started=1000;request->input=initialInput;
        request->reconnect=(scenario==3 || scenario==12)?0:R::kColdTimeout;
        ownerCurrent=false;g_mousePolicyMode=1;g_desktopMouseBackendSelected=true;
        g_nativeDesktopMouseRequest=request;g_nativeDesktopMouseRefreshed={};
        g_nativeDesktopMouseCandidate={};g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;
        g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;
        testBoundMask=1;
        const auto read=[](std::uint64_t at,DWORD physical,DWORD admitted,DWORD disconnected=0,bool stable=true){
            testTick=at+1;
            nativeDesktopMouseObserveXinput({{at,at,at,2,3,stable},physical,4,disconnected},admitted);
        };
        read(13100,scenario==9?3:1,1);
        const auto before=desktopProofWakes;
        for(unsigned i=1;i<128;++i)read(13100+i,scenario==9?3:1,1);
        need(desktopProofWakes==before&&request->input==initialInput,"continuous input cannot renew an expired request");
        if(scenario==4)g_xinputSlotUnknownMask=2;
        if(scenario==5)g_xinputVirtualEndpointMask=2;
        if(scenario==10){
            read(13299,0,0,1,false);
            need(!(request->reconnect.load()&R::kColdSourceDisconnected),"the first unstable disconnect cannot rearm the request");
        }
        read(scenario==11?12999:13300,scenario==6?1:0,0,scenario==1?0:scenario==7?2:scenario==10?15:1,scenario!=8);
        const auto loss=request->reconnect.load();
        need(!(loss&R::kSourceDisconnected) &&
            (loss&R::kColdSourceDisconnected)==((scenario==0||scenario==3||scenario==10||scenario==12)?R::kColdSourceDisconnected:0),
             "expired cold request retains exact sampled disconnect proof for a later return");
        g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;
        g_xinputSlotIdentityEpoch=5;
        testTick=13401;
        nativeDesktopMouseObserveXinput({{13400,13400,13400,2,3,true},1,5},1);
        const auto candidate=g_nativeDesktopMouseCandidate.load();
        need(candidate&&candidate->identity==5&&candidate->singlePad&&request->input==initialInput&&!nativeDesktopMouseClaimOutput(),
             "a returning source only publishes a candidate; it cannot reclaim old output");
    }
    g_desktopMouseBackendSelected=false;g_mousePolicyMode=0;ownerCurrent=true;
    g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};g_nativeDesktopMouseCandidate={};
}
static void testColdDropAcrossTimeout(){
    using R=NativeDesktopMouseRequest;
    for(unsigned scenario=0;scenario<11;++scenario){
        auto request=std::make_shared<R>();
        request->power=2;request->started=1000;request->route=L"selected";
        ownerCurrent=false;g_mousePolicyMode=1;g_desktopMouseBackendSelected=true;
        g_nativeDesktopMouseRequest=request;g_nativeDesktopMouseRefreshed={};
        g_nativeDesktopMouseCandidate={};g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;
        g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;
        testBoundMask=3;
        const auto read=[](uint64_t at,DWORD disconnected,DWORD physical=0,DWORD admitted=0,bool stable=true){
            testTick=at+1;
            nativeDesktopMouseObserveXinput({{at,at,at,2,3,stable},physical,4,disconnected},admitted);
        };
        read(12000,14,1,1);
        if(scenario>=9){
            // The connected slot fails its realtime read and dirties topology.
            // The next existing discovery reads all slots, but absent slots do
            // not consume the identity-reprobe bits set by a mapping refresh.
            read(12001,1,0,0,false);
            need(bool(g_nativeDesktopMouseCandidate.load()),"the unstable loss read cannot withdraw the current candidate");
            g_xinputSlotReprobeMask=14;
        }
        read(12002,scenario==8?1:15);
        need(!g_nativeDesktopMouseCandidate.load()&&!request->reconnect.load(),
            "early cold loss clears the candidate but is not yet a retry");
        if(scenario==2){read(12100,14,1,1);read(12101,14,1,0);}
        if(scenario==3)read(12100,13,2,0);
        if(scenario==4){g_xinputVirtualEndpointMask=2;read(12100,13);g_xinputVirtualEndpointMask=0;}
        if(scenario==5)request->visibilityStarted=true;
        if(scenario==6){
            auto replacement=std::make_shared<R>();
            replacement->power=2;replacement->started=1000;replacement->route=request->route;
            g_nativeDesktopMouseRequest=replacement;
        }
        const auto quiet=desktopProofWakes;
        for(unsigned i=0;i<128;++i)read(12200+i,0);
        need(desktopProofWakes==quiet&&!request->reconnect.load(),
            "unsampled slots neither prove the cold loss nor wake the worker");
        read(12999,15);
        need(!request->reconnect.load(),"even explicit absence before the deadline cannot admit a retry");
        read(13000,15,0,0,false);
        read(13001,scenario==1||scenario==10?7:15);
        const auto reconnects=scenario==0||scenario==7||scenario==9;
        need(request->reconnect.load()==(reconnects?R::kColdSourceDisconnected:0),
            "settled loss begun before timeout survives candidate withdrawal and needs a full post-timeout read");
        need(desktopProofWakes==quiet,"continued absence does not notify the worker");
        need(!testStartCandidate(request,2),"cold loss alone cannot replace the request");
        request->input=-1;
        if(scenario!=7)request->reconnect.fetch_or(R::kColdTimeout);
        if(scenario>=9){
            g_xinputSlotReprobeMask=15;
            read(13080,14,1,1);
            need(!g_nativeDesktopMouseCandidate.load(),"an unresolved returning slot is still inadmissible");
            g_xinputSlotReprobeMask=14;
        }
        read(13100,14,1,1);
        need(!testStartCandidate(request,2),"a returning slot still requires lease return");
        request->reconnect.fetch_or(R::kLeaseReturned);
        need(bool(testStartCandidate(request,2))==(scenario==0||scenario==9)&&!nativeDesktopMouseClaimOutput(),
            "only confirmed loss with actual timeout, lease return and exact route admits a new request");
        if(scenario==6)need(!g_nativeDesktopMouseRequest.load()->reconnect.load(),"a replacement cannot inherit loss proof");
    }
    g_desktopMouseBackendSelected=false;g_mousePolicyMode=0;ownerCurrent=true;
    g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};g_nativeDesktopMouseCandidate={};
}
static void testColdDropAfterIdentityReprobe(){
    using R=NativeDesktopMouseRequest;
    for(unsigned scenario=0;scenario<10;++scenario){
        auto request=std::make_shared<R>();
        request->power=2;request->started=1000;request->route=L"selected";
        ownerCurrent=false;g_mousePolicyMode=1;g_desktopMouseBackendSelected=true;
        g_nativeDesktopMouseRequest=request;g_nativeDesktopMouseRefreshed={};g_nativeDesktopMouseCandidate={};
        g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;
        g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;
        testBoundMask=3;
        const auto read=[](uint64_t at,DWORD disconnected,DWORD physical=0,DWORD admitted=0,bool stable=true){
            testTick=at+1;
            nativeDesktopMouseObserveXinput({{at,at,at,2,3,stable},physical,g_xinputSlotIdentityEpoch.load(),disconnected},admitted);
        };
        read(12000,14,1,1);
        need(bool(g_nativeDesktopMouseCandidate.load()),"cold request has a bound same-route single pad before reprobe");
        if(scenario!=2)++g_xinputSlotIdentityEpoch;
        g_xinputSlotReprobeMask=1;
        if(scenario==1)g_xinputSlotUnknownMask=1;
        if(scenario==3)g_xinputSlotUnknownMask=2;
        if(scenario==4)g_xinputVirtualEndpointMask=2;
        read(12001,14,scenario==1?0:1,1);
        need(!g_nativeDesktopMouseCandidate.load()&&!request->reconnect.load(),
             "identity uncertainty removes the candidate without proving disconnect");
        const auto quiet=desktopProofWakes;
        if(scenario==5)read(12100,13,2,0);
        if(scenario==6)request->visibilityStarted=true;
        if(scenario==7){
            auto other=std::make_shared<R>();
            other->power=2;other->started=1000;other->route=request->route;
            g_nativeDesktopMouseRequest=other;
        }
        g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;
        read(12200,14,1,1); // An additional uncertain read is not a new event or a drop.
        for(unsigned i=0;i<128;++i)read(12300+i,0);
        if(scenario==0)read(12999,15); // Positive arm with a complete read on both sides of timeout.
        need(!request->reconnect.load()&&desktopProofWakes==quiet,"no retry from uncertainty, cache or even full early absence");
        read(13000,15,0,0,false);
        read(13001,scenario==8?7:15);
        const bool witnessed=scenario==0||scenario==1||scenario==9;
        need(request->reconnect.load()==(witnessed?R::kColdSourceDisconnected:0)&&desktopProofWakes==quiet,
             "only a complete late read retains loss from the exact withdrawn cold candidate");
        request->input=-1;request->reconnect.fetch_or(R::kColdTimeout);
        g_xinputSlotReprobeMask=0;
        read(13100,14,1,1);
        need(!testStartCandidate(request,2)&&!nativeDesktopMouseClaimOutput(),"returning pad cannot reclaim the old lease");
        request->reconnect.fetch_or(R::kLeaseReturned);
        need(bool(testStartCandidate(request,2))==witnessed,"fresh exact route can reoffer only after terminal return and cold loss");
        if(scenario==7)need(!g_nativeDesktopMouseRequest.load()->reconnect.load(),"replacement receives no old cold-loss witness");
    }
    g_desktopMouseBackendSelected=false;g_mousePolicyMode=0;ownerCurrent=true;
    g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};g_nativeDesktopMouseCandidate={};
}
static void testMissingFirstExclusiveInput(){
    using R=NativeDesktopMouseRequest;
    const auto reset=[] {
        auto request=std::make_shared<R>();request->power=2;request->refreshedAt=800;
        g_nativeDesktopMouseRequest.store(request);g_nativeDesktopMouseRefreshed.store(request);
        ownerCurrent=true;g_mousePolicyMode=1;g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;
        g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;testBoundMask=1;
        return request;
    };
    const auto read=[](std::uint64_t start,DWORD physical=0,DWORD admitted=0,unsigned identity=4,unsigned topology=3,
                       std::uint64_t power=2,bool stable=true,std::uint64_t observed=0){
        testTick=observed?observed:start+1;
        nativeDesktopMouseObserveXinput({{start,start,start,power,topology,stable},physical,identity},admitted);
    };
    auto request=reset();
    read(800);read(900,0,0,4,3,2,false);
    need(request->input==0&&!request->missingSince,"pre-refresh or unstable reads do not begin the loss window");
    read(901);read(901,0,0,4,3,2,true,1150);read(1150);
    need(request->input==0,"one refreshed route can still settle during the existing loss grace");
    const auto wakes=desktopProofWakes;
    read(1151);
    need(request->input==ExclusiveInputStopping&&desktopProofWakes==wakes+1&&!nativeDesktopMouseClaimOutput(),
        "a settled missing first frame revokes the lease and wakes the original stop path");
    read(1160,1,1);
    need(request->input==ExclusiveInputStopping,"a late first frame cannot reclaim a revoked request");

    need(!request->externalStartupGap,"ordinary startup loss cannot borrow external retry");
    for(bool returns:{false,true}){
        request=reset();request->mode=1;
        request->externalLoan=std::make_shared<const ymcc::externalpad::DesktopMouseLoan>(
            "ROOT","LOCATION",L"ROUTE",request->power,request->suspend);
        read(901);read(1168);read(1400);
        need(request->input==0&&!nativeDesktopMouseClaimOutput(),"Win5 Auto still waits after 267 ms without claiming input");
        if(returns){
            read(1450,1,1);
            need(request->input==R::kFresh,"late original loan supplies the first fresh input");
        }else{
            read(1651);
            need(request->input==ExclusiveInputStopping&&!nativeDesktopMouseClaimOutput(),"unproved external startup still expires");
        }
    }
    for(unsigned variant=0;variant<4;++variant){
        request=reset();
        request->mode=2;g_mousePolicyMode=2;
        request->externalLoan=std::make_shared<const ymcc::externalpad::DesktopMouseLoan>(
            "ROOT","LOCATION",L"ROUTE",request->power,request->suspend);
        request->refreshVetoRetrySpent=variant==1;
        read(901);read(1151);
        need(request->input==ExclusiveInputStopping && !nativeDesktopMouseClaimOutput(),
            "external startup loss still fences output");
        request->input=-1;
        MsiNativeForegroundLease lease{};
        lease.desktopMouse=request;
        lease.configurationReturned=lease.cycleForRestore=lease.cycleIssued=true;
        lease.cycleAccepted=false;
        need(nativeDesktopMouseCompletedReturnFlags(lease)==R::kLeaseReturned,"incomplete restore cannot retry");
        lease.cycleAccepted=true;
        if(variant==2)request->externalLoan->revoked=true;
        if(variant==3)lease.refreshSeriesActive=true;
        const auto flags=nativeDesktopMouseCompletedReturnFlags(lease);
        need(bool(flags&R::kExternalGapReturned)==(variant==0),"only terminal same-loan startup loss can retry once");
        need(nativeDesktopMouseStartupRetryCurrent(*request,flags)==(variant==0),"manual recovery needs returned proof");
    }

    request=reset();read(901);read(1151,0,0,4,3,2,true,2652);
    need(request->input==0,"an expired sample cannot close the startup loss window");
    read(2652,1,1);
    need(request->input==R::kFresh,"current input still proves the route following an expired sample");

    request=reset();read(901);read(1151,1,1);
    need(request->input==R::kFresh&&!request->missingSince&&nativeDesktopMouseClaimOutput(),
        "an exact returning route wins even at the end of the grace");
    const auto claimedWakes=desktopProofWakes;
    for(unsigned i=0;i<128;++i)read(1152+i,1,1);
    need(request->input==R::kOutputClaimed&&request->input.firstProofAttempts==1&&desktopProofWakes==claimedWakes,
        "a healthy claimed route does not repeat the first-proof atomic write");

    request=reset();read(901,1,1);read(902,1,1);
    need(request->input==R::kFresh&&request->input.firstProofAttempts==1,
        "a proved route awaiting consumer claim does not rewrite proof");
    request=reset();request->input.retireBeforeProof=true;
    const auto retiredWakes=desktopProofWakes;
    read(901,1,1);
    need(request->input==-1&&request->input.firstProofAttempts==1&&desktopProofWakes==retiredWakes,
        "retirement between the observed wait and the first proof wins without a provider wake");

    request=reset();read(901);++g_xinputTopologyEpoch;read(1151);
    need(request->input==0,"an old topology sample cannot end startup");
    read(1152,0,0,4,4);
    need(request->input==0,"a new topology cannot borrow earlier evidence of absence");
    g_xinputSlotReprobeMask=1;read(1402,1,1,4,4);
    need(request->input==0,"a pending slot rebind is not evidence of absence");
    g_xinputSlotReprobeMask=0;++g_xinputSlotIdentityEpoch;read(1403,0,0,5,4);
    need(request->input==0,"settling a new identity permits a fresh route check");
    noteTopology(*request);request->topologyChecked=request->topologyNotice.load();
    read(1660,0,0,5,4);
    need(request->input==0,"a newer device notice invalidates the earlier miss even if the filter is now settled");
    read(1661,1,1,5,4);
    need(request->input==R::kFresh,"a matching frame after re-enumeration proves the refreshed route");

    request=reset();read(901);g_xinputSlotUnknownMask=1;read(1151);
    need(request->input==0,"an unidentified slot is not confirmed startup source loss");
    g_xinputSlotUnknownMask=0;noteTopology(*request);read(1152);
    need(request->input==0,"an outstanding filter-topology check cannot close the startup loss window");
    request->topologyChecked=request->topologyNotice.load();read(1153);
    ownerCurrent=false;read(1403);read(1500,1,1);
    need(request->input==0,"a revoked owner cannot prove input or issue a competing stop");
    ownerCurrent=true;read(1500,1,1,4,3,1);
    need(request->input==0,"a stale power sample cannot claim the exclusive first frame");
    request->input=-1;read(1501,1,1);
    need(request->input==-1,"a retired request cannot be reopened by a subsequent sample");
    g_nativeDesktopMouseRequest.store({});g_nativeDesktopMouseRefreshed.store({});g_nativeDesktopMouseCandidate.store({});g_mousePolicyMode=0;
    testTick=900;
}
static void testExactXusbRoot(){
    const std::string root=R"(USB\VID_045E&PID_028E\7&2EA17D0F&0&1)";
    const std::string child=R"(USB\VID_045E&PID_028E&MI_00\8&0&0000)";
    need(nativeDesktopMouseExactXusbRoot(root,{root}),"exact Win5 XUSB root uses the physical port cycle");
    need(nativeDesktopMouseExactXusbRoot(root,{R"(usb\vid_045e&pid_028e\7&2ea17d0f&0&1)"}),"PNP instance case does not change identity");
    need(!nativeDesktopMouseExactXusbRoot(root,{child}),"a lone same-root XUSB child cannot acquire desktop mouse isolation");
    need(!nativeDesktopMouseExactXusbRoot(root,{root,child}),"ambiguous XUSB inventory cannot acquire desktop mouse isolation");
    need(!nativeDesktopMouseExactXusbRoot(root,{})&&!nativeDesktopMouseExactXusbRoot("",{""}),"missing XUSB or root is not an exact route");
    need(!nativeDesktopMouseExactXusbRoot(root,{root+"0"}),"a different instance of the same model is not the selected root");
}
static void testPostRefreshReconnect(){
    using R=NativeDesktopMouseRequest;
    for(unsigned scenario=0;scenario<20;++scenario){
        auto request=std::make_shared<R>();
        request->power=2;request->started=700;request->refreshedAt=800;
        request->visibilityStarted=true;request->route=L"selected";
        g_nativeDesktopMouseRequest.store(request);g_nativeDesktopMouseRefreshed.store(request);
        g_nativeDesktopMouseCandidate={};
        ownerCurrent=true;g_mousePolicyMode=1;g_desktopMouseBackendSelected=true;
        g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;
        g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;testBoundMask=3;
        const auto read=[](uint64_t at,DWORD disconnected,DWORD physical=0,DWORD admitted=0,bool discovery=false){
            testTick=at+1;
            nativeDesktopMouseObserveXinput({{at,at,at,2,g_xinputTopologyEpoch,true},
                physical,g_xinputSlotIdentityEpoch,disconnected,discovery},admitted);
        };
        if(scenario>=8){
            const auto wakes=desktopProofWakes;
            const bool startsPartial=scenario==9||scenario==10||scenario==17;
            read(901,startsPartial?1:15,0,0,!startsPartial);
            for(uint64_t at=911;at<1001;at+=10)read(at,0);
            if(scenario!=10&&scenario!=17)read(1001,15,0,0,true);
            for(uint64_t at=1011;at<1101;at+=10)read(at,0);
            if(scenario==12)read(1101,7,0,0,true);
            else if(scenario!=11)read(1101,15,0,0,true);
            if(scenario==17)read(1101,15,0,0,true);
            if(scenario==13)++g_xinputSlotIdentityEpoch;
            if(scenario==14)read(1111,13,2,2);
            if(scenario==15)read(1111,7);
            if(scenario==18){g_xinputVirtualEndpointMask=2;read(1111,0);g_xinputVirtualEndpointMask=0;}
            if(scenario==19){g_desktopMouseBackendSelected=false;read(1111,0);g_desktopMouseBackendSelected=true;}
            for(uint64_t at=1121;at<1151;at+=10)read(at,0);
            // A competitor still publishes and withdraws its ordinary candidate.
            need(request->input==0&&!request->reconnect&&desktopProofWakes==wakes+(scenario==14?2u:0u),
                "first-proof wait does not turn sparse absence into wakeups or an early stop");
            if(scenario==16)read(1150,14,1,1);
            read(1151,0);
            const bool reconnect=scenario==8||scenario==9;
            need(bool(request->reconnect.load()&R::kSourceDisconnected)==reconnect,
                "first-proof wait preserves only recent same-scope complete disconnect reads across unprobed frames");
            if(scenario==13||scenario==16){
                need(request->input==(scenario==13?0:R::kFresh),"scope change or a timely pad return cancels the old stop window");
                continue;
            }
            need(request->input==ExclusiveInputStopping&&!(request->reconnect.load()&R::kLeaseReturned)&&
                !nativeDesktopMouseClaimOutput(),"first-proof loss still stops on time without claiming stale output");
            if(reconnect){
                need(desktopProofWakes==wakes+1,"first-proof loss uses the original stop notification only");
                request->input=-1;
                read(1160,14,1,1);
                need(!testStartCandidate(request,2),"a returned pad cannot bypass the old first-proof lease");
                request->reconnect.fetch_or(R::kLeaseReturned);
                need(bool(testStartCandidate(request,2)),"the same pad can start once the first-proof lease returns");
            }
            continue;
        }
        read(901,scenario==1?1:15);
        if(scenario==2)read(1000,7);
        if(scenario==3)read(1000,13,2,2);
        if(scenario==4)g_xinputVirtualEndpointMask=2;
        if(scenario==5||scenario==7)g_xinputSlotReprobeMask=2;
        if(scenario==6)read(1150,14,1,1);
        need(!(request->reconnect.load()&R::kSourceDisconnected),"no first-input reconnect on one disconnect read or a timely return");
        read(1151,scenario==7?13:15);
        if(scenario==0||scenario==5){
            need(request->input==ExclusiveInputStopping&&(request->reconnect.load()&R::kSourceDisconnected)&&
                !(request->reconnect.load()&R::kLeaseReturned)&&!nativeDesktopMouseClaimOutput(),
                "confirmed disconnect before the first fresh frame preserves reconnect proof without claiming old output");
            read(1160,14,1,1);
            const auto candidate=g_nativeDesktopMouseCandidate.load();
            need(candidate&&candidate->route==L"selected"&&request->input==ExclusiveInputStopping&&
                !nativeDesktopMouseClaimOutput(),"returning same route waits for actual lease return, not the first-input failure flag");
        }else{
            need(!(request->reconnect.load()&R::kSourceDisconnected),
                "partial absence, another pad, virtual route or a valid first input cannot certify reconnect");
        }
    }
    g_nativeDesktopMouseRequest.store({});g_nativeDesktopMouseRefreshed.store({});g_nativeDesktopMouseCandidate.store({});
    g_desktopMouseBackendSelected=false;g_mousePolicyMode=0;testTick=900;
}
static void testFreshBeforeClaimReconnect(){
    using R=NativeDesktopMouseRequest;
    for(unsigned scenario=0;scenario<18;++scenario){
        auto request=std::make_shared<R>();
        request->power=2;request->started=700;request->refreshedAt=800;
        request->visibilityStarted=true;request->route=L"selected";
        g_nativeDesktopMouseRequest=request;g_nativeDesktopMouseRefreshed=request;g_nativeDesktopMouseCandidate={};
        ownerCurrent=true;g_mousePolicyMode=1;g_desktopMouseBackendSelected=true;
        g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;
        g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;testBoundMask=3;
        const auto read=[&](uint64_t tick,DWORD disconnected,DWORD physical=0,DWORD admitted=0,bool discovery=true){
            testTick=tick+1;
            nativeDesktopMouseObserveXinput({{tick,tick,tick,2,g_xinputTopologyEpoch,true},
                physical,g_xinputSlotIdentityEpoch,disconnected,discovery},admitted);
        };
        read(900,14,1,1);
        need(request->input==R::kFresh,"post-refresh proof reaches Fresh without a provider claim");
        const auto wakes=desktopProofWakes;
        read(901,scenario==1||scenario==15?1:15,0,0,scenario!=15);
        if(scenario==2)read(1000,7);
        if(scenario==3){++g_xinputTopologyEpoch;noteTopology(*request);request->topologyChecked=request->topologyNotice.load();}
        if(scenario==4)read(1000,13,2,2);
        if(scenario==5)noteTopology(*request);
        if(scenario==6)read(1150,14,1,1);
        if(scenario==9)ownerCurrent=false;
        if(scenario==10)g_xinputSlotReprobeMask=2;
        if(scenario>=11){
            // Discovery runs at a shared 100ms threshold. Once the known slot
            // is cleared, intervening ordinary reads did not ask XInput at all.
            for(uint64_t t=911;t<1001;t+=10)read(t,0,0,0,false);
            read(1001,scenario==13?0:15,0,0,scenario!=13);
            for(uint64_t t=1011;t<1101;t+=10)read(t,0,0,0,false);
            if(scenario==12)read(1101,7);
            else if(scenario!=13 && scenario!=14)read(1101,15);
            if(scenario==16)read(1111,0,2,0,false); // a possible competing pad is not an empty frame
            if(scenario==17){++g_xinputSlotIdentityEpoch;}
            for(uint64_t t=1111;t<1151;t+=10)read(t,0,0,0,false);
        }
        need(request->input==R::kFresh&&!request->reconnect,"one absence or a short gap cannot arm a Fresh reconnect");
        read(1151,scenario>=11?0:scenario==8?7:15,0,0,scenario<11);
        const bool disconnected=scenario==0||scenario==7||scenario==10||scenario==11||scenario==15;
        need(bool(request->reconnect.load()&R::kSourceDisconnected)==disconnected,
            "Fresh records only a continuous same-epoch four-slot disconnect");
        if(scenario==6||scenario==9){
            need(request->input==R::kFresh,"a timely return or obsolete owner cannot be stopped by the miss window");
            continue;
        }
        need(request->input==ExclusiveInputStopping&&!(request->reconnect.load()&R::kLeaseReturned)&&
            !nativeDesktopMouseClaimOutput(),"Fresh still stops at the original deadline and never claims stale output");
        if(scenario==0||scenario==11||scenario==15)
            need(desktopProofWakes==wakes+2,"disconnect uses only the existing candidate and stop notifications");
        request->input=-1; // provider stopped, but physical lease still owed
        g_xinputSlotReprobeMask=0;
        if(scenario==7)read(1160,13,2,2);else read(1160,14,1,1);
        need(!testStartCandidate(request,2),"no successor until the lease owner confirms return");
        request->reconnect.fetch_or(R::kLeaseReturned);
        need(bool(testStartCandidate(request,2))==(disconnected&&scenario!=7),
            "after return only the same proven single-pad route can begin a new isolation request");
    }
    g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};g_nativeDesktopMouseCandidate={};
    g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;
    g_desktopMouseBackendSelected=false;g_mousePolicyMode=0;testTick=900;ownerCurrent=true;
}
static void testNonSteamFsePresentation(){
    auto observation=std::make_shared<NativeGameValveSnapshot>();
    observation->qualificationPower=static_cast<unsigned>(currentPowerGeneration());
    g_gameValveObservation.store(observation);
    fixturePersona="disabled";
    g_focusIsolationPrepared=true;
    need(actualFocusLightNoGameQualified(testTick),"a normal no-game presentation qualifies for Steam light isolation");
    auto savedFocus=liveColdFocus;
    const auto savedPid=liveColdFocusPid;
    const auto savedReads=coldForegroundReads;
    const auto savedPidReads=coldWindowPidReads;
    auto target=FocusTargetSnapshot{true,&fixtureForegroundBirth,123,456,L"C:\\XboxPcApp.exe"};
    liveColdFocus=target.hwnd;
    liveColdFocusPid=target.pid;
    fixtureForegroundBirth=target.processCreated;
    need(!focusSummonExcludesSteamLight(target,false),"unconfirmed FSE or non-ROG cannot exclude light");
    for(const auto* name:{L"C:\\Steam.EXE",L"C:\\steamwebhelper.exe",L""}){
        auto other=target;other.path=name;
        need(!focusSummonExcludesSteamLight(other,true),"Steam or unknown target must not exclude light");
    }
    auto stale=target;stale.pid++;
    need(!focusSummonExcludesSteamLight(stale,true),"foreground window PID changed");
    stale=target;stale.processCreated++;
    need(!focusSummonExcludesSteamLight(stale,true),"reused PID cannot exclude light");
    stale=target;stale.processCreated=0;
    need(!focusSummonExcludesSteamLight(stale,true),"unknown captured process birth cannot exclude light");
    stale=target;stale.hwnd=g_hwnd;
    need(!focusSummonExcludesSteamLight(stale,true),"stale foreground HWND cannot exclude light");
    fixtureProcessReadable=false;
    need(!focusSummonExcludesSteamLight(target,true),"unreadable current process birth cannot exclude light");
    fixtureProcessReadable=true;
    fixtureFocusChangesDuringQuery=true;
    need(!focusSummonExcludesSteamLight(target,true),"foreground changes during identity read cannot exclude light");
    fixtureFocusChangesDuringQuery=false;
    liveColdFocus=target.hwnd;
    g_focusIsolationNonSteamFse=focusSummonExcludesSteamLight(target,true);
    need(g_focusIsolationNonSteamFse,"same captured Xbox foreground excludes Steam light");
    liveColdFocus=savedFocus;liveColdFocusPid=savedPid;
    coldForegroundReads=savedReads;coldWindowPidReads=savedPidReads;
    need(!actualFocusLightNoGameQualified(testTick),"non-Steam FSE must not consume a Steam-only exemption");
    auto nextObservation=std::make_shared<NativeGameValveSnapshot>(*observation);
    ++nextObservation->qualificationObservedAt;
    g_gameValveObservation.store(nextObservation);
    need(!actualFocusLightNoGameQualified(testTick)&&!g_focusIsolationGameOpen,
        "a new no-game observation cannot rearm light and Xbox does not count as a game");
    focusEndIsolationOnUi();
    need(!g_focusIsolationNonSteamFse && !g_focusIsolationPrepared && actualFocusLightNoGameQualified(testTick),
        "dismissal clears the presentation restriction and the next summon may use light isolation");
    fixturePersona="xbox";
    need(!actualFocusLightNoGameQualified(testTick),"virtual output retains its original priority");
    g_gameValveObservation.store({});
}
static void testRogLightCannotDisplaceOrdinary(){
    using ymcc::nativeForeground::Profile;
    auto& lease=g_msiNativeForegroundLease;
    const auto savedLease=lease;
    const auto savedQualified=qualified;
    fixtureForegroundProfile=Profile::Rog;
    fixturePersona="disabled";
    qualified=true;
    lease={};
    lease.profile=Profile::Rog;
    lease.power=currentPowerGeneration();
    lease.edge=g_msiNativeForegroundEdge.load();
    lease.suspendSerial=g_sharedPowerSuspendSerial.load();
    lease.active=true;
    need(!focusLightIsolationBegin() && !g_focusLightIsolationTicket.load(),
        "ROG cannot replace the current ordinary isolate owner with a late light ticket");
    lease.active=false;
    need(focusLightIsolationBegin()!=0 && g_focusLightIsolationTicket.load(),
        "ROG still chooses light when there is no ordinary owner");
    lease.active=true;
    lease.configurationReturned=true;
    need(focusLightIsolationBegin()!=0,"a returned ordinary lease cannot block the next light choice");
    lease.configurationReturned=false;
    lease.restorePending=true;
    need(focusLightIsolationBegin()!=0,"ordinary return in progress cannot block the next light choice");
    lease.restorePending=false;
    --lease.edge;
    need(focusLightIsolationBegin()!=0,"the old ordinary edge cannot block a new one");
    ++lease.edge;
    --lease.power;
    need(focusLightIsolationBegin()!=0,"retired ordinary power cannot block a new light choice");
    ++lease.power;
    ++lease.suspendSerial;
    need(focusLightIsolationBegin()!=0,"an obsolete suspend generation cannot block a new light choice");
    --lease.suspendSerial;
    g_controllerFrontendIsolationEnabled=false;
    need(focusLightIsolationBegin()!=0,"switching off isolation does not block light focus preparation");
    g_controllerFrontendIsolationEnabled=true;
    fixtureForegroundProfile=Profile::Gpd;
    need(focusLightIsolationBegin()!=0,"another family keeps its prior light ticket rule");
    fixtureForegroundProfile=Profile::Rog;
    lease.active=false;
    unsigned long long contendingResult=1;
    {
        const std::lock_guard hold(g_msiNativeForegroundMx);
        std::thread publisher([&]{contendingResult=focusLightIsolationBegin();});
        publisher.join();
    }
    need(!contendingResult && !g_focusLightIsolationTicket.load(),"ROG light publication defers without waiting for native work");
    need(focusLightIsolationBegin()!=0,"ROG can retry light after native work releases the lock");
    qualified=false;
    need(!focusLightIsolationBegin(),"an open game or uncertain inventory still prevents light");
    g_focusLightIsolationTicket.store({});
    fixtureForegroundProfile=Profile::Gpd;
    fixturePersona="xbox";
    qualified=savedQualified;
    lease=savedLease;
}
static void testLightIntentAcrossFocus(){
    const auto startTick=testTick;
    const auto oldPosts=lightRecheckPosts;
    fixturePersona="disabled";
    g_focusIsolationPrepared=true;
    lightUiDemand=true;
    const auto first=std::make_shared<const FocusLightIsolationTicket>(FocusLightIsolationTicket{currentPowerGeneration()});
    g_focusLightIsolationTicket.store(first);
    steamLightGamepadUiChanged();
    const auto acquired=g_steamLightGamepadIntent.load();
    need(acquired && acquired->enabled && acquired->proof==first && lightSteamWork==1,
        "the first native-only summon requests a light lease");
    testTick=startTick+1000;
    lightUiDemand=false;
    g_focusLightIsolationTicket.store({});
    ++g_focusSessionSequence;
    steamLightGamepadUiChanged();
    const auto earlyRelease=g_steamLightGamepadIntent.load();
    need(earlyRelease && !earlyRelease->enabled && !earlyRelease->proof && earlyRelease->serial>acquired->serial && lightSteamWork==2,
        "focus loss releases Steam navigation before the native-only attempt expires");
    g_steamLightGamepadSettledSerial.store(earlyRelease->serial);
    const auto parked=g_steamLightGamepadLeaseState.load();
    need(parked && parked!=acquired->lease && parked->initialDeadline==startTick+kSteamLightGamepadLeaseMs,
        "focus loss preserves the original unconfirmed deadline without keeping the old lease");
    acquired->lease->acknowledgedDeadline=startTick+5000;
    ++testTick;
    steamLightGamepadUiChanged();
    need(g_steamLightGamepadLeaseState.load()==parked && g_steamLightGamepadIntent.load()==earlyRelease && lightSteamWork==2,
        "continued focus loss neither renews light nor replaces the parked deadline");
    testTick=startTick+kSteamLightGamepadLeaseMs-1;
    lightUiDemand=true;
    const auto requalified=std::make_shared<const FocusLightIsolationTicket>(*first);
    g_focusLightIsolationTicket.store(requalified);
    steamLightGamepadUiChanged();
    const auto retried=g_steamLightGamepadIntent.load();
    need(retried && retried->enabled && retried->proof==requalified && lightSteamWork==3 && !steamLightGamepadFallbackRequired(),
        "native-only refocus may still try light until the original deadline");
    need(retried->lease->initialDeadline==startTick+kSteamLightGamepadLeaseMs && !retried->lease->acknowledgedDeadline.load(),
        "a late acknowledgement on the released lease cannot extend the same summon");
    testTick=startTick+kSteamLightGamepadLeaseMs;
    need(steamLightGamepadFallbackRequired(),"unconfirmed light requests ordinary at the deadline");
    const auto failed=g_steamLightGamepadLeaseState.load();
    ++testTick;
    lightUiDemand=false;
    g_focusLightIsolationTicket.store({});
    steamLightGamepadUiChanged();
    const auto release=g_steamLightGamepadIntent.load();
    need(release && !release->enabled && !release->proof && release->serial>retried->serial && lightSteamWork==4,
        "focus loss publishes the Steam release immediately even after fallback");
    g_steamLightGamepadSettledSerial.store(release->serial);
    ++testTick;
    lightUiDemand=true;
    const auto refreshed=std::make_shared<const FocusLightIsolationTicket>(*first);
    g_focusLightIsolationTicket.store(refreshed);
    steamLightGamepadUiChanged();
    const auto refocused=g_steamLightGamepadIntent.load();
    need(refocused && !refocused->enabled && g_steamLightGamepadLeaseState.load()==failed && steamLightGamepadFallbackRequired(),
        "a new proof after refocus cannot reacquire light for the same summon");
    lightUiDemand=false;
    g_focusLightIsolationTicket.store({});
    g_focusIsolationPrepared=false;
    steamLightGamepadEndIsolation();
    steamLightGamepadUiChanged();
    const auto dismissed=g_steamLightGamepadIntent.load();
    need(dismissed && !dismissed->enabled && !g_steamLightGamepadLeaseState.load(),
        "explicit dismissal retires the fallback without keeping Steam suppression");
    ++testTick;
    g_focusIsolationPrepared=true;
    ++g_focusSessionSequence;
    lightUiDemand=true;
    g_focusLightIsolationTicket.store(first);
    steamLightGamepadUiChanged();
    const auto next=g_steamLightGamepadIntent.load();
    need(next && next->enabled && next->lease!=failed && next->lease->initialDeadline==testTick+kSteamLightGamepadLeaseMs,
        "the next summon gets a fresh light attempt and deadline");
    lightUiDemand=false;
    g_focusIsolationPrepared=false;
    g_focusLightIsolationTicket.store({});
    steamLightGamepadEndIsolation();
    g_steamLightGamepadIntent.store({});
    g_steamLightGamepadReleaseUntil.store(0);
    fixturePersona="xbox";
    testTick=startTick;
    lightRecheckPosts=oldPosts;
}
static void testLightChoice(){
    g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";
    const auto proof=std::make_shared<const NativeGameValveSnapshot>();
    g_gameValveObservation.store(proof);g_focusIsolationPrepared=true;qualified=true;
    need(!msiNativeForegroundWaitForLightDecision(),"mouse off retains prior admission");
    g_mousePolicyMode=1;
    need(msiNativeForegroundWaitForLightDecision(),"qualified Win5 summon parks ordinary acquisition");
    g_msiNativeForegroundDesiredUi=true;
    msiNativeForegroundResumeAfterLightDecision();
    need(queued==0&&g_msiNativeForegroundWaitingForLight,"unsettled choice does not wake the owner");
    g_msiNativeForegroundDesiredUi=false;
    msiNativeForegroundResumeAfterLightDecision();
    need(queued==0&&!g_msiNativeForegroundWaitingForLight,"light chosen retires wait without native refresh");
    g_mousePolicyMode=2;
    need(msiNativeForegroundWaitForLightDecision(),"manual mouse gets the same summon ordering");
    g_msiNativeForegroundDesiredUi=true;g_focusLightFallbackObservation.store(proof);
    msiNativeForegroundResumeAfterLightDecision();msiNativeForegroundResumeAfterLightDecision();
    need(queued==1&&!g_msiNativeForegroundWaitingForLight,"matching fallback reoffers exactly once");
    need(!msiNativeForegroundWaitForLightDecision(),"matching fallback lets ordinary acquire");
    auto next=std::make_shared<NativeGameValveSnapshot>(*proof);++next->qualificationInventory;
    g_gameValveObservation.store(next);
    need(msiNativeForegroundLightOwnsFirstChoice(),"old fallback cannot overrule a new proof");
    const auto startTick=testTick;
    const auto initialQueues=queued;
    const auto ticket=std::make_shared<const FocusLightIsolationTicket>(FocusLightIsolationTicket{currentPowerGeneration()});
    auto lease=std::make_shared<SteamLightGamepadLeaseState>();
    lease->proof=ticket;lease->nativeOnly=true;lease->initialDeadline=startTick+kSteamLightGamepadLeaseMs;
    g_steamLightGamepadLeaseState.store(lease);
    fixturePersona="disabled";
    need(msiNativeForegroundWaitForLightDecision(),"native-only Steam lease parks ordinary acquisition");
    testTick=startTick+2999;
    steamLightGamepadRequireFallback(lease,"fixture-early-failure");
    msiNativeForegroundResumeAfterLightDecision();
    need(!lease->fallback && lightRecheckPosts==0 && queued==initialQueues && g_msiNativeForegroundWaitingForLight,
        "native-only failure at 2999 ms cannot issue ordinary isolation");
    testTick=startTick+3000;
    msiNativeForegroundResumeAfterLightDecision();
    msiNativeForegroundResumeAfterLightDecision();
    need(lease->fallback && lightRecheckPosts==1 && queued==initialQueues+1 && !g_msiNativeForegroundWaitingForLight,
        "native-only light expiry at 3000 ms reoffers ordinary isolation exactly once");
    steamLightGamepadUiChanged();
    need(g_steamLightGamepadLeaseState.load()==lease && !msiNativeForegroundLightOwnsFirstChoice(),
        "temporary loss of UI demand cannot reopen light after the same summon fell back");
    steamLightGamepadEndIsolation();
    need(!g_steamLightGamepadLeaseState.load() && msiNativeForegroundLightOwnsFirstChoice(),
        "real presentation end clears fallback and permits the next light summon");
    for(const bool hadFallback:{false,true}){
        for(unsigned boundary=0;boundary<8;++boundary){
            if(hadFallback && (boundary==1 || boundary==7))continue;
            lease->nativeOnly=boundary!=0;
            lease->fallback=hadFallback;
            lease->acknowledgedDeadline=boundary==1?startTick+4200:0;
            g_focusIsolationPrepared=boundary!=2;
            g_controllerFrontendIsolationEnabled=boundary!=3;
            fixturePersona=boundary==4?"xbox":"disabled";
            InputHostVirtualIntentMutation::lightRevision=boundary==5?ticket->intent+1:ticket->intent;
            g_powerLifecycle=boundary==6?PowerLifecycle::Suspending:PowerLifecycle::Ready;
            g_focusIsolationGameOpen=boundary==7;
            g_steamLightGamepadLeaseState.store(lease);
            steamLightGamepadUiChanged();
            need(!g_steamLightGamepadLeaseState.load(),"a confirmed, virtual or retired lease is not retained out of focus");
        }
    }
    lease->fallback=true;
    g_powerLifecycle=PowerLifecycle::Ready;
    g_focusIsolationGameOpen=false;
    auto renewed=std::make_shared<SteamLightGamepadLeaseState>();
    renewed->proof=ticket;renewed->nativeOnly=true;renewed->initialDeadline=lease->initialDeadline;
    renewed->acknowledgedDeadline=startTick+4200;
    g_steamLightGamepadLeaseState.store(renewed);
    steamLightGamepadRequireFallback(lease,"fixture-retired-lease");
    need(msiNativeForegroundLightOwnsFirstChoice() && lightRecheckPosts==1,
        "a retired lease cannot preempt the renewed light owner");
    testTick=startTick+4199;
    need(msiNativeForegroundLightOwnsFirstChoice() && lightRecheckPosts==1,
        "a confirmed renewal keeps the active light owner until its own deadline");
    testTick=startTick+4200;
    need(!msiNativeForegroundLightOwnsFirstChoice() && lightRecheckPosts==2,
        "a confirmed renewal that expires yields to ordinary isolation");
    g_steamLightGamepadLeaseState.store({});
    fixturePersona="xbox";testTick=startTick;queued=initialQueues;
    for(auto* owner:{&radialOwns,&libraryOwns,&overlayOwns}){
        *owner=true;need(!msiNativeForegroundLightOwnsFirstChoice(),"independent UI consumers keep their route");*owner=false;
    }
    qualified=false;
    need(!msiNativeForegroundLightOwnsFirstChoice(),"unknown or game scene keeps ordinary isolation");
    qualified=true;g_machineIdentity.deviceClass="other";
    need(!msiNativeForegroundLightOwnsFirstChoice(),"other models keep prior admission");
}
static bool until(auto test){
    const auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(4);
    while(std::chrono::steady_clock::now()<deadline){if(test())return true;std::this_thread::sleep_for(std::chrono::milliseconds(2));}
    return false;
}
static void testInitialOfferReachesPolicyWorker(Mode mode,bool expiresDuringApply=false){
    using R=NativeDesktopMouseRequest;
    const auto oldWakes=desktopProofWakes,oldQueues=queued;
    const auto oldTick=testTick;
    g_mousePolicyMode=mode==Mode::Auto?1:2;g_desktopMouseBackendSelected=true;
    g_nativeDesktopMouseCandidate={};g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};
    g_xinputSlotIdentityEpoch=4;g_xinputTopologyEpoch=3;
    g_xinputSlotUnknownMask=g_xinputVirtualEndpointMask=0;g_xinputSlotReprobeMask=0;testBoundMask=1;
    testTick=1000;
    std::mutex clock;
    const auto read=[&](bool discovery){
        std::lock_guard lock(clock);
        const auto at=++testTick;
        nativeDesktopMouseObserveXinput({{at,at,at,2,3,true},1,4,0,discovery},1);
    };
    read(false);
    if(!expiresDuringApply)testTick+=ymcc::kVirtualOutputSourceWindowMaxAgeMs+1;
    bool expiredDuringApply=false;
    std::atomic<unsigned> submissions{0};
    Runtime worker;
    visibilityWakeWorker=&worker;
    Deps deps;
    deps.observe=[&]{
        std::lock_guard lock(clock);
        Context c;c.desktop=true;c.explorer=true;c.identityKnown=true;c.classificationKnown=true;
        c.desktopOnly=true;c.exclusiveDesktop=true;c.exclusiveInput=1;c.window=10;c.pid=c.created=1;
        c.desktopFocusEpoch=c.desktopBoundary=c.desktopSafety=c.desktopDeckToken=1;
        if(!g_nativeDesktopMouseRequest.load())if(const auto offer=testStartCandidate({},2))c.exclusiveSource=offer->ticket;
        return c;
    };
    deps.apply=[&](bool on,const auto& valid){
        const bool admitted=on&&valid(); // valid may re-enter observe, which reads the fixture clock
        std::lock_guard lock(clock);
        if(admitted&&expiresDuringApply&&!expiredDuringApply){
            testTick+=ymcc::kVirtualOutputSourceWindowMaxAgeMs+1;
            expiredDuringApply=true;
        }
        if(admitted&&!g_nativeDesktopMouseRequest.load())if(const auto offer=testStartCandidate({},2)){
            auto request=std::make_shared<R>();
            request->mode=mode==Mode::Auto?1:2;request->route=offer->route;request->power=2;request->started=testTick;
            nativeDesktopMouseSetRequest(std::move(request));++submissions;
        }
        if(expiresDuringApply&&expiredDuringApply&&!submissions.load()&&
           desktopProofWakes==oldWakes+1){
            // Renew after apply rejects the expired proof, before its final
            // foreground read can observe that the ticket ever disappeared.
            const auto at=++testTick;
            nativeDesktopMouseObserveXinput({{at,at,at,2,3,true},1,4,0,true},1);
        }
        // The fixture stops at request submission; no visibility or output port is faked as successful.
        return Json{{"ok",true},{"on",false},{"stateKnown",false},{"controlAllowed",true},
                    {"desktopInputPending",on},{"backend","ymcc"},{"provider","ymcc"}};
    };
    deps.desktopDeadline=[]{return std::chrono::steady_clock::time_point::max();};
    worker.start(std::move(deps),mode);
    const bool waiting=until([&]{return worker.state().value("desktopInputPending",false);});
    if(!expiresDuringApply)for(int i=0;i<64;++i)read(false);
    // Renew on the sampler discovery edge before the worker can observe an
    // expired context and change its cached candidate ticket to zero.
    const bool quiet=expiresDuringApply|| (desktopProofWakes==oldWakes+1 && submissions==0);
    if(!expiresDuringApply)read(true);
    const bool submitted=until([&]{return submissions.load()==1;});
    for(int i=0;i<8;++i)read(true);
    worker.stop();visibilityWakeWorker=nullptr;
    const auto request=g_nativeDesktopMouseRequest.load();
    need(waiting&&quiet&&submitted&&submissions==1&&desktopProofWakes==oldWakes+2&&queued==oldQueues+1,
        expiresDuringApply?"a discovery renewal retries the expired apply with the same candidate ticket":
            "shared discovery delivers the parked start to the existing policy worker once without a second focus event");
    need(request&&request->route==L"selected"&&request->input==0&&!request->visibilityStarted&&
        !nativeDesktopMouseClaimOutput(),"policy turn only submits isolation; it still cannot output a pointer");
    g_nativeDesktopMouseCandidate={};g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};
    g_desktopMouseBackendSelected=false;g_mousePolicyMode=0;desktopProofWakes=oldWakes;queued=oldQueues;testTick=oldTick;
}
static void testJoyLaunchVisibilityReturn(bool finishDuringApply){
    using R=NativeDesktopMouseRequest;
    const auto initialQueued=queued,initialReads=configReads,initialWakes=desktopProofWakes;
    const auto initialEdge=g_msiNativeForegroundEdge.load();
    const auto epoch=g_nativeDesktopMouseVisibilityEpoch.load();
    auto request=std::make_shared<R>();request->mode=2;
    nativeDesktopMouseSetRequest(request);
    need(nativeDesktopMouseBeginVisibilityLocked(*request)&&request->visibilityStarted&&
        g_nativeDesktopMouseVisibilityEpoch==epoch+1,"built-in visibility is announced before hide dispatch");
    auto& lease=g_msiNativeForegroundLease;lease={};lease.active=true;lease.desktopMouse=request;
    lease.owned={L"HID",L"XUSB"};observedConfig.hidden={L"HID",L"XUSB",L"FOREIGN"};
    g_msiNativeForegroundCyclePending=true;
    queuePhysicalReturn();
    need(!g_nativeDesktopMouseRequest.load()&&!desktopMouseJoyLaunchAllowed(),
        "queued request withdrawal does not grant launch admission");
    snapshotOk=false;
    need(!applyPhysicalReturn("configuration readback failure")&&!lease.configurationReturned&&!desktopMouseJoyLaunchAllowed(),
        "failed visibility readback does not admit a new JoyXoff process");
    snapshotOk=true;
    const auto complete=[&]{return !applyPhysicalReturn("configuration returned")&&lease.active&&lease.configurationReturned&&
        g_nativeDesktopMouseVisibilityEpoch==epoch+2&&observedConfig.hidden==std::vector<std::wstring>{L"FOREIGN"};};
    std::atomic<unsigned> starts{0},withdrawals{0};
    std::atomic<bool> completedInsideApply{false};
    Runtime worker;
    visibilityWakeWorker=&worker;
    Deps deps;
    deps.observe=[] {
        Context c;c.window=1;c.pid=2;c.desktop=c.identityKnown=true;
        c.joyVisibilityEpoch=g_nativeDesktopMouseVisibilityEpoch.load(std::memory_order_seq_cst);return c;
    };
    deps.apply=[&](bool on,const auto& valid){
        if(!on||!valid())return Json{{"ok",false}};
        if(finishDuringApply&&!starts)completedInsideApply=complete();
        if(!desktopMouseJoyLaunchAllowed())return desktopMouseJoyStartPending();
        if(!starts)++starts;
        return Json{{"ok",true},{"on",true},{"stateKnown",true},{"controlAllowed",true},
            {"backend","joyxoff"},{"provider","ymcc"}};
    };
    deps.retainConfirmedState=[](const Json&){return true;};
    deps.release=[&]{++withdrawals;return Json{{"ok",true},{"on",false}};};
    worker.start(std::move(deps),Mode::Auto);
    if(!finishDuringApply){
        need(until([&]{return worker.state().value("desktopInputPending",false);})&&!starts&&!withdrawals,
            "settled Explorer does not bypass the old visibility return");
        need(complete(),"existing lifecycle returns configuration and wakes JoyXoff before the inverse refresh is finished");
    }
    const bool started=until([&]{return worker.state().value("on",false);});
    worker.stop();visibilityWakeWorker=nullptr;
    need(started&&starts==1&&!withdrawals&&(!finishDuringApply||completedInsideApply),
        "visibility completion admits JoyXoff on the same HWND without undoing a newly started process");
    const auto wakes=desktopProofWakes;
    need(!applyPhysicalReturn("duplicate return")&&desktopProofWakes==wakes,"duplicate return is quiet");
    // The lifecycle can hold an obsolete pointer while the request slot was withdrawn.
    request->visibilityStarted=false;
    need(!nativeDesktopMouseBeginVisibilityLocked(*request)&&!request->visibilityStarted&&desktopMouseJoyLaunchAllowed(),
        "withdrawal before visibility admission prevents a late hide");
    g_msiNativeForegroundLease={};g_msiNativeForegroundCyclePending=false;
    queued=initialQueued;configReads=initialReads;desktopProofWakes=initialWakes;g_msiNativeForegroundEdge=initialEdge;
    observedConfig={};lateActions.clear();
}
static void testUnselectedLeaseReturn(){
    using R=NativeDesktopMouseRequest;
    const auto initialQueued=queued,initialReads=configReads,initialWakes=desktopProofWakes;
    const auto initialEdge=g_msiNativeForegroundEdge.load();
    afterNativeReturn=queuePhysicalReturn;
    for(const bool claimed:{true,false}){
        auto request=std::make_shared<R>();request->input=claimed?R::kOutputClaimed:0;
        request->visibilityStarted=claimed;
        g_nativeDesktopMouseRequest=request;g_nativeDesktopMouseRefreshed=claimed?request:nullptr;
        auto& lease=g_msiNativeForegroundLease;lease={};lease.active=claimed;lease.desktopMouse=claimed?request:nullptr;
        lease.owned={L"HID",L"XUSB"};observedConfig.hidden=claimed?
            std::vector<std::wstring>{L"HID",L"XUSB",L"FOREIGN"}:std::vector<std::wstring>{L"FOREIGN"};
        g_msiNativeForegroundCyclePending=claimed;lateActions.clear();refreshedTargets.clear();
        failUp=ymccEmitting=ymccHeld=claimed;
        g_desktopMouseBackendSelected=true;
        const auto before=observedReturns.load(),beforeQueue=queued;
        std::atomic<bool> observed{false},switchedRead{false},returnedBeforeRead{false};
        Runtime worker;
        Deps deps;
        deps.desktopSample=[] {desktopMouseRetireUnselectedLease();};
        deps.observe=[&]{
            Context c;c.window=1;c.pid=2;c.foregroundPending=c.powerReady=true;
            if(!g_desktopMouseBackendSelected.load()){
                returnedBeforeRead=!g_nativeDesktopMouseRequest.load()&&!ymccEmitting;
                switchedRead=true;
            }
            observed=true;
            return c;
        };
        worker.start(std::move(deps),Mode::Auto);
        const bool sawInitial=until([&]{return observed.load();});
        need(sawInitial&&g_nativeDesktopMouseRequest.load()==request,"selected YMCC keeps its request");
        {
            // A sample can wake before the settings operation has released the provider lock.
            std::lock_guard lock(g_mouseModeMx);
            g_desktopMouseBackendSelected=false;
            worker.desktopSampleReady();
        }
        // The same post-selection policy wake used by the real backend switch.
        worker.wake();
        const bool sawSwitch=until([&]{return switchedRead.load();});
        worker.stop();
        need(sawSwitch&&returnedBeforeRead,"pending JoyXoff foreground does not hold the previous YMCC isolation request");
        need(queued==beforeQueue+1&&observedReturns==before+1&&!returnedWhileEmitting&&request->input==-1,
            "switch queues the exact old request once and only after closing emulation");
        need(ymccHeld==claimed,"switch does not report that the pending synthetic Up succeeded");
        need(!desktopMouseRetireUnselectedLease()&&queued==beforeQueue+1,"another policy wake does not duplicate the return");
        if(claimed){
            need(!applyPhysicalReturn("provider switch")&&lease.configurationReturned&&
                observedConfig.hidden==std::vector<std::wstring>{L"FOREIGN"}&&
                lateActions==std::vector<std::string>({"unhide:HID","unhide:XUSB"}),
                "existing isolation owner returns both owned interfaces without touching unrelated visibility");
        }
    }
    enum class Owner { Steam, Virtual, LegacyReader, Successor, Reselected };
    for(const auto owner:{Owner::Steam,Owner::Virtual,Owner::LegacyReader,Owner::Successor,Owner::Reselected}){
        auto request=std::make_shared<R>();request->input=R::kOutputClaimed;
        if(owner==Owner::LegacyReader)request->reader=L"legacy";
        const auto successor=std::make_shared<R>();
        g_nativeDesktopMouseRequest=request;
        steamDeckBlocked=owner==Owner::Steam;
        if(owner==Owner::Virtual)g_desktopMouseTakeover.setOwned(true);
        if(owner==Owner::Successor)afterDisarm=+[]{g_nativeDesktopMouseRequest=std::make_shared<R>();};
        if(owner==Owner::Reselected)afterDisarm=+[]{g_desktopMouseBackendSelected=true;};
        const auto before=observedReturns.load();
        const bool disarmed=desktopMouseRetireUnselectedLease();
        const auto current=g_nativeDesktopMouseRequest.load();
        need(disarmed==(owner==Owner::Successor||owner==Owner::Reselected)&&observedReturns==before&&
            request->input==R::kOutputClaimed&&current&&(current!=request)==(owner==Owner::Successor),
            "unselected cleanup cannot return a different request or steal another owner's cleanup");
        afterDisarm=nullptr;steamDeckBlocked=false;g_desktopMouseTakeover.setOwned(false);g_desktopMouseBackendSelected=false;
    }
    auto request=std::make_shared<R>();g_nativeDesktopMouseRequest=request;
    {
        std::lock_guard lock(g_mouseModeMx);
        bool skipped=false;
        std::thread sample([&]{skipped=!desktopMouseRetireUnselectedLease();});
        sample.join();
        need(skipped&&g_nativeDesktopMouseRequest.load()==request,"sample does not wait on the provider operation lock");
        const auto retired=desktopMouseRetireUnselectedLeaseLocked();
        need(retired.value_or(false)&&!g_nativeDesktopMouseRequest.load(),"apply's locked fallback retires the claim after a busy sample");
    }
    afterNativeReturn=nullptr;queued=initialQueued;ymccHeld=failUp=false;
    configReads=initialReads;desktopProofWakes=initialWakes;g_msiNativeForegroundEdge=initialEdge;
    g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};g_msiNativeForegroundLease={};g_msiNativeForegroundCyclePending=false;
    observedConfig={};lateActions.clear();
}
namespace mousePresentationFixture {
using HWND=int;
static std::atomic<bool> visible{false},g_desktopMouseBackendSelected{false};
static std::atomic<int> g_mousePolicyMode{0};
static std::atomic<std::uint64_t> g_desktopMouseSummonUntil{0};
static std::uint64_t g_desktopMouseSummonTicket=1;
static std::uint64_t GetTickCount64(){return 5000;}
static bool IsWindowVisible(int carrier){return carrier==9&&visible.load();}
struct Binding {bool originalUiInput;int carrier;};
static struct {
    std::atomic<std::shared_ptr<const Binding>> value;
    auto snapshot()const noexcept{return value.load();}
} g_gameOverlay;
static struct {
    Runtime* worker=nullptr;
    unsigned wakes=0;
    void desktopProviderAvailable(){++wakes;if(worker)worker->desktopProviderAvailable();}
    void desktopResumed(){++wakes;if(worker)worker->desktopResumed();}
} g_mousePolicy;
#include "desktop_mouse_presentation_consumer.inc"

static void test(){
    for(bool desktopOnly:{false,true})for(int mode:{0,1,2}){
        g_desktopMouseBackendSelected=desktopOnly;
        g_mousePolicyMode=mode;
        g_desktopMouseSummonUntil=4000; // The startup guard has already expired.
        g_gameOverlay.value=std::make_shared<const Binding>(false,9);
        visible=true;
        need(!observedSummon(mode!=0,desktopOnly),"an unrelated visible surface does not yield on Explorer");
        g_gameOverlay.value=std::make_shared<const Binding>(true,9);
        if(!mode){
            const auto before=g_mousePolicy.wakes;
            desktopMousePresentationChanged();
            need(!observedSummon(false,desktopOnly)&&g_mousePolicy.wakes==before,"off is not woken by the overlay");
            continue;
        }
        visible=false;
        std::atomic<unsigned> starts{0},stops{0};
        std::atomic<unsigned> foreground{1},crossing{0};
        std::atomic<int> crossingResult{-1};
        Runtime worker;
        Deps deps;
        deps.observe=[&]{
            Context c;
            c.desktopOnly=desktopOnly;c.window=foreground.load();c.pid=2;c.created=3;
            c.desktop=c.explorer=c.identityKnown=c.classificationKnown=true;
            c.foregroundImage="explorer.exe";
            c.ymcc=observedSummon(true,desktopOnly);
            return c;
        };
        deps.apply=[&](bool on,const auto& valid){
            const auto edge=on?0u:crossing.exchange(0);
            if(edge){
                if(edge==2)visible=false;
                ++foreground;
                worker.foregroundChanged();
            }
            const bool permitted=valid();
            if(permitted)++(on?starts:stops);
            if(edge)crossingResult=permitted?1:0;
            return Json{{"ok",permitted},{"on",starts.load()>stops.load()},{"stateKnown",true},
                {"controlAllowed",true},{"backend",desktopOnly?"ymcc":"joyxoff"}};
        };
        deps.retainConfirmedState=[](const Json&){return true;};
        worker.start(std::move(deps),mode==1?Mode::Auto:Mode::On);
        need(until([&]{return worker.state().value("on",false);})&&starts==1&&!stops,"Explorer starts the selected provider");
        g_mousePolicy.worker=&worker;
        auto before=g_mousePolicy.wakes;
        visible=true;
        need(observedSummon(true,desktopOnly),"visible YMCC overlay must outlast the summon guard for both providers");
        desktopMousePresentationChanged();
        need(g_mousePolicy.wakes==before+1,"overlay open wakes both enabled providers without a foreground change");
        need(until([&]{return worker.state().value("policyReason",std::string{})=="ymcc_foreground_paused";})&&
            stops==1&&!worker.state().value("on",true),"provider stops while the original Explorer still owns foreground");
        before=g_mousePolicy.wakes;
        g_desktopMouseSummonUntil=6200;
        const auto shortSummon=++g_desktopMouseSummonTicket;
        desktopMouseSummonHidden(shortSummon,9);
        need(g_desktopMouseSummonUntil==6200,"a visible carrier cannot clear its summon guard");
        visible=false;
        desktopMouseSummonHidden(shortSummon-1,9);
        need(observedSummon(true,desktopOnly),"an old dismissal cannot clear a newer guard");
        desktopMouseSummonHidden(shortSummon,9);
        need(!observedSummon(true,desktopOnly),"a short dismissal clears its guard before the time limit");
        desktopMousePresentationChanged();
        need(g_mousePolicy.wakes==before+1,"overlay close wakes both enabled providers without a foreground change");
        need(until([&]{return worker.state().value("on",false);})&&starts==2&&stops==1,"closing the overlay restores mouse on Explorer");
        crossing=1;visible=true;desktopMousePresentationChanged();
        need(until([&]{return crossingResult.load()!=-1;})&&crossingResult==1,
            "a foreground event during release cannot cancel a still-visible YMCC overlay pause");
        need(until([&]{const auto s=worker.state();return s.value("policyReason",std::string{})=="ymcc_foreground_paused"&&
            s.value("foregroundWindow",std::string{})=="2"&&!s.value("on",true);})&&stops==2,
            "the pause is confirmed against the current context, without another provider stop");
        visible=false;desktopMousePresentationChanged();
        need(until([&]{return worker.state().value("on",false);}),"the new Explorer window restores mouse after dismissal");
        crossingResult=-1;crossing=2;visible=true;desktopMousePresentationChanged();
        need(until([&]{return crossingResult.load()!=-1;})&&crossingResult==0,
            "an overlay dismissed before provider mutation cannot close the desktop mouse");
        need(until([&]{const auto s=worker.state();return s.value("foregroundWindow",std::string{})=="3"&&s.value("on",false);})&&stops==2,
            "a stale overlay stop never replaces the active desktop state");
        g_mousePolicy.worker=nullptr;
        worker.stop();
    }
}
}
static void testDesktopProofDeadline(){
    NativeGameValveSnapshot proof;
    const auto end=proof.qualificationObservedAt+DesktopGameProofMaxAgeMs;
    need(desktopMouseGameClear(&proof,end-1,3,2,4)&&!desktopMouseGameClear(&proof,end,3,2,4),"cold admission still uses original lifetime");
    const auto remaining=[&](std::uint64_t now){return desktopMouseGameProofRemaining(&proof,now,3,2,4,true);};
    need(remaining(end)==ForegroundTransientGraceMs&&remaining(end+249)==1&&remaining(end+250)==0,"grace is anchored to original observation");
    ++proof.generation;
    need(remaining(end+250)==0,"an unchanged heartbeat cannot renew the age grace");
    proof.discoveryState=NativeGameDiscoveryState::Pending;
    need(remaining(end)==0,"incomplete proof is not age grace");
    proof.discoveryState=NativeGameDiscoveryState::Complete;proof.game.pid=1;
    need(remaining(end)==0,"a known game invalidates age grace immediately");
    proof.game.pid=0;++proof.qualificationInventory;
    need(remaining(end)==0,"changed inventory cannot borrow age grace");
    --proof.qualificationInventory;++proof.qualificationPower;
    need(remaining(end)==0,"changed power cannot borrow age grace");
    --proof.qualificationPower;++proof.qualificationRulesEpoch;
    need(remaining(end)==0,"changed rules cannot borrow age grace");
    --proof.qualificationRulesEpoch;g_desktopMouseGameLaunches=1;
    need(remaining(end)==0,"game launch in flight cancels age grace");
    g_desktopMouseGameLaunches=0;g_desktopMouseGameProofAfterLaunch=proof.qualificationObservedAt;
    need(remaining(end)==0,"an old proof cannot bridge a submitted game launch");
    g_desktopMouseGameProofAfterLaunch=0;
}
static void testNoGameRenewalPublication(){
    const auto oldTick=testTick;
    for(bool joy:{false,true}){
        g_desktopMouseBackendSelected=!joy;g_mousePolicyMode=1;
        g_desktopMouseFeeding=!joy;gameVerdictWakes=gameProofRevocations=0;
        NativeGameValveSnapshot old;
        testTick=old.qualificationObservedAt+DesktopGameProofMaxAgeMs+100;
        auto renewed=old;++renewed.generation;renewed.qualificationObservedAt=static_cast<unsigned>(testTick-1);
        const auto emptyWakes=joy?0u:1u;
        nativeValveStoreObservation(renewed,&old);
        need(gameVerdictWakes==emptyWakes&&(joy||lastWokenGameGeneration==renewed.generation)&&!gameProofRevocations,
            "only YMCC consumes an empty inventory renewal, without revoking the handoff");
        auto heartbeat=renewed;++heartbeat.generation;
        nativeValveStoreObservation(heartbeat,&renewed);
        need(gameVerdictWakes==emptyWakes,"an empty heartbeat does not wake Auto");
        ++heartbeat.qualificationObservedAt;
        nativeValveStoreObservation(heartbeat,&renewed);
        need(gameVerdictWakes==emptyWakes,"renewal of still-current proof does not wake Auto");
        auto bad=renewed;bad.qualificationInventory=5;
        nativeValveStoreObservation(bad,&old);
        need(gameVerdictWakes==emptyWakes,"an obsolete inventory cannot publish an Auto renewal wake");
        bad=renewed;bad.qualificationObservedAt=static_cast<unsigned>(testTick+1);
        nativeValveStoreObservation(bad,&old);
        need(gameVerdictWakes==emptyWakes,"a future proof cannot wake Auto");
        g_desktopMouseGameProofAfterLaunch=renewed.qualificationObservedAt;
        nativeValveStoreObservation(renewed,&old);
        need(gameVerdictWakes==emptyWakes,"a pre-launch proof cannot wake Auto");
        g_desktopMouseGameProofAfterLaunch=0;
        g_mousePolicyMode=0;nativeValveStoreObservation(renewed,&old);
        g_mousePolicyMode=2;nativeValveStoreObservation(renewed,&old);
        need(gameVerdictWakes==emptyWakes,"Off and manual On do not inherit the Auto wake");
        g_mousePolicyMode=1;
        auto game=renewed;++game.generation;game.game={9,99};
        const auto revocations=gameProofRevocations;
        nativeValveStoreObservation(game,&renewed);
        need(gameVerdictWakes==emptyWakes+1&&lastWokenGameGeneration==game.generation&&
            gameProofRevocations==revocations,"a game publication wakes policy but cannot revoke input without a foreground verdict");
    }
    testTick=oldTick;g_mousePolicyMode=0;g_desktopMouseFeeding=false;g_desktopMouseBackendSelected=false;
    g_gameValveObservation.store({});
}
static void testJoyForegroundWithoutGameInventory(){
    using Clock=std::chrono::steady_clock;
    Runtime worker;
    Context base;base.window=1;base.pid=2;base.created=3;base.identityKnown=base.desktop=base.explorer=true;
    base.foregroundImage="explorer.exe";
    Context shared=base;
    std::mutex contextLock;
    std::atomic<unsigned> starts{0},stops{0},reads{0};
    const auto set=[&](Context value){std::lock_guard lock(contextLock);shared=std::move(value);};
    const auto send=[&](Context value){const auto before=reads.load();set(std::move(value));worker.wake();
        need(until([&]{return reads.load()>before;}),"worker observed the new context");};
    const auto receipt=[&](bool on){return json{{"provider","ymcc"},{"backend","joyxoff"},
        {"ok",true},{"controlAllowed",true},{"stateKnown",true},{"on",on}};};
    Deps deps;deps.observe=[&]{std::lock_guard lock(contextLock);++reads;return shared;};
    deps.apply=[&](bool on,const auto&){if(on)++starts;else ++stops;return receipt(on);};
    deps.release=[&]{++stops;return receipt(false);};
    deps.retainConfirmedState=[](const json&){return true;};
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{return worker.state().value("on",false);})&&starts.load()==1&&stops.load()==0,
        "resolved Explorer starts JoyXoff without an empty-game proof");
    auto next=base;next.window=2;next.gameObservation="pending";
    send(next);
    need(until([&]{return worker.state().value("foregroundWindow",std::string{})=="2";})&&starts.load()==1&&stops.load()==0,
        "a pending game inventory does not restart JoyXoff during an Explorer focus change");
    auto game=next;game.game=true;game.desktop=game.explorer=false;game.window=3;game.foregroundImage="game.exe";
    const auto edge=Clock::now();send(game);
    need(until([&]{return worker.state().value("scene",std::string{})=="game";})&&stops.load()==1&&
        Clock::now()-edge<std::chrono::milliseconds(ForegroundTransientGraceMs),
        "confirmed foreground game stops JoyXoff without waiting for inventory renewal");
    send(next);
    need(until([&]{return worker.state().value("on",false);})&&starts.load()==2&&stops.load()==1,
        "JoyXoff resumes on Explorer while the game inventory is still pending");
    worker.stop();
}
static void testAutoForeground(bool joy,bool exclusive=true){
    Runtime worker;
    Context base;base.desktopOnly=!joy;base.exclusiveDesktop=exclusive;base.exclusiveInput=exclusive?2:0;
    base.window=1;base.pid=2;base.created=3;base.desktopFocusEpoch=1;
    base.identityKnown=base.classificationKnown=base.desktop=true;
    auto pending=base;pending.window=2;pending.desktopFocusEpoch=2;pending.foregroundPending=true;
    pending.identityKnown=pending.classificationKnown=pending.desktop=false;
    auto ordinary=base;ordinary.window=2;ordinary.desktopFocusEpoch=2;
    Context shared=base;
    std::mutex lock;
    std::atomic<unsigned> starts{0},stops{0},pendingReads{0},rebinds{0};
    const auto set=[&](const Context& value){{std::lock_guard hold(lock);shared=value;}worker.wake();};
    const auto receipt=[&](bool on){return json{{"ok",true},{"controlAllowed",true},{"stateKnown",true},{"on",on},
        {"backend",joy?"joyxoff":"ymcc"}};};
    Deps deps;
    deps.observe=[&]{std::lock_guard hold(lock);if(shared.foregroundPending)++pendingReads;return shared;};
    deps.apply=[&](bool on,const auto&){if(on)++starts;else ++stops;return receipt(on);};
    deps.release=[&]{++stops;return receipt(false);};
    deps.retainConfirmedState=[](const json&){return true;};
    deps.desktopFocus=[&](const Context& c,const auto& current){
        if(!current()||c.window!=2)return FocusRebind::Rejected;
        ++rebinds;return FocusRebind::Rebound;
    };
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{return worker.state().value("on",false);}),"desktop starts before async focus race");
    set(pending);need(until([&]{return pendingReads.load()!=0;}),"async identity pending was observed");
    set(ordinary);
    need(until([&]{return worker.state().value("foregroundWindow",std::string{})=="2";})&&
        starts==1&&stops==0&&rebinds==0,"ordinary async focus retains either backend without new provider IO");
    const auto next=pendingReads.load()+1;
    set(pending);need(until([&]{return pendingReads.load()>=next;}),"second unresolved candidate was observed");
    auto game=ordinary;game.foregroundPending=joy;game.gameRunning=joy;game.game=!joy;game.customRule=1;
    set(game);
    need(until([&]{return worker.state().value("scene",std::string{})=="game";})&&starts==1&&stops==1,
        "confirmed game overrides pending foreground immediately for either backend");
    worker.stop();
}
static void testAutoPendingInputFlow(bool joy){
    enum Phase { Explorer, ResolvingGame, Game, ExplorerAfterGame };
    std::atomic<Phase> phase{Explorer};
    std::atomic<bool> active{false};
    std::atomic<unsigned> pendingReads{0},pendingTurnsCompleted{0},starts{0},stops{0},offAttempts{0},offWhilePending{0};
    std::atomic<unsigned> offered{0},forwarded{0};
    Runtime worker;
    Deps deps;
    deps.observe=[&]{
        Context c;
        c.desktopOnly=!joy;c.exclusiveDesktop=!joy;c.exclusiveInput=joy?0:2;c.exclusiveSource=joy?0:91;
        c.rulesEpoch=c.desktopBoundary=c.desktopSafety=c.desktopDeckToken=1;
        const auto p=phase.load();
        const bool gameWindow=p==ResolvingGame||p==Game;
        c.pid=gameWindow?20:10;c.window=gameWindow?200:100;c.desktopFocusEpoch=p+1;
        // The same game remains selected even after Explorer regains focus.
        c.gameTargetPid=20;c.foregroundPending=p==ResolvingGame;
        c.identityKnown=c.classificationKnown=!c.foregroundPending;
        c.game=p==Game;c.desktop=c.explorer=!gameWindow;
        if(c.identityKnown){c.created=c.pid;c.foregroundImage=gameWindow?"title.exe":"explorer.exe";}
        if(c.foregroundPending)++pendingReads;
        return c;
    };
    deps.apply=[&](bool on,const auto& valid){
        if(!on){++offAttempts;if(phase==ResolvingGame)++offWhilePending;}
        const bool current=valid();
        if(current){active=on;if(on)++starts;else ++stops;}
        return Json{{"ok",current},{"on",active.load()},{"stateKnown",true},{"controlAllowed",true},
            {"provider","ymcc"},{"backend",joy?"joyxoff":"ymcc"}};
    };
    deps.retainConfirmedState=[](const Json&){return true;};
    if(!joy)deps.desktopSample=[&]{if(active)forwarded=offered.load();};
    deps.desktopDeadline=[&]{
        pendingTurnsCompleted=pendingReads.load();
        return std::chrono::steady_clock::time_point::max();
    };
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{return worker.state().value("on",false);})&&starts==1,"Auto confirms desktop before pending input flow");
    phase=ResolvingGame;worker.foregroundChanged();
    need(until([&]{return pendingTurnsCompleted>0;}),"game window is first handled without identity");
    if(!joy){
        for(unsigned next=1;next<=4;++next){
            offered=next;worker.desktopSampleReady();
            need(until([&]{return forwarded==next;}),"pending foreground does not starve the YMCC sample pump");
        }
    }else{
        // Let the original bounded identity grace elapse while JoyXoff is active.
        need(until([&]{return pendingTurnsCompleted>1;}),"JoyXoff handles unresolved foreground again without another WinEvent");
    }
    need(active&&starts==1&&offAttempts==0&&offWhilePending==0,"unresolved game identity leaves the active provider alone");
    phase=Game;worker.desktopProviderAvailable(); // classifier completion, not a new foreground event
    need(until([&]{return worker.state().value("policyReason",std::string{})=="game_foreground";})&&
        offAttempts==1&&stops==1&&!active,"same-window game confirmation returns the controller once");
    phase=ExplorerAfterGame;worker.foregroundChanged();
    need(until([&]{const auto state=worker.state();return state.value("foregroundWindow",std::string{})=="100"&&state.value("on",false);})&&
        active&&starts==2&&stops==1&&offWhilePending==0,"Explorer reacquires while the confirmed game remains selected");
    worker.stop();
}
static void testFocusEventStillFencesEnable(){
    Context desktop;desktop.window=1;desktop.identityKnown=desktop.classificationKnown=desktop.desktop=true;
    std::atomic<unsigned> attempts{0},starts{0},rejected{0};
    Runtime worker;
    Deps deps;
    deps.observe=[&]{return desktop;};
    deps.apply=[&](bool on,const auto& valid){
        if(on&&++attempts==1)worker.foregroundChanged();
        const bool ok=valid();
        if(on){if(ok)++starts;else ++rejected;}
        return Json{{"ok",ok},{"on",on&&ok},{"stateKnown",true},{"controlAllowed",true},{"backend","joyxoff"}};
    };
    deps.release=[] {return Json{{"ok",true},{"on",false},{"stateKnown",true},{"controlAllowed",true}};};
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{return worker.state().value("on",false);})&&rejected==1&&starts==1&&attempts==2,
        "only the replacement enable can run after a focus event with identical context fields");
}
static void testCompatibleDesktopAdmission(){
    Context joy;joy.compatibilityDesktop=true;joy.window=1;joy.foregroundImage="explorer.exe";
    joy.identityKnown=joy.classificationKnown=joy.desktop=true;
    for(const auto mode:{Mode::Auto,Mode::On}){
        need(decide(mode,joy).on && !joy.exclusiveDesktop && joy.exclusiveInput==0,
            "JoyXoff desktop policy admits without any isolation lease");
        auto stopped=joy;stopped.gameRunning=true;
        need(decide(mode,stopped).on==(mode==Mode::On),"game veto applies only to JoyXoff Auto");
        stopped=joy;stopped.powerReady=false;
        need(!decide(mode,stopped).on,"sleep stops the compatibility provider");
        stopped=joy;stopped.virtualController=true;
        need(!decide(mode,stopped).on,"virtual takeover stops the compatibility provider");
        stopped=joy;stopped.classificationKnown=false;
        need(decide(mode,stopped).on==(mode==Mode::On),"JoyXoff manual On does not require classification");
    }
    need(!decide(Mode::Off,joy).on,"explicit Off stops the compatibility provider");
}
static void testConfirmedGameDuringFocusChurn(bool joy,bool sharedGame,bool inventoryChurn=false){
    Context desktop;desktop.desktopOnly=!joy;desktop.exclusiveDesktop=true;desktop.exclusiveInput=2;
    desktop.window=1;desktop.pid=2;desktop.created=3;desktop.identityKnown=desktop.classificationKnown=desktop.desktop=true;
    desktop.rulesEpoch=desktop.desktopSafety=desktop.desktopBoundary=1;
    std::atomic<bool> game{false},active{false};
    std::atomic<unsigned> reads{0},starts{0},stops{0},firstStopRead{0};
    Runtime worker;
    Deps deps;
    deps.observe=[&]{
        auto context=desktop;
        if(game){
            const auto read=++reads;
            context.window=100+read;context.desktopFocusEpoch=read;
            if(inventoryChurn)context.desktopInventory=std::min(read,12u);
            context.gameRunning=sharedGame;context.game=!sharedGame;context.desktop=false;
            if(read<=4)worker.foregroundChanged();
        }
        return context;
    };
    deps.apply=[&](bool on,const auto& valid){
        const bool ok=valid();
        if(ok){active=on;if(on)++starts;else {if(!stops)firstStopRead=reads.load();++stops;}}
        return Json{{"ok",ok},{"on",active.load()},{"stateKnown",true},{"controlAllowed",true},
            {"provider","ymcc"},{"backend",joy?"joyxoff":"ymcc"}};
    };
    deps.retainConfirmedState=[](const Json&){return true;};
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{return worker.state().value("on",false);})&&starts==1,"desktop is active before confirmed game focus churn");
    game=true;worker.foregroundChanged();
    need(until([&]{return worker.state().value("scene",std::string{})=="game";})&&stops==1&&!active,
        "confirmed game release survives a change of its foreground window");
    if(inventoryChurn)need(firstStopRead.load()==3,
        "confirmed foreground game must return the pad on the first attempt despite inventory refresh");
    game=false;worker.foregroundChanged();
    need(until([&]{return worker.state().value("on",false);})&&starts==2,
        "ordinary desktop resumes after confirmed game release");
}
static void testConfirmedReleaseStillFencesOwnership(){
    Context game;game.game=game.identityKnown=game.desktopOnly=game.exclusiveDesktop=true;
    game.exclusiveInput=2;game.exclusiveSource=91;game.desktopBoundary=10;game.desktopSafety=11;game.desktopDeckToken=12;
    for(const auto member:{&Context::desktopBoundary,&Context::desktopSafety,&Context::desktopDeckToken,&Context::exclusiveSource}){
        auto newer=game;++(newer.*member);
        need(!sameConfirmedFocusRelease(Mode::Auto,game,newer),"confirmed stop cannot use another isolation owner");
    }
    auto newer=game;newer.virtualStopPending=1;
    need(!sameConfirmedFocusRelease(Mode::Auto,game,newer),"confirmed game stop cannot take over virtual cleanup");
    newer=game;newer.powerReady=false;
    need(!sameConfirmedFocusRelease(Mode::Auto,game,newer),"confirmed game stop cannot take over sleep cleanup");
    newer=game;newer.game=false;newer.identityKnown=false;newer.foregroundPending=true;
    need(!sameConfirmedFocusRelease(Mode::Auto,game,newer),"unresolved focus cannot admit a stale confirmed game stop");
    newer=game;++newer.desktopInventory;
    need(!sameForegroundReleaseOwner(game,newer),"enable revalidation still needs the same inventory");
}
static void testForegroundRetryWakesBeforeRelease(bool joy,bool recovered,bool game=false,Mode mode=Mode::Auto){
    using namespace std::chrono;
    const auto clock=[] {return static_cast<std::uint64_t>(duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count());};
    Context desktop;desktop.window=1;desktop.pid=2;desktop.created=3;desktop.identityKnown=desktop.desktop=true;
    desktop.foregroundImage="explorer.exe";
    desktop.desktopOnly=!joy;
    Runtime worker;
    std::atomic<bool> switchWindow{false};
    std::atomic<std::uint64_t> retryAt{0},attemptedAt{0};
    std::atomic<unsigned> starts{0},stops{0},stopsBeforeRetry{0};
    Deps deps;
    deps.desktopProofClock=clock;
    deps.observe=[&]{
        if(!switchWindow)return desktop;
        auto next=desktop;next.window=2;
        const auto now=clock();
        if(!retryAt)retryAt=now+ForegroundIdentityRetryMs;
        if(now>=retryAt){
            if(!attemptedAt)attemptedAt=now;
            if(recovered){next.game=game;next.explorer=false;return next;}
        }else next.foregroundRetryAt=retryAt;
        next.identityKnown=next.desktop=false;next.foregroundPending=true;
        return next;
    };
    deps.apply=[&](bool on,const auto& valid){
        const bool ok=valid();
        if(ok){if(on)++starts;else {++stops;if(!attemptedAt)++stopsBeforeRetry;}}
        return Json{{"ok",ok},{"on",on&&ok},{"stateKnown",true},{"controlAllowed",true},{"backend",joy?"joyxoff":"ymcc"}};
    };
    deps.retainConfirmedState=[](const Json&){return true;};
    worker.start(std::move(deps),mode);
    need(until([&]{return worker.state().value("on",false);})&&starts==1,"provider confirmed before the transient foreground failure");
    switchWindow=true;worker.foregroundChanged();
    need(until([&]{return attemptedAt!=0;})&&attemptedAt>=retryAt&&
        attemptedAt<retryAt+ForegroundTransientGraceMs-ForegroundIdentityRetryMs,"a negative foreground read wakes policy for the retry even without another foreground event");
    need(!stopsBeforeRetry,"neither provider stops while its early retry is pending");
    if(game&&mode==Mode::Auto){
        need(until([&]{return worker.state().value("scene",std::string{})=="game";})&&starts==1&&stops==1,
            "game confirmation from the retry stops the running provider once");
    }else if(recovered||!joy){
        need(until([&]{return worker.state().value("foregroundWindow",std::string{})=="2";})&&starts==1&&!stops,
            "an allowed focus or a still unknown YMCC focus keeps the provider running");
    }else{
        std::this_thread::sleep_for(milliseconds(ForegroundTransientGraceMs+50));
        need(starts==1&&!stops&&worker.state().value("on",false),
            "a failed early retry must not stop the running JoyXoff provider");
    }
    worker.stop();
}
static void testRunningJoyDuringUnresolvedFocus(int confirmed,bool noWindow=false){
    using namespace std::chrono;
    Context desktop;
    desktop.window=1;desktop.pid=2;desktop.created=3;desktop.identityKnown=desktop.classificationKnown=desktop.desktop=true;
    std::atomic<int> phase{0};
    std::atomic<unsigned> pendingReads{0},starts{0},stops{0};
    Runtime worker;
    Deps deps;
    deps.observe=[&]{
        auto context=desktop;
        const auto observed=phase.load();
        if(!observed)return context;
        if(observed==2){
            if(confirmed==1){context.game=true;context.desktop=false;return context;}
            if(confirmed==2){context.ymcc=true;return context;}
            if(confirmed==3)context.xboxFseActive=true;
        }
        const auto read=++pendingReads;
        context.window=noWindow?0:100+read;context.pid=noWindow?0:200+read;context.desktopFocusEpoch=noWindow?1:read;
        context.identityKnown=context.classificationKnown=context.desktop=false;
        context.foregroundPending=!noWindow;
        return context;
    };
    deps.apply=[&](bool on,const auto& valid){
        const bool ok=valid();
        if(ok)++(on?starts:stops);
        return Json{{"ok",ok},{"on",starts.load()>stops.load()},{"stateKnown",true},{"controlAllowed",true},
            {"provider","ymcc"},{"backend","joyxoff"}};
    };
    deps.retainConfirmedState=[](const Json&){return true;};
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{return worker.state().value("on",false);})&&starts==1,"desktop starts before unresolved focus churn");
    phase=1;
    for(unsigned read=1;read<=5;++read){
        worker.foregroundChanged();
        need(until([&]{return pendingReads>=read;}),"observer reaches changing unresolved foreground");
    }
    std::this_thread::sleep_for(milliseconds(ForegroundTransientGraceMs+50));
    need(starts==1&&!stops&&worker.state().value("on",false),"unknown does not stop confirmed JoyXoff after the grace");
    phase=2;
    if(confirmed)worker.foregroundChanged();else worker.request(Mode::Off);
    const char* reason=confirmed==1?"game_foreground":confirmed==2?"ymcc_foreground_paused":confirmed==3?"xbox_fse_active":"manual_off";
    need(until([&]{return worker.state().value("policyReason",std::string{})==reason;})&&stops==1&&
        !worker.state().value("on",true),"a real boundary stops JoyXoff once after unresolved focus");
    worker.stop();
}
static void testJoyPhysicalDeckWithoutForeground(){
    Context desktop;
    desktop.window=1;desktop.pid=2;desktop.created=3;desktop.identityKnown=desktop.desktop=true;
    std::atomic<bool> deck{false};
    std::atomic<unsigned> deckReads{0},readsAtStop{0},starts{0},stops{0};
    Runtime worker;
    Deps deps;
    deps.observe=[&]{
        if(!deck)return desktop;
        ++deckReads;
        Context blocked;blocked.physicalDeck=true;return blocked;
    };
    deps.apply=[&](bool on,const auto& valid){
        if(!on&&!readsAtStop)readsAtStop=deckReads.load();
        const bool ok=valid();
        if(ok)++(on?starts:stops);
        return Json{{"ok",ok},{"on",starts.load()>stops.load()},{"stateKnown",true},{"controlAllowed",true},
            {"provider","ymcc"},{"backend","joyxoff"}};
    };
    deps.retainConfirmedState=[](const Json&){return true;};
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{return worker.state().value("on",false);})&&starts==1,"JoyXoff running before the physical device exclusion");
    deck=true;worker.foregroundChanged();
    need(until([&]{return worker.state().value("policyReason",std::string{})=="physical_steamdeck";})&&stops==1,
        "known physical Steam Deck stops JoyXoff with no foreground");
    need(readsAtStop==2,"known physical exclusion uses first observation and pre-action validation without a foreground wait");
    worker.stop();
}
static void testJoyModeReadbackRace(bool beforeApply,bool newerOff){
    using namespace std::chrono;
    Context ordinary;
    ordinary.window=1;ordinary.pid=2;ordinary.created=3;
    ordinary.identityKnown=ordinary.desktop=true;ordinary.foregroundImage="explorer.exe";
    std::atomic<unsigned> phase{0},transitionReads{0},enableChecks{0},starts{0},stops{0},withdrawals{0};
    std::atomic<bool> active{false};
    Runtime worker;
    const auto receipt=[](bool on){return Json{{"ok",true},{"on",on},{"stateKnown",true},
        {"controlAllowed",true},{"provider","ymcc"},{"backend","joyxoff"}};};
    const auto loseFocus=[&]{phase=2;worker.foregroundChanged();};
    Deps deps;
    deps.observe=[&]{
        auto c=ordinary;
        if(worker.current()==Mode::Auto&&phase==1&&beforeApply&&++transitionReads==2)loseFocus();
        if(phase==2){
            c.window=2;c.identityKnown=c.desktop=false;c.foregroundImage.clear();c.foregroundPending=true;
        }else if(phase==3){c.window=3;c.game=true;c.desktop=false;c.foregroundImage="title.exe";}
        return c;
    };
    deps.apply=[&](bool on,const auto& valid){
        if(!valid())return Json{{"ok",false}};
        if(!on){if(active.exchange(false))++stops;return receipt(false);}
        ++enableChecks;
        if(!active.exchange(true)){++starts;return receipt(true);}
        if(!beforeApply&&phase==1){
            if(newerOff){active=false;worker.acceptBackendReadback(receipt(false));}
            loseFocus();
            return Json{{"ok",false},{"backend","joyxoff"},{"on",false},{"stateKnown",false},
                {"controlAllowed",true},{"mutated",false},{"joyEnableUnchanged",true}};
        }
        return receipt(true);
    };
    deps.release=[&]{++withdrawals;active=false;return receipt(false);};
    deps.retainConfirmedState=[](const Json&){return true;};
    worker.start(std::move(deps),Mode::On);
    need(until([&]{return worker.state().value("on",false);})&&starts==1,"On confirms the original JoyXoff process");
    phase=1;worker.request(Mode::Auto);
    need(until([&]{return phase==2;}),"focus changes at the selected enable checkpoint");
    std::this_thread::sleep_for(milliseconds(ForegroundTransientGraceMs+50));
    const auto out=worker.state();
    need(enableChecks==(beforeApply?1u:2u)&&!withdrawals,"focus race never launches or withdraws another process");
    if(newerOff){
        need(!active&&!out.value("on",true)&&!stops,"newer OFF readback supersedes the old JoyXoff process receipt");
    }else{
        need(active&&!stops,beforeApply?"pre-IO focus race stopped the original JoyXoff process":
            "unchanged stale enable stopped the original JoyXoff process");
        need(!out.value("pending",true)&&out.value("on",false)&&!out.value("backendReadbackFresh",true)&&
            out.value("policyReason",std::string{})=="foreground_pending_retained"&&!out.contains("joyEnableUnchanged"),
            "Auto settles from old provider evidence without claiming a fresh readback");
        phase=3;worker.foregroundChanged();
        need(until([&]{return worker.state().value("policyReason",std::string{})=="game_foreground";})&&
             stops==1&&!active&&starts==1,"confirmed foreground still stops the original process exactly once");
    }
    worker.stop();
}
static void testSubmittedJoyLaunchReconcilesFocus(int successor,bool unknown=false,bool blacklist=false){
    enum { PendingThenDesktop, PendingThenGame, Game, PowerLost, Off, BootExpired, GameThenPending };
    const bool pending=successor<=PendingThenGame,guarded=successor==BootExpired;
    Context desktop;
    desktop.window=1;desktop.pid=2;desktop.created=3;desktop.identityKnown=desktop.desktop=true;
    std::atomic<int> phase{0};
    std::atomic<bool> running{false},bootCurrent{true};
    std::atomic<unsigned> starts{0},stops{0},withdrawals{0},retiredStops{0};
    Runtime worker;
    Deps deps;
    const auto receipt=[](bool on){return Json{{"ok",true},{"on",on},{"stateKnown",true},
        {"controlAllowed",true},{"provider","ymcc"},{"backend","joyxoff"}};};
    deps.observe=[&]{
        auto c=desktop;
        const auto step=phase.load();
        if(step==1){c.window=2;c.identityKnown=c.desktop=false;c.foregroundPending=true;}
        if(step==2){c.window=2;c.pid=3;c.created=4;c.game=!blacklist;c.customRule=blacklist?-1:0;c.desktop=false;}
        if(step==3)c.powerReady=false;
        if(step==4)c.window=5;
        return c;
    };
    deps.apply=[&](bool on,const auto& valid){
        if(!valid())return Json{{"ok",false}};
        if(!on){
            if(successor==GameThenPending&&phase==2&&!retiredStops){
                phase=1;worker.foregroundChanged();
                if(!valid()){
                    ++retiredStops;
                    return Json{{"ok",false},{"on",false},{"stateKnown",false},{"controlAllowed",true},
                        {"backend","joyxoff"},{"reason","foreground_changed"},{"mutated",false}};
                }
            }
            if(running.exchange(false))++stops;
            return receipt(false);
        }
        if(running.exchange(true))return receipt(true);
        ++starts;
        if(pending){phase=1;worker.foregroundChanged();}
        if(successor==Game||successor==GameThenPending){phase=2;worker.foregroundChanged();}
        if(successor==PowerLost){phase=3;worker.foregroundChanged();}
        if(successor==Off)worker.request(Mode::Off);
        if(guarded){bootCurrent=false;valid();}
        auto result=receipt(!unknown);result["joyLaunchSubmitted"]=true;
        if(unknown){result["ok"]=false;result["stateKnown"]=false;}
        return result;
    };
    deps.release=[&]{++withdrawals;running=false;return receipt(false);};
    deps.retainConfirmedState=[](const Json&){return true;};
    worker.start(std::move(deps),guarded?Mode::Off:Mode::Auto);
    if(guarded)worker.request(Mode::Auto,[&]{return bootCurrent.load();});
    if(successor==GameThenPending){
        need(until([&]{return retiredStops||withdrawals;})&&retiredStops==1&&running&&!stops&&!withdrawals,
            blacklist?"a blacklist verdict during JoyXoff startup must recheck focus at stop submission":
                "a game verdict during JoyXoff startup must recheck focus at stop submission");
        phase=4;worker.foregroundChanged();
        need(until([&]{return worker.state().value("foregroundWindow",std::string{})=="5";})&&
            running&&starts==1&&!stops&&!withdrawals,"desktop return keeps the original JoyXoff instance");
        phase=2;worker.foregroundChanged();
        need(until([&]{return worker.state().value("policyReason",std::string{})==
                (blacklist?"mouse_blacklist_foreground":"game_foreground");})&&
            starts==1&&stops==1&&!running&&!withdrawals,"stable excluded focus still stops the reconciled JoyXoff instance");
    }else if(pending){
        need(until([&]{const auto output=worker.state();return output.value("policyReason",std::string{})==
            (unknown?"foreground_unconfirmed":"foreground_pending_retained")&&output.value("stateKnown",false)!=unknown;})&&
            starts==1&&running&&!withdrawals&&!stops&&!worker.state().contains("joyLaunchSubmitted"),
            "newly-running-JoyXoff-must-survive-async-focus-confirmation");
        phase=successor==PendingThenGame?2:4;worker.foregroundChanged();
        const auto why=successor==PendingThenGame?"game_foreground":"desktop_foreground";
        need(until([&]{const auto output=worker.state();return output.value("policyReason",std::string{})==why&&
            output.value("foregroundWindow",std::string{})==(successor==PendingThenGame?"2":"5");})&&
            starts==1&&!withdrawals&&stops==(successor==PendingThenGame?1u:0u)&&running==(successor==PendingThenDesktop),
            "a retained JoyXoff follows the newly resolved foreground without restart");
    }else{
        const auto why=successor==Game?"game_foreground":successor==PowerLost?"power_not_ready":"manual_off";
        need(until([&]{const auto output=worker.state();return starts==1&&
            (successor==Game?stops==1&&!withdrawals:!stops&&withdrawals==1)&&
            output.value(guarded?"reason":"policyReason",std::string{})==(guarded?"boot_request_expired":why);})&&
            !running&&!worker.state().contains("joyLaunchSubmitted"),
            "a confirmed foreground or revoked owner still withdraws the submitted start");
    }
    worker.stop();
}
static void testRetiredJoyLaunchDoesNotStopDuringUnresolvedFocus(bool createFailed){
    Context desktop;
    desktop.window=1;desktop.pid=2;desktop.created=3;desktop.identityKnown=desktop.desktop=true;
    std::atomic<int> phase{0};
    std::atomic<unsigned> starts{0},stops{0},withdrawals{0};
    std::atomic<bool> independentJoy{false},retired{false};
    Runtime worker;
    Deps deps;
    const auto receipt=[](bool on){return Json{{"ok",true},{"on",on},{"stateKnown",true},
        {"controlAllowed",true},{"provider","ymcc"},{"backend","joyxoff"}};};
    deps.observe=[&]{
        auto c=desktop;
        if(phase==1){c.window=2;c.identityKnown=c.desktop=false;c.foregroundPending=true;}
        if(phase==2){c.window=2;c.pid=3;c.created=4;c.game=true;c.desktop=false;}
        return c;
    };
    deps.apply=[&](bool on,const auto& valid){
        if(!valid())return Json{{"ok",false}};
        if(!on){if(independentJoy.exchange(false))++stops;return receipt(false);}
        phase=1;worker.foregroundChanged();
        // Another launch is not owned by this apply. There is nothing to withdraw.
        independentJoy=true;
        retired=!valid();
        if(!retired)++starts;
        return Json{{"ok",false},{"backend","joyxoff"},
            {"reason",createFailed?"create-process-failed":"foreground_changed"},{"mutated",false}};
    };
    deps.release=[&]{++withdrawals;independentJoy=false;return receipt(false);};
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{return worker.state().value("policyReason",std::string{})=="foreground_unconfirmed";})&&retired,
        "stale cold JoyXoff launch settles without a foreground verdict");
    need(independentJoy&&!starts&&!stops&&!withdrawals,"unsubmitted-launch-must-not-stop-an-independent-JoyXoff");
    phase=2;worker.foregroundChanged();
    need(until([&]{return worker.state().value("policyReason",std::string{})=="game_foreground";})&&
        !independentJoy&&stops==1&&!withdrawals,"confirmed game still stops JoyXoff after an unsubmitted launch");
    worker.stop();
}
static void testJoyUnknownReadbackDuringPendingFocus(bool knownOff){
    using namespace std::chrono;
    Context desktop;desktop.window=1;desktop.pid=2;desktop.created=3;desktop.identityKnown=desktop.desktop=true;
    std::atomic<int> phase{0};
    std::atomic<unsigned> starts{0},stops{0},pendingReads{0};
    std::atomic<bool> running{false};
    Runtime worker;
    Deps deps;
    const auto receipt=[](bool on,bool known=true){return Json{{"ok",true},{"controlAllowed",true},
        {"stateKnown",known},{"on",on},{"backend","joyxoff"},{"provider","ymcc"}};};
    deps.observe=[&]{
        auto focus=desktop;
        const auto step=phase.load();
        if(step==1){++pendingReads;focus.window=4;focus.identityKnown=focus.desktop=false;focus.foregroundPending=true;}
        if(step==2){focus.window=4;focus.game=true;focus.desktop=false;}
        return focus;
    };
    deps.apply=[&](bool on,const auto& valid){
        if(valid()&&running.exchange(on)!=on)++(on?starts:stops);
        return receipt(running);
    };
    deps.retainConfirmedState=[](const Json&){return true;};
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{return worker.state().value("on",false);})&&starts==1,"JoyXoff is running before process readback becomes uncertain");
    phase=1;worker.foregroundChanged();
    need(until([&]{return pendingReads>=1;}),"the current foreground is unresolved before process readback");
    if(knownOff)running=false;
    const auto observed=worker.acceptBackendReadback(receipt(false,knownOff));
    worker.desktopProviderAvailable();
    std::this_thread::sleep_for(milliseconds(ForegroundTransientGraceMs+75));
    const auto state=worker.state();
    need(pendingReads>=2&&starts==1&&!stops&&running!=knownOff,
        "unknown same-provider readback cannot stop JoyXoff while focus is unresolved");
    need(state.value("stateKnown",!knownOff)==knownOff&&!state.value("on",true)&&
        state.value("sequence",std::uint64_t{})>=observed.value("sequence",std::uint64_t{}),
        "preserving input does not override UNKNOWN or a confirmed OFF readback");
    phase=2;worker.foregroundChanged();
    need(until([&]{return worker.state().value("policyReason",std::string{})=="game_foreground";})&&
        !running&&starts==1&&stops==(knownOff?0u:1u),"confirmed game stops only the process still running");
}
static void testJoyWithoutReceiptDuringPendingFocus(bool alreadyRunning,bool enterGame){
    enum Phase{Pending,Desktop,Game};
    std::atomic<Phase> phase{Pending};
    std::atomic<unsigned> commands{0},stops{0};
    std::atomic<bool> running{alreadyRunning};
    Runtime worker;
    Deps deps;
    deps.observe=[&]{
        const auto current=phase.load();Context c;c.window=1;c.pid=2;
        c.foregroundPending=current==Pending;c.identityKnown=current!=Pending;
        c.desktop=current==Desktop;c.game=current==Game;
        return c;
    };
    deps.apply=[&](bool on,const auto& valid){
        if(valid()){++commands;if(!on)++stops;running=on;}
        return Json{{"ok",true},{"controlAllowed",true},{"stateKnown",true},{"on",running.load()},
            {"provider","ymcc"},{"backend","joyxoff"}};
    };
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{return !worker.state().value("pending",true);})&&
        !commands&&running==alreadyRunning,"an expired identity wait does not send JoyXoff an OFF command without a receipt");
    const auto pending=worker.state();
    need(!pending.value("stateKnown",true)&&!pending.value("backendReadbackFresh",true)&&
        pending.value("policyReason",std::string{})=="foreground_unconfirmed","unresolved Auto settles without inventing a provider readback");
    phase=enterGame?Game:Desktop;worker.foregroundChanged();
    need(until([&]{return worker.state().value("stateKnown",false);})&&commands==1&&
        stops==(enterGame?1u:0u)&&running!=enterGame,"the first settled identity still commands the correct JoyXoff state");
}
static void testJoySwitchWithOldYmccReceipt(bool enterGame){
    enum Phase { Builtin, Pending, Desktop, Game };
    std::atomic<Phase> phase{Builtin};
    std::atomic<bool> joyRunning{enterGame};
    std::atomic<unsigned> joyCommands{0},joyStops{0},releases{0};
    Runtime worker;
    Deps deps;
    deps.observe=[&]{
        const auto current=phase.load();Context c;c.window=1;c.pid=2;
        c.desktopOnly=current==Builtin;
        c.foregroundPending=current==Pending;c.identityKnown=current!=Pending;
        c.desktop=current==Builtin||current==Desktop;c.game=current==Game;
        return c;
    };
    deps.apply=[&](bool on,const auto& valid){
        if(!valid())return Json{{"ok",false}};
        const bool ymcc=phase.load()==Builtin;
        if(!ymcc){++joyCommands;if(!on)++joyStops;joyRunning=on;}
        return Json{{"ok",true},{"controlAllowed",true},{"stateKnown",true},{"on",ymcc?on:joyRunning.load()},
            {"provider","ymcc"},{"backend",ymcc?"ymcc":"joyxoff"}};
    };
    deps.release=[&]{++releases;return Json{{"ok",true},{"on",false}};};
    deps.retainConfirmedState=[&](const Json& result){
        return result.value("backend",std::string{})==(phase.load()==Builtin?"ymcc":"joyxoff");
    };
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{const auto before=worker.state();return before.value("on",false)&&
        before.value("backend",std::string{})=="ymcc";}),"YMCC publishes the old provider receipt before switching to JoyXoff");
    phase=Pending;
    const auto pending=worker.refresh();
    need(!joyCommands&&!releases&&joyRunning==enterGame&&
        pending.value("backend",std::string{})=="joyxoff"&&!pending.value("stateKnown",true)&&
        !pending.value("pending",true)&&pending.value("policyReason",std::string{})=="foreground_unconfirmed",
        "an old YMCC receipt does not issue a JoyXoff command while Auto identity is pending");
    phase=enterGame?Game:Desktop;worker.foregroundChanged();
    need(until([&]{const auto after=worker.state();return after.value("stateKnown",false)&&
        after.value("policyReason",std::string{})==(enterGame?"game_foreground":"desktop_foreground");})&&
        joyCommands==1&&joyStops==(enterGame?1u:0u)&&joyRunning!=enterGame&&!releases,
        "the first confirmed foreground commands the new provider exactly once after switching");
    worker.stop();
}
static void testExclusiveModeReadbackRace(bool leaveDesktop,bool changedOutput){
    Context base;
    base.desktopOnly=base.exclusiveDesktop=base.desktopDeckKnown=true;base.exclusiveInput=2;
    base.desktop=true;base.window=1;base.pid=2;base.created=3;base.identityKnown=true;
    std::atomic<bool> active{false},race{false};
    std::atomic<unsigned> starts{0},stops{0},releases{0},phase{0};
    Runtime worker;
    Deps deps;
    deps.observe=[&] {
        auto next=base;
        if(phase){next.window=4;next.foregroundPending=true;next.identityKnown=false;}
        if(phase>=2){next.game=next.identityKnown=true;next.foregroundPending=false;}
        return next;
    };
    deps.apply=[&](bool on,const auto& valid){
        if(!valid())return Json{{"ok",false}};
        const bool wasOn=active.exchange(on);
        if(on&&!wasOn)++starts;
        if(!on&&wasOn)++stops;
        auto result=Json{{"ok",true},{"on",on},{"backend","ymcc"},{"provider","ymcc"},
            {"stateKnown",true},{"controlAllowed",true}};
        if(on&&wasOn&&!changedOutput)result["exclusiveFeedUnchanged"]=true;
        if(on&&race.exchange(false)){
            phase=leaveDesktop?2:1;
            if(!leaveDesktop)worker.wake(); // supersede the readback while the new foreground is pending
        }
        return result;
    };
    deps.release=[&]{++releases;active=false;return Json{{"ok",true},{"on",false}};};
    worker.start(std::move(deps),Mode::On);
    need(until([&]{return worker.state().value("on",false);})&&starts==1,"manual On starts one exclusive feed");
    race=true;
    const auto result=worker.set(Mode::Auto);
    need(result.value("mode",std::string{})=="auto"&&!result.value("pending",true)&&
        !result.contains("exclusiveFeedUnchanged"),"the direct mode request settles without exposing the internal marker");
    if(changedOutput){
        need(releases==1,"a superseded enable without unchanged proof still withdraws output");
    }else if(leaveDesktop){
        need(!releases&&stops==1&&!active&&result.value("policyReason",std::string{})=="game_foreground",
            "Auto releases the same feed through the real focused-game decision");
    }else{
        need(!releases&&!stops&&starts==1&&active&&result.value("on",false)&&result.value("backendReadbackFresh",false),
            "unresolved foreground cannot undo an unchanged exclusive feed on a mode switch");
        need(!worker.set(Mode::Off).value("on",true)&&stops==1&&!active,"explicit Off still releases the retained feed");
    }
    worker.stop();
}
static void testExplicitOffDuringFocusChurn(bool joy){
    Context base;base.desktopOnly=!joy;base.exclusiveDesktop=true;base.exclusiveInput=2;
    base.window=1;base.pid=2;base.created=3;base.identityKnown=base.classificationKnown=base.desktop=true;
    std::atomic<bool> active{false},fail{true};
    std::atomic<unsigned> reads{0},attempts{0};
    std::atomic<std::uint64_t> tick{0};
    std::atomic<bool> offReceiptWithoutFocus{false};
    Runtime worker;
    Deps deps;
    deps.observe=[&]{
        auto c=base;
        if(worker.current()==Mode::Off){
            c.exclusiveInput=0;c.exclusiveDesktop=false;
            const auto read=++reads;
            c.window=100+read;
            if(read<=3)worker.foregroundChanged();
        }
        return c;
    };
    deps.apply=[&](bool on,const auto& valid){
        const bool ok=valid()&&(on||!fail.load());
        if(!on)++attempts;
        if(ok)active=on;
        return Json{{"ok",ok},{"on",active.load()},{"stateKnown",true},{"controlAllowed",true},
            {"provider","ymcc"},{"backend",joy?"joyxoff":"ymcc"}};
    };
    deps.now=[&]{return std::chrono::steady_clock::time_point{std::chrono::milliseconds(tick.load())};};
    deps.publish=[&](const Json& receipt){
        if(receipt.value("mode",std::string{})=="off"&&receipt.value("backendReadbackFresh",false)&&
           receipt.value("ok",false)&&!receipt.value("on",true))
            offReceiptWithoutFocus=receipt.value("foregroundWindow",std::string{})=="0";
    };
    deps.retainConfirmedState=[](const Json&){return true;};
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{return worker.state().value("on",false);})&&active,"desktop starts before explicit Off");
    worker.request(Mode::Off);
    need(until([&]{return worker.state().value("policyReason",std::string{})=="manual_off";})&&attempts==1&&active,
        "explicit Off reaches the current provider during focus churn");
    tick=999;const auto before=reads.load();worker.desktopProviderAvailable();
    need(until([&]{return reads>before;})&&attempts==1,"explicit Off focus churn does not accelerate release retry");
    tick=1000;fail=false;worker.desktopProviderAvailable();
    need(until([&]{return !worker.state().value("on",true);})&&attempts==2&&!active,
        "explicit Off retry settles even while focus keeps changing");
    need(until([&]{return offReceiptWithoutFocus.load();}),"focus-unstable Off cannot authorize a same-window cue");
    auto next=base;next.window=3;
    need(sameExplicitOffRoute(base,next),"Ordinary window change retains the explicit Off route");
    next.steam=true;need(!sameExplicitOffRoute(base,next),"Steam takeover invalidates ordinary Off dispatch");
    next=base;next.desktopOnly=!base.desktopOnly;
    need(!sameExplicitOffRoute(base,next),"Provider switch invalidates old Off dispatch");
    next=base;next.virtualController=true;
    need(!sameExplicitOffRoute(base,next),"Virtual takeover invalidates ordinary Off dispatch");
    next.virtualStopPending=2;auto older=next;older.virtualStopPending=1;
    need(!sameExplicitOffRoute(older,next),"Old virtual stop cannot settle a new owner");
}
static void testDesktopProviderGameBoundary(){
    for(const bool desktopOnly:{false,true})for(const bool exclusive:{false,true}){
        Context desktop;desktop.window=1;desktop.pid=2;desktop.created=3;
        desktop.identityKnown=desktop.classificationKnown=desktop.desktop=true;
        desktop.desktopOnly=desktopOnly;desktop.exclusiveDesktop=exclusive;desktop.exclusiveInput=exclusive?2:0;
        desktop.customRule=1;
        for(const auto mode:{Mode::Auto,Mode::On}){
            need(decide(mode,desktop).on,"ordinary whitelisted desktop still starts");
            auto blocked=desktop;blocked.game=true;
            need(decide(mode,blocked).on==(mode==Mode::On),"a confirmed foreground game stops Auto only");
            blocked=desktop;blocked.emulator=true;
            need(decide(mode,blocked).on==(desktopOnly||mode==Mode::On),"an emulator alone is not a YMCC foreground game verdict");
            blocked=desktop;blocked.gameLibrary=true;
            need(!decide(mode,blocked).on,"a confirmed platform pauses both modes");
            auto folder=blocked;folder.explorer=true;folder.game=true;
            if(desktopOnly)need(decide(mode,folder).on,"a verified Explorer window is not a platform or game");
            blocked.identityKnown=false;
            if(desktopOnly||mode==Mode::On)need(decide(mode,blocked).on,"unconfirmed platform does not pause input");
            blocked=desktop;blocked.physicalDeck=true;
            need(!decide(mode,blocked).on,"physical Steam Deck cannot fall through to the compatibility provider");
            blocked=desktop;blocked.powerReady=false;
            need(!decide(mode,blocked).on,"sleep cannot fall through to the compatibility provider");
            blocked=desktop;blocked.ymcc=true;
            need(!decide(mode,blocked).on,"YMCC summon takes precedence over a mouse whitelist");
        }
    }
}
// ROG PID 3332: window 1835156 was granted Auto during the asynchronous
// read, then stopped 5 ms later (47 ms on resume) for the same foreground.
static void testSharedDesktopColdIdentity(){
    enum Phase{Paused,Pending,Game,Library,Desktop,Resume,Virtual,ReplaceDuringStart};
    std::atomic<Phase> phase{Paused};
    std::atomic<unsigned> starts{0},stops{0},pendingReads{0};
    Runtime worker;
    Deps deps;
    deps.observe=[&]{
        const auto current=phase.load();
        Context c;c.desktopOnly=true;c.window=1835156;c.pid=8508;
        if(current==ReplaceDuringStart){
            c.window=7;c.pid=9;c.desktop=c.identityKnown=true;
            phase=Pending; // new HWND arrives between decision and provider revalidation
            return c;
        }
        c.ymcc=current==Paused;c.virtualController=current==Virtual;
        c.powerReady=current!=Resume;
        c.foregroundPending=current==Pending;
        if(c.foregroundPending)++pendingReads;
        c.identityKnown=!c.foregroundPending;c.desktop=current==Desktop;
        c.created=c.identityKnown?123:0;
        c.game=current==Game;c.gameLibrary=current==Library;
        return c;
    };
    deps.apply=[&](bool on,const auto& valid){
        const bool ok=valid();
        if(ok)++(on?starts:stops);
        return Json{{"ok",ok},{"stateKnown",true},{"controlAllowed",true},{"on",ok&&on},{"backend","ymcc"}};
    };
    deps.retainConfirmedState=[](const Json&){return true;};
    worker.start(std::move(deps),Mode::Auto);
    const auto settled=[&](const char* reason){
        return until([&]{return worker.state().value("policyReason",std::string{})==reason;});
    };
    need(settled("ymcc_foreground_paused"),"shared Auto begins paused");
    const auto unresolved=[&]{
        const auto before=pendingReads.load();
        phase=Pending;worker.foregroundChanged();
        need(until([&]{return pendingReads>before;}),"shared foreground read requested");
    };
    for(auto next:{Library,Game}){
        unresolved();
        std::this_thread::sleep_for(std::chrono::milliseconds(next==Library?19:47));
        phase=next;worker.desktopProviderAvailable();
        need(settled(next==Library?"game_library_foreground":"game_foreground")&&starts==0,
            "shared Auto must not start before a platform or game identity arrives");
        phase=Resume;worker.foregroundChanged();
        need(settled("power_not_ready"),"resume clears shared focus hold");
    }
    const auto beforeRace=pendingReads.load();
    phase=ReplaceDuringStart;worker.foregroundChanged();
    need(until([&]{return pendingReads>beforeRace;}),"provider preflight observes replacement window");
    std::this_thread::sleep_for(std::chrono::milliseconds(15));
    phase=Game;worker.desktopProviderAvailable();
    need(settled("game_foreground")&&!starts,"replacement foreground cannot borrow previous desktop admission");
    unresolved();phase=Virtual;worker.foregroundChanged();
    need(settled("desktop_virtual_controller_active")&&!starts,"virtual takeover preempts pending shared start");
    unresolved();phase=Desktop;worker.desktopProviderAvailable();
    need(settled("desktop_foreground")&&starts==1,"Explorer starts from identity completion");
    const auto closed=stops.load();
    unresolved();
    need(until([&]{return worker.state().value("foregroundCreated",std::string{})=="0";})&&
        stops==closed&&starts==1,"unresolved shared focus does not restart the active feed");
    phase=Paused;worker.foregroundChanged();
    need(settled("ymcc_foreground_paused"),"new pause after active feed");
    unresolved();
    need(worker.set(Mode::On).value("on",false)&&starts==2,"manual selection bypasses shared Auto wait");
    phase=Paused;worker.set(Mode::Auto);
    const auto mark=std::chrono::steady_clock::now();
    unresolved();
    const auto readsAtWait=pendingReads.load();
    need(until([&]{return starts==3;})&&std::chrono::steady_clock::now()-mark>=
        std::chrono::milliseconds(ForegroundTransientGraceMs-10),"unreadable shared app falls back after bounded grace");
    need(pendingReads<=readsAtWait+5,"pending wait does not poll the foreground");
    worker.stop();
}
static void testYmccKeepsUnresolvedForeground(){
    Runtime worker;
    Context desktop;desktop.desktopOnly=true;desktop.exclusiveDesktop=true;desktop.exclusiveInput=2;
    desktop.window=1;desktop.pid=42;desktop.identityKnown=true;desktop.desktop=true;desktop.gameRunning=true;
    std::atomic<unsigned> scene{0},starts{0},stops{0};
    Deps deps;
    deps.observe=[&]{
        auto c=desktop;
        const auto phase=scene.load();
        if(phase==1){c.window=0;c.pid=0;c.desktop=false;c.identityKnown=false;c.foregroundPending=true;}
        if(phase==2){c.window=17;c.pid=72;c.game=true;}
        return c;
    };
    deps.apply=[&](bool on,const auto& current){
        need(current(),"provider ownership is current");
        if(on)++starts;else ++stops;
        return json{{"ok",true},{"stateKnown",true},{"controlAllowed",true},{"on",on},{"backend","ymcc"}};
    };
    deps.retainConfirmedState=[](const Json&){return true;};
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{return worker.state().value("on",false);}),"background game cannot block Explorer");
    scene=1;worker.foregroundChanged();
    need(until([&]{return worker.state().value("foregroundWindow",std::string{})=="0";}),"unresolved window observed");
    std::this_thread::sleep_for(std::chrono::milliseconds(ForegroundTransientGraceMs+50));
    need(starts==1&&!stops&&worker.state().value("on",false),"only a recognized foreground game can stop YMCC Auto");
    scene=2;worker.foregroundChanged();
    need(until([&]{return stops==1&&!worker.state().value("on",true);}),"same identified game now in foreground stops Auto");
    need(worker.set(Mode::On).value("on",false),"manual On re-enables over a recognized game");
    worker.stop();
}
static Context observation(bool steam){
    Context value;
    const auto view=g_desktopMouseTakeover.view();
    value.steam=steam;value.virtualController=view.owned();
    value.virtualStopPending=view.pending()?view.owner():0;
    return value;
}
static void testRefreshReadback(){
    need(nativeDesktopMouseCompleteRefreshLocked()&&configReads==0,"ordinary isolation has no extra read");
    const auto reset=[](bool joy=true){
        auto request=std::make_shared<NativeDesktopMouseRequest>();
        if(joy)request->reader=L"JoyXoff.exe";
        g_msiNativeForegroundLease={request,{"HID","XUSB"},{}};
        testTick=900;g_desktopRefreshProofDue=0;
        g_nativeDesktopMouseRefreshed.store({});
        observedConfig={};snapshotOk=ownerCurrent=true;retireDuringSnapshot=removePathAfterRead=false;
        topologyComplete=true;restorePathAfterRead=settleTopologyDuringInventory=false;
        lateNotices=leafPlanReads=noticesDuringLeafPlan=0;
        reserveOk=markOk=hideOk=queueOk=true;movedRoot=retireDuringReserve=alternateXusb=g_sleepPowerDispatch.pending=false;
        moveDuringReserve=loseDuringReserve=locationMissing=expireDuringReserve=false;
        secondLeaf.clear();lateActions.clear();refreshedTargets.clear();g_msiNativeForegroundCyclePending=false;
        restoreCalls=configReads=0;restoreReason.clear();newLeaf.clear();
        return request;
    };
    const auto reject=[&](const char* reason,unsigned reads){
        need(!nativeDesktopMouseCompleteRefreshLocked()&&!g_nativeDesktopMouseRefreshed.load()&&
            !g_msiNativeForegroundLease.desktopMouse->refreshedAt.load()&&restoreCalls==1&&
            restoreReason==reason&&configReads==reads,reason);
    };
    auto request=reset();
    need(nativeDesktopMouseCompleteRefreshLocked()&&configReads==1&&restoreCalls==0&&
        g_nativeDesktopMouseRefreshed.load()==request&&request->refreshedAt==900&&request->input==0,
        "verified config publishes refresh without admitting a controller sample");
    reset(false);observedConfig.applications={L"YMCC.exe"};
    need(nativeDesktopMouseCompleteRefreshLocked(),"YMCC does not require a JoyXoff exemption");
    reset();observedConfig.applications={L"YMCC.exe",L"JoyXoff.exe.other"};reject("desktop-refresh-reader-not-exempt",1);
    reset();observedConfig.applications={L"JoyXoff.exe"};reject("desktop-refresh-reader-not-exempt",1);
    reset();observedConfig.hidden={L"HID"};reject("desktop-refresh-path-not-hidden",1);
    reset();observedConfig.cloaking=false;reject("desktop-refresh-filter-not-active",1);
    reset();observedConfig.inverseRaw="on";reject("desktop-refresh-filter-not-active",1);
    reset();snapshotOk=false;reject("desktop-refresh-visibility-unverified",1);
    reset();observedConfig.valid=false;reject("desktop-refresh-visibility-unverified",1);
    reset();ownerCurrent=false;reject("desktop-refresh-owner-retired",0);
    reset();retireDuringSnapshot=true;reject("desktop-refresh-owner-retired",1);
    const auto deferred=[&](unsigned reads){
        need(!nativeDesktopMouseCompleteRefreshLocked() && !g_nativeDesktopMouseRefreshed.load() && !restoreCalls &&
            configReads==reads && g_desktopRefreshProofDue>testTick && refreshedTargets.empty(),
            "unstable or incomplete proof waits without output, return, or a second refresh");
    };
    const auto due=[] {testTick=g_desktopRefreshProofDue.load();nativeDesktopMouseWakeRefreshProof();};
    request=reset(false);topologyComplete=false;deferred(1);
    const auto originalDue=g_desktopRefreshProofDue.load();
    deferred(1); // plain lifecycle work before the deadline must not read again
    noteTopology(*request);g_sleepPowerDispatch.pending=true;deferred(1);
    g_sleepPowerDispatch.pending=false;deferred(1);
    noteTopology(*request);deferred(1);
    need(g_desktopRefreshProofDue==originalDue && g_msiNativeForegroundLease.desktopRefreshProofRetries==1 && lateActions.empty(),
        "an inconclusive early read spends no timed retry and does not spin on later events");
    topologyComplete=true;due();
    need(nativeDesktopMouseCompleteRefreshLocked() && configReads==2 && g_nativeDesktopMouseRefreshed.load()==request,
        "the original retry deadline still completes proof after an inconclusive notice");

    request=reset(false);topologyComplete=false;deferred(1);
    due();deferred(1);due();deferred(1);due();
    reject("desktop-refresh-topology-unverified",1);
    need(leafPlanReads==4 && !g_desktopRefreshProofDue && refreshedTargets.empty(),
        "incomplete topology wastes no visibility read during its original three timed retries");

    for(const bool joy:{false,true}){
        request=reset(joy);topologyComplete=false;
        const auto started=testTick;
        deferred(1);due();deferred(1);due();deferred(1);
        const auto finalDue=g_desktopRefreshProofDue.load();
        need(testTick==started+360&&g_msiNativeForegroundLease.desktopRefreshProofDeadline==started+1500,
            "the first two proof retry times are unchanged");
        if(joy){
            need(finalDue==started+540,"JoyXoff retains the original final proof time");
            due();reject("desktop-refresh-topology-unverified",1);
        }else{
            // Reproduce a topology that settles only after the old tight retry burst.
            if(finalDue>started+980){
                testTick=started+980;topologyComplete=true;
                deferred(1);
                need(leafPlanReads==3,"ordinary worker activity cannot bring the last proof read forward");
            }
            due();
            topologyComplete=testTick>=started+980;
            const bool proved=nativeDesktopMouseCompleteRefreshLocked();
            need(proved && testTick==started+1100 && configReads==2 &&
                leafPlanReads==4 && !restoreCalls && !g_desktopRefreshProofDue &&
                g_nativeDesktopMouseRefreshed.load()==request && request->input==0 && refreshedTargets.empty(),
                "Win5 accepts late topology within the existing proof deadline without another retry or refresh");
        }
    }

    request=reset(false);topologyComplete=false;
    testTick=request->started+NativeDesktopMouseRequest::kStartupTimeoutMs-650;
    const auto nearExpiry=testTick;
    deferred(1);due();deferred(1);due();deferred(1);due();
    need(testTick==nearExpiry+540,"the final proof cannot be pushed past the startup budget");
    topologyComplete=true;
    need(nativeDesktopMouseCompleteRefreshLocked() && leafPlanReads==4 && g_nativeDesktopMouseRefreshed.load()==request &&
        !restoreCalls && request->input==0,"a same-route proof just before startup expiry still succeeds");

    // Replay late admission after the virtual-controller verification wait.
    for(const bool joy:{false,true}){
        request=reset(joy);topologyComplete=false;
        request->power=currentPowerGeneration();request->suspend=g_sharedPowerSuspendSerial.load();
        request->visibilityStarted=true;
        useStartupClock=true;
        testTick=request->started+NativeDesktopMouseRequest::kStartupTimeoutMs-8;
        const auto proofStarted=testTick;
        deferred(1);due();
        if(joy){
            reject("desktop-refresh-owner-retired",1);
        }else{
            deferred(1);due();deferred(1);due();
            topologyComplete=true;
            need(testTick==proofStarted+1100 && nativeDesktopMouseCompleteRefreshLocked() &&
                configReads==2 && leafPlanReads==4 && request->input==0 && !restoreCalls &&
                g_nativeDesktopMouseRefreshed.load()==request && refreshedTargets.empty(),
                "late Win5 admission completes the existing proof without another refresh or extra proof reads");
            const auto serial=g_sharedPowerSuspendSerial.fetch_add(1);
            need(!actualDesktopMouseRequestCurrent(*request),"a new suspend invalidates the extended request");
            g_sharedPowerSuspendSerial.store(serial);
            auto successor=NativeDesktopMouseRequest{};
            successor.power=request->power;successor.suspend=request->suspend;successor.started=request->started;
            need(!actualDesktopMouseRequestCurrent(successor),"a successor cannot inherit the previous proof window");
            testTick=proofStarted+1500;
            need(!actualDesktopMouseRequestCurrent(*request),"the existing proof window cannot renew the request deadline");
        }
        useStartupClock=false;
    }

    request=reset(false);topologyComplete=false;deferred(1);
    observedConfig.cloaking=false;
    due();deferred(1);
    topologyComplete=true;due();reject("desktop-refresh-filter-not-active",2);

    request=reset(false);topologyComplete=false;deferred(1);
    topologyComplete=true;newLeaf="HID-new";noteTopology(*request);
    need(!nativeDesktopMouseCompleteRefreshLocked() && configReads==2 && !restoreCalls && !g_desktopRefreshProofDue &&
        !g_nativeDesktopMouseRefreshed.load() && request->input==0 && refreshedTargets.empty() &&
        lateActions==std::vector<std::string>{"reserve:XUSB:HID-new","mark:HID-new","hide:HID-new","queue:msi-native-foreground"},
        "a current topology event starts the exact late HID refresh before the timer without offering input");

    request=reset(false);topologyComplete=false;deferred(1);
    topologyComplete=true;newLeaf="HID-new";noteTopology(*request);noticesDuringLeafPlan=1;
    deferred(2);need(lateActions.empty(),"a notice during the early inventory cannot authorize a hide");
    due();need(!nativeDesktopMouseCompleteRefreshLocked() && !restoreCalls && configReads==3 &&
        g_msiNativeForegroundLease.refreshSeriesActive,"only the timed proof can now queue the late HID refresh");

    request=reset(false);newLeaf="HID-new";noticesDuringLeafPlan=2;
    deferred(2);
    need(request->topologyNotice==2 && request->topologyDirty && lateActions.empty(),
        "the second inventory must not hide a leaf superseded by a notice");
    need(!nativeDesktopMouseCompleteRefreshLocked() && configReads==3 && !restoreCalls && !g_desktopRefreshProofDue &&
        !g_nativeDesktopMouseRefreshed.load() && request->input==0 && refreshedTargets.empty() &&
        lateActions==std::vector<std::string>{"reserve:XUSB:HID-new","mark:HID-new","hide:HID-new","queue:msi-native-foreground"},
        "the queued notice during the last inventory can start the exact late HID refresh before the timer");

    request=reset(false);topologyComplete=false;deferred(1);
    topologyComplete=true;newLeaf="HID-new";noteTopology(*request);movedRoot=true;
    deferred(2);need(lateActions.empty(),"an early mismatched root cannot write or cancel the original retry");
    due();reject("desktop-refresh-new-game-interface",3);

    request=reset(false);topologyComplete=false;deferred(1);
    topologyComplete=true;newLeaf="HID-new";noteTopology(*request);hideOk=false;
    reject("desktop-refresh-new-game-interface",2);
    need(!g_desktopRefreshProofDue && lateActions==std::vector<std::string>{"reserve:XUSB:HID-new","mark:HID-new","hide:HID-new"},
        "an early attempted write failure returns the reserved lease instead of waiting");

    request=reset(false);topologyComplete=false;deferred(1);
    topologyComplete=true;noteTopology(*request);
    need(nativeDesktopMouseCompleteRefreshLocked() && configReads==2 && !restoreCalls && !g_desktopRefreshProofDue &&
        g_nativeDesktopMouseRefreshed.load()==request && request->input==0 && request->topologyChecked==1,
        "a complete same-root proof can finish early but still requires a fresh canonical sample");
    for(const bool joy:{false,true}){
        request=reset(joy);newLeaf="HID-new";
        need(!nativeDesktopMouseCompleteRefreshLocked()&&!restoreCalls&&!g_nativeDesktopMouseRefreshed.load(),
            "first same-root HID replacement is refreshed before admitting desktop output");
        auto& lease=g_msiNativeForegroundLease;
        need(lateActions==std::vector<std::string>{"reserve:XUSB:HID-new","mark:HID-new","hide:HID-new","queue:msi-native-foreground"}
            &&lease.owned==std::vector<std::wstring>{L"HID-new"},"late hide uses the original durable owner in order");
        need(lease.refreshSeriesActive&&lease.nextRefreshTarget==2&&lease.refreshTargets.size()==3&&
            !lease.refreshTargets[2].xusb&&lease.refreshTargets[2].source.deviceInstanceId=="HID-new",
            "append one HID refresh without revisiting the USB root");
        if(joy)noteTopology(*request); // benign queue-time notification
        need(nativeForegroundRefreshLocked(false)==1&&lease.nextRefreshTarget==3&&lease.refreshSeriesActive&&
            g_msiNativeForegroundCyclePending&&refreshedTargets==std::vector<std::string>{"hide:hid:HID-new"},
            "the production refresh series launches just the late HID helper");
        need(nativeForegroundRefreshLocked(false)==1&&refreshedTargets.size()==1&&!g_nativeDesktopMouseRefreshed.load(),
            "pending helper does not relaunch or admit output");
        g_msiNativeForegroundCyclePending=false;lease.cycleAccepted=true;
        need(nativeForegroundRefreshLocked(false)==0&&!lease.refreshSeriesActive&&refreshedTargets.size()==1,
            "terminal helper completes the same appended series");
        if(joy){newLeaf="HID-replaced-again";configReads=0;reject("desktop-refresh-new-game-interface",1);}
        else need(nativeDesktopMouseCompleteRefreshLocked()&&g_nativeDesktopMouseRefreshed.load()==request&&
            !restoreCalls&&lease.desktopHiddenTargets.back()=="HID-new", "final readback admits fresh samples only after the extra refresh");
        need(lateActions.size()==4,"one lease cannot spend a second late hide");
    }
    request=reset();newLeaf="HID-new";secondLeaf="HID-also-new";reject("desktop-refresh-new-game-interface",1);
    need(lateActions.empty(),"multiple new interfaces cannot add a late hide");
    request=reset();newLeaf="HID-new";alternateXusb=true;reject("desktop-refresh-new-game-interface",1);
    need(lateActions.empty(),"a changed XUSB route cannot add a late hide");
    request=reset();newLeaf="HID-new";movedRoot=true;reject("desktop-refresh-new-game-interface",1);
    need(lateActions.empty(),"changed physical location cannot add a late hide");
    request=reset();newLeaf="HID-new";g_sleepPowerDispatch.pending=true;reject("desktop-refresh-owner-retired",0);
    need(lateActions.empty(),"sleep admission preempts the late hide");
    request=reset();newLeaf="HID-new";retireDuringReserve=true;reject("desktop-refresh-new-game-interface",1);
    need(lateActions==std::vector<std::string>{"reserve:XUSB:HID-new"},"retired owner never dispatches a late hide");
    for(int outcome=0;outcome<3;++outcome){
        request=reset(false);topologyComplete=false;deferred(1);
        due();topologyComplete=true;newLeaf="HID-new";
        moveDuringReserve=outcome==0;loseDuringReserve=outcome==1;expireDuringReserve=outcome==2;
        need(!nativeDesktopMouseCompleteRefreshLocked() && restoreCalls==1 && configReads==2 &&
            lateActions==std::vector<std::string>{"queue:msi-native-foreground","reserve:XUSB:HID-new"} &&
            !g_nativeDesktopMouseRefreshed.load() && g_msiNativeForegroundLease.owned.empty() &&
            refreshedTargets.empty() && !g_desktopRefreshProofDue,
            outcome==0?"late HID never issues a hide when location changes during reservation":
            outcome==1?"late HID never issues a hide when location is lost during reservation":
                       "late HID reservation cannot outlive the original proof deadline");
    }
    request=reset();newLeaf="HID-new";reserveOk=false;reject("desktop-refresh-new-game-interface",1);
    need(lateActions.size()==1&&g_msiNativeForegroundLease.owned.empty(),"failed reservation never issues a hide");
    request=reset();newLeaf="HID-new";markOk=false;reject("desktop-refresh-new-game-interface",1);
    need(lateActions.size()==2&&g_msiNativeForegroundLease.owned.empty(),"failed issue record never issues a hide");
    request=reset();newLeaf="HID-new";hideOk=false;reject("desktop-refresh-new-game-interface",1);
    need(lateActions.size()==3&&g_msiNativeForegroundLease.owned.size()==1,"possible write remains owned on hide failure");
    request=reset();newLeaf="HID-new";queueOk=false;reject("desktop-refresh-new-game-interface",1);
    need(lateActions.size()==4&&g_msiNativeForegroundLease.owned==std::vector<std::wstring>{L"HID-new"},
        "queue rejection returns the issued late hide");
    request=reset();newLeaf="HID-new";
    need(!nativeDesktopMouseCompleteRefreshLocked()&&!restoreCalls,"late HID refresh queues before next topology change");
    secondLeaf="HID-also-new";noteTopology(*request);
    need(nativeForegroundRefreshLocked(false)==2&&refreshedTargets.empty()&&!g_nativeDesktopMouseRefreshed.load()&&
        g_msiNativeForegroundLease.owned==std::vector<std::wstring>{L"HID-new"},
        "uncovered interface before queue drain rejects forward refresh and retains return ownership");
    for(const int outcome:{0,1,2,3,4,5}){
        request=reset(false);newLeaf="HID-new";
        need(!nativeDesktopMouseCompleteRefreshLocked()&&!restoreCalls,"Win5 late helper was queued but not issued");
        if(outcome==5){noteTopology(*request);noticesDuringLeafPlan=2;}
        else{request->topologyDirty=true;topologyComplete=false;}
        auto& lease=g_msiNativeForegroundLease;
        const auto reads=leafPlanReads;
        need(nativeForegroundRefreshLocked(false)==1&&g_desktopRefreshProofDue>testTick&&
            lease.refreshSeriesActive&&lease.nextRefreshTarget==2&&refreshedTargets.empty()&&!g_nativeDesktopMouseRefreshed.load()&&leafPlanReads==reads+1,
            "unproved Win5 late admission allows one scheduled topology recheck before giving up the lease");
        const auto tick=testTick,dueTick=g_desktopRefreshProofDue.exchange(0);
        need(nativeForegroundRefreshLocked(false)==1&&refreshedTargets.empty()&&leafPlanReads==reads+1,
            "ordinary wakes cannot accelerate the lease deadline even without the shared hint");
        g_desktopRefreshProofDue=dueTick;
        if(outcome!=1)topologyComplete=true;
        if(outcome==2)secondLeaf="HID-uncovered";
        if(outcome==3)ownerCurrent=false;
        if(outcome==4){
            g_sleepPowerDispatch.pending=true;testTick=dueTick;
            nativeDesktopMouseWakeRefreshProof();
            need(g_desktopRefreshProofDue==dueTick&&
                nativeForegroundRefreshLocked(false)==MsiNativeForegroundLease::kPowerDeferred&&
                refreshedTargets.empty()&&leafPlanReads==reads+1,"suspend cannot wake or dispatch the delayed helper");
            testTick=tick;
            continue;
        }
        due();
        if(outcome==0){
            need(nativeForegroundRefreshLocked(false)==1&&refreshedTargets==std::vector<std::string>{"hide:hid:HID-new"}&&
                g_msiNativeForegroundCyclePending&&!g_nativeDesktopMouseRefreshed.load()&&leafPlanReads==reads+2,
                "only the proved late HID starts; original HID and XUSB are not replayed");
        }else need(nativeForegroundRefreshLocked(false)==2&&refreshedTargets.empty()&&g_desktopRefreshProofDue==0,
            "failed recheck or lost ownership cannot start the helper or ask for another retry");
    }
    request=reset();newLeaf="HID-new";
    need(!nativeDesktopMouseCompleteRefreshLocked()&&!restoreCalls&&nativeForegroundRefreshLocked(false)==1,
        "failed-helper case starts the deferred HID refresh");
    g_msiNativeForegroundCyclePending=false;
    need(nativeForegroundRefreshLocked(false)==2&&!g_nativeDesktopMouseRefreshed.load()&&refreshedTargets.size()==1,
        "failed helper cannot settle the series or replay the USB root");
    request=reset();newLeaf="HID-new";observedConfig.hidden.push_back(L"HID-new");
    need(!nativeDesktopMouseCompleteRefreshLocked()&&!restoreCalls&&g_msiNativeForegroundLease.owned.empty()&&
        lateActions==std::vector<std::string>{"reserve:XUSB:HID-new","queue:msi-native-foreground"},
        "an inherited hidden leaf is refreshed without adopting its visibility");
    for(const bool joy:{false,true}){
        request=reset(joy);observedConfig.hidden={L"HID"};restorePathAfterRead=true;lateNotices=1;
        need(nativeDesktopMouseCompleteRefreshLocked()&&configReads==2&&!restoreCalls&&
            g_nativeDesktopMouseRefreshed.load()==request&&request->topologyChecked==1,
            "a superseded negative startup filter read does not return the lease");
        request=reset(joy);topologyComplete=false;settleTopologyDuringInventory=true;
        need(nativeDesktopMouseCompleteRefreshLocked()&&configReads==2&&!restoreCalls&&
            g_nativeDesktopMouseRefreshed.load()==request&&request->topologyChecked==1,
            "a superseded incomplete startup inventory does not return the lease");
        request=reset(joy);observedConfig.hidden={L"HID"};lateNotices=1;
        reject("desktop-refresh-path-not-hidden",2);
        request=reset(joy);observedConfig.hidden={L"HID"};lateNotices=3;
        deferred(2);
        lateNotices=0;due();reject("desktop-refresh-path-not-hidden",3);
        request=reset(joy);observedConfig.hidden={L"HID"};restorePathAfterRead=true;
        reject("desktop-refresh-path-not-hidden",1);
        request=reset(joy);request->topologyDirty=true;lateNotices=1;removePathAfterRead=true;
        reject("desktop-refresh-path-not-hidden",2);
        request=reset(joy);lateNotices=1;
        need(nativeDesktopMouseCompleteRefreshLocked()&&configReads==2&&!request->topologyDirty&&
             g_nativeDesktopMouseRefreshed.load()==request&&!restoreCalls&&request->topologyChecked==1,
             "one late device notice is rechecked before either provider receives a refresh fence");
        request=reset(joy);lateNotices=3;deferred(2);deferred(3);deferred(3);
        nativeDesktopMouseWakeRefreshProof();
        need(lateActions.empty(),"early device notices cannot spin the worker");
        due();nativeDesktopMouseWakeRefreshProof();
        need(lateActions==std::vector<std::string>{"queue:msi-native-foreground"},"one existing lifecycle wake per due check");
        need(nativeDesktopMouseCompleteRefreshLocked() && configReads==4 && g_nativeDesktopMouseRefreshed.load()==request &&
            request->topologyChecked==3 && request->input==0 && refreshedTargets.empty(),"late device-notice burst settles without replaying the helper");
        request=reset(joy);topologyComplete=false;deferred(1);
        testTick=g_desktopRefreshProofDue.load();g_sleepPowerDispatch.pending=true;nativeDesktopMouseWakeRefreshProof();
        need(lateActions.empty()&&g_desktopRefreshProofDue==testTick,"sleep suppresses the proof wake");
        g_sleepPowerDispatch.pending=false;topologyComplete=true;due();
        need(nativeDesktopMouseCompleteRefreshLocked() && configReads==2 && g_nativeDesktopMouseRefreshed.load()==request &&
            refreshedTargets.empty(),"incomplete enumeration recovers on the same lease after a delayed read");
        request=reset(joy);lateNotices=10;deferred(2);due();deferred(3);due();deferred(4);due();
        reject("desktop-refresh-topology-unstable",5);
        need(refreshReturnCause==(joy?NativeDesktopReturn::Normal:NativeDesktopReturn::StartupTopologyUnsettled),
            "exhausted transient topology proof offers one built-in startup retry after verified return");
        need(g_desktopRefreshProofDue==0 && refreshedTargets.empty(),"device storm consumes only three delayed reads");
        request=reset(joy);topologyComplete=false;deferred(1);
        testTick=g_msiNativeForegroundLease.desktopRefreshProofDeadline;
        reject("desktop-refresh-topology-timeout",1);
        request=reset(joy);topologyComplete=false;deferred(1);due();ownerCurrent=false;
        reject("desktop-refresh-owner-retired",1);
    }
    testTick=900;lateNotices=0;
}
static void testMissingSourceRetry(){
    NativeDesktopMouseRequest request;
    ownerCurrent=true;queueOk=true;lateActions.clear();g_sleepPowerDispatch.pending=false;
    g_desktopRefreshProofDue=0;testTick=1000;
    need(!nativeDesktopMouseRetryMissingSourceLocked(request,testTick),"an unscheduled request cannot spend the settle retry");
    nativeDesktopMouseScheduleMissingSourceRetryLocked(request,testTick);
    nativeDesktopMouseScheduleMissingSourceRetryLocked(request,1200);
    testTick=1449;nativeDesktopMouseWakeRefreshProof();
    need(request.sourceRetryDue==1450&&g_desktopRefreshProofDue==1450&&lateActions.empty()&&
        !nativeDesktopMouseRetryMissingSourceLocked(request,testTick),"one settle deadline survives extra wakes without polling");
    testTick=1450;g_sleepPowerDispatch.pending=true;nativeDesktopMouseWakeRefreshProof();
    need(lateActions.empty()&&!nativeDesktopMouseRetryMissingSourceLocked(request,testTick),"sleep fences the scheduled metadata read");
    g_sleepPowerDispatch.pending=false;ownerCurrent=false;
    need(!nativeDesktopMouseRetryMissingSourceLocked(request,testTick),"a retired source request cannot reacquire");
    ownerCurrent=true;request.input=NativeDesktopMouseRequest::kOutputClaimed;
    need(!nativeDesktopMouseRetryMissingSourceLocked(request,testTick),"a running provider cannot re-enter acquisition");
    request.input=0;queueOk=false;nativeDesktopMouseWakeRefreshProof();
    need(g_desktopRefreshProofDue==1450&&request.sourceRetryDue==1450&&!request.sourceRetrySpent&&request.input==0&&
        lateActions==std::vector<std::string>{"queue:msi-native-foreground"},
        "a failed queue submission preserves the original wake and cannot spend the retry");
    queueOk=true;lateActions.clear();nativeDesktopMouseWakeRefreshProof();nativeDesktopMouseWakeRefreshProof();
    need(g_desktopRefreshProofDue==0&&lateActions==std::vector<std::string>{"queue:msi-native-foreground"},
        "existing proof wake queues one lifecycle read");
    need(nativeDesktopMouseRetryMissingSourceLocked(request,testTick)&&request.input==0&&
        !nativeDesktopMouseRetryMissingSourceLocked(request,testTick),"settle retry never claims output or retries twice");
    nativeDesktopMouseScheduleMissingSourceRetryLocked(request,testTick+450);
    need(!g_desktopRefreshProofDue,"failed retry cannot schedule another deadline");
    NativeDesktopMouseRequest rawInputWon;
    rawInputWon.sourceRetrySpent=true; // the existing Raw Input path consumed the same permit
    nativeDesktopMouseScheduleMissingSourceRetryLocked(rawInputWon,testTick);
    need(!rawInputWon.sourceRetryDue&&!nativeDesktopMouseRetryMissingSourceLocked(rawInputWon,testTick+450),
        "Raw Input and the settle fallback share one permit");
    lateActions.clear();
}
static void testLiveFilterReadback(){
    const auto setup=[](bool joy=true){
        auto request=std::make_shared<NativeDesktopMouseRequest>();
        if(joy)request->reader=L"JoyXoff.exe";
        request->input=2;
        g_msiNativeForegroundLease={request,{"HID","XUSB"},{}};
        observedConfig={};snapshotOk=ownerCurrent=true;retireDuringSnapshot=sourceFailed=false;
        restoreCalls=configReads=0;restoreReason.clear();newLeaf.clear();topologyComplete=true;
        return request;
    };
    // Win5 7532: input was already claimed 127 ms after refresh when
    // the existing device notification could no longer enumerate the root.
    const auto savedTick=testTick;
    for(unsigned variant=0;variant<11;++variant){
        auto trial=setup(variant==1);
        trial->mode=variant==2?2:1;
        trial->refreshVetoRetrySpent=variant==3;
        trial->refreshedAt=variant==10?0:57558515;
        trial->visibilityStarted=true;
        testTick=variant==9?57558514:57558515+(variant==4?2001:variant==8?2000:127);
        auto& lease=g_msiNativeForegroundLease;
        lease.active=true;
        if(variant==5)lease.profile=ymcc::nativeForeground::Profile::Msi;
        topologyComplete=variant==6;
        if(variant==6)newLeaf="OTHER";
        const auto plans=leafPlanReads,wakes=desktopProofWakes;
        if(variant==0){
            for(unsigned pass=0;pass<1024;++pass)nativeDesktopMouseRecheckTopologyLocked(false);
            need(leafPlanReads==plans&&!configReads&&!restoreCalls&&desktopProofWakes==wakes,
                 "idle maintenance does not enumerate, inspect filters, return the lease or wake policy");
        }
        noteTopology(*trial);
        nativeDesktopMouseRecheckTopologyLocked(false);
        need(restoreCalls==1&&sourceFailed,"unknown device tree always stops output first");
        if(variant==0){
            need(leafPlanReads==plans+1&&!configReads&&!trial->topologyDirty,
                 "one incomplete device notification consumes one inventory attempt");
            const auto afterStopWakes=desktopProofWakes;
            for(unsigned pass=0;pass<1024;++pass)nativeDesktopMouseRecheckTopologyLocked(false);
            need(leafPlanReads==plans+1&&!configReads&&restoreCalls==1&&desktopProofWakes==afterStopWakes,
                 "revisiting a consumed notice cannot poll, restore again or repeat a policy wake");
        }
        need(nativeDesktopMouseCompletedReturnFlags(lease)==NativeDesktopMouseRequest::kLeaseReturned,
             "no recovery before the restore receipt");
        lease.configurationReturned=lease.cycleForRestore=lease.cycleIssued=lease.cycleAccepted=true;
        lease.refreshSeriesActive=variant==7;
        const auto flags=nativeDesktopMouseCompletedReturnFlags(lease);
        need(bool(flags&NativeDesktopMouseRequest::kStartupRetryReturned)==(variant==0||variant==8),
             "only early claimed Auto topology loss earns one returned retry");
    }
    testTick=savedTick;
    auto request=setup();
    nativeDesktopMouseRecheckTopologyLocked(false);
    need(!configReads&&!restoreCalls,"ordinary lifecycle work does not read HidHide");
    request->topologyDirty=true;
    nativeDesktopMouseRecheckTopologyLocked(true);
    need(request->topologyDirty&&!configReads&&!restoreCalls,"suspend does not spend or read the device notice");
    nativeDesktopMouseRecheckTopologyLocked(false);
    nativeDesktopMouseRecheckTopologyLocked(false);
    need(!request->topologyDirty&&configReads==1&&!restoreCalls,"a valid notice is consumed once without stopping a provider");
    const auto reject=[&](const char* reason){
        g_msiNativeForegroundLease.desktopMouse->topologyDirty=true;
        nativeDesktopMouseRecheckTopologyLocked(false);
        need(configReads==1&&restoreCalls==1&&sourceFailed&&restoreReason==reason,reason);
    };
    setup();observedConfig.hidden={L"HID"};reject("desktop-live-path-not-hidden");
    setup();observedConfig.inverseRaw="on";reject("desktop-live-filter-not-active");
    setup();observedConfig.cloaking=false;reject("desktop-live-filter-not-active");
    setup();observedConfig.applications={L"YMCC.exe"};reject("desktop-live-reader-not-exempt");
    setup(false);observedConfig.applications={L"YMCC.exe"};
    g_msiNativeForegroundLease.desktopMouse->topologyDirty=true;
    nativeDesktopMouseRecheckTopologyLocked(false);
    need(configReads==1&&!restoreCalls,"YMCC does not require a JoyXoff exemption on a live notice");
    setup();snapshotOk=false;reject("desktop-live-visibility-unverified");
    request=setup();request->topologyDirty=true;snapshotOk=false;retireDuringSnapshot=true;
    // A snapshot callback can revoke the owner before returning the observed fault.
    nativeDesktopMouseRecheckTopologyLocked(false);
    need(configReads==1&&!restoreCalls,"a late readback cannot retire a changed owner");

    for(const bool joy:{false,true}){
        request=setup(joy);request->input=NativeDesktopMouseRequest::kFresh;desktopProofWakes=0;
        noteTopology(*request);lateNotices=1;
        nativeDesktopMouseRecheckTopologyLocked(false);
        need(configReads==1&&request->topologyChecked==1&&!request->startupTopologyReady()&&!desktopProofWakes,
            "recheck cannot advance startup proof over a newer notice received during its read");
        nativeDesktopMouseRecheckTopologyLocked(false);
        need(configReads==2&&request->startupTopologyReady()&&desktopProofWakes==1&&!restoreCalls,
            "valid latest proof wakes either unclaimed provider exactly once");
        request->input=2;noteTopology(*request);nativeDesktopMouseRecheckTopologyLocked(false);
        need(configReads==3&&request->startupTopologyReady()&&desktopProofWakes==1&&!restoreCalls,
            "valid readback does not wake or interrupt an already claimed provider");

        request=setup(joy);observedConfig.hidden={L"HID"};restorePathAfterRead=true;
        noteTopology(*request);lateNotices=1;
        nativeDesktopMouseRecheckTopologyLocked(false);
        need(configReads==2&&!restoreCalls&&request->input==NativeDesktopMouseRequest::kOutputClaimed&&
             request->startupTopologyReady(),"superseded negative readback does not stop a still-isolated desktop provider");

        request=setup(joy);observedConfig.hidden={L"HID"};noteTopology(*request);lateNotices=1;
        nativeDesktopMouseRecheckTopologyLocked(false);
        need(configReads==2&&restoreCalls==1&&sourceFailed&&restoreReason=="desktop-live-path-not-hidden",
            "confirmed missing hide still requests provider stop and return");

        request=setup(joy);observedConfig.hidden={L"HID"};noteTopology(*request);lateNotices=3;
        nativeDesktopMouseRecheckTopologyLocked(false);
        need(configReads==2&&restoreCalls==1&&sourceFailed&&lateNotices==1,
            "repeated notices cannot keep an unverified provider active indefinitely");
        lateNotices=0;
    }
}
static void testLiveDeviceStack(){
    using namespace ymcc::controller::deviceStack;
    const auto setup=[](bool joy,int input){
        auto request=std::make_shared<NativeDesktopMouseRequest>();
        if(joy)request->reader=L"JoyXoff.exe";
        request->input=input;
        g_msiNativeForegroundLease={request,{"HID","XUSB"},{}};
        g_nativeDesktopMouseRefreshed.store({});
        missingStack.clear();unknownStack.clear();stackReads=0;settleStackOnRead=false;
        observedConfig={};snapshotOk=ownerCurrent=topologyComplete=true;
        sourceFailed=retireDuringSnapshot=false;restoreCalls=0;restoreReason.clear();
        return request;
    };
    for(bool joy:{false,true}){
        auto request=setup(joy,0);missingStack="XUSB";
        need(!nativeDesktopMouseCompleteRefreshLocked()&&!g_nativeDesktopMouseRefreshed.load()&&
            restoreCalls==1&&restoreReason=="desktop-filter-stack-missing",
            "hidden list plus refresh cannot admit a root whose stack lacks HidHide");
        request=setup(joy,0);unknownStack="HID";
        need(!nativeDesktopMouseCompleteRefreshLocked()&&!g_nativeDesktopMouseRefreshed.load()&&
            restoreCalls==1&&restoreReason=="desktop-filter-stack-unverified",
            "an unreadable current HID stack cannot admit desktop output");
        request=setup(joy,0);missingStack="XUSB";settleStackOnRead=true;
        need(nativeDesktopMouseCompleteRefreshLocked()&&g_nativeDesktopMouseRefreshed.load()==request&&
            stackReads==3&&!restoreCalls&&request->startupTopologyReady(),
            "a device event superseding the stack snapshot permits one startup reread");
        request=setup(joy,NativeDesktopMouseRequest::kOutputClaimed);
        nativeDesktopMouseRecheckTopologyLocked(false);
        need(!stackReads&&!restoreCalls,"no stack read without a device event");
        noteTopology(*request);missingStack="HID";settleStackOnRead=true;
        nativeDesktopMouseRecheckTopologyLocked(true);
        need(!stackReads&&!restoreCalls&&request->topologyDirty,"suspend leaves stack proof to the existing lifecycle");
        nativeDesktopMouseRecheckTopologyLocked(false);
        need(stackReads==4&&!restoreCalls&&request->startupTopologyReady(),
            "a superseded negative stack read does not interrupt either running provider");
        noteTopology(*request);missingStack="HID";
        nativeDesktopMouseRecheckTopologyLocked(false);
        need(restoreCalls==1&&sourceFailed&&restoreReason=="desktop-filter-stack-missing",
            "a stable live stack failure requests provider stop and existing return");
    }
    (void)setup(false,0);
}
static void testTopologyReturnReachesPolicyWorker(bool asynchronous=false){
    auto request=std::make_shared<NativeDesktopMouseRequest>();
    g_nativeDesktopMouseRequest.store(request);
    g_nativeDesktopMouseRefreshed.store(request);
    ownerCurrent=true;
    g_msiNativeForegroundLease={request,{"HID","XUSB"},{}};
    observedConfig={};snapshotOk=true;retireDuringSnapshot=false;newLeaf.clear();topologyComplete=true;
    request->input=NativeDesktopMouseRequest::kFresh;
    Runtime worker;
    visibilityWakeWorker=&worker;
    if(asynchronous){
        request->afterTopologyRead=[](const NativeDesktopMouseRequest& r,bool ready){
            if(r.input==NativeDesktopMouseRequest::kFresh&&ready){r.afterTopologyRead=nullptr;noteTopology(r);}
        };
    }else request->afterTopologyRead=[](const NativeDesktopMouseRequest& r,bool ready){
        if(r.input==NativeDesktopMouseRequest::kFresh&&ready)noteTopology(r);
        if(r.input==NativeDesktopMouseRequest::kOutputClaimed&&!ready){
            r.afterTopologyRead=nullptr;
            r.topologyChecked=r.topologyNotice.load();
        }
    };
    std::atomic<unsigned> applies{0};
    Deps deps;
    deps.observe=[] {
        Context c;c.desktop=c.exclusiveDesktop=c.desktopOnly=true;c.window=1;c.exclusiveInput=2;
        return c;
    };
    deps.apply=[&](bool on,const auto& valid){
        ++applies;
        const bool claimed=on&&valid()&&nativeDesktopMouseClaimOutput();
        if(asynchronous&&!claimed&&applies==1)nativeDesktopMouseRecheckTopologyLocked(false);
        return Json{{"ok",true},{"on",claimed},{"stateKnown",claimed},
                    {"desktopInputPending",!claimed},{"controlAllowed",true}};
    };
    worker.start(std::move(deps),Mode::Auto);
    const bool enabled=until([&]{return worker.state().value("on",false);});
    worker.stop();
    visibilityWakeWorker=nullptr;
    g_nativeDesktopMouseRequest.store({});
    g_nativeDesktopMouseRefreshed.store({});
    g_msiNativeForegroundLease={};
    need(enabled&&applies==2,asynchronous?"lifecycle topology proof must retry before the unchanged context is observed":
        "topology proof restored during first claim must retry with unchanged context");
}
static void testClaimOutput(){
    for(const bool joy:{false,true}){
        auto request=std::make_shared<NativeDesktopMouseRequest>();
        if(joy)request->reader=L"JoyXoff.exe";
        g_nativeDesktopMouseRequest.store(request);g_nativeDesktopMouseRefreshed.store(request);
        ownerCurrent=true;request->input=NativeDesktopMouseRequest::kFresh;desktopProofWakes=0;
        request->afterTopologyRead=[](const NativeDesktopMouseRequest& r,bool){
            if(r.input==NativeDesktopMouseRequest::kFresh){r.afterTopologyRead=nullptr;noteTopology(r);}
        };
        need(!nativeDesktopMouseClaimOutput()&&request->input==NativeDesktopMouseRequest::kFresh&&!desktopProofWakes,
            "notice after the pre-claim snapshot cannot admit stale first output");
        request->topologyChecked=request->topologyNotice.load();
        const auto savedMode=g_mousePolicyMode.exchange(1);
        ymccBackgroundUi::admissionFse=true;
        need(!nativeDesktopMouseClaimOutput()&&request->input==NativeDesktopMouseRequest::kFresh,
            "late FSE entry blocks first output even with fresh topology proof");
        ymccBackgroundUi::admissionFse=false;
        g_mousePolicyMode=savedMode;
        need(nativeDesktopMouseClaimOutput()&&request->input==NativeDesktopMouseRequest::kOutputClaimed,
            "latest proof can claim the same lease");
        noteTopology(*request);
        need(nativeDesktopMouseClaimOutput()&&!request->startupTopologyReady()&&!desktopProofWakes,
            "an already claimed provider does not stop for a notice alone");

        request->input=NativeDesktopMouseRequest::kFresh;
        request->topologyChecked=request->topologyNotice.load();
        request->afterTopologyRead=[](const NativeDesktopMouseRequest& r,bool ready){
            if(r.input==NativeDesktopMouseRequest::kFresh&&ready)noteTopology(r);
            if(r.input==NativeDesktopMouseRequest::kOutputClaimed&&!ready){
                r.afterTopologyRead=nullptr;r.topologyChecked=r.topologyNotice.load();
            }
        };
        need(!nativeDesktopMouseClaimOutput()&&request->input==NativeDesktopMouseRequest::kFresh&&desktopProofWakes==1,
            "readback completed before rollback still wakes a first-output retry");
        need(nativeDesktopMouseClaimOutput(),"completed proof is not stranded after rollback");

        request->input=NativeDesktopMouseRequest::kFresh;
        request->afterTopologyRead=[](const NativeDesktopMouseRequest& r,bool){
            if(r.input==NativeDesktopMouseRequest::kOutputClaimed)r.input=ExclusiveInputStopping;
        };
        need(!nativeDesktopMouseClaimOutput()&&request->input==ExclusiveInputStopping&&desktopProofWakes==1,
            "lifecycle stop beats claim and cannot be rolled back");
        g_nativeDesktopMouseRequest.store({});g_nativeDesktopMouseRefreshed.store({});
    }
}
static void testPostApplyFocusReturn(bool rejectedUp,bool rejectedJoy){
    Context desktop;
    desktop.desktopOnly=desktop.exclusiveDesktop=desktop.desktopDeckKnown=true;
    desktop.exclusiveInput=2;desktop.identityKnown=desktop.desktop=true;desktop.window=1;
    const auto before=observedReturns.load();
    auto claim=std::make_shared<NativeDesktopMouseRequest>();
    claim->input=NativeDesktopMouseRequest::kOutputClaimed;
    g_nativeDesktopMouseRequest=claim;
    std::atomic<bool> game{false},returnedInRelease{false},releaseFailed{false};
    std::atomic<unsigned> done{0};
    Runtime worker;
    Deps deps;
    deps.observe=[&]{
        auto context=desktop;
        if(game){context.window=2;context.game=true;context.desktop=false;}
        return context;
    };
    deps.apply=[&](bool on,const auto& valid){
        if(on&&valid()){
            ymccEmitting=ymccHeld=true;failUp=rejectedUp;failStop=rejectedJoy;
            // The game takes focus after provider IO, before the worker rechecks.
            game=true;
        }
        return Json{{"ok",true},{"on",on},{"stateKnown",true},{"backend","ymcc"}};
    };
    deps.release=[&]{
        const auto receipt=mousePolicyRelease();
        returnedInRelease=observedReturns==before+1&&!returnedWhileEmitting;
        releaseFailed=!receipt.value("ok",true)&&!receipt.value("stateKnown",true);
        ++done;return receipt;
    };
    worker.start(std::move(deps),Mode::Auto);
    need(until([&]{return done.load()!=0;}),"a game identified after provider IO enters the real fallback release");
    worker.stop();
    need(done==1&&returnedInRelease,"post-apply game yield returns physical input before any later policy pass");
    need(releaseFailed==(rejectedUp||rejectedJoy)&&!ymccEmitting&&ymccHeld==rejectedUp,
        "fallback return keeps its truthful cleanup receipt and closes output");
    g_nativeDesktopMouseRequest={};ymccHeld=failUp=failStop=false;
}
static void testSubmittedExclusiveFeedReconcilesFocus(bool leaveGame,int powerLoss,bool blacklist=false){
    Context desktop;
    desktop.window=1;desktop.pid=2;desktop.created=3;desktop.identityKnown=desktop.desktop=true;
    desktop.desktopOnly=desktop.exclusiveDesktop=true;desktop.exclusiveInput=2;
    const auto claim=std::make_shared<NativeDesktopMouseRequest>();
    claim->input=NativeDesktopMouseRequest::kOutputClaimed;
    g_nativeDesktopMouseRequest=claim;g_nativeDesktopMouseRefreshed=claim;
    g_mousePolicyMode=1;
    const auto before=observedReturns.load();
    std::atomic<int> phase{0};
    std::atomic<unsigned> starts{0},stops{0},withdrawals{0},retiredStops{0};
    Runtime worker;
    Deps deps;
    const auto receipt=[](bool on){return Json{{"ok",true},{"on",on},{"stateKnown",true},
        {"controlAllowed",true},{"provider","ymcc"},{"backend","ymcc"}};};
    deps.observe=[&]{
        auto c=desktop;
        switch(phase.load()){
        case 1:c.window=2;c.pid=3;c.created=4;c.game=!blacklist;c.customRule=blacklist?-1:0;c.desktop=false;break;
        case 2:c.window=3;c.foregroundPending=true;c.identityKnown=false;break;
        case 3:c.powerReady=false;break;
        }
        return c;
    };
    deps.apply=[&](bool on,const auto& valid){
        if(!on&&leaveGame&&phase==1&&!retiredStops){
            phase=2;worker.foregroundChanged();
            if(!valid()){
                ++retiredStops;
                return Json{{"ok",false},{"reason","foreground_changed"},{"mutated",false}};
            }
        }
        if(!valid())return Json{{"ok",false},{"reason","foreground_changed"},{"mutated",false}};
        if(!on){
            if(g_desktopMouseFeeding.exchange(false)){++stops;desktopMouseStopAndReturn(true);}
            return receipt(false);
        }
        if(g_desktopMouseFeeding.exchange(true))return receipt(true);
        ++starts;ymccEmitting=ymccHeld=true;
        phase=1;worker.foregroundChanged();
        const auto losePower=[&]{phase=3;currentFeedAuthority=false;worker.foregroundChanged();};
        auto result=settleEnable("ymcc",claim,[&]{if(powerLoss==1)losePower();return valid();});
        if(powerLoss==1&&!ymccEmitting){g_desktopMouseFeeding=false;g_nativeDesktopMouseRequest={};}
        if(powerLoss==2)losePower();
        return result;
    };
    deps.release=[&]{++withdrawals;g_desktopMouseFeeding=false;if(g_nativeDesktopMouseRequest.load())desktopMouseStopAndReturn(true);return receipt(false);};
    deps.retainConfirmedState=[&](const Json& r){return r.value("on",false)?desktopMouseRetainExclusiveFeed(claim):!g_desktopMouseFeeding;};
    worker.start(std::move(deps),Mode::Auto);
    if(leaveGame){
        need(until([&]{return retiredStops||observedReturns!=before;})&&retiredStops==1&&
            g_desktopMouseFeeding&&ymccEmitting&&ymccHeld&&observedReturns==before,
            blacklist?"a freshly armed exclusive feed must not be returned before the fenced blacklist stop":
                "a freshly armed exclusive feed must not be returned before the fenced game stop");
        need(until([&]{return worker.state().value("foregroundWindow",std::string{})=="3";})&&
            starts==1&&!withdrawals&&g_nativeDesktopMouseRequest.load()==claim&&claim->input==NativeDesktopMouseRequest::kOutputClaimed&&
            !worker.state().contains("exclusiveFeedStarted"),
            "unresolved desktop return preserves the original claim without re-arming");
        phase=1;worker.foregroundChanged();
    }
    const auto reason=powerLoss?"power_not_ready":blacklist?"mouse_blacklist_foreground":"game_foreground";
    need(until([&]{return worker.state().value("policyReason",std::string{})==reason;})&&
        starts==1&&stops==(powerLoss?0u:1u)&&withdrawals==(powerLoss?1u:0u)&&observedReturns==before+1&&
        !ymccEmitting&&!ymccHeld,"stable game uses the fenced stop; power loss uses immediate withdrawal");
    worker.stop();
    g_nativeDesktopMouseRequest={};g_nativeDesktopMouseRefreshed={};g_mousePolicyMode=0;currentFeedAuthority=true;
}
static void testFallbackReturnBoundaries(){
    for(unsigned route:{0u,1u,2u,3u,4u}){
        auto claim=std::make_shared<NativeDesktopMouseRequest>();
        claim->input=NativeDesktopMouseRequest::kOutputClaimed;
        if(route==2)claim->reader=L"legacy";
        g_nativeDesktopMouseRequest=claim;
        steamDeckBlocked=route==0;g_desktopMouseOwnsJoyHandoff=route==3;
        if(route==1)g_desktopMouseTakeover.setOwned(true);
        if(route==4)afterDisarm=+[]{g_desktopMouseTakeover.setOwned(true);};
        const auto before=observedReturns.load();
        ymccEmitting=ymccHeld=failUp=true;
        const auto rejected=mousePolicyRelease();
        need(!rejected.value("ok",true)&&observedReturns==before&&!ymccEmitting,
            "Steam, virtual, legacy and in-flight handoff do not allow early physical return");
        if(route==1)need(g_desktopMouseTakeover.view().pending(),"failed release cannot acknowledge a virtual source");
        failUp=false;afterDisarm=nullptr;
        const auto settled=mousePolicyRelease();
        need(settled.value("ok",false)&&observedReturns==before+1&&!g_desktopMouseTakeover.view().pending(),
            "the existing return and takeover proceed after both provider stops");
        g_desktopMouseTakeover.setOwned(false);steamDeckBlocked=g_desktopMouseOwnsJoyHandoff=false;
    }
    g_nativeDesktopMouseRequest={};
}
static void testRelease(bool joy,bool steam){
    const auto originalReturns=observedReturns.load();attempts=0;
    Runtime worker;
    std::atomic<unsigned> applied{0};
    std::atomic<unsigned> focusNotices{0};
    std::atomic<bool> expired{false},failureSeen{false};
    std::atomic<std::int64_t> time{0};
    // Simulated input and process leaves; use the real policy worker, release,
    // queue admission and completion functions with no HID or device actions.
    worker.start({[&]{
        const auto state=observation(steam&&g_desktopMouseTakeover.view().owned());
        if(state.virtualStopPending){++focusNotices;worker.foregroundChanged();}
        return state;
    },
        [&](bool,const std::function<bool()>&){++applied;return json{{"ok",true},{"stateKnown",true},{"on",false}};},
        [&]{++attempts;return mousePolicyRelease();},
        [&](const json& receipt){if(receipt.value("reason",std::string{})=="boot_request_expired")expired=true;
            if(receipt.value("reason",std::string{})=="policy_release_failed")failureSeen=true;}, {},
        [&]{return std::chrono::steady_clock::time_point{}+std::chrono::milliseconds(100+time.load());}},Mode::Auto);
    worker.request(Mode::Auto,[]{return false;});
    need(until([&]{return expired.load();}),"expired boot guard fixture");
    ymccHeld=!joy;joyRunning=joy;failUp=!joy;failStop=joy;
    need(g_desktopMouseTakeover.setOwned(true),"virtual ownership starts");
    const auto owner=g_desktopMouseTakeover.view();
    constexpr auto wire="player-start:91:8:1900:xbox:persona-transition";
    need(inputHostDeferForDesktopMouse("persona-transition",wire),"park original virtual work");
    need(inputHostDeferForDesktopMouse("persona-transition",wire)&&g_inputHostMouseDeferred.size()==1,"coalesce repeated work");
    need(!inputHostDeferForDesktopMouse("virtual-target-disabled","off")&&
         !inputHostDeferForDesktopMouse("msi-native-foreground","return")&&
         !inputHostDeferForDesktopMouse("power-suspend-no-write","sleep"),"cleanup and sleep remain live");
    const auto appliedBefore=applied.load();worker.wake();
    need(until([&]{return failureSeen.load();}),"virtual takeover reaches provider release despite foreground churn and an expired boot guard");
    need(g_desktopMouseTakeover.view().pending()&&g_inputHostLifecycleWorkQueue.empty()&&
         focusNotices.load()>=3&&attempts.load()==1&&applied.load()==appliedBefore&&
         observedReturns.load()==originalReturns,"no handoff on failure even when focus changes during observation and confirmation");
    failUp=false;failStop=false;time=2000;worker.desktopProviderAvailable();
    need(until([&]{return g_inputHostLifecycleWorkRequested.load();}),"completion wakes queue");
    worker.stop();
    need(!ymccHeld.load()&&!joyRunning.load()&&!g_desktopMouseTakeover.view().pending()&&
         observedReturns.load()==originalReturns+1,"release both backends before handoff");
    need(g_inputHostLifecycleWorkQueue.size()==1&&g_inputHostMouseDeferred.empty()&&
         g_inputHostLifecycleWorkQueue.front().reason==wire&&
         g_inputHostLifecycleWorkQueue.front().desktopMouseOwner==owner.owner(),"exact original request replayed once");
    need(!g_desktopMouseTakeover.setOwned(true)&&!g_desktopMouseTakeover.view().pending(),"virtual-to-virtual retains stop proof");
    need(g_desktopMouseTakeover.setOwned(false)&&g_desktopMouseTakeover.setOwned(true),"new period after physical return");
    inputHostDesktopMouseStopped(owner);
    need(g_desktopMouseTakeover.view().pending()&&g_desktopMouseTakeover.view().owner()!=owner.owner(),"old stop cannot admit new virtual period");
    g_desktopMouseTakeover.setOwned(false);g_inputHostLifecycleWorkQueue.clear();g_inputHostLifecycleWorkRequested=false;
}
#include "fixtures/desktop_mouse_focus_identity_cases.inc"

namespace priorityDispatchFixture {
using focusIdentityFixture::g_externalPriorityVirtualSuspended;
using focusIdentityFixture::g_externalPriorityPolicyEnabled;
using focusIdentityFixture::g_externalPriorityDesktopMouseLoan;
static unsigned revokeEdges=0,revokeWakes=0;
static void nativeDesktopMouseInputChanged(){++revokeWakes;}
static void msiNativeForegroundUiEvent(bool force){if(force)++revokeEdges;}
#include "desktop_mouse_loan_dispatch.inc"
static void verify(){
    constexpr auto work="msi-native-foreground";
    using Loan=ymcc::externalpad::DesktopMouseLoan;
    const auto grant=[](){return std::make_shared<const Loan>("ROOT","LOCATION",L"ROUTE",
        currentPowerGeneration(),g_sharedPowerSuspendSerial.load());};
    auto loan=grant();
    auto request=std::make_shared<NativeDesktopMouseRequest>();
    request->power=loan->power;request->suspend=loan->suspend;request->route=loan->route;
    g_externalPriorityVirtualSuspended=true;g_externalPriorityPolicyEnabled=true;
    g_externalPriorityDesktopMouseLoan=loan;
    need(testSuppress(work),"ordinary UI still suppressed");
    g_nativeDesktopMouseRequest=request;
    need(testSuppress(work),"unloaned builtin denied");
    using R=NativeDesktopMouseRequest;
    const auto wakesBefore=revokeWakes;
    for(int i=0;i<8;++i){
        auto old=std::make_shared<R>();old->mode=1;old->power=loan->power;old->suspend=loan->suspend;
        old->input=-1;old->reconnect=R::kColdTimeout;old->route=L"BUILTIN";
        if(i==0)old->visibilityStarted=true;
        if(i==1)old->input=0;
        if(i==2)old->mode=2;
        if(i==3)old->suspend++;
        if(i==4)old->reconnect=0;
        if(i==5)old->reader=L"JoyXoff.exe";
        if(i==6)g_msiNativeForegroundCyclePending=true;
        g_nativeDesktopMouseRequest=old;
        need(testSuppress(work)&&testSuppress(work),"expired builtin never admits a visibility writer");
        g_msiNativeForegroundCyclePending=false;
        if(i==7)need(old->reconnect==(R::kColdTimeout|R::kLeaseReturned)&&revokeWakes==wakesBefore+1,
            "priority suppression still acknowledges a quiet Auto timeout exactly once");
        else need(!(old->reconnect&R::kLeaseReturned)&&revokeWakes==wakesBefore,
            "no priority acknowledgement of incomplete, unrelated or stale work");
    }
    g_nativeDesktopMouseRequest=request;
    request->externalLoan=loan;
    need(!testSuppress(work),"Win5 223548: validated mouse request reaches native worker");
    need(testSuppress("persona-transition")&&testSuppress("physical-source-reconcile")&&
         testSuppress("msi-native-foreground-extra"),"only exact mouse work allowed");
    need(!testSuppress("startup-owned-return"),"existing cleanup still dispatched");
    ++candidateTestPower;
    need(testSuppress(work),"stale power denied");
    --candidateTestPower;++g_sharedPowerSuspendSerial;
    need(testSuppress(work),"stale suspend denied");
    --g_sharedPowerSuspendSerial;
    const auto mode=g_mousePolicyMode.exchange(2);
    const auto backend=g_desktopMouseBackendSelected.exchange(true);
    request->mode=2;request->boundary=g_desktopMouseSafety.load();
    need(testNativeDesktopMouseRequestMatches(*request),"live grant must allow preparation");
    externalPriorityRevokeDesktopMouseLoan();
    externalPriorityRevokeDesktopMouseLoan();
    need(revokeEdges==1 && revokeWakes==wakesBefore+2,"duplicate revocation must stay quiet");
    g_externalPriorityDesktopMouseLoan=grant();
    need(testSuppress(work),"same route replacement cannot revive stale loan");
    for(int input:{0,1,2,-1}){
        request->input=input;
        need(!testNativeDesktopMouseRequestMatches(*request),"revoked external request must not survive a same-route grant");
    }
    g_mousePolicyMode=mode;g_desktopMouseBackendSelected=backend;
    g_externalPriorityDesktopMouseLoan={};g_externalPriorityPolicyEnabled=false;
    g_nativeDesktopMouseRequest={};
    auto& lease=g_msiNativeForegroundLease;
    lease.desktopMouse=request;lease.active=true;
    need(!testSuppress(work),"disconnect allows return of existing lease");
    lease.active=false;g_msiNativeForegroundCyclePending=true;
    need(!testSuppress(work),"inverse helper can finish");
    g_msiNativeForegroundCyclePending=false;
    need(testSuppress(work),"retired cache cannot bypass suppression");
    lease.desktopMouse.reset();g_externalPriorityVirtualSuspended=false;
    need(!testSuppress(work),"ordinary native path unchanged");
}
}

static void testPowerRearmSurvivesMouseOwnerChange(bool parkOtherWork) {
    g_inputHostLifecycleWorkQueue.clear();g_inputHostMouseDeferred.clear();
    g_inputHostLifecycleWorkRequested=false;
    g_desktopMouseTakeover.setOwned(false);g_desktopMouseTakeover.setOwned(true);
    const auto previous=g_desktopMouseTakeover.view();
    constexpr auto rearm="msi-power-rearm:7:8:0:2:100:200:0:xbox::power-resume-post-commit:4";
    need(inputHostDeferForDesktopMouse("power-rearm:power-resume-post-commit",rearm),"park original public rearm");
    need(inputHostDeferForDesktopMouse("persona-transition","old-persona"),"park old persona work");
    const auto modulePower=std::make_shared<int>(8);
    need(inputHostDeferForDesktopMouse("module-payload-ready","module-payload-ready",modulePower),"park module replay with original scope");
    g_desktopMouseTakeover.setOwned(false);g_desktopMouseTakeover.setOwned(true);
    const auto current=g_desktopMouseTakeover.view();
    inputHostDesktopMouseStopped(previous);
    need(current.pending()&&g_desktopMouseTakeover.view().pending()&&g_inputHostLifecycleWorkQueue.empty(),"old mouse receipt does not replay rearm");
    if(parkOtherWork)need(inputHostDeferForDesktopMouse("persona-transition","current-persona"),"park work for current mouse owner");
    inputHostDesktopMouseStopped(current);
    need(g_inputHostLifecycleWorkQueue.size()==(parkOtherWork?3:2)&&g_inputHostMouseDeferred.empty(),"current mouse receipt recovers the original rearm but drops stale persona work");
    need(g_inputHostLifecycleWorkQueue.front().reason==rearm&&g_inputHostLifecycleWorkQueue.front().desktopMouseOwner==current.owner(),"original rearm wire and current mouse receipt are paired");
    need(g_inputHostLifecycleWorkQueue[1].sleepRepairPower==modulePower&&
         g_inputHostLifecycleWorkQueue[1].desktopMouseOwner==current.owner(),"module replay preserves its original scope through mouse owner change");
    g_desktopMouseTakeover.setOwned(false);g_inputHostLifecycleWorkQueue.clear();g_inputHostLifecycleWorkRequested=false;
}

int main(){try{
    priorityDispatchFixture::verify();
    testPowerRearmSurvivesMouseOwnerChange(true);testPowerRearmSurvivesMouseOwnerChange(false);
    testJoySwitchWithOldYmccReceipt(true);testJoySwitchWithOldYmccReceipt(false);
    testJoyWithoutReceiptDuringPendingFocus(true,true);testJoyWithoutReceiptDuringPendingFocus(false,false);
    testJoyUnknownReadbackDuringPendingFocus(false);testJoyUnknownReadbackDuringPendingFocus(true);
    testNativeStopReturnsWithPendingUp();
    testQueuedPhysicalReturnWithPendingUp();
    testJoyLaunchVisibilityReturn(false);testJoyLaunchVisibilityReturn(true);
    testUnselectedLeaseReturn();
    testStaleEnableReturnsWithPendingUp();
    testNativeReconcilesSubmittedAutoJoyLaunch();
    testSubmittedExclusiveFeedReconcilesFocus(true,0);
    testSubmittedExclusiveFeedReconcilesFocus(true,0,true);
    for(int powerLoss:{0,1,2})testSubmittedExclusiveFeedReconcilesFocus(false,powerLoss);
    for(bool up:{true,false})for(bool joy:{false,true})testPostApplyFocusReturn(up,joy);
    testFallbackReturnBoundaries();
    mousePresentationFixture::test();
    focusIdentityFixture::test();
    testColdAutoFocus();
    testEnabledModeLeaseContinuity();
    testExclusiveFeedReadback();
    testUnusedDesktopCandidateSampling();
    testFirstDesktopCandidateAfterEmptyStartup();testExpiredInitialDesktopCandidate();
    testDesktopCandidateUsesReadAge();
    testInitialOfferReachesPolicyWorker(Mode::Auto);testInitialOfferReachesPolicyWorker(Mode::On);
    testInitialOfferReachesPolicyWorker(Mode::Auto,true);testInitialOfferReachesPolicyWorker(Mode::On,true);
    testJoySourceCompetition();
    testReconnectProofFromSampler();
    testColdTimeoutReconnect();
    testColdDropAcrossTimeout();
    testColdDropAfterIdentityReprobe();
    testFreshBeforeClaimReconnect();
    testMissingFirstExclusiveInput();
    testPostRefreshReconnect();
    testExactXusbRoot();
    testRelease(false,false);testRelease(true,true);testRefreshReadback();testDesktopReturnPlanSettle();testDesktopReturnAfterLateReconnect();testDesktopCandidateFreshnessFollowsBinding();testDesktopStartAfterStaleReturnedBinding();testDesktopReturnTerminalRefresh();testSummonVetoReceiptQualification();testLateProofReturnRetry();testSummonReturnHandoff();testMissingSourceRetry();testNonSteamFsePresentation();testRogLightCannotDisplaceOrdinary();testLightIntentAcrossFocus();testLightChoice();
    testClaimOutput();testTopologyReturnReachesPolicyWorker();testTopologyReturnReachesPolicyWorker(true);
    testLiveFilterReadback();
    testLiveDeviceStack();
    testDesktopProofDeadline();testNoGameRenewalPublication();testJoyForegroundWithoutGameInventory();
    testDesktopProviderGameBoundary();
    testSharedDesktopColdIdentity();
    testYmccKeepsUnresolvedForeground();
    testFocusEventStillFencesEnable();
    testCompatibleDesktopAdmission();
    testConfirmedGameDuringFocusChurn(false,false);
    for(bool tracked:{false,true})testConfirmedGameDuringFocusChurn(true,tracked);
    testConfirmedGameDuringFocusChurn(false,false,true);
    testConfirmedReleaseStillFencesOwnership();
    for(bool joy:{false,true}){
        for(bool recovered:{false,true})testForegroundRetryWakesBeforeRelease(joy,recovered);
        testForegroundRetryWakesBeforeRelease(joy,true,true);
        testForegroundRetryWakesBeforeRelease(joy,true,true,Mode::On);
    }
    for(int confirmed:{0,1,2,3})testRunningJoyDuringUnresolvedFocus(confirmed);
    for(int confirmed:{0,1,2,3})testRunningJoyDuringUnresolvedFocus(confirmed,true);
    testJoyPhysicalDeckWithoutForeground();
    testJoyModeReadbackRace(false,false);
    testJoyModeReadbackRace(true,false);
    testJoyModeReadbackRace(false,true);
    for(bool createFailed:{false,true})testRetiredJoyLaunchDoesNotStopDuringUnresolvedFocus(createFailed);
    for(int successor=0;successor<6;++successor)testSubmittedJoyLaunchReconcilesFocus(successor);
    for(int successor:{0,1,2,6})testSubmittedJoyLaunchReconcilesFocus(successor,true);
    testSubmittedJoyLaunchReconcilesFocus(6);
    testSubmittedJoyLaunchReconcilesFocus(6,false,true);
    testSubmittedJoyLaunchReconcilesFocus(6,true,true);
    testExclusiveModeReadbackRace(false,false);
    testExclusiveModeReadbackRace(true,false);
    testExclusiveModeReadbackRace(false,true);
    testExplicitOffDuringFocusChurn(false);testExplicitOffDuringFocusChurn(true);
    testAutoForeground(false);testAutoForeground(true);testAutoForeground(true,false);
    testAutoPendingInputFlow(false);testAutoPendingInputFlow(true);
    std::cout<<json{{"status","PASS"},{"checks",checks},{"hardware","NOT_TOUCHED"}}.dump()<<'\n';return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
