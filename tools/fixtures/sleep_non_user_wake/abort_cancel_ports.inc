#define NOMINMAX
#include <windows.h>
#include <winevt.h>
#include "sleep_notification_evidence.h"
#include <atomic>
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <vector>
#include <deque>
#include <functional>
#include <system_error>
#include <algorithm>
#include <filesystem>
#include <fstream>
#include "sleep_cancel_ready.h"
#include "sleep_power_state.h"
#ifdef YMCC_CANCEL_EXPORT_GATE
#include "sleep_power_revocation.h"
#include "recovery_power_boundary.h"
static ymcc::sleeppower::RecoveryBoundaryMirror g_recoveryPowerBoundary;
#endif
#include "sleep_power_dispatch.h"
#include "sleep_power_observation.h"
#include "input_host_shared_power.h"
#include "startup_resume_delivery.h"
static BOOL fixtureCloseLeaseHandle(HANDLE handle){return handle==reinterpret_cast<HANDLE>(2)?TRUE:CloseHandle(handle);}
#define CloseHandle fixtureCloseLeaseHandle
#include "sleep_legacy_resume_journal.h"
#undef CloseHandle
#include "sleep_wake_admission.h"
#include <set>
#include <new>
#include <cstdlib>
static thread_local bool checkedFailNextAllocation=false;
static std::atomic<bool> checkedAllocationArmed{false},checkedIoFailureArmed{false};
static std::atomic<unsigned> checkedAllocFailures{0},checkedIoFailures{0},checkedOpens{0},checkedCloses{0};
static std::atomic<size_t> checkedFailedAllocationBytes{0};
static std::set<HANDLE> checkedHandles;
static bool checkedWrongGeneration=false,checkedPermanentIo=false;
static std::atomic<bool> checkedCaptureVetoArmed{false};
static std::atomic<ULONGLONG> checkedFirstIoTick{0},checkedLastIoTick{0};
static void checkedAfterRead(DWORD);
static void checkedFailureInput();
void* operator new(size_t n){if(checkedFailNextAllocation){checkedFailNextAllocation=false;++checkedAllocFailures;checkedFailedAllocationBytes=n;throw std::bad_alloc();}if(void* p=std::malloc(n?n:1))return p;throw std::bad_alloc();}
void operator delete(void* p) noexcept {std::free(p);}
void operator delete(void* p,size_t) noexcept {std::free(p);}
void* operator new[](size_t n){return ::operator new(n);}
void operator delete[](void* p) noexcept {std::free(p);}
void operator delete[](void* p,size_t) noexcept {std::free(p);}
static HANDLE WINAPI checkedCreateFile(LPCWSTR p,DWORD a,DWORD share,LPSECURITY_ATTRIBUTES security,DWORD disposition,DWORD attrs,HANDLE tmpl){const auto h=::CreateFileW(p,a,share,security,disposition,attrs,tmpl);if(h!=INVALID_HANDLE_VALUE){checkedHandles.insert(h);++checkedOpens;if(checkedAllocationArmed.exchange(false))checkedFailNextAllocation=true;}return h;}
static BOOL WINAPI checkedClose(HANDLE h){const BOOL ok=::CloseHandle(h);if(ok){checkedHandles.erase(h);++checkedCloses;}return ok;}
static BOOL WINAPI checkedRead(HANDLE h,LPVOID buffer,DWORD n,LPDWORD got,LPOVERLAPPED overlap){if(checkedPermanentIo||checkedIoFailureArmed.exchange(false)){++checkedIoFailures;const auto now=GetTickCount64();ULONGLONG zero=0;checkedFirstIoTick.compare_exchange_strong(zero,now);checkedLastIoTick=now;checkedFailureInput();SetLastError(ERROR_READ_FAULT);return FALSE;}const BOOL ok=::ReadFile(h,buffer,n,got,overlap);if(ok&&got)checkedAfterRead(*got);return ok;}
using json=nlohmann::json;
static json existingBatchAttemptFacts=json::array(),existingBatchProgressFacts=json::array();
static bool checkedExistingReplace=false;
#include "PowerLifecycle.inc"
#include "SgSleepMode.inc"
#include "SgRetryKind.inc"
#include "SgSleepTask.inc"
#include "SgSleepTarget.inc"
#include "SgResumeResult.inc"
#include "SgDirectoryResumePurpose.inc"
#include "SgWork.inc"
#include "SgWorkItem.inc"
static std::atomic<bool> g_exitRequested{false},g_inputReady{false},g_sensorSuspendCallbackActive{true};
static std::atomic<bool> g_sgInSuspend{true},g_sgGameActuallySuspended{true},g_sgSleepCycleActive{true};
static std::atomic<bool> g_hardwareWriteGate{false};
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Suspending};
static std::atomic<unsigned long long> g_powerGeneration{11},g_resumeReadyGeneration{0};
static std::atomic<ULONGLONG> g_sgOriginalPowerButtonWakeFileTime{300},g_sgLastPowerButtonWakeEventFileTime{300};
static std::atomic<ULONGLONG> g_sgLastPowerButtonSleepIntentFileTime{200};
static std::atomic<ULONGLONG> g_sgClosedSleepIntentFileTime{0};
static std::atomic<ULONGLONG> g_sgLatestSleepEntryFileTime{200},g_sgLatestUserSleepEntryFileTime{200};
static std::atomic<ULONGLONG> g_sgLastKernel506EventFileTime{0},g_sgLastKernel507EventFileTime{0};
static std::atomic<int> g_sgLastKernel506Reason{-1},g_sgLastKernel507Reason{-1};
static SgSleepTask g_sgTask{11,SgSleepMode::S3,SgRetryKind::EntryFailure,1,200,false};
static bool g_guardEnabled=true,g_sgPauseResume=true;
static std::mutex g_sgWorkMx;
static std::condition_variable g_sgWorkCv;
static std::deque<SgWorkItem> g_sgWorkQ;
static bool g_sgWorkStop=false;
static unsigned long long g_sgWorkWakeRevision=0;
static SgSleepTarget g_sgSleepTarget{123,456,1,11,true,true};
#define ownedTarget g_sgSleepTarget
static std::mutex g_sgSleepTargetMx;
static ymcc::sleeppower::CancellationReady g_sgCancellationReady;
static struct {bool isolated=false;} g_aiFanMockSession;
static bool markerFile=true,testManualMarker=false,otherManualMarker=false;
static std::string transientVetoKind,transientVetoStage;
static bool transientVetoApplied=false;
static void applyTransientVeto();
static bool ownedLeaseMode=false;
static HANDLE ownedLeaseReady=nullptr;
static std::vector<LONG> ownedResumeStatuses;
static ULONGLONG ownedBirth(HANDLE process){FILETIME c{},e{},k{},u{};if(!GetProcessTimes(process,&c,&e,&k,&u))return 0;ULARGE_INTEGER v{};v.LowPart=c.dwLowDateTime;v.HighPart=c.dwHighDateTime;return v.QuadPart;}
static int suspendCount=1;
static unsigned ntCalls=0,focusCalls=0,markerRemovals=0,actualOwnedNtCalls=0;
static std::atomic<unsigned> workerAutoPasses{0},workerUnexpectedActions{0},workerMarkerReadFailures{0};
static std::atomic<bool> workerReadFailureArmed{false};
static bool workerReplaceMarker=false;static std::atomic<unsigned> workerMarkerReplacements{0};
static bool workerReadFailureOnWorker=false,workerCompletion=false,workerCompletionOutsideOperation=false,workerJoinReturned=false;
static std::thread g_sgWorkThread;
static std::thread::id fixtureWorkerId;
static std::atomic<bool> fixtureWorkerRoleReady{false};
static unsigned actualKernelNtCallsOnWorker=0;
static std::mutex workerEvidenceMx;static std::condition_variable workerEvidenceCv;
static std::atomic<bool> g_sgWakeRecoveryPending{false};
static std::atomic<DWORD> g_manualPausedPid{0};
static std::mutex g_gameRulesMx;
static std::atomic<bool> keepResumeFailure{false};
static std::wstring SG_DIR,SG_SLEEP_LEASE_DIR=L"sleep",SG_MANUAL_DIR=L"manual";
static std::mutex g_sgOpMtx;
static ymcc::sleeppower::Dispatch g_sleepPowerDispatch;
static HWND g_hwnd=reinterpret_cast<HWND>(1);
static constexpr UINT_PTR SG_RETRY_TIMER_ID=1234;
static constexpr UINT WM_SG_S0_INTENT=WM_APP+1,WM_SG_S0_WAKE=WM_APP+2,WM_SG_S4_WAKE=WM_APP+3,WM_FAN_KERNEL_POWER_FACT=WM_APP+4;
static bool g_sgSleepIntentArmed=true,g_sgSleepQueryOwnsGeneration=true,g_sgSleepQueryGateClosed=true;
static bool g_sgModernStandbyActive=true,g_sgModernWakeClassified=false,g_sgRepairEligible=true,g_sgRetryInProgress=true;
static ULONGLONG g_sgSleepQueryGeneration=11,g_sgModernWakeClassifiedTick=0,g_sgRetryDueTick=1,g_sgSleepTriggerTick=1;
static double g_sgSleepTriggerEpoch=1;
static unsigned resumeCalls=0,rearmCalls=0,readyNotices=0,gateOpenCalls=0;
static unsigned fanResumeCalls=0,sharedReadyCalls=0;
static unsigned long long rearmGeneration=0,fanResumeGeneration=0,sharedReadyGeneration=0;
static std::string selectedStage,selectedEvent;
static std::mutex latchMutex;
static std::condition_variable latchCv;
static bool hookReached=false,eventPublished=false;
static std::thread::id consumerThread;
static bool operationHeld=false,operationGate=false;
static void barrier(const char* stage){
    if(std::this_thread::get_id()!=consumerThread)return;
    if(selectedStage=="operation-wait"&&std::string(stage)=="retry-stop"){
        std::lock_guard lock(latchMutex);hookReached=true;latchCv.notify_all();return;
    }
    if(selectedStage!=stage)return;
    std::unique_lock lock(latchMutex);hookReached=true;latchCv.notify_all();
    if(!latchCv.wait_for(lock,std::chrono::seconds(2),[]{return eventPublished;}))throw std::runtime_error("publisher did not complete");
}
static void traceLog(const char* format,...){if(std::string(format).find("power gate opened")!=std::string::npos){++gateOpenCalls;barrier("gate-open-log");}else barrier("trace-log");}
static ULONGLONG fixtureDeferredDisplayReadSequence=0;
static ULONGLONG fixtureDeferredResumeSequence=0;
static thread_local void (*fixtureDuringS0Journal)()=nullptr;
static unsigned fixtureS0Completions=0,fixtureSteamS0Wakes=0,fixtureSteamS4Wakes=0;
static thread_local json fixtureS4IngressFact;
static thread_local bool fixtureAdvanceAtKernelParse=false;
static thread_local bool fixtureKernelParsed=false;
static void sgRecordFact(const char* kind,const json& detail){
    if(fixtureDuringS0Journal&&std::string_view(kind)=="kernel-power"&&detail.value("eventId",0)==507)
        std::exchange(fixtureDuringS0Journal,nullptr)();
    if(std::string_view(kind)=="kernel-power-107")fixtureS4IngressFact=detail;
    if(std::string_view(kind)=="kernel-power-wake-readback")fixtureDeferredResumeSequence=detail.value("deferredResumeSequence",0ULL);
    if(std::string_view(kind)=="kernel-power-wake-readback")fixtureDeferredDisplayReadSequence=detail.value("deferredDisplaySuspendSequence",0ULL);if(std::string(kind)=="sleep-game-recovery-attempt")existingBatchAttemptFacts.push_back(detail);if(std::string(kind)=="sleep-game-recovery-progress")existingBatchProgressFacts.push_back(detail);if(workerReplaceMarker&&std::string(kind)=="sleep-game-resume"&&ownedTarget.markerOwned){std::ofstream f{std::filesystem::path(SG_SLEEP_LEASE_DIR)/(std::to_wstring(ownedTarget.pid)+L".txt")};f<<"created="<<ownedTarget.processCreated<<"|state=suspended|generation=11|replacement=true\n";++workerMarkerReplacements;}}
