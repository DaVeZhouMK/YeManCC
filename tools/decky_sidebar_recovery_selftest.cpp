#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>
#include "../native/decky_sidebar_recovery.h"
#include "../native/decky_sidebar_manual_repair.h"
#include "../native/decky_sidebar_diagnostics.h"
// Explicit optional parameter only: compile with /DYMCC_DECKY_HEALTH_REPORT_MEMORY_FIXTURE.
#ifdef YMCC_DECKY_HEALTH_REPORT_MEMORY_FIXTURE
#include "fixtures/decky_binding_constructor_probe.inc"
#include <cstdio>
#include <cstring>
#include <exception>
namespace healthReportMemoryProbe {
inline std::atomic<unsigned> target{0},hits{0};inline std::atomic<bool> remaining{true},reasonBuffer{false};
// Arm after the original health callback has built its return/exception.
// On unwind skip its original reason buffer; the next 32B JSON object is the optional log.
// The old/new Runtime pair proves that only the new optional-log catch isolates this fault.
struct Scope {
 unsigned phase;explicit Scope(unsigned currentPhase) noexcept:phase(currentPhase){}
 ~Scope() noexcept {
  const unsigned edge=phase==1?1u:phase>=2?2u:0u;if(!edge||target.load()!=edge||!remaining.exchange(false))return;
  std::set_terminate([]{
   const char* kind="unknown";try{if(const auto error=std::current_exception())std::rethrow_exception(error);}catch(const std::bad_alloc&){kind="bad-alloc";}catch(...){}
   std::fprintf(stderr,"HEALTH_REPORT_MEMORY_TERMINAL kind=%s edge=%u hits=%u failures=%u bytes=%zu",kind,target.load(),hits.load(),ymcc::deckybinding::fixture::constructionprobe::failures.load(),ymcc::deckybinding::fixture::constructionprobe::failedBytes.load());
   std::fflush(stderr);std::_Exit(std::strcmp(kind,"bad-alloc")==0?207:208);
  });
  ++hits;ymcc::deckybinding::fixture::constructionprobe::failures=0;ymcc::deckybinding::fixture::constructionprobe::failedBytes=0;
  ymcc::deckybinding::fixture::constructionprobe::skipAllocations=edge==1&&!reasonBuffer.load()?1u:0u;
  ymcc::deckybinding::fixture::constructionprobe::failNext=true;
 }
};
template<class Check> inline void verifyEdges(const nlohmann::json& edges,const Check& check){
 check(hits==1&&ymcc::deckybinding::fixture::constructionprobe::failures==1&&ymcc::deckybinding::fixture::constructionprobe::failedBytes==32,"exact-one-original-health-report-allocation-fails");
 if(reasonBuffer.load()){
  check(edges.size()==2,"reason-buffer-fault-preserves-both-original-health-edges");
  check(edges.at(0).value("bootstrapStage",std::string{})=="health-read-unavailable"&&edges.at(1).value("bootstrapStage",std::string{})=="health-read-returned","reason-buffer-fault-retains-health-read-return-observation");return;
 }
 check(edges.size()==1,"only-selected-optional-health-log-may-be-absent");
 const char* expected=target==1?"health-read-returned":"health-read-unavailable";
 check(edges.at(0).value("bootstrapStage",std::string{})==expected&&!edges.at(0).value("attempted",true),"remaining-health-edge-is-original-observation-without-authority");
}
} // Explicit fixture port only, absent from the product.
#endif
#include "../native/decky_sidebar_runtime.h"
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <vector>
#include <cassert>
#include <iostream>
#ifdef YMCC_DECKY_BUDGET_SOURCE
#include "fixtures/decky_recovery_budget_cases.h"
#endif
// ROG 2026-12-18. The local WebView was unavailable while both mirror
// operations failed. Exercise the actual worker with inert Steam boundaries.
static void startupViewCases(){
 using namespace ymcc::deckysidebar;
 using namespace ymcc::sleeppower;
 const auto check=[](bool ok,const char* why){if(!ok)throw std::runtime_error(why);};
 for(const bool turnOff:{false,true}){
  std::atomic<unsigned> admissions{},reads{},actions{},preflights{};
  std::mutex mutex;std::condition_variable cv;bool parked=false,returned=false;
  Runtime runtime;Config config;
  config.executable=L"NEVER-LAUNCH.exe";config.home=L"NEVER-CREATE-DIRECTORY";
  config.healthPowerReader=+[](SharedPowerV1* p,std::uint32_t n){
   if(n!=sizeof(*p))return 0;
   *p={};p->generation=3;p->flags=kKnown|kHardwareAllowed;return 1;
  };
  config.scopedConnectionHealth=[&](const auto&){
   ++reads;return ConnectionHealth{true,true,"fixture-healthy"};
  };
  config.launchAdmission=[&]{++admissions;return LaunchAdmission{false,"steam-session-unconfirmed",true};};
  config.preflight=[&]{++preflights;return std::string("fixture-no-launch");};
  config.connectionStep=[&](auto){++actions;return nlohmann::json::object();};
  config.changed=[&](const auto& state){
   std::lock_guard lock(mutex);
   if(state.phase=="waiting-manual-steam"&&state.enabled){
    if(state.reason=="decky-local-view-pending"&&!state.admissionRetry)parked=true;
    if(state.reason=="steam-session-unconfirmed")returned=true;
   }
   cv.notify_all();
  };
  auto wait=[&](bool& observed){std::unique_lock lock(mutex);return cv.wait_for(lock,std::chrono::seconds(3),[&]{return observed;});};
  runtime.initialize(std::move(config));runtime.observeSteam(1,true);
  runtime.startupViewFailed();
  check(runtime.setEnabled(true)&&wait(parked),"failed startup must park with setting ON");
  for(unsigned i=0;i<100;++i)runtime.requestConnectionCheck();
  check(!admissions&&!reads&&!actions&&!preflights,"local failure cannot spend Steam recovery");
  if(turnOff)check(runtime.setEnabled(false),"explicit OFF");
  runtime.startupViewRestored();runtime.startupViewRestored();
  if(!turnOff)check(wait(returned),"ready must recheck the actual Steam account");
  runtime.shutdown();
  check(!actions&&!preflights,"no page or loader work while account unresolved");
  std::cout<<"startup OFF="<<turnOff<<" admissions="<<admissions.load()<<" health="<<reads.load()<<std::endl;
  check(turnOff?(!admissions&&!reads):(admissions>0&&reads>0),"restore must respect OFF and refresh ON");
 }
 std::cout<<"ROG startup view recovery: parked, rechecked, OFF preserved"<<std::endl;
}

static int healthObservationFaultCase(){
 using namespace ymcc::deckysidebar;using Json=nlohmann::json;
 Runtime runtime;std::mutex mutex;std::condition_variable changed;
 std::atomic<unsigned> phase{0},reads{0},completedRead{0},admissionReads{0},preflights{0},uiSteps{0};
 Json records=Json::array();
 Config config;config.executable=L"NEVER-LAUNCH.exe";config.home=L"NEVER-CREATE-DIRECTORY";
 config.preflight=[&]{++preflights;return std::string("fixture-no-product-launch");};
 // Pending observation keeps the original read window; a terminal refusal intentionally fast-skips recovery rungs.
 config.launchAdmission=[&]{++admissionReads;return LaunchAdmission{false,"fixture-observation-only",true};};
 config.connectionHealth=[&]()->ConnectionHealth{
#ifdef YMCC_DECKY_HEALTH_REPORT_MEMORY_FIXTURE
  healthReportMemoryProbe::Scope optionalLogMemory(phase.load());
#endif
  ++reads;if(phase.load()==1)throw std::runtime_error("untrusted-health-exception-private-text");
  ConnectionHealth health;health.required=true;health.connected=phase.load()==3;health.identity="fixture-steam:account:ready1";health.reason=health.connected?"fixture-connected":"fixture-disconnected";return health;
 };
 config.connectionStep=[&](auto){++uiSteps;return Json{{"ok",false},{"mutated",false}};};
 config.connectionRecovery=[&]{{std::lock_guard lock(mutex);completedRead=reads.load();}changed.notify_all();};
 config.bindingDiagnostic=[&](const Json& row){records.push_back(ymcc::deckydiag::record("bootstrap-watch",row));};
 runtime.initialize(std::move(config));runtime.observeSteam(1,true);
 const auto check=[](bool ok,const char* name){if(!ok)throw std::runtime_error(name);};
 const auto awaitRead=[&](unsigned expected){std::unique_lock lock(mutex);return changed.wait_for(lock,std::chrono::seconds(2),[&]{return completedRead.load()>=expected;});};
 check(runtime.setEnabled(true),"real observation Runtime enabled");check(awaitRead(1),"real first observation completed on Runtime worker");
 phase=1;
 for(unsigned i=0;i<16;++i){const auto expected=reads.load()+1;check(runtime.requestTransportRecovery(),"explicit observer wake accepted");check(awaitRead(expected),"same-source throwing observation completed on real worker");}
 phase=2;{const auto expected=reads.load()+1;check(runtime.requestTransportRecovery()&&awaitRead(expected),"same-source missing health returned");}
 phase=3;{const auto expected=reads.load()+1;check(runtime.requestTransportRecovery()&&awaitRead(expected),"same-source connected health returned");}
 runtime.shutdown();const auto stopped=runtime.snapshot();const auto readsAfterStop=reads.load();
 check(!runtime.requestTransportRecovery(),"OFF rejects late health wake");
 Json reconnectEpisodes=Json::array(),stoppedEpisodes=Json::array(),recoveredEpisodes=Json::array(),healthEdges=Json::array();
 for(const auto& row:records){
  if(row.value("scope",std::string{})=="connection-health")healthEdges.push_back(row);
  if(row.value("scope",std::string{})!="global-connection")continue;
  const auto state=row.value("recoveryPhase",std::string{});
  if(row.value("stage",std::string{})=="reconnect")reconnectEpisodes.push_back(row.at("recoveryEpisode"));
  if(state=="stopped")stoppedEpisodes.push_back(row.at("recoveryEpisode"));
  if(state=="connected")recoveredEpisodes.push_back(row.at("recoveryEpisode"));
 }
 const Json evidence{{"kind","actual-production-runtime-health-observation"},{"readFaults",16},{"reconnectEpisodes",reconnectEpisodes},{"stoppedEpisodes",stoppedEpisodes},{"recoveredEpisodes",recoveredEpisodes},{"healthEdges",healthEdges},{"reads",reads.load()},{"admissionReads",admissionReads.load()},{"preflights",preflights.load()},{"uiSteps",uiSteps.load()},{"pidAfterStop",stopped.pid},{"enabledAfterStop",stopped.enabled},{"lateWakeReads",reads.load()-readsAfterStop},{"realSteamActions",0},{"legacyMacroDefined",false}};
 std::cout<<"HEALTH_OBSERVATION_EVIDENCE "<<evidence.dump()<<'\n';
 check(reconnectEpisodes==Json::array({1}),"health read exception restarted original recovery episode");
 check(stoppedEpisodes.empty()&&recoveredEpisodes==Json::array({1}),"unknown read must park the same episode until real health returns");
#ifdef YMCC_DECKY_HEALTH_REPORT_MEMORY_FIXTURE
 if(healthReportMemoryProbe::target.load())healthReportMemoryProbe::verifyEdges(healthEdges,check);
 else
#endif
 {
 check(healthEdges.size()==2,"repeated health read faults need exactly failure and return log edges");
 check(healthEdges[0].value("bootstrapStage",std::string{})=="health-read-unavailable"&&healthEdges[1].value("bootstrapStage",std::string{})=="health-read-returned","read return must not claim overall connection recovery");
 check(healthEdges[0].value("attempted",true)==false&&healthEdges[1].value("attempted",true)==false,"observation edges authorize no recovery action");
 }
 check(records.dump().find("untrusted-health-exception-private-text")==std::string::npos,"private exception text must stay outside diagnostics");
 check(preflights==0&&uiSteps==0&&stopped.pid==0&&!stopped.enabled&&reads.load()==readsAfterStop,"health observations and OFF create no process, UI action or late read");
 std::cout<<"Runtime health observation fault tests passed: 7; realSteam=0; loader=0; hardware=0\n";return 0;
}

static int retiredHealthReplyCase(){
 using namespace ymcc::deckysidebar;using Json=nlohmann::json;
 const auto check=[](bool pass,const char* why){if(!pass)throw std::runtime_error(why);};
 unsigned failures=0;
 for(const bool exitFence:{false,true}){
  std::mutex mutex;std::condition_variable changed;
  bool entered=false,released=false,terminal=false;
  std::atomic<unsigned> phase{0},reads{0},completed{0},preflights{0},uiSteps{0};
  Json sequence=Json::array();
  DWORD beforeHandles=0,afterHandles=0;
  check(GetProcessHandleCount(GetCurrentProcess(),&beforeHandles)!=FALSE,"initial handle count");
  {
   Runtime runtime;
   Config config;config.executable=L"NEVER-LAUNCH.exe";config.home=L"NEVER-CREATE-DIRECTORY";
   config.preflight=[&]{++preflights;return std::string("fixture-blocked");};
   config.launchAdmission=[] {return LaunchAdmission{false,"fixture-observation-only",true};};
   config.connectionHealth=[&]()->ConnectionHealth{
    const auto p=phase.load();++reads;
    if(p==1){
     std::unique_lock lock(mutex);entered=true;changed.notify_all();
     if(!changed.wait_for(lock,std::chrono::seconds(3),[&]{return released;}))throw std::runtime_error("fixture read release deadline");
    }
    return {true,p==1||p==3,p==1?"retired-ready-reply":p==3?"current-ready-reply":"waiting",false,p<2?"old-session":"new-session"};
   };
   config.connectionRecovery=[&]{{std::lock_guard lock(mutex);completed=reads.load();}changed.notify_all();};
   config.connectionStep=[&](auto){++uiSteps;return Json{{"ok",false},{"mutated",false}};};
   config.bindingDiagnostic=[&](const Json& row){
    if(row.value("scope",std::string{})!="global-connection")return;
    std::lock_guard lock(mutex);
    const auto action=row.value("recoveryPhase",std::string{});const auto reason=row.value("reason",std::string{});
    sequence.push_back({action,row.at("recoveryEpisode"),reason});
    if(action=="connected"||action=="stopped"){terminal=true;changed.notify_all();}
   };
   const auto wait=[&](auto&& ready){std::unique_lock lock(mutex);return changed.wait_for(lock,std::chrono::seconds(2),ready);};
   ymcc::steamsession::Session original;original.root=L"fixture-root";original.pid=1;original.created=10;original.account=23;
   runtime.initialize(std::move(config));runtime.observeSteam(1,original);
   check(runtime.setEnabled(true)&&wait([&]{return completed>=1;}),"old recovery active");
   phase=1;check(runtime.requestTransportRecovery()&&wait([&]{return entered;}),"old health returned only after lifecycle edge");
   if(exitFence)runtime.requestExitFence();
   else {auto successor=original;successor.pid=2;successor.created=11;runtime.observeSteam(1,successor);}
   phase=2;{std::lock_guard lock(mutex);released=true;}changed.notify_all();
   if(exitFence)check(wait([&]{return terminal;}),"exit must terminate old recovery");
   else {
    check(wait([&]{return completed>=3;}),"successor gets original immediate observation");
    phase=3;check(runtime.requestTransportRecovery()&&wait([&]{return completed>=4;}),"successor may confirm its own recovery");
   }
   runtime.shutdown();
   check(!runtime.requestTransportRecovery()&&!runtime.snapshot().enabled,"Runtime exits and rejects late work");
  }
  check(GetProcessHandleCount(GetCurrentProcess(),&afterHandles)!=FALSE,"final handle count");
  const auto expected=exitFence?Json::array({{"recovering",1,"waiting"},{"stopped",1,"decky-stopped"}}):
      Json::array({{"recovering",1,"waiting"},{"stopped",1,"steam-session-changed"},{"recovering",2,"waiting"},{"connected",2,"current-ready-reply"}});
  const bool pass=sequence==expected&&beforeHandles==afterHandles&&preflights==0&&uiSteps==0;
  const Json row={{"name",exitFence?"exit-fence":"verified-session-change"},{"sequence",sequence},{"expected",expected},
      {"healthReads",reads.load()},{"beforeHandles",beforeHandles},{"afterHandles",afterHandles},{"preflights",preflights.load()},
      {"realSteamActions",0},{"pageActions",uiSteps.load()},{"passed",pass}};
  std::cout<<"RETIRED_HEALTH_REPLY "<<row.dump()<<'\n';
  if(!pass)++failures;
 }
 return failures?1:0;
}

