#include <cassert>
#include <fstream>
#include "../deps/json/json.hpp"
using json=nlohmann::json;
#include "../native/monitor_frame_output.h"
using namespace ymcc::monitorframe;
int main(int argc,char**argv){
 assert(argc==2);json checks=json::array();auto check=[&](const char* name,bool ok){checks.push_back({{"name",name},{"ok",ok}});};
 constexpr uint64_t now=1700000000000ULL;Output o;
 o.bind(77,99);o.hardware(now/1000,120,90,60,30,"game",now,8.0);
 o.hardware(now/1000+1,120,90,60,30,"game",now+1000,8.5);const auto good=o.packet(now+1000);
 check("positive hardware packet supplies genuine observation proof",good["fpsSource"]=="hwinfo-presented"&&good["fpsObservedAt"]==now+1000&&good["frameTimes"].size()==2);
 for(uint64_t gap:{1000ULL,2000ULL}){auto held=o.packet(now+1000+gap);check("two missing reads retain exact history without freshening measurement",held["frameTimes"]==good["frameTimes"]&&held["frameTimeTs"]==good["frameTimeTs"]&&held["fpsObservedAt"]==good["fpsObservedAt"]);}
 Output missing;missing.bind(77,99);missing.hardware(now/1000+1,120,90,60,30,"game",now+1000,8.5);
 check("hardware FPS expires at its five-second boundary",missing.packet(now+5999)["fps"]==120&&missing.packet(now+6000).is_null());
 Output slow;slow.bind(77,99);slow.hardware(now/1000+1,120,90,60,30,"game",now+1000,8.5,3000);
 check("three-second hardware poll keeps its original six-second proof",slow.packet(now+6999)["fpsValidUntil"]==now+7000&&slow.packet(now+7000).is_null());
 o.hardware(now/1000+3,121,90,60,30,"game",now+3000,8.8);auto recovered=o.packet(now+3000);
 check("recovery before expiry preserves history",recovered["frameTimes"].size()==3);
 o.bind(78,100,now+8200);check("process switch immediately clears both sources",o.packet(now+8201).is_null());
 o.hardware(now/1000+9,0,-1,60,30,"game",now+9000,8.0);
 check("a cold zero hardware reading creates no FPS proof",o.packet(now+9000).is_null());
 o.hardware(now/1000+10,119,89,60,30,"game",now+10000,8.0);
 o.hardware(now/1000+11,0,35,60,30,"game",now+11000,9.0);
 const auto zero=o.packet(now+11000);
 check("a transient zero retains the prior FPS, LOW and curve deadlines",zero["fps"]==119&&zero["fps1"]==89&&zero["fpsObservedAt"]==now+10000&&zero["fpsValidUntil"]==now+15000&&zero["frameTimeTs"]==now+10000&&zero["frameTimeValidUntil"]==now+15000);
 check("a transient zero does not extend the earlier proof",o.packet(now+15000).is_null());
 o.bind(78,101,now+15000);check("same PID reused with another creation identity clears",o.packet(now+15001).is_null());o.bind(0,0);check("explicit no game immediately clears",o.packet(now+15001).is_null());
 History h;h.observeAt(77,99,now,8);h.observeAt(77,99,now+100,9);h.observeAt(77,99,now+100,9);check("duplicate observation produces no repeated point",h.size()==2);h.observeAt(77,99,now+200,-1);check("invalid frame retains previous curve during grace",h.size()==2&&h.timestamp()==now+100);check("history expires without observing a replacement",h.retain(77,99,now+5099)&&!h.retain(77,99,now+5100)&&h.size()==0);
 json packets={{"hardwareGood",good},{"hardwareRecovery",recovered}};
 bool ok=true;for(const auto& item:checks)ok=ok&&item["ok"].get<bool>();std::ofstream(argv[1])<<json{{"ok",ok},{"cases",checks},{"packets",packets},{"scope","Current native HWiNFO Output and History; no live hardware or RTSS"}}.dump(2);return ok?0:1;
}