static ULONGLONG fixtureKernelNow=1000;
static ULONGLONG sgNowFileTime(){return fixtureAdvanceAtKernelParse&&fixtureKernelParsed?1015:fixtureKernelNow;}
static std::string sgFormatFactFileTime(ULONGLONG){return "original-time";}
#include "currentPowerGeneration.inc"
static bool fixtureS4IngressMatches(const char* source){
    return fixtureS4IngressFact.value("eventId",0)==107&&
        fixtureS4IngressFact.value("targetState",0)==5&&
        fixtureS4IngressFact.value("callbackGeneration",0ULL)==currentPowerGeneration()&&
        fixtureS4IngressFact.value("originalFileTime100ns",std::string{})=="400"&&
        fixtureS4IngressFact.value("consumerEnteredFileTime100ns",std::string{})=="1000"&&
        fixtureS4IngressFact.value("parsedFileTime100ns",std::string{})=="1015"&&
        fixtureS4IngressFact.value("consumerSource",std::string{})==source;
}
#include "sgPublishSleepEventTime.inc"
#include "sgRememberKernelSleepEntry.inc"
static std::atomic<unsigned long long> g_keyFeedbackReturnGeneration{0};
static void gamepadSerialRetryKeyFeedbackReturnOnWake(unsigned long long generation){if(generation)throw std::runtime_error("unexpected nonzero key feedback return");}
#include "openHardwareWriteGate.inc"
static void sgStopResumeClassificationWait(const char*){barrier("classification-stop");}
static void sgSleepTimeoutStop(const char*){barrier("timeout-stop");}
static void sgClearInternalSleepRequest(const char*){barrier("internal-clear");}
static void sgClearUserStandby(const char*){barrier("standby-clear");}
static void sgStopSleepRetry(){g_sgRetryInProgress=false;g_sgTask.retryKind=SgRetryKind::None;barrier("retry-stop");}
#include "sgReadSleepTarget.inc"
#include "sgClearSleepTargetIfMatches.inc"
#include "sgSleepLeaseOwnedByGeneration.inc"
namespace fspath {
static bool exists(const std::wstring& p,std::error_code& ec){ec.clear();if(p.starts_with(SG_MANUAL_DIR)){barrier("manual-marker-read");return testManualMarker;}barrier("lease-file-exists");return ownedLeaseMode?std::filesystem::exists(p,ec):markerFile;}
static bool remove(const std::wstring&,std::error_code& ec){ec.clear();if(ownedLeaseMode){const bool result=std::filesystem::remove(std::wstring(SG_SLEEP_LEASE_DIR+L"\\"+std::to_wstring(ownedTarget.pid)+L".txt"),ec);if(result)++markerRemovals;return result;}if(markerFile){markerFile=false;++markerRemovals;}return true;}
}
namespace ActualMarkerReaders {
#define CreateFileW checkedCreateFile
#define ReadFile checkedRead
#define CloseHandle checkedClose
#include "sgReadFile.inc"
#include "sgReadResumeMarkerChecked.inc"
#undef CreateFileW
#undef ReadFile
#undef CloseHandle
}
static bool sgReadResumeMarkerChecked(const std::wstring& p,std::string& text){barrier("marker-read");if(ownedLeaseMode)return ActualMarkerReaders::sgReadResumeMarkerChecked(p,text);text="created=456|state=suspended|generation=11";return markerFile;}
static bool nativeValveValidateOwnedSuspendedTarget(const std::wstring&,DWORD,ULONGLONG);
static bool sgResumeMarkerDefinitelyStale(const std::wstring&,DWORD){return false;}
static void sgInitNt(){}
static bool sgSleepRetryActive(){return g_sgRetryInProgress;}
static bool focusQueryProcessIdentity(DWORD pid,void*,ULONGLONG* created){barrier("identity-query");if(ownedLeaseMode){HANDLE p=::OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid);*created=p?ownedBirth(p):0;if(p)::CloseHandle(p);return *created!=0;}*created=456;return pid==123;}
static void focusSingleResumedGame(const std::vector<DWORD>& pids,ULONGLONG,const ymcc::sleeppower::SharedPowerV1&,
                                  std::optional<std::uint64_t> = std::nullopt,ULONGLONG = 0){if(!pids.empty())++focusCalls;}
static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1*,uint32_t) noexcept;
#include "sgAcquireResumeFiles.inc"
static HANDLE fakeOpenProcess(DWORD access,BOOL inherit,DWORD pid){barrier("process-open");const auto h=ownedLeaseMode?::OpenProcess(access,inherit,pid):reinterpret_cast<HANDLE>(2);if(ownedLeaseMode&&!keepResumeFailure&&transientVetoStage=="open")applyTransientVeto();return h;}
static BOOL fakeCloseHandle(HANDLE h){return ownedLeaseMode?::CloseHandle(h):TRUE;}
static ULONGLONG nativeProcessCreatedFromHandle(HANDLE h){barrier("opened-birth");const auto value=ownedLeaseMode?ownedBirth(h):456;if(ownedLeaseMode&&!keepResumeFailure&&transientVetoStage=="birth")applyTransientVeto();return value;}
static void fakeSleep(DWORD){barrier("resume-delay");}
static unsigned ntCallsWithBothLeases=0;
static LONG fakeNtResume(HANDLE h){
 ++ntCalls;
 const auto held=[&](const std::wstring& dir){
    const auto lock=ymcc::sleepLegacyResume::paths(dir,ownedTarget.pid).lock;
    const HANDLE probe=CreateFileW(lock.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
    if(probe!=INVALID_HANDLE_VALUE){::CloseHandle(probe);return false;}
    return GetLastError()==ERROR_SHARING_VIOLATION;
 };
 if(held(SG_SLEEP_LEASE_DIR)&&held(SG_MANUAL_DIR))++ntCallsWithBothLeases;
 if(ownedLeaseMode&&keepResumeFailure){ownedResumeStatuses.push_back(-1);return -1;}if(ownedLeaseMode){using Fn=LONG(NTAPI*)(HANDLE);const auto fn=reinterpret_cast<Fn>(GetProcAddress(GetModuleHandleW(L"ntdll.dll"),"NtResumeProcess"));if(!fn)return -1;++actualOwnedNtCalls;if(std::this_thread::get_id()==fixtureWorkerId)++actualKernelNtCallsOnWorker;const LONG status=fn(h);if(actualOwnedNtCalls==1&&transientVetoStage=="nt")applyTransientVeto();ownedResumeStatuses.push_back(status);if(status>=0)++resumeCalls;return status;}if(keepResumeFailure||suspendCount<=0)return -1;--suspendCount;++resumeCalls;barrier("nt-return");return 0;
}
static auto fnNtResume=&fakeNtResume;
#define OpenProcess fakeOpenProcess
#define CloseHandle fakeCloseHandle
#define Sleep fakeSleep
#include "sgDrainProcessSuspendCountIfCurrent.inc"
#include "resume_delays.inc"
namespace WakeGameResume {
struct ThreadState {bool known=false;unsigned total=0,suspended=0;bool allRunning()const{return known&&total&&suspended==0;}};
static unsigned queryCalls=0;
static ThreadState queryThreads(DWORD){++queryCalls;barrier("running-confirmation");if(ownedLeaseMode){const bool ready=WaitForSingleObject(ownedLeaseReady,250)==WAIT_OBJECT_0;return {ready,ready?1U:0U,0};}return {selectedEvent!="unknown-running-confirmation",1,suspendCount>0?1U:0U};}
static bool sameUser(HANDLE){return false;}
#include "wake_offsets.inc"
}
static std::atomic<uint64_t> g_sharedPowerSuspendSerial{0};
#include "strict_resume_declarations.inc"
#include "sgResumeSleepTargetUnlocked.inc"
#undef Sleep
#undef OpenProcess
#undef CloseHandle
#include "hardwareWriteAllowed.inc"
static std::atomic<uint64_t> g_sharedPowerPublicationRevision{0};
#include "readSharedSystemPower.inc"
static bool fixtureNativePowerAdmitted(){ymcc::sleeppower::SharedPowerV1 power;return ymcc::sleeppower::capturePower(&readSharedSystemPower,power);}

static BOOL fakeKillTimer(HWND,UINT_PTR){return TRUE;}
#define KillTimer fakeKillTimer
static void sleepRecoveryAutoCloseSuspendEpisode(){barrier("episode-close");}
static unsigned steamCancelCalls=0;
static bool steamCancelAtReady=false;
static void sleepRecoveryAutoCancelPreparedSuspend(){
    ++steamCancelCalls;steamCancelAtReady=fixtureNativePowerAdmitted();
    if(selectedEvent=="steam-query-canceled-fault")throw std::bad_alloc();
}
static void inputHostRequestPowerRearm(unsigned long long generation,const char*){++rearmCalls;rearmGeneration=generation;}
[[maybe_unused]] static void appendFanLifecycleLog(const char*,const json&){}
[[maybe_unused]] static void fanHostScheduleEmergencyResume(unsigned long long generation){++fanResumeCalls;fanResumeGeneration=generation;}
[[maybe_unused]] static unsigned long long currentFanPowerGeneration(){return currentPowerGeneration();}
static json mediaReadyNotice;
static void ipc_emit(const char* event,const json& value){
 if(std::string_view(event)=="gameMedia.resume-ready"){++readyNotices;mediaReadyNotice=value;}
 if(std::string_view(event)=="fan.resume-ready")++fanResumeCalls;
}
[[maybe_unused]] static void deckySidebarResumeAfterIntent(unsigned long long){}
static void publishSharedPowerLifecycle(const char* reason){if(std::string_view(reason)!="sleep-intent-canceled")return;
#ifdef YMCC_CANCEL_EXPORT_GATE
    g_recoveryPowerBoundary.advancePublication(g_sharedPowerPublicationRevision);
#endif
    ++sharedReadyCalls;ymcc::sleeppower::SharedPowerV1 power;if(ymcc::sleeppower::capturePower(&readSharedSystemPower,power))sharedReadyGeneration=power.generation;}
struct EventInput{int eventId,reason,targetState;ULONGLONG originalTime;bool continuing=false;};
static thread_local EventInput incoming{506,0,0,400};
static std::string fixtureKernelEventData(const EventInput& event){
    if(event.eventId==107)return "<EventData><Data Name='TargetState'>"+std::to_string(event.targetState)+
        "</Data><Data Name='EffectiveState'>"+std::to_string(event.targetState)+"</Data></EventData>";
    return event.continuing?"<EventData><Data Name=\"IsCsSessionInProgressOnExit\">true</Data></EventData>":"inert-sdk-event-leaf";
}
static bool sgRenderKernelPowerEvent(EVT_HANDLE,std::string& xml){
    xml=fixtureKernelEventData(incoming);
    return true;
}
static int sgKernelPowerEventId(const std::string&){return incoming.eventId;}
static int sgKernelPowerEventDataInt(const std::string&,const char*){return incoming.targetState;}
static int sgKernelPowerReason(const std::string&){return incoming.reason;}
static ULONGLONG sgKernelPowerEventFileTime(const std::string&){
    if(fixtureAdvanceAtKernelParse)fixtureKernelParsed=true;
    return incoming.originalTime;
}
namespace ymcc::abnormalsleep {static void publishConfirmedWake(std::atomic<ULONGLONG>& marker,ULONGLONG at){sgPublishSleepEventTime(marker,at);}}
#include "sleep_residency_evidence.h"
#include "sleep_kernel_cycle.h"
#include "sleep_static_wake_schedule.h"
static constexpr ULONGLONG SG_S0_ENTRY_FAILURE_WINDOW_MS=30000ULL;
static bool sgSleepTimeoutRecordSystemSuccess(ULONGLONG,ULONGLONG){return false;}
// Button wake publication is outside the cancellation and retained-delivery assertions.
static void sgRecordOriginalButtonWake(ULONGLONG,ULONGLONG){}
static ymcc::sleeppower::KernelEntryAdmission sgSleepTimeoutRecordKernel(int id,int reason,ULONGLONG at,ULONGLONG generation,bool continuing=false,bool ended=false,
        ymcc::sleeppower::KernelCycleIdentity identity={},bool nativeSuspendBoundary=false,ymcc::sleeppower::AcSplitAccounting acSplit={}) {
#ifdef YMCC_FIXTURE_QUALIFIED_KERNEL_ENTRY
    ymcc::sleeppower::KernelCycleSample sample{at<=sgNowFileTime()?at:0,generation,reason,0,continuing,ended,0,identity};
    sample.acSplit=acSplit;
    return g_sgKernelCycles.record(id,sample,nativeSuspendBoundary);
#else
    (void)id;(void)reason;(void)at;(void)generation;(void)continuing;(void)ended;(void)identity;(void)nativeSuspendBoundary;(void)acSplit;
    return ymcc::sleeppower::KernelEntryAdmission::NotOriginalEntry;
#endif
}
static void queueSharedPowerPublication(HWND){} // Read-only projection is covered by resume_sender_join.
static void sgStaticScanCancel(const char*){}
static void sgSleepTimeoutObserveCompleted(const json&,ULONGLONG,ULONGLONG,int){}
static json sgSleepEnvironmentSnapshot(){return json::object();}
static const char* sgKernelPowerReasonName(int){return "inert-parser-leaf";}
static void sgAbnormalPostCompleted(const std::string&,ULONGLONG){++fixtureS0Completions;}
static void sleepRecoveryAutoRecordKernelWake(unsigned long long,int id,int,int target,ULONGLONG){
    if(id==507)++fixtureSteamS0Wakes;
    if(id==107&&target==5)++fixtureSteamS4Wakes;
}
static bool failKernelWakePost=false;
static bool failKernelIntentPost=false;
static bool queueKernel107=false;
static unsigned kernelWakePosts=0,kernelWakeReplays=0;
static unsigned kernelIntentPosts=0;
static std::vector<UINT> kernelReplayOrder;
static UINT replayMessage=0;
static WPARAM replayArgument=0;
static LPARAM replayOriginal=0;
[[maybe_unused]] static LRESULT fakeSendKernelWake(HWND,UINT message,WPARAM argument,LPARAM original){
    kernelReplayOrder.push_back(message);
    ++kernelWakeReplays;replayMessage=message;replayArgument=argument;replayOriginal=original;return 0;
}
static BOOL fakePostMessage(HWND window,UINT message,WPARAM argument,LPARAM original){
    if(message==WM_SG_S0_INTENT){++kernelIntentPosts;return !failKernelIntentPost;}
    if(message==WM_SG_S0_WAKE||message==WM_SG_S4_WAKE){
        ++kernelWakePosts;
        if(queueKernel107&&message==WM_SG_S4_WAKE)return ::PostMessageW(window,message,argument,original);
        return !failKernelWakePost;
    }
    return TRUE;
}
#define PostMessageW fakePostMessage
static std::mutex g_powerResumeReadyMx;
struct FixtureKernelRevocationPort { void revoke() noexcept {} };
#ifdef YMCC_CANCEL_EXPORT_GATE
static ymcc::sleeppower::RevocationMirrors g_sharedPowerRevocations;
#include "ordinary_export_gate.inc"
static json fixtureExportWire(){
    ymcc::sleeppower::SharedPowerV1 power;
    if(!readSharedSystemPower(&power,sizeof(power)))throw std::runtime_error("export fixture missing snapshot");
    return {{"powerScope",{power.generation,power.suspendSerial,power.observedNotificationSequence}},
            {"powerPublicationRevision",power.publicationRevision}};
}
#else
static FixtureKernelRevocationPort g_recoveryPowerBoundary,g_sharedPowerRevocations;
#endif
#include "ready_lifecycle.inc"
static void sgBluetoothWake(bool) noexcept {}
namespace sleepBatteryHistory {
static void classicWake(ULONGLONG,ULONGLONG,int,int) noexcept {}
template<class Latest> static void completed(const json&,ULONGLONG,bool,const Latest&,ULONGLONG,ULONGLONG,ULONGLONG) noexcept {}
}
#include "sgKernelPowerEventCallback.inc"
static void sgAbortSleepIntent(const char*,ULONGLONG=0);
#include "sgRenewCancellationReady.inc"
#include "sgOrdinaryPauseCurrent.inc"
#include "sgReturnedPauseCurrent.inc"
#include "sgQueueReturnedPause.inc"
static bool sgHasMarkerFiles(const std::wstring& dir){std::error_code ec;if(dir==SG_MANUAL_DIR)return testManualMarker||otherManualMarker;for(const auto& e:std::filesystem::directory_iterator(dir,ec))if(e.path().extension()==L".txt")return true;return false;}
static std::string sgReadFile(const std::wstring& p){if(ownedLeaseMode&&ntCalls>=4&&workerReadFailureArmed.exchange(false)){++workerMarkerReadFailures;workerReadFailureOnWorker=std::this_thread::get_id()==fixtureWorkerId;return {};}if(p.find(L"quickapp_suspended.json")!=std::wstring::npos)return {};if(ownedLeaseMode)return ActualMarkerReaders::sgReadFile(p);std::string text;return sgReadResumeMarkerChecked(p,text)?text:std::string();}
#include "sgMarkerCreated.inc"
#include "sgMarkerIsSuspended.inc"
static BOOL fixtureProcessIdToSessionId(DWORD pid,DWORD* session){
    barrier("lease-validate");
    if(!ownedLeaseMode&&pid==ownedTarget.pid)
        return ::ProcessIdToSessionId(GetCurrentProcessId(),session);
    return ::ProcessIdToSessionId(pid,session);
}
#define ProcessIdToSessionId fixtureProcessIdToSessionId
#include "nativeValveValidateOwnedSuspendedTarget.inc"
#undef ProcessIdToSessionId
static bool sgWriteFileAtomic(const std::wstring& p,const std::string& s){if(p==L"controlled-trigger")return true;std::ofstream f{std::filesystem::path(p)};f<<s;return static_cast<bool>(f);}
static bool sleepRecoveryAutoAllows(unsigned long long,unsigned long long){return false;}
static void postWakeGameRecoveryStatus(uint64_t,uint64_t,uint64_t,uint64_t) noexcept {}
static bool nativeMonitorExcluded(const std::wstring&){return true;}
static std::vector<std::wstring> sgExcludes(){return {};}
static bool sgNameExcludedBy(const std::wstring&,const std::vector<std::wstring>&){return true;}
#include "sgNotifyWork.inc"
#define OpenProcess fakeOpenProcess
#define CloseHandle fakeCloseHandle
#include "wake_batch.inc"
#undef OpenProcess
#undef CloseHandle
#include "sgAbortSleepIntent.inc"
static void publishSelected(){
    if(selectedEvent=="exit")g_exitRequested.store(true,std::memory_order_release);
    else if(selectedEvent=="new-suspend")g_sleepPowerDispatch.callback(PBT_APMSUSPEND,400,[](const auto&){return true;},400);
    else if(selectedEvent=="new-query")g_sleepPowerDispatch.callback(PBT_APMQUERYSUSPEND,400,[](const auto&){return true;},400);
    else if(selectedEvent=="resume-only")g_sleepPowerDispatch.callback(PBT_APMRESUMEAUTOMATIC,400,[](const auto&){return true;},400);
    else if(selectedEvent.starts_with("journal-")){
        const ULONGLONG stamp=selectedEvent=="journal-older506"?250: selectedEvent=="journal-equal506"?300:400;
        const int reason=selectedEvent=="journal-display506"?12:selectedEvent=="journal-unknown506"?-1:1;
        sgSleepTimeoutRecordKernel(506,reason,stamp,currentPowerGeneration());
        if(selectedEvent=="journal-new506-then-display")
            for(ULONGLONG at=410;at<510;++at)sgSleepTimeoutRecordKernel(506,12,at,currentPowerGeneration());
    }
    else {
        incoming={506,selectedEvent=="new506-user"?1:0,0,selectedEvent=="late506-old"?250ULL:400ULL};
        if(selectedEvent=="missing506")incoming.originalTime=0;
        if(selectedEvent=="future506")incoming.originalTime=2000;
        sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));
    }
}
static ULONGLONG g_entryFailureInterruptedAt=0,g_entryFailureQuickDeadline=0,g_sgLastS0WakeTick=0,g_sgLastPowerButtonWakeTick=0;
static bool g_entryFailureExpanded=false;
static int g_sgLastS0WakeReason=-1;
static const std::wstring SG_SLEEP_TRIGGER_MARKER=L"controlled-trigger";
static void sgBlockSharedWakeClassification(unsigned long long){}
static void closeJoyXoffAsync(const char*){}
static void sgRefreshSleepTriggerOrigin(){}
static void sgArmNonUserWakeGuard(const char*){}

