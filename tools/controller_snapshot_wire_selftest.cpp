#define NOMINMAX
#include <windows.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <functional>
#include <iostream>
#include <limits>
#include <malloc.h>
#include <memory>
#include <new>
#include <optional>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>
#include "json.hpp"
#include "sleep_power_state.h"
using json=nlohmann::json;
static thread_local bool trackAlloc=false;
static thread_local uint64_t allocationRequests=0,allocationBytes=0;
static void allocated(size_t n){if(trackAlloc){++allocationRequests;allocationBytes+=n;}}
void* operator new(size_t n){void* p=std::malloc(n?n:1);if(!p)throw std::bad_alloc();allocated(n);return p;}
void* operator new[](size_t n){return ::operator new(n);}
void operator delete(void* p)noexcept{std::free(p);}
void operator delete[](void* p)noexcept{std::free(p);}
void operator delete(void* p,size_t)noexcept{std::free(p);}
void operator delete[](void* p,size_t)noexcept{std::free(p);}
void* operator new(size_t n,std::align_val_t a){void* p=_aligned_malloc(n?n:1,static_cast<size_t>(a));if(!p)throw std::bad_alloc();allocated(n);return p;}
void* operator new[](size_t n,std::align_val_t a){return ::operator new(n,a);}
void operator delete(void* p,std::align_val_t)noexcept{_aligned_free(p);}
void operator delete[](void* p,std::align_val_t)noexcept{_aligned_free(p);}
void operator delete(void* p,size_t,std::align_val_t)noexcept{_aligned_free(p);}
void operator delete[](void* p,size_t,std::align_val_t)noexcept{_aligned_free(p);}
#ifndef YMCC_F5_FOCUSED
#include "baseline.inc"
#include "candidate.inc"
#include "measured.inc"
struct Trace{
 std::vector<std::pair<int,std::wstring>> posts;
 std::vector<int> resolutions;
 std::vector<std::string> scopes,feedback,diagnostics;
 unsigned gates=0,conversions=0,dumps=0,postCalls=0;
 uint64_t owned=0,checks=0,failures=0;
 std::string error;
};
static bool controllerCopyElisionOnly=false;
static size_t checks=0,cases=0;
static std::vector<std::string> failures;
static void check(bool yes,const std::string& label){++checks;if(!yes&&failures.size()<200)failures.push_back(label);}
static Trace emit(bool useCandidate,const std::string& ev,const json& data){
 Trace t;
 try{if(useCandidate){
#ifdef YMCC_CONTROLLER_OWNED_ENVELOPE
 if(ev=="gamepad.state")candidate::ipc_emit_owned_gamepad_state(data);else
#endif
 if(ev=="gyro.telemetry")candidate::ipc_emit_owned_gyro_telemetry(ev,data);else candidate::ipc_emit(ev,data);}else{if(ev=="gyro.telemetry")baseline::ipc_emit_owned_gyro_telemetry(ev,data);else baseline::ipc_emit(ev,data);}}
 catch(const json::exception& e){t.error=std::to_string(e.id)+":"+e.what();}
 catch(const std::exception& e){t.error=e.what();}
 if(useCandidate){t.posts=candidate::posts;t.resolutions=candidate::resolutions;t.scopes=candidate::scopeEvents;t.feedback=candidate::feedbackEvents;t.diagnostics=candidate::diagnosticEvents;t.gates=candidate::gateCalls;t.conversions=candidate::conversions;t.dumps=candidate::deliveryDumps;t.postCalls=candidate::postCalls;t.owned=candidate::g_c17aOwnedEvents.load();t.checks=candidate::g_c17aParityChecks.load();t.failures=candidate::g_c17aParityFailures.load();}
 else{t.posts=baseline::posts;t.resolutions=baseline::resolutions;t.scopes=baseline::scopeEvents;t.feedback=baseline::feedbackEvents;t.diagnostics=baseline::diagnosticEvents;t.gates=baseline::gateCalls;t.conversions=baseline::conversions;t.dumps=baseline::deliveryDumps;t.postCalls=baseline::postCalls;t.owned=baseline::g_c17aOwnedEvents.load();t.checks=baseline::g_c17aParityChecks.load();t.failures=baseline::g_c17aParityFailures.load();}
 return t;
}
static void compare(const std::string& ev,const json& data,int targets,bool logging,bool deadOnly=false,unsigned mask=16,int postThrow=-1,bool failedHresult=false,int wideFailure=-1){
 ++cases;baseline::reset(targets,logging,deadOnly);candidate::reset(targets,logging,deadOnly);
 baseline::throwAtPost=postThrow;candidate::throwAtPost=postThrow;
 baseline::failConversionAt=wideFailure;candidate::failConversionAt=wideFailure;
 if(mask<16){baseline::scriptedGate=candidate::scriptedGate=true;baseline::gateMask=candidate::gateMask=mask;}
 if(failedHresult&&targets>0){baseline::g_view->result=E_FAIL;candidate::g_view->result=E_FAIL;}
 const auto before=data;
 const auto a=emit(false,ev,data),b=emit(true,ev,data);
 check(a.posts==b.posts,wideFailure<0?"receiver-wire-order/freshness":"conversion-failure-retry");check(a.resolutions==b.resolutions,"live-target-resolution-order");
 check(a.scopes==b.scopes&&a.feedback==b.feedback&&a.diagnostics==b.diagnostics,"observers-and-other-events");
 check(a.error==b.error,"error-point");check(a.gates==b.gates&&a.owned==b.owned&&a.checks==b.checks&&a.failures==b.failures,"diagnostic-gates-and-counters");
 check(a.postCalls==b.postCalls,"delivery-attempt-count");check(data==before,"caller-payload-preserved");
 if((ev=="gamepad.state"||ev=="gyro.telemetry")&&postThrow<0&&wideFailure<0&&b.error.empty()){
  check(b.conversions==(b.posts.empty()?0u:1u),"one-conversion-per-event");check(b.dumps==(b.posts.empty()?0u:1u),"one-delivery-serialization-per-event");
 }else if(ev!="gamepad.state"&&ev!="gyro.telemetry"){
#ifdef YMCC_GENERIC_EVENT_WIRE_REUSE
  if(postThrow<0&&wideFailure<0&&a.error.empty()&&b.error.empty()&&a.diagnostics.empty()&&b.diagnostics.empty()){
   const bool derived=ev=="power.suspending"||ev=="power.resuming"||ev=="power.resumed"||ev=="power.sourceChanged"||ev=="power.acChanged"||ev=="power.schemeChanged";
   const unsigned envelopes=b.posts.empty()?0u:derived?2u:1u;
   check(b.conversions==envelopes&&b.dumps==envelopes,"one-successful-conversion-per-generic-envelope");
  }else check(b.conversions<=a.conversions&&b.dumps<=a.dumps,"failed-generic-conversions-retry-without-extra-work");
#else
  check(a.conversions==b.conversions&&a.dumps==b.dumps,"other-event-work-unchanged");
#endif
 }
}
static json payload(bool wide){
 json j=json::object();j["connected"]=true;j["sequence"]=7u;j["source"]="physical-current";j["axes"]={-0.0,0.125,-0.25,1.0};j["buttons"]=0x1000;
 for(int i=0;i<(wide?32:6);++i)j["field"+std::to_string(i)]={{"value",i},{"name",wide?std::string("手柄状态/☃/")+std::string(24,'x'):std::string("ready")}};
 return j;
}
static double median(std::vector<double> v){std::sort(v.begin(),v.end());return v[v.size()/2];}
static void directEmit(bool c,const std::string& ev,const json& j){if(c){
#ifdef YMCC_CONTROLLER_OWNED_ENVELOPE
 if(ev=="gamepad.state"){candidate_measured::ipc_emit_owned_gamepad_state(j);return;}
#endif
 if(ev=="gyro.telemetry")candidate_measured::ipc_emit_owned_gyro_telemetry(ev,j);else candidate_measured::ipc_emit(ev,j);}else{if(ev=="gyro.telemetry")baseline_measured::ipc_emit_owned_gyro_telemetry(ev,j);else baseline_measured::ipc_emit(ev,j);}}
