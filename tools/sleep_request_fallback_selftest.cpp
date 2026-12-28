#define NOMINMAX
#define UNICODE
#define _UNICODE
#include <windows.h>
#include <powrprof.h>
#include "json.hpp"
#include "sleep_request_fallback.h"
#include "sleep_power_observation.h"
#include "sleep_kernel_cycle.h"
#include "sleep_deck_s3.h"
#include "sleep_drain_budget.h"
#include "pack_ports.inc"
#undef SetupDiGetClassDevsW
#undef SetupDiEnumDeviceInterfaces
#undef SetupDiGetDeviceInterfaceDetailW
#undef SetupDiDestroyDeviceInfoList
#undef CreateFileW
#undef CloseHandle
#undef DeviceIoControl
static ULONGLONG fixturePackClock{};
static BOOL fixturePackSupply(SYSTEM_POWER_STATUS* s){*s={0,1,83};return TRUE;}
static void fixturePackUtc(FILETIME* ft){ft->dwHighDateTime=0;ft->dwLowDateTime=static_cast<DWORD>(++fixturePackClock);}
#define GetSystemPowerStatus fixturePackSupply
#define GetSystemTimePreciseAsFileTime fixturePackUtc
#include "sleep_pack_reader.h"
#undef GetSystemPowerStatus
#undef GetSystemTimePreciseAsFileTime
static ULONGLONG currentPowerGeneration();
using json=nlohmann::json;
#include "production_kernel_veto.inc"
#include <algorithm>
#include <atomic>
#include <cwchar>
#include <fstream>
#include <functional>
#include <iostream>
#include <stdexcept>
#include <vector>