static void sgSleepTimeoutObserveSuspend(){}
#include "sleep_request_fallback.h"
// No automatic target or internal request at trigger ingress.
static std::atomic<ymcc::sleeprequest::Mode> g_sgAutomaticSleepTarget{ymcc::sleeprequest::Mode::None};
static ULONGLONG g_sgIgnoredEarlyWakeFileTime=0;
static bool sgModernStandbyRepairSupported(){return true;}
static bool sgInternalSleepRequestMatches506(int,ULONGLONG){return false;}
static void sgQueueWork(SgWork,ULONGLONG,ULONGLONG,const SgWorkItem*,const ymcc::sleeppower::Dispatch::Receipt*,bool,SgWorkItem*){throw std::runtime_error("unselected early pause");}
#include "sgBeginSleepTrigger.inc"
#include "sgFinishSleepTrigger.inc"
#include "sgMarkSleepTrigger.inc"
static int ownedLeaseChild(const char* readyName,const char* stopName){
 HANDLE ready=OpenEventA(EVENT_MODIFY_STATE,FALSE,readyName);
 HANDLE stop=OpenEventA(SYNCHRONIZE,FALSE,stopName);
 if(!ready||!stop){if(ready)CloseHandle(ready);if(stop)CloseHandle(stop);return 4;}
 const BOOL signaled=SetEvent(ready);const DWORD wait=WaitForSingleObject(stop,5000);
 CloseHandle(ready);CloseHandle(stop);return signaled&&wait==WAIT_OBJECT_0?0:5;
}
static void applyTransientVeto(){
 if(transientVetoApplied||transientVetoKind.empty())return;transientVetoApplied=true;
 if(transientVetoKind=="kernel"){incoming={506,1,0,400};sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));}
 else if(transientVetoKind=="suspend")g_sleepPowerDispatch.callback(PBT_APMSUSPEND,GetTickCount64(),[](const auto&){return true;},400);
 else if(transientVetoKind=="query")g_sleepPowerDispatch.callback(PBT_APMQUERYSUSPEND,GetTickCount64(),[](const auto&){return true;},400);
 else if(transientVetoKind=="manual")testManualMarker=true;
 else if(transientVetoKind=="owner")++ownedTarget.processCreated;
 else if(transientVetoKind=="marker"){std::ofstream f{std::filesystem::path(SG_SLEEP_LEASE_DIR)/(std::to_wstring(ownedTarget.pid)+L".txt")};f<<"created="<<ownedTarget.processCreated<<"|state=suspended|generation=11|replacement=true\n";}
 else if(transientVetoKind=="exit")g_exitRequested=true;
 else if(transientVetoKind=="generation")g_powerGeneration.fetch_add(1);
 else throw std::runtime_error("unknown transient veto");
}
// Original worker code below. Unselected power/Steam actions refuse instead of running.
static std::atomic<bool> g_sgEntryHandoffPending{false},g_sgEntryHandoffReady{false},g_sleepRecoveryAutoPending{false};
static std::atomic<bool> g_startupResumeEnabled{false};
static ymcc::sleepStartupResume::Delivery g_startupResumeDelivery;
static void sgCollectStartupResumeScopeUnlocked(){throw std::logic_error("unexpected startup collection in cancellation fixture");}
static void sgServiceStartupResume(const ymcc::sleeppower::SharedPowerV1&){throw std::logic_error("unexpected startup delivery in cancellation fixture");}
static std::atomic<unsigned long long> g_sgPauseWorkCompletedGeneration{0};
namespace ymcc::threadRole {static void describe(const wchar_t*){fixtureWorkerId=std::this_thread::get_id();fixtureWorkerRoleReady.store(true,std::memory_order_release);}}
static ULONGLONG sleepRecoveryAutoWaitMs(ULONGLONG){return ~ULONGLONG{0};}
static void sleepRecoveryAutoTick(){++workerAutoPasses;}
static void sleepRecoveryAutoGameReleased(unsigned long long){
 const bool free=g_sgOpMtx.try_lock();if(free)g_sgOpMtx.unlock();
 {std::lock_guard lock(workerEvidenceMx);workerCompletionOutsideOperation=free;workerCompletion=true;}workerEvidenceCv.notify_all();
}
#include "SgSuspendResult.inc"
[[noreturn]] static void workerRejectUnselected(){++workerUnexpectedActions;throw std::runtime_error("unselected original worker action");}
static SgSuspendResult sgPauseSleepTarget(unsigned long long,const SgWorkItem* =nullptr){workerRejectUnselected();}
static void sgRealWake(const char*,unsigned long long,const SgWorkItem* =nullptr){workerRejectUnselected();}
static void publishPowerResumeReady(unsigned long long,PowerResumeBoundary,PowerResumeReadyReceipt::Origin){workerRejectUnselected();}
static void sgApplyLongSleepResumeGrace(unsigned long long){workerRejectUnselected();}
static bool sgResumeClassificationHeld(unsigned long long){workerRejectUnselected();}
static bool sgResumeClassificationObserved(unsigned long long){workerRejectUnselected();}
static bool sgUserWakeCancelsSleepIntent(ULONGLONG,ULONGLONG){workerRejectUnselected();}
static bool sgShouldKeepInputDuringStandby(){workerRejectUnselected();}
static void sgStopSleepRetry(bool){workerRejectUnselected();}
static bool joinThreadBoundedForExit(std::thread& t,DWORD timeoutMs,const char*){
 if(!t.joinable())return true;if(WaitForSingleObject(t.native_handle(),timeoutMs)!=WAIT_OBJECT_0)return false;t.join();workerJoinReturned=true;return true;
}
#include "sgWaitForWork.inc"
#include "sgServiceEntryObservationHandoff.inc"
#include "sgWorkLoop.inc"
#include "sgStartWorkThread.inc"
#include "sgStopWorkThread.inc"
static void checkedAfterRead(DWORD bytes){if(bytes&&std::this_thread::get_id()==fixtureWorkerId&&checkedCaptureVetoArmed.exchange(false))applyTransientVeto();}
static void checkedFailureInput(){if(checkedExistingReplace&&ownedTarget.markerOwned){std::ofstream f{std::filesystem::path(SG_SLEEP_LEASE_DIR)/(std::to_wstring(ownedTarget.pid)+L".txt")};f<<"created="<<ownedTarget.processCreated<<"|state=suspended|generation=11|replacement=true\n";}if(checkedWrongGeneration&&ownedTarget.markerOwned){std::ofstream f{std::filesystem::path(SG_SLEEP_LEASE_DIR)/(std::to_wstring(ownedTarget.pid)+L".txt")};f<<"created="<<ownedTarget.processCreated<<"|state=suspended|generation=12\n";}}
static int runOwnedLease(const std::string& mode){
 const bool same=mode=="same-generation",continued=mode=="continued-generation"||mode.starts_with("transient-");
 const bool transient=mode.starts_with("transient-");
 const bool workerMode=mode.starts_with("transient-worker"),workerReadMode=mode.starts_with("transient-worker-read");
 const bool checkedAllocMode=mode=="transient-worker-checked-alloc",checkedIoMode=mode=="transient-worker-checked-io",checkedGenerationMode=mode=="transient-worker-checked-bad-generation";
 const bool existingMode=mode.starts_with("transient-worker-checked-batch-");
 const auto existingKind=existingMode?mode.substr(std::string("transient-worker-checked-batch-").size()):std::string{};
 checkedExistingReplace=existingKind=="merge-replaced";
 const bool checkedBoundaryMode=mode.starts_with("transient-worker-checked-veto-"),checkedPermanentMode=mode=="transient-worker-checked-permanent";
 if(checkedBoundaryMode){transientVetoKind=mode.substr(std::string("transient-worker-checked-veto-").size());transientVetoStage="capture";checkedCaptureVetoArmed=true;}
 checkedPermanentIo=checkedPermanentMode;
 checkedAllocationArmed=checkedAllocMode;checkedIoFailureArmed=checkedIoMode||checkedGenerationMode||checkedBoundaryMode||checkedPermanentMode||(existingMode&&existingKind!="known-into-empty");checkedWrongGeneration=checkedGenerationMode;
 bool abortThrewAllocation=false;
 const bool workerReplaceMode=mode=="transient-worker-replace";workerReplaceMarker=workerReplaceMode;
 const bool permanent=mode=="transient-permanent",batchAppend=mode=="transient-batch-append"||(existingMode&&existingKind=="append"),batchMerge=mode=="transient-batch-merge"||(existingMode&&existingKind!="append"),readyHold=mode=="transient-ready-hold";
 const bool veto=transient&&!workerMode&&!permanent&&!batchAppend&&!batchMerge&&!readyHold&&mode!="transient-resume";
 if(veto){const auto value=mode.substr(10);const auto split=value.find('-');transientVetoKind=value.substr(0,split);transientVetoStage=split==std::string::npos?"tick":value.substr(split+1);}
 const bool manual=mode=="manual-marker",wrongBirth=mode=="wrong-birth",newer=mode=="newer-boundary",olderTask=mode=="older-task-generation";
 if(!same&&!continued&&!manual&&!wrongBirth&&!newer&&!olderTask)throw std::runtime_error("unknown owned lease selector");
 DWORD handlesBefore=0,handlesAfter=0,handlesAfterCreate=0,handlesBeforeAbort=0,handlesBeforeCleanup=0;GetProcessHandleCount(GetCurrentProcess(),&handlesBefore);
 const auto unique=std::to_string(GetCurrentProcessId())+"-"+std::to_string(GetTickCount64());
 const std::string readyName="Local\\YMCC_LeaseReady_"+unique,stopName="Local\\YMCC_LeaseStop_"+unique;
 HANDLE ready=CreateEventA(nullptr,TRUE,FALSE,readyName.c_str());HANDLE stop=CreateEventA(nullptr,TRUE,FALSE,stopName.c_str());
 PROCESS_INFORMATION child{};STARTUPINFOW startup{};startup.cb=sizeof(startup);
 wchar_t exe[32768]{};GetModuleFileNameW(nullptr,exe,32768);
 const auto wide=[](const std::string& s){return std::wstring(s.begin(),s.end());};
 std::wstring command=L"\""+std::wstring(exe)+L"\" --owned-lease-child "+wide(readyName)+L" "+wide(stopName);
 const bool created=ready&&stop&&CreateProcessW(exe,command.data(),nullptr,nullptr,FALSE,CREATE_SUSPENDED|CREATE_NO_WINDOW,nullptr,nullptr,&startup,&child);
 if(!created){if(ready)CloseHandle(ready);if(stop)CloseHandle(stop);throw std::runtime_error("owned helper create failed");}
 GetProcessHandleCount(GetCurrentProcess(),&handlesAfterCreate);
 const auto actualBirth=ownedBirth(child.hProcess);
 const auto dir=std::filesystem::current_path()/wide("owned-lease-"+unique);
 if(!std::filesystem::create_directory(dir)||!std::filesystem::create_directory(dir/L"manual"))throw std::runtime_error("owned lease directories already exist");
 SG_DIR=dir.wstring();SG_SLEEP_LEASE_DIR=dir.wstring();SG_MANUAL_DIR=(dir/L"manual").wstring();
 const auto marker=dir/(std::to_wstring(child.dwProcessId)+L".txt");
 {std::ofstream f(marker,std::ios::binary);if(mode.ends_with("-bom"))f<<"\xEF\xBB\xBF";f<<"created="<<actualBirth<<"|state=suspended|generation=11\n";}
 ownedLeaseMode=true;ownedLeaseReady=ready;testManualMarker=manual;
 const auto expectedBirth=wrongBirth?actualBirth+1:actualBirth;
 ownedTarget={child.dwProcessId,expectedBirth,1,11,true,true};
 g_powerGeneration=same||olderTask?11:12;
 const auto receiptTime=GetTickCount64();
 g_sleepPowerDispatch.callback(PBT_APMSUSPEND,receiptTime,[](const auto&){return true;},200);
 const auto pending=g_sleepPowerDispatch.pendingReplay();
 const auto receipt=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,GetTickCount64());
 if(!receipt||receipt.fileTime100ns!=200||receipt.tick!=receiptTime)throw std::runtime_error("owned trigger exact receipt not claimed");
 sgMarkSleepTrigger(&receipt,nullptr);g_sleepPowerDispatch.complete(receipt,GetTickCount64());
 if(olderTask)g_powerGeneration=12; // Retain the old task and lease as Native advances.
 const auto taskBefore=g_sgTask.generation;
 if(newer){incoming={506,1,0,400};sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));}
 GetProcessHandleCount(GetCurrentProcess(),&handlesBeforeAbort);
 ULONGLONG oldBatchStarted=0;size_t oldBatchAttempt=0;
 if(batchAppend||batchMerge){
  g_sgWakeRecovery.generation=g_powerGeneration.load()-(existingKind=="stale-batch"?1:0);
  g_sgWakeRecovery.started=GetTickCount64()-(existingKind=="stale-owner-final"?9990:existingMode?3000:1);g_sgWakeRecovery.nextAttempt=existingKind=="stale-owner-final"?4:existingMode?2:0;g_sgWakeRecovery.manualState="unrelated-manual-ui";
  SgWakeRecoveryEntry entry;entry.dir=batchAppend?SG_MANUAL_DIR:SG_SLEEP_LEASE_DIR;entry.pid=batchAppend?child.dwProcessId+1:child.dwProcessId;
  entry.created=actualBirth;entry.markerText=sgReadFile(marker.wstring());entry.sleepOwnerGeneration=batchAppend?0:11;entry.done=batchAppend;
  if(existingKind=="merge-empty"||existingKind=="known-into-empty"){entry.markerText.clear();entry.canceledLease=true;entry.canceledThrough=300;entry.canceledBoundarySequence=g_sleepPowerDispatch.observedSleepBoundarySequence();}
  if(existingKind=="merge-done")entry.done=true;
  if(existingKind=="stale-owner"||existingKind=="stale-owner-done"||existingKind=="stale-owner-final"){entry.sleepOwnerGeneration=10;const auto at=entry.markerText.find("generation=11");assert(at!=std::string::npos);entry.markerText.replace(at,13,"generation=10");}
  if(existingKind=="stale-identity"){entry.created=actualBirth-1;const auto old=std::to_string(actualBirth);const auto at=entry.markerText.find(old);assert(at!=std::string::npos);entry.markerText.replace(at,old.size(),std::to_string(entry.created));}
  if(existingKind=="stale-owner-done")entry.done=true;
  g_sgWakeRecovery.entries.push_back(entry);g_sgWakeRecoveryPending=true;oldBatchStarted=g_sgWakeRecovery.started;oldBatchAttempt=g_sgWakeRecovery.nextAttempt;
  otherManualMarker=true;g_manualPausedPid=child.dwProcessId+1;
 }
 consumerThread=std::this_thread::get_id();unsigned idleAutoPasses=0;
 if(workerMode&&!existingMode){workerReadFailureArmed=workerReadMode;sgStartWorkThread();for(unsigned i=0;i<1000&&!fixtureWorkerRoleReady.load(std::memory_order_acquire);++i)::Sleep(1);if(!fixtureWorkerRoleReady.load(std::memory_order_acquire))throw std::runtime_error("worker role did not publish");::Sleep(40);idleAutoPasses=workerAutoPasses.load();}
 keepResumeFailure=transient;try{sgAbortSleepIntent("owned-lease-cancel",300);}catch(const std::bad_alloc&){abortThrewAllocation=true;checkedFailNextAllocation=false;}
 bool queuedAfterAbort=false;SgSleepTarget leaseBeforeRetry;ULONGLONG queuedBatchStarted=0;size_t queuedBatchAttempt=0,queuedTargets=0;
 {std::lock_guard lock(g_sgOpMtx);queuedAfterAbort=g_sgWakeRecoveryPending.load();leaseBeforeRetry=ownedTarget;queuedBatchStarted=g_sgWakeRecovery.started;queuedBatchAttempt=g_sgWakeRecovery.nextAttempt;queuedTargets=g_sgWakeRecovery.entries.size();}
 keepResumeFailure=permanent;
 if(existingMode){sgStartWorkThread();for(unsigned i=0;i<1000&&!fixtureWorkerRoleReady.load(std::memory_order_acquire);++i)::Sleep(1);if(!fixtureWorkerRoleReady.load(std::memory_order_acquire))throw std::runtime_error("existing-batch worker role did not publish");}
 if(veto&&transientVetoStage=="tick")applyTransientVeto();
 if(readyHold)g_inputReady=false;
 const auto recoveryWaitAfterAbort=transient?sgWakeGameRecoveryWaitMs(GetTickCount64()):~ULONGLONG{0};
 if(workerMode){
  {std::unique_lock lock(workerEvidenceMx);workerEvidenceCv.wait_for(lock,std::chrono::milliseconds(checkedGenerationMode||checkedPermanentMode?12000:4000),[]{return workerCompletion;});}
  sgStopWorkThread(2500);
 }else if(transient)sgWakeGameRecoveryTick();
 const auto callsWhileNotReady=actualOwnedNtCalls;
 if(readyHold){g_inputReady=true;sgWakeGameRecoveryTick();}
 if(permanent){
  for(size_t i=1;i<WakeGameResume::attemptCount;++i){const auto due=queuedBatchStarted+WakeGameResume::attemptOffsetsMs[i];const auto now=GetTickCount64();if(now<due)::Sleep(static_cast<DWORD>(due-now));sgWakeGameRecoveryTick();}
 }
 keepResumeFailure=false;
 const DWORD runningWait=WaitForSingleObject(ready,250);
 const bool running=runningWait==WAIT_OBJECT_0,retained=ownedTarget.markerOwned;
 const bool markerRetained=std::filesystem::exists(marker);
 const bool resumeExpected=same||continued||olderTask;
 const bool issuedBeforeVeto=veto&&transientVetoStage=="nt";
 const bool workerSafe=!workerMode||(idleAutoPasses==0&&((checkedBoundaryMode&&transientVetoKind=="exit")||(workerCompletion&&workerCompletionOutsideOperation))&&workerJoinReturned&&!g_sgWorkThread.joinable()&&workerUnexpectedActions==0);
 const bool existingVeto=existingKind=="merge-replaced"||existingKind=="merge-done";
 const bool existingClock=existingKind=="stale-batch"?(queuedBatchStarted>oldBatchStarted&&queuedBatchAttempt==0):(oldBatchStarted==queuedBatchStarted&&oldBatchAttempt==queuedBatchAttempt);
 const bool existingDistinct=existingKind=="stale-owner"||existingKind=="stale-identity"||existingKind=="stale-owner-done"||existingKind=="stale-owner-final";
 const bool existingNormal=checkedIoFailures.load()==(existingKind=="known-into-empty"?0U:1U)&&existingClock&&queuedTargets==((existingKind=="append"||existingDistinct)?2U:1U)&&g_manualPausedPid==child.dwProcessId+1&&(existingVeto?(!running&&retained&&markerRetained&&actualOwnedNtCalls==0):(running&&!retained&&!markerRetained&&actualKernelNtCallsOnWorker==8))&&!g_sgWakeRecoveryPending.load()&&focusCalls==0;
 const bool normal=!abortThrewAllocation&&workerSafe&&(existingMode?existingNormal:checkedBoundaryMode?(!running&&retained&&markerRetained&&actualOwnedNtCalls==0&&transientVetoApplied&&focusCalls==0&&(transientVetoKind=="exit"||!g_sgWakeRecoveryPending.load())):checkedPermanentMode?(!running&&retained&&markerRetained&&!g_sgWakeRecoveryPending.load()&&actualOwnedNtCalls==0&&checkedIoFailures.load()==WakeGameResume::attemptCount+1):checkedGenerationMode?(!running&&retained&&markerRetained&&!g_sgWakeRecoveryPending.load()&&actualOwnedNtCalls==0):workerReplaceMode?(!running&&retained&&markerRetained&&actualOwnedNtCalls==0&&workerMarkerReplacements==1):veto?(running==issuedBeforeVeto&&retained&&markerRetained&&actualOwnedNtCalls==(issuedBeforeVeto?1U:0U)&&focusCalls==0):permanent?(!running&&retained&&markerRetained&&!g_sgWakeRecoveryPending.load()&&actualOwnedNtCalls==0):resumeExpected?(running&&!retained&&!markerRetained&&(!readyHold||callsWhileNotReady==0)&&(!(batchAppend||batchMerge)||(oldBatchStarted==queuedBatchStarted&&oldBatchAttempt==queuedBatchAttempt&&queuedTargets==(batchAppend?2U:1U)&&g_manualPausedPid==child.dwProcessId+1))):(!running&&retained&&markerRetained&&ntCalls==0));
 const bool readyCurrent=(!same&&mode!="continued-generation"&&!olderTask)||
  (rearmCalls==1&&fanResumeCalls==0&&sharedReadyCalls==1&&rearmGeneration==g_powerGeneration&&sharedReadyGeneration==g_powerGeneration&&(!olderTask||taskBefore==11));
 const bool safe=(!wrongBirth||ntCalls==0)&&(!newer||(!fixtureNativePowerAdmitted()&&rearmCalls==0&&fanResumeCalls==0&&sharedReadyCalls==0));
 const auto taskAfter=g_sgTask.generation;const auto phase=g_powerLifecycle.load();
 const auto productCalls=ntCalls;const auto productResume=resumeCalls;const auto birthText=std::to_string(actualBirth);
 GetProcessHandleCount(GetCurrentProcess(),&handlesBeforeCleanup);
 const auto productCheckedHandles=checkedHandles.size();const auto productCheckedOpens=checkedOpens.load(),productCheckedCloses=checkedCloses.load();
 bool fixtureCheckedReap=true;for(HANDLE h:checkedHandles)fixtureCheckedReap=::CloseHandle(h)!=FALSE&&fixtureCheckedReap;checkedHandles.clear();
 DWORD handlesAfterCheckedReap=0;GetProcessHandleCount(GetCurrentProcess(),&handlesAfterCheckedReap);
 // Fixture cleanup is distinct from the observed product result; it never repairs the assertion.
 const bool cleanupResume=ResumeThread(child.hThread)!=static_cast<DWORD>(-1);
 SetEvent(stop);const DWORD exitWait=WaitForSingleObject(child.hProcess,2500);DWORD exitCode=STILL_ACTIVE;
 GetExitCodeProcess(child.hProcess,&exitCode);
 const bool closedThread=CloseHandle(child.hThread)!=FALSE,closedProcess=CloseHandle(child.hProcess)!=FALSE;
 const bool closedReady=CloseHandle(ready)!=FALSE,closedStop=CloseHandle(stop)!=FALSE;
 std::error_code ec;std::filesystem::remove(marker,ec);
 const bool leaseDirectoriesReturned=std::filesystem::remove(dir/L"manual",ec)&&!ec&&std::filesystem::remove(dir,ec)&&!ec;
 GetProcessHandleCount(GetCurrentProcess(),&handlesAfter);
 const bool cleanup=cleanupResume&&exitWait==WAIT_OBJECT_0&&exitCode==0&&closedThread&&closedProcess&&closedReady&&closedStop&&handlesBefore==handlesAfter&&leaseDirectoriesReturned;
 const bool ownedResourcesReturned=cleanupResume&&exitWait==WAIT_OBJECT_0&&exitCode==0&&closedThread&&closedProcess&&closedReady&&closedStop&&handlesBeforeAbort==handlesBeforeCleanup&&handlesAfter+4==handlesAfterCreate;
 const json result={{"stage","owned-lease"},{"event",mode},{"callbackPublished",true},{"safe",safe},{"normal",normal&&readyCurrent},
  {"readyCurrent",readyCurrent},{"rearmGeneration",rearmGeneration},{"fanResumeGeneration",fanResumeGeneration},{"sharedReadyGeneration",sharedReadyGeneration},{"sharedReadyCalls",sharedReadyCalls},
  {"ntCallsWithBothLeases",ntCallsWithBothLeases},{"leaseDirectoriesReturned",leaseDirectoriesReturned},
  {"ownedPid",child.dwProcessId},{"ownedProcessCreated100ns",birthText},{"expectedProcessCreated100ns",std::to_string(expectedBirth)},
  {"leaseGeneration",11},{"taskGenerationBefore",taskBefore},{"taskGenerationAfter",taskAfter},{"nativeGeneration",g_powerGeneration.load()},
  {"ownedChildRunningBeforeFixtureCleanup",running},{"markerOwnedBeforeFixtureCleanup",retained},{"markerFileBeforeFixtureCleanup",markerRetained},
  {"existingBatchMode",existingMode},{"existingBatchKind",existingKind},{"workerStartedAfterAbort",existingMode},{"existingBatchClockPreserved",existingClock},{"existingBatchAttemptFacts",existingBatchAttemptFacts},{"existingBatchProgressFacts",existingBatchProgressFacts},{"manualStatePidAfter",g_manualPausedPid.load()},{"abortThrewAllocation",abortThrewAllocation},{"checkedAllocFailures",checkedAllocFailures.load()},{"checkedIoFailures",checkedIoFailures.load()},{"checkedFirstIoTick",std::to_string(checkedFirstIoTick.load())},{"checkedLastIoTick",std::to_string(checkedLastIoTick.load())},{"checkedFailedAllocationBytes",checkedFailedAllocationBytes.load()},{"productCheckedHandles",productCheckedHandles},{"productCheckedOpens",productCheckedOpens},{"productCheckedCloses",productCheckedCloses},{"fixtureCheckedReap",fixtureCheckedReap},{"handlesAfterCheckedReap",handlesAfterCheckedReap},{"actualOriginalLeaseValidator",true},{"actualOriginalMarkerReaders",true},{"workerMarkerReplacements",workerMarkerReplacements.load()},{"workerMode",workerMode},{"idleWorkerAutoPasses",idleAutoPasses},{"workerAutoPasses",workerAutoPasses.load()},{"workerCompletion",workerCompletion},{"workerCompletionOutsideOperation",workerCompletionOutsideOperation},{"workerJoinReturned",workerJoinReturned},{"workerUnexpectedActions",workerUnexpectedActions.load()},{"workerMarkerReadFailures",workerMarkerReadFailures.load()},{"workerReadFailureOnWorker",workerReadFailureOnWorker},{"actualKernelNtCallsOnWorker",actualKernelNtCallsOnWorker},{"queuedAfterAbort",queuedAfterAbort},{"transientVetoApplied",transientVetoApplied},{"oldBatchStarted",std::to_string(oldBatchStarted)},{"queuedBatchStarted",std::to_string(queuedBatchStarted)},{"oldBatchAttempt",oldBatchAttempt},{"queuedBatchAttempt",queuedBatchAttempt},{"queuedTargets",queuedTargets},{"callsWhileNotReady",readyHold?callsWhileNotReady:0},{"permanentFailureWindowExhausted",permanent&&!g_sgWakeRecoveryPending.load()},{"recoveryWaitAfterAbortMs",std::to_string(recoveryWaitAfterAbort)},{"leaseBeforeRetryPid",leaseBeforeRetry.pid},{"recoveryPendingAfterTick",g_sgWakeRecoveryPending.load()},{"actualKernelNtCalls",actualOwnedNtCalls},{"focusCalls",focusCalls},{"productNtCalls",productCalls},{"productSuccessfulNtReturns",productResume},{"productNtStatuses",ownedResumeStatuses},
  {"phase",static_cast<unsigned>(phase)},{"nativePowerAdmitted",fixtureNativePowerAdmitted()},
  {"fixtureCleanupResumeThread",cleanupResume},{"ownedChildExitWait",exitWait},{"ownedChildExitCode",exitCode},
  {"handlesBefore",handlesBefore},{"handlesAfterCreate",handlesAfterCreate},{"handlesBeforeAbort",handlesBeforeAbort},{"handlesBeforeCleanup",handlesBeforeCleanup},{"handlesAfter",handlesAfter},{"allFourHandlesClosed",closedThread&&closedProcess&&closedReady&&closedStop},{"cleanupComplete",cleanup},{"coldProcessBaselineEqual",handlesBefore==handlesAfter},{"ownedResourcesReturned",ownedResourcesReturned},{"coldCreateProcessHandleDelta",static_cast<int>(handlesAfterCreate)-static_cast<int>(handlesBefore)-4},
  {"markerAndIdentityTransportControlled",true},{"actualProductResumeAndAbortBodies",true},{"actualMarkSleepTriggerBody",true},{"originalDispatchReceiptClaimedAndCompleted",true},{"actualOwnedNtResumeProcess",actualOwnedNtCalls!=0},{"realSystemSleep",false},{"existingAppOrGameControlled",false}};
 std::cout<<result.dump()<<'\n';return normal&&readyCurrent&&safe&&ownedResourcesReturned&&ntCallsWithBothLeases==ntCalls?0:2;
}

