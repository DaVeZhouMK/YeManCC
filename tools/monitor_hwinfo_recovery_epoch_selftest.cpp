#define NOMINMAX
#include <windows.h>
#include <atomic>
#include <thread>
#include <condition_variable>
#include <mutex>
#include <future>
#include "sleep_power_state.h"
#include "sleep_power_revocation.h"
#include <functional>
#include <vector>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include "monitor_hwinfo_manager.h"
#include "monitor_hwinfo_recovery.h"
using json=nlohmann::json;
enum class PowerLifecycle{Ready,Suspended,Resuming};
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static std::atomic<bool> g_poolCancel{false};
static unsigned long long powerGeneration=1,tick=100000;static unsigned managedCalls=0;
static bool demandActive=true,queueAvailable=true,lastElevationAllowed=true;
static std::vector<std::function<void()>> jobs;static json events=json::array();
static unsigned long long currentPowerGeneration(){return powerGeneration;}
static std::atomic<bool> sharedKnown{true},sharedGate{true},sharedPending{false};
static std::atomic<unsigned long long> sharedSequence{1},sharedSerial{0},sharedRevision{1},sharedReads{0};
static int __cdecl fixtureSharedRead(ymcc::sleeppower::SharedPowerV1* out,uint32_t bytes){
 ++sharedReads;if(!sharedKnown||bytes!=sizeof(*out))return 0;
 *out={};out->generation=powerGeneration;out->publicationRevision=sharedRevision;out->observedNotificationSequence=sharedSequence;out->suspendSerial=sharedSerial;
 out->phase=g_powerLifecycle==PowerLifecycle::Ready?0:2;out->flags=ymcc::sleeppower::kKnown|(sharedGate?ymcc::sleeppower::kHardwareAllowed:0)|(sharedPending?ymcc::sleeppower::kNotificationPending:0);return 1;
}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& out){return ymcc::sleeppower::capturePower(&fixtureSharedRead,out);}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& p){return ymcc::sleeppower::powerCurrent(&fixtureSharedRead,p);}
static ymcc::sleeppower::RevocationMirrors fixtureRevocations;
[[maybe_unused]] static auto observeSharedPowerRevocation(const ymcc::sleeppower::SharedPowerV1& power){return fixtureRevocations.observe(&fixtureSharedRead,power);}
// ACTUAL_SHARED_READY
static bool monitorHWiNFODemandActive(){return demandActive;}
static void appendNativeLifecycleLog(const char*name,const json& detail){events.push_back({{"event",name},{"detail",detail}});}
// ACTUAL_GLOBALS
static ymcc::hwinfo::Result managedResult;static int managementThrows=0;
// ACTUAL_QUEUE_SCOPE
#if HW_STICKY_INGRESS
namespace actualManagement {
static ymcc::hwinfo::Result nativeHWiNFOManage(ymcc::hwinfo::Request,const HWiNFOQueuedPower&,unsigned long long,bool
#if HW_RECOVERY_ATTEMPT
,unsigned long long
#endif
);
}
static bool useActualManager=false;
#endif
#if HW_STICKY_INGRESS
static ymcc::hwinfo::Result nativeHWiNFOManage(ymcc::hwinfo::Request request,const HWiNFOQueuedPower& scope,unsigned long long demand,bool permit
#if HW_RECOVERY_ATTEMPT
,unsigned long long recoveryAttempt
#endif
){const auto generation=scope.power.generation;
if(useActualManager)return actualManagement::nativeHWiNFOManage(std::move(request),scope,demand,permit
#if HW_RECOVERY_ATTEMPT
,recoveryAttempt
#endif
);
#else
static ymcc::hwinfo::Result nativeHWiNFOManage(ymcc::hwinfo::Request request,unsigned long long generation=0,unsigned long long demand=0,bool permit=true,const ymcc::sleeppower::SharedPowerV1* expectedPower=nullptr){
#endif
++managedCalls;lastElevationAllowed=permit;if(managementThrows==2)throw 42;if(managementThrows==1)throw std::runtime_error("inert manager exception");if(!request.restart||!request.recoverOnly||!generation)throw std::runtime_error("wrong management request");return managedResult;}
static bool poolSubmit(std::function<void()> job){if(!queueAvailable)return false;jobs.push_back(std::move(job));return true;}
static bool monitorHWiNFOCancelled();
// ACTUAL_WORKER
// ACTUAL_CANCELLATION
static bool g_nativeHWiNFORecoveryArmed=false,g_hwInfoRecoveryCancelLogged=false;
#define GetTickCount64() tick
static bool admission(){return
// ACTUAL_ADMISSION
;}
static void consume(ymcc::monitorrecovery::RetryBudget& hwRecoveryBudget,ymcc::monitorrecovery::StalledProducer& hwProducerStall,bool hwHealthy=false){
ymcc::sleeppower::SharedPowerV1 collectionPower;captureSharedPowerLifecycle(collectionPower);
// ACTUAL_CONSUMER
}
#undef GetTickCount64
static void publish(int code,unsigned long long power,unsigned long long demand=1){
#if HW_RECOVERY_ATTEMPT
 g_monitorHWiNFOCompletedAttempt.store(0);
#endif
#if HW_STICKY_INGRESS
 g_monitorHWiNFORecoveryCancellation.store({});
#endif
g_monitorHWiNFORecoveryGeneration=power;g_monitorHWiNFORecoveryDemandGeneration=demand;g_monitorHWiNFORecoveryResult=code;
#if HW_SHARED_POWER
 g_monitorHWiNFORecoveryNotification=sharedSequence.load();g_monitorHWiNFORecoverySuspendSerial=sharedSerial.load();
#endif
}
static std::mutex g_nativeMonitorMx;static std::condition_variable g_nativeMonitorCv;static bool g_nativeMonitorStop=false;
[[maybe_unused]] static std::atomic<bool> g_nativeMonitorPowerWaiting{false};
static unsigned monitorInvalidations=0;
[[maybe_unused]] static void monitorSnapshotInvalidate(){++monitorInvalidations;}
struct MonitorPowerPort {unsigned changes=0;void sharedPowerChanged(){++changes;}bool enabled()const{return false;}void revoke(){}};
[[maybe_unused]] static MonitorPowerPort g_desktopMonitorHud,g_monitorNoticeCarrier;
// ACTUAL_POWER_WAIT
// Unrelated child-window and controller presentation leaves stay inert.
namespace ymcc::monitorgamepad {struct PowerScope {std::uint64_t generation,serial,notification;};}
struct StatusScope {};
[[maybe_unused]] static HWND g_hwnd=nullptr;
[[maybe_unused]] static void retireRevokedPendingChildWindows(){}
[[maybe_unused]] static void seedGamepadStatusFrame(){}
[[maybe_unused]] static StatusScope gamepadStatusScope(const ymcc::sleeppower::SharedPowerV1&){return {};}
[[maybe_unused]] static void gamepadStatusRefreshAccessories(HWND,StatusScope){}
struct GamepadPowerPort:MonitorPowerPort {
 void reconcilePower(HWND,ymcc::monitorgamepad::PowerScope,void(*)(),std::uint64_t){}
};
[[maybe_unused]] static GamepadPowerPort g_gamepadStatusOverlay;
struct HWiNFOFixtureHudPulse {bool current()const{return false;}};
[[maybe_unused]] static const HWiNFOFixtureHudPulse* g_monitorHudPulsePower=nullptr;
[[maybe_unused]] static void monitorHudPulseRetire(){}
[[maybe_unused]] static struct {std::string nonce;} g_monitorControlLease;
[[maybe_unused]] static bool monitorControlCurrent(){return true;}
[[maybe_unused]] static void monitorControlClose(){}
// ACTUAL_POWER_DELIVERY
namespace ymcc::hwinfo {
static unsigned fixtureManagerCalls=0;static std::function<void()> fixtureManagerStep;static std::function<bool()> fixtureCancellation;
static bool fixtureMutationGate=false;
static unsigned fixtureMutationCalls=0;
static std::function<Result(const Request&,const std::function<bool()>&)> fixtureTransaction;
inline Result fixtureManagerRun(Request request,std::function<bool()> cancelled,bool,const sleeppower::RevocationMirrors::Registration* =nullptr){++fixtureManagerCalls;fixtureCancellation=cancelled;if(fixtureManagerStep)fixtureManagerStep();if(fixtureTransaction)return fixtureTransaction(request,cancelled);if(fixtureMutationGate){try{requireMutationPower(cancelled);++fixtureMutationCalls;}catch(const Error& e){return {e.code,e.elevation,e.win32,e.what(),{}};}}return cancelled&&cancelled()?Result{15,false,ERROR_CANCELLED,"fixture cancelled",{}}:Result{};}
}
namespace actualManagement {
static std::wstring POWER_CONTROL_DIR=L"C:/inert/PowerControl";
#define run fixtureManagerRun
// ACTUAL_MANAGER
#undef run
}
static auto invokeActualManager(){
#if HW_STICKY_INGRESS
 return actualManagement::nativeHWiNFOManage({},HWiNFOQueuedPower::capture());
#else
 return actualManagement::nativeHWiNFOManage({});
#endif
}
static int runSharedPower(const char* output){json checks=json::array();bool ok=true;const auto check=[&](const char*name,bool good){checks.push_back({{"name",name},{"ok",good}});ok&=good;};
 const auto reset=[&]{g_powerLifecycle=PowerLifecycle::Ready;powerGeneration=7;sharedKnown=true;sharedGate=true;sharedPending=false;sharedSequence=31;sharedSerial=4;sharedRevision=20;g_poolCancel=false;demandActive=true;queueAvailable=true;g_monitorHWiNFOManagementPending=false;g_monitorHWiNFORecoveryResult=-1;g_monitorHWiNFODemandGeneration=1;jobs.clear();};
 const auto execute=[&]{if(!jobs.empty()){auto job=std::move(jobs.front());jobs.erase(jobs.begin());job();}};
 reset();sharedPending=true;check("pending notification blocks recovery before phase projection",monitorHWiNFOCancelled()&&!monitorLaunchHWiNFORecovery()&&jobs.empty());
 reset();sharedGate=false;check("same Ready phase with closed shared gate blocks recovery",monitorHWiNFOCancelled()&&!monitorLaunchHWiNFORecovery());
 reset();sharedKnown=false;check("unknown shared reader never grants recovery",monitorHWiNFOCancelled()&&!monitorLaunchHWiNFORecovery());
 reset();auto before=managedCalls;monitorLaunchHWiNFORecovery();++sharedSequence;execute();check("same-generation notification retires the queued worker",managedCalls==before&&g_monitorHWiNFORecoveryResult==15&&!g_monitorHWiNFOManagementPending);
 reset();before=managedCalls;monitorLaunchHWiNFORecovery();++sharedSerial;execute();check("same-generation suspend serial retires the queued worker",managedCalls==before&&g_monitorHWiNFORecoveryResult==15);
 reset();before=managedCalls;monitorLaunchHWiNFORecovery();++sharedRevision;managedResult={};execute();check("diagnostic publication advance preserves healthy queued work",managedCalls==before+1&&g_monitorHWiNFORecoveryResult==0);
 reset();before=managedCalls;monitorLaunchHWiNFORecovery();++g_monitorHWiNFODemandGeneration;execute();check("OFF ON demand still retires old queued work",managedCalls==before&&g_monitorHWiNFORecoveryResult==15);
 reset();before=managedCalls;const bool queuedSticky=monitorLaunchHWiNFORecovery();fixtureRevocations.revoke();execute();check("sticky Native revocation retires queued recovery even when all power fields match",queuedSticky&&managedCalls==before&&g_monitorHWiNFORecoveryResult==15&&!g_monitorHWiNFOManagementPending);
 reset();ymcc::monitorrecovery::RetryBudget b;ymcc::monitorrecovery::StalledProducer stall;consume(b,stall);b.started();publish(7,7);++sharedSequence;consume(b,stall);check("old same-generation completion cannot impose a new cooldown",!b.waiting);
 reset();ymcc::monitorrecovery::RetryBudget deliverBudget;ymcc::monitorrecovery::StalledProducer deliverStall;consume(deliverBudget,deliverStall);deliverBudget.started();managedResult={7};const bool queuedReceipt=monitorLaunchHWiNFORecovery();execute();fixtureRevocations.revoke();consume(deliverBudget,deliverStall);check("sticky revoke after a real worker completion discards its stale retry",queuedReceipt&&!deliverBudget.waiting);
 reset();consume(b,stall);publish(7,7);consume(b,stall);check("current failure preserves the original thirty-second cooldown",b.waiting&&b.retryAt==tick+30000);
 reset();ymcc::hwinfo::fixtureManagerCalls=0;ymcc::hwinfo::fixtureManagerStep=[]{sharedPending=true;++sharedSequence;};auto res=invokeActualManager();const auto cancelled=ymcc::hwinfo::fixtureCancellation;sharedPending=false;check("actual manager cannot revive its cancellation after same-generation Ready",res.code==15&&cancelled&&cancelled());
 reset();ymcc::hwinfo::fixtureManagerStep=[]{++sharedRevision;};res=invokeActualManager();check("actual manager tolerates metadata-only publication",res.code==0);
 reset();sharedKnown=false;const auto managerBefore=ymcc::hwinfo::fixtureManagerCalls;res=invokeActualManager();check("actual manager rejects unknown before producer operations",res.code==15&&ymcc::hwinfo::fixtureManagerCalls==managerBefore);
#if HW_SHARED_POWER
 reset();sharedGate=false;sharedReads=0;std::promise<bool> done;auto future=done.get_future();std::thread waiter([&]{ymcc::sleeppower::SharedPowerV1 p;done.set_value(monitorWaitForSharedPower(p));});
 const auto limit=GetTickCount64()+2000;while(!sharedReads&&GetTickCount64()<limit)Sleep(1);const auto reads=sharedReads.load();const bool blocked=future.wait_for(std::chrono::milliseconds(40))==std::future_status::timeout;check("collector shared wait performs no periodic power query",blocked&&reads==sharedReads.load());
 {std::lock_guard<std::mutex> lock(g_nativeMonitorMx);sharedGate=true;g_nativeMonitorCv.notify_all();}const bool ready=future.wait_for(std::chrono::seconds(2))==std::future_status::ready;if(!ready){std::lock_guard<std::mutex> lock(g_nativeMonitorMx);g_nativeMonitorStop=true;g_nativeMonitorCv.notify_all();}waiter.join();check("shared owner notification resumes the same collector wait",ready&&future.get());
 reset();sharedGate=false;sharedReads=0;std::promise<bool> stopped;auto stopFuture=stopped.get_future();std::thread finalWaiter([&]{ymcc::sleeppower::SharedPowerV1 p;stopped.set_value(monitorWaitForSharedPower(p));});const auto stopLimit=GetTickCount64()+2000;while(!sharedReads&&GetTickCount64()<stopLimit)Sleep(1);{std::lock_guard<std::mutex> lock(g_nativeMonitorMx);g_nativeMonitorStop=true;g_nativeMonitorCv.notify_all();}finalWaiter.join();check("application stop returns the suspended collector without Ready",!stopFuture.get());g_nativeMonitorStop=false;
 reset();monitorSharedPowerChanged();const auto invalidations=monitorInvalidations,hud=g_desktopMonitorHud.changes,notice=g_monitorNoticeCarrier.changes;
 sharedKnown=false;sharedReads=0;std::promise<bool> duplicateReady;auto duplicateFuture=duplicateReady.get_future();
 std::thread duplicateWaiter([&]{ymcc::sleeppower::SharedPowerV1 p;duplicateReady.set_value(monitorWaitForSharedPower(p)&&p.generation==powerGeneration);});
 const auto duplicateLimit=GetTickCount64()+2000;while(!sharedReads&&GetTickCount64()<duplicateLimit)Sleep(1);
 const bool readUnknown=sharedReads!=0;
 {std::lock_guard<std::mutex> lock(g_nativeMonitorMx);sharedKnown=true;++sharedRevision;}
 monitorSharedPowerChanged();const bool duplicateDelivered=duplicateFuture.wait_for(std::chrono::milliseconds(500))==std::future_status::ready;
 if(!duplicateDelivered){std::lock_guard<std::mutex> lock(g_nativeMonitorMx);g_nativeMonitorStop=true;g_nativeMonitorCv.notify_all();}
 duplicateWaiter.join();g_nativeMonitorStop=false;
 check("same-scope Ready wakes a collector parked after transient Unknown without replaying presentation",readUnknown&&duplicateDelivered&&duplicateFuture.get()&&!g_nativeMonitorPowerWaiting&&monitorInvalidations==invalidations&&g_desktopMonitorHud.changes==hud&&g_monitorNoticeCarrier.changes==notice);
#else
 check("collector shared wait performs no periodic power query",false);check("shared owner notification resumes the same collector wait",false);check("application stop returns the suspended collector without Ready",false);
 check("same-scope Ready wakes a collector parked after transient Unknown without replaying presentation",false);
#endif
 const json result={{"ok",ok},{"selection","shared-power"},{"cases",checks},{"systemPowerQueries",0},{"hardwareWrites",false},{"error",""}};const auto text=result.dump(2);const auto f=CreateFileW(std::filesystem::path(output).c_str(),GENERIC_WRITE,FILE_SHARE_READ,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);if(f==INVALID_HANDLE_VALUE)return 2;DWORD wrote=0;const bool saved=WriteFile(f,text.data(),(DWORD)text.size(),&wrote,nullptr)&&wrote==text.size();CloseHandle(f);std::cout<<text;return saved?(ok?0:3):2;
}
static int runScopeRearm(const char* output){
 json checks=json::array();bool ok=true;const auto check=[&](const char*name,bool good){checks.push_back({{"name",name},{"ok",good}});ok&=good;};
 for(unsigned mode=0;mode<3;++mode){
  ymcc::sleeppower::SharedPowerV1 previousCollectionPower;captureSharedPowerLifecycle(previousCollectionPower);auto collectionPower=previousCollectionPower;
  if(mode==2)++collectionPower.publicationRevision;else ++collectionPower.observedNotificationSequence;
  ymcc::monitorrecovery::RetryBudget hwRecoveryBudget;hwRecoveryBudget.waiting=mode==1;hwRecoveryBudget.retryAt=123456;
  bool g_nativeHWiNFORecoveryArmed=false;struct Reset {unsigned count=0;void reset(){++count;}void stop(){++count;}}hwParseReuse,hwProducerStall,frameOutput,batteryModel,batteryFallback,fpsLimitReader,fileSystemReader;
  [[maybe_unused]] Reset gameDetection;
  unsigned g_monitorFreshness=9;long long g_monitorLastFreshMs=42;
// ACTUAL_COLLECTION_SCOPE
  if(mode==0)check("same-generation Ready rearms cancelled recovery",g_nativeHWiNFORecoveryArmed&&!hwRecoveryBudget.waiting&&hwParseReuse.count==1);
  if(mode==1)check("owed failure cooldown survives a new notification scope",!g_nativeHWiNFORecoveryArmed&&hwRecoveryBudget.waiting&&hwRecoveryBudget.retryAt==123456);
  if(mode==2)check("metadata-only publication does not rearm or reset",!g_nativeHWiNFORecoveryArmed&&hwParseReuse.count==0&&g_monitorFreshness==9&&g_monitorLastFreshMs==42);
 }
 const auto text=json{{"selection","scope-rearm"},{"ok",ok},{"cases",checks},{"error",""},{"hardwareWrites",false}}.dump(2);std::ofstream(output)<<text;std::cout<<text;return ok?0:3;
}
struct TransactionOps {
 std::vector<std::string> calls;std::string invalidate;bool cancelled=false,healthyValue=false;unsigned proofCount=0,released=0;
 void call(const char*n){calls.push_back(n);if(invalidate==n)cancelled=true;}
 bool interrupted(){return cancelled;}bool acquire(unsigned){call("acquire");return true;}void release(){++released;}
 bool healthy(){call("healthy");return healthyValue;}void applyAffinity(){call("affinity");}
 std::wstring resolve(const std::wstring&){call("resolve");return L"C:\\inert\\HWiNFO64.exe";}
 void prepare(const std::wstring&,const ymcc::hwinfo::Request&){call("prepare");}void stop(){call("stop");}
 void configure(const std::wstring&,const ymcc::hwinfo::Request&){call("configure");}
 std::string sensorBudget(const std::wstring&){call("sensorBudget");return "inert";}void assertStopped(){call("assertStopped");}
 void launch(const std::wstring&){call("launch");}bool exited(){call("exited");return false;}
 std::optional<ymcc::hwinfo::Proof> proof(unsigned){++proofCount;if(proofCount==2)call("second-proof");ymcc::hwinfo::Proof p;p.poll=proofCount;return p;}
 bool wait(unsigned){call("wait");return !cancelled;}
 bool saw(const char*n){return std::find(calls.begin(),calls.end(),n)!=calls.end();}
};
#if HW_STICKY_INGRESS
struct ObservationOps:TransactionOps {
 std::function<bool()> admission;
 bool retireInWait=false,committed=false;
 unsigned waitMs=0;
 bool interrupted(){return admission();}
 void stop(){TransactionOps::stop();committed=false;}
 void launch(const std::wstring& path){TransactionOps::launch(path);committed=true;}
 std::string sensorBudget(const std::wstring&){call("sensorBudget");return "unsupported-image";}
 bool wait(unsigned ms){
  call("wait");waitMs=ms;
  if(!retireInWait)return !interrupted(); // Virtual time for the unchanged-demand control.
  ++g_monitorHWiNFODemandGeneration;
  // Real wait predicate and cancellation return, with no producer handle or IO.
  ymcc::hwinfo::Operations waitPort(L"",admission);
  return waitPort.wait(ms);
 }
};
#endif
namespace launchTest {
using namespace ymcc::hwinfo;
static DWORD shellError=0;static bool hidden=false,handleRequested=false,silent=false,affinityApplied=false;static std::wstring path,directory,verb;
static BOOL shell(SHELLEXECUTEINFOW* info){path=info->lpFile;directory=info->lpDirectory;verb=info->lpVerb;hidden=info->nShow==SW_HIDE;handleRequested=(info->fMask&SEE_MASK_NOCLOSEPROCESS)!=0;silent=(info->fMask&SEE_MASK_FLAG_NO_UI)!=0;if(shellError){SetLastError(shellError);return FALSE;}info->hProcess=CreateEventW(nullptr,TRUE,FALSE,nullptr);return info->hProcess!=nullptr;}
static BOOL affinity(HANDLE,DWORD_PTR){affinityApplied=true;return TRUE;}
struct Operations {
 Handle producer;std::function<bool()> cancelled;bool interrupted(){return cancelled&&cancelled();}void assertStopped(){}
#define ShellExecuteExW shell
#define SetProcessAffinityMask affinity
// ACTUAL_LAUNCH
#undef SetProcessAffinityMask
#undef ShellExecuteExW
};
}
namespace elevationTest {
namespace sleeppower=ymcc::sleeppower;
using namespace ymcc::hwinfo;
static unsigned shellCalls=0;static bool cancelBeforeElevation=false,cancelFromTransaction=false,shellReturnsChild=false,parentProofAvailable=false;
struct Operations:TransactionOps {
 std::function<bool()> callback;
 Operations(std::wstring,std::function<bool()> cb):callback(cb){}
 bool interrupted(){return callback&&callback();}
 bool acquire(unsigned){if(cancelBeforeElevation)cancelFromTransaction=true;throw Error(5,"inert access denied",true,5);}
 std::optional<Proof> proof(unsigned period){return parentProofAvailable?TransactionOps::proof(period):std::optional<Proof>{};}
};
static BOOL inertShell(SHELLEXECUTEINFOW* info){++shellCalls;if(shellReturnsChild){info->hProcess=CreateEventW(nullptr,TRUE,TRUE,nullptr);return info->hProcess!=nullptr;}SetLastError(ERROR_CANCELLED);return FALSE;}
static DWORD childResultCode=0;
static BOOL inertChildExit(HANDLE,LPDWORD code){*code=childResultCode;return TRUE;}
#define GetExitCodeProcess inertChildExit
#define ShellExecuteExW inertShell
// ACTUAL_RUN
#undef ShellExecuteExW
#undef GetExitCodeProcess
static Result invoke(bool permit){
#if HW_RUN_HAS_PERMISSION
 return actualRun({},[]{return cancelFromTransaction;},permit);
#else
 return actualRun({},[]{return cancelFromTransaction;});
#endif
}
}
// HWINFO_STARVATION_RECOVERY_SELECTION_BEGIN
static constexpr const char* kStarvationRecoveryCaseNames[] = {
 "producer-recovers-during-resolve",
 "producer-recovers-during-prepare",
 "producer-healthy-before-transaction",
 "persistent-stall-still-recovers-and-proves-two-samples",
 "explicit-user-restart-remains-explicit",
 "cancellation-before-stop-still-wins"
};
struct StarvationRecoveryOps:TransactionOps {
 std::string recoverAt;bool denyRecoveredStop=false;unsigned healthReads=0,stopCalls=0;
 bool healthy(){++healthReads;return TransactionOps::healthy();}
 std::wstring resolve(const std::wstring& path){auto result=TransactionOps::resolve(path);if(recoverAt=="resolve")healthyValue=true;return result;}
 void prepare(const std::wstring& path,const ymcc::hwinfo::Request& request){TransactionOps::prepare(path,request);if(recoverAt=="prepare")healthyValue=true;}
 void stop(){++stopCalls;if(denyRecoveredStop&&healthyValue)throw ymcc::hwinfo::Error(4,"inert stop refusal: already healthy producer");TransactionOps::stop();}
};
static int runStarvationRecovery(const char* output){json rows=json::array();unsigned failed=0;
 const auto scenario=[&](const char* name,StarvationRecoveryOps ops,ymcc::hwinfo::Request request,bool mustReuse,int expectedCode){
  const auto result=ymcc::hwinfo::transaction(ops,request);
  const bool ok=result.code==expectedCode&&ops.released==1&&(mustReuse?ops.stopCalls==0&&!ops.saw("launch")&&result.dataReady:expectedCode==15?ops.stopCalls==0&&!ops.saw("launch"):ops.stopCalls==1&&ops.saw("launch")&&ops.proofCount==2);
  if(!ok)++failed;rows.push_back({{"name",name},{"ok",ok},{"code",result.code},{"detail",result.detail},{"dataReady",result.dataReady},{"healthReads",ops.healthReads},{"stops",ops.stopCalls},{"launches",ops.saw("launch")?1:0},{"proofs",ops.proofCount},{"mutexReleased",ops.released},{"calls",ops.calls}});
 };
 ymcc::hwinfo::Request automatic;automatic.restart=true;automatic.recoverOnly=true;
 for(const char* stage:{"resolve","prepare"}){StarvationRecoveryOps ops;ops.recoverAt=stage;ops.denyRecoveredStop=true;scenario(stage==std::string("resolve")?kStarvationRecoveryCaseNames[0]:kStarvationRecoveryCaseNames[1],ops,automatic,true,0);}
 {StarvationRecoveryOps ops;ops.healthyValue=true;scenario(kStarvationRecoveryCaseNames[2],ops,automatic,true,0);}
 {StarvationRecoveryOps ops;scenario(kStarvationRecoveryCaseNames[3],ops,automatic,false,0);}
 {StarvationRecoveryOps ops;ops.healthyValue=true;ymcc::hwinfo::Request explicitRestart;explicitRestart.restart=true;scenario(kStarvationRecoveryCaseNames[4],ops,explicitRestart,false,0);}
 {StarvationRecoveryOps ops;ops.recoverAt="prepare";ops.invalidate="prepare";scenario(kStarvationRecoveryCaseNames[5],ops,automatic,false,15);}
 const json report={{"selection","starvation-recovery"},{"ok",failed==0},{"failed",failed},{"cases",rows},{"consumer","original ymcc::hwinfo::transaction template and existing TransactionOps with inert OS facts"},{"hardwareOrProcessCalls",0},{"realCpuPressure",false},{"existingStallGraceMs",ymcc::monitorrecovery::StalledProducer::graceMs},{"retryCooldownMs",ymcc::monitorrecovery::RetryBudget::retryDelayMs}};
 const auto text=report.dump(2);const auto target=std::filesystem::path(output);
 const auto file=CreateFileW(target.c_str(),GENERIC_WRITE,FILE_SHARE_READ,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
 if(file==INVALID_HANDLE_VALUE){std::cerr<<"Refuse missing or existing original result";return 2;}
 DWORD wrote=0;const bool saved=WriteFile(file,text.data(),static_cast<DWORD>(text.size()),&wrote,nullptr)&&wrote==text.size();CloseHandle(file);
 if(!saved)return 2;std::cout<<text;return failed?1:0;
}
// HWINFO_STARVATION_RECOVERY_SELECTION_END
int main(int argc,char**argv){if(argc==3&&std::string(argv[2])=="--scope-rearm")return runScopeRearm(argv[1]);if(argc==3&&std::string(argv[2])=="--shared-power")return runSharedPower(argv[1]);if(argc==3&&std::string(argv[2])=="--starvation-recovery")return runStarvationRecovery(argv[1]);if(argc!=2)return 2;bool ok=true;std::string error;json checks=json::array();
const auto check=[&](const char*n,bool pass){checks.push_back({{"name",n},{"ok",pass}});ok&=pass;};
try{using ymcc::monitorrecovery::RetryBudget;using ymcc::monitorrecovery::StalledProducer;
 RetryBudget budget;StalledProducer stall;consume(budget,stall);bool slow=true,keepsTrying=true;
 for(unsigned i=0;i<100;++i){budget.started();publish(i%2?11:7,1);consume(budget,stall);slow&=budget.waiting&&budget.retryAt==tick+30000;keepsTrying&=budget.waiting;tick+=30000;}
 check("one power generation keeps recovering beyond three failures",keepsTrying&&budget.attempts==100);
 check("every failure including a busy mutex waits at least thirty seconds",slow);
 g_nativeHWiNFORecoveryArmed=false;powerGeneration=2;g_powerLifecycle=PowerLifecycle::Suspended;consume(budget,stall);
 check("suspend cannot reset or arm a disconnected recovery",budget.attempts==100&&!g_nativeHWiNFORecoveryArmed);
 g_powerLifecycle=PowerLifecycle::Ready;consume(budget,stall);
 check("new Ready generation restores recovery admission",budget.attempts==0&&!budget.waiting&&g_nativeHWiNFORecoveryArmed);
 g_monitorHWiNFOManagementPending=true;check("old worker cannot consume the new recovery admission",!admission()&&g_nativeHWiNFORecoveryArmed);g_monitorHWiNFOManagementPending=false;
 check("new recovery stays armed until the old worker is released",admission());
 RetryBudget next;consume(next,stall);next.started();publish(15,1);consume(next,stall);
 check("old completion cannot delay the new generation",next.attempts==1&&!next.waiting);
 publish(0,1);consume(next,stall);check("old successful receipt cannot alter disconnected recovery",next.attempts==1&&!next.waiting);
 publish(7,2);consume(next,stall);check("current failure schedules the slow retry",next.waiting&&next.retryAt==tick+30000);
 g_nativeHWiNFORecoveryArmed=false;tick=next.retryAt-1;consume(next,stall);check("retry cannot run before its cooldown",!g_nativeHWiNFORecoveryArmed&&next.waiting);
 tick=next.retryAt;g_monitorHWiNFOManagementPending=true;consume(next,stall);check("pending native worker prevents duplicate retry admission",!g_nativeHWiNFORecoveryArmed&&next.waiting);
 g_monitorHWiNFOManagementPending=false;consume(next,stall);check("due retry is admitted after the owned worker exits",g_nativeHWiNFORecoveryArmed&&!next.waiting);
 g_powerLifecycle=PowerLifecycle::Suspended;check("non-ready power phase cancels HWiNFO management",monitorHWiNFOCancelled());g_powerLifecycle=PowerLifecycle::Ready;
 check("Ready phase permits the existing management path",!monitorHWiNFOCancelled());g_poolCancel=true;check("application shutdown still cancels management",monitorHWiNFOCancelled());g_poolCancel=false;
 const auto runJob=[&]{auto job=std::move(jobs.front());jobs.erase(jobs.begin());job();};
 managedResult={15,false,0,"cancelled old generation",{}};powerGeneration=2;g_monitorHWiNFORecoveryResult=-1;const auto before=managedCalls;
 check("automatic recovery queues exactly one owned worker",monitorLaunchHWiNFORecovery()&&jobs.size()==1&&managedCalls==before&&g_monitorHWiNFOManagementPending);
 check("busy admission reports no new owned transaction",!monitorLaunchHWiNFORecovery()&&jobs.size()==1);
 powerGeneration=3;runJob();check("late automatic worker publishes its captured power generation",g_monitorHWiNFORecoveryGeneration==2&&g_monitorHWiNFORecoveryResult==15&&!g_monitorHWiNFOManagementPending);
 check("obsolete power worker never calls the native transaction",managedCalls==before);
 RetryBudget afterWake;consume(afterWake,stall);check("actual late worker result cannot delay the new collector episode",afterWake.attempts==0&&!afterWake.waiting);
 managedResult={7,false,0,"inert failure",{}};monitorLaunchHWiNFORecovery();const auto beforeOff=managedCalls;
 demandActive=false;++g_monitorHWiNFODemandGeneration;demandActive=true;runJob();
 check("OFF then ON retires an already queued HWiNFO worker",managedCalls==beforeOff&&g_monitorHWiNFORecoveryResult==15&&!g_monitorHWiNFOManagementPending);
 consume(afterWake,stall);check("retired demand completion cannot consume the new admission",afterWake.attempts==0&&!afterWake.waiting&&g_nativeHWiNFORecoveryArmed);
 demandActive=false;check("no monitoring demand admits no automatic worker",!monitorLaunchHWiNFORecovery()&&jobs.empty());demandActive=true;while(!jobs.empty())runJob();g_monitorHWiNFORecoveryResult=-1;
#if HW_STICKY_INGRESS
 {
  using namespace ymcc::hwinfo;
  RetryBudget currentDemand;StalledProducer currentStall;consume(currentDemand,currentStall);
  const auto originalPower=HWiNFOQueuedPower::capture();
  const auto demand=g_monitorHWiNFODemandGeneration.load();
  const auto called=fixtureManagerCalls,mutations=fixtureMutationCalls;
  useActualManager=true;fixtureMutationGate=true;
  // Positive control: same power and demand pass the same guard and reach the inert leaf.
  const bool controlQueued=monitorLaunchHWiNFORecovery();if(controlQueued)runJob();
  check("unchanged demand reaches the inert mutation leaf",controlQueued&&fixtureMutationCalls==mutations+1&&g_monitorHWiNFORecoveryResult==0);
  consume(currentDemand,currentStall,true);currentDemand.started();
  // Retire demand inside the manager, after admission but before the mutation check.
  fixtureManagerStep=[] {++g_monitorHWiNFODemandGeneration;};
  const bool queued=monitorLaunchHWiNFORecovery();const auto logStart=events.size();if(queued)runJob();
  const auto registration=g_monitorHWiNFORecoveryCancellation.load();
  check("in-flight demand retirement blocks mutation while original power stays valid",queued&&
        fixtureManagerCalls==called+2&&fixtureMutationCalls==mutations+1&&originalPower.current()&&registration&&!registration->cancelled()&&
        g_monitorHWiNFORecoveryResult==15&&!g_monitorHWiNFOManagementPending);
  const auto detail=logStart<events.size()?events.at(logStart).at("detail"):json::object();
  check("mutation cancellation diagnostic does not claim a power transition",logStart<events.size()&&events.at(logStart).at("event")=="hwinfo-management-failed"&&
        detail.value("detail","")==std::string("HWiNFO operation authorization retired before mutation")&&detail.value("win32Error",0)==ERROR_CANCELLED);
  const auto consumeStart=events.size();consume(currentDemand,currentStall);
  const auto discarded=consumeStart<events.size()?events.at(consumeStart).at("detail"):json::object();
  check("collector discards the real worker completion for the old demand at the same power",consumeStart<events.size()&&events.at(consumeStart).at("event")=="hwinfo-recovery-result-discarded"&&
        discarded.value("completedGeneration",0ULL)==originalPower.power.generation&&discarded.value("currentGeneration",0ULL)==originalPower.power.generation&&
        discarded.value("powerReady",false)&&discarded.value("completedDemandGeneration",0ULL)==demand&&discarded.value("demandGeneration",0ULL)==demand+1&&
        g_monitorHWiNFORecoveryResult==-1&&currentDemand.attempts==0&&!currentDemand.waiting&&g_nativeHWiNFORecoveryArmed);
  fixtureManagerStep={};fixtureCancellation={};fixtureMutationGate=false;useActualManager=false;
 }
 {
  using namespace ymcc::hwinfo;
  RetryBudget budget;StalledProducer producerStall;
  const auto originalPower=HWiNFOQueuedPower::capture();
  const auto demand=g_monitorHWiNFODemandGeneration.load();
  ObservationOps control,interrupted;interrupted.retireInWait=true;
  auto* selected=&control;
  useActualManager=true;
  fixtureTransaction=[&](const Request& request,const std::function<bool()>& cancelled){
   selected->admission=cancelled;
   return transaction(*selected,request);
  };
#if HW_RECOVERY_ATTEMPT
  unsigned long long controlId=0,interruptedId=0,rejectedId=999;
  const bool controlQueued=monitorLaunchHWiNFORecovery(&controlId);
  const bool busyRejected=!monitorLaunchHWiNFORecovery(&rejectedId)&&rejectedId==0;
#else
  const bool controlQueued=monitorLaunchHWiNFORecovery();
#endif
  const auto controlLog=events.size();if(controlQueued)runJob();
  check("same observation image policy can reach readiness with unchanged demand",controlQueued&&
        control.committed&&control.proofCount==2&&control.released==1&&g_monitorHWiNFORecoveryResult==0&&
        controlLog<events.size()&&events.at(controlLog).at("event")=="hwinfo-management-complete"&&
        events.at(controlLog).at("detail").value("sensorPolicy","")==std::string("unsupported-image")&&
        events.at(controlLog).at("detail").value("dataReady",false));
  consume(budget,producerStall,true);budget.started();
  selected=&interrupted;
#if HW_RECOVERY_ATTEMPT
  const bool queued=monitorLaunchHWiNFORecovery(&interruptedId);
#else
  const bool queued=monitorLaunchHWiNFORecovery();
#endif
  const auto logStart=events.size();if(queued)runJob();
  const auto registration=g_monitorHWiNFORecoveryCancellation.load();
  const std::vector<std::string> expected={"acquire","healthy","resolve","prepare","healthy","stop","configure","sensorBudget","assertStopped","launch","exited","wait"};
  check("demand retires at the observation wait after one stop and one launch, with no later stop",queued&&
        interrupted.calls==expected&&interrupted.waitMs==1000&&interrupted.proofCount==1&&interrupted.released==1&&
        interrupted.committed&&originalPower.current()&&registration&&!registration->cancelled()&&
        g_monitorHWiNFORecoveryResult==15&&!g_monitorHWiNFOManagementPending);
  const auto note=logStart<events.size()?events.at(logStart).at("detail"):json::object();
  check("observation diagnostic explicitly distinguishes launch from observation stop",logStart<events.size()&&
        events.at(logStart).at("event")=="hwinfo-management-failed"&&note.value("code",0)==15&&!note.value("dataReady",true)&&
        note.value("sensorPolicy","")==std::string("unsupported-image")&&
        note.value("detail","")==std::string("Recovery observation interrupted after producer launch; observation did not stop the producer"));
  const auto consumeStart=events.size();consume(budget,producerStall);
  const auto discarded=consumeStart<events.size()?events.at(consumeStart).at("detail"):json::object();
  check("interrupted observation cannot spend the new demand recovery budget",consumeStart<events.size()&&
        events.at(consumeStart).at("event")=="hwinfo-recovery-result-discarded"&&discarded.value("code",0)==15&&
        discarded.value("completedGeneration",0ULL)==originalPower.power.generation&&discarded.value("currentGeneration",0ULL)==originalPower.power.generation&&
        discarded.value("powerReady",false)&&discarded.value("completedDemandGeneration",0ULL)==demand&&discarded.value("demandGeneration",0ULL)==demand+1&&
        g_monitorHWiNFORecoveryResult==-1&&budget.attempts==0&&!budget.waiting&&g_nativeHWiNFORecoveryArmed);
#if HW_RECOVERY_ATTEMPT
  const auto first=controlLog<events.size()?events.at(controlLog).at("detail"):json::object();
  check("automatic attempts at the same epochs have distinct producer-owned IDs",busyRejected&&controlId!=0&&interruptedId>controlId&&
        first.value("recoveryAttemptId",0ULL)==controlId&&note.value("recoveryAttemptId",0ULL)==interruptedId&&
        first.value("recoveryDemandGeneration",0ULL)==demand&&note.value("recoveryDemandGeneration",0ULL)==demand&&
        first.value("recoveryPowerGeneration",0ULL)==originalPower.power.generation&&note.value("recoveryPowerGeneration",0ULL)==originalPower.power.generation&&
        discarded.value("recoveryAttemptId",0ULL)==interruptedId);
  ObservationOps manualOps;selected=&manualOps;const auto manualLog=events.size();const auto manual=invokeActualManager();
  check("manual management never borrows the automatic attempt identity",manual.code==0&&manualLog<events.size()&&
        !events.at(manualLog).at("detail").contains("recoveryAttemptId"));
#endif
  events.push_back({{"event","fixture-observation-ports"},{"control",control.calls},{"interrupted",interrupted.calls},
                    {"controlProofs",control.proofCount},{"interruptedProofs",interrupted.proofCount},
                    {"modeledProducerStillCommitted",interrupted.committed},{"interruptedMutexReleases",interrupted.released}});
  fixtureTransaction={};fixtureCancellation={};useActualManager=false;
#if HW_RECOVERY_ATTEMPT
  unsigned long long notQueuedId=999,retryId=0;
  queueAvailable=false;const bool rejected=!monitorLaunchHWiNFORecovery(&notQueuedId);queueAvailable=true;
  check("queue failure does not publish an automatic attempt ID",rejected&&notQueuedId==0&&!g_monitorHWiNFOManagementPending&&jobs.empty());
  managementThrows=1;
  const bool retryQueued=monitorLaunchHWiNFORecovery(&retryId);const auto failedLog=events.size();if(retryQueued)runJob();
  managementThrows=0;
  const auto retryLog=events.size();budget.started();consume(budget,producerStall);
  check("same-scope exception and retry keep the queued automatic identity",retryQueued&&retryId>interruptedId&&
        retryLog==failedLog+1&&events.at(failedLog).at("event")=="hwinfo-management-failed"&&
        events.at(failedLog).at("detail").value("recoveryAttemptId",0ULL)==retryId&&
        retryLog<events.size()&&events.at(retryLog).at("event")=="hwinfo-recovery-retry-scheduled"&&
        events.at(retryLog).at("detail").value("recoveryAttemptId",0ULL)==retryId&&budget.waiting&&budget.retryAt==tick+30000);
#endif
 }
#endif
 queueAvailable=false;check("queue failure releases pending ownership",!monitorLaunchHWiNFORecovery()&&!g_monitorHWiNFOManagementPending&&jobs.empty());queueAvailable=true;
 managementThrows=true;powerGeneration=4;monitorLaunchHWiNFORecovery();runJob();check("exception completion retains both epochs and releases pending ownership",g_monitorHWiNFORecoveryGeneration==4&&g_monitorHWiNFORecoveryDemandGeneration==g_monitorHWiNFODemandGeneration&&g_monitorHWiNFORecoveryResult==1&&!g_monitorHWiNFOManagementPending);managementThrows=2;g_monitorHWiNFORecoveryResult=-1;monitorLaunchHWiNFORecovery();bool escaped=false;try{runJob();}catch(...){escaped=true;}
 check("unknown worker exception still completes the slow recovery lane",!escaped&&g_monitorHWiNFORecoveryResult==1&&!g_monitorHWiNFOManagementPending);managementThrows=0;
#if HW_HAS_ELEVATION_RESULT
 managedResult={5,true,ERROR_CANCELLED,"inert denied elevation",{}};managedResult.elevationAttempted=true;
 g_monitorHWiNFORecoveryElevationAllowed=true;monitorLaunchHWiNFORecovery();runJob();check("failed elevation disables repeated automatic prompts",!g_monitorHWiNFORecoveryElevationAllowed);
 managedResult={5,true,5,"inert still needs permission",{}};monitorLaunchHWiNFORecovery();runJob();check("later slow recovery still runs with elevation withheld",!lastElevationAllowed&&!g_monitorHWiNFORecoveryElevationAllowed);
 managedResult={0,false,0,"inert continuing producer",{}};monitorLaunchHWiNFORecovery();runJob();check("actual successful recovery re-arms later elevation",g_monitorHWiNFORecoveryElevationAllowed);
#endif
 ymcc::hwinfo::Request request;
 for(const char* at:{"acquire","healthy","launch","second-proof"}){
  TransactionOps ops;ops.invalidate=at;ops.healthyValue=std::string(at)=="healthy";auto res=ymcc::hwinfo::transaction(ops,request);
  if(std::string(at)=="acquire")check("cancellation after mutex admission blocks all producer work",res.code==15&&!ops.saw("healthy")&&!ops.saw("resolve")&&ops.released==1);
  if(std::string(at)=="healthy")check("cancellation during healthy shortcut blocks affinity mutation",res.code==15&&!ops.saw("affinity")&&ops.released==1);
  if(std::string(at)=="launch")check("cancellation after launch cannot enter the proof loop",res.code==15&&!ops.saw("exited")&&ops.released==1);
  if(std::string(at)=="second-proof")check("cancelled final proof cannot report producer recovery",res.code==15&&ops.proofCount==2&&ops.released==1);
 }
 {TransactionOps ops;auto res=ymcc::hwinfo::transaction(ops,request);check("uncancelled recovery still requires two advancing producer observations",res.code==0&&ops.proofCount==2&&ops.released==1);}
 elevationTest::cancelBeforeElevation=true;elevationTest::cancelFromTransaction=false;elevationTest::shellCalls=0;auto elev=elevationTest::invoke(true);
 check("cancellation before elevation never launches a privileged child",elev.code==15&&elevationTest::shellCalls==0);
 elevationTest::cancelBeforeElevation=false;elevationTest::cancelFromTransaction=false;elevationTest::shellCalls=0;elev=elevationTest::invoke(false);
 check("slow background retry can withhold another UAC prompt",elev.needsElevation&&elevationTest::shellCalls==0);
 const auto shellBefore=elevationTest::shellCalls;elev=elevationTest::invoke(true);check("explicitly permitted elevation still reaches the existing launch boundary",elevationTest::shellCalls==shellBefore+1&&elev.win32==ERROR_CANCELLED);
 elevationTest::shellReturnsChild=true;elevationTest::parentProofAvailable=false;
 elev=elevationTest::invoke(true);check("elevated child success cannot mask inaccessible parent shared memory",elev.code==7);
 elevationTest::parentProofAvailable=true;elev=elevationTest::invoke(true);check("elevated recovery succeeds only after parent reads advancing producer",elev.code==0&&elev.detail=="elevated-parent-producer-confirmed");
 elevationTest::shellReturnsChild=false;
 {launchTest::Operations ops;launchTest::shellError=ERROR_ELEVATION_REQUIRED;bool elevated=false;
  try{ops.launch(L"C:\\Program Files\\HWiNFO64\\HWiNFO64.exe");}catch(const ymcc::hwinfo::Error&e){elevated=e.code==6&&e.elevation&&e.win32==ERROR_ELEVATION_REQUIRED;}
  check("actual HWiNFO shell launcher forwards error 740 to elevation",elevated&&!ops.producer);
  launchTest::shellError=0;ops.launch(L"C:\\Program Files\\HWiNFO64\\HWiNFO64.exe");
  check("actual HWiNFO launch keeps hidden shell semantics and exact process handle",bool(ops.producer)&&launchTest::hidden&&launchTest::handleRequested&&launchTest::silent&&launchTest::verb==L"open"&&launchTest::affinityApplied);
  check("HWiNFO launch preserves image and working directory with spaces",launchTest::path==L"C:\\Program Files\\HWiNFO64\\HWiNFO64.exe"&&launchTest::directory==L"C:\\Program Files\\HWiNFO64");
 }
 for(DWORD win32:{DWORD(ERROR_ACCESS_DENIED),DWORD(ERROR_PRIVILEGE_NOT_HELD),DWORD(ERROR_ELEVATION_REQUIRED),DWORD(ERROR_CANCELLED),DWORD(ERROR_FILE_NOT_FOUND),DWORD(ERROR_BAD_EXE_FORMAT)}){
  bool classified=false;try{ymcc::hwinfo::winFail(6,"inert shell failure",win32);}catch(const ymcc::hwinfo::Error&e){classified=e.elevation;}
  if(win32==ERROR_ELEVATION_REQUIRED)check("shell error 740 enters same-image elevation recovery",classified);
  else check("other shell failures preserve their permission classification",classified==(win32==ERROR_ACCESS_DENIED||win32==ERROR_PRIVILEGE_NOT_HELD));
 }
#if HW_HAS_SHELL_APARTMENT
 APTTYPE apt;APTTYPEQUALIFIER qualifier;const auto beforeApartment=CoGetApartmentType(&apt,&qualifier);
 {ymcc::hwinfo::ShellApartment scoped;const auto during=CoGetApartmentType(&apt,&qualifier);check("uninitialized recovery worker gains a real STA for shell launch",SUCCEEDED(scoped.status)&&SUCCEEDED(during)&&(apt==APTTYPE_STA||apt==APTTYPE_MAINSTA));}
 check("recovery shell apartment releases only its own COM reference",beforeApartment==CO_E_NOTINITIALIZED&&CoGetApartmentType(&apt,&qualifier)==CO_E_NOTINITIALIZED);
 const auto existing=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
 {ymcc::hwinfo::ShellApartment scoped;check("existing worker apartment remains owned by its original caller",scoped.status==RPC_E_CHANGED_MODE&&SUCCEEDED(CoGetApartmentType(&apt,&qualifier))&&apt==APTTYPE_MTA);}
 check("recovery does not uninitialize another owner's MTA",SUCCEEDED(CoGetApartmentType(&apt,&qualifier))&&apt==APTTYPE_MTA);if(SUCCEEDED(existing))CoUninitialize();
#endif

 {RetryBudget debtBudget;StalledProducer debtStall;g_powerLifecycle=PowerLifecycle::Ready;g_poolCancel=false;g_monitorHWiNFOManagementPending=false;consume(debtBudget,debtStall,true);g_nativeHWiNFORecoveryArmed=false;debtBudget.started();publish(16,powerGeneration,g_monitorHWiNFODemandGeneration);consume(debtBudget,debtStall,true);check("code16 with healthy shared data cannot schedule or admit a restart",!debtBudget.waiting&&!g_nativeHWiNFORecoveryArmed);debtBudget.started();publish(16,powerGeneration,g_monitorHWiNFODemandGeneration);consume(debtBudget,debtStall,false);check("code16 without readable data retains original thirty second failure cooldown",debtBudget.waiting&&debtBudget.retryAt==tick+30000);}
 elevationTest::shellReturnsChild=true;elevationTest::parentProofAvailable=true;elevationTest::childResultCode=16;elev=elevationTest::invoke(true);check("actual elevated completion preserves16 and separately confirms parent data",elev.code==16&&elev.dataReady&&elev.sensorPolicy=="unconfirmed-elevated-journal");elevationTest::parentProofAvailable=false;elev=elevationTest::invoke(true);check("elevated16 alone cannot manufacture parent data readiness",elev.code==7&&!elev.dataReady);elevationTest::childResultCode=0;elevationTest::shellReturnsChild=false;
}catch(const std::exception&e){error=e.what();ok=false;}
std::ofstream(argv[1])<<json({{"ok",ok},{"error",error},{"cases",checks},{"events",events},{"managedCalls",managedCalls},{"hardwareWrites",false}}).dump(2);return ok?0:3;}
