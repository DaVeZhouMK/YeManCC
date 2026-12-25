#include "sleep_static_wake_schedule.h"
static unsigned staticWakeSchedulePolicyTests() {
    using ymcc::staticwake::ScanDelay;unsigned checks=0;
    const auto expect=[&](bool ok,const char* name){++checks;if(!ok)throw std::runtime_error(name);};
    using ymcc::staticwake::kernelEntryCancelsDelay;
    expect(!kernelEntryCancelsDelay(100,0,150,0),"late 506 predating committed original wake cannot cancel scan");
    expect(!kernelEntryCancelsDelay(150,0,150,0),"equal original times cannot supersede a committed wake");
    expect(!kernelEntryCancelsDelay(100,150,0,0),"original button wake can cover a late 506 before Ready commit");
    expect(!kernelEntryCancelsDelay(100,0,0,150),"closed intent still covers a delayed 506");
    expect(kernelEntryCancelsDelay(151,150,150,150),"a genuine successor 506 cancels scan");
    expect(kernelEntryCancelsDelay(100,0,0,0),"no original wake proof leaves a new 506 revoking");
    ScanDelay d;
    expect(!d.poll(100,true,true).dispatch,"no event never schedules inventory");
    expect(d.arm(100,true)&&d.due==60100,"startup delays exactly one minute");
    expect(!d.arm(500,true)&&d.due==60100,"duplicate startup cannot move deadline");
    auto q=d.poll(60100-1,true,true);expect(!q.dispatch&&q.remaining==1,"early timer compares timestamp");
    q=d.poll(60100,true,true);expect(q.dispatch&&!d.pending,"one minute dispatch consumes pending event");
    expect(!d.poll(999999,true,true).dispatch,"no periodic rescan after consumption");
    expect(d.arm(100000,false,2),"confirmed wake schedules one scan");
    expect(!d.arm(101000,false,2)&&d.due==160000,"same wake notification storm remains one scan");
    expect(d.arm(102000,false,3)&&d.due==162000,"new wake replaces old pending deadline");
    expect(!d.poll(162000,true,false).dispatch&&!d.pending,"sleep before deadline cancels without inventory");
    expect(d.arm(200000,false,4),"new wake after canceled delay can schedule");
    expect(!d.poll(260000,false,true).dispatch&&!d.pending,"OFF cancels delayed inventory");
    expect(d.arm(300000,false,5),"later real wake remains usable after OFF");d.cancel();
    expect(!d.poll(900000,true,true).dispatch,"canceled timer cannot resurrect after long sleep");
    expect(d.arm(1000000,false,6),"resume control arms");
    expect(d.poll(1065000,true,true).dispatch,"late callback dispatches once based on absolute time");
    expect(!d.poll(1100000,true,true).dispatch,"late message storm cannot repeat scan");
    expect(!d.arm(UINT64_MAX-1000,false,7),"overflow cannot wrap to immediate inventory");
    // Actual production read-admission algorithm, with an inert clock/wait.
    // These waits never invoke a device API or sleep the test process.
    using ymcc::staticwake::CollectionReadPace;
    CollectionReadPace pace;std::uint64_t now=100;bool allowed=true;unsigned sleeps=0;
    const auto clock=[&](){return now;};const auto permit=[&](){return allowed;};
    const auto wait=[&](std::uint64_t ms){expect(ms>0&&ms<=16,"collection waits are bounded to sixteen ms");now+=ms;++sleeps;};
    expect(pace.before(clock,permit,wait)&&sleeps==0&&pace.admitted==1,"first collection read has no startup wait");
    expect(pace.before(clock,permit,wait)&&now==116&&sleeps==1&&pace.admitted==2,"subsequent collection read is spaced");
    now=1000;expect(pace.before(clock,permit,wait)&&pace.next==1016,"slow API or suspension admits once without banked credits");
    expect(pace.before(clock,permit,wait)&&now==1016,"late work cannot catch up with a burst");
    allowed=false;const auto admitted=pace.admitted;
    expect(!pace.before(clock,permit,wait)&&pace.admitted==admitted,"OFF or stale generation cancels before a query");
    allowed=true;
    expect(!pace.before(clock,permit,[&](std::uint64_t ms){now+=ms;allowed=false;})&&pace.admitted==admitted,"cancel during wait cannot admit a query");
    {
        CollectionReadPace heavy;
        heavy.admit(100);
        heavy.afterDescription(200,100);
        heavy.afterDescription(0,CollectionReadPace::costlyCycles);
        expect(heavy.next==116 && !heavy.recoveries,"short reads and reversed counters keep the normal gap");
        for(unsigned i=0;i<4;++i)heavy.afterDescription(0,CollectionReadPace::costlyCycles+1);
        expect(heavy.next==1140 && heavy.recoveries==2,"two recoveries cap added spacing at 1024 ms");
        unsigned slices=0;
        expect(!heavy.before([]{return 116ULL;},[&]{return slices<2;},[&](auto ms){if(ms==16)++slices;else throw std::runtime_error("long wait");}) &&
            heavy.admitted==1 && slices==2,"cancellation interrupts extended spacing before the next device");
        heavy.reset();
        expect(heavy.recoveries==0 && !heavy.next,"a new collection inherits no delay");
        heavy.admit(std::numeric_limits<std::uint64_t>::max()-32);
        const auto prior=heavy.next;
        heavy.afterDescription(0,CollectionReadPace::costlyCycles+1);
        expect(heavy.next==prior && !heavy.recoveries,"pacing cannot wrap near the clock limit");
    }
    CollectionReadPace revokedAtAdmission;
    unsigned permitChecks=0;
    expect(!revokedAtAdmission.before(clock,[&](){return ++permitChecks==1;},wait)&&
        revokedAtAdmission.admitted==0&&revokedAtAdmission.next==0,
        "revocation on the final admission check leaves the read count and next deadline intact");
    allowed=true;pace.reset();now=2000;
    expect(pace.before(clock,permit,wait),"new collection starts with one unbanked admission");
    const auto deadline=now+2;
    expect(!pace.before(clock,[&](){return now<deadline;},wait),"pacing consumes the original absolute deadline");
    pace.reset();now=0;allowed=true;sleeps=0;
    for(unsigned item=0;item<65;++item)expect(pace.before(clock,permit,wait),"paced collection retains every read unit");
    expect(pace.admitted==65&&now==1024&&sleeps==64,"complete inventory uses one wait per gap without dropping or batching reads");
    return checks;
}