struct FixtureLeaseDirectories {
    std::filesystem::path root;
    explicit FixtureLeaseDirectories(const std::filesystem::path& parent):root(parent/(L"cancel-lease-"+std::to_wstring(GetCurrentProcessId()))) {
        if(!std::filesystem::create_directory(root))throw std::runtime_error("fixture lease directory already exists");
        SG_DIR=root.wstring();SG_SLEEP_LEASE_DIR=(root/L"sleep").wstring();SG_MANUAL_DIR=(root/L"manual").wstring();
        if(!std::filesystem::create_directory(SG_SLEEP_LEASE_DIR)||!std::filesystem::create_directory(SG_MANUAL_DIR))throw std::runtime_error("fixture lease paths already exist");
    }
    bool finish()const{
        std::error_code ec;
        return std::filesystem::remove(SG_SLEEP_LEASE_DIR,ec)&&!ec&&std::filesystem::remove(SG_MANUAL_DIR,ec)&&!ec&&std::filesystem::remove(root,ec)&&!ec;
    }
};

int main(int argc,char** argv){try{
    if(argc==4&&std::string(argv[1])=="--owned-lease-child")return ownedLeaseChild(argv[2],argv[3]);
    if(argc==3&&std::string(argv[1])=="owned-lease")return runOwnedLease(argv[2]);
    if(argc!=3)throw std::runtime_error("stage/event required");selectedStage=argv[1];selectedEvent=argv[2];
    consumerThread=std::this_thread::get_id();
#if YMCC_FIXTURE_KERNEL_WAKE_REDELIVERY
    if(selectedStage=="kernel-wake-redelivery"||selectedStage=="kernel-wake-readback"||selectedStage=="kernel-wake-probe"){
        struct WakeWindow {
            HWND window=CreateWindowExW(0,L"STATIC",L"",0,0,0,0,0,HWND_MESSAGE,nullptr,nullptr,nullptr);
            ~WakeWindow(){g_sleepPowerDispatch.closeReceiptWake();if(window)DestroyWindow(window);}
        } owner;
        if(!owner.window||!g_sleepPowerDispatch.openReceiptWake())throw std::runtime_error("wake transport setup failed");
        g_hwnd=owner.window;
#ifdef YMCC_FIXTURE_KERNEL_WAKE_PROBE
        if(selectedStage=="kernel-wake-probe")return runKernelWakeProbe();
#endif
#ifdef YMCC_FIXTURE_KERNEL_WAKE_READBACK
        if(selectedStage=="kernel-wake-readback"){
            if(selectedEvent.starts_with("tie-owner-")){
                ymcc::sleeppower::WakeFactsOwner facts;
                const bool differentGeneration=selectedEvent.ends_with("-generation");
                const bool differentSource=selectedEvent.ends_with("-source");
                const bool differentBoundary=selectedEvent.ends_with("-boundary");
                const bool foreign=differentGeneration||differentSource||differentBoundary;
                const bool expired=selectedEvent.ends_with("-expired");
                const bool duplicate=selectedEvent.ends_with("-duplicate");
                std::lock_guard lock(facts.mutex);
                // A non-button exit owns completion even without a strict wake.
                const bool initial=facts.kernelLocked(7,7,250,507,foreign?55:1,0,400,500,true);
                facts.interactiveLocked(7,7,250,7,10,10,410,false);
                facts.readyLocked(7,7,250);
                facts.requestedLocked(7,7);
                if(selectedEvent.ends_with("-new-entry"))facts.entryLocked(7,7,450,500);
                const auto before=facts.snapshotLocked();
                const auto now=expired?600000401ULL:500ULL;
                const bool admitted=facts.kernelLocked(differentGeneration?8:7,differentSource?8:7,
                    differentBoundary?251:250,107,0,selectedEvent.ends_with("-wrong-target")?4:5,400,now,false);
                const auto after=facts.snapshotLocked();
                const auto projected=facts.snapshotForLocked(7,2,250,7);
                const int expectedStrict=foreign?0:duplicate?107:507;
                const int expectedCompleted=(duplicate||expired)?107:507;
                const bool preserved=foreign?!after.kernelWake.eventFileTime:
                    after.kernelWake.uiWakeRequested&&after.kernelWake.requestGeneration==7&&
                    !after.kernelWake.awaitedCapture&&after.kernelWake.eventFileTime==400;
                const bool stable=!duplicate||(!facts.kernelLocked(7,7,250,107,0,5,400,500,false)&&
                    !facts.kernelLocked(7,7,250,507,1,0,400,500,false)&&facts.snapshotLocked().revision==after.revision);
                const bool ok=initial==!foreign&&admitted==duplicate&&preserved&&stable&&
                    (duplicate||expired||before.revision==after.revision)&&
                    after.kernelWake.eventId==expectedStrict&&projected.kernelWake.eventId==expectedStrict&&
                    after.completedResume.eventId==expectedCompleted&&projected.completedResume.eventId==expectedCompleted&&
                    projected.completedResume.eventFileTime==400&&projected.interactiveResume.eventFileTime==410;
                std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",false},
                    {"callbackExpected",false},{"safe",ok},{"normal",ok},{"admitted",admitted},
                    {"strict",after.kernelWake.eventId},{"projectedStrict",projected.kernelWake.eventId},
                    {"completed",after.completedResume.eventId},{"projectedCompleted",projected.completedResume.eventId},
                    {"preserved",preserved},{"stable",stable},{"physicalCalls",0}}).dump()<<'\n';
                return ok?0:2;
            }
            if(selectedEvent=="query-permutation"){
                using ymcc::sleeppower::KernelWakeRecord;
                using ymcc::sleeppower::KernelWakeReadback;
                const KernelWakeRecord entry{200,506},older{300,507,55},other{300,507,28},final{400,507,1,0,true};
                const auto select=[](std::initializer_list<KernelWakeRecord> records){
                    KernelWakeReadback query(200,0);
                    for(const auto& record:records)query.observe(record);
                    return query.result(500).at;
                };
                const auto oldestFirst=select({entry,older,other,final});
                const auto latestFirst=select({final,other,older,entry});
                const bool tieRejected=select({entry,final,{400,107,0,5}})==0;
                const bool newEntryRejected=select({entry,older,other,final,{350,506}})==0;
                const bool duplicateEntryRejected=select({entry,entry,final})==0;
                const bool missingTimeRejected=select({entry,{0,507},final})==0;
                const bool ok=oldestFirst==400&&latestFirst==400&&tieRejected&&newEntryRejected&&duplicateEntryRejected&&missingTimeRejected;
                std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",false},
                    {"callbackExpected",false},{"safe",ok},{"normal",ok},{"oldestFirst",oldestFirst},{"latestFirst",latestFirst},
                    {"tieRejected",tieRejected},{"newEntryRejected",newEntryRejected},{"duplicateEntryRejected",duplicateEntryRejected},
                    {"missingTimeRejected",missingTimeRejected},{"physicalCalls",0}}).dump()<<'\n';
                return ok?0:2;
            }
            if(selectedEvent.starts_with("continuing-")){
                const bool equal=selectedEvent=="continuing-equal";
                incoming={507,55,0,equal?400ULL:450ULL,true};
                sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));
                const bool quiet=kernelWakePosts==0;
                incoming={507,1,0,400};
                SgOriginalWakeDelivery original{currentPowerGeneration(),200,0,0,g_sharedPowerSuspendSerial.load(),
                    {400,507,1,0,true},"query-original"};
                sgKernelPowerEventCallback(EvtSubscribeActionDeliver,&original,nullptr);
                sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));
                sgRedeliverS4Wake(g_hwnd);sgRedeliverS4Wake(g_hwnd);
                const bool ok=quiet&&kernelWakeReplays==(equal?1U:0U)&&kernelWakePosts==(equal?0U:1U)&&
                    (!equal||(replayMessage==WM_SG_S0_WAKE&&replayOriginal==400&&replayArgument==1));
                std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakeReplays>0},
                    {"callbackExpected",equal},{"safe",ok},{"normal",ok},{"continuingQuiet",quiet},
                    {"posts",kernelWakePosts},{"replays",kernelWakeReplays},{"physicalCalls",0}}).dump()<<'\n';
                return ok?0:2;
            }
            if(selectedEvent.starts_with("equal-")){
                const bool liveS4=selectedEvent=="equal-live-s4";
                const bool recoveredS4First=selectedEvent=="equal-recovered-s4-first";
                fixtureAdvanceAtKernelParse=true;
                const auto live=[](EventInput value){
                    fixtureKernelParsed=false;
                    incoming=value;
                    sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));
                };
                const auto recover=[](EventInput value){
                    fixtureKernelParsed=false;
                    incoming=value;
                    SgOriginalWakeDelivery original{currentPowerGeneration(),200,0,0,g_sharedPowerSuspendSerial.load(),
                        {400,value.eventId,value.reason,value.targetState,true},fixtureKernelEventData(value)};
                    sgKernelPowerEventCallback(EvtSubscribeActionDeliver,&original,nullptr);
                };
                const EventInput s0{507,1,0,400},s4{107,0,5,400};
                auto& facts=ymcc::sleeppower::nativeWakeFacts;
                const auto gen=currentPowerGeneration();
                const auto ready=[&]{
                    facts.interactive(gen,7,10,10,410);
                    facts.ready(gen);
                };
                bool timingMatches=false;
                if(liveS4){
                    recover(s0);ready();queueKernel107=true;live(s4);
                    timingMatches=fixtureS4IngressMatches("live-subscription");
                    live(s4);
                }else if(recoveredS4First){
                    recover(s4);ready();
                    timingMatches=fixtureS4IngressMatches("original-readback");
                    live(s0);live(s4);
                }else{
                    live(s0);ready();recover(s4);
                    timingMatches=fixtureS4IngressMatches("original-readback");
                    live(s4);
                }
                const bool superseded=sgKernelEventSupersededByS4(currentPowerGeneration(),400);
                sgRedeliverS4Wake(g_hwnd);sgRedeliverS4Wake(g_hwnd);
                MSG queued{};
                const bool queuedS4=PeekMessageW(&queued,g_hwnd,WM_SG_S4_WAKE,WM_SG_S4_WAKE,PM_REMOVE)!=FALSE;
                const bool exactS4=queuedS4&&queued.wParam==currentPowerGeneration()&&queued.lParam==400;
                const bool duplicateS4=PeekMessageW(&queued,g_hwnd,WM_SG_S4_WAKE,WM_SG_S4_WAKE,PM_REMOVE)!=FALSE;
                const auto raw=facts.snapshot();
                const auto projected=[&]{
                    std::lock_guard lock(facts.mutex);
                    return facts.snapshotForLocked(gen,2,250,gen);
                }();
                const auto coherent=[&](const auto& snapshot){
                    return snapshot.kernelWake.eventId==107&&snapshot.kernelWake.eventFileTime==400&&
                        snapshot.completedResume.eventId==107&&snapshot.completedResume.eventFileTime==400&&
                        snapshot.interactiveResume.eventFileTime==410&&snapshot.readyCommit.generation==gen;
                };
                const bool ok=coherent(raw)&&coherent(projected)&&timingMatches&&superseded&&kernelWakePosts==(recoveredS4First?0U:1U)&&!duplicateS4&&
                    (liveS4?(exactS4&&kernelReplayOrder.empty()):(!queuedS4&&kernelReplayOrder==std::vector<UINT>{WM_SG_S4_WAKE}));
                std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",queuedS4||kernelWakeReplays>0},
                    {"safe",ok},{"normal",ok},{"supersededByS4",superseded},{"posts",kernelWakePosts},
                    {"completed",raw.completedResume.eventId},{"strict",raw.kernelWake.eventId},
                    {"projectedCompleted",projected.completedResume.eventId},{"projectedStrict",projected.kernelWake.eventId},
                    {"replays",kernelReplayOrder},{"queuedS4",queuedS4},{"duplicateS4",duplicateS4},{"s4IngressTimingMatches",timingMatches},{"physicalCalls",0}}).dump()<<'\n';
                return ok?0:2;
            }
            const bool s4=selectedEvent=="only107",liveFirst=selectedEvent=="live-first",readbackFirst=selectedEvent=="readback-first";
            const bool deliver=selectedEvent=="only507"||s4||readbackFirst;
            incoming={s4?107:507,s4?0:1,s4?5:0,400};
            SgOriginalWakeDelivery original{currentPowerGeneration(),200,0,0,g_sharedPowerSuspendSerial.load(),
                {400,incoming.eventId,incoming.reason,incoming.targetState,true},fixtureKernelEventData(incoming)};
            if(liveFirst)sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));
            if(selectedEvent=="new506-before")g_sgLatestSleepEntryFileTime=500;
            sgKernelPowerEventCallback(EvtSubscribeActionDeliver,&original,nullptr);
            if(readbackFirst)sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));
            if(selectedEvent=="new506-queued")g_sgLatestSleepEntryFileTime=500;
            if(selectedEvent=="new-generation")++g_powerGeneration;
            if(selectedEvent=="new-suspend")g_sleepPowerDispatch.callback(PBT_APMSUSPEND,500,[](const auto&){return true;},500);
            if(selectedEvent=="exit")g_exitRequested=true;
            const bool signaled=WaitForSingleObject(g_sleepPowerDispatch.receiptWakeHandle(),0)==WAIT_OBJECT_0;
            sgRedeliverS4Wake(g_hwnd);sgRedeliverS4Wake(g_hwnd);
            const bool ok=signaled==(!liveFirst&&selectedEvent!="new506-before")&&
                kernelWakePosts==(liveFirst?1U:0U)&&kernelWakeReplays==(deliver?1U:0U)&&
                (!deliver||(replayMessage==(s4?WM_SG_S4_WAKE:WM_SG_S0_WAKE)&&replayArgument==(s4?11U:1U)&&replayOriginal==400));
            std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakeReplays>0||kernelWakePosts>0},{"callbackExpected",deliver||liveFirst},
                {"safe",ok},{"normal",ok},{"posts",kernelWakePosts},{"replays",kernelWakeReplays},{"original",replayOriginal},
                {"ownerWakeSignaled",signaled},{"physicalCalls",0}}).dump()<<'\n';
            return ok?0:2;
        }
