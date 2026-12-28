// Actual timeout policy/native include and exact main.cpp sender/retry consumers.
// Every Windows power, timer, privilege, clock and action-reader boundary is inert.
#include <windows.h>
#include <powrprof.h>
#include <atomic>
#include <array>
#include <climits>
#include <functional>
#include <map>
#include <mutex>
#include <memory>
#include <optional>
#include <winevt.h>
#include "sleep_kernel_cycle.h"
#include "sleep_power_observation.h"
#include "sleep_power_dispatch.h"
#ifdef YMCC_SLEEP_LATE_WAKE_ENABLE
#include "sleep_cancel_ready.h"
#endif
#include "sleep_timeout_policy.h"
#include "sleep_request_fallback.h"
#include "sleep_retry_budget.h"
#ifdef YMCC_SLEEP_LATE_WAKE_ENABLE
#include "sleep_abnormal_resleep.h"
#endif
namespace sleep_timeout_fixture {
#include "production_timeout_types.inc"
#ifdef YMCC_SLEEP_LATE_WAKE_ENABLE
#include "production_late_wake_types.inc"
#include "production_late_wake_resume_state.inc"
#endif
static constexpr UINT timeoutTimerId=0xA214,retryTimerId=0xA20C;
static constexpr ULONGLONG epoch=134372000000000000ULL;
static HWND g_hwnd=reinterpret_cast<HWND>(1);
static bool g_guardEnabled=true,g_sgRetryEntryFailure=false,g_sgResleepEnabled=false,g_sgRepairEligible=true;
static bool g_sgRetryInProgress=false,g_sgModernWakeClassified=false,g_sgModernStandbyActive=false;
static std::atomic<bool> g_exitRequested{false};
static bool g_sgNonUserWakeObserved=false;
[[maybe_unused]] static std::atomic<ULONGLONG> g_sgObservedNonUserWakeFileTime{0};
[[maybe_unused]] static std::atomic<ULONGLONG> g_sgTimeoutEnabledAfter{0};
[[maybe_unused]] static std::atomic<ULONGLONG> g_sgDisplayEnabledAfter{0};
[[maybe_unused]] static std::atomic<ULONGLONG> g_sgResleepEnabledAfter{0};
static std::mutex g_sgOpMtx;
static std::mutex g_powerResumeReadyMx;
static ymcc::sleeprequest::CompletionWitness g_sgRetryWindowsSuccessAtAdmission;
// Synthetic ingress belongs to one scenario, including its retained timestamps.
static std::optional<ymcc::sleeppower::Dispatch> fixturePowerDispatch{std::in_place};
#define g_sleepPowerDispatch (*fixturePowerDispatch)
#ifdef YMCC_SLEEP_LATE_WAKE_ENABLE
static ymcc::sleeppower::CancellationReady g_sgCancellationReady;
#endif
static std::atomic<ULONGLONG> g_sgLastPowerButtonSleepIntentFileTime{epoch},g_sgLastPowerButtonWakeEventFileTime{0};
static std::atomic<ULONGLONG> g_sgLatestUserSleepEntryFileTime{epoch},g_sgLatestSleepEntryFileTime{0},g_sgOriginalPowerButtonWakeFileTime{0},g_sgClosedSleepIntentFileTime{0};
static std::atomic<ULONGLONG> g_sgLastKernel506EventFileTime{0};
static std::atomic<ULONGLONG> g_sgPauseWorkCompletedGeneration{771};
static std::atomic<ymcc::sleeprequest::Mode> g_sgAutomaticSleepTarget{ymcc::sleeprequest::Mode::None};
static ymcc::sleeprepair::Budget g_sgAutomaticSleepBudget{3};
enum class PowerLifecycle {Ready,Suspending,Suspended,Resuming};
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Suspending};
static struct {SgRetryKind retryKind=SgRetryKind::None;unsigned retryAttempt=0;ULONGLONG retryEntryFileTime=0,generation=771;SgSleepMode mode=SgSleepMode::S3;bool unexpectedWakeConsumed=false;
    ULONGLONG standaloneEntry=0,standaloneSequence=0,standaloneSerial=0;
} g_sgTask;
static ULONGLONG g_sgSleepQueryGeneration=0,g_sgConfirmedSuspendGeneration=0;
static ULONGLONG fixtureFileTime=epoch,fixtureTick=100000,fixtureGeneration=771,g_sgRetryDueTick=0,g_sgSleepTriggerTick=1,g_sgModernWakeClassifiedTick=0,g_sgModernStandbyGeneration=0;
static ULONGLONG g_entryFailureInterruptedAt=0;
static ULONGLONG g_entryFailureDisplayOffFileTime=0,g_entryFailureNewOffFileTime=0;
static ULONGLONG g_entryFailureQuickDeadline=0;
static bool g_entryFailureExpanded=false;
static int g_sgLastS0WakeReason=-1;
static double g_sgSleepTriggerEpoch=0;
static bool timerAvailable=true,activeSchemeKnown=true,statusKnown=true,acKnown=true,dcKnown=true,capabilitiesKnown=true,modern=true,classic=true,apiAccepted=true;
static BYTE acLine=1;
static int notifiedSource=-1;
static std::uint64_t sourceRevision=0;
static ULONG acAction=1,dcAction=1;
static DWORD lastError=0,apiError=ERROR_ACCESS_DENIED;
static bool privilegeDenied=false;
static unsigned legacyPortCalls=0;
static unsigned timerWrites=0,timerKills=0,powerReads=0,capabilityReads=0,apiCalls=0,finishes=0,aborts=0,markerClears=0,boundaryCalls=0,monitorCalls=0;
static std::map<UINT_PTR,ULONGLONG> timers;
static std::vector<std::array<BOOLEAN,3>> apiArguments;
static std::vector<std::pair<std::string,json>> facts;
static std::string throwLogEvent;
static std::function<void()> afterPowerRead,afterPrivilege,afterCapabilityRead;
// Independent of the already-published S0 capability used by admission.
static int liveAoAcOverride=-1; // -1: mirror fixture capability, 0: classic, 1: S0, 2: unreadable
static std::function<void(const char*)> afterLog;
static json scenarios=json::array();
static GUID buttonGroup{1,0,0,{}},buttonAction{2,0,0,{}},activeScheme{3,0,0,{}};
static ULONGLONG currentPowerGeneration(){return fixtureGeneration;}
static std::function<void()> afterFileTimeRead;
static ULONGLONG sgNowFileTime(){const auto now=fixtureFileTime;const auto hook=std::exchange(afterFileTimeRead,{});if(hook)hook();return now;}
static double sgNowEpoch(){return static_cast<double>(fixtureFileTime-epoch)/1e7;}
static ULONGLONG clockTick(){return fixtureTick;}
static void sgSleepTimeoutStop(const char*, const char* handoffVetoAtStop=nullptr) noexcept;
static bool sgButtonEntryConflicted(ULONGLONG at);
static bool sgSleepTimeoutDispatchPermitted();
static bool sgSleepTimeoutDispatchWindowCurrent(ULONGLONG at);
static bool sgSleepTimeoutCurrent();
static void sgSleepTimeoutArm(int,ULONGLONG);
// Shared publication/classification effects are outside this confirmed506 companion.
static void revokeSharedPowerMirrors() {}
static void sgBlockSharedWakeClassification(ULONGLONG) {}
static void sgStopResumeClassificationWait(const char*) {}
#ifdef YMCC_SLEEP_LATE_WAKE_ENABLE
// No classification owner is created by these late507/sender cases.
// Entry observation/discovery and the complete classifier run in the joined consumer.
static void sgCompleteSharedWakeClassification(ULONGLONG) {}
static bool sgResumeClassificationOwned(ULONGLONG) {return false;}
static bool sgClassifyAgedNonUserWake(ULONGLONG,ULONGLONG,ULONGLONG){throw std::runtime_error("unselected classification owner");}
static void sgFinishResumeClassification(const char*,ULONGLONG) {throw std::runtime_error("unselected classification owner");}
static bool sgEntryFailureLifecycleAllowed() {if(g_powerLifecycle.load()==PowerLifecycle::Resuming)return false; throw std::runtime_error("unselected entry lifecycle");}
#endif
// No recovery worker is created by this confirmed506 companion.
static void sgCancelRetryAdmission(SgRetryKind) {}
static bool sgRetryAdmissionHeld(SgRetryKind,unsigned long long,ULONGLONG) {return false;}
static void sgDeferRetryAdmission(SgRetryKind,ULONGLONG,ymcc::sleeprequest::CompletionWitness,ULONGLONG,ULONGLONG) {throw std::runtime_error("unselected worker admission deferral");}
static bool fixtureClassificationHeld=false;
static bool sgResumeClassificationHeld(ULONGLONG) {return fixtureClassificationHeld;}
// This companion never creates a raw/classified entry-observation episode.
// Existing explicit EntryFailure sender tests do not grant such a ticket.
// Full observation predicates/handoff execute only in the actual joined leaf.
[[maybe_unused]] static bool sgResumeEntryObservationPresent(ULONGLONG) {return false;}
[[maybe_unused]] static bool sgResumeEntryObservationHeld(ULONGLONG) {return false;}
[[maybe_unused]] static bool sgJoinResumeEntryObservation() {return false;}
[[maybe_unused]] static void sgResumeEntryObservationRememberExit(int,ULONGLONG) {}
[[maybe_unused]] static void sgResumeEntryObservationInterrupt(int,ULONGLONG,ULONGLONG) {throw std::runtime_error("unselected entry-observation interruption");}
static bool sgSleepTimeoutDeferClassification();
static bool sgSleepTimeoutSuccessAfter(ULONGLONG);
static bool sgContinuedWakeAge(ULONGLONG&);
static ULONGLONG sgSleepTimeoutSuccessfulExitTime();
static bool sgUnclassifiedKernelExitSupersedes(ULONGLONG,ULONGLONG) noexcept;
static bool sgUnclassifiedClassicResumeAfter(ULONGLONG,ULONGLONG) noexcept;
static ULONGLONG sgSleepTimeoutOriginalIntent();
static void sgStartSleepRetry(SgRetryKind,const char*,const ymcc::sleeprequest::CompletionWitness* originalSuccess=nullptr,ULONGLONG originalLatestEntry=0,ULONGLONG originalEntryCutoff=0);
static bool sgKernelPowerWakePredatesLatestEntry(int,ULONGLONG,ULONGLONG*);
static bool sgSleepTimeoutSupersededByKernelEntry();
static void sgObserveUnattributedSleepRetryFailure(const char*,int=-1,ULONGLONG=0);
static void sgScheduleNextSleepRetry(const char*);
static bool sgSleepRetryActive(){return g_sgRetryInProgress&&g_sgTask.retryKind!=SgRetryKind::None;}
static bool sgModernStandbyRepairSupported(){return capabilitiesKnown&&modern;}
static std::atomic<ULONGLONG> g_sgLastKernel507EventFileTime{0};
#ifdef YMCC_SLEEP_LATE_WAKE_ENABLE
static bool sgNonUserWakeGuardEnabled();
static bool sgExternalDeviceWakeIntentAge(ULONGLONG&);
static std::optional<ULONGLONG> sgConfirmedUnexpectedRetryEntry(ULONGLONG,ULONGLONG,ULONGLONG,const SgInternalSleepRequestState&);
static bool sgExternalDeviceWakeIntentAgeAt(ULONGLONG&,ULONGLONG,const SgInternalSleepRequestState*,ULONGLONG*);
// The dispatcher slice precedes the decision definition with its default argument.
static bool sgExternalDeviceWakeIntentAgeAt(ULONGLONG& age,ULONGLONG exit,const SgInternalSleepRequestState* cycle){
    return sgExternalDeviceWakeIntentAgeAt(age,exit,cycle,nullptr);
}
static bool sgObserveNonUserWake(const char*,ULONGLONG);
static void sgEvaluateExternalDeviceWake();
static void sgClearUnexpectedWake(const char*,bool,ULONGLONG,ULONGLONG);
// The timeout slices precede the late-wake definition and its default.
// The actual non-template definition takes precedence once visible.
template<class = void> static void sgClearUnexpectedWake(const char* source,bool clear,ULONGLONG through=0){
    sgClearUnexpectedWake(source,clear,through,0);
}

