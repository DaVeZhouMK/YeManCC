"""Complete original broadcast, with inert observer/device/OS leaves only."""
def bind(c):
    import json,hashlib
    from pathlib import Path
    p,f,h=c['preamble'],c['functions'],c['handlers']
    # One-shot observer faults. Keep the original owner functions and all
    # transition predicates extracted by the existing generator unchanged.
    ports=r'''
#include <map>
#include "sleep_wake_admission.h"
#include <stdexcept>
// Keep the full broadcast handler. No game or battery journal is available here.
enum class NativeGameDiscoveryState { Complete };
struct FixtureHistorySnapshot {
 NativeGameDiscoveryState discoveryState{};
 ULONGLONG qualificationObservedAt{};
 struct { DWORD pid{}; ULONGLONG processCreated{}; std::wstring path,title,name; } game;
};
static std::atomic<const FixtureHistorySnapshot*> g_gameValveObservation{nullptr};
static std::string W2U(const std::wstring&){return {};}
namespace ymcc::manualdebug { static void cancelPrompt() noexcept {} }
static void sgBluetoothWake(bool) noexcept {}
static void sgBluetoothSuspend(ULONGLONG,ULONGLONG) noexcept {}
namespace sleepBatteryHistory {
static void observe(int,ULONGLONG,std::nullptr_t,ULONGLONG,ULONGLONG,ULONGLONG) noexcept {}
static void confirmedRepeat(ULONGLONG,ULONGLONG,ULONGLONG) noexcept {}
static void noteReturn(ULONGLONG,ULONGLONG,ULONGLONG,ULONGLONG) noexcept {}
static void retry(ULONGLONG,const char*,bool,ULONGLONG=0,ULONGLONG=0) noexcept {}
static void bindGame(ULONGLONG,const nlohmann::json&) noexcept {}
static void outcome(const char*,ULONGLONG) noexcept {}
}
[[maybe_unused]] static void fanHostSessionDisplayChanged(DWORD) {}
[[maybe_unused]] static void traceLogTry(const char*, ...) noexcept {}
static std::string fault;
static bool faultHit=false,failFailureLog=false,failNextAllocation=false;
static void armSuspendNotificationAllocation(){if(fault.rfind("suspend-",0)==0&&fault.find("allocation")!=std::string::npos&&!faultHit)failNextAllocation=true;}
static void armDiagnosticAllocation(){if(fault=="argument-allocation")failNextAllocation=true;}
void* operator new(std::size_t n){if(failNextAllocation){failNextAllocation=false;faultHit=true;throw std::bad_alloc();}if(void* p=std::malloc(n?n:1))return p;throw std::bad_alloc();}
void* operator new[](std::size_t n){return ::operator new(n);}
void operator delete(void* p) noexcept {std::free(p);}
void operator delete[](void* p) noexcept {std::free(p);}
void operator delete(void* p,std::size_t) noexcept {std::free(p);}
void operator delete[](void* p,std::size_t) noexcept {std::free(p);}
static std::map<std::string,unsigned> visits;
static std::function<void(const char*)> fixtureResumeStageHook;
static void visit(const char* name){++visits[name];if(fixtureResumeStageHook)fixtureResumeStageHook(name);if(fault==name&&!faultHit){faultHit=true;throw std::bad_alloc();}}

#include <filesystem>
#include <deque>
#include "log_frequency_policy.h"
#include "sleep_fact_log_record.h"
namespace fspath=std::filesystem;
static std::mutex g_sgFactMx;
static std::deque<std::string> g_sgFacts;
static constexpr size_t SG_FACT_HISTORY_LIMIT=64;
static std::wstring SG_FACT_LOG;
static bool fixtureActualJournal=false,fixtureRecordWillFail=false,fixtureMarkerFault=false;
static const char* fixtureRecordTarget="";
static unsigned fixtureActualRecordCalls=0;
static std::string sgFactTimestamp(){if(fixtureRecordWillFail){fixtureRecordWillFail=false;failNextAllocation=true;}return "fixture-clock";}
static void sgSleepActivityOnFact(const char*,const json&){}
static bool fixtureMarkerFormatterReturned=false;
static std::string fixtureMarkerEpoch(double value){if(fixtureMarkerFault&&!faultHit)failNextAllocation=true;auto exact=std::to_string(value);fixtureMarkerFormatterReturned=true;return exact;}
static unsigned fixtureFanCount=0;
static unsigned fixtureFanAtSuspendJournal=MAXDWORD,fixtureFanAtSleepCapture=MAXDWORD,fixtureFanAtSleepLog=MAXDWORD;
static void fixtureActualSgRecordFact(const char*,const json&);
static void fixtureRecordBoundary(const char* event,const json& details){
 if(fixtureActualJournal){
  fixtureRecordWillFail=!faultHit&&std::strcmp(event,fixtureRecordTarget)==0;
  ++fixtureActualRecordCalls;fixtureActualSgRecordFact(event,details);
 }
 if(std::strcmp(event,"power-broadcast")==0){
  if(details.value("code",0u)==PBT_APMSUSPEND)fixtureFanAtSuspendJournal=fixtureFanCount;
  visit("journal");
 }
 facts.emplace_back(event,details);

}

static std::atomic<ULONGLONG> g_focusLightProofNotBefore{0};
static void focusEndIsolationOnUi(){visit("focus-end");}
static constexpr UINT_PTR TIMER_ID_POWER_SOURCE_RECOVERY=0xFF01;
static void steamWallpaperForegroundSignal(){visit("wallpaper");}
struct FixtureWallpaperOwner {void revoke(){visit("wallpaper-revoke");}};
[[maybe_unused]] static FixtureWallpaperOwner& steamWallpaperForegroundOwner(){static FixtureWallpaperOwner owner;return owner;}
static ULONGLONG fixtureSteamPrepareBoundary=0;
static ULONGLONG fixtureSteamOriginGeneration=0,fixtureFanBoundary=0,fixtureFanGeneration=0;
static PowerLifecycle fixtureSteamOriginLifecycle=PowerLifecycle::Ready;
static unsigned fixtureFanAtSteam=0;
static void sleepRecoveryAutoPrepareSuspend(ULONGLONG boundary,ULONGLONG generation,PowerLifecycle lifecycle){
 fixtureSteamPrepareBoundary=boundary;fixtureSteamOriginGeneration=generation;fixtureSteamOriginLifecycle=lifecycle;
 fixtureFanAtSteam=fixtureFanCount;visit("steam-prepare");
}
static void sleepRecoveryAutoCancelPreparedSuspend(){visit("steam-cancel");}
static void sgAbnormalSuspendBoundary(){}
static unsigned fixtureSensorCaptures=0;
static void inputCaptureAppend(const json& details){if(details.is_object()&&details.contains("kind")){if(details["kind"]=="sensor-suspend")++fixtureSensorCaptures;if(details["kind"]=="device-sleep")fixtureFanAtSleepCapture=fixtureFanCount;}visit("capture");}
static void msiVisibilityObserverNoteResume(ULONGLONG){visit("msi-observation");}
static void focusTraceSample(const char*){visit("focus-observation");}
static void sgSleepTimeoutPowerBroadcast(ULONG){}
namespace ymcc::powerSource {static bool refresh(bool){return false;}struct State{int ac=0;};struct Owner{State sourceEvent(DWORD,ULONGLONG){return {};}};static Owner& owner(){static Owner o;return o;}}
static void publishPowerSourceReceipt(HWND,const char*){}
static void beginPowerSourceRecovery(HWND,bool){}
static int g_lastPowerEventAc=-1;
namespace ymcc::media::powerPolicy {static void ticket(){}}
namespace ymcc::media::downloads {static void notify(const std::wstring&){}}
static void sharedGameMediaPowerChanged(){}
struct Store{std::wstring root(){return L"";}};static Store& sharedGameMediaStore(){static Store s;return s;}
namespace ymcc::idle{static const GUID sessionDisplay={};}
static const GUID YM_GUID_ACDC_POWER_SOURCE={1},YM_GUID_ACTIVE_POWERSCHEME={2},YM_GUID_MONITOR_POWER_ON={3};
static std::atomic<int> g_idleSessionDisplayState{-1},g_idleLegacyMonitorState{-1};static bool g_monitorOn=true;
static void inputCaptureSessionDisplayPowerChanged(DWORD state){if(state<=2)g_idleSessionDisplayState.exchange(static_cast<int>(state));}
static void desktopMouseNoteDisplayRelit(int,DWORD) noexcept {}
static void sgAbnormalDisplay(DWORD){}
static void inputCaptureResumeSensorsForPower(){visit("sensor-resume");}
'''
    p=p.replace('using json = nlohmann::json;', 'using json = nlohmann::json;\nstatic void fixtureRecordBoundary(const char*,const json&);\nstatic void visit(const char*);\nstatic void armDiagnosticAllocation();\nstatic void armSuspendNotificationAllocation();')
    lifecycle_port='const char* powerLifecycleName(PowerLifecycle){return "test";}'
    if p.count(lifecycle_port)!=1:raise RuntimeError('exact lifecycle name port')
    p=p.replace(lifecycle_port,c['function']('powerLifecycleName'),1)
    p=p.replace('bool sgHibernateAvailable(){++suspendLeafCalls;return false;}','bool sgHibernateAvailable(){++suspendLeafCalls;armSuspendNotificationAllocation();return false;}')
    p=p.replace('void focusClearSession(){++suspendLeafCalls;}','void focusClearSession(){++suspendLeafCalls;visit("focus");}')
    p=p.replace('void radialInputIsolationInvalidate(){++mockRadialInvalidations;}','void radialInputIsolationInvalidate(){++mockRadialInvalidations;visit("radial");}')
    p=p.replace('static void sgSleepTimeoutStop(const char*) noexcept {}',
      'static unsigned fixtureQueryTimeoutStops=0;static void (*fixtureQueryTimeoutHook)()=nullptr;static void sgSleepTimeoutStop(const char* reason) noexcept {if(std::strcmp(reason,"query-suspend-failed")==0){++fixtureQueryTimeoutStops;if(fixtureQueryTimeoutHook)fixtureQueryTimeoutHook();}}')
    p=p.replace('void msiNativeForegroundPowerEvent(WPARAM event){assert(event==PBT_APMSUSPEND);++isolationSuspendCalls;isolationHold=true;isolationResumePending=false;}','void msiNativeForegroundPowerEvent(WPARAM event){if(event==PBT_APMSUSPEND){++isolationSuspendCalls;isolationHold=true;isolationResumePending=false;visit("msi-suspend-queue");}else visit("msi-completion");}')
    record_stub='void sgRecordFact(const char* e,const json& d=json::object()){facts.emplace_back(e,d);if(fixtureSleepFactHook)fixtureSleepFactHook(e);}'
    assert p.count(record_stub)==1,'unique fixture fact recorder with notification hook'
    p=p.replace(record_stub,record_stub.replace('facts.emplace_back(e,d);','fixtureRecordBoundary(e,d);'),1)
    p=p.replace('if(id==FOCUS_DISPLAY_TIMER_ID){','if(id==TIMER_ID_POWER_SOURCE_RECOVERY)return TRUE;if(id==FOCUS_DISPLAY_TIMER_ID){')
    # The constant must precede the already existing fake KillTimer.
    p=p.replace('using json = nlohmann::json;', 'using json = nlohmann::json;\nstatic constexpr UINT_PTR TIMER_ID_POWER_SOURCE_RECOVERY=0xFF01;')
    ports=ports.replace('static constexpr UINT_PTR TIMER_ID_POWER_SOURCE_RECOVERY=0xFF01;','')
    # Existing legacy support provides the original classifier and publisher.
    p=p.replace('void sleepRecoveryAutoCloseSuspendEpisode(){}','void sleepRecoveryAutoCloseSuspendEpisode(){visit("steam-close");}')
    p=p.replace('void sleepRecoveryAutoInteractiveResume(ULONGLONG,int,ULONGLONG){}','void sleepRecoveryAutoInteractiveResume(ULONGLONG,int,ULONGLONG){visit("steam-interactive");armDiagnosticAllocation();}')
    # Its original diagnostics port is replaced, not added beside it.
    import re
    if 'void appendNativeLifecycleLog(' in p:raise RuntimeError('unexpected duplicate log port')
    p+=ports
    p=p.replace('void sleepRecoveryAutoPrepareSuspend(ULONGLONG,ULONGLONG,PowerLifecycle){}','')
    fan_port='void fanHostScheduleEmergencySuspend(const char*,ULONGLONG,ULONGLONG=0){++suspendLeafCalls;}'
    assert p.count(fan_port)==1
    p=p.replace(fan_port,'')
    p+='\nvoid fanHostScheduleEmergencySuspend(const char*,ULONGLONG generation,ULONGLONG boundary=0){++suspendLeafCalls;++fixtureFanCount;fixtureFanBoundary=boundary;fixtureFanGeneration=generation;}\n'
    p+='void appendNativeLifecycleLog(const char* event,const json& =json::object()){if(std::string_view(event)=="power-resume-notification"&&fault=="common-s4-entry-boundary"){faultHit=true;const auto sleep=g_sleepPowerDispatch.window(PBT_APMSUSPEND,nowTick,nowFile);g_sleepPowerDispatch.complete(sleep,nowTick);}else if(std::string(event)=="power-broadcast-consumer-failed"){visit("failure-log");if(failFailureLog)throw std::bad_alloc();}else if(std::string(event)=="power-device-wake"||std::string(event)=="power-device-sleep"){if(std::string_view(event)=="power-device-sleep")fixtureFanAtSleepLog=fixtureFanCount;visit("device-log");}}\n'
    # Consume the complete current shared entry as well as the caller case.
    common=c['function']('handlePowerResumeNotification')
    original='void handlePowerResumeNotification(SgWork w,const char*,SgWorkItem* =nullptr,bool gameReadyOnly=false,ULONGLONG=0){'
    if p.count(original)!=1:raise RuntimeError('unique original memory common port')
    at=p.index(original);opening=p.index('{',at);end=c['braced'](opening,c['mask_cpp'](p))
    p=p[:at]+'static void handlePowerResumeNotification(SgWork,const char*,SgWorkItem* =nullptr,bool=false,ULONGLONG=0);'+p[end:]
    common=common.replace('SgWorkItem* originalS4=nullptr,bool gameReadyOnly=false,ULONGLONG classifiedWakeAt=0','SgWorkItem* originalS4,bool gameReadyOnly,ULONGLONG classifiedWakeAt',1)
    p=p.replace('using json = nlohmann::json;', 'using json = nlohmann::json;\nstatic bool fixtureCommonScope=false;\nstatic unsigned fixtureWakeQueueCalls=0;\nstatic unsigned long long fixtureWakeQueueGeneration=0;\nstatic int fixtureWakeQueueKind=-1;\nstatic void armCommonNotificationAllocation();\nstatic void fixtureRevokeCommonInput(const char* scenario);')
    queue_port='void sgQueueWork(SgWork w,ULONGLONG g,ULONGLONG=0,const void* =nullptr,const ymcc::sleeppower::Dispatch::Receipt* =nullptr,bool=false,SgWorkItem* =nullptr){'
    if p.count(queue_port)!=1:raise RuntimeError('exact original queue port')
    p=p.replace(queue_port,queue_port+'if(fixtureCommonScope){++fixtureWakeQueueCalls;fixtureWakeQueueGeneration=g;fixtureWakeQueueKind=static_cast<int>(w);return;}')
    p=p.replace('void inputHostRequestPowerRelease(ULONGLONG,const char*){++suspendLeafCalls;}','void inputHostRequestPowerRelease(ULONGLONG,const char*){++suspendLeafCalls;visit("common-input-release");fixtureRevokeCommonInput("common-s4-input-release-revocation");}')
    p=p.replace('void gamepadResetNativeState(bool){++suspendLeafCalls;}','void gamepadResetNativeState(bool){++suspendLeafCalls;visit("common-input-reset");}')
    p=p.replace('void sgHandheldResumeInputOnWake(const char*){}','void sgHandheldResumeInputOnWake(const char*){visit("common-handheld");if(fixtureCommonScope)armDiagnosticAllocation();fixtureRevokeCommonInput("common-s4-input-revocation");}')
    p=p.replace('void inputHostRequestWakeRescan(ULONGLONG){}','void inputHostRequestWakeRescan(ULONGLONG){visit("common-input-rescan");}')
    p=p.replace('void ipc_emit(const char*,const json&){++suspendLeafCalls;}','void ipc_emit(const char* event,const json&){++suspendLeafCalls;if(std::string(event)=="power.resuming")visit("common-resuming");if(std::strcmp(event,"power.suspending")==0)visit("suspending-public");}')
    p=p.replace('void armPowerResumeWatchdog(ULONGLONG){}','void armPowerResumeWatchdog(ULONGLONG){armCommonNotificationAllocation();}')
    p=p.replace('static void msiVisibilityObserverNoteResume(ULONGLONG){visit("msi-observation");}','static void msiVisibilityObserverNoteResume(ULONGLONG){visit(fixtureCommonScope?"common-msi-observation":"msi-observation");}')
    p=p.replace('std::string(event)=="power-broadcast-consumer-failed"','(std::string(event)=="power-broadcast-consumer-failed"||std::string(event)=="power-resume-entry-consumer-failed")')
    p=p.replace('else if(std::string(event)=="power-device-wake"','else if(std::string(event)=="power-resume-notification")visit("common-entry-log");else if(std::string(event)=="power-device-wake"')
    p+='\nstatic void armCommonNotificationAllocation(){if(fixtureCommonScope&&fault=="common-notification-allocation")failNextAllocation=true;}\nstatic void fixtureRevokeCommonInput(const char* scenario){if(fault==scenario){faultHit=true;++g_sharedPowerSuspendSerial;}}\n'
    p=p.replace('if(fault=="argument-allocation")failNextAllocation=true;','if(fault=="argument-allocation"||fault=="common-keep-journal-allocation")failNextAllocation=true;')
    p+='\nstatic void appendFanLifecycleLog(const char*,const json&){visit("common-fan-retry");}\nstatic void xinputSlotsMarkDiscoveryDirty(){}\n'
    # Retained delivery reads the same inert captured target identity.
    p=p.replace('struct SgSleepTarget {bool markerOwned=false;unsigned long long powerGeneration=0;};','struct SgSleepTarget {bool markerOwned=false;unsigned long long powerGeneration=0;DWORD pid=0;ULONGLONG processCreated=0;};')
    p=p.replace('target={frozen,generation};return frozen;','target={frozen,generation,frozen?1u:0u,frozen?1ull:0ull};return frozen;')
    # The stronger new selections reach the actual deque owner, not the counted
    # common-entry port used by the earlier cases. No worker thread is started.
    p=p.replace('static void armCommonNotificationAllocation();','static void armCommonNotificationAllocation();\nstatic bool fixtureUseNativeQueue=false;\nenum class SgWork : uint8_t;\nstruct SgWorkItem;\nstatic void fixtureActualQueue(SgWork,unsigned long long,ULONGLONG,const SgWorkItem* =nullptr,const ymcc::sleeppower::Dispatch::Receipt* =nullptr,bool=false,SgWorkItem* =nullptr);')
    p=p.replace(queue_port,'void sgQueueWork(SgWork w,ULONGLONG g,ULONGLONG originalWake=0,const SgWorkItem* originalS4=nullptr,const ymcc::sleeppower::Dispatch::Receipt* receipt=nullptr,bool gameReadyOnly=false,SgWorkItem* early=nullptr){if(fixtureUseNativeQueue){if(w==SgWork::Suspend)visit("ordinary-queue-entry");fixtureActualQueue(w,g,originalWake,originalS4,receipt,gameReadyOnly,early);return;}')
    p=p.replace('visit(fixtureCommonScope?"common-msi-observation":"msi-observation");}', 'visit(fixtureCommonScope?"common-msi-observation":"msi-observation");if(fault=="common-native-queue-allocation-fails")failNextAllocation=true;if(fault=="common-s4-queue-revocation"){faultHit=true;++g_sharedPowerSuspendSerial;}}')
    if c['args'].broadcast_consumer_case and c['args'].broadcast_consumer_case.startswith('common-s4-'):
        p=p.replace('void closeHardwareWriteGate(const char*){++suspendLeafCalls;}','void closeHardwareWriteGate(const char*){++suspendLeafCalls;++g_sharedPowerSuspendSerial;}')
    source=c['source'];mask=c['mask_cpp'](source);start=mask.index('struct SgWorkItem {');opening=mask.index('{',start);finish=c['braced'](opening,mask)
    workItem=source[start:finish]+';'
    p=p.replace('static void sgFinishEarlyPause(const SgWorkItem&){assert(false);}', 'static void sgFinishEarlyPause(const SgWorkItem&);')
    originalQueue=c['function']('sgQueueWork')+'\n'+c['function']('sgFinishEarlyPause')
    queue=originalQueue.replace('static void sgQueueWork(','static void fixtureActualQueue(',1)
    scalars=[]
    for key in ['g_sgManualPauseSerial','g_sgLastQueuedGameWake']:
        lines=[line for line in source.splitlines() if line.startswith(('static std::atomic<','static SgWorkItem ')) and key in line and line.endswith(';')]
        if len(lines)!=1:raise RuntimeError('exact native queue scalar '+key)
        scalars.append(lines[0])
    assert p.count(workItem)==1
    p+='\n#include <deque>\n'+ '\n'.join(scalars)+r'''
static std::condition_variable g_sgWorkCv;
static std::deque<SgWorkItem> g_sgWorkQ;
static bool g_sgWorkStop=false;
static unsigned long long g_sgWorkWakeRevision=0;
static bool sgOrdinaryPauseCurrent(const SgWorkItem&);
static ULONGLONG fixtureIdentity=0;
static ULONGLONG sgPublishedPauseIdentity() noexcept {return fixtureIdentity;}
static bool sgReturnedPauseCurrent(const SgWorkItem&){throw std::runtime_error("unexpected returned-pause entry in wake-only native queue selection");}
static void sleepRecoveryAutoCaptureSuspend(unsigned long long,ULONGLONG){visit("ordinary-capture");}
'''
    retained_helpers=''
    if 'struct SgRetainedWorkDelivery {' in source:
        import runpy
        def retained_function(name,text,label=None):
            mask=c['mask_cpp'](text)
            matches=list(re.finditer(r'\bstatic\s+[^;{}]*?\b'+re.escape(name)+r'\s*\([^;{}]*?\)\s*(?:noexcept\s*)?\{',mask))
            if len(matches)!=1:raise RuntimeError('exact retained helper '+name)
            at=matches[0].start();opening=mask.index('{',at)
            return text[at:c['braced'](opening,mask)]
        retained=runpy.run_path(str(Path(__file__).parent/'retained_delivery.py'))
        returned=(c['args'].source.parent/'sleep_returned_pause_native.inc').read_text(encoding='utf-8-sig')
        _,cells,_=retained['parts']({'source':source,'mask':c['mask_cpp'],'function':retained_function},returned)
        retained_helpers='\n'.join(retained_function(name,returned) for name in ['sgOrdinaryPauseCurrent',*retained['NAMES'][:8]])
        p+='\n#include <array>\n'+cells+'\n'
    notify_stub='static void sgNotifyWork(){++fixtureEntryHandoffNotifies;}'
    if p.count(notify_stub)!=1:raise RuntimeError('exact work notification port')
    p=p.replace(notify_stub,'static void sgNotifyWork();')
    ready=source[source.index('static bool powerLifecycleMatches('):source.index('static void postPowerResumeReady(')]
    f+='\n'+ready+'\n'+retained_helpers+'\n'+c['function']('sgContinuingSleepWake',noexcept=True)+'\n'+queue+'\n'+c['function']('sgNotifyWork')+'\n'

    with (c['out']/'native-queue-bindings.json').open('x',encoding='utf-8') as output:
        json.dump({'originalQueue':originalQueue,'sha256':hashlib.sha256(originalQueue.encode()).hexdigest(),'onlyDefinitionNameRebound':True,'originalWorkItem':workItem,'actualQueueMutexDequeAndConditionVariable':True,'workerNotStarted':True,'steamCaptureTerminal':'counted observer','returnedPausePortRejects':True,'retainedDeliveryHelpers':retained_helpers,'retainedDeliveryHelpersSha256':hashlib.sha256(retained_helpers.encode()).hexdigest()},output,indent=2)

    actual_record=c['function']('sgRecordFact')
    rebound_record=actual_record.replace('static void sgRecordFact(','static void fixtureActualSgRecordFact(',1)
    f=rebound_record+'\n'+f
    with (c['out']/'actual-journal-bindings.json').open('x',encoding='utf-8') as output:
        json.dump({'actualRecord':actual_record,'sha256':hashlib.sha256(actual_record.encode()).hexdigest(),'onlyDefinitionNameRebound':True,'actualDecoratorHeader':'native/sleep_fact_log_record.h','actualFrequencyHeader':'native/log_frequency_policy.h','actualFilesystemJournalUnderOwnedRoot':True,'timestampTerminal':'inert clock arms next original allocation only;does not throw itself','activityObserverTerminal':'no-op;does not grant actions'},output,indent=2)
    f+='\n'+common+'\n'
    with (c['out']/'common-entry-bindings.json').open('x',encoding='utf-8') as output:
        json.dump({'actualCommonEntry':common,'sha256':hashlib.sha256(common.encode()).hexdigest(),'completeOriginalFunction':True,'primaryClassifiersUnchanged':True,'queueTerminal':'original memory port; selected common cases count accepted calls without executing game worker'},output,indent=2)

    marker_formatter_adapter=None
    if 'marker-allocation' in (c['args'].broadcast_consumer_case or ''):
        original_formatter='std::to_string(g_sgSleepTriggerEpoch)'
        fixture_formatter='fixtureMarkerEpoch(g_sgSleepTriggerEpoch)'
        if f.count(original_formatter)!=1:raise RuntimeError('unique original trigger marker formatter')
        f=f.replace(original_formatter,fixture_formatter)
        marker_formatter_adapter={'original':original_formatter,'fixture':fixture_formatter,'onlyDiagnosticFormatterLeaf':True,'originalStdToStringInvokedWithOriginalValue':True,'nextAllocationArmedBeforeOriginalFormatter':True,'primaryPredicatesQueueAndReceiptUnchanged':True}
    with (c['out']/'marker-formatter-binding.json').open('x',encoding='utf-8') as output:
        json.dump({'adapter':marker_formatter_adapter,'selected':c['args'].broadcast_consumer_case},output,indent=2)
    sensor=c['function']('inputCaptureSuspendSensorsForPower')
    sensor_stub='static void inputCaptureSuspendSensorsForPower(){++legacySensorPowerSuspends;}'
    if p.count(sensor_stub)!=1:raise RuntimeError('exact original sensor suspend port')
    p=p.replace(sensor_stub,'static void inputCaptureSuspendSensorsForPower();')
    family_anchor='enum class YmccFamily : int {'
    if c['source'].count(family_anchor)!=1:raise RuntimeError('exact current family enum')
    family_at=c['source'].index(family_anchor);family_open=c['source'].index('{',family_at)
    family=c['source'][family_at:c['braced'](family_open,c['mask_cpp'](c['source']))]+';'
    p+='\n'+family+'\n'+r'''
#include "sensor_thread_mailbox.h"
#include <memory>
using SensorThreadRequest=ymcc::sensors::ThreadRequest;
struct {YmccFamily family=YmccFamily::Unknown;std::string deviceClass,processor;} g_machineIdentity;
// The sleep broadcast fixture does not own FanHost activity or write permits.
[[maybe_unused]] static bool fanActivityIntentPresent() noexcept {return false;}
[[maybe_unused]] static bool fanHostPowerMayWrite() noexcept {return false;}
static unsigned fixtureSensorCancels=0,fixtureSensorPosts=0,fixtureSensorBindings=0,fixtureSensorResets=0,fixtureSensorDomainLogs=0;
struct FixtureSensorLease {void cancel()noexcept{++fixtureSensorCancels;}};
static std::atomic<std::shared_ptr<FixtureSensorLease>> g_sensorActivePower;
static std::atomic<bool> g_inputCaptureReady{true},g_inputCaptureSensorsSuspended{false},g_sensorWakePollActive{true};
struct FixtureSensorSink {void SetBindingGeneration(unsigned long long value){if(value)throw std::runtime_error("unexpected sensor suspend binding");++fixtureSensorBindings;}void ResetSamples(){++fixtureSensorResets;}} fixtureSensorSink;
static FixtureSensorSink* g_inputCaptureSink=&fixtureSensorSink;
static int fixtureSensorFault=0;
static bool fixtureSensorAccepted=true;
static void legionMotionRevoke(){throw std::runtime_error("unexpected Legion terminal in generic sensor broadcast case");}
static bool inputCaptureSensorThreadPostPower(SensorThreadRequest req,unsigned long long predecessor,const void* retry,const char** refusal){
 if(req!=SensorThreadRequest::Suspended||predecessor||retry||!refusal)throw std::runtime_error("unexpected sensor terminal arguments");
 ++fixtureSensorPosts;*refusal=fixtureSensorAccepted?nullptr:"fixture-command-refused";
 if(fixtureSensorFault)failNextAllocation=true;
 return fixtureSensorAccepted;
}
static void appendDomainLog(const char* domain,const char* event,const json&){if(std::strcmp(domain,"gyro")||std::strcmp(event,"gyro-sleep"))throw std::runtime_error("unexpected domain log");++fixtureSensorDomainLogs;}
'''+'\n'
    f+='\n'+sensor+'\n'
    with (c['out']/'actual-sensor-suspend-binding.json').open('x',encoding='utf-8') as output:
        json.dump({'actualSensorSuspend':sensor,'sha256':hashlib.sha256(sensor.encode()).hexdigest(),'functionBodyBytePreserved':True,'actualCurrentFamilyEnum':family,'commandAndLeaseSinkTerminals':'Counted inert command acceptance/cancel/sink;not actual provider,Scope or cleanup completion proof','actualMailboxHeader':'native/sensor_thread_mailbox.h','realFault':'next operator new after typed Suspend submission result;actual JSON argument construction in original sensor function'},output,indent=2)
    body=c['case_body']('case WM_POWERBROADCAST:', 'case WM_TRAYICON:')
    raw_msi_completion='msiNativeForegroundPowerEvent(event)' in c['mask_cpp'](body)
    p+='\nstatic constexpr bool fixtureRawMsiCompletion='+str(raw_msi_completion).lower()+';\n'
    wallpaper_public='static bool steamWallpaperForegroundSharedPowerChanged(' in source
    p+='\nstatic constexpr bool fixtureWallpaperPublic='+str(wallpaper_public).lower()+';\n'
    if wallpaper_public:
        p+=r'''
#include "steam_wallpaper_foreground.h"
static ymcc::steamwallpaperForeground::Authority& fixtureWallpaperPublicOwner(){
    static ymcc::steamwallpaperForeground::Authority owner("broadcast-fixture");return owner;
}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1&) noexcept;
static bool steamWallpaperForegroundWake(){visit("wallpaper");return true;}
'''
        f+='\n'+c['function']('steamWallpaperForegroundSharedPowerChanged').replace('steamWallpaperForegroundOwner()','fixtureWallpaperPublicOwner()')+r'''
static uint64_t fixtureWallpaperOpen(){
    auto& owner=fixtureWallpaperPublicOwner();ymcc::steamwallpaperForeground::Facts facts;
    ymcc::sleeppower::SharedPowerV1 power;
    if(!ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,power))throw std::runtime_error("fixture-wallpaper-open-power-unknown");
    facts.power=power.generation;facts.suspendSerial=power.suspendSerial;
    const auto proof=owner.observe(facts,owner.ticket());return proof.at("revision").get<uint64_t>();
}
static bool fixtureWallpaperDeliverSuspend(uint64_t expected){
    ymcc::sleeppower::SharedPowerV1 power;
    return ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower,power)&&
        !ymcc::sleeppower::powerAdmitted(power)&&steamWallpaperForegroundSharedPowerChanged(power)&&
        fixtureWallpaperPublicOwner().ticket()==expected;
}
'''
    else:
        f+='\nstatic uint64_t fixtureWallpaperOpen(){return 0;}\nstatic bool fixtureWallpaperDeliverSuspend(uint64_t){return false;}\n'
    p=p.replace('namespace sleepButtonPreflight {static bool take(const ymcc::sleeppower::Dispatch::Receipt&,ULONGLONG){return false;}}','')
    begin=source.index('namespace sleepButtonPreflight {')
    end=source.index('} // namespace sleepButtonPreflight',begin)+1
    actual=r"""
static bool g_sgDefocusGame=false;
static bool delayRead=false;
static ULONG_PTR pendingRead=0;
static unsigned readSubmissions=0;
static const GUID fixtureButtonAction={91};
#define GUID_POWERBUTTON_ACTION fixtureButtonAction
static ULONGLONG fixtureRevision=3;
struct FixtureSource {ULONGLONG revision;};
static FixtureSource fixtureSnapshot(){return {fixtureRevision};}
static BOOL submitRead(PTP_SIMPLE_CALLBACK read,void* context,PTP_CALLBACK_ENVIRON){
 ++readSubmissions;
 if(delayRead)pendingRead=reinterpret_cast<ULONG_PTR>(context);else read(nullptr,context);
 return TRUE;
}
#define TrySubmitThreadpoolCallback submitRead
""" + source[begin:end].replace('ymcc::powerSource::snapshot()', 'fixtureSnapshot()') + '\n#undef TrySubmitThreadpoolCallback\n'
    actual+='LRESULT broadcast(HWND h,UINT m,WPARAM w,LPARAM l){\n'+body+'\n}\n'
    s4_at=h.index('int handleS4(')
    actual+=h[s4_at:c['braced'](h.index('{',s4_at),c['mask_cpp'](h))]+'\n'
    # Retain reset from the original fixture; no accepted old business executes.
    oldchecks=c['checks'];opening=oldchecks.index('void reset(bool pause=false){');end=oldchecks.index('\nvoid sleepIntent()',opening)
    reset=oldchecks[opening:end]
    checks=r'''
void require(bool ok,const char* text){if(!ok)throw std::runtime_error(text);}
void at(ULONGLONG tick){nowTick=tick;nowFile=epoch+tick*10000;}
'''+reset+r'''
int main(int argc,char** argv){
 if(argc!=2){std::cerr<<"exact scenario required\n";return 2;}
 const std::string selected=argv[1];unsigned assertions=0;
 auto check=[&](bool ok,const char* text){++assertions;require(ok,text);};
 try{
  reset(false);platformAoAc=false;faultHit=false;fault.clear();visits.clear();
  if(selected.starts_with("pause-callback-")){
   // Keep fake power evidence but use the real OS clock for the callback
   // deadline. The post port is inert. No Windows power requests or games.
#pragma push_macro("GetTickCount64")
#undef GetTickCount64
   auto clock=[](){return GetTickCount64();};
#pragma pop_macro("GetTickCount64")
   at(clock());
   fixtureIdentity=11;g_sgPauseResume=selected!="pause-callback-disabled";
   g_sgDefocusGame=true;fixtureUseNativeQueue=true;g_idleSessionDisplayState=1;
   if(selected=="pause-callback-hibernate")suspendConfiguredMode=SgSleepMode::S4;
   sleepButtonPreflight::refresh();
   auto& done=ymcc::sleepnotifications::pauseCompletion;
   notificationPostSucceeds=selected!="pause-callback-post-failed";
   std::atomic<bool> returned=false;
   auto send=[&]{
    suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
    returned.store(true);
   };
   const auto start=clock();
   if(selected=="pause-callback-owner")send();
   else {
    std::thread callback(send);
    const bool inlineCheck=selected=="pause-callback-complete"||selected=="pause-callback-wake"||
        selected=="pause-callback-hibernate";
    if(inlineCheck){
     while(!g_sleepPowerDispatch.observedSequence() && !returned && clock()-start<1000)
        std::this_thread::yield();
     const auto receipt=g_sleepPowerDispatch.latestActualSuspend();
     const bool held=receipt && done.waiting(receipt.sequence)&&!returned;
     const bool stale=done.release(receipt.sequence+1);
     broadcast(g_hwnd,kSleepPowerForwardMessage,receipt.type,static_cast<LPARAM>(receipt.sequence));
     SgWorkItem item{};
     const bool queued=sgTakeWorkDeliveryLocked(item);
     const bool transferred=queued&&item.pauseCallbackSequence==receipt.sequence&&done.waiting(receipt.sequence);
     if(selected=="pause-callback-wake")suspendResumeSubscriptionCallback(nullptr,PBT_APMRESUMECRITICAL,nullptr);
     else if(queued)done.release(item.pauseCallbackSequence);
     callback.join();
     check(held&&!stale,"the callback unlocked dispatch and only the exact sequence can release it");
     check(selected=="pause-callback-hibernate"?!queued:transferred,"worker delivery owns the exact sleep receipt");
     if(selected=="pause-callback-wake")check(!sgOrdinaryPauseCurrent(item),"wake veto survived the callback wait");
     check(!sgTakeWorkDeliveryLocked(item),"no duplicate pause");
    }else callback.join();
   }
   const auto sequence=g_sleepPowerDispatch.latestActualSuspend().sequence;
   check(returned&&sequence&&!done.waiting(sequence),"callback never leaves a waiter");
   check(done.timedOut(sequence)==(selected=="pause-callback-timeout"),"only an unanswered delivery times out");
   check(clock()-start<1500,"bounded wait");
  }else if(selected=="receipt-time-provenance"){
   const auto checkReceipt=[&](const ymcc::sleeppower::Dispatch::Receipt& received,const char* source){
    const json* fact=nullptr;
    for(const auto& [event,data]:facts)
     if(event=="power-broadcast"&&data.value("receiptSequence",0ULL)==received.sequence){
      check(!fact,"one fact per consumed power receipt");fact=&data;
     }
    check(fact&&fact->value("receiptSource",std::string{})==source&&
        fact->value("receiptTickMs",0ULL)==received.tick,"power journal lost receipt provenance");
    check(fact->contains("receiptFileTime100ns")&&fact->at("receiptFileTime100ns").get<ULONGLONG>()==received.fileTime100ns,
        "power journal lost or fabricated its original receipt FILETIME");
   };
   const auto steamOriginGeneration=currentPowerGeneration();
   const auto nativeAt=nowFile+997;nowFile=nativeAt;
   check(suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr)==ERROR_SUCCESS,"original native callback reached");
   const auto suspend=g_sleepPowerDispatch.latestSleepBoundary();
   check(suspend&&suspend.callback&&suspend.fileTime100ns==nativeAt,"native dispatch captured exact FILETIME");
   at(nowTick+1500);
   broadcast(g_hwnd,kSleepPowerForwardMessage,suspend.type,static_cast<LPARAM>(suspend.sequence));
   checkReceipt(suspend,"callback");
   check(fixtureSteamPrepareBoundary==nativeAt&&nativeAt<nowFile&&suspendQueued==1,
       "Steam witness and journal share one receipt; delayed delivery did not replace it");
   check(fixtureFanCount==1&&fixtureFanAtSteam==1&&fixtureFanBoundary==nativeAt&&fixtureFanGeneration==steamOriginGeneration+1,
       "new confirmed suspend queues Fan on the admitted generation before Steam reads");
   check(fixtureSteamOriginGeneration==steamOriginGeneration&&fixtureSteamOriginLifecycle==PowerLifecycle::Ready,
       "delayed Steam read keeps the original pre-admission generation and lifecycle");
   broadcast(g_hwnd,kSleepPowerForwardMessage,suspend.type,static_cast<LPARAM>(suspend.sequence));
   check(fixtureFanCount==1&&visits["steam-prepare"]==1,"replayed callback receipt cannot replay Fan or Steam");
   at(nowTick+1000);const auto windowAt=nowFile;
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMECRITICAL,0);
   const auto latest=g_sleepPowerDispatch.observedSequence();
   checkReceipt({latest,nowTick,PBT_APMRESUMECRITICAL,false,windowAt},"window");

   at(nowTick+1000);nowFile+=313;
   const auto refusedAt=nowFile;
   notificationPostSucceeds=false;
   check(suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr)==ERROR_SUCCESS,"failed post left an ingress debt");
   notificationPostSucceeds=true;
   at(nowTick+1800);
   const auto pending=g_sleepPowerDispatch.pendingReplay();
   check(pending&&pending.callback&&pending.fileTime100ns==refusedAt&&pending.sequence>latest,
       "failed post kept the original receipt available for replay");
   broadcast(g_hwnd,kSleepPowerForwardMessage,pending.type,static_cast<LPARAM>(pending.sequence));
   broadcast(g_hwnd,kSleepPowerForwardMessage,pending.type,static_cast<LPARAM>(pending.sequence));
   checkReceipt(pending,"callback");
   check(fixtureSteamPrepareBoundary==refusedAt&&g_sleepPowerDispatch.snapshot().value("failedPosts",0U)==1,
       "redelivery kept one historical receipt and did not recapture Steam preparation time");
   at(nowTick+1000);
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMECRITICAL,0);

   at(nowTick+1000);
   ymcc::sleeppower::Dispatch::Receipt unknown;
   check(g_sleepPowerDispatch.callback(PBT_APMSUSPEND,nowTick,[&](const auto& v){unknown=v;return true;},0),
       "unknown-time control queued an actual Dispatcher receipt");
   at(nowTick+1000);
   broadcast(g_hwnd,kSleepPowerForwardMessage,unknown.type,static_cast<LPARAM>(unknown.sequence));
   checkReceipt(unknown,"callback");
   check(!g_sleepPowerDispatch.hasPending()&&!g_sleepPowerDispatch.pendingSuspend()&&!requestCount,
       "receipt diagnostics do not create or hold any automatic sleep request");
  }else if(selected.starts_with("suspend-confirmed-")){
   const bool bare=selected.starts_with("suspend-confirmed-suspended-");
   const bool wakeBetween=selected.ends_with("-intervening-wake");
   const bool wakeAfter=selected.ends_with("-following-wake");
   const unsigned expectedQueued=bare?0:1;
   if(bare)suspendConfiguredMode=SgSleepMode::ButtonActionNotSleep;
   ymcc::sleeppower::Dispatch::Receipt followingWake{};
   const auto originalGeneration=currentPowerGeneration();
   check(suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr)==ERROR_SUCCESS,"original callback receipt");
   const auto first=g_sleepPowerDispatch.latestActualSuspend();
   broadcast(g_hwnd,kSleepPowerForwardMessage,first.type,static_cast<LPARAM>(first.sequence));
   check(g_powerLifecycle==(bare?PowerLifecycle::Suspended:PowerLifecycle::Suspending)&&
     currentPowerGeneration()==originalGeneration+1&&fixtureFanCount==1&&suspendQueued==expectedQueued&&
     visits["steam-prepare"]==1,"first confirmed delivery owns exactly one generation");
   if(bare)check(g_sgTask.generation==0&&g_sgConfirmedSuspendGeneration==currentPowerGeneration(),
     "bare keep-writer suspend retains confirmation but has no mapped SleepTask");
   const auto stop=fixtureFanBoundary;
   const auto leaves=suspendLeafCalls;
   at(nowTick+(bare?1078:1500));
   if(wakeBetween){
    check(suspendResumeSubscriptionCallback(nullptr,PBT_APMRESUMECRITICAL,nullptr)==ERROR_SUCCESS,"distinct wake ingress awaits UI delivery");
    at(nowTick+1);
   }
   if(wakeAfter){
    check(suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr)==ERROR_SUCCESS,"repeat suspend awaits UI delivery");
    const auto repeat=g_sleepPowerDispatch.latestActualSuspend();
    at(nowTick+1);
    check(suspendResumeSubscriptionCallback(nullptr,PBT_APMRESUMECRITICAL,nullptr)==ERROR_SUCCESS,"later wake also awaits UI delivery");
    followingWake=g_sleepPowerDispatch.latestResumeBoundary();
    broadcast(g_hwnd,kSleepPowerForwardMessage,repeat.type,static_cast<LPARAM>(repeat.sequence));
   }else broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
   if(wakeBetween){
    check(currentPowerGeneration()==originalGeneration+2&&fixtureFanCount==2&&suspendQueued==2*expectedQueued&&
      fixtureFanBoundary!=stop,"pending intervening wake must not merge the next suspend into the first");
   }else{
    check(currentPowerGeneration()==originalGeneration+1&&fixtureFanCount==1&&suspendQueued==expectedQueued&&
      fixtureFanBoundary==stop&&visits["steam-prepare"]==1&&isolationSuspendCalls==1&&suspendLeafCalls==leaves,
      "corroborating suspend without an intervening wake cannot replay the in-flight confirmed generation");
    const auto found=std::find_if(facts.rbegin(),facts.rend(),[](const auto& item){return item.first=="power-suspend-ignored";});
    check(found!=facts.rend()&&found->second.value("reason",std::string{})=="confirmed-suspend-no-intervening-resume",
      "coalescing reason must be scoped to the in-flight generation, not a longer timer window");
    at(nowTick+2000);
    if(wakeAfter){
     check(g_sleepPowerDispatch.hasPending(),"ignored suspend keeps following wake delivery debt");
     broadcast(g_hwnd,kSleepPowerForwardMessage,followingWake.type,static_cast<LPARAM>(followingWake.sequence));
    }else broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMECRITICAL,0);
    check(g_powerLifecycle==PowerLifecycle::Ready,"later wake completes through the original owner");
    at(nowTick+1500);
    broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
    check(currentPowerGeneration()==originalGeneration+2&&fixtureFanCount==2&&suspendQueued==2*expectedQueued,
      "new suspend after committed wake owns a fresh generation");
   }
   check(!g_sleepPowerDispatch.pendingSuspend()&&!g_sleepPowerDispatch.hasPending(),"no notification debt remains");
   if(wakeBetween){
    // MSI C8 writer 4556, receipts 37-40: 4,18,7,4 within 297ms.
    // The interactive return was still in transit when the second 4 arrived.
    const auto send=[&](ULONG type){
     check(suspendResumeSubscriptionCallback(nullptr,type,nullptr)==ERROR_SUCCESS,"C8 callback ingress");
     return type==PBT_APMSUSPEND?g_sleepPowerDispatch.latestActualSuspend():g_sleepPowerDispatch.latestResumeBoundary();
    };
    const auto consume=[&](const auto& r){broadcast(g_hwnd,kSleepPowerForwardMessage,r.type,static_cast<LPARAM>(r.sequence));};
    at(nowTick+2000);
    consume(send(PBT_APMRESUMECRITICAL));
    const auto prior=currentPowerGeneration();
    const auto fan=fixtureFanCount;
    at(nowTick+2000);const auto firstC8=send(PBT_APMSUSPEND);consume(firstC8);
    at(nowTick+79);consume(send(PBT_APMRESUMEAUTOMATIC));
    const auto oldWake=send(PBT_APMRESUMESUSPEND);
    at(nowTick+218);const auto secondC8=send(PBT_APMSUSPEND);
    consume(oldWake);consume(secondC8);consume(oldWake);
    check(currentPowerGeneration()==prior+2&&fixtureFanCount==fan+2&&
          g_sgConfirmedSuspendReceiptSequence==secondC8.sequence&&
          !g_sleepPowerDispatch.hasPending()&&!hardwareWriteAllowed(),
          "C8: second callback suspend merged with first, stale resume remained eligible");
    at(nowTick+114188);consume(send(PBT_APMRESUMEAUTOMATIC));consume(send(PBT_APMRESUMESUSPEND));
    check(currentPowerGeneration()==prior+2&&g_powerLifecycle==PowerLifecycle::Ready,
          "C8: own resume did not restore second suspension");
    // Same callback source without a return between suspends is a repeat.
    // A return after capture cannot change the second receipt's scope.
    at(nowTick+2000);const auto next=send(PBT_APMSUSPEND);consume(next);
    const auto same=currentPowerGeneration();const auto sameFan=fixtureFanCount;
    at(nowTick+297);const auto repeated=send(PBT_APMSUSPEND);
    at(nowTick+5);const auto following=send(PBT_APMRESUMESUSPEND);
    consume(repeated);
    check(currentPowerGeneration()==same&&fixtureFanCount==sameFan&&
          g_sgConfirmedSuspendReceiptSequence==next.sequence&&!hardwareWriteAllowed(),
          "C8: a following wake split duplicate callbacks");
    consume(following);
    check(g_powerLifecycle==PowerLifecycle::Ready&&!g_sleepPowerDispatch.hasPending(),
          "C8: following wake was lost");
    // A window duplicate of the callback suspend must not count as a new
    // callback cycle, even with an intervening resume.
    at(nowTick+2000);consume(send(PBT_APMSUSPEND));
    const auto windowGen=currentPowerGeneration();const auto windowFan=fixtureFanCount;
    at(nowTick+79);consume(send(PBT_APMRESUMEAUTOMATIC));
    at(nowTick+218);broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
    check(currentPowerGeneration()==windowGen&&fixtureFanCount==windowFan,
          "C8: window echo created a new callback generation");
    // Win5 4684, 10-13: both intervening returns were unclaimed while
    // Windows continued the existing Modern Standby session.
    at(nowTick+2000);consume(send(PBT_APMRESUMECRITICAL));
    at(nowTick+2000);consume(send(PBT_APMSUSPEND));
    const auto modernGen=currentPowerGeneration();const auto pauses=suspendQueued;
    g_sgModernStandbyActive=true;g_sgModernStandbyGeneration=modernGen;
    g_powerLifecycle=PowerLifecycle::Suspended;
    at(nowTick+5831200);const auto heldAuto=send(PBT_APMRESUMEAUTOMATIC);
    const auto heldButton=send(PBT_APMRESUMESUSPEND);
    at(nowTick+175);const auto continued=send(PBT_APMSUSPEND);
    consume(heldAuto);consume(heldButton);consume(continued);
    check(currentPowerGeneration()==modernGen&&g_sgModernStandbyActive&&suspendQueued==pauses&&
          g_sgConfirmedSuspendReceiptSequence==continued.sequence&&!hardwareWriteAllowed(),
          "Win5 4684: unresolved S0 continuation created another game suspension");
   }
  }else if(selected.starts_with("suspend-read-")){
   fixtureIdentity=11;g_sgPauseResume=true;g_sgDefocusGame=true;
   fixtureUseNativeQueue=true;g_idleSessionDisplayState=1;
   const auto before=currentPowerGeneration();
   const bool success=selected=="suspend-read-ahead"||selected=="suspend-read-pause-only"||
      selected=="suspend-read-refresh"||selected=="suspend-read-wake";
   if(selected=="suspend-read-pause-only")g_sgDefocusGame=false;
   if(selected=="suspend-read-no-game")fixtureIdentity=0;
   delayRead=selected=="suspend-read-late";
   suspendConfiguredMode=selected=="suspend-read-policy"?SgSleepMode::ButtonPolicyUnconfirmed:SgSleepMode::S3;
   const auto display=[&](DWORD state){
    POWERBROADCAST_SETTING data{};data.PowerSetting=ymcc::idle::sessionDisplay;
    data.DataLength=sizeof(state);std::memcpy(data.Data,&state,sizeof(state));
    broadcast(g_hwnd,WM_POWERBROADCAST,PBT_POWERSETTINGCHANGE,reinterpret_cast<LPARAM>(&data));
   };
   const bool warm=selected!="suspend-read-cold"&&selected!="suspend-read-no-game";
   if(selected!="suspend-read-cold"){
    sleepButtonPreflight::refresh();
    at(nowTick+2500);sleepButtonPreflight::refresh();
    check(readSubmissions==unsigned(warm),"coalesce refresh and avoid idle policy IO");
   }
   if(selected=="suspend-read-refresh"){
    at(nowTick+10000);sleepButtonPreflight::refresh();
    check(readSubmissions==2,"refresh while the same game is running");
   }
   const auto reads=readSubmissions;
   display(0);
   check(bool(sleepButtonPreflight::ticket)==warm&&readSubmissions==reads&&
         !visits["ordinary-queue-entry"]&&currentPowerGeneration()==before&&
         g_powerLifecycle==PowerLifecycle::Ready&&!requestCount,"display cannot start a read or pause");
   if(selected=="suspend-read-source")++fixtureRevision;
   if(selected=="suspend-read-relit")display(1);
   if(selected=="suspend-read-changed")++fixtureIdentity;
   if(selected=="suspend-read-button"||selected=="suspend-read-scheme"){
    POWERBROADCAST_SETTING data{};
    data.PowerSetting=selected=="suspend-read-button"?GUID_POWERBUTTON_ACTION:YM_GUID_ACTIVE_POWERSCHEME;
    data.DataLength=sizeof(DWORD);
    broadcast(g_hwnd,WM_POWERBROADCAST,PBT_POWERSETTINGCHANGE,reinterpret_cast<LPARAM>(&data));
    check(!sleepButtonPreflight::ticket,"plan or button change revokes ticket");
   }
   at(nowTick+(selected=="suspend-read-expired"?15001:25));
   bool queuedBeforeLog=false;
   fixtureResumeStageHook=[&](const char* stage){
    if(std::strcmp(stage,"ordinary-queue-entry")==0)queuedBeforeLog=fixtureFanCount==1&&!visits["device-log"];
    if(selected=="suspend-read-wake"&&std::strcmp(stage,"device-log")==0){
     at(nowTick+64516);
     check(suspendResumeSubscriptionCallback(nullptr,PBT_APMRESUMECRITICAL,nullptr)==ERROR_SUCCESS,"late wake while logging");
    }
   };
   if(!success)suspendConfiguredMode=SgSleepMode::S4;
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
   fixtureResumeStageHook=nullptr;
   if(delayRead){
    check(pendingRead!=0,"pending read started");
    suspendConfiguredMode=SgSleepMode::S3;
    sleepButtonPreflight::readMode(nullptr,reinterpret_cast<void*>(pendingRead));
   }
   check(!sleepButtonPreflight::ticket&&visits["ordinary-queue-entry"]==int(success),"only a fresh, successful read can match");
   SgWorkItem pause{};
   if(success){
    check(sgTakeWorkDeliveryLocked(pause)&&pause.pauseBeforeSteam&&!sgTakeWorkDeliveryLocked(pause),"single early pause");
    bool hit=false;
    for(const auto& [event,data]:facts)if(event=="sleep-game-pause-timing"&&data.at("buttonReadAhead")==true)hit=true;
    check(hit&&queuedBeforeLog&&visits["device-log"]==1,"one admission before device log");
    check(sgOrdinaryPauseCurrent(pause)==(selected!="suspend-read-wake"),"new wake still revokes a delayed worker");
    check(!sleepButtonPreflight::ticket,"one-shot admission");
   }else check(!sgTakeWorkDeliveryLocked(pause),"S4 veto preserved");
  }else if(selected=="display-only-no-power-transition"){
   const auto originalGeneration=currentPowerGeneration();
   const auto originalSerial=g_sharedPowerSuspendSerial.load();
   const auto setting=[&](const GUID& guid,DWORD state){
    POWERBROADCAST_SETTING data{};
    data.PowerSetting=guid;data.DataLength=sizeof(state);
    std::memcpy(data.Data,&state,sizeof(state));
    at(nowTick+1000);
    broadcast(g_hwnd,WM_POWERBROADCAST,PBT_POWERSETTINGCHANGE,reinterpret_cast<LPARAM>(&data));
    check(g_powerLifecycle==PowerLifecycle::Ready&&currentPowerGeneration()==originalGeneration&&
          g_sharedPowerSuspendSerial.load()==originalSerial&&g_hardwareWriteGate,
          "display notification preserves the current shared Ready and write gate");
    check(!suspendQueued&&!suspendLeafCalls&&!requestCount&&!resumeCount&&!fixtureWakeQueueCalls&&
          !g_sleepPowerDispatch.hasPending()&&!g_sleepPowerDispatch.pendingSuspend(),
          "display notification alone creates no sleep or wake work");
   };
   setting(YM_GUID_MONITOR_POWER_ON,0);
   setting(YM_GUID_MONITOR_POWER_ON,1);
   setting(ymcc::idle::sessionDisplay,0);
   setting(ymcc::idle::sessionDisplay,0);
   setting(ymcc::idle::sessionDisplay,2);
   setting(ymcc::idle::sessionDisplay,1);
  }else if(selected.rfind("common-s4-",0)==0){
   const bool inputRevoked=selected=="common-s4-input-revocation";
   const bool releaseRevoked=selected=="common-s4-input-release-revocation";
   fixtureUseNativeQueue=true;fixtureCommonScope=true;keepInput=inputRevoked;g_sgWorkQ.clear();
   const auto generation=currentPowerGeneration();const auto serial=g_sharedPowerSuspendSerial.load();
   const bool ownClose=selected=="common-s4-own-gate-close";
   g_powerLifecycle=(ownClose||inputRevoked||releaseRevoked)?PowerLifecycle::Suspended:PowerLifecycle::Resuming;
   nowFile+=100;
   fault=selected;
   handleS4(generation,static_cast<LPARAM>(nowFile));
   SgWorkItem item{};
   if(ownClose){
    check(sgTakeWorkDeliveryLocked(item)&&item.wakeOriginal107==nowFile&&item.wakeSuspendSerial==serial+1,
          "S4 carries its original 107 across its own gate close");
   }else{
    check(faultHit,"selected interleaving happened inside the accepted original 107");
    check(!sgTakeWorkDeliveryLocked(item),"old S4 cannot take the newer common boundary");
    if(inputRevoked)check(!visits.contains("common-input-rescan"),
          "old S4 cannot arm InputHost rescan after its boundary is revoked during sensor resume");
    if(releaseRevoked)check(visits.contains("common-input-release")&&!visits.contains("common-input-reset"),
          "old S4 cannot reset input after its boundary is revoked during InputHost release");
   }
   fault.clear();nowFile+=100;
   handleS4(generation,static_cast<LPARAM>(nowFile));
   check(sgTakeWorkDeliveryLocked(item)&&item.generation==generation&&item.wakeOriginal107==nowFile&&
         item.wakeBoundaryMatches(g_sleepPowerDispatch.observedSleepBoundarySequence(),g_sharedPowerSuspendSerial.load()),
         "later 107 delivers with its own boundary");
   check(!sgTakeWorkDeliveryLocked(item),"S4 delivered exactly once");
  }else if(selected.rfind("sensor-query-",0)==0){
   if(!(selected=="sensor-query-normal"||selected=="sensor-query-capture-allocation"||selected=="sensor-query-refused-allocation"||selected=="sensor-query-diagnostic-double"||selected=="sensor-query-already-paused"||selected=="sensor-query-inactive"))throw std::runtime_error("unknown exact sensor broadcast scenario");
   g_machineIdentity.family=YmccFamily::Unknown;keepInput=false;fault.clear();
   const bool paused=selected=="sensor-query-already-paused",inactive=selected=="sensor-query-inactive";
   const bool inject=selected=="sensor-query-capture-allocation"||selected=="sensor-query-refused-allocation"||selected=="sensor-query-diagnostic-double";
   fixtureSensorFault=inject?1:0;fixtureSensorAccepted=selected!="sensor-query-refused-allocation";failFailureLog=selected=="sensor-query-diagnostic-double";
   g_sensorActivePower.store(std::make_shared<FixtureSensorLease>());g_inputCaptureReady=!inactive;g_inputCaptureSensorsSuspended=paused;g_sensorWakePollActive=true;
   const auto before=currentPowerGeneration();const auto requestsBefore=requestCount;
   bool escaped=false;try{broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMQUERYSUSPEND,0);}catch(...){escaped=true;}
   check(!escaped,"sensor diagnostic argument allocation must not escape shared query delivery");
   check(faultHit==inject,"exact original sensor JSON allocation must execute only when selected");
   check(currentPowerGeneration()==before+1&&suspendQueued==1,"sensor observer failure cannot block original generation and pause delivery");
   check(fixtureSensorCancels==1,"original sensor scope cancellation occurs once before diagnostics");
   check(fixtureSensorPosts==((paused||inactive)?0u:1u),"original sensor command submission remains exact and is never replayed");
   check(fixtureSensorBindings==((paused||inactive)?0u:1u)&&fixtureSensorResets==fixtureSensorBindings,"original sink invalidation precedes diagnostic failure");
   if(!paused&&!inactive)check(g_inputCaptureSensorsSuspended&&!g_sensorWakePollActive,"partial sensor pause remains true,not forged as cleanup completion");
   if(inject)check(fixtureSensorCaptures==0&&fixtureSensorDomainLogs==0,"failed argument cannot pretend that later diagnostics ran");
   if(!inject&&!paused&&!inactive)check(fixtureSensorCaptures==1&&fixtureSensorDomainLogs==1,"normal original sensor receipts remain emitted");
   fixtureSensorFault=0;broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
   check(currentPowerGeneration()==before+1&&suspendQueued==1&&fixtureSensorCancels==1,"confirmation does not replay an uncertain sensor call or duplicate pause");
   check(!g_sleepPowerDispatch.hasPending()&&g_sleepPowerDispatch.snapshot()["consumerActive"]==false,"original receipt owner fully returns");
   check(requestCount==requestsBefore&&!sgSleepRetryActive(),"sensor log failure cannot request sleep or spend retry allowance");
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMECRITICAL,0);check(g_powerLifecycle==PowerLifecycle::Ready&&!frozen,"later original shared wake still completes");
  }else if(selected.rfind("journal-",0)==0){
   if(!(selected=="journal-query-normal"||selected=="journal-bare-normal"||selected=="journal-query-armed-record"||selected=="journal-bare-armed-record"||selected=="journal-query-origin-record"||selected=="journal-bare-origin-record"||selected=="journal-query-classification-record"||selected=="journal-bare-classification-record"||selected=="journal-bare-monitor-record"||selected=="journal-query-marker-allocation"||selected=="journal-bare-marker-allocation"))throw std::runtime_error("unknown exact journal scenario");
   fixtureActualJournal=true;fixtureActualRecordCalls=0;fixtureRecordWillFail=false;fixtureMarkerFault=selected.find("marker-allocation")!=std::string::npos;
   platformAoAc=true;keepInput=false;SG_FACT_LOG=(fspath::path(argv[0]).parent_path()/L"sleep-facts.jsonl").wstring();
   const bool query=selected.rfind("journal-query-",0)==0;
   const bool normal=selected.find("normal")!=std::string::npos;
   const bool inherited=selected.find("origin-record")!=std::string::npos;
   const bool classified=selected.find("classification-record")!=std::string::npos;
   const bool monitor=selected.find("monitor-record")!=std::string::npos;
   fixtureRecordTarget=inherited?"sleep-intent-origin-inherited":classified?"resume-classification-stopped":monitor?"monitor-entry-failure-canceled":normal||fixtureMarkerFault?"":"non-user-wake-armed";
   fault=selected;const auto before=currentPowerGeneration();const auto requestsBefore=requestCount;
   if(inherited){g_sgLastPowerButtonSleepIntentFileTime=nowFile;g_sgLatestUserSleepEntryFileTime=nowFile-10000;}
   if(classified)g_sgResumeClassification.generation=before;
   if(monitor){g_monitorEntryFailureTimerArmed=true;g_monitorEntryFailureGeneration=before;g_monitorEntryFailureIntent=nowFile;g_monitorEntryFailureDeadline=nowTick+5000;monitorTimerDue=nowTick+5000;}
   bool escaped=false;try{broadcast(g_hwnd,WM_POWERBROADCAST,query?PBT_APMQUERYSUSPEND:PBT_APMSUSPEND,0);}catch(...){escaped=true;}
   check(!escaped,"actual journal allocation cannot escape original sleep delivery");
   check(faultHit!=normal,"selected real original recorder or trigger marker allocation must execute exactly once");
   if(fixtureMarkerFault)check(!fixtureMarkerFormatterReturned,"fault is in original std::to_string allocation before formatter returns");
   check(fixtureActualRecordCalls>0,"complete original record body runs with its real decorator and owned file journal");
   check(currentPowerGeneration()==before+1&&suspendQueued==1,"diagnostics cannot strand the owned generation before original pause delivery");
   check(g_sgTask.generation==before+1&&g_sgRepairEligible&&g_sgSleepCycleActive,"original complete trigger initialization remains current");
   check(g_sgResumeClassification.generation==0,"old classification wait is fully retired");
   if(inherited)check(g_sgLastPowerButtonSleepIntentFileTime==nowFile-10000,"original admitted kernel entry refines time despite failed diagnostic");
   if(monitor)check(!g_monitorEntryFailureTimerArmed&&!g_monitorEntryFailureGeneration&&!g_monitorEntryFailureIntent&&!g_monitorEntryFailureDeadline&&!monitorTimerDue,"canceled monitor owns no stale state after its real journal fails");
   if(query)broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
   check(suspendQueued==1&&currentPowerGeneration()==before+1,"confirming notification cannot duplicate or replace original pause");
   check(g_sleepPowerDispatch.snapshot()["consumerActive"]==false&&!g_sleepPowerDispatch.hasPending(),"original receipt ownership completes");
   check(requestCount==requestsBefore&&!sgSleepRetryActive(),"diagnostic failure cannot request sleep or spend original retry allowance");
   fixtureRecordTarget="";fixtureMarkerFault=false;fault.clear();broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMECRITICAL,0);
   check(g_powerLifecycle==PowerLifecycle::Ready&&!frozen,"later original critical wake finishes shared recovery");
  }else if(selected=="classic-interactive-original-cutoff"||selected=="critical-resume-original-cutoff"||
           selected=="modern-interactive-original-cutoff"||selected=="handheld-interactive-original-cutoff"){
   using Receipt=ymcc::sleeppower::Dispatch::Receipt;
   const bool critical=selected=="critical-resume-original-cutoff";
   platformAoAc=selected=="modern-interactive-original-cutoff"||selected=="handheld-interactive-original-cutoff";
   keepInput=selected=="handheld-interactive-original-cutoff";fixtureCommonScope=true;
   g_sgModernStandbyActive=false;
   g_powerLifecycle=PowerLifecycle::Suspended;
   const auto gen=currentPowerGeneration();
   const auto origin=nowFile;
   g_sgLastPowerButtonSleepIntentFileTime=origin;
   g_sgLatestUserSleepEntryFileTime=origin;
   check(g_sgAutomaticSleepBudget.consume(),"classic cutoff: could not seed one charged retry");
   at(nowTick+2000);
   Receipt wake;
   // The ingress FILETIME can fall between two whole tick milliseconds.
   g_sleepPowerDispatch.callback(critical?PBT_APMRESUMECRITICAL:PBT_APMRESUMESUSPEND,nowTick,[&](Receipt r){wake=r;return true;},nowFile-3217);
   at(nowTick+1000);const auto successor=nowFile;
   at(nowTick+1000);
   broadcast(g_hwnd,kSleepPowerForwardMessage,wake.type,static_cast<LPARAM>(wake.sequence));
   const auto interactive=ymcc::sleeppower::nativeWakeFacts.snapshot().interactiveResume;
   check(interactive.generation==gen&&interactive.receiptTick==wake.tick&&interactive.eventFileTime==wake.fileTime100ns,
      "interactive proof drifted from the original broadcast timestamp");
   check(fixtureWakeQueueCalls==1&&fixtureWakeQueueGeneration==gen&&fixtureWakeQueueKind==static_cast<int>(SgWork::WakeSuspend),
      "classic cutoff: original interactive wake did not enqueue its ordinary recovery");
   check(!g_sgLastPowerButtonSleepIntentFileTime.load()&&g_sgClosedSleepIntentFileTime.load()==wake.fileTime100ns&&
      successor>g_sgClosedSleepIntentFileTime.load(),"broadcast cutoff: delayed resume closed newer original intent");
   check(g_sgAutomaticSleepBudget.requests()==1&&!requestCount,"classic cutoff: interactive broadcast cannot grant a new automatic budget or send");
  }else if(selected=="classic-fallback-stale-interactive"){
   using Mode=ymcc::sleeprequest::Mode;
   using Receipt=ymcc::sleeppower::Dispatch::Receipt;
   platformAoAc=true;keepInput=false;fixtureCommonScope=true;
   g_powerLifecycle=PowerLifecycle::Suspended;
   g_sgModernStandbyActive=true;
   g_sgAutomaticSleepTarget=Mode::Sleep;
   const auto gen=currentPowerGeneration();
   check(g_sgAutomaticSleepBudget.consume(),"classic fallback control could not seed one used request");
   at(nowTick+1000);
   Receipt old;
   g_sleepPowerDispatch.callback(PBT_APMRESUMESUSPEND,nowTick,[&](Receipt receipt){old=receipt;return true;},nowFile);
   at(nowTick+1000);
   check(old.fileTime100ns<nowFile&&g_sgCancellationReady.bind(gen,old.fileTime100ns,0),"classic fallback control could not seed an older receipt and a bound cancellation");
   g_sgLatestSleepEntryFileTime=nowFile;
   broadcast(g_hwnd,kSleepPowerForwardMessage,old.type,static_cast<LPARAM>(old.sequence));
   check(!fixtureWakeQueueCalls&&g_powerLifecycle==PowerLifecycle::Suspended,"stale receipt unexpectedly queued recovery");
   check(g_sgAutomaticSleepTarget==Mode::Sleep&&g_sgModernStandbyActive,"stale interactive receipt discarded the pending classic fallback");
   check(!visits["steam-close"]&&!visits["steam-interactive"],"stale classic interactive receipt notified Steam before validation");
   check(!g_sleepPowerDispatch.hasPending(),"stale receipt must still retire its delivery");
   at(nowTick+6000);
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMESUSPEND,0);
   check(fixtureWakeQueueCalls==1&&fixtureWakeQueueKind==static_cast<int>(SgWork::WakeSuspend),"later valid receipt did not queue the classic wake exactly once");
   check(visits["steam-close"]==1&&visits["steam-interactive"]==1,"valid classic interactive receipt lost its Steam notifications");
   check(g_sgAutomaticSleepTarget==Mode::None&&!g_sgModernStandbyActive&&g_sgAutomaticSleepBudget.requests()==1,
         "valid fallback wake did not retire its marker or refilled its physical-button budget");
  }else if(selected=="resume-dispatch-consumer-journal-506"){
   static const char* stage=nullptr;static ULONGLONG entry=0;static int reason=0;static unsigned injected=0;
   unsigned failed=0;
   for(const auto code:{PBT_APMRESUMEAUTOMATIC,PBT_APMRESUMESUSPEND,PBT_APMRESUMECRITICAL})for(const int row:{0,1,2,3,4}){
    if(row==1&&code==PBT_APMRESUMEAUTOMATIC)continue;
    reset(false);g_sgKernelCycles.reset();platformAoAc=false;visits.clear();fixtureCommonScope=true;
    fixtureWakeQueueCalls=0;fixtureWakeQueueGeneration=0;fixtureWakeQueueKind=-1;keepInput=false;
    g_powerLifecycle=PowerLifecycle::Suspended;g_hardwareWriteGate=false;g_inputReady=false;
    const auto gen=currentPowerGeneration();
    ymcc::sleeppower::Dispatch::Receipt r;
    g_sleepPowerDispatch.callback(code,nowTick,[&](const auto& receipt){r=receipt;return true;},nowFile);
    at(nowTick+1); entry=row==4?r.fileTime100ns:r.fileTime100ns+1;reason=row==3?12:1;injected=0;
    stage=row==1?"steam-interactive":row==2?"journal":"steam-close";
    fixtureResumeStageHook=[](const char* name){if(std::strcmp(name,stage)==0){++injected;g_sgKernelCycles.record(506,{entry,currentPowerGeneration(),reason});}};
    broadcast(g_hwnd,kSleepPowerForwardMessage,code,static_cast<LPARAM>(r.sequence));
    fixtureResumeStageHook=nullptr;
    const bool stale=row<3;
    const unsigned interactive=(code!=PBT_APMRESUMEAUTOMATIC&&row!=0)?1:0;
    const bool correct=fixtureWakeQueueCalls==unsigned(!stale)&&visits["steam-close"]==1&&visits["steam-interactive"]==interactive&&
      visits["journal"]==unsigned(row>=2)&&currentPowerGeneration()==gen&&
      g_powerLifecycle==(stale?PowerLifecycle::Suspended:PowerLifecycle::Resuming);
    std::cout<<"RESUME_DISPATCH_CONSUMER_506 "<<json{{"code",code},{"row",row},{"correct",correct},{"queue",fixtureWakeQueueCalls},
     {"steamClose",visits["steam-close"]},{"interactive",visits["steam-interactive"]},{"journal",visits["journal"]}}.dump()<<std::endl;
    check(injected==1&&!g_sleepPowerDispatch.hasPending()&&g_sgLatestSleepEntryFileTime.load()==0,"resume consumer fixture did not isolate journal ingress");
    failed+=!correct;
   }
   check(!failed,"broadcast continued downstream recovery across a newer revoking kernel entry");
  }else if(selected=="ordered-resume-journal-506"){
   for(const auto code:{PBT_APMRESUMEAUTOMATIC,PBT_APMRESUMESUSPEND,PBT_APMRESUMECRITICAL})for(const int order:{-1,0,1}){
    reset(false);g_sgKernelCycles.reset();platformAoAc=false;visits.clear();fixtureCommonScope=true;
    fixtureWakeQueueCalls=0;fixtureWakeQueueGeneration=0;fixtureWakeQueueKind=-1;keepInput=false;
    g_powerLifecycle=PowerLifecycle::Suspended;g_hardwareWriteGate=false;g_inputReady=false;
    // No published button intent/entry; the already accepted Windows journal
    // record is the only newer boundary visible before window delivery.
    const auto gen=currentPowerGeneration();
    ymcc::sleeppower::Dispatch::Receipt r;
    g_sleepPowerDispatch.callback(code,nowTick,[&](const auto& receipt){r=receipt;return true;},nowFile);
    check(r.sequence&&r.fileTime100ns==nowFile,"journal return: missing original resume receipt");
    const auto stamp=order<0?r.fileTime100ns-1:order>0?r.fileTime100ns+1:r.fileTime100ns;
    at(nowTick+1);g_sgKernelCycles.record(506,{stamp,gen,7});
    const auto readbackHints=fixtureWakeReadbackHints;
    broadcast(g_hwnd,kSleepPowerForwardMessage,code,static_cast<LPARAM>(r.sequence));
    const bool stale=order>0;
    std::cout<<"RESUME_RETURN_JOURNAL_506 "<<json{{"code",code},{"order",order},{"queue",fixtureWakeQueueCalls},
     {"steamClose",visits["steam-close"]},{"interactive",visits["steam-interactive"]},
     {"sensorResume",visits["sensor-resume"]},{"phase",static_cast<int>(g_powerLifecycle.load())}}.dump()<<std::endl;
    check(!g_sleepPowerDispatch.hasPending()&&g_sgKernelCycles.latest().entry.at==stamp&&g_sgLatestSleepEntryFileTime.load()==0,
     "journal return: receipt not retired or fixture published the entry");
    check(fixtureWakeReadbackHints==readbackHints+(stale?0:1),
      "journal return: rejected receipt triggered kernel wake readback or current receipt lost it");
    if(stale)check(!fixtureWakeQueueCalls&&g_powerLifecycle==PowerLifecycle::Suspended&&currentPowerGeneration()==gen&&
      !visits["steam-close"]&&!visits["steam-interactive"]&&!visits["sensor-resume"]&&!g_hardwareWriteGate,
      "journal return: retired resume crossed successor recovery boundary");
    else check(fixtureWakeQueueCalls==1&&g_powerLifecycle==PowerLifecycle::Resuming&&visits["steam-close"]==1,
      "journal return: same/older 506 blocked normal recovery");
   }
  }else if(selected=="ordered-delayed-automatic-after-critical"||selected=="ordered-delayed-interactive-after-critical"||selected=="ordered-delayed-wake-new-suspend"||selected=="ordered-distinct-wakes-with-window-backlog"){
   using Receipt=ymcc::sleeppower::Dispatch::Receipt;
   const auto enqueue=[&](ULONG type){Receipt r;g_sleepPowerDispatch.callback(type,nowTick,[&](Receipt receipt){r=receipt;return true;},nowFile);return r;};
   const auto deliver=[&](const Receipt& r){broadcast(g_hwnd,kSleepPowerForwardMessage,r.type,static_cast<LPARAM>(r.sequence));};
   g_powerLifecycle=PowerLifecycle::Suspended;
   fixtureCommonScope=true;keepInput=false;
   const auto originalGeneration=currentPowerGeneration();
   const auto critical=enqueue(PBT_APMRESUMECRITICAL);
   const bool distinct=selected=="ordered-distinct-wakes-with-window-backlog";
   at(nowTick+(distinct?6000:50));
   const bool interactive=selected=="ordered-delayed-interactive-after-critical";
   const auto automatic=enqueue(interactive?PBT_APMRESUMESUSPEND:PBT_APMRESUMEAUTOMATIC);
   deliver(critical);
   check(g_powerLifecycle==PowerLifecycle::Resuming&&fixtureWakeQueueCalls==1&&currentPowerGeneration()==originalGeneration,
         "critical wake must start the one current recovery");
   check(recordPowerResumeReady(originalGeneration,capturePowerResumeBoundary(),true),"seed current worker Ready receipt");
   g_powerLifecycle=PowerLifecycle::Ready;g_hardwareWriteGate=true;
   if(!distinct)at(nowTick+6000);
   check(g_sleepPowerDispatch.pendingReplay().sequence==automatic.sequence,"retain delayed automatic receipt for ordered delivery");
   if(distinct){
    deliver(automatic);
    check(g_powerLifecycle==PowerLifecycle::Resuming&&currentPowerGeneration()==originalGeneration+1&&fixtureWakeQueueCalls==2,
          "window backlog cannot collapse wakes received outside the duplicate window");
    check(!g_sleepPowerDispatch.hasPending()&&!g_sleepPowerDispatch.pendingSuspend(),"distinct wake settles its delivery receipt");
   }else if(selected=="ordered-delayed-wake-new-suspend"){
    const auto suspend=enqueue(PBT_APMSUSPEND);
    deliver(automatic);
    check(g_sleepPowerDispatch.pendingSuspend()&&fixtureWakeQueueCalls==1,"new suspend quarantines the old wake");
    deliver(suspend);
    check(g_powerLifecycle==PowerLifecycle::Suspending&&currentPowerGeneration()==originalGeneration+1,"new suspend advances the real lifecycle");
    deliver(automatic);
    check(!g_sleepPowerDispatch.hasPending()&&fixtureWakeQueueCalls==2,"new suspend permanently retires the old delayed wake");
    at(nowTick+6000);
    const auto currentWake=enqueue(PBT_APMRESUMECRITICAL);
    deliver(currentWake);
    check(g_powerLifecycle==PowerLifecycle::Resuming&&currentPowerGeneration()==originalGeneration+1&&
          fixtureWakeQueueCalls==3&&fixtureWakeQueueGeneration==currentPowerGeneration(),
          "a valid wake still starts recovery for the new suspend generation");
    deliver(automatic);
    check(!g_sleepPowerDispatch.hasPending()&&!g_sleepPowerDispatch.pendingSuspend()&&fixtureWakeQueueCalls==3,
          "another stale delivery cannot reopen or block the new recovery");
   }else{
   deliver(automatic);
   check(!g_sleepPowerDispatch.hasPending()&&!g_sleepPowerDispatch.pendingSuspend(),"automatic receipt completes without holding the power fence");
   check(g_powerLifecycle==PowerLifecycle::Ready&&g_hardwareWriteGate&&currentPowerGeneration()==originalGeneration&&fixtureWakeQueueCalls==(interactive?2u:1u),
         "a delayed automatic receipt from the same receive window must not start a second recovery");
   const auto later=enqueue(PBT_APMRESUMEAUTOMATIC);
   deliver(later);
   check(g_powerLifecycle==PowerLifecycle::Resuming&&currentPowerGeneration()==originalGeneration+1&&fixtureWakeQueueCalls==(interactive?3u:2u),
         "a genuinely later automatic ingress still supports a wake with no suspend broadcast");
   }
  }else if(selected.rfind("common-",0)==0){
   fixtureUseNativeQueue=selected.rfind("common-native-queue-",0)==0;
   fixtureCommonScope=true;fixtureWakeQueueCalls=0;fixtureWakeQueueGeneration=0;fixtureWakeQueueKind=-1;
   g_powerLifecycle=PowerLifecycle::Suspended;g_inputReady=false;g_hardwareWriteGate=false;
   g_sgInSuspend=true;g_sgGameActuallySuspended=true;frozen=true;keepInput=selected=="common-native-queue-keep-allocation"||selected=="common-keep-journal-allocation"||selected=="common-handheld"||selected=="common-input-rescan";
   const auto originalGeneration=currentPowerGeneration();
   fault=selected=="common-native-queue-entry-allocation"?"common-entry-allocation":selected=="common-native-queue-keep-allocation"?"common-keep-journal-allocation":selected;failFailureLog=selected=="common-diagnostic-double";
   if(fixtureUseNativeQueue){g_sgWorkQ.clear();g_sgWorkWakeRevision=0;g_sgManualPauseSerial=13;g_sgLastQueuedGameWake={};}
   if(selected=="common-native-queue-allocation-fails"){bool prepared=false;for(unsigned i=0;i<64;++i){failNextAllocation=true;try{g_sgWorkQ.push_back(SgWorkItem{SgWork::WakeAutomatic,100+i});failNextAllocation=false;}catch(const std::bad_alloc&){prepared=true;break;}}check(prepared,"controlled deque capacity reaches its real next allocation");}
   if(fault=="common-entry-allocation"||selected=="common-diagnostic-double")failNextAllocation=true;
   const bool retry=selected=="common-retry-automatic";
   const bool duplicate=selected=="common-duplicate-automatic"||selected=="common-duplicate-interactive";
   if(retry){g_sgRetryInProgress=true;g_sgTask.retryKind=SgRetryKind::EntryFailure;g_sgTask.retryAttempt=2;g_sgTask.mode=SgSleepMode::S3;}
   if(duplicate){
    g_powerLifecycle=PowerLifecycle::Resuming;
    if(!recordPowerResumeReady(originalGeneration,capturePowerResumeBoundary(),true))
     throw std::runtime_error("could not seed the committed duplicate Ready receipt");
    g_powerLifecycle=PowerLifecycle::Ready;g_hardwareWriteGate=true;g_lastResumeNotifyTick=nowTick;frozen=false;g_sgSleepCycleActive=false;g_sgTask={};
   }
   const auto work=retry||selected=="common-duplicate-automatic"?SgWork::WakeAutomatic:SgWork::WakeSuspend;
   bool escaped=false;try{handlePowerResumeNotification(work,"fixture-common-entry");}catch(...){escaped=true;}
   check(!escaped,"independent common entry consumer cannot escape and suppress lifecycle queue");
   check(currentPowerGeneration()==originalGeneration,"original sleeping/duplicate generation stays unchanged");
   const unsigned expectedQueue=retry||selected=="common-duplicate-automatic"?0:1;
   if(fixtureUseNativeQueue){SgWorkItem consumed{};fixtureWakeQueueCalls=0;while(sgTakeWorkDeliveryLocked(consumed))if(consumed.generation==originalGeneration){++fixtureWakeQueueCalls;fixtureWakeQueueGeneration=consumed.generation;fixtureWakeQueueKind=static_cast<int>(consumed.kind);check(consumed.wakeManualPauseFence==13,"delivered wake retains original manual-pause fence");}check(g_sgWorkWakeRevision==1&&g_sgLastQueuedGameWake.generation==originalGeneration&&g_sgLastQueuedGameWake.wakeManualPauseFence==13,"actual native deque accepted once and retained original explicit-wake fence");}
   check(fixtureWakeQueueCalls==expectedQueue,"original retry and duplicate policy decides exact lifecycle queue count");
   if(expectedQueue)check(fixtureWakeQueueGeneration==originalGeneration&&fixtureWakeQueueKind==static_cast<int>(work),"original queue kind and generation remain exact");
   if(!retry&&!duplicate){check(g_powerLifecycle==PowerLifecycle::Resuming&&frozen,"UI admission queues work without resuming exact game lease itself");check(g_lastResumeNotifyTick==nowTick,"original receive-time anchor is retained");}
   if(retry)check(sgSleepRetryActive()&&g_sgTask.retryAttempt==2&&frozen,"automatic retry observation cannot cancel or release held lease");
   if(duplicate)check(g_powerLifecycle==PowerLifecycle::Ready&&g_hardwareWriteGate,"recently committed duplicate cannot reopen a transition");
   if(!retry&&!duplicate&&selected!="common-normal"&&selected!="common-native-queue-normal")check(faultHit,"requested real argument allocation or observer boundary must execute");
   if(selected=="common-native-queue-normal"||selected=="common-native-queue-allocation-fails"){
    const bool retained=selected=="common-native-queue-allocation-fails";
    for(const bool projectedOnly:{false,true}){
    if(retained){bool primed=false;for(unsigned i=0;i<64;++i){failNextAllocation=true;try{g_sgWorkQ.push_back({SgWork::WakeAutomatic,100+i});failNextAllocation=false;}catch(const std::bad_alloc&){primed=true;break;}}check(primed,"real deque allocation boundary reachable");}
    const auto initial=g_sgWorkWakeRevision;
    const auto oldFence=g_sgLastQueuedGameWake.wakeManualPauseFence;
    failNextAllocation=retained;fixtureActualQueue(SgWork::WakeSuspend,originalGeneration,0);
    check(!failNextAllocation&&g_sgWorkWakeRevision==initial+1,"old WakeSuspend published through expected queue path");
    if(retained)check(g_sgRetainedWorkDelivery[static_cast<size_t>(SgWork::WakeSuspend)].order!=0,"old wake used retained slot");
    check(g_sgLastQueuedGameWake.wakeManualPauseFence==oldFence,"same-boundary redelivery kept first accepted fence after pop");
    if(projectedOnly)++g_sharedPowerSuspendSerial;
    else {const auto sleep=g_sleepPowerDispatch.window(PBT_APMSUSPEND,nowTick+1);check(bool(sleep),"new raw sleep boundary published");
     g_sleepPowerDispatch.complete(sleep,nowTick+1);}
    const auto currentFence=++g_sgManualPauseSerial;
    failNextAllocation=retained;fixtureActualQueue(SgWork::WakeSuspend,originalGeneration,0);
    const bool newAccepted=g_sgWorkWakeRevision==initial+2;
    const bool allocated=!failNextAllocation;failNextAllocation=false;
    check(newAccepted&&allocated,"old same-generation wake swallowed current wake");
    if(retained)check(g_sgRetainedWorkDelivery[static_cast<size_t>(SgWork::WakeSuspend)].order!=0,"new wake used retained slot");
    ++g_sgManualPauseSerial;
    fixtureActualQueue(SgWork::WakeSuspend,originalGeneration,0);
    check(g_sgWorkWakeRevision==initial+2,"same-boundary duplicate wake was queued again");
    unsigned current=0;SgWorkItem consumed{};while(sgTakeWorkDeliveryLocked(consumed))if(consumed.kind==SgWork::WakeSuspend){++current;check(consumed.wakeManualPauseFence==currentFence,"current wake owns the new boundary fence and duplicate cannot widen it");}
    check(current==1&&!sgRetainedWorkDeliveryPendingLocked(),"stale wake was delivered or retained after current wake");
    }
    if(!retained){
     g_sgConfirmedSuspendGeneration=originalGeneration;
     const auto sequence=g_sleepPowerDispatch.observedSleepBoundarySequence();
     const auto observed=g_sleepPowerDispatch.observedSequence();
     const auto publication=g_sharedPowerPublicationRevision.load();
     const auto issued=g_sleepPowerDispatch.snapshot()["issued"].get<uint64_t>();
     const auto fence=g_sgLastQueuedGameWake.wakeManualPauseFence;
     fixtureActualQueue(SgWork::WakeSuspend,originalGeneration,0);
     check(g_sgWorkQ.size()==1&&g_powerLifecycle==PowerLifecycle::Resuming,
           "the original wake is queued while a confirmed generation is resuming");
     at(nowTick+10);broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMQUERYSUSPEND,0);
     SgWorkItem delivered{};
     check(sgTakeWorkDeliveryLocked(delivered)&&delivered.kind==SgWork::WakeSuspend&&
           delivered.generation==originalGeneration&&delivered.wakeManualPauseFence==fence,
           "a late query discarded the already accepted game wake");
     check(!sgTakeWorkDeliveryLocked(delivered)&&g_sleepPowerDispatch.observedSleepBoundarySequence()==sequence&&
           g_sleepPowerDispatch.observedSequence()==observed&&g_sleepPowerDispatch.snapshot()["issued"]==issued+1&&
           !g_sleepPowerDispatch.pendingSuspend()&&!g_sleepPowerDispatch.hasPending(),
           "the ignored query completes as evidence without advancing the active power boundary");
     at(nowTick+10);broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMQUERYSUSPEND,0);
     check(g_sharedPowerPublicationRevision.load()==publication,
           "late queries before and after taking a wake must not invalidate the public scope");
     check(delivered.wakeBoundaryMatches(g_sleepPowerDispatch.observedSleepBoundarySequence(),g_sharedPowerSuspendSerial.load()),
           "a late query invalidated the wake already taken by the worker");
     const auto successor=g_sleepPowerDispatch.window(PBT_APMSUSPEND,nowTick+1);
     check(bool(successor)&&!delivered.wakeBoundaryMatches(g_sleepPowerDispatch.observedSleepBoundarySequence(),g_sharedPowerSuspendSerial.load()),
           "a genuine new suspend must still invalidate the same taken wake");
     g_sleepPowerDispatch.complete(successor,nowTick+1);
     const auto resumes=resumeCount;
     sgRealWake("resume_suspend",originalGeneration,&delivered);
     check(frozen&&resumeCount==resumes,"actual wake admission rejects the taken wake after a genuine new suspend");
     fixtureActualQueue(SgWork::WakeSuspend,originalGeneration,0);
     check(sgTakeWorkDeliveryLocked(delivered),"current wake is claimable under the new boundary");
     at(nowTick+10);broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMQUERYSUSPEND,0);
     sgRealWake("resume_suspend",originalGeneration,&delivered);
     check(!frozen&&resumeCount==resumes+1,"actual wake admission reaches the game recovery port once after the ignored query");
     at(nowTick+10);
     const auto activeSuspend=g_sleepPowerDispatch.window(PBT_APMSUSPEND,nowTick);
     ymcc::sleeppower::Dispatch::Receipt forwardedWake;
     const bool posted=g_sleepPowerDispatch.callback(PBT_APMRESUMECRITICAL,nowTick+1,[&](const auto& receipt){forwardedWake=receipt;return true;});
     check(activeSuspend&&posted&&g_sleepPowerDispatch.pendingSuspend(),"ordered ingress keeps recovery blocked across the suspend and forwarded wake receipts");
     const auto currentGeneration=currentPowerGeneration();
     fixtureActualQueue(SgWork::WakeSuspend,currentGeneration,0);
     const auto acceptedRevision=g_sgWorkWakeRevision;
     check(!sgTakeWorkDeliveryLocked(delivered)&&g_sgWorkQ.size()==1,"a ready-to-dequeue wake must wait for receipt completion without surrendering the original item");
     g_sleepPowerDispatch.complete(activeSuspend,nowTick+1);
     check(g_sleepPowerDispatch.pendingSuspend()&&!sgTakeWorkDeliveryLocked(delivered),"completing only the older suspend does not release the worker while its wake is still pending");
     at(nowTick+10);broadcast(g_hwnd,kSleepPowerForwardMessage,forwardedWake.type,static_cast<LPARAM>(forwardedWake.sequence));
     check(!g_sleepPowerDispatch.pendingSuspend()&&g_sgWorkWakeRevision==acceptedRevision+1,"the final ordered completion signals the existing worker once");
     check(sgTakeWorkDeliveryLocked(delivered)&&delivered.kind==SgWork::WakeSuspend&&delivered.generation==currentGeneration&&
           delivered.wakeSleepSequence==activeSuspend.sequence&&!sgTakeWorkDeliveryLocked(delivered),"reuse the single original wake after the public fence closes its receipt");
    }
   }
  }else if(selected=="focus"){
   const auto originalGeneration=currentPowerGeneration();fault="focus";
   bool escaped=false;try{broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);}catch(...){escaped=true;}
   check(!escaped&&faultHit,"only admitted suspend runs focus cleanup, and its exception cannot escape");
   check(g_powerLifecycle==PowerLifecycle::Suspending&&currentPowerGeneration()==originalGeneration+1&&suspendQueued==1,"focus cleanup failure cannot block the original suspend owner");
   const auto proofCutoff=g_focusLightProofNotBefore.load();
   check(proofCutoff==nowTick&&visits["focus-end"]==1&&visits["focus"]==1,"admitted suspend retires isolation once");
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
   check(visits["focus-end"]==1&&visits["focus"]==1&&suspendQueued==1,"duplicate suspend cannot retire isolation again");
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMECRITICAL,0);
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMESUSPEND,0);
   check(visits["focus-end"]==1&&visits["focus"]==1&&g_focusLightProofNotBefore==proofCutoff,"wake and late interactive wake never clear a focus session or refresh its proof cutoff");
  }else if(selected=="argument-allocation"||selected=="normal"||selected=="journal"||selected=="capture"||selected=="device-log"||selected=="radial"||selected=="steam-close"||selected=="steam-interactive"||selected=="focus-observation"||selected=="msi-observation"||selected=="msi-completion"||selected=="failure-log"){
   g_powerLifecycle=PowerLifecycle::Suspended;g_sgInSuspend=true;g_sgGameActuallySuspended=true;frozen=true;
   if(selected!="normal")fault=selected=="failure-log"?"journal":selected;
   failFailureLog=selected=="failure-log";
   const auto prior=g_sleepPowerDispatch.observedSequence();
   bool escaped=false;try{broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMESUSPEND,0);}catch(...){escaped=true;}
   check(!escaped,"independent observer must not escape complete broadcast");
   check(!frozen&&g_powerLifecycle==PowerLifecycle::Ready,"actual primary wake branch must reach original resume owner");
   const auto receipt=g_sleepPowerDispatch.snapshot();
   check(receipt["consumerActive"]==false&&receipt["completed"]==prior+1,"receipt completes without active-consumer lock");
   if(selected=="msi-completion"&&!fixtureRawMsiCompletion)
    check(!faultHit,"removed MSI completion must not consume its old fault");
   else check(selected=="normal"||faultHit,"requested one-shot boundary must execute");
   check(visits["sensor-resume"]==0,"wake keeps original common owner rather than query-cancel sensor shortcut");
   check(visits["focus-end"]==0&&visits["focus"]==0&&g_focusLightProofNotBefore==0,"resume is not a focus isolation sleep boundary");
   check(visits["capture"]==1&&visits["device-log"]==1,"later independent observers execute once");
   check(visits["msi-completion"]==(fixtureRawMsiCompletion?1u:0u),"raw MSI completion matches the bound broadcast");
   check(visits["wallpaper"]==0&&visits["wallpaper-revoke"]==0,"raw resume does not queue wallpaper work or revoke its proof");
   if(selected=="radial"){
    const auto readyGeneration=currentPowerGeneration();
    // The synchronous worker port sets the phase only. Supply the same
    // committed Ready receipt that the original duplicate-entry cases use.
    g_powerLifecycle=PowerLifecycle::Resuming;
    if(!recordPowerResumeReady(readyGeneration,capturePowerResumeBoundary(),true))
     throw std::runtime_error("could not seed the committed radial Ready receipt");
    g_powerLifecycle=PowerLifecycle::Ready;
    const auto invalidations=mockRadialInvalidations,shutdowns=mockRadialShutdownCalls;
    fault.clear();g_radialOverlay.open=true;
    for(const auto edge:{PBT_APMRESUMEAUTOMATIC,PBT_APMRESUMESUSPEND,PBT_APMRESUMECRITICAL}){
     broadcast(g_hwnd,WM_POWERBROADCAST,edge,0);
     check(g_powerLifecycle==PowerLifecycle::Ready&&currentPowerGeneration()==readyGeneration,"late duplicate preserves the committed power episode");
     check(g_radialOverlay.active()&&mockRadialInvalidations==invalidations&&mockRadialShutdownCalls==shutdowns,"late duplicate cannot invalidate or close the newly opened wheel");
    }
    check(!g_sleepPowerDispatch.hasPending()&&g_sleepPowerDispatch.snapshot()["consumerActive"]==false,"late receipts return without holding delivery");
    // A real recovery discovered without a preceding Suspend creates a new
    // generation at the original common entry after the duplicate window.
    at(nowTick+6000);
    broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMESUSPEND,0);
    check(currentPowerGeneration()==readyGeneration+1&&!g_radialOverlay.active()&&mockRadialInvalidations==invalidations+1&&mockRadialShutdownCalls==shutdowns+1,"new recovery without a suspend retires the old wheel exactly once");
    g_radialOverlay.open=true;
    const auto wallpaperBefore=fixtureWallpaperOpen();
    at(nowTick+2000);
    broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
    check(currentPowerGeneration()==readyGeneration+2&&suspendQueued==1,"new shared suspend still owns one pause");
    check((fixtureWallpaperPublic?(visits["wallpaper-revoke"]==0&&fixtureWallpaperDeliverSuspend(wallpaperBefore+1)):
      visits["wallpaper-revoke"]==1)&&visits["wallpaper"]==0,"admitted suspend revokes wallpaper without scheduling a new read");
    check(!g_radialOverlay.active()&&mockRadialInvalidations==invalidations+2&&mockRadialShutdownCalls==shutdowns+2,"new shared suspend retires the active wheel exactly once");
    broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
    check(suspendQueued==1&&mockRadialInvalidations==invalidations+2&&mockRadialShutdownCalls==shutdowns+2,"duplicate suspend repeats neither pause nor wheel teardown");
    check(fixtureWallpaperPublic?(visits["wallpaper-revoke"]==0&&fixtureWallpaperDeliverSuspend(wallpaperBefore+1)):
      visits["wallpaper-revoke"]==1,"duplicate suspend cannot revoke a second time");
   }
  }else if(selected=="suspend-query-normal"||selected=="suspend-bare-normal"||selected=="suspend-query-notification-allocation"||selected=="suspend-bare-notification-allocation"||selected=="suspend-query-notification-allocation-double"){
   const bool query=selected.rfind("suspend-query-",0)==0;
   const bool inject=selected.find("allocation")!=std::string::npos;
   fault=selected;failFailureLog=selected=="suspend-query-notification-allocation-double";
   const auto before=currentPowerGeneration();const auto requestsBefore=requestCount;
   g_sgSleepQueryGateClosed=false;g_sgSleepQueryOwnsGeneration=false;
   bool escaped=false;try{if(query)broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMQUERYSUSPEND,0);else broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);}catch(...){escaped=true;}
   check(!escaped,"suspending notification argument allocation must not escape original broadcast");
   check(faultHit==inject,"only selected real JSON argument allocation fails");
   check(currentPowerGeneration()==before+1&&suspendQueued==1,"original pause delivery is queued exactly once after the generation is owned");
   if(query){
    check(g_sgSleepQueryOwnsGeneration&&g_powerLifecycle==PowerLifecycle::Suspending,"query keeps original cancellable ownership");
    check(fixtureFanCount==0&&visits["steam-prepare"]==0,"unconfirmed query cannot enqueue Fan or prepare Steam");
    broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
    check(!g_sgSleepQueryOwnsGeneration&&g_powerLifecycle==PowerLifecycle::Suspended,"confirmation closes query ownership");
    check(fixtureFanAtSteam==1&&fixtureFanCount==1&&fixtureFanGeneration==before+1&&fixtureFanBoundary==nowFile,
        "query confirmation schedules Fan before Steam, on the query generation and exact receipt");
    check(fixtureSteamOriginGeneration==before+1&&fixtureSteamOriginLifecycle==PowerLifecycle::Suspending&&fixtureSteamPrepareBoundary==nowFile,
        "query confirmation preserves its same-generation Steam boundary");
   }
   const auto suspensionRow=g_sleepPowerDispatch.snapshot()["recentDeliveries"].back();
   const auto expectedStages=json{{"beforePrivateConsumers",nowTick},{"beforeSharedSuspendBranch",nowTick},
     {"beforeFanSuspendCall",nowTick},{"afterFanSuspendCall",nowTick},{"afterSuspendDiagnostics",nowTick}};
   check(suspensionRow.value("receiptSequence",0ull)==g_sleepPowerDispatch.latestActualSuspend().sequence&&
         suspensionRow.value("suspendStageTicksMs",json::object())==expectedStages,
         "confirmed suspend attaches all five stages to its actual PBT receipt even with isolated diagnostic failure");
   if(!inject){
    check(fixtureFanAtSuspendJournal==1&&fixtureFanAtSleepCapture==1&&fixtureFanAtSleepLog==1,
          "confirmed Fan handoff is queued before all synchronous suspend diagnostics");
    unsigned records=0;bool originalJournal=false;
    for(const auto& [name,info]:facts)if(name=="power-broadcast"&&info.value("code",0u)==PBT_APMSUSPEND){
     ++records;originalJournal=info.value("generation",0ull)==before+(query?1:0)&&
        info.value("receiptFileTime100ns",0ull)==nowFile&&info.value("lifecycle",std::string{})==(query?"suspending":"ready");
    }
    check(records==1&&originalJournal,"deferred journal retains its exact ingress metadata without replay");
   }
   check(currentPowerGeneration()==before+1&&suspendQueued==1,"confirmation cannot replace or duplicate original queued pause");
   check(g_sleepPowerDispatch.snapshot()["consumerActive"]==false&&!g_sleepPowerDispatch.hasPending(),"all original receipts complete without an active delivery hold");
   check(requestCount==requestsBefore&&!sgSleepRetryActive(),"observer failure cannot request sleep or spend retry allowance");
   fault.clear();broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMESUSPEND,0);
   check(g_powerLifecycle==PowerLifecycle::Ready&&!frozen,"subsequent original wake can finish through common recovery owner");
   check(currentPowerGeneration()==before+1&&suspendQueued==1,"wake preserves exact pause generation and count");
  }else if(selected.starts_with("suspend-policy-")||selected.starts_with("suspend-nonsleep-")||selected.starts_with("suspend-unknown-")){
   const auto before=currentPowerGeneration();
   const auto requestsBefore=requestCount;
   suspendConfiguredMode=selected.starts_with("suspend-unknown-") ? SgSleepMode::Unknown :
       selected.starts_with("suspend-nonsleep-") ? SgSleepMode::ButtonActionNotSleep : SgSleepMode::ButtonPolicyUnconfirmed;
   if(selected.ends_with("-query")){
    broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMQUERYSUSPEND,0);
    check(currentPowerGeneration()==before&&suspendQueued==0&&!g_sgSleepQueryOwnsGeneration&&
          !g_sgSleepIntentArmed&&!g_sgRepairEligible,"button action veto prevents the query owning a sleep task");
   }
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
   check(currentPowerGeneration()==before+1&&g_powerLifecycle==PowerLifecycle::Suspended,
         "button action veto preserves generic suspend lifecycle");
   check(suspendQueued==0&&!g_sgSleepIntentArmed&&!g_sgRepairEligible&&!g_sgSleepCycleActive.load()&&
         requestCount==requestsBefore,"bare suspend cannot convert a button action veto into a pause or sleep request");
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMECRITICAL,0);
   check(g_powerLifecycle==PowerLifecycle::Ready&&!frozen&&requestCount==requestsBefore,
         "generic wake still reaches Ready without a sleep request");
   if(selected=="suspend-unknown-query"){
    // Win5 021745: two bare cycles, opposite PBT orders. No 107 is
    // available to the window after a later kernel entry vetoes it.
    platformAoAc=true;keepInput=true;
    for(bool second:{false,true}){
     at(nowTick+20000);
     const auto prior=currentPowerGeneration();
     broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
     check(currentPowerGeneration()==prior+1&&g_powerLifecycle==PowerLifecycle::Suspended,
           "fresh generic suspend after an interactive wake");
     at(nowTick+19593);
     ymcc::sleeppower::Dispatch::Receipt delayed[2]{};
     const auto entered=currentPowerGeneration();
     const auto old107=nowFile-129320000ULL;
     if(second){
      const auto entry=nowFile-2020000ULL;
      g_sgKernelCycles.record(506,{entry,entered,20});
      g_sgLatestSleepEntryFileTime=entry;
      for(unsigned n=0;n<2;++n){
       check(g_sleepPowerDispatch.callback(n?PBT_APMRESUMEAUTOMATIC:PBT_APMRESUMESUSPEND,
              nowTick,[&](const auto& r){delayed[n]=r;return true;},nowFile),
              "callback wake posted before window delivery");
      }
     }
     broadcast(g_hwnd,WM_POWERBROADCAST,second?PBT_APMRESUMESUSPEND:PBT_APMRESUMEAUTOMATIC,0);
     broadcast(g_hwnd,WM_POWERBROADCAST,second?PBT_APMRESUMEAUTOMATIC:PBT_APMRESUMESUSPEND,0);
     if(second){
      const auto resumed=visits["common-resuming"];
      const auto oldAccepted=g_sgAcceptedS4WakeFileTime;
      for(const auto& r:delayed)broadcast(g_hwnd,kSleepPowerForwardMessage,r.type,static_cast<LPARAM>(r.sequence));
      handleS4(entered,static_cast<LPARAM>(old107));
      check(!g_sleepPowerDispatch.hasPending()&&visits["common-resuming"]==resumed&&
            g_sgAcceptedS4WakeFileTime==oldAccepted,"late callback and superseded 107 cannot restart recovery");
     }
     check(currentPowerGeneration()==prior+1&&g_powerLifecycle==PowerLifecycle::Ready&&
           g_sgModernWakeClassified&&!g_sleepPowerDispatch.pendingSuspend()&&!requestCount,
           "Win5 paired PBT returns recover the current generation once without a 107");
     if(second){
      at(nowTick+20000);
      const auto resumed=visits["common-resuming"];
      broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
      const auto next=currentPowerGeneration();
      check(next==entered+1&&g_powerLifecycle==PowerLifecycle::Suspended,"next S4 owns a new generation");
      for(const auto& r:delayed)broadcast(g_hwnd,kSleepPowerForwardMessage,r.type,static_cast<LPARAM>(r.sequence));
      handleS4(entered,static_cast<LPARAM>(old107));
      check(g_powerLifecycle==PowerLifecycle::Suspended&&!hardwareWriteAllowed()&&
            visits["common-resuming"]==resumed,"old callbacks and old 107 must leave the new suspend closed");
      at(nowTick+20000);
      fixtureUseNativeQueue=true;
      handleS4(next,static_cast<LPARAM>(nowFile));
      SgWorkItem item{};
      check(g_powerLifecycle==PowerLifecycle::Resuming&&sgTakeWorkDeliveryLocked(item)&&
            item.kind==SgWork::WakeHibernate&&item.generation==next&&item.wakeOriginal107==nowFile,
            "only the fresh 107 queues S4 work for the successor");
      uint64_t wakeTicket=0;
      const auto sgApplyLongSleepResumeGrace=[](ULONGLONG){};
      const auto publishPowerResumeReady=[&](ULONGLONG g,PowerResumeBoundary boundary,PowerResumeReadyReceipt::Origin origin){
       wakeTicket=recordPowerResumeReady(g,boundary,true,origin);
      };
      do{__S4_SUCCESSOR_WORKER__}while(false);
      const auto proof=readPowerResumeReady(next,wakeTicket);
      unsigned long long feedback=0;
      check(wakeTicket&&proof.worker&&proof.boundary.originalWakeFileTime==nowFile&&
            commitPowerResumeGate(proof,g_sleepPowerDispatch.observedSequence(),false,false,feedback)&&
            hardwareWriteAllowed(),"only the fresh S4 worker proof commits the public gate");
      check(currentPowerGeneration()==next&&g_sgAcceptedS4WakeFileTime==nowFile&&
            visits["common-resuming"]==resumed+1&&g_powerLifecycle==PowerLifecycle::Ready,
            "fresh original 107 alone recovers the next S4 after stale delivery");
      // Legion Go 7852, 14783/14785: original 107 has already committed
      // before the two PBT resumes and the late 506/20 arrive.
      const auto committed107=nowFile;
      at(nowTick+578);
      broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMESUSPEND,0);
      at(nowTick+16);
      broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMEAUTOMATIC,0);
      at(nowTick+422);
      g_sgKernelCycles.record(506,{committed107+10000ULL,next,20});
      g_sgLatestSleepEntryFileTime=committed107+10000ULL;
      check(currentPowerGeneration()==next&&g_powerLifecycle==PowerLifecycle::Ready&&
            hardwareWriteAllowed()&&!requestCount&&g_sgAcceptedS4WakeFileTime==committed107,
            "Legion Go: late resume pair and hibernate tail must preserve committed 107");
      // Historical 7468 and 8796: interactive return precedes late publication
      // of the already elapsed 506/20. Its original time still follows 107.
      // I = interactive, A = automatic, C = synthetic critical-only control.
      // with worker delivery delayed. Simulate older 107 before Native
      // suspend as well as kernel 506 arriving before or after 107 delivery.
      enum class HistoryTiming { Late506, Early506, LateSuspend, BeforeCommit };
      for(auto timing:{HistoryTiming::Late506,HistoryTiming::Early506,HistoryTiming::LateSuspend,HistoryTiming::BeforeCommit})
      for(const auto order:{"I","IA","AI","IAIA","AIAI","IAI","IIAA","C","repeat-tail","repeat-revoked"}){
       const bool revoked=std::string_view(order)=="repeat-revoked";
       const bool repeat=revoked||std::string_view(order)=="repeat-tail";
       if(repeat&&timing!=HistoryTiming::BeforeCommit&&timing!=HistoryTiming::Late506)continue;
       at(nowTick+20000);
       const auto beforeCycle=currentPowerGeneration();
       broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
       check(g_powerLifecycle==PowerLifecycle::Suspended&&currentPowerGeneration()==beforeCycle+1,
             "history replay owns new suspend");
       const auto g=currentPowerGeneration();
       const auto original=timing==HistoryTiming::LateSuspend ? nowFile-10000ULL : nowFile+58820000ULL;
       at(nowTick+7368000);
       // 2026-10-16 X2 Mini Pro order only. The late 506 falls 4ms after
       // the first receipt and 246ms before the second.
       const auto entry=repeat?nowFile+40000ULL:nowFile-(std::string_view(order)=="I"?3180000ULL:320000ULL);
       ULONGLONG repeatAt=0;
       const auto observeEntry=[&]{
        g_sgKernelCycles.record(506,{entry,g,20});
        g_sgLatestSleepEntryFileTime=entry;
       };
       if(timing==HistoryTiming::Early506)observeEntry();
       if(repeat){
        handleS4(g,static_cast<LPARAM>(original));
        broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMESUSPEND,0);
        const auto first=g_sgLastQueuedGameWake;
        at(nowTick+250);repeatAt=nowFile;
        broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMESUSPEND,0);
        at(nowTick+4);broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMEAUTOMATIC,0);
        const auto& refresh=g_sgRetainedWorkDelivery.back();
        check(refresh.order&&refresh.item.repeatInteractiveReady&&refresh.item.wakeGameReadyOnly&&
              refresh.item.wakeGameClassifiedAt==repeatAt&&first.wakeGameClassifiedAt<entry&&
              g_sgLastQueuedGameWake.wakeGameClassifiedAt==first.wakeGameClassifiedAt&&
              g_sgLastQueuedGameWake.wakeManualPauseFence==first.wakeManualPauseFence,
              "repeat interactive preserves first game receipt and pause fence");
       }else for(char action:std::string_view(order))
        broadcast(g_hwnd,WM_POWERBROADCAST,action=='I'?PBT_APMRESUMESUSPEND:action=='C'?PBT_APMRESUMECRITICAL:PBT_APMRESUMEAUTOMATIC,0);
       if(!repeat)handleS4(g,static_cast<LPARAM>(original));
       check((g_sgAcceptedS4WakeFileTime==original)==(timing==HistoryTiming::Late506||timing==HistoryTiming::BeforeCommit)&&
             g_powerLifecycle==PowerLifecycle::Resuming,"only the original 107 with no newer boundary is accepted");
       at(nowTick+371);
       if(timing==HistoryTiming::Late506||timing==HistoryTiming::LateSuspend)observeEntry();
       wakeTicket=0;
       unsigned drained=0;
       while(sgTakeWorkDeliveryLocked(item)){
        check(++drained<=8&&item.generation==g,"bounded wake work for current generation");
        if(item.kind==SgWork::WakeHibernate){__S4_SUCCESSOR_WORKER__}
        else if(item.kind==SgWork::WakeSuspend){__INTERACTIVE_WORKER__}
        else if(item.kind==SgWork::WakeAutomatic){__AUTOMATIC_WORKER__}
        else check(false,"bare S4 unexpected task");
       }
       if(timing==HistoryTiming::BeforeCommit)observeEntry();
       const auto ready=readPowerResumeReady(g,wakeTicket);
       if(repeat)check(ready.boundary.interactiveWakeCutoff==repeatAt&&!g_sgRetainedWorkDelivery.back().order,
                       "late 506 must keep the later interactive receipt only");
       if(revoked){
        if(timing==HistoryTiming::Late506){
         g_sgKernelCycles.record(506,{repeatAt+1,g,1});
         g_sgLatestSleepEntryFileTime=repeatAt+1;
        }else{
         at(nowTick+20000);
         broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
         check(currentPowerGeneration()!=g,"new suspend did not own the successor");
        }
        check(!commitPowerResumeGate(ready,g_sleepPowerDispatch.observedSequence(),false,false,feedback)&&
              !hardwareWriteAllowed(),"a later 506 or Native suspend must revoke the repeat receipt");
        continue;
       }
       check(wakeTicket&&ready.worker&&!ready.boundary.originalWakeFileTime&&
             commitPowerResumeGate(ready,g_sleepPowerDispatch.observedSequence(),false,false,feedback)&&
             hardwareWriteAllowed(),"late 506 retires old 107 but preserves a newer PBT return");
      }
     }
    }
   }
   if(selected=="suspend-unknown-bare"){
    // An S0 entry can still be waiting for classification when S4 starts.
    // A new suspend must own its own return, even with no S4 kernel message.
    at(nowTick+20000);
    platformAoAc=true;keepInput=false;
    const auto prior=currentPowerGeneration();
    g_sgModernStandbyActive=true;g_sgModernStandbyGeneration=prior;
    g_sgModernWakeClassified=false;
    suspendConfiguredMode=SgSleepMode::S4;
    broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
    check(currentPowerGeneration()==prior+1&&g_powerLifecycle==PowerLifecycle::Suspended,
          "S4 starts after prior S0 observation");
    at(nowTick+19593);
    broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMESUSPEND,0);
    check(g_powerLifecycle==PowerLifecycle::Ready&&currentPowerGeneration()==prior+1&&
          !g_sgModernStandbyActive&&!requestCount,"old S0 cannot hold the new S4 interactive return");
   }
  }else if(selected=="suspend-public-consumer-handoff"){
   const auto before=currentPowerGeneration();
   const auto publication=g_sharedPowerPublicationRevision.load();
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
   check(currentPowerGeneration()==before+1&&suspendQueued==1,"shared suspend owns exactly one generation and pause");
   check(!g_sleepPowerDispatch.hasPending()&&g_sleepPowerDispatch.snapshot()["consumerActive"]==false,"shared receipt completes before public consumer delivery");
   check(g_sharedPowerPublicationRevision.load()>publication&&g_sharedPowerProjectionPending,
       "completed suspend queues the shared consumer projection");
   const auto suspendPublication=g_sharedPowerPublicationRevision.load();
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMECRITICAL,0);
   check(g_powerLifecycle==PowerLifecycle::Ready&&!frozen,"later critical wake reaches the shared Ready owner");
   check(g_sharedPowerPublicationRevision.load()>suspendPublication&&g_sharedPowerProjectionPending,
       "completed wake hands the current state to the same pending projection");
  }else if(selected=="suspend-foreground-queue-failure"){
   fault="msi-suspend-queue";
   const auto before=currentPowerGeneration();
   bool escaped=false;
   try{broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);}catch(...){escaped=true;}
   check(faultHit&&isolationSuspendCalls==1&&isolationHold,"foreground suspend reached the queue fault after closing its private gate");
   check(!escaped,"foreground suspend queue fault cannot escape the shared broadcast");
   check(visits["failure-log"]==1,"shared broadcast records the foreground consumer failure once");
   check(currentPowerGeneration()==before+1&&suspendQueued==1,"shared suspend owns exactly one generation and pause");
   check(!g_sleepPowerDispatch.hasPending()&&g_sleepPowerDispatch.snapshot()["consumerActive"]==false,"shared receipt is retired after the foreground fault");
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
   check(isolationSuspendCalls==1&&suspendQueued==1,"duplicate suspend cannot replay the failed private observer or pause");
   fault.clear();broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMECRITICAL,0);
   check(g_powerLifecycle==PowerLifecycle::Ready&&!frozen,"later critical wake reaches the shared Ready owner");
  }else if(selected=="suspend-queue-original-witness"||selected=="suspend-queue-resume-clock-regressed"){
   const bool wakeAtQueue=selected=="suspend-queue-resume-clock-regressed";
   fixtureUseNativeQueue=true;
   const auto originalTime=nowFile;
   fixtureResumeStageHook=[&](const char* stage){
    if(std::strcmp(stage,"ordinary-queue-entry")!=0||!wakeAtQueue)return;
    at(nowTick+10);
    nowFile=originalTime-1;
    const auto result=suspendResumeSubscriptionCallback(nullptr,PBT_APMRESUMECRITICAL,nullptr);
    nowFile=originalTime+1;
    check(result==ERROR_SUCCESS,"callback accepted during the queue entry with a regressed wall clock");
   };
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
   fixtureResumeStageHook=nullptr;
   const auto suspend=g_sleepPowerDispatch.latestActualSuspend();
   const auto wake=g_sleepPowerDispatch.latestResumeBoundary();
   check(suspend&&visits["ordinary-queue-entry"]==1&&visits["steam-prepare"]==1,"the bare suspend entered the real queue path");
   SgWorkItem item{};
   if(wakeAtQueue){
    check(wake.sequence>suspend.sequence&&wake.fileTime100ns<suspend.fileTime100ns,"receipt sequence contradicts the regressed wall clock");
    check(visits["ordinary-capture"]==0&&!sgTakeWorkDeliveryLocked(item)&&g_sleepPowerDispatch.hasPending(),
          "newer ingress cannot be borrowed as an original pause witness");
   }else{
    check(visits["ordinary-capture"]==1&&sgTakeWorkDeliveryLocked(item)&&item.kind==SgWork::Suspend&&
          item.pauseResumeSequence==suspend.precedingResumeSequence&&!sgTakeWorkDeliveryLocked(item),
          "original witness is retained by the only queued pause");
   }
  }else if(selected=="suspend-steam-cross-sleep"||selected=="suspend-steam-no-wake"){
   const bool wakeDuringPrepare=selected=="suspend-steam-cross-sleep";
   g_sgPauseResume=true;
   fixtureUseNativeQueue=true;
   const auto before=currentPowerGeneration();
   const auto requestsBefore=requestCount;
   g_sgSleepQueryGateClosed=false;g_sgSleepQueryOwnsGeneration=false;
   suspendConfiguredMode=SgSleepMode::S3;
   fixtureResumeStageHook=[&](const char* stage){
    if(std::strcmp(stage,"steam-prepare")!=0)return;
    check(g_sgTask.generation==currentPowerGeneration()&&g_sgTask.mode==SgSleepMode::S3&&
          visits["suspending-public"]==1,"committed task and notification precede synchronous Steam capture");
    check(fixtureFanCount==1&&visits["ordinary-queue-entry"]==1&&visits["ordinary-capture"]==0,"fan and pause delivery precede Steam preparation");
    if(!wakeDuringPrepare)return;
    at(nowTick+2386125);
    check(suspendResumeSubscriptionCallback(nullptr,PBT_APMRESUMECRITICAL,nullptr)==ERROR_SUCCESS,
          "wake entered the same Dispatch while Steam capture held the UI handler");
   };
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
   fixtureResumeStageHook=nullptr;
   check(currentPowerGeneration()==before+1&&fixtureFanCount==1&&visits["steam-prepare"]==1&&
         visits["suspending-public"]==1&&visits["ordinary-queue-entry"]==1,
         "one pause submission reaches the production admission gate");
   SgWorkItem pause{};
   check(sgTakeWorkDeliveryLocked(pause)&&pause.pauseBeforeSteam&&pause.kind==SgWork::Suspend&&
         pause.generation==before+1&&!sgTakeWorkDeliveryLocked(pause),
         "exactly one early pause is delivered");
   check(sgOrdinaryPauseCurrent(pause)==!wakeDuringPrepare&&visits["ordinary-capture"]==!wakeDuringPrepare,
         "a wake revokes both the queued pause and deferred capture");
   g_sgPauseResume=false;
   fixtureUseNativeQueue=false;
   if(wakeDuringPrepare){
    const auto wake=g_sleepPowerDispatch.latestResumeBoundary();
    check(g_powerLifecycle==PowerLifecycle::Suspending&&g_sleepPowerDispatch.hasPending(),
          "wake ingress has not manufactured Ready or consumed pending delivery");
    broadcast(g_hwnd,kSleepPowerForwardMessage,wake.type,static_cast<LPARAM>(wake.sequence));
    check(g_powerLifecycle==PowerLifecycle::Ready&&!g_sleepPowerDispatch.hasPending()&&suspendQueued==0,
          "the existing wake owner processes the original receipt exactly once");
   }
   check(requestCount==requestsBefore,"capture return grants no system sleep action");
  }else if(selected=="suspend-prepare"){
   fault="steam-prepare";g_sgSleepQueryGateClosed=false;g_sgSleepQueryOwnsGeneration=false;
   const auto before=currentPowerGeneration();bool escaped=false;try{broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);}catch(...){escaped=true;}
   check(!escaped&&faultHit,"Steam prepare refusal cannot prevent original suspend admission");
   check(fixtureSteamPrepareBoundary==nowFile,"Steam preparation receives the original broadcast time even when its handler fails");
   check(currentPowerGeneration()==before+1&&suspendQueued==1,"confirmed suspend queues original pause exactly once");
   check(g_sleepPowerDispatch.snapshot()["consumerActive"]==false,"suspend receipt completes");
   // A late query rejection does not own the confirmed suspend or its capture.
   fault.clear();
   const auto aborts=abortCount;
   const auto suspendGeneration=currentPowerGeneration();
   const auto taskGeneration=g_sgTask.generation;
   const auto trigger=g_sgSleepTriggerTick;
   const auto sensorPauses=fixtureSensorPosts;
   const auto gateCalls=suspendLeafCalls;
   const auto repairEligible=g_sgRepairEligible;
   suspendConfiguredMode=SgSleepMode::S4;
   for(const auto phase:{PowerLifecycle::Suspending,PowerLifecycle::Suspended,PowerLifecycle::Resuming}){
    g_powerLifecycle=phase;
    at(nowTick+10);broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMQUERYSUSPEND,0);
    check(g_sgTask.mode==SgSleepMode::S3&&g_sgTask.generation==taskGeneration&&
          g_sgRepairEligible==repairEligible&&g_sgSleepTriggerTick==trigger,
          "late S4-configured query replaced the confirmed S3 task");
    check(g_powerLifecycle==phase&&currentPowerGeneration()==suspendGeneration&&suspendQueued==1&&
          !g_sgSleepQueryGateClosed&&!g_sgSleepQueryOwnsGeneration,
          "late query acquired a new gate or displaced current suspend work");
    check(fixtureSensorPosts==sensorPauses&&!g_inputCaptureSensorsSuspended&&suspendLeafCalls==gateCalls,
          "late query paused sensors or touched the hardware gate");
    check(!g_sleepPowerDispatch.pendingSuspend()&&!g_sleepPowerDispatch.hasPending()&&
          g_sleepPowerDispatch.snapshot()["consumerActive"]==false,
          "ignored query releases its ordered receipt and pending fence");
   }
   g_powerLifecycle=PowerLifecycle::Suspending;suspendConfiguredMode=SgSleepMode::S3;
   // The 506 owner may join this accepted suspend before the original worker
   // runs. The scalar phase stays Suspending in that interleaving.
   for(const bool modern:{true,false})for(const bool retry:{false,true})for(const auto code:{PBT_APMQUERYSUSPENDFAILED,PBT_APMQUERYSTANDBYFAILED}){
    g_sgModernStandbyActive=modern;g_sgModernStandbyGeneration=modern?suspendGeneration:0;g_sgRetryEntryFailure=retry;
    at(nowTick+10);broadcast(g_hwnd,WM_POWERBROADCAST,code,0);
    check(abortCount==aborts&&g_powerLifecycle==PowerLifecycle::Suspending&&g_sgModernStandbyActive==modern,
          "query failure cannot cancel the confirmed suspend, including with a joined 506");
    check(!sgSleepRetryActive()&&currentPowerGeneration()==suspendGeneration&&suspendQueued==1,
          "query failure cannot start another sleep attempt for a confirmed suspend");
    check(fixtureQueryTimeoutStops==0,"query failure cannot stop the confirmed suspend timeout owner");
    check(visits["steam-cancel"]==0,"unowned query failure revoked the confirmed Steam capture");
    check(visits["sensor-resume"]==0,"unowned query failure invoked sensor recovery outside public Ready");
    check(!g_sleepPowerDispatch.hasPending()&&g_sleepPowerDispatch.snapshot()["consumerActive"]==false,
          "the non-authoritative query failure releases its public receipt");
   }
   const auto hints=fixtureWakeReadbackHints;
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMECRITICAL,0);
   check(g_powerLifecycle==PowerLifecycle::Ready&&visits["steam-interactive"]==1,
         "the following critical wake keeps the original Steam and shared recovery paths reachable");
   check(fixtureWakeReadbackHints==hints+1,
         "critical-only resume asks the common owner to look for original Kernel-Power records");
   g_sgRetryEntryFailure=true;
   at(nowTick+2000);broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMQUERYSUSPEND,0);
   check(g_sgSleepQueryOwnsGeneration&&currentPowerGeneration()==suspendGeneration+1,
         "a later unconfirmed query owns a new generation");
   at(nowTick+10);broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMQUERYSUSPENDFAILED,0);
   check(abortCount==aborts+1&&g_powerLifecycle==PowerLifecycle::Ready&&fixtureQueryTimeoutStops==1,
         "an owned query without a button cancels to Ready even with entry repair enabled");
   check(!sgSleepRetryActive()&&!timerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
         "the original broadcast queued automatic sleep without an original button");
   for(const auto code:{PBT_APMQUERYSUSPENDFAILED,PBT_APMQUERYSTANDBYFAILED})for(const unsigned stage:{0U,1U,2U,3U}){
    g_sgKernelCycles.reset();
    if(g_powerLifecycle!=PowerLifecycle::Ready){at(nowTick+50);broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMECRITICAL,0);}
    // The inert abort leaf does not clear the scalar query latch.
    g_sgSleepQueryOwnsGeneration=g_sgSleepQueryGateClosed=false;g_sgSleepQueryGeneration=0;
    at(nowTick+2000);broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMQUERYSUSPEND,0);
    check(g_sgSleepQueryOwnsGeneration&&g_powerLifecycle==PowerLifecycle::Suspending,"query journal: missing provisional query");
    const auto gen=currentPowerGeneration();const auto published=g_sgLatestSleepEntryFileTime.load();
    const auto closed=g_sgClosedSleepIntentFileTime.load();const auto stops=fixtureQueryTimeoutStops;
    const auto cancels=abortCount;const auto notices=visits["common-resuming"];
    at(nowTick+10);ymcc::sleeppower::Dispatch::Receipt receipt;
    g_sleepPowerDispatch.callback(code,nowTick,[&](const auto& row){receipt=row;return true;},nowFile);
    check(receipt.sequence&&receipt.fileTime100ns==nowFile,"query journal: missing original rejection receipt");
    at(nowTick+10);const auto stamp=stage==2?receipt.fileTime100ns:nowFile;
    if(stage==1)fixtureQueryTimeoutHook=[]{g_sgKernelCycles.record(506,{nowFile,currentPowerGeneration(),1});};
    else if(stage==3){
     g_sgNonUserWakeObserved=true;
     fixtureSleepFactHook=[](const char* event){if(std::strcmp(event,"unexpected-wake-cleared")==0)
      g_sgKernelCycles.record(506,{nowFile,currentPowerGeneration(),1});};
    }else g_sgKernelCycles.record(506,{stamp,gen,1});
    broadcast(g_hwnd,kSleepPowerForwardMessage,code,static_cast<LPARAM>(receipt.sequence));
    fixtureQueryTimeoutHook=nullptr;fixtureSleepFactHook=nullptr;
    const bool canceled=abortCount!=cancels;const bool notified=visits["common-resuming"]!=notices;
    std::cout<<"QUERY_JOURNAL_506 "<<json{{"code",code},{"stage",stage},{"timeoutStops",fixtureQueryTimeoutStops-stops},
     {"canceled",canceled},{"notified",notified},{"intentClosed",g_sgClosedSleepIntentFileTime.load()!=closed}}.dump()<<std::endl;
    check(currentPowerGeneration()==gen&&g_sgLatestSleepEntryFileTime.load()==published&&g_sgKernelCycles.latest().entry.at==stamp,
     "query journal: injection was not journal-only");
    check(g_sgClosedSleepIntentFileTime.load()==(stage>=2?receipt.fileTime100ns:closed),
      "query journal: cancellation extended its cutoff past the original receipt");
    if(stage!=2){
     check(!canceled&&!notified&&g_sgSleepQueryOwnsGeneration&&
       g_powerLifecycle==PowerLifecycle::Suspending,"query journal: old query rejected the successor or notified Ready");
     check(fixtureQueryTimeoutStops-stops==(stage!=0?1U:0U),"query journal: already superseded query retired the timeout");
    }else check(canceled&&notified&&g_powerLifecycle==PowerLifecycle::Ready&&fixtureQueryTimeoutStops==stops+1,
     "query journal: equal timestamp suppressed the original cancellation");
    check(!g_sleepPowerDispatch.hasPending()&&!sgSleepRetryActive()&&!timerDue&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
      "query journal: receipt did not drain or unexpected automatic power work appeared");
   }
   (void)sgModernStandbyRepairCapability(true);
   for(const unsigned evidence:{0U,1U,3U,4U,5U,2U}){
    g_sgKernelCycles.reset();
    if(g_powerLifecycle!=PowerLifecycle::Ready){at(nowTick+50);broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMECRITICAL,0);}
    g_sgSleepQueryOwnsGeneration=g_sgSleepQueryGateClosed=false;g_sgSleepQueryGeneration=0;
    at(nowTick+2000);broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMQUERYSUSPEND,0);
    check(g_sgSleepQueryOwnsGeneration&&g_sgRepairEligible,"query proof: missing provisional query");
    const auto intent=nowFile;
    g_sgLastPowerButtonSleepIntentFileTime=intent;
    g_sgLatestUserSleepEntryFileTime=intent;
    g_sgLastKernel506EventFileTime=evidence==0?intent-1:intent;
    g_sgLastKernel506Reason=evidence==1?3:1;
    at(nowTick+10);
    ymcc::sleeppower::Dispatch::Receipt rejection;
    check(g_sleepPowerDispatch.callback(PBT_APMQUERYSUSPENDFAILED,nowTick,
      [&](const auto& row){rejection=row;return true;},nowFile),"query proof: original rejection captured");
    at(nowTick+80);
    const auto cancels=abortCount;
    const auto notices=visits["common-resuming"];
    if(evidence==4)suspendConfiguredMode=SgSleepMode::ButtonPolicyUnconfirmed;
    if(evidence==5)suspendConfiguredMode=SgSleepMode::S4;
    if(evidence==3)fixtureQueryTimeoutHook=[] {
      if(suspendResumeSubscriptionCallback(nullptr,PBT_APMRESUMECRITICAL,nullptr)!=ERROR_SUCCESS)
       throw std::runtime_error("query proof: resume callback failed");
    };
    broadcast(g_hwnd,kSleepPowerForwardMessage,rejection.type,static_cast<LPARAM>(rejection.sequence));
    fixtureQueryTimeoutHook=nullptr;
    suspendConfiguredMode=SgSleepMode::S3;
    std::cout<<"QUERY_BUTTON_PROOF "<<json{{"evidence",evidence},{"retry",sgSleepRetryActive()},{"timer",bool(timerDue)}}.dump()<<std::endl;
    if(evidence==3){
     const auto resume=g_sleepPowerDispatch.latestResumeBoundary();
     check(resume.sequence>rejection.sequence&&g_sleepPowerDispatch.hasPending()&&
           !sgSleepRetryActive()&&!timerDue&&!requestCount&&abortCount==cancels&&visits["common-resuming"]==notices&&
           g_powerLifecycle==PowerLifecycle::Suspending,"query proof: obsolete rejection raced the pending resume");
     broadcast(g_hwnd,kSleepPowerForwardMessage,resume.type,static_cast<LPARAM>(resume.sequence));
     check(!g_sleepPowerDispatch.hasPending()&&g_powerLifecycle==PowerLifecycle::Ready,
           "query proof: only the existing resume owner restores Ready");
     continue;
    }
    check(!g_sleepPowerDispatch.hasPending()&&!requestCount&&!g_sgAutomaticSleepBudget.requests(),
          "query proof: receipt leaked or synchronously dispatched sleep");
    check(sgSleepRetryActive()==(evidence==2)&&bool(timerDue)==(evidence==2),
          "query proof: retry needs the exact button entry and a still-confirmed sleep action");
    if(evidence!=2)check(g_powerLifecycle==PowerLifecycle::Ready,"query proof: cancellation did not recover Ready");
    else check(g_sgTask.retryEntryFileTime==rejection.fileTime100ns&&rejection.fileTime100ns<nowFile,
          "query proof: delayed rejection must not extend its retry cutoff to dispatch time");
   }
   const auto retryDue=timerDue;
   const auto retryCutoff=g_sgTask.retryEntryFileTime;
   at(nowTick+1);
   fixtureSleepFactHook=[](const char* event) {
    if(std::strcmp(event,"power-broadcast")==0)
     suspendResumeSubscriptionCallback(nullptr,PBT_APMRESUMECRITICAL,nullptr);
   };
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMQUERYSUSPENDFAILED,0);
   fixtureSleepFactHook=nullptr;
   const auto pendingResume=g_sleepPowerDispatch.latestResumeBoundary();
   check(pendingResume.type==PBT_APMRESUMECRITICAL&&g_sleepPowerDispatch.hasPending(),
         "active retry: critical resume must be pending behind the rejection");
   check(sgSleepRetryActive()&&timerDue==retryDue&&g_sgTask.retryEntryFileTime==retryCutoff&&!requestCount,
         "active retry: obsolete rejection canceled or advanced existing retry before resume delivery");
   broadcast(g_hwnd,kSleepPowerForwardMessage,pendingResume.type,static_cast<LPARAM>(pendingResume.sequence));
   check(!g_sleepPowerDispatch.hasPending()&&!requestCount,
         "active retry: original resume must drain without an automatic sleep call");
  }else throw std::runtime_error("unknown exact scenario");
  std::cout<<json{{"scenario",selected},{"assertions",assertions},{"faultHit",faultHit},{"visits",visits},{"completeActualBroadcast",selected.rfind("common-",0)!=0},{"completeActualCommonEntry",true},{"queueCalls",fixtureWakeQueueCalls},{"queueGeneration",fixtureWakeQueueGeneration},{"queueKind",fixtureWakeQueueKind},{"lifecycle",static_cast<int>(g_powerLifecycle.load())},{"frozen",frozen},{"osSleepDeviceOrUserProcesses",false}}.dump()<<'\n';return 0;
 }catch(const std::exception& e){std::cout<<json{{"scenario",selected},{"assertions",assertions},{"failed",e.what()},{"faultHit",faultHit},{"suspendQueued",suspendQueued},{"sensorCancels",fixtureSensorCancels},{"sensorPosts",fixtureSensorPosts},{"sensorBindings",fixtureSensorBindings},{"sensorResets",fixtureSensorResets},{"recordCalls",fixtureActualRecordCalls},{"monitorArmed",g_monitorEntryFailureTimerArmed},{"classificationGeneration",g_sgResumeClassification.generation.load()},{"queueCalls",fixtureWakeQueueCalls},{"queueGeneration",fixtureWakeQueueGeneration},{"lifecycle",static_cast<int>(g_powerLifecycle.load())},{"frozen",frozen},{"nativeQueueSize",g_sgWorkQ.size()},{"nativeWakeRevision",g_sgWorkWakeRevision},{"explicitWakeGeneration",g_sgLastQueuedGameWake.generation},{"pauseFence",g_sgLastQueuedGameWake.wakeManualPauseFence},{"visits",visits},{"power",g_sleepPowerDispatch.snapshot()}}.dump()<<'\n';return 1;}
}
'''
    start=source.index('            } else if (item.kind == SgWork::WakeHibernate) {')
    opening=source.index('{',start)
    worker=source[opening+1:c['braced'](opening,mask)-1]
    checks=checks.replace('__S4_SUCCESSOR_WORKER__',worker)
    for tag,kind in [('INTERACTIVE','WakeSuspend'),('AUTOMATIC','WakeAutomatic')]:
        at=source.index('            } else if (item.kind == SgWork::'+kind+') {')
        opening=source.index('{',at)
        checks=checks.replace('__'+tag+'_WORKER__',source[opening+1:c['braced'](opening,mask)-1])
    with (c['out']/'broadcast-consumer-bindings.json').open('x',encoding='utf-8') as output:
        json.dump({'actualBroadcast':body,'sha256':hashlib.sha256(body.encode()).hexdigest(),'completeOriginalCase':True,'primaryPredicatesUnchanged':True,'leafScope':'inert OS/device/observer; original scalar common owner and classifier; not actual Steam or Win5'},output,indent=2)
    if (c['args'].broadcast_consumer_case or '').startswith('gate-query-'):
        return bind_write_gate(c,p,f,actual,checks)
    return p,f,actual,checks