#endif
        const auto emit=[](EventInput value){incoming=value;sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));};
        if(selectedEvent.starts_with("button-")){
            failKernelWakePost=true;
            const auto current=currentPowerGeneration(),prior=current-1;
            g_sgTask={};g_sgTask.generation=current;
            g_sgTask.standaloneEntry=selectedEvent=="button-no-owner"?0:200;
            g_sgTask.standaloneSequence=g_sleepPowerDispatch.observedSleepBoundarySequence();
            g_sgTask.standaloneSerial=g_sharedPowerSuspendSerial.load();
            g_sgKernelCycles.record(506,{200,prior,1,0,false,false,0,{1,2}});
            ymcc::sleeppower::KernelCycleSample negative{400,prior,1,20,false,true,0,
                {1,selectedEvent=="button-wrong-id"?3ULL:2ULL,4}};
            g_sgKernelCycles.recognizeIdleDisplayExit(negative,true,0,0);
            negative.sessionUs=0;g_sgKernelCycles.record(507,negative);
            const bool existing=selectedEvent=="button-current-first";
            if(existing)sgPostKernelWake(g_hwnd,current,500,WM_SG_S0_WAKE,5);
            if(selectedEvent=="button-pre-advance")g_powerGeneration=prior;
            sgPostKernelWake(g_hwnd,prior,400,WM_SG_S0_WAKE,1);
            g_powerGeneration=current;
            if(selectedEvent=="button-newer-generation")++g_powerGeneration;
            if(selectedEvent=="button-newer-entry")g_sgKernelCycles.record(506,{450,current,1});
            if(selectedEvent=="button-s4")g_sgKernelSystemWake=450;
            if(selectedEvent=="button-replaced")g_sgLastPowerButtonSleepIntentFileTime=300;
            if(selectedEvent=="button-serial")++g_sharedPowerSuspendSerial;
            if(selectedEvent=="button-pbt")g_sleepPowerDispatch.callback(PBT_APMSUSPEND,500,[](const auto&){return true;},350);
            const bool signaled=WaitForSingleObject(g_sleepPowerDispatch.receiptWakeHandle(),0)==WAIT_OBJECT_0;
            sgRedeliverS4Wake(g_hwnd);sgRedeliverS4Wake(g_hwnd);
            const bool deliver=existing||selectedEvent=="button-pre-advance"||selectedEvent=="button-post-advance";
            const bool ok=kernelWakeReplays==(deliver?1U:0U)&&(!deliver||(signaled&&replayMessage==WM_SG_S0_WAKE&&
                replayArgument==(existing?5U:1U)&&replayOriginal==(existing?500:400)));
            std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakePosts>0},
                {"safe",ok},{"normal",ok},{"posts",kernelWakePosts},{"replays",kernelWakeReplays},
                {"ownerWakeSignaled",signaled},{"original",replayOriginal},{"physicalCalls",0}}).dump()<<std::endl;
            return ok?0:2;
        }
        if(selectedEvent.starts_with("handoff-")||selectedEvent=="ordinary-equal-failed"){
            const bool posted=selectedEvent=="handoff-equal-posted";
            const bool older=selectedEvent=="handoff-older-failed";
            const bool superseded=selectedEvent=="handoff-equal-superseded";
            const bool ordinary=selectedEvent=="ordinary-equal-failed";
            const bool replay=!posted&&!older&&!ordinary&&!superseded;
            failKernelWakePost=!posted;
            emit({506,1,0,400});
            emit({507,ordinary?1:20,0,older?399ULL:400ULL});
            const bool signaled=WaitForSingleObject(g_sleepPowerDispatch.receiptWakeHandle(),0)==WAIT_OBJECT_0;
            if(superseded)emit({506,1,0,450});
            sgRedeliverS4Wake(g_hwnd);sgRedeliverS4Wake(g_hwnd);
            const bool ok=kernelWakePosts==(older?0U:1U)&&signaled==(replay||superseded)&&
                kernelWakeReplays==(replay?1U:0U)&&(!replay||(replayMessage==WM_SG_S0_WAKE&&replayArgument==20&&replayOriginal==400));
            std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakePosts>0},
                {"callbackExpected",!older},{"safe",ok},{"normal",ok},{"posts",kernelWakePosts},{"replays",kernelWakeReplays},
                {"ownerWakeSignaled",signaled},{"original",replayOriginal},{"physicalCalls",0}}).dump()<<'\n';
            return ok?0:2;
        }
        if(selectedEvent.ends_with("506")||selectedEvent.starts_with("cross")){
            failKernelIntentPost=selectedEvent!="success506";
            failKernelWakePost=selectedEvent=="cross107failed"||selectedEvent=="cross507failed";
            queueKernel107=selectedEvent=="cross107posted";
            emit({506,1,0,400});
            if(selectedEvent=="replace506"){
                emit({506,3,0,450});emit({506,1,0,425});emit({506,3,0,450});
            }
            if(selectedEvent=="retired506")g_sgClosedSleepIntentFileTime=400;
            if(selectedEvent=="generation506")++g_powerGeneration;
            if(selectedEvent=="exit506")g_exitRequested=true;
            if(selectedEvent.starts_with("cross107"))emit({107,0,5,500});
            if(selectedEvent=="cross507failed")emit({507,3,0,500});
            const bool signaled=WaitForSingleObject(g_sleepPowerDispatch.receiptWakeHandle(),0)==WAIT_OBJECT_0;
            sgRedeliverS4Wake(g_hwnd);sgRedeliverS4Wake(g_hwnd);
            const bool replaced=selectedEvent=="replace506",s4=selectedEvent=="cross107failed",s0=selectedEvent=="cross507failed";
            const bool intent=selectedEvent=="failed506"||replaced||s0;
            std::vector<UINT> expected;
            if(s4)expected.push_back(WM_SG_S4_WAKE);
            if(s0)expected.push_back(WM_SG_S0_WAKE);
            if(intent)expected.push_back(WM_SG_S0_INTENT);
            MSG queued{};
            const bool queued107=PeekMessageW(&queued,g_hwnd,WM_SG_S4_WAKE,WM_SG_S4_WAKE,PM_REMOVE)!=FALSE;
            // The fourth callback matches the retained receipt and only nudges its owner.
            const bool ok=signaled==failKernelIntentPost&&kernelIntentPosts==(replaced?3U:1U)&&
                kernelWakePosts==(s0||selectedEvent.starts_with("cross107")?1U:0U)&&kernelReplayOrder==expected&&
                (!intent||(replayArgument==(replaced?3U:1U)&&replayOriginal==(replaced?450:400)))&&
                (!s4||(replayArgument==11U&&replayOriginal==500))&&queued107==queueKernel107&&
                (!queued107||(queued.wParam==currentPowerGeneration()&&queued.lParam==500));
            std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelIntentPosts>0},
                {"safe",ok},{"normal",ok},{"intentPosts",kernelIntentPosts},{"wakePosts",kernelWakePosts},
                {"replays",kernelReplayOrder},{"expectedReplays",expected},{"argument",replayArgument},{"original",replayOriginal},
                {"ownerWakeSignaled",signaled},{"queued107",queued107},{"queued107Generation",queued.wParam},
                {"queued107Original",queued.lParam},{"physicalCalls",0}}).dump()<<'\n';
            return ok?0:2;
        }
        failKernelWakePost=selectedEvent!="success507";
        queueKernel107=selectedEvent.starts_with("posted107-");
        const bool laterPostedS4=selectedEvent=="posted107-after507";
        const bool delayed=selectedEvent=="manual507-delayed";
        const bool currentExit=selectedEvent=="late-manual-before-current-exit"||selectedEvent=="late-manual-after-current-exit";
        const bool replacedEntry=selectedEvent=="late-manual-replaced-entry";
        const bool drainDuringSuspend=selectedEvent=="manual-drain-during-suspend";
        const bool lateSuspend=drainDuringSuspend||selectedEvent=="manual-before-late-suspend"||selectedEvent=="manual-after-late-suspend"||currentExit||replacedEntry;
        const auto suspendAt=[&](ULONGLONG at){
            g_sleepPowerDispatch.callback(PBT_APMSUSPEND,500,[](const auto&){return true;},at);
            if(lateSuspend&&!drainDuringSuspend){
                const auto boundary=g_sleepPowerDispatch.latestSleepBoundary();
                g_sleepPowerDispatch.complete(g_sleepPowerDispatch.forwarded(boundary.sequence,boundary.type));
            }
        };
        if(lateSuspend)g_sgLatestSleepEntryFileTime=300;
        if(delayed)emit({507,5,0,450});
        if(lateSuspend&&selectedEvent!="manual-before-late-suspend")suspendAt(500);
        if(selectedEvent=="late-manual-after-current-exit")emit({507,5,0,600});
        emit({507,selectedEvent=="coalesce507"?3:1,0,400});
        if(selectedEvent=="late-manual-before-current-exit")emit({507,5,0,600});
        if(replacedEntry)g_sgLatestSleepEntryFileTime=450;
        if(selectedEvent=="new-generation")++g_powerGeneration;
        const bool olderSuspend=selectedEvent=="older-suspend";
        if(olderSuspend||selectedEvent=="new-suspend"||selectedEvent=="manual-before-late-suspend")
            suspendAt(olderSuspend?350:500);
        if(selectedEvent=="exit")g_exitRequested=true;
        if(selectedEvent=="continue-to-s4")emit({107,0,5,500});
        if(queueKernel107)emit({107,0,5,laterPostedS4?500ULL:350ULL});
        if(selectedEvent=="coalesce507"){emit({507,5,0,450});emit({507,3,0,425});}
        if(selectedEvent=="manual507")emit({507,5,0,450});
        const auto wakeSignal=WaitForSingleObject(g_sleepPowerDispatch.receiptWakeHandle(),0);
        bool deferredCorrectly=true;
        if(drainDuringSuspend){
            const auto boundary=g_sleepPowerDispatch.latestSleepBoundary();
            const auto active=g_sleepPowerDispatch.forwarded(boundary.sequence,boundary.type);
            sgRedeliverS4Wake(g_hwnd);
            deferredCorrectly=active&&g_sleepPowerDispatch.pendingSuspend()&&kernelWakeReplays==0&&
                WaitForSingleObject(g_sleepPowerDispatch.receiptWakeHandle(),0)==WAIT_TIMEOUT;
            g_sleepPowerDispatch.complete(active);
        }
        sgRedeliverS4Wake(g_hwnd);sgRedeliverS4Wake(g_hwnd);
        const bool manual=selectedEvent=="manual507"||delayed;
        const bool replay=selectedEvent=="failed507"||selectedEvent=="continue-to-s4"||selectedEvent=="coalesce507"||manual||olderSuspend||(lateSuspend&&!replacedEntry)||
            (queueKernel107&&!laterPostedS4);
        const bool s4=selectedEvent=="continue-to-s4",coalesced=selectedEvent=="coalesce507";
        const bool signaled=wakeSignal==WAIT_OBJECT_0;
        MSG queued{};
        const bool queued107=PeekMessageW(&queued,g_hwnd,WM_SG_S4_WAKE,WM_SG_S4_WAKE,PM_REMOVE)!=FALSE;
        const bool ok=deferredCorrectly&&(failKernelWakePost?signaled:wakeSignal==WAIT_TIMEOUT)&&
            kernelWakePosts==(s4||manual||queueKernel107||currentExit?2U:coalesced?3U:1U)&&kernelWakeReplays==(replay?1U:0U)&&
            queued107==queueKernel107&&(!queued107||(queued.wParam==currentPowerGeneration()&&queued.lParam==(laterPostedS4?500:350)))&&
            (!replay||(replayMessage==(s4?WM_SG_S4_WAKE:WM_SG_S0_WAKE)&&replayArgument==(s4?11U:coalesced||currentExit?5U:1U)&&replayOriginal==(s4?500:currentExit?600:coalesced?450:400)));
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakePosts>0},
            {"safe",ok},{"normal",ok},{"posts",kernelWakePosts},{"replays",kernelWakeReplays},{"original",replayOriginal},
            {"ownerWakeSignaled",signaled},{"queued107",queued107},{"queued107Generation",queued.wParam},
            {"queued107Original",queued.lParam},{"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }
#endif
    if(selectedStage=="lifetime"){
        g_sgCancellationReady.bind(currentPowerGeneration(),300,0);
        g_powerLifecycle=PowerLifecycle::Ready;g_hardwareWriteGate=true;
        if(selectedEvent.starts_with("journal-")){
            publishSelected();
            const auto entry=g_sgKernelCycles.latest().entry.at;
            const bool current=selectedEvent=="journal-equal506"||selectedEvent=="journal-older506"||selectedEvent=="journal-display506";
            const auto expectedEntry=selectedEvent=="journal-equal506"?300ULL:selectedEvent=="journal-older506"?250ULL:
                selectedEvent=="journal-new506-then-display"?509ULL:400ULL;
            const bool allowedWithoutRenew=sgRenewCancellationReady(300,false);
            const bool renewed=sgRenewCancellationReady(300);
            const bool ok=entry==expectedEntry&&
                g_sgLatestSleepEntryFileTime.load()==200&&currentPowerGeneration()==11&&!g_sleepPowerDispatch.observedSequence()&&
                allowedWithoutRenew==current&&renewed==current;
            std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",true},
                {"safe",ok},{"normal",ok},{"journalEntry",entry},{"allowedWithoutRenew",allowedWithoutRenew},
                {"renewAccepted",renewed},{"physicalCalls",0}}).dump()<<'\n';
            return ok?0:2;
        }
        if(selectedEvent=="display-idle"){
            incoming={506,12,0,400};
            sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));
            const bool afterDisplay=fixtureNativePowerAdmitted();
            const auto rawDisplay=g_sgLatestSleepEntryFileTime.load();
            incoming={506,1,0,450};
            sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));
            const bool afterSuspend=fixtureNativePowerAdmitted();
            const bool ok=afterDisplay&&rawDisplay==400&&!afterSuspend;
            std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"safe",ok},{"normal",ok},
                {"callbackPublished",rawDisplay==400&&g_sgLatestSleepEntryFileTime.load()==450},{"afterDisplayAllowed",afterDisplay},{"rawDisplayEntry",rawDisplay},{"afterSuspendAllowed",afterSuspend},{"physicalCalls",0}}).dump()<<'\n';
            return ok?0:2;
        }
        if(selectedEvent.starts_with("query"))g_sleepPowerDispatch.callback(PBT_APMQUERYSUSPEND,400,[](const auto&){return true;},400);
        else {incoming={506,1,0,400};sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));}
        const auto pending=g_sleepPowerDispatch.pendingReplay();
        if(pending){const auto claimed=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type);g_sleepPowerDispatch.complete(claimed);}
        const bool before=fixtureNativePowerAdmitted();
        if(selectedEvent=="exit")g_exitRequested=true;
        const auto original=selectedEvent.ends_with("stale")?350ULL:selectedEvent=="entry-missing"?0ULL:selectedEvent=="entry-future"?2000ULL:450ULL;
        const bool accepted=sgRenewCancellationReady(original);
        const bool expected=selectedEvent=="entry-current"||selectedEvent=="query-current";
        const bool after=fixtureNativePowerAdmitted();
        const bool ok=!before&&accepted==expected&&after==expected;
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",true},{"safe",ok},{"normal",ok},{"wasAllowed",before},{"renewAccepted",accepted},{"effectiveHardwareAllowed",after},{"newGeneration",false},{"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }

    const FixtureLeaseDirectories files(std::filesystem::current_path());
    const bool unentered=selectedEvent.starts_with("unentered-");
    json exportGate=nullptr;
    if(unentered){
#ifdef YMCC_CANCEL_EXPORT_GATE
        g_powerLifecycle=PowerLifecycle::Suspended;
        g_sharedPowerSuspendSerial=4;g_sharedPowerPublicationRevision=32;
        // Prior PBT history stays present across the standalone 506.
        for(unsigned i=0;i<9;++i){
            const auto code=i%3==0?PBT_APMSUSPEND:i%3==1?PBT_APMRESUMEAUTOMATIC:PBT_APMRESUMESUSPEND;
            const auto receipt=g_sleepPowerDispatch.window(code,100+i,100+i);
            g_sleepPowerDispatch.complete(receipt,100+i);
        }
        if(g_sleepPowerDispatch.observedSequence()!=9||g_sleepPowerDispatch.pendingSuspend())
            throw std::runtime_error("incomplete prior notification history");
        if(ordinaryExportGate(fixtureExportWire()).value("reason","")!="power-transition")
            throw std::runtime_error("suspended export was admitted");
#endif
        selectedEvent.erase(0,10);
        g_sgTask.standaloneEntry=200;
        g_sgTask.standaloneSequence=g_sleepPowerDispatch.observedSleepBoundarySequence();
        g_sgTask.standaloneSerial=g_sharedPowerSuspendSerial.load();
        g_sgOriginalPowerButtonWakeFileTime=0;g_sgLastPowerButtonWakeEventFileTime=0;
        g_sgTask.retryKind=SgRetryKind::None;g_sgRetryInProgress=false;
    }
    keepResumeFailure=selectedStage=="resume-delay";
    if(selectedEvent=="partial-running-confirmation")suspendCount=3;
    if(selectedEvent=="late506-before-cancel"){
        g_sgTask.retryKind=SgRetryKind::None;g_sgRetryInProgress=false;
        g_sleepPowerDispatch.callback(PBT_APMQUERYSUSPENDFAILED,500,[](const auto&){return true;},500);
    }
    if(selectedStage=="before-abort"){publishSelected();eventPublished=true;}
    const bool raced=selectedStage!="none"&&selectedStage!="before-abort";
    std::thread publisher;
    if(raced){
        publisher=std::thread([]{
            std::unique_lock<std::mutex> operation(g_sgOpMtx,std::defer_lock);
            if(selectedStage=="operation-wait")operation.lock();
            std::unique_lock lock(latchMutex);operationHeld=operation.owns_lock();operationGate=true;latchCv.notify_all();
            if(!latchCv.wait_for(lock,std::chrono::seconds(2),[]{return hookReached;}))return;
            if(operationHeld)latchCv.wait_for(lock,std::chrono::milliseconds(20),[]{return false;});
            lock.unlock();publishSelected();lock.lock();eventPublished=true;lock.unlock();latchCv.notify_all();
        });
    }
    if(raced){std::unique_lock lock(latchMutex);if(!latchCv.wait_for(lock,std::chrono::seconds(2),[]{return operationGate;}))throw std::runtime_error("operation holder not ready");}
    const bool queryCancel=selectedEvent=="late506-before-cancel"||selectedEvent.starts_with("steam-query-canceled")||
        (selectedStage=="gate-open-log"&&selectedEvent=="new-suspend");
    if(unentered)sgAbortSleepIntent("s0-button-not-entered",200);
    else sgAbortSleepIntent(queryCancel?"query-canceled":"inert-fixture-cancel",selectedEvent=="late506-before-cancel"?500:0);
    if(publisher.joinable())publisher.join();
    const auto phase=g_powerLifecycle.load();
    const bool superseding=selectedEvent=="journal-new506"||selectedEvent=="new506-user"||selectedEvent=="new506-nonuser"||selectedEvent=="partial-running-confirmation"||selectedEvent=="unknown-running-confirmation"||selectedEvent=="new-suspend"||selectedEvent=="new-query"||selectedEvent=="exit";
    const bool early=selectedStage!="nt-return"&&selectedStage!="trace-log"&&selectedStage!="episode-close"&&selectedStage!="gate-open-log";
    const bool safe=!fanResumeCalls&&(!superseding||(!fixtureNativePowerAdmitted()&&!rearmCalls&&!readyNotices&&!sharedReadyCalls&&(selectedStage=="gate-open-log"||phase!=PowerLifecycle::Ready)&&(!early||resumeCalls==0)));
    const bool mediaScopeMatches=mediaReadyNotice==json{{"generation",currentPowerGeneration()},{"source","sleep-intent-canceled"},
        {"readbackScope",{{"suspendSerial",g_sharedPowerSuspendSerial.load()},{"notificationSequence",g_sleepPowerDispatch.observedSequence()}}}};
    const bool normal=superseding||(resumeCalls==(keepResumeFailure?0U:1U)&&rearmCalls==1&&readyNotices==1&&mediaScopeMatches&&sharedReadyCalls==1&&sharedReadyGeneration==g_powerGeneration&&phase==PowerLifecycle::Ready&&fixtureNativePowerAdmitted());
