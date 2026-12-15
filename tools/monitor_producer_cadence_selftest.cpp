#include <windows.h>
#include <cassert>
#include <fstream>
#include <string>
#include "../deps/json/json.hpp"
using json=nlohmann::json;
#include "../native/monitor_frame_output.h"
int main(int argc,char**argv){assert(argc==2);using namespace ymcc::monitorframe;json checks=json::array();auto check=[&](const char*name,bool ok){checks.push_back({{"name",name},{"ok",ok}});};const uint64_t n=1700000000000ULL;
 Output hw;hw.bind(77,99);hw.hardware(n/1000,120,88,20,30,"game",n+800,8.3,3000);const auto first=hw.packet(n+800);auto wait=hw.packet(n+3100);check("hardware FPS stays valid until next normal 3-second poll",!wait.is_null()&&wait["fps"]==120&&wait["fpsValidUntil"]==n+6000);check("waiting never appends frame samples",wait["frameTimes"]==first["frameTimes"]&&wait["frameTimeTs"]==n);
 hw.hardware(n/1000+3,121,87,20,30,"game",n+3800,8.1,3000);auto next=hw.packet(n+3800);check("normal 3-second producer interval keeps two true observations",next["frameTimes"]==json::array({8.3,8.1})&&next["frameTimeValidUntil"]==n+9000);
 hw.hardware(n/1000+3,121,87,20,30,"game",n+4500,8.1,3000);auto repeated=hw.packet(n+4500);check("same producer poll does not append or renew FPS/frame proofs",repeated["frameTimes"]==next["frameTimes"]&&repeated["fpsValidUntil"]==next["fpsValidUntil"]&&repeated["frameTimeValidUntil"]==next["frameTimeValidUntil"]);
 check("producer cache expires at its own absolute deadline",hw.packet(n+8999)["fps"]==121&&hw.packet(n+9000).is_null());
 Output missing;missing.bind(77,99);missing.hardware(n/1000,120,88,20,30,"game",n+800,8.3,1000);missing.hardware(n/1000+2,120,87,20,30,"game",n+2800,-1,3000);auto mismatch=missing.packet(n+2800);check("missing frame plus period change never extends previous frame proof",mismatch["frameTimeValidUntil"]==n+5000&&mismatch["frameTimePollPeriodMs"]==1000);auto frameExpired=missing.packet(n+5000);check("old frame expires while a newer FPS packet remains valid",!frameExpired.is_null()&&!frameExpired.contains("frameTimes"));
 Output empty;empty.bind(77,99);empty.hardwareMetrics(n/1000,20,30,"game",n+800,3000);
 check("a healthy hardware producer without an FPS row never creates an FPS packet",empty.packet(n+800).is_null());
 Output switcher;switcher.bind(77,99);
 switcher.hardware(n/1000,120,88,20,30,"game",n+800,8.3,3000);
 switcher.hardware(n/1000+3,121,87,20,30,"game",n+3800,8.1,3000);
 switcher.hardwareMetrics(n/1000+6,20,30,"game",n+6800,3000);
 check("new non-frame metrics do not renew the last hardware frame",switcher.packet(n+8999)["fpsValidUntil"]==n+9000&&switcher.packet(n+9000).is_null());
 switcher.hardware(n/1000+9,122,86,20,30,"game",n+9800,8.0,3000);
 const auto restored=switcher.packet(n+9800);
 check("after a gap only new hardware FPS and frame samples are published",restored["fpsSource"]=="hwinfo-presented"&&restored["fps"]==122&&restored["frameTimeSource"]=="hwinfo-presented-avg"&&restored["frameTimes"]==json::array({8.0}));
 Output zero;zero.bind(77,99);zero.hardware(n/1000,0,0,0,0,"game",n+800,8.3,3000);auto realZero=zero.packet(n+3100);
 check("cold zero hardware cannot establish an FPS or curve proof",realZero.is_null());
 zero.hardware(n/1000+4,120,0,0,0,"game",n+4800,8.3,3000);
 const auto zeroLow=zero.packet(n+4800);
 check("a genuine zero LOW remains admitted beside a positive FPS proof",zeroLow["fps"]==120&&zeroLow["fps1"]==0);
 zero.bind(77,100);check("PID reuse cannot inherit any cached proof",zero.packet(n+4800).is_null());
 Output outage;
 outage.bind(77,99,n-10000);
 outage.hardware(n/1000,120,88,20,30,"game",n+800,8.3,3000);
 outage.hardware(n/1000+3,121,87,20,30,"game",n+3800,8.1,3000);
 check("before outage both frame observations are visible",outage.packet(n+3800)["frameTimes"]==json::array({8.3,8.1}));
 // Producer health falling does not replace the selected process identity.
#ifndef YMCC_BEFORE_OUTAGE_FIX
 outage.hardwareUnavailable();
#else
 outage.hardwareMetrics(0,20,30,"game",n+3900,3000);
#endif
 check("read failure immediately withdraws an unexpired FPS packet",outage.packet(n+3900).is_null());
 outage.hardware(n/1000+3,121,87,20,30,"game",n+4000,8.1,3000);
 check("a repeated poll cannot revive the retired frame",outage.packet(n+4000).is_null());
 outage.hardware(n/1000+5,129,90,20,30,"game",n+4100,7.7,3000);
 outage.hardware(n/1000+3,121,87,20,30,"game",n+4200,8.1,3000);
 check("a future poll cannot remove the outage fence or revive the retired frame",outage.packet(n+4200).is_null());
 outage.hardwareMetrics(n/1000+4,21,31,"game",n+4300,3000);
 outage.hardware(n/1000+3,121,87,20,30,"game",n+4400,8.1,3000);
 check("a newer metrics-only poll cannot revive the retired FPS observation",outage.packet(n+4400).is_null());
 outage.hardware(n/1000+6,123,-1,21,31,"game",n+6800,8.0,3000);
 const auto afterOutage=outage.packet(n+6800);
 check("new genuine data restores FPS without the old LOW or curve",
  afterOutage["fps"]==123&&afterOutage["fps1"]==-1&&afterOutage["frameTimes"]==json::array({8.0})&&afterOutage["fpsObservedAt"]==n+6000);
 struct Bound {uint64_t input,wire,fpsLifetime,metricLifetime;};
 constexpr Bound bounds[]={{0,0,5000,5000},{1000,1000,5000,5000},{2000,2000,5000,5000},
  {2001,2001,5001,5001},{2999,2999,5999,5999},{3000,3000,6000,6000},{60000,60000,6000,63000},
  {60001,60000,6000,63000},{4294967295ULL,60000,6000,63000}};
 json periodPackets=json::array();
 for(const auto& bound:bounds){
  Output stage;stage.bind(77,99);stage.hardware(n/1000,120,88,20,30,"game",n+800,8.3,bound.input);
  const auto packet=stage.packet(n+800);
  check(("canonical wire cadence period "+std::to_string(bound.input)).c_str(),
   packet["fpsPollPeriodMs"]==bound.wire&&packet["fps1PollPeriodMs"]==bound.wire&&packet["frameTimePollPeriodMs"]==bound.wire&&packet["hardwarePollPeriodMs"]==bound.wire);
  check(("canonical deadline matching unchanged bounded lifetime "+std::to_string(bound.input)).c_str(),
   packet["fpsValidUntil"]==n+bound.fpsLifetime&&packet["fps1ValidUntil"]==n+bound.fpsLifetime&&packet["frameTimeValidUntil"]==n+bound.fpsLifetime&&packet["hardwareValidUntil"]==n+bound.metricLifetime&&
   stage.packet(n+bound.fpsLifetime-1)["fps"]==120&&stage.packet(n+bound.fpsLifetime).is_null());
  periodPackets.push_back({{"input",bound.input},{"period",bound.wire},{"deadline",n+bound.fpsLifetime},{"hardwareDeadline",n+bound.metricLifetime},{"packet",packet}});
 }
 bool ok=true;for(const auto&c:checks)ok=ok&&c["ok"].get<bool>();std::ofstream(argv[1])<<json{{"ok",ok},{"checks",checks},{"packets",{{"hardwareFirst",first},{"hardwareNext",next},{"hardwareWait",wait},{"missingFrame",mismatch},{"frameExpired",frameExpired},{"zero",realZero},{"zeroLow",zeroLow},{"periodBounds",periodPackets}}},{"scope","Actual Output/History with genuine synthetic observation timestamps; no added real hardware reader"}}.dump(2);return ok?0:1;}
