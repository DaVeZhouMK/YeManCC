#include <iostream>
#include <fstream>
#include "../deps/json/json.hpp"
using json=nlohmann::json;
#ifndef YMCC_FRAME_OUTPUT_HEADER
#define YMCC_FRAME_OUTPUT_HEADER "../native/monitor_frame_output.h"
#endif
#include YMCC_FRAME_OUTPUT_HEADER
using namespace ymcc::monitorframe;
int main(int argc,char**argv){
 if(argc!=2)return 2;json cases=json::array(),packets=json::object();
 auto check=[&](const char*name,bool ok){cases.push_back({{"name",name},{"ok",ok}});if(!ok)std::cerr<<name<<"\n";};
 constexpr std::uint64_t now=1700000000000ULL;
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
#ifdef YMCC_BEFORE_PRIORITY
 check("frozen baseline lets RTSS replace genuine presented FPS",priority["fps"]==89&&priority["fpsSource"]=="rtss");
#else
 check("genuine presented FPS including generated frames takes priority",priority["fps"]==180&&priority["fpsSource"]=="hwinfo-presented");
 check("prioritizing FPS does not discard fast real RTSS frame-time samples",priority["frameTimeSource"]=="rtss-current-frame"&&priority["frametime"]==11.2);
 check("prioritizing FPS retains genuine hardware LOW provenance",priority["fps1"]==101&&priority["fps1Source"]=="hwinfo-presented-1percent-low");
#endif
 packets["dual-source"]=priority;
 const auto expires=priority["fpsValidUntil"].get<std::uint64_t>();
 mixed.observeRtss({true,11.3,88,expires+1});auto rescue=mixed.packet(expires+2);
 check("RTSS rescues FPS after the hardware proof expires",rescue["fps"]==88&&rescue["fpsSource"]=="rtss");
 const auto resumedPoll=(expires+2000)/1000;
 mixed.hardware(resumedPoll,200,110,70,30,"fixture",resumedPoll*1000,5,3000);mixed.observeRtss({true,12.5,80,resumedPoll*1000+50});
 auto recovered=mixed.packet(resumedPoll*1000+51);
#ifdef YMCC_BEFORE_PRIORITY
 check("frozen baseline still prefers RTSS after hardware recovers",recovered["fps"]==80);
#else
 check("fresh hardware FPS automatically resumes primary ownership",recovered["fps"]==200&&recovered["fpsSource"]=="hwinfo-presented");
#endif
 Output zero;zero.bind(2077,99,now-10000);zero.hardware(now/1000,0,0,70,30,"fixture",now,0,3000);zero.observeRtss({true,8.3,120,now+100});
 check("below-one hardware FPS still permits genuine RTSS rescue",zero.packet(now+101)["fps"]==120);
#ifndef YMCC_BEFORE_PRIORITY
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
 correction.observeRtss({true,11.3,88,fpsEnd+2});
 corrected=correction.packet(fpsEnd+3);
 check("late reread of expired hardware poll cannot block RTSS rescue",corrected["fps"]==88&&corrected["fpsSource"]=="rtss");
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