#ifdef YMCC_CANCEL_EXPORT_GATE
    if(unentered){
        const auto wire=fixtureExportWire();
        const auto gateReply=ordinaryExportGate(wire);
        exportGate={{"afterAbortWire",wire},{"afterAbortGate",gateReply},{"beforeAbortRejected",true}};
        if(gateReply.value("admitted",false)==superseding)
            throw std::runtime_error("ordinary export did not follow the cancellation boundary");
        if(!superseding){
            if(wire.at("powerPublicationRevision")!=33||wire.at("powerScope")!=json::array({11,4,9}))
                throw std::runtime_error("cancel did not publish the original generation with a fresh revision");
            auto stale=wire;stale["powerPublicationRevision"]=32ULL;
            if(ordinaryExportGate(stale).value("reason","")!="power-transition")
                throw std::runtime_error("pre-cancel export stamp survived");
            const PowerPolicyWriteScope admitted(wire);
            g_recoveryPowerBoundary.advancePublication(g_sharedPowerPublicationRevision);
            if(admitted.publicationCurrent()||ordinaryExportGate(wire).value("reason","")!="power-transition"||
               !ordinaryExportGate(fixtureExportWire()).value("admitted",false))
                throw std::runtime_error("old export publication survived replacement or blocked fresh export");
            const PowerPolicyWriteScope fresh(fixtureExportWire());
            g_sharedPowerRevocations.revoke();
            if(fresh.publicationCurrent())throw std::runtime_error("export ignored sticky revocation");
            exportGate["oldRevisionRejected"]=true;
            exportGate["replacementAdmitted"]=true;
            exportGate["revocationObserved"]=true;
        }
    }