static std::atomic<int> g_sgLastKernel506Reason{1};
static ULONGLONG g_sgIgnoredEarlyWakeFileTime=0,g_sgLastS0WakeTick=0,g_sgLastPowerButtonWakeTick=0;
// Legacy fact-monitor preference is extracted from main, not a high-frequency gate.
static unsigned uiRecoveryCalls=0,fanExitCalls=0,monitorEntryTimerStops=0;
static std::function<void()> duringModernWake;
static ULONGLONG steamArmGeneration=0;
static void sgAbnormalStop(const char*){}
static void sgStopMonitorEntryFailureTimer(const char*){++monitorEntryTimerStops;}
static void sgHandleModernStandbyWake(bool,ULONGLONG,unsigned long long=0,std::uint64_t=0,std::uint64_t* =nullptr){++uiRecoveryCalls;if(duringModernWake)duringModernWake();}
static void sleepRecoveryAutoArm(ULONGLONG generation){++uiRecoveryCalls;steamArmGeneration=generation;}
static void sgReportSleepDisplayRelight() noexcept {} // UI diagnostics outside this fixture.
static const char* sgKernelPowerReasonName(int){return "inert-reason-label";}
#else
static bool sgNonUserWakeGuardEnabled(){return false;}
static bool sgExternalDeviceWakeIntentAge(ULONGLONG& age){age=0;return false;}
static std::optional<ULONGLONG> sgConfirmedUnexpectedRetryEntry(ULONGLONG,ULONGLONG,ULONGLONG,const SgInternalSleepRequestState&){
    throw std::runtime_error("unselected unexpected-wake cycle proof");
}
[[maybe_unused]] static bool sgExternalDeviceWakeIntentAgeAt(ULONGLONG&,ULONGLONG,const SgInternalSleepRequestState*,ULONGLONG* =nullptr){
    throw std::runtime_error("unselected unexpected-wake age");
}
#endif
static bool sgAbnormalPermitted(){return false;}
static bool sgAbnormalDispatchReady(){return false;}
static bool sgAbnormalObserveOwnedRetry(ULONGLONG,ULONGLONG){return false;}
static void sgAbnormalOwnedRetryResult(ULONGLONG,ULONGLONG,bool){}
static json sgSleepEnvironmentSnapshot(){return {{"port","inert-environment"}};}
static void traceLog(const char*,...){}
static bool lastCancellationDeferredRecovery=false;
static void sgRecordFact(const char* event,const json& details){
    if(std::string_view(event)=="sleep-retry-canceled")lastCancellationDeferredRecovery=details.at("recoveryDeferredForEntry").get<bool>();
    facts.emplace_back(event,details);if(afterLog)afterLog(event);
    if(throwLogEvent==event)throw std::runtime_error("inert-log-write-failure");
}
static void sgFinishSleepRetryFailure(const char*,const SgSleepRetryFailureScope* = nullptr,ULONGLONG = 0){++finishes;g_sgRetryInProgress=false;g_sgRetryDueTick=0;timers.erase(retryTimerId);}
static void sgAbortSleepIntent(const char* reason, ULONGLONG){++aborts;g_sgRetryInProgress=false;sgSleepTimeoutStop(reason);}
static std::atomic<bool> g_sensorSuspendCallbackActive{false};
static void sgRevokeResumeEntryObservation(){}
static void publishSharedPowerLifecycle(const char*,bool=false){}
static void sgStopSleepRetry(bool=false);
static void sgCancelEntryFailureRetry(const char*,SgRetryKind=SgRetryKind::EntryFailure,bool=false);
#ifndef YMCC_SLEEP_LATE_WAKE_ENABLE
static void sgCompleteSharedWakeClassification(ULONGLONG){}
static void sgStopMonitorEntryFailureTimer(const char*){}
static void sgClearUnexpectedWake(const char*,bool){}
#endif
static void sgClearInternalSleepRequest(const char*){++markerClears;g_sgInternalSleepRequest={};}
static std::string sgFormatFactFileTime(ULONGLONG time){return std::to_string(time);}
static bool sgPrepareSleepPrivilege(SgSystemSleepRequestResult& result){result.privilegeRequired=true;result.shutdownPrivilegeEnabled=!privilegeDenied;result.shutdownPrivilegeError=privilegeDenied?ERROR_NOT_ALL_ASSIGNED:ERROR_SUCCESS;const auto hook=std::move(afterPrivilege);afterPrivilege=nullptr;if(hook)hook();return result.shutdownPrivilegeEnabled;}
static void stopPowerResumeWatchdog(){}
static void closeHardwareWriteGate(const char*){}
static struct FanBoundaryPort {void retryBoundary(ULONGLONG,ULONGLONG){++boundaryCalls;}} g_fanPhysicalWake;
static BOOL killTimer(HWND,UINT_PTR id){++timerKills;timers.erase(id);return TRUE;}
static UINT_PTR setTimer(HWND,UINT_PTR id,UINT delay,TIMERPROC){++timerWrites;check(id==timeoutTimerId||id==retryTimerId,"timeout uses only original timeout/retry timer IDs");if(!timerAvailable)return 0;timers[id]=fixtureTick+delay;return id;}
static DWORD activePowerScheme(void*,GUID** value){++powerReads;if(!activeSchemeKnown)return ERROR_ACCESS_DENIED;*value=&activeScheme;return ERROR_SUCCESS;}
static DWORD readAction(void*,const GUID* scheme,const GUID* subgroup,const GUID* setting,ULONG* value,bool ac){
    check(scheme&&InlineIsEqualGUID(*scheme,activeScheme)&&subgroup==&buttonGroup&&setting==&buttonAction,"actual action reader uses system button subgroup/current plan");
    *value=ac?acAction:dcAction;return (ac?acKnown:dcKnown)?ERROR_SUCCESS:ERROR_ACCESS_DENIED;
}
static DWORD fixtureReadAc(void* h,const GUID* p,const GUID* g,const GUID* s,ULONG* v){return readAction(h,p,g,s,v,true);}
static DWORD fixtureReadDc(void* h,const GUID* p,const GUID* g,const GUID* s,ULONG* v){return readAction(h,p,g,s,v,false);}
static DWORD fixtureButtonAccess(POWER_DATA_ACCESSOR side,const GUID* setting){
    check((side==ACCESS_AC_POWER_SETTING_INDEX||side==ACCESS_DC_POWER_SETTING_INDEX)&&setting==&buttonAction,
          "actual action reader checks applicable button policy");
    return ERROR_SUCCESS;
}
static HLOCAL freeScheme(HLOCAL p){check(p==&activeScheme,"action reader frees only inert active scheme");return nullptr;}
static BOOL powerStatus(SYSTEM_POWER_STATUS* value){value->ACLineStatus=acLine;const auto hook=std::move(afterPowerRead);afterPowerRead=nullptr;if(hook)hook();return statusKnown?TRUE:FALSE;}
static BOOLEAN powerCapabilities(SYSTEM_POWER_CAPABILITIES* value){
    ++capabilityReads;*value={};
    value->AoAc=(liveAoAcOverride<0?modern:liveAoAcOverride==1)?TRUE:FALSE;
    value->SystemS3=classic?TRUE:FALSE;value->SystemS4=TRUE;value->HiberFilePresent=TRUE;
    const bool readOk=liveAoAcOverride==2?false:capabilitiesKnown;
    const auto hook=std::move(afterCapabilityRead);afterCapabilityRead=nullptr;if(hook)hook();
    return readOk?TRUE:FALSE;
}
static void setError(DWORD value){lastError=value;}
static DWORD getError(){return lastError;}
static BOOLEAN suspend(BOOLEAN hibernate,BOOLEAN force,BOOLEAN disableWake){++apiCalls;apiArguments.push_back({hibernate,force,disableWake});lastError=apiError;return apiAccepted?TRUE:FALSE;}
[[maybe_unused]] static LRESULT monitorCommand(HWND,UINT message,WPARAM command,LPARAM value,UINT,UINT,PDWORD_PTR){check(message==WM_SYSCOMMAND&&command==SC_MONITORPOWER&&value==2,"negative sender uses only inert monitor-off boundary");++monitorCalls;return 1;}
#define SendMessageTimeoutW monitorCommand
#define SG_SLEEP_TIMEOUT_TIMER_ID timeoutTimerId
#define SG_RETRY_TIMER_ID retryTimerId
#define GUID_SYSTEM_BUTTON_SUBGROUP buttonGroup
#define GUID_POWERBUTTON_ACTION buttonAction
#define PowerGetActiveScheme activePowerScheme
#define PowerReadACValueIndex fixtureReadAc
#define PowerReadDCValueIndex fixtureReadDc
#define PowerSettingAccessCheck fixtureButtonAccess
#define LocalFree freeScheme
#define GetSystemPowerStatus powerStatus
#define GetPwrCapabilities powerCapabilities
#define SetSuspendState suspend
#define GetTickCount64 clockTick
#define SetLastError setError
#define GetLastError getError
#define SetTimer setTimer
#define KillTimer killTimer
}
namespace ymcc::powerSource {
struct Snapshot{bool readable,known;int ac;std::uint64_t revision=0;};
static Snapshot snapshot(){
    SYSTEM_POWER_STATUS status{};
    const auto revision=sleep_timeout_fixture::sourceRevision;
    const bool readable=sleep_timeout_fixture::powerStatus(&status)!=FALSE;
    const auto notified=sleep_timeout_fixture::notifiedSource;
    if(notified>=0)return {readable,true,notified,revision};
    return {readable,readable&&status.ACLineStatus<=1,status.ACLineStatus,revision};
}
}
namespace sleep_timeout_fixture {
// This companion selects the original confirmed506/action-policy cases only.
// PBT/query/worker execution is covered by the joined non-user consumer. An
// accidental discovery here is a hard refusal, never synthetic Reason1.
static unsigned unselectedTimeoutSourceCalls=0;
static void (*afterSharedPowerRead)()=nullptr;
static std::atomic<std::uint64_t> g_sharedPowerSuspendSerial{1};
static std::atomic<std::uint64_t> g_sharedPowerPublicationRevision{0};
static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* out,uint32_t) noexcept {
 *out={};out->generation=currentPowerGeneration();out->suspendSerial=g_sharedPowerSuspendSerial.load(std::memory_order_acquire);
 out->observedNotificationSequence=g_sleepPowerDispatch.observedSequence();
 out->publicationRevision=g_sharedPowerPublicationRevision.load(std::memory_order_acquire);
 out->phase=static_cast<uint32_t>(g_powerLifecycle.load());out->flags=ymcc::sleeppower::kKnown;
 if(g_sleepPowerDispatch.pendingSuspend())out->flags|=ymcc::sleeppower::kNotificationPending;
 if(const auto hook=std::exchange(afterSharedPowerRead,nullptr))hook();
 return 1;
}
static bool poolTrySubmitExisting(std::function<void()>) noexcept {++unselectedTimeoutSourceCalls;return false;}
static void sgRememberKernelSleepEntry(int,ULONGLONG){throw std::runtime_error("unselected original-source publication");}
#ifdef YMCC_SLEEP_LATE_WAKE_ENABLE
static void sgRefreshSleepTriggerOrigin();
#else
static void sgRefreshSleepTriggerOrigin(){throw std::runtime_error("unselected source refinement");}
#endif
static std::string W2U(const wchar_t*){throw std::runtime_error("unselected source render");}
static ULONGLONG sgKernelPowerEventFileTime(const std::string&){throw std::runtime_error("unselected source parse");}
static int sgKernelPowerEventId(const std::string&){throw std::runtime_error("unselected source parse");}
static int sgKernelPowerReason(const std::string&){throw std::runtime_error("unselected source parse");}
static EVT_HANDLE WINAPI unselectedEvtQuery(EVT_HANDLE,LPCWSTR,LPCWSTR,DWORD){++unselectedTimeoutSourceCalls;return nullptr;}
static BOOL WINAPI unselectedEvtNext(EVT_HANDLE,DWORD,PEVT_HANDLE,DWORD,DWORD,PDWORD){throw std::runtime_error("unselected query");}
static BOOL WINAPI unselectedEvtRender(EVT_HANDLE,EVT_HANDLE,DWORD,DWORD,PVOID,PDWORD,PDWORD){throw std::runtime_error("unselected render");}
static BOOL WINAPI unselectedEvtClose(EVT_HANDLE){throw std::runtime_error("unselected event handle");}
static BOOL unselectedTimeoutPost(HWND,UINT,WPARAM,LPARAM){throw std::runtime_error("unselected worker post");}

static SgSleepMode sgPowerButtonSleepMode();
static bool sgKnownIdleDisplayExit(ULONGLONG at) noexcept;
static bool sgNonUserWakeAccountingDenied(ULONGLONG at) noexcept;
// The timeout replay has no battery history store.
// This residency matrix has no enabled hibernate-on-rejection policy.
static std::atomic<ULONGLONG> g_sgFailureS4Since{0};
static std::uint64_t sgFailureSupplyRevision(){
    if(g_sgFailureS4Since.load())throw std::runtime_error("unmodelled S4 supply");
    return 0;
}
static ymcc::sleeprepair::TerminalResult sgFailureAfterRejection(
    const SgSystemSleepRequestResult&,const ymcc::sleeprepair::TerminalTicket&,
    std::uint64_t,std::uint64_t,SgRetryKind,const std::function<bool()>&){
    throw std::runtime_error("unexpected terminal S4 request");
}
namespace sleepBatteryHistory {
static void displayFact(ULONGLONG,ULONGLONG,bool,const char* = nullptr) noexcept {}
static void terminalReceipt(ULONGLONG,ymcc::sleeprepair::TerminalResult){
    throw std::runtime_error("unexpected terminal S4 receipt");
}
static void outcome(const char*,ULONGLONG) noexcept {}
static void retry(ULONGLONG,const char*,bool,ULONGLONG=0,ULONGLONG=0) noexcept {}
}
static std::atomic<ULONGLONG> g_sgDisplayRetryOrigin{0};
// No display or power endpoint in this replay. Fail on an unexpected dispatch.
#ifdef YMCC_SLEEP_LATE_WAKE_ENABLE
static bool sgButtonDisplaySend(ULONGLONG,bool,ULONGLONG*,ULONGLONG*);
static std::string g_sgMode="custom";
static ULONGLONG sgDisplayGeneration=0,sgDisplaySent=0,sgDisplayIntent=0;
static std::atomic<int> g_sgLastKernel507Reason{-1};
static struct {void record(ULONGLONG,ULONGLONG,ULONGLONG,ULONGLONG,bool){}} sgDisplayObservation;
static bool allowFixtureDisplay=false;
static unsigned displayCalls=0;
static LRESULT fixtureDisplayOnly(HWND,UINT msg,WPARAM cmd,LPARAM value){
    if(!allowFixtureDisplay||msg!=WM_SYSCOMMAND||cmd!=SC_MONITORPOWER||value!=2)throw std::runtime_error("wrong display endpoint");
    ++displayCalls;return 0;
}
#else
static ULONGLONG sgDisplaySent=0;
static bool sgButtonDisplaySend(ULONGLONG,bool,ULONGLONG*,ULONGLONG*){throw std::runtime_error("unselected display retry");}
#endif
#ifdef YMCC_SLEEP_LATE_WAKE_ENABLE