#include <functional>
#include <atomic>
#include <deque>
#include <optional>
#include "sleep_power_revocation.h"
namespace static_wake_schedule_runtime {
using json=nlohmann::json;
enum class PowerLifecycle{Ready,Suspended};
static HWND g_hwnd=reinterpret_cast<HWND>(1);
static std::atomic<bool> g_exitRequested{false};
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static constexpr UINT WM_SG_STATIC_SCAN=WM_APP+826;
static constexpr UINT_PTR SG_STATIC_SCAN_TIMER_ID=0xA213;
static ULONGLONG tick=1000,testScheduleGeneration=1,timerDue=0;
static bool refuseTimerSet=false;
static bool gate=true,queueAvailable=true;
static bool refuseArmPost=false;
static bool refuseArmNotify=false,inlineArmNotify=false;
static unsigned armNotifyCalls=0;
static unsigned scans=0,scanWrites=0,restores=0,restoreWrites=0;
static std::deque<std::function<void()>> jobs;
struct Message{WPARAM cause;LPARAM revision;};
static std::deque<Message> messages;
static std::function<void()> duringScan,duringRestore,duringPost,duringGenerationRead,duringClockRead,duringStatus;
static std::vector<json> receipts;
static std::function<void(std::string_view)> duringScheduleFact;
using ymcc::sleeppower::SharedPowerV1;
static std::uint64_t notificationSequence=0,publicationRevision=1,suspendSerial=0;
static bool pendingNotification=false,powerKnown=true;
static ymcc::sleeppower::RevocationMirrors fixtureRevocations;
#if defined(YMCC_STATIC_WAKE_LEGACY_AUTHORITY_CONTROL)
static ULONGLONG currentPowerGeneration(){const auto callback=duringGenerationRead;duringGenerationRead={};if(callback)callback();return testScheduleGeneration;}
static bool hardwareWriteAllowed(){return gate;}
#endif
static int __cdecl staticWakePowerRead(SharedPowerV1* power,std::uint32_t bytes) {
    const auto callback=duringGenerationRead;duringGenerationRead={};if(callback)callback();
    if(bytes!=sizeof(*power)||g_exitRequested||!powerKnown)return 0;
    *power={};power->generation=testScheduleGeneration;
    power->publicationRevision=publicationRevision;power->observedNotificationSequence=notificationSequence;
    power->suspendSerial=suspendSerial;
    power->phase=g_powerLifecycle==PowerLifecycle::Ready?0u:2u;
    power->flags=ymcc::sleeppower::kKnown|(gate?ymcc::sleeppower::kHardwareAllowed:0u)|
        (pendingNotification?ymcc::sleeppower::kNotificationPending:0u);
    return 1;
}
[[maybe_unused]] static bool captureSharedPowerLifecycle(SharedPowerV1& power) noexcept {
    return ymcc::sleeppower::capturePower(&staticWakePowerRead,power);
}
[[maybe_unused]] static bool sharedPowerLifecycleCurrent(const SharedPowerV1& power) noexcept {
    return ymcc::sleeppower::powerCurrent(&staticWakePowerRead,power);
}
[[maybe_unused]] static auto observeSharedPowerRevocation(const SharedPowerV1& power) noexcept {
    return fixtureRevocations.observe(&staticWakePowerRead,power);
}
static ULONGLONG clockNow(){const auto callback=duringClockRead;duringClockRead={};if(callback)callback();return tick;}
static UINT_PTR timerSet(HWND,UINT_PTR id,UINT delay,TIMERPROC){if(refuseTimerSet)return 0;timerDue=tick+delay;return id;}
static BOOL timerKill(HWND,UINT_PTR){timerDue=0;return TRUE;}
static BOOL post(HWND,UINT,WPARAM cause,LPARAM revision){if(refuseArmPost&&cause==2)return FALSE;messages.push_back({cause,revision});const auto callback=duringPost;duringPost={};if(callback)callback();return TRUE;}
static void sgStaticScanMessage(WPARAM cause,LPARAM ticket);
[[maybe_unused]] static BOOL notifyArm(HWND,UINT,WPARAM cause,LPARAM ticket){
 ++armNotifyCalls;if(refuseArmNotify)return FALSE;
 if(inlineArmNotify)sgStaticScanMessage(cause,ticket);else messages.push_back({cause,ticket});
 return TRUE;
}

#if defined(YMCC_STATIC_WAKE_ACTUAL_POOL)
static std::mutex g_poolMx;
#if defined(YMCC_STATIC_WAKE_REAL_POOL)
#include "static_wake_pool_harness.inc"
#else
static std::condition_variable g_poolCv;
static auto& g_poolQ=jobs;
static constexpr size_t IPC_POOL_QUEUE_LIMIT=32;
static unsigned schedulePoolStarts=0;
static void poolStartLocked(){++schedulePoolStarts;}
#define g_poolStopping (!queueAvailable)
#include "production_static_schedule_pool.inc"
#undef g_poolStopping
#endif
#else
static bool poolSubmit(std::function<void()> job){if(!queueAvailable)return false;jobs.push_back(std::move(job));return true;}
#endif

static bool fixtureScheduleLogFailure=false,fixtureScheduleScanFailure=false;
static unsigned fixtureRestorePending=0;
static bool fixtureRestoreFailure=false;
static bool fixtureRestoreLabelMissing=false;
static void sgRecordFact(const char* name,const json& data=json::object()){
 if(fixtureScheduleLogFailure)throw std::bad_alloc();
 receipts.push_back({{"event",name},{"details",data}});
 if(const auto callback=duringScheduleFact)callback(name);
}
static unsigned statusHints=0;
static bool fixtureWorkerRunning=false,workerTouchedWebView=false;
static void ipc_emit(const char* event,const json&){
 if(std::string_view(event)=="sleep.staticWake.updated"){
  ++statusHints;if(fixtureWorkerRunning)workerTouchedWebView=true;
 }
}
static bool scanHasLiveRevocationEvent=false;
struct SwScanJournal {unsigned ticket=0;};
static unsigned statusTicket=0,consumedTicket=0;
static json swScan(std::function<bool()> canceled,HANDLE revocationEvent=nullptr,SwScanJournal* prior=nullptr){
 if(prior)consumedTicket=std::exchange(prior->ticket,0u);
 scanHasLiveRevocationEvent=revocationEvent&&WaitForSingleObject(revocationEvent,0)==WAIT_TIMEOUT;
 ++scans;if(fixtureScheduleScanFailure)throw std::runtime_error("fixture scan failure");if(canceled())return {{"ok",false},{"status",{{"lastError","canceled"}}}};
 ++scanWrites;if(duringScan)duringScan();
 if(!canceled())++scanWrites;
 return {{"ok",!canceled()},{"status",{{"lastError",canceled()?"canceled":""}}}};
}
static json swRestore(std::function<bool()> canceled={}){
 ++restores;if(canceled&&canceled())return {{"ok",false},{"status",{{"lastError","canceled"}}}};
 if(fixtureRestoreLabelMissing)return {{"ok",false},{"status",{{"lastError","restore-read: device-label-not-found"}}}};
 ++restoreWrites;if(duringRestore)duringRestore();
 if(fixtureRestoreFailure)return {{"ok",false},{"status",{{"lastError","fixture-restore-failed"}}}};
 if(!canceled||!canceled())++restoreWrites;
 if(!canceled||!canceled())fixtureRestorePending=0;
 return {{"ok",!canceled||!canceled()},{"status",{{"lastError",canceled&&canceled()?"canceled":""}}}};
}
[[maybe_unused]] static json swGetStatus(const std::string& = {},SwScanJournal* prior=nullptr,std::function<bool()> canceled={}){
 const auto callback=std::exchange(duringStatus,{});if(callback)callback();
 if(canceled&&canceled())return {{"lastError","operation-canceled"}};
 if(prior)prior->ticket=++statusTicket;
 return {{"enabled",false},{"restorePending",fixtureRestorePending},{"lastError",""}};
}
#define GetTickCount64 clockNow
#define SetTimer timerSet
#define KillTimer timerKill
#define PostMessageW post
#define SendNotifyMessageW notifyArm
#include "sleep_static_wake_schedule_native.inc"
#undef SendNotifyMessageW
#undef GetTickCount64
#undef SetTimer
#undef KillTimer
#undef PostMessageW
static json currentManualRequest(){return {{"expectedPowerGeneration",testScheduleGeneration},{"expectedPowerSuspendSerial",suspendSerial},{"expectedPowerNotificationSequence",notificationSequence}};}
static json manualWake(bool restore,const json& request){
#ifdef YMCC_STATIC_WAKE_PRE_IPC_AUTHORITY_CONTROL
    (void)request;
    return restore?sgStaticRestoreNow():sgStaticScanNow();
#else
    return sgStaticWakeNow(restore,request);
#endif
}
static json manualReview(bool restore){return manualWake(restore,currentManualRequest());}
static void pump(){while(!messages.empty()){auto m=messages.front();messages.pop_front();sgStaticScanMessage(m.cause,m.revision);}}
static void work(){
 struct WorkerScope {WorkerScope(){fixtureWorkerRunning=true;}~WorkerScope(){fixtureWorkerRunning=false;}} scope;
 while(!jobs.empty()){auto f=std::move(jobs.front());jobs.pop_front();f();}
}
static void reset(){g_sgStaticScanDelay={};g_sgStaticScanPreference=-1;g_sgStaticScanRevision=1;g_sgStaticScanArmedRevision=0;g_sgStaticScanStartedRevision=0;g_sgStaticScanArmedContinuation.reset();g_sgStaticScanRunning=false;
 g_sgStaticScanPowerCancelRevision=0;
 g_sgStaticScanKernelCancelRevision=0;g_sgStaticScanArmedWake=false;
 g_sgStaticScanQueuedArm={};
 fixtureRestorePending=0;fixtureRestoreFailure=false;fixtureRestoreLabelMissing=false;
 refuseTimerSet=false;
 notificationSequence=0;publicationRevision=1;suspendSerial=0;pendingNotification=false;powerKnown=true;statusHints=0;workerTouchedWebView=false;
 tick=1000;testScheduleGeneration=1;timerDue=0;gate=true;queueAvailable=true;scans=scanWrites=restores=restoreWrites=0;scanHasLiveRevocationEvent=false;jobs.clear();messages.clear();receipts.clear();duringScan={};duringRestore={};duringPost={};duringGenerationRead={};duringClockRead={};duringStatus={};duringScheduleFact={};g_exitRequested=false;g_powerLifecycle=PowerLifecycle::Ready;}
static unsigned run(){unsigned checks=0;auto expect=[&](bool ok,const char* name){++checks;if(!ok)throw std::runtime_error(name);};
 expect(sgStaticScanEnabled(json::object()),"new installs preserve enabled automatic scanning default");
 expect(!sgStaticScanEnabled({{"sleepPowerPlanOptimizationEnabled",false}}),"old saved OFF migrates without activating scans");
 expect(sgStaticScanEnabled({{"sleepPowerPlanOptimizationEnabled",true}}),"old saved ON migrates to automatic scanning");
 expect(sgStaticScanEnabled({{"sleepPowerPlanOptimizationEnabled",false},{"staticWakeAutoScanEnabled",true}}),"independent automatic ON works with power repair OFF");
 expect(!sgStaticScanEnabled({{"sleepPowerPlanOptimizationEnabled",true},{"staticWakeAutoScanEnabled",false}}),"independent automatic OFF overrides power repair ON");
 // Exercise the stale-start mutation before merged follow-ups can fail on the same fault.
 reset();sgStaticScanPreference(true,true);sgStaticScanCancel("sleep-before-start-message");pump();
 expect(!g_sgStaticScanDelay.pending&&timerDue==0,"old queued startup message cannot overtake a newer sleep cancellation");
 tick=61000;sgStaticScanTimer();work();expect(scans==0,"old queued start cannot trigger inventory while Ready bookkeeping is stale");
 reset();sgStaticScanPreference(sgStaticScanEnabled({{"staticWakeAutoScanEnabled",false}}),true);pump();
 expect(timerDue==0&&scans==0,"saved automatic OFF schedules no startup scan");
 sgStaticScanPreference(sgStaticScanEnabled({{"staticWakeAutoScanEnabled",true}}));pump();
 expect(timerDue==61000&&scans==0,"explicit automatic ON schedules one minute with no immediate inventory");
 tick=61000;sgStaticScanTimer();work();expect(scans==1,"explicit automatic ON actually reaches native inventory once");
 sgStaticScanPreference(true);pump();tick=121000;sgStaticScanTimer();work();
 expect(scans==1&&timerDue==0,"unrelated saved settings cannot reschedule an already enabled scan");
#ifndef YMCC_STATIC_WAKE_PRE_IPC_AUTHORITY_CONTROL
 for(unsigned stage:{0u,1u,2u}){
  reset();fixtureRestorePending=1585;
  sgStaticScanPreference(true,true);
  if(stage==0)fixtureRevocations.revoke();
  pump();
  if(stage!=0)expect(timerDue==61000,"original startup arms the unchanged delay");
  if(stage==1)fixtureRevocations.revoke();
  if(timerDue){tick=timerDue+(stage==1?120000:0);sgStaticScanTimer();}
  if(stage==1){
   const auto& terminal=receipts.back();
   expect(terminal["event"]=="static-wake-delay-canceled"&&terminal["details"]["reason"]=="admission-retired",
          "revoked delay records its timer admission cancellation");
   expect(terminal["details"]["timerAdmission"]==json{{"clock","windows-boot-tick-ms"},
           {"dueTickMs",61000},{"checkedTickMs",181000},{"armedGeneration",testScheduleGeneration},
           {"armedSuspendSerial",suspendSerial},{"armedNotificationSequence",notificationSequence},
           {"scopeCurrentAtCheck",true},{"continuationPresent",true},{"revocationObserved",true}},
          "late callback retains its original coordinator scope and distinct due and check ticks");
  }
  if(stage==2){expect(jobs.size()==1,"startup scan reached the worker queue");fixtureRevocations.revoke();}
  work();pump();
  expect(scans==0&&restores==0&&scanWrites==0&&restoreWrites==0,
         "same-tuple revocation cancels original startup from arm post through worker queue");
  expect(timerDue==0&&jobs.empty()&&!g_sgStaticScanRunning&&fixtureRestorePending==1585,
         "retired startup leaves journal debt intact without rearming");
  if(stage==2)expect(receipts.back()["event"]=="static-wake-auto-skipped"&&
      receipts.back()["details"]["reason"]=="worker-admission-retired"&&
      receipts.back()["details"]["stage"]=="before-status-read","queued retirement has a terminal skip receipt");
 }
 for(unsigned pending:{0u,1585u}){
  reset();fixtureRestorePending=pending;
  sgStaticScanPreference(true,true);pump();tick=timerDue;sgStaticScanTimer();
  const auto beforeStatus=statusTicket;
  duringStatus=[] {fixtureRevocations.revoke();};
  work();pump();
  expect(statusTicket==beforeStatus,"retirement during status IO stops before journal decode and handoff");
  expect(scans==0&&restores==0&&scanWrites==0&&restoreWrites==0,
         "same-tuple revocation during status read retires both automatic operations");
  expect(timerDue==0&&jobs.empty()&&!g_sgStaticScanRunning&&fixtureRestorePending==pending,
         "revoked status read cannot rearm or take ownership of journal debt");
  expect(receipts.back()["event"]=="static-wake-auto-skipped"&&
      receipts.back()["details"]["reason"]=="worker-admission-retired"&&
      receipts.back()["details"]["stage"]=="after-status-read","status-read retirement has a terminal skip receipt");
 }
 // An already consumed Ready may be queued during restore or a new opt-in.
 bool followUps=true;
 for(unsigned trigger:{0u,1u,2u})for(bool readyFirst:{false,true})for(bool seenWake:{false,true}){
  reset();sgStaticScanPreference(true,true);pump();
  if(seenWake){sgStaticScanSchedule(false);pump();}
  expect(timerDue==tick+60000,"follow-up: original wake did not arm");
  if(trigger==0)fixtureRestorePending=1;
  if(trigger!=2&&readyFirst)duringRestore=[]{sgStaticScanSchedule(false);};
  tick=timerDue;sgStaticScanTimer();work();
  if(trigger==1){
   pump();
   expect(manualReview(true).at("ok")==true,"follow-up: user restore did not succeed");
  }else if(trigger==2){
   pump();sgStaticScanPreference(false);pump();
   if(readyFirst)duringGenerationRead=[]{sgStaticScanSchedule(false);};
   sgStaticScanPreference(true);
  }
  if(!readyFirst)sgStaticScanSchedule(false);
  const auto before=scans;
  expect(before==(trigger==0?0u:1u),"follow-up: wrong scan count before the delay");
  pump();
  const auto due=tick+60000;
  const bool armed=timerDue==due;
  ++tick;sgStaticScanSchedule(false);pump();
  expect(timerDue==(armed?due:0),"follow-up: repeated Ready moved the deadline");
  tick=due-1;sgStaticScanTimer();work();pump();
  const bool timely=scans==before&&timerDue==due;
  tick=due;sgStaticScanTimer();work();pump();
  sgStaticScanSchedule(false);pump();
  const bool once=scans==before+1&&timerDue==0&&restores==(trigger==2?0u:1u);
  std::cerr<<"SCAN_FOLLOW "<<json{{"trigger",trigger},{"readyFirst",readyFirst},{"seenWake",seenWake},{"armed",armed},
    {"timely",timely},{"once",once},{"extraScans",scans-before},{"restores",restores}}.dump()<<'\n';
  followUps=followUps&&armed&&timely&&once;
 }
 expect(followUps,"a duplicate Ready swallowed an explicit enable or successful restore follow-up");
 for(bool readyFirst:{false,true})for(unsigned cancel:{0u,1u,2u,3u,4u}){
  reset();fixtureRestorePending=1;sgStaticScanPreference(true,true);pump();sgStaticScanSchedule(false);pump();
  if(readyFirst)duringRestore=[]{sgStaticScanSchedule(false);};
  tick=timerDue;sgStaticScanTimer();work();
  if(!readyFirst)sgStaticScanSchedule(false);
  expect(restores==1&&restoreWrites==2&&fixtureRestorePending==0,
         "merged cancellation: prerequisite must have finished exactly once");
  if(cancel==0)sgStaticScanPreference(false);
  if(cancel==1)sgStaticScanCancel("kernel-power-506");
  if(cancel==2)fixtureRevocations.revoke();
  pump();
  if(cancel>=3){
   expect(timerDue==tick+60000,"merged cancellation: follow-up timer missing");
   if(cancel==3)fixtureRevocations.revoke();
   tick=timerDue;sgStaticScanTimer();
   if(cancel==4){
    expect(jobs.size()==1,"merged cancellation: worker never queued");
    fixtureRevocations.revoke();
   }
  }
  work();pump();tick+=120000;sgStaticScanTimer();work();pump();
  expect(!scans&&!scanWrites&&restores==1&&!timerDue&&jobs.empty()&&!g_sgStaticScanRunning,
         "merged cancellation: revoked follow-up ran, leaked or retried");
 }
 std::uint64_t previousPrerequisiteOrdinal=0;
 for(unsigned outcome=0;outcome<3;++outcome){
  reset();fixtureRestorePending=1585;fixtureRestoreFailure=outcome==1;
  const auto originalGeneration=testScheduleGeneration;
  if(outcome==2)duringRestore=[] {++testScheduleGeneration;++suspendSerial;sgStaticScanCancel("fixture-suspend-during-restore");};
  sgStaticScanPreference(true,true);pump();tick=timerDue;sgStaticScanTimer();work();pump();
  expect(restores==1&&scans==0&&scanWrites==0,"automatic scan must restore the disabled journal first");
  expect(statusHints==1&&!workerTouchedWebView,"automatic restore publishes status through the UI queue");
  std::uint64_t prerequisiteOrdinal=0,resultOrdinal=0;
  for(const auto& receipt:receipts){
   if(receipt["event"]=="static-wake-auto-restore-start")
    prerequisiteOrdinal=receipt["details"].value("restorePrerequisiteOrdinal",std::uint64_t{0});
   if(receipt["event"]=="static-wake-restore-result"){
    expect(receipt["details"]["generation"]==originalGeneration,"restore result keeps its original generation");
    resultOrdinal=receipt["details"].value("restorePrerequisiteOrdinal",std::uint64_t{0});
   }
  }
  expect(prerequisiteOrdinal>previousPrerequisiteOrdinal&&prerequisiteOrdinal==resultOrdinal,
         "automatic prerequisite start and result share a new nonzero ordinal");
  previousPrerequisiteOrdinal=prerequisiteOrdinal;
  if(outcome==0){
   expect(fixtureRestorePending==0&&timerDue==tick+60000,"successful prerequisite schedules one full delay");
   const auto due=timerDue;tick=due-1;sgStaticScanTimer();work();
   expect(scans==0&&timerDue==due,"prerequisite cannot scan before its delay");
   tick=due;sgStaticScanTimer();work();pump();
   expect(scans==1&&scanWrites==2&&restores==1&&timerDue==0,"successful restore hands off to exactly one scan");
   unsigned matchedScanResults=0;
   for(const auto& receipt:receipts)
    if(receipt["event"]=="static-wake-scan-result"&&receipt["details"]["generation"]==originalGeneration)++matchedScanResults;
   expect(matchedScanResults==1,"follow-up scan result keeps its admitted generation");
  }else{
   expect(fixtureRestorePending==1585&&restoreWrites==1&&timerDue==0,"failed or retired restore retains debt and schedules no scan");
   const auto& terminal=receipts.back();
   expect(terminal["event"]=="static-wake-auto-skipped"&&
          terminal["details"]["reason"]==(outcome==1?"restore-prerequisite-failed":"restore-prerequisite-retired")&&
          terminal["details"]["restoreReportedOk"]==false&&
          terminal["details"]["restorePrerequisiteOrdinal"]==prerequisiteOrdinal,
          "restore error and retirement have distinct skip receipts with the same ordinal");
   tick+=120000;sgStaticScanTimer();work();pump();
   expect(restores==1&&scans==0&&jobs.empty(),"failed or retired restore never repeats itself");
  }
 }
 {
  reset();fixtureRestorePending=1;fixtureRestoreLabelMissing=true;
  sgStaticScanPreference(true,true);pump();tick=timerDue;sgStaticScanTimer();work();pump();
  expect(restores==1&&scans==0&&restoreWrites==0&&scanWrites==0&&fixtureRestorePending==1&&timerDue==0,
         "missing original device preserves debt without writing or running a scan");
  const auto terminal=receipts.back();
  expect(terminal["event"]=="static-wake-auto-skipped"&&terminal["details"]["reason"]=="restore-prerequisite-failed"&&
         terminal["details"]["lastError"]=="restore-read: device-label-not-found"&&terminal["details"]["retry"]==false,
         "missing device emits the field-equivalent terminal skip");
  fixtureRestoreLabelMissing=false;
  tick+=120000;sgStaticScanTimer();work();pump();
  expect(restores==1&&scans==0&&timerDue==0,"returning device alone does not schedule a retry");
  ++testScheduleGeneration;++suspendSerial;sgStaticScanSchedule(false);pump();
  expect(timerDue==tick+60000,"a new qualified wake owns the next one-shot delay");
  tick=timerDue;sgStaticScanTimer();work();pump();
  expect(restores==2&&fixtureRestorePending==0&&scans==0&&timerDue==tick+60000,"recovered prerequisite arms one delayed scan");
  tick=timerDue;sgStaticScanTimer();work();pump();
  expect(restores==2&&scans==1&&timerDue==0&&jobs.empty(),"only one scan follows the newly admitted restore");
 }
 {
  reset();fixtureRestorePending=1;
  sgStaticScanPreference(true,true);pump();tick=timerDue;sgStaticScanTimer();
  // Pause OFF after the preference exchange, before it advances the revision.
  const auto admittedRevision=g_sgStaticScanRevision.load();
  duringRestore=[] {g_sgStaticScanPreference.exchange(0,std::memory_order_acq_rel);};
  work();pump();
  expect(g_sgStaticScanRevision.load()==admittedRevision&&restores==1&&restoreWrites==1&&
         fixtureRestorePending==1&&scans==0&&timerDue==0,
         "automatic prerequisite stops writing as soon as OFF is visible");
  expect(receipts.back()["event"]=="static-wake-auto-skipped"&&
         receipts.back()["details"]["reason"]=="restore-prerequisite-retired",
         "preference retirement preserves the automatic prerequisite skip receipt");
 }
 enum class RevokeStage{BeforeArm,BeforeDue,BeforeWorker};
 for(const auto stage:{RevokeStage::BeforeArm,RevokeStage::BeforeDue,RevokeStage::BeforeWorker}){
  reset();fixtureRestorePending=1585;
  sgStaticScanPreference(true,true);pump();tick=timerDue;sgStaticScanTimer();
  if(stage==RevokeStage::BeforeArm)duringPost=[] {fixtureRevocations.revoke();};
  work();pump();
  expect(restores==1&&restoreWrites==2&&fixtureRestorePending==0,"restore completes before revocation without replay");
  if(stage==RevokeStage::BeforeArm){
   expect(timerDue==0,"revoked restore cannot arm scan even when Ready tuple is unchanged");
   const auto& terminal=receipts.back();
   expect(terminal["event"]=="static-wake-auto-skipped"&&terminal["details"]["reason"]=="restore-prerequisite-retired"&&
          terminal["details"]["restoreReportedOk"]==true,"successful restore is not a completed scan after retirement");
  }else{
   expect(timerDue==tick+60000,"current restore arms the delayed successor");
   if(stage==RevokeStage::BeforeDue)fixtureRevocations.revoke();
   tick=timerDue;sgStaticScanTimer();
   if(stage==RevokeStage::BeforeWorker){
    expect(jobs.size()==1&&g_sgStaticScanRunning,"restore successor reached the worker queue before revocation");
    fixtureRevocations.revoke();
   }
   work();pump();
   expect(scans==0&&scanWrites==0&&timerDue==0,"delayed successor retains the restore's sticky revocation");
   expect(jobs.empty()&&!g_sgStaticScanRunning,"retired successor releases worker ownership without retrying");
  }
 }
#endif
 for(bool startupFirst:{false,true}){
  reset();
  g_sgStaticScanPreference.store(1);
  sgStaticScanSchedule(startupFirst);sgStaticScanSchedule(!startupFirst);pump();
  expect(timerDue==tick+60000,"startup and Ready share one original delay");
  tick=timerDue;sgStaticScanTimer();work();pump();
  sgStaticScanSchedule(false);pump();sgStaticScanSchedule(true);pump();
  expect(scans==1&&timerDue==0&&!g_sgStaticScanDelay.pending,"merged startup and Ready cannot scan twice on redelivery");
  ++testScheduleGeneration;sgStaticScanSchedule(false);pump();
  expect(timerDue==tick+60000,"next Ready still receives its own delay after merged startup");
 }
 for(bool failReplacement:{true,false}){
  reset();g_sgStaticScanPreference.store(1);
  sgStaticScanSchedule(false);pump();
  const auto originalDue=timerDue;
  ++tick;refuseTimerSet=failReplacement;sgPostStaticScanArm(3);pump();
  expect(timerDue==(failReplacement?0:tick+60000),"enable replaces the pending Ready timer or fails closed");
  refuseTimerSet=false;
  if(!failReplacement){fixtureRevocations.revoke();++notificationSequence;}
  tick=originalDue;sgStaticScanTimer();work();
  expect(!timerDue&&!scans&&jobs.empty(),"retired replacement cannot inventory through the original timer");
  sgStaticScanSchedule(false);pump();
  expect(timerDue==tick+60000,"unstarted Ready survives failed or revoked enable replacement");
  tick=timerDue;sgStaticScanTimer();work();pump();
  sgStaticScanSchedule(false);pump();
  expect(scans==1&&!timerDue&&jobs.empty(),"completed replacement recovery stays deduplicated");
 }
 reset();refuseTimerSet=true;sgStaticScanPreference(true,true);pump();
 expect(timerDue==0&&jobs.empty()&&!g_sgStaticScanDelay.pending,"failed startup timer has no work or self retry");
 refuseTimerSet=false;sgStaticScanSchedule(true);pump();
 expect(timerDue==61000&&g_sgStaticScanDelay.pending,"valid startup redelivery may arm after registration failure");
 tick=2000;++testScheduleGeneration;refuseTimerSet=true;sgStaticScanSchedule(false);pump();
 expect(timerDue==0&&jobs.empty()&&!g_sgStaticScanDelay.pending,"failed replacement cannot leave the superseded timer active");
 tick=61000;sgStaticScanTimer();work();
 expect(scans==0&&jobs.empty(),"a queued callback for the superseded timer cannot scan");
 refuseTimerSet=false;sgStaticScanSchedule(false);pump();
 expect(timerDue==121000&&g_sgStaticScanDelay.pending,"valid wake redelivery may arm after registration failure");
 tick=62000;sgStaticScanSchedule(false);pump();
 expect(timerDue==121000,"successful wake registration still deduplicates further deliveries");
 tick=timerDue;sgStaticScanTimer();work();pump();
 expect(scans==1&&timerDue==0&&jobs.empty(),"redelivery uses the existing one-minute one-shot path");
 reset();sgStaticScanPreference(true,true);pump();
 tick=60999;refuseTimerSet=true;sgStaticScanTimer();
 expect(timerDue==0&&jobs.empty()&&!g_sgStaticScanDelay.pending,"failed early timer rearm does not start work or retry itself");
 refuseTimerSet=false;sgStaticScanSchedule(true);pump();
 expect(timerDue==120999&&g_sgStaticScanDelay.pending,"startup redelivery can recover after early timer rearm fails");
 tick=timerDue;sgStaticScanTimer();work();pump();
 sgStaticScanSchedule(true);pump();
 expect(scans==1&&timerDue==0,"completed startup still deduplicates after recovery");
 reset();sgStaticScanPreference(true);refuseTimerSet=true;pump();
 refuseTimerSet=false;sgStaticScanSchedule(false);sgStaticScanPreference(false);pump();
 expect(timerDue==0&&jobs.empty()&&!g_sgStaticScanDelay.pending,"OFF still retires a valid redelivery after timer failure");
 reset();sgStaticScanPreference(true,true);pump();expect(timerDue==61000&&scans==0,"actual startup queues a minute without immediate inventory");
 tick=60999;sgStaticScanTimer();expect(timerDue==61000&&jobs.empty(),"actual early timer rearms remaining absolute millisecond");
 tick=61000;sgStaticScanTimer();expect(jobs.size()==1&&scans==0,"actual delay dispatch uses existing worker queue");work();
 expect(scans==1&&scanWrites==2&&!g_sgStaticScanRunning,"actual worker performs one allowed inventory");
 expect(statusHints==0&&!workerTouchedWebView&&messages.size()==1,"background completion posts a window message without touching WebView");
 pump();expect(statusHints==1&&!workerTouchedWebView&&scans==1,"window broadcasts one hint without another scan");
 tick=999999;sgStaticScanTimer();work();expect(scans==1&&timerDue==0,"actual auto scan has no periodic rearm");
 reset();sgStaticScanPreference(true,true);pump();tick=61000;sgStaticScanTimer();work();
 g_exitRequested=true;pump();expect(statusHints==0&&scans==1&&messages.empty(),"exit retires a pending status hint without replay");
 for(const auto& [cause,reason]: {std::pair{"kernel-power-506","kernel-power-506"},
                                  std::pair{"s0-intent","coordinator-gate-closed"},
                                  std::pair{"setting-off","setting-off"}}){
  reset();sgStaticScanPreference(true,true);pump();
  if(std::string_view(cause)=="setting-off")sgStaticScanPreference(false);
  else sgStaticScanCancel(cause);
  pump();
  expect(timerDue==0&&jobs.empty(),"cancel source must still retire the timer without admitting inventory");
  expect(receipts.back()["event"]=="static-wake-delay-canceled"&&receipts.back()["details"]["reason"]==reason,
         "cancel receipt must preserve its own source");
 }
 reset();sgStaticScanPreference(true,true);pump();gate=false;g_powerLifecycle=PowerLifecycle::Suspended;sgStaticScanCancel("sleep");pump();
 tick=61000;sgStaticScanTimer();work();expect(scans==0&&timerDue==0,"actual sleep cancels pending auto scan");
 gate=true;g_powerLifecycle=PowerLifecycle::Ready;++testScheduleGeneration;sgStaticScanSchedule(false);pump();
 expect(timerDue==121000,"actual confirmed wake starts a fresh minute");const auto due=timerDue;tick+=2000;sgStaticScanSchedule(false);pump();
 expect(timerDue==due,"actual repeated same wake cannot postpone scan");
 for(const bool retireByTimer:{false,true}){
  reset();sgStaticScanPreference(true,true);pump();
  ++testScheduleGeneration;++suspendSerial;sgStaticScanSchedule(false);pump();
  const auto retiredDue=timerDue;
  fixtureRevocations.revoke();++notificationSequence;
  tick=retireByTimer?retiredDue:tick+5000;
  if(retireByTimer){sgStaticScanTimer();work();expect(timerDue==0&&scans==0,"retired delay exits before inventory");}
  sgStaticScanSchedule(false);pump();const auto replacementDue=tick+60000;
  expect(timerDue==replacementDue&&g_sgStaticScanDelay.pending,"fresh Ready can replace a retired unsubmitted delay in the same suspend episode");
  tick=retiredDue;sgStaticScanTimer();work();
  expect(timerDue==replacementDue&&scans==0,"retired deadline cannot dispatch replacement inventory early");
  tick=replacementDue;sgStaticScanTimer();work();pump();
  expect(scans==1&&scanWrites==2,"replacement delayed scan runs once");
  ++notificationSequence;sgStaticScanSchedule(false);pump();
  expect(timerDue==0&&jobs.empty(),"completed wake remains deduplicated across later notifications");
 }
 reset();sgStaticScanPreference(true,true);pump();
 ++testScheduleGeneration;++suspendSerial;sgStaticScanSchedule(false);pump();
 fixtureRevocations.revoke();++notificationSequence;++tick;
 refuseTimerSet=true;sgStaticScanSchedule(false);pump();
 expect(timerDue==0&&!g_sgStaticScanDelay.pending&&jobs.empty(),"failed replacement retires the old timer");
 refuseTimerSet=false;sgStaticScanSchedule(false);pump();
 expect(timerDue==tick+60000,"failed replacement releases the key for valid redelivery");
 tick=timerDue;sgStaticScanTimer();work();pump();
 expect(scans==1&&scanWrites==2,"redelivery after replacement timer failure scans once");
 reset();sgStaticScanPreference(true,true);pump();sgStaticScanCancel("kernel-power-506");pump();
 sgStaticScanResumeButtonDelay(testScheduleGeneration,suspendSerial,[]{return true;});pump();
 expect(!timerDue&&!scans,"button cannot revive startup without a committed wake arm");
 for(int mode=0;mode<8;++mode){
  reset();sgStaticScanPreference(true,true);pump();sgStaticScanSchedule(false);pump();
  const auto generation=testScheduleGeneration;const auto serial=suspendSerial;
  const auto previous=timerDue;
  ++tick;
  sgStaticScanCancel(mode==3?"sleep":"kernel-power-506");
  if(mode!=1)pump();
  if(mode==4)++testScheduleGeneration;
  if(mode==5)++suspendSerial;
  if(mode==6)sgStaticScanPreference(false);
  // Accepted 507 after an already committed Ready: no second Ready is sent.
  sgStaticScanResumeButtonDelay(generation,serial,[&]{
   if(mode==7)sgStaticScanCancel("kernel-power-506");
   return mode!=2;
  });
  pump();
  if(mode<2){
   expect(timerDue==previous+1,"accepted 507 must replace the canceled Ready delay");
   ++tick;sgStaticScanResumeButtonDelay(generation,serial,[]{return true;});pump();
   expect(timerDue==previous+1,"repeat button does not postpone the replacement");
   tick=timerDue;sgStaticScanTimer();work();pump();
   expect(scans==1&&scanWrites==2&&!timerDue,"one scan after same-episode 507");
   sgStaticScanCancel("kernel-power-506");pump();
   sgStaticScanResumeButtonDelay(generation,serial,[]{return true;});pump();
   expect(!timerDue&&scans==1,"spent wake key cannot be reclaimed by another button");
  }else expect(!timerDue&&!scans&&!scanWrites,"stale or superseded 507 cannot replace the delay");
 }
 for(int order=0;order<3;++order){
  reset();sgStaticScanPreference(true,true);pump();sgStaticScanSchedule(false);pump();
  const auto oldDue=timerDue;
  fixtureRevocations.revoke();++notificationSequence;
  sgStaticScanCancel("kernel-power-506");
  const auto cancel=messages.front();messages.pop_front();
  tick=oldDue;
  if(order==0)sgStaticScanMessage(cancel.cause,cancel.revision);
  if(order==1){sgStaticScanTimer();sgStaticScanMessage(cancel.cause,cancel.revision);}
  sgStaticScanSchedule(false);pump();
  if(order==2)sgStaticScanMessage(cancel.cause,cancel.revision);
  expect(scans==0&&timerDue==tick+60000&&g_sgStaticScanDelay.pending,
      "kernel cancellation must release the unsubmitted wake key in every delivery order");
  tick=timerDue;sgStaticScanTimer();work();pump();
  sgStaticScanSchedule(false);pump();
  expect(scans==1&&scanWrites==2&&timerDue==0,"replacement scans once and consumes the wake key");
 }
 for(int order=0;order<4;++order){
  reset();sgStaticScanPreference(true,true);pump();sgStaticScanSchedule(false);pump();
  tick=timerDue;sgStaticScanTimer();
  expect(jobs.size()==1&&scans==0,"wake scan is queued before the power change");
  const auto revoke=[] {fixtureRevocations.revoke();++notificationSequence;sgStaticScanCancel("kernel-power-506");};
  if(order==0){revoke();pump();work();}
  if(order==1){revoke();}
  if(order==2){duringStatus=revoke;work();pump();}
  if(order==3){duringScan=revoke;work();pump();}
  sgStaticScanSchedule(false);pump();
  if(order==3){
   expect(scans==1&&scanWrites==1&&timerDue==0,"a scan that entered the operation keeps the wake key after revocation");
   continue;
  }
  expect(scans==0&&timerDue==tick+60000,"a retired queued scan releases the wake key before any operation starts");
  tick=timerDue;sgStaticScanTimer();work();pump();
  sgStaticScanSchedule(false);pump();
  expect(scans==1&&scanWrites==2&&timerDue==0,"the fresh Ready scans exactly once after the queued predecessor is retired");
 }
 for(const bool restorePrerequisite:{false,true}){
  reset();sgStaticScanPreference(true,true);pump();sgStaticScanSchedule(false);pump();
  fixtureRestorePending=restorePrerequisite?1:0;
  tick=timerDue;sgStaticScanTimer();
  duringScheduleFact=[&](std::string_view event){
   if(event==(restorePrerequisite?"static-wake-auto-restore-start":"static-wake-scan-start")){
    duringScheduleFact={};
    fixtureRevocations.revoke();++notificationSequence;
    sgStaticScanCancel("kernel-power-506");
   }
  };
  work();pump();
  expect(scans==0&&restores==0&&scanWrites==0&&restoreWrites==0,
      "revocation during the start receipt must prevent scan and restore entry");
  expect(receipts.back()["event"]=="static-wake-auto-skipped"&&
      receipts.back()["details"]["stage"]=="after-start-receipt",
      "retirement during the start receipt keeps its own terminal evidence");
  sgStaticScanSchedule(false);pump();
  expect(timerDue==tick+60000,"later Ready can rearm the wake key retired in the start receipt");
  tick=timerDue;sgStaticScanTimer();work();pump();
  if(restorePrerequisite){
   expect(scans==0&&restores==1&&restoreWrites==2&&timerDue==tick+60000,
       "fresh Ready restores the journal once and preserves the one-minute follow-up");
   tick=timerDue;sgStaticScanTimer();work();pump();
  }
  sgStaticScanSchedule(false);pump();
  expect(scans==1&&scanWrites==2&&timerDue==0,"the fresh Ready completes one scan");
 }
 reset();sgStaticScanPreference(true,true);pump();++testScheduleGeneration;++suspendSerial;
 sgStaticScanSchedule(false);pump();const auto interruptedDue=timerDue;
 tick+=5000;gate=false;g_powerLifecycle=PowerLifecycle::Suspended;++suspendSerial;++notificationSequence;
 sgStaticScanCancel("same-generation-sleep");const auto delayedCancel=messages.front();messages.pop_front();
 gate=true;g_powerLifecycle=PowerLifecycle::Ready;++notificationSequence;sgStaticScanSchedule(false);pump();
 const auto resumedDue=tick+60000;
 expect(resumedDue>interruptedDue&&timerDue==resumedDue&&g_sgStaticScanArmedPower.suspendSerial==suspendSerial,
     "a later shared suspend serial in the same generation must rearm an interrupted scan");
 sgStaticScanMessage(delayedCancel.cause,delayedCancel.revision);
 tick=interruptedDue;sgStaticScanTimer();work();
 expect(timerDue==resumedDue&&scans==0,"old cancel and timer cannot consume the successor scan");
 ++publicationRevision;sgStaticScanSchedule(false);pump();
 expect(timerDue==resumedDue,"another publication for the same suspend episode cannot extend the delay");
 tick=resumedDue;sgStaticScanTimer();work();pump();
 expect(scans==1&&scanWrites==2&&!g_sgStaticScanDelay.pending,"successor scan runs exactly once on its shared Ready");
 sgStaticScanSchedule(false);pump();expect(timerDue==0,"a completed suspend episode cannot rearm");
 reset();sgStaticScanPreference(true,true);pump();sgStaticScanPreference(false);tick=61000;sgStaticScanTimer();work();
 expect(scans==0,"actual OFF veto acts before queued cancel message");pump();expect(!g_sgStaticScanDelay.pending,"actual OFF closes pending delay");
 sgStaticScanPreference(true);pump();expect(timerDue==121000,"actual re-enable in same generation still schedules");
 reset();sgStaticScanPreference(true,true);pump();sgStaticScanCancel("kernel-power-506-guard-off");tick=61000;sgStaticScanTimer();work();
 expect(scans==0&&jobs.empty(),"actual kernel entry veto prevents scan before cancel message even with old Ready bookkeeping");
 reset();sgStaticScanPreference(true,true);pump();tick=61000;sgStaticScanTimer();sgStaticScanPreference(false);work();
 expect(scans==0&&!g_sgStaticScanRunning,"actual OFF after queue before execution forbids inventory");
 reset();sgStaticScanPreference(true,true);pump();tick=61000;sgStaticScanTimer();
 duringScan=[](){gate=false;g_powerLifecycle=PowerLifecycle::Suspended;sgStaticScanCancel("sleep-during-scan");};work();
 expect(scans==1&&scanWrites==1,"actual cancellation predicate stops further scan writes during sleep");
 reset();sgStaticScanPreference(true,true);pump();tick=61000;sgStaticScanTimer();g_exitRequested=true;work();
 expect(scans==0&&!g_sgStaticScanRunning,"actual exit invalidates already queued inventory");
 reset();sgStaticScanPreference(true,true);pump();queueAvailable=false;tick=61000;sgStaticScanTimer();
 expect(scans==0&&!g_sgStaticScanRunning&&timerDue==0,"actual unavailable worker does not retain ownership or retry");
 reset();sgStaticScanPreference(true,true);pump();
 sgStaticScanSchedule(false);pump();queueAvailable=false;tick=timerDue;sgStaticScanTimer();
 expect(scans==0&&jobs.empty()&&!g_sgStaticScanRunning&&timerDue==0,"refused wake scan does not self retry");
 queueAvailable=true;sgStaticScanSchedule(false);pump();
 expect(timerDue==tick+60000&&g_sgStaticScanDelay.pending,"valid same-wake redelivery can recover after worker refusal");
 tick=timerDue;sgStaticScanTimer();work();pump();
 sgStaticScanSchedule(false);pump();sgStaticScanSchedule(true);pump();
 expect(scans==1&&timerDue==0&&jobs.empty(),"recovered wake deduplicates and preserves the previous startup key");
 reset();sgStaticScanPreference(true,true);pump();sgStaticScanCancel("old-sleep");const auto oldRevision=g_sgStaticScanRevision.load();
 ++testScheduleGeneration;sgStaticScanSchedule(false);const auto newWake=messages.back();sgStaticScanMessage(newWake.cause,newWake.revision);const auto newerDue=timerDue;
 sgStaticScanMessage(0,static_cast<LPARAM>(oldRevision));expect(timerDue==newerDue&&g_sgStaticScanDelay.pending,"actual stale cancel cannot erase newer wake delay");
 reset();sgStaticScanPreference(true,true);pump();auto result=manualReview(false);pump();
 expect(result["ok"]==true&&scans==1&&!g_sgStaticScanDelay.pending,"actual manual scan consumes the pending event");
 expect(receipts.back()["event"]=="static-wake-delay-canceled"&&receipts.back()["details"]["reason"]=="manual-operation",
        "manual scan reports why it took ownership from the delayed scan");
 tick=61000;sgStaticScanTimer();work();expect(scans==1,"actual manual scan is not followed by redundant delayed scan");
 expect(!receipts.empty(),"actual scheduling preserves ordinary bounded receipts");
 reset();sgStaticScanPreference(true,true);pump();sgStaticScanSchedule(false);sgStaticScanCancel("sleep-after-wake-post");pump();
 expect(!g_sgStaticScanDelay.pending,"old queued wake message cannot rebuild a canceled delay");
 reset();sgStaticScanPreference(true,true);++notificationSequence;pump();
 const auto oldStartArmed=g_sgStaticScanDelay.pending;
 tick=61000;sgStaticScanTimer();work();
 expect(!oldStartArmed&&scans==0&&scanWrites==0,"queued startup cannot acquire a newer public notification");
 reset();sgStaticScanPreference(true,true);++publicationRevision;pump();
 expect(timerDue==61000,"publication-only change preserves the original queued admission");
 reset();sgStaticScanPreference(true,true);pump();++testScheduleGeneration;sgStaticScanSchedule(false);
 const auto retiredWake=messages.front();messages.pop_front();++testScheduleGeneration;sgStaticScanSchedule(false);
 const auto successorWake=messages.front();
 expect(retiredWake.revision!=successorWake.revision,"successor queued wake has its own message identity");
 sgStaticScanMessage(retiredWake.cause,retiredWake.revision);
 expect(g_sgStaticScanArmedPower.generation!=testScheduleGeneration,"retired message cannot claim the successor wake");
 pump();expect(g_sgStaticScanArmedPower.generation==testScheduleGeneration&&g_sgStaticScanDelay.pending,"fresh wake carries its own public admission");
 reset();sgStaticScanPreference(true);++testScheduleGeneration;pump();
 expect(!g_sgStaticScanDelay.pending&&timerDue==0,"queued ON cannot acquire another generation");
 reset();sgStaticScanPreference(false);auto restored=manualReview(true);
 expect(restored["ok"]==true&&restores==1&&restoreWrites==2,"explicit restore stays allowed with preference OFF");
 reset();g_exitRequested=true;restored=manualReview(true);
 expect(restored["ok"]==false&&restoreWrites==0,"exit before restore denies all writes while hardware Ready may still be stale");
 reset();duringRestore=[](){g_exitRequested=true;};restored=manualReview(true);
 expect(restored["ok"]==false&&restoreWrites==1,"exit during restore stops subsequent writes without clearing the outstanding work");
 reset();duringRestore=[](){g_powerLifecycle=PowerLifecycle::Suspended;};restored=manualReview(true);
 expect(restored["ok"]==false&&restoreWrites==1,"sleep during restore cancels even before shared write gate refresh");
 reset();duringRestore=[](){++testScheduleGeneration;};restored=manualReview(true);
 expect(restored["ok"]==false&&restoreWrites==1,"restore cannot cross power generations while Ready is unchanged");
 reset();duringRestore=[](){sgStaticScanCancel("kernel-power-506");};restored=manualReview(true);
 expect(restored["ok"]==false&&restoreWrites==1,"original sleep event revision cancels restore before the GUI processes its message");
 reset();duringRestore=[](){gate=false;};restored=manualReview(true);
 expect(restored["ok"]==false&&restoreWrites==1,"closing hardware write ownership stops further restore writes");
 reset();duringRestore=[](){sgStaticScanCancel("newer-manual-action");};restored=manualReview(true);
 expect(restored["ok"]==false&&restoreWrites==1,"newer manual operation invalidates older restore continuation");
 duringRestore={};restored=manualReview(true);
 expect(restored["ok"]==true&&restoreWrites==3,"later fresh explicit restore can finish previous pending recovery");
 reset();sgStaticScanPreference(false);duringRestore=[](){sgStaticScanPreference(false);};restored=manualReview(true);
 expect(restored["ok"]==true&&restoreWrites==2,"remembered OFF does not veto its own restore");
 reset();sgStaticScanPreference(false);duringPost=[](){g_sgStaticScanRevision.fetch_add(1);};restored=manualReview(true);
 expect(restored["ok"]==false&&restoreWrites==0,"restore must retain its own cancellation ticket when a newer revision lands before PostMessage returns");
 reset();sgStaticScanPreference(true);duringPost=[](){g_sgStaticScanRevision.fetch_add(1);};result=manualReview(false);
 expect(result["ok"]==false&&scanWrites==0,"manual scan cannot adopt a later cancellation revision after posting its own cancel");
 reset();sgStaticScanPreference(true,true);duringGenerationRead=[](){sgStaticScanCancel("sleep-during-delay-arm");};pump();
 expect(!g_sgStaticScanDelay.pending&&timerDue==0,"old schedule message cannot consume a newer cancellation between revision check and arm");
 reset();sgStaticScanPreference(true,true);pump();tick=61000;
 duringClockRead=[](){sgStaticScanCancel("sleep-during-timer-dispatch");};sgStaticScanTimer();work();
 expect(scans==0&&scanWrites==0,"expired timer must keep its armed ticket when cancellation arrives during the clock read");
 for(bool cancelDuringClock:{false,true}) {
  reset();sgStaticScanPreference(true,true);pump();sgStaticScanSchedule(false);pump();
  tick=timerDue;
  if(cancelDuringClock) duringClockRead=[](){sgStaticScanCancel("kernel-power-506");};
  else sgStaticScanCancel("kernel-power-506");
  sgStaticScanTimer();work();
  expect(scans==0&&scanWrites==0&&timerDue==0,"revision-only kernel entry bars scan before cancel delivery");
  pump();++notificationSequence;sgStaticScanSchedule(false);pump();
  expect(timerDue==tick+60000,"kernel cancel delivery releases the unstarted wake key even after the old timer fired");
  tick=timerDue;sgStaticScanTimer();work();pump();
  expect(scans==1&&scanWrites==2,"fresh Ready scans once after revision-only cancellation");
 }
 // A 506 can retire only the scan revision, without a new public power tuple.
 // Another producer may deliver a confirmed Ready before the cancellation post.
 for(const bool oldTimerFirst:{false,true}){
  reset();sgStaticScanPreference(true,true);pump();sgStaticScanSchedule(false);pump();
  const auto oldDue=timerDue;
  sgStaticScanCancel("kernel-power-506");
  const auto cancel=messages.front();messages.pop_front();
  if(oldTimerFirst){tick=oldDue;sgStaticScanTimer();work();}
  else tick+=3000;
  sgStaticScanSchedule(false);pump();
  const auto newDue=tick+60000;
  sgStaticScanMessage(cancel.cause,cancel.revision);
  expect(scans==0&&timerDue==newDue&&g_sgStaticScanDelay.pending,
         "same-scope Ready lost when it overtook a revision-only 506 cancellation");
  tick=oldDue;sgStaticScanTimer();work();
  expect(timerDue==newDue&&scans==0,"old timer ran a replacement scan before its own minute");
  tick=newDue;sgStaticScanTimer();work();pump();
  sgStaticScanSchedule(false);pump();
  expect(timerDue==0&&scans==1&&scanWrites==2,"overtaking Ready must run once and remain deduplicated");
 }
 for(const bool entered:{false,true}){
  reset();sgStaticScanPreference(true,true);pump();sgStaticScanSchedule(false);pump();
  tick=timerDue;sgStaticScanTimer();
  const auto overtake=[&]{
   sgStaticScanCancel("kernel-power-506");
   const auto cancel=messages.front();messages.pop_front();
   sgStaticScanSchedule(false);pump();
   sgStaticScanMessage(cancel.cause,cancel.revision);
  };
  if(entered)duringScan=overtake;
  else overtake();
  work();pump();
  if(entered){
   expect(scans==1&&scanWrites==1&&timerDue==0&&!g_sgStaticScanDelay.pending,
          "overtaking Ready replayed an already started scan");
  }else{
   expect(scans==0&&scanWrites==0&&timerDue==tick+60000&&g_sgStaticScanDelay.pending,
          "overtaking Ready lost the queued but unstarted scan");
   tick=timerDue;sgStaticScanTimer();work();pump();
   expect(scans==1&&scanWrites==2&&!g_sgStaticScanRunning&&!timerDue,
          "queued predecessor or replacement ran an extra scan");
  }
 }
 reset();sgStaticScanPreference(true,true);pump();sgStaticScanSchedule(false);pump();
 const auto overtakenManual=manualReview(false);
 const auto manualCancel=messages.front();messages.pop_front();
 sgStaticScanSchedule(false);pump();
 sgStaticScanMessage(manualCancel.cause,manualCancel.revision);
 expect(overtakenManual.at("ok")==true&&scans==1&&timerDue==0&&!g_sgStaticScanDelay.pending,
        "manual scan must keep its wake key when another Ready overtakes the manual cancellation");
 reset();sgStaticScanPreference(true,true);pump();sgStaticScanSchedule(false);pump();
 sgStaticScanCancel("kernel-power-506");sgStaticScanPreference(false);
 sgStaticScanSchedule(false);pump();tick+=60000;sgStaticScanTimer();work();
 expect(scans==0&&!timerDue&&jobs.empty(),"OFF supersedes a revision-only cancellation and Ready");
 reset();sgStaticScanPreference(true,true);pump();++notificationSequence;tick=61000;sgStaticScanTimer();work();
 expect(scans==0&&timerDue==0,"same-generation new public notification retires an armed delay");
 reset();sgStaticScanPreference(true,true);pump();tick=61000;sgStaticScanTimer();++notificationSequence;work();
 expect(scans==0&&!g_sgStaticScanRunning,"queued worker cannot inherit a newer public notification");
 reset();sgStaticScanPreference(true,true);pump();tick=61000;sgStaticScanTimer();pendingNotification=true;work();
 expect(scans==0&&!g_sgStaticScanRunning,"pending public notification denies work while legacy Ready stays true");
 reset();sgStaticScanPreference(true,true);pump();tick=61000;sgStaticScanTimer();++publicationRevision;work();
 expect(scans==1&&scanWrites==2,"publication-only update permits same admitted operation");
 reset();sgStaticScanPreference(false);duringRestore=[](){++notificationSequence;};restored=manualReview(true);
 expect(restored["ok"]==false&&restoreWrites==1,"manual restore stops at a changed public notification even with the switch OFF");
 reset();sgStaticScanPreference(true);duringScan=[](){fixtureRevocations.revoke();};result=manualReview(false);
 expect(result["ok"]==false&&scanWrites==1,"sticky revocation vetoes the second write even with unchanged visible Ready fields");
 reset();sgStaticScanPreference(true,true);powerKnown=false;pump();
 expect(timerDue==0&&scans==0,"unknown public power cannot arm a scan");
 reset();const auto oldManual=currentManualRequest();++notificationSequence;
 sgStaticScanPreference(true,true);pump();const auto armed=g_sgStaticScanRevision.load();
 restored=manualWake(true,oldManual);pump();
 if(restored["ok"]!=false||restores||restoreWrites)throw std::runtime_error("queued manual restore cannot acquire a newer public notification: restoreWrites="+std::to_string(restoreWrites));
 ++checks;
 expect(g_sgStaticScanDelay.pending&&g_sgStaticScanRevision.load()==armed,"retired manual restore cannot supersede a newer pending scan");
 restored=manualReview(true);expect(restored["ok"]==true&&restoreWrites==2,"fresh explicit restore can still complete");
 reset();const auto oldSerial=currentManualRequest();++suspendSerial;
 sgStaticScanPreference(true,true);pump();const auto serialArmed=g_sgStaticScanRevision.load();
 restored=manualWake(true,oldSerial);pump();
 expect(restored["ok"]==false&&restores==0&&restoreWrites==0&&g_sgStaticScanDelay.pending&&
     g_sgStaticScanRevision.load()==serialArmed,"old manual suspend serial cannot write or supersede the newer scan");
 auto missingSerial=currentManualRequest();missingSerial.erase("expectedPowerSuspendSerial");
 result=manualWake(false,missingSerial);
 expect(result["ok"]==false&&scanWrites==0&&g_sgStaticScanRevision.load()==serialArmed,"missing suspend serial cannot supersede the scan");
 reset();sgStaticScanPreference(true,true);pump();
 tick+=5000;restored=manualReview(true);pump();
 expect(restored["ok"]==true&&timerDue==tick+60000&&scans==0,"successful restore with auto ON starts a fresh one-shot minute");
 tick+=59999;sgStaticScanTimer();work();expect(scans==0,"restore never starts inventory before the minute");
 ++tick;sgStaticScanTimer();work();pump();
 expect(scans==1&&timerDue==0,"successful restore schedules exactly one scan");
 reset();sgStaticScanPreference(true,true);pump();restored=manualReview(true);
 fixtureScheduleLogFailure=true;bool escaped=false;
 try {pump();}catch(...){escaped=true;}
 fixtureScheduleLogFailure=false;
 expect(!escaped&&restored["ok"]==true&&timerDue==tick+60000,
        "delay log failure must not escape restore continuation delivery or change its timer");
 tick=timerDue;sgStaticScanTimer();work();pump();
 expect(scans==1&&timerDue==0,"restore with lost delay log still scans exactly once");
 reset();sgStaticScanPreference(true,true);pump();sgStaticScanPreference(false);
 fixtureScheduleLogFailure=true;escaped=false;
 try {pump();}catch(...){escaped=true;}
 fixtureScheduleLogFailure=false;
 expect(!escaped&&timerDue==0&&!g_sgStaticScanDelay.pending&&scans==0,
        "cancel log failure must not escape OFF delivery or revive the timer");
 reset();sgStaticScanPreference(false);restored=manualReview(true);pump();
 expect(restored["ok"]==true&&timerDue==0,"successful restore with auto OFF schedules nothing");
 reset();sgStaticScanPreference(true,true);pump();duringRestore=[](){gate=false;};
 restored=manualReview(true);pump();
 expect(restored["ok"]==false&&timerDue==0,"interrupted restore must not rearm an automatic scan");
 reset();sgStaticScanPreference(true,true);pump();restored=manualReview(true);
 sgStaticScanPreference(false);pump();
 expect(restored["ok"]==true&&timerDue==0,"OFF retires an already queued restore continuation");
 reset();sgStaticScanPreference(true,true);pump();restored=manualReview(true);
 ++notificationSequence;pump();
 expect(restored["ok"]==true&&timerDue==0,"new power notification retires an already queued restore continuation");
 reset();sgStaticScanPreference(true,true);pump();restored=manualReview(true);
 fixtureRevocations.revoke();pump();
 expect(restored["ok"]==true&&timerDue==0&&scans==0,"sticky revocation retires the queued restore continuation");
 reset();sgStaticScanPreference(true,true);pump();restored=manualReview(true);pump();
 expect(restored["ok"]==true&&timerDue==tick+60000,"restore continuation reached timer before sticky revocation");
 tick=timerDue;fixtureRevocations.revoke();sgStaticScanTimer();work();
 expect(jobs.empty()&&scans==0,"sticky revocation retires the armed restore continuation");
 reset();sgStaticScanPreference(true,true);pump();restored=manualReview(true);pump();
 tick=timerDue;sgStaticScanTimer();expect(jobs.size()==1,"restore continuation reached the worker queue before sticky revocation");
 fixtureRevocations.revoke();work();
 expect(restored["ok"]==true&&scans==0&&scanWrites==0,"sticky revocation retires the submitted restore continuation");
 for(const bool revoke:{false,true}){
  reset();sgStaticScanPreference(true,true);pump();tick=timerDue;sgStaticScanTimer();
  expect(jobs.size()==1&&g_sgStaticScanRunning,"predecessor holds the worker before restore");
  restored=manualReview(true);pump();
  expect(restored["ok"]==true&&timerDue==tick+60000,"restore successor arms one minute after restore");
  tick=timerDue;sgStaticScanTimer();
  expect(jobs.size()==1&&g_sgStaticScanSuccessor&&scans==0,"due restore successor waits behind the predecessor");
  if(revoke)fixtureRevocations.revoke();
  work();pump();
  expect(scans==(revoke?0u:1u)&&scanWrites==(revoke?0u:2u),"sticky revocation survives restore successor handoff");
  expect(!g_sgStaticScanRunning&&!g_sgStaticScanSuccessor&&jobs.empty()&&timerDue==0,"restore successor releases worker and timer ownership");
 }
 reset();sgStaticScanPreference(true);const auto beforeConcurrentArm=currentManualRequest();
 duringGenerationRead=[](){sgStaticScanSchedule(false);pump();};
 restored=manualWake(true,beforeConcurrentArm);pump();
 expect(restored["ok"]==false&&restores==0&&restoreWrites==0&&g_sgStaticScanDelay.pending&&timerDue==tick+60000,
        "manual admission leaves a scan armed during the public read in place");
 reset();sgStaticScanPreference(true);const auto oldScan=currentManualRequest();++testScheduleGeneration;
 result=manualWake(false,oldScan);expect(result["ok"]==false&&scans==0&&scanWrites==0,"queued manual scan cannot acquire a new sleep generation");
 reset();const auto beforePending=currentManualRequest();pendingNotification=true;
 restored=manualWake(true,beforePending);expect(restored["ok"]==false&&restores==0,"pending public notification denies manual dispatch");
 reset();const auto beforePublication=currentManualRequest();++publicationRevision;
 restored=manualWake(true,beforePublication);expect(restored["ok"]==true&&restoreWrites==2,"metadata-only publication does not cancel a manual request");
#ifndef YMCC_STATIC_WAKE_PRE_IPC_AUTHORITY_CONTROL
 reset();sgStaticScanPreference(false);pump();fixtureScheduleLogFailure=true;
 try {restored=sgStaticWakeManualWithFacts(true,currentManualRequest());}catch(...){restored=nullptr;}
 fixtureScheduleLogFailure=false;
 expect(restored.is_object()&&restored.value("ok",false)&&restoreWrites==2,"manual restore result log failure preserves a successful receipt");
 reset();sgStaticScanPreference(true);pump();fixtureScheduleLogFailure=true;
 try {result=sgStaticWakeManualWithFacts(false,currentManualRequest());}catch(...){result=nullptr;}
 fixtureScheduleLogFailure=false;
 expect(result.is_object()&&result.value("ok",false)&&scanWrites==2,"manual scan log failures do not prevent the scan or change its receipt");
 reset();sgStaticScanPreference(true);pump();auto stale=currentManualRequest();++suspendSerial;fixtureScheduleLogFailure=true;
 try {restored=sgStaticWakeManualWithFacts(true,stale);}catch(...){restored=nullptr;}
 fixtureScheduleLogFailure=false;
 expect(restored.is_object()&&!restored.value("ok",true)&&restoreWrites==0,"manual restore log failure cannot grant stale power admission");
#endif
 reset();for(const auto& bad:std::vector<json>{json::object(),{{"expectedPowerGeneration",1}},{{"expectedPowerGeneration",0},{"expectedPowerNotificationSequence",0}},
  {{"expectedPowerGeneration",1},{"expectedPowerNotificationSequence",-1}},{{"expectedPowerGeneration",1},{"expectedPowerNotificationSequence",0.0}},
  {{"expectedPowerGeneration",1},{"expectedPowerNotificationSequence",9007199254740992ull}}}) {
  restored=manualWake(true,bad);expect(restored["ok"]==false&&restores==0&&restoreWrites==0,"unscoped or malformed request cannot run") ;
 }
 reset();return checks;
}
}
static unsigned staticWakeScheduleTests(){return staticWakeSchedulePolicyTests()+static_wake_schedule_runtime::run();}