#endif
    const bool steamCancelExpected=queryCancel&&!superseding;
    const bool steamCancelMatches=steamCancelCalls==(steamCancelExpected?1u:0u)&&steamCancelAtReady==steamCancelExpected;
    const bool journalOnly=selectedEvent.starts_with("journal-");
    const auto journalEntry=journalOnly?g_sgKernelCycles.latest().entry.at:0;
    const auto expectedJournalEntry=selectedEvent=="journal-older506"?250: selectedEvent=="journal-equal506"?300:400;
    const bool originalJournalBoundary=!journalOnly||(journalEntry==expectedJournalEntry&&g_sgLatestSleepEntryFileTime.load()==200&&
        g_sgOriginalPowerButtonWakeFileTime.load()==300&&currentPowerGeneration()==11&&!g_sleepPowerDispatch.observedSequence());
    const bool delivered=(!raced||eventPublished)&&originalJournalBoundary;
    const bool leaseDirectoriesReturned=files.finish();
    std::cout<<json({{"exportGate",exportGate},{"ntCallsWithBothLeases",ntCallsWithBothLeases},{"leaseDirectoriesReturned",leaseDirectoriesReturned},
        {"steamCancelCalls",steamCancelCalls},{"steamCancelAtReady",steamCancelAtReady},{"steamCancelMatches",steamCancelMatches},
        {"mediaReadyNotice",mediaReadyNotice},{"mediaScopeMatches",mediaScopeMatches},
        {"settlementQueries",WakeGameResume::queryCalls},{"rawHardwareAllowed",hardwareWriteAllowed()},{"effectiveHardwareAllowed",fixtureNativePowerAdmitted()},{"ntCalls",ntCalls},{"focusCalls",focusCalls},{"markerRemovals",markerRemovals},{"suspendCount",suspendCount},{"operationHeldAtPublication",operationHeld},{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",delivered},{"journalEntry",journalEntry},{"originalJournalBoundary",originalJournalBoundary},{"resumeCalls",resumeCalls},{"rearmCalls",rearmCalls},{"readyNotices",readyNotices},{"gateOpenCalls",gateOpenCalls},{"phase",static_cast<int>(phase)},{"safe",safe},{"normal",normal},{"originalEntry",g_sgLatestSleepEntryFileTime.load()},{"originalWake",g_sgOriginalPowerButtonWakeFileTime.load()},{"taskGeneration",g_sgTask.generation},{"markerOwned",ownedTarget.markerOwned},{"pendingSuspend",g_sleepPowerDispatch.pendingSuspend()},{"physicalCalls",0}}).dump()<<'\n';
    return delivered&&safe&&normal&&steamCancelMatches&&leaseDirectoriesReturned&&ntCallsWithBothLeases==ntCalls&&!(suspendCount>0&&!markerFile)&&!(selectedEvent=="unknown-running-confirmation"&&!ownedTarget.markerOwned)?0:2;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 3;}}