using Mode=ymcc::sleeprequest::Mode;
static unsigned checks=0,scenarios=0,totalSuspendCalls=0,totalMonitorCalls=0,totalWindowQueries=0;
static void check(bool ok,const char* label){++checks;if(!ok)throw std::runtime_error(label);}
enum class SgRetryKind {None,EntryFailure,UnexpectedWake,SleepTimeout};
// Only the cached power-source receipt is modeled; no Windows sampling.
namespace ymcc::powerSource {
struct Snapshot { bool readable=true, known=true; int ac=1; std::uint64_t revision=1; };
static Snapshot source;
static Snapshot snapshot(){return source;}
}
enum class SgSleepMode { Unknown, S3, S4 };
static SgSleepMode fixtureButtonMode=SgSleepMode::S3,fixtureButtonModeAfterModern=SgSleepMode::S3;
static SgSleepMode fixtureButtonModeDuringFinalCaps=SgSleepMode::S3;
static unsigned capabilityReads=0,buttonReads=0;
static bool withdrawS0DuringFinalCaps=false;
static unsigned addClassicAt=0,addAoAcAt=0, withdrawClassicAt=0, failCapabilitiesAt=0;
static SgSleepMode sgPowerButtonSleepMode();
struct {SgRetryKind retryKind=SgRetryKind::EntryFailure;unsigned retryAttempt=0;ULONGLONG retryEntryFileTime=0;} g_sgTask;
enum class SgSuspendAdmissionKind { Retry };
#include "production_request_marker.inc"
#include "sleep_retry_budget.h"
static ymcc::sleeprepair::Budget g_sgAutomaticSleepBudget{3};
static struct ConfirmedRetrySuspend {ULONGLONG generation=0,sequence=0,dispatchFileTime=0,requestSerial=0;} g_sgConfirmedRetrySuspend;
static SgInternalSleepRequestState g_sgInternalSleepRequest;
static constexpr ULONGLONG SG_INTERNAL_SLEEP_506_WINDOW_MS=60000,SG_INTERNAL_SLEEP_506_CLOCK_SKEW_MS=2000;
static ULONGLONG testTick=10000;
static ULONGLONG fakeGetTickCount64(){return testTick;}
enum class PowerLifecycle {Ready,Suspending,Suspended,Resuming};
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Suspending};
static std::atomic<bool> g_exitRequested{false};
static bool g_sgSleepQueryGateClosed=true,g_sgSleepQueryOwnsGeneration=true;
static ULONGLONG g_sgSleepQueryGeneration=7,g_sgRetryDueTick=1;
static unsigned guardArms=0;
static constexpr UINT_PTR SG_RETRY_TIMER_ID=1;
static BOOL fakeKillTimer(HWND,UINT_PTR){return TRUE;}
static void sgArmNonUserWakeGuard(const char*){++guardArms;}
[[maybe_unused]] static void sgClearInternalSleepRequest(const char*){g_sgInternalSleepRequest={};}
static bool g_guardEnabled=true,g_sgRetryInProgress=true,g_sgRetryEntryFailure=true,g_sgResleepEnabled=true;
static bool g_sgRetrySleepTimeout=false,timeoutDispatchPermitted=true;
static std::uint64_t testNotificationSequence=0;
// Keep the direct final veto on the same mock receipt as the projection.
// The joined sender fixture exercises the actual ordered dispatcher.
static std::atomic<std::uint64_t> g_sharedPowerSuspendSerial{0};
static std::atomic<std::uint64_t> g_sharedPowerPublicationRevision{0};
// Request-only cases have no conflicting display or continuation observations.
static std::atomic<ULONGLONG> g_sgObservedNonUserWakeFileTime{0},g_sgLastKernel507EventFileTime{0};
static bool sgContinuedWakeAge(ULONGLONG& age){age=0;return true;}
static bool sgKnownIdleDisplayExit(ULONGLONG) noexcept{return false;}
static bool sgNonUserWakeAccountingDenied(ULONGLONG) noexcept{return false;}
static struct {
    std::uint64_t observedSequence() const noexcept {return testNotificationSequence;}
    bool pendingSuspend() const noexcept {return false;}
} g_sleepPowerDispatch;
static bool notifyDuringFinalTimeoutPermission=false;
static unsigned timeoutPermissionQueries=0;
static ULONGLONG timeoutOriginalIntent=980000;
static ULONGLONG testClock=1000000, timeoutLastDispatch=0, clockAtFinalSharedRead=0;
static ULONGLONG sgSleepTimeoutOriginalIntent(){return timeoutOriginalIntent;}
static bool sgSleepTimeoutDispatchWindowCurrent(ULONGLONG at){
    return timeoutDispatchPermitted&&(!timeoutLastDispatch||at<=timeoutLastDispatch);
}
// Mock only the timeout policy boundary. The production timeout-policy fixture
// owns its 240-second observation and shared-budget implementation.
static bool sgSleepTimeoutDispatchPermitted(){
    if(++timeoutPermissionQueries==3 && notifyDuringFinalTimeoutPermission)++testNotificationSequence;
    return g_sgRetrySleepTimeout && timeoutDispatchPermitted;
}
// Route cases admit the wake age at this boundary. The joined sender
// fixture runs the production age calculation and its final veto.
static bool sgExternalDeviceWakeIntentAge(ULONGLONG& age){age=120000;return true;}
static std::atomic<ULONGLONG> g_sgLastPowerButtonWakeEventFileTime{0},g_sgLastPowerButtonSleepIntentFileTime{0};
static std::atomic<ULONGLONG> g_sgLatestUserSleepEntryFileTime{0},g_sgClosedSleepIntentFileTime{0};
static std::atomic<ULONGLONG> g_sgLatestSleepEntryFileTime{0},g_sgLastKernel506EventFileTime{0};
static ULONGLONG g_entryFailureQuickDeadline=0,g_entryFailureInterruptedAt=0,g_entryFailureNewOffFileTime=0;
static bool g_entryFailureExpanded=false;
static ymcc::sleeprequest::CompletionWitness g_sgRetryWindowsSuccessAtAdmission;
static ULONGLONG sgSleepTimeoutSuccessfulExitTime(){return 0;}
static bool sgSleepTimeoutSuccessAfter(ULONGLONG){return false;}
static std::atomic<ULONGLONG> g_sgOriginalPowerButtonWakeFileTime{0};
static std::atomic<Mode> g_sgAutomaticSleepTarget{Mode::None};
static ULONGLONG testGeneration=7;
static ULONGLONG currentPowerGeneration(){return testGeneration;}
static unsigned sourceChangeDuringFinalSharedRead=0, finalSharedSourceChanges=0;
static ULONGLONG classicResumeDuringFinalSharedRead=0;
static bool finalClassicResumeRecorded=false;
static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* out,std::uint32_t bytes){
    if(!out || bytes!=sizeof(*out))return 0;
    *out={};out->generation=testGeneration;out->phase=static_cast<std::uint32_t>(g_powerLifecycle.load());
    out->observedNotificationSequence=testNotificationSequence;
    out->flags=ymcc::sleeppower::kKnown;
    if(classicResumeDuringFinalSharedRead && capabilityReads==3 && buttonReads==2){
        ymcc::sleeppower::KernelCycleSample resume;
        resume.at=classicResumeDuringFinalSharedRead;
        resume.generation=testGeneration;
        g_sgKernelCycles.recordUnclassifiedClassicResume(resume);
        finalClassicResumeRecorded=true;
    }
    if(clockAtFinalSharedRead && capabilityReads==3 && buttonReads==2)
        testClock=clockAtFinalSharedRead;
    if(sourceChangeDuringFinalSharedRead && capabilityReads==3 && buttonReads==3){
        ++finalSharedSourceChanges;
        auto& source=ymcc::powerSource::source;
        if(sourceChangeDuringFinalSharedRead==1){source.ac=0;++source.revision;}
        if(sourceChangeDuringFinalSharedRead==2){source.readable=false;source.known=false;source.ac=-1;++source.revision;}
        if(sourceChangeDuringFinalSharedRead==3)source.revision+=2; // AC to DC and back to AC.
    }
    return 1;
}
static void revokeSharedPowerMirrors(){}
static ULONGLONG sgNowFileTime(){return testClock;}
static std::vector<std::pair<std::string,json>> facts;
static std::string injectWakeAt, closeIntentAt;
static bool exitDuringFinalDispatch=false;
static ULONGLONG injectedWakeTime=0,stagedOrigin=0;
static Mode dispatchMode=Mode::None;
static void injectConfirmedWake(const char* point){if(injectWakeAt==point)g_sgLastPowerButtonWakeEventFileTime=injectedWakeTime;}
static SgSleepMode sgPowerButtonSleepMode(){
    ++buttonReads;
    if(capabilityReads==3)injectConfirmedWake("final-button-read");
    return fixtureButtonMode;
}
static void sgRecordFact(const char* key,const json& value){
    facts.emplace_back(key,value);injectConfirmedWake(key);
    if(closeIntentAt==key)g_sgClosedSleepIntentFileTime=timeoutOriginalIntent;
    if(std::string(key)=="sleep-request-dispatch"){
        if(exitDuringFinalDispatch)g_exitRequested.store(true,std::memory_order_release);
        const auto target=value.at("target").get<std::string>();
        dispatchMode=target=="modern-standby" ? Mode::ModernStandby : target=="sleep" ? Mode::Sleep : Mode::Hibernate;
    }
}
struct TestReply {bool accepted=true;DWORD error=0;};
static SYSTEM_POWER_CAPABILITIES capability{};
static bool testCapsKnown=true,validWindow=true,wakeAfterModern=false,generationAfterModern=false;
static bool privilegeOk=true,tokenOpenOk=true,privilegeLookupOk=true,stagedPermission=true,cancelDuringPrivilege=false;
static bool wakeDuringCapabilities=false,wakeDuringPrivilege=false,disableDuringPrivilege=false;
static bool disableTimeoutDuringPrivilege=false,disableUnexpectedDuringPrivilege=false,loseTimeoutPermissionDuringPrivilege=false;
static bool sgAbnormalPermitted(){return stagedPermission && (!stagedOrigin || g_sgLastPowerButtonWakeEventFileTime.load()<stagedOrigin);}
static unsigned finalSourceQueries=0,finalSourceFailAt=0;
static bool sgAbnormalDispatchReady(){++finalSourceQueries;injectConfirmedWake("source-final-query");return finalSourceQueries!=finalSourceFailAt && sgAbnormalPermitted();}
static DWORD privilegeError=ERROR_NOT_ALL_ASSIGNED,lastError=0;
static int privilegeCalls=0,tokenOpenCalls=0;
static HWND g_hwnd=reinterpret_cast<HWND>(1);
static TestReply modern{},sleepReply{};
static std::vector<Mode> calls;
static json suspendArguments=json::array();
static DWORD fakeGetLastError(){return lastError;}
static void fakeSetLastError(DWORD error){lastError=error;}
static BOOL fakeGetPwrCapabilities(PSYSTEM_POWER_CAPABILITIES out){
    ++capabilityReads;
    injectConfirmedWake("capabilities");
    if(wakeDuringCapabilities)g_sgLastPowerButtonWakeEventFileTime=sgNowFileTime()+1;
    if(capabilityReads==2 && fixtureButtonModeDuringFinalCaps!=SgSleepMode::S3)
        fixtureButtonMode=fixtureButtonModeDuringFinalCaps;
    *out=capability;
    if(capabilityReads==2 && withdrawS0DuringFinalCaps)out->AoAc=FALSE;
    if(capabilityReads==addAoAcAt)out->AoAc=TRUE;
    if(capabilityReads==addClassicAt)out->SystemS3=TRUE;
    if(capabilityReads==withdrawClassicAt) {
        out->SystemS1=out->SystemS2=out->SystemS3=FALSE;
        out->AoAc=TRUE; // A newly visible S0 capability cannot authorize a different route.
    }
    const bool known=testCapsKnown && capabilityReads!=failCapabilitiesAt;
    if(!known)lastError=ERROR_ACCESS_DENIED;
    return known;
}
static HANDLE fakeGetCurrentProcess(){return reinterpret_cast<HANDLE>(2);}
static BOOL fakeOpenProcessToken(HANDLE,DWORD access,PHANDLE token){
    ++tokenOpenCalls;check(access==(TOKEN_QUERY|TOKEN_ADJUST_PRIVILEGES),"shutdown privilege requests token query and adjustment");
    if(!tokenOpenOk){lastError=privilegeError;return FALSE;}*token=reinterpret_cast<HANDLE>(3);return TRUE;
}
static BOOL fakeLookupPrivilegeValueW(LPCWSTR,LPCWSTR name,PLUID){
    check(std::wcscmp(name,SE_SHUTDOWN_NAME)==0,"both direct modes prepare SE_SHUTDOWN privilege");
    if(!privilegeLookupOk)lastError=privilegeError;return privilegeLookupOk;
}
static BOOL fakeAdjustTokenPrivileges(HANDLE,BOOL,PTOKEN_PRIVILEGES,DWORD,PTOKEN_PRIVILEGES,PDWORD){
    injectConfirmedWake("privilege");++privilegeCalls;
    if(cancelDuringPrivilege)stagedPermission=false;
    if(wakeDuringPrivilege)g_sgLastPowerButtonWakeEventFileTime=sgNowFileTime()+1;
    if(disableDuringPrivilege)g_sgRetryEntryFailure=false;
    if(disableTimeoutDuringPrivilege)g_sgRetrySleepTimeout=false;
    if(disableUnexpectedDuringPrivilege)g_sgResleepEnabled=false;
    if(loseTimeoutPermissionDuringPrivilege)timeoutDispatchPermitted=false;
    lastError=privilegeOk ? 0 : privilegeError;return privilegeOk || privilegeError==ERROR_NOT_ALL_ASSIGNED;
}
static BOOL fakeCloseHandle(HANDLE){return TRUE;}
[[maybe_unused]] static BOOL fakeIsWindow(HWND h){++totalWindowQueries;injectConfirmedWake("window-validation");return h==g_hwnd && validWindow;}
[[maybe_unused]] static LRESULT fakeSendMessageTimeoutW(HWND,UINT,WPARAM,LPARAM,UINT,UINT,PDWORD_PTR){
    ++totalMonitorCalls;check(false,"monitor-off substitution is forbidden");return 0;
}
static bool testTerminalAllowed=false,testTerminalAccept=false;
static unsigned mockHibernateCalls=0;
static BOOLEAN fakeSetSuspendState(BOOLEAN hibernate,BOOLEAN critical,BOOLEAN disableWake){
    if(hibernate&&testTerminalAllowed){
        ++mockHibernateCalls;
        check(hibernate==TRUE&&!critical&&!disableWake&&privilegeCalls==1+calls.size(),"explicit non-force S4 with wake enabled");
        lastError=testTerminalAccept?0:ERROR_GEN_FAILURE;
        return testTerminalAccept?TRUE:FALSE;
    }
    ++totalSuspendCalls;
    check(hibernate==FALSE && critical==FALSE && disableWake==FALSE,"every actual request uses SetSuspendState(FALSE,FALSE,FALSE)");
    check(dispatchMode==Mode::ModernStandby || dispatchMode==Mode::Sleep,"production Hibernate invoke is forbidden");
    check(privilegeCalls==1,"both direct modes require one successful shutdown privilege preparation");
    calls.push_back(dispatchMode);suspendArguments.push_back(json::array({hibernate!=FALSE,critical!=FALSE,disableWake!=FALSE}));
    const auto reply=dispatchMode==Mode::ModernStandby ? modern : sleepReply;lastError=reply.error;
    if(dispatchMode==Mode::ModernStandby){
        if(wakeAfterModern)g_sgLastPowerButtonWakeEventFileTime=sgNowFileTime()+1;
        if(generationAfterModern)++testGeneration;
        fixtureButtonMode=fixtureButtonModeAfterModern;
    }
    return reply.accepted;
}
#define GetTickCount64 fakeGetTickCount64
#define KillTimer fakeKillTimer
#define GetLastError fakeGetLastError
#define SetLastError fakeSetLastError
#define GetPwrCapabilities fakeGetPwrCapabilities
#define GetCurrentProcess fakeGetCurrentProcess
#define OpenProcessToken fakeOpenProcessToken
#define LookupPrivilegeValueW fakeLookupPrivilegeValueW
#define AdjustTokenPrivileges fakeAdjustTokenPrivileges
#define CloseHandle fakeCloseHandle
#define IsWindow fakeIsWindow
#define SendMessageTimeoutW fakeSendMessageTimeoutW
#define SetSuspendState fakeSetSuspendState
#include "production_entry_fence.inc"
static const std::wstring SG_DIR=L"memory-only";
static std::string mockIntent;
static unsigned mockIntentFault=0;
static bool sgWriteFileAtomic(const std::wstring& path,const std::string& bytes){
    check(path==SG_DIR+L"\\terminal-intent-v1.json","single bounded terminal receipt");
    if(mockIntentFault==1)return false;
    mockIntent=bytes;
    return true;
}
static std::string sgReadFile(const std::wstring&){
    if(mockIntentFault==3)throw 1;
    return mockIntentFault==2?"truncated":mockIntent;
}
static std::atomic<ULONGLONG> g_sgDrainEnabledSince{0};
static std::atomic<ULONGLONG> g_sgFailureS4Since{0},g_sgFailurePadInput{0};
static std::atomic<int> g_idleSessionDisplayState{-1};
static DWORD mockTerminalInput=0;
static BOOL fakeTerminalInput(PLASTINPUTINFO info){info->dwTime=mockTerminalInput;return mockTerminalInput!=0;}
#define GetLastInputInfo fakeTerminalInput
#include "production_request.inc"
#undef GetLastInputInfo
// The sender test owns no battery journal or Bluetooth hardware.
namespace sleepBatteryHistory { static void retry(ULONGLONG,const char*,bool,ULONGLONG,ULONGLONG) {} }
static void sgBluetoothSuspend(ULONGLONG,ULONGLONG) {}
static bool productionRetrySuspendConfirmation(){
    const auto steamSuspendOriginGeneration=currentPowerGeneration();
    const struct Receipt {
        ULONGLONG sequence,fileTime100ns;
        explicit operator bool() const {return sequence!=0;}
    } powerReceipt{testNotificationSequence+1,sgNowFileTime()};
    unsigned steamCommitRequests=0;
    const auto sleepRecoveryAutoCommitPreparedSuspend=[&](ULONGLONG,ULONGLONG){++steamCommitRequests;};
    const auto powerConsumer=[](const char*,auto callback){callback();};
    const struct { SgSuspendAdmissionKind kind; } suspendAdmission{SgSuspendAdmissionKind::Retry};
unsigned steamPrepareRequests=0;
const auto prepareSteamSuspend=[&]{++steamPrepareRequests;}; // Inert adjacent consumer; this fixture owns only the retry confirmation.
#include "production_suspend_confirmation.inc"
    return false;
}
static void reset(bool ms=true,bool ordinary=true,bool hibernate=true){
    g_exitRequested=false;exitDuringFinalDispatch=false;g_sgKernelCycles.reset();
    g_sgConfirmedRetrySuspend={};
    g_sgInternalSleepRequest={};testTick=10000;g_sgTask.retryAttempt=0;guardArms=0;
    g_powerLifecycle=PowerLifecycle::Suspending;g_sgSleepQueryGateClosed=g_sgSleepQueryOwnsGeneration=true;g_sgSleepQueryGeneration=7;g_sgRetryDueTick=1;
    capability={};capability.AoAc=ms;capability.SystemS3=ordinary;capability.SystemS4=hibernate;capability.HiberFilePresent=hibernate;
    testCapsKnown=validWindow=privilegeOk=tokenOpenOk=privilegeLookupOk=true;finalSourceQueries=finalSourceFailAt=0;wakeAfterModern=generationAfterModern=false;
    stagedPermission=timeoutDispatchPermitted=true;timeoutPermissionQueries=0;timeoutOriginalIntent=980000;
    timeoutLastDispatch=clockAtFinalSharedRead=0;
    classicResumeDuringFinalSharedRead=0;finalClassicResumeRecorded=false;
    cancelDuringPrivilege=wakeDuringCapabilities=wakeDuringPrivilege=disableDuringPrivilege=false;
    disableTimeoutDuringPrivilege=disableUnexpectedDuringPrivilege=loseTimeoutPermissionDuringPrivilege=false;
    privilegeError=ERROR_NOT_ALL_ASSIGNED;lastError=0;privilegeCalls=tokenOpenCalls=0;
    g_guardEnabled=g_sgRetryInProgress=g_sgRetryEntryFailure=g_sgResleepEnabled=true;g_sgRetrySleepTimeout=false;
    g_sgLastPowerButtonSleepIntentFileTime=1000000-20000;g_sgTask.retryKind=SgRetryKind::EntryFailure;
    g_sgLastPowerButtonWakeEventFileTime=0;g_sgAutomaticSleepTarget=Mode::None;testGeneration=7;
    g_sgLatestUserSleepEntryFileTime=0;g_sgClosedSleepIntentFileTime=0;g_sgOriginalPowerButtonWakeFileTime=0;
    modern=sleepReply={};calls.clear();suspendArguments=json::array();facts.clear();injectWakeAt.clear();closeIntentAt.clear();injectedWakeTime=stagedOrigin=0;testClock=1000000;dispatchMode=Mode::None;
    g_sgTask.retryEntryFileTime=testClock;
    fixtureButtonMode=fixtureButtonModeAfterModern=fixtureButtonModeDuringFinalCaps=SgSleepMode::S3;
    capabilityReads=buttonReads=0;withdrawS0DuringFinalCaps=false;
    ymcc::powerSource::source={};sourceChangeDuringFinalSharedRead=finalSharedSourceChanges=0;
    addClassicAt=addAoAcAt=withdrawClassicAt=failCapabilitiesAt=0;
}
static void selectRetryKind(SgRetryKind kind){g_sgTask.retryKind=kind;g_sgRetrySleepTimeout=kind==SgRetryKind::SleepTimeout;}
static void setRetryIntent(ULONGLONG intent){g_sgLastPowerButtonSleepIntentFileTime=intent;timeoutOriginalIntent=intent;}
static json outcomes=json::array(),selectedCases=json::array();
static void run(const std::string& label,const std::vector<Mode>& expected,bool accepted,Mode target,DWORD error=0,
    Mode first=Mode::ModernStandby,Mode last=Mode::Sleep,bool staged=false,
    const ymcc::sleeppower::SharedPowerV1* preparation=nullptr,std::uint64_t retryGeneration=0,std::uint64_t retryNotification=0,ULONGLONG admittedRetryIntent=0,
    const std::function<bool()>& priorWakeCycleCurrent=nullptr){
    ++scenarios;selectedCases.push_back(label);
    const auto targetBefore=g_sgAutomaticSleepTarget.load();
    // Exercise the production default arguments for the ordinary entry point.
    const auto result=first==Mode::ModernStandby && last==Mode::Sleep && !staged && !preparation && !priorWakeCycleCurrent
        ? sgRequestSystemSleep() : sgRequestSystemSleep(first,last,staged,preparation,retryGeneration,retryNotification,admittedRetryIntent,priorWakeCycleCurrent);
    if (clockAtFinalSharedRead) check(testClock==clockAtFinalSharedRead,"final shared read advances the dispatch clock");
    if (classicResumeDuringFinalSharedRead) check(finalClassicResumeRecorded,"classic resume arrives during the final shared read");
    check(calls==expected,label.c_str());check(result.accepted==accepted,label.c_str());check(result.target==target,label.c_str());
    check(result.requestError==error,label.c_str());
    check(!facts.empty() && facts.back().first=="sleep-request-route-result","route result always recorded");
    check(facts.back().second.contains("arguments") && facts.back().second.at("arguments")==json::array({false,false,false}),"final request result records all three FALSE arguments");
    check(facts.back().second.contains("hibernate") && facts.back().second.at("hibernate")==false,"final request result explicitly records hibernate false");
    std::size_t callIndex=0;
    for(const auto& attempt:facts.back().second.at("attempts")){
        const auto& apiCall=attempt.at("apiCall");
        if(callIndex==calls.size() || attempt.at("target")!=ymcc::sleeprequest::name(calls[callIndex])){
            check(apiCall.is_null(),"no API receipt for a route that did not call Windows");
            continue;
        }
        const auto& reply=calls[callIndex++]==Mode::ModernStandby?modern:sleepReply;
        check(attempt.at("invoked")==true && apiCall.at("accepted")==reply.accepted &&
            apiCall.at("win32Error")== (reply.accepted?ERROR_SUCCESS:reply.error),"receipt belongs to the actual call, including fallback and raw error");
    }
    check(callIndex==calls.size(),"every mock Windows call has exactly one route receipt");
    check(g_sgAutomaticSleepTarget.load()==(calls.empty()?targetBefore:(accepted?target:Mode::None)),
          "only an issued call owns the target, and a rejected call clears its own target");
    check(sgAutomaticClassicSleepPending()==(accepted && target==Mode::Sleep),"modern routing never creates a classic receipt");
    check(std::string(result.api)==(target==Mode::None ? "none" : "SetSuspendState"),"both routed modes identify the actual suspend API");
    check(totalMonitorCalls==0 && totalWindowQueries==0,"direct sleep does not depend on monitor messages or window validation");
    if(!calls.empty())check(result.privilegeRequired && result.shutdownPrivilegeEnabled && tokenOpenCalls==1,"direct API requests require shutdown privilege");
    for(const auto& [key,value]:facts){
        if(key=="sleep-request-route"){
            check(value.at("hibernateAllowed")==false,"hardware S4 availability never authorizes Hibernate");
            if(testCapsKnown)check(value.at("hibernateAvailable")==json(capability.SystemS4!=FALSE && capability.HiberFilePresent!=FALSE),"hardware S4 availability is diagnostic only");
            const auto expectedOrder=first==Mode::ModernStandby && last==Mode::ModernStandby
                ? json::array({"modern-standby"}) : json::array({"modern-standby","sleep"});
            check(value.at("order")==expectedOrder,"automatic route reflects the S0-only bound and excludes Hibernate");
        }
        if(key=="sleep-request-route" || key=="sleep-request-dispatch"){
            check(value.at("api")=="SetSuspendState" && value.at("arguments")==json::array({false,false,false}),"request facts preserve the actual three FALSE arguments");
        }
        if(key=="sleep-request-dispatch")check(value.at("hibernate")==false && value.at("shutdownPrivilegeRequired")==true &&
            value.at("apiCalled")==false && value.at("phase")=="before-final-veto","dispatch log is preflight only, not a Windows call receipt");
    }
    if(result.accepted)check(facts.back().second.at("outcome")=="accepted-pending-confirmation","API acceptance is pending physical sleep confirmation");
    json modes=json::array();for(auto mode:calls)modes.push_back(ymcc::sleeprequest::name(mode));
    outcomes.push_back({{"name",label},{"calls",modes},{"arguments",suspendArguments},{"accepted",result.accepted},{"target",ymcc::sleeprequest::name(result.target)},
        {"error",result.requestError},{"privilegeCalls",privilegeCalls},{"timeoutPermissionQueries",timeoutPermissionQueries},{ "finalArguments",facts.back().second.at("arguments")},{"finalHibernate",facts.back().second.at("hibernate")}});
}
// Original request cases for the independent timeout intent boundary. The
// directed selection calls this same group once and excludes the default group.
static void runTimeoutIntentCases(){
    for(const auto mode:{Mode::ModernStandby,Mode::Sleep}){
        const auto suffix=" / "+std::string(ymcc::sleeprequest::name(mode));
        reset(mode==Mode::ModernStandby);selectRetryKind(SgRetryKind::SleepTimeout);g_sgLastPowerButtonSleepIntentFileTime=0;
        run("timeout retains independent intent after old guard clears global"+suffix,{mode},true,mode,0,mode,mode);
        reset(mode==Mode::ModernStandby);selectRetryKind(SgRetryKind::SleepTimeout);g_sgLastPowerButtonSleepIntentFileTime=sgNowFileTime()-10000;timeoutOriginalIntent=0;
        run("old global cannot invent missing timeout original intent"+suffix,{},false,mode,ERROR_CANCELLED,mode,mode);
        reset(mode==Mode::ModernStandby);selectRetryKind(SgRetryKind::SleepTimeout);g_sgLastPowerButtonSleepIntentFileTime=0;g_sgLastPowerButtonWakeEventFileTime=timeoutOriginalIntent-1;
        run("wake older than independent timeout intent permits request"+suffix,{mode},true,mode,0,mode,mode);
        for(const auto* point:{"before-helper","capabilities","sleep-request-route","privilege","sleep-request-dispatch"}){
            reset(mode==Mode::ModernStandby);selectRetryKind(SgRetryKind::SleepTimeout);g_sgLastPowerButtonSleepIntentFileTime=0;
            injectedWakeTime=timeoutOriginalIntent+10000;injectWakeAt=point;
            if(injectWakeAt=="before-helper")g_sgLastPowerButtonWakeEventFileTime=injectedWakeTime;
            run("manual wake vetoes independent timeout intent"+suffix+" / "+point,{},false,mode,ERROR_CANCELLED,mode,mode);
        }
    }
}
static void runLate506Cases(){
    constexpr ULONGLONG dispatched=1000000000000ULL,tick=1000,late=tick+600000;
    for(const auto kind:{SgRetryKind::EntryFailure,SgRetryKind::UnexpectedWake,SgRetryKind::SleepTimeout})
     for(const auto mode:{Mode::ModernStandby,Mode::Sleep}){
        const auto suffix=" / "+std::to_string(static_cast<unsigned>(kind))+" / "+ymcc::sleeprequest::name(mode);
        const auto probe=[&](const char* label,int reason,ULONGLONG event,ULONGLONG dispatch,ULONGLONG dispatchTick,ULONGLONG now,bool expected,SgRetryKind markerKind){
            reset();g_sgTask.retryKind=SgRetryKind::None;g_sgRetryInProgress=false;g_sgAutomaticSleepTarget=mode;
            g_sgInternalSleepRequest={markerKind,dispatchTick,dispatch};testTick=now;
            const std::string name="internal506 / "+std::string(label)+suffix;
            ++scenarios;selectedCases.push_back(name);
            check(sgInternalSleepRequestMatches506(reason,event)==expected,name.c_str());
            check(calls.empty(),"506 matching never calls a power API");
            outcomes.push_back({{"name",name},{"matches",expected},{"callbackAgeMs",now>=dispatchTick ? json(now-dispatchTick) : json(nullptr)}});
        };
        probe("late callback retains original match",1,dispatched+10000,dispatched,tick,late,true,kind);
        probe("exact early skew boundary",1,dispatched-2000*10000ULL,dispatched,tick,late,true,kind);
        probe("before early skew boundary",1,dispatched-2000*10000ULL-1,dispatched,tick,late,false,kind);
        probe("exact original late boundary",3,dispatched+60000*10000ULL,dispatched,tick,late,true,kind);
        probe("beyond original late boundary",3,dispatched+60000*10000ULL+1,dispatched,tick,late,false,kind);
        probe("missing event time cannot survive callback timeout",1,0,dispatched,tick,late,false,kind);
        probe("missing dispatch time cannot survive callback timeout",1,dispatched+10000,0,tick,late,false,kind);
        probe("missing both times cannot survive callback timeout",1,0,0,tick,late,false,kind);
        probe("missing time keeps original bounded callback fallback",1,0,dispatched,tick,tick+60000,true,kind);
        probe("non-user reason needs modern route",28,dispatched+10000,dispatched,tick,late,mode==Mode::ModernStandby,kind);
        probe("callback tick before dispatch is refused",1,dispatched+10000,dispatched,tick,tick-1,false,kind);
        probe("retired marker is refused",1,dispatched+10000,dispatched,tick,late,false,SgRetryKind::None);
        probe("missing dispatch tick is refused",1,dispatched+10000,dispatched,0,late,false,kind);
     }
    for(const auto kind:{SgRetryKind::EntryFailure,SgRetryKind::UnexpectedWake,SgRetryKind::SleepTimeout}){
        reset();selectRetryKind(kind);g_sgTask.retryAttempt=2;g_sgInternalSleepRequest={kind,tick,dispatched};g_sgAutomaticSleepTarget=Mode::ModernStandby;
        const std::string name="suspend-confirmation retains internal506 marker / "+std::to_string(static_cast<unsigned>(kind));
        ++scenarios;selectedCases.push_back(name);
        check(sgSleepRetryActive(),"retry was active before suspend confirmation");
        check(productionRetrySuspendConfirmation(),name.c_str());
        check(g_sgInternalSleepRequest.kind==kind && g_sgInternalSleepRequest.dispatchTick==tick && g_sgInternalSleepRequest.dispatchFileTime==dispatched,"all completed retry kinds retain their original internal506 marker");
        check(guardArms==(kind==SgRetryKind::UnexpectedWake ? 1U : 0U),"only unexpected wake rearms the separate non-user guard");
        check(!g_sgRetryInProgress && g_sgTask.retryKind==SgRetryKind::None && g_sgTask.retryAttempt==0 && g_sgRetryDueTick==0,"confirmed suspend retires retry scheduling");
        check(g_powerLifecycle==PowerLifecycle::Suspended && !g_sgSleepQueryGateClosed && !g_sgSleepQueryOwnsGeneration && g_sgSleepQueryGeneration==0,"confirmed suspend retains its production ownership cleanup");
        testTick=late;check(sgInternalSleepRequestMatches506(1,dispatched+10000),"late internal506 still matches after actual extracted suspend-confirmation branch");
        check(calls.empty(),"suspend confirmation does not issue another power call");outcomes.push_back({{"name",name},{"markerRetained",true}});
    }
}
static void writeSuccess(const char* path){
    const json result={{"status","passed"},{"scenarios",scenarios},{"checks",checks},{"results",outcomes},{"selectedCases",selectedCases},{"realSleepCalls",0},
        {"mockSuspendCalls",totalSuspendCalls},{"monitorCalls",totalMonitorCalls},{"windowQueries",totalWindowQueries},
        {"physicalSleepConfirmed",false},{"timeoutPolicyPort","mocked; no 240-second/shared-budget implementation acceptance"},
        {"mockHibernateCalls",mockHibernateCalls},{"productionFunctions","sgSendTerminalHibernate;sgRequestSystemSleep;sgPrepareSleepPrivilege;sgAutomaticClassicSleepPending;sgUserWakeCancelsSleepIntent;sgInternalSleepRequestMatches506;PBT_APMSUSPEND/retry-confirmation"}};
    std::ofstream out(path);out<<result.dump(2)<<'\n';
    std::cout<<json{{"status","passed"},{"scenarios",scenarios},{"checks",checks},{"mockSuspendCalls",totalSuspendCalls},{"monitorCalls",totalMonitorCalls}}.dump()<<'\n';
}
static void runCapacityEvidence(){
    using namespace ymcc::sleepdrain;
    const auto add=[](const char* name){
        ++scenarios;selectedCases.push_back(name);
        outcomes.push_back({{"name",name},{"apiCalled",false},{"evidenceOnly",true}});
    };
    const auto before=totalSuspendCalls;
    for(unsigned pct=5;pct<=50;++pct){
        for(auto full:{100000U,72565U,2147483647U}){
            const auto start=full-full/8;
            const auto limit=cutoff(start,full,pct);
            check(limit.valid(),"legal cutoffs");
            const auto edge=limit.lowExclusive()-1;
            check(std::uint64_t(start-edge)*100>=std::uint64_t(full)*pct &&
                  std::uint64_t(start-edge-1)*100<std::uint64_t(full)*pct,"integer crossing");
            check(!limit.reached(edge+1)&&limit.reached(edge)&&limit.reached(edge-1),"inclusive boundary");
        }
    }
    check(!cutoff(80000,100000,4).valid()&&!cutoff(80000,100000,51).valid()&&
          !cutoff(5000,100000,5).valid()&&!cutoff(100001,100000,10).valid()&&
          !cutoff(1000,0xffffffffU,10).valid(),"invalid or unreachable budget");
    add("DC accounting / all slider steps and non-integral capacities");
    Sample first{11,2,100,17,65754,72565,true,true,false};
    Window lost(first,10);
    check(lost.verifyWait({},[]{return true;},[&]{return first;})==Observation::Invalid&&
          !lost.lowExclusive(),"empty driver completion must disarm");
    {
        PresetHistory settings;
        settings.publish(stamp(1024,10));settings.publish(stamp(2048,5));
        check(settings.at(1500)==stamp(1024,10)&&settings.at(2300)==stamp(2048,5)&&
              !settings.at(2050)&&!settings.at(900),"historical preset selected without rounding forward");
        std::vector<json> rows;
        json parent={{"segment","31:1"},{"nextSegment","31:2"},{"continuing",true},
            {"status","entered"},{"exitReason",55},{"end",2000}};
        attachPreset(settings,rows,parent,1500,11);
        rows.push_back(parent);
        const json child={{"segment","31:2"},{"status","entered"},{"at",2016}};
        auto copy=child;
        attachPreset(settings,rows,copy,2400,55);
        check(copy.at("budgetPreset")==10&&copy.at("budgetStamp")==parent.at("budgetStamp"),
              "continuation retains pre-edit preset");
        for(unsigned fault=0;fault<6;++fault){
            auto bad=rows;copy=child;
            if(fault==0)bad.clear();
            if(fault==1)bad.front()["nextSegment"]="31:3";
            if(fault==2)bad.front()["continuing"]=false;
            if(fault==3)bad.front()["exitReason"]=20;
            if(fault==4)copy["at"]=2017;
            if(fault==5)bad.front().erase("budgetStamp");
            attachPreset(settings,bad,copy,2400,55);
            check(!copy.contains("budgetPreset"),"orphan never gets a replacement budget");
        }
        for(unsigned i=0;i<16;++i)settings.publish(stamp(3000+i*100,20));
        check(!settings.at(1500),"eviction never substitutes current preset");
        settings.publish(stamp(1000,15));
        check(!settings.at(900)&&!settings.at(4000)&&settings.at(6000)==stamp(1000,15),"ambiguous rollback interval is not historical evidence");
        settings.publish(0);
        check(!settings.at(5000),"broken setting clears history");
    }
    Window historical(first,5);
    auto s=first;
    s.capacity=65657;++s.utc100ns;
    check(historical.observe(s)==Observation::Below,"first segment");
    s.capacity=65609;++s.utc100ns;
    check(historical.observe(s)==Observation::Below,"continuing preparation");
    s.capacity=60131;++s.utc100ns;
    check(historical.observe(s)==Observation::Reached&&!historical.lowExclusive()&&
          historical.observe(s)==Observation::Retired,"observed once across segments");
    Window ten(first,preset);
    check(ten.observe(s)==Observation::Below,"same archive remains below ten percent");
    add("DC accounting / archived 8213 through 8235 does not reset at continuation");
    for(int i=0;i<8;++i){
        auto invalid=s;
        switch(i){
        case 0: invalid.dischargingOnBattery=false;break;
        case 1: ++invalid.sourceRevision;break;
        case 2: ++invalid.tag;break;
        case 3: ++invalid.full;break;
        case 4: invalid.utc100ns=first.utc100ns;break;
        case 5: invalid.absolute=false;break;
        case 6: invalid.critical=true;break;
        default: invalid.capacity=first.capacity+1;break;
        }
        Window window(first,5);
        check(window.observe(invalid)==Observation::Invalid&&window.observe(s)==Observation::Retired,"drain invalidated");
    }
    Window current(first,5);
    auto old=s;--old.episode;
    check(current.observe(old)==Observation::Foreign&&current.lowExclusive()!=0,"old callback cannot spend current budget");
    current.retire();
    check(current.observe(s)==Observation::Retired&&before==totalSuspendCalls,"wake cancels; no post-wake request");
    for(unsigned percent=5;percent<=50;++percent){
        const auto edge=cutoff(first.capacity,first.full,percent).inclusive;
        auto signal=first;signal.utc100ns+=10;signal.capacity=edge;
        auto confirm=signal;++confirm.utc100ns;
        Window probe(first,percent);
        unsigned reads=0;
        auto sample=[&](){++reads;return confirm;};
        auto live=[](){return true;};
        auto timeout=first;++timeout.utc100ns;
        auto unchanged=timeout;++unchanged.utc100ns;
        check(probe.verifyWait(timeout,live,[&]{return unchanged;})==Observation::Below&&
              probe.lowExclusive()==edge+1,"successful timeout never means threshold or resets budget");
        check(probe.verifyWait(signal,live,sample)==Observation::Reached&&reads==1&&
              probe.verifyWait(signal,live,sample)==Observation::Retired&&reads==1,"one confirmed threshold per episode");
        Window foreign(first,percent);
        auto stale=signal;--stale.episode;
        check(foreign.verifyWait(stale,live,sample)==Observation::Foreign&&reads==1&&
              foreign.lowExclusive()==edge+1,"stale completion does not read or cancel new window");
        for(int phase=1;phase<=3;++phase){
            Window wake(first,percent);int gateCalls=0;
            reads=0;
            check(wake.verifyWait(signal,[&]{return ++gateCalls!=phase;},sample)==Observation::Retired&&
                  reads==(phase==3?1U:0U)&&!wake.lowExclusive(),"wake before or during read cancels");
        }
        for(int i=0;i<10;++i){
            Window bad(first,percent);auto x=confirm;
            switch(i){
              case 0:++x.tag;break;
              case 1:++x.episode;break;
              case 2:x=signal;break;
              case 3:++x.sourceRevision;break;
              case 4:++x.full;break;
              case 5:x.critical=true;break;
              case 6:x.dischargingOnBattery=false;break;
              case 7:x.absolute=false;break;
              case 8:++x.capacity;break;
              default:x={};break;
            }
            check(bad.verifyWait(signal,live,[&]{return x;})==Observation::Invalid&&
                  !bad.lowExclusive(),"re-read drift or loss invalidates observation");
        }
        Window late(first,percent);auto aboveEdge=signal;++aboveEdge.capacity;
        check(late.verifyWait(aboveEdge,live,sample)==Observation::Invalid,"reused sample is not confirmation");
        Window crossing(first,percent);
        auto latest=confirm;
        check(crossing.verifyWait(aboveEdge,live,[&]{++latest.utc100ns;return latest;})==Observation::Reached,
              "threshold first crossed during re-read gets bounded independent confirmation");
        Window cancelled(first,percent);
        bool active=true;
        reads=0;
        check(cancelled.verifyWait(aboveEdge,[&]{return active;},[&]{
            if(++reads==2)active=false;
            ++latest.utc100ns;
            return latest;
        })==Observation::Retired&&reads==2,"wake during last confirmation takes precedence");
    }
    check(before==totalSuspendCalls,"battery evidence never submits sleep");
    add("DC accounting / wait completion and independent re-read across all slider steps");
    add("DC accounting / stale callbacks, power change and user wake");
}
int main(int argc,char**argv){try{
    if(argc!=5)throw std::runtime_error("result.json, archived wake fixture, original mutation and case selections required");
    const std::string mutation=argv[3],caseFilter=argv[4];
    check(caseFilter=="all" || caseFilter=="timeout-intent" || caseFilter=="intent-and-late-506","unknown case selection is refused");
    check(caseFilter=="all" || mutation=="none","directed case selection cannot also mutate");
    if(caseFilter!="all"){runTimeoutIntentCases();if(caseFilter=="intent-and-late-506")runLate506Cases();writeSuccess(argv[1]);return 0;}
    // Existing mutations run only their original decisive case; no full-suite replay.
    if(mutation=="downgrade-on-any-error"){
        reset();modern={false,ERROR_ACCESS_DENIED};run("generic modern failure stops downgrade",{Mode::ModernStandby},false,Mode::ModernStandby,ERROR_ACCESS_DENIED);
        throw std::runtime_error("mutation failed to activate");
    }
    if(mutation=="hibernate-first"){
        reset();run("capability priority matrix",{Mode::ModernStandby},true,Mode::ModernStandby);
        throw std::runtime_error("mutation failed to activate");
    }
    check(mutation=="none","unknown mutation is refused");
    reset();g_exitRequested.store(true,std::memory_order_release);
    {const auto callsBefore=totalSuspendCalls;
     run("exit before helper cancels automatic sleep",{},false,Mode::ModernStandby,ERROR_CANCELLED);
     check(totalSuspendCalls==callsBefore,"entry exit never calls fake SetSuspendState");}
    reset();exitDuringFinalDispatch=true;
    {const auto callsBefore=totalSuspendCalls;
     run("exit at final dispatch cancels automatic sleep",{},false,Mode::ModernStandby,ERROR_CANCELLED);
     check(totalSuspendCalls==callsBefore,"final dispatch exit never calls fake SetSuspendState");}
    runTimeoutIntentCases();runLate506Cases();runCapacityEvidence();
    for(auto mode:{Mode::ModernStandby,Mode::Sleep}){
        reset(mode==Mode::ModernStandby,true);
        const auto receipt=[&](DWORD code){
            reset(mode==Mode::ModernStandby,true);modern=sleepReply={false,code};
            return sgRequestSystemSleep(mode,mode);
        };
        auto reason=[&](const SgSystemSleepRequestResult& r){
            return std::string(r.terminalEvidence(mode,testGeneration,testNotificationSequence,1));
        };
        auto r=receipt(ERROR_GEN_FAILURE);
        check(reason(r)=="raw-ordinary-rejection","raw rejection requires the actual sender receipt");
        auto altered=r;
        auto& c=altered.apiCalls[static_cast<unsigned>(mode)];
        c.returnedFileTime=0;
        check(reason(altered)=="unverified-clock","missing return clock cannot advance");
        altered=r;altered.shutdownPrivilegeEnabled=false;
        check(reason(altered)=="privilege","no privilege evidence");
        altered=r;++c.notificationSequence;
        check(reason(altered)=="superseded","notification change cancels rejection");
        altered=r;c.accepted=true;
        check(reason(altered)=="accepted-pending-confirmation","acceptance never escalates");
        altered=r;c.called=false;
        check(reason(altered)=="no-windows-call","missing call cannot advance");
        check(reason(receipt(0))=="missing-win32-error","synthetic error cannot escalate");
        check(reason(r)=="superseded","older serial cannot advance");
        check(reason(receipt(ERROR_ACCESS_DENIED))=="other-error","access denied never escalates");
        check(reason(receipt(ERROR_CANCELLED))=="canceled","cancellation never escalates");
        check(reason(receipt(ERROR_NOT_SUPPORTED))=="unsupported","unsupported never escalates");
    }
    {
        using namespace ymcc::sleeprepair;
        for(unsigned flags=0;flags<8;++flags){
            Budget slots{3};
            const bool enabled=flags&1,raw=flags&2,display=flags&4;
            if(display)check(slots.consume(),"display consumes allowance but never proves rejection");
            check(slots.consume(),"ordinary call must precede failure slot");
            auto first=slots.ticket(123,4,5);
            check(slots.failureSlot(first,enabled,raw)==(display&&enabled&&raw),"no early or unauthorized reserve");
            if(!display){
                check(slots.consume(),"second ordinary request");
                check(!slots.failureSlot(first,true,true),"newer charge superseded rejection");
            }
            auto last=slots.ticket(123,4,5);
            check(slots.failureSlot(last,enabled,raw)==(enabled&&raw),"only explicit preset and raw failure");
            if(slots.failureSlot(last,enabled,raw))
                check(slots.consumeTerminal(TerminalCause::EntryRejected,last,last),"charge terminal instead of ordinary");
            else check(slots.consume(),"existing ordinary final charge remains available");
            check(!slots.available()&&!slots.failureSlot(last,true,true)&&slots.requests()==3,"never create fourth slot");
        }
        for(auto cause:{TerminalCause::EntryRejected,TerminalCause::DrainReached}){
            for(unsigned fault=0;fault<=21;++fault){
                Budget b{3};
                const bool failure=cause==TerminalCause::EntryRejected;
                if(failure){check(b.consume()&&b.consume(),"two ordinary charges");}
                const auto count=b.requests();
                TerminalEvidence e{b.ticket(100,2,3),cause,true,true,true,true,failure,!failure,!failure,!failure};
                unsigned reads=0,files=0,api=0;
                auto result=tryTerminal(b,e,[&]{
                    auto now=e;
                    if(++reads==fault)now.quiet=false;
                    if(reads==5)switch(fault){
                        case 6:now.enabled=false;break;
                        case 7:now.currentIntent=false;break;
                        case 8:now.noPendingTransition=false;break;
                        case 9:++now.ticket.publication;break;
                        case 10:++now.ticket.generation;break;
                        case 11:now.confirmedSleep=failure;break;
                        case 12:now.verifiedMaintenance=failure;break;
                        case 13:b.confirmedUserWake();break;
                        case 14:now.batteryThreshold=failure;break;
                        case 15:now.attributedRejection=!failure;break;
                    }
                    return now;
                },[&]{return fault!=16;},[&]{++files;return fault!=17&&!(files==2&&fault==18);},
                [&](const auto&){return fault!=19;},[&]{
                    ++api;check(b.terminalCause()==cause&&!b.available(),"charged before send");
                    if(fault==20)throw 1;
                    return fault!=21;
                });
                const bool sent=fault==0||fault>=20;
                check(api==unsigned(sent),"revocation must prevent any S4 call");
                if(sent){
                    check(result==(fault==0?TerminalResult::AcceptedPending:fault==20?
                        TerminalResult::ChargedUnknown:TerminalResult::Rejected),"pending, uncertain and rejected are distinct");
                    check(!b.available()&&b.requests()==count+1,"no refund after Windows failure or exception");
                }else check(b.requests()==(fault==13?0:count)&&b.terminalCause()==TerminalCause::None,"no false charge");
            }
        }
        for(auto path:{ymcc::sleepdrain::Execution::StandbyWorker,ymcc::sleepdrain::Execution::S3ThresholdWake}){
            using namespace ymcc::sleepdrain;
            for(unsigned fault=0;fault<=22;++fault){
                reset(true,false,true);
                capability.HiberFileType=HIBERFILE_TYPE_FULL;
                Budget owner{3};
                const auto ticket=owner.ticket(101,7,50);
                const Sample first{18,2,100,99,80000,100000,true,true,false};
                Episode episode(first,10,ticket);
                Fence fence{ticket,18,2,15,900,path,true,true,true,true,true,true,200};
                auto reading=first;reading.utc100ns=899;reading.capacity=70001;
                auto fresh=[&]{auto v=reading;v.utc100ns=++fence.now;return v;};
                unsigned journals=0;
                auto sender=[&](Budget& budget,TerminalEvidence e,const auto& current,const ThresholdRecord& proof){
                    return sgSendTerminalHibernate(budget,e,current,[&](const auto&){
                        ++journals;
                        check(proof.first.capacity==80000&&proof.lastBelow.capacity==70001&&
                              proof.confirmed.capacity==70000&&proof.percent==10&&proof.path==path,"DC handoff receipt");
                        if(fault==12)fence.quiet=false;
                        if(fault==13)++fence.executionId;
                        if(fault==14)owner.confirmedUserWake();
                        return fault!=15;
                    });
                };
                auto deliver=[&](){return episode.complete(owner,reading,[&]{return fence;},fresh,sender);};
                const auto prior=mockHibernateCalls;
                testTerminalAllowed=true;testTerminalAccept=fault!=16;
                check(deliver()==TerminalResult::NotEligible&&episode.lowExclusive()==70001&&
                      !journals&&mockHibernateCalls==prior,"one unit above DC threshold stays armed");
                reading.utc100ns=++fence.now;--reading.capacity;
                switch(fault){
                  case 1:fence.enabled=false;break;
                  case 2:fence.verifiedPlatform=false;break;
                  case 3:fence.confirmedSleep=false;break;
                  case 4:fence.onBattery=false;break;
                  case 5:fence.quiet=false;break;
                  case 6:fence.transitionFree=false;break;
                  case 7:fence.path=Execution::Unknown;break;
                  case 8:++fence.sourceRevision;break;
                  case 9:++fence.ticket.publication;break;
                  case 10:fence.now+=20000001ULL;break;
                  case 11:owner.confirmedUserWake();break;
                  case 17:episode.retire();break;
                  case 18:reading={};break;
                  case 19:++fence.executionId;break;
                  case 20:fence.path=path==Execution::StandbyWorker?Execution::S3ThresholdWake:Execution::StandbyWorker;break;
                  case 21:fence.activeEntry=199;break;
                  case 22:fence.activeEntry=reading.utc100ns;break;
                }
                const auto result=deliver();
                const bool called=fault==0||fault==16;
                check(mockHibernateCalls-prior==unsigned(called)&&calls.empty(),"DC fence before S4, no ordinary fallback");
                if(called)check(journals==1&&result==(fault?TerminalResult::Rejected:TerminalResult::AcceptedPending)&&
                    owner.terminalCause()==TerminalCause::DrainReached,"one DC terminal charge");
                check(!episode.lowExclusive()&&deliver()==TerminalResult::NotEligible&&mockHibernateCalls-prior==unsigned(called),
                      "late user wake or spent DC episode cannot resubmit");
                testTerminalAllowed=false;
            }
        }

        for(auto route:{ymcc::sleepdrain::Execution::StandbyWorker,ymcc::sleepdrain::Execution::S3ThresholdWake}){
            using namespace ymcc::sleepdrain;
            Budget owner{3};
            const auto ticket=owner.ticket(101,7,50);
            const Sample start{18,2,100,99,72324,72324,true,true,false};
            Episode episode(start,10,ticket);
            Fence fence{ticket,18,2,15,900,route,true,true,true,true,true,true,101};
            auto signal=start;signal.utc100ns=899;signal.capacity=65448;
            unsigned reads=0, delivered=0;
            const auto result=episode.complete(owner,signal,[&]{return fence;},[&]{
                ++reads;auto r=signal;r.utc100ns=++fence.now;r.capacity=64725;return r;
            },[&](auto&,const auto&,const auto&,const ThresholdRecord& proof){
                ++delivered;
                check(proof.lastBelow.utc100ns==899&&proof.lastBelow.capacity==65448&&
                      proof.firstPositive.utc100ns==901&&proof.firstPositive.capacity==64725&&
                      proof.confirmed.utc100ns==902&&proof.confirmed.capacity==64725,
                      "90 to 89 late crossing retains exact last below and second positive");
                return TerminalResult::Canceled;
            });
            check(reads==2&&delivered==1&&result==TerminalResult::Canceled&&!episode.lowExclusive(),
                  "late crossing requires both reads and retires on cancel");
        }
        {
            ymcc::sleepdrain::EntryDelivery delivery;
            constexpr auto at=134428659453580510ULL,received=134428660706985847ULL;
            delivery.note(at,received,1,36,true);
            delivery.note(at,at-1,1,36,false);
            check(!delivery.matched(at,1,36),"no readback or reversed entry age");
            delivery.note(at,received,1,36,false);
            delivery.note(at,received+999,1,36,false);
            check(delivery.matched(at,1,36)==received&&!delivery.matched(at,1,39)&&
                  !delivery.matched(at,2,36)&&!delivery.matched(at+1,1,36),"first receipt and exact identity");
            delivery.note(at,received,1,37,false);
            check(!delivery.matched(at,1,36),"conflict not a live delivery");
        }
        {
            ymcc::sleepdrain::PercentDelivery events;
            events.note(100,7,93);events.note(150,7,90);events.note(170,7,89);
            events.note(180,8,77);events.note(190,7,255);
            check(events.lastBefore(100,200,7,0).level==89&&events.lastBefore(100,200,7,170).level==90,
                  "battery notification bounded by earliest return");
            check(!events.lastBefore(100,150,7,0).at&&!events.lastBefore(100,200,9,0).at,
                  "battery notification cannot cross generation or boundary");
            events.note(170,7,88);
            check(!events.lastBefore(100,200,7,0).at,"ambiguous simultaneous percentages omitted");
        }
        {
            using namespace ymcc::sleeppower;
            for(unsigned fault=0;fault<=9;++fault){
                KernelCycleObservations cycles;
                KernelCycleSample a{1000000,7,1},split{11000000,7,55},next{11000100,7,55};
                a.identity.boot=next.identity.boot=split.identity.boot=1;
                a.identity.scenarioV2=split.identity.scenarioV2=42;
                next.identity.scenarioV2=split.identity.exitScenario=45;
                split.continuing=true;split.sleepUs=920000;split.sessionUs=1000000;
                if(fault==1)next.identity.boot=2;
                if(fault==2)next.identity.scenarioV2=46;
                if(fault==3)split.reason=next.reason=28;
                if(fault==4)next.at+=160000;
                if(fault==5)split.sessionEnded=true;
                if(fault==6)next.generation=8;
                if(fault==7)split.identity.scenarioV2.reset();
                cycles.record(506,a);cycles.record(507,split);
                const json proof={{"values",{{"SleepEntered",true},{"SleepDurationInUs",split.sleepUs},
                    {"DurationInUs",split.sessionUs},{"BootId",1ULL},{"ScenarioInstanceIdV2",42ULL},
                    {"ScenarioInstanceId",45ULL},{"IsCsSessionInProgressOnExit",true}}}};
                if(fault!=8)cycles.observeSleepExit(sgKernelSleepExit(proof,split.at,7,split.reason));
                cycles.record(506,next);
                check(!cycles.pairedSleepContinuation(7,a.at,split.at,160000)||fault==3,
                      "DC split cannot widen game or radio continuation");
                check(cycles.pairedSleepContinuation(7,a.at,split.at,160000,next.at+(fault==9))==(fault==0),
                      "DC accepts only an exact, measured continuation of this entry");
            }
        }
        // Real single-reader IOCTL assembly -> asynchronous value handoff ->
        // actual coordinator, journal and final sender. Hardware, clock and disk mocked.
        for(unsigned pct=5;pct<=50;++pct)for(unsigned fault=0;fault<10;++fault){
            using namespace ymcc::sleepdrain;
            reset(true,false,true);
            capability.HiberFileType=HIBERFILE_TYPE_FULL;
            fixture::packCount=1;
            fixture::packs[0]={true,{BATTERY_DISCHARGING,33400,12000,-4000}};
            fixturePackClock=99;
            ymcc::monitorbattery::SleepPackReader reader;
            ymcc::monitorbattery::S0PackWait pump;
            const auto first=fault>=7?pump.prepare(12,19,pct):reader.open(12,19);
            Budget owner{3};
            const auto t=owner.ticket(200,testGeneration,50);
            Episode episode(first,pct,t);
            Window worker(first,pct);
            g_sgDrainEnabledSince=50;g_sgFailurePadInput=0;mockTerminalInput=1;g_idleSessionDisplayState=0;
            ymcc::powerSource::source.ac=0;ymcc::powerSource::source.revision=19;
            testNotificationSequence=10;g_powerLifecycle=PowerLifecycle::Suspended;
            g_sgLastKernel506EventFileTime=300;g_sgLastKernel507EventFileTime=0;
            Fence f{t,12,19,7,1000000,Execution::StandbyWorker,true,true,true,true,true,true,300};
            const auto order=WaitOrder::bind(f,testNotificationSequence,episode.lowExclusive());
            const auto expected=33400-400*pct;
            check(first.tag==1&&first.capacity==33400&&first.full==40000&&order.low==expected+1,"pack ingress exact");
            const auto prior=mockHibernateCalls;
            testTerminalAllowed=true;testTerminalAccept=true;mockIntent.clear();mockIntentFault=0;
            if(fault>=7){
                fixturePackClock=999980;
                fixture::packs[0].status.Capacity=expected;
                auto packet=pump.collect(order,[&]{auto live=f;live.now=fixturePackClock;return live;});
                check(packet.readings.result==Observation::Reached,"S0 reader exact threshold handoff");
                if(fault==8)g_powerLifecycle=PowerLifecycle::Resuming;
                if(fault==9)g_sgDrainEnabledSince=0;
                const auto deliverOnce=[&]{return sgCompleteDrainWait(episode,owner,packet,[&]{return f;});};
                check(deliverOnce()==(fault==7?TerminalResult::AcceptedPending:TerminalResult::Canceled)&&
                    mockHibernateCalls==prior+unsigned(fault==7)&&mockIntent.empty()==(fault!=7),
                    "S0 wait reaches one terminal only before wake and while enabled");
                check(deliverOnce()==TerminalResult::NotEligible&&mockHibernateCalls==prior+unsigned(fault==7),
                    "S0 worker packet cannot issue a second hibernate");
                testTerminalAllowed=false;
                continue;
            }
            fixturePackClock=400;
            fixture::packs[0].status.Capacity=expected+1;
            auto packet=reader.collect(order,worker,60000,[]{return true;});
            auto deliver=[&]{return sgCompleteDrainWait(episode,owner,packet,[&]{return f;});};
            check(deliver()==TerminalResult::NotEligible&&mockHibernateCalls==prior&&mockIntent.empty()&&
                 fixture::lastCondition.LowCapacity==expected+1,"single count short remains uncharged");
            check(deliver()==TerminalResult::NotEligible&&episode.lowExclusive()==expected+1&&mockHibernateCalls==prior,
                  "duplicate below-budget completion cannot disable original window");
            if(fault==5){
                ++packet.readings.signal.capacity;
                check(deliver()==TerminalResult::Canceled&&!episode.lowExclusive()&&mockHibernateCalls==prior,
                      "same timestamp with altered below-budget data retires the window");
                testTerminalAllowed=false;
                continue;
            }
            if(fault==6){
                const auto saved=packet;
                ++packet.order.ticket.wakeEpoch;
                check(deliver()==TerminalResult::NotEligible&&episode.lowExclusive()==expected+1,
                      "foreign ticket cannot retire the original window");
                packet=saved;
            }
            if(fault==0){
                const auto older=packet;
                fixturePackClock=600;
                packet=reader.collect(order,worker,60000,[]{return true;});
                check(deliver()==TerminalResult::NotEligible&&episode.record().lastBelow==packet.readings.second,
                      "second independent timeout advances below-budget evidence");
                const auto newest=episode.record().lastBelow;
                packet=older;
                check(deliver()==TerminalResult::NotEligible&&episode.lowExclusive()==expected+1&&
                      episode.record().lastBelow==newest&&mockHibernateCalls==prior,
                      "reordered duplicate cannot revoke the more recent timeout");
            }
            fixturePackClock=999980;
            fixture::packs[0].status.Capacity=expected;
            const auto queries=fixture::statusQueries;
            packet=reader.collect(order,worker,60000,[&]{return fault!=4||fixture::statusQueries==queries;});
            if(fault==1)g_powerLifecycle=PowerLifecycle::Resuming;
            if(fault==2)++ymcc::powerSource::source.revision;
            if(fault==3)owner.confirmedUserWake();
            const auto result=deliver();
            const bool shouldSend=fault==0||fault==6;
            check(mockHibernateCalls==prior+unsigned(shouldSend)&&
                (!shouldSend?(result==TerminalResult::Canceled&&mockIntent.empty()):result==TerminalResult::AcceptedPending),
                "raw driver receipt reaches only original sleeping owner");
            if(shouldSend){
                const auto saved=json::parse(mockIntent);
                check(saved.at("startMWh")==33400&&saved.at("lastBelowMWh")==expected+1&&
                    saved.at("firstPositiveMWh")==expected&&saved.at("confirmedMWh")==expected&&
                    saved.at("percent")==pct&&saved.at("replayAllowed")==false,"exact threshold through terminal journal");
            }
            check(deliver()==TerminalResult::NotEligible&&mockHibernateCalls==prior+unsigned(shouldSend),"packet cannot replay");
            testTerminalAllowed=false;
        }
        // ROGX pack scale, real persistence and terminal coordinator; OS and disk mocked.
        for(unsigned pct=5;pct<=50;++pct)for(unsigned fault=0;fault<=53;++fault){
            using namespace ymcc::sleepdrain;
            reset(true,false,true);
            capability.HiberFileType=HIBERFILE_TYPE_FULL;
            Budget owner{3};
            const Sample first{12,19,100,81,72324,72324,true,true,false};
            const auto t=owner.ticket(200,testGeneration,50);
            g_sgDrainEnabledSince=50;g_sgFailurePadInput=0;mockTerminalInput=1;g_idleSessionDisplayState=0;
            ymcc::powerSource::source.ac=0;ymcc::powerSource::source.revision=19;
            testNotificationSequence=10;
            auto dispatchSequence=testNotificationSequence;
            g_powerLifecycle=fault==4?PowerLifecycle::Resuming:PowerLifecycle::Suspended;
            g_sgLastKernel506EventFileTime=300;g_sgLastKernel507EventFileTime=0;
            if(fault==4){capability.AoAc=FALSE;capability.SystemS3=TRUE;}
            if(fault==9)g_sgDrainEnabledSince=0;
            if(fault==10)g_sgFailurePadInput=testTick;
            if(fault==11)mockTerminalInput=static_cast<DWORD>(testTick);
            if(fault==12)g_idleSessionDisplayState=1;
            if(fault==13)ymcc::powerSource::source.ac=1;
            if(fault==14)++ymcc::powerSource::source.revision;
            if(fault==15)++dispatchSequence;
            if(fault==16)g_sgOriginalPowerButtonWakeFileTime=t.intent;
            if(fault==17)g_exitRequested=true;
            if(fault==18)capability.AoAc=FALSE;
            if(fault==19)++testGeneration;
            Episode episode(first,pct,t);
            Fence f{t,12,19,7,1000000,Execution::StandbyWorker,true,true,true,true,true,true};
            f.activeEntry=300;
            if(fault==4)f.path=Execution::S3ThresholdWake;
            if(fault==20)g_powerLifecycle=PowerLifecycle::Ready;
            if(fault==21)g_sgLastKernel507EventFileTime=301;
            if(fault==22)g_sgLastKernel506EventFileTime=301;
            if(fault==23)f.activeEntry=199;
            if(fault==24)testNotificationSequence=dispatchSequence=0;
            if(fault==25)g_powerLifecycle=PowerLifecycle::Resuming;
            if(fault==5)f.verifiedPlatform=false;
            if(fault==6)f.onBattery=false;
            if(fault==7)f.quiet=false;
            auto signal=first;
            signal.utc100ns=999990;
            signal.capacity=episode.lowExclusive()-1;
            auto sample=signal;
            ++sample.utc100ns;
            mockIntent.clear();mockIntentFault=fault<=3?fault:0;
            const auto prior=mockHibernateCalls;
            testTerminalAllowed=true;testTerminalAccept=true;
            Window worker(first,pct);
            if(fault==35||fault==36)++signal.capacity;
            unsigned readCount=0;
            auto deliver=[&]{
              const auto order=WaitOrder::bind(f,dispatchSequence,episode.lowExclusive());
              auto delivery=WaitDelivery::collect(order,worker,[&]{return fault!=37||!readCount;},
                [&](Units threshold){
                    if(threshold!=order.low)throw 1;
                    if(fault==44)++f.executionId;
                    if(fault==45){++f.activeEntry;g_sgLastKernel506EventFileTime=f.activeEntry;}
                    if(fault==46){f.path=Execution::S3ThresholdWake;capability.AoAc=FALSE;capability.SystemS3=TRUE;g_powerLifecycle=PowerLifecycle::Resuming;}
                    if(fault==47)++f.ticket.serial;
                    if(fault==48)++f.episode;
                    if(fault==49)++f.sourceRevision;
                    if(fault==50)throw 1;
                    return signal;
                },[&]{
                ++readCount;
                if(fault==38)throw 1;
                if((fault==35||fault==36)&&readCount==2)++sample.utc100ns;
                if(fault==8)owner.confirmedUserWake();
                return sample;
              });
              auto& batch=delivery.readings;
              if(fault==51)++delivery.order.low;
              if(fault==52)capability.SystemS3=TRUE;
              if(fault==36)batch.third={};
              if(fault==39)batch.result=Observation::Below;
              if(fault==40)batch.second.tag++;
              if(fault==41)batch.third=batch.second;
              if(fault==42)g_powerLifecycle=PowerLifecycle::Ready;
              if(fault==43)++testNotificationSequence;
              return sgCompleteDrainWait(episode,owner,delivery,[&]{
                  if(fault==53&&!mockIntent.empty())capability.SystemS3=TRUE;
                  if(fault==34&&!mockIntent.empty())g_sgKernelCycles.reset();
                  if(fault==26&&!mockIntent.empty())g_sgLastKernel507EventFileTime=302;
                  return f;
              });
            };
            if(fault>=27&&fault<=34){
                using namespace ymcc::sleeppower;
                if(fault!=31){
                    auto saved=signal;
                    signal.capacity=first.capacity;signal.utc100ns=400;sample=signal;sample.utc100ns++;
                    f.now=500;
                    check(deliver()==TerminalResult::NotEligible&&episode.record().activeEntry==300,"bind first DC segment");
                    signal=saved;sample=signal;++sample.utc100ns;f.now=1000000;
                }
                KernelCycleSample start{300,7,1},split{800300,7,55},next{800400,7,55};
                start.identity.boot=next.identity.boot=split.identity.boot=1;
                start.identity.scenarioV2=split.identity.scenarioV2=42;
                next.identity.scenarioV2=split.identity.exitScenario=45;
                split.continuing=true;split.sleepUs=70000;split.sessionUs=80000;
                if(fault==28)split.reason=next.reason=briefSleepSegmentReason;
                if(fault==29)next.generation=8;
                if(fault==32)++ymcc::powerSource::source.revision;
                if(fault==33)g_sgFailurePadInput=testTick;
                const json proof={{"values",{{"SleepEntered",true},{"SleepDurationInUs",split.sleepUs},
                    {"DurationInUs",split.sessionUs},{"BootId",1ULL},{"ScenarioInstanceIdV2",42ULL},
                    {"ScenarioInstanceId",45ULL},{"IsCsSessionInProgressOnExit",true}}}};
                g_sgKernelCycles.record(506,start);g_sgKernelCycles.record(507,split);
                if(fault!=30)g_sgKernelCycles.observeSleepExit(sgKernelSleepExit(proof,split.at,7,split.reason));
                g_sgKernelCycles.record(506,next);
                g_sgLastKernel507EventFileTime=split.at;g_sgLastKernel506EventFileTime=f.activeEntry=next.at;
            }
            const auto r=deliver();
            const bool called=fault==0||fault==4||fault==27||fault==35;
            if(fault>=35)check(readCount==(fault==50?0u:(fault==35||fault==36)?2u:1u),"independent worker read count");
            check(mockHibernateCalls-prior==unsigned(called)&&calls.empty(),"drain sender is single or vetoed");
            if(called){
                const auto saved=json::parse(mockIntent);
                check(r==TerminalResult::AcceptedPending&&saved.at("cause")=="drain-reached"&&
                    saved.at("confirmedMWh")==sample.capacity&&saved.at("overshootMWh")==0&&
                    saved.at("activeEntry100ns")==(fault==27?"800400":"300")&&saved.at("firstPositive100ns")==(fault==35?"999991":"999990")&&
                    saved.at("firstPositiveMWh")==sample.capacity&&
                    saved.at("phase")=="prepared-only"&&saved.at("actualStateConfirmed")==false&&
                    saved.at("replayAllowed")==false&&saved.at("percent")==pct,"full DC journal, no success claim");
            }else if(fault<=3)check(r==TerminalResult::JournalFailed,"missing durable DC journal veto");
            check(deliver()==TerminalResult::NotEligible&&mockHibernateCalls-prior==unsigned(called),
                  "no second charge from repeated DC message");
            testTerminalAllowed=false;mockIntentFault=0;
        }

        testNotificationSequence=0;g_sgLastKernel506EventFileTime=0;g_sgLastKernel507EventFileTime=0;
        g_sgDrainEnabledSince=0;
        for(unsigned fault=0;fault<14;++fault){
            reset(true,false,true);
            capability.HiberFileType=HIBERFILE_TYPE_FULL;
            Budget owner{3};
            check(owner.consume()&&owner.consume(),"ordinary precharges");
            TerminalEvidence initial{owner.ticket(100,7,18),TerminalCause::EntryRejected,true,true,true,true,true};
            if(fault==1)capability.HiberFileType=HIBERFILE_TYPE_REDUCED;
            if(fault==2)capability.HiberFilePresent=FALSE;
            if(fault==3)capability.SystemS4=FALSE;
            if(fault==4)failCapabilitiesAt=2;
            if(fault==5){privilegeOk=false;privilegeError=ERROR_NOT_ALL_ASSIGNED;}
            if(fault==6)initial.enabled=false;
            const auto before=mockHibernateCalls;
            unsigned recorded=0;
            testTerminalAllowed=true;testTerminalAccept=fault==0;
            auto result=sgSendTerminalHibernate(owner,initial,[&]{
                auto e=initial;
                if(fault==12&&capabilityReads==2)++SgSystemSleepRequestResult::latestCallSerial;
                if(fault==13&&capabilityReads==2)g_sgAutomaticSleepTarget.store(Mode::ModernStandby);
                if(fault==7&&capabilityReads==2)e.quiet=false;
                if(fault==8&&recorded)e.noPendingTransition=false;
                if(fault==9&&privilegeCalls)++e.ticket.publication;
                return e;
            },[&](const auto&){++recorded;return fault!=10;});
            testTerminalAllowed=false;
            const bool invoked=fault==0||fault==11;
            check(mockHibernateCalls-before==unsigned(invoked)&&calls.empty(),"no fallback or S4 on veto");
            check(facts.back().first=="sleep-terminal-hibernate-result"&&facts.back().second.at("apiCalled")==invoked&&
                facts.back().second.at("actualStateConfirmed")==false,"S4 result is never residency");
            check(g_sgAutomaticSleepTarget.load()==(fault==0?Mode::Hibernate:fault==13?Mode::ModernStandby:Mode::None),
                "preserve successor target; retain only accepted terminal");
            if(invoked)check(recorded==1&&!owner.available()&&result==(fault==0?TerminalResult::AcceptedPending:
                TerminalResult::Rejected),"S4 single use pending or rejected");
        }
        for(unsigned fault=0;fault<8;++fault){
            reset();
            Budget b{3};b.consume();b.consume();
            TerminalEvidence e{b.ticket(100,7,18),TerminalCause::EntryRejected,true,true,true,true,true};
            const auto serial=++SgSystemSleepRequestResult::latestCallSerial;
            mockIntent.clear();mockIntentFault=fault;
            if(fault==4)e.quiet=false;
            if(fault==5)++SgSystemSleepRequestResult::latestCallSerial;
            if(fault==6)e.cause=TerminalCause::DrainReached;
            if(fault==7)testClock=30000000;
            check(sgPersistTerminalIntent(e,serial,200)==(fault==0),"durable journal failure veto");
            if(!fault){
                const auto saved=json::parse(mockIntent);
                check(saved.at("phase")=="prepared-only"&&saved.at("replayAllowed")==false&&
                    saved.at("actualStateConfirmed")==false&&saved.at("ordinarySerial")==std::to_string(serial),
                    "prepared is not dispatched and cannot authorize replay");
            }
            check(calls.empty()&&b.requests()==2,"journal alone never charges or sends");
        }
        mockIntentFault=0;
        for(unsigned fault=0;fault<=10;++fault){
            reset(true,false,true);
            capability.HiberFileType=HIBERFILE_TYPE_FULL;
            modern={false,fault==1?DWORD(0):DWORD(ERROR_GEN_FAILURE)};
            const auto ordinary=sgRequestSystemSleep(Mode::ModernStandby,Mode::ModernStandby);
            const auto count=mockHibernateCalls;
            Budget b{3};b.consume();b.consume();
            const auto ticket=b.ticket(100,testGeneration,9);
            mockIntent.clear();mockIntentFault=fault==2?1:fault==3?2:0;
            if(fault==4)++SgSystemSleepRequestResult::latestCallSerial;
            if(fault==5)testClock+=20000001;
            if(fault==6)capability.HiberFileType=HIBERFILE_TYPE_REDUCED;
            if(fault==7){privilegeOk=false;privilegeError=ERROR_ACCESS_DENIED;}
            testTerminalAllowed=testTerminalAccept=true;
            const auto decision=sgTryRejectedSleepTerminal(b,ordinary,Mode::ModernStandby,testNotificationSequence,ticket,[&]{
                TerminalEvidence now{ticket,TerminalCause::EntryRejected,true,true,true,true};
                if(!mockIntent.empty()){
                    if(fault==8)now.quiet=false;
                    if(fault==9)++now.ticket.publication;
                    if(fault==10)b.confirmedUserWake();
                }
                return now;
            });
            testTerminalAllowed=false;
            check(mockHibernateCalls==count+unsigned(!fault)&&calls.size()==1,"bound rejection through write-ahead journal");
            check((decision==TerminalResult::AcceptedPending)==!fault,"late changes must cancel the terminal adapter");
            if(!fault)check(!mockIntent.empty()&&b.requests()==3,"confirmed journal before final charge");
        }
        mockIntentFault=0;
        for(unsigned fault=0;fault<17;++fault){
            reset(true,false,true);
            testClock=1000000;testTick=10000;
            g_sgFailureS4Since=100;g_sgFailurePadInput=0;mockTerminalInput=1;g_idleSessionDisplayState=0;
            g_sgAutomaticSleepBudget.confirmedUserWake();
            check(g_sgAutomaticSleepBudget.consume()&&g_sgAutomaticSleepBudget.consume(),"bound final slot");
            const auto intent=g_sgLastPowerButtonSleepIntentFileTime.load();
            const auto t=g_sgAutomaticSleepBudget.ticket(intent,testGeneration,100);
            const auto source=sgFailureSupplyRevision();
            capability.HiberFileType=HIBERFILE_TYPE_FULL;
            modern={false,ERROR_GEN_FAILURE};
            const auto req=sgRequestSystemSleep(Mode::ModernStandby,Mode::ModernStandby);
            mockIntent.clear();
            if(fault==1)g_sgFailureS4Since=0;
            if(fault==2)g_sgFailureS4Since=101;
            if(fault==3)mockTerminalInput=9999;
            if(fault==4)g_sgFailurePadInput=9999;
            if(fault==5)g_idleSessionDisplayState=1;
            if(fault==6)g_sgLastPowerButtonWakeEventFileTime=intent;
            if(fault==7)++ymcc::powerSource::source.revision;
            if(fault==8)fixtureButtonMode=SgSleepMode::S4;
            if(fault==9)capability.AoAc=FALSE;
            if(fault==10)g_sgClosedSleepIntentFileTime=intent;
            if(fault==11)mockTerminalInput=0;
            const auto before=mockHibernateCalls;
            testTerminalAllowed=testTerminalAccept=true;
            const auto result=sgFailureAfterRejection(req,t,testNotificationSequence,source,
                fault==12?SgRetryKind::UnexpectedWake:SgRetryKind::EntryFailure,[&]{
                    if(fault==15||(fault==16&&!mockIntent.empty()))capability.SystemS3=TRUE;
                    if(!mockIntent.empty()&&fault==13)g_sgFailurePadInput=9999;
                    return fault!=14||mockIntent.empty();
                });
            testTerminalAllowed=false;
            check(mockHibernateCalls==before+unsigned(!fault)&&
                (result==TerminalResult::AcceptedPending)==!fault,"live admission validates supply, button, input and late owner");
        }
        g_sgAutomaticSleepBudget.confirmedUserWake();
        g_sgFailureS4Since=0;
        Budget race{3};
        auto before=race.ticket(100,1,1);
        race.confirmedOriginalUserWake(1000);
        check(!race.consumeTerminal(TerminalCause::DrainReached,before,before),"same serial after manual wake still stale");
        for(const auto invalid:{race.ticket(0,1,1),race.ticket(100,0,1),race.ticket(100,1,0)})
            check(!race.consumeTerminal(TerminalCause::DrainReached,invalid,invalid),"missing terminal identity");
        auto fresh=race.ticket(200,1,1);
        check(race.consumeTerminal(TerminalCause::DrainReached,fresh,fresh),"new intent on battery");
        race.confirmedOriginalUserWake(1000);
        check(!race.available(),"redelivered wake cannot reopen terminal allowance");
        race.confirmedRetryWake(1010,before.serial);
        check(!race.available(),"late retry receipt cannot reopen terminal allowance");
        race.confirmedOriginalUserWake(1020);
        check(race.available()&&race.terminalCause()==TerminalCause::None,"new confirmed wake releases terminal");
        for(auto cause:{TerminalCause::EntryRejected,TerminalCause::DrainReached}){
            for(unsigned used=0;used<=3;++used){
                Budget b{3};
                for(unsigned i=0;i<used;++i)check(b.consume(),"ordinary charge");
                const auto t=b.ticket(100,2,3);
                for(auto wrong:{b.ticket(101,2,3),b.ticket(100,3,3),b.ticket(100,2,4)})
                    check(!b.consumeTerminal(cause,t,wrong),"intent, generation or publication changed");
                check(!b.consumeTerminal(TerminalCause::None,t,t)&&b.requests()==used,"missing cause cannot charge");
                const bool ok=used<3&&(used||cause==TerminalCause::DrainReached);
                check(b.consumeTerminal(cause,t,t)==ok,"shared terminal allowance");
                if(ok){
                    const auto newer=b.ticket(100,2,3);
                    check(!b.consumeTerminal(TerminalCause::DrainReached,newer,newer)&&
                          !b.consumeTerminal(TerminalCause::EntryRejected,newer,newer)&&!b.consume()&&
                          b.requests()==used+1&&b.terminalCause()==cause,"no second cause or ordinary retry");
                }
                b.confirmedUserWake();
                check(!b.consumeTerminal(cause,t,t)&&b.available()&&b.requests()==0,"wake retires even uncharged battery ticket");
                const auto old=b.ticket(200,3,4);
                check(b.consume()&&!b.consumeTerminal(cause,old,old),"newer request invalidates old ticket");
            }
        }
    }
    for(unsigned p=0;p<=64;++p){
        const auto word=ymcc::sleepdrain::stamp(1024,p);
        check(!ymcc::sleepdrain::historical(word,1088),"never backdate a budget revision");
        check(ymcc::sleepdrain::historical(word,1089)==(p>=5&&p<=50?p:0),"historical budget range");
    }
    check(!ymcc::sleepdrain::stamp(UINT64_MAX,10)&&!ymcc::sleepdrain::stamp(0,10),"invalid publication time");
    for(unsigned percent=5;percent<=50;++percent)
        check(ymcc::sleepdrain::readPreset(json{{"drainBudgetPercent",percent}},0)==percent,"integer budget preset");
    for(const auto& bad:json::array({nullptr,true,-1,4,51,10.5,"10",4294967306ULL,18446744073709551615ULL})){
        const json config={{"drainBudgetPercent",bad}};
        check(ymcc::sleepdrain::readPreset(config)==10&&ymcc::sleepdrain::readPreset(config,0)==0,"reject malformed preset");
    }
    check(ymcc::sleepdrain::readPreset(json::object())==10,"legacy default budget");
    check(std::string(ymcc::sleeprequest::api(Mode::ModernStandby))=="SetSuspendState","generic modern API is direct suspend");
    {unsigned invoked=0;const auto result=ymcc::sleeprequest::request(ymcc::sleeprequest::Capabilities{true,false,false,true,0},[&](Mode){++invoked;return ymcc::sleeprequest::Reply{ymcc::sleeprequest::Outcome::Accepted,0};});
     const char* name="generic default excludes Hibernate";
     ++scenarios;selectedCases.push_back(name);check(invoked==0 && result.target==Mode::None,"generic default excludes Hibernate even when hardware supports it");
     outcomes.push_back({{"name",name},{"calls",json::array()},{"target",ymcc::sleeprequest::name(result.target)}});}
    {
        using namespace ymcc::sleeprepair;
        constexpr std::uint64_t at=134428596769128293ULL;
        const json rejected={{"request",at},{"status","rejected"}};
        std::vector<json> rows{rejected,{{"request",at+1},{"status","rejected"}}};
        check(!bindTerminalReceipt(rows,at,TerminalResult::NotEligible)&&
              !bindTerminalReceipt(rows,at-1,TerminalResult::AcceptedPending),"no prepared or nearby S4 receipt");
        check(bindTerminalReceipt(rows,at,TerminalResult::AcceptedPending)&&
              rows[0].at("terminalStatus")=="accepted-pending-confirmation"&&!rows[1].contains("terminalStatus"),
              "exact rejected request only, not proof of S4");
        check(!bindTerminalReceipt(rows,at,TerminalResult::Rejected),"immutable terminal result");
        rows={rejected,rejected};
        check(!bindTerminalReceipt(rows,at,TerminalResult::Canceled),"ambiguous dispatch denied");
        rows={{{"request",at},{"status","entered"}}};
        check(!bindTerminalReceipt(rows,at,TerminalResult::Rejected),"never mark successful sleep");
    }
    // SD 2026-12-27, writer 48396. Replay first observed PBT 4 and both
    // return clocks. Serial/source/profile are modeled, NOT proof of consent.
    for(bool automatic:{false,true}){
        ymcc::deckS3::Cycle c{168299267,1,automatic?6ULL:5ULL,1,213971546,134427286889328914ULL,
            automatic?337293421ULL:337293250ULL,automatic?134428520108094580ULL:134428520106323694ULL,
            134427286938783152ULL,2,1};
        check(c.candidate(),"34h must not require a special profile");
        c.preference=3;
        check(c.candidate(),"A newer enabled revision keeps the same time rules");
        auto wrong=c;wrong.resumeTime=c.original107;
        check(!wrong.candidate(),"107 stamped near entry is not a return clock");
        check(!c.quiet(c.resumeTick+ymcc::deckS3::graceMs,static_cast<unsigned>(c.resumeTick),0),
              "recent input excludes extended resleep");
    }
    // JUPITER 2026-12-22: the window duplicated suspend and 18 came
    // after 7. The original 107 clock is near entry, not time of return.
    {
        const ymcc::deckS3::Cycle deck{26048,1,6,2,2207156,134420042514616079ULL,
            347808421,134423498527209404ULL,134420042519080264ULL,2,1};
        const auto due=deck.resumeTick+ymcc::deckS3::graceMs;
        check(deck.candidate()&&deck.quiet(due,2205000,0),"Deck 96h shelf signal expected");
        check(!deck.quiet(due,347807780,0)&&!deck.quiet(due,2205000,347807780)&&
              !deck.quiet(due+5001,2205000,0),"Deck input and late timer must revoke");
        auto bad=deck;bad.resumeTime-=100000000ULL;
        check(!bad.candidate(),"Deck wall clock alone is insufficient");
        for(const auto duration:{1000ULL,60000ULL,3600000ULL,86399999ULL,86400000ULL,345594999ULL,345605001ULL,604800000ULL}){
            bad=deck;bad.resumeTick=bad.suspendTick+duration;bad.resumeTime=bad.suspendTime+duration*10000;
            check(bad.candidate(),"Live S3 must not have an hours-based threshold");
        }
        bad=deck;bad.original107=0;check(!bad.candidate(),"Missing 107 must not count");
        // JUPITER 48396, seq 2 -> 6: 107 was stamped near entry; use receipt clocks.
        ymcc::deckS3::Cycle field{168299267,1,6,2,213974265,134427286916539932ULL,
            337293421,134428520108094580ULL,134427286938783152ULL,2,1};
        check(field.candidate(),"Deck 34h cycle is eligible for idle checks");
        field.preference=ymcc::deckS3::publish(field.preference,false,false);
        check(!(field.preference&1),"Disable revokes S3 repair");
        field.preference=ymcc::deckS3::publish(field.preference,true,false);
        check(field.preference==3,"An off/on sequence invalidates any earlier pending timer");
        const auto deadline=field.resumeTick+ymcc::deckS3::graceMs;
        check(field.candidate()&&field.quiet(deadline,213962000,0),"Deck must admit quiet 34h S3");
        check(!field.quiet(deadline,213962000,337306995)&&!field.quiet(deadline,337311203,0),
              "Deck field controller or tray activity must take over");
        field.resumeTime=field.suspendTime+(field.resumeTick-field.suspendTick+2000)*10000;
        check(field.candidate(),"Deck clock agreement includes the 2000ms boundary");
        field.resumeTime+=10000;
        check(!field.candidate(),"Deck extended range still requires dual clock agreement");
        // The 23:54 export contains the previous writer's two-hour cycle.
        field={168299268,2,12,8,337420593,134428521379781516ULL,
               345350390,134428600677803188ULL,134428521390885162ULL,2,1};
        check(field.candidate(),"Deck 2h12m live S3 must not need a duration option");
        field.resumeTick=field.suspendTick;check(!field.candidate(),"Non-advancing boot clock");
        field.resumeTick=345350390;field.resumeTime=field.suspendTime;
        check(!field.candidate(),"Non-advancing wall clock");
        field.resumeTime=134428600677803188ULL;field.original107=0;
        check(!field.candidate(),"Short protection needs live S3 evidence");
    }
    // S3 shelf repair reuses the real sender, but cannot borrow S0's stage
    // permission, fall back to S4, or outrun a last-moment interaction.
    for(unsigned variant=0;variant<5;++variant){
        reset(false,true,true);
        g_sgRetryInProgress=false;g_sgTask.retryKind=SgRetryKind::None;
        g_powerLifecycle=PowerLifecycle::Ready;stagedPermission=false;
        unsigned finalChecks=0;
        const auto current=[&](bool dispatch){
            if(dispatch)++finalChecks;
            return variant!=1 && (variant!=2||finalChecks<2);
        };
        if(variant==4)sleepReply={false,ERROR_NOT_SUPPORTED};
        const auto result=sgRequestSystemSleep(variant==3?Mode::ModernStandby:Mode::Sleep,Mode::Sleep,true,
            nullptr,0,0,0,nullptr,nullptr,nullptr,current);
        const auto name="Steam Deck S3 shelf sender / "+std::to_string(variant);
        check(calls.size()==((variant==0||variant==4)?1u:0u)&&result.accepted==(variant==0),name.c_str());
        check(calls.empty()||(calls.front()==Mode::Sleep&&finalChecks==2),"S3-only route without downgrade");
        ++scenarios;selectedCases.push_back(name);outcomes.push_back({{"name",name},{"apiCalled",!calls.empty()}});
    }
    for(unsigned mask=0;mask<16;++mask){
        const bool ms=(mask&1)!=0,ordinary=(mask&2)!=0,hib=(mask&4)!=0,isKnown=(mask&8)!=0;
        reset(ms,ordinary,hib);testCapsKnown=isKnown;
        const auto expected=!isKnown ? Mode::None : ms ? Mode::ModernStandby : ordinary ? Mode::Sleep : Mode::None;
        run("capability priority matrix / "+std::to_string(mask),expected==Mode::None ? std::vector<Mode>{} : std::vector<Mode>{expected},expected!=Mode::None,expected,
            !isKnown ? ERROR_ACCESS_DENIED : expected==Mode::None ? ERROR_NOT_SUPPORTED : 0);
    }
    for(unsigned state=1;state<=3;++state){
        reset(false,false);if(state==1)capability.SystemS1=TRUE;else if(state==2)capability.SystemS2=TRUE;else capability.SystemS3=TRUE;
        if(state==3)run("S3 directly requests triple FALSE",{Mode::Sleep},true,Mode::Sleep); else run("reject S"+std::to_string(state)+" without S3",{},false,Mode::None,ERROR_NOT_SUPPORTED);
    }
    reset(true,false,false);run("AoAc-only platform directly requests triple FALSE",{Mode::ModernStandby},true,Mode::ModernStandby);
    reset();validWindow=false;g_hwnd=nullptr;run("modern direct request needs no window or monitor-off substitute",{Mode::ModernStandby},true,Mode::ModernStandby);g_hwnd=reinterpret_cast<HWND>(1);
    reset();testCapsKnown=false;g_sgAutomaticSleepTarget=Mode::ModernStandby;run("unissued selection preserves prior accepted target",{},false,Mode::None,ERROR_ACCESS_DENIED);
    reset();run("modern accepted stops all downgrade",{Mode::ModernStandby},true,Mode::ModernStandby);check(privilegeCalls==1,"modern requires shutdown privilege");
    reset();modern={false,ERROR_NOT_SUPPORTED};run("unsupported AoAc never resends identical API",{Mode::ModernStandby},false,Mode::None,ERROR_NOT_SUPPORTED);check(privilegeCalls==1,"single privilege preparation");
    reset(true,false,true);modern={false,ERROR_NOT_SUPPORTED};run("absent ordinary capability never falls through to S4",{Mode::ModernStandby},false,Mode::None,ERROR_NOT_SUPPORTED);
    for(const auto code:{ERROR_INVALID_FUNCTION,ERROR_CALL_NOT_IMPLEMENTED}){
        reset();modern={false,static_cast<DWORD>(code)};run("operation unsupported cannot change platform / "+std::to_string(code),{Mode::ModernStandby},false,Mode::None,ERROR_NOT_SUPPORTED);
    }
    for(const auto mode:{Mode::ModernStandby,Mode::Sleep}){
        for(const auto code:{ERROR_ACCESS_DENIED,ERROR_TIMEOUT,ERROR_INVALID_PARAMETER,ERROR_GEN_FAILURE,ERROR_PRIVILEGE_NOT_HELD,ERROR_CANCELLED,ERROR_SUCCESS}){
            reset(mode==Mode::ModernStandby);(mode==Mode::ModernStandby ? modern : sleepReply)={false,static_cast<DWORD>(code)};
            run("non-unsupported error stops downgrade / "+std::string(ymcc::sleeprequest::name(mode))+" / "+std::to_string(code),{mode},false,mode,code ? code : ERROR_GEN_FAILURE);
        }
        for(const auto code:{ERROR_NOT_ALL_ASSIGNED,ERROR_ACCESS_DENIED,ERROR_CALL_NOT_IMPLEMENTED}){
            reset(mode==Mode::ModernStandby);privilegeOk=false;privilegeError=code;
            run("privilege failure never downgrades / "+std::string(ymcc::sleeprequest::name(mode))+" / "+std::to_string(code),{},false,mode,code);
        }
        for(const bool openFailure:{false,true}){
            reset(mode==Mode::ModernStandby);tokenOpenOk=!openFailure;privilegeLookupOk=openFailure;privilegeError=ERROR_CALL_NOT_IMPLEMENTED;
            run("unsupported prerequisite never downgrades / "+std::string(ymcc::sleeprequest::name(mode))+(openFailure ? " / token" : " / lookup"),{},false,mode,ERROR_CALL_NOT_IMPLEMENTED);
        }
    }
    reset();g_sgLastPowerButtonWakeEventFileTime=sgNowFileTime();run("confirmed wake cancels before first call",{},false,Mode::ModernStandby,ERROR_CANCELLED);
    reset();modern={false,ERROR_NOT_SUPPORTED};wakeAfterModern=true;run("no redispatch after confirmed wake",{Mode::ModernStandby},false,Mode::None,ERROR_NOT_SUPPORTED);
    reset();selectRetryKind(SgRetryKind::UnexpectedWake);fixtureButtonMode=SgSleepMode::S4;
    run("unexpected wake with hibernate button action vetoes",{},false,Mode::ModernStandby,ERROR_CANCELLED);
    reset();selectRetryKind(SgRetryKind::UnexpectedWake);modern={false,ERROR_NOT_SUPPORTED};fixtureButtonModeAfterModern=SgSleepMode::Unknown;
    run("no redispatch when button becomes unknown",{Mode::ModernStandby},false,Mode::None,ERROR_NOT_SUPPORTED);
    reset();modern={false,ERROR_NOT_SUPPORTED};generationAfterModern=true;run("no redispatch after generation change",{Mode::ModernStandby},false,Mode::None,ERROR_NOT_SUPPORTED);
    for(auto mode:{Mode::ModernStandby,Mode::Sleep}){
        for(DWORD error:{ERROR_SUCCESS,ERROR_GEN_FAILURE,ERROR_ACCESS_DENIED,ERROR_TIMEOUT,ERROR_PRIVILEGE_NOT_HELD}){
            reset(mode==Mode::ModernStandby,true);
            testNotificationSequence=12;
            ymcc::sleeppower::SharedPowerV1 power;
            check(ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,power),"prepared failure evidence");
            modern=sleepReply={false,error};
            const auto intent=g_sgLastPowerButtonSleepIntentFileTime.load();
            run("bound rejection evidence "+std::to_string(error)+" / "+ymcc::sleeprequest::name(mode),
                {mode},false,mode,error?error:ERROR_GEN_FAILURE,mode,mode,false,&power,testGeneration,testNotificationSequence,intent);
            const auto& log=facts.back().second;
            check(log.at("s4Requested")==false&&log.at("s4FailureEvidence")==
                (error==ERROR_GEN_FAILURE?"raw-ordinary-rejection":error?"other-error":"missing-win32-error"),
                "raw error classification on bound sender must never issue S4");
        }
    }
    for(unsigned v=0;v<6;++v){
        reset(true,false,true);
        capability.HiberFileType=v==1?HIBERFILE_TYPE_REDUCED:v==2?255:HIBERFILE_TYPE_FULL;
        if(v==3)capability.SystemS4=FALSE;
        if(v==4)capability.HiberFilePresent=FALSE;
        if(v==5)testCapsKnown=false;
        const auto result=sgRequestSystemSleep(Mode::ModernStandby,Mode::ModernStandby);
        const auto it=std::find_if(facts.begin(),facts.end(),[](const auto& f){return f.first=="sleep-request-route";});
        check(it!=facts.end()&&it->second.at("fullS4Available")==((v==2||v==5)?json(nullptr):json(v==0)),
              "report full, reduced, absent and unknown hibernation file independently");
        check(result.accepted==(v!=5)&&calls.size()==unsigned(v!=5),"full file cannot change ordinary request");
    }
    for(const auto boundary:{0,1,2,3,4,5,6}){
        reset();
        testNotificationSequence=12;
        ymcc::sleeppower::SharedPowerV1 preparation;
        check(ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,preparation),"preparation read is coherent and known");
        const bool same=boundary==0;
        const auto originalGeneration=testGeneration-(boundary==1);
        const auto originalNotification=testNotificationSequence-(boundary==2);
        const auto originalIntent=g_sgLastPowerButtonSleepIntentFileTime.load();
        if(boundary==5)g_sgLastPowerButtonSleepIntentFileTime=originalIntent+1;
        if(boundary==3)++testGeneration;
        if(boundary==4)++testNotificationSequence;
        run(same ? "original retry scope sends" : boundary==1 ? "new generation during retry preparation vetoes" :
            boundary==2 ? "new notification during retry preparation vetoes" : boundary==3 ? "generation changed after matching retry preparation" :
            boundary==4 ? "notification changed after matching retry preparation" :
            boundary==5 ? "new intent without generation or notification change cannot be borrowed" :
            "no admitted intent cannot borrow current intent",same ? std::vector<Mode>{Mode::ModernStandby}:std::vector<Mode>{},
            same,Mode::ModernStandby,same ? ERROR_SUCCESS:ERROR_CANCELLED,Mode::ModernStandby,Mode::Sleep,false,
            &preparation,originalGeneration,originalNotification,boundary==6 ? 0 : originalIntent);
        if(!same)check(privilegeCalls==0,"superseded retry is rejected before acquiring privilege");
    }
    testNotificationSequence=0;
    reset(false,false,true);capability.HiberFilePresent=FALSE;run("missing hiberfile never enables it",{},false,Mode::None,ERROR_NOT_SUPPORTED);
    reset();modern=sleepReply={false,ERROR_NOT_SUPPORTED};run("all permitted calls explicitly unsupported",{Mode::ModernStandby},false,Mode::None,ERROR_NOT_SUPPORTED);
    reset();modern=sleepReply={false,ERROR_NOT_SUPPORTED};run("staged unsupported cannot fall through to S4",{Mode::ModernStandby},false,Mode::None,ERROR_NOT_SUPPORTED,Mode::ModernStandby,Mode::Sleep,true);
    for(const bool staged:{false,true}){
        reset();run(staged ? "staged explicit Hibernate is refused" : "explicit Hibernate is refused",{},false,Mode::None,ERROR_NOT_SUPPORTED,Mode::Hibernate,Mode::Hibernate,staged);
        check(privilegeCalls==0,"rejected Hibernate never prepares a real dispatch");
        reset();modern=sleepReply={false,ERROR_NOT_SUPPORTED};run(staged ? "staged widened range cannot invoke Hibernate" : "widened range cannot invoke Hibernate",{Mode::ModernStandby},false,Mode::None,ERROR_NOT_SUPPORTED,Mode::ModernStandby,Mode::Hibernate,staged);
    }
    reset();stagedPermission=false;run("staged cancellation before helper start wins",{},false,Mode::ModernStandby,ERROR_CANCELLED,Mode::ModernStandby,Mode::Sleep,true);
    for(const auto mode:{Mode::ModernStandby,Mode::Sleep}){
        reset(mode==Mode::ModernStandby);cancelDuringPrivilege=true;run("staged cancellation during privilege / "+std::string(ymcc::sleeprequest::name(mode)),{},false,mode,ERROR_CANCELLED,mode,mode,true);
    }
    reset();g_sgLastPowerButtonSleepIntentFileTime=sgNowFileTime()-20000;g_sgLastPowerButtonWakeEventFileTime=sgNowFileTime()-10000;
    run("confirmed current-cycle wake before helper start cancels",{},false,Mode::ModernStandby,ERROR_CANCELLED);
    for(const bool retired : {false,true}){
        reset();
        ymcc::sleeppower::KernelCycleSample exit;
        exit.at=g_sgLastPowerButtonSleepIntentFileTime.load()-(retired ? 0 : 1);
        exit.generation=testGeneration;exit.reason=-1;
        g_sgKernelCycles.record(507,exit);
        run(retired ? "unclassified 507 at retry intent vetoes entry-failure send" : "older unclassified 507 does not veto entry-failure send",
            retired ? std::vector<Mode>{} : std::vector<Mode>{Mode::ModernStandby},!retired,Mode::ModernStandby,retired ? ERROR_CANCELLED : ERROR_SUCCESS);
    }
    reset();g_sgRetryEntryFailure=false;run("disabled entry feature cannot invoke request",{},false,Mode::ModernStandby,ERROR_CANCELLED);
    reset();g_sgRetryEntryFailure=false;selectRetryKind(SgRetryKind::UnexpectedWake);run("entry feature off preserves independent unexpected wake",{Mode::ModernStandby},true,Mode::ModernStandby);
    reset();g_sgRetryEntryFailure=false;run("staged permission retains its own owner checks",{Mode::ModernStandby},true,Mode::ModernStandby,0,Mode::ModernStandby,Mode::Sleep,true);
    reset();wakeDuringCapabilities=true;run("wake during capability read vetoes first call",{},false,Mode::ModernStandby,ERROR_CANCELLED);
    for(const auto mode:{Mode::ModernStandby,Mode::Sleep}){
        reset(mode==Mode::ModernStandby);wakeDuringPrivilege=true;run("wake during privilege vetoes / "+std::string(ymcc::sleeprequest::name(mode)),{},false,mode,ERROR_CANCELLED);
        reset(mode==Mode::ModernStandby);disableDuringPrivilege=true;run("entry option off during privilege vetoes / "+std::string(ymcc::sleeprequest::name(mode)),{},false,mode,ERROR_CANCELLED);
        reset(mode==Mode::ModernStandby);disableDuringPrivilege=true;selectRetryKind(SgRetryKind::UnexpectedWake);run("entry option off during privilege preserves unexpected wake / "+std::string(ymcc::sleeprequest::name(mode)),{mode},true,mode);
        reset(mode==Mode::ModernStandby);selectRetryKind(SgRetryKind::SleepTimeout);g_sgRetrySleepTimeout=false;
        run("other features cannot authorize disabled timeout / "+std::string(ymcc::sleeprequest::name(mode)),{},false,mode,ERROR_CANCELLED);check(timeoutPermissionQueries!=0,"timeout permission boundary is consumed");
        reset(mode==Mode::ModernStandby);selectRetryKind(SgRetryKind::SleepTimeout);g_sgRetryEntryFailure=g_sgResleepEnabled=false;
        run("timeout has independent authorization / "+std::string(ymcc::sleeprequest::name(mode)),{mode},true,mode);check(timeoutPermissionQueries>=2,"timeout permission is rechecked before API");
        reset(mode==Mode::ModernStandby);selectRetryKind(SgRetryKind::SleepTimeout);timeoutDispatchPermitted=false;
        run("timeout policy veto survives enabled option / "+std::string(ymcc::sleeprequest::name(mode)),{},false,mode,ERROR_CANCELLED);
        reset(mode==Mode::ModernStandby);selectRetryKind(SgRetryKind::SleepTimeout);disableTimeoutDuringPrivilege=true;
        run("timeout option off during privilege cancels / "+std::string(ymcc::sleeprequest::name(mode)),{},false,mode,ERROR_CANCELLED);
        reset(mode==Mode::ModernStandby);selectRetryKind(SgRetryKind::SleepTimeout);loseTimeoutPermissionDuringPrivilege=true;
        run("timeout policy withdrawal during privilege cancels / "+std::string(ymcc::sleeprequest::name(mode)),{},false,mode,ERROR_CANCELLED);
        reset(mode==Mode::ModernStandby);selectRetryKind(SgRetryKind::SleepTimeout);notifyDuringFinalTimeoutPermission=true;
        run("notification during final timeout policy read cancels / "+std::string(ymcc::sleeprequest::name(mode)),{},false,mode,ERROR_CANCELLED);
        check(timeoutPermissionQueries==3,"selected final timeout policy read executed");
        notifyDuringFinalTimeoutPermission=false;testNotificationSequence=0;
        reset(mode==Mode::ModernStandby);disableTimeoutDuringPrivilege=true;
        run("timeout option off preserves entry repair / "+std::string(ymcc::sleeprequest::name(mode)),{mode},true,mode);
        reset(mode==Mode::ModernStandby);selectRetryKind(SgRetryKind::UnexpectedWake);disableUnexpectedDuringPrivilege=true;
        run("unexpected wake option off during privilege cancels / "+std::string(ymcc::sleeprequest::name(mode)),{},false,mode,ERROR_CANCELLED);
    }
    for(const bool retirePhase:{false,true}){
        reset();selectRetryKind(SgRetryKind::UnexpectedWake);
        unsigned finalEvidenceReads=0;
        const auto priorWakeCycleCurrent=[&]{
            if(capabilityReads==3 && buttonReads==3){
                ++finalEvidenceReads;
                if(retirePhase)g_powerLifecycle=PowerLifecycle::Resuming;
            }
            return true;
        };
        run(retirePhase?"prior wake evidence overlaps newer shared phase":"unchanged shared phase preserves original wake repair",
            retirePhase?std::vector<Mode>{}:std::vector<Mode>{Mode::ModernStandby},!retirePhase,Mode::ModernStandby,
            retirePhase?ERROR_CANCELLED:ERROR_SUCCESS,Mode::ModernStandby,Mode::ModernStandby,false,nullptr,0,0,0,priorWakeCycleCurrent);
        check(finalEvidenceReads==1,"prior wake evidence runs after the final button read");
    }
    for(unsigned change:{1u,2u,3u}){
        reset();selectRetryKind(SgRetryKind::UnexpectedWake);
        sourceChangeDuringFinalSharedRead=change;
        run("cached source changes during final shared read / "+std::to_string(change),{},false,
            Mode::ModernStandby,ERROR_CANCELLED,Mode::ModernStandby,Mode::ModernStandby);
        check(finalSharedSourceChanges==1 && buttonReads==3,"one final source transition with no additional button probe");
    }
    for (const bool expired:{true,false}) {
        reset();selectRetryKind(SgRetryKind::SleepTimeout);
        timeoutLastDispatch=testClock+1;
        clockAtFinalSharedRead=timeoutLastDispatch+(expired?1:0);
        run(expired?"timeout expires during final shared read":"timeout remains valid through final shared read",
            expired?std::vector<Mode>{}:std::vector<Mode>{Mode::ModernStandby},!expired,Mode::ModernStandby,
            expired?ERROR_CANCELLED:ERROR_SUCCESS,Mode::ModernStandby,Mode::ModernStandby);
        if (!expired) check(facts.back().second.at("attempts").at(0).at("apiCall").at("preflightFileTime")==testClock,
            "timeout send records the fresh preflight clock");
    }
    for (const bool newer:{true,false}) {
        reset();selectRetryKind(SgRetryKind::SleepTimeout);
        classicResumeDuringFinalSharedRead=newer ? timeoutOriginalIntent+1 : timeoutOriginalIntent-1;
        run(newer?"new classic resume during final shared read vetoes timeout":"older classic resume during final shared read preserves timeout",
            newer?std::vector<Mode>{}:std::vector<Mode>{Mode::ModernStandby},!newer,Mode::ModernStandby,
            newer?ERROR_CANCELLED:ERROR_SUCCESS,Mode::ModernStandby,Mode::ModernStandby);
    }
    for(const auto kind:{SgRetryKind::EntryFailure,SgRetryKind::UnexpectedWake,SgRetryKind::SleepTimeout}){
        for(const bool guardOff:{false,true}){
            reset();selectRetryKind(kind);if(guardOff)g_guardEnabled=false;else g_sgRetryInProgress=false;
            run("retry owner withdrawal / "+std::to_string(static_cast<unsigned>(kind))+(guardOff ? " / guard" : " / in-progress"),{},false,Mode::ModernStandby,ERROR_CANCELLED);
        }
    }
    json archived;{std::ifstream input(argv[2]);input>>archived;}
    check(archived.at("kind")=="archived-manual-wake-dispatch-race","manual wake fixture identity");
    reset();testClock=std::stoull(archived.at("requestPreparationFileTime").get<std::string>());selectRetryKind(SgRetryKind::UnexpectedWake);
    g_sgLastPowerButtonSleepIntentFileTime=std::stoull(archived.at("originalIntentFileTime").get<std::string>());
    injectedWakeTime=std::stoull(archived.at("kernelWakeFileTime").get<std::string>());injectWakeAt="capabilities";
    check(g_sgLastPowerButtonSleepIntentFileTime.load()<injectedWakeTime && injectedWakeTime<testClock,"archive original chronology is retained");
    run("G3E archived manual wake before helper original time and callback during preparation",{},false,Mode::ModernStandby,ERROR_CANCELLED);
    check(calls.size()==archived.at("expectedPowerCallsAfterFix").get<unsigned>(),"archived callback evidence cancels automatic sleep");
    // Keep the archived callback ordering, testing every remaining pre-API phase.
    // Window validation and S4 dispatch are explicitly forbidden above.
    for(const auto kind:{SgRetryKind::EntryFailure,SgRetryKind::UnexpectedWake,SgRetryKind::SleepTimeout})
     for(const auto mode:{Mode::ModernStandby,Mode::Sleep})
      for(const auto* point:{"before-helper","capabilities","sleep-request-route","privilege","sleep-request-dispatch"}){
        reset(mode==Mode::ModernStandby);selectRetryKind(kind);g_sgLastPowerButtonSleepIntentFileTime=sgNowFileTime()-20000;
        injectedWakeTime=sgNowFileTime()-10000;injectWakeAt=point;if(injectWakeAt=="before-helper")g_sgLastPowerButtonWakeEventFileTime=injectedWakeTime;
        if(kind==SgRetryKind::SleepTimeout)g_sgLastPowerButtonSleepIntentFileTime=0;
        run("manual wake veto / "+std::to_string(static_cast<unsigned>(kind))+" / "+ymcc::sleeprequest::name(mode)+" / "+point,{},false,mode,ERROR_CANCELLED,mode,mode);
        check(calls.size()==archived.at("expectedPowerCallsAfterFix").get<unsigned>(),"archived manual wake never reaches a power terminal");
      }
    for(const auto mode:{Mode::ModernStandby,Mode::Sleep})
     for(const auto* point:{"before-helper","capabilities","sleep-request-route","privilege","sleep-request-dispatch","source-final-query"}){
        reset(mode==Mode::ModernStandby);stagedOrigin=sgNowFileTime()-20000;injectedWakeTime=sgNowFileTime()-10000;injectWakeAt=point;
        if(injectWakeAt=="before-helper")g_sgLastPowerButtonWakeEventFileTime=injectedWakeTime;
        run("staged manual wake veto / "+std::string(ymcc::sleeprequest::name(mode))+" / "+point,{},false,mode,ERROR_CANCELLED,mode,mode,true);
     }
    for(const auto kind:{SgRetryKind::EntryFailure,SgRetryKind::UnexpectedWake,SgRetryKind::SleepTimeout}){
      reset();selectRetryKind(kind);setRetryIntent(sgNowFileTime()-10000);g_sgLastPowerButtonWakeEventFileTime=sgNowFileTime()-20000;
      run("earlier cycle wake permits fresh user sleep / "+std::to_string(static_cast<unsigned>(kind)),{Mode::ModernStandby},true,Mode::ModernStandby);
      for(const auto mode:{Mode::ModernStandby,Mode::Sleep}){
        const auto suffix=" / "+std::to_string(static_cast<unsigned>(kind))+" / "+ymcc::sleeprequest::name(mode);
        reset(mode==Mode::ModernStandby);selectRetryKind(kind);setRetryIntent(0);
        run("no original intent cannot reach power terminal"+suffix,{},false,mode,ERROR_CANCELLED,mode,mode);
        reset(mode==Mode::ModernStandby);selectRetryKind(kind);setRetryIntent(testClock-10000);
        g_sgLatestUserSleepEntryFileTime=testClock-30000;g_sgLastPowerButtonWakeEventFileTime=testClock-20000;g_sgOriginalPowerButtonWakeFileTime=g_sgLastPowerButtonWakeEventFileTime.load();
        run("collection-time intent cannot hide unretired manually ended sleep"+suffix,{},false,mode,ERROR_CANCELLED,mode,mode);
        reset(mode==Mode::ModernStandby);selectRetryKind(kind);setRetryIntent(testClock-10000);
        g_sgLatestUserSleepEntryFileTime=testClock-30000;g_sgLastPowerButtonWakeEventFileTime=testClock-20000;g_sgOriginalPowerButtonWakeFileTime=g_sgLastPowerButtonWakeEventFileTime.load();g_sgClosedSleepIntentFileTime=testClock-15000;
        run("retired older entry cannot veto fresh user sleep"+suffix,{mode},true,mode,0,mode,mode);
        reset(mode==Mode::ModernStandby);selectRetryKind(kind);setRetryIntent(testClock-10000);
        g_sgLatestUserSleepEntryFileTime=testClock-10000;g_sgLastPowerButtonWakeEventFileTime=testClock-20000;g_sgOriginalPowerButtonWakeFileTime=g_sgLastPowerButtonWakeEventFileTime.load();
        run("newer original entry proves fresh user sleep after prior wake"+suffix,{mode},true,mode,0,mode,mode);
      }
    }
    for(const auto kind:{SgRetryKind::EntryFailure,SgRetryKind::UnexpectedWake,SgRetryKind::SleepTimeout}){
        const auto suffix=" / "+std::to_string(static_cast<unsigned>(kind));
        reset();selectRetryKind(kind);setRetryIntent(testClock-10000);
        g_sgClosedSleepIntentFileTime=timeoutOriginalIntent;
        run("closed original blocks retry even with unchanged shared scope"+suffix,{},false,Mode::ModernStandby,ERROR_CANCELLED,Mode::ModernStandby,Mode::ModernStandby);
        reset();selectRetryKind(kind);setRetryIntent(testClock-10000);closeIntentAt="sleep-request-dispatch";
        run("late closure blocks retry at final dispatch"+suffix,{},false,Mode::ModernStandby,ERROR_CANCELLED,Mode::ModernStandby,Mode::ModernStandby);
        check(g_sgClosedSleepIntentFileTime==timeoutOriginalIntent && closeIntentAt=="sleep-request-dispatch","final dispatch hook closed the same original");
        reset();selectRetryKind(kind);setRetryIntent(testClock-10000);
        g_sgClosedSleepIntentFileTime=timeoutOriginalIntent-1;
        run("closure of older original permits fresh human intent"+suffix,{Mode::ModernStandby},true,Mode::ModernStandby,0,Mode::ModernStandby,Mode::ModernStandby);
    }
    for(const auto mode:{Mode::ModernStandby,Mode::Sleep}){
        reset(mode==Mode::ModernStandby);stagedOrigin=sgNowFileTime()-20000;finalSourceFailAt=1;
        run("lost source at final boundary vetoes staged / "+std::string(ymcc::sleeprequest::name(mode)),{},false,mode,ERROR_CANCELLED,mode,mode,true);
    }
    reset();modern={false,ERROR_NOT_SUPPORTED};finalSourceFailAt=2;stagedOrigin=sgNowFileTime()-20000;
    run("no second staged request for the same API",{Mode::ModernStandby},false,Mode::None,ERROR_NOT_SUPPORTED,Mode::ModernStandby,Mode::Sleep,true);
    reset();finalSourceFailAt=1;run("independent primary request does not query abnormal observation source",{Mode::ModernStandby},true,Mode::ModernStandby);check(finalSourceQueries==0,"non-staged request never queries abnormal source");
    for(const auto kind:{SgRetryKind::EntryFailure,SgRetryKind::UnexpectedWake,SgRetryKind::SleepTimeout}){
        const auto suffix=" / "+std::to_string(static_cast<unsigned>(kind));
        reset();selectRetryKind(kind);
        run("unchanged button after final S0 capability read sends once"+suffix,{Mode::ModernStandby},true,Mode::ModernStandby,0,Mode::ModernStandby,Mode::ModernStandby);
        const auto stableButtonReads=buttonReads;
        check(stableButtonReads==(kind==SgRetryKind::SleepTimeout?2u:3u),"one button recheck after the last capability read");
        check(capabilityReads==3,"unchanged path rechecks capability across the final button-action read");
        for(const auto action:{SgSleepMode::S4,SgSleepMode::Unknown}){
            reset();selectRetryKind(kind);fixtureButtonModeDuringFinalCaps=action;
            run("button changes during final S0 capability read"+suffix+(action==SgSleepMode::S4?" / S4":" / unconfirmed"),
                {},false,Mode::ModernStandby,ERROR_CANCELLED,Mode::ModernStandby,Mode::ModernStandby);
            check(capabilityReads==2 && buttonReads+1==stableButtonReads,"late button-action veto stops before the final capability boundary");
            const auto finalVeto=std::count_if(facts.begin(),facts.end(),[&](const auto& fact){
                return fact.first=="sleep-request-button-action-veto" &&
                    fact.second.value("stage",std::string{})=="final-before-system-sleep" &&
                    fact.second.at("buttonAction")==json(action==SgSleepMode::S4?"hibernate":"non-sleep-or-unknown");
            });
            check(finalVeto==1,"one truthful final button veto fact");
        }
        reset();selectRetryKind(kind);injectWakeAt="final-button-read";injectedWakeTime=testClock-1000;
        run("manual wake during last button read still vetoes"+suffix,{},false,Mode::ModernStandby,ERROR_CANCELLED,Mode::ModernStandby,Mode::ModernStandby);
        check(g_sgLastPowerButtonWakeEventFileTime==injectedWakeTime && capabilityReads==3 && buttonReads==stableButtonReads,
            "human wake was injected during the final probe without another read");
        reset();selectRetryKind(kind);withdrawS0DuringFinalCaps=true;
        run("S0 withdrawn in final capability read still vetoes"+suffix,{},false,Mode::ModernStandby,ERROR_CANCELLED,Mode::ModernStandby,Mode::ModernStandby);
        check(capabilityReads==2,"S0 withdrawal at the first final read vetoes before later probes");
    }
    for(const auto kind:{SgRetryKind::EntryFailure,SgRetryKind::UnexpectedWake,SgRetryKind::SleepTimeout}){
        const auto suffix=" / "+std::to_string(static_cast<unsigned>(kind));
        reset(false);selectRetryKind(kind);withdrawClassicAt=2;
        run("classic route revoked before Windows call"+suffix,{},false,Mode::Sleep,ERROR_CANCELLED);
        check(capabilityReads==2,"classic revocation at the first final read vetoes before later probes");
        const auto classicVeto=[](bool known){
            return std::count_if(facts.begin(),facts.end(),[&](const auto& fact){
                return fact.first=="sleep-request-classic-capability-veto" &&
                    fact.second.at("capabilitiesKnown")==json(known) && fact.second.at("apiCalled")==false &&
                    fact.second.at("traditionalSleepAvailable")== (known?json(false):json(nullptr));
            });
        };
        check(classicVeto(true)==1,"classic capability withdrawal recorded without a call receipt");
        reset(false);selectRetryKind(kind);failCapabilitiesAt=2;
        run("classic capability unreadable before Windows call"+suffix,{},false,Mode::Sleep,ERROR_CANCELLED);
        check(classicVeto(false)==1,"unknown classic capability is not reported as unsupported");
        reset(false);selectRetryKind(kind);fixtureButtonModeDuringFinalCaps=SgSleepMode::S4;
        run("hibernate button action during final classic capability read"+suffix,{},false,Mode::Sleep,ERROR_CANCELLED);
        reset(false);selectRetryKind(kind);injectWakeAt="final-button-read";injectedWakeTime=testClock-1000;
        run("manual wake during classic final button read"+suffix,{},false,Mode::Sleep,ERROR_CANCELLED);
        check(g_sgLastPowerButtonWakeEventFileTime==injectedWakeTime,"classic path honors wake published during last button read");
        reset(false);selectRetryKind(kind);
        run("classic capability current at actual send"+suffix,{Mode::Sleep},true,Mode::Sleep);
        check(capabilityReads==3,"classic route rechecks capability across the final button-action read");
    }
    for(unsigned read:{2u,3u}){
        reset(true,false);addClassicAt=read;
        run("S3 appeared during S0 admission / "+std::to_string(read),{},false,Mode::ModernStandby,ERROR_CANCELLED);
        check(capabilityReads==read,"veto S0 platform change before suspend");
        reset(false,true);addAoAcAt=read;
        run("AoAc appeared during S3 admission / "+std::to_string(read),{},false,Mode::Sleep,ERROR_CANCELLED);
        check(capabilityReads==read,"reject platform change before suspend");
    }
    reset(true,true);run("S3-only caller cannot bypass AoAc priority",{},false,Mode::None,ERROR_NOT_SUPPORTED,Mode::Sleep,Mode::Sleep);
    reset();modern={false,ERROR_NOT_SUPPORTED};withdrawClassicAt=4;
    run("no classic redispatch after unsupported S0",{Mode::ModernStandby},false,Mode::None,ERROR_NOT_SUPPORTED);
    check(capabilityReads==3,"unsupported S0 makes no second platform attempt");
    writeSuccess(argv[1]);return 0;
}catch(const std::exception&e){
    const json failed={{"status","failed"},{"scenarios",scenarios},{"checks",checks},{"selectedCases",selectedCases},{"failure",e.what()},
        {"realSleepCalls",0},{"mockHibernateCalls",mockHibernateCalls},{"mockSuspendCalls",totalSuspendCalls},{"monitorCalls",totalMonitorCalls},{"windowQueries",totalWindowQueries},{"physicalSleepConfirmed",false}};
    if(argc>1){std::ofstream out(argv[1]);out<<failed.dump(2)<<'\n';}
    std::cerr<<"CHECK_FAILED: "<<e.what()<<'\n';return 1;
}}