#if defined(YMCC_STATIC_WAKE_ACTUAL_POOL)
namespace static_wake_schedule_runtime {
static int admissionCase(const std::string& selected){unsigned checks=0;
 const auto expect=[&](bool ok,const char* name){++checks;if(!ok)throw std::runtime_error(name);};
 try{
#if defined(YMCC_STATIC_WAKE_REAL_POOL)
#if defined(YMCC_STATIC_WAKE_REAL_DIAGNOSTIC)
  if(selected.rfind("schedule-pool-exit-diag-",0)==0)return realPoolDiagnosticCase(selected);
  if(selected.rfind("schedule-pool-exit-diag-",0)!=0)throw std::runtime_error("diagnostic pool binary refuses other component cases");
#elif defined(YMCC_STATIC_WAKE_REAL_CRT)
  if(selected.rfind("schedule-pool-exit-crt-",0)==0)return realPoolCrtCase(selected);
  if(selected.rfind("schedule-pool-exit-crt-",0)!=0)throw std::runtime_error("CRT pool binary refuses other component cases");
#elif defined(YMCC_STATIC_WAKE_REAL_EXIT_JOIN)
  if(selected.rfind("schedule-pool-exit-",0)==0)return realPoolExitCase(selected);
  if(selected.rfind("schedule-pool-exit-",0)!=0)throw std::runtime_error("exit join binary refuses other component cases");
#else
  if(selected.rfind("schedule-pool-",0)==0)return realPoolCase(selected);
  if(selected.rfind("schedule-pool-",0)!=0)throw std::runtime_error("cold pool binary refuses other component cases");
#endif
#endif
  if(selected=="schedule-original"){
   const auto total=::staticWakeScheduleTests();
   std::cout<<json{{"scenario",selected},{"assertions",total},{"originalPolicyAndRuntime",true},{"actualPoolSubmit",true},{"realSleep",false},{"hardwareCalls",0}}.dump()<<'\n';return 0;
  }
  if(!(selected=="schedule-admission-normal"||selected=="schedule-admission-queue-allocation"||selected=="schedule-admission-queue-allocation-log-failure"||selected=="schedule-admission-unavailable"||selected=="schedule-admission-worker-log-failure"||selected=="schedule-admission-worker-scan-failure"||selected=="schedule-admission-stale-before-worker"||selected=="schedule-admission-off-reenable"))throw std::runtime_error("unknown exact static schedule scenario");
  reset();scheduleAllocationHits=0;schedulePoolStarts=0;fixtureScheduleLogFailure=false;fixtureScheduleScanFailure=false;
  sgStaticScanPreference(true,true);pump();expect(timerDue==61000,"original one-minute startup delay remains exact");
  const bool allocation=selected=="schedule-admission-queue-allocation"||selected=="schedule-admission-queue-allocation-log-failure";
  if(allocation){bool prepared=false;for(unsigned i=0;i<IPC_POOL_QUEUE_LIMIT;++i){scheduleFailNextAllocation=true;try{jobs.emplace_back([]{});scheduleFailNextAllocation=false;}catch(const std::bad_alloc&){prepared=true;break;}}
   expect(prepared&&jobs.size()<IPC_POOL_QUEUE_LIMIT,"real original deque reaches next allocation before admission limit");scheduleAllocationHits=0;
  }
  const auto queuedBefore=jobs.size();queueAvailable=selected!="schedule-admission-unavailable";
  fixtureScheduleLogFailure=selected=="schedule-admission-queue-allocation-log-failure";
  tick=61000;if(allocation)scheduleFailNextAllocation=true;
  bool escaped=false;try{sgStaticScanTimer();}catch(...){escaped=true;}scheduleFailNextAllocation=false;
  if(allocation||!queueAvailable){
   expect(!g_sgStaticScanRunning,"queue refusal must release static scan running ownership");
   expect(!escaped,"queue admission and failure diagnostics cannot escape original timer");
   expect(jobs.size()==queuedBefore&&!g_sgStaticScanDelay.pending&&timerDue==0,"failed admission owns no scan callback or pending timer");
   expect(scans==0&&scanWrites==0,"failed admission performs no inventory or writes");
   if(allocation)expect(scheduleAllocationHits==1,"next actual original queue allocation fails exactly once");
  }else{
   expect(!escaped&&g_sgStaticScanRunning&&jobs.size()==1,"original successful admission owns exactly one queued callback");
   if(selected=="schedule-admission-stale-before-worker")sgStaticScanCancel("fixture-new-sleep-before-worker");
   if(selected=="schedule-admission-off-reenable"){sgStaticScanPreference(false);pump();expect(!g_sgStaticScanDelay.pending,"OFF cancels the pending task while old callback remains owned");sgStaticScanPreference(true);pump();expect(g_sgStaticScanDelay.pending&&timerDue==121000,"explicit ON creates one fresh delayed demand without adopting old callback");}
   fixtureScheduleLogFailure=selected=="schedule-admission-worker-log-failure";
   fixtureScheduleScanFailure=selected=="schedule-admission-worker-scan-failure";
   bool workerEscaped=false;try{work();}catch(...){workerEscaped=true;}
   const bool workerFault=selected=="schedule-admission-worker-scan-failure";
   expect(workerEscaped==workerFault,"only operation exceptions escape the worker to the pool");
   if(selected=="schedule-admission-worker-log-failure") {
    expect(scans==1&&scanWrites==2,"start log failure cannot suppress a valid scan");
    pump();expect(statusHints==1,"result log failure cannot suppress the status hint");
   }
   if(selected=="schedule-admission-normal"){
    expect(scanHasLiveRevocationEvent,"admitted scan borrows the existing coordination revocation event");
    expect(statusTicket!=0&&consumedTicket==statusTicket,"startup scan gets its own status journal");
    consumedTicket=0;
   }
   expect(!g_sgStaticScanRunning&&jobs.empty(),"original worker Release returns ownership on normal cancellation and exceptions");
   if(selected=="schedule-admission-stale-before-worker"||selected=="schedule-admission-off-reenable")expect(scans==0&&scanWrites==0,"new sleep cancels already queued scan before inventory");
  }
  fixtureScheduleLogFailure=false;fixtureScheduleScanFailure=false;queueAvailable=true;jobs.clear();pump();
  const auto scansBefore=scans;tick=70000;++testScheduleGeneration;sgStaticScanSchedule(false);pump();
  expect(timerDue==130000&&g_sgStaticScanDelay.pending,"later confirmed wake keeps original one-minute deadline");
  tick=129999;sgStaticScanTimer();expect(jobs.empty()&&timerDue==130000,"early wake timer cannot spend the new work");
  tick=130000;sgStaticScanTimer();expect(jobs.size()==1&&g_sgStaticScanRunning,"later wake can enter after prior failed or cancelled task");
  scanHasLiveRevocationEvent=false;
  work();expect(scans==scansBefore+1&&!g_sgStaticScanRunning&&jobs.empty(),"later original wake completes once without self lock");
  if(selected=="schedule-admission-normal"){
   expect(scanHasLiveRevocationEvent,"later wake acquires its own live coordination revocation event");
   expect(statusTicket>1&&consumedTicket==statusTicket,"later wake gets a new status journal");
  }
  tick=999999;sgStaticScanTimer();work();expect(scans==scansBefore+1&&timerDue==0&&!g_sgStaticScanDelay.pending,"no repeating retry or replay after completion");
  if(selected=="schedule-admission-off-reenable"){
   for(const bool revoke:{false,true}){
    reset();sgStaticScanPreference(true,true);pump();tick=timerDue;sgStaticScanTimer();
    expect(jobs.size()==1&&g_sgStaticScanRunning,"old scan owns the worker before new sleep");
    ++testScheduleGeneration;++suspendSerial;sgStaticScanCancel("fixture-new-sleep");
    sgStaticScanSchedule(false);pump();const auto due=timerDue;expect(due==tick+60000,"successor keeps its own one-minute deadline");
    tick=due;sgStaticScanTimer();sgStaticScanTimer();
    expect(scans==0&&jobs.size()==1&&timerDue==0,"due successor cannot overlap the old worker or restart a timer");
    if(revoke){sgStaticScanPreference(false);pump();}
    work();pump();
    expect(scans==(revoke?0u:1u)&&scanWrites==(revoke?0u:2u),"only a still-current successor scans after old worker returns");
    expect(!g_sgStaticScanRunning&&jobs.empty()&&timerDue==0,"handoff returns without a repeating timer or queued work");
   }
   reset();sgStaticScanPreference(true,true);pump();tick=timerDue;sgStaticScanTimer();
   duringScan=[&]{
    if(scans!=1)return;
    for(unsigned i=0;i<2;++i){
     ++testScheduleGeneration;++suspendSerial;sgStaticScanCancel("fixture-new-sleep");
     sgStaticScanSchedule(false);pump();tick=timerDue;sgStaticScanTimer();
    }
    throw std::runtime_error("old scan interrupted");
   };
   bool oldFailureReported=false;
   try{work();}catch(const std::runtime_error& e){oldFailureReported=std::string_view(e.what())=="old scan interrupted";}
   expect(oldFailureReported,"the old worker failure remains observable after handoff");
   expect(scans==2&&scanWrites==3,"only the newest due successor scans after the old worker throws");
   expect(!g_sgStaticScanRunning&&jobs.empty()&&timerDue==0,"throwing predecessor and superseded successor leave no work slot or timer behind");
   reset();sgStaticScanPreference(true,true);pump();tick=timerDue;sgStaticScanTimer();work();pump();
   const auto nextWake=[&]{++testScheduleGeneration;++suspendSerial;sgStaticScanCancel("fixture-new-sleep");pump();};
   nextWake();
   refuseArmPost=true;inlineArmNotify=true;sgStaticScanSchedule(false);inlineArmNotify=false;
   expect(timerDue==tick+60000,"rejected post must still arm the current wake once");
   const auto inlineDue=timerDue;sgStaticScanSchedule(false);pump();
   expect(timerDue==inlineDue&&armNotifyCalls==2,"duplicate deliveries cannot move the original deadline");
   tick=timerDue;sgStaticScanTimer();work();pump();
   expect(scans==2&&!g_sgStaticScanRunning&&timerDue==0,"rejected post fallback scans once and returns ownership");
   nextWake();refuseArmNotify=true;sgStaticScanSchedule(false);refuseArmNotify=false;
   expect(timerDue==0&&messages.empty(),"two refused deliveries leave no timer or queued notification");
   sgStaticScanSchedule(false);expect(messages.size()==1,"failed delivery releases the same scope for a valid redelivery");
   sgStaticScanCancel("fixture-new-sleep-before-notify");sgStaticScanPreference(false);pump();
   expect(timerDue==0&&scans==2,"deferred notify cannot arm after sleep or OFF");
   refuseArmPost=false;
  }
  std::cout<<json{{"scenario",selected},{"assertions",checks},{"actualPoolSubmit",true},{"allocationHits",scheduleAllocationHits},{"running",g_sgStaticScanRunning.load()},{"pending",g_sgStaticScanDelay.pending},{"jobs",jobs.size()},{"scans",scans},{"scanWrites",scanWrites},{"realSleep",false},{"hardwareCalls",0}}.dump()<<'\n';return 0;
 }catch(const std::exception& e){scheduleFailNextAllocation=false;std::cout<<json{{"scenario",selected},{"assertions",checks},{"failed",e.what()},{"allocationHits",scheduleAllocationHits},{"running",g_sgStaticScanRunning.load()},{"pending",g_sgStaticScanDelay.pending},{"jobs",jobs.size()},{"scans",scans},{"scanWrites",scanWrites},{"realSleep",false},{"hardwareCalls",0}}.dump()<<'\n';return 1;}
}
}
#endif

#if defined(YMCC_STATIC_WAKE_REAL_POOL)
#define YMCC_STATIC_POOL_CASES_ONLY 1
#include "static_wake_pool_harness.inc"
#undef YMCC_STATIC_POOL_CASES_ONLY
#endif

#if defined(YMCC_STATIC_WAKE_REAL_CRT)
#define YMCC_STATIC_POOL_CRT_CASES_ONLY 1
#include "static_wake_pool_crt_harness.inc"
#undef YMCC_STATIC_POOL_CRT_CASES_ONLY
#endif