// Explicit timing diagnostic only. The original default ladder suite is not
// lengthened; this uses its real evidence cadence without a manual recovery wake.
static int healthObservationTimerCase(unsigned startupReadTarget=1,bool missedPeerEvent=false,bool notifyPeerLoss=false){
 using namespace ymcc::deckysidebar;using Json=nlohmann::json;
 std::mutex mutex;std::condition_variable changed;
 bool setupReleased=false;
 std::atomic<unsigned> phase{missedPeerEvent?3u:0u},reads{0},completedRead{0},loops{0},preflights{0},uiSteps{0};
 std::atomic<bool> connected{false};Json records=Json::array();
 struct ThreadObservation {HANDLE handle=nullptr;DWORD id=0;~ThreadObservation(){if(handle)CloseHandle(handle);}} thread;
 Runtime runtime; // Destroy before captured callback storage, including on failure.
 Config config;config.executable=L"NEVER-LAUNCH.exe";config.home=L"NEVER-CREATE-DIRECTORY";
 config.preflight=[&]{++preflights;return std::string("fixture-no-launch");};
 config.launchAdmission=[=](){return LaunchAdmission{false,missedPeerEvent?"decky-context-already-loaded":"fixture-observation-only",false};};
 config.connectionHealth=[&]()->ConnectionHealth{
#ifdef YMCC_DECKY_HEALTH_REPORT_MEMORY_FIXTURE
  healthReportMemoryProbe::Scope optionalLogMemory(phase.load());
#endif
  if(!thread.handle){
   if(!DuplicateHandle(GetCurrentProcess(),GetCurrentThread(),GetCurrentProcess(),&thread.handle,THREAD_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,0))throw std::runtime_error("fixture-worker-observation-failed");
   thread.id=GetCurrentThreadId();
  }
  ++reads;if(phase.load()==1)throw std::runtime_error("private-timed-read-fault");
  ConnectionHealth health;health.required=true;health.connected=phase.load()==3;health.identity="fixture-steam:account:ready1";health.reason=missedPeerEvent?(health.connected?"decky-channels-connected":"authenticated-peer-missing"):(health.connected?"fixture-connected":"fixture-disconnected");health.transportConnected=missedPeerEvent&&health.connected;return health;
 };
 config.connectionStep=[&](auto){++uiSteps;return Json{{"ok",false},{"mutated",false}};};
 config.connectionRecovery=[&]{
  std::unique_lock lock(mutex);++loops;completedRead=reads.load();changed.notify_all();
  // Do not race a due-now startup retry against the test's explicit fault setup.
  if(completedRead==startupReadTarget)changed.wait_for(lock,std::chrono::seconds(3),[&]{return setupReleased;});
 };
 config.bindingDiagnostic=[&](const Json& value){
  records.push_back(ymcc::deckydiag::record("bootstrap-watch",value));
  if(value.value("scope",std::string{})=="global-connection"&&value.value("recoveryPhase",std::string{})=="connected"){
   {std::lock_guard lock(mutex);connected=true;}changed.notify_all();
  }
 };
 const auto check=[](bool ok,const char* name){if(!ok)throw std::runtime_error(name);};
 const auto awaitRead=[&](unsigned count,DWORD window){std::unique_lock lock(mutex);return changed.wait_for(lock,std::chrono::milliseconds(window),[&]{return completedRead.load()>=count;});};
 const auto cpu=[&](){FILETIME birth{},exit{},kernel{},user{};check(thread.handle&&GetThreadTimes(thread.handle,&birth,&exit,&kernel,&user),"exact Runtime worker CPU counter available");const auto value=[](const FILETIME& x){return (ULONGLONG(x.dwHighDateTime)<<32)|x.dwLowDateTime;};return value(kernel)+value(user);};
 runtime.initialize(std::move(config));runtime.observeSteam(1,true);check(runtime.setEnabled(true)&&awaitRead(startupReadTarget,2000),"actual Runtime startup observation completed");
 phase=missedPeerEvent?2u:1u;const auto startupReads=reads.load(),firstFault=startupReads+1;const bool wake=missedPeerEvent||runtime.requestTransportRecovery();
 {std::lock_guard lock(mutex);setupReleased=true;}changed.notify_all();
 if(!missedPeerEvent)check(wake&&awaitRead(firstFault,2000),"single explicit fault setup reaches original worker");
 // Except for the optional single broker-style health hint, only the
 // production wait may read health from this point until shutdown.
 const auto measuredAt=GetTickCount64(),cpuBefore=cpu();const auto loopsBefore=loops.load();
 const DWORD window=ConnectionRecoveryWindow::evidenceIntervalMs+1500;
 const DWORD faultWindow=notifyPeerLoss?2000:missedPeerEvent?ConnectionRecoveryWindow::intervalMs+3000:window;
 // Model the broker callback's health hint, not an explicit repair or page operation.
 const auto hintState=runtime.snapshot();
 const bool peerHintAccepted=notifyPeerLoss&&runtime.requestConnectionCheck();
 const bool automaticFaultRead=awaitRead(missedPeerEvent?firstFault:firstFault+1,faultWindow);const auto retryAt=GetTickCount64();
 bool automaticConnected=false;
 if(automaticFaultRead){phase=3;std::unique_lock lock(mutex);automaticConnected=changed.wait_for(lock,std::chrono::milliseconds(window),[&]{return connected.load();});}
 const auto measuredUntil=GetTickCount64(),cpuAfter=cpu();runtime.shutdown();
 const bool workerExited=WaitForSingleObject(thread.handle,0)==WAIT_OBJECT_0;const auto stopped=runtime.snapshot();
 Json reconnects=Json::array(),recovered=Json::array(),edges=Json::array();
 for(const auto& row:records){
  if(row.value("scope",std::string{})=="connection-health")edges.push_back(row);
  if(row.value("scope",std::string{})=="global-connection"&&row.value("stage",std::string{})=="reconnect")reconnects.push_back(row.at("recoveryEpisode"));
  if(row.value("scope",std::string{})=="global-connection"&&row.value("recoveryPhase",std::string{})=="connected")recovered.push_back(row.at("recoveryEpisode"));
 }
 Json evidence{{"kind",notifyPeerLoss?"actual-runtime-peer-event":missedPeerEvent?"actual-runtime-missed-peer-event":"actual-runtime-automatic-observation-timer"},{"automaticFaultRead",automaticFaultRead},{"automaticConnected",automaticConnected},{"firstAutomaticReadMs",retryAt-measuredAt},{"measurementMs",measuredUntil-measuredAt},{"originalEvidenceIntervalMs",ConnectionRecoveryWindow::evidenceIntervalMs},{"readObservationWindowMs",faultWindow},{"workerThreadId",thread.id},{"workerCpu100ns",cpuAfter-cpuBefore},{"workerCpuMs",double(cpuAfter-cpuBefore)/10000.0},{"cpuZeroMayReflectCounterGranularity",true},{"loopsDuringMeasurement",loops.load()-loopsBefore},{"totalLoops",loops.load()},{"reads",reads.load()},{"reconnectEpisodes",reconnects},{"recoveredEpisodes",recovered},{"healthEdges",edges},{"workerExitObservedOnHeldHandle",workerExited},{"pidAfterStop",stopped.pid},{"enabledAfterStop",stopped.enabled},{"preflights",preflights.load()},{"uiSteps",uiSteps.load()},{"manualWakeAfterFaultSetup",false},{"realSteamActions",0}};
 if(notifyPeerLoss){evidence["peerHintAccepted"]=peerHintAccepted;evidence["peerHintPhase"]=hintState.phase;evidence["peerHintReason"]=hintState.reason;}
 std::cout<<"HEALTH_TIMER_EVIDENCE "<<evidence.dump()<<'\n';
 std::cout<<"HEALTH_TIMER_STARTUP_READS "<<startupReads<<'\n';
 check(automaticFaultRead,"health observation did not run within the selected timer window");
 check(automaticConnected,"actual connected health did not resume without a manual wake");
 check(reconnects==Json::array({1})&&recovered==Json::array({1}),"automatic observation must preserve original recovery episode");
 check(loops.load()-loopsBefore<=3&&reads.load()<=4,"existing timed observation must wait rather than spin");
#ifdef YMCC_DECKY_HEALTH_REPORT_MEMORY_FIXTURE
 if(healthReportMemoryProbe::target.load())healthReportMemoryProbe::verifyEdges(edges,check);
 else
#endif
 {
 if(missedPeerEvent){
  check(edges.empty(),"peer disconnect is conclusive, not a health reader exception");
  if(notifyPeerLoss)check(peerHintAccepted&&retryAt-measuredAt<ConnectionRecoveryWindow::intervalMs-1000,"peer health hint must skip the idle timer");
  else check(retryAt-measuredAt>=ConnectionRecoveryWindow::intervalMs-1000,"missed-peer detection must use the idle timer, not an early wake");
  check(std::any_of(records.begin(),records.end(),[](const Json& row){return row.value("scope",std::string{})=="global-connection"&&row.value("stage",std::string{})=="reconnect"&&row.value("reason",std::string{})=="authenticated-peer-missing";}),"reconnect must be attributed to missing authenticated peer");
 }else check(edges.size()==2&&edges[0].value("bootstrapStage",std::string{})=="health-read-unavailable"&&edges[1].value("bootstrapStage",std::string{})=="health-read-returned","repeated automatic read fault coalesces to two diagnostic edges");
 }
 check(workerExited&&stopped.pid==0&&!stopped.enabled&&preflights==0&&uiSteps==0,"normal stop returns actual worker without granting an action");
 std::cout<<"Runtime automatic health observation tests passed: 6; realSteam=0; loader=0; hardware=0\n";return 0;
}