static json measure(const std::string& ev,const json& j,int targets,bool logging){
 baseline_measured::reset(targets,logging);candidate_measured::reset(targets,logging);baseline_measured::observing=candidate_measured::observing=false;
 std::array<uint64_t,2> requests{},bytes{};
 for(int c=0;c<2;++c){allocationRequests=allocationBytes=0;trackAlloc=true;for(int n=0;n<8;++n)directEmit(c!=0,ev,j);trackAlloc=false;requests[static_cast<size_t>(c)]=allocationRequests/8;bytes[static_cast<size_t>(c)]=allocationBytes/8;}
 for(int n=0;n<16;++n){directEmit(false,ev,j);directEmit(true,ev,j);}
 std::vector<double> oldNs,newNs,ratios,cycleRatios;json pairs=json::array();int faster=0;
 constexpr int iterations=128;
 for(int pair=0;pair<11;++pair){std::array<double,2> times{};std::array<ULONG64,2> cycles{};bool known=true;
  for(int arm=0;arm<2;++arm){const int c=(pair+arm)&1;ULONG64 first=0,last=0;const bool firstOk=QueryThreadCycleTime(GetCurrentThread(),&first)!=FALSE;const auto begin=std::chrono::steady_clock::now();
   for(int n=0;n<iterations;++n)directEmit(c!=0,ev,j);
   const auto end=std::chrono::steady_clock::now();const bool lastOk=QueryThreadCycleTime(GetCurrentThread(),&last)!=FALSE;
   times[static_cast<size_t>(c)]=std::chrono::duration<double,std::nano>(end-begin).count()/iterations;
   if(!firstOk||!lastOk||last<first)known=false;else cycles[static_cast<size_t>(c)]=last-first;
  }
  oldNs.push_back(times[0]);newNs.push_back(times[1]);ratios.push_back(times[1]/times[0]);if(times[1]<times[0])++faster;
  if(known&&cycles[0])cycleRatios.push_back(static_cast<double>(cycles[1])/static_cast<double>(cycles[0]));
  pairs.push_back({{"baselineNs",times[0]},{"candidateNs",times[1]},{"cyclesKnown",known},{"baselineCycles",cycles[0]},{"candidateCycles",cycles[1]}});
 }
 const double ratio=median(ratios),a=median(oldNs),b=median(newNs);const bool hot=(ev=="gamepad.state"||(!controllerCopyElisionOnly&&ev=="gyro.telemetry"))&&targets>1;
 const bool alloc=hot?(requests[1]<requests[0]&&bytes[1]<bytes[0]):(requests[1]<=requests[0]&&bytes[1]<=bytes[0]);
 const bool timing=hot?(ratio<=.95&&faster>=9&&cycleRatios.size()==11&&median(cycleRatios)<=.95):((ratio<=1.05)||(b-a<=100));
 return {{"event",ev},{"targets",targets},{"logging",logging},{"baselineMedianNs",a},{"candidateMedianNs",b},{"pairedMedianRatio",ratio},{"pairedMedianCycleRatio",cycleRatios.empty()?json(nullptr):json(median(cycleRatios))},{"fasterPairs",faster},{"baselineRequests",requests[0]},{"candidateRequests",requests[1]},{"baselineBytes",bytes[0]},{"candidateBytes",bytes[1]},{"hotMultitarget",hot},{"accepted",alloc&&timing},{"pairs",pairs}};
}
static void rvalueParity(){
 for(const auto& ev:{"other.snapshot","power.resumed","power.sourceChanged"})for(bool wide:{false,true})for(int targets:{1,4})for(bool logging:{false,true}){
  const auto data=payload(wide);
#define CHECK_RVALUE(NS) { \
  NS::reset(targets,logging);NS::ipc_emit(ev,data); \
  const auto expectedPosts=NS::posts;const auto expectedScopes=NS::scopeEvents; \
  const auto expectedFeedback=NS::feedbackEvents;const auto expectedDiagnostics=NS::diagnosticEvents; \
  NS::reset(targets,logging);NS::ipc_emit(ev,json(data)); \
  check(NS::posts==expectedPosts&&NS::scopeEvents==expectedScopes&&NS::feedbackEvents==expectedFeedback&&NS::diagnosticEvents==expectedDiagnostics,"owned generic overload preserves borrowed wire and observers"); \
 }
  CHECK_RVALUE(baseline);CHECK_RVALUE(candidate);
  CHECK_RVALUE(baseline_measured);CHECK_RVALUE(candidate_measured);
#undef CHECK_RVALUE
 }
}
#else
namespace ymcc::logging { static void addGamepadIpcFailureAction(json&,const json&,const std::string&){} }
#include "candidate.inc"
static std::vector<std::string> failures;
static unsigned checks=0;
static void check(bool ok,const char* message){++checks;if(!ok)failures.emplace_back(message);}
#endif
#if defined(YMCC_GENERIC_EVENT_WIRE_REUSE) && !defined(YMCC_MEDIA_NOTICE_FOCUSED) && !defined(YMCC_RADIAL_NOTICE_FOCUSED)
static void powerHintReadbackScope(){
 using candidate::PowerLifecycle;
 const auto deliver=[](const char* event,unsigned generation,PowerLifecycle phase,bool readable,
                       uint64_t suspendSerial=4,uint64_t notificationSequence=22,bool pending=false){
  candidate::reset(1,false);
  candidate::fixtureReadbackPower.generation=readable?17u:0u;
  candidate::fixtureReadbackPower.phase=static_cast<uint32_t>(phase);
  candidate::fixtureReadbackPower.flags=ymcc::sleeppower::kKnown|(pending?ymcc::sleeppower::kNotificationPending:0u);
  candidate::fixtureReadbackPower.suspendSerial=4;
  candidate::fixtureReadbackPower.observedNotificationSequence=22;
#ifdef YMCC_POWER_RESUME_READY_WIRE
  if(std::string_view(event)=="power.resume-ready")
   candidate::ipc_emit_power_resume_ready(generation,suspendSerial,notificationSequence,true,5);
  else
#else
  (void)suspendSerial;(void)notificationSequence;
#endif
   candidate::ipc_emit(event,json{{"generation",generation}});
  return json::parse(candidate::posts.at(0).second).at("data");
 };
 const json expected{{"suspendSerial",4},{"notificationSequence",22}};
 for(const auto& [event,phase]:std::array{
   std::pair{"power.suspending",PowerLifecycle::Suspending},std::pair{"power.suspending",PowerLifecycle::Suspended},
    std::pair{"power.resuming",PowerLifecycle::Resuming},std::pair{"power.resumed",PowerLifecycle::Ready},
    std::pair{"power.resume-ready",PowerLifecycle::Ready}}){
  const auto hint=deliver(event,17,phase,true);
  check(hint.value("readbackScope",json{})==expected&&!hint.contains("hardwareWritesAllowed")&&!hint.contains("known")&&!hint.contains("resumeReady"),"matching compatibility phase carries readback scope only");
  check(!deliver(event,16,phase,true).contains("readbackScope"),"retired generation has no readback scope");
  check(!deliver(event,17,phase,false).contains("readbackScope"),"unreadable power has no readback scope");
 }
 check(!deliver("power.suspending",17,PowerLifecycle::Ready,true).contains("readbackScope"),"retired compatibility phase has no readback scope");
  check(!deliver("power.resume-ready",17,PowerLifecycle::Resuming,true).contains("readbackScope"),"uncommitted F5 hint has no readback scope");
#ifdef YMCC_POWER_RESUME_READY_WIRE
 check(!deliver("power.resume-ready",17,PowerLifecycle::Ready,true,3,22).contains("readbackScope"),"old F5 cannot borrow a later same-generation suspend serial");
 check(!deliver("power.resume-ready",17,PowerLifecycle::Ready,true,4,21).contains("readbackScope"),"old F5 cannot borrow a later same-generation notification");
 check(!deliver("power.resume-ready",17,PowerLifecycle::Ready,true,4,22,true).contains("readbackScope"),"pending suspend cannot lend the old F5 a scope");
 const auto ready=[](int targets){
  candidate::reset(targets,false);
  auto& power=candidate::fixtureReadbackPower;
  power.generation=17;power.phase=static_cast<uint32_t>(PowerLifecycle::Ready);
  power.flags=ymcc::sleeppower::kKnown;power.suspendSerial=4;power.observedNotificationSequence=22;
 };
 const auto scopeAt=[](size_t i){return json::parse(candidate::posts.at(i).second).at("data").contains("readbackScope");};
 ready(2);
 candidate::convertHook=[] { candidate::fixtureReadbackPower.flags|=ymcc::sleeppower::kNotificationPending; };
 candidate::ipc_emit_power_resume_ready(17,4,22,true,5);
 check(candidate::posts.size()==2&&!scopeAt(0)&&!scopeAt(1),"F5 revoked during conversion becomes passive for main and child");
 ready(2);
 candidate::postHook=[](int id){if(id==0)++candidate::fixtureReadbackPower.suspendSerial;};
 candidate::ipc_emit_power_resume_ready(17,4,22,true,5);
 check(candidate::posts.size()==2&&scopeAt(0)&&!scopeAt(1),"F5 scope is rechecked after main post before cached wire reaches child");
 ready(2);
 candidate::postHook=[](int id){if(id==0)++candidate::fixtureReadbackPower.publicationRevision;};
 candidate::ipc_emit_power_resume_ready(17,4,22,true,5);
 check(candidate::posts.size()==2&&scopeAt(0)&&scopeAt(1),"revision alone does not revoke the F5 readback scope");
 ready(2);
 candidate::postHook=[](int id){if(id==0)++candidate::fixtureReadyTicket;};
 candidate::ipc_emit_power_resume_ready(17,4,22,true,5);
 check(candidate::posts.size()==2&&scopeAt(0)&&!scopeAt(1),"replaced worker ticket with same shared scope cannot lend F5 authority");
 ready(2);
 candidate::postHook=[](int id){if(id==0)candidate::g_children.clear();};
 candidate::ipc_emit_power_resume_ready(17,4,22,true,5);
 check(candidate::posts.size()==1&&scopeAt(0),"a child retired during the main post never receives the F5 hint");
 ready(2);
 candidate::g_view->result=E_FAIL;
 candidate::ipc_emit_power_resume_ready(17,4,22,true,5);
 check(candidate::posts.size()==2&&scopeAt(0)&&scopeAt(1),"actual COM refusal is not retried via passive F5");
 ready(2);
 candidate::convertHook=[] { candidate::fixtureReadbackPower.flags|=ymcc::sleeppower::kNotificationPending; };
 candidate::ipc_emit("power.resumed",json{{"generation",17}});
 check(candidate::posts.empty(),"retired scoped Ready is not sent or downgraded into a legacy phase event");
 ready(2);
 candidate::fixtureReadbackPower.phase=static_cast<uint32_t>(PowerLifecycle::Resuming);
 candidate::postHook=[](int id){if(id==0)++candidate::fixtureReadbackPower.observedNotificationSequence;};
 candidate::ipc_emit("power.resuming",json{{"generation",17}});
 check(candidate::posts.size()==1&&scopeAt(0),"new notification stops cached primary and pending alias delivery");
 ready(2);
 candidate::postHook=[](int id){if(id==1)++candidate::fixtureReadbackPower.suspendSerial;};
 candidate::ipc_emit("power.resumed",json{{"generation",17}});
 check(candidate::posts.size()==2&&scopeAt(0)&&scopeAt(1),"same-generation suspend after all primary posts suppresses ready alias");
 ready(2);
 candidate::fixtureReadbackPower.phase=static_cast<uint32_t>(PowerLifecycle::Suspending);
 candidate::postHook=[](int id){if(id==0)++candidate::fixtureReadbackPower.publicationRevision;};
 candidate::ipc_emit("power.suspending",json{{"generation",17}});
 check(candidate::posts.size()==4&&scopeAt(0)&&scopeAt(1)&&scopeAt(2)&&scopeAt(3),"diagnostic revision alone preserves primary and pending alias");
 ready(1);
 auto& power=candidate::fixtureReadbackPower;
 power.phase=static_cast<uint32_t>(PowerLifecycle::Suspending);power.flags|=ymcc::sleeppower::kNotificationPending;
 candidate::ipc_emit("power.suspending",json{{"generation",17}});
 check(candidate::posts.size()==2&&scopeAt(0)&&scopeAt(1),"current pending transition still informs renderer through both hints");
 ready(2);
 candidate::g_view->result=E_FAIL;
 candidate::ipc_emit("power.resumed",json{{"generation",17}});
 check(candidate::posts.size()==4&&scopeAt(0)&&scopeAt(1)&&scopeAt(2)&&scopeAt(3),"a COM refusal does not drop the independently emitted Ready alias");
#endif
 check(!deliver("power.sourceChanged",17,PowerLifecycle::Ready,true).contains("readbackScope"),"unrelated power event has no readback scope");
 candidate::reset(1,false);
}
#endif
#ifdef YMCC_F5_FOCUSED
#ifdef YMCC_MEDIA_NOTICE_FOCUSED
static void mediaNoticeBoundaries(){
 using namespace candidate;
 const json packet={{"event","steam.uiStateChanged"},{"data",{{"original",7}}}};
 const auto ready=[] {
  reset(1,false);
  fixtureReadbackPower.generation=17;fixtureReadbackPower.suspendSerial=4;
  fixtureReadbackPower.observedNotificationSequence=22;fixtureReadbackPower.phase=0;
  fixtureReadbackPower.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
  mediaIdentity=std::make_shared<FixtureIdentity>();mediaCacheHit=true;g_exitRequested=false;
 };
 const auto payloadMatches=[&](bool media){
  if(posts.size()!=1)return false;
  const auto wire=json::parse(posts.front().second);
  return wire.at("event")==packet.at("event") && wire.at("data").at("original")==7 &&
   wire.at("data").contains("mediaStateV1")==media;
 };
 ready();deliverFixtureMediaNotice(packet);
 check(payloadMatches(true),"current scope delivers the optional media observation");
 ready();convertHook=[] {fixtureReadbackPower.flags|=ymcc::sleeppower::kNotificationPending;};
 deliverFixtureMediaNotice(packet);
 check(payloadMatches(false),"pending during conversion must deliver the original notice only");
 ready();convertHook=[] {mediaIdentity=std::make_shared<FixtureIdentity>();};
 deliverFixtureMediaNotice(packet);
 check(payloadMatches(false),"identity replacement during conversion must deliver the original notice only");
 ready();convertHook=[] {++fixtureReadbackPower.publicationRevision;};deliverFixtureMediaNotice(packet);
 check(payloadMatches(true),"publication revision alone preserves the optional observation");
 ready();g_view->result=E_FAIL;deliverFixtureMediaNotice(packet);
 check(payloadMatches(true)&&postCalls==1,"real COM refusal is not retried with a bare notice");
 ready();mediaCacheHit=false;deliverFixtureMediaNotice(packet);
 check(payloadMatches(false),"cache miss retains the existing readback notice");
 ready();fixtureReadbackPower.flags|=ymcc::sleeppower::kNotificationPending;deliverFixtureMediaNotice(packet);
 check(payloadMatches(false),"queued notice already closed at dispatch remains a bare notice");
}
#endif
int main(int argc,char** argv){
 if(argc!=2)return 2;
#ifdef YMCC_RADIAL_NOTICE_FOCUSED
 using namespace candidate;
 const auto ready=[] {
  reset(2,false);g_radialReadyDocument=1;g_exitRequested=false;
  fixtureReadbackPower.generation=17;fixtureReadbackPower.suspendSerial=4;
  fixtureReadbackPower.observedNotificationSequence=22;fixtureReadbackPower.publicationRevision=9;
  fixtureReadbackPower.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
 };
 json request={{"source","settings"},{"powerGeneration",17},{"powerSuspendSerial",4},
  {"powerNotificationSequence",22},{"powerPublicationRevision",uint64_t{9}},{"nativeDocument","1"}};
 ready();deliverFixtureRadialNotice(request);
 check(posts.size()==1&&posts.front().first==0&&json::parse(posts.front().second).at("data")==request,"original settings request only reaches main unchanged");
 ready();convertHook=[] {fixtureReadbackPower.flags|=ymcc::sleeppower::kNotificationPending;};deliverFixtureRadialNotice(request);
 check(posts.empty(),"pending during conversion retires radial request");
 ready();convertHook=[] {++fixtureReadbackPower.observedNotificationSequence;};deliverFixtureRadialNotice(request);
 check(posts.empty(),"same-generation notification advance retires radial request");
 ready();convertHook=[] {++g_radialReadyDocument;};deliverFixtureRadialNotice(request);
 check(posts.empty(),"document replacement during conversion retires radial request");
 ready();convertHook=[] {++fixtureReadbackPower.publicationRevision;};deliverFixtureRadialNotice(request);
 check(posts.empty(),"settings request remains exact-publication through conversion");
 request["source"]="monitor";request.erase("powerPublicationRevision");
 ready();convertHook=[] {++fixtureReadbackPower.publicationRevision;};deliverFixtureRadialNotice(request);
 check(posts.size()==1,"monitor request retains scope-only behavior");
 ready();convertHook=[] {g_exitRequested=true;};deliverFixtureRadialNotice(request);
 check(posts.empty(),"exit before COM drops radial request");
 ready();g_view->result=E_FAIL;deliverFixtureRadialNotice(request);
 check(posts.size()==1&&postCalls==1,"COM refusal is not retried");
#elif defined(YMCC_MEDIA_NOTICE_FOCUSED)
 mediaNoticeBoundaries();
#else
 powerHintReadbackScope();
#endif
 std::ofstream(argv[1])<<json{{"correctnessPassed",failures.empty()},{"checks",checks},{"failures",failures}}.dump(2)<<'\n';
 return failures.empty()?0:1;
}
#else
int main(int argc,char** argv){
 if(argc<2)return 2;bool correctnessOnly=false,negative=false,negativeConversion=false;for(int i=2;i<argc;++i){controllerCopyElisionOnly|=std::string(argv[i])=="--copy-elision-only";correctnessOnly|=std::string(argv[i])=="--correctness-only";negative|=std::string(argv[i])=="--expect-negative";negativeConversion|=std::string(argv[i])=="--expect-conversion-negative";}
 rvalueParity();
#ifdef YMCC_GENERIC_EVENT_WIRE_REUSE
 powerHintReadbackScope();
#endif
 std::vector<json> inputs{payload(false),payload(true),json::object(),nullptr,42,json::array({1,2}),json{{"invalid",std::string("\xC0\x80",2)}},json{{"float",std::numeric_limits<double>::infinity()}}};
 for(const auto& ev:{"gamepad.state","gyro.telemetry","other.snapshot","power.suspending","power.resumed","power.sourceChanged","gamepad.brightness","gamepad.mouse-toggle"})
  for(const auto& j:inputs)for(int targets:{0,1,2,4})for(bool log:{false,true})for(bool dead:{false,true})compare(ev,j,targets,log,dead);
 for(unsigned mask=0;mask<16;++mask)for(int targets:{0,1,4})for(bool dead:{false,true})compare("gyro.telemetry",payload(false),targets,false,dead,mask);
 for(int postThrow:{1,2,4})for(const auto& ev:{"gamepad.state","gyro.telemetry"})compare(ev,payload(true),4,false,false,16,postThrow);
 for(const auto& ev:{"gamepad.state","gyro.telemetry","power.suspending"})compare(ev,payload(true),4,false,false,16,-1,true);
 for(int failedCall:{1,2})for(const auto& ev:{"gamepad.state","gyro.telemetry"})for(bool log:{false,true})compare(ev,payload(true),4,log,false,16,-1,false,failedCall);
 for(const auto& ev:{"gamepad.state","gyro.telemetry"})for(bool partial:{false,true}){
  baseline::reset(4,false);candidate::reset(4,false);
  if(partial){baseline::failConversionAt=candidate::failConversionAt=2;baseline::partialConversionFailure=candidate::partialConversionFailure=true;}
  else {baseline::failConversionCalls={1,3};candidate::failConversionCalls={1,3};}
  const auto a=emit(false,ev,payload(true)),b=emit(true,ev,payload(true));
  ++cases;check(a.posts==b.posts&&a.resolutions==b.resolutions&&a.error==b.error,"partial-or-repeated-conversion-failure-retry");
 }
 for(const auto& ev:{"gamepad.state","gyro.telemetry"})for(bool remove:{false,true}){
  baseline::reset(4,false);candidate::reset(4,false);
  baseline::postHook=[=](int id){if(id==0){if(remove)baseline::childStorage[0].view.reset();else baseline::childStorage[0].view=std::make_shared<baseline::ICoreWebView2>(baseline::ICoreWebView2{91});}};
  candidate::postHook=[=](int id){if(id==0){if(remove)candidate::childStorage[0].view.reset();else candidate::childStorage[0].view=std::make_shared<candidate::ICoreWebView2>(candidate::ICoreWebView2{91});}};
  const auto a=emit(false,ev,payload(false)),b=emit(true,ev,payload(false));
  ++cases;check(a.posts==b.posts&&a.resolutions==b.resolutions,"target-replaced-or-removed-during-broadcast");
 }
 // Independent consecutive-event assertion rejects accidental cross-frame reuse.
 baseline::reset(2,false);candidate::reset(2,false);
 const auto first=emit(true,"gamepad.state",json{{"sequence",100}});const auto second=emit(true,"gamepad.state",json{{"sequence",101}});
 const bool freshAcrossEvents=first.posts.size()==2&&second.posts.size()==4&&first.posts.front().second!=second.posts.back().second;
 check(freshAcrossEvents,"consecutive-frame-freshness");
 json rows=json::array();bool performanceAccepted=true;
 if(!correctnessOnly&&failures.empty())for(const auto& ev:{"gamepad.state","gyro.telemetry","other.snapshot"})for(bool wide:{false,true})for(int targets:{1,2,4})for(bool log:{false,true}){auto row=measure(ev,payload(wide),targets,log);row["shape"]=wide?"wide-unicode":"normal";performanceAccepted=performanceAccepted&&row["accepted"].get<bool>();rows.push_back(std::move(row));}
 const bool negativeDetected=(negative&&!freshAcrossEvents)||(negativeConversion&&std::find(failures.begin(),failures.end(),"conversion-failure-retry")!=failures.end());
 json result={{"correctnessPassed",failures.empty()},{"cases",cases},{"checks",checks},{"failures",failures},{"negativeControlDetected",negativeDetected},{"performanceAccepted",correctnessOnly?json(nullptr):json(performanceAccepted&&!rows.empty())},{"rows",rows},{"hardwareOrWebViewExecuted",false},{"baselineSink",baseline::sink},{"candidateSink",candidate::sink}};
 std::ofstream(argv[1],std::ios::binary)<<result.dump(2);std::cout<<"cases="<<cases<<" checks="<<checks<<" failures="<<failures.size()<<" rows="<<rows.size()<<"\n";
 return (negative||negativeConversion)?(negativeDetected?0:1):(failures.empty()?0:1);
}

#endif
