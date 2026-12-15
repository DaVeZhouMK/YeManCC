#include <iostream>
#include <fstream>
#include "../deps/json/json.hpp"
using json=nlohmann::json;
#ifndef YMCC_FRAME_OUTPUT_HEADER
#define YMCC_FRAME_OUTPUT_HEADER "../native/monitor_frame_output.h"
#endif
#include YMCC_FRAME_OUTPUT_HEADER
#ifdef YMCC_WORKER_FPS_EPOCH_REPLAY
#include <cstdlib>
#include <new>
#include "../native/monitor_snapshot_contract.h"
namespace {
thread_local bool trackAllocations = false;
thread_local unsigned allocationCount = 0;
}
void* operator new(std::size_t size) {
 if (auto* memory = std::malloc(size ? size : 1)) {
  if (trackAllocations) ++allocationCount;
  return memory;
 }
 throw std::bad_alloc();
}
void operator delete(void* memory) noexcept { std::free(memory); }
void operator delete(void* memory, std::size_t) noexcept { std::free(memory); }
#endif
using namespace ymcc::monitorframe;
int main(int argc,char**argv){
 if(argc!=2)return 2;json cases=json::array(),packets=json::object();
 auto check=[&](const char*name,bool ok){cases.push_back({{"name",name},{"ok",ok}});if(!ok)std::cerr<<name<<"\n";};
 constexpr std::uint64_t now=1700000000000ULL;
#ifdef YMCC_BEFORE_PRIORITY
 Output rtss;rtss.bind(2077,99,now-10000);
 check("without either producer FPS family remains unavailable",rtss.packet(now).is_null());
 check("RTSS measurement alone is admitted through the existing output",rtss.observeRtss({true,8.3,120,now}));
 auto p=rtss.packet(now+1);
 check("RTSS-only packet has genuine FPS and source",p.is_object()&&p["fps"]==120&&p["fpsSource"]=="rtss");
 check("RTSS-only packet does not fabricate hardware 1-percent-low",p["fps1"]==-1&&!p.contains("fps1ObservedAt"));
 rtss.observeRtss({true,8.4,119,now+100});p=rtss.packet(now+101);
 check("RTSS-only curve uses actual observed durations",p["frameTimeSource"]=="rtss-current-frame"&&p["frameTimes"].size()==2&&p["frametime"]==8.4);
 packets["rtss-only"]=p;
 const auto deadline=p["fpsValidUntil"].get<std::uint64_t>();
 check("rereading the packet cannot extend the producer deadline",rtss.packet(deadline-1)["fpsValidUntil"]==deadline);
 check("RTSS-only family expires without fabricated continuity",rtss.packet(deadline).is_null());
 Output off;off.bind(2077,99,now-10000);off.hardware(now/1000,120,82,60,30,"fixture",now,8.3,3000);
 auto before=off.packet(now+1);check("prior valid hardware LOW is genuine",before["fps1"]==82&&before["fps1Source"]=="hwinfo-presented-1percent-low");
 const auto lowEnd=before["fps1ValidUntil"].get<std::uint64_t>();
 off.observeRtss({true,8.3,120,lowEnd+1});auto after=off.packet(lowEnd+2);
 check("missing hardware LOW cannot renew through RTSS",after["fps1"]==-1&&after["fps1ValidUntil"]==lowEnd&&after["fpsSource"]=="rtss");
 packets["hardware-missing"]=after;
 off.bind(88,100,lowEnd+10);check("new game does not inherit previous static producer proof",off.packet(lowEnd+11).is_null());
 Output mixed;mixed.bind(2077,99,now-10000);mixed.hardware(now/1000,180,101,70,30,"fixture",now,5.5,3000);
 mixed.observeRtss({true,11.1,90,now+100});mixed.observeRtss({true,11.2,89,now+200});
 auto priority=mixed.packet(now+201);
 check("frozen baseline lets RTSS replace genuine presented FPS",priority["fps"]==89&&priority["fpsSource"]=="rtss");
 packets["dual-source"]=priority;
 const auto expires=priority["fpsValidUntil"].get<std::uint64_t>();
 mixed.observeRtss({true,11.3,88,expires+1});auto rescue=mixed.packet(expires+2);
 check("RTSS rescues FPS after the hardware proof expires",rescue["fps"]==88&&rescue["fpsSource"]=="rtss");
 const auto resumedPoll=(expires+2000)/1000;
 mixed.hardware(resumedPoll,200,110,70,30,"fixture",resumedPoll*1000,5,3000);mixed.observeRtss({true,12.5,80,resumedPoll*1000+50});
 auto recovered=mixed.packet(resumedPoll*1000+51);
 check("frozen baseline still prefers RTSS after hardware recovers",recovered["fps"]==80);
 Output zero;zero.bind(2077,99,now-10000);zero.hardware(now/1000,0,0,70,30,"fixture",now,0,3000);zero.observeRtss({true,8.3,120,now+100});
 check("below-one hardware FPS still permits genuine RTSS rescue",zero.packet(now+101)["fps"]==120);
#else
 Output presented;
 presented.bind(2077,99,now-10000);
 check("no producer receipt leaves FPS unavailable",presented.packet(now).is_null());
 presented.hardwareMetrics(now/1000,60,30,"fixture",now,3000);
 check("metrics-only receipt leaves FPS unavailable",presented.packet(now).is_null());
 presented.hardware(now/1000,120,-1,60,30,"fixture",now,8.3,3000);
 auto frame=presented.packet(now);
 check("Presented packet carries the genuine FPS and source",frame.is_object()&&frame["fps"]==120&&frame["fpsSource"]=="hwinfo-presented");
 check("Presented packet with missing LOW carries no LOW proof",frame["fps1"]==-1&&frame["fps1ObservedAt"]==0&&frame["fps1ValidUntil"]==0);
 presented.hardware(now/1000+1,119,-1,60,30,"fixture",now+1000,8.4,3000);
 frame=presented.packet(now+1000);
 check("curve uses two genuine Presented duration samples",frame["frameTimeSource"]=="hwinfo-presented-avg"&&frame["frameTimes"].size()==2&&frame["frametime"]==8.4);
 packets["presented-only"]=frame;
 const auto deadline=now+7000;
 const auto lastValid=presented.packet(deadline-1);
 check("rereading a packet retains the original producer deadline",lastValid.is_object()&&lastValid["fpsValidUntil"]==deadline);
 check("Presented packet expires at the original deadline",presented.packet(deadline).is_null());

 Output mixed;
 mixed.bind(2077,99,now-10000);
 mixed.hardware(now/1000,180,101,70,30,"fixture",now,5.5,3000);
 const auto original=mixed.packet(now);
 check("genuine Presented LOW keeps its producer provenance",original["fps1"]==101&&original["fps1Source"]=="hwinfo-presented-1percent-low");
 mixed.hardware(now/1000+1,190,65,71,31,"fixture",now+1000,-1,3000,true,true);
 const auto displayed=mixed.packet(now+1000);
 check("selected Displayed receipt replaces earlier Presented FPS",displayed["fps"]==190&&displayed["fpsSource"]=="hwinfo-displayed"&&displayed["fpsObservedAt"]==now+1000);
 check("Displayed receipt updates independent metrics",displayed["gpu"]==71&&displayed["packagePower"]==31&&displayed["hardwareObservedAt"]==now+1000);
 check("Displayed receipt carries its own LOW and retains the original curve",displayed["fps1"]==65&&displayed["fps1ObservedAt"]==now+1000&&displayed["frametime"]==5.5&&displayed["frameTimes"].size()==1);
 packets["displayed-selected"]=displayed;
 const auto handoff=now+7000;
 mixed.hardwareMetrics(handoff/1000,72,32,"fixture",handoff,3000);
 check("new metrics alone cannot renew expired FPS or LOW",mixed.packet(handoff).is_null());
 mixed.hardware(handoff/1000,88,-1,72,32,"fixture",handoff,-1,3000,true,true);
 const auto fallback=mixed.packet(handoff);
 check("fresh Displayed FPS can resume after expiry without renewing old LOW",fallback["fps"]==88&&fallback["fpsSource"]=="hwinfo-displayed"&&fallback["fps1"]==-1&&fallback["fps1ValidUntil"]==handoff);
 packets["displayed-fallback"]=fallback;
 mixed.hardware(handoff/1000+1,200,110,70,30,"fixture",handoff+1000,5,3000);
 const auto recovered=mixed.packet(handoff+1000);
 check("fresh Presented FPS resumes with its own LOW",recovered["fps"]==200&&recovered["fpsSource"]=="hwinfo-presented"&&recovered["fps1"]==110&&recovered["fps1ObservedAt"]==handoff+1000);
 mixed.bind(88,100,handoff+1100);
 check("new game does not inherit the previous producer proof",mixed.packet(handoff+1100).is_null());
 Output zero;
 zero.bind(2077,99,now-10000);
 zero.hardware(now/1000,0,0,70,30,"fixture",now,0,3000);
 check("zero Presented FPS and LOW do not publish a frame",zero.packet(now).is_null());
#endif
#ifndef YMCC_BEFORE_PRIORITY
#ifdef YMCC_WORKER_FPS_EPOCH_REPLAY
 {
  Output frameOutput;
  struct Detection { unsigned resets=0; void reset(){++resets;} } gameDetection;
  unsigned long long g_nativeMonitorFpsEpoch=0, lastFpsEpoch=0;
  bool g_nativeMonitorFps=false;
  const auto setFpsDemand=[&](bool enabled){
   const bool wasFps=g_nativeMonitorFps;
   g_nativeMonitorFps=enabled;
#include "monitor_fps_epoch_update.inc"
  };
  std::string monitorFpsText;
  const auto readEpoch=[&]{
   const bool fps=g_nativeMonitorFps;
   const auto iterFpsEpoch=g_nativeMonitorFpsEpoch;
#include "monitor_fps_epoch_reset.inc"
#include "monitor_fps_idle_discard.inc"
  };
  const auto countEpochReads = [&](unsigned iterations) {
   allocationCount = 0;
   trackAllocations = true;
   for (unsigned i = 0; i < iterations; ++i) readEpoch();
   trackAllocations = false;
   return allocationCount;
  };
  constexpr unsigned steadyOffIterations = 120;
  const auto steadyOffAllocations = countEpochReads(steadyOffIterations);
  check("steady FPS-off epoch does not reset or allocate",steadyOffAllocations==0&&
    gameDetection.resets==0&&lastFpsEpoch==0&&frameOutput.packet(now).is_null());
  setFpsDemand(true);
  const auto resetAllocations = countEpochReads(1);
  check("allocation counter observes a real FPS epoch reset",resetAllocations>0);
  check("first FPS demand resets game detection and frame output together",gameDetection.resets==1&&lastFpsEpoch==1);
  frameOutput.bind(2077,99,now-10000);
  frameOutput.hardware(now/1000,120,82,60,30,"fixture",now,8.3,3000);
  const auto original=frameOutput.packet(now);
  setFpsDemand(true);
  readEpoch();
  check("unchanged FPS demand retains all existing frame proofs",original.is_object()&&
    gameDetection.resets==1&&lastFpsEpoch==1&&frameOutput.packet(now+1)==original);
  setFpsDemand(false);
  setFpsDemand(true);
  readEpoch();
  check("stop and restart between iterations retire FPS LOW and frame time",gameDetection.resets==2&&
    lastFpsEpoch==3&&frameOutput.packet(now+1).is_null());
  frameOutput.bind(2077,99,now+1);
  frameOutput.hardware(now/1000+1,100,70,60,30,"fixture",now+1000,10,3000);
  const auto restarted=frameOutput.packet(now+1000);
  check("first sample after restart owns independent frame proofs",restarted["fps"]==100&&
    restarted["fps1"]==70&&restarted["frameTimes"]==json::array({10})&&restarted["frameTimeTs"]==now+1000);
  monitorFpsText = restarted.dump();
  setFpsDemand(false);
  readEpoch();
  check("observed FPS stop clears frame proofs and cached text",gameDetection.resets==3&&
    lastFpsEpoch==4&&monitorFpsText.empty()&&frameOutput.packet(now+1000).is_null());
  const auto stoppedAllocations = countEpochReads(steadyOffIterations);
  check("FPS remains allocation-free after the stop edge",stoppedAllocations==0&&gameDetection.resets==3);
  packets["fps-epoch-allocations"] = {{"iterationsPerWindow",steadyOffIterations},
    {"initialOff",steadyOffAllocations},{"reset",resetAllocations},{"afterStop",stoppedAllocations}};
 }
#endif
 Output correction;correction.bind(2077,99,now-10000);
 correction.hardware(now/1000,180,101,70,30,"fixture",now,5.5,2000);
 const auto initial=correction.packet(now+1);
 const auto fpsEnd=initial["fpsValidUntil"].get<std::uint64_t>();
 correction.hardware(now/1000,190,102,71,31,"fixture",now+100,5.6,60000);
 auto corrected=correction.packet(now+101);
 check("same poll FPS correction does not extend its original period or deadline",corrected["fps"]==190&&corrected["fpsObservedAt"]==now&&corrected["fpsValidUntil"]==fpsEnd&&corrected["fpsPollPeriodMs"]==2000);
 check("LOW and frame-time retain their own same-poll proof",corrected["fps1"]==102&&corrected["fps1ValidUntil"]==initial["fps1ValidUntil"]&&corrected["frameTimeValidUntil"]==initial["frameTimeValidUntil"]);
 correction.hardware(now/1000,195,103,72,32,"fixture",now+200,5.7,500);
 corrected=correction.packet(now+201);
 check("same poll with shorter interval still keeps original FPS proof",corrected["fps"]==195&&corrected["fpsValidUntil"]==fpsEnd&&corrected["fpsPollPeriodMs"]==2000);
 correction.hardware(now/1000,195,103,72,32,"fixture",fpsEnd+1,5.7,60000);
 corrected=correction.packet(fpsEnd+3);
 check("late reread of expired hardware poll cannot revive FPS",corrected.is_null());
 const auto fresh=((fpsEnd+2000)/1000)*1000;
 correction.hardware(fresh/1000,200,110,70,30,"fixture",fresh,5,60000);
 corrected=correction.packet(fresh+1);
 check("next real poll can begin a new FPS deadline with its own period",corrected["fps"]==200&&corrected["fpsObservedAt"]==fresh&&corrected["fpsValidUntil"].get<std::uint64_t>()>fpsEnd&&corrected["fpsPollPeriodMs"]==60000);
 Output rollback;rollback.bind(2077,99,now-10000);
 rollback.hardware(now/1000+2,150,95,70,30,"fixture",now+2000,5,60000);
 rollback.hardware(now/1000+1,160,96,70,30,"fixture",now+1250,5,500);
 const auto resetProof=rollback.packet(now+1251);
 check("accepted producer clock rollback starts an independent FPS proof",resetProof["fps"]==160&&resetProof["fpsObservedAt"]==now+1000&&resetProof["fpsPollPeriodMs"]==500);
 Output metricsFirst;metricsFirst.bind(2077,99,now-10000);
 metricsFirst.hardwareMetrics(now/1000,70,30,"fixture",now,500);
 metricsFirst.hardware(now/1000,150,95,70,30,"fixture",now+1,5,60000);
 const auto firstFps=metricsFirst.packet(now+2);
 check("same-timestamp metrics do not preempt the first FPS proof",firstFps["fps"]==150&&firstFps["fpsPollPeriodMs"]==60000&&firstFps["hardwarePollPeriodMs"]==500);
#endif
 bool ok=true;for(const auto&c:cases)ok=ok&&c["ok"].get<bool>();
 std::ofstream(argv[1])<<json({{"ok",ok},{"checks",cases.size()},{"cases",cases},{"packets",packets},{"realSensorSampling",false}}).dump(2);return ok?0:1;
}
