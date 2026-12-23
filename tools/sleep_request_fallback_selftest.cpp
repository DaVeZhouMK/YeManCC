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
static ULONGLONG currentPowerGeneration();
#include "production_kernel_veto.inc"
#include <algorithm>
#include <atomic>
#include <cwchar>
#include <fstream>
#include <functional>
#include <iostream>
#include <stdexcept>
#include <vector>
using json=nlohmann::json;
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
static unsigned withdrawClassicAt=0, failCapabilitiesAt=0;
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
static BOOLEAN fakeSetSuspendState(BOOLEAN hibernate,BOOLEAN critical,BOOLEAN disableWake){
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
#include "production_request.inc"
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
    withdrawClassicAt=failCapabilitiesAt=0;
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
        {"productionFunctions","sgRequestSystemSleep;sgPrepareSleepPrivilege;sgAutomaticClassicSleepPending;sgUserWakeCancelsSleepIntent;sgInternalSleepRequestMatches506;PBT_APMSUSPEND/retry-confirmation"}};
    std::ofstream out(path);out<<result.dump(2)<<'\n';
    std::cout<<json{{"status","passed"},{"scenarios",scenarios},{"checks",checks},{"mockSuspendCalls",totalSuspendCalls},{"monitorCalls",totalMonitorCalls}}.dump()<<'\n';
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
    runTimeoutIntentCases();runLate506Cases();
    check(std::string(ymcc::sleeprequest::api(Mode::ModernStandby))=="SetSuspendState","generic modern API is direct suspend");
    {unsigned invoked=0;const auto result=ymcc::sleeprequest::request(ymcc::sleeprequest::Capabilities{true,false,false,true,0},[&](Mode){++invoked;return ymcc::sleeprequest::Reply{ymcc::sleeprequest::Outcome::Accepted,0};});
     const char* name="generic default excludes Hibernate";
     ++scenarios;selectedCases.push_back(name);check(invoked==0 && result.target==Mode::None,"generic default excludes Hibernate even when hardware supports it");
     outcomes.push_back({{"name",name},{"calls",json::array()},{"target",ymcc::sleeprequest::name(result.target)}});}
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
        for(const auto duration:{ymcc::deckS3::shelfMs-5001,ymcc::deckS3::shelfMs+5001}){
            bad=deck;bad.resumeTick=bad.suspendTick+duration;bad.resumeTime=bad.suspendTime+duration*10000;
            check(!bad.candidate(),"Ordinary S3 must not match the shelf profile");
        }
        bad=deck;bad.original107=0;check(!bad.candidate(),"Missing 107 must not count");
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
        run("legacy S"+std::to_string(state)+" directly requests triple FALSE",{Mode::Sleep},true,Mode::Sleep);
    }
    reset(true,false,false);run("AoAc-only platform directly requests triple FALSE",{Mode::ModernStandby},true,Mode::ModernStandby);
    reset();validWindow=false;g_hwnd=nullptr;run("modern direct request needs no window or monitor-off substitute",{Mode::ModernStandby},true,Mode::ModernStandby);g_hwnd=reinterpret_cast<HWND>(1);
    reset();testCapsKnown=false;g_sgAutomaticSleepTarget=Mode::ModernStandby;run("unissued selection preserves prior accepted target",{},false,Mode::None,ERROR_ACCESS_DENIED);
    reset();run("modern accepted stops all downgrade",{Mode::ModernStandby},true,Mode::ModernStandby);check(privilegeCalls==1,"modern requires shutdown privilege");
    reset();modern={false,ERROR_NOT_SUPPORTED};run("explicit modern unsupported falls to sleep",{Mode::ModernStandby,Mode::Sleep},true,Mode::Sleep);check(privilegeCalls==1,"fallback shares one successful privilege preparation");
    reset(true,false,true);modern={false,ERROR_NOT_SUPPORTED};run("absent ordinary capability never falls through to S4",{Mode::ModernStandby},false,Mode::None,ERROR_NOT_SUPPORTED);
    for(const auto code:{ERROR_INVALID_FUNCTION,ERROR_CALL_NOT_IMPLEMENTED}){
        reset();modern={false,static_cast<DWORD>(code)};run("operation unsupported allows downgrade / "+std::to_string(code),{Mode::ModernStandby,Mode::Sleep},true,Mode::Sleep);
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
    reset();modern={false,ERROR_NOT_SUPPORTED};wakeAfterModern=true;run("confirmed wake cancels between modes",{Mode::ModernStandby},false,Mode::Sleep,ERROR_CANCELLED);
    reset();selectRetryKind(SgRetryKind::UnexpectedWake);fixtureButtonMode=SgSleepMode::S4;
    run("unexpected wake with hibernate button action vetoes",{},false,Mode::ModernStandby,ERROR_CANCELLED);
    reset();selectRetryKind(SgRetryKind::UnexpectedWake);modern={false,ERROR_NOT_SUPPORTED};fixtureButtonModeAfterModern=SgSleepMode::Unknown;
    run("unexpected wake rechecks unknown button action between routes",{Mode::ModernStandby},false,Mode::Sleep,ERROR_CANCELLED);
    reset();modern={false,ERROR_NOT_SUPPORTED};generationAfterModern=true;run("new power generation cancels between modes",{Mode::ModernStandby},false,Mode::Sleep,ERROR_CANCELLED);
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
    reset();modern=sleepReply={false,ERROR_NOT_SUPPORTED};run("all permitted calls explicitly unsupported",{Mode::ModernStandby,Mode::Sleep},false,Mode::None,ERROR_NOT_SUPPORTED);
    reset();modern=sleepReply={false,ERROR_NOT_SUPPORTED};run("staged unsupported cannot fall through to S4",{Mode::ModernStandby,Mode::Sleep},false,Mode::None,ERROR_NOT_SUPPORTED,Mode::ModernStandby,Mode::Sleep,true);
    for(const bool staged:{false,true}){
        reset();run(staged ? "staged explicit Hibernate is refused" : "explicit Hibernate is refused",{},false,Mode::None,ERROR_NOT_SUPPORTED,Mode::Hibernate,Mode::Hibernate,staged);
        check(privilegeCalls==0,"rejected Hibernate never prepares a real dispatch");
        reset();modern=sleepReply={false,ERROR_NOT_SUPPORTED};run(staged ? "staged widened range cannot invoke Hibernate" : "widened range cannot invoke Hibernate",{Mode::ModernStandby,Mode::Sleep},false,Mode::None,ERROR_NOT_SUPPORTED,Mode::ModernStandby,Mode::Hibernate,staged);
    }
    reset();stagedPermission=false;run("staged cancellation before helper start wins",{},false,Mode::ModernStandby,ERROR_CANCELLED,Mode::ModernStandby,Mode::Sleep,true);
    for(const auto mode:{Mode::ModernStandby,Mode::Sleep}){
        reset();cancelDuringPrivilege=true;run("staged cancellation during privilege / "+std::string(ymcc::sleeprequest::name(mode)),{},false,mode,ERROR_CANCELLED,mode,mode,true);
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
    run("final source is rechecked before every staged fallback",{Mode::ModernStandby},false,Mode::Sleep,ERROR_CANCELLED,Mode::ModernStandby,Mode::Sleep,true);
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
    reset();modern={false,ERROR_NOT_SUPPORTED};withdrawClassicAt=4;
    run("classic capability revoked after unsupported S0 call",{Mode::ModernStandby},false,Mode::Sleep,ERROR_CANCELLED);
    check(capabilityReads==4,"unsupported S0 is followed by a fresh classic capability veto before its API call");
    writeSuccess(argv[1]);return 0;
}catch(const std::exception&e){
    const json failed={{"status","failed"},{"scenarios",scenarios},{"checks",checks},{"selectedCases",selectedCases},{"failure",e.what()},
        {"realSleepCalls",0},{"mockSuspendCalls",totalSuspendCalls},{"monitorCalls",totalMonitorCalls},{"windowQueries",totalWindowQueries},{"physicalSleepConfirmed",false}};
    if(argc>1){std::ofstream out(argv[1]);out<<failed.dump(2)<<'\n';}
    std::cerr<<"CHECK_FAILED: "<<e.what()<<'\n';return 1;
}}