static bool sgEntryFailureWindowEligible(ULONGLONG,bool=false);
#endif
#include "production_timeout_bindings.inc"
#define EvtQuery unselectedEvtQuery
#define EvtNext unselectedEvtNext
#define EvtRender unselectedEvtRender
#define EvtClose unselectedEvtClose
#pragma push_macro("PostMessageW")
#undef PostMessageW
#define PostMessageW unselectedTimeoutPost
#include "sleep_timeout_native.inc"
#pragma pop_macro("PostMessageW")
#undef EvtQuery
#undef EvtNext
#undef EvtRender
#undef EvtClose
[[maybe_unused]] static const auto timeoutObservationCompileReference=&sgSleepTimeoutObserveSuspend;
[[maybe_unused]] static const auto timeoutHeldCompileReference=&sgSleepTimeoutObservationHeld;
[[maybe_unused]] static const auto timeoutOwnedIntentCompileReference=&sgSleepTimeoutOwnedOriginalIntent;
[[maybe_unused]] static const auto timeoutClassificationCompileReference=&sgSleepTimeoutClassificationComplete;
[[maybe_unused]] static const auto timeoutSettleCompileReference=&sgSleepTimeoutSettleClassification;
[[maybe_unused]] static const auto timeoutReentryCompileReference=&sgSleepTimeoutStageReentry;
[[maybe_unused]] static const auto timeoutWakeOrderCompileReference=&sgKernelPowerWakePredatesLatestEntry;
[[maybe_unused]] static const auto timeoutContinuedWakeCompileReference=&sgBindContinuedWake;
[[maybe_unused]] static const auto timeoutReentryResumeCompileReference=&sgSleepTimeoutResumeDeferredReentry;
#ifdef YMCC_SLEEP_LATE_WAKE_ENABLE
#include "production_late_wake_s4_state.inc"
#include "production_late_wake_s4_veto.inc"
static std::function<void()> duringDisplayPolicy;
static SgSleepMode readDisplayPolicy(){
    if(duringDisplayPolicy)afterPowerRead=duringDisplayPolicy;
    return sgPowerButtonSleepMode();
}
#define sgPowerButtonSleepMode readDisplayPolicy
#define DefWindowProcW fixtureDisplayOnly
#include "production_late_wake_bindings.inc"
#undef DefWindowProcW
#undef sgPowerButtonSleepMode
static void fanHostObserveKernelExit(unsigned long long,ULONGLONG,bool=false,std::uint64_t=0,ULONGLONG=0) noexcept {++fanExitCalls;}
static bool s0WakePublicationNative(ULONGLONG callbackGeneration,ULONGLONG eventFileTime,
                                    std::uint64_t finalNoSleepUs,int reason=1){
    const bool originalTimeValid=true,s0Exit=true,entryAuthority=false,hibernateWake=false;
    const bool reason1=reason==1;
    // These publication cases supply no finalized session accounting. The
    // joined retry fixture owns delivery through the separate projection port.
    const json residency;
    const auto observe=[](const char*,auto operation){operation();};
    const auto sgOfferLateRetryWakeProjection=[](ULONGLONG,ULONGLONG){};
#include "production_late_wake_publication_guard.inc"
#include "production_late_wake_publication.inc"
    return publishWakeFact;
}
static LRESULT s0WakeMessageNative(WPARAM w,LPARAM l){
    // This S0 replay has no admitted 107 or hardware grant. The Fan S4
    // replay drives the positive post-hibernate projection separately.
    const ULONGLONG g_sgAcceptedS4WakeFileTime=0;
    const auto hardwareWriteAllowed=[](){return false;};
    // The static wake schedule harness owns scan admission and timer delivery.
    const auto sgStaticScanResumeButtonDelay=[](ULONGLONG,ULONGLONG,auto){};
#include "production_late_wake_message.inc"
}
static LRESULT s0WakeMessage(WPARAM,LPARAM reason){
    const auto time=reason==1?g_sgLastPowerButtonWakeEventFileTime.load():g_sgLastKernel507EventFileTime.load();
    return s0WakeMessageNative(static_cast<WPARAM>(reason),static_cast<LPARAM>(time?time:fixtureFileTime));
}
// The whole ingress fixture exercises idle-display classification; this slice
// starts after classification and defaults to an ordinary sleep exit.
static void manualWakeCallback(ULONGLONG eventFileTime,[[maybe_unused]] ULONGLONG recordedFileTime,
                               bool leaving=true,bool reason1=true,[[maybe_unused]] bool idleDisplayExit=false,
                               std::uint64_t finalNoSleepUs=0){
    const auto callbackGeneration=currentPowerGeneration();
    const bool s0Exit=leaving;
    const int reason=reason1?1:-1;
    const json residency; // No parsed AC/DC segment in this manual-veto slice.
#include "production_late_wake_publication_guard.inc"
#include "production_late_wake_manual_callback.inc"
}
#endif
#undef SendMessageTimeoutW
#undef SG_SLEEP_TIMEOUT_TIMER_ID
#undef SG_RETRY_TIMER_ID
#undef GUID_SYSTEM_BUTTON_SUBGROUP
#undef GUID_POWERBUTTON_ACTION
#undef PowerGetActiveScheme
#undef PowerReadACValueIndex
#undef PowerReadDCValueIndex
#undef PowerSettingAccessCheck
#undef LocalFree
#undef GetSystemPowerStatus
#undef GetPwrCapabilities
#undef SetSuspendState
#undef GetTickCount64
#undef SetLastError
#undef GetLastError
#undef SetTimer
#undef KillTimer
// Execute the exact current107 classification and original-time success call.
// The real callback ordering is independently bound before its first log/UI post.
static DWORD systemWakeCallback(int eventId,int targetState,ULONGLONG eventFileTime,ULONGLONG recordedFileTime,int reason=-1,
                                bool classicCurrent=true,bool ingressCurrent=true,bool handoffCurrent=true){
    const bool leaving=eventId==507;
    const auto liveClassicExitCurrent=[&]{return classicCurrent;};
    const auto sgKernelPowerIngressCurrent=[&](std::nullptr_t){return ingressCurrent;};
    const auto handoffStillCurrent=[&](const char*){return handoffCurrent;};
    constexpr auto replay=nullptr;
    const std::string xml="<EventData><Data Name='TargetState'>"+std::to_string(targetState)+"</Data></EventData>";
    [[maybe_unused]] const bool originalTimeValid=eventFileTime!=0&&eventFileTime<=recordedFileTime;
#include "production_timeout_s4_hook.inc"
    return ERROR_SUCCESS;
}
static void at(ULONGLONG ms){fixtureFileTime=epoch+ms*10000;fixtureTick=100000+ms;}
static void wake(){g_sgLastPowerButtonWakeEventFileTime=fixtureFileTime;g_sgOriginalPowerButtonWakeFileTime=fixtureFileTime;}
static void reset(){
    fixturePowerDispatch.emplace();lastCancellationDeferredRecovery=false;g_sharedPowerSuspendSerial=1;g_sharedPowerPublicationRevision=0;afterFileTimeRead=nullptr;afterSharedPowerRead=nullptr;
    g_entryFailureInterruptedAt=0;g_entryFailureDisplayOffFileTime=g_entryFailureNewOffFileTime=0;g_entryFailureQuickDeadline=0;g_entryFailureExpanded=false;g_sgLastS0WakeReason=-1;g_sgLastKernel506EventFileTime=0;
    afterLog=nullptr;afterPowerRead=nullptr;afterPrivilege=nullptr;afterCapabilityRead=nullptr;liveAoAcOverride=-1;throwLogEvent.clear();g_sgSleepTimeoutWindow={};g_sgKernelSystemWake=0;sgResetKernelPowerIntervalObservations();g_sgSleepTimeoutObservation={};g_sgSleepTimeoutGeneration=0;unselectedTimeoutSourceCalls=0;
    g_hwnd=reinterpret_cast<HWND>(1);g_guardEnabled=g_sgRetrySleepTimeout=true;g_sgRetryEntryFailure=g_sgResleepEnabled=false;g_sgRepairEligible=true;g_exitRequested=false;
    g_sgLastPowerButtonSleepIntentFileTime=g_sgLatestUserSleepEntryFileTime=epoch;g_sgLatestSleepEntryFileTime=0;g_sgLastPowerButtonWakeEventFileTime=g_sgOriginalPowerButtonWakeFileTime=g_sgClosedSleepIntentFileTime=0;
    g_sgSleepQueryGeneration=g_sgConfirmedSuspendGeneration=0;
    g_sgTask={};g_sgTask.generation=771;g_sgTask.mode=SgSleepMode::S3;g_sgInternalSleepRequest={};g_sgRetryInProgress=false;fixtureGeneration=771;g_sgPauseWorkCompletedGeneration=771;
    g_sgAutomaticSleepBudget.confirmedUserWake();g_sgAutomaticSleepTarget=ymcc::sleeprequest::Mode::None;g_sgRetryDueTick=0;g_sgSleepTriggerTick=1;g_sgSleepTriggerEpoch=0;g_powerLifecycle=PowerLifecycle::Suspending;
    timerAvailable=activeSchemeKnown=statusKnown=acKnown=dcKnown=capabilitiesKnown=modern=classic=apiAccepted=true;acLine=1;notifiedSource=-1;sourceRevision=0;acAction=dcAction=1;apiError=ERROR_ACCESS_DENIED;lastError=0;
    timerWrites=timerKills=powerReads=capabilityReads=apiCalls=finishes=aborts=markerClears=boundaryCalls=monitorCalls=0;
#ifdef YMCC_SLEEP_LATE_WAKE_ENABLE
    g_sgFailedS4Delivery={};g_sgOriginalHibernateIngress={};
    g_sgNonUserWakeObserved=false;g_sgObservedNonUserWakeFileTime=0;g_sgLastKernel507EventFileTime=0;g_sgLastKernel506Reason=1;g_sgIgnoredEarlyWakeFileTime=g_sgLastS0WakeTick=g_sgLastPowerButtonWakeTick=0;g_sgLastS0WakeReason=-1;g_sgFactMonitorEnabled=false;uiRecoveryCalls=fanExitCalls=0;
#ifdef YMCC_SLEEP_LATE_WAKE_ENABLE
    monitorEntryTimerStops=0;duringModernWake=nullptr;steamArmGeneration=0;
#endif
#endif
    timers.clear();apiArguments.clear();facts.clear();at(0);
    privilegeDenied=false;
}
static void arm(){sgSleepTimeoutArm(1,g_sgLastPowerButtonSleepIntentFileTime.load());}
static void deadline(){at(240000);sgSleepTimeoutTick();}
static void dispatch(){if(g_sgRetryDueTick>fixtureTick){const auto delta=g_sgRetryDueTick-fixtureTick;fixtureTick+=delta;fixtureFileTime+=delta*10000;}timers.erase(retryTimerId);sgDispatchSameModeRetry();}
static void completed(const std::string& fields,ULONGLONG eventTime,int reason=5,ULONGLONG generation=771){sgSleepTimeoutRecordKernel(507,reason,eventTime,generation);::productionCapture(true,"<Event><EventData>"+fields+"</EventData></Event>",eventTime,generation,reason);::captured.clear();}
static std::string windowsSession(ULONGLONG span,ULONGLONG slept,const char* status="true"){
    return "<Data Name=\"DurationInUs\">"+std::to_string(span)+"</Data><Data Name=\"SleepDurationInUs\">"+std::to_string(slept)+"</Data><Data Name=\"SleepEntered\">"+status+"</Data>";
}
static void originalEntry(ULONGLONG generation=771){sgSleepTimeoutRecordKernel(506,1,epoch,generation);}
template<class F> static void scenario(const std::string& name,F body){
    reset();const auto before=sleepEvidenceChecks;
    legacyPortCalls=0;
    try{body();for(const auto& values:apiArguments)check(values==std::array<BOOLEAN,3>{FALSE,FALSE,FALSE},name+": actual shared sender arguments are tripleFALSE");for(const auto& fact:facts)if(fact.first=="sleep-request-route-result")check(fact.second.at("arguments")==json::array({false,false,false})&&fact.second.at("hibernate")==false,name+": final shared route receipt explicitly records tripleFALSE and no hibernate");}
    catch(...){std::cerr<<"TIMEOUT_SCENARIO: "<<name<<'\n';throw;}
    check(unselectedTimeoutSourceCalls==0,name+": confirmed timeout companion did not execute source discovery");
    check(sleepEvidenceChecks>before,name+": selected scenario executed assertions");
    scenarios.push_back({{"legacySenderPortCalls",legacyPortCalls},{"name",name},{"status","passed"},{"checks",sleepEvidenceChecks-before},{"mockSuspendCalls",apiCalls},{"timerWrites",timerWrites},{"powerPlanReads",powerReads},{"sharedBudgetConsumed",g_sgAutomaticSleepBudget.requests()}});
}
} // namespace sleep_timeout_fixture
static void sgSleepTimeoutObserveCompleted(const json& evidence,unsigned long long at,unsigned long long generation,int reason) noexcept {sleep_timeout_fixture::sgSleepTimeoutObserveCompleted(evidence,at,generation,reason);}
namespace sleep_timeout_fixture {
static unsigned runTests(){
    const auto initial=sleepEvidenceChecks;scenarios=json::array();
    check(g_sgRetrySleepTimeout,"actual main.cpp timeout default is true");
    scenario("Win5 late button 506 retires an unserviced observation without retry",[]{
        // Actual 18:31 Win5 receipt followed the original 506 by 17.9538 ms.
        const auto provisional=epoch+179538ULL;
        g_sgLastPowerButtonSleepIntentFileTime=provisional;
        g_sgLatestUserSleepEntryFileTime=0;
        at(143);sgSleepTimeoutObserveSuspend();
        check(g_sgSleepTimeoutObservation.waiting&&timerWrites==1,"suspend starts exactly one observation");
        at(356022);originalEntry();
        g_sgLastPowerButtonSleepIntentFileTime=g_sgLatestUserSleepEntryFileTime=epoch;
        arm();
        check(!apiCalls&&!sgSleepRetryActive()&&timerWrites==1&&!timers.count(timeoutTimerId),
              "expired button evidence cannot dispatch or add timers");
        check(facts.size()==2&&facts.back().first=="sleep-timeout-stopped"&&
              facts.back().second.at("reason")=="observed-original-dispatch-window-expired",
              "one existing observation and one stop receipt only");
        const auto& info=facts.back().second.at("timerDeliveryV1");
        check(info.at("phaseAtStop")=="observation"&&info.at("handlerVisits")==0&&
              info.at("firstHandlerTickMs").is_null()&&info.at("lastHandlerTickMs").is_null(),
              "no timer handler ran while observing this suspend");
        check(info.at("expiredEntryFileTime100ns")==std::to_string(epoch)&&
              info.at("expiryCheck100ns")==std::to_string(fixtureFileTime)&&
              facts.back().second.at("originalHumanIntent100ns")==provisional,
              "preserve both original Windows time and provisional receipt");
    });
    scenario("delayed provisional timer after long sleep is not a confirmed 506 or a retry",[]{
        sgSleepTimeoutObserveSuspend();at(27471779);sgSleepTimeoutTick();
        check(facts.size()==2&&facts.back().second.at("reason")=="observation-dispatch-window-expired"&&
              !apiCalls&&!unselectedTimeoutSourceCalls&&timerWrites==1&&!timers.count(timeoutTimerId),
              "late timer retires without a new read, deadline or power action");
        const auto& info=facts.back().second.at("timerDeliveryV1");
        check(info.at("observationExpiryCheck100ns")==std::to_string(fixtureFileTime)&&
              info.at("observationElapsedMs")==27471779&&info.at("expiredEntryFileTime100ns").is_null()&&
              info.at("expiryCheck100ns").is_null()&&info.at("handlerVisits")==1,
              "provisional age remains separate from missing original entry proof");
    });
    scenario("timeout handler evidence stays bounded and scoped to the original arm",[]{
        arm();at(239998);sgSleepTimeoutTick();at(239999);sgSleepTimeoutTick();
        sgSleepTimeoutStop("test-stop");
        const auto& info=facts.back().second.at("timerDeliveryV1");
        check(info.at("handlerVisits")==2&&info.at("firstHandlerTickMs")==339998&&
              info.at("lastHandlerTickMs")==339999&&info.at("phaseAtStop")=="armed"&&
              info.at("observationExpiryCheck100ns").is_null()&&info.at("observationElapsedMs").is_null()&&
              info.at("expiredEntryFileTime100ns").is_null()&&info.at("expiryCheck100ns").is_null(),
              "early messages are visits, not dispatches");
        check(facts.size()==2&&timerWrites==3&&!apiCalls,"no per-visit journal write or added timer");
        sgSleepTimeoutTick();
        at(400000);g_sgLastPowerButtonSleepIntentFileTime=g_sgLatestUserSleepEntryFileTime=fixtureFileTime;
        arm();sgSleepTimeoutStop("next-stop");
        check(facts.size()==4&&facts.back().second.at("timerDeliveryV1").at("handlerVisits")==0,
              "the next window does not inherit any previous or idle message");
    });
    scenario("Win5 exit counters do not change sleep success or authorize repair",[]{
        const auto base=windowsSession(356148365,355775707)+
            "<Data Name='DripsResidencyInUs'>288872300</Data><Data Name='HwDripsResidencyInUs'>0</Data>";
        const auto capture=[&](const std::string& extra){
            ::captured.clear();
            ::productionCapture(true,"<Event><EventData>"+base+extra+"</EventData></Event>",epoch,771,1);
            check(::captured.size()==1&&::captured.back().first=="s0-low-power-residency","one existing 507 log");
            return ::captured.back().second;
        };
        auto expected=capture("");
        check(!expected.contains("windowsExit")&&expected.at("originalFileTime100ns")==std::to_string(epoch)&&
              expected.at("eventAgeAtCallbackMs")==0&&expected.at("windowsEntryOutcome")=="entered"&&
              !expected.at("hardwareZeroIsConclusive").get<bool>()&&!expected.at("automaticRepairAuthorized").get<bool>(),
              "no exit fields fabricated, no hardware verdict");
        auto present=capture("<Data Name='ExitLatencyInUs'>366195</Data>"
            "<Data Name='ModernSleepEnabledActionsBitmask'>7</Data><Data Name='ModernSleepAppliedActionsBitmask'>0</Data>");
        check(present.at("windowsExit")==json{{"ExitLatencyInUs",366195},{"ModernSleepEnabledActionsBitmask",7},
              {"ModernSleepAppliedActionsBitmask",0}},"preserve reported zero and exit latency");
        present.erase("windowsExit");
        check(present==expected,"exit metadata leaves other evidence unchanged");
        check(capture("<Data Name='ExitLatencyInUs'>1</Data><Data Name='ExitLatencyInUs'>1</Data>"
             "<Data Name='ModernSleepEnabledActionsBitmask'>-1</Data>"
             "<Data Name='ModernSleepAppliedActionsBitmask'>18446744073709551615</Data>")==expected,
             "duplicate, malformed and sentinel counters stay unknown");
        ::captured.clear();
        check(!apiCalls&&!timerWrites,"507 evidence starts no work");
    });
    scenario("idle display 506 preserves the last qualified control suspend entry",[]{
        sgSleepTimeoutRecordKernel(506,12,epoch-300,771);
        check(sgLatestKernelControlSuspendEntryFileTime()==0 && !sgKernelControlSuspendEntryCurrent(771,epoch-300),"idle display alone does not revoke control");
        sgSleepTimeoutRecordKernel(506,1,epoch-200,771);
        sgSleepTimeoutRecordKernel(506,12,epoch-100,771);
        sgSleepTimeoutRecordKernel(507,5,epoch-50,771);
        check(!sgProvenDrainContinuation(771,epoch-200,epoch-50,epoch-100),
            "display idle cannot be a drain continuation");
        check(g_sgKernelCycles.latest().entry.at==epoch-100,"raw diagnostic evidence still includes display idle");
        check(sgLatestKernelControlSuspendEntryFileTime()==epoch-200 && sgKernelControlSuspendEntryCurrent(771,epoch-200),"display and exit cannot replace the confirmed entry");
        check(!sgKernelControlSuspendEntryCurrent(771,epoch-100) && !sgKernelControlSuspendEntryCurrent(772,epoch-200),"wrong timestamp and generation do not admit replay");
        sgSleepTimeoutRecordKernel(506,3,epoch,772);
        check(sgLatestKernelControlSuspendEntryFileTime()==epoch && sgKernelControlSuspendEntryCurrent(772,epoch),"a later sleep can still revoke control");
        check(!sgKernelControlSuspendEntryCurrent(771,epoch-200),"a superseded entry cannot replay");
        sgResetKernelPowerIntervalObservations();
        check(sgLatestKernelControlSuspendEntryFileTime()==0,"reset clears qualified and raw boundaries");
    });
    scenario("deferred timeout rearm rechecks ownership and wake after the clock read",[]{
        for(const bool replace:{false,true}) {
            reset();arm();at(1000);
            // Inject the deferred flag at the existing window-message consumer boundary.
            g_sgSleepTimeoutReentry.publicationDeferred=true;
            ULONGLONG successorOrigin=0,successorDue=0;
            afterFileTimeRead=[&]{
                wake();
                if(!replace)return;
                at(1001);++fixtureGeneration;
                successorOrigin=fixtureFileTime;
                g_sgLastPowerButtonSleepIntentFileTime=g_sgLatestUserSleepEntryFileTime=successorOrigin;
                arm();
                successorDue=timers.at(timeoutTimerId);
            };
            sgSleepTimeoutResumeDeferredReentry();
            check(!afterFileTimeRead&&!apiCalls&&!sgSleepRetryActive(),"the rearm interleaving occurred without issuing an action");
            if(replace) {
                check(g_sgSleepTimeoutWindow.waiting&&g_sgSleepTimeoutWindow.origin==successorOrigin&&
                      timers.at(timeoutTimerId)==successorDue&&timerWrites==2,
                      "old deferred callback leaves the new button deadline and timer intact");
            } else {
                check(!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId)&&timerWrites==1,
                      "button wake during deferred clock read retires the old timer without rearming it");
            }
        }
    });
    scenario("old blocked deadline receipt cannot retire a newer button window",[]{
        arm();acAction=2;
        ULONGLONG successorOrigin=0,successorDue=0;
        afterLog=[&](const char* event){
            if(std::string_view(event)!="sleep-timeout-deadline-blocked")return;
            wake();
            at(240001);++fixtureGeneration;acAction=1;
            successorOrigin=fixtureFileTime;
            g_sgLastPowerButtonSleepIntentFileTime=g_sgLatestUserSleepEntryFileTime=successorOrigin;
            arm();
            successorDue=timers.at(timeoutTimerId);
        };
        deadline();
        check(successorOrigin&&g_sgSleepTimeoutWindow.waiting&&g_sgSleepTimeoutWindow.origin==successorOrigin,
              "old deadline cannot stop the replacement button window");
        check(timers.at(timeoutTimerId)==successorDue&&successorDue==fixtureTick+240000,
              "replacement timer keeps its own deadline");
        check(!apiCalls&&!sgSleepRetryActive(),"old timeout cannot send for the replacement intent");
    });
    scenario("239999ms early tick preserves original deadline",[]{arm();const auto first=timers.at(timeoutTimerId);at(239999);sgSleepTimeoutTick();check(g_sgSleepTimeoutWindow.waiting&&!apiCalls&&!sgSleepRetryActive()&&timers.at(timeoutTimerId)==first,"early tick rearms only remaining one millisecond");check(timerWrites==2,"early delivery has bounded single remaining timer");});
    for(const bool hibernate:{false,true})scenario(hibernate?"early timeout clock read overlaps classic completion":"early timeout clock read overlaps button wake",[=]{
        arm();at(239999);
        afterFileTimeRead=[=]{
            if(hibernate)systemWakeCallback(107,5,fixtureFileTime,fixtureFileTime);
            else wake();
        };
        sgSleepTimeoutTick();
        check(!afterFileTimeRead,"wake evidence arrives during early timer clock acquisition");
        check(timerWrites==1&&!timers.count(timeoutTimerId)&&!g_sgSleepTimeoutWindow.active(),
            "revoked timeout must not rearm during an early callback");
        const auto& evidence=facts.back().second.at("retirementEvidence");
        check(evidence.at("originGeneration")==fixtureGeneration&&evidence.at("currentGeneration")==fixtureGeneration&&
            evidence.at("buttonWake100ns")== (hibernate?json(nullptr):json(fixtureFileTime))&&
            evidence.at("systemCompletion100ns")== (hibernate?json(fixtureFileTime):json(nullptr)),
            "stop receipt retains the original scope and original-time evidence");
        deadline();dispatch();
        check(!apiCalls&&!g_sgAutomaticSleepBudget.requests(),"wake retires the original timeout without spending a request");
    });
    scenario("240000ms enters actual shared sender once",[]{arm();deadline();check(!g_sgSleepTimeoutWindow.waiting&&g_sgSleepTimeoutWindow.requested&&sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::SleepTimeout&&!apiCalls,"deadline hands off to existing scheduler");dispatch();check(apiCalls==1&&g_sgAutomaticSleepBudget.requests()==1,"actual dispatcher charges shared budget exactly once");const auto writes=timerWrites;for(unsigned i=0;i<8;++i)sgSleepTimeoutTick();check(apiCalls==1&&timerWrites==writes&&!timers.count(timeoutTimerId),"consumed oneShot never polls or duplicates accepted request");});
    scenario("late original506 uses remaining time",[]{at(230000);arm();check(timers.at(timeoutTimerId)-fixtureTick==10000,"delivery latency does not restart240seconds");deadline();dispatch();check(apiCalls==1,"late original reaches original deadline");});
    const std::array<const char*,17> continuationCases{"late exact pair with legacy fields missing","missing exit","longer sleep","new entry",
        "late matching Windows IDs","wrong exit V2 ID","wrong exit BootId","wrong successor BootId",
        "power read crosses original grace","power read leaves only original grace remainder",
        "pair recheck crosses original grace","pair recheck leaves only original grace remainder",
        "S0 becomes unknown while waiting","S0 becomes unsupported while waiting",
        "button wake during continuation clock read","button wake during pair recheck clock read",
        "button wake during paired observation clock read"};
    for(int variant=0;variant<static_cast<int>(continuationCases.size());++variant)
        scenario("Win5 continuing 507 receipt across the deadline: "+std::string(continuationCases[variant]),[=]{
        constexpr int reason=16777220;
        const auto fieldsFor=[=](unsigned boot,unsigned v2){
            if(variant<4)return std::string{};
            return "<Data Name='BootId'>"+std::to_string(boot)+"</Data><Data Name='ScenarioInstanceIdV2'>"+std::to_string(v2)+"</Data>";
        };
        const auto continuing=[&](ULONGLONG stamp,ULONGLONG span,ULONGLONG sleep,unsigned v2,unsigned boot=1){
            const auto fields=windowsSession(span,sleep)+"<Data Name='IsCsSessionInProgressOnExit'>true</Data>"+fieldsFor(boot,v2);
            const auto xml="<Event><EventData>"+fields+"</EventData></Event>";
            sgSleepTimeoutRecordKernel(507,reason,stamp,771,true,false,sgKernelExitIdentity(ymcc::sleep_residency::makeEvidence(xml)));
            check(!::productionCapture(true,xml,stamp,771,reason),
                "a continuing exit is not a public final wake");
            ::captured.clear();
        };
        const auto successor=[&](ULONGLONG stamp,unsigned v2,unsigned boot=1){
            sgSleepTimeoutRecordKernel(506,reason,stamp,771,false,false,
                sgKernelEntryIdentity("<Event><EventData>"+fieldsFor(boot,v2)+"</EventData></Event>"));
            g_sgLatestSleepEntryFileTime=stamp;
        };
        sgSleepTimeoutRecordKernel(506,1,epoch,771,false,false,
            sgKernelEntryIdentity("<Event><EventData>"+fieldsFor(1,25)+"</EventData></Event>"));
        arm();
        at(1105);continuing(epoch+11034825ULL,1104303,1073547,25);successor(epoch+11041431ULL,27);
        at(19564);continuing(epoch+195617623ULL,18458336,1007398,27);successor(epoch+195624044ULL,29);
        at(242279);successor(epoch+2422781025ULL,31,variant==7?2:1);
        if(variant==8||variant==9)afterPowerRead=[=]{at(variant==8?270000:269999);};
        if(variant==14)afterPowerRead=[]{afterFileTimeRead=[]{wake();};};
        sgSleepTimeoutTick();
        if(variant==14){
            check(g_sgLastPowerButtonWakeEventFileTime==fixtureFileTime,"button wake published during evidence clock read");
            check(!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId)&&!g_sgSleepTimeoutEvidenceEndTick,
                "manual wake blocks stale continuation timer");
            check(!apiCalls&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),"manual wake cannot spend a retry");
            return;
        }
        if(variant==8||variant==9){
            check(!afterPowerRead&&!apiCalls&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),
                "late plan read remains observation-only");
            if(variant==8)check(!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId),
                "plan read crossing original grace cannot arm stale continuation observation");
            else check(g_sgSleepTimeoutWindow.waiting&&timers.at(timeoutTimerId)==fixtureTick+1,
                "slow plan read cannot extend the remaining continuation observation");
            at(270000);sgSleepTimeoutTick();
            check(!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId)&&!apiCalls,
                "continuation expires at the original cutoff");
            return;
        }
        if(variant==7){
            check(!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId)&&!apiCalls&&
                !g_sgAutomaticSleepBudget.requests(),"conflicting successor boot rejects even pending observation");
            return;
        }
        check(g_sgSleepTimeoutWindow.waiting&&g_sgSleepTimeoutWindow.origin==epoch&&
            timers.count(timeoutTimerId)&&timers.at(timeoutTimerId)==fixtureTick+1000,
            "one missing continuing exit behind a proved prefix keeps observation for one recheck");
        check(!sgSleepTimeoutDispatchPermitted()&&!sgSleepRetryActive(),"waiting cannot start the shared sender");
        const auto writes=timerWrites;
        if(variant==12||variant==13){
            capabilitiesKnown=variant==13;modern=variant==12;
            at(243279);sgSleepTimeoutTick();
            check(!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId)&&timerWrites==writes&&
                !apiCalls&&!g_sgAutomaticSleepBudget.requests(),"revocation retires the evidence timer without sending or rearming");
            return;
        }
        at(243000);
        if(variant==0||variant==2||variant>=4)
            continuing(epoch+2422762806ULL,222714334,variant==2?10000000:1004539,variant==5?27:29,variant==6?2:1);
        if(variant==3){successor(fixtureFileTime,33);continuing(epoch+2422762806ULL,222714334,1004539,29);}
        sgSleepTimeoutTick();
        check(timerWrites==writes,"early timer message cannot spend the one recheck or reset its timer");
        at(243279);
        if(variant==15||variant==16){
            if(variant==15)afterFileTimeRead=[]{afterFileTimeRead=[]{wake();};};
            else {
                sgSleepTimeoutTick();
                check(g_sgSleepTimeoutEvidenceEndTick&&!g_sgSleepTimeoutPendingExitTick,"confirmed pair retains observation only");
                at(243280);afterFileTimeRead=[]{wake();};
            }
            const auto beforeWake=timerWrites;
            sgSleepTimeoutTick();
            check(g_sgLastPowerButtonWakeEventFileTime==fixtureFileTime&&timerWrites==beforeWake,
                "manual wake during observation clock read cannot renew timer");
            check(!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId)&&!g_sgSleepTimeoutEvidenceEndTick&&
                !apiCalls&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),"manual wake retires observation without sending");
            return;
        }
        if(variant>=10){
            afterFileTimeRead=[=]{at(variant==10?270000:269999);};
            sgSleepTimeoutTick();
            check(!afterFileTimeRead&&!apiCalls&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),
                "late pair recheck remains observation-only");
            if(variant==10)check(!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId)&&timerWrites==writes,
                "pair recheck crossing grace cannot rearm the observation timer");
            else check(g_sgSleepTimeoutWindow.waiting&&timers.count(timeoutTimerId)&&timers.at(timeoutTimerId)==fixtureTick+1,
                "pair recheck uses only the actual grace remainder");
            at(270000);sgSleepTimeoutTick();
            check(!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId)&&!apiCalls,
                "paired continuation still expires at the original cutoff");
            return;
        }
        sgSleepTimeoutTick();
        const bool paired=variant==0||variant==4;
        check(g_sgSleepTimeoutWindow.active()==paired&&!sgSleepTimeoutDispatchPermitted(),
            "only the exact brief pair keeps read-only observation");
        if(paired)check(timers.at(timeoutTimerId)==fixtureTick+26721,"pairing preserves the original 270-second stop");
        else check(!timers.count(timeoutTimerId),"unconfirmed or superseded pair leaves no timer");
        at(270000);sgSleepTimeoutTick();
        check(!g_sgSleepTimeoutWindow.active()&&!apiCalls&&!g_sgAutomaticSleepBudget.requests(),
            "the continuation observer expires without dispatch or budget consumption");
    });
    scenario("Win5 101742 overdue timer without a delivered 507 does not send",[]{originalEntry();arm();at(708160);sgSleepTimeoutTick();if(g_sgRetryDueTick)dispatch();check(!apiCalls&&!g_sgAutomaticSleepBudget.requests()&&!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId),"Win5 overdue timer caused an extra sleep request before completion arrived");});
    scenario("a scheduled timeout cannot send if the final dispatch runs too late",[]{arm();deadline();check(sgSleepRetryActive(),"the timely deadline must schedule before testing the sender veto");at(708160);dispatch();check(!apiCalls&&!g_sgAutomaticSleepBudget.requests()&&!g_sgSleepTimeoutWindow.active(),"late dispatch must retire without spending a request");});
    scenario("slightly overdue506 waits at most one millisecond",[]{at(245000);arm();check(timers.at(timeoutTimerId)-fixtureTick==1,"overdue intent schedules oneShot not fresh240seconds");sgSleepTimeoutTick();dispatch();check(apiCalls==1,"recent overdue original sends once");});
    scenario("manual wake before arm",[]{wake();arm();check(!g_sgSleepTimeoutWindow.active()&&!timerWrites,"wake at original timestamp blocks arm");});
    scenario("manual wake during arm power read",[]{afterPowerRead=[]{wake();};arm();check(!g_sgSleepTimeoutWindow.active()&&!timerWrites,"callback-side wake after arm read blocks timer");});
    scenario("revoked original-source transaction stops before submit",[]{
        for(const bool humanWake:{true,false}){
            reset();sgSleepTimeoutObserveSuspend();
            check(g_sgSleepTimeoutObservation.waiting&&timerWrites==1,"provisional observation holds one timer");
            if(humanWake)afterSharedPowerRead=[]{afterFileTimeRead=[]{wake();};};
            else afterSharedPowerRead=[]{afterFileTimeRead=[]{++g_sharedPowerSuspendSerial;};};
            deadline();
            check(!afterSharedPowerRead&&!afterFileTimeRead,"revocation occurred after the snapshot and during submit time capture");
            check(timerWrites==1&&!timers.count(timeoutTimerId)&&!unselectedTimeoutSourceCalls&&!apiCalls,
                "revoked source transaction cannot register completion timer, submit or request sleep");
            check(!g_sgSleepTimeoutObservation.waiting&&!g_sgSleepTimeoutObservation.job,"old source transaction is retired");
        }
    });
    scenario("revoked original-source result stops before publication",[]{
        for(const int revocation:{0,1,2}){
            reset();sgSleepTimeoutObserveSuspend();at(240000);
            auto job=std::make_shared<SgSleepTimeoutOriginalJob>();
            check(ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,job->power),"capture the original job scope");
            job->observed=job->intent=job->entry=epoch;
            job->completedTick=fixtureTick-1;job->completionDueTick=fixtureTick+1;job->complete=true;
            g_sgSleepTimeoutObservation.job=job;
            if(revocation==0)afterSharedPowerRead=[]{afterFileTimeRead=[]{wake();};};
            else if(revocation==1)afterSharedPowerRead=[]{afterFileTimeRead=[]{++g_sharedPowerSuspendSerial;};};
            else afterSharedPowerRead=[]{afterFileTimeRead=[]{++fixtureTick;};};
            sgSleepTimeoutTick();
            check(!afterSharedPowerRead&&!afterFileTimeRead,"revocation occurred during completion time capture");
            check(job->retired&&!g_sgSleepTimeoutObservation.waiting&&!g_sgSleepTimeoutWindow.active()&&
                timerWrites==1&&!timers.count(timeoutTimerId)&&!apiCalls&&!g_sgAutomaticSleepBudget.requests(),
                "revoked result cannot publish evidence, arm or spend a request");
        }
    });
    scenario("queued original-source worker checks S0 at the Windows query boundary",[]{
        for(const int revocation:{0,1,2,3,4}){
            reset();at(240000);
            const auto owner=std::make_shared<SgSleepTimeoutOriginalJob>();
            auto& job=*owner;
            check(ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,job.power),"capture the queued job scope");
            job.observed=job.intent=epoch;
            job.completionDueTick=fixtureTick+2000;
            if(revocation==1)modern=false;
            if(revocation==2)capabilitiesKnown=false;
            if(revocation==3)afterSharedPowerRead=[]{modern=false;};
            if(revocation==4)afterSharedPowerRead=[]{capabilitiesKnown=false;};
            sgSleepTimeoutReadOriginal(owner);
            check(!afterSharedPowerRead,"the late capability change occurs during the reader's shared-power check");
            check(unselectedTimeoutSourceCalls==(revocation==0?1u:0u),"only a current S0 receipt may reach the Windows query");
            if(revocation)check(job.error==ERROR_CANCELLED&&!job.entry&&!sgSleepTimeoutWorkerCurrent(job),
                "the revoked reader neither supplies evidence nor authorizes a completion post");
            check(!timerWrites&&!apiCalls&&!g_sgAutomaticSleepBudget.requests(),"a source worker cannot create a timer or spend a request");
        }
    });
    scenario("manual wake during provisional timeout clock read",[]{
        for(const auto elapsed:{1000ULL,240000ULL}){
            reset();sgSleepTimeoutObserveSuspend();
            check(g_sgSleepTimeoutObservation.waiting&&timerWrites==1,"provisional observation holds exactly one timer");
            at(elapsed);afterFileTimeRead=[]{wake();};sgSleepTimeoutTick();
            check(!afterFileTimeRead&&!g_sgSleepTimeoutObservation.waiting&&!g_sgSleepTimeoutObservation.job,
                "manual wake retires the provisional observer before rearm or source discovery");
            check(timerWrites==1&&!timers.count(timeoutTimerId)&&!apiCalls&&!g_sgAutomaticSleepBudget.requests(),
                "manual wake cannot leave another timer or spend a request");
        }
    });
    scenario("provisional suspend cannot reserve observation across a generation change",[]{
        at(1000);
        afterFileTimeRead=[]{++fixtureGeneration;g_sgTask.generation=fixtureGeneration;g_sgLastPowerButtonSleepIntentFileTime=fixtureFileTime;};
        sgSleepTimeoutObserveSuspend();
        check(!afterFileTimeRead&&!g_sgSleepTimeoutObservation.waiting&&!timerWrites&&!apiCalls,
            "a provisional observation retired during time capture must not schedule");
        sgSleepTimeoutObserveSuspend();
        check(g_sgSleepTimeoutObservation.waiting&&g_sgSleepTimeoutObservation.generation==fixtureGeneration&&
            g_sgSleepTimeoutObservation.origin==fixtureFileTime&&timerWrites==1&&!apiCalls,
            "the next generation may observe its own suspend without issuing a request");
    });
    scenario("successor entry during arm time read",[]{
        originalEntry();at(1000);
        afterFileTimeRead=[]{g_sgLatestSleepEntryFileTime=fixtureFileTime;};
        arm();
        check(!afterFileTimeRead&&!g_sgSleepTimeoutWindow.active()&&!timerWrites&&!apiCalls,
            "a successor received during the time read cannot leave the old timeout armed");
        g_sgLatestUserSleepEntryFileTime=g_sgLastPowerButtonSleepIntentFileTime=fixtureFileTime;
        arm();
        check(g_sgSleepTimeoutWindow.origin==fixtureFileTime&&timerWrites==1&&timers.at(timeoutTimerId)==fixtureTick+240000,
            "the new original entry still receives its own deadline");
    });
    scenario("later original entry during arm power read",[]{
        originalEntry();at(1000);
        afterPowerRead=[]{g_sgLatestSleepEntryFileTime=fixtureFileTime;};
        arm();
        check(!g_sgSleepTimeoutWindow.active()&&!timerWrites&&!apiCalls,"superseded entry armed old timeout during applicable-action read");
        // One action sample reads the active scheme before and after its fields.
        const auto firstSampleReads=powerReads;
        check(firstSampleReads==2&&!afterPowerRead,"one in-flight sample must take and revalidate the active scheme");
        arm();
        check(powerReads==firstSampleReads&&!g_sgSleepTimeoutWindow.active()&&!timerWrites&&!apiCalls,
            "already superseded entry is refused before another power-plan read");
        g_sgLatestUserSleepEntryFileTime=g_sgLastPowerButtonSleepIntentFileTime=fixtureFileTime;
        arm();
        check(powerReads==2*firstSampleReads&&g_sgSleepTimeoutWindow.origin==fixtureFileTime&&timerWrites==1&&timers.at(timeoutTimerId)==fixtureTick+240000,"new original entry can arm its own complete deadline");
    });
    const auto recordEntryBeforePublication=[](ULONGLONG entry){
        const auto published=g_sgLatestSleepEntryFileTime.load();
        sgSleepTimeoutRecordKernel(506,1,entry,fixtureGeneration);
        check(g_sgLatestSleepEntryFileTime.load()==published&&g_sgKernelCycles.latest().entry.at==entry,
            "timeout test must isolate journal ingress before publication");
    };
    scenario("journal-only successor during arm power read",[&]{
        originalEntry();g_sgLatestSleepEntryFileTime=epoch;at(1000);afterPowerRead=[&]{recordEntryBeforePublication(fixtureFileTime);};arm();
        check(!g_sgSleepTimeoutWindow.active()&&!timerWrites&&!apiCalls,"pending successor must forbid arming the old timeout");
    });
    for(const ULONGLONG elapsed:{239999ULL,240000ULL})
        scenario(elapsed==240000?"journal-only successor at deadline":"journal-only successor before deadline",[&]{
            originalEntry();g_sgLatestSleepEntryFileTime=epoch;arm();at(elapsed-1);recordEntryBeforePublication(fixtureFileTime);
            at(elapsed);sgSleepTimeoutTick();
            check(!g_sgSleepTimeoutWindow.active()&&!sgSleepRetryActive()&&!apiCalls&&!g_sgAutomaticSleepBudget.requests(),
                "pending successor must block the previous deadline and preserve budget");
            bool diagnosed=false;for(const auto& [event,details]:facts)if(event=="sleep-timeout-deadline-blocked")
                diagnosed=details.at("newerOriginalEntry")==true&&details.at("observedAt100ns")==fixtureFileTime&&
                    details.at("elapsedMs")==elapsed&&details.at("powerActionAuthorized")==false;
            check(diagnosed,"deadline denial should retain the actual elapsed time and newer original entry");
        });
    scenario("same generation suspend serial changes during retry cancellation",[]{
        for(bool revoke:{false,true}){
            reset();originalEntry();g_sgLatestSleepEntryFileTime=epoch;arm();deadline();
            const auto boundary=g_sleepPowerDispatch.observedSleepBoundarySequence();
            bool logged=false;
            afterLog=[&](const char* event){
                if(std::string_view(event)!="sleep-retry-canceled")return;
                logged=true;
                if(revoke)++g_sharedPowerSuspendSerial;
            };
            sgCancelEntryFailureRetry("timeout-setting-disabled",SgRetryKind::SleepTimeout);
            afterLog={};
            check(logged&&boundary==g_sleepPowerDispatch.observedSleepBoundarySequence()&&!sgSleepRetryActive()&&!apiCalls,
                "serial-only cancellation retires the retry without a new broadcast");
            check(aborts==(revoke?0u:1u),"retired suspend serial cannot authorize recovery after cancellation");
        }
    });
    scenario("new power button entry while logging retry cancellation owns recovery",[]{
        originalEntry();g_sgLatestSleepEntryFileTime=epoch;arm();deadline();
        check(sgSleepRetryActive(),"queued timeout before cancellation");
        at(240500);
        bool published=false;
        afterLog=[&](const char* event){
            if(std::string_view(event)!="sleep-retry-canceled")return;
            g_sgLatestSleepEntryFileTime=fixtureFileTime;
            g_sgLatestUserSleepEntryFileTime=fixtureFileTime;
            g_sgLastPowerButtonSleepIntentFileTime=fixtureFileTime;
            published=true;
        };
        sgCancelEntryFailureRetry("timeout-setting-disabled",SgRetryKind::SleepTimeout);
        afterLog={};
        check(published&&!sgSleepRetryActive()&&!apiCalls&&!timers.count(retryTimerId),"cancel retires the old timer");
        check(!aborts,"cancellation must not adopt the newer button intent for recovery");
    });
    scenario("queued timeout canceled during classification respects successor recovery",[&]{
        for(bool successor:{false,true}){
            reset();originalEntry();g_sgLatestSleepEntryFileTime=epoch;arm();deadline();
            check(sgSleepRetryActive()&&g_sgRetryDueTick,"timeout retry is queued before classification");
            fixtureClassificationHeld=true;dispatch();fixtureClassificationHeld=false;
            check(g_sgSleepTimeoutClassificationGeneration==fixtureGeneration&&!timers.count(retryTimerId),
                "classification holds the scheduled retry");
            if(successor)recordEntryBeforePublication(fixtureFileTime-10000);
            else wake();
            sgSleepTimeoutClassificationComplete(fixtureGeneration);
            dispatch();
            check(!apiCalls&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests()&&!timers.count(retryTimerId),
                "revoked retry and stale timer cannot send");
            check(lastCancellationDeferredRecovery==successor,"only successor entry owns recovery on classification cancellation");
            check(aborts==(successor?0u:1u)&&!g_sgRetryDueTick&&g_sgTask.retryKind==SgRetryKind::None,
                "production cancellation releases the retry and calls recovery only for the manual wake");
        }
    });
    scenario("journal-only successor after deadline handoff before scheduler sends",[&]{
        originalEntry();g_sgLatestSleepEntryFileTime=epoch;arm();deadline();check(sgSleepRetryActive(),"control requires one scheduled deadline");
        recordEntryBeforePublication(fixtureFileTime-10000);dispatch();
        check(!apiCalls&&!g_sgAutomaticSleepBudget.requests()&&!sgSleepRetryActive(),
            "journal-only successor retires the scheduled timeout before dispatcher admission");
        check(lastCancellationDeferredRecovery,"scheduler must leave recovery to the successor entry owner");
    });
    scenario("journal-only successor during final actual sender",[&]{
        originalEntry();g_sgLatestSleepEntryFileTime=epoch;arm();deadline();check(sgSleepRetryActive(),"control requires one scheduled deadline");
        const auto delayedEntry=fixtureFileTime-10000;
        afterLog=[&](const char* event){if(std::string(event)=="sleep-request-dispatch")recordEntryBeforePublication(delayedEntry);};
        dispatch();check(!apiCalls&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==1,
            "final veto cannot issue Windows API, open another retry, or refund the already charged attempt");
        check(lastCancellationDeferredRecovery&&!finishes&&!aborts,"final return must not recover or close a successor entry");
    });
    scenario("equal journal entry keeps the original timeout",[&]{
        recordEntryBeforePublication(epoch);arm();deadline();dispatch();
        check(apiCalls==1&&g_sgAutomaticSleepBudget.requests()==1,"equal original entry must still dispatch once");
    });
    scenario("generation changes during arm power read",[]{
        afterPowerRead=[]{++fixtureGeneration;};arm();
        check(!g_sgSleepTimeoutWindow.active()&&!timerWrites&&!apiCalls,"old original entry was transferred across a generation during applicable-action read");
    });
    scenario("manual wake before deadline tick",[]{arm();at(240000);wake();sgSleepTimeoutTick();check(!g_sgSleepTimeoutWindow.active()&&!apiCalls&&!sgSleepRetryActive(),"tick respects manual wake");});
    scenario("manual wake after deadline power read",[]{arm();afterPowerRead=[]{wake();};deadline();check(!g_sgSleepTimeoutWindow.active()&&!apiCalls&&!sgSleepRetryActive(),"post-read wake rechecked");});
    scenario("manual wake after deadline fact log",[]{arm();afterLog=[](const char* event){if(std::string(event)=="sleep-timeout-due")wake();};deadline();check(!apiCalls&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active(),"post-log wake vetoes handoff");});
    const auto routeAttempt=[]() -> const json& {
        for (const auto& [event,details]:facts)
            if(event=="sleep-request-route-result")return details.at("attempts").at(0);
        throw std::runtime_error("missing sleep route result");
    };
    const auto retryReceipt=[]() -> const json& {
        for (const auto& [event,details]:facts)
            if(event=="sleep-retry-request")return details;
        throw std::runtime_error("missing sleep retry result");
    };
    scenario("manual wake after actual sender dispatch log",[&]{
        arm();deadline();afterLog=[](const char* event){if(std::string(event)=="sleep-request-dispatch")wake();};dispatch();
        check(!apiCalls,"actual sender final callback-side cancellation wins");
        const auto& attempt=routeAttempt();
        check(attempt.at("invoked")==true && attempt.at("error")==ERROR_CANCELLED,"existing invoked field reports adapter entry even after final veto");
        check(attempt.contains("apiCall") && attempt.at("apiCall").is_null(),"post-log cancellation has no Windows API receipt");
        const auto& retry=retryReceipt();
        check(retry.value("windowsCallOutcome",std::string{})=="not-called"&&retry.at("windowsCallSerial").is_null(),
            "retry summary must not convert a local cancellation into a Windows call");
    });
    scenario("privilege rejection has no Windows API receipt",[&]{
        arm();deadline();privilegeDenied=true;dispatch();
        const auto& attempt=routeAttempt();
        check(!apiCalls && attempt.at("invoked")==true && attempt.at("error")==ERROR_NOT_ALL_ASSIGNED && attempt.at("apiCall").is_null(),"privilege rejection is an adapter result only");
    });
    for (const bool accepted:{false,true}) scenario(accepted?"Windows API acceptance receipt remains pending confirmation":"Windows API failure receipt preserves raw error",[&]{
        arm();deadline();apiAccepted=accepted;apiError=ERROR_ACCESS_DENIED;dispatch();
        const auto due=std::find_if(facts.begin(),facts.end(),[](const auto& row){return row.first=="sleep-timeout-due";});
        check(due!=facts.end()&&due->second.at("generation")==fixtureGeneration&&
            due->second.at("originalHumanIntent100ns")==epoch&&due->second.at("observedAt100ns")==epoch+240000ULL*10000&&
            due->second.at("physicalPowerAssessment")=="UNKNOWN","due fact identifies the policy check, not a physical transition");
        const auto& attempt=routeAttempt();const auto& call=attempt.at("apiCall");
        check(apiCalls==1 && call.at("accepted")==accepted && call.at("win32Error")== (accepted?ERROR_SUCCESS:ERROR_ACCESS_DENIED),"receipt describes the call and its Windows return");
        check(call.at("preflightFileTime")==fixtureFileTime && call.at("returnedFileTime")==fixtureFileTime,"receipt preserves the call time bounds");
        check(attempt.at("outcome")== (accepted?"accepted-pending-confirmation":"failed"),"Windows return is not sleep confirmation");
        check(retryReceipt().value("windowsCallOutcome",std::string{})==(accepted?"accepted-pending-confirmation":"rejected")&&
            retryReceipt().at("windowsCallSerial")==call.at("callSerial"),"retry summary must retain the attributed Windows result");
    });
    scenario("unsupported Windows call is visible in retry summary",[&]{
        arm();deadline();apiAccepted=false;apiError=ERROR_NOT_SUPPORTED;dispatch();
        const auto& call=routeAttempt().at("apiCall");const auto& retry=retryReceipt();
        check(apiCalls==1&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==1,
            "unsupported S0 call must not retry under a different sleep label");
        check(retry.value("windowsCallOutcome",std::string{})=="rejected"&&retry.at("windowsCallSerial")==call.at("callSerial")&&
            retry.at("requestError")==ERROR_NOT_SUPPORTED,"unsupported route discarded a real rejected Windows call from the retry summary");
    });
    scenario("manual wake during actual sender action read",[]{arm();deadline();afterPowerRead=[]{wake();};dispatch();check(!apiCalls,"actual dispatcher rejects wake during final applicable-plan read");});
    for(const auto evidence:{"manual", "current-s4", "old-s4"})scenario(std::string("final action snapshot with ")+evidence,[&,evidence]{
        arm();deadline();
        unsigned reads=0;
        const std::string kind=evidence;
        const std::function<void()> deliver=[&]{
            if(++reads!=4){afterPowerRead=deliver;return;}
            if(kind=="manual")wake();
            else systemWakeCallback(107,5,kind=="old-s4"?epoch-1:fixtureFileTime,fixtureFileTime);
        };
        afterLog=[&](const char* event){if(std::string(event)=="sleep-request-dispatch")afterPowerRead=deliver;};
        dispatch();
        check(reads==4&&!afterPowerRead,"evidence must arrive during the final source snapshot");
        check(!sgLatestKernelCancellationReadyVetoEntryFileTime(),"no newer kernel entry may explain the result");
        const bool callExpected=kind=="old-s4";
        check(apiCalls==unsigned(callExpected),"only evidence belonging to this intent can veto the Windows call");
        check(routeAttempt().at("apiCall").is_null()!=callExpected,"route receipt must agree with actual call count");
        if(!callExpected)check(!sgSleepRetryActive(),"late veto must not open another retry");
    });
    for(const bool expired:{false,true})scenario(expired?"final source receipt reaches timeout cutoff":"final source receipt stays inside timeout cutoff",[=]{
        arm();deadline();
        unsigned reads=0;
        const std::function<void()> advance=[&]{
            if(++reads==4)at(expired?270000:269999);
            else afterPowerRead=advance;
        };
        afterLog=[&](const char* event){if(std::string(event)=="sleep-request-dispatch")afterPowerRead=advance;};
        dispatch();
        check(reads==4&&!afterPowerRead,"timeout cutoff fixture must reach final AC/DC snapshot");
        check(apiCalls==unsigned(!expired),"final AC/DC snapshot must not extend the original dispatch window");
    });
    scenario("manual wake during the final preflight clock read",[&]{
        arm();deadline();
        unsigned reads=0;
        const std::function<void()> arrange=[&]{
            if(++reads==4)afterFileTimeRead=[]{wake();};
            else afterPowerRead=arrange;
        };
        afterLog=[&](const char* event){if(std::string(event)=="sleep-request-dispatch")afterPowerRead=arrange;};
        dispatch();
        check(reads==4&&!afterFileTimeRead&&g_sgLastPowerButtonWakeEventFileTime==fixtureFileTime,
            "manual wake must arrive while acquiring the preflight timestamp");
        check(!apiCalls&&!sgSleepRetryActive()&&routeAttempt().at("apiCall").is_null(),
            "the preflight timestamp cannot carry authority past a manual wake");
    });
    for (const int eventId : {107, 507}) for (const bool current : {true, false}) {
        const auto name=std::string("S4 at final preflight clock ")+std::to_string(eventId)+(current?" current":" older intent");
        scenario(name,[=]{
            arm();deadline();
            unsigned reads=0;
            const auto completion=current?fixtureFileTime:epoch-1;
            const std::function<void()> arrange=[&]{
                if(++reads!=4){afterPowerRead=arrange;return;}
                afterFileTimeRead=[&]{
                    systemWakeCallback(eventId,eventId==107?5:0,completion,fixtureFileTime,eventId==507?20:-1);
                };
            };
            afterLog=[&](const char* event){
                if(std::string(event)=="sleep-request-dispatch")afterPowerRead=arrange;
            };
            dispatch();
            check(reads==4&&!afterFileTimeRead&&sgSleepTimeoutSuccessfulExitTime()==completion,
                "original S4 time must publish during the final preflight clock read");
            check(apiCalls==unsigned(!current)&&routeAttempt().at("apiCall").is_null()==current,
                "only the current intent S4 completion vetoes the Windows call");
            check(g_sgAutomaticSleepBudget.requests()==1,"S4 completion must not refill the original retry budget");
            if(current)check(!sgSleepRetryActive(),"S4 completion must close the pending S0 retry");
        });
    }
    scenario("closed original cannot arm or dispatch an S0 timeout",[]{
        g_sgClosedSleepIntentFileTime=epoch;
        arm();
        check(!timerWrites&&!g_sgSleepTimeoutWindow.active(),"a closed 506 cannot arm an S0 timeout");
        reset();arm();
        g_sgClosedSleepIntentFileTime=epoch;
        deadline();
        check(!apiCalls&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&
            !g_sgAutomaticSleepBudget.requests(),"closure stops an armed timeout without spending an attempt");
        at(241000);g_sgLastPowerButtonSleepIntentFileTime=g_sgLatestUserSleepEntryFileTime=fixtureFileTime;
        arm();
        check(g_sgSleepTimeoutWindow.waiting&&g_sgSleepTimeoutWindow.origin==fixtureFileTime,
            "closure does not consume a later physical button origin");
    });
    scenario("closed original during final preflight blocks the S0 sender",[&]{
        arm();deadline();
        unsigned reads=0;
        const std::function<void()> arrange=[&]{
            if(++reads==4)afterFileTimeRead=[]{g_sgClosedSleepIntentFileTime=epoch;};
            else afterPowerRead=arrange;
        };
        afterLog=[&](const char* event){if(std::string(event)=="sleep-request-dispatch")afterPowerRead=arrange;};
        dispatch();
        check(reads==4&&!afterFileTimeRead&&g_sgClosedSleepIntentFileTime==epoch,
            "closure must arrive during the final preflight timestamp read");
        check(!apiCalls,"retired origin reached SetSuspendState");
        check(!sgSleepRetryActive(),"retired origin retained the timeout retry");
        check(routeAttempt().at("apiCall").is_null(),"retired origin reached the suspend API");
    });
    scenario("duplicate and old506 cannot reset deadline",[]{arm();const auto due=timers.at(timeoutTimerId);at(90000);arm();sgSleepTimeoutArm(1,epoch-10000);check(timerWrites==1&&timers.at(timeoutTimerId)==due&&g_sgSleepTimeoutWindow.origin==epoch,"same and older event cannot refill timer");sgSleepTimeoutStop("test-retire");arm();check(!g_sgSleepTimeoutWindow.active()&&timerWrites==1,"retired original cannot rearm");});
    scenario("old nonuser guard clears marker without losing240deadline",[]{arm();at(30000);g_sgLastPowerButtonSleepIntentFileTime=0;check(sgSleepTimeoutOriginalIntent()==epoch,"independent window retains original506 identity");deadline();dispatch();check(apiCalls==1&&g_sgAutomaticSleepBudget.requests()==1,"cleared old guard marker still reaches actual shared sender once");});
    scenario("different nonzero new marker vetoes old deadline",[]{arm();at(30000);g_sgLastPowerButtonSleepIntentFileTime=fixtureFileTime;deadline();check(!apiCalls&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active(),"new foreign original marker stops old window");});
    scenario("manual wake after old guard marker cleared still vetoes",[]{arm();at(30000);g_sgLastPowerButtonSleepIntentFileTime=0;wake();deadline();check(!apiCalls&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active(),"independent original manual-wake anchor survives inherited marker retirement");});
    scenario("new original intent owns new deadline",[]{arm();at(10000);g_sgLastPowerButtonSleepIntentFileTime=g_sgLatestUserSleepEntryFileTime=fixtureFileTime;arm();check(g_sgSleepTimeoutWindow.origin==epoch+10000*10000ULL&&timers.at(timeoutTimerId)==fixtureTick+240000,"strictly newer original arms new window");at(240000);sgSleepTimeoutTick();check(!sgSleepRetryActive()&&g_sgSleepTimeoutWindow.waiting,"stale old timer delivery cannot accelerate new intent");});
    for(const BYTE supply:{BYTE{1},BYTE{0}})for(const ULONG action:{1UL,2UL,4UL,0UL,99UL})scenario(std::string(supply?"AC":"DC")+" applicable action "+std::to_string(action),[=]{acLine=supply;acAction=supply?action:2;dcAction=supply?2:action;arm();check(g_sgSleepTimeoutWindow.active()==(action==1),"only current supply Sleep may arm; opposite supply cannot authorize");if(action==1){deadline();dispatch();check(apiCalls==1,"selected supply Sleep uses actual sender");}else check(!timerWrites&&!apiCalls,"S4 ScreenOff None unknown never dispatch");});
    for(const ULONG action:{2UL,4UL,0UL,99UL})scenario("action changes before deadline "+std::to_string(action),[=]{arm();acAction=action;deadline();check(!sgSleepRetryActive()&&!apiCalls&&!g_sgSleepTimeoutWindow.active(),"deadline rechecks current action");});
    scenario("AC round trip during timeout action assessment vetoes",[]{
        arm();afterPowerRead=[]{acLine=0;++sourceRevision;acLine=1;++sourceRevision;};deadline();
        check(sourceRevision==2&&!apiCalls&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active(),
              "equal AC endpoints cannot reuse the pre-switch timeout action");
    });
    scenario("AC to DC switch rechecks applicable action",[]{acAction=1;dcAction=4;arm();acLine=0;deadline();check(!apiCalls&&!sgSleepRetryActive(),"new DC screenoff cannot inherit AC Sleep permission");});
    for(const int source:{0,1})scenario(source?"explicit AC without aggregate status":"explicit DC without aggregate status",[=]{
        statusKnown=false;notifiedSource=source;acAction=source?1:2;dcAction=source?4:1;
        acKnown=source==1;dcKnown=source==0;
        arm();check(g_sgSleepTimeoutWindow.active(),"known supply receipt lost the current Sleep action when aggregate status was unreadable");
        deadline();dispatch();check(apiCalls==1&&g_sgAutomaticSleepBudget.requests()==1,"explicit supply Sleep must reach the existing sender once");
    });
    scenario("explicit supply switch without aggregate status",[]{
        statusKnown=false;notifiedSource=1;acAction=1;dcAction=2;
        arm();check(g_sgSleepTimeoutWindow.active(),"explicit AC Sleep did not arm");
        notifiedSource=0;++sourceRevision;
        deadline();dispatch();check(!apiCalls&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),
            "explicit DC Hibernate inherited the AC Sleep permission");
    });
    scenario("unknown current plan or action refused",[]{activeSchemeKnown=false;arm();check(!timerWrites,"unknown current scheme refuses");activeSchemeKnown=true;acKnown=false;arm();check(!timerWrites,"unreadable selected action refuses");acKnown=true;statusKnown=false;acAction=1;dcAction=2;arm();check(!timerWrites,"unknown supply with conflicting actions refuses");});
    scenario("missing original506 timestamp highwater refuses collection-time substitute",[]{g_sgLatestUserSleepEntryFileTime=0;arm();check(!g_sgSleepTimeoutWindow.active()&&!timerWrites,"absent raw506 timestamp cannot be replaced by callback collection time");g_sgLatestUserSleepEntryFileTime=epoch-1;arm();check(!g_sgSleepTimeoutWindow.active()&&!timerWrites,"different latest original timestamp cannot authorize current substitute");});
    scenario("nonReason1 and missing original506 do not arm",[]{for(int reason:{0,2,3,4,7})sgSleepTimeoutArm(reason,epoch);sgSleepTimeoutArm(1,0);sgSleepTimeoutArm(1,epoch-1);check(!timerWrites&&!g_sgSleepTimeoutWindow.active(),"idle lid programmatic and noncurrent original are not human button evidence");sgSleepTimeoutPowerBroadcast(PBT_APMSUSPEND);sgSleepTimeoutTick();check(!timerWrites&&!apiCalls,"ordinary PBT without original506 cannot manufacture timeout");});
    scenario("ROG records 27809 and 27840: 23-hour S0 screen-off is not button sleep",[]{
        constexpr ULONGLONG interval100ns=835941737969ULL;
        constexpr ULONGLONG durationUs=83592441411ULL;
        sgSleepTimeoutRecordKernel(506,20,epoch,fixtureGeneration);
        // Even matching cached timestamps cannot change the raw 506 reason.
        sgSleepTimeoutArm(20,epoch);
        check(!timerWrites&&!powerReads&&!g_sgSleepTimeoutWindow.active(),"reason 20 cannot borrow a button arm");
        g_sgLastPowerButtonSleepIntentFileTime=0;
        g_sgLatestUserSleepEntryFileTime=0;
        deadline();
        at((interval100ns+9999)/10000);
        const auto exit=epoch+interval100ns;
        completed(windowsSession(durationUs,0,"false")+
            "<Data Name=\"ScreenOffDurationInUs\">83592441153</Data>"
            "<Data Name=\"IsCsSessionInProgressOnExit\">false</Data>",exit,32);
        check(!sgSleepTimeoutSuccessAfter(epoch),"closed 507 with no sleep is not a completion witness");
        sgSleepTimeoutTick();
        dispatch();
        check(!timerWrites&&!apiCalls&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),
            "elapsed time and a terminal non-button exit do not arm, charge or send a sleep request");
    });
    for(unsigned veto=0;veto<3;++veto)scenario("OFF guard or exit at arm "+std::to_string(veto),[=]{if(veto==0)g_sgRetrySleepTimeout=false;if(veto==1)g_guardEnabled=false;if(veto==2)g_exitRequested=true;arm();check(!timerWrites&&!apiCalls,"disabled or exiting cannot arm");});
    for(unsigned veto=0;veto<3;++veto)scenario("OFF guard or exit at tick "+std::to_string(veto),[=]{arm();if(veto==0)g_sgRetrySleepTimeout=false;if(veto==1)g_guardEnabled=false;if(veto==2)g_exitRequested=true;deadline();check(!apiCalls&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active(),"disabled or exiting cannot dispatch");});
    for(bool inferred:{false,true})for(unsigned variant=0;variant<3;++variant)
        scenario("classic resume at timeout arm "+std::to_string(inferred)+"/"+std::to_string(variant),[=]{
            at(1000);
            const auto generation=currentPowerGeneration();
            g_sgKernelCycles.recordUnclassifiedClassicResume({variant==1?epoch-1:fixtureFileTime,
                variant==2?generation+1:generation});
            if(inferred)sgSleepTimeoutObserveSuspend();else arm();
            check(timerWrites==(variant==0?0u:1u),"only a current unclassified classic resume blocks the timeout timer");
            check(!apiCalls&&!sgSleepTimeoutSuccessfulExitTime(),"an unclassified classic resume never becomes completion");
        });
    scenario("S4 original107 callback vetoes before queued UIwake",[]{arm();at(239999);systemWakeCallback(107,5,fixtureFileTime,fixtureFileTime);check(g_sgSleepTimeoutWindow.waiting&&sgSleepTimeoutSuccessfulExitTime()==fixtureFileTime,"callback publishes success while UI Stop has not executed");deadline();check(!apiCalls&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active(),"timer delivered before S4 UIwake cannot send after callback success");});
    scenario("retired S4 ingress and stale 507 handoff cannot publish success",[]{
        arm();at(239999);
        systemWakeCallback(107,5,fixtureFileTime,fixtureFileTime,-1,false);
        check(sgSleepTimeoutSuccessfulExitTime()==0,"retired classic exit cannot publish success");
        systemWakeCallback(107,5,fixtureFileTime,fixtureFileTime,-1,true,false);
        check(sgSleepTimeoutSuccessfulExitTime()==0,"retired callback ingress cannot publish success");
        systemWakeCallback(507,0,fixtureFileTime,fixtureFileTime,20,true,true,false);
        check(sgSleepTimeoutSuccessfulExitTime()==0,"superseded 507 handoff cannot publish success");
        deadline();dispatch();check(apiCalls==1,"rejected callbacks leave original timeout eligible");
    });
    scenario("old S4 timestamp cannot cancel newer original intent",[]{arm();at(239999);systemWakeCallback(107,5,epoch-1,fixtureFileTime);check(sgSleepTimeoutSuccessfulExitTime()==epoch-1&&g_sgSleepTimeoutWindow.waiting,"delayed107 retains original old timestamp not collection-time replacement");deadline();dispatch();check(apiCalls==1,"old S4 callback cannot cancel new original506 deadline");});
    scenario("S4 missing original time never uses callback collection time",[]{arm();at(239999);systemWakeCallback(107,5,0,fixtureFileTime);check(sgSleepTimeoutSuccessfulExitTime()==0,"missing original107 time cannot create success witness");deadline();dispatch();check(apiCalls==1,"collection-time fallback never vetoes elapsed intent");});
    for(const int id:{107,507})scenario("future hibernate evidence cannot suppress the actual button timeout "+std::to_string(id),[=]{
        arm();at(239998);
        const auto observedAt=fixtureFileTime;
        const auto future=fixtureFileTime+10000;
        at(239999);
        systemWakeCallback(id,5,future,observedAt,20);
        check(!sgSleepTimeoutSuccessfulExitTime(),"future hibernate timestamp contaminated the shared completion watermark");
        const auto previousCompletion=epoch-1;
        systemWakeCallback(107,5,previousCompletion,observedAt);
        check(sgSleepTimeoutSuccessfulExitTime()==previousCompletion,"the prior valid completion remains observable");
        systemWakeCallback(id,5,future,observedAt,20);
        check(sgSleepTimeoutSuccessfulExitTime()==previousCompletion,"invalid completion cannot overwrite a prior valid watermark");
        deadline();dispatch();
        check(apiCalls==1&&g_sgAutomaticSleepBudget.requests()==1,"clock catching up cannot turn invalid hibernate evidence into a veto");
    });
    scenario("valid Windows hibernate handoff cancels the elapsed timeout",[]{
        arm();at(239999);systemWakeCallback(507,0,fixtureFileTime,fixtureFileTime,20);
        check(sgSleepTimeoutSuccessfulExitTime()==fixtureFileTime,"valid handoff did not retain the original time");
        deadline();check(!apiCalls&&!g_sgSleepTimeoutWindow.active(),"valid hibernate handoff lost original cancellation");
    });
    for (const bool current : {true, false}) {
        scenario(current ? "Windows hibernate handoff vetoes the final timeout sender" :
                           "Retired hibernate handoff leaves the final timeout sender eligible", [=] {
            arm();
            deadline();
            check(sgSleepRetryActive(), "timeout must have handed off to the bounded retry before the callback");
            bool callbackDelivered = false;
            afterLog = [&](const char* event) {
                if (std::string(event) != "sleep-request-dispatch") return;
                callbackDelivered = true;
                systemWakeCallback(507, 0, fixtureFileTime, fixtureFileTime, 20, true, true, current);
            };
            dispatch();
            check(callbackDelivered, "handoff reaches the final sender after its dispatch log");
            check(apiCalls == (current ? 0u : 1u) && monitorCalls == 0,
                  "only a current handoff vetoes the Windows retry call");
            check(g_sgAutomaticSleepBudget.requests() == 1,
                  "handoff preserves the original charged retry slot");
        });
    }
    scenario("nonS4 event107 and other event IDs cannot publish S4success",[]{arm();systemWakeCallback(107,4,epoch+1,epoch+1);systemWakeCallback(507,5,epoch+1,epoch+1);check(sgSleepTimeoutSuccessfulExitTime()==0,"only actual107 TargetState5 is system S4success");});
    scenario("positive507 success veto before arm",[]{at(1000);completed(windowsSession(1000000,990000),fixtureFileTime);check(!sgSleepTimeoutSuccessAfter(epoch),"507 alone does not settle the button intent");originalEntry(770);arm();check(!timerWrites&&sgSleepTimeoutSuccessAfter(epoch),"late 506 joins its original 507 across the adjacent generation before first arm");});
    scenario("positive507 success veto while waiting",[]{originalEntry(770);arm();at(3288620);completed(windowsSession(3286870421ULL,3286825339ULL)+"<Data Name=\"DripsResidencyInUs\">3219233990</Data>",epoch+32868694796ULL);sgSleepTimeoutTick();check(!apiCalls&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active(),"Win5 completed 507 retires the exact overdue fallback");});
    scenario("manual wake during final timeout handoff clock prevents retry admission",[]{
        arm();
        bool clockRead=false;
        afterLog=[&](const char* event){
            if(std::string_view(event)!="sleep-timeout-due")return;
            afterPowerRead=[&]{afterFileTimeRead=[&]{clockRead=true;wake();};};
        };
        deadline();
        check(clockRead&&g_sgLastPowerButtonWakeEventFileTime==fixtureFileTime,
              "button wake arrives during the final handoff clock read");
        check(!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&!timers.count(retryTimerId)&&
              !apiCalls&&!g_sgAutomaticSleepBudget.requests(),"wake veto precedes retry handoff and budget");
        const auto& [event, details]=facts.back();
        check(event=="sleep-timeout-stopped"&&details.at("reason")=="final-deadline-veto"&&
              details.at("handoffVetoAtStop")=="manual-wake"&&
              details.at("retirementEvidence").at("buttonWake100ns")==fixtureFileTime,
              "handoff stop identifies the observed button wake alongside its original timestamp");
    });
    scenario("positive507 after due log vetoes",[]{originalEntry();arm();afterLog=[](const char* event){if(std::string(event)=="sleep-timeout-due"){const auto us=(fixtureFileTime-epoch)/10;completed(windowsSession(us,us-1),fixtureFileTime);}};deadline();check(!apiCalls&&!sgSleepRetryActive(),"late completion before handoff wins");});
    scenario("positive507 after actual dispatch log vetoes",[]{originalEntry();arm();deadline();afterLog=[](const char* event){if(std::string(event)=="sleep-request-dispatch"){const auto us=(fixtureFileTime-epoch)/10;completed(windowsSession(us,us-1),fixtureFileTime);}};dispatch();check(!apiCalls,"real sender repeats the completed-session veto at the final API boundary");});
    scenario("doublezero507 is neither failure nor success",[]{originalEntry();arm();at(1000);completed("<Data Name=\"DurationInUs\">1000000</Data><Data Name=\"DripsResidencyInUs\">0</Data><Data Name=\"HwDripsResidencyInUs\">0</Data><Data Name=\"SleepEntered\">true</Data>",fixtureFileTime);check(!apiCalls&&g_sgSleepTimeoutWindow.waiting&&!sgSleepTimeoutSuccessAfter(epoch),"DRIPS and SleepEntered without sleep duration are insufficient");deadline();dispatch();check(apiCalls==1,"elapsed policy remains independent of DRIPS");});
    scenario("Windows completed session with zero DRIPS",[]{originalEntry();arm();at(1000);completed(windowsSession(1000000,990000)+"<Data Name=\"DripsResidencyInUs\">0</Data><Data Name=\"HwDripsResidencyInUs\">0</Data>",fixtureFileTime);deadline();dispatch();check(!apiCalls&&!g_sgSleepTimeoutWindow.active(),"explicit Windows completed sleep is independent of zero DRIPS");});
    scenario("Intel G3E continuing sleep then separate screen-off failure",[]{
        // 2026-11-22 G3E export, sleep-facts.log lines 818, 848, 849, 870.
        originalEntry();arm();at(7220392);
        const auto continuingAt=fixtureFileTime;
        const auto continuing=windowsSession(7220391475ULL,7220340182ULL)+
            "<Data Name=\"IsCsSessionInProgressOnExit\">true</Data>";
        const auto continuingXml="<Event><EventData>"+continuing+"</EventData></Event>";
        sgSleepTimeoutRecordKernel(507,55,continuingAt,771);
        check(!::productionCapture(true,continuingXml,continuingAt,771,55),
            "G3E continuing 507 cannot be forwarded as an exit");
        check(::captured.size()==1&&::captured.front().second.at("windowsEntryOutcome")=="entered",
            "G3E continuing 507 preserves the Windows sleep evidence");
        ::captured.clear();
        check(sgSleepTimeoutSuccessAfter(epoch),"G3E continuing 507 denies retry of the matched original intent");
        check(!g_sgKernelCycles.latestCompletedAfter(epoch,continuingAt,55,771,SG_S0_ENTRY_FAILURE_WINDOW_MS),
            "G3E continuing 507 is not a completed exit for the in-flight retry branch");
        at(7220393);const auto laterEntry=fixtureFileTime;
        sgSleepTimeoutRecordKernel(506,55,laterEntry,771);
        check(!sgProvenDrainContinuation(771,epoch,continuingAt,laterEntry),
            "adjacent 507/506 alone cannot transfer drain accounting without boot and scenario identities");
        at(7225476);
        const auto noEntry=windowsSession(5083507,0,"false")+
            "<Data Name=\"IsCsSessionInProgressOnExit\">false</Data>";
        sgSleepTimeoutRecordKernel(507,32,fixtureFileTime,771);
        check(::productionCapture(true,"<Event><EventData>"+noEntry+"</EventData></Event>",fixtureFileTime,771,32),
            "G3E second 507 is forwarded as a real exit from the screen-off phase");
        check(::captured.size()==1&&::captured.front().second.at("windowsEntryOutcome")=="not-entered",
            "G3E screen-off-only 507 explicitly reports no sleep in the ordinary export");
        ::captured.clear();
        check(sgSleepTimeoutSuccessAfter(epoch)&&!sgSleepTimeoutSuccessAfter(laterEntry),
            "G3E later no-entry does not erase original entry or borrow its success");
        sgSleepTimeoutTick();check(!apiCalls&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active(),
            "G3E evidence does not authorize a new request for a non-button entry");
    });
    scenario("Continuing bit preserves manual and hibernate arbitration",[]{
        const auto xml="<Event><EventData>"+windowsSession(1000000,990000)+
            "<Data Name=\"IsCsSessionInProgressOnExit\">true</Data></EventData></Event>";
        at(1000);
        for(const int reason:{1,20}) {
            check(::productionCapture(true,xml,fixtureFileTime,771,reason),
                "explicit human wake and Windows hibernate handoff still reach the original classifier");
            ::captured.clear();
        }
    });
    scenario("Windows entry accounting stays unknown for contradictory or missing fields",[]{
        for(const auto& fields:{windowsSession(5000000,0),windowsSession(5000000,10,"false"),
            windowsSession(5000000,5000001),windowsSession(5000000,0,"false")+"<Data Name=\"SleepEntered\">true</Data>",
            std::string("<Data Name=\"SleepEntered\">false</Data>")}) {
            const auto evidence=ymcc::sleep_residency::makeEvidence("<Event><EventData>"+fields+"</EventData></Event>");
            check(evidence.at("windowsEntryOutcome")=="unknown","missing or contradictory Windows accounting is unknown");
        }
    });
    scenario("missing malformed and old507 cannot veto new intent",[]{originalEntry();arm();at(1000);completed(windowsSession(1000000,0,"false"),fixtureFileTime);at(2000);completed(windowsSession(100,101),fixtureFileTime);at(3000);completed(windowsSession(1000000,990000),epoch-1);at(4000);completed(windowsSession(4000000,3900000)+"<Data Name=\"SleepEntered\">false</Data>",fixtureFileTime);deadline();dispatch();check(apiCalls==1,"explicit no-entry, incompatible clocks, duplicate flag and old timestamps cannot fabricate completion");});
    scenario("positive witness highwater cannot roll back",[]{originalEntry();at(4000);completed(windowsSession(4000000,3950000),fixtureFileTime);completed(windowsSession(2000000,1900000),epoch+20000000);check(sgSleepTimeoutSuccessAfter(epoch)&&!sgSleepTimeoutSuccessAfter(epoch+1),"old callback cannot erase or broaden the exact settled intent");});
    scenario("unrelated later session cannot settle old intent",[]{originalEntry();arm();at(230000);sgSleepTimeoutRecordKernel(506,3,fixtureFileTime,772);at(239000);completed(windowsSession(9000000,8900000),fixtureFileTime,5,772);check(!sgSleepTimeoutSuccessAfter(epoch),"future completion is not yet current");fixtureGeneration=772;check(!sgSleepTimeoutSuccessAfter(epoch)&&sgSleepTimeoutSuccessAfter(epoch+2300000000ULL),"later entry and completion cannot be borrowed by the old intent");g_sgLatestSleepEntryFileTime=epoch+2300000000ULL;deadline();dispatch();check(!apiCalls,"original sender cancels when it sees a newer entry");});
    scenario("other generation and unrelated duration are not completion",[]{originalEntry();arm();at(2000);completed(windowsSession(2000000,1900000),fixtureFileTime,5,773);at(10000);completed(windowsSession(1000000,990000),fixtureFileTime,5,771);check(!sgSleepTimeoutSuccessAfter(epoch),"different generation or duration cannot settle the original button intent");deadline();dispatch();check(apiCalls==1,"unknown evidence preserves the four-minute path");});
    scenario("arm timer registration fails closed",[]{timerAvailable=false;arm();check(!g_sgSleepTimeoutWindow.active()&&!apiCalls,"failed SetTimer retires window");timerAvailable=true;arm();check(!g_sgSleepTimeoutWindow.active()&&timerWrites==1,"same intent never retries failed registration");});
    scenario("early tick rearm timer fails closed",[]{arm();at(239999);timerAvailable=false;sgSleepTimeoutTick();check(!g_sgSleepTimeoutWindow.active()&&!apiCalls,"remaining timer registration failure stops");});
    scenario("missing window fails closed",[]{g_hwnd=nullptr;arm();check(!g_sgSleepTimeoutWindow.active()&&!timerWrites,"no HWND never creates timer or power request");});
    scenario("shared budget exhausted never refills",[]{for(unsigned i=0;i<3;++i)check(g_sgAutomaticSleepBudget.consume(),"preexisting request consumes original budget");arm();deadline();check(!apiCalls&&!sgSleepRetryActive()&&g_sgAutomaticSleepBudget.requests()==3,"timeout cannot refill or fork exhausted budget");});
    const auto startEntryRetry=[](ULONGLONG ms){
        originalEntry();arm();at(ms);g_sgRetryEntryFailure=true;
        sgStartSleepRetry(SgRetryKind::EntryFailure,"test-original-entry-retry");
        check(sgSleepRetryActive()&&g_sgRetryDueTick&&g_sgAutomaticSleepBudget.requests()==0,
            "entry retry starts through production admission without charging until dispatch");
    };
    scenario("entry retry closes during button policy read without charging",[&]{
        startEntryRetry(10);
        const auto original=g_sgLastPowerButtonSleepIntentFileTime.load();
        check(original!=0,"entry retry has the original human intent");
        afterPowerRead=[original]{g_sgClosedSleepIntentFileTime=original;};
        dispatch();
        check(!afterPowerRead&&g_sgClosedSleepIntentFileTime==original,"policy read publishes the original closure");
        check(!g_sgAutomaticSleepBudget.requests()&&!g_sgTask.retryAttempt,
            "closed origin before budget does not spend a retry slot");
        check(!apiCalls&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&
            !timers.count(timeoutTimerId)&&!timers.count(retryTimerId)&&
            g_sgInternalSleepRequest.kind==SgRetryKind::None&&aborts<=1,
            "retire both unissued windows without an OS call or duplicate recovery");
    });
    // Historical sender contract only. The current EntryFailure dispatcher
    // cannot reach this API. Replay the original typed sender directly so
    // timeout handoff, accepted markers and last-read vetoes stay testable.
    // The actual display dispatcher is covered by latewake_cases.inc.
    const auto replayLegacySender=[]{
        ++legacyPortCalls;
        check(sgSleepRetryActive()&&g_sgTask.retryKind==SgRetryKind::EntryFailure&&g_sgRetryDueTick,
              "legacy replay requires a scheduled entry owner");
        if(g_sgRetryDueTick>fixtureTick)at(g_sgRetryDueTick-100000);
        timers.erase(retryTimerId);
        check(g_sgAutomaticSleepBudget.consume(),"legacy port charges before sender");
        g_sgRetryDueTick=0;++g_sgTask.retryAttempt;
        const auto seq=g_sleepPowerDispatch.observedSequence();
        ymcc::sleeppower::SharedPowerV1 power;
        (void)ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,power);
        sgMarkInternalSleepRequest(SgRetryKind::EntryFailure,seq);
        constexpr auto mode=ymcc::sleeprequest::Mode::ModernStandby;
        const auto result=sgRequestSystemSleep(mode,mode,false,&power,currentPowerGeneration(),seq,
            g_sgLastPowerButtonSleepIntentFileTime.load());
        const auto& call=result.apiCalls[static_cast<unsigned>(mode)];
        if(call.called&&call.accepted)return;
        g_sgInternalSleepRequest={};
        if(call.called)sgScheduleNextSleepRetry("legacy-port-rejected");
        else sgFinishSleepRetryFailure("legacy-port-unissued");
    };
    scenario("legacy sender port: entry retry permits a newer physical origin after a prior close",[&]{
        startEntryRetry(10);
        const auto original=g_sgLastPowerButtonSleepIntentFileTime.load();
        check(original!=0,"the newer physical origin is present");
        g_sgClosedSleepIntentFileTime=original-1;
        replayLegacySender();
        check(apiCalls==1&&g_sgAutomaticSleepBudget.requests()==1,
            "closing an older intent does not spend or suppress the next physical request");
    });
    const auto replayAcceptedLegacyEntry=[&]{
        startEntryRetry(10);replayLegacySender();
        check(apiCalls==1&&g_sgTask.retryAttempt==1&&g_sgAutomaticSleepBudget.requests()==1&&
            !g_sgRetryDueTick&&g_sgInternalSleepRequest.kind==SgRetryKind::EntryFailure,
            "accepted Windows return leaves the real retry in flight without a retry timer");
        const auto route=std::find_if(facts.rbegin(),facts.rend(),[](const auto& fact){return fact.first=="sleep-request-route-result";});
        check(route!=facts.rend()&&route->second.at("attempts").at(0).at("apiCall").at("accepted")==true,
            "Windows mock acceptance is recorded by the real sender");
    };
    scenario("elapsed deadline joins the unissued first retry",[&]{
        startEntryRetry(239900);
        const auto due=g_sgRetryDueTick;const auto boundaries=boundaryCalls;
        check(due&&!apiCalls,"original retry has a deadline but has not sent");
        deadline();check(g_sgTask.retryKind==SgRetryKind::SleepTimeout&&g_sgRetryDueTick==due&&boundaryCalls==boundaries&&
            !g_sgTask.retryAttempt&&!g_sgAutomaticSleepBudget.requests(),"elapsed joins the original timer without dispatch or new owner");
        dispatch();check(apiCalls==1&&g_sgTask.retryAttempt==1&&g_sgAutomaticSleepBudget.requests()==1,"joined timer still owns the first send");
    });
    scenario("first retry accepted during deadline receipt retains its owner",[&]{
        startEntryRetry(239900);
        afterLog=[&](const char* event){
            if(std::string_view(event)=="sleep-timeout-due")replayLegacySender();
        };
        deadline();
        check(apiCalls==1&&g_sgAutomaticSleepBudget.requests()==1&&!g_sgRetryDueTick,
            "the overlapping retry issues its first request exactly once");
        check(g_sgTask.retryKind==SgRetryKind::EntryFailure&&
            g_sgInternalSleepRequest.kind==SgRetryKind::EntryFailure&&!g_sgSleepTimeoutWindow.active(),
            "elapsed handoff leaves the accepted retry owner intact and retires only its own timeout");
    });
    scenario("retired deadline receipt leaves next physical timeout armed",[]{
        arm();ULONGLONG successor=0;
        afterLog=[&](const char* event){
            if(std::string_view(event)!="sleep-timeout-due")return;
            sgSleepTimeoutStop("fixture-original-retired");
            at(240001);
            successor=fixtureFileTime;
            g_sgLastPowerButtonSleepIntentFileTime=g_sgLatestUserSleepEntryFileTime=successor;
            sgSleepTimeoutArm(1,successor);
        };
        deadline();
        check(successor&&g_sgSleepTimeoutWindow.origin==successor&&g_sgSleepTimeoutWindow.waiting&&
            timers.count(timeoutTimerId)&&!apiCalls&&!sgSleepRetryActive(),
            "old deadline cannot retire or dispatch the next button intent");
    });
    scenario("accepted entry request at the original elapsed deadline",[&]{
        replayAcceptedLegacyEntry();const auto previousClears=markerClears;
        const auto marker=g_sgInternalSleepRequest.dispatchFileTime;deadline();
        check(apiCalls==1&&g_sgTask.retryAttempt==1&&g_sgAutomaticSleepBudget.requests()==1&&
            g_sgTask.retryKind==SgRetryKind::EntryFailure&&!g_sgRetryDueTick&&markerClears==previousClears&&
            g_sgInternalSleepRequest.dispatchFileTime==marker&&!g_sgSleepTimeoutWindow.active(),
            "elapsed fallback retires its window and preserves the accepted request marker");
        const auto fact=std::find_if(facts.rbegin(),facts.rend(),[](const auto& row){return row.first=="sleep-retry-failure-attribution";});
        check(fact!=facts.rend()&&fact->second.at("attribution")=="unknown","elapsed policy records unknown attribution");
        sgDispatchSameModeRetry();check(apiCalls==1&&g_sgAutomaticSleepBudget.requests()==1&&!g_sgRetryDueTick,
            "elapsed callback and stale retry dispatch cannot charge a second slot");
    });
    scenario("manual wake or newer entry or confirmed sleep vetoes elapsed dispatch after acceptance",[&]{
        for(const int veto:{0,1,2}){
            reset();replayAcceptedLegacyEntry();at(239999);
            if(veto==0)wake();
            if(veto==1){++fixtureGeneration;g_sgLatestSleepEntryFileTime=fixtureFileTime;sgSleepTimeoutRecordKernel(506,3,fixtureFileTime,fixtureGeneration);}
            if(veto==2){const auto span=(fixtureFileTime-epoch)/10;completed(windowsSession(span,span-1),fixtureFileTime);}
            deadline();dispatch();
            check(apiCalls==1&&!g_sgSleepTimeoutWindow.active()&&!g_sgRetryDueTick&&
                g_sgAutomaticSleepBudget.requests()==1,"veto stops the elapsed dispatch without refunding the charged slot");
        }
    });
    scenario("public suspend ingress during elapsed logging preserves the accepted entry owner",[&]{
        replayAcceptedLegacyEntry();const auto previousClears=markerClears;
        const auto markerTime=g_sgInternalSleepRequest.dispatchFileTime;
        ULONGLONG sequence=0;
        afterLog=[&](const char* name){
            if(std::string(name)!="sleep-retry-failure-attribution")return;
            check(g_sleepPowerDispatch.callback(PBT_APMSUSPEND,fixtureTick,[&](const auto& receipt){sequence=receipt.sequence;return true;},fixtureFileTime),
                "public ingress accepts new Suspend before UI delivery");
        };
        deadline();
        const auto pending=g_sleepPowerDispatch.pendingSuspend();
        const auto consumed=g_sleepPowerDispatch.forwarded(sequence,PBT_APMSUSPEND,fixtureTick);
        g_sleepPowerDispatch.complete(consumed,fixtureTick);
        check(pending&&consumed.sequence==sequence&&sequence,"newer public Suspend is still available to its original handler");
        check(!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.requested&&
            g_sgInternalSleepRequest.kind==SgRetryKind::EntryFailure&&g_sgInternalSleepRequest.dispatchFileTime==markerTime&&
            markerClears==previousClears&&!g_sgRetryDueTick&&apiCalls==1&&g_sgAutomaticSleepBudget.requests()==1,
            "superseded elapsed handoff must not reclassify or retire the existing accepted owner");
    });
    scenario("consumed native suspend at deadline cannot lend its boundary to old timeout",[&]{
        for(const bool atDeadline:{false,true}){
            reset();originalEntry();arm();at(atDeadline?240000:1000);
            ULONGLONG sequence=0;
            check(g_sleepPowerDispatch.callback(PBT_APMSUSPEND,fixtureTick,[&](const auto& receipt){sequence=receipt.sequence;return true;},fixtureFileTime),
                "public suspend ingress is observed before the timeout callback");
            const auto delivery=g_sleepPowerDispatch.forwarded(sequence,PBT_APMSUSPEND,fixtureTick);
            g_sleepPowerDispatch.complete(delivery,fixtureTick);
            check(sequence&&delivery.sequence==sequence&&!g_sleepPowerDispatch.pendingSuspend(),
                "suspend receipt is no longer pending but keeps its original boundary");
            deadline();dispatch();
            if(atDeadline)check(!apiCalls&&!g_sgSleepTimeoutWindow.active()&&!g_sgAutomaticSleepBudget.requests(),
                "a post-deadline native suspend prevents the old timeout from taking ownership");
            else check(apiCalls==1&&g_sgAutomaticSleepBudget.requests()==1,
                "an early native suspend alone is not proof of successful original sleep");
        }
    });
    scenario("native query cannot hide an actual suspend at the deadline",[&]{
        for(const bool actual:{false,true}){
            reset();originalEntry();arm();at(240000);
            if(actual){
                const auto suspend=g_sleepPowerDispatch.window(PBT_APMSUSPEND,fixtureTick,fixtureFileTime);
                check(static_cast<bool>(suspend),"actual suspend entered public delivery");
                g_sleepPowerDispatch.complete(suspend,fixtureTick);
            }
            const auto query=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPEND,fixtureTick,fixtureFileTime);
            check(static_cast<bool>(query),"later query entered public delivery");
            g_sleepPowerDispatch.complete(query,fixtureTick);
            check(!g_sleepPowerDispatch.pendingSuspend(),"public delivery no longer pending");
            deadline();dispatch();
            check(apiCalls==(actual?0u:1u)&&g_sgAutomaticSleepBudget.requests()==apiCalls,
                "query alone is not proof, and cannot hide an actual suspend");
        }
    });
    scenario("queued or rejected entry request keeps its first scheduled deadline",[&]{
        for(const bool rejected:{false,true}){
            // First send at 239900, synchronous rejection schedules after 240000.
            reset();startEntryRetry(rejected?239400:239900);
            if(rejected){apiAccepted=false;replayLegacySender();check(apiCalls==1,"original entry request reached Windows and failed");}
            const auto due=g_sgRetryDueTick;const auto writes=timerWrites;
            check(due>100000+240000,"existing retry is due after the original elapsed deadline");
            deadline();check(g_sgRetryDueTick==due&&timerWrites==writes&&apiCalls==static_cast<unsigned>(rejected),
                "elapsed callback neither advances nor re-registers an already scheduled retry");
            apiAccepted=true;if(rejected)replayLegacySender();else dispatch();check(apiCalls==1+static_cast<unsigned>(rejected)&&g_sgAutomaticSleepBudget.requests()==apiCalls,
                "the retained deadline charges exactly one additional slot");
        }
    });
    scenario("legacy sender port: entry retry rechecks button action after privilege and dispatch log",[&]{
        for(const bool duringPrivilege:{false,true}){
            reset();startEntryRetry(10);
            if(duringPrivilege)afterPrivilege=[]{acAction=2;};
            else afterLog=[](const char* event){if(std::string(event)=="sleep-request-dispatch")acKnown=false;};
            replayLegacySender();
            check(!apiCalls&&!sgSleepRetryActive()&&!g_sgRetryDueTick,
                "late hibernate or unreadable button action must retire entry retry before Windows call");
        }
    });
    for(const bool entryRetry:{false,true})scenario(entryRetry?"entry retry rechecks S0 after the last button action read":"timeout rechecks S0 after the last button action read",[&,entryRetry]{
        for(const int unavailable:{0,2}){
            reset();if(entryRetry)startEntryRetry(10);else{arm();deadline();}
            unsigned reads=0;const unsigned finalSnapshot=entryRetry?6U:4U;
            const std::function<void()> revoke=[&]{
                if(++reads==finalSnapshot)liveAoAcOverride=unavailable;
                else afterPowerRead=revoke;
            };
            afterLog=[&](const char* event){if(std::string(event)=="sleep-request-dispatch")afterPowerRead=revoke;};
            if(entryRetry)replayLegacySender();else dispatch();
            check(reads==finalSnapshot&&!afterPowerRead&&modern&&capabilitiesKnown,
                "the real capability changes at the final source snapshot, without a new admission receipt");
            check(!apiCalls&&!sgSleepRetryActive()&&routeAttempt().at("apiCall").is_null(),
                "lost or unreadable S0 must not send a Windows request or schedule another retry");
            check(g_sgAutomaticSleepBudget.requests()==1,"late veto preserves the charged original budget slot");
        }
    });
    scenario("manual wake during final S0 capability query still vetoes sender",[&]{
        startEntryRetry(10);bool delivered=false;
        afterLog=[&](const char* event){if(std::string(event)=="sleep-request-dispatch")
            afterCapabilityRead=[&]{afterCapabilityRead=[&]{delivered=true;wake();};};};
        replayLegacySender();
        check(delivered&&!afterCapabilityRead&&capabilityReads==3,"wake arrives during the post-plan S0 read");
        check(!apiCalls&&!sgSleepRetryActive()&&routeAttempt().at("apiCall").is_null(),
            "manual wake must retain priority without an additional timer");
    });
    scenario("legacy sender port: entry retry keeps same sleep action across AC DC switch",[&]{
        startEntryRetry(10);afterPrivilege=[]{acLine=0;};replayLegacySender();
        check(apiCalls==1,"current applicable sleep action preserves original entry retry");
    });
    scenario("legacy sender port: entry retry rechecks original wake after final button action read",[&]{
        startEntryRetry(10);
        afterLog=[](const char* event){if(std::string(event)=="sleep-request-dispatch")afterPowerRead=[]{wake();};};
        replayLegacySender();check(!apiCalls,"button wake arriving during final action read vetoes send");
    });
    scenario("legacy sender port: entry retry honors a manual wake during preflight timestamp acquisition",[&]{
        startEntryRetry(10);
        unsigned reads=0;
        const std::function<void()> arrange=[&]{
            if(++reads==6)afterFileTimeRead=[]{wake();};
            else afterPowerRead=arrange;
        };
        afterLog=[&](const char* event){if(std::string(event)=="sleep-request-dispatch")afterPowerRead=arrange;};
        replayLegacySender();
        check(reads==6&&!afterFileTimeRead&&g_sgLastPowerButtonWakeEventFileTime==fixtureFileTime,
            "manual wake must arrive during the preflight timestamp read");
        check(!apiCalls&&!sgSleepRetryActive()&&routeAttempt().at("apiCall").is_null(),
            "late manual wake must cancel the entry retry without issuing or rescheduling a Windows call");
    });
    scenario("existing retry at attempt limit never forks",[&]{startEntryRetry(10);g_sgTask.retryAttempt=SG_MAX_ENTRY_RETRIES-1;
        while(g_sgAutomaticSleepBudget.requests()<SG_MAX_ENTRY_RETRIES-1)check(g_sgAutomaticSleepBudget.consume(),"prepare remaining slot");
        replayLegacySender();deadline();sgDispatchSameModeRetry();check(apiCalls==1&&sgSleepRetryActive()&&!g_sgRetryDueTick&&
            g_sgAutomaticSleepBudget.requests()==SG_MAX_ENTRY_RETRIES&&!g_sgSleepTimeoutWindow.requested,
            "elapsed deadline cannot retire or send over a last accepted call");});
    scenario("rejected shared API uses existing delayed retry budget",[]{arm();deadline();apiAccepted=false;dispatch();check(apiCalls==1&&g_sgAutomaticSleepBudget.requests()==1&&timers.count(retryTimerId),"rejection uses original delayed scheduler");dispatch();dispatch();check(apiCalls==3&&g_sgAutomaticSleepBudget.requests()==3&&!sgSleepRetryActive(),"original three-attempt budget remains bounded");});
    for (const bool duringResult : {false, true}) {
        scenario(duringResult ? "button wake during rejected timeout result prevents rearm" :
                                "button wake after rejected timeout rearm vetoes queued timer", [&] {
            arm();
            deadline();
            apiAccepted = false;
            if (duringResult) {
                afterLog = [](const char* event) {
                    if (std::string_view(event) == "sleep-retry-request") wake();
                };
            }
            dispatch();
            check(apiCalls == 1 && g_sgAutomaticSleepBudget.requests() == 1,
                "first request reached Windows and spent one retry slot");
            if (duringResult) {
                check(!timers.count(retryTimerId) && !sgSleepRetryActive(),
                    "result handling retires the rejected retry before rearming");
            } else {
                check(timers.count(retryTimerId) && sgSleepRetryActive(),
                    "a second request is already queued before the button wake arrives");
                wake();
            }
            dispatch();
            dispatch();
            check(apiCalls == 1 && g_sgAutomaticSleepBudget.requests() == 1 &&
                !sgSleepRetryActive() && !timers.count(retryTimerId),
                "queued and replayed timer messages cannot request sleep or spend budget after button wake");
        });
    }
    for(const char* event:{"internal-sleep-request-armed","sleep-request-route","sleep-request-dispatch",
            "sleep-request-route-result","sleep-retry-request"}) {
        scenario(event,[&]{
            arm();deadline();apiAccepted=false;throwLogEvent=event;
            bool escaped=false;
            try {dispatch();} catch(const std::runtime_error&) {escaped=true;}
            check(!escaped,"ordinary retry fact failure must not interrupt the shared sender");
            check(apiCalls==1&&g_sgAutomaticSleepBudget.requests()==1&&timers.count(retryTimerId)&&
                g_sgInternalSleepRequest.kind==SgRetryKind::None,"one rejected call clears its marker and schedules the original next attempt");
            dispatch();dispatch();
            check(apiCalls==3&&g_sgAutomaticSleepBudget.requests()==3&&!sgSleepRetryActive()&&!timers.count(retryTimerId),
                "repeated journal failures exhaust only the original budget and retire the retry");
        });
    }
    scenario("no S0 or S3 capability cannot arm, charge or fall back to S4",[]{
        modern=classic=false;arm();deadline();dispatch();
        check(!timerWrites&&!apiCalls&&!g_sgAutomaticSleepBudget.requests()&&!g_sgRetryDueTick&&
            !sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&
            g_sgAutomaticSleepTarget==ymcc::sleeprequest::Mode::None,
            "unsupported platform exits before arming or any automatic request");
    });
    scenario("classic S3 does not arm an S0 timeout retry",[]{modern=false;arm();check(!timerWrites&&!powerReads&&!g_sgSleepTimeoutWindow.active(),"classic capability alone must not start the S0 timer");});
    scenario("unknown S0 capability does not arm a timeout or fall back to S4",[]{capabilitiesKnown=false;arm();check(!timerWrites&&!powerReads&&!apiCalls&&!g_sgSleepTimeoutWindow.active()&&!g_sgAutomaticSleepBudget.requests(),"unknown capability must not spend an automatic attempt");});
    scenario("lost S0 capability at the deadline prevents the retry handoff",[]{arm();modern=false;deadline();check(!apiCalls&&!sgSleepRetryActive()&&!g_sgSleepTimeoutWindow.active()&&!g_sgAutomaticSleepBudget.requests(),"an old original cannot dispatch once S0 support is withdrawn");});
    scenario("reentry receipt cannot keep a revoked S0 timeout alive",[]{
        for(const bool known:{false,true}){
            reset();arm();at(50);
            ++fixtureGeneration;g_sgTask.generation=fixtureGeneration;
            const auto receipt=g_sleepPowerDispatch.window(PBT_APMSUSPEND,fixtureTick,fixtureFileTime);
            g_sleepPowerDispatch.complete(receipt,fixtureTick);
            sgSleepTimeoutStageReentry(fixtureGeneration,receipt);
            check(sgSleepTimeoutReentryPending(),"valid S0 reentry is pending before revocation");
            capabilitiesKnown=known;modern=!known;
            check(!sgSleepTimeoutReentryPending()&&!sgSleepTimeoutDeferReentryPublication(),"revocation cannot defer publication or retain the old reentry");
            sgSleepTimeoutStageReentry(fixtureGeneration,receipt);
            check(!g_sgSleepTimeoutReentry.pending,"no new staged continuation without S0 support");
            deadline();check(!timers.count(timeoutTimerId)&&!apiCalls&&!g_sgAutomaticSleepBudget.requests(),"no new timer or automatic request");
        }
    });
    scenario("classification return checks the suspend serial after clock acquisition",[]{
        for(int change:{0,1,2,3}){
            reset();arm();fixtureClassificationHeld=true;deadline();fixtureClassificationHeld=false;
            check(g_sgSleepTimeoutClassificationGeneration==fixtureGeneration&&!timers.count(timeoutTimerId),
                "deadline waits for the existing classification without polling");
            if(change==1)afterFileTimeRead=[]{wake();};
            if(change==2)afterFileTimeRead=[]{++g_sharedPowerSuspendSerial;};
            if(change==3)afterFileTimeRead=[]{afterSharedPowerRead=[]{wake();};};
            sgSleepTimeoutClassificationComplete(fixtureGeneration);
            check(!afterFileTimeRead&&!afterSharedPowerRead&&!apiCalls&&!g_sgAutomaticSleepBudget.requests(),"classification completion never sends directly");
            if(!change)check(g_sgSleepTimeoutWindow.waiting&&timers.at(timeoutTimerId)==fixtureTick+1,
                "unchanged classification returns the original timer");
            else check(!g_sgSleepTimeoutWindow.active()&&!timers.count(timeoutTimerId),
                change==2?"changed suspend serial cannot rearm the old timer":"button wake cannot rearm the old timer");
        }
    });
    scenario("S3 live pair requires two ordered same-generation records",[]{
        using Observer=ymcc::sleep_residency::ClassicPairObserver;
        const auto xml=[](int rid,int state){
            return "<EventRecordID>"+std::to_string(rid)+"</EventRecordID><EventData><Data Name='TargetState'>4</Data><Data Name='EffectiveState'>"+std::to_string(state)+"</Data></EventData>";
        };
        for(int v=0;v<9;++v){
            Observer observer;
            check(!observer.observe(42,xml(10,v==1?5:4),100,7).rid,"entry alone");
            if(v==2)observer.observe(506,xml(11,4),101,7);
            if(v==3)observer.observe(107,"",102,7);
            const auto start=observer.observe(107,xml(v==4?10:12,v==5?5:4),v==6?99:v==7?0:200,v==8?8:7);
            check(start.rid==(v==0?10u:0u),"pair identity and effective state");
            check(!observer.observe(107,xml(13,4),210,7).rid,"no reuse");
        }
    });
    scenario("107 malformed effective state cannot become legacy S4",[]{
        using State=ymcc::sleep_residency::ClassicResume107;
        const auto classify=[](int target,const std::string& tail){
            return ymcc::sleep_residency::reportedClassicResume107(
                "<Event><EventData><Data Name='TargetState'>"+std::to_string(target)+"</Data>"+tail+"</EventData></Event>");
        };
        check(classify(4,"<Data Name='EffectiveState'>4</Data>")==State::S3,"confirmed S3");
        check(classify(5,"<Data Name='EffectiveState'>5</Data>")==State::S4,"confirmed S4");
        check(classify(5,"")==State::S4,"missing field keeps legacy S4");
        const std::string wake4="<Data Name='WakeFromState'>4</Data>";
        const std::string wake5="<Data Name='WakeFromState'>5</Data>";
        const std::string effective4="<Data Name='EffectiveState'>4</Data>";
        const std::string effective5="<Data Name='EffectiveState'>5</Data>";
        check(classify(5,effective5+wake4)==State::Unknown,"contradictory wake source cannot confirm S4");
        check(classify(4,effective4+wake5)==State::Unknown,"contradictory wake source cannot confirm S3");
        check(classify(5,wake4)==State::Unknown,"legacy S4 cannot override conflicting wake source");
        check(classify(5,effective5+wake5+wake5)==State::Unknown,"duplicate wake source is ambiguous");
        check(classify(5,effective5+"<Data Name='WakeFromState'/>")==State::Unknown,"empty wake source is not missing");
        check(classify(5,effective5+wake5)==State::S4&&classify(5,wake5)==State::S4,"consistent wake source preserves S4");
        check(classify(4,effective4+wake4)==State::S3,"consistent wake source preserves S3");
        check(classify(5,"<Data Name='EffectiveState'>4")==State::Unknown,"unclosed effective state cannot imply S4");
        check(classify(5,"<Data Name='EffectiveState'")==State::Unknown,"truncated tag cannot imply S4");
        check(classify(5,"<Data Name='EffectiveState'>5</Data><Data Name='EffectiveState'>4")==State::Unknown,"broken duplicate cannot confirm S4");
    });
    scenario("revoked S0 capability vetoes continuation evidence",[]{
        for(const bool known:{false,true}){
            reset();arm();
            check(sgSleepTimeoutEvidenceVeto()==nullptr,"current S0 original has no evidence veto");
            capabilitiesKnown=known;modern=!known;
            const auto veto=sgSleepTimeoutEvidenceVeto();
            check(veto&&std::string_view(veto)=="s0-capability-unconfirmed","a revoked S0 original cannot retain continuation evidence");
        }
    });
    scenario("provisional suspend needs confirmed S0 capability",[]{
        for(const bool known:{false,true}){
            reset();capabilitiesKnown=known;modern=!known;
            sgSleepTimeoutObserveSuspend();
            check(!timerWrites&&!g_sgSleepTimeoutObservation.waiting&&!g_sgSleepTimeoutObservation.job&&!apiCalls,
                "suspend receipt must not start an S0 observer on unknown or classic capability");
        }
    });
    scenario("lost S0 capability revokes a queued timeout dispatch",[]{
        arm();deadline();check(sgSleepRetryActive()&&g_sgRetryDueTick,"original S0 retry was queued");
        capabilitiesKnown=false;dispatch();
        check(!apiCalls&&!sgSleepRetryActive()&&!g_sgAutomaticSleepBudget.requests(),"expired capability cannot spend or send the queued request");
    });
    scenario("ordinary logs independent of detail logging and IO failure",[]{throwLogEvent="sleep-timeout-armed";arm();check(g_sgSleepTimeoutWindow.waiting,"arm log failure preserves elapsed policy");throwLogEvent="sleep-timeout-due";deadline();dispatch();check(apiCalls==1,"timeout fact IO cannot grant repeat or block power");for(const auto& fact:facts)if(fact.first=="sleep-timeout-armed"||fact.first=="sleep-timeout-due")check(fact.second.at("detailLogsRequired")==false&&fact.second.at("mandatoryEvidence")==true,"ordinary timeout facts explicitly mandatory without detailed logging");});
    scenario("power broadcast success and manual resume cancel",[]{arm();wake();sgSleepTimeoutPowerBroadcast(PBT_APMRESUMESUSPEND);check(!g_sgSleepTimeoutWindow.active(),"interactive resume retires");reset();arm();sgSleepTimeoutPowerBroadcast(PBT_APMRESUMECRITICAL);check(!g_sgSleepTimeoutWindow.active(),"critical resume retires");reset();arm();check(g_sgSleepTimeoutWindow.active(),"original S0 window was armed");modern=false;sgSleepTimeoutPowerBroadcast(PBT_APMSUSPEND);check(!g_sgSleepTimeoutWindow.active(),"classic Windows suspend confirmation retires");});
    scenario("AoAc suspend notification alone is not lowpower proof",[]{arm();sgSleepTimeoutPowerBroadcast(PBT_APMSUSPEND);check(g_sgSleepTimeoutWindow.waiting,"AoAc PBT alone keeps original elapsed fallback");deadline();sgSleepTimeoutPowerBroadcast(PBT_APMSUSPEND);check(!g_sgSleepTimeoutWindow.active(),"requested Windows suspend boundary retires");});
    scenario("policy rollback overflow and monotonic original fence",[]{ymcc::sleeptimeout::Window window;check(!window.arm(0,0)&&!window.arm(epoch,epoch-1),"invalid or backwards arm refuses");check(!window.arm((std::numeric_limits<ULONGLONG>::max)()-1,(std::numeric_limits<ULONGLONG>::max)()-1),"deadline overflow refuses");arm();fixtureFileTime=epoch-1;sgSleepTimeoutTick();check(!g_sgSleepTimeoutWindow.active()&&!apiCalls,"clock rollback cancels oneShot");});
    reset();g_sgRetrySleepTimeout=false;::captured.clear();
    return sleepEvidenceChecks-initial;
}
} // namespace sleep_timeout_fixture
[[maybe_unused]] static unsigned sleepTimeoutNativeTests(){return sleep_timeout_fixture::runTests();}
#undef g_sleepPowerDispatch