def bind_write_gate(c,p,f,h,checks):
    from pathlib import Path
    import re,json,hashlib
    source=c['source']; root=c['args'].source.parent
    def function(name,text=source,inline=False):
        mask=c['mask_cpp'](text)
        prefix=r'\binline\s+' if inline else r'\bstatic\s+'
        matches=list(re.finditer(prefix+r'[^;{}]*?\b'+re.escape(name)+r'\s*\([^;{}]*?\)\s*(?:noexcept\s*)?\{',mask))
        if len(matches)!=1:raise RuntimeError('gate exact function '+name+':'+str(len(matches)))
        a=matches[0].start();return text[a:c['braced'](mask.index('{',a),mask)]
    def struct(name):
        mask=c['mask_cpp'](source);matches=list(re.finditer(r'\bstruct\s+'+name+r'\s*\{',mask))
        if len(matches)!=1:raise RuntimeError('gate exact type '+name)
        a=matches[0].start();return source[a:c['braced'](mask.index('{',a),mask)+1]
    gate=function('closeHardwareWriteGate');revoke=function('revokeSharedPowerMirrors')
    gate_observations=[line for line in source.splitlines() if re.fullmatch(r'static std::atomic<ULONGLONG> g_focusLightSuspendProofAfter\{0\};',line)]
    if len(gate_observations)!=1:raise RuntimeError('gate focus suspend cutoff identity')
    inc=(root/'sleep_static_wake_schedule_native.inc').read_text(encoding='utf-8-sig')
    # Cancellation now owns its revision and reason in one critical section.
    scan_names=('g_sgStaticScanCancelMutex','g_sgStaticScanPowerCancelRevision',
                'g_sgStaticScanKernelCancelRevision',
                'kStaticWakeCancelCoordinator','kStaticWakeCancelKernelEntry','kStaticWakeCancelSettingOff')
    scan_declarations=[line for line in inc.splitlines() if line.startswith('static ') and
                       any(re.search(r'\b'+name+r'\b',line) for name in scan_names)]
    if len(scan_declarations)!=len(scan_names):raise RuntimeError('gate static scan cancellation declarations')
    scan='\n'.join(scan_declarations+[function('sgStaticScanCancel',inc)])
    battery=(root/'battery_charge_client.h').read_text(encoding='utf-8-sig')
    managed=(root/'battery_managed_runtime.h').read_text(encoding='utf-8-sig')
    managed_parts='\n'.join(function(n,managed,True) for n in ['publishSystemPowerNotification','notifySystemPower','sealSystemPowerNotifications'])
    battery_parts='\n'.join(function(n,battery,True) for n in ['stopping','bindSystemPowerReader','notifySystemPower'])
    marker='void closeHardwareWriteGate(const char*){++suspendLeafCalls;}'
    if p.count(marker)!=1:raise RuntimeError('gate original port missing')
    p=p.replace(marker,'static void closeHardwareWriteGate(const char*);')
    constants='\n'.join(line for line in source.splitlines() if line.startswith('static constexpr ') and any(name in line for name in ['kMsiClawVendorId','kMsiClawPidDInput','kMsiDinputFeedbackReportLength','kMsiDinputFeedbackReportId']))
    scan_message=[line for line in source.splitlines() if line.startswith('static constexpr ') and re.search(r'\bWM_SG_STATIC_SCAN\s*=',line)]
    if len(scan_message)!=1:raise RuntimeError('gate static scan message identity')
    declaration=r'''
#include "touch_feedback_lease.h"
#include <memory>
#include <thread>
#include <condition_variable>
static unsigned fixtureGateRevokes=0,fixtureGateMirrorRevokes=0,fixtureGatePosts=0,fixtureGateBatteryNotes=0;
static unsigned fixtureSerialFeedbackRetires=0;
static unsigned fixtureGateRecoveryBefore=0,fixtureGateMirrorBefore=0;
static bool fixtureGateBatterySawRevocations=false;
static void gamepadSerialRetireKeyFeedbackEpoch(bool){
 ++fixtureSerialFeedbackRetires;
 fixtureGateRecoveryBefore=g_recoveryPowerBoundary.revocations;
 fixtureGateMirrorBefore=g_sharedPowerRevocations.revocations;
}
struct FixtureGateRevoke{unsigned* counter;void revoke()noexcept{++*counter;}};

static std::atomic<ULONGLONG> g_sgStaticScanRevision{1};
static BOOL fixtureGatePostMessage(HWND,UINT,WPARAM,LPARAM){++fixtureGatePosts;return TRUE;}
namespace ymcc::batterycharge::managed {
using PowerNotify=void(__cdecl*)();
inline std::mutex systemPowerNotificationGate;
inline PowerNotify systemPowerNotification=nullptr;
inline bool systemPowerNotificationsSealed=false;
MANAGED_PARTS
}
namespace ymcc::batterycharge {
using SystemPowerReader=int(__cdecl*)(ymcc::sleeppower::SharedPowerV1*,std::uint32_t);
inline std::atomic<SystemPowerReader> systemPowerReader{nullptr};
BATTERY_PARTS
}
static void fixtureGateBatteryNote(){
 if(++fixtureGateBatteryNotes==1)
  fixtureGateBatterySawRevocations=fixtureSerialFeedbackRetires==1&&
   g_recoveryPowerBoundary.revocations==fixtureGateRecoveryBefore+1&&
   g_sharedPowerRevocations.revocations==fixtureGateMirrorBefore+1;
 fixtureClassificationBatteryNotice();
}
'''.replace('MANAGED_PARTS',managed_parts).replace('BATTERY_PARTS',battery_parts)
    native=constants+'\n'+struct('HidHideMsiMainSourceRecord')+'\n'+struct('MsiClawHidDiag')+'\n'+function('msiDinputBuildFeedbackFrame')+'\n'+function('msiDinputBuildFeedbackFrameForLength')+r'''
static HANDLE msiDinputOpenMainGameHidOutput(const std::string&,MsiClawHidDiag&){throw std::runtime_error("unselected real HID open");}
'''+struct('MsiFeedbackLeaseOps')+r'''
static std::mutex g_msiFeedbackLeaseMx;
static std::atomic<bool> g_msiFeedbackLeaseInvalidated{false};
static ymcc::touchhaptic::FeedbackLease<MsiFeedbackLeaseOps> g_msiFeedbackLease;
static unsigned fixtureGateReturnedResources=0,fixtureGateOrphanCleanup=0;
static bool fixtureGateRetainedAtClose=false;
static unsigned fixtureGateClosesAtClose=0;
static bool fixtureGateEventAliveAtClose=false,fixtureGateHandleAliveAtClose=false;
static HANDLE fixtureGateEvent=nullptr,fixtureGateHandle=nullptr;
static bool fixtureGateHandleAlive(HANDLE h){DWORD flags=0;return h&&GetHandleInformation(h,&flags)!=FALSE;}
struct FixtureGateCleanup {
 ~FixtureGateCleanup(){
  for(auto h:{fixtureGateEvent,fixtureGateHandle})if(fixtureGateHandleAlive(h))SetHandleInformation(h,HANDLE_FLAG_PROTECT_FROM_CLOSE,0);
  (void)g_msiFeedbackLease.invalidate();
  for(auto h:{fixtureGateEvent,fixtureGateHandle})if(fixtureGateHandleAlive(h)){if(CloseHandle(h))++fixtureGateOrphanCleanup;}
 }
};
'''+function('msiDinputInvalidateFeedbackLease')+'\n'+scan_message[0]+'\n#define PostMessageW fixtureGatePostMessage\n'+scan+'\n#undef PostMessageW\n'+gate+'\n'
    battery_port='''namespace ymcc::batterycharge {void notifySystemPower(){
 const auto notices=++classificationBatteryNotices;
 auto* interleave=classificationPublicationInterleave;
 if(interleave&&notices==interleave->secondBattery)interleave->secondPublication.count_down();
}}'''
    if p.count(battery_port)!=1:raise RuntimeError('exact gate battery observation port')
    p=p.replace(battery_port,battery_port.replace('namespace ymcc::batterycharge {void notifySystemPower(){',
        'static void fixtureClassificationBatteryNotice(){')[:-1]+'\nnamespace ymcc::batterycharge {inline void notifySystemPower() noexcept;}')
    p+='\n'+declaration+'\n'+gate_observations[0]+'\n'+native+'\n'
    cases=r'''
  if(selected.rfind("gate-query-",0)==0){
   if(!(selected=="gate-query-normal"||selected=="gate-query-event-refused"||selected=="gate-query-handle-refused"||selected=="gate-query-both-refused"||selected=="gate-query-contended"||selected=="gate-query-repeat-refused"||selected=="gate-query-reopen-refused"))throw std::runtime_error("unknown exact write gate scenario");
   keepInput=false;g_inputCaptureReady=false;g_sensorActivePower.store({});
   check(ymcc::batterycharge::bindSystemPowerReader(&readSharedSystemPower),"original startup battery reader binding succeeds");
   ymcc::batterycharge::managed::publishSystemPowerNotification(&fixtureGateBatteryNote);
   json reports=json::array();MsiFeedbackLeaseOps::fixtureWrites=&reports;
   ymcc::touchhaptic::SourceToken key{ymcc::touchhaptic::Backend::Msi,1,3,currentPowerGeneration(),4};
   HidHideMsiMainSourceRecord spec;auto receipt=g_msiFeedbackLease.write(key,spec,0,0,[]{return true;});
   check(receipt.ok&&g_msiFeedbackLease.resource(),"original MSI fixture opens exact lease without hardware APIs");
   auto* original=g_msiFeedbackLease.resource();
   fixtureGateEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);fixtureGateHandle=CreateEventW(nullptr,TRUE,FALSE,nullptr);
   check(fixtureGateEvent&&fixtureGateHandle,"both real owned Win32 event handles created");
   original->event=fixtureGateEvent;original->handle=fixtureGateHandle;
   FixtureGateCleanup cleanup;
   const bool refuseEvent=selected=="gate-query-event-refused"||selected=="gate-query-both-refused"||selected=="gate-query-repeat-refused"||selected=="gate-query-reopen-refused";
   const bool refuseHandle=selected=="gate-query-handle-refused"||selected=="gate-query-both-refused"||selected=="gate-query-repeat-refused"||selected=="gate-query-reopen-refused";
   const bool contended=selected=="gate-query-contended",pending=false;
   if(refuseEvent)check(SetHandleInformation(fixtureGateEvent,HANDLE_FLAG_PROTECT_FROM_CLOSE,HANDLE_FLAG_PROTECT_FROM_CLOSE)!=FALSE,"protect exact owned event close");
   if(refuseHandle)check(SetHandleInformation(fixtureGateHandle,HANDLE_FLAG_PROTECT_FROM_CLOSE,HANDLE_FLAG_PROTECT_FROM_CLOSE)!=FALSE,"protect exact owned feedback handle close");
   if(pending){original->pending=true;original->cancelled=true;}
   std::mutex peerMx;std::condition_variable peerCv;bool locked=false,release=false;
   std::thread holder;
   if(contended){holder=std::thread([&]{std::unique_lock<std::mutex> lease(g_msiFeedbackLeaseMx);{std::lock_guard<std::mutex> lk(peerMx);locked=true;}peerCv.notify_one();std::unique_lock<std::mutex> lk(peerMx);peerCv.wait(lk,[&]{return release;});});std::unique_lock<std::mutex> lk(peerMx);peerCv.wait(lk,[&]{return locked;});}
   const auto oldGeneration=currentPowerGeneration(),oldSerial=g_sharedPowerSuspendSerial.load(),oldScan=g_sgStaticScanRevision.load();
   const auto oldCloses=g_msiFeedbackLease.stats.closes;bool escaped=false;
   try{broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMQUERYSUSPEND,0);}catch(...){escaped=true;}
   if(contended){{std::lock_guard<std::mutex> lk(peerMx);release=true;}peerCv.notify_one();holder.join();}
   fixtureGateRetainedAtClose=g_msiFeedbackLease.resource()==original;
   fixtureGateClosesAtClose=static_cast<unsigned>(g_msiFeedbackLease.stats.closes-oldCloses);
   fixtureGateEventAliveAtClose=fixtureGateHandleAlive(fixtureGateEvent);fixtureGateHandleAliveAtClose=fixtureGateHandleAlive(fixtureGateHandle);
   check(!escaped,"actual write gate cannot interrupt shared query delivery");
   check(currentPowerGeneration()==oldGeneration+1&&suspendQueued==1,"original query generation and pause delivered exactly once");
   check(!g_hardwareWriteGate&&g_sharedPowerSuspendSerial==oldSerial+1,"original gate closes and invalidation serial advances once");
   check(fixtureSerialFeedbackRetires==1,"original gate retires serial feedback once");
   check(g_sgStaticScanRevision==oldScan+1&&fixtureGatePosts==1,"actual static scan cancel invalidates and posts once");
   check(fixtureGateBatterySawRevocations,"actual gate dispatches both revocations before notifying the warmed battery client");
   if(refuseEvent||refuseHandle){
    check(fixtureGateEventAliveAtClose==refuseEvent&&fixtureGateHandleAliveAtClose==refuseHandle,"real CloseHandle protection rejects only selected owned handles");
    check(fixtureGateRetainedAtClose&&fixtureGateClosesAtClose==0,"failed CloseHandle must retain original feedback lease");
    if(selected=="gate-query-reopen-refused"){auto nextKey=key;++nextKey.generation;const auto priorOpens=g_msiFeedbackLease.stats.opens,priorWrites=g_msiFeedbackLease.stats.writes;const auto blocked=g_msiFeedbackLease.write(nextKey,spec,0,0,[]{return true;});check(!blocked.ok&&!blocked.attempted&&blocked.reason==ymcc::touchhaptic::Reason::IoPending,"new-source safety stop cannot bypass retained close debt");check(g_msiFeedbackLease.resource()==original&&g_msiFeedbackLease.stats.opens==priorOpens&&g_msiFeedbackLease.stats.writes==priorWrites,"new-source demand cannot open replacement or replay feedback while close is refused");}
    if(selected=="gate-query-repeat-refused"){for(unsigned repeat=0;repeat<8;++repeat)msiDinputInvalidateFeedbackLease();check(g_msiFeedbackLease.resource()==original&&g_msiFeedbackLease.stats.closes==oldCloses&&fixtureGateHandleAlive(fixtureGateEvent)&&fixtureGateHandleAlive(fixtureGateHandle),"repeated refused invalidation retains same single resource without writes");}
    check((refuseEvent?original->event==fixtureGateEvent:original->event==nullptr)&&(refuseHandle?original->handle==fixtureGateHandle:original->handle==INVALID_HANDLE_VALUE),"successful partial closes clear only their exact original fields");
   }else if(contended||pending){
    check(fixtureGateRetainedAtClose&&fixtureGateEventAliveAtClose&&fixtureGateHandleAliveAtClose&&fixtureGateClosesAtClose==0,"contended or pending lease remains owned without premature close");
    if(contended)check(g_msiFeedbackLeaseInvalidated,"nonblocking UI cancellation leaves writer invalidation set");
   }else check(!g_msiFeedbackLease.resource()&&!fixtureGateEventAliveAtClose&&!fixtureGateHandleAliveAtClose&&fixtureGateClosesAtClose==1,"normal gate fully retires exact original feedback resources");
   if(refuseEvent)SetHandleInformation(fixtureGateEvent,HANDLE_FLAG_PROTECT_FROM_CLOSE,0);
   if(refuseHandle)SetHandleInformation(fixtureGateHandle,HANDLE_FLAG_PROTECT_FROM_CLOSE,0);
   if(pending)original->pending=false;
   msiDinputInvalidateFeedbackLease();
   check(!g_msiFeedbackLease.resource()&&!fixtureGateHandleAlive(fixtureGateEvent)&&!fixtureGateHandleAlive(fixtureGateHandle),"next existing invalidation returns retained feedback resources");
   check(g_msiFeedbackLease.stats.closes==oldCloses+1,"resource completion counted once across partial close and retry");
   const auto writesBefore=g_msiFeedbackLease.stats.writes;
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMSUSPEND,0);
   check(suspendQueued==1&&currentPowerGeneration()==oldGeneration+1,"confirmation preserves original admitted pause");
   broadcast(g_hwnd,WM_POWERBROADCAST,PBT_APMRESUMECRITICAL,0);
   check(g_powerLifecycle==PowerLifecycle::Ready&&!frozen,"later original shared wake completes with no feedback self lock");
   check(g_msiFeedbackLease.stats.writes==writesBefore,"cleanup and wake never replay prior feedback output");
   check(!g_sleepPowerDispatch.hasPending()&&g_sleepPowerDispatch.snapshot()["consumerActive"]==false,"public receipt ownership fully returns");
   ymcc::batterycharge::managed::sealSystemPowerNotifications();MsiFeedbackLeaseOps::fixtureWrites=nullptr;
  }else
'''
    sensor_branch='if(selected.rfind("sensor-query-",0)==0){'
    anchor='  }else '+sensor_branch
    if checks.count(anchor)!=1:raise RuntimeError('gate case insertion')
    checks=checks.replace(anchor,'  }else '+cases.lstrip()+sensor_branch,1)
    for marker in ['{"assertions",assertions},{"faultHit",faultHit}', '{"assertions",assertions},{"failed",e.what()}']:
        if checks.count(marker)!=1:raise RuntimeError('gate result fields')
        checks=checks.replace(marker,marker+',{"gateBatteryNotes",fixtureGateBatteryNotes},{"gateRevocations",g_recoveryPowerBoundary.revocations},{"gateMirrorRevocations",g_sharedPowerRevocations.revocations},{"gateRetainedAtClose",fixtureGateRetainedAtClose},{"gateClosesAtClose",fixtureGateClosesAtClose},{"gateEventAliveAtClose",fixtureGateEventAliveAtClose},{"gateHandleAliveAtClose",fixtureGateHandleAliveAtClose},{"gateOrphanFixtureCleanup",fixtureGateOrphanCleanup},{"gateResourceRemaining",g_msiFeedbackLease.resource()!=nullptr}')
    with (c['out']/'actual-write-gate-bindings.json').open('x',encoding='utf-8') as output:
        json.dump({'gate':gate,'revoke':revoke,'staticScanCancel':scan,'msiLeaseOps':struct('MsiFeedbackLeaseOps'),'msiInvalidate':function('msiDinputInvalidateFeedbackLease'),'managedNotification':managed_parts,'clientNotification':battery_parts,'completeActualGateAndMsiResourceOwner':True,'realCloseBoundary':'Two fixture-owned Win32 events;exact protect-from-close failures;no real HID open/write,device,process control or OS sleep','remainingPorts':'Revocation consumer objects counted;static-scan PostMessage counted;managed callback counted;nonfixture HID open refuses;no provider lifetime or CLR execution claim'},output,indent=2)
    return p,f,h,checks