static int rebuildChildWindowCase(){
 using namespace ymcc::deckysidebar;
 using Window=ConnectionRecoveryWindow;using Action=Window::Action;
 const ConnectionHealth missing{true,false,"authenticated-peer-missing",false,"same-session-and-power"};
 const auto need=[](bool ok,const char* message){if(!ok)throw std::runtime_error(message);};
 constexpr ULONGLONG confirmed=1000,child=confirmed+10467,oldReopen=confirmed+Window::settleGraceMs,firstProbe=confirmed+10458+12000;
 const auto start=[&](Window& w,bool acknowledge=true){
  need(w.observe(confirmed-3,missing)==Action::reconnect,"start reconnect");w.failed(Action::reconnect,confirmed-2);
  need(w.observe(confirmed-2,missing)==Action::recycle,"start recycle");w.failed(Action::recycle,confirmed-1);
  need(w.observe(confirmed-1,missing)==Action::rebuild,"start rebuild");if(acknowledge)w.started(Action::rebuild,confirmed);
 };
 auto owned=missing;owned.coldLoaderStarted=child;
 Window win5;start(win5);unsigned reservations=0;
 const auto reserve=[&](Action action){need(action==Action::reopen,"unexpected page action");++reservations;return true;};
 need(win5.observe(confirmed+15372,owned,reserve)==Action::none,"socket observation is not health");
 const auto atOld=win5.observe(oldReopen,owned,reserve);
 std::cout<<"REBUILD_CHILD_WINDOW oldReopenAction="<<(atOld==Action::reopen?"reopen":"none")<<" reservations="<<reservations
          <<" remainingMs="<<win5.remaining(oldReopen)<<std::endl;
 need(atOld==Action::none&&reservations==0,"live child lost first-load window to Big Picture reopen");
 need(win5.observe(firstProbe,owned,reserve)==Action::none&&win5.attempts()==3,"original frontend probe has time to run");
 auto healthy=owned;healthy.connected=true;healthy.transportConnected=true;
 need(win5.observe(firstProbe+1,healthy,reserve)==Action::recovered&&reservations==0,"health must retire the episode without a visible action");

 Window dead;start(dead);
 need(dead.observe(child,owned)==Action::none,"child starts before expiry");
 auto duplicate=owned;duplicate.coldLoaderStarted=child+1000;
 need(dead.observe(child+1000,duplicate)==Action::none,"duplicate receipt is only an observation");
 need(dead.remaining(child+Window::settleGraceMs-1)==1,"duplicate receipt must not refill window");
 need(dead.observe(child+Window::settleGraceMs,duplicate,reserve)==Action::reopen&&reservations==1,"unhealthy child still escalates once");

 Window clamped;start(clamped);auto lastMoment=owned;lastMoment.coldLoaderStarted=oldReopen-1;
 need(clamped.observe(oldReopen,lastMoment)==Action::none,"on-time start may align once even at due observation");
 need(clamped.remaining(confirmed+Window::coldStartGraceMs-1)==1,"rebuild hard limit uses existing cold cap");
 need(clamped.observe(confirmed+Window::coldStartGraceMs,lastMoment)==Action::reopen,"hard cap remains terminal for the lower step");
 for(const auto invalid:{ULONGLONG{0},confirmed-1,oldReopen,oldReopen+1}){
  Window trial;start(trial);auto health=missing;health.coldLoaderStarted=invalid;
  need(trial.observe(oldReopen,health)==Action::reopen,"missing, stale or after-deadline loader restores no time");
 }
 Window unknown;start(unknown,false);
 need(unknown.observe(oldReopen-1,owned)==Action::reopen,"unconfirmed rebuild grants no handoff");
 Window failed;start(failed);failed.failed(Action::rebuild,child);
 need(failed.observe(child,owned)==Action::reopen,"definitive rebuild failure still escalates");
 Window paused;start(paused);auto suspended=owned;suspended.paused=true;
 need(paused.observe(oldReopen,suspended)==Action::none,"suspended observation never issues a page action");
 need(paused.observe(oldReopen+1,owned)==Action::reopen,"resuming past the deadline cannot retroactively grant time");
 Window off;start(off);need(off.observe(child,owned)==Action::none,"live before OFF");
 need(off.observe(child+1,{false,false,"off"})==Action::stopped&&off.remaining(child+1)==0,"OFF retires the aligned window");
 // The Runtime already owns the new child before the deadline. A delayed
 // health read must not confuse the observation time with the start time.
 Window delayed;start(delayed);delayed.serviceStarted(child);unsigned delayedReservations=0;
 const auto lateReserve=[&](Action action){need(action==Action::reopen,"unexpected delayed action");++delayedReservations;return true;};
 const auto delayedAction=delayed.observe(oldReopen+1,owned,lateReserve);
 std::cout<<"REBUILD_CHILD_RECEIPT lateAction="<<(delayedAction==Action::reopen?"reopen":"none")
          <<" reservations="<<delayedReservations<<" remainingMs="<<delayed.remaining(oldReopen+1)<<std::endl;
 need(delayedAction==Action::none&&delayedReservations==0,"on-time owned Loader receipt lost to a delayed health read");
 need(delayed.remaining(oldReopen+1)==10466,"delayed read keeps the original start tick and deadline");
 need(delayed.observe(firstProbe+1,healthy,lateReserve)==Action::recovered&&delayedReservations==0,"late observation can settle with no page action");
 for(const auto rejected:{missing,duplicate}){
  Window vanished;start(vanished);vanished.serviceStarted(child);
  need(vanished.observe(oldReopen+1,rejected)==Action::reopen,"missing or different live child cannot spend the old receipt");
 }
 Window repeat;start(repeat);repeat.serviceStarted(child);repeat.serviceStarted(child+1000);
 need(repeat.observe(oldReopen+1,owned)==Action::none,"duplicate launch does not replace the first receipt");
 need(repeat.observe(child+Window::settleGraceMs,owned)==Action::reopen,"unhealthy child still reaches the original aligned deadline");
 Window late;start(late);late.serviceStarted(oldReopen);auto lateChild=owned;lateChild.coldLoaderStarted=oldReopen;
 need(late.observe(oldReopen+1,lateChild)==Action::reopen,"launch at the expired deadline grants no handoff");
 Window switched;start(switched);switched.serviceStarted(child);auto successor=owned;successor.identity="next-power-generation";
 need(switched.observe(oldReopen+1,successor)==Action::reconnect,"replacement identity must not inherit old page step");
 std::cout<<"REBUILD_CHILD_RECEIPT_OK boundaries=9 modeCommands=0\n";
 std::cout<<"REBUILD_CHILD_WINDOW_OK fieldOffsets=10467,15372,20000 modeCommands=0\n";

 // Identity refusal is not a successful rebuild: the new child can use
 // only the remainder of the original rung, with no carried-over credit.
 const auto refuse=[&](Window& w,bool identityDeferred=true){
  start(w,false);w.failed(Action::rebuild,confirmed,identityDeferred);
 };
 const auto refusalDue=oldReopen-1; // start(false) issues rebuild at confirmed-1.
 Window noChild;refuse(noChild);
 auto identityPending=missing;identityPending.paused=true;
 need(noChild.observe(confirmed+1,identityPending)==Action::none&&noChild.observe(child,missing)==Action::reopen,
      "identity pause alone cannot prevent escalation after a missing child");
 Window unearned;refuse(unearned);
 need(unearned.observe(child,owned)==Action::reopen,"health timestamp alone cannot prevent escalation");
 Window gone;refuse(gone);gone.serviceStarted(child);
 need(gone.observe(child+1,owned)==Action::none&&gone.observe(child+2,missing)==Action::reopen,"lost child restores escalation");
 Window replaced;refuse(replaced);replaced.serviceStarted(child);replaced.serviceStarted(child+1000);
 need(replaced.observe(child+1000,duplicate)==Action::reopen,"replacement child cannot overwrite the first start receipt");
 Window expires;refuse(expires);expires.serviceStarted(child);expires.failed(Action::rebuild,child+1,true);
 need(expires.observe(refusalDue-1,owned)==Action::none&&expires.timeout(refusalDue-1)==1&&expires.attempts()==3&&
      expires.observe(refusalDue,owned)==Action::reopen,"duplicate refusal never refills the original rung");
 Window expired;refuse(expired);expired.serviceStarted(refusalDue);lateChild.coldLoaderStarted=refusalDue;
 need(expired.observe(refusalDue+1,lateChild)==Action::reopen,"expired rung grants no new child time");
 Window ordinaryDenial;refuse(ordinaryDenial,false);ordinaryDenial.serviceStarted(child);
 need(ordinaryDenial.observe(child+1,owned)==Action::reopen,"ordinary denial still escalates");
 Window recovered;refuse(recovered);recovered.serviceStarted(child);
 need(recovered.observe(child+1,healthy)==Action::recovered,"complete health stops the refused rebuild episode");
 for(const bool lost:{false,true}){
  Window busy;refuse(busy);
  unsigned commands=0;
  const auto claim=[&](Action next){need(next==Action::reopen,"unexpected busy recovery action");return ++commands>1;};
  const auto refusedAt=child-1000,retryAt=refusedAt+Window::evidenceIntervalMs;
  need(busy.observe(refusedAt,missing,claim)==Action::none&&commands==1,"reopen slot refused");
  busy.serviceStarted(child);
  need(busy.observe(child,owned,claim)==Action::none&&busy.timeout(child)==retryAt-child,"preserve scheduled health observation");
  need(busy.observe(retryAt,owned,claim)==Action::none&&commands==1,"live replacement retains its original budget");
  std::cout<<"REBUILD_BUSY_CHILD wait="<<busy.timeout(retryAt)<<"ms\n";
  need(busy.timeout(retryAt)==Window::evidenceIntervalMs,"expired reopen retry must not spin while a replacement is live");
  if(lost)need(busy.observe(retryAt+1,missing,claim)==Action::reopen&&commands==2,"a lost child releases the original hold");
  else need(busy.observe(retryAt+1,healthy,claim)==Action::recovered&&commands==1,"no reopen after verified recovery");
 }
 Window disabled;refuse(disabled);disabled.serviceStarted(child);
 need(disabled.observe(child+1,{false,false,"off"})==Action::stopped,"OFF retires refusal protection");
 Window changed;refuse(changed);changed.serviceStarted(child);
 need(changed.observe(child+1,successor)==Action::reconnect,"successor does not inherit a refused rebuild receipt");
 std::cout<<"REBUILD_REFUSAL_WINDOW_OK boundaries=10 modeCommands=0\n";
 return 0;
}
static void busyCommandRecoveryCase(){
 using namespace ymcc::deckysidebar;
 using Window=ConnectionRecoveryWindow;using Action=Window::Action;
 const ConnectionHealth missing{true,false,"fixture-disconnected",false,"steam-a:account-a:ready1"};
 auto pending=missing;pending.paused=true;
 auto healthy=missing;healthy.connected=true;
 auto successor=missing;successor.identity="steam-a:account-a:ready2";
 const ULONGLONG at=103,interval=Window::evidenceIntervalMs;
 const auto need=[](bool pass,const char* why){if(!pass)throw std::runtime_error(why);};
 const auto qualifyRebuild=[&](Window& window){
    need(window.observe(at-3,missing)==Action::reconnect,"busy case enters reconnect");
    window.failed(Action::reconnect,at-2);
    need(window.observe(at-2,missing)==Action::recycle,"busy case enters recycle");
    window.failed(Action::recycle,at-1);
 };
 Window window;qualifyRebuild(window);
 unsigned reservations=0;bool free=false;Action expected=Action::rebuild;
 const auto reserve=[&](Action step){need(step==expected,"busy command cannot skip its rung");++reservations;return free;};
 need(window.observe(at,missing,reserve)==Action::none&&window.timeout(at)==interval,"busy command schedules original evidence interval");
 for(unsigned i=1;i<=100;++i)need(window.observe(at+i,missing,reserve)==Action::none,"repeated wake must not run a busy page command");
 std::cout<<"BUSY_PAGE_SLOT_STORM reservations="<<reservations<<" wakes=100\n";
 need(reservations==1,"repeated wakes must not re-request the same busy page slot");
 need(window.observe(at+interval-1,missing,reserve)==Action::none&&window.timeout(at+interval-1)==1,"wakes never postpone the scheduled attempt");
 need(window.observe(at+interval,missing,reserve)==Action::none&&reservations==2&&window.timeout(at+interval)==interval,"persistent contention keeps one scheduled attempt");
 free=true;
 need(window.observe(at+2*interval,pending,reserve)==Action::none&&reservations==2,"unknown proof cannot spend the page step");
 const auto rebuiltAt=at+2*interval+1;
 need(window.observe(rebuiltAt,missing,reserve)==Action::rebuild&&reservations==3&&window.attempts()==3,"fresh evidence can use the available slot without resetting the original stage count");
 expected=Action::reopen;free=false;window.failed(Action::rebuild,rebuiltAt+1);
 need(window.observe(rebuiltAt+1,missing,reserve)==Action::none&&reservations==4,"reopen shares the same reservation throttle");
 need(window.observe(rebuiltAt+2,missing,reserve)==Action::none&&reservations==4,"busy reopen cannot re-request early");
 need(window.observe(rebuiltAt+3,healthy,reserve)==Action::recovered&&reservations==4,"complete health immediately ends even a busy episode");
 for(const auto& end:{ConnectionHealth{false,false,"off"},successor}){
    Window reset;qualifyRebuild(reset);expected=Action::rebuild;const auto count=reservations;
    need(reset.observe(at,missing,reserve)==Action::none&&reservations==count+1,"retirement control starts with a refused slot");
    need(reset.observe(at+1,end,reserve)==(end.required?Action::reconnect:Action::stopped)&&reservations==count+1,"OFF or new identity ends the old reservation wait");
    if(!end.required)need(reset.observe(at+2,missing,reserve)==Action::reconnect,"explicit next episode starts normally");
    const auto& current=end.required?end:missing;
    reset.failed(Action::reconnect,at+3);need(reset.observe(at+3,current,reserve)==Action::recycle,"new episode can use its original recycle rung");
    reset.failed(Action::recycle,at+4);free=true;
    need(reset.observe(at+4,current,reserve)==Action::rebuild&&reservations==count+2,"old busy deadline cannot block a new episode");
    free=false;
 }
 // A shorter paused shared-read deadline can land between the slot refusal
 // and its retry. Resuming must wait for the remainder, not another interval.
 for(const bool unstarted:{false,true}){
    Window resumed;qualifyRebuild(resumed);
    const auto retryAt=at+interval,proofAt=at+interval/2;
    unsigned requests=0;
    const auto ask=[&](Action step){need(step==Action::rebuild,"same page rung after temporary proof loss");++requests;return unstarted||requests>1;};
    need(resumed.observe(at,missing,ask)==(unstarted?Action::rebuild:Action::none),"retry control reaches the selected page rung");
    if(unstarted)resumed.parkUnstartedPage(Action::rebuild,at);
    auto readPending=pending;readPending.pausedReadDue=proofAt;
    need(resumed.observe(at+1,readPending,ask)==Action::none&&resumed.timeout(at+1)==proofAt-at-1,"paused proof uses the shared read and does not request the slot");
    need(resumed.observe(proofAt,missing,ask)==Action::none&&requests==1,"fresh proof does not allow an early page request");
    const auto remaining=resumed.timeout(proofAt);
    std::cout<<"BUSY_PAGE_RESUME_BACKOFF unstarted="<<unstarted<<" remainingMs="<<remaining<<" expectedMs="<<(retryAt-proofAt)<<std::endl;
    need(remaining==retryAt-proofAt,"proof return must not postpone page slot retry");
    need(resumed.observe(retryAt-1,missing,ask)==Action::none&&resumed.timeout(retryAt-1)==1&&requests==1,"remaining slot observation never runs early");
    need(resumed.timeout(retryAt)==0&&resumed.observe(retryAt,missing,ask)==Action::rebuild&&requests==2&&resumed.attempts()==3,"timed retry returns to the original rung and count");
    need(resumed.timeout(retryAt)>0,"successful slot selection clears the due retry");
 }
 std::cout<<"BUSY_PAGE_SLOT_OK retryMs="<<interval<<" realSteamActions=0\n";
 // B10: reopening Big Picture did not recover the backend. QAM can still
 // request a read, but a temporary gap must not restore the fast timer.
 Window exhausted;qualifyRebuild(exhausted);
 unsigned spent=0;
 const auto claim=[&](Action step){
    need(step==(spent?Action::reopen:Action::rebuild),"exhaustion control page order");
    ++spent;return true;
 };
 need(exhausted.observe(at,missing,claim)==Action::rebuild,"exhaustion control reaches rebuild");
 exhausted.failed(Action::rebuild,at+1);
 need(exhausted.observe(at+1,missing,claim)==Action::reopen,"exhaustion control reaches reopen");
 exhausted.started(Action::reopen,at+2);
 const auto quietAt=at+2+Window::settleGraceMs;
 const auto idle=Window::intervalMs;
 need(exhausted.observe(quietAt,missing,claim)==Action::exhausted&&spent==2,"unhealthy after reopen uses the existing observation ceiling");
 auto manual=exhausted;
 auto pressed=missing;pressed.explicitQuickAccess=true;
 auto slow=pressed;slow.paused=true;
 need(manual.observe(quietAt+1,slow,claim)==Action::none,"uncertain button read cannot repair");
 need(manual.observe(quietAt+2,pressed,claim)==Action::reconnect,"explicit opening borrows one reconnect");
 for(unsigned i=0;i<1000;++i)
    need(manual.observe(quietAt+3+i,pressed,claim)==Action::none,"button storm cannot reset the ladder");
 need(manual.observe(quietAt+idle+2,missing,claim)==Action::none,"idle after button must stay exhausted");
 pressed.transportConnected=true;
 need(manual.observe(quietAt+idle+3,pressed,claim)==Action::recycle,"later opening can repair missing UI");
 need(manual.exhausted()&&spent==2,"explicit work never refunds page actions");
 need(manual.observe(quietAt+idle+4,healthy,claim)==Action::recovered,"explicit repair still needs health proof");
 auto gap=pending;gap.required=false;gap.identity.clear();
 gap.pausedReadDue=quietAt+1000;
 need(exhausted.observe(quietAt+1,gap,claim)==Action::none,"identity gap is read only");
 const auto firstDue=exhausted.timeout(quietAt+1);
 std::cout<<"EXHAUSTED_OBSERVATION_BACKSTOP firstRemainingMs="<<firstDue<<" expectedMs="<<idle-1<<std::endl;
 need(firstDue==idle-1,"paused evidence must not speed up exhausted recovery");
 for(unsigned i=2;i<1002;++i){
    const auto& observed=i%2?gap:missing;
    need(exhausted.observe(quietAt+i,observed,claim)==Action::none&&exhausted.timeout(quietAt+i)==idle-i,
        "duplicate QAM/publication hints cannot move exhausted backstop or reserve a command");
 }
 need(exhausted.observe(quietAt+idle,gap,claim)==Action::none&&exhausted.timeout(quietAt+idle)==idle&&spent==2,
      "persistent paused proof gets one normal backstop, no page retry");
 auto newScope=pending;newScope.identity=successor.identity;newScope.pausedReadDue=0;
 auto superseded=exhausted;
 need(superseded.observe(quietAt+idle+1,newScope,claim)==Action::none&&superseded.timeout(quietAt+idle+1)==interval&&
      superseded.observe(quietAt+idle+2,successor,claim)==Action::reconnect,"a new scope is not throttled by an old exhausted episode");
 auto stopped=exhausted;
 need(stopped.observe(quietAt+idle+1,{false,false,"off"},claim)==Action::stopped,"OFF terminates the exhausted episode");
 need(exhausted.observe(quietAt+idle+1,healthy,claim)==Action::recovered&&spent==2,
      "known healthy delivery still settles immediately without waiting for the backstop");
 std::cout<<"EXHAUSTED_OBSERVATION_BACKSTOP_PASS storm=1000 pageClaims="<<spent<<" realSteamActions=0\n";
}
static void pageAttemptCooldownCase(){
 using namespace ymcc::deckyrepair;
 using Window=ymcc::deckysidebar::ConnectionRecoveryWindow;using Action=Window::Action;
 const auto need=[](bool pass,const char* message){if(!pass)throw std::runtime_error(message);};
 const ymcc::deckysidebar::ConnectionHealth missing{true,false,"official-backend-unavailable",false,"fixture-account",true};
 const Json noStart={{"ok",false},{"mutated",false},{"reason","decky-cleanup-account-unconfirmed"},{"awaitCurrentIdentity",true},{"cleanupNotStarted",true}};
 const Json success={{"ok",true},{"mutated",true},{"reason","fixture-dispatched"}};
 ManualRepair repair;Dependencies deps;ULONGLONG clock=1000;
 ymcc::steamsession::Session session{L"C:\\fixture-steam",412u,91u,987654ULL};
 const Json state={{"enabled",true},{"pid",0u},{"phase","frontend-attached"},{"reason","retained-frontend-connected"},{"revision",7u}};
 deps.session=[&]{return session;};deps.runtime=[&]{return state;};deps.now=[&]{return clock;};
 deps.exiting=[]{return false;};deps.consent=[](const auto&){return true;};deps.cleanupAllowed=deps.consent;
 const auto request=[&](Origin origin){
  const auto name=origin==Origin::FinalCleanup?"finalCleanup":"reopenBigPicture";
  return repair.request({{name,true},{"pid",session.pid},{"birth",std::to_string(session.created)},
   {"revision",state.at("revision")},{"modeEpoch","fixture-document"}},deps,origin);
 };
 unsigned calls=0;bool throwReply=false,checkReentry=false;Origin currentOrigin=Origin::FinalCleanup;Json reply=noStart;
 deps.cleanupWorker=[&](const auto&,const auto&,const auto& current)->Json{
  ++calls;need(current(),"private cleanup worker receives fresh current action");
  if(std::exchange(checkReentry,false))need(request(currentOrigin).value("reason",std::string{})=="decky-repair-wait","no concurrent cleanup while proof is checked");
  if(throwReply)throw std::runtime_error("unknown dispatch result");
  return reply;
 };
 for(const auto rung:{Action::rebuild,Action::reopen}){
  currentOrigin=rung==Action::rebuild?Origin::FinalCleanup:Origin::ReopenBigPicture;
  Window window;
  need(window.observe(clock,missing)==Action::recycle,"retained mirror enters recycle rung");
  window.failed(Action::recycle,++clock);
  auto step=window.observe(clock,missing);
  if(rung==Action::reopen){window.failed(Action::rebuild,++clock);step=window.observe(clock,missing);}
  need(step==rung,"page rung is available before the proof gap");
  reply=noStart;calls=0;checkReentry=true;
  need(request(currentOrigin)==noStart&&calls==1,"trusted pre-child refusal returns its original flags");
  window.parkUnstartedPage(rung,clock);
  ++clock;need(window.observe(clock,missing)==Action::none,"no early retry after pre-child failure");
  clock+=Window::evidenceIntervalMs-1;
  need(window.observe(clock,missing)==rung,"original retry returns to the same rung at five seconds");
  reply=success;const auto result=request(currentOrigin);
  std::cout<<"PAGE_ATTEMPT_COOLDOWN "<<(rung==Action::rebuild?"rebuild":"reopen")
      <<" atMs=5000 calls="<<calls<<" reason="<<result.at("reason").get<std::string>()<<std::endl;
  need(result==success&&calls==2,"typed unstarted page proof must not spend the repair cooldown");
  ++clock;need(request(currentOrigin).value("reason",std::string{})=="decky-repair-wait"&&calls==2,"real dispatch still spends its origin cooldown");
 }
 for(unsigned fault=0;fault<8;++fault){
  ++session.created;reply=noStart;calls=0;throwReply=fault==7;
  switch(fault){
   case 0:reply["uncertain"]=true;break;
   case 1:reply.erase("awaitCurrentIdentity");break;
   case 2:reply.erase("cleanupNotStarted");break;
   case 3:reply["ok"]=0;break;
   case 4:reply["reason"]="different-refusal";break;
   case 5:reply["mutated"]=true;break;
   case 6:reply=success;break;
  }
  const auto result=request(Origin::FinalCleanup);
  need(calls==1&&(!throwReply||result.value("uncertain",false)),"non-exempt response reaches sole cleanup attempt");
  clock+=Window::evidenceIntervalMs;
  need(request(Origin::FinalCleanup).value("reason",std::string{})=="decky-repair-wait"&&calls==1,"uncertain, untyped and consumed responses keep cooldown");
 }
 throwReply=false;reply=noStart;++session.created;
 need(request(Origin::FinalCleanup)==noStart,"new session pre-child refusal is distinct from old consumed cooldown");
 --session.created;
 need(request(Origin::FinalCleanup).value("reason",std::string{})=="decky-repair-wait","unstarted successor does not erase the prior spent cooldown");
 std::cout<<"PAGE_ATTEMPT_COOLDOWN_CONTROLS 9 PASS\n";
}
static void bigPictureRecoveryCases();
static int bindingIdentityWaitCases(bool oldBindingDecision){
    using namespace ymcc::deckysidebar;
    using Action=ConnectionRecoveryWindow::Action;
    const auto need=[](bool ok,const char* why){if(!ok)throw std::runtime_error(why);};
    const ConnectionHealth missing{true,false,"authenticated-peer-missing",false,"win5-same-session-and-power"};
    auto pending=missing;pending.paused=true;pending.identity.clear();
    auto healthy=missing;healthy.connected=true;healthy.transportConnected=true;
    for(const std::string_view scenario:{"recovered","timeout","paused-past-deadline","transport-failure","retry-revoked","off","steam-unavailable","identity-changed"}){
        ConnectionRecoveryWindow window;
        need(window.observe(1000,missing)==Action::reconnect,"missing peer starts the original rebind");
        window.started(Action::reconnect,1000);
        if(scenario=="transport-failure"||scenario=="retry-revoked"){
            window.bindingFailed(1400,scenario=="transport-failure"?"mirror-bootstrap-ws-closed":"steam-session-unconfirmed",scenario=="transport-failure");
            need(window.observe(1500,missing)==Action::recycle&&window.trigger()=="confirmed-step-failure","a real failure or a terminal retry does not earn a delay");
            continue;
        }
        for(const ULONGLONG now:{1400,2400,5400}){
            if(oldBindingDecision)window.failed(Action::reconnect,now);
            else window.bindingFailed(now,"steam-session-unconfirmed",true);
            need(window.observe(now,pending)==Action::none&&window.attempts()==1,"temporary account loss spends no automatic step");
        }
        if(scenario=="paused-past-deadline"){
            window.bindingFailed(8100,"steam-session-unconfirmed",true);
            need(window.observe(8100,pending)==Action::none&&window.attempts()==1,"expired wait still has no authority while identity is uncertain");
            need(window.observe(8200,missing)==Action::recycle&&window.trigger()=="observation-budget-expired","returning identity does not refill an expired reconnect window");
            continue;
        }
        if(scenario=="steam-unavailable"){
            const ConnectionHealth absent{false,false,"steam-absent"};
            need(window.observe(5500,absent)==Action::stopped,"observed Steam absence ends the reconnect episode");
            need(window.observe(8000,absent)==Action::none,"a retired reconnect cannot recycle at its old deadline");
            need(window.observe(8100,missing)==Action::reconnect&&window.episode()==2&&window.attempts()==1,"later eligible Steam starts a fresh episode");
            continue;
        }
        need(window.observe(6648,missing)==Action::none&&window.remaining(6648)==1352,"verified account returns before the original deadline without early recycle");
        if(scenario=="recovered")need(window.observe(7000,healthy)==Action::recovered&&window.attempts()<=1,"healthy rebind wins without a service or page action");
        if(scenario=="timeout")need(window.observe(8000,missing)==Action::recycle&&window.trigger()=="observation-budget-expired","the original seven-second limit still escalates once");
        if(scenario=="off")need(window.observe(7000,{})==Action::stopped,"OFF still retires the episode");
        if(scenario=="identity-changed"){
            auto changed=missing;changed.identity="different-session-or-power";
            need(window.observe(7000,changed)==Action::reconnect&&window.episode()==2,"replacement identity cannot inherit the previous observation cap");
        }
    }
    std::cout<<"BINDING_IDENTITY_WAIT 8 PASS\n";return 0;
}
static int retainedLoaderHandoffCases(){
    using namespace ymcc::deckysidebar;
    using Action=ConnectionRecoveryWindow::Action;
    const auto expect=[](bool ok,const char* why){if(!ok)throw std::runtime_error(why);};
    const ConnectionHealth missing{true,false,"authenticated-peer-missing",false,"win5-same-session-and-power"};
    const auto returned=[&]{auto health=missing;health.connected=true;health.transportConnected=true;return health;}();
    for(const std::string_view scenario:{"healthy","timeout","watch-lost","off","identity-change","no-binding","official-only"}){
        ConnectionRecoveryWindow window;
        unsigned pageReservations=0;
        const auto reserve=[&](Action){++pageReservations;return true;};
        const auto certified=[&](ULONGLONG now,const ConnectionHealth& health){return window.observe(now,health,reserve);};
        auto health=missing;
        if(scenario=="official-only")health.transportConnected=true;
        const auto first=certified(1000,health);
        if(scenario=="official-only")expect(first==Action::recycle,"official-only starts at recycle");
        else{
            expect(first==Action::reconnect,"lost mirror starts at reconnect");
            window.failed(Action::reconnect,1124);
            expect(certified(1125,health)==Action::recycle,"old Loader exit reaches recycle");
        }
        window.noOwnedLoader(1125,!health.transportConnected);
        window.retainedOnlyAdmission(1125);
        if(scenario!="no-binding")window.retainedBindingReady(1126);
        if(scenario=="no-binding"||scenario=="official-only"){
            expect(certified(1127,health)==Action::rebuild&&pageReservations==1,"no replacement transport must not delay page recovery");
            continue;
        }
        window.retainedOnlyAdmission(1127);
        expect(certified(1127,health)==Action::none&&pageReservations==0,"fresh retained transport must not rebuild before handshake deadline");
        expect(window.stageBudget()==7000&&window.remaining(1127)==6999,"reuse original transport deadline");
        window.retainedBindingReady(2000);
        expect(window.remaining(2000)==6126,"duplicate binding does not refill time");
        if(scenario=="healthy")expect(certified(2200,returned)==Action::recovered&&pageReservations==0,"verified handshake wins without a page action");
        if(scenario=="off")expect(certified(2200,ConnectionHealth{})==Action::stopped&&pageReservations==0,"OFF ends the episode");
        if(scenario=="identity-change"){
            health.identity="different-session-or-power";
            expect(certified(2200,health)==Action::reconnect&&window.episode()==2&&pageReservations==0,"new identity cannot inherit the grace");
        }
        if(scenario=="watch-lost"){
            window.failed(Action::recycle,2200);
            window.retainedBindingReady(2201);
            expect(certified(2201,health)==Action::rebuild&&pageReservations==1,"a real watch failure still ends the grace");
        }
        if(scenario=="timeout"){
            expect(certified(8125,health)==Action::none&&pageReservations==0,"no early page reservation");
            expect(certified(8126,health)==Action::rebuild&&pageReservations==1,"one page step at original deadline");
        }
    }
    for(const std::string_view outcome:{"verified","timeout","lost-early","lost-late"}){
        ConnectionRecoveryWindow window;
        unsigned claims=0;
        const auto reserve=[&](Action action){expect(action==Action::rebuild,"unexpected recovery rung");return ++claims>1;};
        expect(window.observe(1000,missing,reserve)==Action::reconnect,"missing peer");
        window.failed(Action::reconnect,1100);
        expect(window.observe(1100,missing,reserve)==Action::recycle,"empty recycle");
        window.noOwnedLoader(1100,true);
        expect(window.observe(1100,missing,reserve)==Action::none&&claims==1,"command busy");
        window.retainedBindingReady(2000);
        if(outcome=="lost-early"){
            window.failed(Action::recycle,3000);
            expect(window.observe(3000,missing,reserve)==Action::none&&window.timeout(3000)==3100,"keep command backoff on early loss");
            expect(window.observe(6100,missing,reserve)==Action::rebuild&&claims==2,"retry after early loss");
            continue;
        }
        expect(window.observe(6100,missing,reserve)==Action::none&&claims==1,"handshake still pending");
        const auto wait=window.timeout(6100);
        std::cout<<"retained after busy: "<<outcome<<" wait="<<wait<<"ms\n";
        expect(wait==2900,"expired command retry must not spin during the retained handshake");
        if(outcome=="verified")expect(window.observe(6500,returned,reserve)==Action::recovered&&claims==1,"verified peer cancels page recovery");
        if(outcome=="lost-late"){
            window.failed(Action::recycle,6500);
            expect(window.observe(6500,missing,reserve)==Action::rebuild&&claims==2,"late loss is immediately actionable");
        }
        if(outcome=="timeout")expect(window.observe(9000,missing,reserve)==Action::rebuild&&claims==2,"one rebuild at the original deadline");
    }
    for(const auto resumed:{6099ULL,6100ULL,6101ULL,8999ULL,9000ULL,14000ULL}){
        ConnectionRecoveryWindow window;
        unsigned claims=0;
        const auto reserve=[&](Action action){expect(action==Action::rebuild,"unexpected page action");return ++claims>1;};
        window.observe(1000,missing,reserve);
        window.failed(Action::reconnect,1100);
        window.observe(1100,missing,reserve);
        window.noOwnedLoader(1100,true);
        window.observe(1100,missing,reserve);
        window.retainedBindingReady(2000);
        auto paused=missing;
        paused.paused=true;
        for(const auto now:{3000ULL,3001ULL,resumed-1}){
            expect(window.observe(now,paused,reserve)==Action::none&&claims==1&&window.timeout(now)>0,
                "uncertain power cannot cause a retry or spin");
        }
        if(resumed<9000){
            expect(window.observe(resumed,missing,reserve)==Action::none&&window.timeout(resumed)>0,"resume still respects handshake");
            expect(window.observe(9000,missing,reserve)==Action::rebuild&&claims==2,"resume never extends handshake");
        }else expect(window.observe(resumed,missing,reserve)==Action::rebuild&&claims==2,"resume after deadline takes exactly one step");
    }
    std::cout<<"RETAINED_BUSY_PAUSE 6 PASS\nRETAINED_AFTER_BUSY 4 PASS\nRETAINED_LOADER_HANDOFF 7 PASS\n";return 0;
}
int main(int argc,char** argv){
 if(argc==2&&std::string_view(argv[1])=="--startup-view"){
  try{startupViewCases();return 0;}catch(const std::exception& error){std::cerr<<error.what()<<std::endl;return 1;}
 }
if(argc==2&&(std::string_view(argv[1])=="--binding-identity-wait"||std::string_view(argv[1])=="--binding-identity-wait-before")){
    try{return bindingIdentityWaitCases(std::string_view(argv[1])=="--binding-identity-wait-before");}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}
}
if(argc==2&&(std::string_view(argv[1])=="--missed-peer-event"||std::string_view(argv[1])=="--peer-event")){try{return healthObservationTimerCase(1,true,std::string_view(argv[1])=="--peer-event");}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
if(argc==2&&std::string_view(argv[1])=="--retained-loader-handoff"){try{return retainedLoaderHandoffCases();}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
if(argc==2&&std::string_view(argv[1])=="--bigpicture-recovery"){bigPictureRecoveryCases();return 0;}
if(argc==3&&std::string_view(argv[1])=="--health-observation-timer"&&std::string_view(argv[2])=="--control-extra-startup-read"){
 try{return healthObservationTimerCase(2);}catch(const std::exception& error){std::cerr<<error.what()<<'\n';return 1;}
}
if(argc==3&&std::string_view(argv[1])=="--health-observation-fault"&&std::string_view(argv[2])=="--retired-reply"){
 try{return retiredHealthReplyCase();}catch(const std::exception& error){std::cerr<<error.what()<<'\n';return 1;}
}
if(argc==2&&std::string_view(argv[1])=="--rebuild-child-window"){try{return rebuildChildWindowCase();}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
if(argc==1){
 using Json=nlohmann::json;
 constexpr auto unknown="decky-recovery-unconfirmed", acknowledged="decky-recovery-action-acknowledged";
 const Json receipt={{"stage","rebuild-ui-document"},{"ok",true},{"mutated",true},{"uncertain",false},{"reason",unknown}};
 unsigned checked=0,failed=0;
 const auto check=[&](const char* label,const std::string& event,const Json& detail,const char* want){
  const auto logged=ymcc::deckydiag::record(event,detail);
  const bool pass=logged.value("reason",std::string{})==want&&!logged.contains("connected");
  ++checked;if(!pass)++failed;
  std::cout<<"RECOVERY_ACTION_DIAGNOSTIC "<<label<<" "<<(pass?"PASS":"FAIL")<<"\n";
 };
 check("confirmed-page-command","connection-recovery",receipt,acknowledged);
 auto row=receipt;row["stage"]="reopen-bigpicture";
 check("confirmed-big-picture-command","connection-recovery",row,acknowledged);
 row["reason"]="decky-bigpicture-reopened";
 check("specific-receipt-reason","connection-recovery",row,"decky-bigpicture-reopened");
 row=receipt;row["ok"]=false;row["mutated"]=false;row["reason"]="decky-cleanup-account-unconfirmed";
 check("no-effect-refusal","connection-recovery",row,"decky-cleanup-account-unconfirmed");
 row=receipt;row["mutated"]=false;
 check("no-mutation","connection-recovery",row,unknown);
 row=receipt;row["uncertain"]=true;
 check("uncertain-command","connection-recovery",row,unknown);
 row=receipt;row.erase("uncertain");
 check("missing-certainty","connection-recovery",row,unknown);
 row=receipt;row["ok"]="true";row["uncertain"]=0;
 check("nonboolean-receipt","connection-recovery",row,unknown);
 row=receipt;row["stage"]="reconnect";
 check("different-recovery-step","connection-recovery",row,unknown);
 check("different-log-event","runtime",receipt,unknown);
 std::cout<<"RECOVERY_ACTION_DIAGNOSTIC_RESULT "<<checked<<" "<<failed<<"\n";
 using ymcc::steamfailure::Operation;using ymcc::steamfailure::Phase;
 ymcc::steamfailure::FailureContext context;context.phase=Phase::Finished;context.operation=Operation::RebuildDocument;
 const Json waiting={{"ok",false},{"mutated",false},{"reason","decky-cleanup-account-unconfirmed"},
  {"awaitCurrentIdentity",true},{"cleanupNotStarted",true},{"sessionCheck","shared-process-receipt"}};
 const auto traceCheck=[&](const char* label,const Json& detail,bool want,const char* stage=nullptr){
  const auto logged=ymcc::deckydiag::failureRecord(detail,context);
  const bool pass=(want?logged.value("cleanupUnstartedIdentityWait",Json{})==true:!logged.contains("cleanupUnstartedIdentityWait"))&&
   (!stage||logged.value("cleanupAccountStage",Json{})==stage)&&!logged.contains("sessionCheck")&&
   !logged.contains("awaitCurrentIdentity")&&!logged.contains("cleanupNotStarted");
  if(!pass)++failed;
  std::cout<<"RECOVERY_IDENTITY_DIAGNOSTIC "<<label<<" "<<(pass?"PASS":"FAIL")<<"\n";
 };
 traceCheck("page-parent-receipt",waiting,true,"shared-process-receipt");
 context.operation=Operation::ReopenBigPicture;row=waiting;row["sessionCheck"]="shared-process-delegation";
 traceCheck("bpm-parent-delegation",row,true,"shared-process-delegation");
 row["sessionCheck"]="child-account-proof";traceCheck("child-refusal",row,false,"child-account-proof");
 row["sessionCheck"]="parent-account-source";row.erase("cleanupNotStarted");traceCheck("parent-account-missing",row,false,"parent-account-source");
 row["sessionCheck"]="private-value";traceCheck("unknown-stage",row,false);
 row=waiting;row.erase("awaitCurrentIdentity");traceCheck("identity-wait-missing",row,false);
 row=waiting;row.erase("cleanupNotStarted");traceCheck("unstarted-proof-missing",row,false);
 row=waiting;row["cleanupNotStarted"]="true";traceCheck("unstarted-proof-malformed",row,false);
 row=waiting;row["uncertain"]=true;traceCheck("uncertain",row,false);
 row=waiting;row["mutated"]=true;traceCheck("effect-possible",row,false);
 row=waiting;row["ok"]=true;traceCheck("success",row,false);
 row=waiting;row["reason"]="decky-repair-wait";traceCheck("different-reason",row,false);
 context.phase=Phase::Started;traceCheck("nonterminal",waiting,false);
 context.phase=Phase::Finished;context.operation=Operation::Binding;traceCheck("different-operation",waiting,false);
 const Json returnFacts={{"replyReceived",false},{"ownerReturned",false},{"readerReturned",true},
  {"ownerHandles",3u},{"ownerPendingIo",1u},{"jobActiveProcesses",1u},{"ownerStopError",1460u}};
 const Json teardown={{"ok",false},{"mutated",false},{"uncertain",true},
  {"reason","decky-cleanup-worker-cleanup-incomplete"},{"cleanupWorkerReturn",returnFacts}};
 const auto returnCheck=[&](const char* label,const Json& detail,bool want){
  const auto logged=ymcc::deckydiag::failureRecord(detail,context);
  const bool pass=logged.value("cleanupWorkerReturn",Json{})==(want?returnFacts:Json{})&&
   logged.value("reason",Json{})==detail.at("reason");
  if(!pass)++failed;
  std::cout<<"RECOVERY_CLEANUP_RETURN_DIAGNOSTIC "<<label<<" "<<(pass?"PASS":"FAIL")<<"\n";
 };
 context.operation=Operation::ReopenBigPicture;
 returnCheck("big-picture-parent-return",teardown,true);
 context.operation=Operation::RebuildDocument;
 row=teardown;row["cleanupWorkerReturn"]["rawPipeData"]="must-not-log";
 returnCheck("rebuild-parent-allowlist",row,true);
 row=teardown;row["cleanupWorkerReturn"]["readerReturned"]=1;
 returnCheck("malformed-boolean",row,false);
 row=teardown;row["cleanupWorkerReturn"]["ownerPendingIo"]=0x100000000ull;
 returnCheck("out-of-range-counter",row,false);
 row=teardown;row["cleanupWorkerReturn"].erase("ownerStopError");
 returnCheck("no-partial-return-facts",row,false);
 row=teardown;row["reason"]="decky-cleanup-worker-read-failed";
 returnCheck("non-return-failure",row,false);
 row=teardown;row["uncertain"]=false;
 returnCheck("not-uncertain",row,false);
 context.phase=Phase::Started;returnCheck("nonterminal-return",teardown,false);
 context.phase=Phase::Finished;context.operation=Operation::Binding;returnCheck("unrelated-operation",teardown,false);
 if(failed)return 1;
}
// Same original cases; the extra memory argument never selects the default parent.
if(argc==3&&(std::string_view(argv[2]).starts_with("--optional-log-memory=")||std::string_view(argv[2])=="--health-reason-memory")){
 const std::string_view selection=argv[1],parameter=argv[2];
 if(selection!="--health-observation-fault"&&selection!="--health-observation-timer")return 2;
 if(parameter!="--optional-log-memory=unavailable"&&parameter!="--optional-log-memory=returned"&&parameter!="--health-reason-memory")return 2;
#ifndef YMCC_DECKY_HEALTH_REPORT_MEMORY_FIXTURE
 std::cerr<<"Explicit health report allocation fixture build required"<<std::endl;return 64;
#else
 healthReportMemoryProbe::target=parameter=="--optional-log-memory=returned"?2u:1u;
 healthReportMemoryProbe::reasonBuffer=parameter=="--health-reason-memory";
 DWORD beforeHandles=0,afterHandles=0;if(!GetProcessHandleCount(GetCurrentProcess(),&beforeHandles))return 2;
 int result=0;try{result=selection=="--health-observation-timer"?healthObservationTimerCase():healthObservationFaultCase();}catch(const std::exception& error){std::cerr<<error.what()<<std::endl;return 1;}
 if(!GetProcessHandleCount(GetCurrentProcess(),&afterHandles))return 2;
 const nlohmann::json fault={{"edge",healthReportMemoryProbe::target.load()},{"reasonBufferTarget",healthReportMemoryProbe::reasonBuffer.load()},{"hits",healthReportMemoryProbe::hits.load()},{"failures",ymcc::deckybinding::fixture::constructionprobe::failures.load()},
  {"bytes",ymcc::deckybinding::fixture::constructionprobe::failedBytes.load()},{"beforeHandles",beforeHandles},{"afterHandles",afterHandles},{"originalCasePassed",result==0},{"realSteamActions",0}};
 std::cout<<"HEALTH_REPORT_MEMORY_EVIDENCE "<<fault.dump()<<std::endl;return result==0&&beforeHandles==afterHandles?0:1;
#endif
}

#ifdef YMCC_DECKY_BUDGET_SOURCE
if(argc==2&&std::string(argv[1])=="--budget-final-readback-only"){try{return recoveryBudgetReservationCase(true);}catch(const std::exception& error){std::cerr<<error.what()<<"\n";return 1;}}
if(argc==2&&std::string(argv[1])=="--budget-reservation"){try{return recoveryBudgetReservationCase();}catch(const std::exception& error){std::cerr<<error.what()<<"\n";return 1;}}
#endif
if(argc==2&&std::string(argv[1])=="--health-observation-timer"){try{return healthObservationTimerCase();}catch(const std::exception& error){std::cerr<<error.what()<<"\n";return 1;}}if(argc==2&&std::string(argv[1])=="--health-observation-fault"){try{return healthObservationFaultCase();}catch(const std::exception& error){std::cerr<<error.what()<<"\n";return 1;}}if(argc!=1){std::cerr<<"Unknown recovery selftest selection\n";return 2;}using ymcc::deckysidebar::ConnectionRetryWindow;
 try{
  if(const int result=rebuildChildWindowCase())return result;
  if(const int result=retainedLoaderHandoffCases())return result;
  busyCommandRecoveryCase();pageAttemptCooldownCase();
 }catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}
 assert(ymcc::deckysidebar::recoverableWatchFailure("mirror-bootstrap-async-error"));assert(ymcc::deckysidebar::recoverableWatchFailure("mirror-bootstrap-deadline"));
 assert(ymcc::deckysidebar::recoverableWatchFailure("mirror-bootstrap-ws-closed"));assert(ymcc::deckysidebar::recoverableWatchFailure("mirror-bootstrap-ws-receive-failed"));assert(!ymcc::deckysidebar::recoverableWatchFailure("mirror-bootstrap-ws-invalid"));
 assert(!ymcc::deckysidebar::recoverableWatchFailure("mirror-bootstrap-owner-mismatch"));assert(!ymcc::deckysidebar::recoverableWatchFailure("mirror-bootstrap-readback-failed"));assert(!ymcc::deckysidebar::recoverableWatchFailure("mirror-bootstrap-canceled"));
 ConnectionRetryWindow window;assert(window.timeout(100)==INFINITE);
 ULONGLONG now=100;constexpr DWORD delays[]{250,1000,3000,10000,30000,30000,30000,30000};
 for(auto delay:delays){window.begin(now);assert(window.timeout(now)==delay);window.begin(now+10);assert(window.timeout(now)==delay);assert(!window.take(now+delay-1));assert(window.take(now+delay));assert(window.timeout(now+delay)==INFINITE);now+=delay;}
 window.begin(now);window.cancel();assert(window.timeout(now)==INFINITE);window.begin(now);assert(window.timeout(now)==30000);window.reset();window.begin(now);assert(window.timeout(now)==250);window.reset();assert(window.timeout(now)==INFINITE);
 using Fallback=ymcc::deckysidebar::ConnectionRecoveryWindow;using Action=Fallback::Action;
 const ymcc::deckysidebar::ConnectionHealth missing{true,false,"unknown-future-error",false,"steam-a:account-a:ready1"};
 Fallback ladder;now=100;
 assert(ladder.observe(now,missing)==Action::reconnect);
 for(unsigned i=0;i<10000;++i)assert(ladder.observe(now+1,missing)==Action::none);
 assert(ladder.timeout(now+1)==4999&&ladder.remaining(now+1)==6999);
 assert(ladder.observe(now+6999,missing)==Action::none);
 assert(ladder.observe(now+7000,missing)==Action::recycle);
 ladder.started(Action::recycle,now+7100); // Actual child creation, not the earlier restart request.
 ladder.started(Action::recycle,now+9000); // Duplicate receipt cannot refund20s.
 assert(ladder.observe(now+27099,missing)==Action::none);
 assert(ladder.observe(now+27100,missing)==Action::rebuild);
 ladder.started(Action::rebuild,now+27300); // Actual positive dispatch receipt.
 assert(ladder.observe(now+47299,missing)==Action::none);
 assert(ladder.observe(now+47300,missing)==Action::reopen);
 ladder.failed(Action::reopen,now+47301);
 assert(ladder.observe(now+47301,missing)==Action::exhausted);
 assert(ladder.observe(now+999999,missing)==Action::none); // No whole-Steam or second visible restart.
 assert(ladder.observe(now+1000000,{true,true,"actual-three-channel-ready",false,missing.identity})==Action::recovered);
 assert(ladder.remaining(now+1000000)==0&&ladder.stageBudget()==0);
 assert(ladder.observe(now+1000001,missing)==Action::reconnect);
 Fallback failed;assert(failed.observe(now,missing)==Action::reconnect);
 failed.failed(Action::reconnect,now+1);assert(failed.observe(now+1,missing)==Action::recycle);
 failed.failed(Action::reconnect,now+2);assert(failed.observe(now+2,missing)==Action::none); // Late old-stage failure.
 failed.failed(Action::recycle,now+3);assert(failed.observe(now+3,missing)==Action::rebuild); // No owned service skips dead wait.
 failed.failed(Action::rebuild,now+4);assert(failed.observe(now+4,missing)==Action::reopen);
 assert(failed.attempts()==4);
 auto officialOnly=missing;officialOnly.transportConnected=true;
 Fallback backend;assert(backend.observe(now,officialOnly)==Action::recycle); // Rebinding a healthy mirror cannot fix dead official WS.
 Fallback pendingAfterIdle;assert(pendingAfterIdle.observe(now,{false,false,"session-initializing"})==Action::none);
 assert(pendingAfterIdle.timeout(now)==30000);auto initialPending=missing;initialPending.paused=true;
 assert(pendingAfterIdle.observe(now+1,initialPending)==Action::none&&pendingAfterIdle.timeout(now+1)==5000); // Idle30s cannot hide newly pending proof.
 Fallback reusedHealth;
 auto healthy=missing;healthy.connected=true;
 assert(reusedHealth.observe(now,healthy)==Action::none&&reusedHealth.timeout(now)==Fallback::intervalMs);
 const auto readAt=now-1000,publicationDue=readAt+Fallback::intervalMs;
 healthy.healthyReadDue=publicationDue;
 for(ULONGLONG hint=now+1;hint<=now+100;++hint)
  assert(reusedHealth.observe(hint,healthy)==Action::none&&reusedHealth.timeout(hint)==publicationDue-hint);
 healthy.healthyReadDue=now+10+Fallback::intervalMs;
 assert(reusedHealth.observe(now+200,healthy)==Action::none&&reusedHealth.timeout(now+200)==publicationDue-now-200);
 assert(reusedHealth.timeout(publicationDue)==0);
 assert(reusedHealth.observe(publicationDue,healthy)==Action::none&&reusedHealth.timeout(publicationDue)==healthy.healthyReadDue-publicationDue);
 Fallback paused;assert(paused.observe(now,missing)==Action::reconnect);
 auto pending=missing;pending.required=false;pending.paused=true;
 assert(paused.observe(now+20000,pending)==Action::none&&paused.timeout(now+20000)>0);
 assert(paused.observe(now+20001,missing)==Action::recycle&&paused.attempts()==2);
 auto nextReady=missing;nextReady.identity="steam-a:account-a:ready2";
 assert(paused.observe(now+20002,nextReady)==Action::reconnect&&paused.attempts()==1);
 assert(paused.observe(now+20003,{false,false,"off"})==Action::stopped);
 Fallback stall;assert(stall.observe(now,missing)==Action::reconnect);
 assert(stall.observe(now+86400000,missing)==Action::recycle&&stall.attempts()==2);
 assert(stall.observe(now+86400001,missing)==Action::none); // One next step, no catch-up burst.
 Fallback cold;auto firstBoot=missing;firstBoot.coldLoaderStarted=now;
 assert(cold.observe(now+1000,firstBoot)==Action::reconnect);
 assert(!cold.serviceStarted(now+10000));cold.started(Action::reconnect,now+11000);
 assert(cold.observe(now+36999,firstBoot)==Action::none&&cold.remaining(now+36999)==1);
 assert(cold.observe(now+37000,firstBoot)==Action::recycle); // Initial31.371s cold case survives, deadline is not refilled.
 // Recorded transport-only samples; backend/hooks are independent inert ports
 // assumed already healthy here, NOT inferred from historical mirror records.
 // Calibration episodes SHA256: 884252b4137d2ef10f7c251ed2cc60bb69672da80120d202902425ee3bbe1456
 constexpr DWORD recordedRebindMs[]{32,30,910,107,121,66,123,26,34,73,27,94,116,54,1064,351,1303,56,90,77,3645,749,650,95,828,4065087,4432,264,1286,121,167,125,78,132,140,141,148,98,108,77,187,109,3688,109,1127,3658,122,151,385,174,5106,2421,2009,1406,123,231,155,122,218,92,2323,203,2737,1707,95,1799,4987,3985,4369,3198,2832,85,2364,4083,2509,3743,2866,107,1862,1315,2446,4682,105,2994,4075,4665,4763,2128,2182,2465,1336,184,4682,2434,123,260,114,3270,96,2937,2932,4270,106,122,2974,2433,4981,1262,2321,4959,2530,3270,4113,4740,4748,3761,1582,2067,2843,2632,2574,4674,184,4343,92,172,121,388,4628,4399,4077,90,89,579,1964,525,152,513,3739,5043,1109,593,82,2518,4131,1042,592,959,4613,4613,91,2295,1131,2519,124,201,3447,4995,4932,4034,1193,1824,1596,5128,1470,116,5008,2635,770,4698,4256,1916,92,3345,1118,2469,2164,229,82,1100,609,327,73,483,1770,91,84,121,108,124};
 constexpr DWORD recordedWakeMs[]{172,19,20,27,25,34,26,1924,1066,1333,843,1247,698,68,143,119,208,1916,166,1941,194,1730,1255,1656,273,1942,160,1926,259,1610,130,87,940,171,1693,2804,1813,1303,719,1944,1988,1753,1913,1994,1603,1024};
 constexpr DWORD recordedColdMs[]{30946,16195,31371,1625,16498,27440,29780,1015949,4323,2330,2387,8515,438,29,3,2681,7911,5686,539,3515,2309,2448,8673,2129,2271,2193,2122,2343,2957,2369,3050,2911,2855,2913,2274,7660,7281,2764,2485,2338,2913,2182,2293,2367,2300,7799,2713,2473,3054,2292,2412,3950,3164,2565,2261,2213,2302,1573,3527,3451,3497,2429,2376,2263,2848,2121,2492,2393,2145,3589,3931,97,2037,16,2,2050,2802,1944,1873,2099,1952,8180,4546,7711,7164,5481,8242,4301,6070,5052,4650,3898,1964,14191,13765,12020,11671,2311,13398,2614,3623,4494,3609,2857,2568,2127,2316,3800,1950,2338,3125,7474,2458,2640,3705,2957,1960,2968,2770,6876,2196,5412,4591,4828,3319,4402,4017,3998,3433,3853,2838,5551,4915,2617,2169,4779,2986,4157,2968,5037,2980,3206,2659,2169,3054,2199,3276,3360,3051,1960,4435,2000,3860,3641,6331,5505,5919,2188,2847,3730,3282,2352,4250,2356,2857,4840,4259,3236,3067,3183,4318,3063,2169,4412,2854,3793,2730,2911,4949,2600,5216,5720,3279,3294,2745,2774,3418,1969,3495,2637,2507,2630,2838,2848,2938,3031,3145,2684,2916,2981,2017,2139,7148,3469,3732,4321,2661,2281,3545,2441,2638,2636,3345,2691,2052,2104,2250,4349,2366,1858,2101,2077,4120,4561,12619,13099,2425,2355,4723,12018};
 constexpr DWORD recordedContextMs[]{13777,13707};
 unsigned historicalTimely=0,historicalLate=0;
 for(const auto elapsed:recordedRebindMs){Fallback trial;assert(trial.observe(now,missing)==Action::reconnect);
   if(elapsed<=Fallback::transportGraceMs){assert(trial.observe(now+elapsed-1,missing)==Action::none);assert(trial.observe(now+elapsed,{true,true,"fixture-ui-healthy-and-recorded-mirror"})==Action::recovered);++historicalTimely;}
   else {assert(trial.observe(now+Fallback::transportGraceMs,missing)==Action::recycle);++historicalLate;}}
 assert(historicalTimely==189&&historicalLate==1);
 for(const auto elapsed:recordedWakeMs){Fallback trial;assert(trial.observe(now,missing)==Action::reconnect);
   assert(trial.observe(now+elapsed-1,missing)==Action::none);assert(trial.observe(now+elapsed,{true,true,"fixture-ui-healthy-and-recorded-mirror"})==Action::recovered);}
 for(const auto elapsed:recordedColdMs){Fallback trial;auto h=missing;h.coldLoaderStarted=now;assert(trial.observe(now,h)==Action::reconnect);
   if(elapsed<Fallback::coldStartGraceMs){assert(trial.observe(now+elapsed-1,h)==Action::none);assert(trial.observe(now+elapsed,{true,true,"fixture-ui-healthy-and-recorded-mirror"})==Action::recovered);}
   else assert(trial.observe(now+Fallback::coldStartGraceMs,h)==Action::recycle);}
 for(const auto elapsed:recordedContextMs){Fallback trial;assert(trial.observe(now,missing)==Action::reconnect);trial.failed(Action::reconnect,now+1);assert(trial.observe(now+1,missing)==Action::recycle);
   trial.failed(Action::recycle,now+2);assert(trial.observe(now+2,missing)==Action::rebuild);trial.started(Action::rebuild,now+3);
   assert(trial.observe(now+3+elapsed-1,missing)==Action::none);assert(trial.observe(now+3+elapsed,{true,true,"fixture-ui-healthy-and-recorded-mirror"})==Action::recovered);}
 std::cout<<"Historical timing samples: rebind190 (189 timely/1 late kept), wake46, token-verified cold230, context2; transport-only evidence, inert UI ports\n";
 // OP3 2026-11-05: repeated proven elevated-shell refusal must park the
 // generic UI ladder, while ordinary outages retain all existing stages above.
 using Policy=ymcc::deckysidebar::LaunchPolicyStop;Policy policy;unsigned probes=0;
 assert(!policy.failed("create-process",ERROR_ACCESS_DENIED,100));
 assert(!policy.failed("shell-token-elevated",ERROR_INVALID_PARAMETER,100));
 assert(!policy.blocked()&&policy.timeout(100)==INFINITE);
 assert(policy.failed("shell-token-elevated",ERROR_ACCESS_DENIED,100));
 for(unsigned i=0;i<10000;++i){assert(policy.failed("shell-token-elevated",ERROR_ACCESS_DENIED,101));assert(!policy.recheck(101,[&]{++probes;return true;}));}
 assert(probes==0&&policy.timeout(101)==29999); // Storms cannot move the deadline or invoke extra reads.
 assert(!policy.recheck(30100,[&]{++probes;return false;}));assert(probes==1&&policy.blocked());
 assert(!policy.recheck(60100,[&]()->bool{++probes;throw std::runtime_error("unknown token");}));assert(policy.blocked());
 assert(policy.recheck(90100,[&]{++probes;return true;}));assert(probes==3&&!policy.blocked()&&policy.timeout(90100)==INFINITE);
 policy.failed("shell-token-elevated",ERROR_ACCESS_DENIED,90200);policy.reset();assert(!policy.blocked());
 Fallback parked;assert(parked.observe(100,missing)==Action::reconnect);
 assert(parked.observe(101,{false,false,"launch-policy-blocked"})==Action::stopped);
 for(unsigned i=0;i<10000;++i)assert(parked.observe(102+i,{false,false,"launch-policy-blocked"})==Action::none);
 assert(parked.observe(90100,missing)==Action::reconnect); // Environment recovery uses normal authority again.
 std::cout<<"Elevated-shell classification PASS: wrong errors remain recoverable, bounded read-only probes, storms, unknown, restored and explicit reset\n";
 bigPictureRecoveryCases();
 healthObservationFaultCase();
 std::cout<<"Decky outage recovery PASS: capped retry, coalescing, cancel, health reset; no real process IO\n";
}
static void rebuildModePreflightCases(){
 using namespace ymcc::deckyrepair;
 using Phase=ymcc::steamfailure::Phase;
 using Operation=ymcc::steamfailure::Operation;
 const Json good={{"ok",true},{"mode","bigpicture"}};
 const Json busy={{"ok",false},{"mutated",false},{"reason","live-busy"}};
 for(unsigned variant=0;variant<12;++variant){
   auto first=busy,second=good;
   ULONGLONG now=100;
   DWORD firstCost=171, extraWait=0;
   bool live=true, waitReturns=true, retireDuringWait=false, retireBeforeWait=false, retried=false;
   switch(variant){
   case 0:first=good;break;
   case 2:second=busy;break;
   case 3:first["reason"]="steam-account-changed";break;
   case 4:first["reason"]="steam-session-changed";break;
   case 5:first["uncertain"]=true;break;
   case 6:first["mutated"]=true;break;
   case 7:firstCost=3500;break;
   case 8:retireDuringWait=true;break;
   case 9:retireBeforeWait=true;break;
   case 10:extraWait=3500;break;
   case 11:waitReturns=false;break;
   }
   unsigned waits=0;std::vector<DWORD> limits;
   const auto result=readCleanupMode([&](DWORD limit){
       limits.push_back(limit);
       if(limits.size()==1){now+=firstCost;live=!retireBeforeWait;return first;}
       return second;
   },[&]{return live;},[&]{return now;},[&](DWORD wait){
       ++waits;assert(wait==500);now+=wait+extraWait;live=!retireDuringWait;return waitReturns;
   },true,retried);
   const bool retry=variant==1||variant==2;
   const bool waited=retry||variant==8||variant==10||variant==11;
   assert(waits==static_cast<unsigned>(waited)&&retried==retry);
   assert(limits== (retry?std::vector<DWORD>{4000,3329}:std::vector<DWORD>{4000}));
   assert(result==(retry?second:first));
 }
 auto trace=Json{{"ok",false},{"mutated",false},{"uncertain",false},{"reason","decky-cleanup-account-unconfirmed"},
   {"sessionCheck","child-mode-read"},{"cleanupModeReadReason","live-busy"},{"cleanupModeReadRetried",true}};
 ymcc::steamfailure::FailureContext context;context.phase=Phase::Finished;context.operation=Operation::RebuildDocument;
 auto logged=ymcc::deckydiag::failureRecord(trace,context);
 assert(logged.at("cleanupModeReadRetried")==true&&logged.at("cleanupModeReadReason")=="live-busy");
 context.operation=Operation::ReopenBigPicture;
 logged=ymcc::deckydiag::failureRecord(trace,context);
 assert(logged.at("cleanupModeReadRetried")==true&&logged.at("cleanupModeReadReason")=="live-busy");
 context.operation=Operation::Observe;
 assert(!ymcc::deckydiag::failureRecord(trace,context).contains("cleanupModeReadRetried"));
 context.operation=Operation::RebuildDocument;context.phase=Phase::Started;
 logged=ymcc::deckydiag::failureRecord(trace,context);
 assert(!logged.contains("cleanupModeReadRetried")&&!logged.contains("cleanupModeReadReason"));
 context.phase=Phase::Finished;trace["cleanupModeReadReason"]="private-payload";trace["cleanupModeReadRetried"]=1;
 logged=ymcc::deckydiag::failureRecord(trace,context);
 assert(!logged.contains("cleanupModeReadRetried")&&!logged.contains("cleanupModeReadReason"));
 for(bool prior:{false,true}){
   unsigned reads=0,waits=0;bool retried=prior;
   const auto result=readCleanupMode([&](DWORD limit){assert(limit==4000);++reads;return busy;},
       []{return true;},[]{return 100ULL;},[&](DWORD){++waits;return true;},false,retried);
   assert(result==busy&&reads==1&&waits==0&&retried==prior);
 }
 std::cout<<"REBUILD_MODE_PREFLIGHT_PASS cases=12 logControls=5 singleReadControls=2 realSteamActions=0\n";
}
static void connectionWakePowerCases(){
 using namespace ymcc::sleeppower;
 using ymcc::deckysidebar::ConnectionCheckNudge;
 static SharedPowerV1 live;
 const Reader read=+[](SharedPowerV1* out,std::uint32_t bytes){
  if(bytes!=sizeof(live))return 0;
  *out=live;return 1;
 };
 const auto require=[](bool ok,const char* message){if(!ok)throw std::runtime_error(message);};
 for(auto field:{&SharedPowerV1::generation,&SharedPowerV1::suspendSerial,&SharedPowerV1::observedNotificationSequence}){
  live={};live.generation=7;live.suspendSerial=8;live.observedNotificationSequence=9;
  live.flags=kKnown|kHardwareAllowed;live.publicationRevision=10;
  ConnectionCheckNudge queue;
  SharedPowerV1 consumed;
  bool changed=false;
  const auto first=live;
  require(queue.request(1,read,&first,&changed)&&changed,"missing initial wake");
  ++live.publicationRevision;
  require(queue.request(1,read,nullptr,&changed)&&!changed,"duplicate wake on publication only");
  auto stale=queue;
  ++(live.*field);
  require(!stale.take(1,read,consumed),"revoked wake survived power change");
  live.flags|=kNotificationPending;
  require(!queue.request(1,read,nullptr,&changed)&&!changed,"pending power accepted a wake");
  live.flags&=~kNotificationPending;
  require(queue.request(1,read,nullptr,&changed)&&changed,"fresh wake merged into stale request");
  require(!queue.request(1,read,&first,&changed)&&!changed,"late old wake displaced fresh request");
  for(unsigned i=0;i<16;++i)
   require(queue.request(1,read,&live,&changed)&&!changed,"repeated current wake");
  require(queue.take(1,read,consumed)&&samePowerRevocation(consumed,live),"current wake not delivered");
  require(!queue.take(1,read,consumed),"current wake delivered twice");
 }
 std::cout<<"CONNECTION_WAKE_POWER_PASS transitions=3 duplicatesPerTransition=16 realSleep=0\n";
}
static void inGameRecoveryCases(){
 using namespace ymcc::deckysidebar;
 using Action=ConnectionRecoveryWindow::Action;
 static std::uint64_t game=1;
 static unsigned reads=0;
 const auto current=+[]() noexcept {++reads;return game;};
 auto fault=[](bool backend,std::uint64_t pub,ULONGLONG at){
  ConnectionHealth h{true,false,backend?"official-backend-unavailable":"official-hooks-unavailable"};
  h.transportConnected=true;h.identity="session";
  h.officialFault=ConnectionHealth::OfficialFault{"session:power:owner","document",7,pub,at,backend};return h;
 };
 InGameConnectionGuard guard;
 ConnectionRecoveryWindow window;
 unsigned reservations=0;
 auto step=[&](ConnectionHealth h,ULONGLONG now){
  guard.apply(h,current,now);
  return window.observe(now,h,[&](Action){++reservations;return true;});
 };
 // Win5 10:46:00, loaded panel + independently closed store.
 assert(step(fault(true,1,10000),10000)==Action::none&&window.timeout(10000)==30000);
 for(unsigned i=0;i<40;++i)assert(step(fault(true,i+2,10001+i),10001+i)==Action::none);
 assert(!window.episode()&&!reservations);
 game=0;
 assert(step(fault(true,43,40000),40000)==Action::recycle);
 window.noOwnedLoader(40000,false);
 assert(step(fault(true,43,40000),40000)==Action::rebuild&&reservations==1);
 // Win5 10:46:21, a transient hook loss must not kill a live Loader.
 game=1;window={};reservations=0;
 auto miss=fault(false,1,50000);
 assert(step(miss,50000)==Action::none&&window.timeout(50000)==5000);
 assert(step(miss,55000)==Action::none);
 assert(step(fault(false,2,54999),55000)==Action::none);
 auto healthy=ConnectionHealth{true,true,"ok"};healthy.identity="session";
 const auto before=reads;
 assert(step(healthy,55001)==Action::none&&!window.episode()&&reads==before);
 assert(step(fault(false,3,61000),61000)==Action::none);
 for(int change=0;change<4;++change){
  auto next=fault(false,4+change,67000+6000*change);
  next.officialFault->scope="new";
  if(change>=1)next.officialFault->document="replacement";
  if(change>=2)next.officialFault->peer=9;
  if(change>=3)++game;
  assert(step(next,next.officialFault->observedAt)==Action::none);
  miss=next;
 }
 ++miss.officialFault->publication;miss.officialFault->observedAt+=5000;
 assert(step(miss,90000)==Action::recycle&&!reservations);
 window={};
 auto lost=ConnectionHealth{true,false,"authenticated-peer-missing"};lost.identity="session";
 assert(step(lost,91000)==Action::reconnect);
 std::cout<<"IN_GAME_RECOVERY_PASS realGameActions=0 realSteamActions=0\n";
}
static void officialBackendReconnectCases(){
 inGameRecoveryCases();
 connectionWakePowerCases();
 using Backend=ymcc::deckysidebar::OfficialBackendRecoveryWindow;
 using Result=Backend::Observation;
 {
  using Window=ymcc::deckysidebar::ConnectionRecoveryWindow;
  Backend backend;
  Window worker;
  ymcc::deckysidebar::ConnectionHealth health;
  health.paused=true;
  assert(backend.observe("steam","doc",10000,true,false,true,1,10000)==Result::pending);
  health.pausedReadDue=backend.pendingCloseReadDue(10000,10000);
  assert(health.pausedReadDue==17000);
  worker.observe(10000,health);
  assert(worker.timeout(10000)==7000);
  health.pausedReadDue=backend.pendingCloseReadDue(15000,10000);
  worker.observe(15000,health);
  assert(worker.timeout(15000)==2000);
  assert(backend.pendingCloseReadDue(15500,14500)==19500);
  // An independent refresh inside grace cannot prove failure. The existing
  // wake at 17s must preserve the 5s read floor, not start another 5s wait.
  auto interleaved=backend;
  auto scheduled=worker;
  auto paused=health;
  assert(interleaved.observe("steam","doc",15500,true,false,true,2,14500)==Result::pending);
  paused.pausedReadDue=interleaved.pendingCloseReadDue(15500,14500);
  scheduled.observe(15500,paused);
  assert(scheduled.timeout(15500)==1500);
  assert(interleaved.observe("steam","doc",17000,true,false,true,2,14500)==Result::awaitingPublication);
  paused.pausedReadDue=14500+Window::evidenceIntervalMs;
  scheduled.observe(17000,paused);
  assert(scheduled.timeout(17000)==2500);
  assert(interleaved.observe("steam","doc",19500,true,false,true,3,16999)==Result::awaitingPublication);
  assert(interleaved.observe("steam","doc",19501,true,false,true,4,19500)==Result::failed);
  auto restored=backend;
  assert(restored.observe("steam","doc",16000,true,true,false,2,16000)==Result::none);
  assert(!restored.pendingCloseReadDue(16000,10000));
  auto replaced=backend;
  assert(replaced.observe("steam","next",16000,true,false,false,2,16000)==Result::none);
  assert(!replaced.pendingCloseReadDue(16000,10000));
  assert(!backend.pendingCloseReadDue(17000,10000));
  assert(backend.observe("steam","doc",17000,true,false,true,1,10000)==Result::awaitingPublication);
  assert(backend.observe("steam","doc",17001,true,false,false,2,17001)==Result::failed);
 }
 // Win5 16:05:39.974: the mirror verified while the official socket kept retrying.
 Backend outage;
 assert(outage.observe("steam","doc",10000,true,false,true,1,10000)==Result::pending);
 assert(outage.observe("steam","doc",10703,true,false,true,2,10703)==Result::pending);
 assert(outage.observe("steam","doc",14988,true,false,true,3,14988)==Result::pending);
 auto recovered=outage;
 assert(recovered.observe("steam","doc",16000,true,true,false,4,16000)==Result::none);
 assert(recovered.observe("steam","doc",19992,true,false,false,5,19992,7)==Result::none);
 // A late delivery, a missing probe and a replacement document cannot prove failure.
 auto delayed=outage;
 assert(delayed.observe("steam","doc",19992,true,false,false,4,16999,7)==Result::awaitingPublication);
 assert(delayed.observe("steam","doc",19993,false,false,false,5,19993)==Result::unconfirmed);
 assert(delayed.observe("steam","new",19994,true,false,false,6,19994,7)==Result::none);
 assert(outage.observe("steam","doc",19992,true,false,false,4,19992,7)==Result::failed);
 assert(outage.observe("steam","doc",20000,true,true,false,5,20000)==Result::none);
}
static void bigPictureRecoveryCases(){
 officialBackendReconnectCases();
 rebuildModePreflightCases();
 using Json=nlohmann::json;ymcc::steamsession::Session session;session.pid=77;session.created=88;session.root=L"C:\\inert";session.account=99;
 const auto ready=[](Json& mode){
   for(const auto* name:{"deckyBackendConnected","deckyHooksInstalled","deckyClientConnected","deckyClientVerified"})mode[name]=true;
 };
 unsigned cycles=0;
 for(const std::string scenario:{"success","close-no-transition","close-rejected","open-no-transition","open-rejected","off-after-close","account-after-close","identity-missing","throws",
      "ready-before-close","ready-after-close","missing-verified-reply","invalid-verified-reply"}){
   ++cycles;std::vector<std::string>sent;unsigned long long tick=100;bool current=true;unsigned reads=0;
   const bool skip=scenario=="ready-before-close";
   const bool success=scenario=="success"||scenario=="ready-after-close"||scenario=="missing-verified-reply"||scenario=="invalid-verified-reply";
   const auto read=[&]()->Json{
     ++reads;
     if(scenario=="throws"&&!sent.empty())throw std::runtime_error("inert");
     std::string mode=sent.empty()?"bigpicture":sent.back();
     if(scenario=="close-no-transition"&&!sent.empty())mode="bigpicture";
     if(scenario=="open-no-transition"&&sent.size()==2)mode="desktop";
     Json result={{"known",true},{"running",true},{"pid",session.pid},{"birth",std::to_string(session.created)},
       {"mode",mode},{"observedAccount",scenario=="account-after-close"&&!sent.empty()?100:99},
       {"deckyAccountWatchAvailable",scenario!="identity-missing"}};
     if(skip||(scenario=="ready-after-close"&&!sent.empty())||scenario=="missing-verified-reply"||scenario=="invalid-verified-reply")ready(result);
     if(scenario=="missing-verified-reply")result.erase("deckyClientVerified");
     if(scenario=="invalid-verified-reply")result["deckyClientVerified"]=1;
     result["modeEpoch"]=sent.size()==2&&scenario=="ready-after-close"?"private-document-2:0":
       sent.size()==2&&scenario=="invalid-verified-reply"?"private-document-1:02":sent.empty()?"private-document-1:1":"private-document-1:2";
     if(sent.size()==2){
       result["deckyBackendState"]=scenario=="success"?"socket-closed":scenario=="ready-after-close"?"socket-open":"private-socket";
       result["deckyFrontendLoaded"]=scenario=="invalid-verified-reply"?Json(1):Json(scenario=="success");
     }
     return result;
   };
   const auto result=ymcc::deckyrepair::bigpicture::run(session,[&]{return current;},read,[&](const std::string& mode){
     sent.push_back(mode);if(scenario=="off-after-close")current=false;
     return !(scenario=="close-rejected"||scenario=="open-rejected"&&mode=="bigpicture");
   },[&]{return tick;},[&]{tick+=500;});
   assert(result.value("ok",false)==success);
   const auto expectedStage=success?"complete":skip||scenario=="identity-missing"?"initial-read":
     scenario=="close-rejected"?"close-submit":scenario=="open-rejected"?"open-submit":
     scenario=="open-no-transition"?"open-readback":"close-readback";
   const auto expectedMode=success?"bigpicture":
     scenario=="identity-missing"||scenario=="account-after-close"||scenario=="throws"?"unknown":
     scenario=="open-rejected"||scenario=="open-no-transition"?"desktop":"bigpicture";
   assert(result.value("launchStage",std::string{})==expectedStage);
   assert(result.value("launchMode",std::string{})==expectedMode);
   const unsigned expectedReads=success?3:scenario=="close-no-transition"?25:
     scenario=="open-no-transition"?50:scenario=="open-rejected"||scenario=="account-after-close"||scenario=="throws"?2:1;
   assert(reads==expectedReads); // Diagnostics add no mode or identity reads.
   auto detail=result;detail["elapsedMs"]=tick-100;detail["token"]="must-not-log";
   const auto logged=ymcc::deckydiag::record("connection-recovery",detail);
   assert(logged.at("launchStage")==result.at("launchStage"));
   assert(logged.at("launchMode")==result.at("launchMode"));
   assert(logged.at("elapsedMs")==tick-100&&!logged.contains("token"));
   ymcc::steamfailure::FailureContext traceContext;
   traceContext.phase=ymcc::steamfailure::Phase::Finished;
   traceContext.operation=ymcc::steamfailure::Operation::ReopenBigPicture;
   auto trace=ymcc::deckydiag::failureRecord(detail,traceContext);
   const auto document=scenario=="ready-after-close"?Json("changed"):
     scenario=="success"||scenario=="missing-verified-reply"?Json("retained"):Json();
   const auto backend=scenario=="success"?Json("socket-closed"):scenario=="ready-after-close"?Json("socket-open"):Json();
   const auto loaded=success&&scenario!="invalid-verified-reply"?Json(scenario=="success"):Json();
   for(const auto* row:{&detail,&trace}){
     assert(row->value("reopenDocument",Json())==document&&row->value("reopenBackendState",Json())==backend&&
            row->value("reopenFrontendLoaded",Json())==loaded);
     assert(row->dump().find("private-")==std::string::npos);
   }
   if(scenario=="success"){
     const auto noReadback=[](const Json& row){return !row.contains("reopenDocument")&&!row.contains("reopenBackendState")&&!row.contains("reopenFrontendLoaded");};
     auto invalid=detail;invalid["reopenDocument"]="private-document";invalid["reopenBackendState"]="private-socket";invalid["reopenFrontendLoaded"]="false";
     assert(noReadback(ymcc::deckydiag::failureRecord(invalid,traceContext)));
     invalid=detail;invalid["uncertain"]=true;
     assert(noReadback(ymcc::deckydiag::failureRecord(invalid,traceContext)));
     traceContext.phase=ymcc::steamfailure::Phase::Started;
     assert(noReadback(ymcc::deckydiag::failureRecord(detail,traceContext)));
     traceContext.phase=ymcc::steamfailure::Phase::Finished;
     traceContext.operation=ymcc::steamfailure::Operation::RebuildDocument;
     assert(noReadback(ymcc::deckydiag::failureRecord(detail,traceContext)));
   }
   if(skip)assert(logged.at("reason")=="decky-bigpicture-already-healthy"&&!result.value("uncertain",true));
   std::cout<<"BigPicture diagnostic "<<scenario<<" "<<expectedStage<<" "<<expectedMode<<" reads="<<reads
            <<" document="<<document.dump()<<" backend="<<backend.dump()<<" frontendLoaded="<<loaded.dump()<<"\n";
   if(skip||scenario=="identity-missing"){assert(sent.empty()&&!result.value("mutated",true));}
   else {assert(result.value("mutated",false));assert(result.value("uncertain",false)==!success);}
   if(success)assert(sent==std::vector<std::string>({"desktop","bigpicture"}));
   assert(sent.size()<=2);if(!sent.empty())assert(sent[0]=="desktop");
   if(sent.size()==2)assert(sent[1]=="bigpicture");
   if(scenario=="off-after-close"||scenario=="account-after-close"||scenario=="close-no-transition")assert(sent.size()==1);
 }
 Json runtime={{"enabled",true},{"pid",0u},{"revision",1},{"phase","waiting-manual-steam"},{"reason","decky-context-already-loaded"}};
 Json args={{"reopenBigPicture",true},{"pid",session.pid},{"birth",std::to_string(session.created)},{"revision",1},{"modeEpoch","doc:1"}};
 assert(ymcc::deckyrepair::requestMatches(args,session,runtime,ymcc::deckyrepair::Origin::ReopenBigPicture));
 assert(!ymcc::deckyrepair::requestMatches(args,session,runtime,ymcc::deckyrepair::Origin::FinalCleanup));
 unsigned reservedCount=0,reopenCount=0,preflightCount=0;bool consent=true;
 Json mode={{"known",true},{"running",true},{"pid",session.pid},{"birth",std::to_string(session.created)},
   {"mode","bigpicture"},{"modeEpoch","doc:1"},{"observedAccount",session.account},{"deckyAccountWatchAvailable",true},
   {"deckyFrontendLoaded",true},{"deckyEmptyFrontend",{{"protocol",1},{"frontendBuildId",std::string(64,'a')},{"loaderVersion","v3.3.1"}}}};
 ymcc::deckyrepair::Dependencies deps;deps.session=[&]{return session;};deps.runtime=[&]{return runtime;};
 deps.mode=deps.freshMode=[&](const auto&){return mode;};deps.installed=[]{return std::string(64,'a');};deps.loader="v3.3.1";
 deps.now=[]{return 100ull;};deps.exiting=[] {return false;};deps.consent=[&](const auto&){return consent;};deps.cleanupAllowed=deps.consent;
 deps.preflight=[&]{++preflightCount;return std::string{};};deps.reserveCleanup=[&](const auto&){++reservedCount;return true;};
 deps.reopenBigPicture=[&](const auto& current){++reopenCount;assert(current());return Json{{"ok",true},{"mutated",true}};};
 ymcc::deckyrepair::ManualRepair repair;
 // The private final-cleanup worker receives a fresh, document-scoped
 // read. A stale marker alone must not authorize another Steam operation.
 {
  using namespace ymcc::deckyrepair;
  const auto original=mode;
  Json cleanup=args;cleanup.erase("reopenBigPicture");cleanup["finalCleanup"]=true;
  for(unsigned i=0;i<10;++i){
   auto local=deps;local.loader="v4.0.0";
   unsigned grants=0,calls=0;
   mode=original;mode.erase("deckyEmptyFrontend");
   mode["deckyBackendProbeGap"]="loader-not-present";
   mode["deckyInterruptedBuild"]=std::string(64,'a');
   switch(i){
    case 1:mode.erase("deckyInterruptedBuild");break;
    case 2:mode["deckyInterruptedBuild"]=std::string(64,'b');break;
    case 3:mode["deckyBackendProbeGap"]="version-unavailable";break;
    case 4:mode["deckyBackendConnected"]=false;break;
    case 5:mode["modeEpoch"]="changed:2";break;
    case 6:mode["observedAccount"]=100;break;
    case 7:mode["deckyFrontendLoaded"]=false;break;
    case 8:local.loader="v3.3.1";break;
    case 9:mode["deckyHooksInstalled"]=true;break;
   }
   assert(target(session,mode,local.installed(),local.loader).is_null());
   local.preflight=[]{return std::string{};};
   local.reserveCleanup=[&](const auto&){++grants;return true;};
   local.dispatch=[&](const auto&,const Json& action,const auto& admit){
    ++calls;assert(admit()&&action.size()==8&&action.at("operation")=="decky.cleanupConnection"&&
     action.at("interruptedDeckyImport")==true&&action.at("cleanupAuthorized")==true&&
     action.at("expectedModeEpoch")=="doc:1"&&action.at("expectedAccount")==session.account);
    return Json{{"ok",true},{"mutated",true}};
   };
   ManualRepair step;
   const auto outcome=step.request(cleanup,local,Origin::FinalCleanup);
   assert(outcome.value("ok",false)==(i==0)&&grants==(i==0)&&calls==(i==0));
  }
  mode=original;
  std::cout<<"Interrupted import: 1 scoped cleanup and 9 refusal cases passed"<<std::endl;
 }
 const auto notReady=mode;
 ready(mode);
 const auto healthy=repair.request(args,deps,ymcc::deckyrepair::Origin::ReopenBigPicture);
 assert(healthy.at("ok")==false&&healthy.at("mutated")==false&&healthy.at("cleanupNotStarted")==true&&healthy.at("reason")=="decky-bigpicture-already-healthy");
 assert(reservedCount==0&&reopenCount==0&&preflightCount==0);
 std::cout<<"BigPicture ready-before-reservation PASS: no preflight, reservation or command\n";
 mode=notReady;
 assert(repair.request(args,deps,ymcc::deckyrepair::Origin::ReopenBigPicture).value("ok",false));
 assert(reservedCount==1&&reopenCount==1&&preflightCount==2); // One admission recheck, no hashing in mode waits.
 assert(!repair.request(args,deps,ymcc::deckyrepair::Origin::ReopenBigPicture).value("ok",false));
 assert(reservedCount==1&&reopenCount==1);
 // Original higher-tier consumer: a dead/missing old plugin must not stop
 // the native close/open route before its first mode command.
 const auto goodMode=mode;
 unsigned missingResidueCycles=0,refusedInvalidModes=0;
 for(unsigned variant=0;variant<3;++variant){
   mode=goodMode;mode.erase("deckyEmptyFrontend");mode.erase("deckyUpdateResidue");
   if(variant==1)mode["deckyFrontendLoaded"]=false;
   if(variant==2)mode["deckyUpdateResidue"]={{"loaderVersion","unavailable"}};
   unsigned reservations=0;std::vector<std::string> commands;unsigned long long manualRouteTick=100;
   deps.reserveCleanup=[&](const auto&){++reservations;return true;};
   deps.reopenBigPicture=[&](const auto& current){
     return ymcc::deckyrepair::bigpicture::run(session,current,[&]{auto observed=mode;
       if(!commands.empty())observed["mode"]=commands.back();return observed;},
       [&](const std::string& value){commands.push_back(value);return true;},[&]{return manualRouteTick;},[&]{manualRouteTick+=500;});
   };
   ymcc::deckyrepair::ManualRepair high;
   const auto reopened=high.request(args,deps,ymcc::deckyrepair::Origin::ReopenBigPicture);
   assert(reopened.value("ok",false)&&reopened.value("reason",std::string{})=="decky-bigpicture-reopened");
   assert(reservations==1&&commands==std::vector<std::string>({"desktop","bigpicture"}));
   assert(!high.request(args,deps,ymcc::deckyrepair::Origin::ReopenBigPicture).value("ok",true)&&commands.size()==2);
   // The lower JS rebuild still needs its original exact plugin target.
   auto page=args;page.erase("reopenBigPicture");page["finalCleanup"]=true;
   ymcc::deckyrepair::ManualRepair lower;
   const auto blocked=lower.request(page,deps,ymcc::deckyrepair::Origin::FinalCleanup);
   const auto expected=variant==0?"frontend-proof-missing":variant==1?"frontend-not-loaded":"frontend-proof-invalid";
   assert(blocked.value("reason",std::string{})=="decky-repair-context-changed"&&blocked.value("cleanupNotStarted",false));
   ymcc::steamfailure::FailureContext denial;
   denial.phase=ymcc::steamfailure::Phase::Finished;
   denial.operation=ymcc::steamfailure::Operation::RebuildDocument;
   const auto logged=ymcc::deckydiag::failureRecord(blocked,denial);
   assert(logged.value("cleanupTargetGap",std::string{})==expected);
   if(variant==0){
     auto invalid=blocked;invalid["cleanupTargetGap"]="private-untrusted-target";
     assert(!ymcc::deckydiag::failureRecord(invalid,denial).contains("cleanupTargetGap"));
     invalid=blocked;invalid["uncertain"]=true;
     assert(!ymcc::deckydiag::failureRecord(invalid,denial).contains("cleanupTargetGap"));
     denial.operation=ymcc::steamfailure::Operation::ReopenBigPicture;
     assert(!ymcc::deckydiag::failureRecord(blocked,denial).contains("cleanupTargetGap"));
     denial.operation=ymcc::steamfailure::Operation::RebuildDocument;
     denial.phase=ymcc::steamfailure::Phase::Started;
     assert(!ymcc::deckydiag::failureRecord(blocked,denial).contains("cleanupTargetGap"));
     denial.phase=ymcc::steamfailure::Phase::Finished;
     mode["deckyEmptyFrontend"]=goodMode.at("deckyEmptyFrontend");
     mode["deckyEmptyFrontend"]["loaderVersion"]="v3.4.0";
     const auto newer=lower.request(page,deps,ymcc::deckyrepair::Origin::FinalCleanup);
     assert(ymcc::deckydiag::failureRecord(newer,denial).value("cleanupTargetGap",std::string{})=="loader-version-incompatible");
     mode["deckyEmptyFrontend"]["loaderVersion"]="v3.3.1";
     mode["pid"]=session.pid+1;
     const auto foreign=lower.request(page,deps,ymcc::deckyrepair::Origin::FinalCleanup);
     assert(ymcc::deckydiag::failureRecord(foreign,denial).value("cleanupTargetGap",std::string{})=="document-unconfirmed");
     mode=goodMode;mode.erase("deckyFrontendLoaded");
     const auto unknown=lower.request(page,deps,ymcc::deckyrepair::Origin::FinalCleanup);
     assert(ymcc::deckydiag::failureRecord(unknown,denial).value("cleanupTargetGap",std::string{})=="frontend-status-unavailable");
   }
   assert(reservations==1&&commands.size()==2);++missingResidueCycles;
 }
 for(unsigned variant=0;variant<6;++variant){
   mode=goodMode;mode.erase("deckyEmptyFrontend");mode.erase("deckyUpdateResidue");
   if(variant==0)mode["mode"]="desktop";
   if(variant==1)mode["pid"]=session.pid+1;
   if(variant==2)mode["birth"]=std::to_string(session.created+1);
   if(variant==3)mode["deckyAccountWatchAvailable"]=false;
   if(variant==4)mode["modeEpoch"]="different-document:1";
   if(variant==5)mode["known"]=false;
   unsigned reservations=0,commands=0;
   deps.reserveCleanup=[&](const auto&){++reservations;return true;};
   deps.reopenBigPicture=[&](const auto&){++commands;return Json{{"ok",true},{"mutated",true}};};
   ymcc::deckyrepair::ManualRepair refused;
   assert(!refused.request(args,deps,ymcc::deckyrepair::Origin::ReopenBigPicture).value("ok",true));
   assert(reservations==0&&commands==0);++refusedInvalidModes;
 }
 mode=goodMode;
 std::cout<<"Missing plugin BPM entry: recovered="<<missingResidueCycles<<" invalidRefused="<<refusedInvalidModes<<" realSteamActions=0\n";
 // Field 2026-11-12: empty v3.3.1 Loader keeps the old bridge after an upgrade.
 mode=goodMode;mode["deckyEmptyFrontend"]["frontendBuildId"]=std::string(64,'c');
 Json serializedEmptyAction;unsigned emptyReservations=0,emptyDispatches=0;
 deps.reserveCleanup=[&](const auto&){++emptyReservations;return true;};
 deps.dispatch=[&](const auto&,const Json& action,const auto& admit){assert(admit());serializedEmptyAction=action;++emptyDispatches;return Json{{"ok",true},{"mutated",true}};};
 auto emptyArgs=args;emptyArgs.erase("reopenBigPicture");emptyArgs["finalCleanup"]=true;
 ymcc::deckyrepair::ManualRepair emptyRepair;const auto emptyResult=emptyRepair.request(emptyArgs,deps,ymcc::deckyrepair::Origin::FinalCleanup);
 assert(emptyResult.value("ok",false)&&emptyReservations==1&&emptyDispatches==1);
 assert(serializedEmptyAction.at("installedFrontendBuild")==std::string(64,'a')&&serializedEmptyAction.at("expectedFrontendBuild").is_null()&&serializedEmptyAction.at("expectedEmptyBridgeBuild")==std::string(64,'c'));
 std::cout<<"EMPTY_BRIDGE_ACTION "<<serializedEmptyAction.dump()<<"\n";
 mode=goodMode;
 Json reserved={{"schemaVersion",1},{"steamSession",ymcc::deckyupdate::ticket(session)}};
 Json document={{"deckyBigPictureRecovery",reserved}};
 assert(!ymcc::deckyrepair::cleanupDocumentAvailable(document,session,{},"deckyBigPictureRecovery"));
 assert(ymcc::deckyrepair::cleanupDocumentAvailable(document,session)); // Independent lower-tier fuse.
 std::cout<<"Observed Big Picture cycle PASS: "<<cycles<<" bounded scenarios; no Steam/OS mode commands\n";
}
